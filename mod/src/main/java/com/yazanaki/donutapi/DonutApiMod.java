package com.yazanaki.donutapi;

import com.mojang.brigadier.arguments.StringArgumentType;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandManager;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;

import java.util.List;

public final class DonutApiMod implements ClientModInitializer {

    @Override
    public void onInitializeClient() {
        Config.load();
        ClientTickEvents.END_CLIENT_TICK.register(Reporter::tick);
        ClientCommandRegistrationCallback.EVENT.register((dispatcher, registryAccess) -> dispatcher.register(
                ClientCommandManager.literal("donutapi")
                        .executes(ctx -> { say(Reporter.status().isEmpty() ? "idle" : "Status: " + Reporter.status()); return 1; })
                        .then(ClientCommandManager.literal("status").executes(ctx -> { say("Status: " + Reporter.status()); return 1; }))
                        .then(ClientCommandManager.literal("on").executes(ctx -> { Config.get().enabled = true; Config.save(); Reporter.reset(); say("Reporting is on."); return 1; }))
                        .then(ClientCommandManager.literal("off").executes(ctx -> { Config.get().enabled = false; Config.save(); say("Reporting is off."); return 1; }))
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
