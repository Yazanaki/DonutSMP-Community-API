"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createApp } = require("../src/app");
const { MemoryStore } = require("../src/store/memory");
const { extend } = require("../src/variants/yazanaki");
const { load } = require("../src/config");

const UUID_A = "11111111111111111111111111111111";
const UUID_B = "22222222-2222-2222-2222-222222222222";
const KEY = "alice:s3cret";
const ADMIN = "adminkey";

async function boot({ yazanaki = false, publicRead = true, now = { t: 1_000_000_000_000 } } = {}) {
  const config = load({ REPORTER_KEYS: "alice:s3cret", ADMIN_KEY: ADMIN, PUBLIC_READ: String(publicRead) });
  const store = new MemoryStore();
  const app = createApp({ store, config, extend: yazanaki ? extend : null, clock: () => now.t });
  const server = await new Promise((r) => { const s = http.createServer(app).listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, key) => {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { call, now, close: () => server.close() };
}

test("balances: reporters write, anyone reads, big numbers stay exact", async () => {
  const t = await boot();
  try {
    let r = await t.call("POST", "/v1/ingest/balance", { observations: [{ uuid: UUID_A, name: "Steve", balance: "1234567890123.45" }] });
    assert.equal(r.status, 401);
    r = await t.call("POST", "/v1/ingest/balance", { observations: [{ uuid: UUID_A, name: "Steve", balance: "1234567890123.45" }] }, KEY);
    assert.deepEqual(r.body, { accepted: 1, rejected: [] });
    r = await t.call("GET", "/v1/balance/steve");
    assert.equal(r.body.balance, "1234567890123.45");
    r = await t.call("GET", `/v1/balance/${UUID_A}`);
    assert.equal(r.body.name, "Steve");
    r = await t.call("GET", "/v1/balance/nobody1");
    assert.equal(r.status, 404);
  } finally { t.close(); }
});

test("balances: older observations never overwrite newer ones; bad input is rejected", async () => {
  const t = await boot();
  try {
    const now = t.now.t;
    await t.call("POST", "/v1/ingest/balance", { observations: [{ uuid: UUID_A, name: "Steve", balance: 500, observedAt: now }] }, KEY);
    await t.call("POST", "/v1/ingest/balance", { observations: [{ uuid: UUID_A, name: "Steve", balance: 100, observedAt: now - 5000 }] }, KEY);
    assert.equal((await t.call("GET", "/v1/balance/Steve")).body.balance, "500.00");
    const r = await t.call("POST", "/v1/ingest/balance", { observations: [
      { uuid: "nope", name: "Steve", balance: 1 }, { uuid: UUID_A, name: "Steve", balance: -5 },
      { uuid: UUID_A, name: "Steve", balance: 1, observedAt: now + 10 * 60_000 } ] }, KEY);
    assert.equal(r.body.accepted, 0);
    assert.equal(r.body.rejected.length, 3);
  } finally { t.close(); }
});

test("balances: stale flag after STALE_MS", async () => {
  const t = await boot();
  try {
    await t.call("POST", "/v1/ingest/balance", { observations: [{ uuid: UUID_A, name: "Steve", balance: 1 }] }, KEY);
    assert.equal((await t.call("GET", "/v1/balance/Steve")).body.stale, false);
    t.now.t += 25 * 3600_000;
    assert.equal((await t.call("GET", "/v1/balance/Steve")).body.stale, true);
  } finally { t.close(); }
});

test("auction: stack sizes weight the median, dead listings disappear", async () => {
  const t = await boot();
  try {
    const exp = t.now.t + 3600_000;
    const r = await t.call("POST", "/v1/ingest/auction", { listings: [
      { item: "minecraft:diamond", seller: "Alex", count: 1, price: "100" },
      { item: "diamond", seller: "Bob_", count: 64, price: "3200", expiresAt: exp },   // 50 each
      { item: "diamond", seller: "Cara", count: 10, price: "1000" },                    // 100 each
      { item: "bad item!", seller: "Cara", count: 1, price: 1 } ] }, KEY);
    assert.equal(r.body.accepted, 3);
    assert.equal(r.body.rejected.length, 1);
    const p = (await t.call("GET", "/v1/auction/price/diamond")).body;
    assert.deepEqual([p.lowest, p.median, p.highest, p.listings, p.items], ["50.00", "50.00", "100.00", 3, 75]);
    const list = (await t.call("GET", "/v1/auction/list?item=diamond&sort=unit&limit=2")).body.listings;
    assert.equal(list[0].seller, "Bob_");
    t.now.t += 16 * 60_000;   // past the 15 min listing TTL
    assert.equal((await t.call("GET", "/v1/auction/price/diamond")).status, 404);
  } finally { t.close(); }
});

test("private mode: reads need a key", async () => {
  const t = await boot({ publicRead: false });
  try {
    assert.equal((await t.call("GET", "/v1/balance/top")).status, 401);
    assert.equal((await t.call("GET", "/v1/balance/top", null, KEY)).status, 200);
    assert.equal((await t.call("GET", "/v1/balance/top", null, "alice:wrong")).status, 401);
  } finally { t.close(); }
});

test("yazanaki: members are admin-only and the total covers every member and branch", async () => {
  const t = await boot({ yazanaki: true });
  try {
    const members = { members: [
      { uuid: UUID_A, name: "Steve", branch: "North" },
      { uuid: UUID_B, name: "Alex", branch: "South" },
      { uuid: "33333333333333333333333333333333", name: "Ghost", branch: "South" } ] };
    assert.equal((await t.call("PUT", "/v1/yazanaki/members", members, KEY)).status, 403);
    assert.equal((await t.call("PUT", "/v1/yazanaki/members", members, ADMIN)).body.members, 3);

    await t.call("POST", "/v1/ingest/balance", { observations: [
      { uuid: UUID_A, name: "Steve", balance: "1000000000" },
      { uuid: UUID_B, name: "Alex", balance: "250.50" },
      { uuid: "44444444444444444444444444444444", name: "Outsider", balance: "999" } ] }, KEY);

    const r = (await t.call("GET", "/v1/yazanaki/balance/total")).body;
    assert.equal(r.total, "1000000250.50");          // the outsider is not counted
    assert.equal(r.members, 3);
    assert.equal(r.counted, 2);
    assert.equal(r.missing, 1);                      // Ghost never reported
    assert.equal(r.branches.North.total, "1000000000.00");
    assert.equal(r.branches.South.total, "250.50");
    assert.equal((await t.call("GET", "/v1/yazanaki/balance/branch/south")).body.counted, 1);
    assert.equal((await t.call("GET", "/v1/yazanaki/balance/branch/nowhere")).status, 404);
  } finally { t.close(); }
});

test("yazanaki: stateless sum over a uuid list, and the official-style stats route", async () => {
  const t = await boot({ yazanaki: true });
  try {
    await t.call("POST", "/v1/ingest/balance", { observations: [
      { uuid: UUID_A, name: "Steve", balance: "10" }, { uuid: UUID_B, name: "Alex", balance: "5.5" } ] }, KEY);
    const r = (await t.call("POST", "/v1/yazanaki/balance/sum", { uuids: [UUID_A, UUID_B, "55555555555555555555555555555555", "junk"] })).body;
    assert.deepEqual([r.total, r.members, r.counted, r.missing], ["15.50", 3, 2, 1]);
    assert.equal((await t.call("POST", "/v1/yazanaki/balance/sum", { uuids: "x" })).status, 400);
    assert.deepEqual((await t.call("GET", "/v1/stats/Alex")).body, { status: 200, result: { money: "5.50" } });
  } finally { t.close(); }
});
