# Decisions

Newest at the bottom. Each entry: what was chosen, why, and what would change it.

## 1. Name: Shunt
Racing slang for a crash. No physics library on npm, PyPI or GitHub search used it when this started.

## 2. Determinism is built in, not bolted on
128-bit SIMD only (SSE4.1, NEON, WASM SIMD128), `-ffp-contract=off`, no fast-math, own trig, exp and
log. 128 bits is the widest vector all three targets share, so the lane count and the order of
additions are the same everywhere. Cost: x64 builds do not use AVX. The baseline solver is held to
the same rule, so the comparison stays fair.

## 3. Linearly implicit midpoint for everything stiff
`(2M/dt + D + K dt/2) y = F(x + v dt/2, v)`, `v' = v + 2y`, `x' = x + (v + y) dt`.
Unconditionally stable for linear springs, second order, and it adds no damping of its own: an
undamped spring rings forever. Backward Euler would have been simpler but removes energy.

## 4. The energy ledger books work, not formulas
Every loss is measured as force times the rate at mid step, using the forces that were really
applied. Tire loss is ground work minus the change in stored tire energy. Separate loss formulas
per effect drifted by about 5 % in hard cornering; this closes to 0.1 % or better.

## 5. Test bounds that were set or changed with a reason
- `capi/momentum_after_push`: 0.90 to 1.08. The pushed car rolls on its wheels, so part of the
  impulse goes into wheel spin and rolling drag. Strict momentum conservation is tested between
  two cars instead, where no ground force is involved.
- Yaw response against the bicycle model: the car under test is generated without toe, camber or
  limited-slip differential, because the bicycle model has none of them.
- Baseline (node-beam) energy ledger: 5 %. This bound applies to the baseline only.
- Double lane change: ISO 3888-1 gates at 80 km/h with stability control off. One steering model
  drives every car.
- `damage/torn_off_parts_come_to_rest`: 12 s. Small parts leave a 130 km/h crash at up to 43 m/s
  and slide with a friction of 0.45, which stops them after 9.8 s at best. 8 s was wrong.
- Tunnelling at 400 km/h: no node and no wheel may end up behind a wall without thickness. For two
  cars the test looks at how much of the closing speed is gone. It does not ask which cabin ends up
  where, because a low car running under a tall one is real.
- `crash/momentum_side`: the guard "they did meet" asks for 20 % of the momentum to change hands,
  was 30 %. The bound on momentum itself is untouched (0.1 %, measured 0.000005 %).

- The 56 km/h barrier test takes the mean of five tests between 54 and 58 km/h, and the energy books of the worst of them. Which joint lets go
  last changes with tiny differences and moves the rebound of a single test by a third; laboratories repeat tests for the same reason.
- Crush time is measured to 98 % of the crush. The last 2 % are a creep below 1 m/s whose end is not well defined.
- Barrier: the time compared with the published time of zero velocity is the moment at which 2 % of the speed are left, no longer the moment of the
  deepest crush. The crest of the crush is flat: for some cars the cell creeps on by a few millimetres for another 80 ms.
- Barrier, pickup: restitution was allowed down to 0.03 for a while, because the generated ladder frame sprang back too little. With springback of folded
  members (section 51) it is back at its first limit of 0.08.
- `world.balls_and_drums_are_struck_like_crates` happens 30 m above the ground now. On the ground the road takes up to 5 % of the momentum through the car's nose,
  which is right and has nothing to do with the contact that is tested. Its limits went from 4 % to 2 %.
- Random runs (`robust`): the energy books may be off by +2 % and -5 % of the energy turned over, with at least 20 kJ in the denominator. The crash
  tests with one car keep 2 % both ways and are within 0.3 %.

## 6. Replays re-simulate
The playground restores a snapshot and feeds back the same inputs instead of storing poses. It
costs little memory, works at any speed and from any camera, and it exercises determinism every
time someone presses P. Props belong to another engine (Rapier), so their poses are logged.

## 7. The car body is generated in the core
Every adapter gets the same body, and the crash model deforms exactly the mesh that is drawn.

## 8. Structural solver: linearly implicit frame elements with a direct sparse solve
Chosen from data, see `docs/bakeoff.md`. 11 to 130 times cheaper than XPBD and 9 to 22 times cheaper
than vertex block descent at equal error, and it runs at 200 to 400 Hz where they need 800 Hz to
64 kHz.

## 9. Two solvers share one structure: implicit when calm, explicit during an impact
The implicit frame solver runs at 400 Hz while a structure only bends. While members are folding,
its Newton iteration needs so many rounds that short explicit steps are cheaper, so awake structure
is then stepped at 2 kHz (`impact.cpp`; 4 kHz until section 19), and up to three times as fine above 200 km/h. An undamaged
car never uses it. The scorecard counts these substeps.

Both solvers use the same elements, limits and ledger, and a crash must balance within 2 % in either.

## 10. Folded members
- Collapse load and hardening of a folding thin-walled member follow the mean crushing force
  (Wierzbicki and Abramowicz 1983), so energy absorbed does not depend on the element length.
- A member folded shut is a solid block of the same metal: thicker, so stronger. Bending and shear
  are measured against sqrt(length^2 + stub^2). Without that term a member a few millimetres long
  turns any moment into an unbounded shear force and creates energy.
- The block spring is the stiffest one the substep can follow. It changes only when the member
  shuts, and the energy difference is booked.
- Plastic work is booked against the mean of the elastic stress before and after the substep, which
  is what the leapfrog step really does.
- A block stays a block. For a while the rule that gives folded members a softer spring also caught members that had
  shut, once per step. The block sprang back, and its damper took up to 25 kJ of the pickup's 324 kJ at 400 Hz against 6 kJ at 3200 Hz:
  crash energy eaten by damping, though it was booked. It takes the same share at every rate now.
- The strength of a fold and of a hinge is brought up to date in every substep, not once per step. The first peak of a member fades within a few
  millimetres; held for 2.5 ms at 15 m/s it acted over 37 mm. This removed the bias of the crush against a fine step (sedan -0.9 % to
  +0.1 %, mean over seven speeds).
