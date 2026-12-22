"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createApp } = require("../src/app");
const { MemoryStore } = require("../src/store/memory");
const { load } = require("../src/config");

const UUID_A = "11111111111111111111111111111111";
const UUID_B = "22222222-2222-2222-2222-222222222222";
const KEY = "alice:s3cret";
const ADMIN = "adminkey";

async function boot({ publicRead = true, now = { t: 1_000_000_000_000 }, fetchImpl } = {}) {
  const config = load({ REPORTER_KEYS: "alice:s3cret", ADMIN_KEY: ADMIN, PUBLIC_READ: String(publicRead), TOKEN_SECRET: "secret-secret" });
  const store = new MemoryStore();
  const app = createApp({ store, config, clock: () => now.t, fetchImpl });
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
  return { call, now, store, config, close: () => server.close() };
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
    assert.deepEqual([r.status, r.body.balance], [200, "n/d"]);
  } finally { t.close(); }
});

test("root and empty reads keep their shape with n/d", async () => {
  const t = await boot();
  try {
    assert.equal((await t.call("GET", "/")).body.status, "ok");
    assert.equal((await t.call("GET", "/v1/stats/Nobody")).body.result.money, "n/d");
    assert.equal((await t.call("GET", "/v1/leaderboards/money/1")).body.result[0].value, "n/d");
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
    assert.equal((await t.call("GET", "/v1/auction/price/diamond")).body.median, "n/d");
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

test("bulk balances: known players with a balance, the rest listed as missing; official-style stats route", async () => {
  const t = await boot();
  try {
    await t.call("POST", "/v1/ingest/balance", { observations: [
      { uuid: UUID_A, name: "Steve", balance: "10" }, { uuid: UUID_B, name: "Alex", balance: "5.5" } ] }, KEY);
    await t.call("POST", "/v1/ingest/player", { players: [{ uuid: "66666666666666666666666666666666", name: "NoMoney", stats: { kills: 1 } }] }, KEY);
    const r = (await t.call("POST", "/v1/balance/bulk", { uuids: [UUID_A, UUID_B, "66666666666666666666666666666666", "55555555555555555555555555555555", "junk"] })).body;
    assert.deepEqual(r.balances.map((b) => [b.name, b.balance]).sort(), [["Alex", "5.50"], ["Steve", "10.00"]]);
    assert.deepEqual(r.missing.sort(), ["55555555555555555555555555555555", "66666666666666666666666666666666"]);
    assert.equal((await t.call("POST", "/v1/balance/bulk", { uuids: [] })).status, 400);
    assert.equal((await t.call("POST", "/v1/balance/bulk", { uuids: "x" })).status, 400);
    assert.deepEqual((await t.call("GET", "/v1/stats/Alex")).body, { status: 200, result: { money: "5.50" } });
  } finally { t.close(); }
});

test("players: partial stat reports merge, are served in the official shape, and rank on leaderboards", async () => {
  const t = await boot();
  try {
    const now = t.now.t;
    let r = await t.call("POST", "/v1/ingest/player", { players: [
      { uuid: UUID_A, name: "Steve", rank: "Donut", stats: { money: "1500000.5", kills: 12, deaths: "3", playtime_ms: 3600000 }, observedAt: now },
      { uuid: UUID_B, name: "Alex", stats: { kills: 40, shards: 7 } },
      { uuid: UUID_B, name: "Alex" },                                   // no stats
      { uuid: UUID_B, name: "Alex", stats: { kills: -1 } } ] }, KEY);
    assert.equal(r.body.accepted, 2);
    assert.deepEqual(r.body.rejected.map((x) => x.error), ["no stats", "bad kills"]);

    // A later report with only shards must not erase kills.
    await t.call("POST", "/v1/ingest/player", { players: [{ uuid: UUID_A, name: "Steve", stats: { shards: 99 } }] }, KEY);
    // An older report changes nothing.
    await t.call("POST", "/v1/ingest/player", { players: [{ uuid: UUID_A, name: "Steve", stats: { kills: 1 }, observedAt: now - 60000 }] }, KEY);

    const p = (await t.call("GET", "/v1/player/steve")).body;
    assert.deepEqual(p.stats, { money: "1500000.50", shards: "99", kills: "12", deaths: "3", playtime_ms: "3600000" });
    assert.equal(p.rank, "Donut");

    assert.deepEqual((await t.call("GET", "/v1/stats/Steve")).body.result,
      { money: "1500000.50", shards: "99", kills: "12", deaths: "3", playtime: "3600000" });

    const lb = (await t.call("GET", "/v1/leaderboards/kills/1")).body.result;
    assert.deepEqual(lb.map((x) => [x.username, x.value]), [["Alex", "40"], ["Steve", "12"]]);
    assert.equal((await t.call("GET", "/v1/leaderboards/money/1")).body.result.length, 1);
    assert.equal((await t.call("GET", "/v1/leaderboards/hugs/1")).status, 400);
  } finally { t.close(); }
});

test("events: stored unconfirmed, deduplicated, own-account rule, balance check, history", async () => {
  const mojang = async (url) => {
    const id = { steve: UUID_A, alex: UUID_B.replace(/-/g, "") }[String(url).split("/").pop().toLowerCase()];
    return id ? { status: 200, json: async () => ({ id }) } : { status: 404, json: async () => ({}) };
  };
  const t = await boot({ fetchImpl: mojang });
  const { issueToken } = require("../src/auth");
  const { checkEvents, prune } = require("../src/jobs");
  const T0 = t.now.t;
  const A = UUID_A, B = UUID_B.replace(/-/g, "");
  const ev = (o) => ({ sender: { name: "Steve" }, receiver: { name: "Alex" }, amount: "100", source: "direct", observedAt: T0, ...o });
  try {
    // History: a change is logged once, a repeat of the same value is not.
    const rep = (uuid, name, money, at) => t.call("POST", "/v1/ingest/player", { players: [{ uuid, name, stats: { money }, observedAt: at }] }, KEY);
    await rep(B, "Alex", "1000", T0 - 60_000);
    await rep(B, "Alex", "1000", T0 - 30_000);
    await rep(B, "Alex", "1300", T0 + 60_000);
    let h = (await t.call("GET", "/v1/history/Alex/money?resolution=raw")).body;
    assert.deepEqual(h.points.map((x) => x.value), ["1000.00", "1300.00"]);

    // Events: needs a player the API can resolve; a player token may only report its own payments.
    assert.equal((await t.call("POST", "/v1/ingest/event", ev({ receiver: { name: "Nobody_" } }), KEY)).status, 422);
    assert.equal((await t.call("POST", "/v1/ingest/event", ev({ source: "other" }), KEY)).status, 400);
    const third = issueToken(t.config, "33333333333333333333333333333333", T0);
    assert.equal((await t.call("POST", "/v1/ingest/event", ev({}), third)).status, 403);
    assert.equal((await t.call("POST", "/v1/ingest/event", ev({ source: "feed", amount: "77" }), third)).status, 200);   // a follower may report the feed
    const sender = issueToken(t.config, A, T0);
    let r = await t.call("POST", "/v1/ingest/event", ev({ amount: "$100", tax: "5", observedAt: T0 + 5000 }), sender);
    assert.deepEqual([r.status, r.body.duplicate], [200, false]);
    r = await t.call("POST", "/v1/ingest/event", ev({ observedAt: T0 + 5600 }), sender);
    assert.equal(r.body.duplicate, true);                         // same payment, within a second
    assert.equal((await t.call("POST", "/v1/ingest/event", ev({ amount: "500", observedAt: T0 + 5000 }), sender)).body.duplicate, false);

    let list = (await t.call("GET", "/v1/events/Alex?source=direct")).body.events;
    assert.deepEqual(list.map((x) => [x.amount, x.status, x.reporterCount]).sort(), [["100.00", "unconfirmed", 1], ["500.00", "unconfirmed", 1]]);
    assert.equal(list[0].reporterId, undefined);

    // Balance check: Alex went 1000 -> 1300 around the events. +100 fits, +500 does not.
    assert.equal(await checkEvents(t.store, t.config, T0 + 60_000), 0);        // too young
    t.now.t = T0 + 20 * 60_000;
    assert.equal(await checkEvents(t.store, t.config, t.now.t), 3);
    list = (await t.call("GET", "/v1/events/Alex?source=direct")).body.events;
    assert.deepEqual(Object.fromEntries(list.map((x) => [x.amount, x.status])), { "100.00": "consistent", "500.00": "contradicted" });

    // Retention drops raw rows and events, never the daily snapshot.
    t.now.t = T0 + 100 * 86_400_000;
    await prune(t.store, t.config, t.now.t);
    assert.equal((await t.call("GET", "/v1/events/Alex")).body.events.length, 0);
    assert.equal((await t.call("GET", "/v1/history/Alex/money?resolution=raw")).body.points.length, 0);
    assert.equal((await t.call("GET", "/v1/history/Alex/money?days=3650")).body.points.length > 0, true);
  } finally { t.close(); }
});

test("sign-in: a Minecraft account proves itself to Mojang, gets a token, and may only report itself", async () => {
  const config = load({ TOKEN_SECRET: "secret-secret", REPORTER_KEYS: "alice:s3cret" });
  const joined = new Set();
  const fetchImpl = async (url) => {
    const u = new URL(url);
    const ok = joined.has(`${u.searchParams.get("username")}|${u.searchParams.get("serverId")}`);
    return ok ? { status: 200, json: async () => ({ id: UUID_A, name: "Steve" }) } : { status: 204, json: async () => ({}) };
  };
  const store = new MemoryStore();
  const app = createApp({ store, config, clock: () => 1_000_000_000_000, fetchImpl });
  const server = await new Promise((r) => { const s = http.createServer(app).listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, key) => {
    const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  try {
    const { serverId } = (await call("POST", "/v1/auth/start")).body;
    // Mojang has not seen Steve join yet.
    let r = await call("POST", "/v1/auth/verify", { serverId, name: "Steve" });
    assert.equal(r.status, 401);
    // A serverId is one try only.
    assert.equal((await call("POST", "/v1/auth/verify", { serverId, name: "Steve" })).status, 400);

    const id2 = (await call("POST", "/v1/auth/start")).body.serverId;
    joined.add(`Steve|${id2}`);
    r = await call("POST", "/v1/auth/verify", { serverId: id2, name: "Steve" });
    assert.equal(r.status, 200);
    assert.equal(r.body.uuid, UUID_A);
    const token = r.body.token;

    r = await call("POST", "/v1/ingest/player", { players: [
      { uuid: UUID_A, name: "Steve", stats: { kills: 5 } },
      { uuid: UUID_B.replace(/-/g, ""), name: "Alex", stats: { kills: 999 } } ] }, token);
    assert.equal(r.body.accepted, 1);
    assert.match(r.body.rejected[0].error, /own stats/);
    assert.equal((await call("GET", "/v1/player/Alex")).body.stats.kills, "n/d");

    assert.equal((await call("POST", "/v1/ingest/player", { players: [{ uuid: UUID_A, name: "Steve", stats: { kills: 5 } }] }, token.slice(0, -1) + (token.endsWith("0") ? "1" : "0"))).status, 401);
    // A trusted reporter key can still report other people.
    r = await call("POST", "/v1/ingest/player", { players: [{ uuid: UUID_B.replace(/-/g, ""), name: "Alex", stats: { kills: 7 } }] }, "alice:s3cret");
    assert.equal(r.body.accepted, 1);
  } finally { server.close(); }
});

test("on-demand lookups: a read queues one, only the claiming player can answer, ?wait returns the fresh balance", async () => {
  const config = load({ TOKEN_SECRET: "secret-secret", REPORTER_KEYS: "alice:s3cret" });
  const store = new MemoryStore();
  const mojang = async (url) => String(url).endsWith("/Alex") ? { status: 200, json: async () => ({ id: "33333333333333333333333333333333" }) } : { status: 404, json: async () => ({}) };
  const app = createApp({ store, config, clock: () => 1_000_000_000_000, fetchImpl: mojang });
  const server = await new Promise((r) => { const s = http.createServer(app).listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, key) => {
    const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  const { issueToken } = require("../src/auth");
  const mod = issueToken(config, UUID_A, 1_000_000_000_000);                       // the mod user, "Steve"
  const other = issueToken(config, UUID_B.replace(/-/g, ""), 1_000_000_000_000);   // a different player
  const ALEX = "33333333333333333333333333333333";
  try {
    // Nobody has reported Alex: the read says so and queues a lookup (twice is still one).
    let r = await call("GET", "/v1/player/Alex");
    assert.deepEqual([r.status, r.body.refreshing], [200, true]);
    await call("GET", "/v1/balance/Alex");

    // A name Mojang does not know is never queued; Bedrock names (leading ".") are.
    r = await call("GET", "/v1/player/Nobody_");
    assert.deepEqual([r.status, r.body.refreshing], [200, false]);
    await call("GET", "/v1/balance/.Demigod3368");

    // Only players can claim, no tab list needed; each name goes to one mod.
    assert.equal((await call("POST", "/v1/work/claim", {}, "alice:s3cret")).status, 403);
    assert.deepEqual((await call("POST", "/v1/work/claim", {}, mod)).body.lookups, [{ name: "Alex" }]);
    assert.deepEqual((await call("POST", "/v1/work/claim", {}, other)).body.lookups, [{ name: ".Demigod3368" }]);
    assert.deepEqual((await call("POST", "/v1/work/claim", {}, other)).body.lookups, []);

    // Someone else cannot answer it; the claimer can, and only with a valid amount.
    assert.equal((await call("POST", "/v1/work/result", { name: "Alex", uuid: ALEX, money: "5" }, other)).status, 403);
    assert.equal((await call("POST", "/v1/work/result", { name: "Alex", uuid: ALEX, money: "lots" }, mod)).status, 400);

    // A reader that waits gets the answer as soon as it is posted.
    const waiting = call("GET", "/v1/balance/Alex?wait=5");
    await new Promise((res) => setTimeout(res, 300));
    assert.equal((await call("POST", "/v1/work/result", { name: "Alex", uuid: ALEX, money: "1234.5" }, mod)).status, 200);
    r = await waiting;
    assert.deepEqual([r.status, r.body.balance, r.body.refreshing], [200, "1234.50", false]);
    assert.equal((await call("POST", "/v1/work/result", { name: "Alex", uuid: ALEX, money: "1" }, mod)).status, 403);  // one answer per claim
    assert.equal((await call("POST", "/v1/work/result", { name: ".Demigod3368", money: "7" }, other)).status, 200);
    assert.equal((await call("GET", "/v1/balance/.Demigod3368")).body.balance, "7.00");
  } finally { server.close(); }
});
