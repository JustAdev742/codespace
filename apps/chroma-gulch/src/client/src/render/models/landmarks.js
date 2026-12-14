// Landmarks: one-of-a-kind set pieces the posse navigates by. Same "carved toy" family as the
// town (vertex-coloured, flat-shaded, one merged mesh cached per landmark) plus, where they move
// or glow, one small extra: the windmill's head and fan, the arch's hanging sign, the mine's
// ghost light. Visual mass matches the colliders world.js gives each one (listed per builder).
import * as THREE from 'three';
import { TAU, M, slab, tube } from './kit.js';
import { PropBuilder, plank, rnd, rock, lathe, logX, wheel } from './propkit.js';
import { solidMesh } from './nestkit.js';
import { SignBuilder, signMaterial, signMesh, board, region, R_MAIN, R_SUB1, R_SUB2, RYE, SLAB } from './signs.js';

const PI = Math.PI;
const L = {
  red: 0xb5603a, redD: 0x9a4c2e, redL: 0xcd7a4e, cream: 0xe2b48a, band: 0xd89a68, base: 0x84462c,
  wood: 0x9a6b40, woodD: 0x6b4630, woodL: 0xc49a62, woodG: 0x8a7a68, iron: 0x3e3a38, rust: 0xa0522d,
  white: 0xf2ece0, bark: 0x7a6a5a, barkD: 0x5e5044, barkL: 0x948472, cactus: 0x4f8a52, cactusD: 0x3f7444, cactusL: 0x74b068,
};

// --- helpers ------------------------------------------------------------------------------
/** Smooth, position-based displacement (seam-safe; flat shading ignores vertex normals). */
function lumpy(g, amt, seed = 0, f = 1) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 0.9 * f + seed) * Math.cos(y * 0.7 * f + seed * 1.3) + 0.6 * Math.sin((x + z) * 1.7 * f + y * 0.4 * f + seed * 2.1) + 0.4 * Math.cos(z * 1.3 * f - seed);
    const r = Math.hypot(x, z) || 1;
    p.setXYZ(i, x + (x / r) * n * amt, y + n * amt * 0.25, z + (z / r) * n * amt);
  }
  g.computeVertexNormals();
  return g;
}
/** Colour by height through a list of [yTop, colour] bands (last band is everything above). */
const strata = (bands, wobble = 0) => (x, y, z) => {
  const yy = y + Math.sin(x * 0.7 + z * 0.5) * wobble;
  for (const [top, c] of bands) if (yy < top) return c;
  return bands[bands.length - 1][1];
};
/** Lathe column from [r, y] pairs, lumpy, coloured in strata. */
function spire(pb, prof, seg, bands, amt, seed, m) {
  const g = lumpy(lathe(prof, seg), amt, seed, 0.8);
  pb.addFaces(g, strata(bands, 0.4), m);
}
const pole = (a, b, r, nu = 4) => tube([a, b], () => r, { nu, capStart: 0, capEnd: 0 });

