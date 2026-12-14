// Far stand-ins for scatter props, derived from the props themselves so the two can never
// drift apart: same colours, same reach, a fraction of the faces.
//
// A prop is a handful of loose parts - a trunk, skirts of needles, blobs of leaves, an arm. Each
// part (or, with `fuse`, each group of like-coloured parts: an oak's four blobs make one crown)
// is replaced by the convex hull of its extreme points in a few fixed directions. A hull through
// the extremes keeps the outline a part has from far off, where a grid-snapped copy shrinks every
// crown to a twig; thin parts survive as prisms; parts too small to see are left out.
import { Vector3 } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';

const S = Math.SQRT1_2, T = 1 / Math.sqrt(3);
const CORNERS = [];
for (const x of [-T, T]) for (const y of [-T, T]) for (const z of [-T, T]) CORNERS.push([x, y, z]);
const POLES = [[0, 1, 0], [0, -1, 0]];
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
const EDGES = [];
for (const a of [-S, S]) for (const b of [-S, S]) EDGES.push([a, b, 0], [a, 0, b], [0, a, b]);
/** How finely a part's outline is traced: 10 gives a box with a point top and bottom, 26 a round crown. */
const DIRECTIONS = { 10: [...CORNERS, ...POLES], 14: [...CORNERS, ...POLES, ...SIDES], 26: [...CORNERS, ...POLES, ...SIDES, ...EDGES] };

/**
 * @param geo BufferGeometry with position and (linear) color attributes
 * @param dirs  10, 14 or 26: how many directions each part's outline is taken in
 * @param fuse  treat loose parts of about the same colour as one part
 * @param drop  parts smaller than this fraction of the prop are left out
 * @returns {{ pos: Float32Array, col: Float32Array, tris: number }} a triangle soup: 9 floats a face in each
 */
export function farProp(geo, { dirs = 10, fuse = false, drop = 0.1 } = {}) {
  const pa = geo.attributes.position, ca = geo.attributes.color, ia = geo.index ? geo.index.array : null;
  const nTri = (ia ? ia.length : pa.count) / 3;
  const vi = (t, k) => (ia ? ia[t * 3 + k] : t * 3 + k);

  // weld by position, so faces that touch are known to touch (flat shading splits every corner)
  const weld = new Map(), wid = new Int32Array(pa.count), W = [];
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
    const key = `${Math.round(x * 500)},${Math.round(y * 500)},${Math.round(z * 500)}`;
    let id = weld.get(key);
    if (id === undefined) { id = W.length; weld.set(key, id); W.push([x, y, z]); }
    wid[i] = id;
  }
  // loose parts
  const up = new Int32Array(W.length);
  for (let i = 0; i < up.length; i++) up[i] = i;
  const find = (a) => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) up[b] = a; };
  for (let t = 0; t < nTri; t++) { join(wid[vi(t, 0)], wid[vi(t, 1)]); join(wid[vi(t, 0)], wid[vi(t, 2)]); }
  const parts = new Map();
  const partOf = (root) => { let p = parts.get(root); if (!p) parts.set(root, (p = { verts: new Set(), faces: [], rgb: [0, 0, 0] })); return p; };
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3();
  for (let t = 0; t < nTri; t++) {
    const p = partOf(find(wid[vi(t, 0)]));
    const rgb = [0, 0, 0];
    for (let k = 0; k < 3; k++) { const j = vi(t, k); p.verts.add(wid[j]); rgb[0] += ca.getX(j) / 3; rgb[1] += ca.getY(j) / 3; rgb[2] += ca.getZ(j) / 3; }
    const A = W[wid[vi(t, 0)]], B = W[wid[vi(t, 1)]], C = W[wid[vi(t, 2)]];
    a.fromArray(A); b.fromArray(B).sub(a); c.fromArray(C).sub(a);
    n.crossVectors(b, c);
    const area = n.length() / 2;
    if (area < 1e-9) continue;
    n.normalize();
    p.faces.push({ n: [n.x, n.y, n.z], mid: [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3], rgb, area });
    for (let k = 0; k < 3; k++) p.rgb[k] += rgb[k] * area;
  }
  const extent = (verts) => {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const i of verts) for (let k = 0; k < 3; k++) { if (W[i][k] < lo[k]) lo[k] = W[i][k]; if (W[i][k] > hi[k]) hi[k] = W[i][k]; }
    return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  };
  const whole = Math.max(...extent(W.keys()), 1e-6);

  // what to keep, and what goes together
  const groups = [];
  for (const p of parts.values()) {
    const area = p.faces.reduce((s, f) => s + f.area, 0);
    if (!area || Math.max(...extent(p.verts)) < whole * drop) continue;
    p.rgb = p.rgb.map((v) => v / area);
    const like = fuse && groups.find((g) => Math.hypot(g.rgb[0] - p.rgb[0], g.rgb[1] - p.rgb[1], g.rgb[2] - p.rgb[2]) < 0.1);
    if (like) { for (const i of p.verts) like.verts.add(i); like.faces.push(...p.faces); } else groups.push(p);
  }

  const pos = [], col = [];
  const D = DIRECTIONS[dirs] || DIRECTIONS[10];
  for (const g of groups) {
    const d = extent(g.verts), size = Math.max(...d);
    if (Math.min(...d) < size * 1e-3) continue; // a flat sheet has no hull, and nothing to show from far off
    const picked = new Set();
    for (const dir of D) {
      let best = -1, bd = -Infinity;
      for (const i of g.verts) { const v = W[i][0] * dir[0] + W[i][1] * dir[1] + W[i][2] * dir[2]; if (v > bd) { bd = v; best = i; } }
      picked.add(best);
    }
    if (picked.size < 4) continue;
    let hull;
    try { hull = new ConvexHull().setFromPoints([...picked].map((i) => new Vector3().fromArray(W[i]))); } catch { continue; }
    for (const face of hull.faces) {
      const pts = [];
      let e = face.edge;
      do { pts.push(e.head().point); e = e.next; } while (e !== face.edge);
      if (pts.length !== 3) continue;
      // the colour of the part's own face that looks the same way from about the same place
      const fn = face.normal, fm = face.midpoint;
      let rgb = g.rgb, bs = -Infinity;
      for (const f of g.faces) {
        const s = f.n[0] * fn.x + f.n[1] * fn.y + f.n[2] * fn.z - (0.35 * Math.hypot(f.mid[0] - fm.x, f.mid[1] - fm.y, f.mid[2] - fm.z)) / size;
        if (s > bs) { bs = s; rgb = f.rgb; }
      }
      for (const p of pts) { pos.push(p.x, p.y, p.z); col.push(rgb[0], rgb[1], rgb[2]); }
    }
  }
  return { pos: new Float32Array(pos), col: new Float32Array(col), tris: pos.length / 9 };
}
