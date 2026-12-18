"use strict";
// The global DonutSMP Community API.
require("./server").start("DonutSMP Community API").catch((e) => { console.error(e); process.exit(1); });
