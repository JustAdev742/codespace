// Shared toolkit for the procedural models: maths, organic shape generators, a skinned-mesh
// builder (vertex colours + rigid or blended bone weights), a tiny keyframe-clip evaluator and a
// two-bone leg IK. Everything here allocates only at build time; the per-frame helpers reuse
// module-level scratch objects.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ------------------------------------------------------------------------------------
// maths
// ------------------------------------------------------------------------------------
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
export const smoother = (t) => { t = clamp01(t); return t * t * t * (t * (t * 6 - 15) + 10); };
export const sstep = (a, b, x) => smooth((x - a) / (b - a));
/** Frame-rate independent exponential approach. */
export const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
export const wrapAngle = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
export const dampAngle = (cur, target, rate, dt) => cur + wrapAngle(target - cur) * (1 - Math.exp(-rate * dt));
/** 0 -> 1 -> 0 bump over [a, b]. */
export const bump = (x, a, b) => (x <= a || x >= b ? 0 : Math.sin(((x - a) / (b - a)) * Math.PI));
/** Smooth pseudo-random wander in [-1, 1] (sum of incommensurate sines). */
export const wander = (t, seed = 0) => (Math.sin(t * 0.73 + seed * 1.7) * 0.5 + Math.sin(t * 1.31 + seed * 3.1) * 0.3 + Math.sin(t * 2.17 + seed * 5.3) * 0.2);
/** Deterministic hash in [0, 1). */
export const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
export const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);

/** Critically damped spring (value + velocity): follow-through for hats, tails, crests. */
export class Spring {
  constructor(freq = 6, zeta = 0.5, v0 = 0) { this.x = v0; this.v = 0; this.w = TAU * freq; this.z = zeta; }
  step(target, dt) {
    // semi-implicit Euler, sub-stepped so large dt stays stable
    const n = dt > 1 / 45 ? Math.ceil(dt * 60) : 1, h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.w * this.w * (target - this.x) - 2 * this.z * this.w * this.v;
      this.v += a * h; this.x += this.v * h;
    }
    if (!Number.isFinite(this.x)) { this.x = target; this.v = 0; }
    return this.x;
  }
}

// ------------------------------------------------------------------------------------
// colour
// ------------------------------------------------------------------------------------
const _colCache = new Map();
/** sRGB hex -> THREE.Color in the working (linear) space, cached. */
export function col(hex) {
  let c = _colCache.get(hex);
  if (!c) { c = new THREE.Color(hex); _colCache.set(hex, c); }
  return c;
}
/** Mix two sRGB hex colours in sRGB space (what an artist expects). */
export function mix(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}
/** Multiply an sRGB hex colour's channels by k (k < 1 darkens). */
export function shade(a, k) {
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return (f((a >> 16) & 255) << 16) | (f((a >> 8) & 255) << 8) | f(a & 255);
}

// ------------------------------------------------------------------------------------
// shape generators (indexed BufferGeometry with smooth normals)
// ------------------------------------------------------------------------------------
/**
 * Closed organic surface. `f(u, v, out)` writes a point for u in [0,1) around and v in [0,1]
 * from the bottom pole (v=0) to the top pole (v=1). Single pole vertices, shared seam, so the
 * normals are smooth everywhere.
 */
