package com.donutapi;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import net.fabricmc.loader.api.FabricLoader;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** config/donutapi.json. The token is stored here in plain text, like any launcher's saved login. */
public final class Config {
    /** Set this to the public API's address before publishing the mod, so players need no setup. */
    public static final String DEFAULT_API_URL = "";

    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
    private static Config instance = new Config();

    public String apiUrl = DEFAULT_API_URL;
    public boolean enabled = true;
    public String token = "";
    public List<String> serverAddresses = List.of("donutsmp.net");
    public Map<String, String> patterns = StatsExtractor.defaultPatterns();
    public String rankPattern = "";   // optional: one capture group, matched against the sidebar lines
    // On-demand lookups of other players' balances (see Lookup). On by default: it runs a command for you, only when the API asks.
    public boolean lookups = true;
    public String lookupCommand = "bal {name}";
    /** One capture group: the amount in the command's reply. A guess; check it with the server's real reply. */
    public String lookupPattern = "(?i)balance\\W*\\$?\\s*([0-9][0-9.,]*\\s*[KMBT]?)";

    public static Config get() { return instance; }

    public static synchronized void load() {
        Path file = file();
        if (Files.exists(file)) {
            try (Reader r = Files.newBufferedReader(file)) {
                Config c = GSON.fromJson(r, Config.class);
                if (c != null) {
                    if (c.patterns == null) c.patterns = new LinkedHashMap<>();
                    // Stats the file does not mention keep their defaults.
                    StatsExtractor.defaultPatterns().forEach(c.patterns::putIfAbsent);
                    if (c.serverAddresses == null || c.serverAddresses.isEmpty()) c.serverAddresses = List.of("donutsmp.net");
                    instance = c;
                }
            } catch (IOException | RuntimeException e) {
                Log.warn("could not read " + file + ": " + e.getMessage());
            }
        }
        save();
    }

    public static synchronized void save() {
        try (Writer w = Files.newBufferedWriter(file())) {
            GSON.toJson(instance, w);
        } catch (IOException e) {
            Log.warn("could not write config: " + e.getMessage());
        }
    }

    private static Path file() { return FabricLoader.getInstance().getConfigDir().resolve("donutapi.json"); }

    /** The API address without a trailing slash, or "" when none is set or it is not HTTPS (localhost may use HTTP). */
    public String api() {
        String u = apiUrl == null ? "" : apiUrl.trim().replaceAll("/+$", "");
        if (u.startsWith("https://") || u.startsWith("http://localhost") || u.startsWith("http://127.0.0.1")) return u;
        return "";
    }

    public boolean isServer(String address) {
        if (address == null) return false;
        String a = address.toLowerCase(java.util.Locale.ROOT).replaceAll(":\\d+$", "");
        for (String s : serverAddresses) {
            String t = s.toLowerCase(java.util.Locale.ROOT);
            if (a.equals(t) || a.endsWith("." + t)) return true;
        }
        return false;
    }
}
