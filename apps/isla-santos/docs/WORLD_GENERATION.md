# World generation

How Isla Santos is built from the canonical map spec (`data/world/isla-santos.map.json`, see
`docs/WORLD_SPEC.md`): terrain, the road and rail network, graded ground, city blocks, lots,
building plans and landmarks, and the `WorldData` facade that rendering, physics, the server
and gameplay query.

All of it lives in `src/shared/world/gen/`. It is plain TypeScript with no DOM, WebGL or Node
APIs: it runs in Node (server movement validation, tools, tests), in the browser main thread and
in Web Workers (both measured below). Generation is deterministic for (spec, seed): every
random choice comes from a seeded `Rng` or hash, never `Math.random`, and the order in which
streaming cells are requested never changes a result (tested).

```ts
import { islaSantosGeo, islaSantosSpec } from '../mapData';
import { generateWorld } from './gen/world';

const world = generateWorld(islaSantosSpec(), islaSantosGeo(), seed); // ≈ 3.5–4 s, see Timings
world.groundHeight(x, z);           // graded terrain: the one ground function for everything
world.cell(cx, cz);                 // lots, buildings, collision boxes and decks of a 256 m cell
```

## Pipeline

| Step | Module | Global or lazy | What it produces |
|---|---|---|---|
| 1 | `terrain.ts` (+ `noise.ts`, `raster.ts`) | global | Height field model: `height`, `normal`, `slopeDeg`, `coastDistance`, `waterLevelAt`, `surfaceAt`; snapshot for workers |
| 2 | `mask.ts` | global | 8 m land-use raster: land, near-water band, parks, beaches, plazas, lakes, restricted zones (airport, port, rail yard, wetlands, dam) |
| 3 | `trunk.ts` (+ `router.ts`, `profile.ts`) | global | The spec's freeways, highways, mountain roads, arterials and collectors as 3-D alignments with structures |
| 4 | `interchanges.ts` | global | Diamond interchanges: on/off ramps where freeways pass over major roads |
| 5 | `streets.ts` (+ `names.ts`) | global | District street candidates by pattern, with original names |
| 6 | `graph.ts` | global | Planar junction graph: nodes, edges with 3-D centrelines, structures, attributes |
| 7 | `lanes.ts` | global | Lanes, junction approaches, lane-to-lane connections, junction control and signal phases |
| 8 | `roads.ts` (rail section) | global | The railway with its own profile and every road crossing classified |
| 9 | `grading.ts` | global (query-time) | Terrain graded to roads and rail: `groundHeight` |
| 10 | `blocks.ts` (in `city.ts`) | global | City blocks: faces of the ground-level street graph, inset by corridor widths |
| 11 | `landmarks.ts` (in `city.ts`) | global | Parametric landmarks, port cranes and container stacks, airport pavements and hangars |
| 12 | `lots.ts`, `buildings.ts` (via `city.ts`) | lazy, per block | Lots with street frontage and building plans by archetype |
| 13 | `world.ts` | lazy, per 256 m cell | `WorldCell`: lots, buildings, box colliders, road/rail deck pieces, edges |

`roads.ts` assembles steps 3–8 into a `RoadNetwork` (with a segment-grid spatial index), `city.ts`
steps 10–12 into a `CityPlan`, and `world.ts` everything into `WorldData`.

### 1–2. Terrain and land mask

Built before this stage (see the module docs in `terrain.ts`): about 0.9 s, 150 ns per height
query. `mask.ts` rasterises the spec polygons once (8 m cells) so the hundreds of thousands of
"may a road go here?" questions cost a few nanoseconds; anything that must be exact (lots and
buildings against water and parks) re-checks the real polygons.

### 3. Trunk roads (`trunk.ts`)

1. **Horizontal alignment per class.** Freeways and highways: tangent–arc alignment (waypoint
   corners filleted with large radii). Arterials and collectors: Catmull–Rom through the
   waypoints (long legs densified so the spline cannot overshoot). Mountain roads, and any
   collector or highway segment whose straight alignment would need more than 16 m of cut or
   fill: the grade-constrained router (`router.ts`) between consecutive spec waypoints, which
   stay as anchors.
2. **Router.** Hybrid A* on a 20 m lattice with 16 headings (king and knight moves), cost
   `length × (1 + steepness² + cross-slope)` up to the search grade (85 % of the design grade),
   quadratic penalty beyond it, impossible beyond 3×; turn penalties; admissible heuristic
   `max(distance, |Δh| / (1.1 · grade))`. On slopes no direct route can climb, a switchback
   walker zig-zags up the fall line at 62 % of the design grade. `fillet()` turns corners into
   circular arcs, so two consecutive 90° turns become a hairpin; `removeLoops` and `despike`
   clean the result.
3. **Reattachment and connectors.** Road ends that stop within 140 m of another surface trunk
   road are extended onto it; spec T-junctions whose host was re-routed are routed onto the
   host's new alignment; dangling freeway termini and bridge ends get a routed arterial
   connector (five were generated: Gateway Connector, Terminal Way, Seaward Connector,
   Ridgeback Parkway, Calle Portal), so the trunk network is one component.
4. **Crossings.** Every pair of alignments is intersected on a segment grid. Freeways never
   cross anything at grade: the later interstate passes over the earlier one, and a freeway
   passes over every other road (a freeway terminus meets surface roads at grade). Everything
   else crosses at grade unless the profiles cannot meet (> 2.5 m apart after solving), in which
   case the higher road bridges the lower one.
5. **Vertical profiles** (`profile.ts`). A Lipschitz solver: the cone envelopes `U = coneMin`,
   `L = coneMax` of the ground at the class's maximum grade bound every feasible profile; the
   surface starts at their midpoint, then hard bounds (decks, pins) are applied (lower bounds
   win), then two box passes smooth vertical curves, then the bounds are re-applied. Surface
   roads are solved first with shared junction heights; freeways last, lifted over whatever
   they cross (7.5 m deck clearance) and onto 8.5 m viaducts through districts of density ≥ 0.65.
6. **Water.** Lakes get a deck 3.5 m above the surface; the sea and harbour a navigation
   envelope `deck = min(42, 8 + 0.07 · distance to shore)` m, so the two harbour bridges rise to
   about 28–31 m over the channel.
