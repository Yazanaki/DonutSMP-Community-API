package com.donutapi;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.authlib.exceptions.AuthenticationException;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.PlayerInfo;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.world.scores.DisplaySlot;
import net.minecraft.world.scores.Objective;
import net.minecraft.world.scores.PlayerScoreEntry;
import net.minecraft.world.scores.PlayerTeam;
import net.minecraft.world.scores.Scoreboard;
import net.minecraft.network.chat.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Reads what the player already sees (sidebar, tab list) and reports it. Reading happens on the game
 * thread each second; every network call runs on one background thread, so the game never waits on it.
 */
final class Reporter {
    static final String VERSION = "0.1.0";

    private static final long STATS_MIN_GAP_MS = 30_000, STATS_REFRESH_MS = 10 * 60_000, ROSTER_EVERY_MS = 60_000;

    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "donutapi-worker");
        t.setDaemon(true);
        return t;
    });
    private static final AtomicBoolean busy = new AtomicBoolean(false);

    private static int ticks;
    private static Map<String, String> lastStats = Map.of();
    private static long lastStatsAt, lastRosterAt;
    private static volatile String status = "idle";

    private Reporter() {}

    static String status() { return status; }

    /** Runs a network job on the background thread. */
    static void async(Runnable job) { WORKER.execute(job); }

    /** Called every client tick. Does real work once a second. */
    static void tick(Minecraft mc) {
        if (++ticks % 20 != 0) return;
        Config cfg = Config.get();
        if (!cfg.enabled || cfg.api().isEmpty() || cfg.token.isEmpty()) { status = cfg.api().isEmpty() ? "no API address" : cfg.token.isEmpty() ? "not signed in" : "off"; return; }
        ServerData server = mc.getCurrentServer();
        if (mc.player == null || mc.level == null || server == null || !cfg.isServer(server.ip)) { status = "not on a configured server"; return; }
        status = "reporting";
        long now = System.currentTimeMillis();
        Lookup.tick(mc, cfg, now);

        if (now - lastStatsAt >= STATS_MIN_GAP_MS) {
            Map<String, String> stats = StatsExtractor.extract(sidebarLines(mc), cfg.patterns);
            boolean changed = !stats.isEmpty() && !stats.equals(lastStats);
            if (!stats.isEmpty() && (changed || now - lastStatsAt >= STATS_REFRESH_MS)) {
                lastStats = stats;
                lastStatsAt = now;
                sendStats(mc.player.getUUID(), mc.player.getGameProfile().name(), stats);
            }
        }
        if (now - lastRosterAt >= ROSTER_EVERY_MS) {
            lastRosterAt = now;
            sendRoster(roster(mc));
        }
    }

    static void reset() { lastStats = Map.of(); lastStatsAt = 0; lastRosterAt = 0; }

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

    /** Everyone in the tab list, with UUID. */
    static List<Map.Entry<UUID, String>> roster(Minecraft mc) {
        List<Map.Entry<UUID, String>> out = new ArrayList<>();
        if (mc.getConnection() == null) return out;
        for (PlayerInfo info : mc.getConnection().getOnlinePlayers()) {
            out.add(Map.entry(info.getProfile().id(), info.getProfile().name()));
        }
        return out;
    }

    // ── Reporting ───────────────────────────────────────────────────────────

    private static void sendStats(UUID uuid, String name, Map<String, String> stats) {
        JsonObject player = new JsonObject();
        player.addProperty("uuid", uuid.toString());
        player.addProperty("name", name);
        JsonObject s = new JsonObject();
        stats.forEach(s::addProperty);
        player.add("stats", s);
        JsonArray list = new JsonArray();
        list.add(player);
        JsonObject body = new JsonObject();
        body.add("players", list);
        submit("/v1/ingest/player", body);
    }

    private static void sendRoster(List<Map.Entry<UUID, String>> roster) {
        if (roster.isEmpty()) return;
        JsonArray list = new JsonArray();
        for (Map.Entry<UUID, String> e : roster.subList(0, Math.min(roster.size(), 500))) {
            JsonObject o = new JsonObject();
            o.addProperty("uuid", e.getKey().toString());
            o.addProperty("name", e.getValue());
            list.add(o);
        }
        JsonObject body = new JsonObject();
        body.add("players", list);
        submit("/v1/ingest/online", body);
    }

    private static void submit(String path, JsonObject body) {
        WORKER.execute(() -> {
            try {
                Api.Reply r = Api.post(path, body, Config.get().token);
                if (r.status() == 401) {            // token expired or secret rotated: sign in again once
                    Config.get().token = "";
                    Config.save();
                    signIn(null);
                } else if (r.status() >= 400) {
                    Log.warn(path + " answered " + r.status());
                }
            } catch (Exception e) {
                Log.warn(path + " failed: " + e.getMessage());
            }
        });
    }

    // ── Sign-in ─────────────────────────────────────────────────────────────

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
                    mc.services().sessionService().joinServer(profileId, accessToken, serverId);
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
