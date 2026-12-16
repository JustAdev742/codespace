/**
 * Shot geometry: spread cones, pellet patterns and a small deterministic random source.
 *
 * Pure functions on plain vectors, shared by the player, NPC shooters and tests. The spread a
 * shot gets is the weapon's base (from the hip, or aimed), plus movement, plus the bloom that
 * builds while firing; each shot then lands uniformly inside its cone with a mild bias toward
 * the centre, so a careful burst groups tightly and spraying does not.
 */
import * as THREE from 'three';
import type { WeaponDef } from '../../../shared/content/weapons';

/** mulberry32: a tiny seeded generator (same seed, same pattern; tests and replays). */
export class Rng {
  #s: number;
  constructor(seed = 0x5eed) {
    this.#s = seed >>> 0;
  }
  next(): number {
    let t = (this.#s = (this.#s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
}

/**
 * Spread half-angle (rad) for one shot: base from the hip or aimed (blend `aim` 0..1), more
 * while moving (full at a run) or airborne, less crouched, plus the current bloom.
 */
export function spreadOf(def: WeaponDef, aim: number, speed: number, bloom: number, crouched = false, airborne = false): number {
  const a = Math.min(1, Math.max(0, aim));
  let s = def.spreadHip + (def.spreadAim - def.spreadHip) * a;
  s += def.spreadMove * Math.min(1, speed / 4.2);
  if (airborne) s += def.spreadMove * 1.5;
  if (crouched) s *= 0.8;
  return s + bloom;
}

const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3();

/**
 * A direction inside the cone of half-angle `half` around unit `dir`, written to `out`.
 * The radius is drawn as u^0.7: uniform over the disc would be u^0.5; the extra weight
 * near the centre keeps a deliberate shot honest.
 */
export function sampleCone(dir: THREE.Vector3, half: number, rng: Rng, out: THREE.Vector3): THREE.Vector3 {
  if (half <= 0) return out.copy(dir);
  // Basis perpendicular to dir.
  const helper = Math.abs(dir.y) < 0.95 ? _t1.set(0, 1, 0) : _t1.set(1, 0, 0);
  const a = _t2.crossVectors(dir, helper).normalize();
  const b = helper.crossVectors(a, dir).normalize();
  const r = Math.tan(half) * Math.pow(rng.next(), 0.7);
  const phi = rng.next() * Math.PI * 2;
  return out.copy(dir).addScaledVector(a, Math.cos(phi) * r).addScaledVector(b, Math.sin(phi) * r).normalize();
}

/**
 * Pellet directions for a shotgun shot: the first pellet goes along `dir`, the rest fill a
 * ring pattern of half-angle `def.pelletSpread` with jitter, so the pattern is even rather
 * than clumped. Writes `count` vectors to `out` (growing it if needed).
 */
export function pelletDirs(def: WeaponDef, dir: THREE.Vector3, rng: Rng, out: THREE.Vector3[]): THREE.Vector3[] {
  const count = Math.max(1, def.listing.pellets);
  const half = def.pelletSpread ?? 0.05;
  while (out.length < count) out.push(new THREE.Vector3());
  out[0]!.copy(dir);
  const helper = Math.abs(dir.y) < 0.95 ? _t1.set(0, 1, 0) : _t1.set(1, 0, 0);
  const a = _t2.crossVectors(dir, helper).normalize();
  const b = helper.crossVectors(a, dir).normalize();
  const t = Math.tan(half);
  const phase = rng.next() * Math.PI * 2;
  for (let i = 1; i < count; i++) {
    // Inner ring of up to 5, the rest outside it.
    const inner = i <= Math.min(5, count - 1);
    const n = inner ? Math.min(5, count - 1) : count - 1 - 5;
    const k = inner ? i - 1 : i - 6;
    const phi = phase + (k / Math.max(1, n)) * Math.PI * 2 + (rng.next() - 0.5) * 0.6;
    const r = t * (inner ? 0.45 : 0.95) * (0.8 + 0.4 * rng.next());
    out[i]!.copy(dir).addScaledVector(a, Math.cos(phi) * r).addScaledVector(b, Math.sin(phi) * r).normalize();
  }
  return out;
}

/** Bloom after one more shot. */
export function bloomAfterShot(def: WeaponDef, bloom: number): number {
  return Math.min(def.bloomMax, bloom + def.bloom);
}

/** Bloom after `dt` seconds without a shot. */
export function bloomRecover(def: WeaponDef, bloom: number, dt: number): number {
  return Math.max(0, bloom - def.bloomRecover * dt);
}

/**
 * Ray against a capsule (segment a–b, radius r). Returns the entry distance along the unit
 * ray, or null when it misses or the capsule is behind the origin. An origin inside the
 * capsule returns 0.
 */
export function rayCapsule(o: THREE.Vector3, d: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, r: number): number | null {
  // Infinite cylinder around a–b, then the end spheres.
  const bax = b.x - a.x, bay = b.y - a.y, baz = b.z - a.z;
  const oax = o.x - a.x, oay = o.y - a.y, oaz = o.z - a.z;
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * d.x + bay * d.y + baz * d.z;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = d.x * oax + d.y * oay + d.z * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  if (baba < 1e-12) return raySphere(o, d, a, r);
  const A = baba - bard * bard;
  const B = baba * rdoa - baoa * bard;
  const C = baba * oaoa - baoa * baoa - r * r * baba;
  let best: number | null = null;
  if (Math.abs(A) > 1e-12) {
    const h = B * B - A * C;
    if (h >= 0) {
      const t = (-B - Math.sqrt(h)) / A;
      const y = baoa + t * bard;
      if (y > 0 && y < baba) best = t;
    }
  }
  if (best === null) {
    const s1 = raySphere(o, d, a, r);
    const s2 = raySphere(o, d, b, r);
    best = s1 === null ? s2 : s2 === null ? s1 : Math.min(s1, s2);
    if (best === null) return null;
  }
  if (best < 0) {
    // Inside (or behind): inside counts as a hit at 0.
    return insideCapsule(o, a, b, r) ? 0 : null;
  }
  return best;
}

function insideCapsule(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, r: number): boolean {
  const bax = b.x - a.x, bay = b.y - a.y, baz = b.z - a.z;
  const pax = p.x - a.x, pay = p.y - a.y, paz = p.z - a.z;
  const baba = bax * bax + bay * bay + baz * baz;
  const h = baba > 0 ? Math.min(1, Math.max(0, (pax * bax + pay * bay + paz * baz) / baba)) : 0;
  const dx = pax - bax * h, dy = pay - bay * h, dz = paz - baz * h;
  return dx * dx + dy * dy + dz * dz <= r * r;
}

/** Ray against a sphere: entry distance (may be negative when the origin is inside), or null. */
export function raySphere(o: THREE.Vector3, d: THREE.Vector3, c: THREE.Vector3, r: number): number | null {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const h = b * b - cc;
  if (h < 0) return null;
  const t = -b - Math.sqrt(h);
  if (t < 0 && -b + Math.sqrt(h) < 0) return null;
  return t;
}
