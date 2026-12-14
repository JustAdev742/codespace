// The nest kit and the camp: cover pieces, sentry posts, the central hoard, satellite clutches,
// the hitching rail and the campfire. Flat-shaded vertex-coloured "carved toy" pieces on the
// shared prop material: one merged mesh per piece (geometry cached per type and gang), plus a
// second group only for the camp's animated fire.
//
// Footprints follow COVER in src/shared/nests.js (k 0 = circle r, k 1 = box hx/hz in local x/z,
// h = the sight-blocking height): the visual mass fills that shape and stays inside it, because
// birds' line of sight and player collision use those numbers, not these meshes.
import * as THREE from 'three';
import { propMaterial } from '../materials.js';
import { GANGS } from '../../../../shared/nests.js';
import { rgbToHexNum } from '../../../../shared/colors.js';
import { TAU, M, slab, tube } from './kit.js';
import { PropBuilder, plank, rnd, rock, lathe, blade, logX, wheel } from './propkit.js';

export const C = {
  wood: 0x9a6b40, woodD: 0x6b4630, woodL: 0xc49a62, woodG: 0x958571, woodGD: 0x6f6456, cut: 0xdcbc8a,
  iron: 0x4a4644, rust: 0xa0522d, rustD: 0x7a3f22, tin: 0xa3abb0, tinD: 0x6f777d,
  canvas: 0xe2d3aa, canvasD: 0xc4b288, bone: 0xece4d0, boneD: 0xcdbf9f,
  rock: 0x8f7d70, rockD: 0x6e5e55, rockL: 0xae9a88, dust: 0xb27a56,
  straw: 0xe8c86a, strawD: 0xc29e48, reed: 0x6f9244, reedL: 0xa9c464, reedD: 0x4a6a32, cattail: 0x6b4a2c,
  basalt: 0x4a4648, basaltL: 0x6a646c, gold: 0xe6b845, goldD: 0xb38a2c, red: 0xb5412f, redD: 0x8a2a20,
  twig: 0x6e5038, twig2: 0x8c6a46, twigD: 0x523a28, ash: 0x4a4440, char: 0x2e2622, leather: 0x7a3b24,
};
const accentOf = (gang) => rgbToHexNum((GANGS[gang] || GANGS.magpie).accent);
const LINING = { magpie: 0xd8d0be, vulture: 0xbcae96, heron: 0x9cb866, rooster: 0xe8c86a };

