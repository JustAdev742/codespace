import {
  Group, InstancedInterleavedBuffer, InstancedMesh, Matrix4, Mesh, Quaternion, Vector3,
} from 'three/webgpu';
import {
  Fn, attribute, cos, float, instanceIndex, instancedBufferAttribute, mix, normalLocal, positionLocal, sin, time, varying, vec3,
} from 'three/tsl';
import { hypot } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import { PAPER, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { ALL, PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { Node, PaperWorld } from './paper.ts';
import type { Scorch } from './scorch.ts';

export interface Placement { x: number; y: number; z: number; ry: number; s: number; tint: Rgb }

const q = new Quaternion();
const up = new Vector3(0, 1, 0);

function instanced(geometry: PaperMesh, material: Node, list: Placement[], shadows: boolean, name: string): InstancedMesh {
  const mesh = new InstancedMesh(geometry.build(), material, list.length);
  const m = new Matrix4();
  list.forEach((p, i) => {
    m.compose(new Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.ry), new Vector3(p.s, p.s, p.s));
    mesh.setMatrixAt(i, m);
  });
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  mesh.name = name;
  mesh.computeBoundingSphere();
  return mesh;
}

interface Roots { tint: Node; at: Node }

/** What a shader needs to know about each instance: its tint, and where it stands and how big it is. */
function roots(list: Placement[]): Roots {
  const data = new Float32Array(list.length * 8);
  list.forEach((p, i) => data.set([...p.tint.map((c) => c ** 2.2), 0, p.x, p.y, p.z, p.s], i * 8));
  const buffer = new InstancedInterleavedBuffer(data, 8);
  const read = instancedBufferAttribute as unknown as (b: InstancedInterleavedBuffer, type: string, stride: number, offset: number) => Node;
  return { tint: read(buffer, 'vec4', 8, 0), at: read(buffer, 'vec4', 8, 4) };
}

/** Vertex tone multiplied by the instance's tint, in linear light. */
const tinted = (r: Roots): Node => varying((attribute('tone', 'vec4') as Node).rgb.pow(vec3(2.2)).mul(r.tint.rgb));

/**
 * Bends with the wind: more at the top, out of step from one instance to the next. Instances are already
 * in place when this runs, so everything is measured from the foot of each one.
 */
function sway(world: PaperWorld, r: Roots, height: number, amount: number): Node {
  return Fn(() => {
    const p = positionLocal.toVar() as Node;
    const k = p.y.sub(r.at.y).div(r.at.w.mul(height)).clamp(0, 1.4);
    const phase = float(instanceIndex).mul(1.7);
    const gust = sin(time.mul(1.7).add(phase)).mul(0.35).add(sin(time.mul(3.9).add(phase.mul(2.3))).mul(0.14)).add(0.55);
    const bend = k.mul(k).mul(amount).mul(gust).mul(r.at.w);
    p.x.addAssign(world.wind.x.mul(bend));
    p.z.addAssign(world.wind.y.mul(bend));
    return p;
  })();
}

/** A pine folded from pleated cones: alternate long and short pleats, like a paper decoration. */
export function pine(m: PaperMesh, tiers: number, pleats: number): void {
  const rng = new Rng(61 + tiers);
  m.tube([{ y: -0.3, rx: 0.17 }, { y: 1.15, rx: 0.11 }], 5, () => shade(PAPER.umber, 1 + rng.signed() * 0.08), {}, false);
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers;
    const y0 = 0.75 + f * 3.0, h = 1.75 * (1 - f * 0.32), r = 1.5 * (1 - f * 0.72);
    const n = pleats * 2;
    const rim = (i: number): P3 => {
      const a = (i / n) * Math.PI * 2 + t * 0.4;
      const rr = i % 2 ? r * 0.76 : r;
      return [Math.sin(a) * rr, y0 + (i % 2 ? 0.17 : 0), Math.cos(a) * rr];
    };
    const tip: P3 = [0, y0 + h, 0];
    const under: P3 = [0, y0 + 0.42, 0];
    for (let i = 0; i < n; i++) {
      const lit = i % 2 ? 1.04 : 0.93;
      m.tri(rim(i), rim(i + 1), tip, shade([1, 1, 1], lit - (1 - f) * 0.05), ALL, { thin: 0.4, ao: 0.16 * (1 - f) });
      m.tri(rim(i + 1), rim(i), under, shade([0.78, 0.76, 0.78], lit), ALL, { thin: 0.4, ao: 0.4 });
    }
  }
}

