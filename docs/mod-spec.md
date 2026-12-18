# Reporter mod spec (separate from the Empire mod)

A small Fabric client mod, **not** part of the Yazanaki Empire mod: no Empire sign-in, no
Yazanaki dependency, usable by anyone. It reads DonutSMP data the player already sees and
reports it to this API. It lives in its own repo and jar.

> **Not verified.** The exact DonutSMP chat wording, GUI layout and its rules on client mods were
> not checked when this was written. Every pattern below is a placeholder to be captured from the
> real server, and the mod must not ship until DonutSMP's rules on client mods are checked.

## Principles

- **Passive only.** The mod reads chat, the scoreboard and screens the player opens. It never sends
  commands or clicks for the player. (The treasury payout runner in the Yazanaki stock spec is the
  opposite and stays in the Yazanaki Client.)
- **Opt-in.** First run asks for the API URL and a reporter key and shows what will be sent. A toggle per data type.
- **Server-gated.** Active only when connected to DonutSMP (address list in config).
- **Minimal data.** Sends only UUID, username, balance, and listing fields. Never chat, coordinates or tokens.

## Balance check

Sources, best first (confirm which exist):

1. **Own balance on screen:** the sidebar scoreboard or a tab/action-bar line showing money.
2. **Own balance after `/bal`:** when the player runs it themselves, parse the reply line.
3. **Other players:** `/bal <name>` only if DonutSMP allows it; the mod never runs it itself.
   Other players' balances otherwise come from other reporters, which is why coverage depends on how many people run the mod.

Parsing: one regex per source, anchored, in a config file so a wording change is a config update.
Amounts may use suffixes (`1.5K`, `2M`, `3B`); parse with exact decimal maths and send a plain
decimal string (`money.js` shows the rules). Reject anything that does not match exactly, and
ignore lines that look like player chat (a player must not be able to fake a balance line).

Send: batch up to 50 observations and `POST /v1/ingest/balance` at most every 30 s, only when the value changed or is older than 10 min.
Identity: `mc.player.getUUID()` and the logged-in name.

## Auction house

When the player opens the auction GUI, read the item stacks in the visible page: item id, count,
seller and price from the item tooltip lines (placeholder patterns, captured per server version),
and the time left. Send them to `POST /v1/ingest/auction` once per page view (de-duplicated for 60 s).
Because listings are only seen while someone browses, the API treats them as live for 15 minutes.

## Reliability

- Persistent outbox on disk so reports survive an API outage; retry with backoff.
- HTTP on a worker thread, never the render thread. HTTPS only.
- Key stored in the mod's config file; never logged.

## Test order

1. Capture real lines from DonutSMP into fixtures and unit-test the parsers.
2. Balance reporting with one person, compare with the in-game number.
3. Auction reporting for a few items, compare `price/:item` with the GUI.
4. Open to more reporters.
