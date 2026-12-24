import {
  BufferAttribute, Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, Sphere, Vector3,
} from 'three/webgpu';
import type { BufferGeometry } from 'three/webgpu';
import { Fn, attribute, cos, mix, normalLocal, positionLocal, sin, time, varying, vec3 } from 'three/tsl';
import { TAU, clamp } from '../core/math.ts';
import { Rng, makeNoise2 } from '../core/rng.ts';
import type { Level } from '../sim/types.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { Node, PaperMaterial, PaperWorld } from './paper.ts';
import { lantern, tuft } from './scenery.ts';
import type { Placement } from './scenery.ts';
import type { Scorch } from './scorch.ts';

const FLOATS = 8;

/**
 * Many copies of one shape, each with a place, a turn, a size and a tint. Unlike an InstancedMesh, any number of these
 * share one material and so one shader, and a patch can be filled again with other plants while the game runs.
 */
export class Patch {
  readonly mesh: Mesh;
  private readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometry = new InstancedBufferGeometry();

  constructor(shape: BufferGeometry, material: Node, capacity: number, name: string) {
    this.data = new Float32Array(capacity * FLOATS);
    this.buffer = new InstancedInterleavedBuffer(this.data, FLOATS);
    for (const k of Object.keys(shape.attributes)) this.geometry.setAttribute(k, shape.getAttribute(k) as BufferAttribute);
    this.geometry.setAttribute('root', new InterleavedBufferAttribute(this.buffer, 4, 0));
    this.geometry.setAttribute('leaf', new InterleavedBufferAttribute(this.buffer, 4, 4));
    this.geometry.instanceCount = 0;
    this.geometry.boundingSphere = new Sphere();
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.receiveShadow = true;
    this.mesh.name = name;
  }

  /** `reach` is how far a plant of size 1 sticks out from its root. */
  fill(list: readonly Placement[], reach: number): this {
    const n = Math.min(list.length, this.data.length / FLOATS), low = new Vector3(Infinity, Infinity, Infinity), high = new Vector3(-Infinity, -Infinity, -Infinity), d = this.data;
    for (let i = 0; i < n; i++) {
      const p = list[i]!, r = reach * p.s;
      d[i * 8] = p.x; d[i * 8 + 1] = p.y; d[i * 8 + 2] = p.z; d[i * 8 + 3] = p.s;
      d[i * 8 + 4] = p.tint[0] ** 2.2; d[i * 8 + 5] = p.tint[1] ** 2.2; d[i * 8 + 6] = p.tint[2] ** 2.2; d[i * 8 + 7] = p.ry;
      low.set(Math.min(low.x, p.x - r), Math.min(low.y, p.y - 1), Math.min(low.z, p.z - r));
      high.set(Math.max(high.x, p.x + r), Math.max(high.y, p.y + r), Math.max(high.z, p.z + r));
    }
    const s = this.geometry.boundingSphere!;
    if (n > 0) { s.center.addVectors(low, high).multiplyScalar(0.5); s.radius = low.distanceTo(high) / 2; } else s.radius = -1;
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    this.buffer.needsUpdate = true;
    return this;
  }
}

interface PlantOptions {
  /** Height at which the bend is measured, and how far it goes. Nothing means it stands stiff. */
  height?: number; bend?: number;
  /** How much of its height a fire leaves standing. */
  stub?: number;
  double?: boolean; crease?: number; peep?: boolean;
}

