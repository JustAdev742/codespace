# Round 2, Living world, stage 1: traffic and parked cars (handover)

Branch `r2/living-s1`. Keep this file current.

## Done
- `src/shared/sim/nav/laneGraph.ts`: lane graph (lane links, junction connectors, conflict points,
  safe speeds, locate). Topology eager, geometry lazy.
- `src/shared/sim/nav/route.ts`: wander weights and A* over lanes.

## In progress
- Traffic simulation core (`src/shared/sim/traffic/`): drivers, junction rules, lane changes.

## Next
- Client traffic system (kinematic tier on `Vehicle`, promotion to physics, population, parked cars).
- Rendering tiers, lights, sounds, debug commands, tests, docs/LIVING_WORLD.md.

## Known problems
- About 0.3 % of connectors (tiny edges between overlapping junction boxes) meet their lanes at
  more than 12 degrees.

## How to run
- `npm run dev -- --port 5182`, then `http://localhost:5182/?notitle&spawn=156.2,-252.3,1.571`.
