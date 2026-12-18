# API reference

All bodies are JSON. Money is a decimal string with two places (`"1234.50"`), never a float.
Writes need `Authorization: Bearer <token>`: a player token (below), a reporter key `<id>:<secret>` from `REPORTER_KEYS`, or the admin key.
Reads are open unless `PUBLIC_READ=false`. Limits: 120 reads/min, 60 writes/min per key or IP.

## Who can write

Anyone running the mod. The mod signs in with the player's Minecraft account (below) and gets a token.
A player token can report **only its own account's stats**. Fixed reporter keys (`REPORTER_KEYS`) and the
admin key can report anyone; the maintainer uses them for trusted tools.

### Sign in

| Route | Notes |
|---|---|
| `POST /v1/auth/start` | `{ serverId }`, valid 5 min. The mod tells Mojang it is joining that `serverId` (the call the game itself makes when joining a server). |
| `POST /v1/auth/verify` | `{ serverId, name }`. The API asks Mojang whether `name` joined `serverId`; if so it returns `{ token, uuid, name }`. The token lasts 30 days; send it as `Authorization: Bearer <token>`. No password or Minecraft access token ever reaches the API. Needs `TOKEN_SECRET`. |

## Players

Stats the mod can report: `money`, `shards`, `kills`, `deaths`, `mobs_killed`, `broken_blocks`,
`placed_blocks`, `playtime_ms` (the same set KenzAI read from the official API), plus `rank`.
Money is a decimal string; the others are whole numbers (number or string).

| Route | Notes |
|---|---|
| `GET /v1/player/:player` | UUID (dashes optional) or username. `{ uuid, name, rank, online, onlineSeenAt, stats, observedAt, stale }`. 404 until someone has reported them. |
| `GET /v1/online` | Players seen in a reporter's tab list in the last 2 minutes. |
| `GET /v1/balance/:player`, `GET /v1/balance/top?limit=` | Money only. |
| `GET /v1/stats/:player` | Official-API shape: `{ status, result: { money, kills, deaths, shards, playtime (ms), ... } }`, values as strings. Only stats someone reported are present. |
| `GET /v1/lookup/:player` | Official-API shape: `{ status, result: { username, uuid, rank?, location? } }`. `location` is `"DonutSMP"` while online. |
| `GET /v1/leaderboards/:type/:page` | `type`: `money`, `kills`, `deaths`, `shards`, `playtime`, `mobs_killed`, `broken_blocks`, `placed_blocks`. 50 per page. `{ status, result: [{ username, uuid, value }] }`. |
| `POST /v1/ingest/player` | `{ "players": [{ "uuid", "name", "rank"?, "stats": { ... }, "observedAt"? }] }`, 1-50. Only the stats sent change; an older `observedAt` never overwrites newer data. |
| `POST /v1/ingest/online` | `{ "players": [{ "uuid", "name" }] }`, up to 500. The tab list; refreshes those players' online status. |
| `POST /v1/ingest/balance` | Older money-only form of ingest/player: `{ "observations": [{ uuid, name, balance }] }`. |

Ingest returns `{ accepted, rejected: [{ index, error }] }`.

**Coverage.** There is no server-side source: the API only knows players who run the mod (their own
stats) plus who appeared in someone's tab list. A player who never ran the mod has no stats.

## Auction house

| Route | Notes |
|---|---|
| `GET /v1/auction/list?item=&sort=unit&limit=50` | Live listings. `sort` is `unit` (per-item price), `price` (stack price) or `recent`. Max 200. |
| `GET /v1/auction/price/:item` | `{ item, lowest, median, highest, listings, items }`, prices per single item; the median is weighted by stack size. 404 when nothing live. |
| `POST /v1/ingest/auction` | Reporter. `{ "listings": [{ "item", "seller", "count", "price", "expiresAt"? }] }`, 1-200 items. `price` is the whole stack; `item` is a Minecraft id with or without `minecraft:`. Re-sending a listing refreshes it. |

A listing is identified by seller + item + count + price, so two identical listings from one seller count as one.

## Health

`GET /health` returns `{ ok: true }`.

## Yazanaki copy only

| Route | Notes |
|---|---|
| `PUT /v1/yazanaki/members` | Admin. Replaces the member list: `{ "members": [{ "uuid", "name", "branch" }] }`. KenzAI pushes this (linked Minecraft accounts and their branch). |
| `POST /v1/yazanaki/balance/sum` | `{ "uuids": [...] }` (max 5000). Total for exactly those players, no stored list needed. KenzAI's branch embed uses this. |
| `GET /v1/yazanaki/balance/total` | Combined balance of all members, plus a `branches` object with one summary per branch. |
| `GET /v1/yazanaki/balance/branch/:branch` | One branch (case-insensitive). 404 if it has no members. |
| `GET /v1/yazanaki/balance/top?limit=10` | Richest members. |

A summary is `{ total, members, counted, missing, stale, oldestObservedAt }`. `missing` is how many
members no reporter has ever seen and `stale` how many are older than 24 h, so the embed can show
"about $X (3 of 40 not tracked)" instead of pretending the total is complete.
