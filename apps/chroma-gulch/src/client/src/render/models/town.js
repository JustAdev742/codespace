// Town buildings and the water tower: flat-shaded, vertex-coloured "carved wooden toy" pieces
// on the shared prop material. Each building is one merged mesh (cached per type and size), one
// small mesh for its painted signs (signs.js), and at most one animated/emissive extra.
//
// Conventions (scenery.js places them): origin on the ground at the centre of the collision box
// (p.w x p.d, height p.h), door facing local +z. Walls stand 0.15 m inside the box, porches,
// awnings and balconies overhang the front by at most 1 m, and every side and back is finished
// (windows, doors, gable ends) because players walk all the way round the town. A foundation
// skirt runs 1.2 m below ground so slopes never show a gap.
import * as THREE from 'three';
import { TAU, M, slab, tube } from './kit.js';
import { PropBuilder, plank, rnd } from './propkit.js';
import { solidMesh } from './nestkit.js';
import { SignBuilder, signMaterial, signMesh, board, wantedPoster, clockFace, horseshoe, region, R_MAIN, R_SUB1, R_SUB2, RYE, SLAB } from './signs.js';

const PI = Math.PI;
const T = {
  cream: 0xf0deb0, creamD: 0xd8c592, dark: 0x4a3526, pane: 0x2b3842, glint: 0x86a3b4,
  door: 0x6b4630, doorD: 0x55371f, deck: 0x9a7650, deckD: 0x7c5c3c, post: 0x7a5a3a,
  stone: 0x8f8272, stoneD: 0x776b5c, iron: 0x3e3a38, brass: 0xd9a845, straw: 0xe8c86a, strawD: 0xc29e48,
  wood: 0x9a6b40, woodD: 0x6b4630, woodL: 0xc49a62, lamp: 0xffd27a, red: 0xb5412f, white: 0xf2ece0,
};
const P0 = 0.35; // floor line: walls start here, the boardwalk sits just below it

// ------------------------------------------------------------------------------------------
// kit
// ------------------------------------------------------------------------------------------
/** Horizontal clapboard/course wall: a plane facing +z with alternating rows. */
function rowWall(pb, w, h, m, a, b, size = 0.45) {
  const n = Math.max(1, Math.round(h / size));
  pb.addFaces(new THREE.PlaneGeometry(w, h, 1, n), (x, y) => ((Math.floor((y + h / 2) / (h / n) + 1e-4) & 1) ? a : b), m);
}
/**
 * Vertical board wall from x0 to x1 facing +z, bottom at `bot`, top at top(x) (a number or a
 * function, piecewise linear between `kinks`), alternating board colours.
 */
function boardWall(pb, x0, x1, top, m, a, b, size = 0.75, kinks = [], bot = 0) {
  const xs = new Set([x0, x1, ...kinks.filter((k) => k > x0 && k < x1)]);
  for (let x = x0 + size; x < x1 - size * 0.3; x += size) xs.add(+x.toFixed(4));
  const arr = [...xs].sort((p, q) => p - q);
  const tf = typeof top === 'function' ? top : () => top;
  const pos = [];
  for (let i = 0; i < arr.length - 1; i++) {
    const u = arr[i], v = arr[i + 1], tu = tf(u), tv = tf(v);
    pos.push(u, bot, 0, v, bot, 0, v, tv, 0, u, bot, 0, v, tv, 0, u, tu, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  pb.addFaces(g, (x, y, z, nx, ny, nz, i) => ((i >> 1) & 1 ? a : b), m);
}
/** Four outward-facing walls of a w x d box from y0 to y1 (wall(w, h, m) draws one). */
function shell(w, d, y0, y1, wall, skip = {}) {
  const h = y1 - y0, yc = (y0 + y1) / 2;
  if (!skip.front) wall(w, h, M(0, yc, d / 2));
  if (!skip.back) wall(w, h, M(0, yc, -d / 2, 0, PI, 0));
  if (!skip.left) wall(d, h, M(-w / 2, yc, 0, 0, -PI / 2, 0));
  if (!skip.right) wall(d, h, M(w / 2, yc, 0, 0, PI / 2, 0));
}
function corners(pb, w, d, y0, y1, col, t = 0.24) {
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) pb.add(plank(t, y1 - y0, t), col, [sx * w / 2, (y0 + y1) / 2, sz * d / 2]);
}
/** Inward faces of a parapet (back and sides) from the flat roof y0 up to y1. */
function parapetInside(pb, w, d, y0, y1, col) {
  const h = y1 - y0, y = (y0 + y1) / 2;
  pb.add(new THREE.PlaneGeometry(w - 0.04, h), col, [0, y, -d / 2 + 0.02]);
  pb.add(new THREE.PlaneGeometry(d - 0.04, h), col, [-w / 2 + 0.02, y, 0, 0, PI / 2, 0]);
  pb.add(new THREE.PlaneGeometry(d - 0.04, h), col, [w / 2 - 0.02, y, 0, 0, -PI / 2, 0]);
}
function foundation(pb, w, d, top = P0, col = T.stone) {
  pb.add(plank(w - 0.1, top + 1.2, d - 0.1), col, [0, (top - 1.2) / 2, 0]);
}
/** Gable roof with its ridge along z; y0 is the eave line at the wall (x = +-w/2). */
function gableRoof(pb, w, d, y0, rise, o = {}) {
  const over = o.over ?? 0.35, oF = o.overF ?? 0.3, oB = o.overB ?? 0.3, t = o.t ?? 0.16;
  const ang = Math.atan2(rise, w / 2), L = (w / 2 + over) / Math.cos(ang) + 0.06, D = d + oF + oB, zc = (oF - oB) / 2;
  const rows = o.rows ?? Math.max(3, Math.round(L / 0.6));
  const tin = !!o.tin, nz = Math.max(4, Math.round(D / 0.55));
  const g = tin ? new THREE.BoxGeometry(L, t, D, 1, 1, nz) : new THREE.BoxGeometry(L, t, D, rows, 1, 1);
  const fn = (x, y, z, nx, ny) => (ny < -0.5 ? (o.under ?? o.b)
    : tin ? ((Math.floor((z + D / 2) / (D / nz) + 1e-4) & 1) ? o.a : o.b)
    : ((Math.floor((x + L / 2) / (L / rows) + 1e-4) & 1) ? o.a : o.b));
  const ry = y0 + rise;
  for (const s of [1, -1]) {
    const k = L / 2 - 0.03;
    pb.addFaces(g, fn, M(s * k * Math.cos(ang), ry - k * Math.sin(ang) + (t / 2) / Math.cos(ang), zc, 0, 0, -s * ang));
  }
  if (o.cap !== false) pb.add(plank(0.34, 0.12, D + 0.04), o.capCol ?? o.b, [0, ry + t / Math.cos(ang) + 0.02, zc]);
}
/** Triangular gable-end wall (vertical boards) standing on y0 at depth z, facing +z or -z. */
function gableEnd(pb, w, y0, rise, z, back, a, b, size = 0.7) {
  boardWall(pb, -w / 2, w / 2, (x) => rise * (1 - Math.abs(x) / (w / 2)), M(0, y0, z, 0, back ? PI : 0, 0), a, b, size, [0]);
}
const triGeo = (pts) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3)); g.computeVertexNormals(); return g; };
/** Window on a wall: `m` puts its centre on the wall surface, +z outward. Frame box, glass,
 *  a glint; optional muntins, bars, shutters, sill and head. */
