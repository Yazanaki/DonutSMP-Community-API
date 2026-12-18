package com.yazanaki.donutapi;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class ParseTest {
    @Test void moneyIsExact() {
        assertEquals("1234.50", Parse.money("$1,234.5"));
        assertEquals("1500000.00", Parse.money("1.5M"));
        assertEquals("2000000000.00", Parse.money(" $ 2B "));
        assertEquals("0.10", Parse.money("0.1"));
        assertNull(Parse.money("abc"));
        assertNull(Parse.money("-5"));
        assertNull(Parse.money(""));
    }

    @Test void countsAreWholeNumbers() {
        assertEquals("1234", Parse.count("1,234"));
        assertEquals("12500", Parse.count("12.5K"));
        assertNull(Parse.count("n/a"));
    }

    @Test void playtimeToMilliseconds() {
        assertEquals("93784000", Parse.playtimeMs("1d 2h 3m 4s"));
        assertEquals("604800000", Parse.playtimeMs("1w"));
        assertEquals("5400000", Parse.playtimeMs("1h30m"));
        assertNull(Parse.playtimeMs("soon"));
    }

    @Test void stripsFormattingCodes() {
        assertEquals("Money: $5", Parse.stripCodes("\u00a7aMoney: \u00a7f$5"));
    }

    @Test void extractsStatsFromSidebarLines() {
        List<String> lines = List.of("DonutSMP", "Money: $1.5M", "Shards: 1,200", "Kills 15", "Deaths: 3", "Playtime: 2d 4h", "donutsmp.net");
        Map<String, String> got = StatsExtractor.extract(lines, StatsExtractor.defaultPatterns());
        assertEquals("1500000.00", got.get("money"));
        assertEquals("1200", got.get("shards"));
        assertEquals("15", got.get("kills"));
        assertEquals("3", got.get("deaths"));
        assertEquals("187200000", got.get("playtime_ms"));
    }

    @Test void badPatternsAreIgnoredAndUnknownStatsSkipped() {
        Map<String, String> pats = Map.of("money", "([unclosed", "hugs", "(\\d+)");
        assertTrue(StatsExtractor.extract(List.of("Money: 5", "hugs 4"), pats).isEmpty());
    }
}