- What remains: a short folded member of a heavy frame has to be softer in bending than it should be for 0.5 ms substeps to be stable. The pickup's peak
  deceleration at 400 Hz is 15 % below that at 3200 Hz for this reason; its crush is within 2.5 %.

## 11. Free parts turn with the implicit midpoint rule
A torn-out axle thrown end over end has 100 times more inertia across than along. An explicit
rotation step that is off by 0.07 mrad per substep turned into 400 rad/s^2 of spin, and one wreck
gained 3.5 % energy in 30 s. The implicit midpoint rule with a Cayley map (Austin, Krishnaprasad and
Wang 1993) keeps momentum and energy exactly. Same wreck: 0.24 %.

## 12. Contacts look ahead
A step of 2.5 ms at 400 km/h is 28 cm. In an impact each part keeps contacts with every surface it
could reach within the step, not only those it already touches. A part pressed flat gets a stiffer
second branch, or single nodes pass through a wall without thickness.

## 13. Wrecks go back to sleep
Structure that has moved with its part for 60 ms joins a rigid cluster again, in its new shape and
with its locked-in stress. Parts jammed against each other wake each other only when they approach
faster than 0.3 m/s or crush each other, because static squeeze is not news. Joints that have been
torn rub, at 5 to 10 % of critical damping for a loose panel.
Sleeping structure wakes when a member on its edge reaches 71 % of its yield load (half of the
squared yield measure). At 35 % twice as much of the car was awake, for the same crush depth within
1 % (4 % for the pickup) in twelve barrier runs from 25 to 100 km/h.
The test that torn-off parts come to rest runs for 20 s instead of 12: one bracket left a 260 km/h
closing-speed crash upward at 23 m/s, flew for 5 s and slid for 4 more. Its speed limit went from
0.6 to 0.05 m/s.

Later the tail of a crash turned out to cost more than the crash itself: the wall lets go after 110 ms, but
parts stayed awake until 650 ms. Three rules had kept them awake for no good reason. Whether a node had yielded
lately was asked in joules per step, so the answer hung on the step rate; it is a power now, 0.4 % of all that the
crash absorbed per second. Any jam faster than 0.3 m/s counted as news, however lightly the parts leaned on each
other; it now takes 9 kN too, as it did between two cars. And parts are looked at every 20 ms at any step rate
instead of every eighth step. What still swings after 200 ms without yielding may join at up to 0.6 m/s (it
was 400 ms), which for a bonnet at 15 Hz is 6 mm. The barrier, pole and roof results stayed where they were, and the first second
of the 56 km/h crash went from 263 crash steps to 207.

## 14. Cars at rest sleep
A car in which nothing has moved faster than 3 mm/s or 0.01 rad/s for a second, with the throttle
closed, is no longer stepped (`rest.cpp`). Loose parts that lie about or lean on something may creep at up to
43 mm/s: friction between crumpled parts needs a little sliding to hold, and Box2D 3 lets bodies sleep at 50 mm/s. Its engine idles on, its tires cool and leak. It wakes
when its controls change, something pushes it, a moving car or host body comes near, or the world
changes. Falling asleep removes the last residue of kinetic energy, which is booked. The tires
remember what they held, so waking up moves a car parked on a slope by less than 0.1 mm.

Three things had kept wrecks awake for good, and all three were missing or wrong physics:
- A member folded to a stub kept its full bending stiffness over a few centimetres. That is stiffer
  than the substep can follow, and it buzzed at the substep frequency with 1 kW made and destroyed.
  Its stiffness is now limited to (omega h)^2 < 1, and the energy taken out is booked.
- Hub bearings and pads had no drag, so a wheel in the air spun forever: now 0.12 % of the brake's
  capacity, 2 to 4 N m on a car.
- Ball joints had no friction, so a wheel hanging from its last arm swung for minutes: now 2 N m per
  joint (workshop manuals specify 1 to 3.5 N m of turning torque).

## 15. CVT ratio control
The ratio now closes in on its target at 8 per second instead of jumping to the full rate. The jump
took so much momentum out of the engine at once that it could spin a front wheel, and whether it did
depended on the timestep: 0-100 km/h differed by 3 % between 400 and 800 Hz, now by 0.7 %.

## 16. What a wreck does after the crash
Forty random crashes were followed for 24 s after the impact and the energy books compared before and
after. Every one that did not balance had a cause in the model, and each cause got its own fix:
- **Bushing moment.** The moment of a rotational bushing acted along the rotation vector. That is the
  slope of its stored energy only near zero, so an axle hanging from one bushing swung for ever. It now
  uses the transposed inverse Jacobian of SO(3) (Chirikjian 2012, section 10.6). A bushing turned by
  more than 1.2 rad has torn.
- **Free turning.** Loose parts use the energy-momentum rule of section 11 from 0.01 rad per step on,
  not from 0.1: a tumbling axle had gained up to 12 % in three seconds.
- **Clusters that came apart.** Rigid clusters are split into the pieces that intact members still
  connect (`splitClusters`). Before, two unconnected pieces could move as one, and joining them to
  another cluster later lost mass.
- **Parts folded into each other.** Contacts between parts of one car keep what was pressed into them
  when the impact solver stops and starts, as contacts between two cars already did.
- **Rows during fast swings.** The impact solver sets the suspension rows up again when an end has moved
  8 mm, counting the half step they look ahead. The implicit solver hands a car over to the impact
  solver while an attached wheel carrier turns by more than 0.06 rad per step against the body.
- **Tire load at large camber.** The deflection was measured in the plane of the wheel but the load
  acted along the ground's normal. The two agree only while the wheel is upright; at 65 degrees of camber
  the tire made 45 W out of nothing. The deflection is now measured along the normal and the load acts
  through the deepest point of the crown, so load and moment are the exact slope of the stored energy
  (test `tire.load_is_the_slope_of_the_stored_energy`).
- **Rolling friction of panels.** Loose panels roll on a 10 mm contact patch, and a loose carrier may
  not gain energy from its contacts in a step.
What remains is loose wheels that roll and topple: within 1.5 % of the energy before the crash.

## 17. Which ground a car looks at
A car gathers the triangles around itself once and reuses them until it leaves the box. Three cases need
more than that. Pieces thrown clear of the car, and everything on ground made of more triangles than fit
the list (512), ask for the ground next to them point by point; wheels then have a list each. A list that
overflows says so (`TriSoup::full`) and is never used as if it were complete. Before, parts of a wreck
fell through fine height fields.

