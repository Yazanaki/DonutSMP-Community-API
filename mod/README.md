# DonutSMP Community API: client mod

Unofficial Fabric client mod (Minecraft 26.1+) that reports your own DonutSMP stats and payments to the
Community API. See [docs/mod-spec.md](../docs/mod-spec.md) for what it does and why.
**Status: written but never compiled or run.** The Minecraft calls (scoreboard,
**Status: written but never compiled or run.** The Minecraft calls in `Reporter.java` (scoreboard,
the sidebar, `joinServer`, `sendCommand`, the game-message event) match what YazanakiClient compiles against 26.1, but this mod has not been built and may need small
fixes when you build. The default sidebar patterns in `StatsExtractor.defaultPatterns()` are guesses.

## Build

```
./gradlew build        # jar in build/libs/, needs Java 25; the wrapper downloads Gradle 9.9.4
./gradlew test         # Parse and StatsExtractor tests (no Minecraft needed to read them)
./gradlew runClient
```

Uses Fabric Loom 1.20 (the non-remapping plugin `net.fabricmc.fabric-loom`, for unobfuscated 26.x). The Minecraft calls match the ones YazanakiClient already compiles against 26.1, but this mod itself has not been built.

## First run

The API address is the constant `Config.API_URL`; it is fixed in the build, so a release must set it. There are no commands: on the first time on a configured server the mod signs in by itself (Mojang's `joinServer`) and stores a token in `config/donutapi.json`. Progress goes to the game log.

To check the sidebar patterns, join DonutSMP with a build and look at the log, then fix `patterns` in `config/donutapi.json` until the right stats are reported. Settings: `enabled`, `balTimer`, `balIntervalMin`, `lookups`, `events`, `serverAddresses`, `patterns`, `replyPattern`, `eventRules`.
