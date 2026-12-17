# Living world: traffic and parked cars

Round 2, Agent 2 "Living world", stage 1. Pedestrians (stage 2), police (stage 3) and the wanted
level build on what is described here.

The parts in brief:

- **Lane graph.** Lanes and junction connectors are derived from the road data.
- **Drivers.** They follow, stop, give way and change lanes on that graph.
- **Client tiers.** The client gives drivers cheap bodies when nothing touches them and real
  physics cars the moment something does.
- **Population.** It decides how many cars there are, which ones and where.
- **Parked cars.** Every street is lined with parked cars, and they are the same each time the
  player comes back.

```
src/shared/sim/nav/        laneGraph.ts  lanes, connectors, junction conflicts, locate (pure TS, runs in Node)
                           route.ts      wandering weights, A* route planner
                           edgeGrid.ts   road edges near a point
                           testNet.ts    small synthetic networks for unit tests
src/shared/sim/traffic/    sim.ts        TrafficSim: the drivers (IDM, junction rules, lane changes, recovery)
                           agent.ts      one driver's state, car shapes, overlap test
                           parking.ts    kerb parking bays of a street edge
src/shared/content/traffic.ts            models by district, paints, traffic by hour, parking occupancy
src/client/gameplay/traffic/             system.ts (TrafficSystem), population.ts, parking.ts, fleet.ts,
                                         proxy.ts, pilot.ts, cars.ts, config.ts, debug.ts
src/client/gameplay/conditions.ts        time of day, night and wetness from the environment lane
```

## 1. Lane graph (`src/shared/sim/nav/laneGraph.ts`)

The road data is in `src/shared/world/gen`, described in WORLD_GENERATION.md. It already has every
lane, every junction approach and every allowed connection (`from lane -> to lane`, with a turn
kind). The graph turns that into something a driver can follow:

- **Links.**
  - A *lane link* is one lane of one edge, trimmed at both ends to where the junction begins.
    Its id is the lane id.
  - A *connector link* is one connection through a junction. Its id is `laneCount + connection`.
  - Every link has a path (points, headings, cumulative length) and a **safe speed** at every
    point. The safe speed comes from the curvature (lateral acceleration `A_LAT` 2.3 m/s²) and
    is propagated backwards with a comfortable deceleration (`B_PLAN` 1.8 m/s²). A driver
    therefore slows before a bend, not in it.
- **Connectors.**
  - Each connector is a cubic Bezier between the two lane ends. Its control arms are sized from
    the turn angle, so a right turn has a real kerb radius and a left turn sweeps wide.
  - A U-turn at a dead end is a teardrop.
  - The test suite checks that ends meet in position and heading and that radii are drivable.
- **Topology versus geometry.**
  - Topology is built eagerly into typed arrays: successors, turn kinds, speed limit, control,
    signal approach index and dead ends. It covers the whole island (34 619 lanes, 83 010
    connectors) in about 60–90 ms.
  - Geometry (paths) and junction conflict tables are built lazily, the first time a car needs
    them. The client drops geometry more than 900 m from the player every 8 s (`evict`).
- **Junctions.** `junction(node)` gives every pair of movements that cross or merge:
  - where on each connector they meet (`at`),
  - the arc-length window each one occupies (`zin`, `zout`),
  - and the **hold-back** of each approach (`back`).

  The hold-back is how far before the lane end a car waits: at least the painted stop bar
  (`stopBack`, which mirrors where `roadBuild` paints it behind the pedestrian crossing), and
  further back where junction arms overlap.
- **`locate(x, z)`** finds the lane under a point through an edge grid (`edgeGrid.ts`). It is how
  a car the player crashed into finds its lane again, and how `trafficAt` answers.
- **Routes.**
  - `RoutePlanner` is A* over lanes, with lane choice for the next turn. It plans a downtown
    crossing (33 links, 1.2 km) in about 3 ms.
  - `pickWander` chooses the next link for an ambient car, weighted by road class (`WANDER_CLASS`)
    and turn, and keeps out of dead ends. The measured result is: arterials 24 %, collectors
    30 %, locals 30 %, freeway and ramps 11 %, highways 5 %.

## 2. Drivers (`src/shared/sim/traffic/sim.ts`)

Every fixed step, each driver computes several candidate accelerations and keeps the lowest.

