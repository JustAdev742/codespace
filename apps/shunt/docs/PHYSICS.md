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
- **Water**: the tread needs time to press the film aside, so on wet roads the front of the patch carries less the faster the car goes.
- **Wear** follows the work done by sliding. **Rolling resistance** falls with pressure and temperature (ISO 28580 scaling). A **puncture** lets the air out;
  without it the tire runs on its carcass and then on its rim, and comes off its bead in hard corners.

## Soft ground

`tire.cpp`, `world.cpp`. Mud, sand and deep snow carry a wheel by Bekker's pressure-sinkage relation in Wong's form, `p = (kc/b + kphi) z^n`, and resist
shear after Mohr-Coulomb and Janosi-Hanamoto, `tau = (c + p tan phi)(1 - exp(-j/K))`. A wheel therefore pushes a wave of soil in front of it, digs itself in when
it spins, and leaves a **rut** in the heightfield that the next wheel follows. Values and sources per surface are in
[VALIDATION.md](VALIDATION.md#surfaces); change them or add your own with `sh_world_set_surface`.

## Suspension and steering

`suspension.cpp`, `generate.cpp`. Built from hardpoints. Every connection (link, strut, slider, bushing, spring, damper, anti-roll bar) is a row in the system
of the step, acting between the frame and a wheel carrier or between two carriers.

- **Kinds**: double wishbone, MacPherson strut, multilink, trailing arm, torsion beam, solid axle on links or on leaf springs, a kart's stub axles in the frame
  itself, a motorcycle's fork and swingarm. Toe, camber, roll centre, anti-dive and scrub radius follow from the geometry and are not entered anywhere.
- **Compliance** sits in every bushing. Bump and rebound damping have separate curves with a knee; bump stops are progressive.
- **Steering** goes through a rack with its own stiffness, so the wheel feels the aligning torque. That torque, without any assistance, is
  `steering_torque` in the vehicle's state, ready for a force-feedback wheel.
- **Damage**: a part loaded beyond its strength bends and keeps its new length, which gives the wheel toe and camber it did not have, and breaks when it has
  bent too far. A carrier without connections leaves as a body of its own, with its spring, brake and shaft.

## Driveline and brakes

`powertrain.cpp`. A network of spinning masses joined by torsional couplings. Clutch, gear mesh, shaft, differential and brake are the same element: a spring and
damper that holds up to a certain torque and slips beyond it. All of them and the wheels' tire forces are solved together, implicitly.

- **Gearboxes**: manual, automatic with torque converter and lock-up, dual-clutch, CVT, direct (electric). **Differentials**: open, clutch-type, helical, viscous,
  locked, active. **Drive**: front, rear, all. Shafts wind up under load.
- **Brakes** are couplings with friction. Discs heat up by the work they do and fade; ABS, traction and stability control read wheel speeds, yaw rate and steering
  and command pressure and throttle. They never touch a tire force.
- Brake reaction goes into the wheel carrier and engine torque into its mounts, so the car dives, squats and rocks.

## Engines and motors

`powertrain.cpp`. Torque map over speed, friction and pumping losses, inertia, idle control, stall, rev limiter. Turbocharger with a rotor that has to
spin up. The coolant heats up, thermostat and fan work, and it boils off when the radiator has a hole in it. Too
many revs and too much heat damage the engine. Electric motors have a torque limit, a power limit and field weakening, and charge the battery when they brake;
hybrids have both.

## Structure and damage

`structure.cpp`, `crash.cpp`, `frame.cpp`, `frame_heavy.cpp`. The generated structure of a car is about 50 to 110 nodes with mass and rotary inertia, joined by
**frame elements** that carry axial force, shear, bending in two planes and torsion with their exact beam stiffness. One element stands for a whole rail, sill
or pillar.

- **Yielding** is limited by the interaction surface `(N/N0)^2 + (T/T0)^2 + (My/M0y)^2 + (Mz/M0z)^2 <= 1` at each end, integrated with a closest-point return (Simo
  & Hughes, *Computational Inelasticity*, 1998), with hardening. The surface moves with the flow, so metal bent back yields earlier.
- **Folding**: thin-walled sections in compression fold at the mean force of Wierzbicki and Abramowicz (*J. Appl. Mech.* 50, 1983) after a higher first peak; a
  bending hinge softens as the section collapses (Kecman, *Int. J. Mech. Sci.* 25, 1983).
- **Fracture** when the plastic strain used up reaches what the steel can take. Welds and bolts have their own limits. Doors, bonnet, boot, bumpers and glass hang
  on hinges and latches that let go; what comes off goes on as a body.
- **Panels** are triangles of skin between nodes. They dent and crease with the nodes, press back when they are pushed, and tear along edges that are stretched too far.
- **Undamaged**, the whole structure is one rigid body with six natural vibrations on top (`flex.cpp`), found once per vehicle type. Waking it hands their motion to
  the nodes, so momentum and energy stay the same to rounding. When it has stopped deforming it settles back in its new shape.
- **Bookkeeping**: every joule of work done against yielding, folding, tearing, friction and damping is added up as the integrator applied it. Read the totals with
  `sh_vehicle_get_energy`; the crash tests check that they add up.
- **What breaks changes the car**: bent links, a holed radiator, cut shafts, flat tires, a smashed engine, more drag, lamps that go out.

## Contact

`contact.cpp`, `world.cpp`. The core keeps its own copy of the world: triangle meshes, heightfields and moving boxes, spheres and cylinders of the host. The skin and the nodes of a car
touch it, touch other cars, and touch the car itself. A contact is a spring whose force is the change of its energy divided by the distance moved
(a discrete gradient, Gonzalez 1996), so it gives back what went into it, with Coulomb friction on top. Every contact is swept over the step, so nothing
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

## Between the player and the car

`driver.cpp`. Two layers that never change a force. **Input shaping** turns keys, sticks and wheels into steering that a person could do: a key press aims at the
slip angle of the best grip, and the wheel returns by itself and countersteers. **Assists** (ABS, traction and stability control, automatic gears and clutch, steering help)
have a strength from 0 to 1 each.

## Detail levels and sleep

Level 0 steps every step, levels 1 and 2 step a calm car every second or fourth step, with the same model. A car that crashes, slides or comes near another takes every step at
any level. A car at rest sleeps until something touches it. None of this changes its state when it switches.

## Determinism

Same input, same bits: on x64, ARM64 and WebAssembly, with any number of threads and any division into frames. For that there is no fast-math, no fused
multiply-add, 128-bit SIMD with the same operations everywhere (`simd.h`), and sine, exponential and logarithm of our own (`mathx.cpp`). Positions are double, everything
relative to a car is float.

## What is simplified

- The tread has 24 cells, and the belt is one rigid part on springs.
- Soil neither flows sideways nor dries, and only heightfields keep ruts, meshes do not.
- Panels have no bending stiffness of their own between nodes. Folds finer than a node are drawn on, not simulated.
- There is no fuel gauge: engines never run dry (batteries do), and batteries have no temperature. The oil is not simulated.
- The car in front does not gain from a close follower, and lift does not change with ride height.
- Host bodies are boxes, spheres and cylinders, not arbitrary meshes.
- Tracked vehicles are not supported.
