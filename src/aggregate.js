"use strict";

const money = require("./money");

/** Median of per-item prices, weighted by stack size so one huge cheap stack is not one vote. */
function priceStats(rows) {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => (a.unitCents > b.unitCents ? 1 : a.unitCents < b.unitCents ? -1 : 0));
  const totalItems = sorted.reduce((n, r) => n + r.count, 0);
  let seen = 0, median = sorted[0].unitCents;
  for (const r of sorted) {
    seen += r.count;
    if (seen * 2 >= totalItems) { median = r.unitCents; break; }
  }
  return {
    lowest: money.format(sorted[0].unitCents),
    median: money.format(median),
    highest: money.format(sorted[sorted.length - 1].unitCents),
    listings: sorted.length,
    items: totalItems,
  };
}

/** Sum of the balances we have for a set of members, plus how complete that number is. */
function sumBalances(members, balances, now, staleMs) {
  const byUuid = new Map(balances.map((b) => [b.uuid, b]));
  let total = 0n, counted = 0, stale = 0, oldest = null;
  for (const m of members) {
    const b = byUuid.get(m.uuid);
    if (!b) continue;
    total += b.cents;
    counted++;
    if (now - b.observedAt > staleMs) stale++;
    if (oldest === null || b.observedAt < oldest) oldest = b.observedAt;
  }
  return {
    total: money.format(total),
    members: members.length,
    counted,                             // members we have any balance for
    missing: members.length - counted,   // members never seen by a reporter
    stale,                               // counted, but older than staleMs
    oldestObservedAt: oldest,
  };
}

module.exports = { priceStats, sumBalances };
