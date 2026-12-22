# API reference

All bodies are JSON. Money is a decimal string with two places (`"1234.50"`), never a float.
Writes need `Authorization: Bearer <token>`: a player token (below), a reporter key `<id>:<secret>` from `REPORTER_KEYS`, or the admin key (which, like a reporter key, can report any player).
Reads are open unless `PUBLIC_READ=false`. Limits: 120 reads/min and 60 writes/min, counted per token (per IP only for anonymous reads), never globally.

**No data yet?** `GET /` describes the API, and every read for a player or item nobody has reported still answers `200` in the normal shape with `"n/d"` (no data) in each value. Lists come back empty or with one `n/d` row.

## Who can write

Anyone running the mod. The mod signs in with the player's Minecraft account (below) and gets a token.
A player token can report **only its own account's stats**, and a direct payment only if it is the sender or receiver. Reporter keys (`REPORTER_KEYS`) and the
admin key can report anyone; they are for the operator's own tools and are never handed out publicly.

### Sign in

| Route | Notes |
|---|---|
| `POST /v1/auth/start` | `{ serverId }`, valid 5 min. The mod tells Mojang it is joining that `serverId` (the call the game itself makes when joining a server). |
| `POST /v1/auth/verify` | `{ serverId, name }`. The API asks Mojang whether `name` joined `serverId`; if so it returns `{ token, uuid, name }`. The token lasts 30 days; send it as `Authorization: Bearer <token>`. No password or Minecraft access token ever reaches the API. Needs `TOKEN_SECRET`. |

## Players

Stats the mod can report: `money`, `shards`, `kills`, `deaths`, `mobs_killed`, `broken_blocks`,
`placed_blocks`, `playtime_ms` (the same set the official API had), plus `ah_income`, `order_income`, `sell_income` (running totals in cents), and `rank`.
Money is a decimal string; the others are whole numbers (number or string). Every change is logged (see History).

| Route | Notes |
|---|---|
| `GET /v1/player/:player` | UUID (dashes optional) or username. `{ uuid, name, rank, stats, observedAt, stale }`. 404 until someone has reported them. |
| `GET /v1/balance/:player`, `GET /v1/balance/top?limit=` | Money only. |
| `POST /v1/balance/bulk` | `{ "uuids": [...] }`, 1-1000. `{ balances: [{ uuid, name, balance, observedAt, stale }], missing: [uuid] }`. For bots that track a list of players: sum or rank them yourself. |
| `GET /v1/stats/:player` | Official-API shape: `{ status, result: { money, kills, deaths, shards, playtime (ms), ... } }`, values as strings. Only stats someone reported are present. |
| `GET /v1/lookup/:player` | Official-API shape: `{ status, result: { username, uuid, rank? } }`. |
| `GET /v1/leaderboards/:type/:page` | `type`: `money`, `kills`, `deaths`, `shards`, `playtime`, `mobs_killed`, `broken_blocks`, `placed_blocks`. 50 per page. `{ status, result: [{ username, uuid, value }] }`. |
| `POST /v1/ingest/player` | `{ "players": [{ "uuid", "name", "rank"?, "stats": { ... }, "observedAt"? }] }`, 1-50. Only the stats sent change; an older `observedAt` never overwrites newer data. |
| `POST /v1/ingest/balance` | Older money-only form of ingest/player: `{ "observations": [{ uuid, name, balance }] }`. |

Ingest returns `{ accepted, rejected: [{ index, error }] }`.

### History

| Route | Notes |
|---|---|
| `GET /v1/history/:player/:stat?resolution=daily\|raw&days=30` | `stat` is `money` or any stat above. `daily` (default, up to 3650 days) is the last value of each day, kept indefinitely. `raw` is every change, kept `RETENTION_DAYS` (90) and pruned nightly. Max 1000 points: `{ points: [{ at, value }] }`. |

## Payments and income events

The mod reports payment lines it sees (`You paid NAME $N (+$T tax)`, feed lines such as `NAME was paid $N by NAME2`). Each is stored at once with
`status: "unconfirmed"`; a status never blocks or deletes a write. `source` is `direct` (the reporter was a party) or `feed` (a followed player's line).

| Route | Notes |
|---|---|
| `POST /v1/ingest/event` | `{ sender: { name, uuid? }, receiver: { name, uuid? }, amount, tax?, source: "direct"\|"feed", observedAt? }`. Names are resolved to UUIDs by the API (Mojang; `.Name` Bedrock names get a stable made-up id). Same sender, receiver and amount within `EVENT_DEDUP_WINDOW_MS` (1 s) is one event: `{ id, duplicate }`. A player token may send `direct` only as the sender or receiver. |
| `GET /v1/events/:player?source=&limit=` | Newest first, that player as sender or receiver. `{ id, sender, receiver, amount, tax, source, status, reporterCount, observedAt, checkedAt }`. There is deliberately no query for the events between two given players. |

`status` is `unconfirmed`, `consistent`, `contradicted` or `confirmed`. A job runs every 5 minutes: for an event older than 10 minutes it compares the receiver's `money`
history just before and just after it (each within 10 minutes). Balance up by at least the amount: `consistent`; both samples present and it did not: `contradicted`; otherwise it stays `unconfirmed` and is retried for 24 hours.
This is a weak check (a receiver who spent money in between looks contradicted). `confirmed` (a second matching witness, which would raise `reporterCount`) is reserved and not set yet. Events are deleted after 90 days.

### On-demand lookups

A read by **name** (`/v1/player/:name`, `/v1/balance/:name`, `/v1/stats/:name`) for a player with no data, or money older than 10 minutes
(`REFRESH_AFTER_MS`), queues a lookup. Any mod with lookups on (the default) claims it, runs the balance command for that name and posts the amount.
The answer says `refreshing: true` until it arrives. Add `?wait=8` (seconds, max 10) to hold the response until the fresh balance is in:

```
GET /v1/balance/Steve?wait=8   ->  { name, balance, observedAt, stale, refreshing: false }
```

Only money can be fetched this way, and only while at least one mod user is on the server. The player does not need to be online or
running the mod. The API resolves the name to a UUID itself (Mojang lookup; names starting with `.` are Bedrock and get a made-up stable id).
Nothing runs when nobody reads, and `LOOKUPS=false` turns the queue off.

| Route | Notes |
|---|---|
| `POST /v1/work/claim` | Player token. Returns up to one `{ "lookups": [{ "name" }] }` and marks it yours. |
| `POST /v1/work/result` | Player token. `{ name, money }`, accepted only from the player who claimed `name`. |

**Coverage.** There is no server-side source: the API only knows players who run the mod (their own
stats) plus whoever is looked up on demand (balance only).

## Auction house

| Route | Notes |
|---|---|
| `GET /v1/auction/list?item=&sort=unit&limit=50` | Live listings. `sort` is `unit` (per-item price), `price` (stack price) or `recent`. Max 200. |
| `GET /v1/auction/price/:item` | `{ item, lowest, median, highest, listings, items }`, prices per single item; the median is weighted by stack size. 404 when nothing live. |
| `POST /v1/ingest/auction` | Reporter. `{ "listings": [{ "item", "seller", "count", "price", "expiresAt"? }] }`, 1-200 items. `price` is the whole stack; `item` is a Minecraft id with or without `minecraft:`. Re-sending a listing refreshes it. |

A listing is identified by seller + item + count + price, so two identical listings from one seller count as one.

## Health

`GET /health` returns `{ ok: true }`.