## 18. Warm start of the tire brush
The carcass solve starts from the last step's deflection rates and stops when the residual is below
0.5 N + 2e-4 of the load. Results change in the sixth digit, and it halves the iterations.

## 19. Substeps of 0.5 ms in a crash
The impact solver took 0.25 ms substeps. At 0.5 ms the barrier results stay where they were (sedan crush
0.676 m against 0.674 m at 3200 Hz, peak 42.1 g against 41.8 g) and a crash costs about a quarter less.
The generator softens suspension joints to what the substep can follow (`stiffness()` in frame.cpp): the
sedan's stiffest link is now 10 MN/m instead of 16 MN/m, still far stiffer than its bushings.

## 20. Tires and step size
Three things made driving depend on the step.
- Fresh tread enters half a cell ahead of the first cell of the brush, but was carried in from a whole
  cell ahead. Whenever the tread moved less than a cell per step the tire was up to 12.5 % too stiff.
  Steady forces now agree to four digits between 100 Hz and 3200 Hz
  (test `tire.steady_force_does_not_depend_on_the_step`).
- The driveline is solved before the car, so the tires saw the end of the step for the wheel but the
  start of it for the car. They now see the car at the speed it is about to have (last step's
  acceleration), and the equations of the car carry the difference. This halves the error of a launch.
- Traction control chopped the power once slip was far too high, and whether it did so depended on
  tiny differences. It now regulates slip with a PI controller.
Halving the step from 400 Hz to 800 Hz changes 0-100 km/h by 0.03 %, 100-0 km/h by 0.7 %.

## 21. Stepping a crowd
`Sim::run()` (sim.cpp) finds out which cars could meet during the coming stretch of steps, from their boxes, speeds and
the length of the stretch, and steps every such crowd, or single car, through the whole stretch as one job. The result has to be
bit for bit what one step at a time gives, whatever the stretch and the number of threads
(`sim.steps_in_any_portions_on_any_threads`). Measured on 4 threads, this took the number of cars in a 60 fps frame from 352 to
more than 600: threads meet once per frame instead of once per step, and a car's memory stays in the cache.
The same test found that the bounding box did not move with a car's local origin, so that for one step after such a shift
(every 32 m) a sleeping car could be woken by one far away. The box now shifts as well.

## 22. Measuring parts
The tube, rail and ladder frame of the benchmark ring in their exact first mode, computed with a dense reference solver, and
stand tilted in space. Exactly along an axis, half of the unknowns are pure rounding noise that decays into denormal numbers, which
cost 10 to 20 times more on x86. Neither solver meets that in a car. WebAssembly cannot flush denormals to zero, so turning them off
natively would break the equal state hashes. Newton's iteration in the structure solver also stops once the correction is below 0.5 mm/s:
on short stiff members rounding keeps the residual above its own limit.

## 23. The undamaged car flexes in six modes
Until now an undamaged car was a rigid body with a frame that only existed once it was hit. Now the frame gives way under the
suspension the way the sleeping structure would, as six vibrations solved together with the car (`flex.h`).
- **Which six.** The lowest vibrations of the frame are mostly doors and tailpipes. The model is loaded instead where the suspension and
  the coupling hold on, and the few shapes that make up most of the answers are kept. They cover 78 to 100 % of the steady give at
  the mounts (metrics `flex/*_steady_give_covered_by_the_modes`).
- **Check against real cars.** Nothing was tuned: the generated sedan, hatch, coupe and pickup twist by one degree under 37, 26, 27
  and 28 kN m; published cars take 17 to 40 (reference-data.md, 3.1). The sedan's lowest mode is its engine rocking on the
  mounts at 11.5 Hz, the next two lie at 22 and 25 Hz; a complete Hyundai measured 16.8 and 21.8 Hz (3.2).
- **Handing over.** When a node wakes up, every node takes the shape and speed the modes give it. Momentum is kept to rounding. The rest
  of the frame stays rigid for now, and the part of the vibration energy that a rigid body cannot hold is booked as
  `projection`: 12 of 24 J in the test, against some 100 kJ in a crash.
- **What it uncovered.** The frame was not symmetric: some diagonal sheets ran one way only, and the tow bar hung on one of the two rear
  rails, so the car pulled to one side. Diagonals now come in pairs, the tow bar is a cross tube, and the fifth wheel lies on both rails.
  Rear arms are bolted to the subframe nodes instead of the crumple rail where both are near.
- The body mesh fits the shape the car has when it stands on its wheels, not the shape it would have in space.

## 24. Shock absorbers come first in a crash
The explicit solver limits all dampers on one part so that together they cannot reverse its motion within a substep. It used to scale
all of them alike, so the stiff bushings used up the allowance and the shock absorbers of a wheel lost up to 90 % of their force. A car
hit lightly bounced for ten seconds. Shock absorbers now get their full share before the bushings, and every limit uses the
real inertia in the direction of the force instead of the worst one. The test `flex.both_solvers_ride_alike` runs the same car through both
solvers: the pitch after a bump differs by 0.4 % of the first swing at most, where it was 40 %. The same change to the
limit on tire forces ended a jitter of parked wrecks at half the step rate.

## 25. One simulation, three levels of detail
`sh_vehicle_set_detail` does not swap one car model for another. All levels share the same state and the same equations; a car seen from
farther away leaves out the vibrations of its frame and, while nothing is near it, takes its steps two (standard, 200 Hz) or four
(traffic, 100 Hz) at a time. This is what the implicit solver is good for: driving is stable down to about 50 Hz. Nothing has
to be converted when the level changes, so there is nothing to see: the wheels and the body are drawn within 0.4 mm of where their
speed takes them (`detail.switching_shows_no_jump`), and a crash is always simulated in full. Measured on 16 sedans, one
thread: 4.8, 2.1 and 1.1 ms per car and second. After 4 s of slalom a traffic car is 0.13 m of 85 m off the full one.
A car that has taken a long step is ahead of the world; what is drawn is its state taken back along its velocities.

