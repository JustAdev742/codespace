import {
  BackSide, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, Sphere, SphereGeometry, Vector3,
} from 'three/webgpu';
import {
  Fn, cameraPosition, float, max, mix, positionLocal, positionWorld, smoothstep, texture, time, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { Matrix4 } from 'three/webgpu';
import { BALANCE } from '../config/balance.ts';
import { Rng } from '../core/rng.ts';
import { PAPER, hex, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { PaperMesh, NONE } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import { LIGHTHOUSE } from '../sim/island/plan.ts';
import type { Node, PaperWorld } from './paper.ts';

const lin = (c: Rgb): Node => {
  const k = new Color().setRGB(c[0], c[1], c[2], 'srgb');
  return vec3(k.r, k.g, k.b);
};

/** Bands of torn paper, horizon first: colour and the height (sine of elevation) where each ends. */
const BANDS: ReadonlyArray<readonly [string, number]> = [
  ['#f7cba6', 0.035], ['#f7dab9', 0.1], ['#f3e4c9', 0.19], ['#e0e3d2', 0.31], ['#c2d6d1', 0.46], ['#a2c3c6', 0.65], ['#86aeb8', 2],
];

/** Smooth version of the sky for reflections. */
export const skyGradient = (h: Node): Node => {
  let c: Node = lin(hex(BANDS[0]![0]));
  let from = -0.05;
  for (let i = 1; i < BANDS.length; i++) {
    const at = BANDS[i - 1]![1];
    c = mix(c, lin(hex(BANDS[i]![0])), smoothstep(from, at + 0.05, h));
    from = at;
  }
  return c;
};

/** A sky torn from sheets of coloured paper and laid one over the other, lightest at the horizon. */
export function makeSky(world: PaperWorld): Mesh {
  const m = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false }) as unknown as Node;
  m.colorNode = Fn(() => {
    const dir = positionWorld.sub(cameraPosition).normalize() as Node;
    const h = dir.y;
    const around = (dir.xz as Node).normalize();
    const grain = texture(world.grain, vec2(around.x.mul(2.1).add(around.y.mul(1.3)), h.mul(3.1))) as Node;

    let col: Node = lin(hex(BANDS[BANDS.length - 1]![0]));
    // Painted from the top sheet down, so each lower band lies over the one behind it.
    for (let i = BANDS.length - 2; i >= 0; i--) {
      const [tint, top] = BANDS[i]!;
      const k = 0.21 + i * 0.07;
      const sweep = (texture(world.grain, around.mul(k).add(i * 0.37)) as Node).g.sub(0.5).mul(0.055 + top * 0.24);
      const tear = (texture(world.grain, around.mul(1.1 + i * 0.16).add(i * 0.11)) as Node).g.sub(0.5).mul(0.02 + top * 0.02)
        .add((texture(world.grain, around.mul(1.9).add(i * 0.23)) as Node).r.sub(0.5).mul(0.0035));
      const edge = h.sub(top).sub(sweep).toVar() as Node;
      const rough = edge.sub(tear).toVar() as Node;
      // Soft shadow this sheet throws on the one above it.
      const shadow = smoothstep(0.045 + top * 0.05, 0.0, edge).mul(0.13);
      col = mix(col, col.mul(vec3(0.6, 0.62, 0.7)), shadow);
      // The torn lip shows white fibre, then the sheet itself.
      const fibre = (texture(world.grain, around.mul(0.9 + i * 0.2).add(i * 0.51)) as Node).g.sub(0.36).max(0).mul(0.022 + top * 0.012);
      const lip = smoothstep(0.0016, 0, rough.sub(fibre).sub(0.0012));
      col = mix(col, vec3(0.93, 0.89, 0.82), lip);
      col = mix(col, lin(hex(tint)), smoothstep(0.0014, 0, rough));
    }
    col = col.mul(float(1).add(grain.r.sub(0.5).mul(0.05)));

    // The sun is three discs of paper with light behind them.
    const s = dir.dot(world.sunDir).clamp(-1, 1).acos();
    const wob = (texture(world.grain, dir.xy.mul(1.7)) as Node).r.sub(0.5).mul(0.0035);
    const disc = (r: number) => smoothstep(0.0016, 0, s.add(wob).sub(r));
    col = col.add(vec3(1.0, 0.72, 0.42).mul(max(float(0), float(1).sub(s.div(0.75))).pow(3).mul(0.34)));
    col = mix(col, vec3(1.0, 0.80, 0.50), disc(0.112).mul(0.55));
    col = mix(col, vec3(1.0, 0.90, 0.68), disc(0.082).mul(0.8));
    col = mix(col, vec3(1.35, 1.22, 0.98), disc(0.055));
    return vec4(col, 1);
  })();
  const mesh = new Mesh(new SphereGeometry(1800, 48, 32), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.name = 'sky';
  return mesh;
}

/**
 * One layer of folded swell: a sheet of triangles whose corners rise and fall, so every facet tilts
 * slowly and as a whole. Returns the facet's normal and the distance to its nearest fold.
 */
function swell(p: Node, size: number, height: number, t: Node): { normal: Node; fold: Node } {
  const q = p.div(size).toVar() as Node;
  const skewed = q.add(q.x.add(q.y).mul(0.3660254)).toVar() as Node;
  const cell = skewed.floor().toVar() as Node, f = skewed.sub(cell).toVar() as Node;
  const right = f.x.greaterThan(f.y) as Node;
  const corner = (o: Node): { at: Node; h: Node } => {
    const v = cell.add(o).toVar() as Node;
    const phase = v.dot(vec2(12.9898, 78.233)).sin().mul(43.7585).fract().mul(6.2832);
    const roll = v.x.mul(0.9).add(v.y.mul(0.35)).sub(t.mul(1.1)).sin();
    return { at: v.sub(v.x.add(v.y).mul(0.2113249)), h: phase.add(t.mul(0.9)).sin().mul(0.55).add(roll.mul(0.6)).mul(height / size) };
  };
  const a = corner(vec2(0, 0)), b = corner(right.select(vec2(1, 0), vec2(0, 1))), c = corner(vec2(1, 1));
  const ab = b.at.sub(a.at) as Node, ac = c.at.sub(a.at) as Node, hb = b.h.sub(a.h), hc = c.h.sub(a.h);
  const e1 = vec3(ab.x, hb, ab.y) as Node, e2 = vec3(ac.x, hc, ac.y) as Node;
  const n = e1.cross(e2).normalize().toVar() as Node;
  const big = f.x.max(f.y), small = f.x.min(f.y);
  return { normal: n.mul(n.y.sign()), fold: float(1).sub(big).min(big.sub(small)).min(small).mul(size) };
}

/** The ink: a dark folded sheet that never lies still. Facets catch the sun one at a time. */
export function makeSea(world: PaperWorld): Mesh {
  const m = new MeshBasicNodeMaterial({ fog: false }) as unknown as Node;
  m.colorNode = Fn(() => {
    const p = positionWorld.xz as Node;
    const eye = cameraPosition.sub(positionWorld) as Node;
    const dist = eye.length().toVar() as Node;
    const v = eye.div(dist).toVar() as Node;
    const t = time.mul(0.8);
    // Small folds near the eye, broad ones far away, so facets never shrink to noise.
    const fine = swell(p, 5.2, 0.62, t), broad = swell(p.add(37), 23, 2.3, t.mul(0.55)), vast = swell(p.sub(91), 96, 7, t.mul(0.25));
    const k1 = smoothstep(45, 130, dist).toVar() as Node, k2 = smoothstep(190, 620, dist).toVar() as Node;
    const n = (mix(mix(fine.normal, broad.normal, k1.mul(0.75).add(0.25)), vast.normal, k2) as Node).normalize().toVar() as Node;
    const fibres = texture(world.grain, p.mul(0.09)) as Node;

    // Printed in four inks, darkest in the troughs that face away from the light.
    const lit = n.dot(world.sunDir).sub(0.46).mul(3.8).add(0.36).clamp(0, 1) as Node;
    const deep = vec3(0.0035, 0.0072, 0.0155), mid = vec3(0.0085, 0.021, 0.041), high = vec3(0.03, 0.072, 0.115);
    let col: Node = mix(mix(deep, mid, smoothstep(0, 0.5, lit)), high, smoothstep(0.45, 1, lit));
    col = col.mul(fibres.r.sub(0.5).mul(0.5).add(1));

    const facing = max(v.dot(n), 0.0);
    const fresnel = float(1).sub(facing).pow(4) as Node;
    const r = v.negate().reflect(n).toVar() as Node;
    // Ink keeps its own blue even where it mirrors a warm sky.
    col = col.add(skyGradient(r.y.abs()).mul(vec3(0.1, 0.16, 0.22)).mul(fresnel));
    const glint = r.dot(world.sunDir).clamp(0, 1) as Node;
    col = col.add(vec3(1.0, 0.72, 0.45).mul(glint.pow(160).mul(1.5).add(glint.pow(22).mul(0.1))));

    // Fold lines, as wide as the paper world's own and gone before they would shimmer.
    const line = (fold: Node, w: number, from: number, to: number): Node =>
      float(1).sub(smoothstep(float(w * 0.5), max(float(w), dist.mul(0.0016).add(w * 0.5)), fold)).mul(float(1).sub(smoothstep(from, to, dist)));
    col = col.add(vec3(0.05, 0.1, 0.14).mul(line(fine.fold, 0.05, 25, 90).mul(0.7).add(line(broad.fold, 0.16, 90, 420).mul(0.8))));

    const far = float(1).sub(dist.mul(0.0011).pow(1.5).negate().exp());
    col = mix(col, mix(world.haze, vec3(0.13, 0.22, 0.29), 0.62), far.mul(0.8));
    return vec4(col, 1);
  })();
  m.maskNode = world.blotted((positionWorld as Node).xz).lessThan(0.5);
  // Rings around the point the ink leans towards: between two of them the surface is straight, so few are needed.
  m.positionNode = vec3(positionLocal.x, world.inkHeight(positionLocal.xz.add(world.inkCentre)), positionLocal.z);
  const rings = [0, BALANCE.flood.core, 90, 220, 420, BALANCE.flood.core + BALANCE.flood.reach, 1400, 3400], n = 144;
  const points = new Float32Array(rings.length * n * 3), index: number[] = [];
  rings.forEach((r, j) => { for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; points.set([Math.sin(a) * r, 0, Math.cos(a) * r], (j * n + i) * 3); } });
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + ((i + 1) % n), c = a + n, d = b + n; if (j > 0) index.push(a, c, b); index.push(b, c, d); }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(points, 3));
  g.setIndex(index);
  g.boundingSphere = new Sphere(new Vector3(), 4000);
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.name = 'sea';
  return mesh;
}

