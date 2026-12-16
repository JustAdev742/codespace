# Player: controller, body, animation and camera

Code: `src/client/gameplay/player/` (controller, body, camera, remote players) and
`src/client/gameplay/character/` (models, skeleton retarget, procedural animator).

## How a step runs

| Stage | File | What it does |
|---|---|---|
| Controls | `player.ts` | Reads the stick or WASD relative to the camera's view. Jump and crouch presses count once per rendered frame. |
| Movement model | `movement.ts` | Turns intent into speed, travel direction, facing, jumps, crouch and swimming. Pure functions with no physics, unit-tested on their own. |
| Body | `body.ts` | A kinematic cylinder (radius 0.3 m, height 1.8 m) moved by Rapier's character controller. |
| Motor | `motor.ts` | The movement model and the body stepped together. Both the player and the physics tests use it. |
| Avatar | `avatar.ts` | The Meshy model, posed by the procedural animator (`character/animator.ts`) at the interpolated position. |
| Camera | `camera.ts` | Third-person orbit camera with collision. |

The fixed step runs at 60 Hz before physics. Rendered frames interpolate between the last two
fixed positions, so motion is smooth at any frame rate.

## Movement feel

| | Value |
|---|---|
| Walk / run / sprint | 1.6 / 4.2 / 7.0 m/s (a light stick push walks, a full push runs) |
| Crouch / crouch sprint | 1.3 / 2.2 m/s |
| Swim / swim sprint | 1.4 / 2.4 m/s |
| Reach full speed / stop | about 0.5 s / 0.3 s |
| Jump | 0.8 m apex. Coyote time 0.12 s, input buffer 0.14 s. |
| Steps climbed without a jump | up to 0.36 m (kerbs, stairs). A 0.5 m crate needs a jump; a 1 m crate cannot be jumped onto. |
| Slopes | Walkable up to 48°. Steeper slopes slide. |

All top speeds stay under the online server's on-foot limits, so its movement validator never
corrects an honest player.

Other behaviours:

- **Turning.** Turns are quick at low speed and arc wider at a sprint. Reversing at speed skids to a stop first.
- **Walls.** Running into a wall head-on stops the body. A glancing wall is slid along.

## Why the body is a cylinder, and moves in two passes

The first version used a capsule and one combined move per step. It stopped on the first stair
at walking pace. A headless Rapier study (stairs of 0.18 × 0.30 m, a 0.15 m kerb, a 0.5 m crate,
20° and 55° ramps, speeds from 0.3 to 7 m/s) found two causes:

1. **A capsule's round bottom perches on step edges.** A slow step-up then rides up the edge
   instead of stepping, so the body stops. A flat bottom lands on the step's top face.
2. **Rapier only steps up on a level move.** The small downward push that keeps the feet on
   slopes pointed slow moves into the floor first, so the step was never tried.

So a grounded move is now split into two passes:

1. **Level.** Slides along walls and steps up kerbs and stairs. On the rare move where Rapier
   refuses a step it should take, `body.ts` takes the step itself: rise, move forward at least
   4 cm, land on a walkable top.
2. **Down.** Moves down to the ground within 0.32 m, which follows slopes and stairs down. With no
   ground in reach, the body starts to fall.

In the air the body makes one combined move, with stepping off. Otherwise Rapier steps in mid-air
too and pops a jump onto ledges up to 1.16 m high. Getting onto a ledge will be a climb move with
its own animation.

A flat bottom rests on its uphill rim on a slope, about 0.1 m above the slope at the centre on
20°. On screen the feet therefore stand on the ground under the body's centre, found with a ray.

Measured results, in `motor.test.ts`, which runs against real Rapier:

- **Stairs.** The body climbs all ten steps at 0.58, 1.6, 4.2 and 7 m/s, never leaves the ground,
  and loses at most 20 % of its speed.
- **Stairs down at a run.** The body stays on its feet the whole way.
- **Other fixtures.** The tests also cover the kerb, both crates, both ramps, the wall stop and
  slide, the jump, a 1.8 m ledge drop, and wading into the pool and out again.

## Hands

The Meshy skeletons stop at the wrist: the fingers are in the mesh but nothing can bend them.
`character/hands.ts` fixes that when a model loads.

1. **It measures each hand from its own vertices.** The longest axis of the hand runs along the
   fingers and the shortest through the palm. Cutting the mesh across the fingers and counting
   the separate pieces finds where the fingers join the palm and which piece is the thumb; the
   thumb's side then says which way the palm faces. The result (`rig.hands`) does not depend on
   the pose the model was built in. Five of the six characters stand with arms straight out and
   palms down, one with arms lowered and palms in; all twelve hands measure correctly.
