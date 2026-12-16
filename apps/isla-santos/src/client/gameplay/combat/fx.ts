/**
 * What a shot looks like: muzzle flash, tracer, impact and bullet hole.
 *
 * Four pooled draw calls, no allocation per shot:
 * - particles (sparks, dust, blood, muzzle fire): one Points cloud simulated on the CPU;
 * - tracers: additive line streaks that travel from the muzzle to the hit;
 * - bullet holes: instanced quads lying on the surface, recycled oldest first;
 * - flash lights: two point lights that are always in the scene (so the light count, and with
 *   it every compiled shader, never changes) and are dark between shots.
 */
import * as THREE from 'three';

const MAX_PARTICLES = 768;
const MAX_TRACERS = 48;
const MAX_HOLES = 160;
const FLASH_LIGHTS = 2;

export type ImpactKind = 'concrete' | 'metal' | 'dirt' | 'wood' | 'flesh' | 'water' | 'glass';

const particleVertex = /* glsl */ `
attribute vec4 tint;
attribute float size;
varying vec4 vTint;
uniform float uScale;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp( size * uScale / max( 0.1, -mv.z ), 1.0, 256.0 );
  vTint = tint;
}`;

/** tint.a > 1 marks an emissive particle (drawn brighter, hard core); otherwise a soft puff. */
const particleFragment = /* glsl */ `
varying vec4 vTint;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot( d, d ) * 4.0;
  if ( r2 > 1.0 ) discard;
  float emissive = step( 1.5, vTint.a );
  float a = mix( ( 1.0 - r2 ) * ( 1.0 - r2 ), exp( -r2 * 5.0 ), emissive );
  float alpha = a * mix( vTint.a, vTint.a - 2.0, emissive );
  gl_FragColor = vec4( vTint.rgb * mix( 1.0, 3.0, emissive ), alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

interface Particle {
  life: number;
  ttl: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  size0: number;
  size1: number;
  alpha: number;
  emissive: boolean;
}

interface Tracer {
  live: boolean;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
  length: number;
  travelled: number;
  speed: number;
  streak: number;
}

/** A bullet-hole texture: dark centre, chipped pale rim, soft edge. */
function holeTexture(): THREE.Texture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const lobes = Array.from({ length: 9 }, () => 0.75 + rnd() * 0.5);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size - 0.5, v = (y + 0.5) / size - 0.5;
      const ang = Math.atan2(v, u);
      const k = ((ang + Math.PI) / (Math.PI * 2)) * lobes.length;
      const i0 = Math.floor(k) % lobes.length, i1 = (i0 + 1) % lobes.length, f = k - Math.floor(k);
      const wobble = lobes[i0]! * (1 - f) + lobes[i1]! * f;
      const r = Math.hypot(u, v) * 2 / wobble;
      const core = r < 0.22 ? 1 : Math.max(0, 1 - (r - 0.22) / 0.2);
      const rim = Math.max(0, 1 - Math.abs(r - 0.5) / 0.22);
      const fade = Math.max(0, 1 - Math.max(0, r - 0.6) / 0.4);
      const shade = 40 + 150 * rim * (1 - core) + rnd() * 18;
      const c = Math.round(shade * (1 - core) + 8 * core);
      const a = Math.min(1, core + rim * 0.55) * fade;
      const o = (y * size + x) * 4;
      data[o] = c;
      data[o + 1] = c * 0.97;
      data[o + 2] = c * 0.93;
      data[o + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _n = new THREE.Vector3(), _zAxis = new THREE.Vector3(0, 0, 1);

export class CombatFx {
  readonly root = new THREE.Group();
  // particles
  readonly #pPos = new Float32Array(MAX_PARTICLES * 3);
  readonly #pTint = new Float32Array(MAX_PARTICLES * 4);
  readonly #pSize = new Float32Array(MAX_PARTICLES);
  readonly #parts: Particle[] = [];
  readonly #pGeo = new THREE.BufferGeometry();
  readonly #pMat: THREE.ShaderMaterial;
  #pNext = 0;
  #pLive = 0;
  // tracers
  readonly #tPos = new Float32Array(MAX_TRACERS * 6);
  readonly #tCol = new Float32Array(MAX_TRACERS * 6);
  readonly #tracers: Tracer[] = [];
  readonly #tGeo = new THREE.BufferGeometry();
  #tNext = 0;
  // holes
  readonly #holes: THREE.InstancedMesh;
  #hNext = 0;
  #hCount = 0;
  // lights
  readonly #lights: THREE.PointLight[] = [];
  readonly #lightLife = new Float32Array(FLASH_LIGHTS);
  #lNext = 0;
  #seed = 9871;

  constructor() {
    this.root.name = 'combat-fx';
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.#parts.push({ life: 0, ttl: 1, vx: 0, vy: 0, vz: 0, gravity: 0, drag: 0, size0: 0, size1: 0, alpha: 0, emissive: false });
    }
    this.#pGeo.setAttribute('position', new THREE.BufferAttribute(this.#pPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.#pGeo.setAttribute('tint', new THREE.BufferAttribute(this.#pTint, 4).setUsage(THREE.DynamicDrawUsage));
    this.#pGeo.setAttribute('size', new THREE.BufferAttribute(this.#pSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.#pMat = new THREE.ShaderMaterial({
      name: 'combat-particles', vertexShader: particleVertex, fragmentShader: particleFragment,
      uniforms: { uScale: { value: 600 } }, transparent: true, depthWrite: false,
    });
    const points = new THREE.Points(this.#pGeo, this.#pMat);
    points.frustumCulled = false;
    points.renderOrder = 6;
    this.root.add(points);

    for (let i = 0; i < MAX_TRACERS; i++) {
      this.#tracers.push({ live: false, ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 1, length: 0, travelled: 0, speed: 0, streak: 0 });
    }
    this.#tGeo.setAttribute('position', new THREE.BufferAttribute(this.#tPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.#tGeo.setAttribute('color', new THREE.BufferAttribute(this.#tCol, 3).setUsage(THREE.DynamicDrawUsage));
    const lines = new THREE.LineSegments(this.#tGeo, new THREE.LineBasicMaterial({
      name: 'combat-tracers', vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    lines.frustumCulled = false;
    lines.renderOrder = 6;
    this.root.add(lines);

    const holeGeo = new THREE.PlaneGeometry(1, 1);
    const holeMat = new THREE.MeshBasicMaterial({
      name: 'bullet-holes', map: holeTexture(), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.#holes = new THREE.InstancedMesh(holeGeo, holeMat, MAX_HOLES);
    this.#holes.count = 0;
    this.#holes.frustumCulled = false;
    this.#holes.renderOrder = 2;
    this.#holes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.#holes);

    for (let i = 0; i < FLASH_LIGHTS; i++) {
      const l = new THREE.PointLight(0xffc27a, 0, 9, 2);
      l.castShadow = false;
      this.#lights.push(l);
      this.root.add(l);
    }
  }

  #rnd(): number {
    this.#seed = (this.#seed * 1664525 + 1013904223) >>> 0;
    return this.#seed / 4294967296;
  }

  /** Pixels per metre at 1 m from the camera (viewport height and vertical field of view). */
  setView(heightPx: number, fovDeg: number): void {
    this.#pMat.uniforms.uScale!.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  #spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, ttl: number, size0: number, size1: number,
    r: number, g: number, b: number, alpha: number, gravity: number, drag: number, emissive: boolean): void {
    const i = this.#pNext;
    this.#pNext = (this.#pNext + 1) % MAX_PARTICLES;
    const p = this.#parts[i]!;
    p.life = ttl;
    p.ttl = ttl;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.drag = drag;
    p.size0 = size0;
    p.size1 = size1;
    p.alpha = alpha;
    p.emissive = emissive;
    this.#pPos[i * 3] = x;
    this.#pPos[i * 3 + 1] = y;
    this.#pPos[i * 3 + 2] = z;
    this.#pTint[i * 4] = r;
    this.#pTint[i * 4 + 1] = g;
    this.#pTint[i * 4 + 2] = b;
    this.#pLive = Math.max(this.#pLive, i + 1);
  }

  /** Flash at the muzzle: a burst of fire along the barrel, a wisp of smoke and a light. */
  muzzleFlash(pos: THREE.Vector3, dir: THREE.Vector3, power = 1): void {
    const n = 5 + Math.round(3 * power);
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const sp = (6 + 16 * this.#rnd()) * (0.6 + 0.4 * power);
      const j = 1.6;
      this.#spawn(
        pos.x + dir.x * 0.03 * i, pos.y + dir.y * 0.03 * i, pos.z + dir.z * 0.03 * i,
        dir.x * sp + (this.#rnd() - 0.5) * j, dir.y * sp + (this.#rnd() - 0.5) * j, dir.z * sp + (this.#rnd() - 0.5) * j,
        0.035 + 0.03 * this.#rnd(), (0.2 - 0.1 * f) * (0.7 + 0.5 * power), 0.05, 1, 0.72 - 0.25 * f, 0.3, 0.9, 0, 6, true,
      );
    }
    for (let i = 0; i < 2; i++) {
      this.#spawn(
        pos.x + dir.x * 0.08, pos.y + dir.y * 0.08, pos.z + dir.z * 0.08,
        dir.x * (0.6 + this.#rnd()) + (this.#rnd() - 0.5) * 0.3, 0.25 + this.#rnd() * 0.3, dir.z * (0.6 + this.#rnd()) + (this.#rnd() - 0.5) * 0.3,
        0.5 + 0.4 * this.#rnd(), 0.08, 0.45, 0.75, 0.75, 0.76, 0.16, -0.1, 1.5, false,
      );
    }
    const l = this.#lights[this.#lNext]!;
    l.position.copy(pos).addScaledVector(dir, 0.25);
    l.intensity = 26 * power;
    this.#lightLife[this.#lNext] = 0.06;
    this.#lNext = (this.#lNext + 1) % FLASH_LIGHTS;
  }

  /** A streak from `from` to `to`. */
  tracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const t = this.#tracers[this.#tNext]!;
    this.#tNext = (this.#tNext + 1) % MAX_TRACERS;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1.5) {
      t.live = false;
      return;
    }
    t.live = true;
    t.ox = from.x;
    t.oy = from.y;
    t.oz = from.z;
    t.dx = dx / len;
    t.dy = dy / len;
    t.dz = dz / len;
    t.length = len;
    t.travelled = Math.min(len * 0.2, 1.2);
    t.speed = 420;
    t.streak = Math.min(14, Math.max(4, len * 0.3));
  }

  /**
   * Something was hit at `pos` on a surface facing `normal`: debris by material, and a bullet
   * hole when `hole` is set (static surfaces only).
   */
  impact(pos: THREE.Vector3, normal: THREE.Vector3, kind: ImpactKind, hole = false): void {
    const nx = normal.x, ny = normal.y, nz = normal.z;
    const burst = (count: number, speed: number, spread: number, ttl: number, s0: number, s1: number,
      r: number, g: number, b: number, alpha: number, gravity: number, drag: number, emissive: boolean) => {
      for (let i = 0; i < count; i++) {
        const sp = speed * (0.35 + 0.65 * this.#rnd());
        this.#spawn(
          pos.x + nx * 0.02, pos.y + ny * 0.02, pos.z + nz * 0.02,
          (nx + (this.#rnd() - 0.5) * spread) * sp, (ny + (this.#rnd() - 0.5) * spread) * sp, (nz + (this.#rnd() - 0.5) * spread) * sp,
          ttl * (0.6 + 0.4 * this.#rnd()), s0, s1, r, g, b, alpha, gravity, drag, emissive,
        );
      }
    };
    switch (kind) {
      case 'metal':
        burst(9, 9, 1.5, 0.28, 0.035, 0.012, 1, 0.75, 0.35, 0.95, 9.8, 1, true);
        burst(2, 1.2, 0.8, 0.5, 0.06, 0.3, 0.6, 0.6, 0.6, 0.14, -0.2, 2, false);
        break;
      case 'flesh':
        burst(7, 2.6, 1.3, 0.38, 0.05, 0.13, 0.42, 0.02, 0.02, 0.6, 5, 3, false);
        burst(3, 1.1, 0.8, 0.55, 0.07, 0.3, 0.36, 0.03, 0.03, 0.3, 1.5, 3, false);
        break;
      case 'dirt':
        burst(6, 2.4, 1.1, 0.8, 0.09, 0.6, 0.47, 0.39, 0.29, 0.34, 0.6, 2.2, false);
        burst(5, 4, 1.3, 0.5, 0.03, 0.02, 0.33, 0.27, 0.2, 0.9, 9.8, 0.5, false);
        break;
      case 'wood':
        burst(5, 2, 1.1, 0.6, 0.07, 0.4, 0.62, 0.5, 0.36, 0.3, 0.5, 2.2, false);
        burst(6, 4.5, 1.4, 0.5, 0.03, 0.02, 0.55, 0.42, 0.26, 0.95, 9.8, 0.5, false);
        break;
      case 'water':
        burst(8, 3.6, 0.9, 0.5, 0.06, 0.2, 0.85, 0.9, 0.95, 0.4, 9.8, 0.6, false);
        break;
      case 'glass':
        burst(10, 5, 1.6, 0.5, 0.03, 0.015, 0.8, 0.9, 0.95, 0.8, 9.8, 0.6, false);
        break;
      default:
        burst(6, 2.2, 1.0, 0.75, 0.08, 0.55, 0.62, 0.6, 0.57, 0.32, 0.4, 2.2, false);
        burst(5, 5, 1.4, 0.45, 0.028, 0.02, 0.5, 0.48, 0.45, 0.95, 9.8, 0.5, false);
        burst(2, 7, 1.5, 0.16, 0.03, 0.01, 1, 0.8, 0.45, 0.9, 9.8, 1, true);
    }
    if (hole) this.#hole(pos, normal, kind === 'metal' ? 0.07 : 0.11);
  }

  #hole(pos: THREE.Vector3, normal: THREE.Vector3, size: number): void {
    const i = this.#hNext;
    this.#hNext = (this.#hNext + 1) % MAX_HOLES;
    this.#hCount = Math.min(MAX_HOLES, this.#hCount + 1);
    _n.copy(normal).normalize();
    _q.setFromUnitVectors(_zAxis, _n);
    // Random roll about the normal so holes do not look stamped.
    _q.multiply(_qRoll.setFromAxisAngle(_zAxis, this.#rnd() * Math.PI * 2));
    const s = size * (0.8 + 0.4 * this.#rnd());
    _m.compose(_p.copy(pos).addScaledVector(_n, 0.004), _q, _s.set(s, s, 1));
    this.#holes.setMatrixAt(i, _m);
    this.#holes.count = this.#hCount;
    this.#holes.instanceMatrix.needsUpdate = true;
  }

  /** Remove every bullet hole (leaving an area, tests). */
  clearHoles(): void {
    this.#hCount = 0;
    this.#hNext = 0;
    this.#holes.count = 0;
  }

  get stats(): { particles: number; holes: number; tracers: number } {
    let particles = 0;
    for (let i = 0; i < this.#pLive; i++) if (this.#parts[i]!.life > 0) particles++;
    return { particles, holes: this.#hCount, tracers: this.#tracers.filter((t) => t.live).length };
  }

  update(dt: number): void {
    // --- particles ---------------------------------------------------------------------------
    let last = 0;
    for (let i = 0; i < this.#pLive; i++) {
      const p = this.#parts[i]!;
      if (p.life <= 0) {
        this.#pSize[i] = 0;
        this.#pTint[i * 4 + 3] = 0;
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        this.#pSize[i] = 0;
        this.#pTint[i * 4 + 3] = 0;
        continue;
      }
      last = i + 1;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vz *= k;
      p.vy = p.vy * k - p.gravity * dt;
      this.#pPos[i * 3] += p.vx * dt;
      this.#pPos[i * 3 + 1] += p.vy * dt;
      this.#pPos[i * 3 + 2] += p.vz * dt;
      const f = 1 - p.life / p.ttl;
      this.#pSize[i] = p.size0 + (p.size1 - p.size0) * f;
      const a = p.alpha * (1 - f) * Math.min(1, f * 12 + 0.4);
      this.#pTint[i * 4 + 3] = p.emissive ? 2 + a : a;
    }
    this.#pLive = last;
    this.#pGeo.setDrawRange(0, last);
    if (last > 0 || this.#dirtyParticles) {
      for (const name of ['position', 'tint', 'size'] as const) (this.#pGeo.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    }
    this.#dirtyParticles = last > 0;

    // --- tracers -----------------------------------------------------------------------------
    let segs = 0;
    for (const t of this.#tracers) {
      if (!t.live) continue;
      t.travelled += t.speed * dt;
      const head = Math.min(t.length, t.travelled);
      const tail = Math.max(0, t.travelled - t.streak);
      if (tail >= t.length) {
        t.live = false;
        continue;
      }
      const o = segs * 6;
      this.#tPos[o] = t.ox + t.dx * tail;
      this.#tPos[o + 1] = t.oy + t.dy * tail;
      this.#tPos[o + 2] = t.oz + t.dz * tail;
      this.#tPos[o + 3] = t.ox + t.dx * head;
      this.#tPos[o + 4] = t.oy + t.dy * head;
      this.#tPos[o + 5] = t.oz + t.dz * head;
      // Dark tail, bright head.
      this.#tCol[o] = 0.1;
      this.#tCol[o + 1] = 0.06;
      this.#tCol[o + 2] = 0.02;
      this.#tCol[o + 3] = 1.0;
      this.#tCol[o + 4] = 0.84;
      this.#tCol[o + 5] = 0.5;
      segs++;
    }
    this.#tGeo.setDrawRange(0, segs * 2);
    if (segs > 0) {
      (this.#tGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.#tGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }

    // --- lights ------------------------------------------------------------------------------
    for (let i = 0; i < FLASH_LIGHTS; i++) {
      if (this.#lightLife[i]! <= 0) continue;
      this.#lightLife[i]! -= dt;
      const l = this.#lights[i]!;
      if (this.#lightLife[i]! <= 0) l.intensity = 0;
      else l.intensity *= Math.exp(-30 * dt);
    }
  }

  #dirtyParticles = false;

  dispose(): void {
    this.root.removeFromParent();
    this.#pGeo.dispose();
    this.#pMat.dispose();
    this.#tGeo.dispose();
    this.#holes.geometry.dispose();
    (this.#holes.material as THREE.Material).dispose();
  }
}

const _qRoll = new THREE.Quaternion();