export type Setting = 'yard' | 'island';

/** Middle of the lantern room. */
const LAMP = LIGHTHOUSE.lamp - 8;

/** Where the clouds hang, which islands lie on the horizon, and where the lamp turns, in each of the two worlds. */
const SETTINGS = {
  yard: { clouds: 15, near: 210, far: 520, low: 46, high: 128, lamp: { x: -150, y: 60.6, z: -250, reach: 260 } },
  island: { clouds: 22, near: 640, far: 980, low: 120, high: 330, lamp: { x: 0, y: LAMP, z: 0, reach: 520 } },
} as const;

/** Cut-out clouds hung on threads, and far islands in fading layers. */
export class Backdrop {
  readonly group = new Group();
  private readonly clouds: Group[] = [];

  constructor(world: PaperWorld, setting: Setting) {
    const rng = new Rng(5150), S = SETTINGS[setting];
    // Two shells of clouds that drift at their own pace.
    for (const half of [0, 1]) {
      const shapes = new PaperMesh();
      for (let i = half; i < S.clouds; i += 2) {
        const a = (i / S.clouds) * Math.PI * 2 + rng.signed() * 0.16;
        const d = rng.range(S.near, S.far);
        const y = rng.range(S.low, S.high) + d * 0.05;
        const w = rng.range(34, 78) * (0.7 + d / 700);
        shapes.push(new Matrix4().makeRotationY(-a + Math.PI / 2 + rng.signed() * 0.2).setPosition(Math.cos(a) * d, y, Math.sin(a) * d));
        cloud(shapes, rng, w);
        shapes.pop();
      }
      const mesh = new Mesh(shapes.build(), paperMaterial(world, { double: true, wicks: false, creaseWidth: 0.09, uvScale: 0.04 }));
      mesh.frustumCulled = false;
      const shell = new Group();
      shell.add(mesh);
      this.clouds.push(shell);
      this.group.add(shell);
    }

    const far = new PaperMesh();
    if (setting === 'yard') {
      ridges(far, rng, 9, 360, 34, PAPER.salmon);
      ridges(far, rng, 11, 640, 78, PAPER.coral);
      ridges(far, rng, 12, 980, 130, PAPER.dusk);
      lighthouse(far, S.lamp.x, S.lamp.z);
    } else {
      ridges(far, rng, 8, 1080, 74, PAPER.salmon);
      ridges(far, rng, 11, 1500, 170, PAPER.dusk);
    }
    const islands = new Mesh(far.build(), paperMaterial(world, { creaseWidth: 0.16, uvScale: 0.05, double: true }));
    islands.frustumCulled = false;
    this.group.add(islands);
    this.group.add(lightBeam(S.lamp));
  }