function win(pb, m, w, h, o = {}) {
  const W = new PropBuilder();
  const fr = o.frame ?? T.cream;
  W.add(plank(w + 0.24, h + 0.24, 0.08), fr, [0, 0, 0.04]);
  W.add(new THREE.PlaneGeometry(w, h), o.pane ?? T.pane, [0, 0, 0.09]);
  if (o.glint !== false) W.add(triGeo([[-w * 0.42, h * 0.02, 0], [-w * 0.06, h * 0.42, 0], [-w * 0.42, h * 0.42, 0]]), T.glint, [0, 0, 0.097]);
  if (o.cross) { W.add(new THREE.PlaneGeometry(0.07, h), fr, [0, 0, 0.104]); W.add(new THREE.PlaneGeometry(w, 0.07), fr, [0, 0, 0.108]); }
  if (o.bars) for (let i = 1; i <= o.bars; i++) W.add(plank(0.06, h, 0.06), T.iron, [-w / 2 + (i * w) / (o.bars + 1), 0, 0.13]);
  if (o.shutters) for (const s of [1, -1]) W.add(plank(w * 0.48, h + 0.12, 0.05), o.shutters, [s * (w * 0.74 + 0.2), 0, 0.05]);
  if (o.sill) W.add(plank(w + 0.44, 0.09, 0.2), fr, [0, -h / 2 - 0.14, 0.1]);
  if (o.head) W.add(plank(w + 0.5, 0.14, 0.16), fr, [0, h / 2 + 0.16, 0.08]);
  pb.addBuilder(W, m);
}
/** Door: `m` puts the bottom centre on the wall surface. */
function door(pb, m, w, h, o = {}) {
  const D = new PropBuilder();
  const fr = o.frame ?? T.cream;
  D.add(plank(w + 0.3, h + 0.16, 0.08), fr, [0, (h + 0.16) / 2, 0.04]);
  D.add(plank(w, h, 0.07), o.col ?? T.door, [0, h / 2, 0.08]);
  if (o.panels !== false) for (const y of [0.3, 0.68]) D.add(new THREE.PlaneGeometry(w * 0.7, h * 0.24), o.panel ?? T.doorD, [0, h * y, 0.125]);
  if (o.straps) for (const y of [0.22, 0.78]) D.add(new THREE.PlaneGeometry(w * 0.96, 0.1), T.iron, [0, h * y, 0.125]);
  D.add(plank(0.08, 0.08, 0.08), T.brass, [w * 0.34, h * 0.47, 0.15]);
  pb.addBuilder(D, m);
}
/** A lantern bracketed to a wall (centre on the wall surface). */
function lantern(pb, m) {
  const L = new PropBuilder();
  L.add(plank(0.06, 0.06, 0.32), T.iron, [0, 0.22, 0.16]);
  L.add(plank(0.2, 0.28, 0.2), T.lamp, [0, 0.02, 0.32]);
  L.add(plank(0.26, 0.06, 0.26), T.iron, [0, 0.19, 0.32]);
  pb.addBuilder(L, m);
}
/** Porch: plank deck (top 0.15) and optional sloped awning on posts; reaches z = zBox + depth. */
function porch(pb, w, zBox, o = {}) {
  const D = o.depth ?? 0.95;
  pb.add(plank(w, 0.15, D + 0.2), T.deck, [0, 0.075, zBox + D / 2 - 0.1]);
  pb.add(plank(w + 0.04, 0.06, 0.08), T.deckD, [0, 0.12, zBox + D - 0.04]);
  if (o.roofY) {
    const L = D + 0.2, sl = o.slope ?? 0.14, yA = o.roofY;
    if (o.stripes) {
      const n = Math.max(4, Math.round(w / 0.75));
      pb.addFaces(new THREE.BoxGeometry(w + 0.2, 0.07, L, n, 1, 1), (x, y, z, nx, ny) => (ny < -0.5 ? o.stripes[1] : (Math.floor((x + (w + 0.2) / 2) / ((w + 0.2) / n) + 1e-4) & 1) ? o.stripes[0] : o.stripes[1]), M(0, yA - Math.sin(sl) * L / 2, zBox + L / 2 - 0.2, sl, 0, 0));
      // scalloped valance along the front edge
      const pts = [], teeth = n, vw = w + 0.2;
      for (let i = 0; i <= teeth; i++) { const x = -vw / 2 + (i / teeth) * vw; pts.push([x, 0]); if (i < teeth) pts.push([x + vw / teeth / 2, -0.26]); }
      pts.push([vw / 2, 0.22], [-vw / 2, 0.22]);
      pb.add(slab(pts, 0.03), o.stripes[0], [0, yA - Math.sin(sl) * L - 0.12, zBox + L - 0.2]);
    } else pb.add(plank(w + 0.3, 0.1, L), o.roofCol ?? T.woodD, M(0, yA - Math.sin(sl) * L / 2, zBox + L / 2 - 0.2, sl, 0, 0));
    for (const x of o.posts || []) pb.add(plank(0.16, yA - Math.sin(sl) * L - 0.12, 0.16), o.postCol ?? T.post, [x, (yA - Math.sin(sl) * L) / 2 + 0.04, zBox + D - 0.12]);
  }
}
/** Balcony railing along x at height y (floor) from x0 to x1, at depth z. */
function railing(pb, x0, x1, y, z, col, n) {
  const w = x1 - x0;
  pb.add(plank(w + 0.1, 0.1, 0.12), col, [(x0 + x1) / 2, y + 0.95, z]);
  pb.add(plank(w, 0.07, 0.07), col, [(x0 + x1) / 2, y + 0.2, z]);
  for (let i = 0; i <= n; i++) pb.add(plank(0.07, 0.75, 0.07), col, [x0 + (i / n) * w, y + 0.55, z]);
}
function cask(pb, x, z, r = 0.36, h = 0.9, y = 0.15) {
  pb.addFaces(new THREE.CylinderGeometry(r, r * 0.94, h, 8, 3), (cx, cy, cz, nx, ny) => (Math.abs(ny) > 0.7 ? T.woodL : Math.abs(cy) > h * 0.12 && Math.abs(cy) < h * 0.22 ? T.iron : 0x8a5c36), [x, y + h / 2, z]);
}
function crate(pb, x, y, z, s, ry = 0) {
  pb.add(plank(s, s, s), T.woodL, [x, y + s / 2, z, 0, ry, 0]);
  pb.add(plank(s + 0.03, s * 0.12, s + 0.03), T.woodD, [x, y + s * 0.85, z, 0, ry, 0]);
}
function chimneyPipe(pb, x, y, z, h = 1.6) {
  pb.add(new THREE.CylinderGeometry(0.15, 0.15, h, 6, 1, true), T.iron, [x, y + h / 2, z]);
  pb.add(new THREE.ConeGeometry(0.32, 0.26, 6), T.iron, [x, y + h + 0.1, z]);
}
const star = (r, k = 0.45) => { const pts = []; for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU, rr = i % 2 ? r * k : r; pts.push([Math.sin(a) * rr, Math.cos(a) * rr]); } return slab(pts, 0.08); };

// ------------------------------------------------------------------------------------------
// the buildings. Each gets B = { pb, sb (SignBuilder), w, d, h, ww, dd } and fills them.
// ------------------------------------------------------------------------------------------
const SIGN_DRAW = {
  saloon: (c) => { board(c, 0, 0, 512, 128, '#5a2418', '#f0deb0', 'SALOON', RYE(80), { shadow: '#2a0e08' }); board(c, 0, 128, 256, 128, '#2e1a10', '#e6b845', 'CRICKETS', RYE(40), { planks: 2 }); },
  store: (c) => { board(c, 0, 0, 512, 128, '#efe0b4', '#3a2414', 'GENERAL STORE', RYE(60), { shadow: '#c9b68a' }); board(c, 0, 128, 256, 128, '#b5412f', '#f4ecd6', 'PAINT', RYE(50), { planks: 2 }); board(c, 256, 128, 256, 128, '#3f5a3a', '#f4ecd6', 'EGG CRATES', SLAB(40), { planks: 2 }); },
  sheriff: (c) => { board(c, 0, 0, 512, 128, '#3a2a1e', '#e6b845', 'SHERIFF', RYE(78), { shadow: '#120a06' }); wantedPoster(c, 0, 128, 128, 128, 'cham'); wantedPoster(c, 128, 128, 128, 128, 'cuckoo'); board(c, 256, 128, 256, 128, '#5a4636', '#eadcb2', 'JAIL', RYE(60), { planks: 2 }); },
  bank: (c) => { board(c, 0, 0, 512, 128, '#22324a', '#e6b845', 'BANK', RYE(90), { shadow: '#0c1420', borderCol: '#c9a24a' }); clockFace(c, 0, 128, 128, 128, '#d8cdb4'); board(c, 256, 128, 256, 128, '#22324a', '#e6b845', 'SAVINGS & EGGS', SLAB(28), { planks: 1 }); },
  stable: (c) => { board(c, 0, 0, 512, 128, '#5a3a26', '#f0deb0', 'LIVERY', RYE(84), { shadow: '#2a1a10' }); horseshoe(c, 0, 128, 256, 128, '#3a2a1e', '#d9d2c0', 'HIRE'); },
  barn: (c) => { board(c, 0, 0, 512, 128, '#f2ece0', '#a3382c', 'FEED & SEED', RYE(62)); },
  hotel: (c) => { board(c, 0, 0, 512, 128, '#1f3f48', '#f0deb0', 'HOTEL', RYE(86), { shadow: '#0a1a1e' }); board(c, 0, 128, 256, 128, '#f0deb0', '#1f3f48', 'ROOMS', RYE(52), { planks: 2 }); board(c, 256, 128, 256, 128, '#b5412f', '#f4ecd6', 'VACANCY', SLAB(42), { planks: 2 }); },
  smithy: (c) => { board(c, 0, 0, 512, 128, '#e9d7a8', '#2a2420', 'SMITHY', RYE(84), { shadow: '#b8a47a' }); horseshoe(c, 0, 128, 256, 128, '#2a2420', '#e6b845', 'SHOES'); },
  hangar: (c) => { board(c, 0, 0, 512, 128, '#b5412f', '#f4efe6', 'AIR MAIL', RYE(78), { shadow: '#6a2018' }); board(c, 0, 128, 256, 128, '#f4efe6', '#b5412f', 'CROP DUSTING', SLAB(30), { planks: 1 }); },
  tower: (c) => { board(c, 0, 0, 512, 128, '#3a2a1e', '#f0deb0', 'CHROMA GULCH', RYE(56), { shadow: '#120a06' }); },
};

