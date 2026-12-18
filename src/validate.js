"use strict";

const money = require("./money");

const UUID_RE = /^[0-9a-f]{32}$/;
const NAME_RE = /^\.?[A-Za-z0-9_]{3,16}$/; // leading "." is a Bedrock/Floodgate name
const ITEM_RE = /^[a-z0-9_:./-]{1,64}$/;

function uuid(v) {
  if (typeof v !== "string") return null;
  const s = v.replace(/-/g, "").toLowerCase();
  return UUID_RE.test(s) ? s : null;
}

function name(v) {
  return typeof v === "string" && NAME_RE.test(v) ? v : null;
}

function item(v) {
  if (typeof v !== "string") return null;
  const s = v.toLowerCase().replace(/^minecraft:/, "");
  return ITEM_RE.test(s) ? s : null;
}

/** One balance observation from a reporter. Returns {value} or {error}. */
function balanceObservation(o, now) {
  if (!o || typeof o !== "object") return { error: "not an object" };
  const id = uuid(o.uuid);
  const nm = name(o.name);
  if (!id) return { error: "bad uuid" };
  if (!nm) return { error: "bad name" };
  const cents = money.parse(o.balance);
  if (cents === null) return { error: "bad balance" };
  let observedAt = now;
  if (o.observedAt !== undefined) {
    observedAt = Number(o.observedAt);
    if (!Number.isFinite(observedAt) || observedAt > now + 60_000 || observedAt < now - 7 * 86_400_000) {
      return { error: "bad observedAt" };
    }
  }
  return { value: { uuid: id, name: nm, cents, observedAt: Math.floor(observedAt) } };
}

// Whole-number stats the mod can read; all non-negative. playtime is in milliseconds like the official API.
// *_income stats are running totals in cents, like money.
const INT_STATS = ["shards", "kills", "deaths", "mobs_killed", "broken_blocks", "placed_blocks", "playtime_ms", "ah_income", "order_income", "sell_income"];
const RANK_RE = /^[A-Za-z0-9_ +-]{1,32}$/;

/** A player's stats from a reporter; every stat is optional but at least one must be present. */
function playerObservation(o, now) {
  if (!o || typeof o !== "object") return { error: "not an object" };
  const id = uuid(o.uuid);
  const nm = name(o.name);
  if (!id) return { error: "bad uuid" };
  if (!nm) return { error: "bad name" };
  const stats = {};
  const src = o.stats && typeof o.stats === "object" ? o.stats : {};
  if (src.money !== undefined) {
    const cents = money.parse(src.money);
    if (cents === null) return { error: "bad money" };
    stats.money = cents;
  }
  for (const k of INT_STATS) {
    if (src[k] === undefined) continue;
    const v = typeof src[k] === "string" && /^\d{1,18}$/.test(src[k]) ? BigInt(src[k])
      : Number.isSafeInteger(src[k]) && src[k] >= 0 ? BigInt(src[k]) : null;
    if (v === null) return { error: `bad ${k}` };
    stats[k] = v;
  }
  let rank = null;
  if (o.rank !== undefined && o.rank !== null) {
    if (typeof o.rank !== "string" || !RANK_RE.test(o.rank)) return { error: "bad rank" };
    rank = o.rank;
  }
  if (!Object.keys(stats).length && rank === null) return { error: "no stats" };
  let observedAt = now;
  if (o.observedAt !== undefined) {
    observedAt = Number(o.observedAt);
    if (!Number.isFinite(observedAt) || observedAt > now + 60_000 || observedAt < now - 7 * 86_400_000) {
      return { error: "bad observedAt" };
    }
  }
  return { value: { uuid: id, name: nm, rank, stats, observedAt: Math.floor(observedAt) } };
}

const SOURCES = ["direct", "feed"];

/** One payment or income event as a reporter saw it. Parties are names (UUID optional); the API resolves the rest. */
function event(o, now) {
  if (!o || typeof o !== "object") return { error: "not an object" };
  const party = (p) => {
    if (!p || typeof p !== "object") return null;
    const nm = name(p.name);
    const id = p.uuid === undefined ? null : uuid(p.uuid);
    if (!nm || (p.uuid !== undefined && !id)) return null;
    return { name: nm, uuid: id };
  };
  const sender = party(o.sender), receiver = party(o.receiver);
  if (!sender) return { error: "bad sender" };
  if (!receiver) return { error: "bad receiver" };
  if (sender.name.toLowerCase() === receiver.name.toLowerCase()) return { error: "sender and receiver are the same" };
  const amount = money.parse(o.amount);
  if (amount === null || amount === 0n) return { error: "bad amount" };
  let tax = null;
  if (o.tax !== undefined && o.tax !== null) {
    tax = money.parse(o.tax);
    if (tax === null) return { error: "bad tax" };
  }
  if (!SOURCES.includes(o.source)) return { error: "source must be direct or feed" };
  let observedAt = now;
  if (o.observedAt !== undefined) {
    observedAt = Number(o.observedAt);
    if (!Number.isFinite(observedAt) || observedAt > now + 60_000 || observedAt < now - 7 * 86_400_000) return { error: "bad observedAt" };
  }
  return { value: { sender, receiver, amountCents: amount, taxCents: tax, source: o.source, observedAt: Math.floor(observedAt) } };
}

function listing(o) {
  if (!o || typeof o !== "object") return { error: "not an object" };
  const it = item(o.item);
  const seller = name(o.seller);
  const count = Number(o.count);
  const price = money.parse(o.price);
  if (!it) return { error: "bad item" };
  if (!seller) return { error: "bad seller" };
  if (!Number.isInteger(count) || count < 1 || count > 100_000) return { error: "bad count" };
  if (price === null || price === 0n) return { error: "bad price" };
  let expiresAt = null;
  if (o.expiresAt !== undefined && o.expiresAt !== null) {
    expiresAt = Number(o.expiresAt);
    if (!Number.isFinite(expiresAt)) return { error: "bad expiresAt" };
    expiresAt = Math.floor(expiresAt);
  }
  return {
    value: {
      item: it,
      seller,
      count,
      priceCents: price,                       // total price for the stack
      unitCents: price / BigInt(count),        // per item, rounded down
      expiresAt,
    },
  };
}

module.exports = { uuid, name, item, balanceObservation, playerObservation, event, listing, INT_STATS };
