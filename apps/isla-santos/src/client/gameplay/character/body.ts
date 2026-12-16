/**
 * Procedural human body: a CharacterAppearance becomes a signed distance field made of
 * bone-owned primitives (tapered capsules, oriented ellipsoids and rounded boxes), clothing
 * layers and a hairstyle, which is meshed with Surface Nets and skinned to the rig.
 *
 * - Primitives are grouped (torso, head, each arm, each leg, hair, beard). Primitives blend
 *   smoothly inside their group and each limb blends only with the torso, so the legs never
 *   fuse with each other and the arms never fuse with the flanks.
 * - Garments are thickness offsets with soft hems (a visible step at sleeves and waist).
 * - Skin weights come from the same primitives: every primitive near the surface contributes
 *   to its bone(s), capsules split along their length, giving smooth elbows and knees.
 * - Colour regions (skin, top, legs, shoes, hair, lips, brows) are classified per vertex.
 *
 * Pure math (no three.js): runs in tests and could move to a worker.
 */
import type { CharacterAppearance } from '../../core/contracts';
import { BONE_INDEX, type BoneName, type Rig, type V3 } from './rig';
import { capsule, segmentParam, smin, ssub, surfaceNets, type MeshData } from './mesher';

type Group = 'torso' | 'head' | 'armL' | 'armR' | 'legL' | 'legR' | 'hair' | 'beard';
const GROUPS: readonly Group[] = ['torso', 'head', 'armL', 'armR', 'legL', 'legR', 'hair', 'beard'];
export type Part = 'torso' | 'neck' | 'head' | 'upperArm' | 'forearm' | 'hand' | 'thigh' | 'shin' | 'foot' | 'hair' | 'beard' | 'lid' | 'lips';

const enum Shape {
  Capsule = 0,
  Ellipsoid = 1,
  Box = 2,
  HalfSpace = 3,
}

interface Prim {
  shape: Shape;
  /** Shape parameters (see evalPrim). */
  p: Float64Array;
  group: Group;
  part: Part;
  /** Blend radius into the group (0 = hard union). */
  k: number;
  /** Subtractive (carves the group) and intersecting (clips the group) prims. */
  op: 'add' | 'sub' | 'clip';
  /** Skinning: bone a, optional bone b with blend from t0 to t1 along a capsule. */
  boneA: number;
  boneB: number;
  t0: number;
  t1: number;
  /** Fixed weight split for non-capsule prims owned by two bones (weight of b). */
  split: number;
  aabb: Float64Array;
}

/**
 * Material regions. Geometry stores a region id per vertex and the material maps it through
 * a palette, so one cached body shape serves any skin tone, hair colour or outfit colours.
 */
export const REGION = { Skin: 0, Lips: 1, Brow: 2, Hair: 3, Top: 4, Legs: 5, Shoes: 6, Sole: 7, Lid: 8, Stubble: 9, Belt: 10, Beard: 11 } as const;
export const REGION_COUNT = 12;
/** Roughness and cloth sheen per region. */
export const REGION_SURFACE: ReadonlyArray<readonly [rough: number, sheen: number, skin: number]> = [
  [0.52, 0, 1], [0.4, 0, 1], [0.75, 0.1, 0], [0.42, 0.35, 0], [0.86, 0.55, 0], [0.8, 0.45, 0],
  [0.55, 0.2, 0], [0.75, 0, 0], [0.5, 0, 1], [0.62, 0, 0.8], [0.45, 0.1, 0], [0.7, 0.25, 0],
];

export interface BodyMesh extends MeshData {
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  /** Region id per vertex (REGION). */
  region: Float32Array;
  /** Baked ambient occlusion per vertex, 0 (occluded) .. 1. */
  ao: Float32Array;
  /** Eye placement for the separate eyeball meshes (character space). */
  eyes: { left: V3; right: V3; radius: number };
}

export interface Palette {
  skin: V3;
  lips: V3;
  hair: V3;
  brow: V3;
  top: V3;
  legs: V3;
  shoes: V3;
  sole: V3;
}

// --- colours ---------------------------------------------------------------------------

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
export function hexToLinear(hex: string): V3 {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}
function mix(a: V3, b: V3, t: number): V3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function ramp(stops: readonly string[], t: number): V3 {
  const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(x);
  return mix(hexToLinear(stops[i]!), hexToLinear(stops[i + 1]!), x - i);
}

const SKIN_STOPS = ['#f4d6c6', '#e8bc9f', '#d29d78', '#b07a57', '#8a5a3e', '#62402c', '#3f281c'];
const HAIR_STOPS = ['#120d0b', '#2c1f17', '#4a3324', '#6e4b30', '#8c5a32', '#a8743f', '#c9a066', '#ddc08c', '#9d9a95', '#d8d4cf'];

export function paletteFor(a: CharacterAppearance): Palette {
  const skin = ramp(SKIN_STOPS, a.skinTone);
  const hair = ramp(HAIR_STOPS, a.hairColor);
  const lipsTint = hexToLinear(a.bodyType === 'feminine' ? '#a8545a' : '#9a5c55');
  return {
    skin,
    lips: mix(skin, lipsTint, 0.35),
    hair,
    brow: mix(hair, skin, 0.15),
    top: hexToLinear(a.outfit.topColor),
    legs: hexToLinear(a.outfit.legsColor),
    shoes: hexToLinear(a.outfit.shoesColor),
    sole: a.outfit.shoes % 3 === 2 ? mix(hexToLinear(a.outfit.shoesColor), [0, 0, 0], 0.6) : hexToLinear('#e9e6df'),
  };
}

/** Linear RGB per REGION for a palette (feeds the character material). */
export function regionColors(p: Palette): V3[] {
  return [p.skin, p.lips, p.brow, p.hair, p.top, p.legs, p.shoes, p.sole, mix(p.skin, [0, 0, 0], 0.1), mix(p.skin, p.hair, 0.32), mix(p.legs, [0.02, 0.015, 0.01], 0.75), mix(p.hair, p.skin, 0.1)];
}

// --- outfit rules ----------------------------------------------------------------------

/** Garment coverage and thickness derived from the outfit ids. */
interface Garments {
  /** Sleeve end as a fraction of shoulder→wrist (0 = sleeveless). */
  sleeve: number;
  topThick: number;
  /** 0 = crew neck, 1 = open/V, 2 = tank (low and narrow shoulders), 3 = hood/collar up. */
  neckline: number;
  /** Shirt hem height (fraction of H). */
  hem: number;
  /** Leg garment end as a fraction of hip→ankle (0.45 = shorts, 1 = full length). */
  legEnd: number;
  legThick: number;
  /** Waistband height (fraction of H). */
  waist: number;
  /** Shoe style: 0 trainer, 1 boot, 2 dress shoe. */
  shoe: number;
}

