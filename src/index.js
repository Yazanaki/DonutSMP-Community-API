"use strict";
// The global DonutSMP Community API.
require("./server").start(null, "DonutSMP Community API").catch((e) => { console.error(e); process.exit(1); });
