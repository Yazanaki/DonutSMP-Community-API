# DonutSMP Community API: client mod

A Fabric client mod (Minecraft 1.21.11) that reports your own DonutSMP stats and who is online to the
Community API. See [docs/mod-spec.md](../docs/mod-spec.md) for what it does and why.

**Status: written but never compiled or run.** The Minecraft calls in `Reporter.java` (scoreboard,
tab list, `joinServer`) were written from memory of the 1.21.x Mojang-mapped API and may need small
fixes when you build. The default sidebar patterns in `StatsExtractor.defaultPatterns()` are guesses.

## Build

```
./gradlew build        # jar in build/libs/, needs Java 21; the wrapper downloads Gradle 8.14
./gradlew test         # Parse and StatsExtractor tests (no Minecraft needed to read them)
./gradlew runClient
```

Uses Fabric Loom 1.15 (works on Java 21). Newer Loom versions need Java 25; if you move to one, update the Gradle wrapper too. If Loom rejects 1.21.11, use the version Fabric's template page lists for it.

## First run

1. Set `DEFAULT_API_URL` in `Config.java` before publishing (so players need no setup), or use `/donutapi url https://your-api`.
2. `/donutapi signin`: proves to the API that you own the account (Mojang's `joinServer`), stores a token in `config/donutapi.json`.
3. Join DonutSMP, run `/donutapi dump` to see the sidebar lines the mod reads and what it would send,
   then fix the patterns in `config/donutapi.json` until the right stats show up.

## Commands

`/donutapi status | on | off | signin | url <https://...> | dump`
