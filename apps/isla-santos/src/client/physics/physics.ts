import RAPIER from '@dimforge/rapier3d-compat';
import { token } from '../core/context';
import { Phase, type System } from '../core/engine';

export { RAPIER };

/**
 * Collision membership bits. Combine with interactionGroups(member, filter).
 * Keep this list the single source of truth; add new layers at the end.
 */
export const Layer = {
  Static: 1 << 0, // buildings, props baked into the world, road furniture
  Terrain: 1 << 1,
  Vehicle: 1 << 2,
  Character: 1 << 3, // player + replicated players
  Npc: 1 << 4,
  Projectile: 1 << 5,
  Trigger: 1 << 6, // sensors: interiors, mission areas, pickups
  Debris: 1 << 7, // breakables, ragdoll parts
  Water: 1 << 8,
} as const;

export const ALL_LAYERS = 0xffff;

/** Rapier packs membership in the high 16 bits and filter in the low 16 bits. */
export function interactionGroups(membership: number, filter: number = ALL_LAYERS): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export interface CollisionEventPayload {
  handle1: number;
  handle2: number;
  started: boolean;
}

/**
 * Owns the Rapier world and steps it at the engine's fixed rate. Other systems apply forces
 * in PreSimulation and read results in PostPhysics. Static world colliders are created and
 * destroyed by the world streamer as chunks load and unload.
 */
export class PhysicsWorld implements System {
  readonly name = 'physics';
  readonly phase = Phase.Physics;
  readonly world: RAPIER.World;
  readonly eventQueue: RAPIER.EventQueue;
  /** Collision start/stop events of the last step; cleared before every step. */
  readonly collisions: CollisionEventPayload[] = [];
  readonly #contactForceListeners = new Set<(e: RAPIER.TempContactForceEvent) => void>();

  static #initPromise: Promise<void> | null = null;

  /** Must be awaited once before constructing a PhysicsWorld. */
  static initRapier(): Promise<void> {
    if (!PhysicsWorld.#initPromise) PhysicsWorld.#initPromise = RAPIER.init();
    return PhysicsWorld.#initPromise;
  }

  constructor(gravity = -9.81) {
    this.world = new RAPIER.World({ x: 0, y: gravity, z: 0 });
    this.eventQueue = new RAPIER.EventQueue(true);
  }

  onContactForce(fn: (e: RAPIER.TempContactForceEvent) => void): () => void {
    this.#contactForceListeners.add(fn);
    return () => this.#contactForceListeners.delete(fn);
  }

  fixedUpdate(dt: number): void {
    this.collisions.length = 0;
    this.world.timestep = dt;
    this.world.step(this.eventQueue);
    this.eventQueue.drainCollisionEvents((h1, h2, started) => {
      this.collisions.push({ handle1: h1, handle2: h2, started });
    });
    if (this.#contactForceListeners.size) {
      this.eventQueue.drainContactForceEvents((e) => {
        for (const fn of this.#contactForceListeners) fn(e);
      });
    } else {
      this.eventQueue.drainContactForceEvents(() => undefined);
    }
  }

  /** Closest hit along a ray; returns null on miss. */
  raycast(
    origin: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    maxDist: number,
    filterGroups = interactionGroups(ALL_LAYERS, ALL_LAYERS),
    excludeRigidBody?: RAPIER.RigidBody,
  ): { toi: number; point: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; collider: RAPIER.Collider } | null {
    const ray = new RAPIER.Ray(origin, dir);
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, filterGroups, undefined, excludeRigidBody);
    if (!hit) return null;
    const p = ray.pointAt(hit.timeOfImpact);
    return { toi: hit.timeOfImpact, point: { x: p.x, y: p.y, z: p.z }, normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z }, collider: hit.collider };
  }

  dispose(): void {
    this.eventQueue.free();
    this.world.free();
  }
}

export const PhysicsToken = token<PhysicsWorld>('physics');
