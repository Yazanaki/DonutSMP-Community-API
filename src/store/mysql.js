"use strict";

const crypto = require("crypto");
const mysql = require("mysql2/promise");

/** MariaDB/MySQL store. Same interface as store/memory.js. Amounts are BIGINT cents. */
class MysqlStore {
  constructor(cfg) {
    const p = cfg.prefix || "";
    this.t = { bal: `${p}balances`, lst: `${p}auction_listings`, mem: `${p}members` };
    this.pool = mysql.createPool({
      host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database,
      connectionLimit: 8, supportBigNumbers: true, bigNumberStrings: true,
    });
  }

  async init() {
    const { bal, lst, mem } = this.t;
    await this.pool.query(`CREATE TABLE IF NOT EXISTS \`${bal}\` (
      uuid CHAR(32) PRIMARY KEY,
      name VARCHAR(17) NOT NULL,
      cents BIGINT UNSIGNED NOT NULL,
      reporter VARCHAR(64) NOT NULL,
      observed_at BIGINT NOT NULL,
      INDEX (name), INDEX (cents)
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

  _bal(r) {
    return r && { uuid: r.uuid, name: r.name, cents: BigInt(r.cents), observedAt: Number(r.observed_at), reporter: r.reporter };
  }

  async upsertBalance(o, reporter) {
    // observed_at is assigned last: MySQL/MariaDB evaluate assignments left to right,
    // so the other columns still compare against the old observed_at.
    const [res] = await this.pool.query(
      `INSERT INTO \`${this.t.bal}\` (uuid, name, cents, reporter, observed_at) VALUES (?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         name = IF(VALUES(observed_at) >= observed_at, VALUES(name), name),
         cents = IF(VALUES(observed_at) >= observed_at, VALUES(cents), cents),
         reporter = IF(VALUES(observed_at) >= observed_at, VALUES(reporter), reporter),
         observed_at = GREATEST(observed_at, VALUES(observed_at))`,
      [o.uuid, o.name, o.cents.toString(), reporter, o.observedAt]
    );
    return res.affectedRows > 0;
  }

  async getBalance(uuid) {
    const [rows] = await this.pool.query(`SELECT * FROM \`${this.t.bal}\` WHERE uuid = ?`, [uuid]);
    return this._bal(rows[0]);
  }

  async getBalanceByName(name) {
    const [rows] = await this.pool.query(
      `SELECT * FROM \`${this.t.bal}\` WHERE name = ? ORDER BY observed_at DESC LIMIT 1`, [name]);
    return this._bal(rows[0]);
  }

  async getBalances(uuids) {
    if (!uuids.length) return [];
    const [rows] = await this.pool.query(`SELECT * FROM \`${this.t.bal}\` WHERE uuid IN (?)`, [uuids]);
    return rows.map((r) => this._bal(r));
  }

  async topBalances(limit) {
    const [rows] = await this.pool.query(`SELECT * FROM \`${this.t.bal}\` ORDER BY cents DESC LIMIT ?`, [limit]);
    return rows.map((r) => this._bal(r));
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
