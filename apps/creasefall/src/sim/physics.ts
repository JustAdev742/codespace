import RAPIER from '@dimforge/rapier3d-compat';
import { BALANCE } from '../config/balance.ts';
import { hypot } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Level, StaticPiece, Surface } from './types.ts';

/** One flat, convex sheet of a folded piece, in world space, with its thickness spread evenly to both sides. */
export interface Plate {
  points: ReadonlyArray<readonly [number, number, number]>;
  thickness: number;
}

export interface RayHit {
  t: number;
  point: Vec3;
  normal: Vec3;
  surface: Surface;
  /** Folded piece that was hit, or -1. */
  piece: number;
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
/** The furthest a body is pushed out of something in one go. */
const MAX_RELEASE = 0.4;
const DOWN = { x: 0, y: -1, z: 0 };
/** Wide enough to roll over a step edge smoothly, narrower than the body so walls stay walls. */
const FOOT_RADIUS = 0.24;
/** Stops a sweep short of the surface, so the next sweep does not start out touching it. */
const PROBE_GAP = 0.03;
/** Colliders that only exist to describe a moving body never answer world queries. */
const WORLD_GROUP = 0x0009_0001;
const FOLD_GROUP = 0x0005_0001;
const BODY_GROUP = 0x0002_0001;
const QUERY = 0xffff_0001;
/** Only what the level was built with, not what was folded later. */
const STATIC_QUERY = 0xffff_0008;
/** What the compiled code takes for "no filter"; its types insist on a function. */
const NO_FILTER = undefined as unknown as () => boolean;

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

/** Rectangles become boxes, which are the cheapest thing to query. Everything else becomes a prism. */
function plateShape(p: Plate): RAPIER.ColliderDesc {
  const [a, b, c, d] = p.points as ReadonlyArray<readonly [number, number, number]>;
  const u = [b![0] - a![0], b![1] - a![1], b![2] - a![2]] as const;
  const w = [c![0] - b![0], c![1] - b![1], c![2] - b![2]] as const;
  const lu = hypot(u[0], u[1], u[2]), lw = hypot(w[0], w[1], w[2]);
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]] as const;
  const ln = hypot(n[0], n[1], n[2]), half = p.thickness / 2;
  const square = p.points.length === 4 && Math.abs(u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) < 1e-5 * lu * lw
    && hypot(d![0] - a![0] - w[0], d![1] - a![1] - w[1], d![2] - a![2] - w[2]) < 1e-5;
  if (square) {
    // Columns: along u, along w, along the normal.
    const x = [u[0] / lu, u[1] / lu, u[2] / lu], y = [w[0] / lw, w[1] / lw, w[2] / lw], z = [n[0] / ln, n[1] / ln, n[2] / ln];
    return RAPIER.ColliderDesc.cuboid(lu / 2, lw / 2, half)
      .setTranslation((a![0] + c![0]) / 2, (a![1] + c![1]) / 2, (a![2] + c![2]) / 2)
      .setRotation(basisQuat(x as Row, y as Row, z as Row));
  }
  const pts: number[] = [];
  for (const q of p.points) for (const s of [half, -half]) pts.push(q[0] + (n[0] / ln) * s, q[1] + (n[1] / ln) * s, q[2] + (n[2] / ln) * s);
  return RAPIER.ColliderDesc.convexHull(new Float32Array(pts))!;
}

type Row = [number, number, number];

/** Rotation whose columns are the three given unit axes. */
function basisQuat(x: Row, y: Row, z: Row): { x: number; y: number; z: number; w: number } {
  const t = x[0] + y[1] + z[2];
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    return { w: s / 4, x: (y[2] - z[1]) / s, y: (z[0] - x[2]) / s, z: (x[1] - y[0]) / s };
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    return { w: (y[2] - z[1]) / s, x: s / 4, y: (y[0] + x[1]) / s, z: (z[0] + x[2]) / s };
  }
  if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    return { w: (z[0] - x[2]) / s, x: (y[0] + x[1]) / s, y: s / 4, z: (z[1] + y[2]) / s };
  }
  const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
  return { w: (x[1] - y[0]) / s, x: (z[0] + x[2]) / s, y: (z[1] + y[2]) / s, z: s / 4 };
}