// --- caches and helpers ---------------------------------------------------------------------
const GEO = new Map();
export function cachedGeo(key, build) {
  let g = GEO.get(key);
  if (!g) { const pb = new PropBuilder(); build(pb); g = pb.build(); g.userData.key = key; GEO.set(key, g); }
  return g;
}
export function solidMesh(geo) {
  const m = new THREE.Mesh(geo, propMaterial());
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
const pennant = (pb, x, y, z, ry, col, len = 0.55, h = 0.3) => pb.add(slab([[0, -h / 2], [len, 0], [0, h / 2]], 0.02), col, [x, y, z, 0, ry, 0]);
/** Woven twig colouring for torus rims: alternate along the ring and the tube. */
const woven = (a, b, c) => (x, y, z, nx, ny, nz, i) => ((Math.floor(Math.atan2(y, x) * 2.2) + Math.floor(i / 2)) % 3 === 0 ? c : (Math.floor(Math.atan2(y, x) * 2.2) % 2 ? a : b));
/** Bark sides, pale cut ends (logs lying along x). */
const barkFaces = (bark, bark2, end) => (x, y, z, nx, ny, nz, i) => (Math.abs(nx) > 0.7 ? end : i % 4 < 2 ? bark : bark2);
/** Sticks poking out of a nest rim. */
function sticks(pb, n, R, y0, seed, colA, colB) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd(seed + i) * 0.4, len = 0.7 + rnd(seed + i * 3.3) * 0.6;
    const g = new THREE.CylinderGeometry(0.026, 0.034, len, 3);
    pb.add(g, i % 2 ? colA : colB, M(Math.sin(a) * R, y0 + (rnd(i * 7.1 + seed) - 0.5) * 0.18, Math.cos(a) * R, (rnd(i + seed * 2) - 0.5) * 0.6, a + Math.PI / 2, Math.PI / 2 + (rnd(i * 1.7) - 0.5) * 0.7));
  }
}
/** Stave-and-hoop barrel standing on y = 0 (7 rows x `seg`). */
function barrel(pb, h, r, m, seg = 7) {
  const g = lathe([[0, 0], [r * 0.86, 0], [r * 0.9, h * 0.1], [r, h * 0.45], [r, h * 0.55], [r * 0.9, h * 0.9], [r * 0.86, h], [0, h]], seg);
  pb.addFaces(g, (x, y, z, nx, ny) => {
    if (Math.abs(ny) > 0.85) return C.woodL;
    if (y < h * 0.1 || (y > h * 0.45 && y < h * 0.55) || y > h * 0.9) return C.iron;
    return Math.floor(((Math.atan2(x, z) + Math.PI) / TAU) * seg) % 2 ? C.wood : 0x8a5c36;
  }, m);
}
/** Flat-bottomed skiff hull along x (stern -x, bow +x), keel at y = 0, open top, two-sided. */
export function hull(len, beam, depth, N = 5, thick = 0.06) {
  const sec = [];
  for (let s = 0; s <= N; s++) {
    const t = s / N, x = -len / 2 + t * len;
    const w = (beam / 2) * (t < 0.45 ? 0.82 + 0.18 * (t / 0.45) : Math.max(0.04, Math.cos(((t - 0.45) / 0.55) * Math.PI * 0.5)));
    const g = depth + 0.22 * t * t, k = Math.max(0, (t - 0.65) / 0.35) ** 2 * depth * 0.7;
    sec.push([[x, g, -w], [x, k + depth * 0.18, -w * 0.78], [x, k, 0], [x, k + depth * 0.18, w * 0.78], [x, g, w]]);
  }
  const inset = (p, s) => { const [x, y, z] = p; const w = Math.abs(z); return [x, Math.max(y, sec[s][2][1] + thick), z === 0 ? 0 : Math.sign(z) * Math.max(0, w - thick)]; };
  const pos = [];
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  for (let s = 0; s < N; s++) for (let j = 0; j < 4; j++) {
    const a = sec[s][j], b = sec[s + 1][j], c = sec[s + 1][j + 1], d = sec[s][j + 1];
    quad(a, b, c, d); // outside
    quad(inset(a, s), inset(d, s), inset(c, s + 1), inset(b, s + 1)); // inside
  }
  for (let s = 0; s < N; s++) for (const j of [0, 4]) { // gunwale caps
    const a = sec[s][j], b = sec[s + 1][j], ai = inset(a, s), bi = inset(b, s + 1);
    if (j === 0) quad(a, ai, bi, b); else quad(a, b, bi, ai);
  }
  const st = sec[0]; // transom (both faces)
  for (const j of [1, 2]) { tri(st[0], st[j], st[j + 1]); tri(st[0], st[j + 1], st[j]); }
  tri(st[0], st[1], st[2]); tri(st[0], st[2], st[1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------------------------------
// cover pieces
// ------------------------------------------------------------------------------------------
const COVER_BUILD = {
  // magpie junk heap: a rusty mound, a leaning tin sheet, a wagon wheel, a stove and shiny loot
  scrap(pb, acc) {
    pb.addFaces(rock(1, 1, 3.1, 0.25), (x, y) => (y > 0.45 ? C.rust : y > -0.1 ? 0x8a5a3e : 0x6e5040), [0, 0.5, 0, 0, 0.4, 0, 1.7, 1.1, 1.55]);
    for (let i = 0; i < 4; i++) pb.add(plank(0.31, 0.025, 1.9), i % 2 ? C.tin : C.tinD, M(-0.2, 0, 0, 0, 0.2, 0).multiply(M(-0.45 + i * 0.3, 0.85, 1.1, 1.04, 0, 0)));
    pb.add(plank(0.3, 0.03, 0.5), C.rust, M(-0.2, 0, 0, 0, 0.2, 0).multiply(M(0.15, 0.6, 1.25, 1.04, 0, 0))); // rust patch
    wheel(pb, 0.6, M(1.3, 0.62, 0.1, 0, 0.35, 0.25), C.woodD, C.wood, C.iron, 2, 8);
    pb.add(plank(0.6, 0.55, 0.5), C.iron, [0.2, 1.62, -0.35, 0, 0.5, 0.12]);
    pb.add(new THREE.CylinderGeometry(0.08, 0.08, 0.62, 6), 0x3a3634, [0.32, 2.1, -0.42, 0.15, 0, -0.22]);
    pb.add(plank(0.05, 1.05, 0.05), C.iron, [-0.95, 1.25, -0.6, 0.1, 0, 0.35]); // bedstead
    pb.add(plank(0.95, 0.05, 0.05), C.iron, [-0.8, 1.65, -0.6, 0.1, 0, 0.35]);
    pb.add(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 8), 0xe8f2f6, [-0.35, 1.58, 0.35, 0.5, 0, -0.3]); // hand mirror
    pb.add(new THREE.CylinderGeometry(0.07, 0.09, 0.32, 6), acc, [0.6, 1.45, 0.45, 0.3, 0, -0.4]); // glass bottle
    pb.add(plank(0.03, 1.1, 0.03), C.woodD, [-0.1, 1.75, -0.1, 0, 0, 0.12]);
    pennant(pb, -0.13, 2.2, -0.1, 0.4, acc);
  },
  // a broken-down covered wagon, along x, one front wheel gone and that corner propped on a crate
  wagon(pb, acc) {
    const W = new PropBuilder();
    W.add(plank(4.0, 0.6, 1.8), C.wood, [0, 1.05, 0]);
    for (const y of [0.92, 1.18]) W.add(plank(4.02, 0.05, 1.82), C.woodD, [0, y, 0]);
    W.addFaces(new THREE.CylinderGeometry(0.95, 0.95, 3.5, 7, 1, true, 0, Math.PI).rotateZ(Math.PI / 2), (x, y, z, nx, ny, nz, i) => (i % 4 === 1 ? C.canvasD : C.canvas), [-0.2, 1.35, 0]);
    for (const sx of [1, -1]) W.add(new THREE.CircleGeometry(0.93, 6, 0, Math.PI).rotateY(sx * Math.PI / 2), 0x2a2018, [-0.2 + sx * 1.72, 1.35, 0]);
    W.add(plank(0.6, 0.5, 0.02), acc, [-0.6, 1.95, 0.85, 0.5, 0, 0]); // patch on the canvas
    for (const x of [1.4, -1.4]) W.add(plank(0.12, 0.12, 2.0), C.woodD, [x, 0.62, 0]); // axles
    for (const [x, z] of [[-1.4, 0.98], [-1.4, -0.98], [1.4, -0.98]]) wheel(W, 0.62, M(x, 0.62, z, 0, Math.PI / 2, 0), C.woodD, C.wood, C.iron, 2, 7, 5);
    W.add(plank(0.6, 0.5, 0.6), C.woodL, [1.45, 0.25, 0.85, 0, 0.3, 0]); // the crate holding up the bare corner
    W.add(plank(0.62, 0.08, 0.08), C.woodD, [2.02, 0.42, 0, 0, 0, -0.5]); // stub of the tongue
    pb.addBuilder(W, M(0, 0.02, 0, 0.03, 0, -0.035));
    pb.add(plank(0.03, 0.9, 0.03), C.woodD, [-1.95, 1.9, 0.6]);
    pennant(pb, -1.94, 2.25, 0.6, 0, acc, 0.45, 0.26);
  },
  // a stack of banded crates, one lid off with loot showing
  crates(pb, acc, gang) {
    const crate = (s, x, y, z, ry, lid = true) => {
      pb.add(plank(s, s, s), C.woodL, [x, y, z, 0, ry, 0]);
      for (const dy of [-0.32, 0.32]) pb.add(plank(s + 0.03, s * 0.1, s + 0.03), C.woodD, [x, y + dy * s, z, 0, ry, 0]);
      pb.add(plank(s * 1.3, s * 0.09, 0.02), C.wood, M(x, y, z, 0, ry, 0).multiply(M(0, 0, s / 2 + 0.012, 0, 0, Math.PI / 4)));
      if (!lid) pb.add(plank(s, 0.04, s * 0.98), C.woodD, M(x, y, z, 0, ry, 0).multiply(M(0, s * 0.42, 0)));
    };
    crate(1.2, -0.6, 0.6, -0.5, 0.06);
    crate(1.1, 0.62, 0.55, 0.52, -0.08);
    crate(0.95, -0.45, 1.68, -0.4, 0.42);
    crate(0.6, 0.7, 1.4, 0.45, 0.25, false);
    pb.add(plank(0.6, 0.04, 0.55), C.woodL, [0.94, 1.32, 0.9, 0.9, 0.2, 0.3]); // the lid, leaning
    const loot = gang === 'rooster' ? [C.gold, C.goldD, C.gold] : [acc, 0xe8f2f6, C.gold];
    loot.forEach((c, i) => pb.add(new THREE.IcosahedronGeometry(0.09 + i * 0.02, 0), c, [0.6 + i * 0.12, 1.72, 0.38 + (i % 2) * 0.12]));
    pb.add(new THREE.CylinderGeometry(0.16, 0.16, 0.012, 8), 0x2a2018, [-0.6, 0.62, 0.11, Math.PI / 2, 0, 0, 1, 1, 1.3]); // stencilled egg
  },
  // three stave barrels, one on its side
  barrels(pb, acc) {
    barrel(pb, 1.3, 0.45, M(-0.35, 0, -0.3, 0, 0.3, 0));
    barrel(pb, 1.15, 0.42, M(0.48, 0, 0.0, 0.04, 1.1, -0.03));
    barrel(pb, 1.05, 0.4, M(0.0, 0.4, 0.5, 0, 0.25, Math.PI / 2).multiply(M(0, -0.52, 0)));
    pb.add(new THREE.CylinderGeometry(0.06, 0.05, 0.1, 6), C.tin, [-0.25, 1.36, -0.2]); // tin cup
    pb.add(plank(0.5, 0.03, 0.08), acc, [0.48, 1.16, 0.0, 0, 0.6, 0]);
  },
  // a weathered split-rail fence, one rail down
  fence(pb, acc) {
    const xs = [-3.05, -1.52, 0, 1.52, 3.05];
    xs.forEach((x, i) => pb.add(plank(0.15, 1.2, 0.15), i % 2 ? C.woodGD : 0x7a6c5c, [x, 0.55, 0, (rnd(i) - 0.5) * 0.08, rnd(i * 3) * 0.6, (rnd(i * 5) - 0.5) * 0.1]));
    for (let b = 0; b < 4; b++) {
      const x0 = xs[b], x1 = xs[b + 1], cx = (x0 + x1) / 2, L = x1 - x0 + 0.25;
      for (const [y, k] of [[0.95, 0], [0.5, 1]]) {
        if (b === 2 && k === 0) { pb.add(plank(L, 0.12, 0.08), C.woodG, [cx - 0.1, 0.5, 0.12, 0, 0.05, 0.58]); continue; } // broken rail
        pb.add(plank(L, 0.12, 0.08), k ? C.woodG : 0xa89884, [cx, y + (rnd(b * 2 + k) - 0.5) * 0.06, (k ? -0.09 : 0.09), 0, 0, (rnd(b + k * 7) - 0.5) * 0.05]);
      }
    }
    pb.add(new THREE.CylinderGeometry(0.07, 0.07, 0.14, 6), C.tin, [1.52, 1.22, 0]); // tin can on a post
    pb.add(plank(0.06, 0.5, 0.02), acc, [-1.52, 0.9, 0.09, 0, 0, 0.15]); // ribbon
  },
  // vulture country: a big banded boulder, a smaller one, pebbles and a bleached skull
  boulder(pb, acc) {
    const strata = (x, y) => (y < -0.45 ? C.rockD : y < -0.05 ? C.rock : y < 0.18 ? C.dust : y < 0.6 ? C.rock : C.rockL);
    pb.addFaces(rock(1, 1, 7.3, 0.22), strata, [0, 1.25, 0, 0, 0.6, 0.05, 1.85, 1.45, 1.7]);
    pb.addFaces(rock(1, 1, 2.2, 0.2), strata, [0.95, 0.42, 0.85, 0.2, 1.3, 0, 0.75, 0.6, 0.7]);
    for (let i = 0; i < 3; i++) pb.add(rock(0.22, 0, i * 3 + 1, 0.2), C.rockD, [-1.2 + i * 0.5, 0.1, 1.45 - i * 0.2, 0, i, 0, 1.2, 0.7, 1]);
    // cow skull at the foot
    pb.add(rock(0.2, 0, 9, 0.1), C.bone, [-0.8, 0.14, 1.55, 0, 0.5, 0, 1.0, 0.75, 1.3]);
    pb.add(plank(0.16, 0.12, 0.3), C.bone, [-0.68, 0.1, 1.75, 0, 0.5, 0]);
    for (const s of [1, -1]) pb.add(tube([[0, 0, 0], [s * 0.2, 0.05, 0], [s * 0.34, 0.16, 0.05], [s * 0.38, 0.3, 0.12]], (i) => 0.045 - i * 0.01, { nu: 4, capStart: 0, capEnd: 1 }), C.boneD, M(-0.85, 0.2, 1.5, 0, 0.5, 0));
    pb.add(plank(0.03, 0.7, 0.03), C.woodD, [1.4, 0.9, -0.3, 0.1, 0, -0.2]); // a stick with a red rag
    pennant(pb, 1.48, 1.15, -0.3, 0.3, acc, 0.35, 0.22);
  },
  // the bleached ribs of something very large; you can see (and be seen) between them
  ribcage(pb) {
    const n = 5;
    for (let i = 0; i < n; i++) {
      const x = -1.1 + i * 0.52, R = 1.0 - Math.abs(i - 2) * 0.1;
      const cy = 0.05 + 1.45 * R * Math.sin(0.45);
      pb.add(new THREE.TorusGeometry(R, 0.075, 3, 6, Math.PI + 0.9), i % 2 ? C.bone : C.boneD, M(x, cy, 0, 0, -Math.PI / 2, 0, 1, 1.45, 1).multiply(M(0, 0, 0, 0, 0, -0.45)));
    }
    const spine = [[-1.42, 1.3, 0], [-1.1, 1.7, 0], [-0.06, 2.12, 0], [0.98, 1.7, 0], [1.2, 1.1, 0], [1.22, 0.5, 0]];
    pb.add(tube(spine, (i) => [0.08, 0.1, 0.11, 0.1, 0.09, 0.08][i], { nu: 5, capStart: 1, capEnd: 1 }), C.bone);
    // the skull, lying at the head end
    pb.add(rock(0.32, 0, 4, 0.12), C.bone, [1.12, 0.22, 0.42, 0, 0.3, 0, 1.0, 0.7, 0.8]);
    pb.add(plank(0.42, 0.16, 0.2), C.boneD, [1.32, 0.13, 0.55, 0, 0.3, 0]);
    pb.add(new THREE.CircleGeometry(0.07, 5), 0x3a3028, M(1.16, 0.3, 0.62, -0.5, 0.3, 0)); // eye socket
    for (const s of [1, -1]) pb.add(tube([[0, 0, 0], [0.05, 0.06, s * 0.25], [0.0, 0.22, s * 0.45], [0.1, 0.42, s * 0.55]], (i) => 0.06 - i * 0.014, { nu: 4, capStart: 0, capEnd: 1 }), C.boneD, M(1.07, 0.3, 0.42, 0, 0.3, 0));
  },
  // a patched A-frame canvas tent, ridge along x, the flap tied open at +x
  tent(pb, acc) {
    const H = 2.45, Z = 1.5, L = Math.hypot(H, Z), ang = Math.atan2(Z, H);
    for (const s of [1, -1]) pb.addFaces(plank(3.6, L, 0.04), (x, y, z, nx, ny, nz, i) => (i % 6 === 0 ? C.canvasD : C.canvas), [0, H / 2, s * Z / 2, -s * ang, 0, 0]);
    pb.add(slab([[-Z, 0], [Z, 0], [0, H]], 0.03), C.canvasD, [-1.8, 0, 0, 0, Math.PI / 2, 0]);
    pb.add(slab([[-Z * 0.92, 0], [Z * 0.92, 0], [0, H * 0.92]], 0.03), 0x2a2018, [1.62, 0, 0, 0, Math.PI / 2, 0]); // dark inside
    for (const s of [1, -1]) pb.add(slab([[0, 0], [s * Z * 0.55, 0], [0, H * 0.98]], 0.03), C.canvas, M(1.8, 0, 0, 0, Math.PI / 2, 0).multiply(M(0, 0, 0, 0, s * 0.95, 0)));
    pb.add(new THREE.CylinderGeometry(0.04, 0.04, 3.9, 5), C.woodD, [0, H + 0.03, 0, 0, 0, Math.PI / 2]);
    for (const x of [1.86, -1.86]) pb.add(new THREE.CylinderGeometry(0.04, 0.045, H + 0.25, 5), C.woodD, [x, (H + 0.25) / 2, 0]);
    pb.add(plank(0.5, 0.45, 0.02), 0xb09a70, M(0, H / 2, Z / 2, -ang, 0, 0).multiply(M(-0.7, 0.2, 0.025)));
    pb.add(plank(0.4, 0.35, 0.02), 0x9aa090, M(0, H / 2, -Z / 2, ang, 0, 0).multiply(M(0.6, -0.3, -0.025)));
    pb.add(logX(0.17, 0.8, 7), 0x8e3a2a, [1.25, 0.17, 0.5, 0, 0.3, 0]); // bedroll inside the door
    pennant(pb, 1.86, H + 0.12, 0, Math.PI / 2, acc, 0.6, 0.3);
  },
  // a hand cart tipped onto its shafts, loaded with sacks under a tarp
  cart(pb, acc) {
    const W = new PropBuilder();
    W.add(plank(2.4, 0.1, 1.6), C.wood, [0, 0, 0]);
    for (const s of [1, -1]) W.add(plank(2.4, 0.45, 0.06), C.woodL, [0, 0.27, s * 0.8]);
    for (const s of [1, -1]) W.add(plank(0.06, 0.45, 1.6), C.wood, [s * 1.2, 0.27, 0]);
    for (let i = 0; i < 3; i++) W.add(rock(0.34, 0, i * 5 + 2, 0.15), i === 1 ? 0xc9b58c : 0xb8a27a, [-0.55 + i * 0.5, 0.42 + (i % 2) * 0.1, (i - 1) * 0.25, 0, i, 0, 1.1, 0.8, 1.0]);
    W.add(plank(1.5, 0.03, 1.3), acc, [0.25, 0.68, 0.1, 0.15, 0.1, 0.12]); // tarp
    for (const s of [1, -1]) W.add(plank(1.25, 0.08, 0.08), C.woodD, [1.78, -0.05, s * 0.55]);
    pb.addBuilder(W, M(-0.4, 0.95, 0, 0, 0, -0.17));
    for (const s of [1, -1]) wheel(pb, 0.72, M(-0.45, 0.72, s * 0.94, 0, Math.PI / 2, 0).multiply(M(0, 0, 0, 0.3 + s * 0.4, 0, 0)), C.woodD, C.wood, C.iron, 2, 8);
    pb.add(plank(0.12, 0.12, 1.9), C.iron, [-0.45, 0.72, 0]);
  },
  // heron marsh: a stand of reeds and cattails with lily pads at their feet (walk-through)
  reedbed(pb, acc) {
    const N = 62;
    for (let i = 0; i < N; i++) {
      const rr = 2.35 * Math.sqrt((i + 0.5) / N), a = i * 2.39996;
      const h = (1.25 + rnd(i * 1.7) * 1.05) * (1.12 - 0.3 * (rr / 2.35));
      const g = blade(0.05, Math.min(2.4, h), 3);
      pb.addLocal(g, (x, y) => (y < 0.05 ? C.reedD : y > h * 0.8 ? C.reedL : C.reed), M(Math.sin(a) * rr, 0, Math.cos(a) * rr, (rnd(i) - 0.5) * 0.3, a, (rnd(i * 2.1) - 0.5) * 0.3));
      if (i % 6 === 2) pb.add(new THREE.ConeGeometry(0.065, 0.34, 4), C.cattail, M(Math.sin(a) * rr, 0, Math.cos(a) * rr, (rnd(i) - 0.5) * 0.3, a, (rnd(i * 2.1) - 0.5) * 0.3).multiply(M(0, Math.min(2.4, h) * 0.82, 0)));
    }
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1 + 0.4, rr = 2.0 + i * 0.15;
      pb.add(new THREE.CircleGeometry(0.32, 7, 0.3, TAU - 0.6).rotateX(-Math.PI / 2), i % 2 ? 0x3f7a48 : 0x4f8a52, [Math.sin(a) * rr, 0.04, Math.cos(a) * rr, 0, a, 0]);
    }
    pb.add(new THREE.ConeGeometry(0.08, 0.1, 5), acc, [Math.sin(0.4) * 2.0, 0.09, Math.cos(0.4) * 2.0]);
  },
  // a beached skiff on log rollers, oars across it, a net over the side
  boat(pb, acc) {
    const B = new PropBuilder();
    B.addFaces(hull(4.6, 1.74, 0.95), (x, y, z, nx, ny) => (y > 0.88 ? C.woodD : ny > 0.35 ? 0x8a6440 : y < 0.38 ? 0x5e7f8e : C.woodL), [0, 0, 0]); // painted bottom outside, bare boards inside
    for (const x of [-0.6, 0.6]) B.add(plank(0.22, 0.05, 1.5), C.woodD, [x, 0.66, 0]);
    for (const s of [1, -1]) B.add(plank(4.0, 0.06, 0.05), acc, [-0.2, 0.86, s * 0.82, 0, -s * 0.05, 0]); // painted strake
    pb.addBuilder(B, M(0, 0.24, 0, 0.1, 0, 0.03));
    for (const x of [-1.2, 1.1]) pb.add(logX(0.12, 1.6, 6), C.woodGD, [x, 0.12, 0, 0, Math.PI / 2, 0]);
    for (const s of [1, -1]) {
      pb.add(new THREE.CylinderGeometry(0.025, 0.025, 2.6, 4), C.woodL, [0.0, 1.22, s * 0.2, 0, 0, Math.PI / 2 - s * 0.35]);
      pb.add(plank(0.5, 0.02, 0.16), C.woodL, M(0.0, 1.22, s * 0.2, 0, 0, Math.PI / 2 - s * 0.35).multiply(M(0, 1.2, 0, 0, 0, Math.PI / 2)));
    }
    pb.addFaces(plank(1.2, 0.03, 0.9), (x, y, z, nx, ny, nz, i) => (i % 3 ? 0xcfc2a0 : 0xa89a78), [-1.3, 0.92, 0.72, 1.25, 0, 0.1]); // net over the side
    pb.add(plank(0.06, 1.5, 0.06), C.woodD, [1.75, 1.2, 0]);
    pb.add(new THREE.CylinderGeometry(0.07, 0.08, 0.16, 6), 0xffd27a, [1.75, 1.82, 0.1]); // lantern
  },
  // a pyramid of logs pinned by stakes, an axe in the top one
  logs(pb) {
    const L = [[0.28, -0.56, 4.2, 0.08], [0.28, 0, 3.9, -0.12], [0.28, 0.56, 4.1, 0.05], [0.765, -0.28, 3.8, 0.1], [0.765, 0.28, 4.0, -0.05], [1.25, 0, 3.6, 0.0]];
    L.forEach(([y, z, len, dx], i) => pb.addFaces(logX(0.28, len, 7), barkFaces(i % 2 ? 0x6e5238 : 0x7a5a40, 0x5e4430, C.cut), [dx, y, z]));
    L.forEach(([y, z, len, dx], i) => { if (i % 2 === 0) for (const s of [1, -1]) pb.add(new THREE.CircleGeometry(0.15, 6).rotateY(s * Math.PI / 2), 0xb08a5a, [dx + s * (len / 2 + 0.005), y, z]); });
    for (const x of [-1.3, 1.3]) for (const s of [1, -1]) pb.add(plank(0.09, 1.0, 0.09), C.woodD, [x, 0.5, s * 0.92, s * 0.08, 0, 0]);
    pb.add(plank(0.05, 0.6, 0.05), C.woodL, [0.7, 1.75, 0.05, 0.3, 0, 0.1]);
    pb.add(plank(0.06, 0.16, 0.24), 0x8a8a86, [0.69, 1.53, 0.12, 0.3, 0, 0.1]);
    pb.add(rock(0.3, 0, 4, 0.2), 0x5f8a3e, [-0.8, 1.48, 0.05, 0, 0, 0, 1.2, 0.35, 0.9]); // moss
    pb.add(rock(0.25, 0, 7, 0.2), 0x6f9a4a, [1.2, 1.0, 0.35, 0, 0, 0, 1.1, 0.35, 0.8]);
  },
  // a round reed fishing hut with a thatched roof on a stilted deck
  hut(pb, acc) {
    pb.add(plank(4.2, 0.12, 3.8), C.wood, [0, 0.55, 0]);
    for (const [x, z] of [[1.95, 1.75], [-1.95, 1.75], [1.95, -1.75], [-1.95, -1.75], [0, 1.75], [0, -1.75]]) pb.add(plank(0.14, 0.62, 0.14), C.woodD, [x, 0.25, z]);
    pb.addFaces(new THREE.CylinderGeometry(1.35, 1.45, 1.45, 10, 1, true), (x, y, z, nx, ny, nz, i) => (Math.floor(i / 2) % 2 ? C.reed : 0x8aa656), [0, 1.33, 0]);
    pb.add(plank(0.75, 1.2, 0.1), 0x2a2018, [0, 1.22, 1.38]);
    pb.add(plank(0.9, 0.1, 0.14), C.woodD, [0, 1.86, 1.4]);
    pb.addFaces(new THREE.ConeGeometry(2.05, 1.35, 10), (x, y, z, nx, ny, nz, i) => (ny < -0.5 ? C.strawD : i % 2 ? C.straw : 0xd8b65a), [0, 2.52, 0]);
    pb.add(new THREE.CylinderGeometry(2.0, 2.06, 0.18, 10, 1, true), C.strawD, [0, 1.84, 0]);
    pb.add(new THREE.ConeGeometry(0.32, 0.38, 6), C.strawD, [0, 3.12, 0]);
    for (const s of [1, -1]) pb.add(plank(0.06, 0.8, 0.06), C.woodD, [s * 0.3, 0.3, 1.96, 0.2, 0, 0]); // ladder
    for (const y of [0.18, 0.42]) pb.add(plank(0.6, 0.05, 0.05), C.woodD, [0, y, 2.0 - y * 0.2]);
    for (const x of [1.4, 2.0]) pb.add(plank(0.06, 1.3, 0.06), C.woodD, [x, 1.25, -1.6]); // net frame
    pb.add(plank(0.7, 0.05, 0.05), C.woodD, [1.7, 1.88, -1.6]);
    pb.addFaces(plank(0.62, 0.9, 0.02), (x, y, z, nx, ny, nz, i) => (i % 3 ? 0xcfc2a0 : 0xa89a78), [1.7, 1.4, -1.6]);
    pb.add(plank(0.03, 0.7, 0.03), C.woodD, [0, 3.45, 0]);
    pennant(pb, 0.02, 3.65, 0, 0.6, acc, 0.45, 0.24);
  },
  // Don Gallo's roost: a fluted basalt column with gold bands, red banners and a golden egg finial
  pillar(pb) {
    pb.add(new THREE.CylinderGeometry(1.42, 1.5, 0.5, 8), C.basaltL, [0, 0.25, 0]);
    pb.addFaces(new THREE.CylinderGeometry(1.0, 1.12, 4.1, 8, 3, true), (x, y, z, nx, ny, nz, i) => (Math.floor(i / 2) % 2 ? C.basalt : 0x57525a), [0, 2.55, 0]);
    pb.add(new THREE.CylinderGeometry(1.08, 1.08, 0.24, 8, 1, true), C.gold, [0, 3.3, 0]);
    pb.add(new THREE.CylinderGeometry(1.15, 1.15, 0.18, 8, 1, true), C.goldD, [0, 0.62, 0]);
    pb.add(new THREE.CylinderGeometry(1.38, 1.02, 0.5, 8), C.basaltL, [0, 4.85, 0]);
    pb.add(new THREE.CylinderGeometry(0.42, 0.55, 0.22, 7), C.basalt, [0, 5.2, 0]);
    pb.add(lathe([[0, 0], [0.3, 0.06], [0.4, 0.3], [0.33, 0.6], [0, 0.78]], 7), C.gold, [0, 5.28, 0]);
    for (const s of [1, -1]) {
      pb.add(plank(0.75, 1.6, 0.04), C.red, [0, 3.95, s * 1.12, s * -0.05, 0, 0]);
      pb.add(plank(0.8, 0.08, 0.05), C.gold, [0, 4.72, s * 1.13]);
      pb.add(slab([[-0.375, 0], [0.375, 0], [0, -0.3]], 0.04), C.red, [0, 3.15, s * 1.115, s * -0.05, 0, 0]);
    }
    pb.add(plank(0.4, 0.3, 0.2), 0x2e2a2c, [0.92, 1.6, 0.42, 0, 0.42, 0]); // chips knocked off by a certain rooster
    pb.add(plank(0.3, 0.45, 0.2), 0x2e2a2c, [-0.7, 2.5, -0.8, 0, -0.85, 0]);
  },
};

function buildCover(v, gang) {
  const acc = accentOf(gang);
  return cachedGeo(`cover:${v}:${gang}`, (pb) => {
    const fn = COVER_BUILD[v];
    if (fn) fn(pb, acc, gang); else pb.add(plank(2, 2, 2), 0xff00ff, [0, 1, 0]);
  });
}

// ------------------------------------------------------------------------------------------
// sentry post: the sentry stands at the origin (the sim keeps it on the ground), so the post,
// its alarm bell and lantern stand just behind it (-z) and leave its spot clear
// ------------------------------------------------------------------------------------------
function buildPerch(gang) {
  const acc = accentOf(gang);
  return cachedGeo(`perch:${gang}`, (pb) => {
    const z = -0.6;
    pb.add(plank(0.17, 2.7, 0.17), C.woodGD, [0, 1.3, z]);
    pb.add(plank(1.3, 0.11, 0.13), C.woodD, [0, 2.5, z]);
    for (const s of [1, -1]) pb.add(plank(0.07, 0.55, 0.07), C.woodD, [s * 0.2, 2.28, z, 0, 0, s * 0.8]);
    pb.add(new THREE.ConeGeometry(0.15, 0.24, 7, 1, true), C.gold, [0.45, 2.26, z]); // alarm bell
    pb.add(new THREE.CylinderGeometry(0.035, 0.035, 0.08, 4), C.goldD, [0.45, 2.42, z]);
    pb.add(new THREE.CylinderGeometry(0.01, 0.01, 1.15, 3), C.canvasD, [0.45, 1.6, z]);
    pb.add(new THREE.CylinderGeometry(0.075, 0.085, 0.2, 6), 0xffd27a, [-0.45, 2.15, z]); // lantern
    pb.add(new THREE.ConeGeometry(0.1, 0.1, 6), C.iron, [-0.45, 2.3, z]);
    pennant(pb, 0.02, 2.66, z, 0, acc, 0.5, 0.28);
    for (let i = 0; i < 3; i++) pb.add(rock(0.14, 0, i + 2, 0.2), C.rockD, [0.35 + i * 0.16, 0.08, z - 0.15 + (i % 2) * 0.12]); // a pile of pebbles (ammo)
    pb.add(plank(0.5, 0.06, 0.4), C.woodD, [-0.35, 0.03, z + 0.05, 0, 0.3, 0]);
  });
}

// ------------------------------------------------------------------------------------------
// the central hoard, satellite clutches, and the Golden Egg's pedestal
// ------------------------------------------------------------------------------------------
function trinkets(pb, gang, R, y) {
  const acc = accentOf(gang);
  if (gang === 'magpie') {
    pb.add(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 8), C.gold, [R * 0.9, y + 0.1, R * 0.35, 0.5, 0, 0.3]); // pocket watch
    pb.add(new THREE.TorusGeometry(0.1, 0.025, 3, 8), acc, [-R * 0.75, y + 0.12, R * 0.6, 1.2, 0, 0]); // a ring
    pb.add(plank(0.05, 0.03, 0.34), 0xe8f2f6, [-R * 0.4, y + 0.14, -R * 0.92, 0.2, 0.6, 0]); // a spoon
    pb.add(new THREE.IcosahedronGeometry(0.07, 0), 0xe8f2f6, [-R * 0.48, y + 0.16, -R * 0.8]);
  } else if (gang === 'vulture') {
    pb.add(rock(0.16, 0, 3, 0.1), C.bone, [R * 0.85, y + 0.1, R * 0.4, 0, 0.8, 0, 1, 0.8, 1.2]);
    pb.add(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 4), C.bone, [-R * 0.7, y + 0.1, R * 0.6, 0, 0.5, Math.PI / 2]);
    for (const s of [1, -1]) pb.add(slab([[0, 0], [0.12, 0.35], [0, 0.55], [-0.08, 0.3]], 0.015), 0x2a2420, [s * R * 0.5, y + 0.12, -R * 0.85, -0.6, s * 0.5, s * 0.4]);
  } else if (gang === 'heron') {
    pb.add(plank(0.5, 0.03, 0.04), C.bone, [R * 0.8, y + 0.1, R * 0.4, 0, 0.6, 0]); // fish bones
    for (let i = 0; i < 4; i++) pb.add(plank(0.02, 0.025, 0.16), C.bone, [R * 0.8 + (i - 1.5) * 0.1 * Math.cos(0.6), y + 0.1, R * 0.4 - (i - 1.5) * 0.1 * Math.sin(0.6), 0, 0.6, 0]);
    pb.add(new THREE.CircleGeometry(0.22, 6, 0.3, TAU - 0.6).rotateX(-Math.PI / 2), 0x3f7a48, [-R * 0.7, y + 0.08, R * 0.55]);
    for (let i = 0; i < 3; i++) pb.add(blade(0.03, 0.8, 3), C.reedL, [-R * 0.85 + i * 0.1, y - 0.1, -R * 0.6, 0.4, 0, 0.3 - i * 0.2]);
  } else {
    for (const s of [1, -1]) {
      pb.add(new THREE.CylinderGeometry(0.06, 0.05, 0.32, 6), C.straw, [s * R * 0.8, y + 0.1, R * 0.45, 0, 0, Math.PI / 2 + s * 0.3]); // corn cobs
      pb.add(slab([[0, 0], [0.18, 0.04], [0.3, 0.12]], 0.01), 0x7f9a4a, [s * R * 0.8 + 0.12, y + 0.1, R * 0.45]);
    }
    pb.add(new THREE.CylinderGeometry(0.08, 0.08, 0.02, 7), C.gold, [-R * 0.3, y + 0.14, -R * 0.95, 0.3, 0, 0]);
  }
}
function buildHoard(gang, final) {
  if (final) {
    return cachedGeo('hoard:final', (pb) => {
      pb.add(new THREE.CylinderGeometry(2.25, 2.35, 0.18, 8), C.basaltL, [0, 0.09, 0, 0, Math.PI / 8, 0]);
      pb.addFaces(new THREE.CylinderGeometry(0.3, 0.38, 0.92, 8, 1, true), (x, y, z, nx, ny, nz, i) => (Math.floor(i / 2) % 2 ? C.basalt : 0x57525a), [0, 0.64, 0]);
      for (const y of [0.3, 0.98]) pb.add(new THREE.CylinderGeometry(0.4, 0.4, 0.1, 8), C.gold, [0, y, 0]);
      // the golden egg cup (egg bottom rests at y 1.14); its inside is red velvet
      pb.addFaces(lathe([[0.1, 0.98], [0.4, 1.04], [0.52, 1.2], [0.48, 1.27], [0.36, 1.16], [0.0, 1.12]], 10), (x, y, z, nx, ny) => (ny > 0.35 && y > 1.1 && Math.hypot(x, z) < 0.47 ? C.red : C.gold), [0, 0, 0]);
      // a velvet-rope barrier round the dais (Don Gallo is a showman)
      const P = 4, R = 1.85;
      for (let i = 0; i < P; i++) {
        const a = (i / P) * TAU + Math.PI / 4;
        pb.add(new THREE.CylinderGeometry(0.05, 0.07, 0.85, 6), C.goldD, [Math.sin(a) * R, 0.6, Math.cos(a) * R]);
        pb.add(new THREE.IcosahedronGeometry(0.09, 0), C.gold, [Math.sin(a) * R, 1.06, Math.cos(a) * R]);
        const b = a + TAU / P / 2, rr = R * Math.cos(Math.PI / P);
        if (i !== 3) pb.add(tube([[Math.sin(a) * R, 0.92, Math.cos(a) * R], [Math.sin(b) * rr, 0.74, Math.cos(b) * rr], [Math.sin(a + TAU / P) * R, 0.92, Math.cos(a + TAU / P) * R]], 0.03, { nu: 4, capStart: 0, capEnd: 0 }), C.red);
      }
      for (let i = 0; i < 4; i++) pb.add(new THREE.CylinderGeometry(0.09, 0.09, 0.025, 7), C.gold, [Math.sin(i * 1.7 + 0.4) * 1.2, 0.2, Math.cos(i * 1.7 + 0.4) * 1.2, (rnd(i) - 0.5) * 0.5, 0, 0]);
    });
  }
  return cachedGeo(`hoard:${gang}`, (pb) => {
    // woven rim: inner edge at r 1.2 so the ring of eggs (r 1.15) nestles against it
    pb.addFaces(new THREE.TorusGeometry(1.55, 0.36, 5, 14), woven(C.twig, C.twig2, C.twigD), [0, 0.3, 0, Math.PI / 2, 0, 0, 1, 1, 0.85]);
    sticks(pb, 13, 1.62, 0.42, 5, C.twig2, C.twigD);
    // lining: 0.33 under the egg ring, rising to 0.4 in the middle where stolen eggs pile up
    const lin = LINING[gang] || LINING.magpie;
    pb.addFaces(lathe([[0, 0.4], [0.55, 0.39], [0.95, 0.36], [1.25, 0.32], [1.5, 0.26]], 10), (x, y, z, nx, ny, nz, i) => (i % 5 === 0 ? 0xffffff & (lin - 0x141414) : lin), [0, 0, 0]);
    trinkets(pb, gang, 1.62, 0.55);
  });
}
function buildClutch(gang) {
  return cachedGeo(`clutch:${gang}`, (pb) => {
    pb.addFaces(new THREE.TorusGeometry(0.74, 0.2, 4, 10), woven(C.twig, C.twig2, C.twigD), [0, 0.15, 0, Math.PI / 2, 0, 0, 1, 1, 0.85]);
    sticks(pb, 7, 0.8, 0.22, 11, C.twig2, C.twigD);
    const lin = LINING[gang] || LINING.magpie;
    pb.add(lathe([[0, 0.17], [0.5, 0.16], [0.72, 0.12]], 8), lin, [0, 0, 0]);
  });
}

