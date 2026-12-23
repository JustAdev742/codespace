// Dust, breathed on to the picture with a dry brush; and wool, which comes out of people in tufts when they are hit.

import * as THREE from 'three';
import { hash, noise3 } from './noise.ts';
import { AIR, night, paint } from './paint.ts';
import { mixTint, tint, type Tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';
import { LAYER } from './textures.ts';

const MAX = 64;
const MOTES = 110;

// Teased out at the edges until there is hardly anything there, and light gets through what is left.
const WISPS = /* glsl */ `{
  float face = dot(normal, normalize(vViewPosition));
  float lint = texture(uStuff, vec3(vRest.xy * 1.9 + vRest.z * 1.3, ${LAYER.brush.toFixed(1)})).z * 0.6 + texture(uStuff, vec3(vRest.zy * 5.3 - vRest.x, ${LAYER.brush.toFixed(1)})).z * 0.4;
  if (face < 0.1 + lint * 0.72) discard;
  totalEmissiveRadiance += diffuseColor.rgb * vec3(0.09, 0.065, 0.07);
  // White wool, a yard from a bonfire, is only a hole in the picture.
  diffuseColor.rgb *= smoothstep(0.0, 1.0, 0.3 + 0.17 * distance(vSpot, uFire.xyz));
}`;

interface Puff {
  p: THREE.Vector3;
  v: THREE.Vector3;
  size: number;
  t: number;
  life: number;
  turn: THREE.Euler;
  spin: number;
  drag: number;
  fall: number;
}

function tuft(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const base = new THREE.IcosahedronGeometry(1, 1);
  const p = base.getAttribute('position');
  for (const [x, y, z, r] of [
    [0, 0, 0, 0.72],
    [0.5, -0.08, 0.2, 0.5],
    [-0.34, 0.18, -0.34, 0.52],
    [-0.1, 0.36, 0.34, 0.42],
  ] as const)
    for (let i = 0; i < p.count; i++) {
      const n = new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).normalize();
      const k = r * (1 + 0.26 * noise3(n.x * 2.2 + x * 9, n.y * 2.2, n.z * 2.2 + z * 9));
      const at = new THREE.Vector3(x + n.x * k, y + n.y * k, z + n.z * k);
      pos.push(at.x, at.y, at.z);
      // One soft lump, not four hard ones: the light goes round the whole of it.
      n.lerp(at.normalize(), 0.62).normalize();
      nor.push(n.x, n.y, n.z);
    }
  const g = new THREE.BufferGeometry();
  const n = pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  const surf = new Float32Array(n * 4);
  const bake = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    surf.set([LAYER.felt, 1.5, 0.98, 1], i * 4);
    bake.set([1, 0], i * 2);
  }
  g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4));
  g.setAttribute('aBake', new THREE.BufferAttribute(bake, 2));
  return g;
}

interface Cue {
  v?: [number, number, number];
  size?: number;
  life?: number;
  color?: Tint;
  lighter?: number;
  drag?: number;
  fall?: number;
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
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aOwn', this.own);
    this.mesh = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uFire: night.uFire, uMoonDir: night.uMoonDir, uAirDark: night.uAirDark, uAirMoon: night.uAirMoon },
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
  vec3 f = uFire.xyz - vSpot;
  float d2 = dot(f, f);
  vec3 l = f / sqrt(d2);
  vec3 v = normalize(vSpot - cameraPosition);
  // Lit from the side it is on, and right through when the fire is behind it.
  float lit = 0.32 + 0.68 * max(0.0, dot(n, l)) + 1.3 * pow(max(0.0, dot(v, l)), 5.0);
  vec3 c = vTint * (vec3(0.05, 0.065, 0.12) + vec3(0.09, 0.11, 0.17) * max(0.0, dot(n, uMoonDir)) + vec3(1.0, 0.44, 0.15) * uFire.w * lit * 5.2 / (1.5 + d2 * 0.17));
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
      turn: new THREE.Euler(),
      spin: 0,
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

export class Puffs {
  readonly group = new THREE.Group();
  private readonly dust = new Dust();
  private readonly mesh: THREE.InstancedMesh;
  private readonly list: (Puff | null)[] = Array.from({ length: MAX }, () => null);
  private next = 0;
  private n = 0;

  constructor() {
    this.mesh = new THREE.InstancedMesh(tuft(), paint({ key: 'puff', bump: 0.35, tint: WISPS }), MAX);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(GOLD_LAYER);
    for (let i = 0; i < MAX; i++) this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
    this.group.add(this.dust.mesh, this.mesh);
  }

  /** Dust. */
  puff(x: number, y: number, z: number, o: Cue = {}): void {
    this.dust.puff(x, y, z, o);
  }

  /** A tuft of wool, or a bit of whatever it was. */
  tuft(x: number, y: number, z: number, o: Cue = {}): void {
    const i = this.next;
    this.next = (i + 1) % MAX;
    const s = ++this.n;
    this.list[i] = {
      p: new THREE.Vector3(x, y, z),
      v: new THREE.Vector3(...(o.v ?? [0, 0.4, 0])),
      size: (o.size ?? 0.16) * (0.75 + 0.5 * hash(s)),
      t: 0,
      life: (o.life ?? 0.6) * (0.8 + 0.4 * hash(s + 3)),
      turn: new THREE.Euler(hash(s) * 6, hash(s + 1) * 6, hash(s + 2) * 6),
      spin: (hash(s + 5) - 0.5) * 5,
      drag: o.drag ?? 4,
      fall: o.fall ?? -0.35,
    };
    const c = o.color ? tint(o.color, o.lighter ?? 0.9) : mixTint('oatPale', 'earth', 0.5, o.lighter ?? 0.92);
    this.mesh.setColorAt(i, new THREE.Color(c[0], c[1], c[2]));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** A ring of them, running outwards. */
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
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    let last = 0;
    for (let i = 0; i < MAX; i++) {
      const p = this.list[i];
      if (p) {
        p.t += dt;
        if (p.t >= p.life) this.list[i] = null;
        else {
          const k = Math.exp(-dt * p.drag);
          p.v.multiplyScalar(k);
          p.v.y -= p.fall * dt * 1.0;
          p.p.addScaledVector(p.v, dt);
          p.turn.y += p.spin * dt;
          const u = p.t / p.life;
          // Up quickly; then plucked away until there is nothing left.
          const size = p.size * (1 - (1 - Math.min(1, u / 0.16)) ** 3) * (1 - Math.max(0, (u - 0.32) / 0.68) ** 1.7) * (1 + u * 0.55);
          // Nothing the size of a plum gets to fill the lens.
          const near = Math.min(1, Math.max(0, (p.p.distanceTo(eye) - 0.7) / 2.4));
          m.compose(p.p, q.setFromEuler(p.turn), s.setScalar(Math.max(0.0001, size * near)));
          this.mesh.setMatrixAt(i, m);
          last = i + 1;
          continue;
        }
      }
      this.mesh.setMatrixAt(i, m.makeScale(0, 0, 0));
    }
    this.mesh.count = last;
    this.mesh.visible = last > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    this.dust.clear();
    this.list.fill(null);
  }
}
