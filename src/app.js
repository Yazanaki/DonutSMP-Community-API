"use strict";

const express = require("express");
const money = require("./money");
const V = require("./validate");
const agg = require("./aggregate");
const { identify, requireRole, readAccess, rateLimit } = require("./auth");

const MAX_BALANCES = 50;
const MAX_LISTINGS = 200;

const balanceJson = (b, now, staleMs) => ({
  uuid: b.uuid,
  name: b.name,
  balance: money.format(b.cents),
  observedAt: b.observedAt,
  stale: now - b.observedAt > staleMs,
});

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
 * createApp builds the API. `extend(app, ctx)` lets a variant (src/variants/*.js) add routes
 * without copying this file.
 */
function createApp({ store, config, extend, clock = Date.now }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "256kb" }));

  const readLimit = rateLimit({ windowMs: 60_000, max: 120, keyOf: (r) => `r:${(identify(r, config) || {}).id || r.ip}` });
  const writeLimit = rateLimit({ windowMs: 60_000, max: 60, keyOf: (r) => `w:${(r.who && r.who.id) || r.ip}` });
  const ctx = { store, config, clock, readLimit, writeLimit };
  const read = [readLimit, readAccess(config)];
  const report = [requireRole(config, "reporter", "admin"), writeLimit];

  app.get("/health", (req, res) => res.json({ ok: true, time: clock() }));

  // ── Balances ────────────────────────────────────────────────────────────
  app.get("/v1/balance/top", ...read, async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
      const now = clock();
      res.json({ players: (await store.topBalances(limit)).map((b) => balanceJson(b, now, config.staleMs)) });
    } catch (e) { next(e); }
  });

  app.get("/v1/balance/:player", ...read, async (req, res, next) => {
    try {
      const id = V.uuid(req.params.player);
      const nm = id ? null : V.name(req.params.player);
      if (!id && !nm) return res.status(400).json({ error: "player must be a uuid or a username" });
      const b = id ? await store.getBalance(id) : await store.getBalanceByName(nm);
      if (!b) return res.status(404).json({ error: "no balance reported for this player yet" });
      res.json(balanceJson(b, clock(), config.staleMs));
    } catch (e) { next(e); }
  });

  // Same shape as the official API's /v1/stats/{user}, so KenzAI's existing client can point at
  // this API. Only `money` is known; the rest of the official stats are not reported by the mod.
  app.get("/v1/stats/:player", ...read, async (req, res, next) => {
    try {
      const nm = V.name(req.params.player);
      if (!nm) return res.status(400).json({ status: 400, message: "bad username" });
      const b = await store.getBalanceByName(nm);
      if (!b) return res.status(404).json({ status: 404, message: "no balance reported for this player yet" });
      res.json({ status: 200, result: { money: money.format(b.cents) } });
    } catch (e) { next(e); }
  });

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
        const r = V.balanceObservation(list[i], now);
        if (r.error) { rejected.push({ index: i, error: r.error }); continue; }
        await store.upsertBalance(r.value, req.who.id);
        accepted++;
      }
      res.json({ accepted, rejected });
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
      if (!stats) return res.status(404).json({ error: "no live listings seen for this item" });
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

  if (extend) extend(app, ctx);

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