/** Paper for `Patch`: turns and places each copy, leans it with the wind, and blackens it where the ground has burnt. */
function plantPaper(world: PaperWorld, scorch: Scorch, o: PlantOptions): PaperMaterial {
  const root = attribute('root', 'vec4') as Node, leaf = attribute('leaf', 'vec4') as Node;
  const burnt = scorch.foot(root.xz).r as Node;
  const position = Fn(() => {
    const c = cos(leaf.w), s = sin(leaf.w), n = (normalLocal as Node).toVar() as Node, p = (positionLocal as Node).toVar() as Node;
    normalLocal.assign(vec3(n.x.mul(c).add(n.z.mul(s)), n.y, n.z.mul(c).sub(n.x.mul(s))));
    const size = root.w as Node, tall = p.y.mul(mix(1, o.stub ?? 0.86, burnt)).toVar() as Node;
    const at = vec3(p.x.mul(c).add(p.z.mul(s)), tall, p.z.mul(c).sub(p.x.mul(s))).mul(size).toVar() as Node;
    if (o.bend) {
      const k = tall.div(o.height ?? 1).clamp(0, 1.4) as Node, phase = root.x.mul(1.7).add(root.z.mul(2.9)) as Node;
      const gust = sin(time.mul(1.7).add(phase)).mul(0.35).add(sin(time.mul(3.9).add(phase.mul(2.3))).mul(0.14)).add(0.55) as Node;
      const lean = k.mul(k).mul(o.bend).mul(gust).mul(size) as Node;
      at.x.addAssign(world.wind.x.mul(lean)); at.z.addAssign(world.wind.y.mul(lean));
    }
    return at.add(root.xyz);
  })();
  const color = varying(mix((attribute('tone', 'vec4') as Node).rgb.pow(vec3(2.2)).mul(leaf.rgb), vec3(0.02, 0.018, 0.02), burnt.mul(1.6).clamp(0, 0.97)));
  return paperMaterial(world, { position, color, double: o.double ?? false, creaseWidth: o.crease ?? 0.014, peep: o.peep ?? false });
}

const build = (draw: (m: PaperMesh) => void): BufferGeometry => { const m = new PaperMesh(); draw(m); return m.build(); };

/** Low, spreading, and made of rosettes: paper blossom on a crooked trunk. */
function blossom(m: PaperMesh): void {
  const rng = new Rng(88), bark = (): Rgb => shade(PAPER.umber, 1 + rng.signed() * 0.08);
  m.tube([{ y: -0.3, rx: 0.24 }, { y: 1, rx: 0.17, x: 0.08 }, { y: 1.9, rx: 0.15, x: -0.08, z: 0.05 }], 6, bark, {}, false);
  for (const [a, l, h] of [[0.4, 1.25, 3.3], [2.5, 1.35, 3.1], [4.5, 1.15, 3.6]] as const) m.tube([{ y: 1.8, rx: 0.13, x: -0.08, z: 0.05 }, { y: h, rx: 0.05, x: Math.sin(a) * l, z: Math.cos(a) * l }], 5, bark, {}, false);
  const rosette = (x: number, y: number, z: number, r: number, tilt: number, yaw: number, k: number): void => {
    m.push(new Matrix4().makeRotationY(yaw).multiply(new Matrix4().makeRotationX(tilt)).setPosition(x, y, z));
    const n = 18, rim = (i: number, rr: number, lift: number): P3 => { const a = (i / n) * TAU; return [Math.sin(a) * rr, lift + (i % 2 ? 0.13 : -0.13) * (rr / r), Math.cos(a) * rr]; };
    for (let i = 0; i < n; i++) {
      const c = shade([1, 1, 1], (i % 2 ? 1.04 : 0.9) * k), inner = shade([1, 0.86, 0.82], (i % 2 ? 1 : 0.88) * k);
      m.sheet([[0, 0.3, 0], rim(i, r * 0.5, 0.2), rim(i + 1, r * 0.5, 0.2)], inner, shade(inner, 0.86), { thin: 0.75 });
      m.sheet([rim(i, r * 0.5, 0.2), rim(i, r * (i % 2 ? 0.92 : 1), -0.05), rim(i + 1, r * (i % 2 ? 1 : 0.92), -0.05), rim(i + 1, r * 0.5, 0.2)], c, shade(c, 0.86), { thin: 0.75 });
    }
    m.pop();
  };
  rosette(0.45, 3.5, 1.15, 1.35, 0.34, 0.4, 1); rosette(0.8, 3.3, -1.1, 1.3, 0.3, 2.5, 0.96); rosette(-1.2, 3.8, -0.2, 1.25, 0.36, 4.5, 1.02);
  rosette(-0.05, 4.4, 0.05, 1.5, 0.06, 1, 1.05);
}

