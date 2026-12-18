"use strict";

// Money is BigInt cents everywhere inside the API and a decimal string ("1234.50") on the wire,
// so large balances (billions) never lose precision as floats.

const MAX_CENTS = 10n ** 18n;

function parse(value) {
  let s;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    s = value.toFixed(2);
  } else if (typeof value === "string") {
    s = value.trim().replace(/[$,\s]/g, "");
  } else return null;

  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const cents = BigInt(m[2]) * 100n + BigInt((m[3] || "").padEnd(2, "0") || "0");
  const out = m[1] ? -cents : cents;
  if (out < 0n || out > MAX_CENTS) return null;
  return out;
}

function format(cents) {
  const c = BigInt(cents);
  const whole = c / 100n;
  const frac = (c % 100n).toString().padStart(2, "0");
  return `${whole}.${frac}`;
}

module.exports = { parse, format, MAX_CENTS };
