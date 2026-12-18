# API reference

All bodies are JSON. Money is a decimal string with two places (`"1234.50"`), never a float.
Writes need `Authorization: Bearer <id>:<secret>` (a reporter key from `REPORTER_KEYS`) or the admin key.
Reads are open unless `PUBLIC_READ=false`. Limits: 120 reads/min, 60 writes/min per key or IP.

## Balances

| Route | Notes |
|---|---|
| `GET /v1/balance/:player` | `:player` is a UUID (dashes optional) or a username. 404 until a reporter has seen them. |
| `GET /v1/balance/top?limit=10` | Richest players we know of (max 100). |
| `GET /v1/stats/:player` | Same shape as the official API: `{ status, result: { money } }`. Only `money` is filled in. |
| `POST /v1/ingest/balance` | Reporter. `{ "observations": [{ "uuid", "name", "balance", "observedAt"? }] }`, 1-50 items. `observedAt` is ms epoch, default now; an older observation never replaces a newer one. |

Response shape: `{ uuid, name, balance, observedAt, stale }`. Ingest returns `{ accepted, rejected: [{index, error}] }`.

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
