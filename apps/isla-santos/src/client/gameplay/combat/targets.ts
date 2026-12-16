/**
 * Things a shot or a punch can hit besides the static world: characters (hit volumes on the
 * posed skeleton) and props that react (range plates). Each registers a CombatTarget; the shot
 * resolver asks the registry for the nearest one along a ray and compares it with the world
 * raycast.
 */
import * as THREE from 'three';
import { token } from '../../core/context';
import type { WeaponDef } from '../../../shared/content/weapons';
import type { HitPart } from './hitboxes';

/** What a target is made of: picks the impact effect and sound. */
export type TargetMaterial = 'flesh' | 'metal' | 'wood';

export interface TargetHit {
  /** Distance along the ray (m). */
  t: number;
  part: HitPart;
}

export interface DamageInfo {
  /** Health points, after falloff and headshot multiplier. */
  amount: number;
  part: HitPart;
  headshot: boolean;
  /** World position of the hit and the direction the shot travelled. */
  point: THREE.Vector3;
  dir: THREE.Vector3;
  weapon: WeaponDef;
  /** Who did it: 'player' or a target id. */
  source: string;
  /** Where the shot came from (the attacker's position), for reactions and the damage indicator. */
  from: THREE.Vector3;
  distance: number;
}

export interface DamageResult {
  /** The hit killed (or destroyed) the target. */
  killed: boolean;
}

export interface CombatTarget {
  readonly id: string;
  readonly material: TargetMaterial;
  /** False once dead or removed: rays pass through. */
  readonly alive: boolean;
  /** Nearest hit of a world-space ray (unit direction) within maxDist, or null. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): TargetHit | null;
  damage(info: DamageInfo): DamageResult;
  /** Centre of mass in the world (melee reach, AI aim), written to `out`. */
  center(out: THREE.Vector3): THREE.Vector3;
}

export interface TargetRayHit extends TargetHit {
  target: CombatTarget;
}

export class CombatTargets {
  readonly #targets = new Set<CombatTarget>();

  add(t: CombatTarget): () => void {
    this.#targets.add(t);
    return () => this.#targets.delete(t);
  }

  remove(t: CombatTarget): void {
    this.#targets.delete(t);
  }

  get size(): number {
    return this.#targets.size;
  }

  all(): Iterable<CombatTarget> {
    return this.#targets;
  }

  byId(id: string): CombatTarget | undefined {
    for (const t of this.#targets) if (t.id === id) return t;
    return undefined;
  }

  /** Nearest living target along the ray, skipping `ignore` (the shooter). */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, ignore?: CombatTarget | null): TargetRayHit | null {
    let best: TargetRayHit | null = null;
    let limit = maxDist;
    for (const target of this.#targets) {
      if (target === ignore || !target.alive) continue;
      const h = target.raycast(origin, dir, limit);
      if (h && h.t <= limit) {
        limit = h.t;
        best = { target, t: h.t, part: h.part };
      }
    }
    return best;
  }

  /**
   * Nearest living target whose centre is within `reach` of `origin` and inside the cone of
   * half-angle `halfAngle` around `dir` (melee).
   */
  inReach(origin: THREE.Vector3, dir: THREE.Vector3, reach: number, halfAngle: number, ignore?: CombatTarget | null): CombatTarget | null {
    let best: CombatTarget | null = null;
    let bestD = reach;
    const cos = Math.cos(halfAngle);
    for (const target of this.#targets) {
      if (target === ignore || !target.alive) continue;
      target.center(_c);
      _c.sub(origin);
      const d = _c.length();
      if (d > bestD) continue;
      // Flatten the height difference: a punch reaches a crouched body.
      _c.y *= 0.3;
      if (d > 0.3 && _c.normalize().dot(dir) < cos) continue;
      bestD = d;
      best = target;
    }
    return best;
  }
}

const _c = new THREE.Vector3();

export const CombatTargetsToken = token<CombatTargets>('combat-targets');
