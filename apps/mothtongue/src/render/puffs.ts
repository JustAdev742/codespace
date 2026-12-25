// Dust, breathed on to the picture with a dry brush; and wool, which comes out of people in tufts when they are hit.

import * as THREE from 'three';
import { hash } from './noise.ts';
import { AIR, AIRS, night } from './paint.ts';
import { mixTint, tint, type Tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';

const MAX = 64;
const MOTES = 110;

// What both of them are lit by.
const LIT = /* glsl */ `
uniform float uDay;
vec3 litBy(vec3 tint, vec3 n, vec3 at) {
  vec3 f = uFire.xyz - at;
  float d2 = dot(f, f);
  vec3 l = f / sqrt(d2);
  vec3 v = normalize(at - cameraPosition);
  // Lit from the side it is on, and right through when the fire is behind it.
  float lit = 0.32 + 0.68 * max(0.0, dot(n, l)) + 1.3 * pow(max(0.0, dot(v, l)), 5.0);
  float day = smoothstep(0.3, 1.0, uDay);
  // Out of doors by day there is light on both sides of it.
  return tint * (mix(vec3(0.05, 0.065, 0.12), vec3(0.3, 0.31, 0.36), day) + mix(vec3(0.09, 0.11, 0.17), vec3(0.78, 0.62, 0.44), day) * max(0.0, dot(n, uMoonDir)) + vec3(1.0, 0.44, 0.15) * uFire.w * lit * 5.2 / (1.5 + d2 * 0.17));
}`;

interface Puff {
  p: THREE.Vector3;
  v: THREE.Vector3;
  size: number;
  t: number;
  life: number;
  turn: number;
  spin: number;
  piece: number;
  color: THREE.Color;
  squash: number;
  drag: number;
  fall: number;
}

const PIECE = 256;
/**
 * Wool, pulled apart in the fingers and drawn a hair at a time: how light each hair is, and how much of it there is.
 * What is deepest was drawn first and is darkest, so that it can be pulled about later until only the last few are left.
 * Three bits of wool; and one of chaff, for when it was something else.
 */
function teased(): THREE.DataTexture {
  const c = document.createElement('canvas');
  c.width = c.height = PIECE * 2;
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  g.lineCap = 'round';
  let n = 0;
  const rnd = (): number => hash(++n * 1.37 + 5);
  for (let v = 0; v < 4; v++) {
    const chaff = v === 3;
    g.save();
    g.beginPath();
    g.rect((v % 2) * PIECE, (v >> 1) * PIECE, PIECE, PIECE);
    g.clip();
    g.translate(((v % 2) + 0.5) * PIECE, ((v >> 1) + 0.5) * PIECE);
    g.scale(PIECE / 2, PIECE / 2);
    const lobes = [0, 1, 2, 3].map((i) => ({ a: i * 1.7 + rnd() * 1.1, r: 0.12 + 0.16 * rnd(), wide: 0.2 + 0.13 * rnd() }));
    const many = chaff ? 40 : 560;
    for (let i = 0; i < many; i++) {
      const k = i / many;
      const lobe = lobes[i % 4] as (typeof lobes)[number];
      const a = rnd() * Math.PI * 2;
      const r = lobe.wide * Math.sqrt(rnd());
      let x = Math.cos(lobe.a) * lobe.r + Math.cos(a) * r;
      let y = Math.sin(lobe.a) * lobe.r + Math.sin(a) * r;
      let way = rnd() * Math.PI * 2;
      // Most of it is tight in, and curls; a few hairs have got away.
      const loose = rnd() < 0.14;
      const long = chaff ? 0.14 + 0.3 * rnd() : loose ? 0.5 + 0.4 * rnd() : 0.14 + 0.26 * rnd();
      const curl = chaff ? 0 : (rnd() - 0.5) * (loose ? 9 : 24);
      g.beginPath();
      g.moveTo(x, y);
      for (let j = 0; j < 12; j++) {
        way += (curl * long) / 12;
        x += (Math.cos(way) * long) / 12;
        y += (Math.sin(way) * long) / 12;
        g.lineTo(x, y);
      }
      const light = Math.round(255 * Math.min(1, 0.3 + 0.7 * k + 0.14 * (rnd() - 0.5)));
      g.strokeStyle = `rgba(${light},${light},${light},${loose ? 0.5 : 0.62 + 0.38 * rnd()})`;
      g.lineWidth = (chaff ? 5 + 4 * rnd() : loose ? 1.5 : 1.8 + 2.4 * rnd()) / (PIECE / 2);
      g.stroke();
    }
    g.restore();
  }
  const from = g.getImageData(0, 0, PIECE * 2, PIECE * 2).data;
  const to = new Uint8Array(PIECE * PIECE * 4 * 2);
  for (let i = 0; i < PIECE * PIECE * 4; i++) {
    const a = from[i * 4 + 3] as number;
    to[i * 2] = ((from[i * 4] as number) * a) / 255;
    to[i * 2 + 1] = a;
  }
  const t = new THREE.DataTexture(to, PIECE * 2, PIECE * 2, THREE.RGFormat);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 2;
  t.needsUpdate = true;
  return t;
}

const quad = (): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

interface Cue {
  v?: [number, number, number];
  size?: number;
  life?: number;
  color?: Tint;
  lighter?: number;
  drag?: number;
  fall?: number;
  /** Bits of straw and splinters, not wool. */
  chaff?: boolean;
}

/** Soft all the way through: a smear that opens out, wears thin in the middle, and is gone. */
class Dust {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly list: (Puff | null)[] = Array.from({ length: MOTES }, () => null);
  /** How far through its life each is, its own number, and the height of the ground under it. */
  private readonly own = new THREE.InstancedBufferAttribute(new Float32Array(MOTES * 4), 4);
  private next = 0;
  private n = 0;

  constructor() {
    const g = quad();
    g.setAttribute('aOwn', this.own);
    this.mesh = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uDay: night.uDay, ...AIRS },
        vertexShader: /* glsl */ `
attribute vec4 aOwn;
varying vec2 vAt;
varying vec4 vOwn;
varying vec3 vSpot;
varying vec3 vTint;
varying vec3 vRight;
varying vec3 vUp;
void main() {
  vec3 home = instanceMatrix[3].xyz;
  float size = length(instanceMatrix[0].xyz);
  vRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vAt = position.xy;
  vOwn = aOwn;
  vTint = instanceColor;
  // Wider than it is high: it has just been kicked up off the ground.
  vSpot = home + (vRight * position.x * 1.25 + vUp * position.y * 0.9) * size;
  gl_Position = projectionMatrix * viewMatrix * vec4(vSpot, 1.0);
}`,
        fragmentShader: /* glsl */ `
varying vec2 vAt;
varying vec4 vOwn;
varying vec3 vSpot;
varying vec3 vTint;
varying vec3 vRight;
varying vec3 vUp;
${AIR}
${LIT}
float spot(vec2 p) { return fract(sin(dot(p, vec2(41.31, 289.17))) * 43758.5453); }
float soft(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(spot(i), spot(i + vec2(1.0, 0.0)), f.x), mix(spot(i + vec2(0.0, 1.0)), spot(i + 1.0), f.x), f.y);
}
void main() {
  float u = vOwn.x;
  float turn = vOwn.y * 6.28 + u * (vOwn.y - 0.5) * 1.6;
  vec2 q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * vAt;
  // Pulled about as it goes, so that no two of them ever have the same edge.
  vec2 pull = vec2(soft(q * 1.9 + vOwn.y * 37.0), soft(q * 1.9 - vOwn.y * 19.0)) - 0.5;
  vec2 w = q + pull * (0.55 + 0.7 * u);
  float puffy = soft(w * 2.3 + vOwn.y * 11.0) * 0.6 + soft(w * 5.1 - vOwn.y * 7.0) * 0.28 + soft(w * 11.0) * 0.12;
  float r = length(vAt + pull * 0.5);
  float body = smoothstep(1.0, 0.12, r);
  float thin = smoothstep(0.16 + 0.55 * u, 0.62 + 0.4 * u, body * (0.45 + 0.95 * puffy));
  float feet = smoothstep(-0.01, 0.16, vSpot.y - vOwn.z);
  float a = thin * feet * vOwn.w * (1.0 - u) * smoothstep(0.7, 1.9, length(cameraPosition - vSpot));
  if (a < 0.004) discard;
  vec3 n = normalize(vRight * vAt.x + vUp * vAt.y + cross(vRight, vUp) * sqrt(max(0.0, 1.0 - min(1.0, r * r))) + vUp * 0.25 + (puffy - 0.5) * 0.9);
  vec3 c = litBy(vTint, n, vSpot);
  gl_FragColor = vec4(throughAir(c, vSpot, cameraPosition), a);
}`,
      }),
      MOTES,
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.layers.set(GOLD_LAYER);
    for (let i = 0; i < MOTES; i++) this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
  }

  puff(x: number, y: number, z: number, o: Cue): void {
    const i = this.next;
    this.next = (i + 1) % MOTES;
    const s = ++this.n;
    this.list[i] = {
      p: new THREE.Vector3(x, y, z),
      v: new THREE.Vector3(...(o.v ?? [0, 0.4, 0])),
      size: (o.size ?? 0.16) * 2.7 * (0.75 + 0.5 * hash(s)),
      t: 0,
      life: (o.life ?? 0.6) * 1.75 * (0.8 + 0.4 * hash(s + 3)),
      turn: 0,
      spin: 0,
      piece: 0,
      color: new THREE.Color(),
      squash: 0,
      drag: o.drag ?? 4,
      fall: o.fall ?? -0.3,
    };
    this.own.setXYZW(i, 0, hash(s + 9), y - 0.07, 0.62);
    const c = o.color ? tint(o.color, o.lighter ?? 0.9) : mixTint('oatDark', 'earth', 0.45, o.lighter ?? 0.95);
    this.mesh.setColorAt(i, new THREE.Color(c[0], c[1], c[2]));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number): void {
    const m = new THREE.Matrix4();
    let last = 0;
    for (let i = 0; i < MOTES; i++) {
      const p = this.list[i];
      if (p) {
        p.t += dt;
        if (p.t < p.life) {
          p.v.multiplyScalar(Math.exp(-dt * p.drag));
          p.v.y -= p.fall * dt;
          p.p.addScaledVector(p.v, dt);
          const u = p.t / p.life;
          this.own.setX(i, u);
          // Out fast, and then only a little further.
          const k = p.size * (0.35 + 0.65 * (1 - (1 - Math.min(1, u / 0.4)) ** 3) + 0.3 * u);
          this.mesh.setMatrixAt(i, m.makeScale(k, k, k).setPosition(p.p));
          last = i + 1;
          continue;
        }
        this.list[i] = null;
      }
      this.mesh.setMatrixAt(i, m.makeScale(0, 0, 0));
    }
    this.mesh.count = last;
    this.mesh.visible = last > 0;
    this.mesh.instanceMatrix.needsUpdate = this.own.needsUpdate = true;
  }

  clear(): void {
    this.list.fill(null);
  }
}