/** Two storeys, a balcony over the boardwalk, batwing doors and a crested false front. */
function saloon(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const top = 6.4, ff = h - 1.0, wall = [0xb5553a, 0xa64b33];
  foundation(pb, w, d);
  shell(ww, dd, P0, top, (W, H, m) => rowWall(pb, W, H, m, wall[0], wall[1], 0.42), { front: true });
  corners(pb, ww, dd, P0, top, T.cream);
  // the false front: full-height facade, its back face above the roof, edge pilasters, cornice, crest
  const fw = ww + 0.5;
  rowWall(pb, fw, ff - P0, M(0, (ff + P0) / 2, zf), wall[0], wall[1], 0.42);
  pb.add(new THREE.PlaneGeometry(fw, ff - top + 0.2), 0x8e3f2a, M(0, (ff + top) / 2 - 0.1, zf - 0.03, 0, PI, 0));
  for (const s of [1, -1]) pb.add(plank(0.36, ff - P0 + 0.1, 0.36), T.cream, [s * (fw / 2 - 0.06), (ff + P0) / 2, zf - 0.02]);
  pb.add(plank(fw + 0.5, 0.24, 0.5), T.cream, [0, ff, zf + 0.08]);
  const W2 = fw / 2, crest = [[-W2, 0], [W2, 0], [W2, 0.32], [W2 * 0.6, 0.32], [W2 * 0.6, 0.55]];
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * PI; crest.push([Math.cos(a) * W2 * 0.6, 0.55 + Math.sin(a) * 0.45]); }
  crest.push([-W2 * 0.6, 0.55], [-W2 * 0.6, 0.32], [-W2, 0.32]);
  pb.add(slab(crest, 0.3), wall[0], [0, ff + 0.1, zf]);
  pb.add(star(0.36), T.cream, [0, ff + 0.66, zf + 0.19]);
  pb.add(plank(fw, 0.16, 0.3), T.cream, [0, 3.45, zf + 0.06]); // belt course between the storeys
  // roof behind it
  gableRoof(pb, ww, dd, top, 0.95, { a: 0x6e3a2c, b: 0x5e3226, under: 0x4a2a20, overF: -0.1, overB: 0.45 });
  gableEnd(pb, ww, top, 0.95, -zf, true, 0x9e4630, 0x8e3f2a);
  chimneyPipe(pb, ww * 0.25, top + 0.4, -dd * 0.3, 1.5);
  // boardwalk, balcony on posts, railing
  porch(pb, fw + 0.2, zb, { depth: 0.95 });
  pb.add(plank(fw - 0.3, 0.16, 1.05), T.deck, [0, 3.38, zb + 0.4]);
  railing(pb, -fw / 2 + 0.3, fw / 2 - 0.3, 3.46, zb + 0.86, T.cream, 9);
  for (const x of [-6.4, -2.3, 2.3, 6.4]) pb.add(plank(0.18, 3.25, 0.18), T.cream, [x, 1.72, zb + 0.82]);
  // ground floor: batwing doors in a dark doorway, two big windows, lamps, a barrel
  pb.add(plank(2.0, 2.65, 0.08), T.cream, [0, P0 + 1.32, zf + 0.04]);
  pb.add(plank(1.7, 2.5, 0.06), 0x1e1410, [0, P0 + 1.25, zf + 0.08]);
  for (const s of [1, -1]) pb.add(plank(0.8, 1.15, 0.06), T.woodL, M(s * 0.82, P0 + 1.35, zf + 0.2, 0, s * 0.35, 0).multiply(M(-s * 0.4, 0, 0)));
  for (const x of [-4.3, 4.3]) win(pb, M(x, 1.95, zf), 2.4, 1.7, { cross: true, sill: true });
  for (const x of [-1.45, 1.45]) lantern(pb, M(x, 2.7, zf));
  cask(pb, 6.6, zb + 0.4, 0.34, 0.85);
  // upper floor: three shuttered windows
  for (const x of [-4.5, 0, 4.5]) win(pb, M(x, 4.75, zf), 1.1, 1.5, { shutters: 0x3f5a3a, cross: true });
  // sides and back
  for (const s of [1, -1]) {
    for (const z of [-2.6, 2.6]) win(pb, M(s * ww / 2, 4.75, z, 0, s * PI / 2, 0), 1.0, 1.4, {});
    for (const z of [-2.6, 2.6]) win(pb, M(s * ww / 2, 1.9, z, 0, s * PI / 2, 0), 1.2, 1.4, {});
  }
  door(pb, M(3.6, P0, -zf, 0, PI, 0), 1.1, 2.2, {});
  pb.add(plank(1.6, 0.3, 0.8), T.deck, [3.6, 0.15, -zb - 0.2]);
  for (const x of [-4.5, 0]) win(pb, M(x, 4.75, -zf, 0, PI, 0), 1.0, 1.4, {});
  win(pb, M(-3.2, 1.9, -zf, 0, PI, 0), 1.2, 1.4, {});
  for (const [x, z] of [[-5.6, -zb - 0.1], [-6.4, -zb + 0.5]]) cask(pb, x, z, 0.34, 0.85, 0);
  // signs
  sb.quad(5.8, 1.45, R_MAIN, M(0, 6.65, zf + 0.12));
  pb.add(plank(6.1, 1.7, 0.1), T.cream, [0, 6.65, zf + 0.06]);
  sb.quad(1.4, 0.7, R_SUB1, M(-4.3, 2.95, zf + 0.12));
  pb.add(plank(1.55, 0.82, 0.08), T.cream, [-4.3, 2.95, zf + 0.06]);
}

/** One tall storey behind a stepped false front, a striped awning and paint cans in the window. */
function store(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const top = 4.6, ff = h - 0.85, wall = [0x7f9a6a, 0x718c5e];
  foundation(pb, w, d);
  shell(ww, dd, P0, top, (W, H, m) => rowWall(pb, W, H, m, wall[0], wall[1], 0.4), { front: true });
  corners(pb, ww, dd, P0, top, T.cream);
  const fw = ww + 0.4;
  rowWall(pb, fw, ff - P0, M(0, (ff + P0) / 2, zf), wall[0], wall[1], 0.4);
  pb.add(new THREE.PlaneGeometry(fw, ff - top + 0.2), 0x64804f, M(0, (ff + top) / 2 - 0.1, zf - 0.03, 0, PI, 0));
  for (const s of [1, -1]) pb.add(plank(0.34, ff - P0 + 0.1, 0.34), T.cream, [s * (fw / 2 - 0.06), (ff + P0) / 2, zf - 0.02]);
  pb.add(plank(fw + 0.4, 0.22, 0.45), T.cream, [0, ff, zf + 0.06]);
  const W2 = fw / 2;
  pb.add(slab([[-W2, 0], [W2, 0], [W2, 0.3], [W2 * 0.7, 0.3], [W2 * 0.7, 0.58], [W2 * 0.38, 0.58], [W2 * 0.38, 0.85], [-W2 * 0.38, 0.85], [-W2 * 0.38, 0.58], [-W2 * 0.7, 0.58], [-W2 * 0.7, 0.3], [-W2, 0.3]], 0.28), wall[0], [0, ff + 0.1, zf]);
  pb.add(plank(W2 * 0.76 + 0.1, 0.12, 0.36), T.cream, [0, ff + 0.97, zf]);
  gableRoof(pb, ww, dd, top, 0.75, { a: 0x5f7a66, b: 0x52695a, under: 0x3f4a40, tin: true, overF: -0.1, overB: 0.45 });
  gableEnd(pb, ww, top, 0.75, -zf, true, 0x71806a, 0x64735e);
  chimneyPipe(pb, -ww * 0.28, top + 0.3, -dd * 0.25, 1.4);
  porch(pb, fw, zb, { depth: 0.95, roofY: 3.15, slope: 0.2, stripes: [0xc8432f, 0xf2e8d0], posts: [-fw / 2 + 0.3, fw / 2 - 0.3] });
  // display windows with paint cans, a glazed double door
  for (const s of [1, -1]) {
    win(pb, M(s * 3.1, 1.75, zf), 2.6, 1.9, { cross: true, sill: true });
    [0xd94f3a, 0xe8c23a, 0x3fb6c8, 0x7fc04a].forEach((c, i) => pb.add(new THREE.CylinderGeometry(0.12, 0.12, 0.24, 6), c, [s * 3.1 - 0.9 + i * 0.6, 0.93, zf + 0.2]));
  }
  door(pb, M(-0.55, P0, zf), 1.0, 2.35, { panels: false, col: 0x5a7a4a });
  door(pb, M(0.55, P0, zf), 1.0, 2.35, { panels: false, col: 0x5a7a4a });
  for (const x of [-0.55, 0.55]) pb.add(plank(0.64, 0.9, 0.04), T.pane, [x, P0 + 1.7, zf + 0.13]);
  // porch goods
  crate(pb, -4.6, 0.15, zb + 0.45, 0.62, 0.2); crate(pb, -4.5, 0.77, zb + 0.4, 0.48, -0.3);
  cask(pb, 4.7, zb + 0.45, 0.32, 0.8);
  pb.add(new THREE.IcosahedronGeometry(0.32, 0), 0xc9b48a, [-3.75, 0.42, zb + 0.5, 0, 0, 0, 1.1, 0.85, 0.9]); // feed sack
  // sides and back
  for (const s of [1, -1]) for (const z of [-2.2, 1.6]) win(pb, M(s * ww / 2, 2.2, z, 0, s * PI / 2, 0), 1.1, 1.4, {});
  door(pb, M(-2.8, P0, -zf, 0, PI, 0), 1.2, 2.2, {});
  win(pb, M(2.4, 2.2, -zf, 0, PI, 0), 1.2, 1.4, {});
  crate(pb, -1.6, 0, -zb - 0.25, 0.7, 0.3); crate(pb, 3.8, 0, -zb - 0.2, 0.6, -0.2);
  // signs
  sb.quad(6.4, 1.6, R_MAIN, M(0, ff - 0.92, zf + 0.12));
  pb.add(plank(6.7, 1.85, 0.1), T.dark, [0, ff - 0.92, zf + 0.06]);
  for (const [x, uv] of [[-3.1, R_SUB1], [3.1, R_SUB2]]) {
    sb.quad(1.3, 0.62, uv, M(x, 3.62, zf + 0.12));
    pb.add(plank(1.42, 0.74, 0.08), T.dark, [x, 3.62, zf + 0.06]);
  }
}