/** A round tree made of accordion fans set around a rolled trunk. */
export function fanTree(m: PaperMesh): void {
  const rng = new Rng(404);
  m.tube([{ y: -0.3, rx: 0.16 }, { y: 1.2, rx: 0.12 }, { y: 2.6, rx: 0.08 }], 5, () => shade(PAPER.umber, 1 + rng.signed() * 0.08), {}, false);
  const fan = (yaw: number, cy: number, r: number) => {
    m.push(new Matrix4().makeRotationY(yaw).setPosition(0, cy, 0));
    const n = 14;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const z0 = i % 2 ? 0.15 : -0.15, z1 = -z0;
      const a: P3 = [Math.cos(a0) * r, Math.sin(a0) * r, z0], b: P3 = [Math.cos(a1) * r, Math.sin(a1) * r, z1];
      const c: P3 = [0, 0, 0];
      const k = i % 2 ? 1.03 : 0.92;
      m.tri(c, a, b, shade([1, 1, 1], k), ALL, { thin: 0.75 });
      m.tri(c, b, a, shade([1, 1, 1], k), ALL, { thin: 0.75 });
    }
    m.pop();
  };
  fan(0, 3.0, 1.45);
  fan(Math.PI / 3, 3.05, 1.3);
  fan((2 * Math.PI) / 3, 2.95, 1.38);
}

export function rock(m: PaperMesh): void {
  const rng = new Rng(12);
  const jag = (y: number, r: number) => ({ y, rx: r * rng.range(0.85, 1.1), rz: r * rng.range(0.85, 1.1), x: rng.signed() * 0.08, z: rng.signed() * 0.08 });
  m.tube([jag(-0.25, 0.75), jag(0.12, 0.95), jag(0.55, 0.72), jag(0.82, 0.28)], 7, () => shade([1, 1, 1], 1 + rng.signed() * 0.09));
}

export function tuft(m: PaperMesh): void {
  const rng = new Rng(3);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng.signed() * 0.5;
    const r = rng.range(0.03, 0.12), h = rng.range(0.26, 0.5), w = rng.range(0.03, 0.05), lean = rng.range(0.08, 0.2);
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    const sx = Math.sin(a) * w, sz = -Math.cos(a) * w;
    const mid: P3 = [cx + Math.cos(a) * lean * 0.35, h * 0.55, cz + Math.sin(a) * lean * 0.35];
    const tip: P3 = [cx + Math.cos(a) * lean, h, cz + Math.sin(a) * lean];
    const k = rng.range(0.9, 1.08);
    m.quad([cx - sx, 0, cz - sz], [cx + sx, 0, cz + sz], [mid[0] + sx * 0.8, mid[1], mid[2] + sz * 0.8], [mid[0] - sx * 0.8, mid[1], mid[2] - sz * 0.8], shade([0.8, 0.8, 0.8], k), { thin: 0.8 });
    m.tri([mid[0] - sx * 0.8, mid[1], mid[2] - sz * 0.8], [mid[0] + sx * 0.8, mid[1], mid[2] + sz * 0.8], tip, shade([1, 1, 1], k), ALL, { thin: 0.8 });
  }
}

/** Four-bladed pinwheel on a stick. The blades are drawn around the local Z axis. */
function pinwheel(m: PaperMesh): void {
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const at = (r: number, b: number, z: number): P3 => [Math.cos(a + b) * r, Math.sin(a + b) * r, z];
    const c: P3 = [0, 0, 0.02];
    const colour = i % 2 ? PAPER.coral : PAPER.milk;
    m.tri(c, at(0.62, 0, 0.02), at(0.6, 0.62, 0.02), colour, ALL, { thin: 0.7 });
    m.tri(c, at(0.6, 0.62, 0.02), at(0.62, 0, 0.02), colour, ALL, { thin: 0.7 });
    m.tri(c, at(0.6, 0.62, 0.02), at(0.27, 0.95, 0.17), shade(colour, 0.92), ALL, { thin: 0.7 });
    m.tri(c, at(0.27, 0.95, 0.17), at(0.6, 0.62, 0.02), shade(colour, 0.92), ALL, { thin: 0.7 });
  }
  m.tube([{ y: -0.05, rx: 0.05, z: 0.1 }, { y: 0.05, rx: 0.05, z: 0.1 }], 6, () => PAPER.slate, {}, false);
}

export interface SceneryPlan {
  pines: Placement[]; fans: Placement[]; rocks: Placement[]; grass: Placement[]; pinwheels: Placement[];
}

