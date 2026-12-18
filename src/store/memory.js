"use strict";

const crypto = require("crypto");

/** In-memory store: for tests and local dev. Same interface as store/mysql.js. */
class MemoryStore {
  constructor() {
    this.balances = new Map();   // uuid -> {uuid,name,cents,observedAt,reporter}
    this.listings = new Map();   // id -> listing + lastSeen
    this.members = new Map();    // uuid -> {uuid,name,branch}
  }

  async init() {}
  async close() {}

  async upsertBalance(o, reporter) {
    const cur = this.balances.get(o.uuid);
    if (cur && cur.observedAt > o.observedAt) return false; // older than what we have
    this.balances.set(o.uuid, { ...o, reporter });
    return true;
  }

  async getBalance(uuid) { return this.balances.get(uuid) || null; }

  async getBalanceByName(name) {
    const n = name.toLowerCase();
    let best = null;
    for (const b of this.balances.values()) {
      if (b.name.toLowerCase() === n && (!best || b.observedAt > best.observedAt)) best = b;
    }
    return best;
  }

  async getBalances(uuids) {
    return uuids.map((u) => this.balances.get(u)).filter(Boolean);
  }

  async topBalances(limit) {
    return [...this.balances.values()].sort((a, b) => (b.cents > a.cents ? 1 : b.cents < a.cents ? -1 : 0)).slice(0, limit);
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

  async setMembers(members) {
    this.members = new Map(members.map((m) => [m.uuid, m]));
  }
  async getMembers() { return [...this.members.values()]; }
}

function cmp(a, b) { return a > b ? 1 : a < b ? -1 : 0; }

module.exports = { MemoryStore };
