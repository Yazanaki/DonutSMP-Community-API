package com.donutapi;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.authlib.exceptions.AuthenticationException;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.world.scores.DisplaySlot;
import net.minecraft.world.scores.Objective;
import net.minecraft.world.scores.PlayerScoreEntry;
import net.minecraft.world.scores.PlayerTeam;
import net.minecraft.world.scores.Scoreboard;
import net.minecraft.network.chat.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Reads what the player already sees (the sidebar) and reports it. Reading happens on the game
 * thread each second; every network call runs on one background thread, so the game never waits on it.
 */
final class Reporter {
    static final String VERSION = "0.2.0";

    private static final long STATS_MIN_GAP_MS = 30_000, STATS_REFRESH_MS = 10 * 60_000, FLUSH_EVERY_MS = 30_000;

    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "donutapi-worker");
        t.setDaemon(true);
        return t;
    });
    private static final AtomicBoolean busy = new AtomicBoolean(false);

    private static int ticks;
    private static Map<String, String> lastStats = Map.of();
    private static long lastStatsAt, lastFlushAt;
    private static boolean wasOnServer;
    private static volatile String status = "idle";
    private static long lastSignInTry;
    private static boolean loggedSidebar;

    private Reporter() {}

    private static void setStatus(String s) {
        if (!s.equals(status)) { status = s; Log.info("status: " + s); }
    }

    /** Runs a network job on the background thread. */
    static void async(Runnable job) { WORKER.execute(job); }

    /** True while reporting is on, signed in, and the player is on a configured server. */
    static boolean active(Minecraft mc) {
        Config cfg = Config.get();
        ServerData server = mc.getCurrentServer();
        return cfg.enabled && !cfg.api().isEmpty() && !cfg.token.isEmpty()
                && mc.player != null && mc.level != null && server != null && cfg.isServer(server.ip);
    }

    /** Called every client tick. Does real work once a second. */
    static void tick(Minecraft mc) {
        if (++ticks % 20 != 0) return;
        Config cfg = Config.get();
        ServerData server = mc.getCurrentServer();
        boolean onServer = mc.player != null && mc.level != null && server != null && cfg.isServer(server.ip);
        if (!onServer && wasOnServer) reset();                      // left the server: forget what we last saw there
        wasOnServer = onServer;
        if (!cfg.enabled || cfg.api().isEmpty()) { setStatus(cfg.api().isEmpty() ? "no API address in this build" : "off"); return; }
        if (!onServer) { setStatus("not on a configured server"); return; }
        long now = System.currentTimeMillis();
        if (cfg.token.isEmpty()) {                                   // first run: sign in by itself, retry every 5 minutes
            setStatus("signing in");
            if (now - lastSignInTry >= 300_000) { lastSignInTry = now; signIn(null); }
            return;
        }
        setStatus("reporting");
        Lookup.tick(mc, cfg, now);

        if (now - lastStatsAt >= STATS_MIN_GAP_MS) {
            List<String> side = sidebarLines(mc);
            Map<String, String> stats = StatsExtractor.extract(side, cfg.patterns);
            if (stats.isEmpty()) stats = StatsExtractor.byPosition(side);
            if (stats.isEmpty() && !side.isEmpty() && !loggedSidebar) { loggedSidebar = true; Log.info("sidebar not recognised: " + side); }
            boolean changed = !stats.isEmpty() && !stats.equals(lastStats);
            if (!stats.isEmpty() && (changed || now - lastStatsAt >= STATS_REFRESH_MS)) {
                lastStats = stats;
                lastStatsAt = now;
                sendStats(mc.player.getUUID(), mc.player.getGameProfile().name(), stats);
            }
        }
        if (now - lastFlushAt >= FLUSH_EVERY_MS) {
            lastFlushAt = now;
            if (Outbox.size() > 0) WORKER.execute(() -> Outbox.flush(Config.get().token));
        }
    }

    static void reset() { lastStats = Map.of(); lastStatsAt = 0; lastFlushAt = 0; Lookup.reset(); }

    // ── Reading the game ────────────────────────────────────────────────────

    /** The sidebar scoreboard as plain text lines, title first. Empty when there is none. */
    static List<String> sidebarLines(Minecraft mc) {
        List<String> out = new ArrayList<>();
        if (mc.level == null) return out;
        Scoreboard sb = mc.level.getScoreboard();
        Objective obj = sb.getDisplayObjective(DisplaySlot.SIDEBAR);
        if (obj == null) return out;
        out.add(Parse.stripCodes(obj.getDisplayName().getString()));
        for (PlayerScoreEntry e : sb.listPlayerScores(obj)) {
            if (e.isHidden()) continue;
            PlayerTeam team = sb.getPlayersTeam(e.owner());
            Component line = PlayerTeam.formatNameForTeam(team, e.ownerName());
            out.add(Parse.stripCodes(line.getString()));
        }
        return out;
    }

    // ── Reporting ───────────────────────────────────────────────────────────

    static void sendStats(UUID uuid, String name, Map<String, String> stats) {
        JsonObject player = new JsonObject();
        player.addProperty("uuid", uuid.toString());
        player.addProperty("name", name);
        JsonObject s = new JsonObject();
        stats.forEach(s::addProperty);
        player.add("stats", s);
        player.addProperty("observedAt", System.currentTimeMillis());
        JsonArray list = new JsonArray();
        list.add(player);
        JsonObject body = new JsonObject();
        body.add("players", list);
        submit("/v1/ingest/player", body);
    }

    /** Sends a report on the worker thread; one that cannot be delivered right now is queued and retried. */
    static void submit(String path, JsonObject body) {
        String text = body.toString();
        WORKER.execute(() -> {
            try {
                Api.Reply r = Api.postRaw(path, text, Config.get().token);
                if (r.status() == 401) {            // token expired or secret rotated: sign in again once
                    Outbox.add(path, text);
                    Config.get().token = "";
                    Config.save();
                    signIn(null);
                } else if (r.status() == 429 || r.status() >= 500) {
                    Outbox.add(path, text);
                } else if (r.status() >= 400) {
                    Log.warn(path + " answered " + r.status() + " " + r.body());
                }
            } catch (Exception e) {
                Log.warn(path + " failed: " + e.getMessage());
                Outbox.add(path, text);
            }
        });
    }

    // ── Sign-in ─────────────────────────────────────────────────────────────

    /**
     * {@code Services.sessionService()} returns MinecraftSessionService up to 26.2 and SessionService from 26.3,
     * so a direct call compiled against one version throws NoSuchMethodError on the other. Looked up by name instead.
     */
    static void joinServer(Minecraft mc, UUID profileId, String accessToken, String serverId) throws Exception {
        var sessionService = net.minecraft.server.Services.class.getMethod("sessionService");
        var join = sessionService.getReturnType().getMethod("joinServer", UUID.class, String.class, String.class);
        try {
            join.invoke(sessionService.invoke(mc.services()), profileId, accessToken, serverId);
        } catch (java.lang.reflect.InvocationTargetException e) {
            if (e.getCause() instanceof Exception cause) throw cause;   // keeps AuthenticationException catchable
            throw e;
        }
    }

    /**
     * Proves to the API that this client owns the logged-in Minecraft account, using the same Mojang
     * call the game makes when joining a server. {@code say} gets a human-readable result (or null).
     */
    static void signIn(java.util.function.Consumer<String> say) {
        Minecraft mc = Minecraft.getInstance();
        var user = mc.getUser();
        String name = user.getName();
        UUID profileId = user.getProfileId();
        String accessToken = user.getAccessToken();
        WORKER.execute(() -> {
            String result;
            try {
                if (!busy.compareAndSet(false, true)) return;
                try {
                    Api.Reply start = Api.post("/v1/auth/start", new JsonObject(), null);
                    if (start.status() != 200) throw new IllegalStateException("start answered " + start.status());
                    String serverId = start.json().get("serverId").getAsString();
                    joinServer(mc, profileId, accessToken, serverId);
                    JsonObject v = new JsonObject();
                    v.addProperty("serverId", serverId);
                    v.addProperty("name", name);
                    Api.Reply verify = Api.post("/v1/auth/verify", v, null);
                    if (verify.status() != 200) throw new IllegalStateException("the API did not accept this account (" + verify.status() + ")");
                    Config.get().token = verify.json().get("token").getAsString();
                    Config.save();
                    result = "Signed in as " + name + ".";
                } finally {
                    busy.set(false);
                }
            } catch (AuthenticationException e) {
                result = "Mojang refused the sign-in: " + e.getMessage() + " (an offline or unverified account cannot sign in)";
            } catch (Exception e) {
                result = "Sign-in failed: " + e.getMessage();
            }
            Log.info(result);
            if (say != null) say.accept(result);
        });
    }
}
