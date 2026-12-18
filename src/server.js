"use strict";

const { load } = require("./config");
const { createApp } = require("./app");
const { MemoryStore } = require("./store/memory");
const { schedule } = require("./jobs");

/** Shared start-up for both entry points. */
async function start(label) {
  const config = load();
  let store;
  if (config.db) {
    const { MysqlStore } = require("./store/mysql");
    store = new MysqlStore(config.db);
  } else {
    console.warn("[api] DB_HOST not set: using the in-memory store (data is lost on restart)");
    store = new MemoryStore();
  }
  await store.init();
  if (!config.reporters.size && !config.adminKey) {
    console.warn("[api] no REPORTER_KEYS or ADMIN_KEY set: nobody can report data");
  }
  schedule(store, config);
  const app = createApp({ store, config });
  app.listen(config.port, () => console.log(`[api] ${label} listening on :${config.port}`));
}

module.exports = { start };
