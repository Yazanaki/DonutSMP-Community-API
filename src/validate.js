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

module.exports = { uuid, name, item, balanceObservation, listing };
