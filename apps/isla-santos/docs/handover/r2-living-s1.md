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

- docs/LIVING_WORLD.md: design, measured costs (kinematic tier at 0/20/40/60/90 cars, a physics
  car, lane graph build and memory, the soak), limits. docs/VEHICLES.md brought up to date.

## Since the restart (17 Dec)
- Checked the saved state: typecheck, unit suite (479 passed, 50 skipped without PostgreSQL),
  browser suite (12 passed, 15 min) and `tools/check-demo.mjs` (28 checks) all pass.
- Night: headlight pools were white fans under the real night exposure; now dipped-beam shaped,
  a fifteenth as bright, halogen or LED colour per model, culled on their own, and kept by
  traffic under physics.
- Population: new cars favour streets near the player and unseen cars beyond 215 m are recycled,
  so the budget is where it is seen (cars within 150 m downtown: mean 8.5 -> 13 of 43-46).
  Working-day traffic level raised (0.70-0.78 -> 0.78-0.86).
- At speed the nearness bias and the early recycling fade out and each pass tries harder, so a
  freeway drive at 37 m/s keeps its cars (42-48 of 42-49, 11-24 ahead in the same carriageway;
  it fell to 26 of 46 before).
- The browser test now also takes a car from its driver while it waits in a queue.

## In progress
- Nothing. Final checks on b813d322, after merging the principal's branch at 0f8e9e91 (people
  kit, street light): typecheck; unit suite 497 passed, 50 skipped (no PostgreSQL or Redis);
  browser suite without online.spec 12 passed (15.8 min); `tools/check-demo.mjs` all 29 checks
  (a first run timed out clicking Free Roam with the machine at load 8.6; the re-run passed).

## Next (stage 2 and later)
- People: put each person's appearance behind a small description (body or model, clothing
  colours per region, accessories, height, build) that the coming character system can fill;
  never the same model with the same look twice in sight. Drivers get out on `vehicle:taken`.
- Parked cars in estate driveways (plans have `BuildingPlan.driveway`, the client does not draw
  driveways yet); the plans have no car parks.
- Rain: the sky lane's clock and night are real now (`setTime`), but `EnvironmentApi.wetness()`
  is 0 until its weather stage; wet grip and wet driving are tested with `trafficEnv`.
- Drivers and pedestrians from `src/client/people` (PeopleToken, merged 17 Dec): the nearest two
  dozen as full people, a person costs about 8 draw calls and 40-60k triangles.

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