// ------------------------------------------------------------------------------------------
// The Creaking Windmill (collider r 2.6, h 14): a lattice tower, a yawing head with a 16-blade
// wheel and tail vane, a stock tank at its foot
// ------------------------------------------------------------------------------------------
const MILL = { top: 11.4, hubY: 12.0, hubZ: 0.75, R: 1.85 };
function millGeo() {
  const tower = new PropBuilder(), head = new PropBuilder(), fan = new PropBuilder();
  const leg = (sx, sz, y) => { const k = y / MILL.top; return [sx * (1.75 - 1.35 * k), y, sz * (1.75 - 1.35 * k)]; };
  const C4 = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (const [sx, sz] of C4) {
    tower.add(pole(leg(sx, sz, -0.3), leg(sx, sz, MILL.top), 0.09), L.woodG);
    tower.add(plank(0.5, 0.35, 0.5), 0x8f8272, [sx * 1.75, 0.1, sz * 1.75]);
  }
  const levels = [0.4, 3.2, 6.0, 8.6, MILL.top - 0.1];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = C4[i], [bx, bz] = C4[(i + 1) % 4];
    for (const y of levels.slice(1)) tower.add(pole(leg(ax, az, y), leg(bx, bz, y), 0.05, 3), L.woodD);
    for (let k = 0; k < 3; k++) {
      const y0 = levels[k] + 0.1, y1 = levels[k + 1] - 0.1;
      tower.add(pole(leg(ax, az, y0), leg(bx, bz, y1), 0.035, 3), L.wood);
      tower.add(pole(leg(bx, bz, y0), leg(ax, az, y1), 0.035, 3), L.wood);
    }
  }
  // ladder up the front, a small platform under the head
  for (const s of [1, -1]) tower.add(pole([s * 0.22, 0, 1.78], [s * 0.22, MILL.top - 0.2, 0.42], 0.03, 3), L.woodL);
  for (let i = 1; i < 14; i++) { const k = i / 14, z = 1.78 - k * 1.36; tower.add(plank(0.44, 0.04, 0.05), L.woodL, [0, k * (MILL.top - 0.2), z]); }
  tower.add(plank(1.5, 0.1, 1.5), L.woodD, [0, MILL.top - 0.05, 0]);
  for (const [sx, sz] of C4) tower.add(plank(0.05, 0.6, 0.05), L.woodD, [sx * 0.72, MILL.top + 0.25, sz * 0.72]);
  // pump rod and the pump at the foot, a round stock tank, a trough
  tower.add(plank(0.05, MILL.top - 0.6, 0.05), L.iron, [0, (MILL.top + 0.6) / 2, 0]);
  tower.add(plank(0.4, 0.6, 0.4), L.iron, [0, 0.3, 0]);
  tower.add(pole([0, 0.45, 0], [0.9, 0.5, -0.9], 0.05, 4), L.iron);
  tower.addFaces(new THREE.CylinderGeometry(1.15, 1.15, 0.75, 14, 1, true), (x, y, z, nx, ny, nz, i) => ((i >> 1) & 1 ? 0x9aa3a8 : 0x858d94), [1.15, 0.38, -1.15]);
  tower.add(new THREE.CircleGeometry(1.13, 14).rotateX(-PI / 2), 0x5f8aa0, [1.15, 0.62, -1.15]);
  tower.add(new THREE.TorusGeometry(1.15, 0.05, 3, 14), L.iron, [1.15, 0.75, -1.15, PI / 2, 0, 0]);
  // head: gearbox, vane boom and the painted tail vane; the wheel sits on its own pivot
  head.add(plank(0.5, 0.45, 0.8), 0xb5412f, [0, 0, 0.15]);
  head.add(new THREE.CylinderGeometry(0.12, 0.12, 0.5, 6), L.iron, [0, 0, MILL.hubZ - 0.2, PI / 2, 0, 0]);
  head.add(pole([0, 0.05, -0.1], [0, 0.35, -2.6], 0.05, 4), L.iron);
  head.add(pole([0, -0.1, -0.1], [0, -0.05, -2.4], 0.04, 4), L.iron);
  head.addFaces(slab([[0, -0.55], [1.7, -0.35], [1.9, 0.65], [0, 0.75]], 0.05), (x, y) => (y > 0.25 ? 0xf2ece0 : y > -0.05 ? 0xb5412f : 0xf2ece0), M(0, 0.2, -2.35, 0, PI / 2, 0));
  // wheel: 16 canted blades between two rings, a hub
  const N = 16;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU;
    fan.add(plank(0.34, 1.05, 0.03), i % 4 === 0 ? 0xb5412f : 0xe8e2d4, M(Math.sin(a) * (MILL.R - 0.62), Math.cos(a) * (MILL.R - 0.62), 0, 0, 0, -a).multiply(M(0, 0, 0, 0, 0.5, 0)));
  }
  for (const r of [MILL.R, MILL.R - 1.1]) fan.add(new THREE.TorusGeometry(r, 0.04, 3, N), L.iron, [0, 0, 0]);
  fan.add(new THREE.CylinderGeometry(0.2, 0.26, 0.3, 8), L.iron, [0, 0, 0, PI / 2, 0, 0]);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.4; fan.add(plank(0.05, MILL.R - 0.3, 0.05), L.iron, M(Math.sin(a) * (MILL.R - 0.3) / 2, Math.cos(a) * (MILL.R - 0.3) / 2, 0, 0, 0, -a)); }
  return { tower: tower.build(), head: head.build(), fan: fan.build() };
}
let _mill = null;
function windmill() {
  _mill ||= millGeo();
  const g = new THREE.Group();
  g.add(solidMesh(_mill.tower));
  const head = new THREE.Group(); head.position.set(0, MILL.hubY, 0); g.add(head);
  head.add(solidMesh(_mill.head));
  const fan = solidMesh(_mill.fan); fan.position.z = MILL.hubZ; head.add(fan);
  let ang = 0, spin = 1.2;
  return {
    object: g,
    update(dt, t) {
      dt = Math.min(0.1, Math.max(0, dt || 0));
      const wind = 0.55 + 0.45 * Math.sin(t * 0.13) * Math.sin(t * 0.071 + 1.3) + 0.25 * Math.sin(t * 0.9);
      spin += (Math.max(0.15, wind) * 3.0 - spin) * Math.min(1, dt * 0.6);
      ang += spin * dt;
      // the creak: the wheel catches once a turn
      fan.rotation.z = -ang - Math.max(0, Math.sin(ang)) ** 8 * 0.12;
      head.rotation.y = Math.sin(t * 0.05) * 0.6 + Math.sin(t * 0.31) * 0.05;
      head.rotation.z = Math.sin(t * 2.3) * 0.006 * wind;
    },
  };
}

// ------------------------------------------------------------------------------------------
// Hangman's Arch (pillars at x = +-7, r 3, h 12): two banded hoodoo legs and a sagging span,
// the landmark's name swinging under it on a board
// ------------------------------------------------------------------------------------------
const ARCH_BANDS = [[-0.5, L.base], [1.6, L.redD], [2.4, L.cream], [4.6, L.red], [5.2, L.band], [7.6, L.redD], [8.4, L.cream], [10.5, L.red], [11.2, L.band], [99, L.redL]];
function archGeo() {
  const pb = new PropBuilder(), sb = new SignBuilder();
  for (const s of [1, -1]) {
    spire(pb, [[0.01, -2], [3.1, -2], [3.0, 1.5], [2.55, 2.4], [2.75, 4.6], [2.35, 6.2], [2.5, 7.8], [2.25, 9.6], [2.6, 11.2], [2.0, 12.6], [0.01, 12.8]], 10, ARCH_BANDS, 0.28, s * 3.1, M(s * 7, 0, 0));
  }
  // the span: a fat sagging tube between the pillar heads
  const path = [];
  for (let i = 0; i <= 10; i++) { const u = i / 10, x = -7.3 + u * 14.6; path.push([x, 11.2 + Math.sin(u * PI) * 1.9 - (Math.abs(x) < 4 ? 0 : 0), Math.sin(u * PI * 2) * 0.4]); }
  const span = lumpy(tube(path, (i, u) => 2.0 - Math.sin(u * PI) * 0.75, { nu: 9, capStart: 1, capEnd: 1 }), 0.25, 7, 0.9);
  pb.addFaces(span, strata([[10.4, L.redD], [11.0, L.cream], [12.4, L.red], [13.0, L.band], [99, L.redL]], 0.3), null);
  // talus at the feet, scrub on top
  for (let i = 0; i < 8; i++) { const s = i % 2 ? 1 : -1, a = i * 1.7; pb.add(rock(0.55 + rnd(i) * 0.4, 0, i, 0.25), i % 3 ? L.redD : L.red, [s * 7 + Math.sin(a) * 3.4, 0.2, Math.cos(a) * 3.0, 0, a, 0, 1.2, 0.7, 1.0]); }
  for (const [x, z] of [[-1.2, 0.4], [1.8, -0.3], [-3.6, 0.2]]) for (let k = 0; k < 4; k++) pb.add(new THREE.ConeGeometry(0.08, 0.7, 3), 0x7a8a46, [x + k * 0.12, 13.3 + Math.sin(((x + 7.3) / 14.6) * PI) * 0.6 + 0.2, z + (k % 2) * 0.1, (k - 1.5) * 0.25, 0, (k - 1.5) * 0.2]);
  // the swinging sign (built separately, pivot at the span's underside)
  const sign = new PropBuilder();
  for (const s of [1, -1]) sign.add(new THREE.CylinderGeometry(0.02, 0.02, 2.5, 3), 0xcdb98a, [s * 1.45, -1.25, 0]);
  sign.add(plank(3.4, 0.95, 0.1), L.woodD, [0, -2.85, 0]);
  sign.add(plank(3.5, 0.12, 0.14), 0x4a3526, [0, -2.36, 0]);
  for (const z of [0.06, -0.06]) sb.quad(3.2, 0.8, R_MAIN, M(0, -2.85, z, 0, z > 0 ? 0 : PI, 0));
  return { rock: pb.build(), sign: sign.build(), signText: sb.build() };
}
let _arch = null;
function arch() {
  _arch ||= archGeo();
  const g = new THREE.Group();
  g.add(solidMesh(_arch.rock));
  const piv = new THREE.Group(); piv.position.set(0.5, 10.55, 0); g.add(piv);
  piv.add(solidMesh(_arch.sign));
  const sm = signMesh(_arch.signText, signMaterial('lm:arch', (c) => board(c, 0, 0, 512, 128, '#5a3a26', '#f0deb0', "HANGMAN'S ARCH", RYE(54), { shadow: '#2a1a10' })));
  if (sm) piv.add(sm);
  return { object: g, update(dt, t) { piv.rotation.x = Math.sin(t * 0.9) * 0.07 + Math.sin(t * 0.37) * 0.04; piv.rotation.z = Math.sin(t * 0.61 + 1) * 0.025; } };
}