  update(dt: number, wind: { x: number; z: number }): void {
    const drift = dt * 0.0011 * (1 + Math.hypot(wind.x, wind.z) * 0.3);
    this.clouds.forEach((c, i) => { c.rotation.y += drift * (i ? 1.5 : 1); });
    beamYaw.value += dt * 0.35;
  }
}

function cloud(m: PaperMesh, rng: Rng, w: number): void {
  const layers = 3;
  for (let l = 0; l < layers; l++) {
    const lw = w * (1 - l * 0.24);
    const bumps = 5 + rng.int(3) - l;
    const x0 = rng.signed() * w * 0.12;
    const top: P3[] = [];
    // Scalloped top edge: each bump is a fan of straight cuts.
    for (let b = 0; b < bumps; b++) {
      const c = (b + 0.5) / bumps;
      const r = (lw / bumps) * 0.62;
      const cy = Math.sin(c * Math.PI) * w * 0.17 * (1 - l * 0.12) + rng.next() * w * 0.03;
      for (let k = 0; k <= 4; k++) {
        const a = Math.PI - (k / 4) * Math.PI;
        top.push([x0 - lw / 2 + c * lw + Math.cos(a) * r, cy + Math.sin(a) * r * 1.05, 0]);
      }
    }
    const z = l * w * 0.055;
    const c = [PAPER.mist, PAPER.cream, PAPER.milk][l]!;
    const tone = mixRgb(c, PAPER.milk, 0.35);
    for (let i = 0; i < top.length - 1; i++) {
      const a = top[i]!, b = top[i + 1]!;
      const y0 = -w * 0.055 + l * w * 0.012;
      const c = shade(tone, 1 + ((i % 5) - 2) * 0.012);
      const lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]);
      if (hi - lo < 0.01) continue;
      const [ya, yb] = a[0] < b[0] ? [a[1], b[1]] : [b[1], a[1]];
      m.quad([lo, y0, z], [hi, y0, z], [hi, yb, z], [lo, ya, z], c, { thin: 0.85, glow: 0.3 - (2 - l) * 0.05 });
    }
  }
  // Threads.
  for (const s of [-0.22, 0.27]) {
    const t = w * 0.0016;
    m.quad([s * w - t, w * 0.1, -0.2], [s * w + t, w * 0.1, -0.2], [s * w + t, w * 6, -0.2], [s * w - t, w * 6, -0.2], PAPER.milk);
  }
}