/** Cotton wool, more or less. It is what anybody would use. */
class Wool {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly list: (Puff | null)[] = Array.from({ length: MAX }, () => null);
  /** How far through its life each is, which way up, which piece it is, and how squashed. */
  private readonly own = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private next = 0;
  private n = 0;

  constructor() {
    const g = quad();
    g.setAttribute('aOwn', this.own);
    this.mesh = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        // It is thick enough in the middle to be in focus, or out of it, like anything else.
        transparent: true,
        depthWrite: true,
        uniforms: { uHairs: { value: teased() }, uDay: night.uDay, ...AIRS },
        vertexShader: /* glsl */ `
attribute vec4 aOwn;
varying vec2 vAt;
varying vec2 vPiece;
varying float vAge;
varying vec3 vSpot;
varying vec3 vTint;
varying vec3 vNormalNow;
void main() {
  vec3 home = instanceMatrix[3].xyz;
  float size = length(instanceMatrix[0].xyz);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float c = cos(aOwn.y);
  float s = sin(aOwn.y);
  vec2 p = position.xy * vec2(1.0 + aOwn.w, 1.0 - aOwn.w);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  vAt = position.xy;
  vPiece = vec2(mod(aOwn.z, 2.0), floor(aOwn.z * 0.5));
  vAge = aOwn.x;
  vTint = instanceColor;
  // A round thing, lit round.
  vNormalNow = right * p.x + up * p.y;
  vSpot = home + (right * p.x + up * p.y) * size;
  gl_Position = projectionMatrix * viewMatrix * vec4(vSpot, 1.0);
}`,
        fragmentShader: /* glsl */ `
uniform sampler2D uHairs;
varying vec2 vAt;
varying vec2 vPiece;
varying float vAge;
varying vec3 vSpot;
varying vec3 vTint;
varying vec3 vNormalNow;
${AIR}
${LIT}
void main() {
  vec2 at = (vPiece + clamp(vAt * 0.5 + 0.5, 0.004, 0.996)) * 0.5;
  vec2 hairs = texture2D(uHairs, at).rg;
  float light = hairs.r / max(hairs.g, 0.02);
  // Pulled apart: what is underneath goes first, and at last there are only a few hairs in the air.
  float pulled = smoothstep(0.3, 1.0, vAge);
  float a = hairs.g * smoothstep(pulled * 1.08 - 0.16, pulled * 1.08 + 0.06, light);
  // And round every hair there are a hundred too fine to see.
  float fluff = texture2D(uHairs, at, 3.4).g;
  fluff = fluff * fluff * 0.8 * (1.0 - 0.8 * pulled) * step(vPiece.x + vPiece.y, 1.5);
  light = mix(0.62, light, a);
  a = max(a, fluff) * (1.0 - smoothstep(0.86, 1.0, vAge));
  if (a < 0.03) discard;
  vec3 toEye = normalize(cameraPosition - vSpot);
  vec3 n = normalize(vNormalNow * 1.5 + toEye * sqrt(max(0.05, 1.0 - dot(vAt, vAt))) + vec3(0.0, 0.2, 0.0));
  vec3 c = litBy(vTint, n, vSpot) * mix(0.34, 1.16, light * light);
  gl_FragColor = vec4(throughAir(c, vSpot, cameraPosition), a);
}`,
      }),
      MAX,
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.layers.set(GOLD_LAYER);
    for (let i = 0; i < MAX; i++) this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
  }

  tuft(x: number, y: number, z: number, o: Cue): void {
    const i = this.next;
    this.next = (i + 1) % MAX;
    const s = ++this.n;
    const piece = o.chaff ? 3 : Math.floor(hash(s + 4) * 2.999);
    this.list[i] = {
      p: new THREE.Vector3(x, y, z),
      v: new THREE.Vector3(...(o.v ?? [0, 0.4, 0])),
      size: (o.size ?? 0.16) * 1.9 * (0.75 + 0.5 * hash(s)),
      t: 0,
      life: (o.life ?? 0.6) * 1.35 * (0.8 + 0.4 * hash(s + 3)),
      turn: hash(s) * 6.28,
      spin: (hash(s + 5) - 0.5) * (o.chaff ? 12 : 5),
      drag: o.drag ?? 4,
      fall: o.fall ?? -0.35,
      piece,
      color: new THREE.Color(...(o.color ? tint(o.color, o.lighter ?? 0.9) : mixTint('oatPale', 'earth', 0.5, o.lighter ?? 0.92))),
      squash: 0.22 * (hash(s + 6) - 0.3),
    };
  }

  update(dt: number, eye: THREE.Vector3): void {
    const m = new THREE.Matrix4();
    const up: { p: Puff; far: number }[] = [];
    this.list.forEach((p, i) => {
      if (!p) return;
      p.t += dt;
      if (p.t >= p.life) {
        this.list[i] = null;
        return;
      }
      p.v.multiplyScalar(Math.exp(-dt * p.drag));
      p.v.y -= p.fall * dt;
      p.p.addScaledVector(p.v, dt);
      p.turn += p.spin * dt;
      p.spin *= Math.exp(-dt * 1.5);
      up.push({ p, far: p.p.distanceTo(eye) });
    });
    // The furthest first, or they cut each other's hair.
    up.sort((a, b) => b.far - a.far).forEach(({ p, far }, i) => {
      const u = p.t / p.life;
      // Out in one go, and then it opens. But nothing the size of a plum gets to fill the lens.
      const open = p.size * (1 - (1 - Math.min(1, u / 0.14)) ** 3) * (0.86 + (p.piece === 3 ? 0.1 : 0.52) * u);
      const k = Math.max(0.0001, open * Math.min(1, Math.max(0, (far - 0.7) / 2.4)));
      this.own.setXYZW(i, u, p.turn, p.piece, p.squash);
      this.mesh.setColorAt(i, p.color);
      this.mesh.setMatrixAt(i, m.makeScale(k, k, k).setPosition(p.p));
    });
    this.mesh.count = up.length;
    this.mesh.visible = up.length > 0;
    this.mesh.instanceMatrix.needsUpdate = this.own.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.list.fill(null);
  }
}

