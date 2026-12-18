"use strict";
// The global DonutSMP Community API.
require("./env").loadEnvFile();   // so a panel host can keep settings in a .env file next to package.json
require("./server").start("DonutSMP Community API").catch((e) => { console.error(e); process.exit(1); });