function reed(m: PaperMesh): void {
  const rng = new Rng(17);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rng.signed() * 0.4, r = rng.range(0.1, 0.42), h = rng.range(1.5, 2.6), w = 0.05, x = Math.sin(a) * r, z = Math.cos(a) * r, lean = rng.range(0.1, 0.4);
    const tip: P3 = [x + Math.sin(a) * lean, h, z + Math.cos(a) * lean], u: P3 = [Math.cos(a) * w, 0, -Math.sin(a) * w];
    m.sheet([[x - u[0], 0, z - u[2]], [x + u[0], 0, z + u[2]], tip], shade([0.95, 0.98, 0.86], rng.range(0.85, 1.05)), [0.8, 0.84, 0.76], { thin: 0.7 });
    if (i % 3 === 0) m.at(tip[0], tip[1] - 0.5, tip[2], 0, () => m.tube([{ y: 0, rx: 0.03 }, { y: 0.08, rx: 0.075 }, { y: 0.44, rx: 0.075 }, { y: 0.52, rx: 0.02 }], 5, () => PAPER.umber, {}, false));
  }
}

/** Smoke cut from tissue: a pleated ribbon that widens as it climbs and leans hard with the wind. */
function plume(m: PaperMesh): void {
  const n = 22, at = (i: number, s: number): P3 => { const t = i / n, y = t * 15, r = 0.5 + t * 2.4, a = i * 0.72; return [Math.sin(a) * r * 0.55 + s * r * Math.cos(a), y + s * 0.3, Math.cos(a) * r * 0.55 - s * r * Math.sin(a)]; };
  for (let i = 0; i < n; i++) {
    const c = mixRgb(PAPER.mist, PAPER.milk, i / n), k = i % 2 ? 1.02 : 0.93;
    m.sheet([at(i, -1), at(i, 1), at(i + 1, 1), at(i + 1, -1)], shade(c, k), shade(c, k * 0.95), { thin: 0.9 });
  }
}

/** The classic folded boat. */
export function boatShape(m: PaperMesh): void {
  const bow: P3 = [0, 1.25, 2.6], stern: P3 = [0, 1.25, -2.6], l: P3 = [-1.1, 0.75, 0], r: P3 = [1.1, 0.75, 0];
  const kf: P3 = [0, -0.3, 1.1], kb: P3 = [0, -0.3, -1.1], peak: P3 = [0, 2.5, 0], c: Rgb = [1, 1, 1], d: Rgb = [0.94, 0.92, 0.9];
  m.sheet([bow, l, kf], c, d).sheet([l, kb, kf], d, d).sheet([l, stern, kb], c, d);
  m.sheet([r, bow, kf], c, d).sheet([kb, r, kf], d, d).sheet([stern, r, kb], c, d);
  m.sheet([l, [0, 0.6, 1.3], peak], c, c, { thin: 0.6 }).sheet([[0, 0.6, 1.3], r, peak], d, d, { thin: 0.6 });
  m.sheet([r, [0, 0.6, -1.3], peak], c, c, { thin: 0.6 }).sheet([[0, 0.6, -1.3], l, peak], d, d, { thin: 0.6 });
}