// ------------------------------------------------------------------------------------------
// The Three Sisters: hoodoos in sunbonnets (colliders (-6,2) r 3.2 h 26, (1,-4) r 3.8 h 34,
// (7,3) r 2.8 h 22)
// ------------------------------------------------------------------------------------------
function sistersGeo() {
  const pb = new PropBuilder();
  const S = [[-6, 2, 3.2, 26, 1.2], [1, -4, 3.8, 34, 2.6], [7, 3, 2.8, 22, 4.1]];
  for (const [x, z, r, h, seed] of S) {
    const waist = h - 3.2;
    const prof = [[0.01, -5], [r + 0.3, -5], [r, 0.5], [r * 0.84, h * 0.18], [r * 0.9, h * 0.3], [r * 0.7, h * 0.45], [r * 0.76, h * 0.58], [r * 0.56, h * 0.72], [r * 0.6, waist - 1.4], [r * 0.38, waist], [r * 0.45, waist + 0.6], [0.01, waist + 0.8]];
    const bands = []; let y = -1, k = 0;
    const cols = [L.base, L.redD, L.cream, L.red, L.band, L.redL, L.redD, L.cream];
    while (y < h + 2) { y += 1.4 + rnd(seed * 10 + k) * 2.6; bands.push([y, cols[k % cols.length]]); k++; }
    spire(pb, prof, 11, bands, 0.32, seed, M(x, 0, z));
    // the bonnet: a dark cap stone with a brim tipped forward
    const cap = lumpy(new THREE.IcosahedronGeometry(1, 1), 0.08, seed * 3, 2.0);
    pb.addFaces(cap, (cx, cy) => (cy < -0.25 ? 0x6a3a26 : 0x8a4a30), M(x, waist + 1.1, z, 0.18, seed, 0.1, r * 0.82, 0.75, r * 0.95));
    pb.add(new THREE.CylinderGeometry(r * 0.95, r * 1.08, 0.3, 11), 0x7a4028, M(x, waist + 0.85, z, 0.22, seed, 0.08).multiply(M(0, 0, r * 0.18)));
    // talus
    for (let i = 0; i < 6; i++) { const a = seed * 2 + i * 1.05; pb.add(rock(0.6 + rnd(i + seed) * 0.6, 0, i + seed, 0.25), i % 2 ? L.redD : L.red, [x + Math.sin(a) * (r + 0.7), 0.1, z + Math.cos(a) * (r + 0.7), 0, a, 0, 1.3, 0.6, 1.0]); }
  }
  return pb.build();
}
let _sisters = null;
function sisters() { _sisters ||= sistersGeo(); const g = new THREE.Group(); g.add(solidMesh(_sisters)); return { object: g }; }

