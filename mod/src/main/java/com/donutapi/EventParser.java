package com.donutapi;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Turns one system or feed line into a payment/income event, using only the patterns in the config.
 * A line that matches no pattern is ignored, so player chat is never read. No Minecraft imports: unit tested.
 * Named groups: sender, receiver, amount, tax. {@code self} says which side "You" is.
 */
public final class EventParser {
    private EventParser() {}

    public static final class Rule {
        public String source = "direct";   // "direct" or "feed"
        public String regex = "";
        public String self = "";           // "sender", "receiver" or "": the reporting player's side when the line has no name for it

        public Rule() {}
        Rule(String source, String regex, String self) { this.source = source; this.regex = regex; this.self = self; }
    }

    public record Parsed(String sender, String receiver, String amount, String tax, String source) {}

    private static final String NAME = "(?<%s>\\.?[A-Za-z0-9_]{3,16})";
    private static final String MONEY = "\\$\\s*(?<%s>[0-9][0-9.,]*\\s*[KMBT]?)";   // DonutSMP writes "$ 1B", with a space

    /**
     * Wording seen on DonutSMP so far; everything else (auction, orders, /sell) is unknown until real samples
     * exist, so add rules for it in the config. Check each against real server output before relying on it.
     */
    public static Map<String, Rule> defaultRules() {
        Map<String, Rule> m = new LinkedHashMap<>();
        m.put("paid", new Rule("direct", "(?i)^You paid " + NAME.formatted("receiver") + " " + MONEY.formatted("amount")
                + "(?: \\(\\+" + MONEY.formatted("tax") + " tax\\))?$", "sender"));
        m.put("feedPaid", new Rule("feed", "(?i)^" + NAME.formatted("receiver") + " was paid " + MONEY.formatted("amount")
                + " by " + NAME.formatted("sender") + "$", ""));
        m.put("feedPaid2", new Rule("feed", "(?i)^(?!You paid )" + NAME.formatted("sender") + " paid " + NAME.formatted("receiver") + " "
                + MONEY.formatted("amount") + "$", ""));
        m.put("feedBought", new Rule("feed", "(?i)^" + NAME.formatted("sender") + " bought your .+ for " + MONEY.formatted("amount") + "$", "receiver"));
        return m;
    }

    private static String group(Matcher m, String name) {
        try { return m.group(name); } catch (IllegalArgumentException e) { return null; }
    }

    /** The first rule that matches, or null. {@code self} is the reporting player's own name. */
    public static Parsed parse(String line, String self, Map<String, Rule> rules) {
        if (line == null || self == null) return null;
        String text = Parse.stripCodes(line);
        for (Rule r : rules.values()) {
            if (r == null || r.regex == null || r.regex.isEmpty()) continue;
            Matcher m;
            try { m = Pattern.compile(r.regex).matcher(text); } catch (RuntimeException e) { continue; }
            if (!m.matches()) continue;
            String sender = group(m, "sender"), receiver = group(m, "receiver");
            if ("sender".equals(r.self)) sender = self;
            if ("receiver".equals(r.self)) receiver = self;
            String amount = Parse.money(group(m, "amount") == null ? "" : group(m, "amount").trim());
            String taxText = group(m, "tax");
            String tax = taxText == null ? null : Parse.money(taxText.trim());
            if (sender == null || receiver == null || amount == null || "0.00".equals(amount) || sender.equalsIgnoreCase(receiver)) continue;
            return new Parsed(sender, receiver, amount, tax, "feed".equals(r.source) ? "feed" : "direct");
        }
        return null;
    }
}