/** The bird on the peak. Its back and wings lie on the solid pieces that `roost` puts there. */
export function craneShape(m: PaperMesh): void {
  const thin = { thin: 0.45 }, w = PAPER.milk, c = PAPER.cream, k = mixRgb(PAPER.salmon, PAPER.milk, 0.3);
  const both = (pts: P3[], a: Rgb, b: Rgb = shade(a, 0.9)): void => {
    m.sheet(pts, a, b, thin);
    m.sheet(pts.map((p): P3 => [-p[0], p[1], p[2]]).reverse(), a, b, thin);
  };
  const ridge: P3 = [0, 5.15, -1.6], front: P3 = [0, 0.9, 4.9], back: P3 = [0, 0.9, -4.9], hipF: P3 = [2.6, 0.7, 2.2], hipB: P3 = [2.6, 0.7, -2.6], keel: P3 = [0, -0.4, 0], side: P3 = [1.7, 4.4, -0.6];
  both([ridge, [1.7, 3.6, 1.4], front], w, c); both([front, [1.7, 3.6, 1.4], hipF], c); both([ridge, back, side], w); both([side, back, hipB], c); both([ridge, side, [1.7, 3.6, 1.4]], w);
  both([[1.7, 3.6, 1.4], side, hipB, hipF], shade(c, 0.97)); both([hipF, keel, front], shade(c, 0.9)); both([hipB, back, keel], shade(c, 0.9)); both([hipF, hipB, keel], shade(c, 0.88));
  // Wings: two long sheets, creased along the arm, a coral lining underneath.
  const root0: P3 = [1.2, 4.75, 2.7], root1: P3 = [1.2, 4.75, -3.5], elbow0: P3 = [8.8, 7.55, 2.7], elbow1: P3 = [8.8, 7.55, -3.5], tip: P3 = [16.6, 10.5, -0.2], mid: P3 = [8.8, 7.9, -0.4], in0: P3 = [1.2, 5.1, -0.4];
  both([root0, in0, mid, elbow0].reverse(), w, k); both([in0, root1, elbow1, mid].reverse(), shade(w, 0.96), k); both([elbow0, mid, tip].reverse(), w, k); both([mid, elbow1, tip].reverse(), shade(w, 0.95), k);
  // Tail up behind, neck up in front, and a head folded down at the end of it.
  both([[0, 1.2, 4.2], [1.05, 3, 2.6], [0, 13.4, 9.6]], w, c); both([[1.05, 3, 2.6], [0, 4.4, 1.8], [0, 13.4, 9.6]], c);
  both([[0, 1.2, -4.2], [0, 13.2, -9.2], [1, 3.2, -3]], w, c); both([[1, 3.2, -3], [0, 13.2, -9.2], [0, 4.8, -2.6]], c);
  both([[0.55, 12.1, -9.2], [0, 11.4, -13.4], [0, 13.2, -9.2]], k, k); both([[0, 13.2, -9.2], [0.55, 12.1, -9.2], [0, 11.7, -8.4]], w);
}

/** Pencils and rulers woven into a rim, for a bird the size of a barn. */
export function nestShape(m: PaperMesh): void {
  const rng = new Rng(314), tints = [PAPER.butter, PAPER.coral, PAPER.dusk, PAPER.umber, PAPER.kraft, PAPER.slate];
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * TAU * 3 + rng.signed() * 0.1, r = 5.15 + rng.signed() * 0.45, y = (i / 64) * 2.7 + rng.signed() * 0.2, l = rng.range(4.4, 6.4);
    m.push(new Matrix4().makeRotationY(a + Math.PI / 2 + rng.signed() * 0.28).multiply(new Matrix4().makeRotationX(rng.signed() * 0.24)).setPosition(Math.sin(a) * r, y, Math.cos(a) * r));
    m.box(0, 0, 0, 0.3, 0.3, l, shade(rng.pick(tints), 1 + rng.signed() * 0.06));
    m.box(0, 0, l / 2 + 0.16, 0.16, 0.16, 0.34, PAPER.oat);
    m.pop();
  }
  m.tube([{ y: 2.6, rx: 5.2 }, { y: 2.86, rx: 5.2 }], 22, () => mixRgb(PAPER.oat, PAPER.kraft, rng.next() * 0.6), {}, false);
}

