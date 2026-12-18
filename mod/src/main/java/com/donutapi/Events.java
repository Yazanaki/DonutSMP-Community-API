package com.donutapi;

import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;

/** Reports payment/income lines that match a configured rule. Only system and feed lines reach this (never player chat). */
final class Events {
    private Events() {}

    /** Game thread. Reads the line, never changes or hides it, never sends a command. */
    static void onGameMessage(Component message) {
        Config cfg = Config.get();
        Minecraft mc = Minecraft.getInstance();
        if (!cfg.events || !Reporter.active(mc)) return;
        String self = mc.player.getGameProfile().name();
        EventParser.Parsed e = EventParser.parse(message.getString(), self, cfg.eventRules);
        if (e == null) return;
        JsonObject body = new JsonObject();
        body.add("sender", party(e.sender(), self, mc));
        body.add("receiver", party(e.receiver(), self, mc));
        body.addProperty("amount", e.amount());
        if (e.tax() != null) body.addProperty("tax", e.tax());
        body.addProperty("source", e.source());
        body.addProperty("observedAt", System.currentTimeMillis());
        Reporter.submit("/v1/ingest/event", body);
    }

    private static JsonObject party(String name, String self, Minecraft mc) {
        JsonObject o = new JsonObject();
        o.addProperty("name", name);
        if (name.equalsIgnoreCase(self)) o.addProperty("uuid", mc.player.getUUID().toString());
        return o;
    }
}
