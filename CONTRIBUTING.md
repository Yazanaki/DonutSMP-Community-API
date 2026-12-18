# Contributing

Thanks for helping. This is a community project: anyone can open an issue or a pull request.

## What this project is, and is not

A one-way, public data API for DonutSMP, fed by a client mod that reads what the player's own game already shows them. Because players trust the mod with their accounts, some things are **out of scope and will not be merged**:

- Anything that shows or reports other players' positions, health, inventories, who is online, or who was online with whom (no radar or ESP-style features).
- Reading or reporting player chat. Only system and feed lines that match a configured pattern are read.
- Sending commands in reaction to chat or feed messages. The only command the mod sends is the balance command, on a timer or when the API asks.
- Macros, auto-click, auto-place, inventory automation, crafting changes, or exploiting bugs. If you find a server bug, report it to DonutSMP staff.
- Letting one token report for more than one account.
- API routes for transfer history between two given players, or proximity.
- Branding that suggests the project is official DonutSMP.
- Chat output from the mod unless the player typed a `/donutapi` command.

If you are unsure, open an issue before writing code.

## Setting up

API (Node 18+):

```bash
npm install
npm test            # node --test test/*.test.js
npm start           # in-memory store unless DB_HOST is set (see .env.example)
```

Mod (Java 25, Fabric, Minecraft 26.1+): see [mod/README.md](mod/README.md). Run `./gradlew build` and `./gradlew test` in `mod/`. The tests for the pure parsing code (`Parse`, `StatsExtractor`, `EventParser`) do not need Minecraft.

## How to help the most

**Real samples.** The mod reads wording from DonutSMP (sidebar, `/bal` replies, payment lines). Wording we have seen is in the defaults; the rest is guessed. If you see a line the mod misses, open an issue with the exact text (you can remove other players' names) from `/donutapi dump` or your chat log. Auction, order and `/sell` income lines are still unknown.

**Other Minecraft versions.** The mod is built for 26.1. Reports and fixes for 26.2 to 26.4 are welcome.

**Bugs and tests.** A failing test or a clear reproduction is the best bug report.

## Pull requests

- Keep each PR to one change. Explain what it does and why.
- Add or update a test for new logic. Money is always BigInt cents inside the API and a decimal string on the wire; never use floats for money.
- Update `docs/API.md` if a route changes, and keep the README accurate for users.
- Do not commit secrets, tokens, `.env` or your `config/donutapi.json`.
- Match the existing code. Small and boring is better than clever.
- Say what you tested and what you could not (for example "not run in game").

Database changes must be safe on an existing database: new columns and tables are created by `init()` in `src/store/mysql.js`, and old data is never dropped without a migration.

## License

By opening a pull request you agree that your contribution is released under the project's [MIT license](LICENSE). You keep credit through the git history and the contributors list.

## Security

Do not open a public issue for a way to forge another player's data or steal a token. Contact the maintainers privately first.