function ridges(m: PaperMesh, rng: Rng, count: number, dist: number, height: number, tint: Rgb): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rng.signed() * 0.3;
    const d = dist * rng.range(0.86, 1.2);
    const cx = Math.cos(a) * d, cz = Math.sin(a) * d;
    const peaks = 2 + rng.int(3);
    for (let k = 0; k < peaks; k++) {
      const h = height * rng.range(0.35, 1);
      const r = h * rng.range(1.0, 1.7);
      const px = cx + rng.signed() * height * 1.5, pz = cz + rng.signed() * height * 1.5;
      const sides = 7;
      const tip: P3 = [px + rng.signed() * r * 0.2, h, pz + rng.signed() * r * 0.2];
      const mid: P3[] = [], low: P3[] = [];
      for (let s = 0; s < sides; s++) {
        const b = (s / sides) * Math.PI * 2;
        const rr = r * rng.range(0.82, 1.15);
        low.push([px + Math.sin(b) * rr, -2, pz + Math.cos(b) * rr]);
        mid.push([px + Math.sin(b + 0.3) * rr * 0.52, h * rng.range(0.36, 0.56), pz + Math.cos(b + 0.3) * rr * 0.52]);
      }
      for (let s = 0; s < sides; s++) {
        const n = (s + 1) % sides;
        const c = (f: number): Rgb => shade(mixRgb(tint, PAPER.cream, f), 1 + rng.signed() * 0.06);
        m.tri(low[s]!, low[n]!, mid[s]!, c(0)).tri(low[n]!, mid[n]!, mid[s]!, c(0.15)).tri(mid[s]!, mid[n]!, tip, c(0.5));
      }
    }
  }
}

