// Static, vertex-coloured geometry for the "carved wooden toy" family: props, structures and
// vehicle bodies. Parts are added with a transform and a colour (sRGB hex, or a per-vertex
// function), then merged into one indexed BufferGeometry drawn with the shared propMaterial.
import * as THREE from 'three';
import { col, M } from './kit.js';

const _m = new THREE.Matrix4();
/** [x, y, z, rx, ry, rz, sx, sy, sz] (missing = identity) or a Matrix4 -> Matrix4 */
export function mat(m) {
  if (!m) return null;
  if (m.isMatrix4) return m;
  return M(m[0] || 0, m[1] || 0, m[2] || 0, m[3] || 0, m[4] || 0, m[5] || 0, m[6] ?? 1, m[7] ?? (m[6] ?? 1), m[8] ?? (m[6] ?? 1));
}

export class PropBuilder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.idx = []; this.n = 0; }
  /**
   * @param geo BufferGeometry (left untouched)
   * @param c sRGB hex, or (x, y, z, nx, ny, nz) -> hex in the builder's space
   * @param m transform: [x,y,z, rx,ry,rz, sx,sy,sz] or Matrix4
   */
  add(geo, c, m) {
    const g = geo.clone();
    const mm = mat(m);
    if (mm) g.applyMatrix4(mm);
    if (!g.attributes.normal) g.computeVertexNormals();
    const pa = g.attributes.position, na = g.attributes.normal, ca = c == null ? g.attributes.color : null;
    const base = this.n;
    const fn = typeof c === 'function' ? c : null;
    const fix = fn || ca ? null : col(c ?? 0xff00ff);
    for (let k = 0; k < pa.count; k++) {
      const x = pa.getX(k), y = pa.getY(k), z = pa.getZ(k);
      const nx = na.getX(k), ny = na.getY(k), nz = na.getZ(k);
      this.pos.push(x, y, z); this.nor.push(nx, ny, nz);
      if (ca) { this.col.push(ca.getX(k), ca.getY(k), ca.getZ(k)); continue; } // already linear
      const cc = fn ? col(fn(x, y, z, nx, ny, nz)) : fix;
      this.col.push(cc.r, cc.g, cc.b);
    }
    const flip = mm ? mm.determinant() < 0 : false;
    const tri = (a, b, d) => (flip ? this.idx.push(base + a, base + d, base + b) : this.idx.push(base + a, base + b, base + d));
    if (g.index) { const ia = g.index.array; for (let i = 0; i < ia.length; i += 3) tri(ia[i], ia[i + 1], ia[i + 2]); }
    else for (let i = 0; i < pa.count; i += 3) tri(i, i + 1, i + 2);
    this.n += pa.count;
    g.dispose();
    return this;
  }
  /**
   * Add with one colour per triangle: `fn(cx, cy, cz, nx, ny, nz, i)` gets the face centroid and
   * normal in the geometry's OWN space (before `m`) and the face index. Gives crisp stripes,
   * staves, strata and patches on flat-shaded parts.
   */
  addFaces(geo, fn, m) {
    const src = geo.index ? geo.toNonIndexed() : geo;
    const pa = src.attributes.position;
    const cols = new Float32Array(pa.count * 3);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < pa.count; i += 3) {
      a.fromBufferAttribute(pa, i); b.fromBufferAttribute(pa, i + 1); c.fromBufferAttribute(pa, i + 2);
      n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
      const cc = col(fn((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3, n.x, n.y, n.z, i / 3));
      for (let k = 0; k < 3; k++) { cols[(i + k) * 3] = cc.r; cols[(i + k) * 3 + 1] = cc.g; cols[(i + k) * 3 + 2] = cc.b; }
    }
    const g = src === geo ? geo.clone() : src;
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.add(g, null, m);
    g.dispose();
    return this;
  }
  /** Add with a per-vertex colour evaluated in the geometry's own space (before `m`). */
  addLocal(geo, fn, m) {
    const pa = geo.attributes.position;
    const cols = new Float32Array(pa.count * 3);
    for (let k = 0; k < pa.count; k++) { const cc = col(fn(pa.getX(k), pa.getY(k), pa.getZ(k))); cols[k * 3] = cc.r; cols[k * 3 + 1] = cc.g; cols[k * 3 + 2] = cc.b; }
    const g = geo.clone();
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.add(g, null, m);
    g.dispose();
    return this;
  }
  /** Add another builder's parts (keeping their colours) under a transform. */
  addBuilder(pb, m) {
    if (!pb.n) return this;
    const g = pb.build();
    this.add(g, null, m);
    g.dispose();
    return this;
  }
  get triangles() { return this.idx.length / 3; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// --- common carved shapes ----------------------------------------------------------------
/** A board/plank: box centred at its middle. */
export const plank = (w, h, d) => new THREE.BoxGeometry(w, h, d);
/** Open cylinder segment (for fenders, arched tops): axis along y, `a0`..`a0+len` around it. */
export const arc = (r, h, seg, a0, len, open = false) => new THREE.CylinderGeometry(r, r, h, seg, 1, open, a0, len);
/** Annular sector extruded along z: a bent strap (fenders, barrel hoops seen edge-on). */
export function band(r0, r1, a0, a1, depth, seg = 8) {
  const s = new THREE.Shape();
  for (let i = 0; i <= seg; i++) { const a = a0 + (a1 - a0) * (i / seg); const x = Math.cos(a) * r1, y = Math.sin(a) * r1; i ? s.lineTo(x, y) : s.moveTo(x, y); }
  for (let i = seg; i >= 0; i--) { const a = a0 + (a1 - a0) * (i / seg); s.lineTo(Math.cos(a) * r0, Math.sin(a) * r0); }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}
/** Deterministic pseudo-random in [0,1) for wonky carving. */
export const rnd = (n) => { const s = Math.sin(n * 91.7 + 13.1) * 43758.5453; return s - Math.floor(s); };

/** Lumpy boulder: an icosahedron pushed about by smooth noise (seam-safe: displacement is a
 *  function of position, so shared corners move together). */
export function rock(r, detail = 1, seed = 0, amt = 0.22) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / r, y = p.getY(i) / r, z = p.getZ(i) / r;
    const n = Math.sin(x * 2.3 + seed) * Math.cos(y * 1.9 + seed * 1.3) * Math.sin(z * 2.6 + seed * 0.7) + 0.45 * Math.sin((x - z) * 4.1 + y * 2.2 + seed * 2.1);
    const k = 1 + n * amt;
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}
/** Lathe from [radius, y] pairs (radius 0 closes a pole). */
export function lathe(pts, seg = 8, phi0 = 0, len = Math.PI * 2) {
  return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r), y)), seg, phi0, len);
}
/** Open cone blade (no base cap): reeds, grass, spikes. Tip up, base at y = 0. */
export function blade(r, h, seg = 3) {
  const g = new THREE.ConeGeometry(r, h, seg, 1, true);
  g.translate(0, h / 2, 0);
  return g;
}
/** Cylinder lying along x, centred (logs, axles, rolls). */
export function logX(r, len, seg = 7) {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateZ(Math.PI / 2);
  return g;
}
/** Cart/wagon wheel in the y-z plane (axle along x): rim, crossed spokes, hub. */
export function wheel(pb, r, m, rimCol, spokeCol, hubCol, spokes = 2, rimSeg = 9, hubSeg = 6) {
  const W = new PropBuilder();
  W.add(new THREE.TorusGeometry(r, r * 0.09, 3, rimSeg), rimCol, M(0, 0, 0, 0, Math.PI / 2, 0));
  for (let i = 0; i < spokes; i++) W.add(new THREE.BoxGeometry(0.05, r * 1.9, 0.05), spokeCol, M(0, 0, 0, (i / spokes) * Math.PI, 0, 0));
  W.add(new THREE.CylinderGeometry(r * 0.16, r * 0.16, 0.14, hubSeg), hubCol, M(0, 0, 0, 0, 0, Math.PI / 2));
  pb.addBuilder(W, m);
  return pb;
}