## 26. Moving wrenches instead of summing them twice
Nearly every row of the suspension ties one wheel carrier to the chassis, and both ends push along the same line. The matrix blocks of the
chassis therefore follow from the carrier's by moving the reference point (`spreadWheels()`), which halves the products per row.

## 27. The generated car can be written out as a vehicle file
Every value the generator works out passes through `Overrides` (overrides.cpp), which reads it from the file's `"overrides"` and can also write it.
So "everything generated can be overridden" needs no list kept by hand: `sh_vehicle_describe()` writes the file back with all of it, by name, and
a test feeds that back in and compares a crash bit by bit for all vehicles (`file.describes_every_vehicle_completely`). The published
schema comes from the same calls (`./dev.sh schema`); the test run fails when it is out of date or a field has no description.
Right-hand parts mirror the left ones unless `"name:right"` says otherwise. Values are in SI units there, not in the friendlier units of the main fields.

## 28. What 10,000 random runs taught
`./dev.sh robust` puts shipped and invented cars into random trouble and checks the energy books at every 20 ms. A crash that merely looks right
hides mistakes that the books show, so each fault was traced to the step and the term that caused it. What came out of it:
- **Stability is a bound, not a guess.** A substep h is stable for a member between nodes a and b if h^2 (kappa_a + kappa_b) stays below a limit, where
  kappa is the largest eigenvalue of M^-1 K, six by six, of everything that holds the node: members, suspension joints, mounts (`pull.h`).
  The bound is applied when a car is built and again in a crash, when members have broken and light bits are left. The limit is
  1.65 rad per substep instead of the 1.79 that damping allows, because contact springs come on top.
- **No tiny members.** A member of a centimetre turns by a right angle when its end moves a centimetre. Generated frames keep 70 mm at least.
- **Contact springs only hold what was pressed into them.** Overlap that appears for other reasons (a member wakes up inside another, a wheel tips
  over into the ground, two surfaces meet at an edge) pushes nobody. The same holds for the ribs of a tire.
- **Contact stiffness uses the exact inertia in the direction of the force.** A solid axle looked 50 times too light with a round-body estimate, and
  its rim went through a wall at 400 km/h.
- **A load acts inside the tread.** On a banked road the load moves across a rounded tread as the wheel leans. The same formula applied to the
  face of a kerb put the load 0.38 m beside a tire 0.2 m wide, which spun the hub up to 240 rad/s.
- **A yielding joint leaves its damper nothing to do.** Spring, damper and yielding in series, with the damper sharing the flow, booked a third too much.
- **Waking from the flex modes** follows the arcs of the nodes to second order (modal warping, Choi and Ko 2005) and then restores the
  length of each member. Without that a frame that had twisted a long way woke with 260 kJ that it never had.

## 29. Brakes belong to hub and wheel
A brake that holds makes one body of wheel and hub. In a driving step it acts on the hub with the brake's stiffness in series with the wheel on its
tire, so that a light hub on stiff arms can be solved with the car. In an impact it is followed through the substeps: hub, wheel speed and the
twist between disc and pad, backward Euler. Holding its torque for the whole step made the rear hubs of a parked car ring at 40 rad/s
after a blow and kept the car from ever going to sleep. Driveshafts wound up against a housing that hangs on a torn bit of frame are softened
until the housing turns at most a quarter of a radian per step against them; the energy in the shaft stays the same.

## 30. No long steps towards a kerb
Cars seen from afar take two or four steps at once while nothing is near (section 25). "Near" now includes anything steep that a wheel can reach
in that time: a bike at 80 km/h was 11 cm inside a kerb before it felt it.

## 31. When a wreck may sleep
What holds a wreck gives way little by little, since friction has no memory of where it stuck. Its cell may therefore creep at up to 3 cm/s and
its bits at 10 cm/s when it goes to sleep, for a second at a stretch. Box2D 3 uses 5 cm/s for whole bodies. An undamaged car needs 3 mm/s.
A wheel that turns freely in the air does not keep a car awake: it keeps turning while the rest sleeps.

## 32. Steering without a rack is a joint, too
A wheel on a solid axle, a fork or a kart's stub axle used to be turned to its angle between two steps. The tread never felt it, and a truck
lying on its front wheel could lift itself by steering, with 17 kJ from nowhere. Now the wheel turns about its pin at a pace that the tire
sees, gives way by 1 degree per kN m, and stays put when the ground resists more than a quarter of a metre times the wheel's load. The moment
about the pin is the driver's steering torque, and its work is on the books. A parked truck that turns its wheels closes them within 0.01%.

## 33. A sleeping frame hands its sag to the modes
When the structure of a standing car goes back to sleep, its members still carry the load. That stress was locked in, and then the vibration
modes bent under the same load again: the frame dropped by another 4 to 7 mm and held twice the energy, which came out at the next blow.
The locked-in stress splits in two. What the bent members do to each other does no work along any shape that fits together (virtual work).
The rest is what holds the load, and it is found by projecting the stress onto the modes. That part becomes their amplitude, and the frame springs back
by as much. The jump is now about 1 mm.

## 34. Twist is measured on a cone
The measure of twist between two section frames is the sine of the angle times (1 + cos of the bend between them) / 2. A member that yielded was
set back to the elastic twist without that factor, and so lost a few percent of it in every substep in which it was bent as well. Nobody
noticed until an engine swung on its mounts for a second. Both versions of the return mapping now divide by it.

## 35. When a contact changes its stiffness
The impact solver softens a contact spring when more contacts come to share a body, and moves its depth so that it holds the same energy. Positions
and velocities are half a substep apart, and the energy that went in belongs to the moment of the velocities. Converting it at the moment of the
positions left a little too much in the spring with every change while a blow came in: 105 kJ in one crash of a truck at 75 km/h. The conversion now looks half a
substep back.

## 36. Ground can be taken away
Hosts that stream levels need `sh_world_remove_mesh`. Cars that stood on it wake up and look around again. The list of triangles near a car now
keeps the ground apart from moving bodies, so that a level with loose crates no longer searches the ground anew in every step.

