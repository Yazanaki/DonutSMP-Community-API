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

module.exports = { priceStats };