7. **Structures per sample.** Bridge (over water or a gorge), viaduct (elevated over land:
   freeways and ramps), tunnel (cut deeper than the class's `tunnelBelow`), else ground. Short
   gaps between structures are merged, very short structures dropped unless forced.

Result for the roads the brief measured (same 20 m grade windows; before = the spec polyline
simply following the terrain over 200 m windows, as measured before this stage):

| Road | Class | Before | After: max grade | Length (m) | Hairpins | Bridge / viaduct / tunnel (m) | Max cut / fill (m) |
|---|---|---|---|---|---|---|---|
| i1 (I-1) | freeway | 16.9 % | 6.0 % | 7629 | 0 | 0 / 4949 / 0 | 16.5 / 6.0 |
| i2 (I-2) | freeway | 8.7 % | 6.0 % | 8920 | 0 | 0 / 1035 / 0 | 0.5 / 5.9 |
| i3 (I-3) | freeway | 4.7 % | 6.0 % | 11040 | 0 | 0 / 4765 / 0 | 0.5 / 6.0 |
| i4 (I-4) | freeway | 1.6 % | 6.0 % | 9417 | 0 | 0 / 535 / 0 | 0.4 / 6.0 |
| sr_corona_hwy | mountain | 166.5 % | 12.0 % | 26998 | 15 | 5480 / 0 / 2005 | 29.9 / 14.0 |
| sr_highland_loop | mountain | 156.3 % | 12.0 % | 17271 | 8 | 4585 / 0 / 1825 | 32.9 / 14.6 |
| oceanview_coast_rd | highway | 47.3 % | 8.0 % | 13414 | 3 | 1860 / 0 / 0 | 4.8 / 5.6 |
| observatory_dr | collector | 47.8 % | 10.0 % | 3299 | 2 | 125 / 0 / 0 | 7.5 / 6.0 |
| reservoir_rd | collector | 82.7 % | 10.0 % | 11436 | 10 | 885 / 0 / 105 | 20.0 / 5.9 |
| santos_ave | arterial | 9.0 % | 8.0 % | 7211 | 0 | 250 / 0 / 0 | 0.1 / 5.5 |
| grand_meridian_ave | arterial | 12.1 % | 8.0 % | 12056 | 0 | 255 / 0 / 0 | 7.9 / 6.4 |
| eastwood_pkwy | arterial | 18.2 % | 8.0 % | 4760 | 0 | 180 / 0 / 0 | 9.0 / 5.5 |
| canyon_blvd | arterial | 8.8 % | 7.7 % | 4616 | 0 | 0 / 0 / 0 | 0.6 / 0.5 |
| miramar_blvd | arterial | 18.8 %, 440 m over water | 8.0 % | 3241 | 0 | 645 / 0 / 0 (lake bridge) | 10.7 / 5.4 |
| terminal_island_bridge | arterial | 640 m over water | 8.0 % | 1047 | 0 | 857 / 0 / 0 | 0 / 5.3 |
| port_gateway_bridge | arterial | 580 m over water | 8.0 % | 771 | 0 | 776 / 0 / 0 | 0 / 0 |

(Probe: `buildTrunk` on seed 1 in Node; the "After" lengths are the routed alignments, so the
mountain roads are longer than their spec polylines.) Freeway grades are the 6 % design limit;
the steepest *edges* in the final graph are listed under Tests.

### 4. Interchanges (`interchanges.ts`)

Where a freeway passes over a highway, arterial or collector, a diamond interchange: per
carriageway an off-ramp and an on-ramp, each a path offset from the freeway centreline. A ramp
leaves the carriageway 380 m before the crossing with a 200 m smoothstep taper, runs parallel at
freeway half-width + 18 m, and meets the crossing road at a terminal where the off-ramp ends and
the on-ramp starts; the on-ramp tapers back in 380 m beyond the crossing. The far side mirrors
it, 25 m further out so no two ramps share a freeway node. Ramp profiles ride on the freeway's
profile while the two corridors overlap, are pinned to the crossing road at the terminal, and
follow the terrain at up to 7 % in between; beside a freeway viaduct a ramp stays up and
descends on a 5 % envelope near the terminal, so the street grid passes under it.

A side is only built if both ramps stay on dry unrestricted land (no water band, lake, park,
beach, plaza, airfield, port or rail yard), cross no other trunk road or the railway, meet the
crossing road exactly once at a ground-level terminal at least 45 m from its other junctions,
and solve within grade without tunnels or cuts deeper than 10 m. Interchanges along one freeway
are at least 950 m apart, best-ranked crossing roads first.

Built on seed 1: **9 interchanges, 34 ramps (13.5 km)**: eight full diamonds (I-1 × Grand
Meridian Ave and × Chamberlain Blvd, I-2 × Eastwood Pkwy, × Grand Meridian Ave and × La Mesa
Ave, I-3 × Rockford Dr and × Santos Ave, I-4 × Santos Ave) and one half diamond (I-4 ×
Strawberry Ave, where the avenue ends 90 m past the freeway). Ramps are named by exit number
along the freeway, e.g. "I-3 E Exit 2: Santos Avenue" and "Santos Avenue on-ramp to I-3 E".

### 5. District streets (`streets.ts`, `names.ts`)

Per district, by `streets.pattern` (32 districts: 18 grid, 5 organic, 2 winding, 4 rural, 3
special):

- **grid**: straight lines on the district's rotated grid (block size from the spec),
  phase-aligned to the trunk roads running through the district so arterials become grid
  lines; every third line an avenue in dense districts; downtown has numbered cross streets and
  alternating one-way local streets.
- **organic**: a domain-warped grid: long curving residential streets, sparser cross streets,
  some dropped (longer blocks), some split into pairs of cul-de-sacs, plus courts.
- **winding**: hillside streets traced along contours of the smoothed terrain, spaced by the
  block size, joined by connectors at a walkable grade (switchbacks where needed).
- **rural**: a few lanes from farms and trailheads to the nearest road, routed with the
  grade-constrained router.
- **none** (port, Terminal Island, airport): service road grids inside the port yards and the
  airport landside.

Everything is clipped to the district's cell and the land mask (no streets in water, in the
shoreline band, in parks, on beaches, in restricted zones or the plaza), and to a maximum
terrain grade. Names are original, themed per district (city, leafy, hill, rural, dock,
aviation) and unique across the island: 2,445 distinct names.

