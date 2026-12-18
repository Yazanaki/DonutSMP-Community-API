package com.donutapi;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.message.v1.ClientReceiveMessageEvents;

/**
 * Unofficial. Installing the mod is the opt-in: there are no commands and nothing is ever written to chat.
 * Settings (what to report, how often) are in config/donutapi.json. Progress goes to the game log.
 */
public final class DonutApiMod implements ClientModInitializer {

    @Override
    public void onInitializeClient() {
        Config.load();
        ClientTickEvents.END_CLIENT_TICK.register(Reporter::tick);
        // System/feed lines only (not player chat).
        ClientReceiveMessageEvents.ALLOW_GAME.register((message, overlay) -> {
            if (!overlay) Events.onGameMessage(message);        // reads configured payment lines; never hides them
            return overlay || !Lookup.onGameMessage(message);   // hides only the reply to our own balance command
        });
    }
}