/** Squat adobe office: parapet, log vigas, barred windows, a tin star and wanted posters. */
function sheriff(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const top = 4.7, wall = [0xcaa56c, 0xbf9a62];
  foundation(pb, w, d, P0, 0x9a8468);
  shell(ww, dd, P0, top, (W, H, m) => rowWall(pb, W, H, m, wall[0], wall[1], 0.55), { front: true });
  pb.add(plank(ww - 0.2, 0.2, dd - 0.2), 0xa88a5a, [0, top - 0.45, 0]); // flat roof inside the parapet
  parapetInside(pb, ww, dd, top - 0.35, top, 0xb8925c);
  for (const [x, z, sx, sz] of [[0, -zf, ww, 0.2], [-ww / 2, 0, 0.2, dd], [ww / 2, 0, 0.2, dd]]) pb.add(plank(sx + 0.1, 0.14, sz + 0.1), 0xd8b57c, [x, top + 0.03, z]); // parapet coping
  // front: stepped parapet with the star
  const fw = ww + 0.3, ff = top + 0.35;
  rowWall(pb, fw, ff - P0, M(0, (ff + P0) / 2, zf), wall[0], wall[1], 0.55);
  pb.add(new THREE.PlaneGeometry(fw, ff - top + 0.6), 0xb08c58, M(0, (ff + top) / 2 - 0.3, zf - 0.03, 0, PI, 0));
  pb.add(slab([[-fw / 2, 0], [fw / 2, 0], [fw / 2, 0.22], [1.6, 0.22], [1.6, 0.55], [0.9, 0.55], [0.9, 0.95], [-0.9, 0.95], [-0.9, 0.55], [-1.6, 0.55], [-1.6, 0.22], [-fw / 2, 0.22]], 0.3), wall[0], [0, ff - 0.02, zf]);
  pb.add(plank(fw + 0.12, 0.14, 0.42), 0xd8b57c, [0, ff + 0.21, zf]);
  pb.add(star(0.42), T.brass, [0, ff + 0.52, zf + 0.2]);
  pb.add(new THREE.CylinderGeometry(0.15, 0.15, 0.08, 8), T.brass, [0, ff + 0.52, zf + 0.25, PI / 2, 0, 0]);
  // vigas poking out under the parapet
  for (const x of [-3.6, -1.8, 1.8, 3.6]) pb.add(new THREE.CylinderGeometry(0.13, 0.13, 0.6, 6, 1, true), 0x7a5a3a, [x, top - 0.42, zf + 0.25, PI / 2, 0, 0]);
  for (const s of [1, -1]) for (const z of [-2.6, 0, 2.6]) pb.add(new THREE.CylinderGeometry(0.13, 0.13, 0.6, 6, 1, true), 0x7a5a3a, [s * (ww / 2 + 0.25), top - 0.42, z, 0, 0, PI / 2]);
  // porch with a plank awning, a bench and a water barrel
  porch(pb, fw - 0.4, zb, { depth: 0.95, roofY: 3.0, posts: [-fw / 2 + 0.5, -1.3, 1.3, fw / 2 - 0.5], roofCol: 0x6b4a30 });
  pb.add(plank(1.6, 0.08, 0.38), T.woodL, [-2.6, 0.6, zb + 0.35]);
  for (const x of [-3.3, -1.9]) pb.add(plank(0.08, 0.45, 0.3), T.woodD, [x, 0.38, zb + 0.35]);
  cask(pb, 3.65, zb + 0.4, 0.32, 0.8);
  door(pb, M(0, P0, zf), 1.2, 2.3, { straps: true, panels: false, col: 0x5a3a24 });
  for (const x of [-2.9, 2.9]) win(pb, M(x, 1.85, zf), 1.2, 1.15, { bars: 3, frame: 0x7a5a3a });
  // sides and back: barred jail windows, a back door
  for (const s of [1, -1]) for (const z of [-2.3, 2.0]) win(pb, M(s * ww / 2, 2.0, z, 0, s * PI / 2, 0), 0.9, 0.8, { bars: 2, frame: 0x7a5a3a, glint: false });
  for (const x of [-2.6, 2.6]) win(pb, M(x, 2.2, -zf, 0, PI, 0), 0.8, 0.7, { bars: 3, frame: 0x7a5a3a, glint: false });
  door(pb, M(0, P0, -zf, 0, PI, 0), 1.1, 2.1, { straps: true, panels: false, col: 0x5a3a24 });
  // signs: the board over the awning, two posters by the door, JAIL over the back door
  sb.quad(3.8, 0.95, R_MAIN, M(0, 3.75, zf + 0.12));
  pb.add(plank(4.05, 1.15, 0.1), 0x7a5a3a, [0, 3.75, zf + 0.06]);
  sb.quad(0.62, 0.62, region(0, 128, 128, 128), M(1.6, 1.75, zf + 0.04));
  sb.quad(0.62, 0.62, region(128, 128, 128, 128), M(2.0, 1.25, zf + 0.045, 0, 0, -0.12));
  sb.quad(1.2, 0.6, R_SUB2, M(0, 2.85, -zf - 0.06, 0, PI, 0));
}

/** Pale stone, a pediment with a clock, a columned portico and iron-barred windows. */
function bank(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const top = 5.7, wall = [0xd8cdb4, 0xcbbfa4];
  foundation(pb, w, d, 1.0, 0xa89c86);
  shell(ww, dd, 1.0, top, (W, H, m) => rowWall(pb, W, H, m, wall[0], wall[1], 0.5), { front: true });
  pb.add(plank(ww - 0.2, 0.2, dd - 0.2), 0x6a6a70, [0, top - 0.4, 0]);
  parapetInside(pb, ww, dd, top - 0.3, top, 0xbfb398);
  for (const [x, z, sx, sz] of [[0, -zf, ww, 0.24], [-ww / 2, 0, 0.24, dd], [ww / 2, 0, 0.24, dd]]) pb.add(plank(sx + 0.2, 0.22, sz + 0.2), 0xe8dfc8, [x, top + 0.02, z]);
  corners(pb, ww, dd, 1.0, top, 0xe8dfc8, 0.3);
  // facade, cornice, pediment with the clock
  const fw = ww + 0.3, ff = top + 0.25;
  rowWall(pb, fw, ff - 1.0, M(0, (ff + 1.0) / 2, zf), wall[0], wall[1], 0.5);
  pb.add(new THREE.PlaneGeometry(fw, ff - top + 0.5), 0xb8ad94, M(0, (ff + top) / 2 - 0.25, zf - 0.03, 0, PI, 0));
  pb.add(plank(fw + 0.5, 0.3, 0.55), 0xe8dfc8, [0, ff, zf + 0.08]);
  const ph = h - ff - 0.15;
  pb.add(slab([[-fw / 2 + 0.6, 0], [fw / 2 - 0.6, 0], [0, ph]], 0.36), wall[0], [0, ff + 0.15, zf]);
  for (const s of [1, -1]) pb.add(plank(Math.hypot(fw / 2 - 0.4, ph) + 0.2, 0.2, 0.46), 0xe8dfc8, M(s * (fw / 4 - 0.2), ff + 0.15 + ph / 2 + 0.05, zf + 0.03, 0, 0, -s * Math.atan2(ph, fw / 2 - 0.6)));
  // portico
  for (const x of [-1.55, 1.55]) {
    pb.addFaces(new THREE.CylinderGeometry(0.26, 0.3, 3.7, 8), (cx, cy, cz, nx, ny, nz, i) => (i % 2 ? 0xeee6d2 : 0xd8cdb4), [x, 1.0 + 1.85, zb + 0.55]);
    pb.add(plank(0.72, 0.22, 0.72), 0xe8dfc8, [x, 1.1, zb + 0.55]);
    pb.add(plank(0.72, 0.2, 0.72), 0xe8dfc8, [x, 4.8, zb + 0.55]);
  }
  pb.add(plank(4.3, 0.5, 1.15), 0xe8dfc8, [0, 5.13, zb + 0.4]);
  for (const [y, z, dz] of [[0.33, zb + 0.55, 0.85], [0.66, zb + 0.3, 0.5]]) pb.add(plank(3.6, 0.33, dz), 0xb8ad94, [0, y - 0.16, z - 0.1]); // steps
  door(pb, M(-0.55, 1.0, zf), 1.0, 2.6, { col: 0x2f4a3a, panel: 0x263d30 });
  door(pb, M(0.55, 1.0, zf), 1.0, 2.6, { col: 0x2f4a3a, panel: 0x263d30 });
  win(pb, M(0, 4.05, zf), 1.9, 0.55, { glint: false, sill: false, frame: 0xe8dfc8 });
  for (const x of [-3.7, 3.7]) win(pb, M(x, 2.75, zf), 1.2, 2.3, { bars: 3, frame: 0xe8dfc8, head: true });
  for (const s of [1, -1]) for (const z of [-2.4, 2.0]) win(pb, M(s * ww / 2, 2.75, z, 0, s * PI / 2, 0), 1.1, 2.0, { bars: 3, frame: 0xe8dfc8, head: true });
  for (const x of [-2.8, 2.8]) win(pb, M(x, 3.0, -zf, 0, PI, 0), 0.9, 1.2, { bars: 2, frame: 0xe8dfc8 });
  door(pb, M(0, 1.0, -zf, 0, PI, 0), 1.2, 2.3, { col: T.iron, panels: false, straps: true });
  pb.add(plank(1.8, 1.0, 1.0), 0xb8ad94, [0, 0.5, -zb + 0.15]);
  // signs: BANK across the frieze, the clock in the pediment, a brass plate by the door
  sb.quad(4.4, 1.1, R_MAIN, M(0, 5.13, zb + 0.985));
  sb.quad(0.95, 0.95, region(0, 128, 128, 128), M(0, ff + 0.15 + ph * 0.38, zf + 0.19));
  sb.quad(1.0, 0.5, R_SUB2, M(-2.25, 2.0, zf + 0.03));
}