// ------------------------------------------------------------------------------------------
// The Sunken Belle (no collider): a paddle steamer run aground in the dry river, listing, half
// buried in sand, her stacks leaning and her wheel in the dirt
// ------------------------------------------------------------------------------------------
function belleGeo() {
  const pb = new PropBuilder(), sb = new SignBuilder();
  const B = new PropBuilder();
  const outline = [[-2.6, -7.5], [2.6, -7.5], [2.7, 3.5], [1.8, 6.2], [0, 7.8], [-1.8, 6.2], [-2.7, 3.5]];
  const hullG = slab(outline, 2.4).rotateX(PI / 2); // outline y -> +z (bow forward)
  B.addFaces(hullG, (x, y, z, nx, ny) => (ny > 0.5 ? 0xb89a72 : y > 0.6 ? 0xf2ece0 : y > 0.35 ? 0xb5412f : 0x3e3a38), [0, -0.6, 0]);
  B.add(plank(5.9, 0.18, 15.6), 0xe8e0cc, [0, 0.72, -0.2]); // main deck overhang
  // cabin deck with a row of windows, the texas deck, the pilot house
  B.addFaces(new THREE.BoxGeometry(4.6, 1.9, 9.4, 1, 1, 8), (x, y, z, nx, ny, nz) => (Math.abs(ny) > 0.5 ? 0xd9cdb4 : Math.abs(y) < 0.4 && Math.abs(nx) > 0.5 ? ((Math.floor((z + 4.7) / (9.4 / 8)) & 1) ? 0x2b3842 : 0xe8e0cc) : 0xe8e0cc), [0, 1.76, -1.2]);
  B.add(plank(5.4, 0.16, 10.2), 0xf2ece0, [0, 2.78, -1.2]);
  B.addFaces(new THREE.BoxGeometry(3.4, 1.4, 4.4, 1, 1, 4), (x, y, z, nx, ny, nz) => (Math.abs(ny) > 0.5 ? 0xd9cdb4 : Math.abs(y) < 0.3 && Math.abs(nx) > 0.5 ? ((Math.floor((z + 2.2) / 1.1) & 1) ? 0x2b3842 : 0xe8e0cc) : 0xd9cdb4), [0, 3.56, -2.4]);
  B.add(plank(3.9, 0.14, 4.9), 0xf2ece0, [0, 4.33, -2.4]);
  B.addFaces(new THREE.BoxGeometry(1.8, 1.2, 1.8, 2, 1, 2), (x, y, z, nx, ny, nz) => (ny > 0.5 ? 0xb5412f : Math.abs(y) < 0.25 ? 0x2b3842 : 0xf2ece0), [0, 5.0, -1.3]);
  B.add(new THREE.ConeGeometry(1.4, 0.5, 4), 0xb5412f, [0, 5.85, -1.3, 0, PI / 4, 0]);
  // railings on the main and cabin decks
  for (const s of [1, -1]) for (const [y, w, z0, z1] of [[0.82, 2.85, -7.6, 3.4], [2.86, 2.6, -6.0, 3.6]]) {
    B.add(plank(0.06, 0.06, z1 - z0), 0xf2ece0, [s * w, y + 0.7, (z0 + z1) / 2]);
    for (let z = z0; z <= z1; z += 1.25) B.add(plank(0.06, 0.7, 0.06), 0xf2ece0, [s * w, y + 0.35, z]);
  }
  // twin stacks, leaning, with crown tops
  for (const s of [1, -1]) {
    B.add(new THREE.CylinderGeometry(0.42, 0.48, 6.2, 8, 1, true), 0x2e2622, M(s * 1.1, 6.1, 2.2, 0.12, 0, -s * 0.06));
    B.add(new THREE.CylinderGeometry(0.72, 0.44, 0.6, 8, 1, true), 0x2e2622, M(s * 1.1, 6.1, 2.2, 0.12, 0, -s * 0.06).multiply(M(0, 3.3, 0)));
    B.add(new THREE.CylinderGeometry(0.5, 0.5, 0.18, 8, 1, true), 0xe6b845, M(s * 1.1, 6.1, 2.2, 0.12, 0, -s * 0.06).multiply(M(0, 2.6, 0)));
  }
  // the stern wheel, half in the sand
  const W = new PropBuilder();
  for (const x of [-1.6, 1.6]) { W.add(new THREE.TorusGeometry(2.4, 0.1, 3, 14), 0xb5412f, [x, 0, 0, 0, PI / 2, 0]); W.add(new THREE.TorusGeometry(0.7, 0.08, 3, 8), 0xb5412f, [x, 0, 0, 0, PI / 2, 0]); }
  for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; W.add(plank(3.4, 0.6, 0.08), i % 2 ? 0x8a5c36 : 0x9a6b40, M(0, Math.cos(a) * 2.1, Math.sin(a) * 2.1, a, 0, 0)); W.add(plank(0.08, 4.6, 0.12), 0xb5412f, M(1.6, 0, 0, -a, 0, 0)); }
  W.add(new THREE.CylinderGeometry(0.22, 0.22, 3.6, 6), 0x3e3a38, [0, 0, 0, 0, 0, PI / 2]);
  B.addBuilder(W, M(0, 0.4, -9.4, 0.5, 0, 0));
  for (const s of [1, -1]) B.add(plank(0.25, 0.25, 3.2), 0x6b4630, [s * 2.2, 1.6, -8.3, -0.3, 0, 0]);
  // the name board on the cabin side
  B.add(plank(0.08, 0.9, 3.5), 0x2a3a52, [2.34, 2.1, 1.2]);
  // tilt the whole boat: listing to port, bow up, sunk to the deck line at the stern
  pb.addBuilder(B, M(0, -0.25, 0, -0.07, 0.25, 0.16));
  sb.quad(3.2, 0.8, R_MAIN, M(0, -0.25, 0, -0.07, 0.25, 0.16).multiply(M(2.39, 2.1, 1.2, 0, PI / 2, 0)));
  // sand drifted against the hull, a dead snag, an anchor in the sand
  for (const [x, z, sx, sz, sy] of [[-2.8, -3, 2.6, 5.0, 0.9], [2.4, -6.5, 2.4, 3.8, 1.2], [0, -10.6, 3.6, 2.2, 1.5], [-2.2, 4.2, 2.0, 2.6, 0.6], [3.2, 2.2, 1.6, 3.2, 0.7]]) pb.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.12, x + z, 2), 0xc9a66e, [x, 0, z, 0, x, 0, sx, sy, sz]);
  pb.add(pole([4.6, 0, 5.2], [4.9, 2.0, 5.6], 0.1, 4), 0x7a6a5a);
  pb.add(pole([4.9, 1.6, 5.6], [5.6, 2.3, 5.4], 0.06, 3), 0x7a6a5a);
  pb.add(new THREE.TorusGeometry(0.45, 0.07, 3, 8, PI), 0x3e3a38, [-4.2, 0.15, 6.2, 0, 0.6, PI]);
  pb.add(plank(0.1, 1.2, 0.1), 0x3e3a38, [-4.2, 0.6, 6.2, 0, 0.6, 0]);
  return { geo: pb.build(), sign: sb.build() };
}
let _belle = null;
function steamboat() {
  _belle ||= belleGeo();
  const g = new THREE.Group();
  g.add(solidMesh(_belle.geo));
  const sm = signMesh(_belle.sign, signMaterial('lm:belle', (c) => board(c, 0, 0, 512, 128, '#2a3a52', '#e6b845', 'THE BELLE', RYE(76), { shadow: '#0e1622' })));
  if (sm) g.add(sm);
  return { object: g };
}

