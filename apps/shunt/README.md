# Shunt

A vehicle physics engine for games. One C++20 core with a plain C interface runs in the browser, in Unreal, in Unity and in Godot, and simulates cars that
drive, flex, crumple and break. MIT licence, no dependencies.

![Two cars meeting head on at 50 km/h each, a saloon after a barrier at 56 km/h, and a buggy landing a jump, all from the playground](docs/images/shunt.jpg)

You describe a car with a few dozen readable values: size, mass, engine, tires, suspension type. Shunt makes the rest of it, down to a frame that folds where a
real one would. While the car is whole, it runs as one body with a few flex modes. When it hits something, the structure around the blow wakes up, folds, tears
and goes back to sleep, and what is bent then drives like it.

## Try it

You need Node.js 20 or newer. The compiled engine is in the repository.

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints: a proving ground with ten vehicles and two trailers, fourteen places, slow motion, replay, telemetry, live tuning, and the same car beside
itself as nodes and beams.

## Put a car in your game

| Engine | Start here | State |
|---|---|---|
| Browser: three.js, Babylon.js or your own renderer | [Quick start](docs/quickstart-browser.md) | Tested in Chromium, on the page and in a worker |
| Unreal Engine 5.4 or later | [Quick start](docs/quickstart-unreal.md) | **Not yet compiled in engine**; compiled and driven against stand-ins for Unreal's classes |
| Unity 2021.3 or later | [Quick start](docs/quickstart-unity.md) | **Not yet compiled in engine**; compiled against Unity's reference assemblies and driven against stand-ins |
| Godot 4.3 or later | [Quick start](docs/quickstart-godot.md) | Tested in the editor and in a headless game on Linux |
| Anything else | [`shunt.h`](core/include/shunt/shunt.h) | The C interface that all of the above use |

Ready-made packages are in [`release/`](release).

## How it compares

`./dev.sh bench` measures five ratios against a classic node-beam solver that steps 2000 times a second. That solver is in [`baseline/`](baseline), is built
with the same compiler flags and uses the same SIMD layer. **BeamNG.drive itself was not measured**; [`baselines/beamng/`](baselines/beamng) says how to add
captures of it.

<!-- scorecard -->
<!-- end -->

[`scorecard.json`](scorecard.json) has every number behind this table, and [docs/PROGRESS.md](docs/PROGRESS.md) says what is weak and what is untested.

## What is in it

- **Tires**: a brush model with three ribs of eight cells on a flexible carcass. Combined slip, load sensitivity, relaxation, camber thrust and standing still
  on a hill all come out of it. Tread and carcass temperatures, wear, pressure, punctures, tires that leave the rim, twelve surfaces and your own, soft ground that keeps
  its ruts.
- **Suspension** from hardpoints: double wishbone, MacPherson strut, multilink, trailing arm, torsion beam, solid axle on links or leaf springs, forks. Bushings,
  anti-roll bars, bump stops, separate bump and rebound curves, a steering rack that gives way, torque for a force-feedback wheel.
- **Drivetrain** solved together with the wheels: combustion engines with turbochargers, heat and over-rev damage, electric motors, hybrids; manual, automatic,
  dual-clutch and CVT; open, clutch-type, helical, viscous, locked and active differentials; brake heat and fade. ABS, traction and stability control read
  sensors and move actuators, nothing else.
- **Structure**: frame members that carry tension, shear, bending and torsion, with yield, hardening, folding and fracture; sheet metal that dents, creases and
  tears; doors, bonnets, bumpers, wheels and glass on mounts that fail. Every joule is in the books.
- **Two to eighteen wheels**: cars, a pickup, a buggy, a kart, a motorcycle with its rider, a bus, a tractor unit with a semitrailer, a caravan;
  and a tracked carrier that turns on the spot.
- **For your game**: fixed steps with interpolated poses, the same result to the last bit on x64, ARM64 and WebAssembly and for any number of threads, snapshots
  for rollback, three levels of detail, no memory allocation while stepping, your own allocator and job system, bodies of your engine that push and are pushed.
- **For your players**: steering for keyboard, gamepad and wheel, and aids from arcade to none, as a layer of their own.

Boats and aircraft are not in it.

## Documentation

| | |
|---|---|
| [Physics](docs/PHYSICS.md) | Which model does what, its source, and what is simplified |
| [Validation](docs/VALIDATION.md) | What the tests measure, against which published numbers |
| [Decisions](docs/DECISIONS.md) | Choices and reasons, including every bound that was loosened |
| [Progress](docs/PROGRESS.md) | What is done, known problems, what comes next |
| [Vehicle files](schema/vehicle.schema.json) | The schema; [`vehicles/`](vehicles) has the files of all built-in ones |
| [Solver bake-off](docs/bakeoff.md) | Three structural solvers on the same parts, and why this one won |

## Working on it

```bash
./dev.sh build
```

```bash
./dev.sh test
```

You need CMake and a C++20 compiler; `./dev.sh` builds and runs everything else, too: `asan`, `robust` (random crashes by the thousand), `web` and `pack` (needs
Emscripten), `web-test`, `hashes` (the same crash on every platform at hand), `unreal`, `unity`, `godot`, `bench`.

| Directory | |
|---|---|
| `core/` | The engine; `core/include/shunt/shunt.h` is its interface |
| `js/`, `examples/`, `playground/` | npm package, minimal pages, showcase |
| `adapters/` | Unreal, Unity and Godot |
| `baseline/`, `bench/` | The node-beam solver and the measurements |
| `tests/`, `tools/` | Tests, and scripts that make schema, documentation tables and packages |

## Licence

[MIT](LICENSE). No code, vehicles or other assets of BeamNG were used. The playground uses three.js, Rapier and the Barlow Condensed typeface under their own free
licences; its models, textures and sounds are generated by code.
