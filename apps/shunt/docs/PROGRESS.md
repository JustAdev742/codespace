# Progress

Start here, then read [DECISIONS.md](DECISIONS.md), [`scorecard.json`](../scorecard.json) and `git log`. Run `./dev.sh test` before you change anything.

## Done

| Stage | State |
|---|---|
| 1 Foundations | One command for each job (`./dev.sh`), test harness, deterministic mathematics, node-beam baseline as a part, a frame and a whole car, benchmark |
| 2 Drivable | Tires, suspension, driveline, driver's aids, vehicle files, C interface, npm package, playground |
| 3 Bake-off | Three structural solvers on the same parts ([bakeoff.md](bakeoff.md)); one kept, the others deleted |
| 4 Crashable | Folding, fracture, sheet metal, glass, panels and wheels that come off, contact with the world, other cars and itself, damage that changes driving |
| 5 Depth | Heat, wear, pressure, soft ground, all drivetrains and suspensions of the brief, truck, bus, trailers, motorcycle, tracked carrier, slipstream |
| 6 Scale | Three levels of detail, threads, sleep, traffic; playground with fourteen places, replay, tuning, telemetry, overlays and the baseline side by side |
| 7 Adapters | Browser (three.js, Babylon.js, worker), Unreal, Unity, Godot, a quick start for each |

## Checked how

| Check | Command | Last result |
|---|---|---|
| Validation and unit tests | `./dev.sh test` | 201 tests with 918 measurements, all passed (24 December 2026, Xeon at 2.3 GHz, 4 threads) |
| Address and undefined-behaviour checks | `./dev.sh asan` | the same 201 tests with fewer random runs, all passed |
| 10,000 random runs: drops, rollovers, kerbs, pile-ups, random inputs | `./dev.sh robust 10000` | no faults (nothing infinite, no explosion, no energy off by more than 2 %) in 45,982 car seconds; 7,849 runs with bent or broken parts; energy books off by at most +1.2 % and -0.9 % |
| The same crash on x64 (clang and gcc), WebAssembly and ARM64 (emulated) | `./dev.sh hashes` | 360 of 360 hashes equal on all four |
| npm package in node, a page and a worker, the quick start in an empty folder, and a drive through the playground, also with two thumbs on five sizes of screen | `./dev.sh web-test` | all passed, in Chromium 159 |
| Unreal, Unity and Godot adapters | `./dev.sh unreal`, `unity`, `godot` | all parts passed: Godot 4.8 in the engine, Unity and Unreal against stand-ins (below) |
| Scorecard | `./dev.sh bench` | see `scorecard.json` |

## Not tested

- **Unreal and Unity**: neither is installed here. Their code compiles and runs against stand-ins (Unreal) and reference assemblies and stand-ins (Unity), but no editor has
  opened it. The Windows library for Unity is cross-compiled and has not been run. There is no macOS library for Unity or Godot.
- **ARM64** ran under an emulator (qemu), not on a phone or a Mac.
- **Steering wheels and force feedback**: the mapping and the torque exist, but no wheel was at hand. Gamepads were tested with made-up input only.
- **Browsers** other than Chromium, and graphics on a real graphics card: every picture was drawn by a software renderer, so the frame rate of the playground is unknown.
- **Phones**: the touch controls were tested with made-up touches in Chromium set to the sizes of phones and a tablet, never on a real one, and not in Safari.
- **BeamNG.drive** was not measured. `baselines/beamng/` takes captures.
- **Sound** was judged by its spectrum, not by ear.

## Known problems

- **Crash cost** misses its target by far: the first second is 1.2 times cheaper than the baseline's (1.9 times at 200 Hz) and not at equal error, because the baseline is closer to its own finer runs; its worst frame is 2.3 times longer. In the browser the two cost the same.
  Against the baseline with half of its wheel nodes a crash costs slightly more. Folding metal needs the same 2000 substeps a second here, and a substep costs as much as a step of the baseline. DECISIONS section 62 has the profile and what could still be had.
- **Driving at 400 Hz** costs about a quarter of the baseline, and three times as many cars fit into a frame. At 200 Hz, where the errors are no larger than the baseline's (a close call: DECISIONS section 63), driving is seven times
  cheaper, and 4.8 to 5.6 times as many cars fit.
- **Narrow poles** go a tenth to a fifth less deep into the pickup than in the published tests; the small car agrees with them. Members of the frame do not bend where they have no node.
- Trucks, buses, buggies, karts and motorcycles have no published barrier test to be held against. Roofs are as strong as the strongest published ones.
- The motorcycle needs about a seventh more distance to stop than the sports bike it is compared with. The kart grips far less than a racing kart on soft slicks.
- **Soft ground** costs three to four times as much as asphalt.
- **Tracks**: the carrier takes a fifth longer from 0 to 35 mph than the M113 it is compared with, and it resists tight turns 10 to 25 % more than the formula says. A track that comes off is gone for the physics; the playground shows it falling.
- Structures wake up where the load says so. A blow that only just wakes something can be seen as a small jump in the energy books, never in the picture.
- **Wrecks**: above about 80 km/h into a wall the cabin gives way and its sheets tear in ragged strips. At 130 km/h the coupe can end up standing on its nose against the wall. A mesh that
  folds costs more to bend. With this machine's processor slowed down four times, the scripts of the worst frame of a crash took 34 to 57 ms in repeated runs (20 to 23 ms before), a typical one
  4 to 18 ms (8 to 10 ms before).
- Trees and buildings of the playground are simple.

## Next

1. Open the Unreal and Unity adapters in their engines and fix what the real compilers and editors say.
2. Make crashes cheaper: one pass over all bodies instead of one per kind of force, and members that cost less while they do not yield. Longer substeps do not help (DECISIONS section 62).
3. Real captures from BeamNG.drive next to ours.

## How to find your way

`./dev.sh` without arguments lists its commands. Physics starts at `core/src/step.cpp` (one step of a car) and `core/src/impact.cpp` (a step of a crash). `core/src/generate.cpp` turns a
vehicle file into a model, `core/src/framekit.cpp`, `frame.cpp` and `body.cpp` make structure and skin. A single random run is repeated with
`SHUNT_SEED=<n> ./build/native/shunt_tests robust.random`. The playground takes `?drive&car=hatch&place=course` and, for scripts, `?manualclock` with `window.game`.
