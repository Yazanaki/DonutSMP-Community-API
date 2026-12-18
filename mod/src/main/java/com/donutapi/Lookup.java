package com.donutapi;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;

import java.util.Locale;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * On-demand balance lookups, off by default. When someone reads a player the API has no recent balance for,
 * the API queues a lookup; a mod with lookups on claims it, runs the balance command for that name once, reads
 * the reply (hiding that one line from chat) and posts the amount back. Nothing runs unless the API asks.
 *
 * It only looks up players in this client's tab list, one at a time, at most one per {@link #MIN_GAP_MS}.
 * This is an automated command: check that the server allows it before turning it on.
 */
final class Lookup {
    private static final long MIN_GAP_MS = 10_000, REPLY_WAIT_MS = 5_000;

    /** The name and UUID being looked up, and when to give up waiting for the reply. */
    private record Pending(String name, UUID uuid, long until) {}

    private static volatile Pending pending;
    private static long lastAt;
    private static boolean asking;

    private Lookup() {}

    /** Game thread, once a second. */
    static void tick(Minecraft mc, Config cfg, long now) {
        Pending p = pending;
        if (p != null && now > p.until()) pending = null;                 // no reply in time: drop it
        if (!cfg.lookups || pending != null || asking || now - lastAt < MIN_GAP_MS) return;
        lastAt = now;
        asking = true;
        JsonArray names = new JsonArray();
        var roster = Reporter.roster(mc);
        for (var e : roster) names.add(e.getValue());
        JsonObject body = new JsonObject();
        body.add("names", names);
        Reporter.async(() -> {
            try {
                Api.Reply r = Api.post("/v1/work/claim", body, cfg.token);
                if (r.status() != 200) return;
                var list = r.json().getAsJsonArray("lookups");
                if (list == null || list.isEmpty()) return;
                String name = list.get(0).getAsJsonObject().get("name").getAsString();
                for (var e : roster) {
                    if (e.getValue().equalsIgnoreCase(name)) {
                        mc.execute(() -> start(mc, cfg, name, e.getKey()));
                        return;
                    }
                }
            } catch (Exception ex) {
                Log.warn("lookup claim failed: " + ex.getMessage());
            } finally {
                asking = false;
            }
        });
    }

    private static void start(Minecraft mc, Config cfg, String name, UUID uuid) {
        if (mc.getConnection() == null) return;
        pending = new Pending(name, uuid, System.currentTimeMillis() + REPLY_WAIT_MS);
        mc.getConnection().sendCommand(cfg.lookupCommand.replace("{name}", name).replaceFirst("^/", ""));
    }

    /** Game-chat hook: returns true when this line was the reply to our lookup, so the caller hides it. */
    static boolean onGameMessage(Component message) {
        Pending p = pending;
        Config cfg = Config.get();
        if (p == null || !cfg.lookups) return false;
        String text = Parse.stripCodes(message.getString());
        if (!text.toLowerCase(Locale.ROOT).contains(p.name().toLowerCase(Locale.ROOT))) return false;
        Matcher m;
        try { m = Pattern.compile(cfg.lookupPattern).matcher(text); } catch (RuntimeException e) { return false; }
        if (!m.find() || m.groupCount() < 1) return false;
        String money = Parse.money(m.group(1).trim());
        if (money == null) return false;
        pending = null;
        JsonObject body = new JsonObject();
        body.addProperty("name", p.name());
        body.addProperty("uuid", p.uuid().toString());
        body.addProperty("money", money);
        Reporter.async(() -> {
            try {
                Api.post("/v1/work/result", body, cfg.token);
            } catch (Exception e) {
                Log.warn("lookup result failed: " + e.getMessage());
            }
        });
        return true;
    }
}
