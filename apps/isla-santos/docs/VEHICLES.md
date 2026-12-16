# Vehicles: driving, handling, models and lamps

Code: `src/client/gameplay/vehicles/` and the car definitions in `src/shared/content/vehicles.ts`.
Where the models come from and how they are rebuilt: [assets](ASSETS.md#vehicles-meshy-bodies-procedural-wheels).

## What works

- **Ten cars on seven bodies.** Each has its own engine, gearbox, drivetrain, mass, suspension,
  tyres, brakes, traction and stability control, rims, calipers and lamps. The bodies are Meshy
  models; the wheels, tyres, brakes and wheel-well liners are built in code.
- **Getting in, driving and getting out** with F (Y on a gamepad).
- **A driving camera** that follows the car, swings behind it and widens with speed.
- **The HUD** shows the car's name, gear, speed and an rpm arc.
- **Lamps.** Daytime running lights, headlights, tail and brake lights. The police car has an LED
  strip, a light bar and a siren.
- **Sound.** Engine voices, tyre squeal, horn, siren, doors and impacts.
- **Where to find cars.** Until the city is on this branch, the test range has a car park with
  every catalogue car (`RANGE_FIXTURES.carPark`, 14 m south of the spawn). `?vehicle=<id>` also
  puts a car beside the player's spawn.

## How a step runs

| Stage | File | What it does |
|---|---|---|
| Controls | `system.ts` (`VehicleSystem`, before physics) | Reads the driving controls for the player's car: throttle, brake, steer, handbrake, horn, lights, siren. Toggles count once per rendered frame. |
| Simulation | `sim.ts` (`VehicleSim`) | Suspension, tyres, drivetrain, driver aids and air drag, applied as impulses to a Rapier rigid body. |
| Engine and gearbox | `powertrain.ts` | Torque curve, clutch, automatic gearbox, rev limiter, engine braking. Has no physics dependency. |
| Capture | `system.ts` (`VehicleCapture`, after physics) | Records where the step left each car. |
| Drawing | `visual.ts`, `wheels.ts`, `library.ts`, `glow.ts` | Each car is drawn between its last two states. The step also poses the wheels, leans the body, lights the lamps and adds lamp glows. |
| Player | `player/player.ts` | Gets in and out. Its position follows the car for streaming, the map and the network. |
| Camera | `player/camera.ts` | Switches to the driving camera. |

Fixed steps run at 60 Hz, so motion is smooth at any frame rate.

## Handling model

- **Body.** A Rapier dynamic body with two rounded boxes sized from the model: one from just
  above the sills to the belt line, and a narrower one for the cabin up to the roof. Mass and
  centre-of-mass height come from the definition.
- **Suspension.** One ray per wheel from the strut top. The spring rate comes from a ride
  frequency per axle. It has bump and rebound damping, a bump stop and anti-roll bars. Tyre
  forces act at a point raised towards the roll centre (0.45 of the centre-of-mass height), so
  body roll stays plausible.
- **Tyres.** Lateral grip follows the slip angle up to a peak, then falls to a sliding share.
  Drive, brake and rolling resistance push along the wheel. The two share one friction circle.
  Near a standstill the tyres cancel the car's velocity exactly, so a parked car neither jitters
  nor creeps down a hill (they also hold against gravity there).
- **Engine and gearbox.** Each engine type has its own torque curve (petrol four, turbo six, V8,
  flat six, diesel). The gearbox is automatic:
  - The clutch slips below a launch rpm.
  - Shift points move with the throttle.
  - At full throttle an upshift waits until the next gear would pull at least as hard, so a weak
    engine holds the gear its top speed is in.
  - The rev limiter cuts the ignition, and engine braking slows the car off the throttle.
- **Driver aids.**
  - **ABS.** The brakes never ask a tyre for more than its grip.
  - **Traction control** (`traction`, 0–1). At 1 the driven wheels never spin. Below 1 they may
    overpower the tyre: they spin and smoke at a launch, and the back steps out under power.
  - **Stability control** (`stability`, 0–1). Sliding sideways, it cuts the engine and turns the
    nose back towards where the car is going. It also pulls back yaw beyond what the steering
    asks for. It is off with the handbrake and for 0.6 s after, so handbrake turns still swing
    round.
- **Reverse.** Holding the brake at a standstill selects reverse after 0.25 s, and the pedals
  swap. Reverse tops out at about 12 m/s.
- **Handbrake.** It locks the rear wheels.
- **Holding still.** A parked car is held in gear with the handbrake on. A driver off both pedals
  at a standstill is held too (hill hold). Parked cars sleep after 1.5 s at rest.
- **Air drag** is derived from each car's top speed and engine. Sports cars add downforce.
- **In the air.** Throttle, brake and steering give a little pitch and roll in the air. On its
  side or roof, a slow car rocks back over with the steering.

### Measured

Measured with real Rapier at 60 Hz on flat ground by `npx tsx tools/vehicle-handling.ts`.
`sim.test.ts` checks the same scenarios against bounds.

| Car | Class | Drive | Mass (kg) | 0–100 km/h | Top speed | 100–0 km/h | Cornering (20 m/s) | Power-on slide | Handbrake turn | Traction / stability |
|---|---|---|---|---|---|---|---|---|---|---|
| Halden Civica | compact | FWD | 1180 | 8.3 s | 158 km/h | 41.7 m | 0.96 g | 3° | 121° | 1 / 0.8 |
| Halden Civica (used) | compact | FWD | 1180 | 9.7 s | 148 km/h | 43.0 m | 0.93 g | 3° | 118° | 1 / 0.8 |
| Brisa Sereno | sedan | FWD | 1480 | 7.5 s | 180 km/h | 41.6 m | 1.05 g | 2° | 109° | 1 / 0.9 |
| Brisa Sereno LX | sedan | FWD | 1560 | 6.3 s | 191 km/h | 42.5 m | 1.01 g | 2° | 112° | 1 / 0.9 |
| Vantor Ridgeback | suv | AWD | 1980 | 6.5 s | 173 km/h | 45.8 m | 0.92 g | 6° | 106° | 1 / 1 |
| Marlow Stallion GT | muscle | RWD | 1720 | 6.8 s | 223 km/h | 42.0 m | 1.15 g | 23° | 107° | 0.6 / 0.35 |
| Solano Vela | sports | RWD | 1420 | 4.3 s | 252 km/h | 35.1 m | 1.00 g | 15° | 124° | 0.8 / 0.55 |
| Solano Vela R | sports | RWD | 1390 | 4.3 s | 259 km/h | 33.6 m | 1.08 g | 18° | 130° | 0.65 / 0.4 |
| Atlas Courier | van | RWD | 2150 | 12.7 s | 144 km/h | 50.3 m | 0.90 g | 7° | 104° | 1 / 1 |
| Marlow Interceptor (police) | muscle | RWD | 1850 | 6.8 s | 223 km/h | 41.5 m | 1.08 g | 13° | 108° | 0.85 / 0.7 |

What each column measures:

- **Cornering.** Peak lateral acceleration at full lock, holding 20 m/s.
- **Power-on slide.** The largest angle between where the car points and where it goes, flooring
  it from 12 m/s with 60 % steering for 4 s. Every car stays under 30° and keeps moving, so none
  spins.
- **Handbrake turn.** The heading change from 18 m/s with full lock: 50 steps with the handbrake,
  then 40 without.

### The online server's limits

The server rejects movement faster than a vehicle class allows (`VEHICLE_CLASSES` in
`shared/services/catalogVehicles.ts`). `sim.test.ts` checks every catalogue car against its
class, with no tolerance:

- top speed at most 95 % of the class's `maxSpeed`;
- speed gained over any quarter second at most its `maxAccel`.

The Ridgeback's torque was trimmed to stay under the SUV class's 7.5 m/s².

Still open with the online lane:

- `police_cruiser` has no catalogue entry. It should be a muscle-class car that is not for sale.
- The muscle class allows 2 seats, but the police body has 4.

## Getting in and out

- **Getting in.** Press F within 2.6 m of either front door of an empty car and the player takes
  the driver's seat. Their body is hidden and its collider is off. The engine starts, and the
  headlights come on when `EnvironmentToken.night()` is above 0.32 (`gameplay/conditions.ts`;
  without the environment lane it is always day). L switches them.
- **Taking a car.** Parked cars and traffic cars can be entered too. Traffic is light-weight until
  then; reaching for the door makes it a real `Vehicle` first (`VehicleSystem.materialise`,
  docs/LIVING_WORLD.md). A car under AI control (`driver: 'ai'`) can be taken while it moves at up
  to 7 m/s. `vehicle:taken` `{ vehicle, side }` is emitted and the AI lets go. The driver is
  invisible in this round; the next stage pulls them out on `side`.
- **Getting out.** Press F again: the car brakes to below 1.2 m/s (or for at most 4 s). The player
  then steps out at the driver's door, or the passenger's if something blocks the driver's side.
- **Engine.** It switches off 45 s after the driver leaves.

## Camera

- **Position.** The pivot is 0.45 m above the roof. The camera sits 0.78 × the car's length +
  1.7 m behind it, up to 1.6 m further at 40 m/s, looking down at 0.16 rad.
- **Swinging behind.** It swings behind the car for 1.4 s after getting in. It also swings behind
  when the view has been left alone for 1 s while the car moves faster than 2 m/s. Reversing keeps
  the view behind the car.
- **Field of view.** It widens by up to 10° between 15 and 50 m/s.
- **Look behind.** C (right stick click) looks behind while held.
- **Collision.** The collision sweep ignores the car being driven but not other cars.
- **Getting in and out.** The pivot slides across instead of jumping.

## Lamps

- **Lamp mask.** The asset tool finds the lamps in each model's texture and writes a mask as the
  emissive map: red marks headlamps, green tail lamps, blue the light bar.
- **Shader.** A small shader patch (`visual.ts`) lights each part in its own colour:
  - headlamps: daytime running lights while the engine runs, full beam with the lights on;
  - tail lamps: dim with the lights on, bright when braking;
  - light bar: double flashes every 0.8 s, red on the left and blue on the right. Each lamp's
    colour is taken from the texture.
- **Glow.** Halos for every car's lamps are drawn in one batch (`glow.ts`). They fade when seen
  side-on.
- **No light on the road.** The headlamps do not light the road yet: nothing casts their light.

## Drawing cost

- **Full detail.** In the lab, one car draws 80,000–88,000 triangles and 21–22 draw calls,
  including its shadow.
- **Far detail.** Beyond 38 m a car switches to its LOD1 body (about 6,000 triangles) and
  14-segment wheels.
- **Lamp glows.** One draw call for all cars.

The lab is the dev server's `/lab/vehicle.html`. Its options:

| Option | Values |
|---|---|
| `model` | a car id |
| `mode` | `lineup` (every car) |
| `cam` | `threequarter`, `front`, `rear`, `side`, `top`, `low` or `wheel` |
| Lighting and state | `night`, `lights`, `brake`, `siren`, `engine` |
| Wheels and body | `steer`, `spin`, `lift`, `lean` |
| `detail` | `far` |
| `markers` | shows the lamp positions |

## Controls

| Action | Keyboard | Gamepad (standard mapping) |
|---|---|---|
| Get in / out | F | Y |
| Throttle | W / Up | RT |
| Brake, then reverse | S / Down | LT |
| Steer | A D / Left Right | Left stick |
| Handbrake | Space | A |
| Horn | H | Left stick click |
| Headlights | L | D-pad down |
| Siren (police car) | G | none yet |
| Look behind | C (hold) | Right stick click |
| Look around | Mouse | Right stick |

## Testing it

```bash
npx vitest run src/client/gameplay/vehicles        # handling of every car (80 cases) and the gearbox (15)
npx playwright test tests/e2e/vehicle.spec.ts       # get in, drive and get out in the running game
npx tsx tools/vehicle-handling.ts                   # the measured table above
```

Debug commands, from the console or tests through `window.__ISLA__.call(...)`:

| Command | What it does |
|---|---|
| `vehicles` | Lists every car: model, driver, speed, gear, rpm, position, heading, lights, damage. |
| `spawnVehicle(model, x, z, heading?)` | Adds a car, settled on the ground at x, z. |
| `enterVehicle()` | Presses the enter key: gets in the nearest car or out of this one. |
| `vehicleIntent(throttle, brake, steer, handbrake, frames)` | Scripts the player's car. |

## Known limits

- **Traffic and parked cars** are in docs/LIVING_WORLD.md. Traffic cars are drawn instanced
  (`gameplay/traffic/fleet.ts`) until something disturbs them; then they are ordinary `Vehicle`s
  with `driver: 'ai'`.
- **Other players' cars are not drawn yet.** The snapshot carries the car (`PlayerSnapshot.vehicle`),
  but remote players in a car are hidden.
- **No animation to get in or out, no seated driver and no passengers.** The doors do not open.
- **No damage.** Impacts add sound and a damage value (0–1) but nothing deforms, smokes or fails.
- **No bailing out at speed.** F brakes to a stop first.
- **No motorbikes, boats or aircraft.**
- **Paint.** The body colour is baked into each model's texture. `vehicles/paint.ts` repaints it in
  the shader: texels close to the model's factory colour (`PAINT_KEYS`) take the new colour with
  their shading kept, so trim, glass and lamps stay as they are. Traffic and parked cars get their
  colours this way (`content/traffic.ts` `PAINTS`); `vehicle.visual.setPaint(css)` changes any
  car's colour (null restores the factory one).
  Models whose factory colour is close to trim colours can bleed slightly at the edges.