/** A sagging thread of small lanterns, eighteen metres from end to end. */
export function lanternString(m: PaperMesh, tint: number): void {
  const n = 9, at = (t: number): P3 => [(t - 0.5) * 18.4, -Math.sin(t * Math.PI) * 1.5, 0], tones = [PAPER.butter, PAPER.salmon, PAPER.milk, PAPER.coral];
  for (let i = 0; i < n * 2; i++) { const a = at(i / (n * 2)), b = at((i + 1) / (n * 2)); m.sheet([a, b, [b[0], b[1] + 0.04, 0], [a[0], a[1] + 0.04, 0]], PAPER.slate, PAPER.slate); }
  for (let i = 1; i < n; i++) { const p = at(i / n); lantern(m, p[0], p[1] - 0.62, 0, 1.15, tones[(i + tint) % tones.length]!); }
}

const LEAVES: Record<string, readonly Rgb[]> = {
  pine: [PAPER.coral, PAPER.brick, PAPER.salmon, mixRgb(PAPER.dusk, PAPER.mist, 0.4)],
  fan: [PAPER.salmon, PAPER.butter, PAPER.mist, mixRgb(PAPER.cream, PAPER.salmon, 0.4)],
  blossom: [PAPER.milk, PAPER.salmon, mixRgb(PAPER.salmon, PAPER.milk, 0.55)],
  rock: [PAPER.oat, PAPER.cream, mixRgb(PAPER.mist, PAPER.oat, 0.5)],
  reed: [PAPER.butter, PAPER.mist, PAPER.oat],
  smoke: [PAPER.milk, PAPER.milk, PAPER.milk],
};
/** Side of the squares that trees are drawn and culled in. */
const SQUARE = 270;

export interface Shapes { pine(m: PaperMesh): void; fan(m: PaperMesh): void; rock(m: PaperMesh): void }

/** Everything that grows on a level, in squares that can be left out when they are out of sight. */
export function makePlants(level: Level, world: PaperWorld, scorch: Scorch, shapes: Shapes): Group {
  const group = new Group(), tone = makeNoise2(1717);
  const kinds: Array<[string, (m: PaperMesh) => void, PlantOptions, number]> = [
    ['pine', shapes.pine, { height: 5, bend: 0.05, peep: true }, 5], ['fan', shapes.fan, { height: 5, bend: 0.065, peep: true }, 4.6],
    ['blossom', blossom, { height: 5, bend: 0.05, peep: true, stub: 0.8 }, 5], ['rock', shapes.rock, {}, 1.3],
    ['reed', reed, { height: 2.4, bend: 0.09, double: true, crease: 0.006, stub: 0.3 }, 2.8], ['smoke', plume, { height: 15, bend: 1.5, crease: 0.03 }, 16],
  ];
  for (const [kind, draw, o, reach] of kinds) {
    const squares = new Map<string, Placement[]>(), tints = LEAVES[kind]!;
    for (const p of level.props ?? []) {
      if (p.kind !== kind) continue;
      // Woods keep to one colour family with a stranger here and there.
      const pick = Math.floor(clamp((tone(p.x / 70, p.z / 70) + 1) * 1.7 + (p.tint === 2 ? 1 : 0), 0, 9)) % tints.length;
      const id = `${Math.floor(p.x / SQUARE)},${Math.floor(p.z / SQUARE)}`, item: Placement = { x: p.x, y: p.y, z: p.z, ry: p.ry, s: p.s, tint: shade(tints[kind === 'blossom' ? p.tint % 3 : pick]!, 0.94 + ((p.x * 7 + p.z * 13) % 1 + 1) % 1 * 0.1) };
      const list = squares.get(id);
      if (list) list.push(item); else squares.set(id, [item]);
    }
    if (squares.size === 0) continue;
    const shape = build(draw), material = plantPaper(world, scorch, o);
    for (const list of squares.values()) { const patch = new Patch(shape, material, list.length, kind).fill(list, reach); if (kind !== 'smoke' && kind !== 'reed') patch.mesh.userData.shade = kind === 'rock' ? 110 : 230; else patch.mesh.castShadow = false; group.add(patch.mesh); }
  }
  return group;
}

