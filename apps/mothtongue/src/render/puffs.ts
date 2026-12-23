// Dust, the way it is done on a table top: tufts of cotton wool, moved a little between frames.

import * as THREE from 'three';
import { hash, noise3 } from './noise.ts';
import { paint } from './paint.ts';
import { mixTint, tint, type Tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';
import { LAYER } from './textures.ts';

const MAX = 90;

// Teased out at the edges until there is hardly anything there, and light gets through what is left.
const WISPS = /* glsl */ `{
  float face = dot(normal, normalize(vViewPosition));
  float lint = texture(uStuff, vec3(vRest.xy * 1.9 + vRest.z * 1.3, ${LAYER.brush.toFixed(1)})).z * 0.6 + texture(uStuff, vec3(vRest.zy * 5.3 - vRest.x, ${LAYER.brush.toFixed(1)})).z * 0.4;
  if (face < 0.1 + lint * 0.72) discard;
  totalEmissiveRadiance += diffuseColor.rgb * vec3(0.09, 0.065, 0.07);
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

export class Puffs {
  readonly mesh: THREE.InstancedMesh;
  private readonly list: (Puff | null)[] = Array.from({ length: MAX }, () => null);
  private next = 0;
  private n = 0;

  constructor() {
    this.mesh = new THREE.InstancedMesh(tuft(), paint({ key: 'puff', bump: 0.35, tint: WISPS }), MAX);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(GOLD_LAYER);
    for (let i = 0; i < MAX; i++) this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
  }

  puff(x: number, y: number, z: number, o: { v?: [number, number, number]; size?: number; life?: number; color?: Tint; lighter?: number; drag?: number; fall?: number } = {}): void {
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

  update(dt: number): void {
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
          m.compose(p.p, q.setFromEuler(p.turn), s.setScalar(Math.max(0.0001, size)));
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
    this.list.fill(null);
  }
}