2. **It adds joints.** Three across the four fingers (knuckles and the two finger joints) and
   one at the base of the thumb, with the hand's skin weights shared out between them.
3. **One number closes a hand** (`Pose.curl`: 0 flat as modelled, 1 a fist). The animator sets
   it: about 0.24 hanging at rest, more when running, flat when swimming, 0.86 on a grip, 1 for
   a punch.

The hold pose uses the same measurements to place a hand on a weapon ([combat](COMBAT.md)).

`/lab/character.html?model=protag-f&bind&cam=hand&view=palm&curl=1` (dev server) shows one hand
close up at any curl: `hand=L|R`, `view=iso|back|palm|thumb|little|tip` in the hand's own
frame, or `view=right|left|front|rear|above` from the character's side.

## Camera

- **Orbit and framing.** The camera orbits with the mouse or right stick (pitch −72° to +43°). It
  looks over the right shoulder, pulls back as speed rises, and widens the view 5° at a sprint.
- **Collision.** A 0.22 m sphere is swept from the pivot. The camera moves in at once when blocked
  and eases back out.
- **Gamepad and touch.** The camera drifts back behind a moving player when the view is left
  alone (with a mouse the view is always in hand, so it stays put).
- **Upright screens.** On a narrow view (a phone or tablet held upright) the field of view is
  widened so at least 58° shows across (`fovForAspect`, `core/device.ts`).
- **Swimming.** The camera looks at the head and stays 0.3 m above the water. There is no
  underwater view yet.
- **Overrides.** It steps aside for any `camera:override` owner, such as photo mode or cutscenes.

## Controls (on foot)

| Action | Keyboard and mouse | Gamepad (standard mapping) |
|---|---|---|
| Move | W A S D / arrows | Left stick |
| Look | Mouse | Right stick |
| Sprint | Left Shift (hold) | A (hold) |
| Walk | Left Alt (hold) | Light stick push |
| Jump | Space | X |
| Crouch (toggle) | Left Ctrl or C | Left stick click |

On a touch screen: a stick under the left thumb (push past the ring to run), drag to look, and
buttons for jump and crouch. All devices are listed in [controls](CONTROLS.md).

F / Y gets in a car: see [vehicles](VEHICLES.md) for driving. Aiming, firing, reloading,
punching and switching weapons are in [combat](COMBAT.md). Two more bindings are defined in
`core/input.ts` but not used yet: interact E / Y and cover V / RB.

## Testing it

```bash
npx vitest run src/client/gameplay/player       # movement model + motor against real Rapier
npx playwright test tests/e2e/player.spec.ts     # the running game: walk, stairs, jump, swim
```

`?world=range` boots the **test range** instead of the island: a development level whose
fixtures (stairs, kerb, crates, ramps, a pool, a car park, a firing range) exercise all of the
above. Its layout is in `src/client/gameplay/testRangeLayout.ts`. It is not part of Isla
Santos; the e2e tests for the player, vehicles and combat run on it because it loads in seconds
and never changes with the map.

Debug commands, from the console or tests through `window.__ISLA__.call(...)`:

| Command | What it does |
|---|---|
| `player` | Returns the snapshot plus grounded and settling. |
| `teleport(x, y, z, heading?)` | Moves the player to a point. (The free-fly camera's own move is `flyTo`: see [world generation](WORLD_GENERATION.md).) |
| `respawn(x, z, heading?)` | Drops the player onto the ground at x, z. |
| `playerIntent(x, z, sprint, frames, jump?, crouch?)` | Scripts movement in world space. |
| `camera` | Returns the camera's position, pivot, yaw, pitch and distance. |
| `advance(frames, dt)` | Runs fixed steps now. |

## Known limits

- **No climb, vault or ledge grab yet.** Ledges above a jump need them.
- **No underwater view or diving.** Swimming stays at the surface.
- **Crouching does not shrink the body.** Crouching under low obstacles does not work yet.
- **No ragdoll or cover yet.** Going down is a posed fall ([combat](COMBAT.md)).
- **The four fingers close together.** They share three joints, so fingers modelled spread
  apart stay spread, and one finger cannot move alone (no trigger finger, no pointing). The
  thumb is one rigid piece that lies on the side of a fist instead of wrapping under it.
- **No moving platforms.** Standing on a moving vehicle does not carry the player.
- **Remote players are extrapolated from snapshots** (up to 0.25 s) and eased into place. They
  have no lag compensation.