// ------------------------------------------------------------------------------------------
// Old Prickly (collider r 1.3, h 9): a giant ribbed saguaro, arms up, a lost hat on one arm, an
// elf owl peeking from its woodpecker hole
// ------------------------------------------------------------------------------------------
function pricklyGeo() {
  const pb = new PropBuilder();
  const ribs = 12;
  const rib = (g, r0) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x), rr = Math.hypot(x, z); if (rr < 1e-3) continue; const k = 1 + 0.07 * Math.cos(a * ribs); p.setX(i, x * k); p.setZ(i, z * k); } g.computeVertexNormals(); return g; };
  const ribCol = (x, y, z) => ((Math.floor(((Math.atan2(z, x) + PI) / TAU) * ribs * 2 + 0.5) & 1) ? L.cactus : L.cactusD);
  const trunk = rib(lathe([[0.01, -0.5], [1.05, -0.5], [1.0, 2], [0.95, 5], [0.92, 7.6], [0.8, 8.5], [0.5, 9.1], [0.01, 9.3]], ribs * 2), 1);
  pb.addFaces(trunk, ribCol, null);
  const arm = (side, y, out, up, z, tilt) => {
    const a = side;
    const path = [[a * 0.7, y, z], [a * (0.7 + out * 0.6), y + 0.15, z], [a * (0.7 + out), y + 0.7, z + tilt], [a * (0.7 + out), y + up * 0.6, z + tilt], [a * (0.7 + out * 0.95), y + up, z + tilt]];
    const g = tube(path, (i) => [0.5, 0.48, 0.46, 0.45, 0.4][i], { nu: 10, capStart: 0, capEnd: 2 });
    pb.addFaces(g, (x, yy, zz, nx, ny, nz, i) => ((i >> 1) % 2 ? L.cactus : L.cactusD), null);
    return [a * (0.7 + out * 0.95), y + up + 0.45, z + tilt];
  };
  const tops = [arm(1, 3.4, 1.6, 3.6, 0, 0.1), arm(-1, 4.4, 1.4, 2.9, 0.2, -0.2), arm(1, 5.9, 1.0, 1.8, -0.4, -0.3), arm(-1, 2.6, 1.2, 1.7, -0.5, 0.3)];
  // blossoms
  for (const [x, y, z] of [[0, 9.3, 0], ...tops]) for (let k = 0; k < 3; k++) { const a = k * 2.1; pb.add(new THREE.ConeGeometry(0.13, 0.2, 5), k ? 0xf4efe0 : 0xf2d24a, [x + Math.sin(a) * 0.16, y + 0.03, z + Math.cos(a) * 0.16, PI, 0, 0]); }
  // the lost hat on the first arm, an elf owl in the hole, a boot at the foot
  const [hx, hy, hz] = tops[0];
  pb.add(new THREE.CylinderGeometry(0.72, 0.72, 0.06, 10), 0x7a4a2c, [hx, hy - 0.05, hz, 0.15, 0, 0.2]);
  pb.add(new THREE.CylinderGeometry(0.3, 0.4, 0.42, 8), 0x7a4a2c, [hx, hy + 0.17, hz, 0.15, 0, 0.2]);
  pb.add(new THREE.CylinderGeometry(0.41, 0.41, 0.08, 8), 0xb5412f, [hx, hy + 0.03, hz, 0.15, 0, 0.2]);
  pb.add(new THREE.CircleGeometry(0.3, 7), 0x1e1610, [0, 6.4, 0.97, -0.08, 0, 0]);
  pb.add(new THREE.IcosahedronGeometry(0.22, 0), 0x9a8468, [0, 6.42, 0.95, 0, 0, 0, 1, 0.9, 0.7]);
  for (const s of [1, -1]) { pb.add(new THREE.CircleGeometry(0.07, 6), 0xf2d24a, [s * 0.08, 6.47, 1.1]); pb.add(new THREE.CircleGeometry(0.035, 5), 0x1e1610, [s * 0.08, 6.47, 1.11]); }
  pb.add(new THREE.ConeGeometry(0.03, 0.07, 3), 0xd9a845, [0, 6.38, 1.12, PI / 2, 0, 0]);
  pb.add(plank(0.22, 0.42, 0.26), 0x5a3a24, [1.25, 0.21, 0.9, 0, 0.5, 0.15]);
  pb.add(plank(0.22, 0.14, 0.42), 0x5a3a24, [1.36, 0.07, 1.0, 0, 0.5, 0]);
  for (let i = 0; i < 5; i++) pb.add(rock(0.22 + rnd(i) * 0.2, 0, i, 0.2), 0x9a8a78, [Math.sin(i * 1.3) * 1.6, 0.06, Math.cos(i * 1.3) * 1.6, 0, i, 0, 1.2, 0.6, 1.0]);
  return pb.build();
}
let _prickly = null;
function prickly() { _prickly ||= pricklyGeo(); const g = new THREE.Group(); g.add(solidMesh(_prickly)); return { object: g }; }

