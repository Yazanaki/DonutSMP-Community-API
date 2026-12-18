# DonutSMP Community API: client mod

Unofficial Fabric client mod (Minecraft 26.1+) that reports your own DonutSMP stats and payments to the
Community API. See [docs/mod-spec.md](../docs/mod-spec.md) for what it does and why.
**Status: written but never compiled or run.** The Minecraft calls (scoreboard,
**Status: written but never compiled or run.** The Minecraft calls in `Reporter.java` (scoreboard,
the sidebar, `joinServer`, `sendCommand`, the game-message event) match what YazanakiClient compiles against 26.1, but this mod has not been built and may need small
fixes when you build. The default sidebar patterns in `StatsExtractor.defaultPatterns()` are guesses.

## Build

```
./gradlew build        # jar in build/libs/, needs Java 25; the wrapper downloads Gradle 9.9
./gradlew test         # Parse and StatsExtractor tests (no Minecraft needed to read them)
./gradlew runClient
```

Uses Fabric Loom 1.20 (the non-remapping plugin `net.fabricmc.fabric-loom`, for unobfuscated 26.x). The Minecraft calls match the ones YazanakiClient already compiles against 26.1, but this mod itself has not been built.

## First run

1. Set `DEFAULT_API_URL` in `Config.java` before publishing (so players need no setup), or use `/donutapi url https://your-api`.
2. `/donutapi signin`: proves to the API that you own the account (Mojang's `joinServer`), stores a token in `config/donutapi.json`.
3. Join DonutSMP, run `/donutapi dump` to see the sidebar lines the mod reads and what it would send,
   then fix the patterns in `config/donutapi.json` until the right stats show up.

## Commands

`/donutapi status | on | off | signin | url <https://...> | dump | bal on|off|interval <min> | lookups on|off | events on|off`