/** Livery stable: a tall centre barn with a hay hood, lower stall wings either side. */
function stable(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const nave = 3.6, eave = 4.5, ridge = h - 0.1, wingTop = 2.9, wingIn = 4.15;
  const wa = 0x9a6b40, wb = 0x8a5e38;
  foundation(pb, w, d);
  // outer walls of the wings, front and back profiles (vertical boards)
  const prof = (x) => (Math.abs(x) <= nave ? eave - P0 + (ridge - eave) * (1 - Math.abs(x) / nave) : wingTop - P0 + (wingIn - wingTop) * (ww / 2 - Math.abs(x)) / (ww / 2 - nave));
  boardWall(pb, -ww / 2, ww / 2, prof, M(0, P0, zf), wa, wb, 0.72, [-nave, 0, nave]);
  boardWall(pb, -ww / 2, ww / 2, prof, M(0, P0, -zf, 0, PI, 0), wa, wb, 0.72, [-nave, 0, nave]);
  for (const s of [1, -1]) boardWall(pb, -dd / 2, dd / 2, wingTop - P0, M(s * ww / 2, P0, 0, 0, s * PI / 2, 0), wa, wb, 0.72);
  // clerestory band of the nave above the wing roofs
  for (const s of [1, -1]) boardWall(pb, -dd / 2, dd / 2, eave - wingIn + 0.1, M(s * nave, wingIn - 0.1, 0, 0, s * PI / 2, 0), wb, wa, 0.72);
  corners(pb, ww, dd, P0, wingTop, T.woodD);
  // roofs: the nave's gable with a hay hood, lean-tos over the wings
  gableRoof(pb, nave * 2, dd, eave, ridge - eave, { a: 0x6b5446, b: 0x5d493c, under: 0x4a3a30, overF: 0.9, overB: 0.35, over: 0.3 });
  const lw = ww / 2 - nave + 0.35, la = Math.atan2(wingIn - wingTop, ww / 2 - nave), ll = lw / Math.cos(la) + 0.1;
  for (const s of [1, -1]) pb.addFaces(new THREE.BoxGeometry(ll, 0.14, dd + 0.7, 5, 1, 1), (x, y, z, nx, ny) => (ny < -0.5 ? 0x4a3a30 : (Math.floor((x + ll / 2) / (ll / 5)) & 1) ? 0x6b5446 : 0x5d493c), M(s * (nave + (ww / 2 - nave) / 2 + 0.17), (wingIn + wingTop) / 2 + 0.02, 0, 0, 0, -s * la));
  // big doors, loft door with hoist beam and a dangling bale, stall half-doors
  pb.add(plank(3.6, 3.3, 0.08), T.cream, [0, P0 + 1.62, zf + 0.04]);
  for (const s of [1, -1]) {
    pb.add(plank(1.62, 3.1, 0.08), 0x7a4a2c, [s * 0.84, P0 + 1.55, zf + 0.09]);
    pb.add(plank(0.12, Math.hypot(1.4, 2.9), 0.05), T.cream, M(s * 0.84, P0 + 1.55, zf + 0.15, 0, 0, s * Math.atan2(1.4, 2.9)));
  }
  pb.add(plank(1.5, 1.3, 0.08), T.cream, [0, eave + 0.55, zf + 0.04]);
  pb.add(plank(1.3, 1.1, 0.06), 0x2a1c12, [0, eave + 0.55, zf + 0.08]);
  pb.add(new THREE.IcosahedronGeometry(0.42, 0), T.straw, [0, eave + 0.3, zf + 0.25, 0, 0, 0, 1.4, 0.5, 0.8]);
  pb.add(plank(0.18, 0.18, 1.3), T.woodD, [0, ridge - 0.45, zf + 0.6]);
  pb.add(new THREE.CylinderGeometry(0.012, 0.012, 0.75, 3), 0xcdb98a, [0, ridge - 0.9, zf + 1.1]);
  pb.add(plank(0.7, 0.42, 0.42), T.straw, [0, ridge - 1.45, zf + 1.1, 0, 0.3, 0]);
  for (const s of [1, -1]) for (const x of [5.0, 6.5]) {
    pb.add(plank(1.06, 2.1, 0.08), T.cream, [s * (x - 0.15), P0 + 1.05, zf + 0.04]);
    pb.add(plank(0.9, 1.0, 0.07), 0x7a4a2c, [s * (x - 0.15), P0 + 0.5, zf + 0.08]);
    pb.add(plank(0.9, 0.95, 0.05), 0x2a1c12, [s * (x - 0.15), P0 + 1.5, zf + 0.06]);
  }
  porch(pb, ww - 0.4, zb, { depth: 0.6 });
  for (const s of [1, -1]) pb.add(plank(1.1, 0.5, 0.55), T.straw, [s * 2.6, 0.4, zb + 0.25, 0, s * 0.2, 0]); // hay bales
  // sides and back
  for (const s of [1, -1]) for (const z of [-3, 0, 3]) win(pb, M(s * ww / 2, 1.85, z, 0, s * PI / 2, 0), 0.8, 0.6, { frame: T.woodD, glint: false });
  pb.add(plank(3.0, 2.8, 0.08), T.cream, [0, P0 + 1.4, -zf - 0.04]);
  pb.add(plank(2.8, 2.6, 0.08), 0x7a4a2c, [0, P0 + 1.3, -zf - 0.09]);
  pb.add(plank(1.8, 0.55, 0.6), 0x6a5a4a, [-4.8, 0.28, -zb - 0.1]); // trough
  pb.add(plank(1.6, 0.08, 0.5), 0x5f8aa0, [-4.8, 0.53, -zb - 0.1]);
  // signs
  sb.quad(2.9, 0.72, R_MAIN, M(0, 3.98, zf + 0.12));
  pb.add(plank(3.1, 0.88, 0.08), T.cream, [0, 3.98, zf + 0.06]);
  sb.quad(1.3, 0.65, R_SUB1, M(-5.6, 2.75, zf + 0.12));
}

