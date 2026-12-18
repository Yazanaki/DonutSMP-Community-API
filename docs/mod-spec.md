# DonutSMP Community API mod (client side)

A normal Fabric client mod anyone can install. While the player is on DonutSMP it reads what the
game already shows them and reports it to the API, so anyone can build Discord bots and sites that
show a player's balance, playtime, shards, kills, deaths and so on. It stands alone (no other mod is
needed) and lives in `mod/` of this repo.

> **Not verified.** DonutSMP's scoreboard/chat wording and its rules on client mods were not
> checked, and the mod has not been compiled or run. Every pattern below is a placeholder to
> capture from the real server. Do not publish before reading DonutSMP's rules on mods.

## How it works (the "network web")

Each player running the mod is a sensor for their own account. Data only flows while at least one
mod user is on DonutSMP; a player nobody running the mod has seen has no data. That is inherent.

```
mod (in game) ──HTTPS──> API (your host) ──> MariaDB
                              ^
              Discord bots, websites read it
```

## What it reports

The stat list matches what the official API offered (`stats` + `lookup` + leaderboards):

| Stat | Likely in-game source (to confirm) |
|---|---|
| `money` | sidebar scoreboard; reply to `/bal` |
| `shards` | sidebar scoreboard |
| `kills`, `deaths` | sidebar scoreboard |
| `playtime_ms` | sidebar scoreboard (text like `1d 2h`, converted to ms) |
| `mobs_killed`, `broken_blocks`, `placed_blocks` | not on the sidebar; only if the player opens a stats screen or runs `/stats` themselves |
| `rank` | sidebar scoreboard (optional `rankPattern`) |
| payments | system and feed lines matching `eventRules` (see below) |

Rules the mod follows:

- **Reads only what the player sees**: the sidebar and system/feed lines, never player chat. The only command it ever sends is the balance command (below); it never clicks or reacts to chat.
- **Own account only for stats.** The API only accepts a player's stats from that player's token.
- **No roster, no radar.** The mod does not read or report the tab list, positions or who is online together.
- **Opt-in and server-gated.** Active only on DonutSMP's addresses; an on/off toggle; shows what it sends.
- **Minimal data.** UUID, username, stats, rank. Never chat, coordinates, IP or tokens.
- **Anchored parsing.** Lines are parsed with per-version patterns in a config file; anything that
  does not match exactly is ignored, and player chat is never parsed as a stats line.

## Sign-in

On first run the mod calls `POST /v1/auth/start`, joins that `serverId` with Mojang's session service
(`MinecraftSessionService.joinServer`, the call the game makes when joining a server), then
`POST /v1/auth/verify`. The token is stored in the mod's config file (never logged) and refreshed on a 401.

## Sending

- Own stats: `POST /v1/ingest/player` when a value changed, at most every 30 s, and every 10 min regardless.
- Payments: `POST /v1/ingest/event` for each line that matches a rule in `eventRules`. Failed or rate-limited reports go to `config/donutapi-queue.json` (max 200) and are retried every 30 s; state is reset when you leave the server.
- Reports queue on disk if the API is down; HTTP runs on a worker thread, HTTPS only.

## Background /bal

Two things send `/bal`, never more than one command per 30 s in total, never in the first minute on a server, and the reply line is hidden from chat:

- **Own balance on a timer**, default every 5 minutes (`balIntervalMin`, at least 3). `/donutapi bal on|off|interval <min>`. `/donutapi status` shows the last check.
- **Lookups for other players**, only when the API has a queued request (below). `/donutapi lookups on|off`.

Reply wording seen so far: `You have $320,378,611` and `NAME has $43.7`; `replyPattern` in the config matches both.

## On-demand lookups (on by default)

Unless you run `/donutapi lookups off`, the API borrows your client to read other players' balances, but only when someone has just asked
for one. The mod claims a queued name (the player can be offline; Bedrock `.names` work), runs `/bal <name>` once, hides that reply line, parses the amount
(`lookupPattern` in the config; a guess until checked against the real reply) and posts it back. At most one lookup every 10 seconds.
It is an automated command, so it is on by default only because the project owner chose that: **check that the server allows it.**

## Auction house (later)

When the player opens the auction GUI the mod can report the listings on the visible page to
`POST /v1/ingest/auction`. Placeholder tooltip patterns, same caveats. Not part of the first version.

## Build

Fabric, client only, Minecraft 26.1 and newer (built against 26.1, Java 25, Loom 1.20, Gradle 9.9). Not yet checked on 26.2 to 26.4.

## Test order

1. Capture real scoreboard and chat lines from DonutSMP into fixtures and unit-test the parsers.
2. Sign in and report your own stats; compare `GET /v1/player/<you>` with the game.
4. Publish for others only after the rules check and an API host are in place.