// ------------------------------------------------------------------------------------------
// The Ghost Mine (collider at (0,-4) r 5, h 6): a boarded mouth in a rock knoll, rails and an
// ore cart, and something glowing faintly green between the boards
// ------------------------------------------------------------------------------------------
function mineGeo() {
  const pb = new PropBuilder(), sb = new SignBuilder();
  const knoll = lumpy(new THREE.IcosahedronGeometry(1, 2), 0.06, 3.3, 2.2);
  pb.addFaces(knoll, strata([[-0.55, 0x8a6450], [-0.3, 0xa27860], [-0.1, 0xb68e6c], [0.2, 0x9e765e], [0.5, 0x8c6a56], [99, 0x7a5c4c]], 0.05), M(0, -0.6, -4.6, 0, 0.2, 0, 5.6, 6.6, 5.0));
  for (let i = 0; i < 7; i++) { const a = -1.2 + i * 0.4; pb.add(rock(0.5 + rnd(i) * 0.5, 0, i * 2, 0.25), 0x8c6a56, [Math.sin(a) * 5.2, 0.15, -4 + Math.cos(a) * 5.2, 0, i, 0, 1.2, 0.7, 1.0]); }
  // a few tufts of scrub clinging to the knoll
  for (const [x, y, zz, s] of [[2.6, 4.6, -2.6, 0.7], [-2.9, 3.9, -2.2, 0.6], [0.8, 5.7, -4.2, 0.55], [-1.6, 5.2, -6.2, 0.6]]) pb.addFaces(new THREE.IcosahedronGeometry(1, 0), (x2, y2, z2, nx, ny) => (ny > 0.3 ? 0x8a9a50 : 0x6e7e42), [x, y, zz, 0, x, 0, s * 1.2, s * 0.8, s * 1.2]);
  // portal: posts, lintel, a dark mouth, planks nailed across
  const z = 0.25;
  pb.add(plank(3.2, 3.6, 1.2), 0x16110e, [0, 1.7, z - 0.65]);
  for (const s of [1, -1]) pb.add(plank(0.42, 4.0, 0.42), 0x5e4430, [s * 1.85, 2.0, z, 0, 0, s * 0.04]);
  pb.add(plank(4.7, 0.5, 0.5), 0x5e4430, [0, 4.1, z + 0.02]);
  pb.add(plank(5.1, 0.3, 0.6), 0x4e3828, [0, 4.5, z - 0.08]);
  const boards = [[0.6, -0.12], [1.35, 0.08], [2.3, -0.05], [3.0, 0.14]];
  boards.forEach(([y, rz], i) => pb.add(plank(3.7, 0.36, 0.08), i % 2 ? 0x8a6a48 : 0x9a7a54, [0, y, z + 0.26, 0, 0, rz]));
  pb.add(plank(3.9, 0.32, 0.08), 0x8a6a48, M(0, 1.85, z + 0.31, 0, 0, 0.72));
  // rails and sleepers out of the mouth, the ore cart at the threshold
  for (const s of [1, -1]) pb.add(plank(0.1, 0.1, 9.0), 0x5a5654, [s * 0.55, 0.1, 4.2]);
  for (let i = 0; i < 9; i++) pb.add(plank(1.6, 0.08, 0.26), 0x5e4430, [0, 0.04, 0.4 + i * 1.0, 0, (rnd(i) - 0.5) * 0.15, 0]);
  const cart = new PropBuilder();
  cart.add(lathe([[0.01, 0], [0.75, 0], [0.95, 0.8], [0.01, 0.8]], 4, PI / 4), 0x6a6460, [0, 0.3, 0, 0, 0, 0, 1, 1, 1.3]);
  cart.add(plank(1.4, 0.08, 1.9), 0x3e3a38, [0, 1.12, 0]);
  for (let i = 0; i < 5; i++) cart.add(rock(0.24, 0, i, 0.2), i === 2 ? 0xe6b845 : 0x7d6c60, [-0.4 + i * 0.2, 1.15, (i % 2 - 0.5) * 0.5]);
  for (const [x, zz] of [[0.55, 0.6], [-0.55, 0.6], [0.55, -0.6], [-0.55, -0.6]]) cart.add(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 8), 0x3e3a38, [x, 0.22, zz, 0, 0, PI / 2]);
  pb.addBuilder(cart, M(0, 0, 2.6, 0, 0.05, 0));
  // lantern post, pickaxe, the signs' boards
  pb.add(plank(0.14, 2.4, 0.14), 0x5e4430, [2.8, 1.2, 1.6]);
  pb.add(plank(0.5, 0.08, 0.08), 0x3e3a38, [2.6, 2.3, 1.6]);
  pb.add(plank(0.22, 0.3, 0.22), 0x8fe0a0, [2.42, 2.05, 1.6]);
  pb.add(plank(0.05, 1.2, 0.05), 0x8a6a48, [-2.6, 0.55, 1.0, 0.3, 0, -0.3]);
  pb.add(new THREE.TorusGeometry(0.32, 0.05, 3, 6, PI * 0.8), 0x5a5654, [-2.42, 1.1, 1.2, 0.3, 0, -0.3]);
  pb.add(plank(3.0, 0.75, 0.1), 0x3a2a1e, [0, 4.1, z + 0.3]);
  pb.add(plank(1.5, 1.0, 0.08), 0xd8c592, [-2.75, 1.6, 0.95, 0, 0.35, 0.05]);
  pb.add(plank(0.12, 1.4, 0.12), 0x5e4430, [-2.75, 0.7, 0.9]);
  sb.quad(2.8, 0.7, R_MAIN, M(0, 4.1, z + 0.36));
  sb.quad(1.4, 0.7, R_SUB1, M(-2.75, 1.6, 0.95, 0, 0.35, 0.05).multiply(M(0, 0, 0.05)));
  return { geo: pb.build(), sign: sb.build() };
}
let _mine = null, _ghostGeo = null;
function mine() {
  _mine ||= mineGeo();
  const g = new THREE.Group();
  g.add(solidMesh(_mine.geo));
  const sm = signMesh(_mine.sign, signMaterial('lm:mine', (c) => {
    board(c, 0, 0, 512, 128, '#3a2a1e', '#d8f0c8', 'GHOST MINE', RYE(74), { shadow: '#0e0a06' });
    board(c, 0, 128, 256, 128, '#d8c592', '#7a1e14', 'KEEP OUT', RYE(42), { planks: 2 });
    c.fillStyle = '#f4f4ee'; c.beginPath(); c.arc(226, 160, 16, PI, 0); c.lineTo(242, 186); c.lineTo(234, 180); c.lineTo(226, 186); c.lineTo(218, 180); c.lineTo(210, 186); c.closePath(); c.fill();
    c.fillStyle = '#1e1610'; c.fillRect(219, 156, 4, 6); c.fillRect(229, 156, 4, 6);
  }));
  if (sm) g.add(sm);
  // the ghost light behind the boards
  _ghostGeo ||= new THREE.PlaneGeometry(2.9, 3.2);
  const gm = new THREE.MeshBasicMaterial({ color: 0x6fe39a, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending });
  const glow = new THREE.Mesh(_ghostGeo, gm);
  glow.position.set(0, 1.75, 0.3);
  g.add(glow);
  return {
    object: g,
    update(dt, t) {
      const f = 0.3 + 0.18 * Math.sin(t * 1.7) + 0.12 * Math.sin(t * 4.3 + 1) + 0.2 * Math.max(0, Math.sin(t * 0.23)) ** 6;
      gm.opacity = Math.max(0.05, f);
    },
  };
}