// ------------------------------------------------------------------------------------------
// hitching rail where the buggy parks (it faces +z; the rail stands 3.2 m ahead of its nose)
// ------------------------------------------------------------------------------------------
function buildHitch() {
  return cachedGeo('hitch', (pb) => {
    for (const x of [-1.4, 1.4]) { pb.add(plank(0.17, 1.3, 0.17), C.woodD, [x, 0.6, 3.2]); pb.add(new THREE.ConeGeometry(0.13, 0.14, 4), C.woodD, [x, 1.32, 3.2, 0, Math.PI / 4, 0]); }
    pb.add(plank(3.3, 0.14, 0.14), C.wood, [0, 1.1, 3.2]);
    pb.add(new THREE.TorusGeometry(0.16, 0.03, 3, 8), C.canvasD, [-1.2, 0.85, 3.3, 0, 0, 0]); // coiled rope
    // water trough
    pb.add(plank(1.6, 0.08, 0.55), C.woodD, [2.6, 0.3, 3.2]);
    for (const s of [1, -1]) { pb.add(plank(1.6, 0.4, 0.06), C.wood, [2.6, 0.5, 3.2 + s * 0.27]); pb.add(plank(0.06, 0.4, 0.55), C.wood, [2.6 + s * 0.8, 0.5, 3.2]); }
    pb.add(plank(1.5, 0.02, 0.48), 0x5f8fa0, [2.6, 0.62, 3.2]);
    for (const x of [1.95, 3.25]) pb.add(plank(0.1, 0.3, 0.5), C.woodD, [x, 0.15, 3.2]);
    pb.add(lathe([[0, 0], [0.16, 0], [0.19, 0.3], [0, 0.3]], 7), C.tin, [3.7, 0, 2.7]); // bucket
  });
}

