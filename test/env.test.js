"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadEnvFile } = require("../src/env");
const { load } = require("../src/config");

test(".env: reads values, skips comments, never overrides what is already set", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "env-")), ".env");
  fs.writeFileSync(f, '# comment\nA=1\nB = "two words"\nC=keep\r\n#D=no\n');
  const env = { C: "real" };
  assert.equal(loadEnvFile(f, env), 2);
  assert.deepEqual(env, { C: "real", A: "1", B: "two words" });
  assert.equal(loadEnvFile("/no/such/file", {}), 0);
});

test("port: PORT wins, then the panel's SERVER_PORT", () => {
  assert.equal(load({ PORT: "4000", SERVER_PORT: "5000" }).port, 4000);
  assert.equal(load({ SERVER_PORT: "5000" }).port, 5000);
});