## 37. No member is softened to nothing
Explicit substeps bound the stiffness at every node, and `Structure::limit()` softens a frame until each pair of neighbours stays below that bound.
It used to soften only the member between two nodes that wanted too much together. If that member contributed little, it went down to nothing while
those that caused the trouble kept their stiffness: every vehicle had a few members with less than a thousandth of their strength, and the kart, light and
stiff, had lost its rear cross tube and one of its rails. Its rear axle steered by half a degree and it pulled to one side with the hands off the
wheel. Now everything at the end that wants more gives way together, and at the other end in proportion. The softest member of any vehicle
keeps more than 1 % of its stiffness. A new kart also has its corners weighed and its front hubs shimmed until both diagonals carry the same.

## 38. Standing height comes from the tire
A vehicle is generated at the height at which its tires carry it. That height used a linear estimate, which put round motorcycle tires and wide kart
tires 6 mm too high and an uncoupled tractor unit too low (it was computed for the full load), so that they hopped when they were placed. It
now solves the same rib springs that the tire model uses.

## 39. Drivers do not hunt between two gears
The automatic change down looked at the engine speed alone. Where two gears are far apart (ratio 1.77 between first and second), a diesel fell below the
limit after every change up, and went back down. It now changes down only if the engine then stays clear of the next change up.

## 40. Slipstream from a wake that carries the drag
Every vehicle leaves a Gaussian wake whose momentum equals its drag (`core/src/wake.cpp`). No number in it was fitted to cars, and it gives 21 % less drag
half a length behind another saloon, where wind tunnel tests of vans found up to 30 %. Wakes are worked out ten times a second at fixed step numbers, so
that crowds of cars can still be stepped apart from each other with the same result to the bit. A tractor's wake leaves its own trailer alone, because the
drag of a trailer is given for the place behind a tractor.

## 41. How the baseline was kept honest
The node-beam car is generated from the same file as the engine's car and has the same mass, size, weight distribution and wheels. It uses the same compiler
flags, the same SIMD layer, blocks of four beams in structure-of-arrays form, and nodes renumbered so that neighbours are close in memory.
What it leaves out (tire pressure, drivetrain, driver aids, air, self-collision, skin) makes it cheaper, not dearer. A `light` variant with half the wheel nodes shows how much
depends on that choice. Both are measured by one script that takes turns between them, and the middle one of nine rounds
counts. It used to be the fastest. But the clock of a shared machine jumps between two levels that lie 20 to 25 % apart, and the fastest rounds of the two solvers could come from different levels.

## 42. What "at equal error" compares
For parts there is an exact answer: each solver uses its cheapest setting that comes within the tolerance. For whole cars there is none, so each solver is
compared with itself at an eighth of its step. The engine's rate for the comparison is the lowest rate at which each of its errors is no larger than the
baseline's at 2000 Hz. The scorecard also gives the ratio at the 400 Hz that the engine uses by default, which is lower, because there
the engine is more accurate than it has to be.

Crashes are compared by crush, peak deceleration (channel class 60) and change of speed, the measures of a crash laboratory, and as means over seven
speeds between 44 and 68 km/h. One speed says little: how the last joints fold changes with tiny differences and moves the speed at
which the car comes off the wall by up to 0.8 m/s, at any step.

## 43. A coupling is solved exactly, apart from the vehicles
A coupling is far stiffer than anything in either vehicle. Putting tractor and trailer into one system would double its size for one point of contact. Each
vehicle solves its own system and also gives its answer to a unit force at the coupling; a small system for the coupling then has the exact solution of both
together (Schur complement). In an impact the coupling is one more spring in every substep.

## 44. The rider is a regulator, not a force
A motorcycle could be held upright by an invisible torque. It would not countersteer then, would not fall when the front wheel slides, and could not
be thrown off its line by a gust. The rider steers by a linear-quadratic regulator on Sharp's model, with gains per speed, and does nothing but steer and lean. The
price: in a full stop from high speed the front wheel must not lock, so ABS and traction control lower their limits with the lean.

## 45. Vehicles by size
What nobody enters is derived from what they do. Brake heat capacity grows with mass and falls a little per kilogram for heavy vehicles, so a truck fades later than a
car, as real ones do. The inertia of an engine follows from its idle speed (an engine must not stall between two of its own power strokes), wall thickness from mass to the power 0.6.
Rails of trucks are open channels, which fold at about half the force of a box of the same wall; as boxes they stopped a 7.5 t truck with 90 g. Torque follows from power
when it is not given and the other way round, and a file whose engine cannot reach its power with its torque is an error that says what to change. It used to be
capped without a word, and cars were three times slower than their file said.

## 46. Threads live outside the core
The core only takes a function that runs jobs. Unreal passes `ParallelFor`, Godot its worker pool. For the browser and Unity there is a small pool in
`core/extra/threads.cpp`. It spins for a few microseconds between two rounds instead of sleeping, because a step takes less time than waking a thread. The browser loads the
threaded build only on pages that are cross-origin isolated.

## 47. Each engine gets its own axes at the border
The core is x forward, y left, z up. The adapters map positions and turn triangles round where the mapping mirrors the world. They exist once per engine, in one
file, and each adapter's check drives a car and looks at it in the host's axes. Arrays, not callbacks, cross the border: the host writes
its moving bodies and reads poses and meshes from arrays.

## 48. Checks where the engine is missing
Unreal and Unity could not be installed here. Their adapters are compiled against small stand-ins of the engine's own headers, written from the public
documentation, and Unity's also against the reference assemblies that Unity publishes on NuGet (`UnityEngine.Modules` 2021.3). That finds typing mistakes, wrong signatures as documented, and errors in the logic
that runs outside the engine. It does not prove that they build in the engine, and every page about them says so. The Godot extension runs in a real Godot built from source.

## 49. Soft ground is a bed of cells that stay pressed
First version: sinkage from a formula per wheel, with a rolling resistance added for it. It kept no ruts, and a second wheel in the same track met fresh soil. Now the
ground is a store of cells of 1/16 m that know how far they were pressed. A rib of the tire looks along 16 rays of its arc for soil in its way, and the soil in front of the axle pushes
back by itself. Consequences:
- Rolling resistance, multi-pass effect and the hold of a rut's walls come out of one model. Sinkage, resistance and thrust are within 2 to 17 % of Wong's formulas for a rigid wheel.
- The shear curve `1 - exp(-j/K)` is a straight line that ends at 1.5 K, so that the implicit step has a linear spring to work with.
- Heaping (at most 15 cm) and digging (at most 80 cm) are estimates; no source gives them for a car's wheel. Soft surfaces have a depth, because a car that spins its wheels in a real mud
  pit ends on firm ground, not below its axles.
