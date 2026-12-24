// Pale moths. A few round every light, a river of them over the valley, and now and then one that
// somebody has just let out of his mouth.

import * as THREE from 'three';
import { landY, riverAt } from '../sim/lie.ts';
import { hash } from './noise.ts';
import { AIR, night } from './paint.ts';
import { tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';

const RIVER = 420;
const LAMPS = 26;
const OWN = 96;

/** A real moth's outline, blunt and scalloped, with a stout body: near enough to be looked at, on its way past a lamp. */
export function mothGeometry(): THREE.BufferGeometry {
  const p: number[] = [];
  const w: number[] = [];
  const shade: number[] = [];
  const tri = (list: readonly (readonly [number, number, number, number, number])[]): void => {
    for (const [x, y, z, wing, tone] of list) {
      p.push(x, y, z);
      w.push(wing);
      shade.push(tone);
    }
  };
  // Round the edge of each wing, and how pale it is there. The root is where it joins on.
  const fore = [[0.03, 0.24], [0.3, 0.4], [0.56, 0.47], [0.71, 0.44], [0.76, 0.34], [0.7, 0.2], [0.63, 0.08], [0.5, -0.01], [0.3, -0.04], [0.04, -0.06]] as const;
  const hind = [[0.04, 0.04], [0.32, 0.02], [0.5, -0.05], [0.56, -0.17], [0.51, -0.3], [0.4, -0.38], [0.27, -0.4], [0.15, -0.34], [0.04, -0.22]] as const;
  for (const s of [1, -1])
    for (const [edge, y, mid] of [[hind, -0.006, [0.27, -0.16]], [fore, 0.004, [0.4, 0.2]]] as const) {
      const [mx, mz] = mid;
      for (let i = 1; i < edge.length; i++) {
        const [ax, az] = edge[i - 1] as readonly [number, number];
        const [bx, bz] = edge[i] as readonly [number, number];
        const out = (x: number): number => s * Math.min(1, x * 1.5);
        // An inner ring, so that the dusky band before the edge has somewhere to be.
        const ix = (v: number): number => mx + (v - mx) * 0.66;
        const iz = (v: number): number => mz + (v - mz) * 0.66;
        const tone = (x: number): number => (x < 0.12 ? 0.62 : 0.94);
        tri([[mx * s, y, mz, out(mx), 1], [ix(ax) * s, y, iz(az), out(ix(ax)), 0.5], [ix(bx) * s, y, iz(bz), out(ix(bx)), 0.5]]);
        tri([[ix(ax) * s, y, iz(az), out(ix(ax)), 0.5], [ax * s, y, az, out(ax), tone(ax)], [bx * s, y, bz, out(bx), tone(bx)]]);
        tri([[ix(ax) * s, y, iz(az), out(ix(ax)), 0.5], [bx * s, y, bz, out(bx), tone(bx)], [ix(bx) * s, y, iz(bz), out(ix(bx)), 0.5]]);
      }
    }
  // Five sides will do for a body that size.
  const ring = (z: number, r: number): [number, number, number, number, number][] => Array.from({ length: 5 }, (_, i) => [Math.cos((i / 5) * 6.2832) * r, 0.02 + Math.sin((i / 5) * 6.2832) * r, z, 0, 0.6 + 0.3 * Math.sin((i / 5) * 6.2832)]);
  const rings = [ring(0.38, 0.012), ring(0.3, 0.05), ring(0.16, 0.074), ring(-0.06, 0.058), ring(-0.34, 0.012)];
  for (let k = 1; k < rings.length; k++)
    for (let i = 0; i < 5; i++) {
      const a = rings[k - 1] as (typeof rings)[number];
      const b = rings[k] as (typeof rings)[number];
      const j = (i + 1) % 5;
      type V = (typeof a)[number];
      tri([a[i] as V, b[i] as V, b[j] as V]);
      tri([a[i] as V, b[j] as V, a[j] as V]);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(w, 1));
  g.setAttribute('aTone', new THREE.Float32BufferAttribute(shade, 1));
  return g;
}

/** What one of the thousands a mile off looks like: two folded slips of paper. */
function speckGeometry(): THREE.BufferGeometry {
  const p: number[] = [];
  const w: number[] = [];
  for (const s of [1, -1]) {
    p.push(0.02 * s, 0, 0.2, 0.72 * s, 0, 0.36, 0.52 * s, 0, -0.3, 0.02 * s, 0, 0.2, 0.52 * s, 0, -0.3, 0.02 * s, 0, -0.24);
    w.push(0, s, s, 0, s, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(w, 1));
  g.setAttribute('aTone', new THREE.Float32BufferAttribute(new Array<number>(w.length).fill(0.85), 1));
  return g;
}

/**
 * So many moths at once. Those from `from` on have something to tell, and are paler for it. Nearer to the lens than
 * `near[1]` they start to go, and nearer than `near[0]` there are none.
 */
export function flock(g: THREE.BufferGeometry, from: number, n: number, near: readonly [number, number] = [2, 4.6]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(
    g,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uFrom: { value: from },
        uNear: { value: new THREE.Vector2(...near) },
        uTime: night.uTime,
        uPixel: night.uPixel,
        uFire: night.uFire,
        uMoonDir: night.uMoonDir,
        uAirDark: night.uAirDark,
        uAirMoon: night.uAirMoon,
        uPale: { value: new THREE.Vector3(...tint('oatPale', 1.05)) },
      },
      vertexShader: /* glsl */ `
attribute float aWing;
attribute float aTone;
uniform float uFrom;
uniform vec2 uNear;
uniform float uTime;
uniform float uPixel;
uniform vec3 uPale;
varying vec3 vCol;
${AIR}
void main() {
  vec4 home = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float seed = fract(home.x * 0.0 + float(gl_InstanceID) * 0.6180339);
  float a = sin(uTime * (21.0 + 9.0 * seed) + seed * 40.0) * 0.95 + 0.25;
  vec3 q = position;
  float x = abs(q.x);
  float w = abs(aWing);
  // The wing bends as it goes down: the tip is always a little behind the rest.
  float bent = a - 0.5 * x * cos(uTime * (21.0 + 9.0 * seed) + seed * 40.0);
  q = mix(q, vec3(sign(q.x) * x * cos(bent), q.y + x * sin(bent), q.z), step(0.03, w));
  float dist = length(cameraPosition - home.xyz);
  float size = length(instanceMatrix[0].xyz);
  // The ones with something to tell are paler, and bigger specks.
  float news = step(uFrom - 0.5, float(gl_InstanceID));
  // However far off, big enough to be a speck; and never flat against the lens.
  float speck = max(uPixel * 2.6, news * 5.2 / (360.0 * projectionMatrix[1][1]));
  float k = max(1.0, dist * speck / max(size, 1e-4)) * smoothstep(uNear.x, uNear.y, dist);
  vec4 p = instanceMatrix * vec4(q * k, 1.0);
  vec3 f = uFire.xyz - p.xyz;
  vec3 warm = vec3(1.0, 0.5, 0.2) * uFire.w * 7.0 / (1.0 + dot(f, f) * 0.35);
  vCol = uPale * (mix(vec3(0.42, 0.46, 0.6), vec3(1.15, 1.1, 1.0), news) + warm) * (0.75 + 0.35 * sin(a)) * mix(aTone, 0.9, smoothstep(9.0, 26.0, dist));
  // Close to, you can see what is on its wings.
  vCol *= mix(0.56, 1.0, smoothstep(1.0, 3.4, dist)) * mix(1.0, 0.5 + 0.55 * aTone, 1.0 - smoothstep(1.4, 3.4, dist));
  vCol = mix(throughAir(vCol, p.xyz, cameraPosition), vCol, 0.6 * news);
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
      fragmentShader: `varying vec3 vCol; void main() { gl_FragColor = vec4(clamp(vCol, 0.0, 6.0), 1.0); }`,
    }),
    n,
  );
  mesh.frustumCulled = false;
  mesh.layers.set(GOLD_LAYER);
  return mesh;
}

export interface Moth {
  pos: THREE.Vector3;
  yaw: number;
  size: number;
}

export class Moths {
  readonly mesh = new THREE.Group();
  private readonly river: THREE.InstancedMesh;
  private readonly close: THREE.InstancedMesh;
  /** Moths with somewhere to be. The caller flies them. */
  readonly own: (Moth | null)[] = Array.from({ length: OWN }, () => null);
  private readonly lamps: { x: number; y: number; z: number; r: number }[];
  private t = 0;

  constructor(lamps: { x: number; y: number; z: number; r: number }[]) {
    this.lamps = lamps;
    this.river = flock(speckGeometry(), 1e6, RIVER);
    this.close = flock(mothGeometry(), LAMPS, LAMPS + OWN);
    this.mesh.add(this.river, this.close);
  }

  update(dt: number): void {
    this.t += dt;
    const t = this.t;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < RIVER; i++) {
      // Down out of the hills, over the water, and in at the lit windows.
      const lane = hash(i * 3 + 1);
      const u = (hash(i) + t * (0.0055 + 0.003 * hash(i + 9))) % 1;
      const along = 0.04 + u * 0.42;
      const r = riverAt(along);
      const spread = 5 + 9 * (1 - u);
      const x = r.x + (lane - 0.5) * spread + Math.sin(t * 0.5 + i) * 1.2;
      const z = r.z + 6 + (hash(i * 5 + 2) - 0.5) * spread + Math.cos(t * 0.43 + i * 2) * 1.2;
      const y = landY(x, z) + 5 + 5.5 * Math.sin(u * 3.1) + (hash(i * 7 + 3) - 0.5) * 3 + Math.sin(t * 1.1 + i * 3) * 0.6;
      e.set(0.3, Math.PI / 2 + Math.sin(t * 0.7 + i) * 0.6, 0);
      m.compose(p.set(x, y, z), q.setFromEuler(e), s.setScalar(0.2 + 0.12 * hash(i + 4)));
      this.river.setMatrixAt(i, m);
    }
    for (let i = 0; i < LAMPS; i++) {
      const l = this.lamps[i % this.lamps.length] as (typeof this.lamps)[number];
      const w = t * (0.9 + hash(i) * 1.3) * (i % 2 ? 1 : -1) + hash(i + 3) * 6.28;
      const r = l.r * (0.55 + 0.6 * hash(i + 5) + 0.25 * Math.sin(t * 1.7 + i));
      const x = l.x + Math.cos(w) * r;
      const z = l.z + Math.sin(w * 1.13) * r;
      const y = l.y + Math.sin(w * 1.7 + i) * r * 0.45 + 0.35 * Math.sin(t * 2.3 + i * 5);
      e.set(-0.3, -w + (i % 2 ? 0 : Math.PI), 0.4 * Math.sin(w * 2));
      m.compose(p.set(x, y, z), q.setFromEuler(e), s.setScalar(0.06 + 0.035 * hash(i + 6)));
      this.close.setMatrixAt(i, m);
    }
    this.own.forEach((o, i) => {
      if (o) m.compose(o.pos, q.setFromEuler(e.set(-0.25, o.yaw, 0.2 * Math.sin(t * 5 + i))), s.setScalar(o.size));
      else m.makeScale(0, 0, 0);
      this.close.setMatrixAt(LAMPS + i, m);
    });
    this.river.instanceMatrix.needsUpdate = this.close.instanceMatrix.needsUpdate = true;
  }
}
