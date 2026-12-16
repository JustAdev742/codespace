/**
 * The character's physical body: a kinematic cylinder moved by Rapier's character
 * controller, which slides along walls, climbs kerbs and stairs, follows slopes and stairs on
 * the way down and pushes loose objects.
 *
 * Why a cylinder and two passes (measured with the test range's stairs, kerb and ramps):
 * - A capsule's round bottom perches on step edges. At walking pace Rapier's step-up then
 *   rides the edge instead of stepping, and the body stops at the first stair. The flat
 *   bottom of a cylinder lands on the step's top face, so stairs climb at any speed.
 * - Rapier only steps up on a level move. A grounded move is therefore split: a level move
 *   first (walls, steps), then a move down to the ground below (slopes, stairs down). With no
 *   ground within reach the body starts to fall.
 * The flat bottom stands slightly above a slope on its uphill rim (0.1 m on 20°): the avatar's
 * feet are placed on the ground under the centre, not on the cylinder (see groundUnder).
 *
 * Positions here are the FEET (bottom of the body), the convention every gameplay system and
 * the network snapshot use.
 */
import type { Vec3Like } from '../../core/contracts';
import { ALL_LAYERS, interactionGroups, Layer, RAPIER, type PhysicsWorld } from '../../physics/physics';

export const BODY = {
  radius: 0.3,
  height: 1.8,
  /** Gap Rapier keeps between the body and the world. */
  skin: 0.02,
  /** Kerbs and stairs up to this height are climbed without jumping (a 0.5 m crate needs a jump). */
  stepHeight: 0.36,
  /** Drops up to this height are followed on foot instead of becoming a fall. */
  snapDown: 0.32,
  maxClimbDeg: 48,
  minSlideDeg: 52,
} as const;