function garments(a: CharacterAppearance): Garments {
  const top = a.outfit.top, legs = a.outfit.legs;
  return {
    sleeve: top === 0 ? 0 : top === 1 ? 0.34 : top === 2 ? 1.0 : top === 3 ? 0.98 : 0.6,
    topThick: top === 3 ? 0.009 : top === 2 ? 0.0055 : 0.0035,
    neckline: top === 0 ? 2 : top === 3 ? 3 : top === 4 ? 1 : 0,
    hem: top === 3 ? 0.5 : 0.505,
    legEnd: legs === 0 ? 0.42 : legs === 3 ? 0.6 : 0.985,
    legThick: legs === 0 ? 0.004 : 0.0045,
    waist: 0.565,
    shoe: a.outfit.shoes % 3,
  };
}

// --- primitive construction ------------------------------------------------------------

const BIG = 1e9;

function aabbOf(shape: Shape, p: Float64Array): Float64Array {
  const box = new Float64Array(6);
  if (shape === Shape.Capsule) {
    const r = Math.max(p[6]!, p[7]!);
    box[0] = Math.min(p[0]!, p[3]!) - r; box[1] = Math.min(p[1]!, p[4]!) - r; box[2] = Math.min(p[2]!, p[5]!) - r;
    box[3] = Math.max(p[0]!, p[3]!) + r; box[4] = Math.max(p[1]!, p[4]!) + r; box[5] = Math.max(p[2]!, p[5]!) + r;
  } else if (shape === Shape.Ellipsoid || shape === Shape.Box) {
    // centre p[0..2], axes u p[3..5], v p[6..8], w p[9..11], extents p[12..14]
    for (let a = 0; a < 3; a++) {
      const ext = Math.abs(p[3 + a]!) * p[12]! + Math.abs(p[6 + a]!) * p[13]! + Math.abs(p[9 + a]!) * p[14]!;
      box[a] = p[a]! - ext;
      box[3 + a] = p[a]! + ext;
    }
  } else {
    box.set([-BIG, -BIG, -BIG, BIG, BIG, BIG]);
  }
  return box;
}

function normalize(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function add(a: V3, b: V3, s = 1): V3 {
  return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
}

/** Orthonormal basis (u, v, w) with v along `up` and w roughly along `fwd`. */
function basis(up: V3, fwd: V3): [V3, V3, V3] {
  const v = normalize(up);
  const u = normalize(cross(v, fwd));
  const w = cross(u, v);
  return [u, v, w];
}

class PrimList {
  readonly prims: Prim[] = [];

  capsule(group: Group, part: Part, a: V3, b: V3, ra: number, rb: number, k: number, boneA: BoneName, boneB: BoneName | null = null, t0 = 0.75, t1 = 1.05, op: Prim['op'] = 'add'): void {
    const p = new Float64Array([a[0], a[1], a[2], b[0], b[1], b[2], ra, rb]);
    this.#push({ shape: Shape.Capsule, p, group, part, k, op, boneA: BONE_INDEX[boneA], boneB: boneB ? BONE_INDEX[boneB] : -1, t0, t1, split: 0 });
  }

  /** Ellipsoid with radii (ru, rv, rw) along an orthonormal basis (u, v, w). */
  ellipsoid(group: Group, part: Part, c: V3, r: V3, k: number, boneA: BoneName, boneB: BoneName | null = null, split = 0, axes: [V3, V3, V3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], op: Prim['op'] = 'add'): void {
    const [u, v, w] = axes;
    const p = new Float64Array([c[0], c[1], c[2], ...u, ...v, ...w, r[0], r[1], r[2]]);
    this.#push({ shape: Shape.Ellipsoid, p, group, part, k, op, boneA: BONE_INDEX[boneA], boneB: boneB ? BONE_INDEX[boneB] : -1, t0: 0, t1: 1, split });
  }

  box(group: Group, part: Part, c: V3, half: V3, radius: number, k: number, boneA: BoneName, boneB: BoneName | null = null, split = 0, axes: [V3, V3, V3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]): void {
    const [u, v, w] = axes;
    const p = new Float64Array([c[0], c[1], c[2], ...u, ...v, ...w, half[0], half[1], half[2], radius]);
    this.#push({ shape: Shape.Box, p, group, part, k, op: 'add', boneA: BONE_INDEX[boneA], boneB: boneB ? BONE_INDEX[boneB] : -1, t0: 0, t1: 1, split });
  }

  /** Clip a group to the side of a plane the normal points away from (keeps n·(p−o) ≤ 0). */
  clip(group: Group, origin: V3, normal: V3, k: number): void {
    const n = normalize(normal);
    const p = new Float64Array([origin[0], origin[1], origin[2], n[0], n[1], n[2]]);
    this.#push({ shape: Shape.HalfSpace, p, group, part: 'hair', k, op: 'clip', boneA: 0, boneB: -1, t0: 0, t1: 1, split: 0 });
  }

  #push(prim: Omit<Prim, 'aabb'>): void {
    this.prims.push({ ...prim, aabb: aabbOf(prim.shape, prim.p) });
  }
}

/** Distance from p to one primitive (and the capsule parameter in `tOut[0]`). */
function evalPrim(pr: Prim, x: number, y: number, z: number, tOut?: Float64Array): number {
  const p = pr.p;
  switch (pr.shape) {
    case Shape.Capsule: {
      if (tOut) tOut[0] = segmentParam(x, y, z, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, p[5]!);
      return capsule(x, y, z, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, p[5]!, p[6]!, p[7]!);
    }
    case Shape.Ellipsoid: {
      const dx = x - p[0]!, dy = y - p[1]!, dz = z - p[2]!;
      const lx = (dx * p[3]! + dy * p[4]! + dz * p[5]!) / p[12]!;
      const ly = (dx * p[6]! + dy * p[7]! + dz * p[8]!) / p[13]!;
      const lz = (dx * p[9]! + dy * p[10]! + dz * p[11]!) / p[14]!;
      const k0 = Math.sqrt(lx * lx + ly * ly + lz * lz);
      const k1 = Math.sqrt((lx / p[12]!) ** 2 + (ly / p[13]!) ** 2 + (lz / p[14]!) ** 2);
      if (tOut) tOut[0] = 0.5 + 0.5 * Math.max(-1, Math.min(1, ly));
      return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(p[12]!, p[13]!, p[14]!);
    }
    case Shape.Box: {
      const dx = x - p[0]!, dy = y - p[1]!, dz = z - p[2]!;
      const r = p[15]!;
      const qx = Math.abs(dx * p[3]! + dy * p[4]! + dz * p[5]!) - p[12]! + r;
      const qy = Math.abs(dx * p[6]! + dy * p[7]! + dz * p[8]!) - p[13]! + r;
      const qz = Math.abs(dx * p[9]! + dy * p[10]! + dz * p[11]!) - p[14]! + r;
      if (tOut) tOut[0] = 0.5;
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
      return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
    }
    default:
      return (x - p[0]!) * p[3]! + (y - p[1]!) * p[4]! + (z - p[2]!) * p[5]!;
  }
}