/** Red gambrel barn: X-braced doors, a hay hood over the loft, a rooster weathervane. */
function barn(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const eave = 4.3, kx = ww / 2 - 2.0, ky = h - 1.75, ridge = h - 0.05;
  const wa = 0xa3382c, wb = 0x943226;
  foundation(pb, w, d);
  const hw = ww / 2;
  const prof = (x) => { const ax = Math.abs(x); return ax >= kx ? eave - P0 + (ky - eave) * (hw - ax) / (hw - kx) : ky - P0 + (ridge - ky) * (kx - ax) / kx; };
  for (const back of [false, true]) boardWall(pb, -hw, hw, prof, M(0, P0, back ? -zf : zf, 0, back ? PI : 0, 0), wa, wb, 0.7, [-kx, 0, kx]);
  for (const s of [1, -1]) boardWall(pb, -dd / 2, dd / 2, eave - P0, M(s * hw, P0, 0, 0, s * PI / 2, 0), wa, wb, 0.7);
  corners(pb, ww, dd, P0, eave, T.white, 0.26);
  // the gambrel: steep lower slopes, shallow upper slopes, white trim along the end profiles
  const D = dd + 0.7, segs = [[hw + 0.35, eave - 0.25, kx, ky], [kx, ky, -0.05, ridge]];
  for (const s of [1, -1]) for (const [x0, y0, x1, y1] of segs) {
    const L = Math.hypot(x1 - x0, y1 - y0) + 0.1, a = Math.atan2(y1 - y0, x0 - x1);
    pb.addFaces(new THREE.BoxGeometry(L, 0.16, D, 5, 1, 1), (x, y, z, nx, ny) => (ny < -0.5 ? 0x4a403a : (Math.floor((x + L / 2) / (L / 5)) & 1) ? 0x857a6c : 0x766b5e), M(s * (x0 + x1) / 2, (y0 + y1) / 2 + 0.1, 0, 0, 0, -s * a));
    for (const z of [zf + 0.12, -zf - 0.12]) pb.add(plank(L - 0.05, 0.2, 0.1), T.white, M(s * (x0 + x1) / 2, (y0 + y1) / 2 - 0.02, z, 0, 0, -s * a));
  }
  pb.add(plank(0.34, 0.14, D + 0.04), 0x5e554a, [0, ridge + 0.2, 0]);
  // big X-braced doors, loft door, hay hood, hoist
  pb.add(plank(4.4, 3.7, 0.08), T.white, [0, P0 + 1.82, zf + 0.04]);
  for (const s of [1, -1]) {
    pb.add(plank(2.0, 3.5, 0.08), wa, [s * 1.05, P0 + 1.75, zf + 0.09]);
    for (const r of [1, -1]) pb.add(plank(0.16, Math.hypot(1.8, 3.3), 0.05), T.white, M(s * 1.05, P0 + 1.75, zf + 0.15, 0, 0, r * Math.atan2(1.8, 3.3)));
    pb.add(plank(2.0, 0.16, 0.05), T.white, [s * 1.05, P0 + 1.75, zf + 0.15]);
  }
  pb.add(plank(1.9, 1.7, 0.08), T.white, [0, ky - 0.3, zf + 0.04]);
  pb.add(plank(1.6, 1.45, 0.07), 0x2a1c12, [0, ky - 0.32, zf + 0.08]);
  pb.add(new THREE.IcosahedronGeometry(0.5, 0), T.straw, [0, ky - 0.95, zf + 0.25, 0, 0, 0, 1.4, 0.55, 0.8]);
  const hood = [[-1.3, 0], [1.3, 0], [0, 0.85]];
  pb.add(slab(hood, 0.12), wa, [0, ridge - 0.95, zf + 0.85]);
  for (const s of [1, -1]) pb.add(plank(1.65, 0.12, 1.0), 0x766b5e, M(s * 0.63, ridge - 0.5, zf + 0.42, 0, 0, -s * Math.atan2(0.85, 1.3)));
  pb.add(plank(0.16, 0.16, 1.3), T.woodD, [0, ridge - 1.05, zf + 0.62]);
  pb.add(new THREE.CylinderGeometry(0.012, 0.012, 1.4, 3), 0xcdb98a, [0, ridge - 1.75, zf + 1.18]);
  pb.add(new THREE.TorusGeometry(0.12, 0.03, 3, 6), T.iron, [0, ridge - 2.48, zf + 1.18]);
  // rooster weathervane
  pb.add(new THREE.CylinderGeometry(0.035, 0.035, 1.3, 4), T.iron, [0, ridge + 0.8, zf - 1.2]);
  pb.add(plank(1.1, 0.05, 0.05), T.iron, [0, ridge + 1.1, zf - 1.2]);
  pb.add(slab([[-0.42, 0], [0.12, 0], [0.3, 0.12], [0.42, 0.3], [0.3, 0.42], [0.36, 0.52], [0.24, 0.5], [0.18, 0.62], [0.1, 0.52], [0.04, 0.3], [-0.28, 0.3], [-0.5, 0.55], [-0.46, 0.2]], 0.04), T.iron, [0, ridge + 1.18, zf - 1.2]);
  for (const s of [1, -1]) pb.add(new THREE.ConeGeometry(0.07, 0.16, 4), T.iron, [s * 0.6, ridge + 1.1, zf - 1.2, 0, 0, -s * PI / 2]);
  // sides: windows with white trim; back: a door; a trough and a cart wheel
  for (const s of [1, -1]) for (const z of [-3.2, 0, 3.2]) win(pb, M(s * hw, 2.3, z, 0, s * PI / 2, 0), 0.9, 0.9, { frame: T.white, cross: true });
  door(pb, M(2.6, P0, -zf, 0, PI, 0), 1.2, 2.3, { frame: T.white, col: wb });
  win(pb, M(0, ky - 0.6, -zf, 0, PI, 0), 1.2, 1.0, { frame: T.white, cross: true });
  porch(pb, 4.6, zb, { depth: 0.4 });
  // sign
  sb.quad(3.2, 0.8, R_MAIN, M(0, eave - 0.05, zf + 0.12));
  pb.add(plank(3.35, 0.95, 0.06), T.white, [0, eave - 0.05, zf + 0.06]);
}

/** Three storeys of shuttered windows, a balcony, a blade sign and a crowned false front. */
function hotel(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const top = 8.5, ff = h - 0.75, wall = [0x5f8a94, 0x557d86];
  const floors = [P0, 3.15, 5.9];
  foundation(pb, w, d);
  shell(ww, dd, P0, top, (W, H, m) => rowWall(pb, W, H, m, wall[0], wall[1], 0.45), { front: true });
  corners(pb, ww, dd, P0, top, T.cream);
  const fw = ww + 0.4;
  rowWall(pb, fw, ff - P0, M(0, (ff + P0) / 2, zf), wall[0], wall[1], 0.45);
  pb.add(new THREE.PlaneGeometry(fw, ff - top + 0.2), 0x4a7078, M(0, (ff + top) / 2 - 0.1, zf - 0.03, 0, PI, 0));
  for (const s of [1, -1]) pb.add(plank(0.34, ff - P0 + 0.1, 0.34), T.cream, [s * (fw / 2 - 0.06), (ff + P0) / 2, zf - 0.02]);
  pb.add(plank(fw + 0.45, 0.24, 0.45), T.cream, [0, ff, zf + 0.06]);
  const W2 = fw / 2, crown = [[-W2, 0], [W2, 0], [W2, 0.22], [W2 * 0.45, 0.22]];
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * PI; crown.push([Math.cos(a) * W2 * 0.45, 0.22 + Math.sin(a) * 0.5]); }
  crown.push([-W2 * 0.45, 0.22], [-W2, 0.22]);
  pb.add(slab(crown, 0.26), wall[0], [0, ff + 0.1, zf]);
  for (const y of [floors[1], floors[2]]) pb.add(plank(fw, 0.15, 0.26), T.cream, [0, y, zf + 0.05]);
  gableRoof(pb, ww, dd, top, 0.6, { a: 0x4f5866, b: 0x444c58, under: 0x343a44, overF: -0.1, overB: 0.45 });
  gableEnd(pb, ww, top, 0.6, -zf, true, 0x557d86, 0x4a7078);
  for (const s of [1, -1]) { pb.add(plank(0.7, 1.4, 0.7), 0x8a4a3a, [s * ww * 0.3, top + 0.7, -dd * 0.15]); pb.add(plank(0.86, 0.12, 0.86), 0x6a3a2e, [s * ww * 0.3, top + 1.42, -dd * 0.15]); }
  // ground floor porch roof, the balcony on the second floor
  porch(pb, fw, zb, { depth: 0.95, roofY: 2.95, posts: [-fw / 2 + 0.3, -1.6, 1.6, fw / 2 - 0.3], roofCol: 0x444c58, postCol: T.cream });
  pb.add(plank(4.0, 0.15, 0.95), T.deck, [0, floors[2] - 0.05, zb + 0.35]);
  railing(pb, -1.95, 1.95, floors[2], zb + 0.78, T.cream, 6);
  for (const s of [1, -1]) pb.add(plank(0.1, 0.1, 1.0), T.cream, M(s * 1.7, floors[2] - 0.4, zb + 0.3, -0.7, 0, 0));
  door(pb, M(0, P0, zf), 1.3, 2.3, { col: 0x6a3a2a });
  for (const x of [-3.6, 3.6]) win(pb, M(x, 1.75, zf), 1.8, 1.5, { cross: true });
  for (const x of [-3.6, 0, 3.6]) win(pb, M(x, 4.35, zf), 1.0, 1.45, { shutters: 0x8a4a3a, cross: true });
  for (const x of [-3.6, 3.6]) win(pb, M(x, 7.1, zf), 1.0, 1.45, { shutters: 0x8a4a3a, cross: true });
  door(pb, M(0, floors[2], zf), 1.0, 2.1, { col: 0x6a3a2a, panels: false });
  for (const s of [1, -1]) {
    for (const y of [4.35, 7.1]) for (const z of [-2.0, 2.0]) win(pb, M(s * ww / 2, y, z, 0, s * PI / 2, 0), 0.9, 1.3, { shutters: 0x8a4a3a });
    win(pb, M(s * ww / 2, 1.8, 0.8, 0, s * PI / 2, 0), 1.1, 1.3, {});
  }
  for (const y of [1.8, 4.35, 7.1]) for (const x of [-2.6, 2.6]) if (!(y === 1.8 && x > 0)) win(pb, M(x, y, -zf, 0, PI, 0), 0.9, 1.3, {});
  door(pb, M(2.6, P0, -zf, 0, PI, 0), 1.1, 2.2, {});
  // signs: HOTEL on the crown, ROOMS on a blade bracket at the corner, VACANCY under the porch
  sb.quad(4.6, 1.15, R_MAIN, M(0, ff - 0.78, zf + 0.12));
  pb.add(plank(4.85, 1.35, 0.1), T.cream, [0, ff - 0.78, zf + 0.06]);
  const bx = fw / 2 - 0.35, bz = zf + 0.75;
  pb.add(plank(0.08, 0.08, 0.9), T.iron, [bx, 5.0, zf + 0.45]);
  pb.add(plank(0.1, 1.0, 0.62), T.cream, [bx, 4.48, bz]);
  sb.quad(0.55, 0.9, R_SUB1, M(bx + 0.06, 4.48, bz, 0, PI / 2, 0).multiply(M(0, 0, 0, 0, 0, PI / 2)));
  sb.quad(0.55, 0.9, R_SUB1, M(bx - 0.06, 4.48, bz, 0, -PI / 2, 0).multiply(M(0, 0, 0, 0, 0, -PI / 2)));
  sb.quad(1.2, 0.6, R_SUB2, M(3.6, 2.82, zf + 0.12));
}

