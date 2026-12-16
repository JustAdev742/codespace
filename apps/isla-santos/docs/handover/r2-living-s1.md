# Round 2, Living world, stage 1: traffic and parked cars (handover)

Branch `r2/living-s1`. Keep this file current. Design, measured costs and limits are in
[LIVING_WORLD.md](../LIVING_WORLD.md).

## Done (works in the running game, verified there)
- Lane graph `src/shared/sim/nav/laneGraph.ts` (lane links, junction connectors as arcs, conflict
  points, hold-back lines at the painted stop bar, safe speeds, locate), `route.ts` (wander
  weights, A*), `edgeGrid.ts` (edges near a point). Topology eager (about 90 ms), geometry lazy.
- Drivers `src/shared/sim/traffic/sim.ts` + `agent.ts`: IDM following across junctions, signals
  from `shared/world/signals.ts`, stop and all-way stop, gap acceptance, unprotected lefts waiting
  inside, never blocking the box, lane changes, passing stopped things, horn, panic, siren hook,
  deadlock recovery (pushy, forced, flagged stuck). Kerb parking bays `parking.ts`.
- Client `src/client/gameplay/traffic/`: population (budget x hour x district, unseen spawn and
  despawn, area runs ahead of a fast player), kerb parking (deterministic per street), instanced
  fleet renderer (near / far / hull tiers, lamps, indicators, headlight pools), kinematic and fixed
  stand-in colliders near the player, promotion to a physics Vehicle on predicted or real contact,
  bullets, explosions (trafficDisturb) and the player's hand on the door; AI pilot drives physics
  cars through DriveInput; calm cars demote back to rails; taking an occupied car
  (`vehicle:taken`); debug commands and overlay (`debug.ts`).
- Vehicles: repaintable bodies (`vehicles/paint.ts`), AI driver slot, launch at speed, wet grip,
  indicators and hazards, one real headlight spot for the driven car, engine voices shared with
  traffic (`offerEngine`).
- Tests: `laneGraph.test.ts`, `sim.test.ts`, `soak.test.ts` (Node), `tests/e2e/traffic.spec.ts`.

## In progress
- docs/LIVING_WORLD.md with the measured costs (kinematic tier at 20/40/60/90 cars, physics car).

## Next
- Visual review at junctions, night (trafficEnv darkroom until the sky lane is merged), rain.
- Parked cars in estate driveways (plans have `driveway`); the plans have no car parks yet.

## Known problems
- About 0.3 % of connectors (tiny edges between overlapping junction boxes) meet their lanes at
  more than 12 degrees.
- Drivers are invisible (stage 2 adds people); `vehicle:taken` is where a driver will be pulled out.

## How to run and see it
- `npm run dev -- --port 5182`, then
  `http://localhost:5182/?notitle&spawn=156.2,-252.3,1.571` (Saltillo Avenue, Downtown).
- `?traffic=off` or `?traffic=2` (multiplier). Debug: `__ISLA__.call('traffic')`,
  `call('trafficDebug', true)`, `call('trafficAt', x, z)`, `call('trafficEnv', 1, 0, 22, true)`
  (night, darkened by hand), `call('simulate', 10)` (ten game seconds without drawing).
