"use strict";

const V = require("../validate");
const money = require("../money");
const agg = require("../aggregate");
const { requireRole, readAccess } = require("../auth");

/**
 * The Yazanaki copy of the API. It is the global API plus one thing: the combined DonutSMP
 * balance of every Yazanaki member, which KenzAI shows on the branch view embed.
 *
 * KenzAI owns the member list (Discord account -> linked Minecraft UUID, and the branch).
 * It pushes the whole list with PUT /v1/yazanaki/members; this API only stores it.
 */
function extend(app, { store, config, clock, readLimit }) {
  const read = [readLimit, readAccess(config)];

  app.put("/v1/yazanaki/members", requireRole(config, "admin"), async (req, res, next) => {
    try {
      const list = req.body && req.body.members;
      if (!Array.isArray(list) || list.length > 5000) {
        return res.status(400).json({ error: "members must be an array of at most 5000" });
      }
      const members = [];
      const seen = new Set();
      for (const m of list) {
        const uuid = V.uuid(m && m.uuid);
        const name = V.name(m && m.name);
        const branch = typeof (m && m.branch) === "string" ? m.branch.trim().slice(0, 64) : "";
        if (!uuid || !name) return res.status(400).json({ error: "each member needs a valid uuid and name" });
        if (seen.has(uuid)) continue;
        seen.add(uuid);
        members.push({ uuid, name, branch });
      }
      await store.setMembers(members);
      res.json({ members: members.length });
    } catch (e) { next(e); }
  });

  const summary = async (members) => {
    const balances = await store.getBalances(members.map((m) => m.uuid));
    return agg.sumBalances(members, balances, clock(), config.staleMs);
  };

  // Stateless total for a list KenzAI sends with the request (no stored member list needed).
  app.post("/v1/yazanaki/balance/sum", ...read, async (req, res, next) => {
    try {
      const list = req.body && req.body.uuids;
      if (!Array.isArray(list) || list.length > 5000) {
        return res.status(400).json({ error: "uuids must be an array of at most 5000" });
      }
      const uuids = [...new Set(list.map(V.uuid).filter(Boolean))];
      res.json(await summary(uuids.map((uuid) => ({ uuid }))));
    } catch (e) { next(e); }
  });

  // Everyone, plus one total per branch. This is what the branch view embed reads.
  app.get("/v1/yazanaki/balance/total", ...read, async (req, res, next) => {
    try {
      const members = await store.getMembers();
      const branches = {};
      for (const name of [...new Set(members.map((m) => m.branch))]) {
        branches[name || "(none)"] = await summary(members.filter((m) => m.branch === name));
      }
      res.json({ ...(await summary(members)), branches });
    } catch (e) { next(e); }
  });

  app.get("/v1/yazanaki/balance/branch/:branch", ...read, async (req, res, next) => {
    try {
      const members = (await store.getMembers()).filter((m) => m.branch.toLowerCase() === req.params.branch.toLowerCase());
      if (!members.length) return res.status(404).json({ error: "no members in that branch" });
      res.json(await summary(members));
    } catch (e) { next(e); }
  });

  // Richest members, for a leaderboard if wanted later.
  app.get("/v1/yazanaki/balance/top", ...read, async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);
      const members = await store.getMembers();
      const byUuid = new Map(members.map((m) => [m.uuid, m]));
      const rows = (await store.getBalances(members.map((m) => m.uuid)))
        .sort((a, b) => (b.cents > a.cents ? 1 : b.cents < a.cents ? -1 : 0)).slice(0, limit);
      res.json({ members: rows.map((b) => ({ name: byUuid.get(b.uuid).name, branch: byUuid.get(b.uuid).branch,
        balance: money.format(b.cents), observedAt: b.observedAt })) });
    } catch (e) { next(e); }
  });
}

module.exports = { extend };
