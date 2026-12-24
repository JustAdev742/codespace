# Physics

What Shunt simulates, with which model, and where to find it. The files name their sources; this page is the map. Units are metres, kilograms, seconds
and radians, and torque in N m. A car's own axes are x forward, y left, z up, from the ground below the middle of its front axle.

Contents: [One step](#one-step) - [Tires](#tires) - [Soft ground](#soft-ground) - [Suspension and steering](#suspension-and-steering) -
[Driveline](#driveline-and-brakes) - [Engine and motors](#engines-and-motors) - [Structure](#structure-and-damage) - [Contact](#contact) - [Air](#air) -
[Trailers and riders](#trailers-and-riders) - [Driver](#between-the-player-and-the-car) - [Detail and sleep](#detail-levels-and-sleep) -
[Numbers](#determinism) - [Simplifications](#what-is-simplified)

## One step

The world advances in fixed steps, 400 per second unless you choose otherwise. `sh_world_step` takes whatever time your frame lasted, does as many whole
steps as fit, and gives poses interpolated to the exact moment.

A car that drives is solved in **one implicit step** (`step.cpp`, `solve.cpp`): body, wheel carriers, suspension, tires' contact with the ground, flex of the
frame and driveline are one system of equations, in the velocities at the end of the step. The scheme is a midpoint rule, which adds no damping of its
own; what damps is the damping that the parts really have. Everything stiff is inside the system, so bushings, locked differentials and shut clutches are
stable whatever their stiffness.

A car that **crashes** is solved in explicit substeps of at most half a millisecond (`impact.cpp`), a leapfrog scheme that conserves energy. Only the parts
of the structure near the impact are awake; the rest is one rigid cluster and costs nothing. Implicit steps through a crash were tried first and lost: metal
that folds changes direction every fraction of a millisecond, and following that is what the substeps are for (DECISIONS.md, section 2 and the
[bake-off](bakeoff.md)).

## Tires

`tire.cpp`. A brush model on a flexible carcass, after Pacejka (*Tire and Vehicle Dynamics*, 3rd ed., ch. 3 and 9) and Guiggiani (*The Science of Vehicle
Dynamics*, ch. 11).

- **The contact patch** has three ribs across the tread. Each finds its own ground with probes, so half a wheel can stand on a kerb. Where the ground is not one
  plane, a fan of radial probes gives the enveloping behaviour of a tire that rolls over an edge.
- **Each rib has eight cells of tread.** A cell sticks to the road and is sheared as the wheel moves over it, until friction cannot hold it any more and it
  slides. Cells move backwards through the patch with the tread. That alone gives cornering stiffness, the rounded peak, combined braking and
  cornering, aligning torque and its collapse at the limit, camber thrust, and a car that stands still on a hill: a cell that does not move holds its shear.
- **The carcass** is a spring between rim and tread, forwards, sideways and in yaw. It gives relaxation length and transient response.
- **Friction** falls with pressure (load sensitivity), with sliding speed, and off the best temperature, and depends on the surface.
- **Heat**: tread surface per rib, carcass, and the air inside. Sliding heats the surface, flexing the carcass; road and air cool. The gas law turns the
  temperature of the air into pressure, and pressure into stiffness and patch length.
- **Water** takes grip away with the square of the speed over the speed at which the tire floats, which follows from its pressure (Horne's formula) and the depth of
  the film. It is a factor on the friction; the film itself is not simulated.
- **Wear** is the volume of rubber rubbed off by the energy lost to sliding (Persson and others, arXiv:2411.07332), faster on a hot tread. **Rolling resistance** falls with
  pressure (to the power -0.45, as in the SAE J2452 fit) and temperature. A **puncture** lets the air out;
  without it the tire runs on its carcass and then on its rim, and comes off its bead in hard corners.

## Soft ground

`soil.cpp`, `tire.cpp`, `world.cpp`. Mud, sand and deep snow carry a wheel by Bekker's pressure-sinkage relation in Wong's form, `p = (kc/b + kphi) z^n`, and resist
shear after Mohr-Coulomb, `c + p tan phi`, reached over a few millimetres to centimetres of slip (the curve of Janosi and Hanamoto, replaced by a straight line that ends
at 1.5 K).

- Every rib of a tire looks at 16 places along its arc for soil in its way, and sinks until the soil under it carries it. The part in front of the axle pushes
  back: that is the rolling resistance of soft ground, and nothing is added for it.
- The ground is a bed of cells of 1/16 m. A cell that has been pressed down stays down, so the second wheel in a **rut** rolls more easily, and the walls of a deep rut push
  a wheel sideways.
- A spinning wheel digs itself in, a braked one pushes a heap ahead of it. How much of the slip goes into digging, and how much of the soil heaps up, are estimates.
- Each soft surface has a depth, with firm ground below it: 35 cm of mud, 12 cm of snow, sand without a bottom.

Values and sources per surface are in [VALIDATION.md](VALIDATION.md#surfaces); change them or add your own with `sh_world_set_surface`. A car on soft ground costs three
to four times as much as one on asphalt.

## Suspension and steering

`suspension.cpp`, `generate.cpp`. Built from hardpoints. Every connection (link, strut, slider, bushing, spring, damper, anti-roll bar) is a row in the system
of the step, acting between the frame and a wheel carrier or between two carriers.

- **Kinds**: double wishbone, MacPherson strut, multilink, trailing arm, torsion beam, solid axle on links or on leaf springs, a kart's stub axles in the frame
  itself, a motorcycle's fork and swingarm. How toe and camber change with travel, the roll centre, anti-dive and scrub radius follow from the geometry; only the toe and
  camber at rest are entered.
- **Compliance** sits in every bushing. Bump and rebound damping have separate curves with a knee; bump stops are progressive.
- **Steering** goes through a rack with its own stiffness (on independent front suspensions), so the wheel feels the aligning torque. That torque, without any assistance, is
  `steering_torque` in the vehicle's state, ready for a force-feedback wheel.
- **Damage**: a part loaded beyond its strength bends and keeps its new length, which gives the wheel toe and camber it did not have, and breaks when it has
  bent too far. A carrier without connections leaves as a body of its own, with its spring, brake and shaft.

## Driveline and brakes

`powertrain.cpp`. A network of spinning masses joined by torsional couplings. Clutch, gear mesh, shaft, differential and brake are the same element: a spring and
damper that holds up to a certain torque and slips beyond it. All of them and the wheels' tire forces are solved together, implicitly.

- **Gearboxes**: manual, automatic with torque converter and lock-up, dual-clutch, CVT, direct (electric). **Differentials**: open, clutch-type, helical, viscous,
  locked, active. **Drive**: front, rear, all. Shafts wind up under load.
- **Brakes** are couplings with friction. Discs heat up by the work they do and fade; ABS, traction and stability control read wheel speeds, yaw rate, steering and the
  car's speed and sideslip (exact ones, where a real car estimates them) and command pressure and throttle. They never touch a tire force.
- An **active** differential is a clutch whose lock follows the difference in wheel speed.
- Brake reaction goes into the wheel carrier and engine torque into its mounts, so the car dives, squats and rocks.

## Engines and motors

`powertrain.cpp`. Torque map over speed, friction and pumping losses, inertia, idle control, stall, rev limiter. Turbocharger whose boost
follows the throttle with a lag, slower at low revs. The coolant heats up, thermostat and fan work, and it boils off when the radiator has a hole in it. Too
many revs and too much heat damage the engine. Electric motors have a torque limit, a power limit and field weakening, and charge the battery when they slow the car
with the throttle released (the brake pedal works the discs); hybrids have both.

## Structure and damage

`structure.cpp`, `crash.cpp`, `frame.cpp`, `frame_heavy.cpp`. The generated structure of a car is about 50 to 110 nodes with mass and rotary inertia, joined by
**frame elements** that carry axial force, shear, bending in two planes and torsion with their exact beam stiffness. One element stands for a whole rail, sill
or pillar; long ones are divided into two or three. A kart or a motorcycle has 12 nodes, a buggy 26.

- **Yielding** is limited by the interaction surface `(N/N0)^2 + (T/T0)^2 + (My/M0y)^2 + (Mz/M0z)^2 <= 1` at each end, integrated with a closest-point return (Simo
  & Hughes, *Computational Inelasticity*, 1998). The metal gets up to a quarter stronger in all directions as it flows (isotropic hardening).
- **Springback**: a crushed rail gives back part of its last deformation. **Pillars** are built slightly bowed, as real ones are, so a roof gives way sideways.
- **Folding**: thin-walled sections in compression fold at the mean force of Wierzbicki and Abramowicz (*J. Appl. Mech.* 50, 1983) after a higher first peak; a
  bending hinge softens as the section collapses (Kecman, *Int. J. Mech. Sci.* 25, 1983).
- **Fracture** when a member has been stretched or its hinge turned as far as the steel can take: 180 degrees up to 400 MPa, 70 degrees at 900 MPa (bending angles to VDA 238-100; section 66 of
  [DECISIONS.md](DECISIONS.md) has the source). Welds and bolts have their own limits of force. Doors, bonnet, boot, bumpers and glass hang
  on hinges and latches that let go; what comes off goes on as a body. The windscreen is bonded in and cracks without falling out.
- **The power unit** is two lumps side by side, as wide as engine and gearbox are (with the gearbox behind them in the tunnel where it lies along the car), on
  mounts that can tear. It meets the members around it, folds the radiator flat and is pushed against the bulkhead.
- **Panels** are triangles of skin between nodes. They dent with the nodes and press back when they are pushed. The drawn sheet keeps its length: squeezed, it stands up in creases;
  stretched too far, it tears. The strength of the sheet is in braces between the nodes, which break on their own account.
- **Undamaged**, the whole structure is one rigid body with six natural vibrations on top (`flex.cpp`), found once per vehicle type (at the full level of detail; none
  at the others). Waking it hands their motion to
  the nodes, so momentum and energy stay the same to rounding. When it has stopped deforming it settles back in its new shape.
- **Bookkeeping**: every joule of work done against yielding, folding, tearing, friction and damping is added up as the integrator applied it. Read the totals with
  `sh_vehicle_get_energy`; the crash tests check that they add up.
- **What breaks changes the car**: bent links, a holed radiator, cut shafts, flat tires, a smashed engine, more drag, lamps that go out.

## Contact

`contact.cpp`, `edges.cpp`, `world.cpp`. The core keeps its own copy of the world: triangle meshes, heightfields and moving boxes, spheres and cylinders of the host. The skin and the
nodes of a car touch its surfaces, and the members between the nodes touch its edges, so a pole or the corner of a house goes in between two rails and not through them. Cars
touch each other with skin and members, and themselves with nodes and wheels, and the engine with the members around it. A contact is a spring whose force is the change of its energy divided by the distance moved
(in the implicit step a discrete gradient, Gonzalez 1996), so it gives back what went into it, with Coulomb friction on top. Pressed far beyond the weight of the car,
the metal keeps most of the blow: the force falls ten times as fast on the way out as it rose on the way in ([Walton and Braun 1986](https://doi.org/10.1122/1.549893)). Every contact is swept over the step, so nothing
passes through a wall at 400 km/h. Hard ground gives way under a sharp corner of steel by a small amount and keeps that energy.

A moving body of the host has mass and inertia. The core moves it within a step, and returns the impulse it received for your physics engine to apply.

## Air

`step.cpp`, `damage.cpp`, `wake.cpp`. Drag, side force and lift on front and rear axle, from the air speed including wind. The areas follow the skin: a crushed front, a
missing bonnet or an open door change them, by summing the pressure over all panels before and after. Loose parts are slowed by the air as well. Behind a
moving vehicle the air moves with it (Gaussian wake of Bastankhah and Porte-Agel, *Renewable Energy* 70, 2014), so following closely means less drag, less cooling air and less
downforce.

## Trailers and riders

- `hitch.cpp`: a ball or a fifth wheel couples two vehicles by a stiff spring, solved exactly for both together (Schur complement). Air brakes of the trailer follow the
  tractor's. Couplings can be torn off.
- `rider.cpp`: a motorcycle falls over without someone steering it. The rider is a linear-quadratic regulator on Sharp's model of 1971, gain-scheduled over speed.
  Countersteering is a result. The rider has a body with mass that leans, and comes off in a crash.

## Tracks

`tracks.cpp`. A tracked vehicle is a vehicle with many wheels: a sprocket, road wheels and an idler on each side.

- **One speed per side.** Belt, sprocket and wheels of a side are one spinning mass in the driveline. Brakes, engine and ground act on it together.
- **The ground** feels the shoes under each road wheel through the brush model of the tires, so slip, braking and turning resistance come from sheared shoes, as in the
  theory of Wong and Chiang (*Proc. IMechE Part D* 215, 2001, 343-355). Soft ground sinks under the whole length of the belt, not under a wheel.
- **Between the wheels** the belt lies as a large arc around each road wheel and as a ramp up to sprocket and idler, so it bridges a trench and climbs a wall. A load on the belt between two wheels is
  shared by both like the load on a beam.
- **Steering** is a hydrostatic unit between the two sides: what it takes from one track it gives to the other. At rest they run against each other and the vehicle turns on the spot.
- **A track comes off** when its sprocket, idler or a road wheel is torn off, or when you cut it. Then that side neither drives, steers nor brakes.

## Between the player and the car

`driver.cpp`. Two layers that never change a force. **Input shaping** turns keys, sticks and wheels into steering that a person could do: a key press aims at the
slip angle of the best grip, and the wheel returns by itself and countersteers. **Assists** (ABS, traction and stability control, steering help) have a
strength from 0 to 1 each; automatic gears, clutch and reverse are on or off.

## Detail levels and sleep

Level 0 steps every step, levels 1 and 2 step a calm car every second or fourth step, with the same model. A car that crashes, is bent, spins faster than 3 rad/s, stands on soft ground, or comes
near another car, a kerb or a loose object takes every step at any level. A car at rest sleeps until something touches it. None of this changes its state when it switches.

## Determinism

Same input, same bits: on x64, ARM64 and WebAssembly, with any number of threads and any division into frames. For that there is no fast-math, no fused
multiply-add, 128-bit SIMD with the same operations everywhere (`simd.h`), and sine, exponential and logarithm of our own (`mathx.cpp`). Positions are double, everything
relative to a car is float.

## What is simplified

- The tread has 24 cells, and the belt is one rigid part on springs.
- Soil neither flows sideways nor dries, and only heightfields keep ruts, meshes do not.
- Panels have no bending stiffness of their own between nodes. Folds finer than a node, and tears in the sheet, are drawn on, not simulated.
- A pole goes a tenth to a fifth less deep into the pickup than in the published tests (VALIDATION.md).
- There is no fuel gauge: engines never run dry (batteries do), and batteries have no temperature. The oil is not simulated.
- The car in front does not gain from a close follower, and lift does not change with ride height.
- Host bodies are boxes, spheres and cylinders (the round ones with twelve sides), not arbitrary meshes.
- Members meet edges of the world only where fewer than 512 triangles lie around the car, and only members of the body itself, not those of parts that have come off.
- The bumps of a rough surface are left out where the ground is soft.
- A trailer's brakes follow the tractor's without delay, and there is no overrun brake. A rider leans with the motorcycle, not away from it.
- A belt is not made of loose links: the wheels of a side turn as one, and the shoes that are drawn follow them. A track that comes off is gone for the physics.
