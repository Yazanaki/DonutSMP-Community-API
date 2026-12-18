package com.yazanaki.donutapi;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Turns the text the game shows into the plain numbers the API takes. No Minecraft imports, so it is unit tested. */
public final class Parse {
    private Parse() {}

    private static final Pattern NUMBER = Pattern.compile("^\\s*\\$?\\s*([0-9][0-9,]*(?:\\.[0-9]+)?)\\s*([KkMmBbTt])?\\s*$");
    private static final Pattern TIME_PART = Pattern.compile("(\\d+)\\s*(mo|w|d|h|m|s)", Pattern.CASE_INSENSITIVE);

    private static BigDecimal multiplier(String suffix) {
        if (suffix == null) return BigDecimal.ONE;
        return switch (suffix.toLowerCase(Locale.ROOT)) {
            case "k" -> BigDecimal.valueOf(1_000L);
            case "m" -> BigDecimal.valueOf(1_000_000L);
            case "b" -> BigDecimal.valueOf(1_000_000_000L);
            case "t" -> BigDecimal.valueOf(1_000_000_000_000L);
            default -> BigDecimal.ONE;
        };
    }

    private static BigDecimal number(String text) {
        if (text == null) return null;
        Matcher m = NUMBER.matcher(text);
        if (!m.matches()) return null;
        return new BigDecimal(m.group(1).replace(",", "")).multiply(multiplier(m.group(2)));
    }

    /** "$1,234.5", "1.5M" to "1500000.00" (two places, exact). Null when it is not a money amount. */
    public static String money(String text) {
        BigDecimal v = number(text);
        return v == null ? null : v.setScale(2, RoundingMode.DOWN).toPlainString();
    }

    /** "1,234" or "12.5K" to a whole number string. Null when it is not a count. */
    public static String count(String text) {
        BigDecimal v = number(text);
        return v == null ? null : v.setScale(0, RoundingMode.DOWN).toPlainString();
    }

    /** "1d 2h 3m 4s" (units mo, w, d, h, m, s; a month is 30 days) to milliseconds. Null when no unit is found. */
    public static String playtimeMs(String text) {
        if (text == null) return null;
        Matcher m = TIME_PART.matcher(text);
        long total = 0;
        boolean any = false;
        while (m.find()) {
            any = true;
            long n = Long.parseLong(m.group(1));
            long unit = switch (m.group(2).toLowerCase(Locale.ROOT)) {
                case "mo" -> 30L * 86_400_000L;
                case "w" -> 7L * 86_400_000L;
                case "d" -> 86_400_000L;
                case "h" -> 3_600_000L;
                case "m" -> 60_000L;
                default -> 1_000L;
            };
            total += n * unit;
        }
        return any ? Long.toString(total) : null;
    }

    /** Removes Minecraft formatting codes (the section sign and the letter or digit after it). */
    public static String stripCodes(String s) {
        return s == null ? "" : s.replaceAll("\u00a7.", "").trim();
    }
}