// ------------------------------------------------------------------------------------------
// the camp: eight log seats (r 3.4, every 45 degrees, tops at 0.38), a stone fire ring, coffee
// pot, tripod, bedrolls, a guitar and a woodpile outside the ring; the fire is a second group
// ------------------------------------------------------------------------------------------
export const CAMP_SEAT_R = 3.4, CAMP_SEAT_TOP = 0.38;
function buildCampGeo() {
  return cachedGeo('camp', (pb) => {
    for (let k = 0; k < 8; k++) {
      const a = k * (Math.PI / 4), r = CAMP_SEAT_R + 0.02;
      const len = 1.15 + rnd(k) * 0.2;
      pb.addFaces(logX(0.2, len, 7), barkFaces(k % 2 ? 0x7a5a40 : 0x6e5238, 0x5e4430, C.cut), M(Math.sin(a) * r, 0.19, Math.cos(a) * r, 0, a, (rnd(k * 3) - 0.5) * 0.04, 1, 0.95, 1));
      if (k % 2 === 0) pb.add(new THREE.CylinderGeometry(0.04, 0.06, 0.28, 3), 0x5e4430, M(Math.sin(a) * r, 0.19, Math.cos(a) * r, 0, a, 0).multiply(M(len * 0.32, 0.1, -0.1, -0.7, 0, 0.4)));
    }
    // fire ring and ash
    for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; pb.add(rock(0.22, 0, i * 1.7 + 1, 0.25), i % 3 ? C.rock : C.rockD, [Math.sin(a) * 0.95, 0.1, Math.cos(a) * 0.95, 0, a, 0, 1.15, 0.7, 1]); }
    pb.add(new THREE.CircleGeometry(0.82, 8).rotateX(-Math.PI / 2), C.ash, [0, 0.025, 0]);
    for (let i = 0; i < 4; i++) pb.addLocal(new THREE.CylinderGeometry(0.08, 0.09, 1.15, 5), (x, y) => (Math.abs(y) < 0.3 ? C.char : 0x5e4430), M(0, 0.2, 0, 1.15, i * (Math.PI / 2) + 0.3, 0).multiply(M(0, 0.25, 0)));
    // tripod and kettle over the fire
    for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.5; pb.add(new THREE.CylinderGeometry(0.025, 0.03, 1.78, 4), C.woodD, [Math.sin(a) * 0.32, 0.84, Math.cos(a) * 0.32, -Math.cos(a) * 0.37, 0, Math.sin(a) * 0.37]); }
    pb.add(new THREE.CylinderGeometry(0.008, 0.008, 0.26, 3), C.iron, [0, 1.56, 0]);
    pb.add(lathe([[0, 0], [0.17, 0.02], [0.2, 0.14], [0.15, 0.26], [0, 0.27]], 7), 0x2e2a28, [0, 1.16, 0]);
    // the coffee pot on a flat stone by the ring, two tin cups
    pb.add(rock(0.3, 0, 3, 0.1), C.rockL, [1.45, 0.05, 0.55, 0, 0, 0, 1.0, 0.35, 0.9]);
    pb.addFaces(lathe([[0, 0], [0.12, 0], [0.135, 0.18], [0.09, 0.27], [0.06, 0.3], [0, 0.33]], 8), (x, y) => (y > 0.26 ? 0x3e5a72 : 0x5a7a96), [1.45, 0.12, 0.55]);
    pb.add(new THREE.ConeGeometry(0.03, 0.16, 4), 0x5a7a96, [1.6, 0.3, 0.55, 0, 0, -1.0]);
    pb.add(new THREE.TorusGeometry(0.08, 0.015, 3, 6, Math.PI), 0x3e5a72, [1.33, 0.3, 0.55, 0, 0, Math.PI / 2]);
    for (const [x, z] of [[1.75, 0.95], [1.2, 1.05]]) pb.add(new THREE.CylinderGeometry(0.05, 0.045, 0.1, 6), C.tin, [x, 0.05, z]);
    // bedrolls behind the seats, blanket stripes
    // (seven bands along the roll: faces are coloured by their centre, so one long face per side would be one colour)
    const rollGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.95, 8, 7).rotateZ(Math.PI / 2);
    const roll = (a, r, ry) => pb.addFaces(rollGeo, (x, y, z, nx) => (Math.abs(nx) > 0.7 ? 0x8a3a2a : Math.abs(x) < 0.12 ? 0xe2d3aa : Math.abs(x) < 0.3 ? 0xb5412f : 0x2f4a6a), [Math.sin(a) * r, 0.2, Math.cos(a) * r, 0, ry, 0]);
    roll(0.4, 4.9, 0.4); roll(2.75, 4.9, 2.75); roll(4.3, 4.85, 4.3);
    rollGeo.dispose();
    // a guitar propped on a log
    {
      const a = 5 * (Math.PI / 4) + 0.12, r = 3.74;
      const G = new PropBuilder();
      G.add(new THREE.CylinderGeometry(0.2, 0.2, 0.09, 8), 0xc48a3a, [0, 0.2, 0, Math.PI / 2, 0, 0]);
      G.add(new THREE.CylinderGeometry(0.15, 0.15, 0.09, 8), 0xc48a3a, [0, 0.47, 0, Math.PI / 2, 0, 0]);
      G.add(new THREE.CylinderGeometry(0.055, 0.055, 0.1, 6), 0x2a1a12, [0, 0.32, 0.01, Math.PI / 2, 0, 0]);
      G.add(plank(0.07, 0.55, 0.04), 0x5e3a22, [0, 0.82, 0]);
      G.add(plank(0.1, 0.16, 0.05), 0x3a2414, [0, 1.15, -0.02, -0.25, 0, 0]);
      pb.addBuilder(G, M(Math.sin(a) * r, 0, Math.cos(a) * r, 0, a + Math.PI, 0).multiply(M(0, 0, 0, 0.42, 0, 0)));
    }
    // woodpile and chopping stump outside the ring
    {
      const a = 3.55, r = 6.2, cx = Math.sin(a) * r, cz = Math.cos(a) * r;
      const W = new PropBuilder();
      [[0, 0.1, -0.22], [0, 0.1, 0], [0, 0.1, 0.22], [0, 0.28, -0.11], [0, 0.28, 0.11], [0, 0.45, 0]].forEach(([x, y, z], i) => W.addFaces(logX(0.1, 0.8, 5), barkFaces(0x6e5238, 0x5e4430, C.cut), [x + (rnd(i) - 0.5) * 0.1, y, z]));
      W.add(new THREE.CylinderGeometry(0.3, 0.34, 0.45, 7), 0x6e5238, [0.9, 0.22, 0.2]);
      W.add(new THREE.CylinderGeometry(0.29, 0.29, 0.02, 7), C.cut, [0.9, 0.455, 0.2]);
      W.add(plank(0.04, 0.55, 0.04), C.woodL, [0.92, 0.7, 0.2, 0.2, 0, 0.35]);
      W.add(plank(0.05, 0.14, 0.22), 0x8a8a86, [0.85, 0.48, 0.2, 0.2, 0, 0.35]);
      pb.addBuilder(W, M(cx, 0, cz, 0, a + Math.PI / 2, 0));
    }
  });
}

