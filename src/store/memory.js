"use strict";

const crypto = require("crypto");
const { INT_STATS } = require("../validate");

/** In-memory store: for tests and local dev. Same interface as store/mysql.js. */
class MemoryStore {
  constructor() {
    this.players = new Map();    // uuid -> {uuid,name,rank,cents,stats:{...},observedAt,reporter}
    this.online = new Map();     // uuid -> {uuid,name,seenAt}
    this.listings = new Map();   // id -> listing + lastSeen
    this.members = new Map();    // uuid -> {uuid,name,branch}
  }

  async init() {}
  async close() {}

  /** Merge one observation: fields it carries replace ours, others stay; an older observation changes nothing. */
  async upsertPlayer(o, reporter) {
    const cur = this.players.get(o.uuid);
    if (cur && cur.observedAt > o.observedAt) return false;
    const next = cur ? { ...cur, stats: { ...cur.stats } } : { uuid: o.uuid, cents: null, rank: null, stats: {} };
    next.name = o.name;
    next.observedAt = Math.max(o.observedAt, cur ? cur.observedAt : 0);
    next.reporter = reporter;
    if (o.rank !== null) next.rank = o.rank;
    if (o.stats.money !== undefined) next.cents = o.stats.money;
    for (const k of INT_STATS) if (o.stats[k] !== undefined) next.stats[k] = o.stats[k];
    this.players.set(o.uuid, next);
    return true;
  }

  async getPlayer(uuid) { return this.players.get(uuid) || null; }

  async getPlayerByName(name) {
    const n = name.toLowerCase();
    let best = null;
    for (const p of this.players.values()) {
      if (p.name.toLowerCase() === n && (!best || p.observedAt > best.observedAt)) best = p;
    }
    return best;
  }

  /** Players with a known balance, in the shape the balance routes use. */
  async getBalances(uuids) {
    return uuids.map((u) => this.players.get(u)).filter((p) => p && p.cents !== null);
  }

  /** Leaderboard on one stat. key is "money" or one of INT_STATS. Returns [{player, value}] (BigInt). */
  async leaderboard(key, offset, limit) {
    const val = (p) => (key === "money" ? p.cents : p.stats[key]);
    return [...this.players.values()]
      .filter((p) => val(p) !== null && val(p) !== undefined)
      .sort((a, b) => (val(b) > val(a) ? 1 : val(b) < val(a) ? -1 : 0))
      .slice(offset, offset + limit)
      .map((p) => ({ player: p, value: val(p) }));
  }

  async touchOnline(roster, now) {
    for (const r of roster) this.online.set(r.uuid, { ...r, seenAt: now });
  }
  async onlineSeenAt(uuid) { const o = this.online.get(uuid); return o ? o.seenAt : null; }
  async listOnline(now, ttl) {
    return [...this.online.values()].filter((o) => o.seenAt >= now - ttl);
  }

  static listingId(l) {
    return crypto.createHash("sha1").update(`${l.seller.toLowerCase()}|${l.item}|${l.count}|${l.priceCents}`).digest("hex");
  }

  async upsertListings(listings, reporter, now) {
    for (const l of listings) {
      this.listings.set(MemoryStore.listingId(l), { ...l, lastSeen: now, reporter });
    }
  }

  _live(now, ttl) {
    return [...this.listings.values()].filter(
      (l) => l.lastSeen >= now - ttl && (l.expiresAt === null || l.expiresAt > now)
    );
  }

  async queryListings({ item, sort, limit, now, ttl }) {
    let rows = this._live(now, ttl).filter((l) => !item || l.item === item);
    const by = {
      price: (a, b) => cmp(a.priceCents, b.priceCents),
      unit: (a, b) => cmp(a.unitCents, b.unitCents),
      recent: (a, b) => b.lastSeen - a.lastSeen,
    }[sort] || ((a, b) => cmp(a.unitCents, b.unitCents));
    return rows.sort(by).slice(0, limit);
  }

  async unitPrices(item, now, ttl) {
    return this._live(now, ttl).filter((l) => l.item === item).map((l) => ({ unitCents: l.unitCents, count: l.count }));
  }

  async prune(now, ttl) {
    for (const [id, l] of this.listings) if (l.lastSeen < now - ttl * 4) this.listings.delete(id);
    for (const [id, o] of this.online) if (o.seenAt < now - ttl * 4) this.online.delete(id);
  }

  async setMembers(members) {
    this.members = new Map(members.map((m) => [m.uuid, m]));
  }
  async getMembers() { return [...this.members.values()]; }
}

function cmp(a, b) { return a > b ? 1 : a < b ? -1 : 0; }

module.exports = { MemoryStore };