const DEG = Math.PI / 180;
const COS_CLIMB = Math.cos(BODY.maxClimbDeg * DEG);
const FLAGS = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const UP = { x: 0, y: 1, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
/** Shortest move onto a step: enough for the flat bottom to rest on the step's top face. */
const STEP_REACH = 0.04;
/** Free depth a step's top needs for Rapier to step onto it (m). */
const STEP_MIN_WIDTH = 0.15;


/** What the body collides with: the world, vehicles and debris (not triggers, not other characters). */
export const BODY_FILTER = interactionGroups(Layer.Character, Layer.Static | Layer.Terrain | Layer.Vehicle | Layer.Debris);

export class CharacterBody {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly kcc: RAPIER.KinematicCharacterController;
  /** Feet position after the last move (the physics step applies it). */
  readonly feet = { x: 0, y: 0, z: 0 };
  /** Movement the controller allowed on the last move. */
  readonly moved = { x: 0, y: 0, z: 0 };
  grounded = false;
  readonly #half = BODY.height / 2;
  readonly #at = { x: 0, y: 0, z: 0 };
  readonly #probe = { x: 0, y: 0, z: 0 };
  readonly #dir = { x: 0, y: 0, z: 0 };
  readonly #shape = new RAPIER.Cylinder(BODY.height / 2, BODY.radius);

  constructor(
    readonly physics: PhysicsWorld,
    feet: Vec3Like,
  ) {
    const w = physics.world;
    this.body = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(feet.x, feet.y + this.#half, feet.z));
    const desc = RAPIER.ColliderDesc.cylinder(this.#half, BODY.radius)
      // Everything but vehicles: a car must not be stopped dead by this kinematic capsule. The
      // controller's own queries (BODY_FILTER) do see cars, so the player walks round them.
      .setCollisionGroups(interactionGroups(Layer.Character, ALL_LAYERS & ~Layer.Vehicle))
      .setFriction(0);
    this.collider = w.createCollider(desc, this.body);
    const k = w.createCharacterController(BODY.skin);
    k.setUp({ x: 0, y: 1, z: 0 });
    k.enableAutostep(BODY.stepHeight, STEP_MIN_WIDTH, false);
    // Snapping is done here, after the level move (see move()).
    k.disableSnapToGround();
    k.setMaxSlopeClimbAngle(BODY.maxClimbDeg * DEG);
    k.setMinSlopeSlideAngle(BODY.minSlideDeg * DEG);
    k.setSlideEnabled(true);
    k.setApplyImpulsesToDynamicBodies(true);
    k.setCharacterMass(80);
    this.kcc = k;
    this.feet.x = feet.x;
    this.feet.y = feet.y;
    this.feet.z = feet.z;
  }

  /**
   * Try to move by (dx, dy, dz); the next physics step applies what the world allows.
   * `follow` keeps a grounded body on the ground (walking); off for swimming.
   */
  move(dx: number, dy: number, dz: number, follow = true): void {
    const k = this.kcc, col = this.collider;
    const t = this.body.translation();
    let mx: number, my: number, mz: number;
    let grounded: boolean;
    if (this.grounded && follow && dy <= 0) {
      // 1. Level: slide along walls, step up kerbs and stairs.
      k.computeColliderMovement(col, { x: dx, y: 0, z: dz }, FLAGS, BODY_FILTER);
      const h = k.computedMovement();
      mx = h.x;
      my = h.y;
      mz = h.z;
      // Rapier now and then refuses a step it should take (from exact contact with the riser);
      // a blocked level move tries the step here.
      const want = Math.hypot(dx, dz);
      if (my < 0.01 && want > 1e-5 && (mx * dx + mz * dz) / (want * want) < 0.6) {
        const step = this.#stepUp(t, dx / want, dz / want, want);
        if (step) {
          mx = step.x;
          my = step.y;
          mz = step.z;
        }
      }
      // 2. Down to the ground within reach (slopes and stairs down), else start to fall.
      const at = this.#at;
      at.x = t.x + mx;
      at.y = t.y + my;
      at.z = t.z + mz;
      col.setTranslation(at);
      k.computeColliderMovement(col, { x: 0, y: -BODY.snapDown, z: 0 }, FLAGS, BODY_FILTER);
      const v = k.computedMovement();
      if (v.y > -BODY.snapDown + 1e-3 && k.computedGrounded()) {
        mx += v.x;
        my += v.y;
        mz += v.z;
        grounded = true;
      } else {
        k.computeColliderMovement(col, { x: 0, y: dy, z: 0 }, FLAGS, BODY_FILTER);
        const f = k.computedMovement();
        mx += f.x;
        my += f.y;
        mz += f.z;
        grounded = k.computedGrounded();
      }
    } else {
      // Airborne, taking off or swimming: one move, without stepping up. Rapier would step
      // in mid-air too, popping a jump onto anything up to a step higher than its apex;
      // getting onto a ledge is the job of a climb, with its own animation.
      k.disableAutostep();
      k.computeColliderMovement(col, { x: dx, y: dy, z: dz }, FLAGS, BODY_FILTER);
      k.enableAutostep(BODY.stepHeight, STEP_MIN_WIDTH, false);
      const m = k.computedMovement();
      mx = m.x;
      my = m.y;
      mz = m.z;
      grounded = k.computedGrounded();
    }
    this.grounded = grounded;
    const nx = t.x + mx, ny = t.y + my, nz = t.z + mz;
    const next = this.#at;
    next.x = nx;
    next.y = ny;
    next.z = nz;
    // The collider follows the body at the next physics step; keep queries before it consistent.
    col.setTranslation(next);
    this.body.setNextKinematicTranslation(next);
    this.moved.x = mx;
    this.moved.y = my;
    this.moved.z = mz;
    this.feet.x = nx;
    this.feet.y = ny - this.#half;
    this.feet.z = nz;
  }

  /**
   * Step up from body centre `c` in direction (dirX, dirZ): rise as far as the step height
   * allows, move forward at least STEP_REACH, and settle on a walkable top no higher than
   * the step height. Returns the movement, or null when the obstacle is not a step.
   */
  #stepUp(c: Vec3Like, dirX: number, dirZ: number, len: number): Vec3Like | null {
    const w = this.physics.world, shape = this.#shape, col = this.collider, skin = BODY.skin;
    const reach = BODY.stepHeight + skin;
    const up = w.castShape(c, IDENTITY, UP, shape, skin, reach, false, FLAGS, BODY_FILTER, col);
    const rise = up ? up.time_of_impact : reach;
    if (rise < 0.05) return null;
    const p = this.#probe;
    p.x = c.x;
    p.y = c.y + rise;
    p.z = c.z;
    const d = this.#dir;
    d.x = dirX;
    d.y = 0;
    d.z = dirZ;
    const far = Math.max(len, STEP_REACH);
    const ahead = w.castShape(p, IDENTITY, d, shape, skin, far, false, FLAGS, BODY_FILTER, col);
    const fwd = ahead ? ahead.time_of_impact : far;
    if (fwd < STEP_REACH * 0.75) return null;
    p.x += dirX * fwd;
    p.z += dirZ * fwd;
    const down = w.castShape(p, IDENTITY, DOWN, shape, skin, rise, false, FLAGS, BODY_FILTER, col);
    if (!down || down.normal1.y < COS_CLIMB) return null;
    const dy = rise - down.time_of_impact;
    if (dy < 0.02) return null;
    return { x: dirX * fwd, y: dy, z: dirZ * fwd };
  }

  /** Place the feet at a point immediately (spawns, respawns, server corrections). */
  teleport(p: Vec3Like): void {
    const c = { x: p.x, y: p.y + this.#half, z: p.z };
    this.body.setTranslation(c, true);
    this.body.setNextKinematicTranslation(c);
    this.collider.setTranslation(c);
    this.feet.x = p.x;
    this.feet.y = p.y;
    this.feet.z = p.z;
    this.moved.x = this.moved.y = this.moved.z = 0;
    this.grounded = false;
  }

  /** Turn collisions off (riding in a vehicle) or back on. */
  setEnabled(enabled: boolean): void {
    this.collider.setEnabled(enabled);
  }

  dispose(): void {
    const w = this.physics.world;
    w.removeCharacterController(this.kcc);
    w.removeRigidBody(this.body);
  }
}
