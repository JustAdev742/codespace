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

## Input devices and the stage

- Gameplay reads **actions and axes** from `core/input.ts` (`input.down('fire')`,
  `input.axis('steer')`, `input.lookDelta()`), never a device. Keyboard and mouse, a gamepad and
  the on-screen touch controls all feed the same actions; `input.lastDevice` says which was used
  last, and the UI shows prompts and controls for it.
- Touch is drawn and read by the UI (`ui/touch/`) and fed in through `setVirtual`,
  `setVirtualStick` and `addLook`. No gameplay system knows about fingers.
- Everything on the page (canvas, UI, loading screen) lives in `#stage`. On a phone held upright
  the stage is turned a quarter turn so the game is played on the long edge. Styles measure the
  stage (`cqw`, `cqh`, `@container stage`) and pointer code uses `localPoint` / `stageDelta`
  (`core/device.ts`); the rules are in [conventions](CONVENTIONS.md#user-interface) and the
  player-facing description in [controls](CONTROLS.md).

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
5. Beyond the streamed cells, two whole-island layers keep the horizon full: the far terrain
   (one mesh, 32 m grid, with the road overlay painted in) and the far city
   (`world/build/farCityBuild.ts`, `world/materials/facadeFar.ts`, `world/streaming/farCity.ts`):
   every building part as one instanced box of 64 bytes (72,840 boxes, 4.5 MB for the island),
   built in 1024 m chunks by the cell workers, drawn out to five view distances with the facade
   material's own fragment stage, so a far building has the walls, colours and lit windows it
   has close up. A one-texel-per-cell mask (0 not drawn, 160 drawn without its buildings, 255
   drawn with them) hides each far layer where the streamed cells draw their own. Far boxes are
   placed in the vertex shader from instance data, so a pass that redraws the scene with an
   override material (normals, depth, velocity) must skip them (`userData.farCity`).

## Modes

`?mode=freeroam` (default), `?mode=story`, `?mode=online`. Services (economy, inventory,
garage, properties, progression, save) are interfaces with a local implementation for
single-player and a server-backed implementation online; gameplay code only sees the interface.

## Ownership (parallel development)

Ownership moves with each round of work. Round 2 (now):

| Area | Owner | Paths |
|---|---|---|
| Engine core, boot, contracts, UI, audio, online client and server, integration, shared docs | Principal | `src/client/core`, `src/client/main.ts`, `src/client/boot.ts`, `src/client/ui`, `src/client/audio`, `src/client/physics`, `src/client/render/renderer.ts`, `src/client/net`, `src/server`, `src/shared/net`, `src/shared/services`, `src/shared/world/{spec,geo,mapData,signals}.ts`, `data/world`, `docs/` (shared files), `package.json` |
| World look: sky, time of day, weather, lighting, post-processing, street dressing | Agent 1 | `src/client/render/**` (except `renderer.ts`), `src/client/world/**`, `public/assets/**`, `docs/RENDERING.md`, `docs/WORLD_GENERATION.md`, `tests/e2e/world*.spec.ts`; additive changes only in `src/shared/world/gen/**` |
| Living world: traffic, parked cars, pedestrians, police and wanted level | Agent 2 | `src/client/gameplay/**`, `src/shared/sim/**`, `src/shared/content/**`, `docs/LIVING_WORLD.md`, `tests/e2e/{traffic,peds,police}*.spec.ts`; additive changes only in `src/shared/world/gen/**` |

Round 1 was: world generation, streaming and ground rendering (Agent 1), backend, game server,
services and online client (Agent 2), UI, audio, player, vehicles, combat and buildings (principal).

Changes outside your paths go through the principal. Dependencies are added only by the principal.

Contracts both lanes build on (`src/client/core/contracts.ts`): `WorldDataToken` (the generated
island: road network with lanes, junction approaches, connections and control), `WorldQueryToken`,
`GameClockToken`, `EnvironmentToken` (night, wetness, rain, visibility, light direction, wind),
`WantedToken`, `HudToken`, `AudioToken`. Traffic signal timing is one shared pure function,
`src/shared/world/signals.ts`: whatever draws the lamps and whatever obeys them call the same
function with the same clock (`Engine.simTime`), so they agree without talking to each other.
