import {
  BackSide, Color, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SphereGeometry,
} from 'three/webgpu';
import {
  Fn, cameraPosition, float, max, mix, positionWorld, smoothstep, texture, time, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { Matrix4 } from 'three/webgpu';
import { Rng } from '../core/rng.ts';
import { PAPER, hex, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { PaperMesh, NONE } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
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

/** Ink: nearly black, glossy and slow. The one liquid in a world of matte sheets. */
export function makeSea(world: PaperWorld): Mesh {
  const m = new MeshBasicNodeMaterial({ fog: false }) as unknown as Node;
  const fogTint = world.haze;
  m.colorNode = Fn(() => {
    const p = positionWorld.xz as Node;
    const eye = cameraPosition.sub(positionWorld) as Node;
    const dist = eye.length().toVar() as Node;
    const v = eye.div(dist);
    const t = time.mul(0.6);
    const drift = world.wind.mul(t.mul(0.12));
    const n1 = texture(world.grain, p.mul(0.0105).add(drift.mul(0.1)).add(vec2(t.mul(0.0011), 0))) as Node;
    const n2 = texture(world.grain, p.mul(0.031).sub(drift.mul(0.21)).add(vec2(0, t.mul(0.0032)))) as Node;
    const n3 = texture(world.grain, p.mul(0.083).add(vec2(t.mul(0.006), t.mul(-0.004)))) as Node;
    const near = float(1).sub(smoothstep(30, 420, dist));
    // Facet the swell so it still belongs to a folded world.
    const nx = n1.g.sub(0.5).mul(0.7).add(n2.g.sub(0.5).mul(0.55)).add(n3.g.sub(0.5).mul(0.35));
    const nz = n1.r.sub(0.5).mul(0.25).add(n2.g.sub(0.44).mul(-0.6)).add(n3.g.sub(0.52).mul(0.4));
    const n = vec3(nx.mul(near.mul(0.34).add(0.05)), 1, nz.mul(near.mul(0.34).add(0.05))).normalize();
    const facing = max(v.dot(n), 0.0);
    const fresnel = float(0.03).add(float(0.97).mul(float(1).sub(facing).pow(5)));
    const r = v.negate().reflect(n) as Node;
    const sky = skyGradient(r.y.abs());
    const deep = vec3(0.0052, 0.0105, 0.021);
    const vein = smoothstep(0.52, 0.72, n2.g.mul(0.6).add(n1.g.mul(0.5))).mul(0.016);
    let col: Node = deep.add(vec3(0.35, 0.75, 1.2).mul(vein));
    col = mix(col, sky.mul(0.62), fresnel.mul(0.56));
    const glint = r.dot(world.sunDir).clamp(0, 1);
    col = col.add(vec3(1.0, 0.78, 0.5).mul(glint.pow(420).mul(5).add(glint.pow(46).mul(0.16))));
    const far = float(1).sub(dist.mul(0.0017).pow(1.5).negate().exp());
    col = mix(col, fogTint, far.pow(1.6).mul(0.6));
    return vec4(col, 1);
  })();
  const g = new PlaneGeometry(3600, 3600, 1, 1);
  g.rotateX(-Math.PI / 2);
  const mesh = new Mesh(g, m);
  mesh.name = 'sea';
  mesh.position.y = 0;
  return mesh;
}

/** Cut-out clouds hung on threads, and far islands in fading layers. */
export class Backdrop {
  readonly group = new Group();
  private readonly clouds = new Group();

  constructor(world: PaperWorld) {
    const rng = new Rng(5150);
    const clouds = new PaperMesh();
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2 + rng.signed() * 0.16;
      const d = rng.range(210, 520);
      const y = rng.range(46, 128) + d * 0.05;
      const w = rng.range(34, 78) * (0.7 + d / 700);
      clouds.push(new Matrix4().makeRotationY(-a + Math.PI / 2 + rng.signed() * 0.2).setPosition(Math.cos(a) * d, y, Math.sin(a) * d));
      cloud(clouds, rng, w);
      clouds.pop();
    }
    const cm = paperMaterial(world, { double: true, wicks: false, creaseWidth: 0.09, uvScale: 0.04 });
    const mesh = new Mesh(clouds.build(), cm);
    mesh.frustumCulled = false;
    this.clouds.add(mesh);
    this.group.add(this.clouds);

    const far = new PaperMesh();
    farIslands(far, rng);
    const islands = new Mesh(far.build(), paperMaterial(world, { creaseWidth: 0.16, uvScale: 0.05, double: true }));
    islands.frustumCulled = false;
    this.group.add(islands);
    this.group.add(lightBeam());
  }

  update(dt: number, wind: { x: number; z: number }): void {
    this.clouds.rotation.y += dt * 0.0011 * (1 + Math.hypot(wind.x, wind.z) * 0.3);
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

function farIslands(m: PaperMesh, rng: Rng): void {
  const ring = (count: number, dist: number, height: number, tint: Rgb) => {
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
  };
  ring(9, 360, 34, PAPER.salmon);
  ring(11, 640, 78, PAPER.coral);
  ring(12, 980, 130, PAPER.dusk);
  lighthouse(m);
}

const LIGHTHOUSE = { x: -150, z: -250 };

function lighthouse(m: PaperMesh): void {
  const { x, z } = LIGHTHOUSE;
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

function lightBeam(): Mesh {
  const g = new PaperMesh();
  const l = 260, w = 26;
  for (const s of [1, -1]) {
    g.tri([0, 0, 0], [s * l, -w * 0.4, 0], [s * l, w * 0.4, 0], [1, 1, 1], NONE);
  }
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false }) as unknown as Node;
  m.colorNode = Fn(() => {
    const d = positionWorld.sub(vec3(LIGHTHOUSE.x, 60.6, LIGHTHOUSE.z)).length() as Node;
    return vec4(vec3(1.0, 0.87, 0.6), float(1).sub(d.div(l)).clamp(0, 1).pow(1.6).mul(0.34));
  })();
  const mesh = new Mesh(g.build(), m);
  mesh.position.set(LIGHTHOUSE.x, 60.6, LIGHTHOUSE.z);
  mesh.onBeforeRender = () => { mesh.rotation.y = beamYaw.value as number; };
  mesh.renderOrder = 4;
  mesh.name = 'beam';
  return mesh;
}
