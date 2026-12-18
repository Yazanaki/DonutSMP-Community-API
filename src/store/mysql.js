"use strict";

const crypto = require("crypto");
const mysql = require("mysql2/promise");
const { INT_STATS } = require("../validate");

/** MariaDB/MySQL store. Same interface as store/memory.js. Amounts are BIGINT cents. */
class MysqlStore {
  constructor(cfg) {
    const p = cfg.prefix || "";
    this.t = { pl: `${p}players`, on: `${p}online`, lst: `${p}auction_listings`, mem: `${p}members` };
    this.pool = mysql.createPool({
      host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database,
      connectionLimit: 8, supportBigNumbers: true, bigNumberStrings: true,
    });
  }

  async init() {
    const { pl, on, lst, mem } = this.t;
    await this.pool.query(`CREATE TABLE IF NOT EXISTS \`${pl}\` (
      uuid CHAR(32) PRIMARY KEY,
      name VARCHAR(17) NOT NULL,
      \`rank\` VARCHAR(32) NULL,
      money_cents BIGINT UNSIGNED NULL,
      ${INT_STATS.map((k) => `${k} BIGINT UNSIGNED NULL`).join(",\n      ")},
      reporter VARCHAR(64) NOT NULL,
      observed_at BIGINT NOT NULL,
      INDEX (name), INDEX (money_cents)
    )`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS \`${on}\` (
      uuid CHAR(32) PRIMARY KEY,
      name VARCHAR(17) NOT NULL,
      seen_at BIGINT NOT NULL,
      INDEX (seen_at)
    )`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS \`${lst}\` (
      id CHAR(40) PRIMARY KEY,
      item VARCHAR(64) NOT NULL,
      seller VARCHAR(17) NOT NULL,
      count INT NOT NULL,
      price_cents BIGINT UNSIGNED NOT NULL,
      unit_cents BIGINT UNSIGNED NOT NULL,
      expires_at BIGINT NULL,
      last_seen BIGINT NOT NULL,
      reporter VARCHAR(64) NOT NULL,
      INDEX (item, unit_cents), INDEX (last_seen)
    )`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS \`${mem}\` (
      uuid CHAR(32) PRIMARY KEY,
      name VARCHAR(17) NOT NULL,
      branch VARCHAR(64) NOT NULL DEFAULT '',
      INDEX (branch)
    )`);
  }

  async close() { await this.pool.end(); }

  _player(r) {
    if (!r) return null;
    const big = (v) => (v === null || v === undefined ? undefined : BigInt(v));
    const stats = {};
    for (const k of INT_STATS) if (r[k] !== null && r[k] !== undefined) stats[k] = BigInt(r[k]);
    return {
      uuid: r.uuid, name: r.name, rank: r.rank, cents: r.money_cents === null ? null : big(r.money_cents),
      stats, observedAt: Number(r.observed_at), reporter: r.reporter,
    };
  }

  async upsertPlayer(o, reporter) {
    // A column only changes when this observation is at least as new as the stored one and carries
    // the value; observed_at is assigned last so the other columns still compare against the old one.
    const cols = ["money_cents", ...INT_STATS];
    const vals = { money_cents: o.stats.money, ...o.stats };
    const fresh = "VALUES(observed_at) >= observed_at";
    const sets = cols.map((c) => `${c} = IF(${fresh}, COALESCE(VALUES(${c}), ${c}), ${c})`);
    const [res] = await this.pool.query(
      `INSERT INTO \`${this.t.pl}\` (uuid, name, \`rank\`, ${cols.join(", ")}, reporter, observed_at)
       VALUES (?, ?, ?, ${cols.map(() => "?").join(", ")}, ?, ?)
       ON DUPLICATE KEY UPDATE
         name = IF(${fresh}, VALUES(name), name),
         \`rank\` = IF(${fresh}, COALESCE(VALUES(\`rank\`), \`rank\`), \`rank\`),
         ${sets.join(",\n         ")},
         reporter = IF(${fresh}, VALUES(reporter), reporter),
         observed_at = GREATEST(observed_at, VALUES(observed_at))`,
      [o.uuid, o.name, o.rank, ...cols.map((c) => (vals[c] === undefined ? null : vals[c].toString())), reporter, o.observedAt]
    );
    return res.affectedRows > 0;
  }

  async getPlayer(uuid) {
    const [rows] = await this.pool.query(`SELECT * FROM \`${this.t.pl}\` WHERE uuid = ?`, [uuid]);
    return this._player(rows[0]);
  }

  async getPlayerByName(name) {
    const [rows] = await this.pool.query(
      `SELECT * FROM \`${this.t.pl}\` WHERE name = ? ORDER BY observed_at DESC LIMIT 1`, [name]);
    return this._player(rows[0]);
  }

