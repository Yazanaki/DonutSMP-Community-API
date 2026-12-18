# DonutSMP Community API

A community-run API for DonutSMP data (player balances, auction house prices), filled in by
players running a client mod (see [mod spec](docs/mod-spec.md)). It does what the official API did, but the
data comes from people's game clients instead of the server, so it only knows players who run the mod
or were seen in someone's tab list.

- **Global API** (`npm start`): anyone can read; people with a reporter key can write.
- **Yazanaki copy** (`npm run start:yazanaki`): the same API plus the combined DonutSMP balance of
  every Yazanaki member, for the KenzAI branch view embed. It is the same code with one extra
  route file ([`src/variants/yazanaki.js`](src/variants/yazanaki.js)), run as its own instance with its own database prefix.

Docs: [API reference](docs/API.md) · [Client mod spec](docs/mod-spec.md) · [Hosting it publicly](docs/HOSTING.md)

## Run it

Needs Node 18+ and, for real use, MariaDB/MySQL. With no `DB_HOST` it runs in memory (dev only).

```bash
cp .env.example .env     # fill in REPORTER_KEYS, ADMIN_KEY, DB_*
npm install
npm start                # global API
npm run start:yazanaki   # Yazanaki copy (use a different PORT and DB_PREFIX)
npm test
```

Tables are created on start. On a panel host the panel reinstalls packages on every start, so a restart is a deploy.

## Trust

Data is reported by players, so it can be wrong or faked. What the API does about it:

- Anyone running the mod can sign in with their Minecraft account (verified with Mojang), but a player
  token can only report that player's own stats. Fixed reporter keys, issued by the maintainer, can report anyone.
- Every balance has `observedAt`, and is flagged `stale` after 24 h (`STALE_MS`).
- Auction listings expire 15 min after the last time any reporter saw them (`LISTING_TTL_MS`), and
  prices are a stack-weighted median, so one odd listing does not move the number.
- Nothing here is authoritative for money decisions. Treat it as a good estimate.
