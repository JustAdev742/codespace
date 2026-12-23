import RAPIER from '@dimforge/rapier3d-compat';
import { BALANCE } from '../config/balance.ts';
import type { Vec3 } from '../core/math.ts';
import type { Level, StaticPiece, Surface } from './types.ts';

export interface RayHit {
  t: number;
  point: Vec3;
  normal: Vec3;
  surface: Surface;
}

export interface MoveResult { dx: number; dy: number; dz: number }

export interface GroundHit {
  /** Height the feet rest at. */
  y: number;
  normal: Vec3;
  surface: Surface;
}

export type BodyShape = 'stand' | 'crouch' | 'slide';

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const SKIN = 0.015;
const DOWN = { x: 0, y: -1, z: 0 };
/** Wide enough to roll over a step edge smoothly, narrower than the body so walls stay walls. */
const FOOT_RADIUS = 0.24;
/** Stops a sweep short of the surface, so the next sweep does not start out touching it. */
const PROBE_GAP = 0.03;
/** Colliders that only exist to describe a moving body never answer world queries. */
const WORLD_GROUP = 0x0001_0001;
const BODY_GROUP = 0x0002_0001;
const QUERY = 0xffff_0001;

let ready: Promise<void> | null = null;
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

/** Y, then X, then Z rotation as a quaternion. */
export function pieceQuat(p: { rx: number; ry: number; rz: number }): { x: number; y: number; z: number; w: number } {
  const c1 = Math.cos(p.rx / 2), s1 = Math.sin(p.rx / 2);
  const c2 = Math.cos(p.ry / 2), s2 = Math.sin(p.ry / 2);
  const c3 = Math.cos(p.rz / 2), s3 = Math.sin(p.rz / 2);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 - s1 * s2 * c3,
    w: c1 * c2 * c3 + s1 * s2 * s3,
  };
}

/** Corner points of a wedge that rises towards local -Z. */
export function wedgePoints(sx: number, sy: number, sz: number): Float32Array {
  const x = sx / 2, y = sy / 2, z = sz / 2;
  return new Float32Array([-x, -y, z, x, -y, z, -x, -y, -z, x, -y, -z, -x, y, -z, x, y, -z]);
}

export class Physics {
  readonly world: RAPIER.World;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly bodies: Record<BodyShape, { collider: RAPIER.Collider; centre: number }>;
  private readonly foot = new RAPIER.Ball(FOOT_RADIUS);
  private readonly surfaces = new Map<number, Surface | null>();
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  private readonly probe = new RAPIER.Ball(BALANCE.camera.probeRadius);
  private readonly level: Level;
  private dirty = true;

  constructor(level: Level) {
    this.level = level;
    this.world = new RAPIER.World({ x: 0, y: -BALANCE.move.gravity, z: 0 });
    const m = BALANCE.move;
    this.controller = this.world.createCharacterController(SKIN);
    this.controller.setSlideEnabled(true);
    this.controller.disableAutostep();
    this.controller.disableSnapToGround();
    this.controller.setMaxSlopeClimbAngle((m.maxSlopeDeg * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle(((m.maxSlopeDeg + 4) * Math.PI) / 180);
    this.controller.setApplyImpulsesToDynamicBodies(false);

    // Bodies float above the feet by the step height. Low steps never touch them, and a separate
    // ball probe finds the ground, so stairs feel like ramps and nothing snags on trim.
    const body = (height: number, raise: number) => {
      const r = BALANCE.body.radius;
      const half = Math.max(0.005, (height - raise) / 2 - r);
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.capsule(half, r)
          .setSensor(true).setCollisionGroups(BODY_GROUP).setTranslation(0, -500, 0),
      );
      return { collider, centre: height - r - half };
    };
    this.bodies = {
      stand: body(BALANCE.body.standHeight, m.stepHeight),
      crouch: body(BALANCE.body.crouchHeight, m.stepHeight),
      slide: body(BALANCE.body.slideHeight, 0.29),
    };

    const terrain = this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(level.terrain.vertices, level.terrain.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
        .setCollisionGroups(WORLD_GROUP),
    );
    this.surfaces.set(terrain.handle, null);
    for (const piece of level.pieces) if (piece.collide) this.addPiece(piece);
    this.sync();
  }

  addPiece(p: StaticPiece): number {
    const desc = p.shape === 'box'
      ? RAPIER.ColliderDesc.cuboid(p.sx / 2, p.sy / 2, p.sz / 2)
      : p.shape === 'cylinder'
        ? RAPIER.ColliderDesc.cylinder(p.sy / 2, p.sx / 2)
        : RAPIER.ColliderDesc.convexHull(wedgePoints(p.sx, p.sy, p.sz))!;
    const collider = this.world.createCollider(
      desc.setTranslation(p.x, p.y, p.z).setRotation(pieceQuat(p)).setCollisionGroups(WORLD_GROUP),
    );
    this.surfaces.set(collider.handle, p.surface);
    this.dirty = true;
    return collider.handle;
  }

  /** Queries only see colliders added since the last step after this runs. */
  sync(): void {
    if (!this.dirty) return;
    this.world.step();
    this.dirty = false;
  }

  castRay(o: Vec3, d: Vec3, max: number): RayHit | null {
    this.ray.origin = o;
    this.ray.dir = d;
    const hit = this.world.castRayAndGetNormal(this.ray, max, true, undefined, QUERY);
    if (!hit) return null;
    const t = hit.timeOfImpact;
    const point = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
    const surface = this.surfaces.get(hit.collider.handle) ?? this.level.surfaceAt(point.x, point.z);
    return { t, point, normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z }, surface };
  }