/** What grass a place has: nothing, a scatter of short tufts, or a field of straw. */
export type GrassAt = (x: number, z: number) => 0 | 1 | 2;

const PATCH = 28, RANGE = 58, PER = 620;
const STRAW: readonly Rgb[] = [PAPER.butter, mixRgb(PAPER.butter, PAPER.kraft, 0.45), PAPER.oat, mixRgb(PAPER.butter, PAPER.milk, 0.4)];
const TUFTS: readonly Rgb[] = [PAPER.salmon, PAPER.coral, PAPER.oat, PAPER.cream];

/**
 * Grass for a level far too big to fill: a fixed set of patches that stays around the eye. When one falls
 * behind it is planted again in front, always with the same tufts in the same place.
 */
export class GrassField {
  readonly group = new Group();
  private readonly patches: Array<{ patch: Patch; id: string }> = [];
  private readonly level: Level;
  private readonly at: GrassAt;

  constructor(level: Level, world: PaperWorld, scorch: Scorch, at: GrassAt) {
    this.level = level; this.at = at;
    const shape = build(tuft), material = plantPaper(world, scorch, { height: 0.5, bend: 0.045, stub: 0.24, double: true, crease: 0.004 });
    const side = Math.ceil((RANGE * 2) / PATCH) + 1;
    for (let i = 0; i < side * side; i++) {
      const patch = new Patch(shape, material, PER, 'grass');
      patch.mesh.userData.range = RANGE;
      patch.mesh.visible = false;
      this.patches.push({ patch, id: '' });
      this.group.add(patch.mesh);
    }
  }

  /** Plants up to `most` patches near a point. Several at once only when the view has jumped. */
  update(x: number, z: number, most = 2): void {
    const c0 = Math.floor((x - RANGE) / PATCH), c1 = Math.floor((x + RANGE) / PATCH), r0 = Math.floor((z - RANGE) / PATCH), r1 = Math.floor((z + RANGE) / PATCH);
    const want: Array<{ id: string; c: number; r: number; d: number }> = [];
    for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) want.push({ id: `${c},${r}`, c, r, d: Math.hypot((c + 0.5) * PATCH - x, (r + 0.5) * PATCH - z) });
    const ids = new Set(want.map((w) => w.id)), have = new Set(this.patches.map((p) => p.id));
    const missing = want.filter((w) => !have.has(w.id)).sort((a, b) => a.d - b.d);
    for (const w of missing.slice(0, most)) {
      const free = this.patches.find((p) => !ids.has(p.id));
      if (!free) return;
      free.id = w.id;
      free.patch.fill(this.plant(w.c, w.r), 0.9);
    }
  }

  private plant(c: number, r: number): Placement[] {
    const rng = new Rng((c + 700) * 8191 + r + 700), list: Placement[] = [], { heightAt } = this.level;
    for (let i = 0; i < PER; i++) {
      const x = (c + rng.next()) * PATCH, z = (r + rng.next()) * PATCH, keep = rng.next(), size = rng.next(), ry = rng.next() * TAU, tint = rng.int(4), kind = this.at(x, z);
      if (kind === 0 || (kind === 1 && keep > 0.34)) continue;
      list.push({ x, y: heightAt(x, z) - 0.03, z, ry, s: kind === 2 ? 1.15 + size * 1.15 : 0.7 + size, tint: (kind === 2 ? STRAW : TUFTS)[tint]! });
    }
    return list;
  }
}