function lighthouse(m: PaperMesh, x: number, z: number): void {
  m.push(new Matrix4().makeTranslation(x, 0, z));
  const rng = new Rng(77);
  m.tube([{ y: -3, rx: 44 }, { y: 6, rx: 30 }, { y: 13, rx: 13 }], 9, () => shade(PAPER.salmon, 1 + rng.signed() * 0.07));
  const rings = Array.from({ length: 8 }, (_, i) => ({ y: 12 + i * 6.4, rx: 6.4 - i * 0.42 }));
  m.tube(rings, 8, (r) => shade(r % 2 ? PAPER.coral : PAPER.milk, 1 + rng.signed() * 0.04), {}, false);
  m.tube([{ y: 56.8, rx: 5.6 }, { y: 58.2, rx: 5.6 }], 8, () => PAPER.slate, {}, false);
  m.tube([{ y: 58.2, rx: 3 }, { y: 63, rx: 3 }], 8, () => PAPER.butter, { glow: 1 }, false);
  m.tube([{ y: 63, rx: 5 }, { y: 69.5, rx: 0.01 }], 8, () => PAPER.brick, {}, false);
  m.pop();
}

const beamYaw = uniform(0) as Node;

function lightBeam(lamp: { x: number; y: number; z: number; reach: number }): Mesh {
  const g = new PaperMesh();
  const l = lamp.reach, w = l * 0.1;
  for (const s of [1, -1]) {
    g.tri([0, 0, 0], [s * l, -w * 0.4, 0], [s * l, w * 0.4, 0], [1, 1, 1], NONE);
  }
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false }) as unknown as Node;
  m.colorNode = Fn(() => {
    const d = positionWorld.sub(vec3(lamp.x, lamp.y, lamp.z)).length() as Node;
    // Clear of the lamp itself, where the camera may stand.
    return vec4(vec3(1.0, 0.87, 0.6), float(1).sub(d.div(l)).clamp(0, 1).pow(1.6).mul(0.34).mul(smoothstep(3, 30, cameraPosition.sub(vec3(lamp.x, lamp.y, lamp.z)).length())));
  })();
  const mesh = new Mesh(g.build(), m);
  mesh.position.set(lamp.x, lamp.y, lamp.z);
  mesh.onBeforeRender = () => { mesh.rotation.y = beamYaw.value as number; };
  mesh.renderOrder = 4;
  mesh.name = 'beam';
  return mesh;
}