### 6. Planar graph (`graph.ts`)

1. **Deconfliction.** A street sample is dropped where it runs parallel to an accepted road
   closer than their half-widths allow, or where it would cross a freeway or ramp that is low
   (on earth — an embankment is solid however high — or on a deck under 5.5 m). Under viaducts
   streets continue. Accepted pieces join the index, so later streets deconflict against them.
2. **Crossings.** Street × street and street × surface trunk crossings become junctions;
   crossings with freeways, ramps or trunk structures are grade-separated. Trunk × trunk
   junctions (including ramp ends) come from the trunk and interchange records.
3. **Dangling ends** snap onto a road within 18 m or extend straight up to 70 m onto one
   (never through a low freeway); the rest stay dead ends with turning circles.
4. **Junction records** closer than 6 m (or 2.5 m along one line) merge (union–find).
5. **Connectivity.** Street components that do not reach the trunk get a straight connector
   (grade-checked) from a dead end to the nearest reachable road; what cannot connect is dropped
   (32 small components, 16.6 km on seed 1).
6. **Edges.** Lines are split at junctions (trunk lines also where the structure changes);
   street profiles are solved between junction heights (terrain-following, grade-limited); trunk
   edges keep the trunk profile. One-way streets that would trap traffic are opened (36).

Data model (`roadTypes.ts`):

- `RoadNode`: position, `kind` (`junction`, `end`, `joint`, `merge`, `diverge`), incident edges
  sorted clockwise, `control`, junction `radius`, `culDeSac`, `approaches`, `connections`,
  signal `phases`.
- `RoadEdge`: endpoints, `cls` (freeway, ramp, highway, arterial, mountain, collector, local,
  service), original `name`, route `ref`, `roadId`, `trunk`, `district`, `structure` (ground,
  bridge, viaduct, tunnel), `oneWay`, `lanesF`/`lanesB`, cross-section (lane width 3.6 m on
  freeways and ramps; median, shoulders, sidewalks per class), `halfWidth`, `corridorHalf`,
  `speedKmh`, 3-D centreline `pts` with arc lengths `cum`, `maxGrade`, `firstLane`.
- `Lane`: edge, direction, index (0 = kerbside), signed centre offset, width.
- Helpers: `edgePointAt(e, s, lateral, out)` (allocation-free), `laneOffsets`,
  `carriagewayHalfWidth`, `corridorHalfWidth`, `CLASS_PARAMS` (grade limits, speeds, sections,
  embankment slopes per class).

### 7. Lanes and junction control (`lanes.ts`)

Right-hand traffic. Right turns kerbside lane to kerbside lane, left turns innermost to
innermost, straight on lane by lane (extra lanes merge into the last), U-turns only at dead
ends; lanes left without a movement copy their neighbour's. Freeway ↔ ramp movements are
kerbside to kerbside only (`merge` / `diverge` turns) and never across the median.

Control: any junction with a freeway arm is `priority` (ramps and minor roads yield) and a
`merge` or `diverge` node when a ramp joins or leaves; ramp terminals on surface roads are
`signal` (road phase, ramp phase); arterial × collector or better is `signal` with two phases
by axis; one dominant road gives `stop` for the minor approaches; equal local roads give
`allway_stop` (4+ arms) or `stop` for the stem of a T.

Seed 1: 34,619 lanes, 83,010 lane connections; at nodes with 3+ arms: 746 signals,
2,963 stops, 3,685 all-way stops, 37 priority (34 ramp merges/diverges + 3 freeway termini).
Every lane can reach every other lane (one strongly connected component, tested).

### 8. Railway (`roads.ts`)

The spec main line is filleted to large radii, resampled at 5 m, and profiled with the same
solver at a 3.5 % ruling grade over a 240 m smoothing window. Where the spec alignment runs into
terrain a train cannot climb (its north end lies on the flank of the Monte Corona range) the
line is cut back to a buffer stop at the foot of the slope (`trimSteepTail`), as the reference
map shows. Crossings are planned against every road edge: low trunk roads force a rail bridge;
streets become **level crossings** where the line can meet them (band analysis of what the
grade allows), otherwise the rail goes over (or under); elevated trunk decks are passed under or
over with clearance. Seed 1: 11.66 km, 88 crossings (7 level, 80 over, 1 under), 8.61 km on
viaduct, 0.19 km on bridges. Every crossing is recorded on `RailLine.crossings` (kind, height
difference, road edge) for signals and gates.

### 9. Graded ground (`grading.ts`)

`groundHeight(x, z)` is the natural terrain graded to every nearby ground-level road and the rail
bed: inside a corridor (carriageway + sidewalks) the ground is the road surface (flat across,
the profile along), beyond it the terrain is clamped into a cone around the surface at the
class's embankment slope (cuttings and embankments), cones of neighbouring roads intersected.
Roads win over the rail bed at level crossings. Bridges, viaducts and tunnels do not grade.
Rendering, physics heightfields, the server and gameplay all use this one function, so roads
never float or sink (tested on more than 5,000 samples: |ground − road| < 5 cm).

### 10–12. City (`city.ts`, `blocks.ts`, `lots.ts`, `buildings.ts`, `landmarks.ts`)

- **Blocks**: faces of the ground-level street graph (half-edge face tracing), each inset by
  its sides' corridor half-widths (freeways and ramps add a 5 m verge and give no access).
  Dead ends that stop short of the next road are closed onto it by a property line; dead ends
  inside a face become cul-de-sac slots with turnaround bulbs. Seed 1: 6,278 blocks; 299 faces
  too thin to inset (gores, slivers between parallel roads) stay open land.
- **Lots**: recursive oriented-bounding-box subdivision with street frontage measured along
  runs of street sides; candidate cuts perpendicular to the frontage and to the long/short axes
  at seeded positions, scored against slivers, frontage-less pieces and deep narrow lots.
  Pieces without frontage become yards and courtyards. Lots carry district, archetype, wealth,
  density, frontage edge and a frontage frame.