// ------------------------------------------------------------------------------------------
// The Hollow Giant (collider r 3, h 16): a vast dead tree, roots like buttresses, a broken crown,
// and someone's front door in the hollow
// ------------------------------------------------------------------------------------------
function hollowGeo() {
  const pb = new PropBuilder();
  const prof = [[0.01, -1], [3.3, -1], [3.1, 0.6], [2.6, 2.2], [2.4, 5], [2.25, 8], [2.0, 11], [1.85, 13.4], [1.7, 14.6], [1.45, 15.2]];
  const trunk = lumpy(lathe(prof, 12), 0.16, 5.5, 1.2);
  const tp = trunk.attributes.position; // jag the broken top
  for (let i = 0; i < tp.count; i++) if (tp.getY(i) > 15) tp.setY(i, tp.getY(i) + (rnd(Math.round(Math.atan2(tp.getZ(i), tp.getX(i)) * 3)) - 0.3) * 1.6);
  trunk.computeVertexNormals();
  pb.addFaces(trunk, (x, y, z, nx, ny, nz) => (ny > 0.6 ? 0x3a2e26 : (Math.floor(((Math.atan2(z, x) + PI) / TAU) * 24) & 1) ? L.bark : L.barkD), null);
  pb.add(new THREE.CircleGeometry(1.3, 9).rotateX(-PI / 2), 0x2a201a, [0, 14.9, 0]); // hollow inside the broken top
  // root buttresses
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + 0.55;
    const g = tube([[Math.sin(a) * 2.2, 2.0, Math.cos(a) * 2.2], [Math.sin(a) * 3.2, 0.8, Math.cos(a) * 3.2], [Math.sin(a) * 3.9, -0.1, Math.cos(a) * 3.9]], (k) => [0.8, 0.55, 0.3][k], { nu: 6, capStart: 0, capEnd: 1 });
    pb.addFaces(g, (x, y, z, nx, ny, nz, k) => ((k >> 1) & 1 ? L.bark : L.barkD), null);
  }
  // bare branches
  const br = (pts, r0) => pb.addFaces(tube(pts, (k, u) => r0 * (1 - u * 0.75), { nu: 6, capStart: 0, capEnd: 1 }), (x, y, z, nx, ny, nz, k) => ((k >> 1) & 1 ? L.barkL : L.bark), null);
  br([[1.4, 11.5, 0], [3.0, 12.6, 0.3], [4.6, 14.6, 0.2], [5.2, 16.4, -0.2]], 0.75);
  br([[-1.3, 12.2, 0.4], [-2.8, 13.0, 0.9], [-4.2, 14.4, 1.0], [-4.6, 15.8, 1.4]], 0.65);
  br([[0.3, 13.6, -1.2], [0.6, 15.2, -2.6], [0.2, 17.0, -3.4]], 0.5);
  br([[3.0, 12.6, 0.3], [3.8, 12.8, 1.6], [4.4, 13.6, 2.4]], 0.25);
  br([[-2.8, 13.0, 0.9], [-3.4, 12.6, -0.6], [-4.4, 12.9, -1.4]], 0.22);
  // the old giant still puts out a few stubborn clumps of leaves at its branch tips
  const leaf = (x, y, z, s, seed) => pb.addFaces(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.12, seed, 2.5), (cx, cy, cz, nx, ny) => (ny > 0.45 ? 0x9aa65a : ny > -0.2 ? 0x7f8f48 : 0x62703a), [x, y, z, 0, seed, 0, s * 1.25, s * 0.8, s * 1.15]);
  leaf(5.2, 16.7, -0.2, 1.7, 1); leaf(-4.6, 16.1, 1.4, 1.5, 2); leaf(0.2, 17.3, -3.4, 1.3, 3); leaf(4.5, 13.9, 2.5, 1.0, 4); leaf(-4.5, 13.2, -1.5, 0.95, 5);
  // the hollow: a dark arch with a bark lip, a little round door, a window, a lantern, a step
  const arch = []; for (let i = 0; i <= 8; i++) { const a = (i / 8) * PI; arch.push([Math.cos(a) * 1.15, 1.6 + Math.sin(a) * 1.1]); } arch.push([-1.15, 0], [1.15, 0]);
  pb.add(slab(arch, 0.1), 0x1e1612, [0, 0.0, 2.62]);
  pb.add(new THREE.TorusGeometry(1.3, 0.22, 4, 10, PI), L.barkL, [0, 1.6, 2.6, 0, 0, 0, 1, 0.95, 1]);
  pb.add(new THREE.CylinderGeometry(0.62, 0.62, 0.1, 10), 0x7a4a2c, [0, 1.2, 2.72, PI / 2, 0, 0]);
  pb.add(new THREE.CylinderGeometry(0.66, 0.66, 0.06, 10), 0x5a3a24, [0, 1.2, 2.69, PI / 2, 0, 0]);
  pb.add(plank(0.1, 0.1, 0.1), 0xd9a845, [0.38, 1.15, 2.8]);
  pb.add(new THREE.CylinderGeometry(0.27, 0.27, 0.06, 8), 0xffd27a, [-1.6, 4.2, 2.1, PI / 2, 0.68, 0]);
  pb.add(new THREE.TorusGeometry(0.3, 0.05, 3, 8), 0x5a3a24, [-1.6, 4.2, 2.12, 0, -0.68, 0]);
  pb.add(plank(1.4, 0.2, 0.7), 0x9a7650, [0, 0.1, 3.1]);
  pb.add(plank(0.06, 0.5, 0.06), 0x3e3a38, [1.0, 2.55, 2.85]);
  pb.add(plank(0.22, 0.3, 0.22), 0xffd27a, [1.0, 2.2, 2.95]);
  // a rope swing from the long branch
  for (const s of [1, -1]) pb.add(new THREE.CylinderGeometry(0.02, 0.02, 9.4, 3), 0xcdb98a, [3.8 + s * 0.4, 8.6, 0.3]);
  pb.add(plank(1.0, 0.08, 0.3), 0x9a7650, [3.8, 3.9, 0.3]);
  return pb.build();
}
let _hollow = null;
function hollow() { _hollow ||= hollowGeo(); const g = new THREE.Group(); g.add(solidMesh(_hollow)); return { object: g }; }