/** Low stone forge, a lean-to over the anvil, a glowing hearth, horseshoes and painted boards. */
function smithy(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const top = 3.4, ridge = h - 0.05, wall = [0x8a7e70, 0x7a6e62];
  foundation(pb, w, d, P0, 0x6e6458);
  shell(ww, dd, P0, top, (W, H, m) => rowWall(pb, W, H, m, wall[0], wall[1], 0.5));
  // ridge along x: gable ends on the sides (dark timber), roof over the long front
  const roof = new PropBuilder();
  gableRoof(roof, dd, ww, top, ridge - top, { a: 0x6c6761, b: 0x5d5853, under: 0x3a3532, overF: 0.35, overB: 0.35, over: 0.45 });
  pb.addBuilder(roof, M(0, 0, 0, 0, PI / 2, 0));
  for (const s of [1, -1]) boardWall(pb, -dd / 2, dd / 2, (z) => (ridge - top) * (1 - Math.abs(z) / (dd / 2)), M(s * ww / 2, top, 0, 0, s * PI / 2, 0), 0x5a4636, 0x4e3c2e, 0.6, [0]);
  // stone chimney on the right gable with a smoke-blackened cap
  pb.addFaces(new THREE.BoxGeometry(1.2, ridge + 1.0, 1.0, 1, 6, 1), (x, y, z, nx, ny) => (y > (ridge + 1.0) / 2 - 0.4 ? 0x2e2a28 : (Math.floor(y / 0.7 + 10) & 1) ? 0x8a7e70 : 0x6e6458), [ww / 2 - 0.75, (ridge + 1.0) / 2, -0.4]);
  // forge doorway, lean-to awning, anvil, quench barrel, grindstone, horseshoes on the wall
  pb.add(plank(3.4, 2.9, 0.08), T.woodD, [-0.6, P0 + 1.42, zf + 0.04]);
  pb.add(plank(3.1, 2.7, 0.06), 0x1a1210, [-0.6, P0 + 1.32, zf + 0.08]);
  pb.add(plank(1.5, 0.55, 0.12), 0x5a4a40, [-0.6, P0 + 0.3, zf + 0.12]);
  porch(pb, ww + 0.2, zb, { depth: 0.95, roofY: 2.85, slope: 0.2, posts: [-ww / 2 + 0.2, 2.2, ww / 2 - 0.2], roofCol: 0x57524c });
  pb.add(new THREE.CylinderGeometry(0.34, 0.4, 0.62, 7), 0x6a5040, [2.95, 0.31, zb + 0.45]);
  pb.add(plank(0.62, 0.22, 0.26), 0x3a3634, [2.95, 0.72, zb + 0.45]);
  pb.add(plank(0.3, 0.16, 0.2), 0x3a3634, [2.95, 0.55, zb + 0.45]);
  pb.add(new THREE.ConeGeometry(0.11, 0.34, 4), 0x3a3634, [3.38, 0.76, zb + 0.45, 0, 0, -PI / 2]);
  cask(pb, -3.7, zb + 0.42, 0.34, 0.75);
  pb.add(new THREE.CylinderGeometry(0.31, 0.31, 0.04, 8), 0x3f5f78, [-3.7, 0.92, zb + 0.42]);
  pb.add(new THREE.CylinderGeometry(0.45, 0.45, 0.16, 9), 0xa8a094, [1.55, 0.62, zb + 0.5, 0, 0, PI / 2]);
  for (const s of [1, -1]) pb.add(plank(0.08, 0.6, 0.08), T.woodD, [1.55 + s * 0.12, 0.3, zb + 0.5]);
  for (const [x, y] of [[2.0, 2.1], [2.6, 2.3], [3.2, 2.05]]) pb.add(new THREE.TorusGeometry(0.14, 0.035, 3, 6, PI * 1.4), 0x5a5654, [x, y, zf + 0.05, 0, 0, -PI * 0.2]);
  // sides and back
  for (const s of [1, -1]) win(pb, M(s * ww / 2, 1.8, 1.2, 0, s * PI / 2, 0), 0.9, 0.8, { frame: T.woodD });
  door(pb, M(-2.2, P0, -zf, 0, PI, 0), 1.1, 2.1, { frame: T.woodD, straps: true, panels: false });
  win(pb, M(1.8, 1.9, -zf, 0, PI, 0), 0.9, 0.8, { frame: T.woodD });
  pb.add(new THREE.IcosahedronGeometry(0.5, 0), 0x3a3634, [3.4, 0.3, -zb - 0.1, 0, 0, 0, 1.6, 0.6, 1.0]); // scrap pile
  // the SMITHY board stands on the eave over the forge door, braced back to the roof, so it
  // reads above the porch from the street and from the high cameras; a SHOES board sits in the
  // band of wall between the porch roof (2.9) and the eave (3.4)
  pb.add(plank(3.2, 0.86, 0.08), T.woodD, [-0.6, 3.83, zf + 0.12]);
  sb.quad(3.0, 0.75, region(0, 0, 512, 128), M(-0.6, 3.83, zf + 0.165));
  for (const x of [-1.9, 0.7]) pb.add(plank(0.07, 0.07, 0.6), T.woodD, M(x, 3.88, zf - 0.17, -0.33, 0, 0));
  pb.add(plank(1.1, 0.5, 0.05), T.woodD, [2.6, 3.14, zf + 0.025]);
  sb.quad(1.0, 0.46, R_SUB1, M(2.6, 3.14, zf + 0.06));
  // the glowing hearth inside the doorway (animated, emissive)
  B.glow = { pos: [-0.6, P0 + 0.85, zf + 0.12], size: [1.3, 0.75] };
}

/** Corrugated-iron Quonset hangar with sliding doors, a propeller over them and a windsock. */
function hangar(B) {
  const { pb, sb, w, d, h, ww, dd } = B, zf = dd / 2, zb = d / 2;
  const rx = ww / 2, ry = h - 0.15, N = 26;
  foundation(pb, w, d, 0.2, 0x8a8a84);
  // the arched shell (outward faces), corrugation stripes
  const pos = [];
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * PI, a1 = ((i + 1) / N) * PI;
    const p0 = [Math.cos(a0) * rx, 0.2 + Math.sin(a0) * ry], p1 = [Math.cos(a1) * rx, 0.2 + Math.sin(a1) * ry];
    pos.push(p0[0], p0[1], -zf - 0.2, p1[0], p1[1], -zf - 0.2, p1[0], p1[1], zf + 0.2, p0[0], p0[1], -zf - 0.2, p1[0], p1[1], zf + 0.2, p0[0], p0[1], zf + 0.2);
  }
  const shellG = new THREE.BufferGeometry();
  shellG.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shellG.computeVertexNormals();
  pb.addFaces(shellG, (x, y, z, nx, ny, nz, i) => ((i >> 1) & 1 ? 0x9aa2a8 : 0x858d94), null);
  for (const z of [zf + 0.2, -zf - 0.2]) for (let i = 0; i < N; i += 2) {
    const a = ((i + 1) / N) * PI;
    pb.add(plank(0.08, 0.12, 0.1), 0x6a7278, [Math.cos(a) * (rx + 0.04), 0.2 + Math.sin(a) * (ry + 0.04), z]);
  }
  // end walls (corrugated, vertical) front and back
  const prof = (x) => Math.sqrt(Math.max(0, 1 - (x / rx) ** 2)) * ry;
  const kinks = []; for (let i = 1; i < N; i++) kinks.push(Math.cos((i / N) * PI) * rx);
  for (const back of [false, true]) boardWall(pb, -rx, rx, prof, M(0, 0.2, back ? -zf : zf, 0, back ? PI : 0, 0), 0xb9bfc2, 0xa8aeb2, 1.2, kinks);
  // sliding doors with red bands, the track, the propeller emblem
  for (const s of [1, -1]) {
    pb.add(plank(5.6, 5.0, 0.12), 0xd6d8d4, [s * 2.75, 2.75, zf + 0.12]);
    for (const y of [1.3, 4.2]) pb.add(plank(5.6, 0.35, 0.04), T.red, [s * 2.75, y, zf + 0.2]);
    pb.add(plank(0.1, 4.6, 0.04), 0x9aa2a8, [s * 0.1, 2.7, zf + 0.2]);
  }
  pb.add(plank(11.8, 0.2, 0.2), T.iron, [0, 5.35, zf + 0.2]);
  pb.add(new THREE.CylinderGeometry(0.16, 0.16, 0.2, 8), T.iron, [0, 6.72, zf + 0.25, PI / 2, 0, 0]);
  for (const s of [1, -1]) pb.add(plank(0.22, 1.0, 0.06), 0x8a5a36, M(0, 6.72, zf + 0.3, 0, 0, s > 0 ? 1.35 : 1.35 + PI).multiply(M(0, 0.52, 0)));
  // round window at the back, a small door, fuel drums
  pb.add(new THREE.CylinderGeometry(0.75, 0.75, 0.1, 10), T.cream, [0, 4.2, -zf - 0.05, PI / 2, 0, 0]);
  pb.add(new THREE.CylinderGeometry(0.6, 0.6, 0.12, 10), T.pane, [0, 4.2, -zf - 0.08, PI / 2, 0, 0]);
  door(pb, M(3.0, 0.2, -zf, 0, PI, 0), 1.1, 2.2, { col: 0x8a9094 });
  for (const [x, z] of [[-6.8, zb + 0.4], [-6.0, zb + 0.5], [-6.4, zb - 0.3]]) pb.addFaces(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 8, 3), (cx, cy) => (Math.abs(cy) > 0.12 && Math.abs(cy) < 0.2 ? 0x3a3634 : 0xb5412f), [x, 0.45, z]);
  // windsock mast (the sock itself is animated)
  pb.add(new THREE.CylinderGeometry(0.05, 0.07, 7.6, 5), T.white, [rx - 0.3, 3.8, zb + 0.6]);
  pb.add(plank(0.06, 0.06, 0.5), T.iron, [rx - 0.3, 7.45, zb + 0.6]);
  B.windsock = [rx - 0.3, 7.45, zb + 0.6];
  // signs
  sb.quad(4.2, 1.05, R_MAIN, M(0, 5.95, zf + 0.22));
  pb.add(plank(4.4, 1.2, 0.08), T.white, [0, 5.95, zf + 0.16]);
  sb.quad(1.6, 0.8, R_SUB1, M(-3.2, 4.6, -zf - 0.06, 0, PI, 0));
}