- **Buildings** by archetype: CBD towers on podiums (height falling off from the core), uptown
  and civic mid-rise offices, premium boutiques, mid-rise mixed use with shops and restaurants
  on arterials, low-rise walk-ups, suburban houses with yards and garages, hillside estates,
  luxury estates set back on long driveways, industrial sheds with truck yards, farmhouses and
  barns. `BuildingPlan`: footprint, base and ground heights from the graded ground, height,
  floors, style id, roof type, ground-floor use (shop, restaurant, office lobby, residential,
  hotel lobby, bank, civic, industrial, transport, garage), parts, exact box colliders,
  driveway, entrance, landmark id and display name.
- **Landmarks** (parametric, `LANDMARKS`): Meridian Tower (330 m), Isla Santos City Hall,
  Pacific Trust Bank, Santos Union Station (fitted beside the track: hall, clock tower, platform
  and canopy measured from the rail head), Pillbox Medical Center, ISPD Central, Corona
  Observatory, Oceanview Lighthouse, ISI terminal and control tower, marina yacht club, wetlands
  cannery, country club, Davios Stadium, plus Corona Dam spanning the reservoir outlet.
  Downtown landmarks are fitted into their POI's block; the others search outward from the POI
  for a clear site. Names come from the spec POIs.
- **Special sites**: 20 gantry cranes (10 per quay) and 835 container stacks in the port yards;
  airport runways, taxiway and apron as pavements, 228 hangars.

Guarantees enforced for every building part (tested on every third land cell and all
landmarks): clear of road corridors and the rail bed, off water and the shoreline band, out of
parks, beaches and plazas, no overlaps with other buildings or landmarks.

### 13. WorldData and cells (`world.ts`)

| Query | Meaning | Cost (Node, avg of 200k queries over a 6 × 4 km grid through the city) |
|---|---|---|
| `groundHeight(x, z)` | graded terrain | 2.9 µs |
| `nearestRoadPoint(x, z, maxDist?, yHint?)` | edge, arc length, point, lateral offset, distance | 3.0 µs |
| `surfaceType(x, z)` | asphalt (carriageways, runways), concrete (sidewalks, aprons), else terrain class or water | 6.3 µs |
| `streetName(x, z)` | name of the road under the point (within its corridor) | ≈ nearestRoadPoint |
| `deckHeight(x, z, yHint?)` | top of a road or rail bridge/viaduct deck over the point | — |
| `surfaceBelow(x, y, z)` | highest walkable surface at or below y (deck, tunnel floor, ground) | — |
| `waterLevel(x, z)`, `locationName(x, z)` | water surface; district (with zone prefix) | — |
| `cell(cx, cz)` | `WorldCell`, planned on first request, then cached | see Timings |
| `heightfield(cx, cz, n = 65)` | n × n graded heights spanning the cell (physics/meshing) | ≈ n² × 2.9 µs |

`WorldCell` (256 m): `lots`, `buildings`, `boxes` (one oriented box per building part, tagged
with the building id), `decks` (straight pieces of road and rail bridges, viaducts and tunnels
whose midpoint lies in the cell, with half-widths), `edges` (road edges touching the cell) and
`ms`. Static collision for the server's movement validation and the client's Rapier colliders
is: `heightfield` per cell + `boxes` + `decks` (+ `deckHeight` / `surfaceBelow` for point
queries).

## Timings and budgets

Measured on this container (4 cores, no GPU; generation is single-threaded), seed 1:

| Where | Total | Terrain | Mask | Roads | of which: trunk / interchanges / streets / graph / lanes / rails / index | Grading | City |
|---|---|---|---|---|---|---|---|
| Node 22 via `node --expose-gc --import tsx` probe | 4,012 ms | 952 | 150 | 2,568 | 372 / 84 / 639 / 1,224 / 145 / 55 / 48 | 2 | 340 |
| Vitest (`world.test.ts`, forks pool) | 3,830 ms | 885 | — | 2,476 | 342 / 110 / 597 / 1,201 / 95 / 59 / — | — | 319 |
| Chromium main thread (Playwright, Vite dev server) | 3,485 ms | 966 | 144 | 2,068 | 314 / 81 / 631 / 851 / 79 / 41 / 71 | 1 | 306 |
| Chromium module Web Worker (same page) | 3,334 ms | | | | | | |

Per cell (Vitest run, all 2,535 cells that contain land, planned in order): p50 1.1 ms, p95
5.0 ms, max 13.3 ms, sum 4.3 s. Planning all 4,352 cells of the map in Node: 4.0 s.

Memory (Node, `--expose-gc`, heap used after GC): +56 MB after `generateWorld`; 211 MB with all
4,352 cells planned (90,565 lots, 70,673 buildings, 72,855 boxes, 8,711 deck pieces), i.e.
about 36 KB per planned cell on average — a streaming client keeps only the cells around the
player.

Budgets: global generation under 5 s on one core, run once at load (on a worker in the client);
per cell p95 under one 16 ms frame of a worker thread. The tests assert 20 s and 250 ms, a wide
margin for loaded CI machines; the measured numbers above are well inside the real budgets.

## Network and city on seed 1

- Nodes 9,961, edges 15,405; 1,794 km of road: local 1,271.8, collector 245.3, service 87.3,
  arterial 73.1, mountain 44.2, freeway 37.0, highway 22.2, ramp 13.5.
- Structures: 37 viaduct edges (14.6 km), 43 bridge edges (15.9 km), 8 tunnel edges (3.9 km).
- 2,026 cul-de-sacs, 423 one-way edges, 2,445 distinct street names.
- City: 6,278 blocks; 90,565 lots; 70,673 buildings: 29,912 houses, 15,123 mid-rise,
  13,959 low-rise, 3,901 estates, 1,917 sheds, 1,910 offices, 1,481 garages, 1,326 towers,
  835 container stacks, 228 hangars, 32 farmhouses, 14 barns, 20 cranes, 15 landmarks.

## Tests

`src/shared/world/gen/world.test.ts` (16 tests on the real spec, seed 1) and `terrain.test.ts`:

