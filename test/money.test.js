"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const money = require("../src/money");

test("parse and format round-trip without float error", () => {
  assert.equal(money.format(money.parse("5,000,000.37")), "5000000.37");
  assert.equal(money.format(money.parse(0.1 + 0.2)), "0.30");
  assert.equal(money.format(money.parse("$12")), "12.00");
});

test("parse rejects junk, negatives and absurd values", () => {
  for (const bad of ["abc", "-1", "1.234", "", NaN, Infinity, null, {}, "9".repeat(30)]) {
    assert.equal(money.parse(bad), null, String(bad));
  }
});