const BUILDERS = { saloon, store, sheriff, bank, stable, barn, hotel, smithy, hangar };
const BUILD_CACHE = new Map();

function buildGeo(v, w, d, h) {
  const key = `${v}:${w}:${d}:${h}`;
  let c = BUILD_CACHE.get(key);
  if (c) return c;
  const pb = new PropBuilder(), sb = new SignBuilder();
  const B = { pb, sb, w, d, h, ww: w - 0.3, dd: d - 0.3 };
  (BUILDERS[v] || store)(B);
  c = { geo: pb.build(), sign: sb.build(), glow: B.glow, windsock: B.windsock, v: BUILDERS[v] ? v : 'store' };
  BUILD_CACHE.set(key, c);
  return c;
}

// --- animated extras ---------------------------------------------------------------------
let _glowMat = null, _glowGeo = null, _sockGeo = null;
function hearth(g, glow) {
  _glowMat ||= new THREE.MeshBasicMaterial({ color: 0xff8a2a, toneMapped: true });
  _glowGeo ||= (() => { const pb = new PropBuilder(); pb.add(plank(1, 1, 0.04), 0xffffff, [0, 0, 0]); for (let i = 0; i < 5; i++) pb.add(new THREE.TetrahedronGeometry(0.16, 0), 0xffffff, [-0.36 + i * 0.18, 0.55 + rnd(i) * 0.1, 0.02, i, i * 2, 0, 1, 2.0, 0.4]); return pb.build(); })();
  const mat = _glowMat.clone();
  mat.vertexColors = true;
  const m = new THREE.Mesh(_glowGeo, mat);
  m.position.set(...glow.pos); m.scale.set(glow.size[0], glow.size[1], 1);
  g.add(m);
  return (dt, t) => {
    const f = 0.75 + 0.15 * Math.sin(t * 7.3) + 0.1 * Math.sin(t * 13.1 + 1.3);
    mat.color.setRGB(1.0 * f + 0.15, 0.48 * f, 0.12 * f);
    m.scale.y = glow.size[1] * (0.92 + 0.1 * Math.sin(t * 5.1));
  };
}
function windsock(g, at) {
  _sockGeo ||= (() => {
    const pb = new PropBuilder();
    const cone = new THREE.CylinderGeometry(0.16, 0.34, 1.9, 8, 4, true).rotateZ(PI / 2).translate(-0.95, 0, 0);
    pb.addFaces(cone, (x) => ((Math.floor((-x) / 0.475) & 1) ? T.white : 0xe0582f), null);
    pb.add(new THREE.TorusGeometry(0.34, 0.03, 3, 8), T.iron, [0, 0, 0, 0, PI / 2, 0]);
    return pb.build();
  })();
  const pivot = new THREE.Group();
  pivot.position.set(...at);
  const m = new THREE.Mesh(_sockGeo, propMaterial2());
  m.castShadow = true;
  pivot.add(m);
  g.add(pivot);
  return (dt, t) => {
    const gust = 0.6 + 0.4 * Math.sin(t * 0.37) * Math.sin(t * 0.23 + 1);
    pivot.rotation.y = 2.2 + Math.sin(t * 0.21) * 0.5 + Math.sin(t * 1.3) * 0.06;
    m.rotation.z = -(1 - gust) * 1.1 + Math.sin(t * 3.1) * 0.04;
    m.scale.y = m.scale.z = 0.85 + gust * 0.15;
  };
}
let _pm2 = null;
function propMaterial2() { return _pm2 || (_pm2 = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide })); }

export function buildBuilding(p) {
  const v = p.v || 'store', w = p.w || 10, d = p.d || 9, h = p.h || 6;
  const c = buildGeo(v, w, d, h);
  const g = new THREE.Group();
  g.name = `building:${v}`;
  g.add(solidMesh(c.geo));
  const sm = signMesh(c.sign, signMaterial(`bld:${c.v}`, SIGN_DRAW[c.v]));
  if (sm) g.add(sm);
  const ups = [];
  if (c.glow) ups.push(hearth(g, c.glow));
  if (c.windsock) ups.push(windsock(g, c.windsock));
  return { object: g, update: ups.length ? (dt, t) => { for (const u of ups) u(dt, t); } : undefined };
}

// ------------------------------------------------------------------------------------------
// the water tower (collider r 2.2, h 10)
// ------------------------------------------------------------------------------------------
let _tower = null;
function towerGeo() {
  if (_tower) return _tower;
  const pb = new PropBuilder(), sb = new SignBuilder();
  const deck = 6.0, R = 1.95, tankH = 2.9;
  // four legs splayed inside the collider, cross bracing, a footing per leg
  const leg = (sx, sz) => [[sx * 1.5, 0, sz * 1.5], [sx * 1.18, deck, sz * 1.18]];
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const [a, b] = leg(sx, sz);
    pb.add(tube([a, b], () => 0.15, { nu: 5, capStart: 0, capEnd: 0 }), T.woodD);
    pb.add(plank(0.5, 0.4, 0.5), T.stone, [a[0], 0.1, a[2]]);
  }
  const at = (sx, sz, y) => { const k = y / deck; return [sx * (1.5 - 0.32 * k), y, sz * (1.5 - 0.32 * k)]; };
  for (const [ax, az, bx, bz] of [[1, 1, -1, 1], [-1, 1, -1, -1], [-1, -1, 1, -1], [1, -1, 1, 1]]) {
    for (const [y0, y1] of [[0.6, 3.1], [3.1, 5.6]]) {
      pb.add(tube([at(ax, az, y0), at(bx, bz, y1)], () => 0.06, { nu: 4, capStart: 0, capEnd: 0 }), T.wood);
      pb.add(tube([at(bx, bz, y0), at(ax, az, y1)], () => 0.06, { nu: 4, capStart: 0, capEnd: 0 }), T.wood);
    }
    pb.add(tube([at(ax, az, 3.1), at(bx, bz, 3.1)], () => 0.07, { nu: 4, capStart: 0, capEnd: 0 }), T.woodD);
  }
  // deck with a little railing, the stave tank with iron hoops, the conical roof and finial
  pb.add(new THREE.CylinderGeometry(2.15, 2.15, 0.22, 10), T.deck, [0, deck + 0.11, 0]);
  pb.addFaces(new THREE.CylinderGeometry(R, R * 1.03, tankH, 14, 1, true), (x, y, z, nx, ny, nz, i) => ((i >> 1) & 1 ? 0x9a6b40 : 0x8a5e38), [0, deck + 0.22 + tankH / 2, 0]);
  for (const y of [0.35, 1.45, 2.55]) pb.add(new THREE.CylinderGeometry(R + 0.05, R + 0.05, 0.1, 14, 1, true), T.iron, [0, deck + 0.22 + y, 0]);
  pb.addFaces(new THREE.ConeGeometry(R + 0.35, 1.3, 14), (x, y, z, nx, ny, nz, i) => (ny < -0.5 ? 0x3e2a20 : i % 2 ? 0x6a3a2c : 0x5e3226), [0, deck + 0.22 + tankH + 0.65, 0]);
  pb.add(new THREE.SphereGeometry(0.14, 6, 4), T.brass, [0, deck + tankH + 1.45, 0]);
  // ladder up one leg to the deck, the spout with its counterweight
  for (const s of [1, -1]) pb.add(plank(0.06, deck + 0.4, 0.06), T.woodL, M(s * 0.25, deck / 2 + 0.2, 1.58, 0.05, 0, 0));
  for (let i = 0; i < 9; i++) pb.add(plank(0.5, 0.05, 0.05), T.woodL, [0, 0.5 + i * 0.66, 1.6 - i * 0.033]);
  pb.add(tube([[R * 0.75, deck + 0.6, -R * 0.75], [R + 0.6, deck + 0.3, -R - 0.6], [R + 0.9, deck - 1.0, -R - 0.9]], (i) => 0.11, { nu: 5, capStart: 0, capEnd: 1 }), T.iron);
  pb.add(plank(0.3, 0.5, 0.3), T.iron, [R + 0.9, deck - 1.35, -R - 0.9]);
  // a trough at the foot
  pb.add(plank(1.6, 0.5, 0.6), T.woodD, [-0.6, 0.25, 0.0]);
  pb.add(plank(1.45, 0.06, 0.48), 0x5f8aa0, [-0.6, 0.48, 0.0]);
  // the town's name on a board strapped to the tank
  const sy = deck + 0.22 + tankH * 0.62;
  pb.add(plank(3.2, 0.9, 0.08), T.dark, [0, sy, R + 0.05]);
  sb.quad(3.0, 0.75, R_MAIN, M(0, sy, R + 0.1));
  _tower = { geo: pb.build(), sign: sb.build() };
  return _tower;
}
export function buildWaterTower() {
  const c = towerGeo();
  const g = new THREE.Group();
  g.name = 'watertower';
  g.add(solidMesh(c.geo));
  const sm = signMesh(c.sign, signMaterial('tower', SIGN_DRAW.tower));
  if (sm) g.add(sm);
  return { object: g };
}

export function townStats() {
  const out = {};
  for (const [k, c] of BUILD_CACHE) out[k] = c.geo.index.count / 3;
  return out;
}