- determinism: same seed gives identical roads, landmarks and cells requested in reverse
  order; seed 2 gives a different street network;
- the trunk network is one connected component, every district street network connects to it,
  every spec road is present, every district with a pattern has streets;
- grade limits per class (local/service ≤ 18 %, others class limit + 0.5 %, freeways ≤ 6.1 %);
  steepest edges on seed 1: freeway 6.0 %, ramp 5.1 %, highway 8.0 %, arterial 8.0 %,
  collector 10.2 %, mountain 12.3 %, local 17.1 % (45 local/service edges above 15 %);
- nothing crosses water without a bridge (roads and rail); harbour bridges keep a ≥ 200 m
  channel with ≥ 20 m clearance; Miramar Blvd bridges the lake;
- freeways meet other roads at grade only at their termini; every crossing of two
  ground-level roads is a junction;
- lanes: every connection enters and leaves its junction, no lane is a trap, one strongly
  connected component, valid control at every junction;
- interchanges: ≥ 8 built, ≥ 7 full diamonds, ramps one-way single-lane, merges and diverges
  kerbside to kerbside in the direction of travel with yielding ramps, signalised terminals;
- railway: grade ≤ 3.5 %, level crossings within 0.1 m and never on trunk roads, over/under
  crossings with ≥ 5.5 m clearance;
- graded ground equals the road surface along carriageways;
- building plans clear of roads, rail, water, parks and each other; landmarks within 120 m of
  their POIs, named from the spec, Meridian Tower 330 m, Corona Dam present, ≥ 10 cranes;
- the shared queries on known places (I-3, open sea, the harbour bridge deck), cell decks and
  heightfields; generation times logged and bounded.

## Top-down renders (`tools/world-top.ts`)

A Node tool that rasterises the generated world to PNG with no dependencies (a minimal PNG
encoder over `node:zlib`):

```bash
npx tsx tools/world-top.ts --out-dir <dir> [--views island,downtown,...] [--seed 1]
npx tsx tools/world-top.ts --out-dir <dir> --view custom --center 3068,205 --mpp 0.6 --size 1600x1600 --name ic
```

Views: `island`, `downtown`, `switchbacks`, `highland`, `harbor`, `airport`, `suburb`, `richman`,
`interchange` (I-2 × Grand Meridian Ave), `interchange-dt` (I-3 × Santos Ave downtown).
Legend: graded-terrain hillshade with hypsometric tint, water by depth, parks / beaches / plazas
/ restricted zones; roads by class (freeways and ramps orange, highways and mountain roads ochre,
arterials white, collectors and locals grey), bridges with magenta casing, viaducts with orange
casing, tunnels dashed and faded; the railway as a dark bed with a dashed light centre (elevated
runs drawn above the roads with their structure casing); junction dots by control (green
signal, red stop or all-way stop, yellow priority); lot outlines, building footprints coloured
by kind (towers blue-grey, mid-rise taupe, houses terracotta, sheds steel, ...), landmarks red.

## Client: streaming and ground rendering (`src/client/world/`)

The browser side turns `WorldData` into streamed meshes and Rapier colliders. Everything heavy
runs in Web Workers; the main thread only plans, wraps transferred typed arrays in
`BufferGeometry` objects (no copies) and creates colliders within a per-frame time budget.

| Module | Role |
|---|---|
| `index.ts` | `registerWorld(boot)`: worker pool, textures, main-thread `generateWorld`, materials, streamer, systems, `WorldQueryToken`, debug commands, spawn preload |
| `streaming/planner.ts` | pure `StreamingPlanner`: 256 m cells, LOD rings, physics ring, priorities, hysteresis (unit-tested) |
| `streaming/workerPool.ts`, `cell.worker.ts`, `protocol.ts` | N module workers, each generating the world once, then building cells on request |
| `streaming/streamer.ts` | `WorldStreamer`: dispatch, apply (meshes, far-terrain mask, colliders), counters |
| `build/terrainBuild.ts` | near-cell terrain LODs with skirts, splat weights, tunnel holes, 2 m collider; far terrain; road overlay raster |
| `build/roadBuild.ts` | carriageways, junction surfaces, sidewalks and curbs, decks, parapets, piers, barriers, tunnel tubes, portals |
| `build/pavementBuild.ts`, `build/railBuild.ts` | runways / taxiways / aprons / yards; railway |
| `build/buildingBuild.ts`, `build/facadeStyles.ts` | buildings: walls, roofs, parapets, rooftop plant, awnings, sign boards, balconies; the facade style table |
| `materials/` | ground and facade texture arrays (Poly Haven, `docs/ASSETS.md`), terrain / road / concrete shaders, the building material (`facadeMaterial.ts`), the shop sign atlas |
| `water.ts` | ocean, inland water bodies, underwater fog and audio space |
| `query.ts` | `WorldQueryApi` implementation |
| `flycam.ts`, `debugTools.ts` | free-fly camera (F4) and `__ISLA__` world commands |
| `cityLights.ts`, `materials/facadeNight.ts` | windows and signs by the clock (`docs/RENDERING.md`) |
| `../render/atmosphere/` | sky, time of day, light, fog, reflections and exposure: `registerAtmosphere`, called from `index.ts` (`docs/RENDERING.md`) |

### Cells, LOD rings and priorities

Cells are the generator's 256 m cells. The planner keeps, per cell, the visual LOD it should
show and whether it needs colliders:

- **LOD rings** from `QualityProfile.viewDistance` and `lodBias`: base distances 220 / 480 /
  900 m × lodBias, the last ring ending at viewDistance (high: 286 / 624 / 1,170 / 1,400 m;
  low: 154 / 336 / 600 m and no LOD 3). The distance combines the camera's distance to the cell
  rectangle with its height above the ground (hypot), so an aerial camera streams coarser cells
  and from 5 km up none at all (the far terrain covers everything).
- Grid resolution per LOD: 129 / 65 / 33 / 17 vertices per side (2 / 4 / 8 / 16 m).
- **Physics ring**: 300 m around each physics focus — the local player, the camera while
  free-flying (or while there is no player), and the spawn point during start-up.
