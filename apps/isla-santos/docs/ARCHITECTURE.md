# Isla Santos — system architecture

```
data/world/isla-santos.map.json  ← canonical geography (one file; calibrate here)
        │
        ▼
src/shared/  (pure TypeScript: no DOM, no WebGL; runs in browser AND Node)
  math/       seeded RNG, 2D geometry
  world/      spec schema, geo queries, deterministic world generation
              (terrain height, road graph, lots/buildings, collision data)
  net/        protocol + codecs                         [online team]
  services/   service interfaces + rules (economy etc.) [online team]
        │                                   │
        ▼                                   ▼
src/client/ (browser)                     src/server/ (Node authoritative server)
  core/      engine loop, DI, events,        sessions, auth, replication,
             input, settings, profiler,      validation, persistence (PostgreSQL),
             debug API                       presence/matchmaking (Redis)
  physics/   Rapier world
  render/    renderer + pipeline
  world/     meshes, streaming, sky, water, weather   [world team]
  gameplay/  player, camera, vehicles, AI, combat,     [world team]
             police, missions, interiors
  net/       services + online client                  [online team]
  ui/        HUD, menus, map                           [principal]
  audio/     procedural audio engine                   [world team]
```

## Engine loop

`Engine.step(dt)` runs every registered `System` in ascending `phase`:

| Phase | Typical systems |
|---|---|
| Input 0 | input sampling |
| Network 100 | receive snapshots, apply server state |
| PreSimulation 200 | player intent → forces, vehicle model, AI steering outputs |
| Physics 300 | Rapier step |
| PostPhysics 400 | read back transforms, collision responses, damage |
| AI 500 | traffic, pedestrians, police decisions |
| Gameplay 600 | wanted level, missions, interactions, economy events |
| Animation 700 | skeletal animation, IK |
| Camera 800 | camera rigs |
| Audio 900 | audio parameters |
| World 1000 | streaming, LOD, time of day, weather |
| Render 1100 | render pipeline |
| UI 1200 | HUD/menu updates |

- `fixedUpdate(dt)` runs at **60 Hz fixed** (simulation, physics, AI ticks).
- `update(dt)` runs once per rendered frame; `lateUpdate(dt, alpha)` gets the interpolation
  factor for smoothing visuals between fixed steps.
- `engine.timeScale` (slow motion) and `engine.paused` affect simulation only; rendering continues.

## Services, tokens and events

- Services are published with typed tokens: `ctx.provide(PhysicsToken, physics)`; consumers
  resolve them in `init(ctx)` with `ctx.get(Token)`. Tokens live next to their service.
- Cross-system notifications use the typed `EventBus`. Modules add events via module
  augmentation of `GameEvents` in their own files — nobody edits a shared event list.
- `window.__ISLA__` (src/client/core/debug.ts) is the only automation surface for tests,
  screenshots and perf runs. Register commands with `registerDebug(name, fn)`.

## World pipeline

1. `parseMapSpec()` validates the JSON (zod + cross-reference checks).
2. `IslandGeo` answers land/water/district/zone queries.
3. Shared, deterministic generators (seeded `Rng`, never `Math.random`) produce terrain
   heights, the road graph, blocks/lots/buildings and static collision data. The server runs
   the same generators for validation and AI navigation.
4. The client turns generated data into meshes per streaming cell and loads/unloads them
   around the camera within the active quality profile's budgets.

## Modes

`?mode=freeroam` (default), `?mode=story`, `?mode=online`. Services (economy, inventory,
garage, properties, progression, save) are interfaces with a local implementation for
single-player and a server-backed implementation online; gameplay code only sees the interface.

## Ownership (parallel development)

| Area | Owner | Paths |
|---|---|---|
| Engine core, boot, UI, integration, docs | Principal | `src/client/core`, `src/client/main.ts`, `src/client/boot.ts`, `src/client/ui`, `src/client/physics`, `src/client/render/renderer.ts`, `docs/` (shared files), `package.json` |
| World & gameplay | Agent 1 | `src/shared/world/gen/**`, `src/client/world/**`, `src/client/render/**` (except renderer.ts), `src/client/gameplay/**`, `src/client/audio/**`, `src/shared/content/**` |
| Online & infrastructure | Agent 2 | `src/shared/net/**`, `src/shared/services/**`, `src/server/**`, `src/client/net/**`, `tools/dev-services.sh`, `deploy/**`, `tests/load/**` |
| Map spec | Principal | `data/world/**`, `src/shared/world/{spec,geo,mapData}.ts` |

Changes outside your paths go through the principal. Dependencies are added only by the principal.