  /** True when nothing solid lies between the two points. */
  clear(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const l = Math.hypot(dx, dy, dz);
    if (l < 1e-4) return true;
    this.ray.origin = a;
    this.ray.dir = { x: dx / l, y: dy / l, z: dz / l };
    return this.world.castRay(this.ray, l - 0.01, true, undefined, QUERY) === null;
  }

  /** How far the camera probe can travel from `o` along unit `d` before touching something. */
  probeCast(o: Vec3, d: Vec3, max: number): number {
    if (max <= 1e-4) return 0;
    const hit = this.world.castShape(o, IDENTITY, d, this.probe, 0, max + PROBE_GAP, true, undefined, QUERY);
    return hit ? Math.max(0, hit.time_of_impact - PROBE_GAP) : max;
  }

  probeOverlaps(o: Vec3, radius: number): boolean {
    return this.world.intersectionWithShape(o, IDENTITY, new RAPIER.Ball(radius), undefined, QUERY) !== null;
  }

  /** Moves a body, sliding along whatever it touches. Says how far it really got. */
  move(shape: BodyShape, feet: Vec3, dx: number, dy: number, dz: number, out: MoveResult): MoveResult {
    const { collider, centre } = this.bodies[shape];
    collider.setTranslation({ x: feet.x, y: feet.y + centre, z: feet.z });
    this.controller.computeColliderMovement(collider, { x: dx, y: dy, z: dz }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, QUERY);
    const m = this.controller.computedMovement();
    out.dx = m.x; out.dy = m.y; out.dz = m.z;
    return out;
  }

  /** Ground under the feet, from `up` above them to `down` below. */
  ground(feet: Vec3, up: number, down: number): GroundHit | null {
    const from = { x: feet.x, y: feet.y + up + FOOT_RADIUS, z: feet.z };
    const hit = this.world.castShape(from, IDENTITY, DOWN, this.foot, 0, up + down, true, undefined, QUERY);
    if (!hit || hit.time_of_impact <= 0) return null;
    const y = from.y - hit.time_of_impact - FOOT_RADIUS;
    let normal: Vec3 = { x: hit.normal1.x, y: hit.normal1.y, z: hit.normal1.z };
    if (normal.y < 0.98) {
      // Touching an edge reports a tilted normal. Look at the face just inside it instead.
      const w = hit.witness1;
      const ox = w.x - feet.x, oz = w.z - feet.z;
      const l = Math.hypot(ox, oz);
      const k = l > 1e-3 ? 1 + 0.03 / l : 1;
      const face = this.castRay({ x: feet.x + ox * k, y: w.y + 0.25, z: feet.z + oz * k }, DOWN, 0.6);
      if (face && face.normal.y > normal.y) normal = face.normal;
    }
    const surface = this.surfaces.get(hit.collider.handle) ?? this.level.surfaceAt(feet.x, feet.z);
    return { y, normal, surface };
  }

  /** Whether a body of this shape fits with its feet at the point. */
  fits(shape: BodyShape, feet: Vec3): boolean {
    const { collider, centre } = this.bodies[shape];
    return this.world.intersectionWithShape(
      { x: feet.x, y: feet.y + centre, z: feet.z }, IDENTITY, collider.shape, undefined, QUERY,
    ) === null;
  }

  dispose(): void { this.world.free(); }
}
