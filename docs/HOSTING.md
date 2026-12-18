# Making it public

The mod cannot be the API: players' game clients come and go, and a bot needs a fixed address that is
always up. So you run **one small always-on service** (this repo's Node app) and **one MariaDB/MySQL
database**. The mod sends data to it; bots read from it. Visitors never touch your database directly.

## What you need

1. **A host that stays on and is reachable from the internet** (details below).
2. **A database.** MariaDB or MySQL. On a panel host this is usually a "Databases" tab; on a VPS you install MariaDB.
3. **A domain with HTTPS**, e.g. `api.yourdomain.com`. The mod sends tokens, so plain HTTP is not acceptable.
4. **Secrets in the environment** (see `.env.example`): `DB_*`, `TOKEN_SECRET` (any long random string),
   `ADMIN_KEY`, and optionally `REPORTER_KEYS`.

## Options

| Option | Cost | Notes |
|---|---|---|
| **Your existing panel** (if you already have a Node-capable panel) | already paid | Create a second Node server, set `Startup` to `npm start`, create a database in the panel. It needs a **public port** (an allocation) and a way to get HTTPS: put Cloudflare in front (orange-cloud proxy to `host:port` only works on the ports Cloudflare supports: 8443 and 2053 are fine), or ask the host for a reverse proxy/subdomain. If the host cannot expose a public port, use another option. |
| **Small VPS** (Hetzner, etc.) | a few EUR/month | Most flexible. Install Node and MariaDB, run the app with systemd, and put Caddy in front: it gets the HTTPS certificate by itself. |
| **App platform** (Fly, Render, Railway) | free tier or a few EUR | They give you HTTPS and a URL, but add a managed MySQL or use their database add-on. Free tiers may sleep, which delays the first request. |

## Keeping it healthy

- Back up the database; stats are rebuilt from reports, but leaderboards take time to refill.
- Reads and writes are rate limited per key or IP; put the domain behind Cloudflare to absorb abuse.
- Rotate `TOKEN_SECRET` to sign everyone out at once (the mod signs in again by itself).

## On a Pterodactyl-style panel (step by step)

1. Create a **new Node server** (not the one running another app). Give it its own **Databases** entry (MariaDB) in the panel.
2. On the server's **Startup** tab: set the **Docker image** to Node 20 or newer (the default `nodejs_12` crashes: npm cannot even start), and set **Main file** (`MAIN_FILE`) to `src/index.js`. The egg runs `node <MAIN_FILE>`, not `npm start`. Point it at this repo (`https://github.com/Yazanaki/DonutSMP-Community-API`, branch `main`) with auto update on. The panel passes the port as `SERVER_PORT`; the app reads that.
3. Put your settings in a `.env` file in the server's file manager, next to `package.json` (copy `.env.example`): `TOKEN_SECRET`, `ADMIN_KEY`, and `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` from the panel's database page. Real environment variables, if the panel has any, win over the file.
4. Add the reverse proxy / subdomain with HTTPS in front of the server's port, then check `https://your-domain/health` answers `{"ok":true}`.
5. Restart to deploy. Every restart pulls `main` and reinstalls packages.
