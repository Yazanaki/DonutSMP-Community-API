"use strict";

const crypto = require("crypto");

const digest = (s) => crypto.createHash("sha256").update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

function bearer(req) {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

const TOKEN_DAYS = 30;

function sign(config, body) {
  return crypto.createHmac("sha256", config.tokenSecret).update(body).digest("hex");
}

/** A player token proves "this client owns this Minecraft account" (see /v1/auth). Stateless, signed. */
function issueToken(config, uuid, now) {
  const body = `p1.${uuid}.${now + TOKEN_DAYS * 86_400_000}`;
  return `${body}.${sign(config, body)}`;
}

function readPlayerToken(config, token, now) {
  if (!config.tokenSecret) return null;
  const m = /^(p1\.([0-9a-f]{32})\.(\d{10,15}))\.([0-9a-f]{64})$/.exec(token);
  if (!m || !same(m[4], sign(config, m[1])) || Number(m[3]) < now) return null;
  return { role: "player", id: m[2], uuid: m[2] };
}

/** Reporter keys look like "<id>:<secret>" in the header, matching REPORTER_KEYS. */
function identify(req, config, now = req.now ?? Date.now()) {
  const token = bearer(req);
  if (!token) return null;
  if (token.startsWith("p1.")) return readPlayerToken(config, token, now);
  if (config.adminKey && same(token, config.adminKey)) return { role: "admin", id: "admin" };
  const i = token.indexOf(":");
  if (i > 0) {
    const id = token.slice(0, i);
    const secret = config.reporters.get(id);
    if (secret !== undefined && same(token.slice(i + 1), secret)) return { role: "reporter", id };
  }
  return null;
}

function requireRole(config, ...roles) {
  return (req, res, next) => {
    const who = identify(req, config);
    if (!who || !roles.includes(who.role)) {
      return res.status(who ? 403 : 401).json({ error: who ? "forbidden" : "unauthorized" });
    }
    req.who = who;
    next();
  };
}

/** Reads are open when PUBLIC_READ is on; otherwise any valid key. */
function readAccess(config) {
  return (req, res, next) => {
    if (config.publicRead) return next();
    return requireRole(config, "reporter", "admin")(req, res, next);
  };
}

/** Small in-memory sliding-window limiter, keyed by reporter id or IP. */
function rateLimit({ windowMs, max, keyOf }) {
  const hits = new Map();
  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [k, arr] of hits) {
      const kept = arr.filter((t) => t > cutoff);
      if (kept.length) hits.set(k, kept); else hits.delete(k);
    }
  }, windowMs).unref();
  return (req, res, next) => {
    const key = keyOf(req);
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => t > now - windowMs);
    if (arr.length >= max) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: "rate limited" });
    }
    arr.push(now);
    hits.set(key, arr);
    next();
  };
}

module.exports = { issueToken, identify, requireRole, readAccess, rateLimit };
