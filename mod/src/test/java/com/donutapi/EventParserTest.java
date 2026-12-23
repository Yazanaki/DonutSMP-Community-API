package com.donutapi;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class EventParserTest {
    private static final java.util.Map<String, EventParser.Rule> RULES = EventParser.defaultRules();

    @Test void ownPaymentWithTax() {
        var e = EventParser.parse("You paid Alex_1 $1,500 (+$75 tax)", "Steve", RULES);
        assertEquals(new EventParser.Parsed("Steve", "Alex_1", "1500.00", "75.00", "direct"), e);
    }

    @Test void ownPaymentWithoutTaxAndBedrockName() {
        var e = EventParser.parse("\u00a7aYou paid .Demigod3368 $2.5M", "Steve", RULES);
        assertEquals(new EventParser.Parsed("Steve", ".Demigod3368", "2500000.00", null, "direct"), e);
    }

    @Test void feedLinesAreTaggedFeed() {
        assertEquals(new EventParser.Parsed("Bob_", "Alex_1", "10.00", null, "feed"),
                EventParser.parse("Alex_1 was paid $10 by Bob_", "Steve", RULES));
        assertEquals(new EventParser.Parsed("Bob_", "Steve", "4200.00", null, "feed"),
                EventParser.parse("Bob_ bought your diamond_sword for $4,200", "Steve", RULES));
    }

    @Test void realDonutSmpWordingHasASpaceAfterTheDollarSign() {
        assertEquals(new EventParser.Parsed(".DonutIRS", "NeeIsNee", "1000000000.00", null, "feed"),
                EventParser.parse("NeeIsNee was paid $ 1B by .DonutIRS", "Steve", RULES));
        assertEquals(new EventParser.Parsed("NeeIsNee", ".DonutIRS", "50000000000.00", null, "feed"),
                EventParser.parse("NeeIsNee paid .DonutIRS $ 50B", "Steve", RULES));
        assertEquals(new EventParser.Parsed("Steve", "Alex_1", "1500.00", "75.00", "direct"),
                EventParser.parse("You paid Alex_1 $ 1,500 (+$ 75 tax)", "Steve", RULES));
    }

    @Test void chatAndUnknownLinesAreIgnored() {
        assertNull(EventParser.parse("<Bob_> You paid Alex_1 $5", "Steve", RULES));       // a chat prefix breaks the anchored match
        assertNull(EventParser.parse("Bob_: Alex_1 was paid $10 by Bob_", "Steve", RULES));
        assertNull(EventParser.parse("You paid Alex_1 $0", "Steve", RULES));
        assertNull(EventParser.parse("You paid Steve $5", "Steve", RULES));              // paying yourself is not an event
        assertNull(EventParser.parse("hello", "Steve", RULES));
    }

    @Test void badRuleIsSkipped() {
        var rules = new java.util.LinkedHashMap<>(RULES);
        rules.put("broken", new EventParser.Rule());
        rules.get("broken").regex = "([unclosed";
        assertNotNull(EventParser.parse("You paid Alex_1 $5", "Steve", rules));
    }
}