- **Priority**: missing cells and colliders before refinements, near before far, up to 35 %
  closer when the cell is in the view direction; ties by cell key (deterministic).
  A cell keeps its old LOD until the new one arrives (no holes while refining), and a cell is
  only dropped or coarsened once it is 48 m past the ring edge (hysteresis).
- Workers get at most 2 jobs each in flight. The streamer re-plans whenever a worker finishes
  a job, not only once per frame, so workers do not idle during long frames.
- Finished cells are applied within 4 ms per frame (at least one per frame; on very slow
  frames the budget grows to 10 % of the frame, up to 30 ms).

Start-up (`registerWorld`) streams the spawn (Plaza de los Santos, Downtown) — colliders and
the finest LODs — before the first frame; the spawn stays a physics focus until a player
exists and its colliders are ready (or 60 s).

### Workers and transfer

`CellWorkerPool` starts `min(4, cores − 1)` module workers (`?workers=N` overrides). Each runs
`generateWorld` itself at start (in parallel with the main thread, which needs its own copy
for synchronous queries), then builds cells: `buildCell(world, cx, cz, lod, physics)` →
terrain arrays, mesh layers (`road`, `walk`, `struct`, `tube`, `pave`, `mass`, `ballast`,
`steel`, `railStruct`), colliders and per-part timings. Every typed array is transferred.

