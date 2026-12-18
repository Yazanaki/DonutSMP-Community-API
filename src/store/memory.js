"use strict";

const crypto = require("crypto");
const { INT_STATS } = require("../validate");

/** In-memory store: for tests and local dev. Same interface as store/mysql.js. */
class MemoryStore {
  constructor() {
    this.players = new Map();    // uuid -> {uuid,name,rank,cents,stats:{...},observedAt,reporter}
    this.log = [];               // {uuid,stat,value,at}: every change, pruned after the retention window
    this.daily = new Map();      // "uuid|stat|day" -> {uuid,stat,day,value,at}: last value of each day, kept for good
    this.events = [];
    this.listings = new Map();   // id -> listing + lastSeen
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

  // ── History ───────────────────────────────────────────────────────────
  async logStats(uuid, entries, at) {
    for (const e of entries) {
      this.log.push({ uuid, stat: e.stat, value: e.value, at });
      const day = Math.floor(at / 86_400_000), k = `${uuid}|${e.stat}|${day}`, cur = this.daily.get(k);
      if (!cur || at >= cur.at) this.daily.set(k, { uuid, stat: e.stat, day, value: e.value, at });
    }
  }

  async history(uuid, stat, { daily, since, limit }) {
    const rows = daily
      ? [...this.daily.values()].filter((r) => r.uuid === uuid && r.stat === stat && r.at >= since)
      : this.log.filter((r) => r.uuid === uuid && r.stat === stat && r.at >= since);
    return rows.sort((a, b) => a.at - b.at).slice(-limit).map((r) => ({ at: r.at, value: r.value }));
  }

  /** The last value at or before t and the first at or after it, each within `window` ms. */
  async valueAround(uuid, stat, t, window) {
    let before = null, after = null;
    for (const r of this.log) {
      if (r.uuid !== uuid || r.stat !== stat) continue;
      if (r.at <= t && r.at >= t - window && (!before || r.at > before.at)) before = r;
      if (r.at >= t && r.at <= t + window && (!after || r.at < after.at)) after = r;
    }
    return { before: before ? before.value : null, after: after ? after.value : null };
  }

  // ── Events ────────────────────────────────────────────────────────────
  static dedupKey(e) {
    return crypto.createHash("sha1").update(`${e.sender.uuid}|${e.receiver.uuid}|${e.amountCents}`).digest("hex");
  }

  /** Stores an event as unconfirmed, unless the same payment is already there within `window` ms. */
  async addEvent(e, reporterId, window) {
    const key = MemoryStore.dedupKey(e);
    const dup = this.events.find((x) => x.dedupKey === key && Math.abs(x.observedAt - e.observedAt) <= window);
    if (dup) return { id: dup.id, duplicate: true };
    const row = { id: crypto.randomUUID(), dedupKey: key, sender: e.sender, receiver: e.receiver, amountCents: e.amountCents,
      taxCents: e.taxCents, source: e.source, reporterId, firstReporterId: reporterId, reporterCount: 1,
      observedAt: e.observedAt, status: "unconfirmed", checkedAt: null };
    this.events.push(row);
    return { id: row.id, duplicate: false };
  }

  async playerEvents(uuid, { source, limit }) {
    return this.events.filter((x) => (x.sender.uuid === uuid || x.receiver.uuid === uuid) && (!source || x.source === source))
      .sort((a, b) => b.observedAt - a.observedAt).slice(0, limit);
  }

  async eventsToCheck(from, to, limit) {
    return this.events.filter((x) => x.status === "unconfirmed" && x.observedAt >= from && x.observedAt <= to).slice(0, limit);
  }

  async setEventStatus(id, status, at) {
    const x = this.events.find((e) => e.id === id);
    if (x) { x.status = status; x.checkedAt = at; }
  }

  async pruneHistory(cutoff) {
    this.log = this.log.filter((r) => r.at >= cutoff);
    this.events = this.events.filter((e) => e.observedAt >= cutoff);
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
  }
}

function cmp(a, b) { return a > b ? 1 : a < b ? -1 : 0; }

module.exports = { MemoryStore };
