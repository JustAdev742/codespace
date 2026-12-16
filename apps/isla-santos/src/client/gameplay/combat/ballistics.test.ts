import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../core/contracts';
import { weaponDef } from '../../../shared/content/weapons';
import { Animator, type LocomotionInput } from '../character/animator';
import { buildRig } from '../character/rig';
import { bloomAfterShot, bloomRecover, pelletDirs, rayCapsule, raySphere, Rng, sampleCone, spreadOf } from './ballistics';
import { CharacterHitbox } from './hitboxes';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('ballistics', () => {
  it('the random source is deterministic and uniform enough', () => {
    const a = new Rng(42), b = new Rng(42);
    let sum = 0;
    for (let i = 0; i < 2000; i++) {
      const v = a.next();
      expect(v).toBe(b.next());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    expect(sum / 2000).toBeGreaterThan(0.47);
    expect(sum / 2000).toBeLessThan(0.53);
  });

  it('spread: aiming tightens, moving and bloom widen', () => {
    const ar = weaponDef('weapon:tern_ar')!;
    const hip = spreadOf(ar, 0, 0, 0), aimed = spreadOf(ar, 1, 0, 0);
    expect(aimed).toBeLessThan(hip * 0.2);
    expect(spreadOf(ar, 1, 4.2, 0)).toBeCloseTo(aimed + ar.spreadMove, 6);
    expect(spreadOf(ar, 1, 0, 0.02)).toBeCloseTo(aimed + 0.02, 6);
    expect(spreadOf(ar, 1, 0, 0, true)).toBeLessThan(aimed);
    expect(spreadOf(ar, 1, 0, 0, false, true)).toBeGreaterThan(aimed);
    // Bloom builds to its cap and recovers to zero.
    let bloom = 0;
    for (let i = 0; i < 50; i++) bloom = bloomAfterShot(ar, bloom);
    expect(bloom).toBeCloseTo(ar.bloomMax, 6);
    expect(bloomRecover(ar, bloom, 10)).toBe(0);
  });

  it('shots stay inside their cone and centre on the aim', () => {
    const rng = new Rng(7);
    const dir = V(0.3, 0.2, -1).normalize();
    const half = 0.04;
    const mean = V(0, 0, 0), out = V(0, 0, 0);
    for (let i = 0; i < 4000; i++) {
      sampleCone(dir, half, rng, out);
      expect(out.length()).toBeCloseTo(1, 6);
      expect(out.angleTo(dir)).toBeLessThanOrEqual(half + 1e-6);
      mean.add(out);
    }
    expect(mean.normalize().angleTo(dir)).toBeLessThan(0.002);
    expect(sampleCone(dir, 0, rng, out).equals(dir)).toBe(true);
    // Straight up works too (no degenerate basis).
    expect(sampleCone(V(0, 1, 0), 0.05, rng, out).angleTo(V(0, 1, 0))).toBeLessThanOrEqual(0.05 + 1e-6);
  });

  it('a shotgun shot is an even pattern of pellets around the aim', () => {
    const sg = weaponDef('weapon:breaker_12')!;
    const rng = new Rng(3);
    const dir = V(0, 0, -1);
    const dirs = pelletDirs(sg, dir, rng, []);
    expect(dirs.length).toBe(sg.listing.pellets);
    expect(dirs[0]!.equals(dir)).toBe(true);
    const sides = [0, 0, 0, 0];
    for (const d of dirs.slice(1)) {
      expect(d.angleTo(dir)).toBeLessThan(sg.pelletSpread! * 1.25);
      expect(d.angleTo(dir)).toBeGreaterThan(sg.pelletSpread! * 0.25);
      sides[(d.x >= 0 ? 0 : 1) + (d.y >= 0 ? 0 : 2)]!++;
    }
    // No empty quadrant.
    expect(Math.min(...sides)).toBeGreaterThan(0);
  });

  it('ray against sphere and capsule', () => {
    expect(raySphere(V(0, 0, 5), V(0, 0, -1), V(0, 0, 0), 1)).toBeCloseTo(4, 6);
    expect(raySphere(V(0, 2, 5), V(0, 0, -1), V(0, 0, 0), 1)).toBeNull();
    expect(raySphere(V(0, 0, -5), V(0, 0, -1), V(0, 0, 0), 1)).toBeNull();
    const a = V(0, 0, 0), b = V(0, 2, 0);
    // Side of the cylinder.
    expect(rayCapsule(V(0, 1, 5), V(0, 0, -1), a, b, 0.5)).toBeCloseTo(4.5, 6);
    // End caps.
    expect(rayCapsule(V(0, 2.4, 5), V(0, 0, -1), a, b, 0.5)).toBeCloseTo(5 - 0.3, 6);
    expect(rayCapsule(V(0, 5, 0), V(0, -1, 0), a, b, 0.5)).toBeCloseTo(2.5, 6);
    // Misses, behind, and from inside.
    expect(rayCapsule(V(0, 2.6, 5), V(0, 0, -1), a, b, 0.5)).toBeNull();
    expect(rayCapsule(V(0.6, 1, 5), V(0, 0, -1), a, b, 0.5)).toBeNull();
    expect(rayCapsule(V(0, 1, -5), V(0, 0, -1), a, b, 0.5)).toBeNull();
    expect(rayCapsule(V(0, 1, 0.2), V(0, 0, -1), a, b, 0.5)).toBe(0);
    // Along the axis from beyond the end.
    expect(rayCapsule(V(0, -3, 0), V(0, 1, 0), a, b, 0.5)).toBeCloseTo(2.5, 6);
    // A degenerate capsule is a sphere.
    expect(rayCapsule(V(0, 0, 5), V(0, 0, -1), a, a, 0.5)).toBeCloseTo(4.5, 6);
  });
});

describe('CharacterHitbox', () => {
  const DT = 1 / 60;
  function stand(over: Partial<LocomotionInput> = {}) {
    const rig = buildRig(DEFAULT_APPEARANCE);
    const anim = new Animator(rig);
    const inp: LocomotionInput = {
      dt: DT, position: new THREE.Vector3(), heading: 0, velocity: new THREE.Vector3(), grounded: true,
      swimming: false, crouch: 0, lookYaw: 0, lookPitch: 0, ...over,
    };
    for (let i = 0; i < 60; i++) anim.update(inp);
    const box = new CharacterHitbox(anim.bind, rig);
    box.update(anim.pose);
    return { rig, anim, box, H: rig.dims.height };
  }
  // The character faces north (−z); shoot it from 10 m in front, looking south.
  const from = (x: number, y: number) => V(x, y, -10);
  const south = V(0, 0, 1);

  it('tells head, torso and limbs apart on a standing body', () => {
    const { box, H } = stand();
    const head = box.raycast(from(0, H - 0.1), south, 50, 0, 0, 0, 0)!;
    expect(head.part).toBe('head');
    expect(head.t).toBeGreaterThan(9.7);
    expect(head.t).toBeLessThan(10);
    expect(box.raycast(from(0, H * 0.68), south, 50, 0, 0, 0, 0)!.part).toBe('torso');
    expect(box.raycast(from(0, H * 0.56), south, 50, 0, 0, 0, 0)!.part).toBe('torso');
    // Down a leg: thigh, shin.
    const thigh = box.raycast(from(-0.1, H * 0.35), south, 50, 0, 0, 0, 0)!;
    expect(thigh.part).toBe('limb');
    const shin = box.raycast(from(-0.1, H * 0.15), south, 50, 0, 0, 0, 0)!;
    expect(shin.part).toBe('limb');
    // Misses: over the head, wide of the body, out of range, behind the shooter.
    expect(box.raycast(from(0, H + 0.12), south, 50, 0, 0, 0, 0)).toBeNull();
    expect(box.raycast(from(0.8, H * 0.6), south, 50, 0, 0, 0, 0)).toBeNull();
    expect(box.raycast(from(0, H * 0.6), south, 5, 0, 0, 0, 0)).toBeNull();
    expect(box.raycast(from(0, H * 0.6), V(0, 0, -1), 50, 0, 0, 0, 0)).toBeNull();
  });

  it('follows the body in the world: position and heading', () => {
    const { box, H } = stand();
    // Body at (20, 3, -7) facing east: a ray travelling west along z = -7 hits the torso.
    const hit = box.raycast(V(30, 3 + H * 0.65, -7), V(-1, 0, 0), 50, 20, 3, -7, Math.PI / 2)!;
    expect(hit.part).toBe('torso');
    expect(hit.t).toBeGreaterThan(9.7);
    expect(hit.t).toBeLessThan(10);
    // The arms hang at the sides: with the body facing east they are north and south of it.
    const arm = box.raycast(V(30, 3 + H * 0.6, -7 + 0.27), V(-1, 0, 0), 50, 20, 3, -7, Math.PI / 2);
    expect(arm?.part).toBe('limb');
    // The same ray misses when the body is somewhere else.
    expect(box.raycast(V(30, 3 + H * 0.65, -7), V(-1, 0, 0), 50, 20, 3, 4, Math.PI / 2)).toBeNull();
  });

  it('a crouched body is lower: a shot at standing head height goes over it', () => {
    const { box, H } = stand({ crouch: 1 });
    expect(box.raycast(from(0, H - 0.1), south, 50, 0, 0, 0, 0)).toBeNull();
    expect(box.head.y).toBeLessThan(H - 0.35);
    const hit = box.raycast(from(0, box.head.y), south, 50, 0, 0, 0, 0)!;
    expect(hit.part).toBe('head');
  });
});