- Where soft and hard ground lie level, soft wins. A mud field that is drawn into a road would otherwise never be felt.
- Marks are laid down by the world, after all cars have moved, on one thread and in the order of the cars. That keeps the result free of the number of threads. The store has a fixed size; when it is
  full the oldest marks go. It is part of the snapshot.
- It costs: 17 to 22 ms per simulated second in mud, against 5 on asphalt.
- The interface moved to version 4: surfaces got a depth, worlds a size for the store of ruts.

## 50. All power that slips heats the tread
The heat of a tire used to come from a share of the slip power, and wear from sliding distance. Now all power that is lost to slip goes into the tread's surface (from where it passes on to
the carcass and the road), and the volume of rubber worn off is that energy times 6 x 10^-12 m^3/J, a value measured on asphalt by Persson and others
(arXiv:2411.07332). That wear grows faster above 100 C is an estimate.

## 51. Metal gets stronger, folds and springs back
The first frames were perfectly plastic. Their hinges ran away: once one had yielded, it took all further bending. Now:
- **Hardening** of 25 %, half of it after 0.02 rad or 4 % of stretch, which is what the yield and tensile strengths of car body steels (EN 10346) leave. It is isotropic: one number per hinge.
- **Bending of boxes** falls to about half after a few degrees (Kecman 1983), against the hardening.
- **Springback**: a folded member gives back part of the last bit of travel. The form is derived from the elastic energy in the folds; its size is three times that, fitted once to the
  rebound of the cars in the NCAP tests, for all cars together.
- **Pillars and roof rails** are built bowed by a few millimetres and made of 500 MPa steel. Straight ones carried a roof load until they buckled all at once. The roof test follows FMVSS 216a. Our cars
  hold 6.2 to 6.9 times their weight; the IIHS measured 3.9 to 6.4 in recent cars, so ours are at the strong end.
- **Hinges, latches and mounts** stretch before they tear, and sheets of metal between the members can fold.

## 52. Contacts remember from which side they came
A plate of 3 cm is thinner than the distance a node may be pressed into a wall. A node in the middle of it could be pushed out on the far side. Every contact therefore keeps the direction it
began with until it ends. Skin points carry a depth of sheet metal behind them for the same reason.

## 53. Members meet edges
Skin and nodes only feel surfaces. A pole of 12 cm slipped in between them, and the car drove on. Three ways were considered: more skin points (four times as many for a pole of 5 cm, paid for in every crash),
casting the obstacle's edges against the skin's triangles, and testing the frame's members against the obstacle's edges. The last one is cheap, since only few edges lie around a car, and it puts the force where a
real car takes it, on rails, sills and pillars. Together with points against faces it covers both ways in which bars and polyhedra meet (Gregorius, GDC 2013).
It is left out where more than 512 triangles lie around the car: ground that fine has no narrow obstacles that the points would miss.

## 54. The power unit is as wide as a real one
With the engine as one ball in the middle, a pole beside it pushed it aside and came on to the seats (1.4 to 1.8 m deep at 50 km/h). An engine with its gearbox or its exhaust and alternator is 0.6 m wide or more. It is two
lumps side by side now, and a third behind them for a gearbox in the tunnel. It touches the members around it, not only their ends, and meets radiator and bulkhead as an upright wall does, not as a ball that slips over them. How
far it stands from the bulkhead (6 to 10 cm) and at which force sheet metal between them folds (80 kN) are estimates.
A flat contact has to push at the centres of the two parts and to give the turning moment to the body that carries the direction. Pushing at a common point, as with balls, pumped energy into parts that spin; one of 50 random
runs caught it.
The result was compared with tests of the US road administration on rigid poles (VALIDATION.md, Crash). The nose still gave way 15 to 30 % further than there; sections 59 and 61 closed most of that, and the pickup is now a little too stiff.

## 55. What a motorcycle showed
The bike weaved in every corner above 60 km/h. Its steering head was held by 10 kN m/rad; frames of sports bikes reach 85 to 100, because the engine is part of them (Sharp, Evangelou and Limebeer 2004). With that value the weave
was gone, without any damping being added. The rider holds on firmly and leans with the machine; an upper body that moves on its own would damp the weave further and is left out.

## 56. Motion ratios are computed
Springs, dampers and anti-roll bars were matched to the wheel with a guessed ratio per kind of suspension. The generator now takes the links, bushes and struts of the finished corner as springs, gives the hub a
small push and reads how far the damper moves, so a ride frequency in a vehicle file is the one the car has (`suspension.rides_at_the_frequency_it_is_given`).

## 57. Couplings tear at their strength
A coupling that was solved exactly could carry any force for one step before it was found to be broken. A truck stopped by its trailer felt a blow of several times what a kingpin holds. The force is now capped at the strength
while it tears. It can be uncoupled from either vehicle.