// ------------------------------------------------------------------------------------------
// Buzzard Lookout (collider r 2.4, h 12): a timber watchtower with a hip roof, two buzzards on
// the ridge, a bell and a spyglass
// ------------------------------------------------------------------------------------------
function buzzard(pb, x, y, z, ry) {
  const b = new PropBuilder();
  b.add(new THREE.IcosahedronGeometry(0.32, 0), 0x3a2e2a, [0, 0.3, 0, 0, 0, 0, 0.85, 1.0, 1.25]);
  b.add(slab([[0, 0], [0.18, -0.5], [-0.18, -0.5]], 0.08), 0x2e2420, [0, 0.36, -0.3, -1.1, 0, 0]);
  b.add(new THREE.TorusGeometry(0.15, 0.07, 3, 7), 0xe0d6c4, [0, 0.58, 0.18, -1.2, 0, 0]);
  b.add(new THREE.IcosahedronGeometry(0.13, 0), 0xd98a7a, [0, 0.72, 0.3]);
  b.add(new THREE.ConeGeometry(0.05, 0.16, 4), 0xe6d8a0, [0, 0.69, 0.45, PI / 2, 0, 0]);
  for (const s of [1, -1]) b.add(new THREE.IcosahedronGeometry(0.035, 0), 0x1a1210, [s * 0.08, 0.76, 0.38]);
  for (const s of [1, -1]) b.add(plank(0.05, 0.2, 0.05), 0xc9a84a, [s * 0.1, 0.06, 0.05]);
  pb.addBuilder(b, M(x, y, z, 0, ry, 0));
}
function lookoutGeo() {
  const pb = new PropBuilder();
  const deck = 8.8, C4 = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const leg = (sx, sz, y) => { const k = y / deck; return [sx * (1.6 - 0.3 * k), y, sz * (1.6 - 0.3 * k)]; };
  for (const [sx, sz] of C4) { pb.add(pole(leg(sx, sz, -0.3), leg(sx, sz, deck + 2.6), 0.13, 5), L.woodD); pb.add(plank(0.5, 0.3, 0.5), 0x8f8272, [sx * 1.6, 0.1, sz * 1.6]); }
  const lv = [0.5, 3.3, 6.1, deck - 0.2];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = C4[i], [bx, bz] = C4[(i + 1) % 4];
    for (const y of lv.slice(1)) pb.add(pole(leg(ax, az, y), leg(bx, bz, y), 0.06, 3), L.wood);
    for (let k = 0; k < 3; k++) { pb.add(pole(leg(ax, az, lv[k]), leg(bx, bz, lv[k + 1]), 0.045, 3), L.woodL); pb.add(pole(leg(bx, bz, lv[k]), leg(ax, az, lv[k + 1]), 0.045, 3), L.woodL); }
  }
  // ladder up the front through a hatch
  for (const s of [1, -1]) pb.add(pole([s * 0.24, 0, 2.05], [s * 0.24, deck + 0.9, 1.25], 0.035, 3), L.woodL);
  for (let i = 1; i < 15; i++) { const k = i / 15; pb.add(plank(0.48, 0.05, 0.05), L.woodL, [0, k * (deck + 0.6), 2.05 - k * 0.78]); }
  // platform, railing with a canvas wind screen, the hip roof
  pb.add(plank(3.6, 0.2, 3.6), L.wood, [0, deck, 0]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU, cx = Math.sin(a) * 1.7, cz = Math.cos(a) * 1.7;
    pb.add(plank(3.5, 0.1, 0.1), L.woodD, M(cx, deck + 1.0, cz, 0, a, 0));
    pb.addFaces(new THREE.BoxGeometry(3.4, 0.6, 0.05, 6, 1, 1), (x) => ((Math.floor((x + 1.7) / (3.4 / 6)) & 1) ? 0xe2d3aa : 0xb5412f), M(cx * 1.0, deck + 0.5, cz * 1.0, 0, a, 0));
  }
  pb.addFaces(new THREE.ConeGeometry(2.75, 1.5, 4, 1, true), (x, y, z, nx, ny, nz, i) => (i % 2 ? 0x6b4034 : 0x5e382e), [0, deck + 3.3, 0, 0, PI / 4, 0]);
  pb.add(new THREE.ConeGeometry(2.74, 0.02, 4), 0x3e2a22, [0, deck + 2.56, 0, PI, PI / 4, 0]);
  pb.add(plank(0.06, 1.2, 0.06), L.woodD, [0, deck + 4.4, 0]);
  pb.add(slab([[0, -0.2], [0.7, 0], [0, 0.2]], 0.02), 0xe0582f, [0.03, deck + 4.8, 0]);
  // bell and spyglass, two buzzards keeping watch on the roof and the rail
  pb.add(lathe([[0.01, 0], [0.18, 0.02], [0.2, 0.2], [0.13, 0.38], [0.01, 0.42]], 7), 0xd9a845, [1.1, deck + 1.7, 1.1]);
  pb.add(plank(0.06, 0.6, 0.06), L.woodD, [1.1, deck + 2.3, 1.1]);
  pb.add(new THREE.CylinderGeometry(0.06, 0.04, 0.8, 6), 0x9a7650, [-0.9, deck + 1.35, 1.6, 1.2, 0, 0.4]);
  buzzard(pb, 0.75, deck + 3.2, 0.75, 0.8);
  buzzard(pb, -1.65, deck + 1.05, -1.65, -2.4);
  return pb.build();
}
let _lookout = null;
function lookout() { _lookout ||= lookoutGeo(); const g = new THREE.Group(); g.add(solidMesh(_lookout)); return { object: g }; }

const LANDMARK_BUILD = { windmill, arch, sisters, steamboat, prickly, mine, hollow, lookout };
export const LANDMARK_IDS = Object.keys(LANDMARK_BUILD);
export function buildLandmark(p) {
  const fn = LANDMARK_BUILD[p.v];
  if (!fn) return null;
  const r = fn(p);
  r.object.name = `landmark:${p.v}`;
  return r;
}