export function makeScenery(plan: SceneryPlan, world: PaperWorld, scorch: Scorch): Group {
  const group = new Group();
  const build = (f: (m: PaperMesh) => void) => { const m = new PaperMesh(); f(m); return m; };
  const half = Math.ceil(plan.pines.length / 2);
  const tall = plan.pines.slice(0, half), small = plan.pines.slice(half);
  const tree = (shape: PaperMesh, list: Placement[], amount: number, name: string): void => {
    const r = roots(list);
    group.add(instanced(shape, paperMaterial(world, { peep: true, color: tinted(r), position: sway(world, r, 5, amount), creaseWidth: 0.014 }), list, true, name));
  };
  tree(build((m) => pine(m, 4, 8)), tall, 0.05, 'pines');
  tree(build((m) => pine(m, 3, 7)), small, 0.058, 'pines');
  tree(build(fanTree), plan.fans, 0.065, 'fans');
  group.add(instanced(build(rock), paperMaterial(world, { color: tinted(roots(plan.rocks)), creaseWidth: 0.014 }), plan.rocks, true, 'rocks'));

  // Grass goes in square patches, so whole patches can be culled.
  const patches = new Map<string, Placement[]>();
  for (const g of plan.grass) {
    const id = `${Math.floor(g.x / 28)},${Math.floor(g.z / 28)}`;
    const list = patches.get(id);
    if (list) list.push(g); else patches.set(id, [g]);
  }
  const blades = build(tuft);
  for (const list of patches.values()) {
    // Fire eats a tuft down to a black stub. It is short again when it grows back.
    const r = roots(list), burnt = scorch.foot(r.at.xz).r as Node, bent = sway(world, r, 0.5, 0.045);
    const position = vec3(bent.x, mix(bent.y, r.at.y.add(bent.y.sub(r.at.y).mul(0.24)), burnt), bent.z) as Node;
    const color = varying(mix((attribute('tone', 'vec4') as Node).rgb.pow(vec3(2.2)).mul(r.tint.rgb), vec3(0.02, 0.018, 0.02), burnt.mul(1.6).clamp(0, 1)));
    const mesh = instanced(blades, paperMaterial(world, { double: true, color, position, creaseWidth: 0.004 }), list, false, 'grass');
    mesh.userData.range = 58;
    group.add(mesh);
  }

  // Each wheel turns about its own axle, and faster in more wind.
  const w = roots(plan.pinwheels);
  const spin = Fn(() => {
    const p = positionLocal.sub(w.at.xyz).toVar() as Node;
    const a = world.breeze.add(float(instanceIndex).mul(1.3));
    const c = cos(a), s = sin(a);
    const n = normalLocal.toVar() as Node;
    normalLocal.assign(vec3(n.x.mul(c).sub(n.y.mul(s)), n.x.mul(s).add(n.y.mul(c)), n.z));
    return vec3(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)), p.z).add(w.at.xyz);
  })();
  const wheel = paperMaterial(world, { position: spin, creaseWidth: 0.008 });
  group.add(instanced(build(pinwheel), wheel, plan.pinwheels, true, 'pinwheels'));
  return group;
}

/** Bunting: a sagging thread with folded pennants that flap in the wind. */
export function bunting(m: PaperMesh, a: P3, b: P3, sag: number, flags: number, colours: Rgb[]): void {
  const at = (t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * sag, a[2] + (b[2] - a[2]) * t];
  const l = hypot(b[0] - a[0], b[2] - a[2]);
  const nx = (b[0] - a[0]) / l, nz = (b[2] - a[2]) / l;
  for (let i = 0; i < flags * 2; i++) {
    const p = at(i / (flags * 2)), r = at((i + 1) / (flags * 2));
    m.sheet([p, r, [r[0], r[1] + 0.025, r[2]], [p[0], p[1] + 0.025, p[2]]], PAPER.slate, PAPER.slate);
    if (i % 2) continue;
    const c = at((i + 0.5) / (flags * 2));
    const w = 0.2, h = 0.46;
    const colour = colours[(i / 2) % colours.length]!;
    const tip: P3 = [c[0] - nz * 0.05, c[1] - h, c[2] + nx * 0.05];
    const left: P3 = [c[0] - nx * w, c[1], c[2] - nz * w], right: P3 = [c[0] + nx * w, c[1], c[2] + nz * w];
    m.sheet([left, tip, c], shade(colour, 0.95), shade(colour, 0.95), { thin: 0.8 });
    m.sheet([c, tip, right], colour, colour, { thin: 0.8 });
  }
}

/** A pleated paper lantern. */
export function lantern(m: PaperMesh, x: number, y: number, z: number, s: number, colour: Rgb): void {
  m.push(new Matrix4().makeScale(s, s, s).setPosition(x, y, z));
  const rings = [0.1, 0.27, 0.33, 0.33, 0.27, 0.1].map((r, i) => ({ y: -0.36 + i * 0.145, rx: r }));
  m.tube(rings, 8, (_, i) => shade(colour, i % 2 ? 1.05 : 0.95), { thin: 1, glow: 0.22 }, false);
  m.box(0, -0.4, 0, 0.16, 0.05, 0.16, PAPER.slate);
  m.box(0, 0.4, 0, 0.16, 0.05, 0.16, PAPER.slate);
  m.pop();
}

export function staticMesh(m: PaperMesh, material: Node, name: string): Mesh {
  const mesh = new Mesh(m.build(), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = name;
  return mesh;
}