let _flameGeo = null, _flameMat = null, _coreMat = null, _emberGeo = null, _emberMat = null, _haloTex;
function flameGeo() {
  if (_flameGeo) return _flameGeo;
  const g = lathe([[0, 0], [0.3, 0.12], [0.29, 0.38], [0.18, 0.72], [0.07, 1.0], [0, 1.18]], 7);
  const p = g.attributes.position, cols = new Float32Array(p.count * 3), c = new THREE.Color();
  const lo = new THREE.Color(0xfff0a0), mid = new THREE.Color(0xffa22e), hi = new THREE.Color(0xe0461e);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), a = y * 1.6; // twist the tongue so it licks sideways
    const x = p.getX(i), z = p.getZ(i);
    p.setXYZ(i, x * Math.cos(a) - z * Math.sin(a) + y * y * 0.12, y, x * Math.sin(a) + z * Math.cos(a));
    const t = y / 1.18;
    c.copy(lo).lerp(mid, Math.min(1, t * 1.8)); if (t > 0.55) c.lerp(hi, (t - 0.55) / 0.45);
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  _flameGeo = g;
  _flameMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, depthWrite: false, fog: false, side: THREE.DoubleSide });
  _coreMat = new THREE.MeshBasicMaterial({ color: 0xfff6c8, transparent: true, opacity: 0.85, depthWrite: false, fog: false });
  _emberGeo = new THREE.TetrahedronGeometry(0.045);
  _emberMat = new THREE.MeshBasicMaterial({ color: 0xffb050, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  return g;
}
function haloTex() {
  if (_haloTex !== undefined) return _haloTex;
  if (typeof document === 'undefined') return (_haloTex = null);
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const x = cv.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,200,110,0.9)'); gr.addColorStop(0.35, 'rgba(255,140,50,0.35)'); gr.addColorStop(1, 'rgba(255,110,30,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  _haloTex = new THREE.CanvasTexture(cv); _haloTex.colorSpace = THREE.SRGBColorSpace;
  return _haloTex;
}

function buildCamp() {
  const g = new THREE.Group();
  g.name = 'camp';
  g.add(solidMesh(buildCampGeo()));
  const fire = new THREE.Group(); fire.visible = false; fire.name = 'fire';
  const fg = flameGeo();
  const outer = new THREE.Group(), core = new THREE.Group();
  const tongues = [[0, 0, 0, 1.0, 0], [0.17, 0, 0.1, 0.75, 2.1], [-0.15, 0, 0.12, 0.7, 4.2], [0.02, 0, -0.17, 0.8, 1.1]].map(([x, y, z, s, r]) => {
    const m = new THREE.Mesh(fg, _flameMat); m.position.set(x, 0.12 + y, z); m.scale.setScalar(s); m.rotation.y = r; m.renderOrder = 2; outer.add(m); return m;
  });
  const cm = new THREE.Mesh(fg, _coreMat); cm.scale.set(0.5, 0.55, 0.5); cm.position.y = 0.12; cm.renderOrder = 3; core.add(cm);
  fire.add(outer, core);
  const NE = 14;
  const embers = new THREE.InstancedMesh(_emberGeo, _emberMat, NE); embers.frustumCulled = false; embers.renderOrder = 4;
  fire.add(embers);
  const tex = haloTex();
  let halo = null;
  if (tex) { halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); halo.scale.setScalar(3.2); halo.position.y = 0.7; fire.add(halo); }
  const light = new THREE.PointLight(0xff9a40, 0, 34, 1.6); light.position.set(0, 1.3, 0); fire.add(light);
  g.add(fire);
  g.userData.setLit = (on) => { fire.visible = !!on; if (!on) light.intensity = 0; };
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();
  return {
    object: g,
    update(dt, t) {
      if (!fire.visible) return;
      t = Number.isFinite(t) ? t : 0;
      tongues.forEach((m, i) => {
        const k = 0.82 + Math.sin(t * (8.5 + i * 2.3) + i) * 0.13 + Math.sin(t * 21 + i * 5) * 0.07;
        m.scale.y = m.userData.sy || (m.userData.sy = m.scale.y); m.scale.y = m.userData.sy * k;
        m.rotation.y += dt * (1.1 + i * 0.4);
        m.rotation.z = Math.sin(t * 3.1 + i * 1.7) * 0.12;
      });
      core.scale.y = 0.9 + Math.sin(t * 13) * 0.12;
      for (let i = 0; i < NE; i++) {
        const life = 1.6 + (i % 4) * 0.25, ph = ((t + i * 0.37) % life) / life;
        const a = i * 2.4 + t * 0.6;
        _p.set(Math.sin(a) * (0.15 + ph * 0.5), 0.3 + ph * 2.4, Math.cos(a) * (0.15 + ph * 0.5));
        _s.setScalar(Math.max(0.001, 1 - ph) * (0.7 + (i % 3) * 0.25));
        _q.setFromEuler(_e.set(t * 3 + i, t * 2 + i, 0));
        embers.setMatrixAt(i, _m.compose(_p, _q, _s));
      }
      embers.instanceMatrix.needsUpdate = true;
      if (halo) halo.material.opacity = 0.75 + Math.sin(t * 9) * 0.1 + Math.sin(t * 23) * 0.05;
      light.intensity = 46 + Math.sin(t * 11) * 6 + Math.sin(t * 27) * 4;
    },
  };
}

// ------------------------------------------------------------------------------------------
/** Nest-kit structures; returns null for types this module does not build. */
export function buildNestPiece(p) {
  const gang = GANGS[p.gang] ? p.gang : 'magpie';
  switch (p.t) {
    case 'cover': return { object: solidMesh(buildCover(p.v, gang)) };
    case 'perch': return { object: solidMesh(buildPerch(gang)) };
    case 'hoard': return { object: solidMesh(buildHoard(gang, !!p.final)) };
    case 'clutch': return { object: solidMesh(buildClutch(gang)) };
    case 'hitch': return { object: solidMesh(buildHitch()) };
    case 'camp': return buildCamp();
    default: return null;
  }
}
