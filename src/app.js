"use strict";

const express = require("express");
const money = require("./money");
const V = require("./validate");
const agg = require("./aggregate");
const crypto = require("crypto");
const { INT_STATS } = V;
const { issueToken, identify, requireRole, readAccess, rateLimit } = require("./auth");

const MAX_BALANCES = 50;
const MAX_LISTINGS = 200;
const PAGE_SIZE = 50;

const balanceJson = (b, now, staleMs) => ({
  uuid: b.uuid,
  name: b.name,
  balance: money.format(b.cents),
  observedAt: b.observedAt,
  stale: now - b.observedAt > staleMs,
});

// "n/d" (no data) fills every value the API has nothing for, so responses keep their shape.
const ND = "n/d";
const NO_STATS = () => ({ money: ND, ...Object.fromEntries(INT_STATS.map((k) => [k, ND])) });
const noBalance = (key) => ({ uuid: V.uuid(key) || ND, name: V.uuid(key) ? ND : key, balance: ND, observedAt: ND, stale: ND });

const listingJson = (l) => ({
  item: l.item,
  seller: l.seller,
  count: l.count,
  price: money.format(l.priceCents),
  unitPrice: money.format(l.unitCents),
  expiresAt: l.expiresAt,
  lastSeen: l.lastSeen,
});

/**
 * createApp builds the API.
 */