## 58. Snapshots continue at any moment
A snapshot taken in the middle of a crash continued a little differently, because a few numbers that a step leaves for the next (depths of contacts between a car's own parts, the long steps of distant cars) were not in it. They are
now, and a test restores at every stage of a crash and compares hashes.

## 59. What 10,000 random runs found

The 600 runs that go with every change had no fault left; 10,000 had seven. Each was a mistake in the engine, and the seeds are a test of their own now
(`robust.runs_that_once_failed`).

- **Pushes on the middle of a member** (five of the seven). The force was shared by the two end nodes in proportion, each with its own arm to the point of
  contact. The sum of forces and moments was right, but each end also got half of a large pair of opposite moments, which bent the member and did work that the depth
  of the contact knew nothing of: up to 12 kJ came out of contact springs in one crash. Now both ends get the load at the same offset from their centres. The sum is
  the same, and only what changes the depth does work. The same was wrong between two cars and against edges of the world, and is right there too.
- With that a cross member no longer folds in its middle, where it has no node. The one that matters, between the front rails, carries the radiator in real cars
  and does so here now: a pole folds it at the radiator. The hatch's three pole tests gave 0.46 to 0.64 m before and 0.50 to 0.63 m after, measured 0.52 to 0.62 m.
  Cars sprang back less, because some of the rebound had been that false energy; the factor on the springback of folds (section 51) went from 3 to 4.5 and the four cars are
  back within the NCAP tests.
- **A CVT taken out of drive at speed** used its shortest ratio on the way out, and at 230 km/h locked the rear axle and tore it off. It lets go at the ratio that
  its belt has. Reverse also stays out now until the car has all but stopped, whatever the box: it has no synchroniser, and control units refuse.
- **A bus on its roof** sank into the road. It had folded in the middle, and the box in which a car looks for the ground was that of the bus from the factory. It
  follows the skin and the wheels as they are now, and so does the box by which cars find each other.
- **A second run of 10,000** on that core had one fault left: a buggy dropped on one front wheel, 2.1 % too much energy. The rack of the steering stands on the
  column, which is a spring, and 47 kN from the tie rods pushed it 5 cm away from where the driver held it. The rods' lever arms were taken with the rack where the
  driver wanted it, so a rod that swung round did work that its spring did not lose: up to 100 J in a step. They are taken now with the rack where it is. The
  drawing of a loaded rack also had it move the wrong way.

## 60. Tracked vehicles

- **A belt is not simulated shoe by shoe.** All wheels of a side turn as one, with the inertia of the belt, and drive and brakes act on that one speed. Each wheel presses its part of
  the belt on the ground through the tire model of the wheeled vehicles: a shoe that drags sideways or lengthwise is a brush, which is the shear theory of
  Wong and Chiang (Proc. IMechE Part D 215, 2001, 343-355). That gives turning resistance, slip and pivot turns without a formula of their own. A few hundred rigid links with joints would cost more than the
  rest of the vehicle, for detail that nobody sees at a distance of two metres.
- **The belt between the wheels carries too.** It lies on the ground as a larger arc around each road wheel, so a carrier does not drop into a trench that is shorter than itself, and it runs up from the last
  road wheel to the sprocket as a ramp, so it climbs a wall of 0.61 m. What presses on the belt between two wheels loads both of them by the rule of levers. Putting the whole load on the nearer wheel looked
  harmless and was the main cause of energy faults in violent random runs: 13 % of them had one, now none in 1000.
- **Steering is hydrostatic.** A unit between engine and sprockets adds speed to one side and takes it from the other, so the inner track gives its power back to the outer one. On the spot the tracks run against each
  other. The unit still couples both sides when a track is off.
- **Shoes are for the eye.** `sh_vehicle_get_shoes()` lays them along the loop from the positions of the hubs and the turn of the sprocket. The engine lets go of a track that comes off; the playground lets it
  fall as a chain of its own, which touches nothing.
- The carrier has the published measures and performance of the most common vehicle of its kind; `docs/VALIDATION.md` lists what is compared.

## 61. Pressed metal does not hand the blow back

A contact has to pass its force through a node of a few kilograms, and the explicit steps of the crash solver only allow such a node a spring of limited stiffness. In a car the metal behind it folds long before that
matters. The tracked carrier has a hull of thick plate: at 40 km/h its two front corners stored 480 kJ in these springs, sank in by 13 cm and threw it back with 74 % of its speed. The truck came back
with 65 % at 25 km/h.

Steel or aluminium pressed that hard yields under the surface. Contacts now follow the hysteretic spring of [Walton and Braun](https://doi.org/10.1122/1.549893): the load falls ten times as fast on the way out as it
rose on the way in, and the difference is booked as plastic work. The rule stops at three times the weight of the car on a node, and three quarters of the weight on a point of a panel, so that nothing at rest creeps into the ground. Means over seven speeds
around each value, before and after:

| | 25 km/h | 40 km/h | 56 km/h |
|---|---|---|---|
| tracked carrier | 0.57 → 0.29 | 0.74 → 0.39 | 0.39 → 0.28 |
| truck | 0.65 → 0.30 | 0.41 → 0.24 | 0.25 → 0.16 |
| kart | 0.41 → 0.19 | 0.19 → 0.08 | 0.17 → 0.05 |
| sedan | 0.31 → 0.31 | 0.22 → 0.21 | 0.10 → 0.12 |

Crush and peak deceleration of the four cars moved by less than their scatter, and the energy books of the slow crashes close two to five times better, because less energy passes through the springs.

## 62. Why a crash is not five times cheaper

Profiled on the saloon at 56 km/h into a wall, 400 Hz (instruction counts and times agree):

- **A substep costs as much as a step of the baseline.** With 40 nodes and 75 members awake it takes about 10 us; the baseline moves 458 nodes and 2494 beams in about 10 us. A member here takes about twelve times the instructions of a beam: 12 degrees
  of freedom, bending and torsion, a yield surface at both ends, folds, limits of fracture. That buys right answers from few members, but members are only half of the substep. The rest is moving the bodies, suspension, tires, contacts, and the
  energy books.
- **Both take 2000 of them a second** while metal folds, because a node of 10 kg on a steel rail is what it is in either method.
- **Each step adds its own share**, about 45 us at the height of the crash: looking for ground and walls, moving the skin, loading and storing the members. At 200 Hz this halves, which is why 200 Hz is so much cheaper.
- **The savings come before and after.** Metal folds for 0.3 s and swings out for another 0.3 s; then the wreck goes back to being one body, and costs a third of the baseline.

Even a crash that cost nothing beyond driving would only be 4 to 5 times cheaper at 400 Hz. Tried: joints that are soft enough for substeps of 1 ms. The metal
springs back more, so the wreck swings for longer, and the whole crash costs the same (16.9 ms against 16.2 ms at 400 Hz, 9.9 ms against 10.4 ms at 200 Hz), with 9 % more crush. What could still be had is moving the bodies in SIMD, a few
percent. A solver that takes one long implicit step instead was tried in the bake-off and in section 9: folding changes the stiffness so
abruptly that its iterations cost more than the substeps do.

## 63. The driving benchmark starts at the edge of grip
The scenario of `shunt_bench drive` opens with full throttle. When the boost arrives at about 40 km/h, the front tires of the saloon sit at the edge of their grip. At 200, 400, 800 and 1600 Hz they
hold; at 1200, 2400, 3200 and 6400 Hz one of them lets go, and the traction control takes the throttle back for 0.7 s. That changes the speed at 6.5 s from 24.55 to 24.04 m/s and is the whole
"error" of 2 % that the scorecard shows for 400 Hz. It is a tipping point of the car and not a drift of the solver: without it, at 65 % throttle, the results settle with the step.

| 65 % throttle | speed at 6.5 s | distance | braking distance | yaw swing |
|---|---|---|---|---|
| engine 100 Hz against 3200 Hz | 1.8 % | 2.9 % | 1.9 % | 1.0 % |
| engine 200 Hz | 0.6 % | 1.1 % | 0.8 % | 0.4 % |
| engine 400 Hz | 0.2 % | 0.4 % | 0.4 % | 0.1 % |
| baseline 2000 Hz against 16000 Hz | 1.1 % | 2.4 % | 0.5 % | 36 % |

The scenario stays as it is. It is the better one for the baseline, whose wheels of nodes and beams follow a gentle slalom badly at 2000 Hz, and both solvers stay within 3 % of their finer runs except for
that swing (22 % at full throttle). "200 Hz is as exact as the baseline" is a close call: by the largest of the four errors the engine is far ahead either way, but the benchmark asks for each of the
four on its own. That holds in the scenario as it is (0.3 to 0.7 % against 0.7 to 0.9 %) and fails at 65 % throttle on the braking distance alone (0.8 % against 0.5 %).

## 64. A frame that wakes up takes its strain from the modes
One of 10,000 random runs lost 3.4 % of its energy in a single step: a short hatchback of 2.8 t with 1969 Nm, bent by a crash. While a frame rests it flexes in a few modes; when it wakes up, the nodes go to where the modes say, along
arcs and with a few sweeps that keep the lengths of the members (section 28, `flexFold()`). Those lengths were right, but a member of 21 cm took the last half millimetre across for a shear of 120 kN and held 37 kJ, which the next
step could not make sense of. Each member now has its shape without stress set to where it carries what it carried before plus what the modes put into it (`beamFlow()`, the routine that also makes it yield). The
error of that run fell from 32.8 kJ to 83 J, and random runs are now held to 2 % both ways, as the brief asks, instead of +2 % and -5 %.

## 65. Touch controls that are distances, and sharpness that is measured

The playground runs on phones. The choices behind that:

- **Steering is a track, not two buttons.** The knob is where the thumb is, and the middle of the track always means straight on. A first version moved the zero along
  when the thumb slid past the end of the track, so that turning back worked at once. With that, a thumb that came back to the middle steered hard to the other side.
- **Pedals read how high the thumb is.** Three fifths of the way up is all of it. They count as a gamepad for the core, which shapes the steering the same way, but take as
  long to press as the core gives to a key, because a thumb lands at once and a foot does not.
- **Resolution is measured, not guessed** (`playground/src/gfx/pace.ts`). A phone starts sharp, up to two pixels for each CSS pixel. When frames come late it tries 0.7 times as
  many in each direction. If that does not make them come faster, the pixels were not the reason, and it goes back. `playground/test/pace.mjs` runs it against made-up devices.
- **In the side-by-side view the pads step aside.** Both cars roll in by themselves, and on a phone the table with the costs needs that room.

## 66. Steel tears at the angle it is known for

The first person to play the demo said that crashes looked "weird and broken". One reason was in the physics: every member thicker than 1 mm tore once its hinge had turned by 1.6 rad (92 degrees), whatever steel it
was made of. The soft steels of a crumple zone do not do that; they fold flat. A car that rolled backwards into the wall at 50 km/h
lost its tail, and the sheets that hung on torn rails were pulled into strips.

The angle now follows from the yield strength: 180 degrees up to 400 MPa, falling in a straight line to 70 degrees at 900 MPa. The line goes through bending angles to VDA 238-100 at 1.5 mm from a maker's data sheet
([thyssenkrupp, MBW](https://www.thyssenkrupp-steel.com/media/content_1/publikationen/produktinformationen/mbw/thyssenkrupp_mbw_produktinformation_steel_de.pdf), May 2025): 400 and 450 MPa without a crack at 130
degrees, where the test ends; 900 MPa 70 degrees; 1000 MPa 50 to 60. What a soft steel does beyond 130 degrees is an assumption. All crash tests pass with the limits they had.

## 67. A skin that folds instead of stretching

The other reason was in the picture. The drawn body followed the nodes of the structure like a rubber sheet: squeezed panels just became shorter, corners were pulled into spikes, and what hung on two parted nodes was
stretched between them. `fit.cpp` now treats it as sheet metal, which keeps its length:

- **It folds.** From how much a sheet has become shorter in each direction follows how high its creases stand (Pythagoras on one flank). Where they run is part of the sheet, so a replay shows the same wreck.
- **It stays in one piece** until an edge is far longer than built. A sheet whose nodes part goes with the larger share of them. Bonnet and boot are plates between their nodes.
- **It does not go through a tire.** It is moved out through the tread or past the shoulder, in a way that fades in. A first version took the nearest side, and panels jumped by up to 40 cm from one frame to the next.
- **It knows how it has suffered.** `wear`, 0 to 1 for each vertex, is there for hosts that want to scratch the paint. The playground uses it for scuffs, chips and bare metal.

A mesh fine enough to show creases (6.5 cm between vertices) has 1.6 to 1.7 times as many of them for a car, and folding is work. So only the sheets that have moved are done again: by 0.8 mm for a node, 2.5 mm for a tire.
`damage.mesh_shows_only_what_moved` holds that against doing all of them (4 mm apart at most in its two crashes). In WebAssembly on the Xeon at 2.3 GHz, bending the coupe takes 2.6 ms in most frames of a crash (1.7 ms before) and
nothing once it rests. Where that takes longer than 5 ms, as on a processor slowed down four times, the playground bends the mesh in every other frame.

Neighbouring parts of the generated body have their corners in the same places where they meet. Where they did not (roof and rails, boot lid and tail), corners that happened to be within a centimetre
shared their shading and the others did not, which drew a row of dark teeth along the edge.

Also tried: rounding the refined mesh between its corners (scalloped highlights on cars without damage), and tearing at twice the length (long drips of metal hung from the roof).
