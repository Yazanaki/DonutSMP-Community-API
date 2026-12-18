package com.donutapi;

import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The only place the mod sends a command: the balance command, in the background.
 *  - Own balance on a timer (config balTimer / balIntervalMin, at least 3 minutes).
 *  - Another player's balance, only when the API has a queued request for that name (lookups on).
 * Both share one gap of {@link #MIN_GAP_MS} so the server never sees a burst. The reply line is read, then hidden
 * from chat (nothing appears in chat unless you type a /donutapi command). Nothing here reacts to chat messages:
 * a reply is only looked at while a command we sent is waiting for it.
 */
final class Lookup {
    private static final long MIN_GAP_MS = 30_000, REPLY_WAIT_MS = 5_000, JOIN_DELAY_MS = 60_000;

    /** The name being checked, whether it is the player's own, and when to give up waiting for the reply. */
    private record Pending(String name, boolean own, long until) {}

    private static volatile Pending pending;
    private static long lastAt, joinedAt;
    private static volatile boolean asking;
    /** When the own balance was last asked for (ms), 0 before the first time this session. */
    static volatile long lastOwnAt;

    private Lookup() {}

    /** Forget everything that belongs to the server just left. */
    static void reset() { pending = null; lastAt = 0; joinedAt = 0; lastOwnAt = 0; }

    /** Game thread, once a second, while reporting. */
    static void tick(Minecraft mc, Config cfg, long now) {
        if (joinedAt == 0) joinedAt = now;
        Pending p = pending;
        if (p != null && now > p.until()) pending = null;                 // no reply in time: drop it
        if (pending != null || asking || now - lastAt < MIN_GAP_MS || now - joinedAt < JOIN_DELAY_MS) return;
        long every = Math.max(cfg.balIntervalMin, 3) * 60_000L;
        if (cfg.balTimer && now - lastOwnAt >= every) {
            lastAt = now;
            lastOwnAt = now;
            start(mc, cfg, mc.player.getGameProfile().name(), true);
            return;
        }
        if (!cfg.lookups) return;
        lastAt = now;
        asking = true;
        Reporter.async(() -> {
            try {
                Api.Reply r = Api.post("/v1/work/claim", new JsonObject(), cfg.token);
                if (r.status() != 200) return;
                var list = r.json().getAsJsonArray("lookups");
                if (list == null || list.isEmpty()) return;
                String name = list.get(0).getAsJsonObject().get("name").getAsString();
                mc.execute(() -> start(mc, cfg, name, false));
            } catch (Exception ex) {
                Log.warn("lookup claim failed: " + ex.getMessage());
            } finally {
                asking = false;
            }
        });
    }

    private static void start(Minecraft mc, Config cfg, String name, boolean own) {
        if (mc.getConnection() == null) return;
        pending = new Pending(name, own, System.currentTimeMillis() + REPLY_WAIT_MS);
        mc.getConnection().sendCommand(cfg.lookupCommand.replace("{name}", name).replaceFirst("^/", ""));
    }

    /** Game-chat hook: returns true when this line was the reply to our command, so the caller hides it. */
    static boolean onGameMessage(Component message) {
        Pending p = pending;
        if (p == null) return false;
        Matcher m;
        try { m = Pattern.compile(Config.get().replyPattern).matcher(Parse.stripCodes(message.getString())); } catch (RuntimeException e) { return false; }
        if (!m.matches() || m.groupCount() < 2) return false;
        String who = m.group(1);
        if (who == null ? !p.own() : !who.equalsIgnoreCase(p.name())) return false;   // "You have" only answers our own check
        String money = Parse.money(m.group(2).trim());
        if (money == null) return false;
        pending = null;
        Minecraft mc = Minecraft.getInstance();
        if (p.own()) {
            if (mc.player != null) Reporter.sendStats(mc.player.getUUID(), p.name(), Map.of("money", money));
        } else {
            JsonObject body = new JsonObject();
            body.addProperty("name", p.name());
            body.addProperty("money", money);
            Reporter.submit("/v1/work/result", body);
        }
        return true;
    }
}
