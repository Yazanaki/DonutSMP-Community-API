# DonutSMP Community API

A free, community-run API for [DonutSMP](https://donutsmp.net) player data: balance, playtime, shards, kills, deaths,
payments and auction prices. Anyone can read it, so you can build Discord bots, websites and dashboards on it.

The data comes from players' own game clients running the **DonutSMP Community API mod**, not from the server.

> **Unofficial.** This project is not made, run or endorsed by DonutSMP. Check the server's rules before using the mod.

```
players' game (mod) ──> Community API ──> Discord bots, websites, you
```

Because the data comes from mod users, the API knows a player when a mod user has reported them or looked them up. If nobody running the mod is on the server, nothing new comes in.

<img width="2400" height="1260" alt="image" src="https://github.com/user-attachments/assets/ae60792b-a839-4d49-97da-125aaf0934f3" />



## I want to read data (bots and websites)

Reading is open. The API lives at **https://donutapi.bald.host** (we call it `API` below).

```bash
curl API/v1/balance/Steve            # { "name": "Steve", "balance": "1500000.50", "stale": false, ... }
curl API/v1/player/Steve             # all stats at once
curl API/v1/leaderboards/money/1     # top 50 by money (also kills, deaths, shards, playtime)
curl "API/v1/history/Steve/money?days=30"     # balance over time
curl API/v1/events/Steve             # recent payments to or from Steve
curl "API/v1/balance/Steve?wait=8"   # if there is no fresh balance, ask a mod to check and wait up to 8 s
```

A Discord bot in Node:

```js
const r = await fetch(`${API}/v1/balance/${name}?wait=8`);
if (r.ok) { const { balance, stale } = await r.json(); reply(`$${balance}${stale ? " (old)" : ""}`); }
```

Things to know:

- **Money is a string** like `"1234.50"`, never a float. Use a decimal or BigInt library to add amounts.
- **`stale: true`** means the number is more than 24 hours old.
- **A 404** means nobody has reported that player yet. With `?wait=` the API asks a running mod for their balance, which only works while a mod user is on the server.
- **Bedrock players** have names starting with `.` (for example `.Demigod3368`).
- If you wrote code for the old official DonutSMP API, `/v1/stats/:player`, `/v1/lookup/:player` and `/v1/leaderboards/:type/:page` have the same shape.
- Treat the numbers as a good estimate, not as proof for money decisions. Players report them, so they can be wrong.

Every route, with examples: **[API reference](docs/API.md)**.

## I play on DonutSMP (the mod)

The mod is a normal Fabric client mod for **Minecraft 26.1 and newer**. Install it like any other Fabric mod (needs Fabric Loader and Fabric API). It works in the background: you do not need to do anything while you play.

Installing the mod is the opt-in. There are no commands and it never writes to your chat. On your first time on DonutSMP it signs in by itself, using the same Mojang call the game makes when joining a server, to prove you own your Minecraft account. No password or Minecraft token is sent to the API.

**What it sends**

- Your own stats from the sidebar: money, shards, kills, deaths, playtime.
- Your payments (`You paid ...`) and payment lines from your feed.
- Balances of other players when someone asks the API for them.

**What it never does**

- Read or send player chat, coordinates, other players' positions or health, your inventory, your IP or your tokens.
- Show anything in game, or add radar-style features.
- Click, place, craft or run any command except the balance command below.
- Send other players' stats (the API only accepts your stats from your own account).

**The balance command.** In the background the mod runs `/bal` for you: your own balance every 5 minutes, and another player's balance when someone asks the API for it. It sends at most one command every 30 seconds, waits a minute after you join, and hides the reply from your chat. **This is an automated command. Check that DonutSMP allows it before you use the mod.**

**Settings** are in `config/donutapi.json` (restart the game after editing): `enabled`, `balTimer`, `balIntervalMin` (3 or more), `lookups`, `events`, `serverAddresses`. Progress is written to the game log (search for `donutapi`). Reports that cannot be delivered (API down) are saved to `config/donutapi-queue.json` and retried. To stop everything, set `"enabled": false` or remove the mod.

Build it yourself: [mod/README.md](mod/README.md).

## How the data is checked

The data is reported by players, so it can be wrong. What the API does about it:

- Anyone can sign in with their Minecraft account (verified with Mojang), but a player's token can only report that player's own stats and their own payments.
- Every value has a time and is flagged `stale` after 24 hours.
- Payments are stored at once as `unconfirmed`. A background job compares the receiver's balance before and after and marks the payment `consistent` or `contradicted`. This is a weak check, so treat the status as a hint.
- History is kept: every change for 90 days, one value per day forever.

## Contributing

This is a community project and pull requests are welcome. Read **[CONTRIBUTING.md](CONTRIBUTING.md)** first. It explains how to set up, what the project will not do, and how to help the most: sending real samples of the server's chat and sidebar wording.

## License and credit

MIT, copyright Yazanaki Empire (DEMXN13). Anyone may use, change and share it, as long as the copyright notice in [LICENSE](LICENSE) stays with it. That is the credit we ask for: if you fork it or build on it, keep the notice and say where it came from.

## More

[API reference](docs/API.md) · [Mod design](docs/mod-spec.md) · [Contributing](CONTRIBUTING.md)
