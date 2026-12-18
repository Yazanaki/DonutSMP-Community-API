"use strict";

function list(v) {
  return (v || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function load(env = process.env) {
  const reporters = new Map();
  for (const pair of list(env.REPORTER_KEYS)) {
    const i = pair.indexOf(":");
    if (i < 1 || i === pair.length - 1) continue;
    reporters.set(pair.slice(0, i), pair.slice(i + 1));
  }
  return {
    port: parseInt(env.PORT || "3000", 10),
    db: env.DB_HOST
      ? {
          host: env.DB_HOST,
          port: parseInt(env.DB_PORT || "3306", 10),
          user: env.DB_USER,
          password: env.DB_PASSWORD,
          database: env.DB_NAME || "donutsmp_community",
          prefix: (env.DB_PREFIX || "").replace(/[^A-Za-z0-9_]/g, ""),
        }
      : null,
    reporters,                                   // id -> secret
    tokenSecret: env.TOKEN_SECRET || "",   // signs player tokens; empty turns open sign-up off
    adminKey: env.ADMIN_KEY || "",
    publicRead: (env.PUBLIC_READ || "true") !== "false",
    staleMs: parseInt(env.STALE_MS || "86400000", 10),
    onlineTtlMs: parseInt(env.ONLINE_TTL_MS || "120000", 10),
    lookups: env.LOOKUPS !== "false",                                    // queue lookups for mods that opted in
    refreshAfterMs: parseInt(env.REFRESH_AFTER_MS || "600000", 10),      // data older than this is looked up again on a read
    listingTtlMs: parseInt(env.LISTING_TTL_MS || "900000", 10),
  };
}

module.exports = { load };
