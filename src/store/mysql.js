"use strict";

const crypto = require("crypto");
const mysql = require("mysql2/promise");
const { INT_STATS } = require("../validate");

/** MariaDB/MySQL store. Same interface as store/memory.js. Amounts are BIGINT cents. */
class MysqlStore {
  constructor(cfg) {
    const p = cfg.prefix || "";
    this.t = { pl: `${p}players`, lst: `${p}auction_listings`, log: `${p}stat_log`, day: `${p}stat_daily`, ev: `${p}events` };
    this.pool = mysql.createPool({
      host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database,
      connectionLimit: 8, supportBigNumbers: true, bigNumberStrings: true,
    });
  }

  async init() {
    const { pl, lst, log, day, ev } = this.t;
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
    await this.pool.query(`CREATE TABLE IF NOT EXISTS \`${log}\` (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      uuid CHAR(32) NOT NULL,
      stat VARCHAR(16) NOT NULL,
      value BIGINT UNSIGNED NOT NULL,
      at BIGINT NOT NULL,
      INDEX (uuid, stat, at), INDEX (at)
    )`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS \`${day}\` (
      uuid CHAR(32) NOT NULL,
      stat VARCHAR(16) NOT NULL,
      day INT NOT NULL,
      value BIGINT UNSIGNED NOT NULL,
      at BIGINT NOT NULL,
      PRIMARY KEY (uuid, stat, day)
    )`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS \`${ev}\` (
      id CHAR(36) PRIMARY KEY,
      dedup_key CHAR(40) NOT NULL,
      sender_uuid CHAR(32) NOT NULL, sender_name VARCHAR(17) NOT NULL,
      receiver_uuid CHAR(32) NOT NULL, receiver_name VARCHAR(17) NOT NULL,
      amount_cents BIGINT UNSIGNED NOT NULL,
      tax_cents BIGINT UNSIGNED NULL,
      source ENUM('direct','feed') NOT NULL,
      reporter_id VARCHAR(64) NOT NULL,
      first_reporter_id VARCHAR(64) NOT NULL,
      reporter_count INT NOT NULL DEFAULT 1,
      observed_at BIGINT NOT NULL,
      status ENUM('unconfirmed','consistent','contradicted','confirmed') NOT NULL DEFAULT 'unconfirmed',
      checked_at BIGINT NULL,
      INDEX (dedup_key, observed_at), INDEX (sender_uuid, observed_at), INDEX (receiver_uuid, observed_at), INDEX (status, observed_at)
    )`);
    // Tables made by an older version lack newer stat columns.
    const [have] = await this.pool.query("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [pl]);
    const names = new Set(have.map((r) => r.c));
    for (const k of INT_STATS) if (!names.has(k)) await this.pool.query(`ALTER TABLE \`${pl}\` ADD COLUMN ${k} BIGINT UNSIGNED NULL`);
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

  // ── History ───────────────────────────────────────────────────────────
  async logStats(uuid, entries, at) {
    for (const e of entries) {
      const v = e.value.toString();
      await this.pool.query(`INSERT INTO \`${this.t.log}\` (uuid, stat, value, at) VALUES (?,?,?,?)`, [uuid, e.stat, v, at]);
      await this.pool.query(
        `INSERT INTO \`${this.t.day}\` (uuid, stat, day, value, at) VALUES (?,?,?,?,?)
         ON DUPLICATE KEY UPDATE value = IF(VALUES(at) >= at, VALUES(value), value), at = GREATEST(at, VALUES(at))`,
        [uuid, e.stat, Math.floor(at / 86_400_000), v, at]);
    }
  }

  async history(uuid, stat, { daily, since, limit }) {
    const [rows] = await this.pool.query(
      `SELECT at, value FROM (SELECT at, value FROM \`${daily ? this.t.day : this.t.log}\`
         WHERE uuid = ? AND stat = ? AND at >= ? ORDER BY at DESC LIMIT ?) t ORDER BY at ASC`, [uuid, stat, since, limit]);
    return rows.map((r) => ({ at: Number(r.at), value: BigInt(r.value) }));
  }

  async valueAround(uuid, stat, t, window) {
    const T = this.t.log;
    const [b] = await this.pool.query(`SELECT value FROM \`${T}\` WHERE uuid=? AND stat=? AND at<=? AND at>=? ORDER BY at DESC LIMIT 1`, [uuid, stat, t, t - window]);
    const [a] = await this.pool.query(`SELECT value FROM \`${T}\` WHERE uuid=? AND stat=? AND at>=? AND at<=? ORDER BY at ASC LIMIT 1`, [uuid, stat, t, t + window]);
    return { before: b[0] ? BigInt(b[0].value) : null, after: a[0] ? BigInt(a[0].value) : null };
  }

  // ── Events ────────────────────────────────────────────────────────────
  _event(r) {
    return { id: r.id, sender: { uuid: r.sender_uuid, name: r.sender_name }, receiver: { uuid: r.receiver_uuid, name: r.receiver_name },
      amountCents: BigInt(r.amount_cents), taxCents: r.tax_cents === null ? null : BigInt(r.tax_cents), source: r.source,
      reporterId: r.reporter_id, firstReporterId: r.first_reporter_id, reporterCount: r.reporter_count,
      observedAt: Number(r.observed_at), status: r.status, checkedAt: r.checked_at === null ? null : Number(r.checked_at) };
  }

  async addEvent(e, reporterId, window) {
    const key = crypto.createHash("sha1").update(`${e.sender.uuid}|${e.receiver.uuid}|${e.amountCents}`).digest("hex");
    const [dup] = await this.pool.query(
      `SELECT id FROM \`${this.t.ev}\` WHERE dedup_key = ? AND observed_at BETWEEN ? AND ? LIMIT 1`, [key, e.observedAt - window, e.observedAt + window]);
    if (dup[0]) return { id: dup[0].id, duplicate: true };
    const id = crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO \`${this.t.ev}\` (id, dedup_key, sender_uuid, sender_name, receiver_uuid, receiver_name, amount_cents, tax_cents, source, reporter_id, first_reporter_id, observed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, key, e.sender.uuid, e.sender.name, e.receiver.uuid, e.receiver.name, e.amountCents.toString(),
       e.taxCents === null ? null : e.taxCents.toString(), e.source, reporterId, reporterId, e.observedAt]);
    return { id, duplicate: false };
  }

  async playerEvents(uuid, { source, limit }) {
    const [rows] = await this.pool.query(
      `SELECT * FROM \`${this.t.ev}\` WHERE (sender_uuid = ? OR receiver_uuid = ?) ${source ? "AND source = ?" : ""} ORDER BY observed_at DESC LIMIT ?`,
      source ? [uuid, uuid, source, limit] : [uuid, uuid, limit]);
    return rows.map((r) => this._event(r));
  }

  async eventsToCheck(from, to, limit) {
    const [rows] = await this.pool.query(
      `SELECT * FROM \`${this.t.ev}\` WHERE status = 'unconfirmed' AND observed_at BETWEEN ? AND ? ORDER BY observed_at LIMIT ?`, [from, to, limit]);
    return rows.map((r) => this._event(r));
  }

  async setEventStatus(id, status, at) {
    await this.pool.query(`UPDATE \`${this.t.ev}\` SET status = ?, checked_at = ? WHERE id = ?`, [status, at, id]);
  }

  async pruneHistory(cutoff) {
    await this.pool.query(`DELETE FROM \`${this.t.log}\` WHERE at < ?`, [cutoff]);
    await this.pool.query(`DELETE FROM \`${this.t.ev}\` WHERE observed_at < ?`, [cutoff]);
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
}

module.exports = { MysqlStore };
