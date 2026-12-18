package com.donutapi;

import com.mojang.brigadier.arguments.StringArgumentType;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandManager;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.message.v1.ClientReceiveMessageEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;

import java.util.List;

public final class DonutApiMod implements ClientModInitializer {

    @Override
    public void onInitializeClient() {
        Config.load();
        ClientTickEvents.END_CLIENT_TICK.register(Reporter::tick);
        // Hides the one chat line that is the reply to an on-demand lookup.
        ClientReceiveMessageEvents.ALLOW_GAME.register((message, overlay) -> overlay || !Lookup.onGameMessage(message));
        ClientCommandRegistrationCallback.EVENT.register((dispatcher, registryAccess) -> dispatcher.register(
                ClientCommandManager.literal("donutapi")
                        .executes(ctx -> { say(Reporter.status().isEmpty() ? "idle" : "Status: " + Reporter.status()); return 1; })
                        .then(ClientCommandManager.literal("status").executes(ctx -> { say("Status: " + Reporter.status()); return 1; }))
                        .then(ClientCommandManager.literal("on").executes(ctx -> { Config.get().enabled = true; Config.save(); Reporter.reset(); say("Reporting is on."); return 1; }))
                        .then(ClientCommandManager.literal("off").executes(ctx -> { Config.get().enabled = false; Config.save(); say("Reporting is off."); return 1; }))
                        .then(ClientCommandManager.literal("lookups")
                                .then(ClientCommandManager.literal("on").executes(ctx -> { Config.get().lookups = true; Config.save(); say("Lookups on (default): when someone asks the API for a player it has no balance for, this client runs /bal for that player (at most one every 10 s). Make sure the server allows that."); return 1; }))
                                .then(ClientCommandManager.literal("off").executes(ctx -> { Config.get().lookups = false; Config.save(); say("Lookups off."); return 1; })))
                        .then(ClientCommandManager.literal("signin").executes(ctx -> {
                            if (Config.get().api().isEmpty()) { say("Set the API address first: /donutapi url https://..."); return 0; }
                            say("Signing in with your Minecraft account...");
                            Reporter.signIn(DonutApiMod::say);
                            return 1;
                        }))
                        .then(ClientCommandManager.literal("url").then(ClientCommandManager.argument("address", StringArgumentType.greedyString())
                                .executes(ctx -> {
                                    Config.get().apiUrl = StringArgumentType.getString(ctx, "address");
                                    Config.save();
                                    say(Config.get().api().isEmpty() ? "That is not an HTTPS address." : "API address saved. Now run /donutapi signin.");
                                    return 1;
                                })))
                        // Shows the lines the mod reads and what it would send, to capture the server's real wording.
                        .then(ClientCommandManager.literal("dump").executes(ctx -> {
                            Minecraft mc = Minecraft.getInstance();
                            List<String> lines = Reporter.sidebarLines(mc);
                            say("Sidebar (" + lines.size() + " lines):");
                            lines.forEach(l -> say("  | " + l));
                            say("Would send: " + StatsExtractor.extract(lines, Config.get().patterns));
                            say("Tab list: " + Reporter.roster(mc).size() + " players");
                            return 1;
                        }))));
    }

    static void say(String msg) {
        Minecraft mc = Minecraft.getInstance();
        mc.execute(() -> {
            if (mc.gui != null) mc.gui.getChat().addMessage(Component.literal("[DonutAPI] " + msg));
        });
    }
}