function boxDistance(b: Float64Array, x: number, y: number, z: number): number {
  const dx = Math.max(b[0]! - x, 0, x - b[3]!);
  const dy = Math.max(b[1]! - y, 0, y - b[4]!);
  const dz = Math.max(b[2]! - z, 0, z - b[5]!);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// --- the body ---------------------------------------------------------------------------

export class BodyModel {
  readonly prims: Prim[];
  readonly groupPrims: Record<Group, Prim[]>;
  readonly groupBox: Record<Group, Float64Array>;
  readonly g: Garments;
  readonly H: number;
  readonly eyes: { left: V3; right: V3; radius: number };
  readonly #margin: number;
  readonly #rig: Rig;

  constructor(readonly appearance: CharacterAppearance, rig: Rig) {
    this.#rig = rig;
    this.g = garments(appearance);
    const d = rig.dims;
    const H = (this.H = d.height);
    this.#margin = 0.02 * H;
    const J = rig.joints;
    const G = d.girth;
    const fem = d.fem;
    const L = new PrimList();
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

    // ---- torso --------------------------------------------------------------------------
    const hipR = lerp(0.088, 0.1, fem) * H * lerp(0.95, 1.12, d.belly * 0.6 + (G - 1));
    L.ellipsoid('torso', 'torso', [0, 0.535 * H, 0.006 * H], [hipR, 0.062 * H, 0.064 * H * G], 0.03 * H, 'hips');
    const waistR = lerp(0.077, 0.066, fem) * H * G;
    L.ellipsoid('torso', 'torso', [0, 0.605 * H, 0.002 * H], [waistR, 0.07 * H, 0.056 * H * G], 0.045 * H, 'spine', 'hips', 0.25);
    const chestW = lerp(0.104, 0.09, fem) * H * lerp(0.94, 1.08, G - 0.86);
    L.ellipsoid('torso', 'torso', [0, 0.712 * H, -0.002 * H], [chestW, 0.09 * H, 0.068 * H * lerp(1, 1.12, G - 1)], 0.045 * H, 'chest', 'spine', 0.2);
    // Shoulder girdle and trapezius.
    const shY = J.upperArmL[1] - 0.006 * H;
    L.capsule('torso', 'torso', [-d.shoulderHalfWidth * 0.82, shY, 0.012 * H], [d.shoulderHalfWidth * 0.82, shY, 0.012 * H], 0.042 * H * G, 0.042 * H * G, 0.035 * H, 'chest');
    L.capsule('torso', 'torso', [-0.045 * H, 0.818 * H, 0.016 * H], [-0.018 * H, 0.843 * H, 0.016 * H], 0.026 * H, 0.022 * H, 0.03 * H, 'chest', 'neck', 0.6, 1.1);
    L.capsule('torso', 'torso', [0.045 * H, 0.818 * H, 0.016 * H], [0.018 * H, 0.843 * H, 0.016 * H], 0.026 * H, 0.022 * H, 0.03 * H, 'chest', 'neck', 0.6, 1.1);
    // Chest shape.
    if (fem > 0.5) {
      for (const s of [-1, 1]) L.ellipsoid('torso', 'torso', [s * 0.042 * H, 0.722 * H, -0.052 * H], [0.044 * H, 0.04 * H * G, 0.038 * H * G], 0.03 * H, 'chest');
    } else {
      for (const s of [-1, 1]) L.ellipsoid('torso', 'torso', [s * 0.047 * H, 0.738 * H, -0.045 * H], [0.052 * H * G, 0.034 * H, 0.028 * H * G], 0.035 * H, 'chest');
    }
    // Glutes.
    for (const s of [-1, 1]) L.ellipsoid('torso', 'torso', [s * 0.043 * H, 0.512 * H, 0.04 * H], [lerp(0.05, 0.056, fem) * H * G, 0.054 * H, 0.046 * H * G], 0.03 * H, 'hips', s < 0 ? 'thighL' : 'thighR', 0.25);
    // Belly for heavier builds.
    if (d.belly > 0) L.ellipsoid('torso', 'torso', [0, 0.6 * H, -0.03 * H], [0.07 * H, 0.06 * H, 0.05 * H * (0.6 + d.belly * 0.6)], 0.05 * H, 'spine', 'hips', 0.3);

    // ---- neck and head --------------------------------------------------------------------
    const neckR = lerp(0.029, 0.025, fem) * H * lerp(0.95, 1.15, G - 0.86);
    L.capsule('head', 'neck', [0, 0.815 * H, 0.016 * H], [0, 0.885 * H, 0.004 * H], neckR, neckR * 0.92, 0.02 * H, 'neck', 'head', 0.6, 1.0);
    const headC: V3 = [0, 0.936 * H, 0.006 * H];
    L.ellipsoid('head', 'head', headC, [0.0425 * H, 0.054 * H, 0.05 * H], 0.02 * H, 'head');
    // Face mass, jaw and chin.
    L.ellipsoid('head', 'head', [0, 0.912 * H, -0.016 * H], [0.037 * H, 0.04 * H, 0.04 * H], 0.016 * H, 'head');
    const jawW = lerp(0.034, 0.03, fem) * H;
    L.capsule('head', 'head', [-jawW, 0.905 * H, 0.004 * H], [-0.012 * H, 0.878 * H, -0.03 * H], 0.011 * H, 0.012 * H, 0.012 * H, 'head');
    L.capsule('head', 'head', [jawW, 0.905 * H, 0.004 * H], [0.012 * H, 0.878 * H, -0.03 * H], 0.011 * H, 0.012 * H, 0.012 * H, 'head');
    L.ellipsoid('head', 'head', [0, 0.879 * H, -0.035 * H], [lerp(0.017, 0.014, fem) * H, 0.011 * H, 0.012 * H], 0.01 * H, 'head');
    // Cheekbones.
    for (const s of [-1, 1]) L.ellipsoid('head', 'head', [s * 0.026 * H, 0.925 * H, -0.035 * H], [0.013 * H, 0.009 * H, 0.012 * H], 0.01 * H, 'head');
    // Brow ridge.
    L.capsule('head', 'head', [-0.024 * H, 0.948 * H, -0.043 * H], [0.024 * H, 0.948 * H, -0.043 * H], lerp(0.008, 0.006, fem) * H, lerp(0.008, 0.006, fem) * H, 0.012 * H, 'head');
    // Nose: bridge, tip and wings.
    L.capsule('head', 'head', [0, 0.944 * H, -0.049 * H], [0, 0.917 * H, -0.06 * H], 0.0042 * H, 0.0062 * H, 0.007 * H, 'head');
    for (const s of [-1, 1]) L.ellipsoid('head', 'head', [s * 0.0065 * H, 0.914 * H, -0.053 * H], [0.0052 * H, 0.0045 * H, 0.005 * H], 0.005 * H, 'head');
    // Lips.
    L.ellipsoid('head', 'lips', [0, 0.899 * H, -0.0485 * H], [0.0125 * H, 0.0032 * H, 0.0055 * H], 0.005 * H, 'head');
    L.ellipsoid('head', 'lips', [0, 0.8935 * H, -0.0465 * H], [0.0115 * H, lerp(0.0034, 0.004, fem) * H, 0.0055 * H], 0.005 * H, 'head');
    // Ears.
    for (const s of [-1, 1]) L.ellipsoid('head', 'head', [s * 0.0435 * H, 0.93 * H, 0.008 * H], [0.0055 * H, 0.016 * H, 0.01 * H], 0.004 * H, 'head', null, 0, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    // Eyes sit in shallow sockets under the brow; the eyeballs are separate meshes.
    const eyeR = 0.0068 * H;
    const eyeY = 0.9365 * H, eyeZ = -0.04 * H, eyeX = 0.0175 * H;
    this.eyes = { left: [-eyeX, eyeY, eyeZ], right: [eyeX, eyeY, eyeZ], radius: eyeR };
    for (const s of [-1, 1]) L.ellipsoid('head', 'head', [s * eyeX, eyeY, eyeZ - 0.001 * H], [eyeR * 1.35, eyeR * 1.05, eyeR * 1.1], 0.006 * H, 'head', null, 0, undefined, 'sub');
    // Upper lids.
    for (const s of [-1, 1]) L.ellipsoid('head', 'lid', [s * eyeX, eyeY + eyeR * 0.28, eyeZ + eyeR * 0.05], [eyeR * 1.18, eyeR * 0.7, eyeR * 1.08], 0.002 * H, 'head');

    // ---- arms -----------------------------------------------------------------------------
    for (const side of [-1, 1] as const) {
      const s = side < 0 ? 'L' : 'R';
      const grp: Group = side < 0 ? 'armL' : 'armR';
      const shoulder = J[`upperArm${s}` as BoneName], elbow = J[`forearm${s}` as BoneName], wrist = J[`hand${s}` as BoneName];
      const armG = lerp(0.92, 1.18, G - 0.86) * lerp(1, 0.9, fem);
      // Deltoid cap.
      L.ellipsoid(grp, 'upperArm', [shoulder[0] + side * 0.004 * H, shoulder[1] - 0.004 * H, shoulder[2]], [0.038 * H * armG, 0.042 * H, 0.04 * H * armG], 0.02 * H, `upperArm${s}` as BoneName, `clavicle${s}` as BoneName, 0.3);
      L.capsule(grp, 'upperArm', shoulder, elbow, 0.034 * H * armG, 0.025 * H * armG, 0.02 * H, `upperArm${s}` as BoneName, `forearm${s}` as BoneName, 0.72, 1.06);
      // Forearm with a little muscle near the elbow.
      L.capsule(grp, 'forearm', elbow, wrist, 0.026 * H * armG, 0.0175 * H * armG, 0.018 * H, `forearm${s}` as BoneName, `hand${s}` as BoneName, 0.86, 1.08);
      const dir = normalize([wrist[0] - elbow[0], wrist[1] - elbow[1], wrist[2] - elbow[2]]);
      L.ellipsoid(grp, 'forearm', add(elbow, dir, 0.035 * H), [0.026 * H * armG, 0.045 * H, 0.024 * H * armG], 0.02 * H, `forearm${s}` as BoneName, null, 0, basis(dir, [0, 0, -1]));
      this.#hand(L, grp, side, wrist, dir, `hand${s}` as BoneName, H);
    }

    // ---- legs -------------------------------------------------------------------------------
    for (const side of [-1, 1] as const) {
      const s = side < 0 ? 'L' : 'R';
      const grp: Group = side < 0 ? 'legL' : 'legR';
      const hip = J[`thigh${s}` as BoneName], knee = J[`shin${s}` as BoneName], ankle = J[`foot${s}` as BoneName];
      const legG = lerp(0.92, 1.16, G - 0.86) * lerp(1, 1.04, fem);
      L.capsule(grp, 'thigh', [hip[0] * 1.05, hip[1] + 0.012 * H, hip[2]], knee, 0.062 * H * legG, 0.036 * H * legG, 0.03 * H, `thigh${s}` as BoneName, `shin${s}` as BoneName, 0.78, 1.05);
      // Quadriceps bulk at the front of the thigh, inner thigh.
      L.ellipsoid(grp, 'thigh', [hip[0] * 0.96, lerp(hip[1], knee[1], 0.42), -0.018 * H], [0.045 * H * legG, 0.085 * H, 0.04 * H * legG], 0.025 * H, `thigh${s}` as BoneName);
      // Knee cap.
      L.ellipsoid(grp, 'shin', [knee[0], knee[1] + 0.006 * H, knee[2] - 0.022 * H], [0.024 * H, 0.026 * H, 0.016 * H], 0.012 * H, `shin${s}` as BoneName, `thigh${s}` as BoneName, 0.5);
      L.capsule(grp, 'shin', knee, ankle, 0.035 * H * legG, 0.021 * H * legG, 0.02 * H, `shin${s}` as BoneName, `foot${s}` as BoneName, 0.9, 1.1);
      // Calf.
      L.ellipsoid(grp, 'shin', [knee[0] * 1.02, lerp(knee[1], ankle[1], 0.3), 0.014 * H], [0.034 * H * legG, 0.065 * H, 0.032 * H * legG], 0.02 * H, `shin${s}` as BoneName);
      this.#shoe(L, grp, side, ankle, J[`toe${s}` as BoneName], s, H);
    }

    // ---- hair and facial hair --------------------------------------------------------------
    this.#hair(L, headC, H);
    this.#beard(L, H);

    this.prims = L.prims;
    this.groupPrims = Object.fromEntries(GROUPS.map((g) => [g, this.prims.filter((p) => p.group === g)])) as Record<Group, Prim[]>;
    this.groupBox = {} as Record<Group, Float64Array>;
    for (const g of GROUPS) {
      const b = new Float64Array([BIG, BIG, BIG, -BIG, -BIG, -BIG]);
      for (const pr of this.groupPrims[g]) {
        if (pr.op !== 'add') continue;
        for (let a = 0; a < 3; a++) {
          b[a] = Math.min(b[a]!, pr.aabb[a]! - pr.k);
          b[3 + a] = Math.max(b[3 + a]!, pr.aabb[3 + a]! + pr.k);
        }
      }
      this.groupBox[g] = b;
    }
  }

  #hand(L: PrimList, grp: Group, side: number, wrist: V3, dir: V3, bone: BoneName, H: number): void {
    // Hand frame: d along the arm, f forward (thumb side), n towards the palm (medial).
    const [u, dv, f] = basis(dir, [0, 0, -1]);
    void u;
    const n = normalize(cross(f, dv));
    const palmN: V3 = side < 0 ? [-n[0], -n[1], -n[2]] : n;
    const palmC = add(wrist, dv, 0.032 * H);
    L.box(grp, 'hand', palmC, [0.0075 * H, 0.03 * H, 0.0225 * H], 0.0065 * H, 0.008 * H, bone, null, 0, [palmN, dv, f]);
    // Four fingers, slightly curled towards the palm.
    const knuckle = add(palmC, dv, 0.028 * H);
    for (let i = 0; i < 4; i++) {
      const off = (i - 1.5) * 0.0105 * H;
      const len = [0.042, 0.047, 0.045, 0.036][i]! * H;
      const base = add(add(knuckle, f, off), dv, i === 0 || i === 3 ? -0.003 * H : 0);
      const mid = add(add(base, dv, len * 0.55), palmN, len * 0.12);
      const tip = add(add(mid, dv, len * 0.4), palmN, len * 0.28);
      L.capsule(grp, 'hand', base, mid, 0.0052 * H, 0.0047 * H, 0.003 * H, bone);
      L.capsule(grp, 'hand', mid, tip, 0.0047 * H, 0.0039 * H, 0.002 * H, bone);
    }
    // Thumb from the base of the palm, forward and down.
    const tb = add(add(palmC, f, 0.018 * H), dv, -0.014 * H);
    const tm = add(add(add(tb, f, 0.016 * H), dv, 0.022 * H), palmN, 0.006 * H);
    const tt = add(add(tm, dv, 0.02 * H), palmN, 0.007 * H);
    L.capsule(grp, 'hand', tb, tm, 0.0072 * H, 0.006 * H, 0.006 * H, bone);
    L.capsule(grp, 'hand', tm, tt, 0.0058 * H, 0.0048 * H, 0.002 * H, bone);
  }

  #shoe(L: PrimList, grp: Group, side: number, ankle: V3, toe: V3, s: string, H: number): void {
    void side;
    const footB = `foot${s}` as BoneName, toeB = `toe${s}` as BoneName;
    const style = this.g.shoe;
    const x = ankle[0];
    const heelZ = ankle[2] + 0.034 * H, tipZ = toe[2] - 0.05 * H;
    const midZ = (heelZ + tipZ) / 2, halfL = (heelZ - tipZ) / 2;
    const w = style === 2 ? 0.026 * H : 0.029 * H;
    // Sole.
    L.box(grp, 'foot', [x, 0.0075 * H, midZ], [w, 0.0075 * H, halfL], 0.007 * H, 0.004 * H, footB, toeB, 0.35);
    // Upper over the instep and toe box.
    L.ellipsoid(grp, 'foot', [x, 0.03 * H, ankle[2] - 0.012 * H], [w * 0.92, 0.024 * H, 0.05 * H], 0.012 * H, footB);
    L.ellipsoid(grp, 'foot', [x, 0.02 * H, toe[2] - 0.012 * H], [w * 0.95, 0.017 * H, 0.04 * H], 0.012 * H, toeB, footB, 0.25);
    // Heel counter and collar (boots go higher).
    const collarTop = style === 1 ? 0.11 * H : 0.055 * H;
    L.capsule(grp, 'foot', [x, 0.024 * H, ankle[2] + 0.018 * H], [x, collarTop, ankle[2] + 0.004 * H], 0.027 * H, style === 1 ? 0.03 * H : 0.026 * H, 0.012 * H, footB, `shin${s}` as BoneName, 0.6, 1.0);
  }

  #hair(L: PrimList, headC: V3, H: number): void {
    const style = this.appearance.hairStyle;
    if (style <= 0) return;
    const cx = headC[0], cy = headC[1], cz = headC[2];
    const r: V3 = [0.0425 * H, 0.054 * H, 0.05 * H];
    const grow = (t: number): V3 => [r[0] + t, r[1] + t, r[2] + t];
    const hairline = (frontY: number, backY: number) => {
      // Plane through the forehead hairline sloping down to the nape: keep the side above it.
      const o: V3 = [0, frontY, -0.05 * H];
      const back: V3 = [0, backY, 0.055 * H];
      const along = normalize([0, back[1] - o[1], back[2] - o[2]]);
      const nrm = normalize(cross(along, [1, 0, 0]));
      L.clip('hair', o, [-nrm[0], -nrm[1], -nrm[2]], 0.004 * H);
      // Keep hair off the face and ears: clip planes at the temples.
    };
    switch (style % 7) {
      case 1: // short crop
        L.ellipsoid('hair', 'hair', [cx, cy + 0.002 * H, cz + 0.001 * H], grow(0.0035 * H), 0.004 * H, 'head');
        hairline(0.962 * H, 0.9 * H);
        break;
      case 2: // textured top, short sides
        L.ellipsoid('hair', 'hair', [cx, cy + 0.002 * H, cz + 0.001 * H], grow(0.003 * H), 0.004 * H, 'head');
        L.ellipsoid('hair', 'hair', [cx, cy + 0.03 * H, cz - 0.012 * H], [0.034 * H, 0.03 * H, 0.04 * H], 0.012 * H, 'head');
        hairline(0.963 * H, 0.905 * H);
        break;
      case 3: // shoulder length
        L.ellipsoid('hair', 'hair', [cx, cy + 0.004 * H, cz + 0.004 * H], grow(0.007 * H), 0.006 * H, 'head');
        L.ellipsoid('hair', 'hair', [cx, cy - 0.05 * H, cz + 0.022 * H], [0.05 * H, 0.07 * H, 0.032 * H], 0.02 * H, 'head');
        hairline(0.965 * H, 0.82 * H);
        L.clip('hair', [0, 0.95 * H, -0.03 * H], [0, -0.35, -1], 0.004 * H);
        break;
      case 4: // bun
        L.ellipsoid('hair', 'hair', [cx, cy + 0.002 * H, cz + 0.001 * H], grow(0.003 * H), 0.004 * H, 'head');
        L.ellipsoid('hair', 'hair', [cx, cy + 0.035 * H, cz + 0.05 * H], [0.022 * H, 0.02 * H, 0.02 * H], 0.008 * H, 'head');
        hairline(0.963 * H, 0.9 * H);
        break;
      case 5: // curls
        L.ellipsoid('hair', 'hair', [cx, cy + 0.012 * H, cz + 0.004 * H], [r[0] * 1.32, r[1] * 1.12, r[2] * 1.24], 0.008 * H, 'head');
        hairline(0.962 * H, 0.89 * H);
        break;
      default: // buzz
        L.ellipsoid('hair', 'hair', [cx, cy + 0.001 * H, cz], grow(0.0015 * H), 0.003 * H, 'head');
        hairline(0.96 * H, 0.9 * H);
    }
  }

  #beard(L: PrimList, H: number): void {
    const fh = this.appearance.facialHair;
    if (this.appearance.bodyType === 'feminine' || fh <= 1) return;
    if (fh === 4) {
      // Moustache only.
      L.capsule('beard', 'beard', [-0.013 * H, 0.903 * H, -0.049 * H], [0.013 * H, 0.903 * H, -0.049 * H], 0.0035 * H, 0.0035 * H, 0.002 * H, 'head');
      return;
    }
    const t = fh === 2 ? 0.003 * H : 0.007 * H;
    const jawW = 0.034 * H;
    L.capsule('beard', 'beard', [-jawW, 0.906 * H, 0.006 * H], [-0.011 * H, 0.876 * H, -0.031 * H], 0.011 * H + t, 0.013 * H + t, 0.01 * H, 'head');
    L.capsule('beard', 'beard', [jawW, 0.906 * H, 0.006 * H], [0.011 * H, 0.876 * H, -0.031 * H], 0.011 * H + t, 0.013 * H + t, 0.01 * H, 'head');
    L.ellipsoid('beard', 'beard', [0, 0.879 * H, -0.035 * H], [0.018 * H + t, 0.012 * H + t, 0.013 * H + t], 0.01 * H, 'head');
    L.capsule('beard', 'beard', [-0.012 * H, 0.902 * H, -0.0485 * H], [0.012 * H, 0.902 * H, -0.0485 * H], 0.003 * H + t * 0.3, 0.003 * H + t * 0.3, 0.004 * H, 'head');
    // Never cover the lips or the cheeks above the beard line.
    L.clip('beard', [0, 0.912 * H, 0], [0, 1, -0.25], 0.003 * H);
  }

  // ---- field evaluation -----------------------------------------------------------------

  /** Distance of one group (garment offsets included), or a lower bound when far away. */
  groupDistance(g: Group, x: number, y: number, z: number): number {
    const box = this.groupBox[g];
    const far = boxDistance(box, x, y, z);
    if (far > this.#margin) return far;
    let d = BIG;
    let clipD = -BIG;
    const m = this.#margin;
    for (const pr of this.groupPrims[g]) {
      if (pr.op === 'clip') {
        clipD = Math.max(clipD, evalPrim(pr, x, y, z));
        continue;
      }
      const b = pr.aabb;
      const e = Math.max(pr.k, m);
      if (x < b[0]! - e || x > b[3]! + e || y < b[1]! - e || y > b[4]! + e || z < b[2]! - e || z > b[5]! + e) continue;
      const di = evalPrim(pr, x, y, z);
      if (pr.op === 'sub') d = ssub(d, di, pr.k);
      else d = d === BIG ? di : smin(d, di, pr.k);
    }
    if (d === BIG) return Math.max(far, m);
    if (clipD > -BIG) d = Math.max(d, clipD);
    return d - this.#garmentOffset(g, x, y, z);
  }

  /** Garment thickness at a point of a group (soft hems). */
  #garmentOffset(g: Group, x: number, y: number, z: number): number {
    const H = this.H, gm = this.g;
    switch (g) {
      case 'torso': {
        const top = gm.topThick * H * smoothstep(gm.hem * H - 0.006 * H, gm.hem * H + 0.004 * H, y) * this.#necklineMask(x, y, z);
        const legs = gm.legThick * H * (1 - smoothstep(gm.waist * H, gm.waist * H + 0.006 * H, y));
        return Math.max(top, legs);
      }
      case 'armL':
      case 'armR': {
        if (gm.sleeve <= 0) return 0;
        const t = this.armParam(g === 'armL' ? 'L' : 'R', x, y, z);
        return gm.topThick * H * (1 - smoothstep(gm.sleeve - 0.025, gm.sleeve, t));
      }
      case 'legL':
      case 'legR': {
        const t = this.legParam(g === 'legL' ? 'L' : 'R', x, y, z);
        return gm.legThick * H * (1 - smoothstep(gm.legEnd - 0.02, gm.legEnd, t));
      }
      case 'head': {
        if (gm.neckline !== 3) return 0;
        // Hoodie collar around the neck.
        return 0.008 * H * (1 - smoothstep(0.835 * H, 0.85 * H, y)) * smoothstep(0.8 * H, 0.81 * H, y);
      }
      default:
        return 0;
    }
  }

  /** 1 where the top covers the torso, 0 in the neck opening. */
  #necklineMask(x: number, y: number, z: number): number {
    const H = this.H, n = this.g.neckline;
    if (n === 3) return 1;
    // Neck opening: an ellipse around the neck base, lower at the front for V and tank tops.
    const depth = n === 0 ? 0.008 : n === 1 ? 0.045 : 0.06;
    const frontDrop = z < 0 ? depth * H * Math.min(1, -z / (0.05 * H)) : 0;
    const openY = 0.818 * H - frontDrop;
    const neckX = n === 2 ? 0.07 * H : 0.04 * H;
    const above = smoothstep(openY - 0.004 * H, openY + 0.004 * H, y);
    const insideX = 1 - smoothstep(neckX - 0.006 * H, neckX + 0.006 * H, Math.abs(x));
    let mask = 1 - above * insideX;
    if (n === 2) {
      // Tank top: bare shoulders outside the straps.
      const strap = 1 - smoothstep(0.06 * H, 0.075 * H, Math.abs(x));
      mask *= 1 - smoothstep(0.765 * H, 0.775 * H, y) * (1 - strap);
    }
    return mask;
  }

  /** Arm parameter: 0 at the shoulder, 1 at the wrist. */
  armParam(s: 'L' | 'R', x: number, y: number, z: number): number {
    const J = this.#rig.joints;
    const a = J[`upperArm${s}`], b = J[`forearm${s}`], c = J[`hand${s}`];
    const t1 = segmentParam(x, y, z, a[0], a[1], a[2], b[0], b[1], b[2]);
    const t2 = segmentParam(x, y, z, b[0], b[1], b[2], c[0], c[1], c[2]);
    const l1 = this.#rig.dims.upperArm, l2 = this.#rig.dims.forearm;
    const d1 = capsule(x, y, z, a[0], a[1], a[2], b[0], b[1], b[2], 0, 0);
    const d2 = capsule(x, y, z, b[0], b[1], b[2], c[0], c[1], c[2], 0, 0);
    if (d1 <= d2) return (t1 * l1) / (l1 + l2);
    return (l1 + t2 * l2) / (l1 + l2);
  }

  /** Leg parameter: 0 at the hip joint, 1 at the ankle. */
  legParam(s: 'L' | 'R', x: number, y: number, z: number): number {
    const J = this.#rig.joints;
    const hip = J[`thigh${s}`], ankle = J[`foot${s}`];
    void x;
    void z;
    return Math.min(1.2, Math.max(0, (hip[1] - y) / (hip[1] - ankle[1])));
  }

  readonly sdf = (x: number, y: number, z: number): number => {
    const torso = this.groupDistance('torso', x, y, z);
    const k = this.H;
    const head = this.groupDistance('head', x, y, z);
    let d = smin(torso, head, 0.022 * k);
    const armL = this.groupDistance('armL', x, y, z);
    if (armL < 0.06 * k) d = Math.min(d, smin(torso, armL, 0.026 * k));
    const armR = this.groupDistance('armR', x, y, z);
    if (armR < 0.06 * k) d = Math.min(d, smin(torso, armR, 0.026 * k));
    const legL = this.groupDistance('legL', x, y, z);
    if (legL < 0.08 * k) d = Math.min(d, smin(torso, legL, 0.03 * k));
    const legR = this.groupDistance('legR', x, y, z);
    if (legR < 0.08 * k) d = Math.min(d, smin(torso, legR, 0.03 * k));
    d = Math.min(d, armL, armR, legL, legR);
    if (this.groupPrims.hair.length) d = Math.min(d, this.groupDistance('hair', x, y, z));
    if (this.groupPrims.beard.length) d = Math.min(d, this.groupDistance('beard', x, y, z));
    return d;
  };

  bounds(cell: number): { min: [number, number, number]; max: [number, number, number]; cell: number } {
    const min: [number, number, number] = [BIG, BIG, BIG], max: [number, number, number] = [-BIG, -BIG, -BIG];
    for (const g of GROUPS) {
      const b = this.groupBox[g];
      if (b[0]! > b[3]!) continue;
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a]!, b[a]!);
        max[a] = Math.max(max[a]!, b[3 + a]!);
      }
    }
    for (let a = 0; a < 3; a++) {
      min[a] = min[a]! - 0.02 * this.H - 2 * cell;
      max[a] = max[a]! + 0.02 * this.H + 2 * cell;
    }
    return { min, max, cell };
  }

  // ---- skinning and colour ---------------------------------------------------------------

  /** Height band where the separate head mesh takes over from the body mesh. */
  get headCut(): number {
    return 0.853 * this.H;
  }

  /** Body field with the head, hair and beard pulled 3 mm inward above the neck, where the finer head mesh covers them. */
  readonly bodySdf = (x: number, y: number, z: number): number => {
    const H = this.H;
    const shrink = 0.003 * H * smoothstep(this.headCut, this.headCut + 0.01 * H, y);
    if (shrink <= 0) return this.sdf(x, y, z);
    const torso = this.groupDistance('torso', x, y, z);
    let d = smin(torso, this.groupDistance('head', x, y, z) + shrink, 0.022 * H);
    if (this.groupPrims.hair.length) d = Math.min(d, this.groupDistance('hair', x, y, z) + shrink);
    if (this.groupPrims.beard.length) d = Math.min(d, this.groupDistance('beard', x, y, z) + shrink);
    for (const g of ['armL', 'armR'] as const) {
      const a = this.groupDistance(g, x, y, z);
      d = Math.min(d, a < 0.06 * H ? smin(torso, a, 0.026 * H) : a);
    }
    return d;
  };

  /** Head-only field (head, neck, hair, beard) for the fine head mesh. */
  readonly headSdf = (x: number, y: number, z: number): number => {
    let d = this.groupDistance('head', x, y, z);
    if (this.groupPrims.hair.length) d = Math.min(d, this.groupDistance('hair', x, y, z));
    if (this.groupPrims.beard.length) d = Math.min(d, this.groupDistance('beard', x, y, z));
    return d;
  };

  headBounds(cell: number): { min: [number, number, number]; max: [number, number, number]; cell: number } {
    const min: [number, number, number] = [BIG, BIG, BIG], max: [number, number, number] = [-BIG, -BIG, -BIG];
    for (const g of ['head', 'hair', 'beard'] as const) {
      const b = this.groupBox[g];
      if (b[0]! > b[3]!) continue;
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a]!, b[a]!);
        max[a] = Math.max(max[a]!, b[3 + a]!);
      }
    }
    for (let a = 0; a < 3; a++) {
      min[a] = min[a]! - 2 * cell;
      max[a] = max[a]! + 2 * cell;
    }
    min[1] = this.headCut;
    return { min, max, cell };
  }

  /**
   * Mesh one part at the given cell size and compute skin weights, material regions and
   * baked ambient occlusion. 'full' is the whole character in one mesh (distant LODs);
   * 'body' + 'head' together give the detailed character with a finer face.
   */
  build(cell: number, part: 'full' | 'body' | 'head' = 'full'): BodyMesh {
    const f = part === 'head' ? this.headSdf : part === 'body' ? this.bodySdf : this.sdf;
    const mesh = surfaceNets(f, part === 'head' ? this.headBounds(cell) : this.bounds(cell), 2, part === 'head' ? 1 : 3);
    const nv = mesh.positions.length / 3;
    const skinIndex = new Uint16Array(nv * 4);
    const skinWeight = new Float32Array(nv * 4);
    const region = new Float32Array(nv);
    const ao = new Float32Array(nv);
    const boneW = new Float64Array(32);
    const tOut = new Float64Array(1);
    const H = this.H;
    const R = 0.024 * H;
    const m = this.#margin;
    for (let v = 0; v < nv; v++) {
      const x = mesh.positions[v * 3]!, y = mesh.positions[v * 3 + 1]!, z = mesh.positions[v * 3 + 2]!;
      boneW.fill(0);
      // Nearest primitive (additive prims) for the influence falloff and the region.
      let dmin = BIG;
      let best: Prim | null = null;
      for (const pr of this.prims) {
        if (pr.op !== 'add') continue;
        const b = pr.aabb;
        if (x < b[0]! - m || x > b[3]! + m || y < b[1]! - m || y > b[4]! + m || z < b[2]! - m || z > b[5]! + m) continue;
        const di = evalPrim(pr, x, y, z);
        if (di < dmin) {
          dmin = di;
          best = pr;
        }
      }
      for (const pr of this.prims) {
        if (pr.op !== 'add') continue;
        const b = pr.aabb;
        if (x < b[0]! - R || x > b[3]! + R || y < b[1]! - R || y > b[4]! + R || z < b[2]! - R || z > b[5]! + R) continue;
        // Limbs never borrow weights from other limbs across a gap (only via the torso).
        if (best && pr.group !== best.group && pr.group !== 'torso' && best.group !== 'torso' && pr.group !== 'hair' && best.group !== 'hair' && pr.group !== 'beard' && best.group !== 'beard') continue;
        const di = evalPrim(pr, x, y, z, tOut);
        const fall = 1 - (di - dmin) / R;
        if (fall <= 0) continue;
        const w = fall * fall;
        if (pr.boneB < 0) boneW[pr.boneA] += w;
        else if (pr.shape === Shape.Capsule) {
          const tb = smoothstep(pr.t0, pr.t1, tOut[0]!);
          boneW[pr.boneA] += w * (1 - tb);
          boneW[pr.boneB] += w * tb;
        } else {
          boneW[pr.boneA] += w * (1 - pr.split);
          boneW[pr.boneB] += w * pr.split;
        }
      }
      let total = 0;
      for (let sl = 0; sl < 4; sl++) {
        let bi = -1, bw = 0;
        for (let i = 0; i < boneW.length; i++) if (boneW[i]! > bw) { bw = boneW[i]!; bi = i; }
        if (bi < 0) break;
        skinIndex[v * 4 + sl] = bi;
        skinWeight[v * 4 + sl] = bw;
        total += bw;
        boneW[bi] = 0;
      }
      if (total <= 0) {
        skinIndex[v * 4] = best ? best.boneA : 0;
        skinWeight[v * 4] = 1;
      } else for (let sl = 0; sl < 4; sl++) skinWeight[v * 4 + sl] = skinWeight[v * 4 + sl]! / total;
      region[v] = this.#region(best, x, y, z);
      // Ambient occlusion from the field itself: how much the body crowds the normal.
      const nx = mesh.normals[v * 3]!, ny = mesh.normals[v * 3 + 1]!, nz = mesh.normals[v * 3 + 2]!;
      let occ = 0;
      let wsum = 0;
      for (let i = 1; i <= 5; i++) {
        const hDist = 0.012 * H * i;
        const dd = this.sdf(x + nx * hDist, y + ny * hDist, z + nz * hDist);
        const wgt = 1 / i;
        occ += wgt * Math.max(0, hDist - dd) / hDist;
        wsum += wgt;
      }
      ao[v] = Math.max(0.25, 1 - 1.4 * (occ / wsum));
    }
    return { ...mesh, skinIndex, skinWeight, region, ao, eyes: this.eyes };
  }

  #region(best: Prim | null, x: number, y: number, z: number): number {
    const H = this.H, gm = this.g;
    if (!best) return REGION.Skin;
    switch (best.part) {
      case 'hair':
        return REGION.Hair;
      case 'beard':
        return REGION.Beard;
      case 'lips':
        return REGION.Lips;
      case 'lid':
        return REGION.Lid;
      case 'head': {
        // Eyebrows: an arched band on the brow ridge.
        const browY = 0.952 * H;
        if (z < -0.035 * H && Math.abs(x) > 0.006 * H && Math.abs(x) < 0.032 * H) {
          const arch = Math.abs(y - (browY + 0.0022 * H * Math.sin((Math.abs(x) / (0.032 * H)) * Math.PI)));
          if (arch < 0.0034 * H) return REGION.Brow;
        }
        if (this.appearance.bodyType === 'masculine' && this.appearance.facialHair === 1 && y < 0.905 * H && y > 0.866 * H && z < 0.01 * H) return REGION.Stubble;
        return REGION.Skin;
      }
      case 'neck':
        return gm.neckline === 3 && y < 0.85 * H ? REGION.Top : REGION.Skin;
      case 'torso': {
        if (y > gm.hem * H - 0.002 * H && this.#necklineMask(x, y, z) > 0.5) return REGION.Top;
        if (y < gm.waist * H + 0.004 * H) {
          if (gm.legEnd > 0.5 && Math.abs(y - (gm.waist * H - 0.006 * H)) < 0.006 * H) return REGION.Belt;
          return REGION.Legs;
        }
        return REGION.Skin;
      }
      case 'upperArm':
      case 'forearm':
        return gm.sleeve > 0 && this.armParam(x < 0 ? 'L' : 'R', x, y, z) < gm.sleeve ? REGION.Top : REGION.Skin;
      case 'hand':
        return REGION.Skin;
      case 'thigh':
      case 'shin':
        return this.legParam(x < 0 ? 'L' : 'R', x, y, z) < gm.legEnd ? REGION.Legs : REGION.Skin;
      case 'foot':
        return y < 0.0135 * H ? REGION.Sole : REGION.Shoes;
      default:
        return REGION.Skin;
    }
  }
}

/** Stable cache key for an appearance's body shape (colours excluded). */
export function shapeKey(a: CharacterAppearance): string {
  const q = (v: number) => Math.round(v * 20);
  return [a.bodyType, q(a.height), q(a.build), a.hairStyle, a.facialHair, a.outfit.top, a.outfit.legs, a.outfit.shoes].join(':');
}