function createApp({ store, config, clock = Date.now, fetchImpl = fetch }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((req, res, next) => { req.now = clock(); next(); });
  app.use(express.json({ limit: "256kb" }));

  const readLimit = rateLimit({ windowMs: 60_000, max: 120, keyOf: (r) => `r:${(identify(r, config) || {}).id || r.ip}` });
  const writeLimit = rateLimit({ windowMs: 60_000, max: 60, keyOf: (r) => `w:${(r.who && r.who.id) || r.ip}` });
  const ctx = { store, config, clock, readLimit, writeLimit };
  const read = [readLimit, readAccess(config)];
  const report = [requireRole(config, "reporter", "admin", "player"), writeLimit];
  // A player token may only report about its own account; reporter/admin keys may report anyone.
  const mayReport = (who, uuid) => who.role !== "player" || who.uuid === uuid;

  app.get("/", (req, res) => res.json({
    name: "DonutSMP Community API",
    status: "ok",
    note: "Values read n/d (no data) until a mod user has reported them.",
    docs: "https://github.com/Yazanaki/DonutSMP-Community-API/blob/main/docs/API.md",
    routes: ["/health", "/v1/player/:player", "/v1/balance/:player", "/v1/balance/top", "/v1/stats/:player",
      "/v1/lookup/:player", "/v1/leaderboards/:type/:page", "/v1/events/:player", "/v1/history/:player/:stat",
      "/v1/auction/list", "/v1/auction/price/:item"],
    example: { player: { uuid: ND, name: ND, rank: ND, stats: NO_STATS(), observedAt: ND, stale: ND, refreshing: false } },
  }));

  app.get("/health", (req, res) => res.json({ ok: true, time: clock() }));

  // ── Sign-in with a Minecraft account (anyone running the mod) ────────────
  // 1. start: we hand out a one-time serverId.  2. the mod tells Mojang it is joining that serverId
  // (the same call the game makes when joining a server).  3. verify: we ask Mojang "did NAME join
  // serverId?"; if yes, the mod gets a token for that UUID. No password or Minecraft token reaches us.
  const pending = new Map(); // serverId -> expiry
  const authLimit = rateLimit({ windowMs: 60_000, max: 10, keyOf: (r) => `a:${r.ip}` });

  app.post("/v1/auth/start", authLimit, (req, res) => {
    if (!config.tokenSecret) return res.status(503).json({ error: "open sign-up is not enabled on this API" });
    const now = clock();
    for (const [id, exp] of pending) if (exp < now) pending.delete(id);
    if (pending.size > 5000) return res.status(503).json({ error: "busy" });
    const serverId = crypto.randomBytes(16).toString("hex");
    pending.set(serverId, now + 5 * 60_000);
    res.json({ serverId });
  });

  app.post("/v1/auth/verify", authLimit, async (req, res, next) => {
    try {
      if (!config.tokenSecret) return res.status(503).json({ error: "open sign-up is not enabled on this API" });
      const { serverId, name } = req.body || {};
      const nm = V.name(name);
      if (typeof serverId !== "string" || !pending.has(serverId) || !nm) return res.status(400).json({ error: "bad request" });
      const exp = pending.get(serverId);
      pending.delete(serverId);                                  // one try per serverId
      if (exp < clock()) return res.status(400).json({ error: "expired, start again" });
      const url = `https://sessionserver.mojang.com/session/minecraft/hasJoined?username=${encodeURIComponent(nm)}&serverId=${serverId}`;
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
      if (r.status !== 200) return res.status(401).json({ error: "Mojang did not confirm this account" });
      const j = await r.json();
      const uuid = V.uuid(j && j.id);
      if (!uuid || !j.name) return res.status(401).json({ error: "Mojang did not confirm this account" });
      res.json({ token: issueToken(config, uuid, clock()), uuid, name: j.name });
    } catch (e) { next(e); }
  });

  // ── On-demand lookups ───────────────────────────────────────────────────
  // A read of a player nobody has reported recently queues a lookup. A mod that opted in claims it,
  // runs /bal for that name and posts the answer. The queue lives in memory: a restart just forgets it.
  const wanted = new Map();    // lowercase name -> { name, uuid, at }
  const claimed = new Map();   // lowercase name -> { by (uuid), name, uuid, at }
  // The balance command takes a name, but the store is keyed by UUID, so the API resolves it (the mod needs no tab list).
  // Bedrock names start with "." and have no Mojang account: they get a stable made-up id from the name.
  // shortcut: Bedrock ids are not the real Floodgate ones, so they never merge with that player's own reports.
  const uuidCache = new Map();
  const resolveUuid = async (nm) => {
    const k = nm.toLowerCase();
    if (uuidCache.has(k)) return uuidCache.get(k);
    let id = null;
    if (nm.startsWith(".")) id = crypto.createHash("sha1").update("bedrock:" + k).digest("hex").slice(0, 32);
    else {
      try {
        const r = await fetchImpl(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(nm)}`, { signal: AbortSignal.timeout(5000) });
        if (r.status === 200) id = V.uuid((await r.json()).id);
      } catch { /* Mojang down: no lookup queued this time */ }
    }
    if (id && uuidCache.size < 5000) uuidCache.set(k, id);
    return id;
  };
  const sweepLookups = (now) => {
    for (const [k, v] of wanted) if (now - v.at > 120_000) wanted.delete(k);
    for (const [k, v] of claimed) if (now - v.at > 60_000) claimed.delete(k);
  };
  const playerOnly = [requireRole(config, "player"), writeLimit];

  // Hands one queued name (with its UUID) to the asking mod and marks it theirs.
  app.post("/v1/work/claim", ...playerOnly, async (req, res) => {
    const now = clock();
    sweepLookups(now);
    const out = [];
    for (const [k, w] of wanted) {
      wanted.delete(k);
      claimed.set(k, { by: req.who.uuid, name: w.name, uuid: w.uuid, at: now });
      out.push({ name: w.name });
      break;
    }
    res.json({ lookups: out });
  });

  // Only the mod that claimed a name may answer it, and only about that name.
  app.post("/v1/work/result", ...playerOnly, async (req, res, next) => {
    try {
      const b = req.body || {};
      const k = typeof b.name === "string" ? b.name.toLowerCase() : "";
      const c = claimed.get(k);
      if (!c || c.by !== req.who.uuid) return res.status(403).json({ error: "this lookup was not claimed by you" });
      const r = V.playerObservation({ uuid: c.uuid, name: c.name, stats: { money: b.money } }, clock());
      if (r.error) return res.status(400).json({ error: r.error });
      claimed.delete(k);
      await save(r.value, req.who.id);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  // ── Players: stats, balance, online ─────────────────────────────────────
  const isStale = (p, now) => now - p.observedAt > config.staleMs;
  const statsJson = (p) => {
    const out = {};
    if (p.cents !== null) out.money = money.format(p.cents);
    for (const k of INT_STATS) if (p.stats[k] !== undefined) out[k] = p.stats[k].toString();
    return out;
  };
  // With `req`, a lookup by name that finds nothing (or old money) asks a mod for a fresh /bal, and
  // ?wait=N (seconds, max 10) holds the answer until it arrives.
  const findPlayer = async (key, req) => {
    const id = V.uuid(key);
    const nm = id ? null : V.name(key);
    if (!id && !nm) return { bad: true };
    let player = id ? await store.getPlayer(id) : await store.getPlayerByName(nm);
    let refreshing = false;
    const now = clock();
    if (req && nm && config.lookups && (!player || player.cents === null || now - player.observedAt > config.refreshAfterMs)) {
      refreshing = true;
      sweepLookups(now);
      const k = nm.toLowerCase();
      if (!wanted.has(k) && !claimed.has(k) && wanted.size < 200) {
        const uuid = await resolveUuid(nm);
        if (uuid) wanted.set(k, { name: nm, uuid, at: now });
        else refreshing = false;
      }
      const end = Date.now() + Math.min(Math.max(Number(req.query.wait) || 0, 0), 10) * 1000;
      while (Date.now() < end) {
        await new Promise((r) => setTimeout(r, 250));
        const fresh = await store.getPlayerByName(nm);
        if (fresh && fresh.cents !== null && fresh.observedAt >= now) { player = fresh; refreshing = false; break; }
      }
    }
    return { player, refreshing };
  };
  // One place that stores an observation, so every route also keeps the change history.
  const save = async (o, reporterId) => {
    const prev = await store.getPlayer(o.uuid);
    await store.upsertPlayer(o, reporterId);
    if (prev && prev.observedAt > o.observedAt) return;                  // an older report changes nothing
    const entries = [];
    for (const [stat, value] of Object.entries(o.stats)) {
      const old = stat === "money" ? prev && prev.cents : prev && prev.stats[stat];
      if (old === null || old === undefined || old !== value) entries.push({ stat, value });
    }
    if (entries.length) await store.logStats(o.uuid, entries, o.observedAt);
  };

  // The whole picture of one player.
  app.get("/v1/player/:player", ...read, async (req, res, next) => {
    try {
      const { bad, player: p, refreshing } = await findPlayer(req.params.player, req);
      if (bad) return res.status(400).json({ error: "player must be a uuid or a username" });
      if (!p) return res.json({ uuid: V.uuid(req.params.player) || ND, name: V.uuid(req.params.player) ? ND : req.params.player,
        rank: ND, stats: NO_STATS(), observedAt: ND, stale: ND, refreshing });
      const now = clock();
      res.json({ uuid: p.uuid, name: p.name, rank: p.rank,
        stats: statsJson(p), observedAt: p.observedAt, stale: isStale(p, now), refreshing });
    } catch (e) { next(e); }
  });

  // Balance routes (kept simple for bots that only want money).
  app.get("/v1/balance/top", ...read, async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
      const now = clock();
      const rows = await store.leaderboard("money", 0, limit);
      res.json({ players: rows.length ? rows.map(({ player }) => balanceJson(player, now, config.staleMs)) : [noBalance(ND)] });
    } catch (e) { next(e); }
  });

  app.get("/v1/balance/:player", ...read, async (req, res, next) => {
    try {
      const { bad, player: p, refreshing } = await findPlayer(req.params.player, req);
      if (bad) return res.status(400).json({ error: "player must be a uuid or a username" });
      if (!p || p.cents === null) return res.json({ ...noBalance(req.params.player), refreshing });
      res.json({ ...balanceJson(p, clock(), config.staleMs), refreshing });
    } catch (e) { next(e); }
  });

  // Many players at once, for bots that track a list (a team, a clan, a Discord server's members).
  app.post("/v1/balance/bulk", ...read, async (req, res, next) => {
    try {
      const list = req.body && req.body.uuids;
      if (!Array.isArray(list) || list.length === 0 || list.length > 1000) {
        return res.status(400).json({ error: "uuids must be an array of 1-1000" });
      }
      const uuids = [...new Set(list.map(V.uuid).filter(Boolean))];
      const now = clock();
      const found = await store.getBalances(uuids);
      const have = new Set(found.map((p) => p.uuid));
      res.json({ balances: found.map((p) => balanceJson(p, now, config.staleMs)), missing: uuids.filter((u) => !have.has(u)) });
    } catch (e) { next(e); }
  });

  // Official-API-shaped routes, so existing code written for the official API can point here.
  // Values are strings like the official API's. Only what reporters have seen is present.
  app.get("/v1/stats/:player", ...read, async (req, res, next) => {
    try {
      const { bad, player: p, refreshing } = await findPlayer(req.params.player, req);
      if (bad) return res.status(400).json({ status: 400, message: "bad username" });
      if (!p) return res.json({ status: 200, result: { ...NO_STATS(), playtime: ND }, refreshing });
      const { playtime_ms: ms, ...rest } = statsJson(p);
      res.json({ status: 200, result: { ...rest, ...(ms !== undefined ? { playtime: ms } : {}) } });
    } catch (e) { next(e); }
  });

  app.get("/v1/lookup/:player", ...read, async (req, res, next) => {
    try {
      const { bad, player: p } = await findPlayer(req.params.player);
      if (bad) return res.status(400).json({ status: 400, message: "bad username" });
      if (!p) return res.json({ status: 200, result: { username: V.uuid(req.params.player) ? ND : req.params.player, uuid: V.uuid(req.params.player) || ND, rank: ND } });
      res.json({ status: 200, result: { username: p.name, uuid: p.uuid, ...(p.rank ? { rank: p.rank } : {}) } });
    } catch (e) { next(e); }
  });

  app.get("/v1/leaderboards/:type/:page", ...read, async (req, res, next) => {
    try {
      const type = req.params.type === "playtime" ? "playtime_ms" : req.params.type;
      if (type !== "money" && !INT_STATS.includes(type)) return res.status(400).json({ status: 400, message: "unknown leaderboard" });
      const page = Math.max(parseInt(req.params.page, 10) || 1, 1);
      const rows = await store.leaderboard(type, (page - 1) * PAGE_SIZE, PAGE_SIZE);
      res.json({ status: 200, result: rows.length ? rows.map(({ player, value }) => ({
        username: player.name, uuid: player.uuid, value: type === "money" ? money.format(value) : value.toString() })) : [{ username: ND, uuid: ND, value: ND }] });
    } catch (e) { next(e); }
  });

  // Reporters send what their client saw. Stats are optional per player; only the ones sent change.
  app.post("/v1/ingest/player", ...report, async (req, res, next) => {
    try {
      const list = req.body && req.body.players;
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_BALANCES) {
        return res.status(400).json({ error: `players must be 1-${MAX_BALANCES} items` });
      }
      const now = clock();
      let accepted = 0;
      const rejected = [];
      for (let i = 0; i < list.length; i++) {
        const r = V.playerObservation(list[i], now);
        if (r.error) { rejected.push({ index: i, error: r.error }); continue; }
        if (!mayReport(req.who, r.value.uuid)) { rejected.push({ index: i, error: "players may only report their own stats" }); continue; }
        await save(r.value, req.who.id);
        accepted++;
      }
      res.json({ accepted, rejected });
    } catch (e) { next(e); }
  });

  // Money only: the same as /v1/ingest/player with just stats.money.
  app.post("/v1/ingest/balance", ...report, async (req, res, next) => {
    try {
      const list = req.body && req.body.observations;
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_BALANCES) {
        return res.status(400).json({ error: `observations must be 1-${MAX_BALANCES} items` });
      }
      const now = clock();
      let accepted = 0;
      const rejected = [];
      for (let i = 0; i < list.length; i++) {
        const o = list[i] || {};
        const r = V.playerObservation({ uuid: o.uuid, name: o.name, stats: { money: o.balance }, observedAt: o.observedAt }, now);
        if (r.error) { rejected.push({ index: i, error: r.error }); continue; }
        if (!mayReport(req.who, r.value.uuid)) { rejected.push({ index: i, error: "players may only report their own stats" }); continue; }
        await save(r.value, req.who.id);
        accepted++;
      }
      res.json({ accepted, rejected });
    } catch (e) { next(e); }
  });

  // ── Payments and income events ──────────────────────────────────────────
  // Stored at once as "unconfirmed"; the balance-check job (jobs.js) sets consistent/contradicted later.
  // A player token may report a direct payment only if it is the sender or the receiver (its own account);
  // feed lines are what a follower saw about someone else.
  app.post("/v1/ingest/event", ...report, async (req, res, next) => {
    try {
      const r = V.event(req.body, clock());
      if (r.error) return res.status(400).json({ error: r.error });
      const e = r.value;
      for (const side of [e.sender, e.receiver]) {
        side.uuid = side.uuid || await resolveUuid(side.name);
        if (!side.uuid) return res.status(422).json({ error: `could not resolve ${side.name} to a player id` });
      }
      if (req.who.role === "player" && e.source === "direct" && req.who.uuid !== e.sender.uuid && req.who.uuid !== e.receiver.uuid) {
        return res.status(403).json({ error: "a direct payment can only be reported by its sender or receiver" });
      }
      const out = await store.addEvent(e, req.who.id, config.eventWindowMs);
      res.json({ id: out.id, duplicate: out.duplicate });
    } catch (e) { next(e); }
  });

  // Newest first, for one player (as sender or receiver). There is deliberately no filter by a second player.
  app.get("/v1/events/:player", ...read, async (req, res, next) => {
    try {
      const { bad, player: p } = await findPlayer(req.params.player);
      if (bad) return res.status(400).json({ error: "player must be a uuid or a username" });
      if (!p) return res.json({ events: [] });
      const source = ["direct", "feed"].includes(req.query.source) ? req.query.source : null;
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
      const rows = await store.playerEvents(p.uuid, { source, limit });
      res.json({ events: rows.map((x) => ({
        id: x.id, sender: x.sender, receiver: x.receiver, amount: money.format(x.amountCents),
        tax: x.taxCents === null ? null : money.format(x.taxCents), source: x.source, status: x.status,
        reporterCount: x.reporterCount, observedAt: x.observedAt, checkedAt: x.checkedAt })) });
    } catch (e) { next(e); }
  });

  // A stat over time: ?resolution=daily (kept for good, default) or raw (last RETENTION_DAYS), ?days=N.
  app.get("/v1/history/:player/:stat", ...read, async (req, res, next) => {
    try {
      const stat = req.params.stat === "playtime" ? "playtime_ms" : req.params.stat;
      if (stat !== "money" && !INT_STATS.includes(stat)) return res.status(400).json({ error: "unknown stat" });
      const { bad, player: p } = await findPlayer(req.params.player);
      if (bad) return res.status(400).json({ error: "player must be a uuid or a username" });
      if (!p) return res.json({ uuid: V.uuid(req.params.player) || ND, name: V.uuid(req.params.player) ? ND : req.params.player, stat, resolution: ND, points: [] });
      const daily = req.query.resolution !== "raw";
      const maxDays = daily ? 3650 : config.retentionDays;
      const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), maxDays);
      const rows = await store.history(p.uuid, stat, { daily, since: clock() - days * 86_400_000, limit: 1000 });
      const fmt = (v) => (stat === "money" ? money.format(v) : v.toString());
      res.json({ uuid: p.uuid, name: p.name, stat, resolution: daily ? "daily" : "raw", points: rows.map((r) => ({ at: r.at, value: fmt(r.value) })) });
    } catch (e) { next(e); }
  });

  // ── Auction house ───────────────────────────────────────────────────────
  app.get("/v1/auction/list", ...read, async (req, res, next) => {
    try {
      const item = req.query.item ? V.item(String(req.query.item)) : null;
      if (req.query.item && !item) return res.status(400).json({ error: "bad item" });
      const sort = ["price", "unit", "recent"].includes(req.query.sort) ? req.query.sort : "unit";
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
      const rows = await store.queryListings({ item, sort, limit, now: clock(), ttl: config.listingTtlMs });
      res.json({ listings: rows.map(listingJson) });
    } catch (e) { next(e); }
  });

  app.get("/v1/auction/price/:item", ...read, async (req, res, next) => {
    try {
      const item = V.item(req.params.item);
      if (!item) return res.status(400).json({ error: "bad item" });
      const stats = agg.priceStats(await store.unitPrices(item, clock(), config.listingTtlMs));
      if (!stats) return res.json({ item, lowest: ND, median: ND, highest: ND, listings: ND, items: ND });
      res.json({ item, ...stats });
    } catch (e) { next(e); }
  });

  app.post("/v1/ingest/auction", ...report, async (req, res, next) => {
    try {
      const list = req.body && req.body.listings;
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_LISTINGS) {
        return res.status(400).json({ error: `listings must be 1-${MAX_LISTINGS} items` });
      }
      const good = [];
      const rejected = [];
      list.forEach((o, index) => {
        const r = V.listing(o);
        if (r.error) rejected.push({ index, error: r.error }); else good.push(r.value);
      });
      const now = clock();
      await store.upsertListings(good, req.who.id, now);
      store.prune(now, config.listingTtlMs).catch(() => {});
      res.json({ accepted: good.length, rejected });
    } catch (e) { next(e); }
  });

  app.use((req, res) => res.status(404).json({ error: "not found" }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "invalid JSON" });
    console.error("[api]", err);
    res.status(500).json({ error: "internal error" });
  });
  return app;
}

module.exports = { createApp };