export class Physics {
  readonly world: RAPIER.World;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly bodies: Record<BodyShape, { collider: RAPIER.Collider; centre: number }>;
  private readonly surfaces = new Map<number, Surface | null>();
  private readonly pieces = new Map<number, number>();
  /**
   * Handles into the library's own memory, kept for good. Its public calls make and free one for every vector of every query,
   * and there are thousands of queries a second.
   */
  private readonly from = RAPIER.VectorOps.intoRaw({ x: 0, y: 0, z: 0 });
  private readonly along = RAPIER.VectorOps.intoRaw({ x: 0, y: 0, z: 0 });
  private readonly upright = RAPIER.RotationOps.intoRaw(IDENTITY);
  private readonly ball: Record<'foot' | 'probe', ReturnType<RAPIER.Ball['intoRaw']>>;
  private readonly found = new Float32Array(16);
  private readonly level: Level;
  private dirty = true;

  constructor(level: Level) {
    this.level = level;
    this.world = new RAPIER.World({ x: 0, y: -BALANCE.move.gravity, z: 0 });
    // The library asks a filter written in JavaScript about every collider near a query, even when there is none to ask. That
    // trip out of its compiled code and back cost more than many a query. Groups do all the filtering here.
    const { colliders } = this.world, wrap = colliders.castClosure.bind(colliders);
    colliders.castClosure = ((filter?: Parameters<typeof wrap>[0]) => (filter ? wrap(filter) : undefined)) as typeof colliders.castClosure;
    this.ball = { foot: new RAPIER.Ball(FOOT_RADIUS).intoRaw(), probe: new RAPIER.Ball(BALANCE.camera.probeRadius).intoRaw() };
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

  /** Adds the sheets of folded piece `id`. */
  addFold(id: number, plates: readonly Plate[], surface: Surface): RAPIER.Collider[] {
    this.dirty = true;
    return plates.map((plate) => {
      const c = this.world.createCollider(plateShape(plate).setCollisionGroups(FOLD_GROUP));
      this.surfaces.set(c.handle, surface);
      this.pieces.set(c.handle, id);
      return c;
    });
  }

  removeFold(colliders: readonly RAPIER.Collider[]): void {
    for (const c of colliders) {
      this.surfaces.delete(c.handle);
      this.pieces.delete(c.handle);
      this.world.removeCollider(c, false);
    }
    this.dirty = true;
  }

  /** Whether a box, turned about X and then Y, touches the level itself. */
  touchesLevel(x: number, y: number, z: number, hx: number, hy: number, hz: number, yaw: number, tilt: number): boolean {
    return this.world.intersectionWithShape(
      { x, y, z }, pieceQuat({ rx: tilt, ry: yaw, rz: 0 }), new RAPIER.Cuboid(hx, hy, hz), undefined, STATIC_QUERY,
    ) !== null;
  }

  /** Queries only see colliders added since the last step after this runs. */
  sync(): void {
    if (!this.dirty) return;
    this.world.step();
    this.dirty = false;
  }

  castRay(o: Vec3, d: Vec3, max: number): RayHit | null {
    const { broadPhase, narrowPhase, bodies, colliders } = this.world, { from, along, found } = this;
    from.x = o.x; from.y = o.y; from.z = o.z; along.x = d.x; along.y = d.y; along.z = d.z;
    const hit = broadPhase.raw.castRayAndGetNormal(narrowPhase.raw, bodies.raw, colliders.raw, from, along, max, true, 0, QUERY, undefined, undefined, NO_FILTER);
    if (!hit) return null;
    const t = hit.time_of_impact(), handle = hit.colliderHandle();
    hit.normal(found);
    hit.free();
    const point = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
    const surface = this.surfaces.get(handle) ?? this.level.surfaceAt(point.x, point.z);
    return { t, point, normal: { x: found[0]!, y: found[1]!, z: found[2]! }, surface, piece: this.pieces.get(handle) ?? -1 };
  }

  /** Sweeps a ball. Leaves time, touching points and normals in `found`, and returns what it touched, or -1. */
  private sweep(ball: 'foot' | 'probe', x: number, y: number, z: number, d: Vec3, max: number): number {
    const { broadPhase, narrowPhase, bodies, colliders } = this.world, { from, along } = this;
    from.x = x; from.y = y; from.z = z; along.x = d.x; along.y = d.y; along.z = d.z;
    const hit = broadPhase.raw.castShape(narrowPhase.raw, bodies.raw, colliders.raw, from, this.upright, along, this.ball[ball], 0, max, true, 0, QUERY, undefined, undefined, NO_FILTER);
    if (!hit) return -1;
    const handle = hit.colliderHandle();
    hit.getComponents(this.found);
    hit.free();
    return handle;
  }

  /** True when nothing solid lies between the two points. */
  clear(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const l = hypot(dx, dy, dz);
    if (l < 1e-4) return true;
    const { broadPhase, narrowPhase, bodies, colliders } = this.world, { from, along } = this;
    from.x = a.x; from.y = a.y; from.z = a.z; along.x = dx / l; along.y = dy / l; along.z = dz / l;
    const hit = broadPhase.raw.castRay(narrowPhase.raw, bodies.raw, colliders.raw, from, along, l - 0.01, true, 0, QUERY, undefined, undefined, NO_FILTER);
    hit?.free();
    return !hit;
  }

  /** How far the camera probe can travel from `o` along unit `d` before touching something. */
  probeCast(o: Vec3, d: Vec3, max: number): number {
    if (max <= 1e-4) return 0;
    return this.sweep('probe', o.x, o.y, o.z, d, max + PROBE_GAP) >= 0 ? Math.max(0, this.found[0]! - PROBE_GAP) : max;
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
    const top = feet.y + up + FOOT_RADIUS, { found } = this, handle = this.sweep('foot', feet.x, top, feet.z, DOWN, up + down);
    if (handle < 0 || found[0]! <= 0) return null;
    const y = top - found[0]! - FOOT_RADIUS;
    let normal: Vec3 = { x: found[7]!, y: found[8]!, z: found[9]! };
    if (normal.y < 0.98) {
      // Touching an edge reports a tilted normal. Look at the face just inside it instead.
      const high = found[2]!, ox = found[1]! - feet.x, oz = found[3]! - feet.z;
      const l = hypot(ox, oz);
      const k = l > 1e-3 ? 1 + 0.03 / l : 1;
      const face = this.castRay({ x: feet.x + ox * k, y: high + 0.25, z: feet.z + oz * k }, DOWN, 0.6);
      if (face && face.normal.y > normal.y) normal = face.normal;
    }
    const surface = this.surfaces.get(handle) ?? this.level.surfaceAt(feet.x, feet.z);
    return { y, normal, surface };
  }

  /** Whether a body of this shape fits with its feet at the point. */
  fits(shape: BodyShape, feet: Vec3): boolean {
    const { collider, centre } = this.bodies[shape];
    return this.world.intersectionWithShape(
      { x: feet.x, y: feet.y + centre, z: feet.z }, IDENTITY, collider.shape, undefined, QUERY,
    ) === null;
  }

  /**
   * Moves a body that ended up partly inside something back out, by the shortest way. A sweep along a wall can sink into it
   * by a few centimetres a step. Returns whether it is free now.
   */
  release(shape: BodyShape, feet: Vec3): boolean {
    const { collider, centre } = this.bodies[shape];
    for (let n = 0; n < 4; n++) {
      const at = { x: feet.x, y: feet.y + centre, z: feet.z };
      collider.setTranslation(at);
      let deep = -1e-4, nx = 0, ny = 0, nz = 0;
      this.world.intersectionsWithShape(at, IDENTITY, collider.shape, (other) => {
        const c = collider.contactCollider(other, 0);
        if (c && c.distance < deep) { deep = c.distance; nx = c.normal1.x; ny = c.normal1.y; nz = c.normal1.z; }
        return true;
      }, undefined, QUERY);
      if (deep === -1e-4) break;
      const by = Math.min(MAX_RELEASE, SKIN - deep);
      feet.x -= nx * by; feet.y -= ny * by; feet.z -= nz * by;
    }
    return this.fits(shape, feet);
  }

  dispose(): void {
    this.from.free(); this.along.free(); this.upright.free(); this.ball.foot.free(); this.ball.probe.free();
    this.world.free();
  }
}