  async getBalances(uuids) {
    if (!uuids.length) return [];
    const [rows] = await this.pool.query(
      `SELECT * FROM \`${this.t.pl}\` WHERE uuid IN (?) AND money_cents IS NOT NULL`, [uuids]);
    return rows.map((r) => this._player(r));
  }

  async leaderboard(key, offset, limit) {
    const col = key === "money" ? "money_cents" : INT_STATS.includes(key) ? key : null;
    if (!col) return [];
    const [rows] = await this.pool.query(
      `SELECT * FROM \`${this.t.pl}\` WHERE ${col} IS NOT NULL ORDER BY ${col} DESC LIMIT ? OFFSET ?`, [limit, offset]);
    return rows.map((r) => ({ player: this._player(r), value: BigInt(r[col]) }));
  }

  async touchOnline(roster, now) {
    for (const r of roster) {
      await this.pool.query(
        `INSERT INTO \`${this.t.on}\` (uuid, name, seen_at) VALUES (?,?,?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), seen_at = VALUES(seen_at)`, [r.uuid, r.name, now]);
    }
  }
  async onlineSeenAt(uuid) {
    const [rows] = await this.pool.query(`SELECT seen_at FROM \`${this.t.on}\` WHERE uuid = ?`, [uuid]);
    return rows[0] ? Number(rows[0].seen_at) : null;
  }
  async listOnline(now, ttl) {
    const [rows] = await this.pool.query(`SELECT uuid, name, seen_at FROM \`${this.t.on}\` WHERE seen_at >= ?`, [now - ttl]);
    return rows.map((r) => ({ uuid: r.uuid, name: r.name, seenAt: Number(r.seen_at) }));
  }

  async upsertListings(listings, reporter, now) {
    for (const l of listings) {
      const id = crypto.createHash("sha1")
        .update(`${l.seller.toLowerCase()}|${l.item}|${l.count}|${l.priceCents}`).digest("hex");
      await this.pool.query(
        `INSERT INTO \`${this.t.lst}\` (id,item,seller,count,price_cents,unit_cents,expires_at,last_seen,reporter)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE last_seen = VALUES(last_seen), expires_at = VALUES(expires_at), reporter = VALUES(reporter)`,
        [id, l.item, l.seller, l.count, l.priceCents.toString(), l.unitCents.toString(), l.expiresAt, now, reporter]
      );
    }
  }

  _row(r) {
    return { item: r.item, seller: r.seller, count: r.count, priceCents: BigInt(r.price_cents),
      unitCents: BigInt(r.unit_cents), expiresAt: r.expires_at === null ? null : Number(r.expires_at),
      lastSeen: Number(r.last_seen), reporter: r.reporter };
  }

  async queryListings({ item, sort, limit, now, ttl }) {
    const order = { price: "price_cents ASC", unit: "unit_cents ASC", recent: "last_seen DESC" }[sort] || "unit_cents ASC";
    const [rows] = await this.pool.query(
      `SELECT * FROM \`${this.t.lst}\`
       WHERE last_seen >= ? AND (expires_at IS NULL OR expires_at > ?) ${item ? "AND item = ?" : ""}
       ORDER BY ${order} LIMIT ?`,
      item ? [now - ttl, now, item, limit] : [now - ttl, now, limit]
    );
    return rows.map((r) => this._row(r));
  }

  async unitPrices(item, now, ttl) {
    const [rows] = await this.pool.query(
      `SELECT unit_cents, count FROM \`${this.t.lst}\`
       WHERE item = ? AND last_seen >= ? AND (expires_at IS NULL OR expires_at > ?)`,
      [item, now - ttl, now]);
    return rows.map((r) => ({ unitCents: BigInt(r.unit_cents), count: r.count }));
  }

  async prune(now, ttl) {
    await this.pool.query(`DELETE FROM \`${this.t.lst}\` WHERE last_seen < ?`, [now - ttl * 4]);
    await this.pool.query(`DELETE FROM \`${this.t.on}\` WHERE seen_at < ?`, [now - ttl * 4]);
  }

  async setMembers(members) {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(`DELETE FROM \`${this.t.mem}\``);
      for (const m of members) {
        await conn.query(`INSERT INTO \`${this.t.mem}\` (uuid,name,branch) VALUES (?,?,?)`, [m.uuid, m.name, m.branch]);
      }
      await conn.commit();
    } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  }

  async getMembers() {
    const [rows] = await this.pool.query(`SELECT uuid, name, branch FROM \`${this.t.mem}\``);
    return rows;
  }
}

module.exports = { MysqlStore };
