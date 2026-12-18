"use strict";

/**
 * Balance check: for each unconfirmed payment old enough, compare the receiver's balance reports just before
 * and just after it. If the balance rose by at least the amount the payment is "consistent"; if both reports
 * exist and it did not, "contradicted". Without a report on each side the event stays unconfirmed and is tried again,
 * until it is older than eventCheckGiveUpMs.
 * shortcut: a receiver who spent money between the two reports looks contradicted; only a second witness settles that.
 */
async function checkEvents(store, config, now) {
  const rows = await store.eventsToCheck(now - config.eventCheckGiveUpMs, now - config.eventCheckAfterMs, 500);
  let changed = 0;
  for (const e of rows) {
    const { before, after } = await store.valueAround(e.receiver.uuid, "money", e.observedAt, config.eventCheckWindowMs);
    if (before === null || after === null) continue;
    await store.setEventStatus(e.id, after - before >= e.amountCents ? "consistent" : "contradicted", now);
    changed++;
  }
  return changed;
}

/** Drops the raw change log and events older than the retention window. Daily snapshots stay. */
async function prune(store, config, now) {
  await store.pruneHistory(now - config.retentionDays * 86_400_000);
}

/** Starts the recurring jobs; returns a function that stops them. */
function schedule(store, config) {
  const run = (fn) => () => fn().catch((e) => console.error("[jobs]", e));
  const a = setInterval(run(() => checkEvents(store, config, Date.now())), 5 * 60_000);
  const b = setInterval(run(() => prune(store, config, Date.now())), 24 * 3_600_000);
  run(() => prune(store, config, Date.now()))();
  return () => { clearInterval(a); clearInterval(b); };
}

module.exports = { checkEvents, prune, schedule };