export function blob(nu, nv, f) {
  const nVerts = 2 + (nv - 1) * nu;
  const pos = new Float32Array(nVerts * 3);
  const p = [0, 0, 0];
  let o = 0;
  const put = () => { pos[o++] = p[0]; pos[o++] = p[1]; pos[o++] = p[2]; };
  f(0, 0, p); put();
  for (let j = 1; j < nv; j++) for (let i = 0; i < nu; i++) { f(i / nu, j / nv, p); put(); }
  f(0, 1, p); put();
  const idx = [];
  const ring = (j, i) => 1 + (j - 1) * nu + (i % nu);
  for (let i = 0; i < nu; i++) idx.push(0, ring(1, i + 1), ring(1, i));
  for (let j = 1; j < nv - 1; j++) for (let i = 0; i < nu; i++) {
    const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
    idx.push(a, b, c, a, c, d);
  }
  const top = nVerts - 1;
  for (let i = 0; i < nu; i++) idx.push(ring(nv - 1, i), ring(nv - 1, i + 1), top);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Lathe-like blob from a profile: `prof(v)` returns [radius, y] for v in [0,1] (bottom to top).
 * sx/sz squash the cross-section; `warp(x, y, z, u, v, out)` may displace the point.
 */
export function bean({ nu = 12, nv = 8, prof, sx = 1, sz = 1, warp = null }) {
  return blob(nu, nv, (u, v, out) => {
    const [r0, y] = prof(v);
    const r = v <= 0 || v >= 1 ? 0 : r0; // poles sit on the axis, so an open profile end closes flat
    const a = u * TAU;
    out[0] = Math.sin(a) * r * sx; out[1] = y; out[2] = Math.cos(a) * r * sz;
    if (warp) warp(out[0], out[1], out[2], u, v, out);
  });
}

/** Torus-topology surface: f(u, v, out) with both u and v wrapping over [0, 1). */
export function ring(nu, nv, f) {
  const pos = new Float32Array(nu * nv * 3);
  const p = [0, 0, 0];
  let o = 0;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { f(i / nu, j / nv, p); pos[o++] = p[0]; pos[o++] = p[1]; pos[o++] = p[2]; }
  const idx = [];
  const at = (i, j) => (j % nv) * nu + (i % nu);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Hat brim: an annulus from rIn to rOut, `th` thick, with a rounded lip. `warp(x, y, z, a, r, out)`
 * bends it (a = angle around, 0 = front +z; r = radius). nv = points around the cross-section.
 */
export function brim(rIn, rOut, th, nu = 18, warp = null, nv = 4) {
  const mid = (rIn + rOut) / 2, hw = (rOut - rIn) / 2;
  return ring(nu, nv, (u, v, out) => {
    const a = u * TAU, c = v * TAU;
    const cx = Math.cos(c), sy = Math.sin(c);
    const r = mid + Math.sign(cx) * Math.pow(Math.abs(cx), 0.6) * hw;
    out[0] = Math.sin(a) * r; out[1] = sy * th * 0.5; out[2] = Math.cos(a) * r;
    if (warp) warp(out[0], out[1], out[2], a, r, out);
  });
}

/** Ellipsoid centred on the origin with radii rx, ry, rz. */
export function ellipsoid(rx, ry, rz, nu = 12, nv = 8) {
  return blob(nu, nv, (u, v, out) => {
    const th = v * Math.PI, a = u * TAU, s = Math.sin(th);
    out[0] = Math.sin(a) * s * rx; out[1] = -Math.cos(th) * ry; out[2] = Math.cos(a) * s * rz;
  });
}

const _t = new THREE.Vector3(), _n = new THREE.Vector3(), _b = new THREE.Vector3(), _tmp = new THREE.Vector3();
/**
 * Tube along a polyline with rounded (or flat) ends. `radius(i, t)` per ring (t = 0..1 along).
 * Returns indexed geometry; `geo.userData.ring[k]` is the path parameter (0..n-1) of vertex k,
 * which skinning callbacks use to blend weights along a bone chain.
 * opts: { nu, capStart, capEnd (number of cap rings, 0 = flat), up: initial normal hint, sx, sy }
 */
export function tube(path, radius, opts = {}) {
  const nu = opts.nu || 8, n = path.length;
  const capS = opts.capStart ?? 2, capE = opts.capEnd ?? 2;
  const sx = opts.sx || 1, sy = opts.sy || 1;
  const P = path.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const R = (i) => (typeof radius === 'function' ? radius(i, i / Math.max(1, n - 1)) : radius);
  // tangents and parallel-transported frames
  const T = [], N = [], B = [];
  for (let i = 0; i < n; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
    T.push(new THREE.Vector3().subVectors(b, a).normalize());
  }
  const hint = opts.up ? new THREE.Vector3(...opts.up) : (Math.abs(T[0].y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0));
  N.push(new THREE.Vector3().copy(hint).addScaledVector(T[0], -hint.dot(T[0])).normalize());
  for (let i = 1; i < n; i++) {
    const nn = N[i - 1].clone().addScaledVector(T[i], -N[i - 1].dot(T[i]));
    if (nn.lengthSq() < 1e-8) nn.copy(N[i - 1]); else nn.normalize();
    N.push(nn);
  }
  for (let i = 0; i < n; i++) B.push(new THREE.Vector3().crossVectors(T[i], N[i]).normalize());
  // rings: optional cap rings before the first and after the last path point
  const rings = []; // { c: Vector3, t: Vector3, n, b, r, k }
  for (let c = capS; c >= 1; c--) {
    const ph = (c / (capS + 1)) * (Math.PI / 2);
    const r0 = R(0);
    rings.push({ c: P[0].clone().addScaledVector(T[0], -Math.sin(ph) * r0), n: N[0], b: B[0], r: Math.cos(ph) * r0, k: 0 });
  }
  for (let i = 0; i < n; i++) rings.push({ c: P[i], n: N[i], b: B[i], r: R(i), k: i });
  for (let c = 1; c <= capE; c++) {
    const ph = (c / (capE + 1)) * (Math.PI / 2);
    const r1 = R(n - 1);
    rings.push({ c: P[n - 1].clone().addScaledVector(T[n - 1], Math.sin(ph) * r1), n: N[n - 1], b: B[n - 1], r: Math.cos(ph) * r1, k: n - 1 });
  }
  const nr = rings.length;
  const nVerts = nr * nu + 2;
  const pos = new Float32Array(nVerts * 3);
  const ringParam = new Float32Array(nVerts);
  let o = 0;
  for (let j = 0; j < nr; j++) {
    const rg = rings[j];
    for (let i = 0; i < nu; i++) {
      const a = (i / nu) * TAU;
      _tmp.copy(rg.c).addScaledVector(rg.n, Math.cos(a) * rg.r * sy).addScaledVector(rg.b, Math.sin(a) * rg.r * sx);
      pos[o * 3] = _tmp.x; pos[o * 3 + 1] = _tmp.y; pos[o * 3 + 2] = _tmp.z; ringParam[o] = rg.k; o++;
    }
  }
  // end caps (pole points)
  const s0 = capS ? P[0].clone().addScaledVector(T[0], -R(0)) : P[0];
  const s1 = capE ? P[n - 1].clone().addScaledVector(T[n - 1], R(n - 1)) : P[n - 1];
  pos.set([s0.x, s0.y, s0.z], o * 3); ringParam[o] = 0; const p0 = o++;
  pos.set([s1.x, s1.y, s1.z], o * 3); ringParam[o] = n - 1; const p1 = o++;
  const idx = [];
  for (let j = 0; j < nr - 1; j++) for (let i = 0; i < nu; i++) {
    const a = j * nu + i, b = j * nu + ((i + 1) % nu), c = (j + 1) * nu + ((i + 1) % nu), d = (j + 1) * nu + i;
    idx.push(a, b, c, a, c, d);
  }
  for (let i = 0; i < nu; i++) {
    idx.push(p0, (i + 1) % nu, i);
    const l = (nr - 1) * nu;
    idx.push(p1, l + i, l + ((i + 1) % nu));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.userData.ring = ringParam;
  return g;
}

/** Flat shape (array of [x, y] points) extruded along z by `depth`, centred on z = 0. */
export function slab(points, depth, curveSegments = 1) {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments });
  g.translate(0, 0, -depth / 2);
  return g;
}

export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
export const cyl = (rt, rb, h, seg = 8, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
export const cone = (r, h, seg = 8) => new THREE.ConeGeometry(r, h, seg);
export const sphere = (r, w = 10, h = 7) => new THREE.SphereGeometry(r, w, h);
export const torus = (r, t, rs = 6, ts = 12, arc = TAU) => new THREE.TorusGeometry(r, t, rs, ts, arc);
export const ico = (r, d = 0) => new THREE.IcosahedronGeometry(r, d);
/** Weld duplicated seam vertices so a primitive shades smoothly under the toon ramp. */
export function welded(geo) {
  const g = geo.index ? geo : geo;
  g.deleteAttribute('uv');
  const m = mergeVertices(g, 1e-4);
  m.computeVertexNormals();
  return m;
}

// ------------------------------------------------------------------------------------
// matrices
// ------------------------------------------------------------------------------------
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
/** Matrix from [x, y, z, rx, ry, rz, sx, sy, sz] (missing = identity). */
export function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, order = 'XYZ') {
  _e.set(rx, ry, rz, order); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

// ------------------------------------------------------------------------------------
// skinned-mesh builder
// ------------------------------------------------------------------------------------
/**
 * Accumulates parts into one indexed geometry with position, normal, color, skinIndex and
 * skinWeight. Colours are sRGB hex (converted to linear like THREE.Color does), or a function
 * (x, y, z, nx, ny, nz, k) -> hex evaluated per vertex in model space. Bones are a name, or a
 * function (x, y, z, k, geo) -> [[name, w], ...] for blended skinning.
 */
export class SkinBuilder {
  constructor(boneNames) {
    this.bi = new Map(boneNames.map((n, i) => [n, i]));
    this.pos = []; this.nor = []; this.col = []; this.si = []; this.sw = []; this.idx = [];
    this.n = 0;
  }
  bone(name) {
    const i = this.bi.get(name);
    if (i === undefined) throw new Error(`unknown bone ${name}`);
    return i;
  }
  /** @param geo BufferGeometry @param o { m: Matrix4, c: hex|fn, b: name|fn } */
  add(geo, o) {
    const g = geo.clone();
    if (o.m) g.applyMatrix4(o.m);
    if (!g.attributes.normal) g.computeVertexNormals();
    const pa = g.attributes.position, na = g.attributes.normal;
    const ring = geo.userData.ring;
    const base = this.n;
    const cfn = typeof o.c === 'function' ? o.c : null;
    const cfix = cfn ? null : col(o.c ?? 0xff00ff);
    const bfn = typeof o.b === 'function' ? o.b : null;
    const bfix = bfn ? 0 : this.bone(o.b);
    for (let k = 0; k < pa.count; k++) {
      const x = pa.getX(k), y = pa.getY(k), z = pa.getZ(k);
      const nx = na.getX(k), ny = na.getY(k), nz = na.getZ(k);
      this.pos.push(x, y, z); this.nor.push(nx, ny, nz);
      const c = cfn ? col(cfn(x, y, z, nx, ny, nz, k, ring ? ring[k] : 0)) : cfix;
      this.col.push(c.r, c.g, c.b);
      if (bfn) {
        const w = bfn(x, y, z, ring ? ring[k] : 0, k);
        let sum = 0;
        for (let i = 0; i < 4; i++) sum += w[i] ? w[i][1] : 0;
        for (let i = 0; i < 4; i++) {
          if (w[i] && sum > 0) { this.si.push(this.bone(w[i][0])); this.sw.push(w[i][1] / sum); } else { this.si.push(0); this.sw.push(0); }
        }
      } else { this.si.push(bfix, 0, 0, 0); this.sw.push(1, 0, 0, 0); }
    }
    const det = o.m ? o.m.determinant() : 1;
    if (g.index) {
      const ia = g.index.array;
      for (let i = 0; i < ia.length; i += 3) {
        if (det < 0) this.idx.push(base + ia[i], base + ia[i + 2], base + ia[i + 1]);
        else this.idx.push(base + ia[i], base + ia[i + 1], base + ia[i + 2]);
      }
    } else {
      for (let i = 0; i < pa.count; i += 3) {
        if (det < 0) this.idx.push(base + i, base + i + 2, base + i + 1); else this.idx.push(base + i, base + i + 1, base + i + 2);
      }
    }
    this.n += pa.count;
    return this;
  }
  get triangles() { return this.idx.length / 3; }
  /** A copy of everything added so far (to branch into variants). */
  clone() {
    const c = new SkinBuilder([]);
    c.bi = this.bi; c.n = this.n;
    for (const k of ['pos', 'nor', 'col', 'si', 'sw', 'idx']) c[k] = this[k].slice();
    return c;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** Blend weights along a bone chain: ring parameter r (0..n-1 over `names`). */
export function chainWeights(names, r) {
  const n = names.length;
  const f = clamp(r, 0, n - 1);
  const i = Math.min(n - 2, Math.floor(f));
  if (n === 1) return [[names[0], 1]];
  const t = f - i;
  return [[names[i], 1 - t], [names[i + 1], t]];
}

// ------------------------------------------------------------------------------------
// rigs: bone definitions -> per-instance bones sharing cached inverse bind matrices
// ------------------------------------------------------------------------------------
/**
 * defs: [[name, parentName|null, [x, y, z] relative to parent], ...] in bind pose (no rotations).
 * Returns { names, world: Map(name -> Vector3 model-space position), inverses }.
 */
export function rigDefs(defs) {
  const world = new Map();
  for (const [name, parent, p] of defs) {
    const w = new THREE.Vector3(p[0], p[1], p[2]);
    if (parent) w.add(world.get(parent));
    world.set(name, w);
  }
  const names = defs.map((d) => d[0]);
  const inverses = names.map((n) => new THREE.Matrix4().makeTranslation(-world.get(n).x, -world.get(n).y, -world.get(n).z));
  return { defs, names, world, inverses };
}
/** Fresh bones for one instance. Returns { list, by: {name: Bone}, root: Bone }. */
export function makeBones(rig) {
  const by = {}, list = [];
  for (const [name, parent, p] of rig.defs) {
    const b = new THREE.Bone();
    b.name = name; b.position.set(p[0], p[1], p[2]);
    if (parent) by[parent].add(b);
    by[name] = b; list.push(b);
  }
  return { list, by, root: list[0] };
}
/** A skinned mesh on a shared geometry, bound with identity bind matrix (mesh sits at the model origin). */
export function skinned(geo, mat, skeleton, sphere) {
  const m = new THREE.SkinnedMesh(geo, mat);
  m.bind(skeleton, new THREE.Matrix4());
  m.castShadow = true;
  m.receiveShadow = false;
  if (sphere) m.boundingSphere = sphere;
  return m;
}

// ------------------------------------------------------------------------------------
// clips: additive keyframed poses over bone channels (and named pseudo-channels)
// ------------------------------------------------------------------------------------
/**
 * Compile a clip: { dur, keys: [[t, { channel: [x, y, z] }, ease?], ...], loop? } against a
 * channel index map. Ease of a key applies to the segment arriving at it:
 * 'cr' (default, Catmull-Rom), 's' (smoothstep), 'in', 'out', 'lin', 'step'.
 */
export function compileClip(clip, chanIndex) {
  const nc = chanIndex.size;
  const keys = clip.keys.map(([t, pose, ease]) => {
    const v = new Float32Array(nc * 3);
    for (const k in pose) {
      const ci = chanIndex.get(k);
      if (ci === undefined) continue;
      const a = pose[k];
      v[ci * 3] = a[0] || 0; v[ci * 3 + 1] = a[1] || 0; v[ci * 3 + 2] = a[2] || 0;
    }
    return { t, v, ease: ease || clip.ease || 'cr' };
  });
  const used = [];
  for (let c = 0; c < nc * 3; c++) if (keys.some((k) => k.v[c] !== 0)) used.push(c);
  return { dur: clip.dur, loop: !!clip.loop, hold: !!clip.hold, keys, used: Int16Array.from(used) };
}
const easeFn = {
  s: smooth,
  in: (u) => u * u * u,
  out: (u) => 1 - (1 - u) * (1 - u) * (1 - u),
  lin: (u) => u,
  step: (u) => (u < 1 ? 0 : 1),
};
/** Add w * clip(t) into `out` (Float32Array, channels*3). */
export function sampleClip(c, t, w, out) {
  const keys = c.keys, n = keys.length;
  if (c.loop) { t %= c.dur; if (t < 0) t += c.dur; } else t = clamp(t, 0, c.dur);
  let i = 0;
  while (i < n - 2 && t >= keys[i + 1].t) i++;
  const k1 = keys[i], k2 = keys[Math.min(n - 1, i + 1)];
  const span = k2.t - k1.t;
  const u = span > 1e-6 ? clamp01((t - k1.t) / span) : 1;
  const used = c.used;
  if (k2.ease === 'cr') {
    const k0 = keys[Math.max(0, i - 1)], k3 = keys[Math.min(n - 1, i + 2)];
    const u2 = u * u, u3 = u2 * u;
    for (let j = 0; j < used.length; j++) {
      const ch = used[j];
      const p0 = k0.v[ch], p1 = k1.v[ch], p2 = k2.v[ch], p3 = k3.v[ch];
      const v = 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
      out[ch] += v * w;
    }
  } else {
    const e = easeFn[k2.ease] ? easeFn[k2.ease](u) : smooth(u);
    for (let j = 0; j < used.length; j++) {
      const ch = used[j];
      out[ch] += (k1.v[ch] + (k2.v[ch] - k1.v[ch]) * e) * w;
    }
  }
}

/**
 * One-shot player with cross-fade: play() moves the running clip to a fading slot, so an
 * interruption never pops. `weight` envelopes fade each clip in and out at its ends.
 */
export class ClipPlayer {
  constructor(lib) { this.lib = lib; this.cur = null; this.prev = null; }
  play(name, speed = 1, opts = null) {
    const c = this.lib[name];
    if (!c) return false;
    if (this.cur) { this.prev = this.cur; this.prev.fade = 0; }
    this.cur = { name, c, t: 0, speed, opts, fade: 1 };
    return true;
  }
  get name() { return this.cur ? this.cur.name : ''; }
  get time() { return this.cur ? this.cur.t : 0; }
  /** progress 0..1 of the running clip (1 when idle) */
  get u() { return this.cur ? clamp01(this.cur.t / this.cur.c.dur) : 1; }
  stop() { if (this.cur) { this.prev = this.cur; this.prev.fade = 0; this.cur = null; } }
  update(dt, out) {
    const env = (a, fadeIn, fadeOut) => {
      const d = a.c.dur;
      if (a.c.loop) return 1;
      return Math.min(1, a.t / fadeIn + 0.0001, (d - a.t) / fadeOut + 0.0001);
    };
    if (this.prev) {
      this.prev.t += dt * this.prev.speed;
      this.prev.fade += dt / 0.14;
      const w = (1 - smooth(this.prev.fade)) * (this.prev.c.hold ? 1 : clamp01(env(this.prev, 0.001, 0.12)));
      if (this.prev.c.hold) this.prev.t = Math.min(this.prev.t, this.prev.c.dur);
      if (w <= 0.001 || (this.prev.t >= this.prev.c.dur && !this.prev.c.loop && !this.prev.c.hold)) this.prev = null;
      else sampleClip(this.prev.c, this.prev.t, w, out);
    }
    if (this.cur) {
      this.cur.t += dt * this.cur.speed;
      const a = this.cur;
      if (a.c.hold && a.t >= a.c.dur) { a.t = a.c.dur; sampleClip(a.c, a.t, 1, out); return; }
      if (!a.c.loop && a.t >= a.c.dur) { this.cur = null; return; }
      const w = a.c.hold ? clamp01(a.t / 0.05) : clamp01(env(a, 0.05, 0.08));
      sampleClip(a.c, a.t, w, out);
    }
  }
}

// ------------------------------------------------------------------------------------
// two-bone IK (legs): places the foot at a target given in the hips bone's parent space
// ------------------------------------------------------------------------------------
const DOWN = new THREE.Vector3(0, -1, 0);
const _ik = { d: new THREE.Vector3(), pole: new THREE.Vector3(), t: new THREE.Vector3(), k: new THREE.Vector3(), s: new THREE.Vector3(), q: new THREE.Quaternion(), qi: new THREE.Quaternion(), hq: new THREE.Quaternion(), m: new THREE.Matrix4() };
/**
 * Solve a straight-in-bind-pose leg (thigh -> shin -> foot, both segments pointing down in bind
 * pose) so the ankle reaches `target` (Vector3 in the thigh's parent space). `pole` is the knee
 * direction (in the same space). Writes thigh/shin quaternions. Returns the reach fraction.
 */
export function solveLeg(thigh, shin, target, a, b, pole) {
  const { d, t, k, s, q, qi } = _ik;
  d.subVectors(target, thigh.position);
  let D = d.length();
  const maxD = (a + b) * 0.999, minD = Math.abs(a - b) + 0.02;
  if (D < 1e-5) { d.set(0, -1, 0); D = minD; }
  const reach = D / (a + b);
  D = clamp(D, minD, maxD);
  d.normalize();
  // angle between the target line and the thigh (law of cosines)
  const cosA = clamp((a * a + D * D - b * b) / (2 * a * D), -1, 1);
  const alpha = Math.acos(cosA);
  // bend toward the pole, perpendicular to d
  _ik.pole.copy(pole).addScaledVector(d, -pole.dot(d));
  if (_ik.pole.lengthSq() < 1e-8) _ik.pole.set(0, 0, 1).addScaledVector(d, -d.z);
  _ik.pole.normalize();
  t.copy(d).multiplyScalar(Math.cos(alpha)).addScaledVector(_ik.pole, Math.sin(alpha)).normalize();
  thigh.quaternion.setFromUnitVectors(DOWN, t);
  // knee point, then shin direction in thigh-local space
  k.copy(thigh.position).addScaledVector(t, a);
  s.copy(d).multiplyScalar(D).add(thigh.position).sub(k).normalize();
  qi.copy(thigh.quaternion).invert();
  s.applyQuaternion(qi);
  shin.quaternion.setFromUnitVectors(DOWN, s);
  q.identity();
  return reach;
}
/** Set `foot` so its world-space orientation is level (pitch about the body's x axis), given its parents. */
export function levelFoot(foot, parentWorldQ, pitch, yawQ) {
  const { q, qi } = _ik;
  qi.copy(parentWorldQ).invert();
  q.setFromAxisAngle(_ik.k.set(1, 0, 0), pitch);
  foot.quaternion.copy(qi).multiply(yawQ).multiply(q);
}
export { DOWN };
