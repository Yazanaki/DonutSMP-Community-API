"use strict";

const fs = require("fs");

/** Reads KEY=value lines (and # comments) from a .env file into env without overriding real environment variables. */
function loadEnvFile(file = ".env", env = process.env) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return 0; }
  let n = 0;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m || raw.trim().startsWith("#")) continue;
    let v = m[2];
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    if (env[m[1]] === undefined) { env[m[1]] = v; n++; }
  }
  return n;
}

module.exports = { loadEnvFile };