| Constraint | Model |
|---|---|
| Speed | IDM free-road term towards the path's safe speed × the driver's temperament (0.86–1.14, most near 1). Each driver also has its own acceleration, comfortable braking, time headway, standstill gap and patience. |
| Leader | IDM gap term with the Kesting constant-acceleration heuristic, so a car cutting in does not cause an emergency stop. The leader is found by arc length along the driver's own planned links, across junctions. Anything else whose body is in the swept corridor ahead is found geometrically and treated as a leader: a crossing car inside a junction, the player's car, a physics car, a person (`obstacles`), a wreck. |
| Junction | Until the driver may enter, the hold-back line is a standing obstacle. |

Junction rules, from the node's control:

- **Signal.**
  - The aspect is read from `signalAspect(signalPlan(node), approach, engine.simTime)` in
    `src/shared/world/signals.ts`, the same function that lights the lamps. No signal state is
    kept here.
  - Red: stop at the line.
  - Amber: decided once, on arrival. Go only if the car cannot stop comfortably before the line.
  - Green: go, after the junction checks below.
- **Stop sign.** Full stop at the line (under 0.25 m/s within 3 m of it), then gap acceptance
  against traffic with priority.
- **All-way stop.** Full stop, then first come, first served, in order of arrival at the line.
- **Yield and priority.** Gap acceptance: the time until each conflicting car reaches the
  conflict point is compared with the time this car needs to clear it, with a margin of 1.6 s
  (0.5 s once it is already rolling with leave to go).
- **Unprotected left turns** on a green, or from the main road, pull forward and **wait inside**
  the junction for a gap. When the oncoming stream stops at amber, they clear.
- **In every case:**
  - No car enters while a crossing movement is inside.
  - No car enters while there is no room beyond the junction (it never blocks the box). This is
    checked through chained junctions as well.

Lane changes and passing:

- A lane change is a lateral offset from the path, eased in over a distance that grows with
  speed, so the body swings as a real car's does. Drivers change lanes:
  - for the next turn, early enough;
  - to pass a slower leader, when the target lane has a safe gap ahead and behind (the car
    behind there must not have to brake hard);
  - to pull around a stopped obstacle in the lane (`tryPass`), on an undivided street into the
    oncoming lane when nothing is coming.
- A driver waiting behind a stopped car or person sounds the horn after a few seconds.

Reactions:

- **Hit** (`MODE.halt`): the driver stops and stays put for 9–18 s.
- **Panic** (`alarm`): every shot frightens drivers within 55 m, an explosion those within
  three times its radius. For about ten seconds they ignore signals and stop signs and drive at
  1.45× their pace.
- **Head-on:** a car coming straight at a driver makes it swerve to the kerb, brake hard, sound the
  horn, and then panic.
- **Emergency hook** (`sirens`): a list of positions and velocities. Cars up to 80 m ahead of one
  and going the same way ease up to 1.5 m towards the kerb and slow to a crawl until it has
  passed. Stage 3 fills it with police cars.

Recovery from deadlocks, which the player should never see:

1. A driver that has waited too long becomes **pushy**. Level 1 accepts smaller gaps. Level 2
   crawls through a conflict that is not physically occupied.
2. A car that still cannot move is flagged `stuck`.
3. The client removes stuck cars only out of sight.

In the 20-minute soak (below), 1 car in 200 ever needed removing.

The same agent drives both tiers. A car on rails is moved by the simulation. A physics car
reports its pose (`syncExternal`) and receives the acceleration and a pursuit point (`pursuit`).

Allocation and randomness: no allocation per step (pooled agents, typed scratch arrays), and a
deterministic xorshift generator per agent.

## 3. Two tiers of simulation (`src/client/gameplay/traffic/system.ts`, `cars.ts`)

| Tier | What it is | Collider |
|---|---|---|
| `rail` | Kinematic. The simulation moves the car along its lane with a bicycle model: the front wheels steer for the path's curvature, the body heading follows the rear axle, and roll and pitch come from damped springs driven by lateral and longitudinal acceleration. Wheels spin at road speed. Brake and indicator lamps light. | Within 62 m of the player: a kinematic stand-in box (`proxy.ts`). The player and the player's car collide with it, and it pushes things as a moving car does. |
| `parked` | At the kerb, static. | Within range: a fixed box. |
| `physics` | A full `Vehicle` (`VehicleSim`: raycast wheels, powertrain, tyres) under `driver: 'ai'`. `pilot.ts` turns the agent's acceleration and path into DriveInput: pure-pursuit steering, closed-loop speed. | The vehicle's own. |

**Promotion** from rail or parked to physics happens when:

- the predictor sees a contact coming within 0.36 s (player, player's car, another physics car),
  so the crash itself is dynamic against dynamic and momentum is transferred;
- an unpredicted contact is reported;
- a bullet hits the car (`combat:shot` with a hit point on its body; the driver also panics);
- something explodes nearby (`disturb(x, z, r)`);
- the player reaches for its door (`VehicleSystem.materialise`).

A promoted car starts with its current velocity and yaw rate (`VehicleSim.launch`, and the
powertrain `engageAt` the matching gear).

**Demotion** back to rails happens after 2.2 s of calm on its lane. A driver that was hit halts
instead (the next stage has them get out). A knocked parked car becomes a driverless physics car
and keeps its place in the world. Settled driverless wrecks more than 130 m away and out of sight
are cleaned up.

**Taking a car.**

- The player can get into any parked car, and into a traffic car moving at up to 7 m/s. The
  door reach promotes it first.
- `VehicleSystem` emits **`vehicle:taken`** `{ vehicle, side }` and the agent is released. The
  driver is invisible for now. That event is where stage 2 pulls a driver out on `side`.
- A car the player has used is marked `used` and kept where it was left. Up to 6 such cars are
  kept; the oldest beyond that go only when far and unseen.

## 4. Population (`population.ts`, `src/shared/content/traffic.ts`)

- **How many.** The target is:

  `trafficBudget` (quality: low 20, medium 40, high 60, ultra 90) × multiplier (`?traffic=`,
  `trafficDensity`) × `trafficLevel(hour)` × min(1, area / 3900)

  - The hour curve runs from 1.0 in the rush hours (08:00, 17:00) through 0.78–0.86 in the
    working day to 0.06 at 03:00.
  - *Area* is the lane-metres within 200 m of the centre of the area, each weighted by road
    class (`CLASS_DENSITY`: freeway 1.5, arterial 1.35, highway 1.1, collector 0.85, local 0.36)
    and by district density (`districtTraffic`).
  - Downtown reaches the full budget (area about 4400). A country road at the same hour carries
    a handful of cars.
- **Which.** The six civilian models are weighted by district archetype and wealth
  (`modelWeights`): vans in industry and the port, the GT and the sports car in rich districts,
  small cars where money is short. Paint is weighted per model from realistic palettes (`PAINTS`):
  white, silver, grey and black dominate, with some colour, and the showy cars get showy colours.
  No police cars.
- **Where.**
  - Cars spawn on a lane picked by the same weights, times a nearness factor
    1 / (1 + (d / s)²) of the lane's distance from the centre of the area: the budget goes
    where it is seen. The scale s is 120 m plus 30 m per m/s of the player's speed, so the bias
    is strong on foot and in slow traffic and gone at freeway speed, where new cars must go far
    ahead.
  - The spawn distance is at least 70 m + 4.5 s × the player's speed from the player and at
    most 200 m from the centre of the area.
  - A car is placed only if the point is outside the view frustum, behind a building (raycast),
    or beyond 200 m, where a car is a few pixels.
  - The spawn area is centred 3.2 s ahead of a moving player (at most 130 m), so a fast drive
    finds cars ahead in both carriageways, freeways included.
  - Cars are removed beyond 215 m (plus 3 m per m/s of the player's speed) from the centre of
    the area as soon as they are out of sight (in a city the streets beyond the next block are
    hidden, and cars there were budget spent where no one looks), beyond 290 m in any case, and
    when there are more than the place and hour call for (unseen).
  - A moving player leaves a thin ring where cars may appear (far enough ahead and still in the
    area), so each pass gets 10 + speed / 2 tries instead of 10.
  - At start and after a jump, the street is filled at once.
  - Measured downtown with the player on the pavement of Saltillo Avenue (quality high, 10:00,
    four samples 30 s apart): cars within 150 m of the player went from 3–11 (mean 8.5) with
    the plain share and the 240/290 m radii to 10–18 (mean 13) with the nearness factor and the
    early recycling, for the same 43–46 cars in all.
  - Measured on the western freeway (edge 34, a straight 1.7 km with 4 + 4 lanes; quality high,
    320×180 window, the player's GT held at 36.7 m/s by a scripted driver, 2.5 s samples):
    before the speed terms, the population fell to 26–27 of a target of 45–47 and only 2–5
    oncoming cars were within 450 m ahead. With them it held 42–48 cars of a target of 42–49,
    with 11–24 cars ahead in the player's carriageway, 4–6 oncoming and 13–21 within 150 m.
    The scripted drive clipped one car (damage 0.07); the population did not cause it.

## 5. Parked cars (`src/shared/sim/traffic/parking.ts`, `traffic/parking.ts`)

- **Bays.** Every urban street edge (local, collector, arterial at ground level, with pavements)
  whose outer shoulder is at least 1.9 m wide (`hasKerbParking`) gets 6.3 m bays along that
  shoulder, 0.28 m off the kerb. Bays stay 8–13 m clear of junctions, 24 m clear of dead ends,
  and off sharp bends. The cars stand in the parking lane, so the pavement (where the
  street-furniture lane puts poles and trees in the outer metre) is untouched.
- **Occupancy.** `parkingOccupancy(archetype, density, hour, class)`: commercial streets fill by
  day, residential ones by night, arterials stay clearer.
- **Determinism.** Whether a bay is taken, by which model and in which colour is a hash of the
  world seed, the edge and the bay. Nothing is stored, and the street is the same at the same
  hour.
- **Streaming.** Streets within 250 m get their cars, two edges per step, nearest first. A bay
  the player emptied stays empty for the session.
- **Not done.** Driveways and car parks. The plans have estate driveways (`BuildingPlan.driveway`),
  but the client does not draw them yet, and there are no car-park lots in the plans.

## 6. Lights, grip and sound

- **Conditions.** `conditions.ts` reads `GameClockToken` and `EnvironmentToken` through `tryGet`.
  They come from the atmosphere system (`render/atmosphere`): the clock starts at 09:30 and runs a
  day in 48 minutes; `?time=22` or `setTime(22)` sets the hour. Without them (the test range) it
  assumes 10:00, dry and clear. The environment reports no rain yet (`wetness()` is 0).
  - `trafficEnv(night, wet, hour, darken)` overrides night, wetness and hour. It is how wet grip
    and wet braking are tested until there is weather.
  - Its `darken` argument dims the scene by hand. It was made to judge lamps before real nights
    existed; with the sky merged, `?time=22` is the honest way to see them.
- **Lamps.**
  - Above `night() > 0.32`, every car's headlights and tail lights are on. Traffic draws them
    with per-instance emissive lamps, halos and an additive pool of light on the road ahead
    (`fleet.ts`): shaped like dipped beams (dark under the bonnet, brightest a few metres ahead,
    fanning out to most of the road, the kerb side reaching further), warm for halogen and cold
    for LED lamps by model (`TrafficModel.beam`), and culled on its own so a car just behind the
    camera still lights the road ahead of it. Traffic under physics keeps its pool. Under the
    night exposure (3.1) a pool lifted dark asphalt from about 25 to 90 of 255; the first version
    added 0.5 and painted white fans on the road. With the street-level city light merged
    (17 Dec), downtown at 21:30 the plain road is about 25–45 of 255 per channel (warm) and a
    pool about 57–81, sampled from a screenshot of the Saltillo Avenue junction.
  - Brake lights follow the agent's deceleration.
  - Indicators blink before turns and lane changes (`glow.ts` `blinkOn`, INDICATOR_COLOR), and
    hazards blink after a crash.
  - Only the car the player drives carries a real light: one `SpotLight` named `headlights`.
- **Wet grip.** All `VehicleSim` tyres scale grip by `1 − 0.3 × wetness()` (`gripScale`).
  Drivers on rails brake earlier on wet roads (`TrafficSim.wetness`).
- **Engine voices.** Traffic offers its cars near the listener to `VehicleSystem.offerEngine`.
  The four voices go to the nearest engines within 70 m, and the car the player drives always has
  one. Each traffic voice gets revs from the car's speed and gear and its throttle from the
  agent.
- **Horns.** Horns use the existing horn sound, at most 3 at once within 90 m.

## 7. Debug

Start options:

- `?traffic=off` turns traffic off.
- `?traffic=2` sets a multiplier, at most 4.
- Online, traffic is **off** unless a number is given.

Commands are run with `window.__ISLA__.call(name, ...args)`:

| Command | What it does |
|---|---|
| `traffic()` | Counts by tier and state, the population target, timings |
| `trafficDebug(on)` | Overlay: lanes, junction movements, every car's box, path and what blocks it |
| `trafficDensity(m)` | Scales the population; 0 empties the roads |
| `trafficAt(x, z, r, kind)` | Cars near a point, nearest first |
| `trafficCar(id)` | One car in full: its junction, and the signal aspect it faces |
| `trafficSignals(x, z, r)` | Signal junctions near a point, with every approach's aspect |
| `trafficEnv(night, wet, hour, darken)` | Overrides night, wetness and hour (see §6) |
| `trafficFill(n)` | Puts exactly n cars on the road |
| `trafficTiming(reset)` | Mean cost per fixed step and per frame since the reset |
| `trafficPromote(id)` | Makes a car a physics car |
| `trafficHold(on)` | Keeps physics cars as physics cars |
| `trafficDisturb(x, z, r)` | Promotes every car within r, as an explosion would |
| `trafficParking(scale)` | Scales parking occupancy |
| `simulate(seconds)` | Runs the game's simulation that long without drawing it. Software rendering manages a few frames a second, so tests that wait for a signal need it. |

## 8. Measured costs

**In the game.**

- Setup: Chromium with SwiftShader (no GPU), `quality=high`, at the downtown reference spot
  (spawn 156.2, −252.3), 500 parked cars standing.
- Method (script in the round's scratchpad, steps below):
  1. `trafficFill(n)`
  2. `simulate(12)` to settle
  3. `trafficTiming(true)`
  4. `simulate(20)`: 1200 fixed steps, 240 frames
- "Fixed step" is `TrafficSystem.fixedUpdate`, which includes the driver simulation shown in
  brackets. "Frame" is `lateUpdate`: fleet upload, springs, sounds.

| Cars on rails | ms per fixed step (driver sim) | ms per frame | Rail colliders near player |
|---|---|---|---|
| 0  | 0.006 (0.001) | 0.084 | 0 |
| 20 | 0.064 (0.049) | 0.135 | 4 |
| 40 | 0.079 (0.062) | 0.197 | 5 |
| 60 | 0.128 (0.110) | 0.129 | 11 |
| 90 | 0.165 (0.146) | 0.116 | 13 |

- That is about 1.6–2.5 µs per car per fixed step. At the high budget (60) that is 7.7 ms of
  CPU per second of game.
- The per-frame cost depends on how many cars are in view, not on how many exist. It is
  0.08–0.2 ms, and the fleet draws all of them in a handful of draw calls per model and tier.

**Physics car.** Ten driven cars were promoted with `trafficHold(true)` in the same setup.

- `VehicleSystem` went from 0.056 to 1.421 ms per frame, and the Rapier step from 0.36 to
  0.624 ms per frame (5 fixed steps per frame).
- That is **0.033 ms per physics car per fixed step**, about **20×** a car on rails, plus a
  separate scene graph of a dozen draw calls per car.
- This is why the tier boundary is "disturbed", not "near". Physics is kept for cars that
  something touched; everything else stays on rails with a collider.

**Lane graph.**

- Topology of the whole island:
  - 59 ms in the browser (the traffic system's start-up, `buildMs` 68 ms);
  - 92 ms in Node (Vitest);
  - 3.67 MB.
- Geometry is lazy. After a minute downtown there are 270 paths (159 KB) and 14 junction tables.
- The whole island's geometry, built only by the tests, takes:
  - 186 ms for all lane paths (3 483 km);
  - 730 ms for 81 040 connectors.

**Soak** (`soak.test.ts`, Node, this container): 200 cars on the real island for 20 simulated
minutes.

- 0.265 ms per step (1.33 µs per car).
- Mean speed 7.25 m/s in minutes 2–7 and 7.46 m/s in the last 5 minutes, so there was no decay
  into gridlock.
- No overlap; worst lateral offset from the path 3.6 m (a lane change in progress).
- Longest wait 78 s, at a signal with a long cycle.
- 1 car removed as stuck.
- 3 278 lane changes.
- 51 819 paths built (27.5 MB with nothing evicted). The client evicts.

## 9. Limits and known problems

- **Online.** Ambient traffic is local to each client in this round and is off by default when
  `mode=online`. With `?traffic=n` each client runs its own population that the other players
  do not see. A shared population run by the server is a later round. That is why the graph and
  the driver model are pure TypeScript in `src/shared/sim`.
- **Drivers.** Drivers are invisible until stage 2 adds people. `vehicle:taken` carries the side
  the player entered from, for the pull-out.
- **Parking.** Car parks and driveways are not populated (see §5).
- **Connector geometry.** About 0.3 % of connectors meet a lane at more than 12°. These are on
  very short edges between overlapping junction boxes. Cars drive them, with a visible flick.
- **Lamps.** Traffic headlights are fake (a pool on the road). Only the player's car lights the
  scene.
- **Sounds.** Tyre noise and pass-by sounds are not in the audio library; they are requested.
- **Signals.** Signal timing is fixed-time (`signals.ts`). There is no actuation or queue
  detection.
