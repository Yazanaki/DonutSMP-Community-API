"use strict";
// The Yazanaki copy: the global API plus the combined member balance (src/variants/yazanaki.js).
require("./server").start(require("./variants/yazanaki").extend, "DonutSMP Community API (Yazanaki)")
  .catch((e) => { console.error(e); process.exit(1); });
