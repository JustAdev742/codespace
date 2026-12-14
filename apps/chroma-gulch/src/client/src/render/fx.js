// Particles, ground splats, shockwave rings and tracers. One draw call for all particles;
// everything is pooled, nothing allocates while the game runs.
import * as THREE from 'three';
import { groundLight } from './materials.js';

const MAX = 1600;
const VERT = /* glsl */ `
attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aGlow;
uniform float uScale;
varying vec3 vColor; varying float vAlpha; varying float vGlow;
void main() {
  vColor = aColor; vAlpha = aAlpha; vGlow = aGlow;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale / max(0.2, -mv.z), 0.0, 220.0);
}`;
const FRAG = /* glsl */ `
uniform vec3 uLight;
varying vec3 vColor; varying float vAlpha; varying float vGlow;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d) * 4.0;
  if (r > 1.0) discard;
  float soft = mix(1.0 - r * r, 1.0 - r, vGlow);
  gl_FragColor = vec4(vColor * mix(uLight, vec3(1.4), vGlow), vAlpha * soft);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// n, outward speed [lo, hi], upward speed [lo, hi], life [lo, hi], size start/end (m), gravity, drag, alpha, glow, colour, spread radius
const KINDS = {
  shell: { n: 8, sp: [0.8, 3.2], up: [1.4, 3.6], life: [0.45, 0.9], s0: 0.09, s1: 0.06, g: 13, drag: 0.6, a: 1, glow: 0, c: 0xf3e9d2, r: 0.1 },
  yolk: { n: 10, sp: [0.5, 2.2], up: [0.8, 2.6], life: [0.4, 0.8], s0: 0.16, s1: 0.05, g: 12, drag: 0.8, a: 0.95, glow: 0, c: 0xf0b93a, r: 0.1 },
  paint: { n: 18, sp: [0.6, 2.4], up: [0.4, 2.8], life: [0.4, 0.85], s0: 0.16, s1: 0.04, g: 9, drag: 1, a: 0.95, glow: 0, c: 0xffffff, r: 0.35 },
  hit: { n: 9, sp: [2.2, 5.5], up: [0.2, 2.4], life: [0.14, 0.3], s0: 0.2, s1: 0.02, g: 0, drag: 3, a: 1, glow: 1, c: 0xfff1b0, r: 0.1 },
  feather: { n: 7, sp: [0.8, 2.4], up: [1.0, 2.6], life: [0.9, 1.6], s0: 0.17, s1: 0.12, g: 2.6, drag: 2.6, a: 1, glow: 0, c: 0x23262e, r: 0.3 },
  splash: { n: 12, sp: [0.8, 2.6], up: [2.0, 4.6], life: [0.45, 0.85], s0: 0.13, s1: 0.05, g: 11, drag: 0.4, a: 0.8, glow: 0, c: 0xd8eef5, r: 0.3 },
  heal: { n: 10, sp: [0.2, 0.8], up: [0.9, 2.0], life: [0.6, 1.0], s0: 0.14, s1: 0.02, g: -1, drag: 1.5, a: 0.9, glow: 1, c: 0x8be0a0, r: 0.5 },
  poof: { n: 14, sp: [0.6, 2.2], up: [0.2, 1.4], life: [0.4, 0.8], s0: 0.45, s1: 1.2, g: -0.4, drag: 3, a: 0.6, glow: 0, c: 0xf5f0e6, r: 0.3 },
  star: { n: 6, sp: [0.8, 1.6], up: [0.4, 1.4], life: [0.6, 1.0], s0: 0.2, s1: 0.04, g: 1, drag: 2, a: 1, glow: 1, c: 0xffe27a, r: 0.2 },
  spark: { n: 12, sp: [1.5, 5], up: [1, 4], life: [0.25, 0.55], s0: 0.08, s1: 0.01, g: 9, drag: 0.5, a: 1, glow: 1, c: 0xffb347, r: 0.1 },
  ember: { n: 1, sp: [0.05, 0.3], up: [0.7, 1.6], life: [1.0, 2.2], s0: 0.06, s1: 0.01, g: -0.5, drag: 0.4, a: 1, glow: 1, c: 0xff8a2a, r: 0.25 },
  smoke: { n: 1, sp: [0.05, 0.25], up: [0.6, 1.1], life: [2.2, 3.6], s0: 0.35, s1: 1.5, g: -0.2, drag: 0.5, a: 0.22, glow: 0, c: 0x8a8580, r: 0.15 },
  spit: { n: 6, sp: [0.6, 2.0], up: [0.4, 1.8], life: [0.3, 0.55], s0: 0.13, s1: 0.03, g: 8, drag: 1, a: 0.9, glow: 0, c: 0xb9d86a, r: 0.1 },
  bomb: { n: 46, sp: [2.5, 8], up: [0.6, 4.2], life: [0.5, 1.0], s0: 0.3, s1: 0.06, g: 7, drag: 1.4, a: 0.95, glow: 0, c: 0xffffff, r: 0.4 },
  gold: { n: 12, sp: [0.3, 1.4], up: [0.6, 2.0], life: [0.6, 1.2], s0: 0.12, s1: 0.01, g: -0.6, drag: 1.2, a: 1, glow: 1, c: 0xffd23a, r: 0.4 },
};
const rnd = (a, b) => a + Math.random() * (b - a);
const _c = new THREE.Color();

export class Effects {
  constructor(engine, world) {
    this.engine = engine; this.world = world;
    this.n = 0;
    const f = (k) => new Float32Array(MAX * k);
    this.pos = f(3); this.col = f(3); this.size = f(1); this.alpha = f(1); this.glow = f(1);
    this.vel = f(3); this.life = f(1); this.max = f(1); this.s0 = f(1); this.s1 = f(1); this.a0 = f(1); this.grav = f(1); this.drag = f(1);
    const geo = new THREE.BufferGeometry();
    const attr = (name, arr, k) => { const a = new THREE.BufferAttribute(arr, k); a.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); return a; };
    this.aPos = attr('position', this.pos, 3); this.aCol = attr('aColor', this.col, 3); this.aSize = attr('aSize', this.size, 1);
    this.aAlpha = attr('aAlpha', this.alpha, 1); this.aGlow = attr('aGlow', this.glow, 1);
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.uniforms = { uScale: { value: 600 }, uLight: groundLight };
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false; this.points.renderOrder = 20;
    engine.scene.add(this.points);

    // ground splats (smashed eggs, paint), rings (slams, pings) and tracers (shots, tongues)
    this.splats = []; this.rings = []; this.tracers = [];
    const disc = new THREE.CircleGeometry(1, 14); disc.rotateX(-Math.PI / 2);
    for (let i = 0; i < 28; i++) {
      const m = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
      m.visible = false; m.renderOrder = 2; engine.scene.add(m); this.splats.push({ m, t: 0, life: 0 });
    }
    const ringGeo = new THREE.RingGeometry(0.86, 1, 40); ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      m.visible = false; m.renderOrder = 4; engine.scene.add(m); this.rings.push({ m, t: 0, life: 0, r0: 0, r1: 1 });
    }
    for (let i = 0; i < 24; i++) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const m = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false }));
      m.visible = false; m.frustumCulled = false; m.renderOrder = 6; engine.scene.add(m); this.tracers.push({ m, t: 0, life: 0 });
    }
    // slash arcs: a wedge whose leading edge is bright and whose tail fades out, swung through the blow
    this.arcs = [];
    const AN = 18, apos = new Float32Array((AN + 1) * 2 * 3), acol = new Float32Array((AN + 1) * 2 * 4), aidx = [];
    for (let i = 0; i <= AN; i++) {
      const u = i / AN, a = -0.5 + u; // unit arc: -0.5..0.5 of the swing's width
      for (let j = 0; j < 2; j++) {
        const k = (i * 2 + j), rad = j ? 1 : 0.42;
        apos[k * 3] = a; apos[k * 3 + 1] = 0; apos[k * 3 + 2] = rad; // x = angle fraction, z = radius; bent into shape per use
        acol[k * 4] = acol[k * 4 + 1] = acol[k * 4 + 2] = 1; acol[k * 4 + 3] = (j ? 1 : 0.15) * u * u;
      }
      if (i < AN) { const k = i * 2; aidx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
    for (let i = 0; i < 14; i++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(apos.length), 3));
      g.setAttribute('color', new THREE.BufferAttribute(acol, 4)); g.setIndex(aidx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      m.visible = false; m.frustumCulled = false; m.renderOrder = 5; engine.scene.add(m); this.arcs.push({ m, t: 0, life: 0, yaw: 0, half: 1, dir: 1 });
    }
    this._arcUnit = apos;
    this._splat = 0; this._ring = 0; this._tracer = 0; this._arc = 0;
  }

  _spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, grav, drag, glow) {
    let i = this.n;
    if (i >= MAX) i = (Math.random() * MAX) | 0; else this.n++;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i3] = r; this.col[i3 + 1] = g; this.col[i3 + 2] = b;
    this.life[i] = life; this.max[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a; this.grav[i] = grav; this.drag[i] = drag; this.glow[i] = glow;
    this.size[i] = s0; this.alpha[i] = a;
  }
  /** opts: { n, color (hex int), scale, dx, dz (bias direction) } */
  burst(kind, x, y, z, opts = {}) {
    const k = KINDS[kind];
    if (!k) return;
    const n = opts.n ?? k.n, sc = opts.scale ?? 1;
    _c.setHex(opts.color ?? k.c);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = rnd(k.sp[0], k.sp[1]) * sc, rr = Math.random() * k.r * sc;
      const j = 0.82 + Math.random() * 0.3;
      this._spawn(x + Math.sin(a) * rr, y + Math.random() * 0.15, z + Math.cos(a) * rr,
        Math.sin(a) * sp + (opts.dx || 0), rnd(k.up[0], k.up[1]) * sc, Math.cos(a) * sp + (opts.dz || 0),
        rnd(k.life[0], k.life[1]), k.s0 * sc, k.s1 * sc, _c.r * j, _c.g * j, _c.b * j, k.a, k.g, k.drag, k.glow);
    }
  }
  /** A puff of the ground's own colour. */
  dust(x, y, z, scale = 1) {
    const g = this.world.groundColorAt(x, z, _g);
    _c.setRGB(g[0], g[1], g[2], THREE.SRGBColorSpace);
    const a = Math.random() * 6.283;
    this._spawn(x, y, z, Math.sin(a) * 0.5, rnd(0.3, 0.9), Math.cos(a) * 0.5, rnd(0.6, 1.2), 0.35 * scale, 1.5 * scale, _c.r * 1.08, _c.g * 1.08, _c.b * 1.08, 0.34, -0.25, 1.6, 0);
  }
  splat(x, z, color, radius = 0.5, life = 40) {
    const s = this.splats[this._splat++ % this.splats.length];
    const m = s.m;
    m.position.set(x, this.world.heightAt(x, z) + 0.03, z);
    m.scale.set(radius * rnd(0.8, 1.25), 1, radius * rnd(0.8, 1.25)); m.rotation.y = Math.random() * 6.283;
    m.material.color.setHex(color); m.material.opacity = 0.9; m.visible = true;
    s.t = 0; s.life = life;
  }
  ring(x, y, z, r0, r1, color, life = 0.45) {
    const s = this.rings[this._ring++ % this.rings.length];
    s.m.position.set(x, y + 0.12, z); s.m.material.color.setHex(color); s.m.visible = true;
    s.t = 0; s.life = life; s.r0 = r0; s.r1 = r1;
  }
  /** A swung blow: a wedge `half` radians either side of `yaw`, out to `r`, that whips across and fades. */
  arc(x, y, z, yaw, half, r, color, life = 0.2) {
    const s = this.arcs[this._arc++ % this.arcs.length];
    const p = s.m.geometry.attributes.position, unit = this._arcUnit;
    for (let k = 0; k < p.count; k++) { const a = unit[k * 3] * half * 2, rad = unit[k * 3 + 2] * r; p.setXYZ(k, Math.sin(a) * rad, 0, Math.cos(a) * rad); }
    p.needsUpdate = true;
    s.dir = this._arc & 1 ? 1 : -1; // alternate hands
    s.m.scale.set(s.dir, 1, 1);
    s.m.position.set(x, y + 0.55, z); s.m.material.color.setHex(color); s.m.visible = true;
    s.t = 0; s.life = life; s.yaw = yaw; s.half = half;
    s.m.rotation.y = yaw - s.dir * half * 0.7;
  }
  tracer(ax, ay, az, bx, by, bz, color, life = 0.14) {
    const s = this.tracers[this._tracer++ % this.tracers.length];
    const p = s.m.geometry.attributes.position;
    p.setXYZ(0, ax, ay, az); p.setXYZ(1, bx, by, bz); p.needsUpdate = true;
    s.m.material.color.setHex(color); s.m.visible = true; s.t = 0; s.life = life;
  }
  clear() {
    this.n = 0; this.points.geometry.setDrawRange(0, 0);
    for (const s of this.splats) s.m.visible = false;
    for (const s of this.rings) s.m.visible = false;
    for (const s of this.tracers) s.m.visible = false;
    for (const s of this.arcs) s.m.visible = false;
  }
  update(dt) {
    const cam = this.engine.camera;
    this.uniforms.uScale.value = this.engine.renderer.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const { pos, vel, life, max, size, alpha, s0, s1, a0, grav, drag } = this;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      life[i] -= dt;
      if (life[i] <= 0) {
        // keep the live set compact: move the last particle into this slot
        n--;
        if (i !== n) {
          const i3 = i * 3, n3 = n * 3;
          pos[i3] = pos[n3]; pos[i3 + 1] = pos[n3 + 1]; pos[i3 + 2] = pos[n3 + 2];
          vel[i3] = vel[n3]; vel[i3 + 1] = vel[n3 + 1]; vel[i3 + 2] = vel[n3 + 2];
          this.col[i3] = this.col[n3]; this.col[i3 + 1] = this.col[n3 + 1]; this.col[i3 + 2] = this.col[n3 + 2];
          life[i] = life[n]; max[i] = max[n]; s0[i] = s0[n]; s1[i] = s1[n]; a0[i] = a0[n]; grav[i] = grav[n]; drag[i] = drag[n]; this.glow[i] = this.glow[n];
          i--;
        }
        continue;
      }
      const i3 = i * 3, k = Math.max(0, 1 - drag[i] * dt);
      vel[i3] *= k; vel[i3 + 2] *= k; vel[i3 + 1] = vel[i3 + 1] * k - grav[i] * dt;
      pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
      const u = 1 - life[i] / max[i];
      size[i] = s0[i] + (s1[i] - s0[i]) * u;
      alpha[i] = a0[i] * (u < 0.12 ? u / 0.12 : 1 - (u - 0.12) / 0.88);
    }
    this.n = n;
    const geo = this.points.geometry;
    geo.setDrawRange(0, n);
    if (n > 0 || this._dirty) {
      for (const a of [this.aPos, this.aCol, this.aSize, this.aAlpha, this.aGlow]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
      this._dirty = n > 0;
    }
    for (const s of this.splats) {
      if (!s.m.visible) continue;
      s.t += dt;
      if (s.t >= s.life) { s.m.visible = false; continue; }
      s.m.material.opacity = 0.9 * Math.min(1, (s.life - s.t) / 6);
    }
    for (const s of this.rings) {
      if (!s.m.visible) continue;
      s.t += dt;
      const u = s.t / s.life;
      if (u >= 1) { s.m.visible = false; continue; }
      const e = 1 - (1 - u) * (1 - u);
      s.m.scale.setScalar(s.r0 + (s.r1 - s.r0) * e); s.m.material.opacity = 0.85 * (1 - u);
    }
    for (const s of this.tracers) {
      if (!s.m.visible) continue;
      s.t += dt;
      if (s.t >= s.life) { s.m.visible = false; continue; }
      s.m.material.opacity = 1 - s.t / s.life;
    }
    for (const s of this.arcs) {
      if (!s.m.visible) continue;
      s.t += dt;
      const u = s.t / s.life;
      if (u >= 1) { s.m.visible = false; continue; }
      const e = 1 - (1 - u) * (1 - u) * (1 - u);
      s.m.rotation.y = s.yaw + s.dir * s.half * (-0.7 + 1.4 * e); // the bright edge travels across the swing
      s.m.material.opacity = u < 0.25 ? 0.95 : 0.95 * (1 - (u - 0.25) / 0.75);
    }
  }
}
const _g = [0, 0, 0];
