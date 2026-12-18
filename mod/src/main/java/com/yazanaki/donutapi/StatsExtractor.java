package com.yazanaki.donutapi;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Finds stats in the lines of the sidebar. Each stat has one regex with a single capture group; the
 * first line that matches wins. The regexes live in the config file because the server's wording is
 * not something the mod can know in advance: use {@code /donutapi dump} to see the real lines.
 */
public final class StatsExtractor {
    private StatsExtractor() {}

    /** Stat name to the function that turns the captured text into the API's value. */
    private interface Conv { String apply(String s); }

    private static final Map<String, Conv> CONVERTERS = new LinkedHashMap<>();
    static {
        CONVERTERS.put("money", Parse::money);
        CONVERTERS.put("shards", Parse::count);
        CONVERTERS.put("kills", Parse::count);
        CONVERTERS.put("deaths", Parse::count);
        CONVERTERS.put("mobs_killed", Parse::count);
        CONVERTERS.put("broken_blocks", Parse::count);
        CONVERTERS.put("placed_blocks", Parse::count);
        CONVERTERS.put("playtime_ms", Parse::playtimeMs);
    }

    /** Guesses to start from; the config file overrides them per stat. Not verified against the real server. */
    public static Map<String, String> defaultPatterns() {
        Map<String, String> p = new LinkedHashMap<>();
        p.put("money", "(?i)(?:money|balance)\\W*\\$?\\s*([0-9][0-9.,]*\\s*[KMBT]?)\\s*$");
        p.put("shards", "(?i)shards?\\W*([0-9][0-9.,]*\\s*[KMBT]?)\\s*$");
        p.put("kills", "(?i)kills?\\W*([0-9][0-9.,]*\\s*[KMBT]?)\\s*$");
        p.put("deaths", "(?i)deaths?\\W*([0-9][0-9.,]*\\s*[KMBT]?)\\s*$");
        p.put("playtime_ms", "(?i)play\\s?time\\W*((?:\\d+\\s*(?:mo|w|d|h|m|s)\\s*)+)$");
        return p;
    }

    /** API stat names the mod knows how to send. */
    public static boolean known(String stat) { return CONVERTERS.containsKey(stat); }

    /** Stats found in {@code lines}. Lines are plain text (formatting codes already removed). */
    public static Map<String, String> extract(List<String> lines, Map<String, String> patterns) {
        Map<String, String> out = new LinkedHashMap<>();
        for (Map.Entry<String, String> e : patterns.entrySet()) {
            Conv conv = CONVERTERS.get(e.getKey());
            if (conv == null) continue;
            Pattern p;
            try { p = Pattern.compile(e.getValue()); } catch (RuntimeException bad) { continue; }
            for (String line : lines) {
                Matcher m = p.matcher(line);
                if (!m.find() || m.groupCount() < 1) continue;
                String v = conv.apply(m.group(1).trim());
                if (v != null) { out.put(e.getKey(), v); break; }
            }
        }
        return out;
    }
}