**Phones have no world worker** (`worldWorkers: 0` in the phone profile, `?workers=0`
anywhere). A worker is a whole second island, about 250 MB at peak in Chrome and more in
Safari's engine, and iOS closes a tab that holds much more than a gigabyte. `LocalCellPool`
(`streaming/localPool.ts`) builds the same jobs on the page's thread from the island the page
already generated, behind the same `CellPool` interface (`streaming/pool.ts`), so the streamer
and the far city cannot tell the difference (a unit test compares its results with a separately
generated island's, as a worker would build them). Jobs run one at a time, each a task of its
own; cells, the far terrain and the overlay go before far city chunks. While loading, or while
the player waits for the ground under them, jobs run back to back; otherwise each job is
followed by a rest of 1.5 times its length, so building takes at most 40 % of the thread. The
block cache is bounded at 600 blocks, as in a worker. Measured on an emulated iPhone 14 Pro
(Chromium, software rendering, so frame times are not a phone's): see docs/PERFORMANCE.md.

### Terrain

- **Near cells**: graded heights (`grading.info`) on the LOD grid, with a one-sample ring for
  normals. Next to ground-level road corridors the visual surface is tucked 6 / 15 / 35 / 60 cm
  (by LOD) under the road so roads never z-fight; physics uses the untucked heights.
- **No cracks**: every cell has skirts hanging 1.5 m + the far-terrain drop + 0.5 / 1 / 2.5 / 5 m
  (by LOD) + 12 % of the edge relief below its edges, so neighbours at another LOD (or the far
  terrain) never show a gap.
- **Far terrain**: one 32 m grid mesh over the whole island (513 × 545, absolute coordinates,
  2 m below the true surface, sea-floor quads below −24 m dropped) built by a worker at start.
  Its shader discards fragments inside cells currently drawn as near cells, from a
  one-texel-per-cell R8 mask texture the streamer updates. Mountains and coastline are therefore
  always visible.
- **Road overlay**: a 2048 × 2176 RGBA8 raster at 8 m per texel (R asphalt, G concrete:
  sidewalks, aprons, quays; B rail ballast), anti-aliased, built by a worker; the far terrain
  and LOD 3 cells paint roads from it (roads have meshes up to LOD 2).
- **Splat material**: 8 layers from `TerrainModel.surfaceWeights` (grass, dry grass, dirt,
  rock, cliff, sand, mud, urban) as two RGBA8 vertex attributes; gravel verges along rural
  roads and the rail bed. Cliff (and steep rock) is triplanar; other layers blend a second,
  rotated sample at 0.23× scale (more of it with distance); far away each layer fades to its
  mean colour (15 → 70 tile sizes), plus value-noise macro brightness and a broad dry-gold /
  green hue variation on the vegetation layers — no visible tiling at distance. Every layer has
  a colour grade (`GROUND_LAYERS[].tint`, live via `worldTint`).
- **Tunnel portals**: where the ground near a tunnel is lower than the tube roof + 1 m, the
  quads over the tube (centre within the tube's outer half-width − 0.5 m, projecting between
  the portals) are removed from LODs 0–1 and from the collider, which is then a trimesh for that
  cell (Rapier heightfields cannot have holes). 16 cells on seed 1, 18–237 quads each.

### Roads, structures, rail, pavements

- Carriageway ribbons per edge segment with lane attributes (lateral offset, arc length) and
  marking parameters; markings are drawn per fragment (`groundMaterials.ts`): dashed lane lines,
  solid edge lines, double yellow centre lines (two-way highways, mountain roads, collectors),
  painted medians with chevrons (arterials), yellow inner / white outer lines on one-way and
  freeway carriageways, crosswalks at urban junctions and stop bars at signalled or yielding
  approaches. No decal geometry, so nothing can z-fight.
- Junctions: one polygon per node (arms sorted by angle, curb returns as quadratic Béziers),
  fanned from the node, with curb faces and sidewalk corner pieces; cul-de-sac bulbs.
- Sidewalks (urban sections): 15 cm curb face, top, outer face down below the terrain.
- Bridges and viaducts: deck slab, parapets (1.05 m) with fascia, underside; piers every
  34 m (viaduct) / 42 m (bridge) as cap beam + 1–3 columns down to the ground or the water bed.
  Freeways: concrete median barrier.
- Tunnels: tube (inner walls, ceiling, outer shell), wall-to-wall floor, portal headwalls where
  a node joins tunnel and open edges.
- Railway (`railBuild.ts`): ballast bed with shoulders, two tracks of rails at 1.435 m gauge,
  sleepers every 0.65 m (LOD 0), decks with parapets on bridges and viaducts, piers every 30 m,
  tunnel walls.
- Pavements (`pavementBuild.ts`): runways (edge lines, centreline dashes, threshold bars,
  aiming points, touchdown zones), taxiways (yellow centre and edge lines), concrete aprons and
  quays, asphalt yards; polygons clipped to the cell and ear-clipped.
- Buildings (`buildingBuild.ts`): see "Buildings" below.

### Buildings (`buildingBuild.ts`, `facadeStyles.ts`, `materials/facadeMaterial.ts`)

One mesh per cell and LOD, one material for the whole city. The geometry is deliberately simple
and the surface detail is drawn per pixel, so a cell of 40 buildings costs a few thousand
triangles and still shows windows with depth, doors, shopfronts and rooms behind the glass.

- **Geometry** (`buildBuildings(cell, lod)`): each building part is extruded from its footprint
  as flat wall quads; roofs by type (flat with parapet and coping, gable, hip, pyramid,
  sawtooth, curved vault, dome, spire, helipad); rooftop plant (stair and lift cores, air
  handlers, tanks, antennas on the tallest towers); cornices; chimneys on houses; shop awnings,
  one sign board per shop unit, entrance canopies; balconies on the street front of apartment
  buildings. Footprints are normalised to counter-clockwise so normals always face out.
- **Facing**: every wall is classed against its lot's sides as `Street` (faces a road), `Secondary`
  (faces a cut or an open side) or `Party` (faces the neighbouring lot). Street walls get the
  ground-floor use (shopfronts, lobbies, garage and loading doors, front doors), party walls
  stay blank, secondary walls get plain windows and service doors.
- **Vertex data**: `fa` (u along the wall in metres, v above the building's ground, a third
  value, surface class), `fb` (style index, building seed, ground-floor height, upper-floor
  height), `fc` (bays, shop units, door position, ground-floor use and facing), `tint`. The
  floor lines the generator planned (`BuildingPlan.groundFloorH`, `floorH`) are the same ones
  the shader draws, so windows always sit on real storeys.
- **Styles** (`facadeStyles.ts`): a table of facade styles (wall, base, roof and trim layers;
  window pattern: curtain wall, punched, ribbon, strip, containers; bay width, sill and head
  heights, reveal depth, frame colour, glass tint and reflectance, blinds, balcony spacing,
  cornice, parapet). It is uploaded as a small float texture; the shader reads the row named by
  the vertex. Buildings name a style by id; unknown ids fall back by building kind.
- **Material** (`facadeMaterial.ts`): `MeshStandardMaterial` extended in `onBeforeCompile`, so
  lighting, shadows, fog and tone mapping are the engine's own. Per pixel it: samples the wall
  layer from a 14-layer texture array (albedo divided by the layer's mean colour, times the
  building's tint, with the layer's normal map); lays out the storey grid; cuts window openings
  with parallax reveals, frames, mullions and sills; draws glass with a Fresnel sky reflection
  and, behind it, an interior-mapped room (office, home, industrial, shop or lobby: back wall,
  floor, ceiling lights, furniture blocks, blinds drawn by a per-window hash); and draws
  shopfronts, lobby glazing with entrance doors, roller shutters, garage and loading doors,
  service doors and front doors from the ground-floor use. Fine patterns fade to their average
  as a storey shrinks towards a pixel (`fWallFar`), so distant towers do not shimmer.
- **Signs** (`materials/signAtlas.ts`): 128 sign faces drawn on a canvas at start-up from
  invented names and trades; each shop unit's board picks one by hash.
- **Night**: `FacadeMaterial.night` (night amount, daylight reaching the rooms, sign glow, time)
  turns on room lights per window by hash and makes signs emissive; the sky system drives it
  (`worldNight` sets it by hand).
- **LOD**: 0 = everything; 1 = walls, roofs, parapets, larger rooftop plant and sign faces (no
  awnings, canopies, balconies, cornices or chimneys); 2 = walls and plain roofs; 3 = only parts
  rising 25 m or more above their ground (the skyline). Random choices for roofs, plant and signs
  use generators seeded by building id and part, and draw the same numbers at every LOD, so
  nothing changes when a cell switches LOD. Buildings cast shadows at LOD 0 and 1.
- **Cost** (Vitest, this machine, one core): LOD 0 build of 91 cells holding 3,268 buildings =
  314,882 triangles (3,460 per cell), 1.54 ms per cell, worst cell 6.5 ms.

### Colliders

Per streamed physics cell (created and destroyed with streaming, `Layer.Terrain` /
`Layer.Static` from `physics.ts`):

- terrain: Rapier heightfield 129 × 129 (2 m) of the graded ground, or a trimesh where the
  cell has tunnel holes (`Layer.Terrain`, friction 0.9);
- walkable extras as one trimesh: sidewalk tops and curb faces, deck and tunnel carriageways,
  deck junctions, pavements (`Layer.Static`);
- oriented boxes: building parts (from the city plan), parapets, median barriers, pier caps and
  columns, tunnel walls and roofs, portal walls, rail decks and parapets (`Layer.Static`).

Neighbouring heightfields share their border samples (both sample the same graded function at
the same coordinates), so there is no seam; the e2e test casts rays straight down exactly on
cell borders (401 rays on each border line through the spawn corner, more at 4 places) and
requires every ray to hit within 0.35 m of `surfaceBelow`.

### Water (`water.ts`)

Ocean: a 23 km disc following the camera at y = 0 (harbour, marina and lagoon are at 0 and
part of it); inland bodies with a surface above 0.05 m (Corona Reservoir 392 m, Lake Miramar
42 m, Davios Lake 14 m, Wetlands channel 0.4 m) are triangulated from the spec polygons at their
level. One shader: 6 directional waves for normals (3 on low quality), Fresnel reflection of
the sky colours, depth colour from a half-float height texture of the terrain, shoreline foam,
sun glints, fragments discarded where the ground is above the surface (depth precision at
altitude). With the camera under the surface the fog turns to a short teal underwater fog and
the audio space becomes `underwater`.

### Lighting, sky and fog

Not part of the world module: `registerWorld` calls `registerAtmosphere` (`render/atmosphere/`,
see `docs/RENDERING.md`) with the ground height under the camera and the city centre whose
lights glow at night. The world's side of it:

- `water.ts` takes its reflection, horizon and sun colours from the atmosphere's shared sky
  uniforms and GLSL (`AtmosphereToken`), uses the same fog as every other material, and reports
  the underwater colour and density to the atmosphere while the camera is submerged. The ocean
  disc's centre sits a few metres to the side of the camera: directly under a level camera the
  centre vertex of the fan would lie in the camera's own plane, which a software rasteriser
  draws as a fan over the whole picture.
- `cityLights.ts` writes `FacadeMaterial.night` from the clock every frame
  (`materials/facadeNight.ts`: which share of the windows is on, when each switches on and goes
  to bed, when the signs glow). The debug command `worldNight(phase?, rooms?, signs?)` overrides
  it; `worldNight()` hands control back to the clock.
- `streaming/streamer.ts`: terrain and buildings cast shadows at every level of detail; the far
  mask mesh does not.

### WorldQuery (`query.ts`)

| Member | Source |
|---|---|
| `groundHeight(x, z)` | graded terrain (`WorldData.groundHeight`), the function meshes and colliders use |
| `surfaceBelow(x, y, z)` | highest walkable surface at or below y + 0.5: decks, tunnel floors, sidewalks (+15 cm), roofs of buildings in streamed cells, ground |
| `waterLevel(x, z)` | water surface or null |
| `locationName(x, z)` | water body / "Pacific Ocean" off land; zone + district on land |
| `streetName(x, z)` | street within its corridor, or null |
| `surfaceType(x, z)` | asphalt, concrete, grass, dirt, sand, water |
| `isReady(x, z, r)` | colliders exist for every cell within r |

### Debug commands (`window.__ISLA__.call(name, ...)`)

`flyCam(on?)` (also F4: WASD, mouse look with pointer lock or right-drag, Shift ×6, Q/E down/up,
wheel speed; emits `camera:override` { owner: 'flycam', active }), `flyTo(x, y, z)`,
`teleportGround(x, z, eye?, heading?, pitch?)`, `teleportTo(id, distance?, height?)` (POI,
district, zone or water body id), `lookAt(x, y, z)`, `cameraPose()`, `worldInfo()` (cells by
LOD, colliders, queue, build timings per LOD, start-up timings), `worldOverlay(on?)` (district
borders and the road graph by class), `worldReady(x, z, r)`, `groundHeight(x, z)`,
`worldSettle(timeoutMs?)`, `worldRayLine(x0, z0, x1, z1, n?)`, `worldColliderAt(x, z)`,
`worldTint(layer, r, g, b)`, `worldNight(night?, rooms?, signs?)` (lit windows and glowing signs by hand, until the
sky system drives them). Profiler counters: `world.cellsVisual`, `world.cellsPhysics`,
`world.colliders`, `world.pending`, `world.inFlight`, `world.jobsDone`, `world.applyMs`,
`world.applyMsMax`, `world.buildMs.lod0…3`, `world.buildMs.physics`, `world.startupMs`.

### Client measurements

Measured with `worldInfo()` in headless Chromium on the development container (4 cores, no GPU:
WebGL runs on the SwiftShader software rasteriser, so frame rates here say nothing about a real
machine and none are quoted). Quality `low`, seed 1, standing downtown, 2026-12-16:

| What | Value |
|---|---|
| Start-up, total until the spawn area is streamed | 10.4 s |
| — world generation on the main thread | 3.3 s |
| — waiting for the 3 workers (each generates the world: 5.3–5.5 s) and textures | 5.9 s |
| — ground textures / facade textures (decode + upload, in parallel) | 3.9 s / 3.8 s |
| — far terrain / first cells around the spawn | 0.64 s / 0.44 s |
| Cells shown (LOD 0 / 1 / 2) | 4 / 8 / 16 |
| Physics cells / colliders | 17 / 796 |
| Worker build per cell, LOD 0 | 81 ms average, 120 ms worst (14 cells) |
| Worker build per cell, LOD 1 | 61 ms average, 108 ms worst (21 cells) |
| Worker build per cell, LOD 2 | 12 ms average, 26 ms worst (54 cells) |
| Main-thread apply of one finished cell | 30 ms worst |

The worker times include terrain, roads, structures and buildings; the building part alone is
1.5 ms per cell on average (see "Buildings").

### Client tests

- `src/client/world/streaming/planner.test.ts` (Vitest): LOD rings and resolutions, ring
  assignment and priorities, physics ring, keep-old-until-new, hysteresis, drops, capacity,
  `isReady` bookkeeping, failure retry.
- `tests/e2e/world.spec.ts` (Playwright): boots, checks the spawn is preloaded, casts rays on
  the two cell borders through the spawn, teleports to Vespucci Pier, the airport terminal,
  Corona Dam and the container terminal, waits for `isReady`, checks near cells streamed in,
  sane ground heights and location names, and casts rays across each place and along the
  nearest cell border.

## Map spec edits

None. `data/world/isla-santos.map.json` is unchanged by this stage: no road waypoints or bridge
flags were added or moved (re-routing, reattachment, connectors and interchanges are all
generated).

## Known limitations

- No freeway-to-freeway (system) interchanges: I-1 × I-3, I-2 × I-3 and I-2 × I-4 cross on
  flyovers without connecting ramps, and I-1 ends at grade on Airport Blvd under I-4. Traffic
  changes freeway through the diamond interchanges and the arterial network.
- Interchange ramps are single-lane diamonds; no loop ramps, collector–distributor roads or
  ramp meters. Crossings that fail the land, spacing or terminal checks get no interchange.
- Generated hillside streets follow the terrain up to 17.1 % (45 local/service edges above the
  15 % design target); short junction edges on the mountain roads reach 12.3 %.
- Lots are not split along the railway: a lot may straddle the rail bed (its buildings are
  kept clear of it).
- The railway rides over every low road it cannot meet level, so 8.6 of its 11.7 km are
  viaduct through the city.
- Airport landside has runways, taxiway, apron, terminal, tower and hangars but no car parks,
  cargo sheds or landside road network; the north half of the airport zone is empty.
- Station platforms have no stairs or ramps modelled.
- 299 block faces (gores, slivers between parallel roads) are left as open land.
- `groundHeight` averages 2.9 µs: fine for heightfields and hundreds of queries per frame; bulk
  per-vertex use should go through `heightfield()` and cache it.
- Verified in detail on seed 1; other seeds are only covered by the determinism test.