export class Puffs {
  readonly group = new THREE.Group();
  private readonly dust = new Dust();
  private readonly wool = new Wool();
  private n = 0;

  constructor() {
    this.group.add(this.dust.mesh, this.wool.mesh);
  }

  /** Dust. */
  puff(x: number, y: number, z: number, o: Cue = {}): void {
    this.dust.puff(x, y, z, o);
  }

  /** A tuft of wool, or a bit of whatever it was. */
  tuft(x: number, y: number, z: number, o: Cue = {}): void {
    this.n++;
    this.wool.tuft(x, y, z, o);
  }

  /** A ring of dust, running outwards. */
  ring(x: number, y: number, z: number, n: number, speed: number, size: number, o: { color?: Tint; life?: number; r?: number } = {}): void {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + hash(this.n + i) * 0.7;
      const s = speed * (0.7 + 0.6 * hash(this.n + i * 3));
      const r = o.r ?? 0.15;
      this.puff(x + Math.sin(a) * r, y + 0.07, z + Math.cos(a) * r, { v: [Math.sin(a) * s, 0.25 + 0.5 * hash(i), Math.cos(a) * s], size, life: o.life, color: o.color });
    }
  }

  update(dt: number, eye: THREE.Vector3): void {
    this.dust.update(dt);
    this.wool.update(dt, eye);
  }

  clear(): void {
    this.dust.clear();
    this.wool.clear();
  }
}
