// Scatter props: the trees, rocks, cacti, scrub and bones strewn across the valley by the
// thousand. scenery.js draws each type:variant as one InstancedMesh (shadow-casting), so these are
// built cheap - 60 to 260 triangles each, one merged vertex-coloured geometry, origin at the
// ground, +y up - but still in the carved-toy family: chunky faceted masses, two-tone painted
// facets, a little wonk.
//
// rock, bush and scrub are multiplied by a per-instance ground tint in scenery.js (TINTED), so
// their vertex colours stay near-neutral light greys: the tint decides the hue, the greys only
// carve light into the form. Everything else carries its own colour.
//
// Colliders (world.js _prop) these must agree with, in model units before the instance scale:
// pine r 0.5 h 9 (x1.15), oak r 0.6 h 8 (x1.2), cactus r 0.45 h 4, deadtree r 0.4 h 5,
// stump r 0.5 h 0.7, rock ~r 0.8-0.9 h ~1.1-1.2 (blocks sight when big). bush, scrub, bones,
// reeds have none. Every prop is sunk 0.08 m into the ground by scenery.js.
import * as THREE from 'three';
import { TAU, tube, shade } from './kit.js';
import { PropBuilder, rnd, rock, blade } from './propkit.js';
import { farProp } from './lod.js';

export const PROP_TYPES = ['pine', 'oak', 'cactus', 'rock', 'bush', 'scrub', 'deadtree', 'stump', 'bones', 'reeds'];

const PI = Math.PI;
const lathe = (pts, seg) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r), y)), seg);
/** Which of `n` equal sectors around +y a point falls in (lathe facets: phi = atan2(x, z)). */
const sector = (x, z, n) => Math.min(n - 1, Math.floor(((Math.atan2(x, z) + PI) / TAU) * n));
/** Tube faces by index: stripes around the tube (ribs, bark plates); the end fans get `cap`. */
const stripes = (nu, rings, a, b, cap = a) => (cx, cy, cz, nx, ny, nz, t) => (t >= (rings - 1) * nu * 2 ? cap : ((t >> 1) % nu) & 1 ? b : a);
/** Lit-from-above painting for round masses: top, side, underside. */
const byNormal = (top, side, under, lo = -0.25, hi = 0.5) => (cx, cy, cz, nx, ny) => (ny > hi ? top : ny > lo ? side : under);
/** Position-based (seam-safe) wobble for cylinders and lathes. */
function wobble(g, amt, seed) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 2.1 + seed) * Math.cos(z * 1.7 + seed * 1.3) + 0.5 * Math.sin((x + z) * 3.3 + y * 2.0 + seed * 2.1);
    p.setXYZ(i, x * (1 + n * amt), y + n * amt * 0.3, z * (1 + n * amt));
  }
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------------------------------
// pine: stacked scalloped skirts on a flared trunk; each tier twisted so the scallops never line
// up. v0 tall, v1 short and broad, v2 wind-swept (tiers drift downwind).
// ------------------------------------------------------------------------------------------
const PINE_G = [0x2b5234, 0x305d39, 0x36673f, 0x3d7145, 0x457b4b];
function skirt(r, h, zig, under, seg = 8) {
  const g = lathe([[0.05, under], [r, 0], [0.03, h]], seg);
  const p = g.attributes.position;
  for (let i = 0; i <= seg; i++) { const k = i * 3 + 1; p.setY(k, p.getY(k) + (i % 2 ? -zig : zig)); }
  g.computeVertexNormals();
  return g;
}
const PINES = [
  { H: 8.6, n: 5, r0: 2.05, y0: 1.85, drift: [0, 0], lean: [0.03, 0.02] },
  { H: 6.9, n: 4, r0: 2.35, y0: 1.35, drift: [0, 0], lean: [-0.02, 0.03] },
  { H: 8.0, n: 5, r0: 1.8, y0: 2.05, drift: [0.15, 0.05], lean: [0.07, 0.02] },
];
function pine(pb, v) {
  const P = PINES[v], t = new PropBuilder();
  t.addFaces(lathe([[0.46, -0.2], [0.3, 0.3], [0.21, 1.4], [0.12, P.H * 0.55]], 6), (x, y, z) => (sector(x, z, 6) & 1 ? 0x6b4a34 : 0x5a3d2b), null);
  const step = ((P.H - P.y0) * 0.8) / P.n;
  for (let k = 0; k < P.n; k++) {
    const r = P.r0 * (1 - (0.68 * k) / (P.n - 1));
    const yb = P.y0 + k * step;
    const h = k === P.n - 1 ? P.H - yb : step * 2.1;
    const g0 = PINE_G[Math.min(4, k + 5 - P.n)], g1 = shade(g0, 1.17), gu = shade(g0, 0.6);
    t.addFaces(skirt(r, h, 0.14 + 0.08 * r, 0.32 + 0.1 * r), (x, y, z, nx, ny) => (ny < 0 ? gu : sector(x, z, 8) & 1 ? g1 : g0), [P.drift[0] * k, yb, P.drift[1] * k, 0, k * 0.55 + v, 0]);
  }
  t.add(new THREE.ConeGeometry(0.1, 0.8, 4), shade(PINE_G[4], 1.2), [P.drift[0] * (P.n - 1), P.H + 0.3, P.drift[1] * (P.n - 1)]);
  pb.addBuilder(t, [0, 0, 0, P.lean[1], 0, -P.lean[0]]);
}

// ------------------------------------------------------------------------------------------
// oak: a forked trunk holding four faceted leaf clouds (dodecahedra read as carved puffs).
// v0 round, v1 spreading and leaning, v2 tall and young.
// ------------------------------------------------------------------------------------------
const OAKS = [
  { trunk: [[0, -0.2, 0], [0.06, 1.3, 0.04], [0, 2.5, 0]], r: [0.44, 0.33, 0.27], limbs: [[1.3, 3.6, 0.4], [-1.2, 3.7, -0.3]],
    blobs: [[0, 4.35, 0, 2.0], [1.5, 3.75, 0.5, 1.4], [-1.4, 3.85, -0.4, 1.5], [0.2, 5.35, -0.45, 1.35]] },
  { trunk: [[0, -0.2, 0], [0.35, 1.2, 0.1], [0.8, 2.2, 0.25]], r: [0.46, 0.34, 0.28], limbs: [[2.4, 3.2, 0.6], [-0.9, 3.2, -0.2]],
    blobs: [[0.9, 3.75, 0.25, 1.75], [2.7, 3.3, 0.7, 1.3], [-1.0, 3.45, -0.3, 1.45], [1.3, 4.75, -0.55, 1.25]] },
  { trunk: [[0, -0.2, 0], [-0.05, 1.6, 0.03], [0.05, 3.0, 0]], r: [0.4, 0.3, 0.24], limbs: [[0.8, 3.9, 0.5], [-0.7, 4.6, -0.3]],
    blobs: [[0, 4.4, 0, 1.6], [0.15, 5.9, 0.1, 1.4], [0.95, 3.8, 0.65, 1.15], [-0.85, 5.0, -0.45, 1.2]] },
];
const BARK = [0x6a5242, 0x584334];
function oak(pb, v) {
  const O = OAKS[v];
  pb.addFaces(lathe([[0.66, -0.1], [0.38, 0.5]], 6), (x, y, z) => BARK[sector(x, z, 6) & 1], null);
  pb.addFaces(tube(O.trunk, (i) => O.r[i], { nu: 6, capStart: 0, capEnd: 0 }), stripes(6, 3, BARK[0], BARK[1]), null);
  const top = O.trunk[2];
  for (const l of O.limbs) pb.addFaces(tube([[top[0], top[1] - 0.3, top[2]], l], (i) => (i ? 0.12 : 0.22), { nu: 5, capStart: 0, capEnd: 0 }), stripes(5, 2, BARK[0], BARK[1]), null);
  const leaf = byNormal(0x8fb052, 0x73963f, 0x4e6c2e, -0.3, 0.45);
  O.blobs.forEach(([x, y, z, r], i) => pb.addFaces(new THREE.DodecahedronGeometry(r, 0), leaf, [x, y, z, rnd(i + v * 7) * 0.8, rnd(i * 3 + v) * TAU, 0, 1, 0.84, 1]));
}

// ------------------------------------------------------------------------------------------
// cactus: a ribbed saguaro with elbowed arms. v0 two arms, v1 one arm, a bud and a crown of
// blossoms, v2 a three-armed candelabra.
// ------------------------------------------------------------------------------------------
const CAC = { dark: 0x4a8650, light: 0x5f9c5e, top: 0x76b26a };
const CACTI = [
  { h: 3.0, arms: [[PI / 2, 1.3, 0.75, 1.1, 0.2], [-PI / 2, 1.8, 0.68, 0.75, 0.18]] },
  { h: 2.6, arms: [[PI * 0.42, 1.15, 0.7, 0.9, 0.2]], bud: true },
  { h: 3.5, arms: [[PI / 2, 1.35, 0.78, 1.3, 0.21], [-PI / 2, 1.6, 0.72, 1.1, 0.2], [PI * 0.97, 2.15, 0.62, 0.8, 0.17]] },
];
function cactus(pb, v) {
  const C = CACTI[v], h = C.h;
  pb.addFaces(lathe([[0.36, -0.1], [0.33, h * 0.55], [0.29, h - 0.28], [0.17, h - 0.06], [0.02, h]], 8), (x, y, z, nx, ny) => (ny > 0.5 ? CAC.top : sector(x, z, 8) & 1 ? CAC.light : CAC.dark), null);
  for (const [a, y, out, len, r] of C.arms) {
    const dx = Math.sin(a), dz = Math.cos(a);
    const P = [[dx * 0.1, y, dz * 0.1], [dx * (out - 0.14), y + 0.02, dz * (out - 0.14)], [dx * out, y + 0.26, dz * out], [dx * out, y + len, dz * out]];
    pb.addFaces(tube(P, (i) => [r, r, r * 0.96, r * 0.9][i], { nu: 6, capStart: 0, capEnd: 1 }), stripes(6, 5, CAC.dark, CAC.light, CAC.top), null);
  }
  if (C.bud) {
    pb.addFaces(new THREE.IcosahedronGeometry(0.17, 0), byNormal(CAC.top, CAC.light, CAC.dark), [-0.3, 1.9, 0.12, 0, 0, 0, 1, 1.25, 1]);
    for (let i = 0; i < 3; i++) { const a = i * 2.1 + 0.4; pb.addFaces(new THREE.CylinderGeometry(0.1, 0.05, 0.08, 5), (cx, cy, cz, nx, ny) => (ny > 0.5 ? 0xf2cf4a : 0xf6f1e6), [Math.sin(a) * 0.13, h - 0.02, Math.cos(a) * 0.13, Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5]); }
  }
}

// ------------------------------------------------------------------------------------------
// rock (tinted): v0 a rounded boulder and a pebble, v1 a strata-banded table rock with a boulder
// leaning on it, v2 a boulder split clean in two.
// ------------------------------------------------------------------------------------------
const stone = (cx, cy, cz, nx, ny) => (ny > 0.6 ? 0xffffff : ny < -0.3 ? 0xb2aca6 : ny > 0.15 ? 0xeae6e1 : 0xd5cfc8);
function rockProp(pb, v) {
  if (v === 0) {
    pb.addFaces(rock(1, 1, 1.3, 0.2), stone, [0, 0.42, 0, 0, 0.4, 0, 0.95, 0.72, 0.88]);
    pb.addFaces(rock(0.3, 0, 2, 0.2), stone, [0.95, 0.12, 0.5]);
  } else if (v === 1) {
    const slab = wobble(new THREE.CylinderGeometry(0.82, 0.98, 0.95, 7, 2), 0.07, 3.1);
    pb.addFaces(slab, (cx, cy, cz, nx, ny) => (ny > 0.6 ? 0xffffff : cy > 0.12 ? 0xe4dfd9 : cy > -0.2 ? 0xcfc8c0 : 0xe0dad3), [0, 0.42, 0, 0, 0.3, 0]);
    pb.addFaces(rock(0.48, 1, 4, 0.18), stone, [0.62, 0.28, 0.44, 0.3, 0, 0, 1, 0.85, 1]);
    pb.addFaces(rock(0.24, 0, 5, 0.2), stone, [-0.2, 0.96, -0.1]);
  } else {
    pb.addFaces(rock(0.9, 1, 6.2, 0.16), stone, [-0.44, 0.46, 0, 0, 0, 0.1, 0.56, 0.84, 0.98]);
    pb.addFaces(rock(0.9, 1, 7.7, 0.16), stone, [0.46, 0.43, 0.04, 0, 0.3, -0.13, 0.54, 0.8, 0.92]);
  }
}

// ------------------------------------------------------------------------------------------
// bush (tinted): faceted leaf puffs painted light on top, dark beneath. v0 round, v1 low and
// spreading, v2 an upright juniper.
// ------------------------------------------------------------------------------------------
const leafGrey = byNormal(0xffffff, 0xdedede, 0xa6a6a6, -0.2, 0.45);
function bush(pb, v) {
  const B = [
    [[0, 0.58, 0, 0.72, 1.15, 0.85], [0.66, 0.42, 0.28, 0.5, 1, 0.9], [-0.52, 0.45, -0.32, 0.55, 1, 0.9]],
    [[0, 0.38, 0, 0.7, 1.3, 0.62], [0.95, 0.3, 0.35, 0.55, 1.2, 0.62], [-0.9, 0.32, -0.25, 0.6, 1.2, 0.62], [0.15, 0.36, -0.85, 0.5, 1.2, 0.65]],
    [[0.35, 0.3, 0.3, 0.42, 1, 0.85]],
  ][v];
  B.forEach(([x, y, z, r, sxz, sy], i) => pb.addFaces(new THREE.DodecahedronGeometry(r, 0), leafGrey, [x, y, z, rnd(i + v * 5) * 0.6, rnd(i * 2 + v) * TAU, 0, sxz, sy, sxz]));
  if (v === 2) pb.addFaces(rock(0.62, 1, 3.3, 0.16), leafGrey, [0, 0.95, 0, 0, 0, 0, 0.95, 1.5, 0.95]);
}

// ------------------------------------------------------------------------------------------
// scrub (tinted): v0 a tuft of dry grass, v1 a sagebrush on woody stems, v2 a tumbleweed.
// ------------------------------------------------------------------------------------------
function scrub(pb, v) {
  if (v === 0) {
    for (let i = 0; i < 26; i++) {
      const a = i * 2.39996 + 0.3, r = 0.05 + (i % 5) * 0.05, h = 0.45 + rnd(i) * 0.4 - (i % 5) * 0.04;
      pb.add(blade(0.045, h, 3), (x, y) => (y < 0.06 ? 0x9c9c9c : 0xffffff), [Math.sin(a) * r, 0.04, Math.cos(a) * r, Math.cos(a) * (0.25 + (i % 5) * 0.12), 0, -Math.sin(a) * (0.25 + (i % 5) * 0.12)]);
    }
  } else if (v === 1) {
    for (let i = 0; i < 20; i++) {
      const a = i * 2.39996, tilt = 0.22 + (i % 4) * 0.34, h = 0.8 - (i % 4) * 0.07;
      pb.add(blade(0.085, h, 3), (x, y) => (y < 0.08 ? 0x8e8e8e : 0xf4f4f4), [Math.sin(a) * 0.05, 0.06, Math.cos(a) * 0.05, Math.cos(a) * tilt, a, -Math.sin(a) * tilt]);
    }
    pb.add(new THREE.CylinderGeometry(0.018, 0.03, 1.5, 3, 1, true), 0xa0a0a0, [0.02, 0.8, 0, 0, 0, -0.06]);
    for (let i = 0; i < 4; i++) pb.addFaces(new THREE.IcosahedronGeometry(0.09 - i * 0.012, 0), byNormal(0xffffff, 0xf0f0f0, 0xd0d0d0), [0.06 + Math.sin(i * 2.2) * 0.07, 1.25 + i * 0.13, Math.cos(i * 2.2) * 0.07, 0, i, 0, 1, 1.3, 1]);
  } else {
    const twig = (cx, cy, cz, nx, ny, nz, t) => (t & 2 ? 0xf2f2f2 : 0xc4c4c4);
    const R = [[0.44, 0, 0, 0, 0.3, 0, 0], [0.42, 0.03, 0.02, 0.02, 0.2, 1.2, 1.3], [0.4, -0.04, 0.03, -0.03, 1.4, 0.4, 0.2], [0.3, 0.1, -0.06, 0.08, 0.9, 0.9, 0], [0.26, -0.12, 0.08, -0.04, 2.1, 0.3, 1.0]];
    R.forEach(([r, x, y, z, rx, ry, rz], i) => pb.addFaces(new THREE.TorusGeometry(r, 0.032, 3, 7), twig, [x, 0.44 + y, z, rx, ry, rz, 1, 0.88, 1]));
  }
}

// ------------------------------------------------------------------------------------------
// deadtree: sun-bleached snags. v0 forked, v1 a leaning tree with one long gallows limb,
// v2 a broken-topped snag with an old stick nest in the fork.
// ------------------------------------------------------------------------------------------
const DEAD = [0x9c9084, 0x857868, 0x6e6255];
function limb(pb, pts, r0, r1, nu = 4) {
  pb.addFaces(tube(pts, (i, u) => r0 + (r1 - r0) * u, { nu, capStart: 0, capEnd: 1 }), stripes(nu, pts.length + 1, DEAD[0], DEAD[1], DEAD[0]), null);
}
function deadtree(pb, v) {
  pb.addFaces(lathe([[0.55, -0.1], [0.3, 0.45]], 6), (x, y, z) => DEAD[1 + (sector(x, z, 6) & 1)], null);
  if (v === 0) {
    limb(pb, [[0, -0.1, 0], [0.06, 1.2, 0], [-0.1, 2.4, 0.05], [0.05, 3.4, 0]], 0.36, 0.16, 6);
    limb(pb, [[-0.08, 2.2, 0.04], [0.7, 2.9, 0.2], [1.25, 3.9, 0.15]], 0.16, 0.06);
    limb(pb, [[-0.05, 2.7, 0.03], [-0.8, 3.3, -0.3], [-1.1, 4.3, -0.5]], 0.15, 0.05);
    limb(pb, [[0.05, 3.3, 0], [0.25, 4.1, 0.4], [0.1, 4.7, 0.6]], 0.09, 0.03);
    limb(pb, [[0.7, 2.9, 0.2], [1.25, 2.95, 0.7]], 0.05, 0.02, 3);
    limb(pb, [[-0.8, 3.3, -0.3], [-1.45, 3.45, -0.1]], 0.05, 0.02, 3);
  } else if (v === 1) {
    limb(pb, [[0, -0.1, 0], [0.25, 1.3, 0.05], [0.55, 2.5, 0.1], [0.7, 3.5, 0.05]], 0.36, 0.15, 6);
    limb(pb, [[0.45, 2.3, 0.08], [1.4, 2.65, 0.1], [2.5, 2.75, 0.2], [3.1, 3.0, 0.25]], 0.17, 0.05);
    limb(pb, [[0.62, 3.1, 0.07], [0.2, 3.8, -0.3], [-0.2, 4.5, -0.4]], 0.1, 0.03);
    limb(pb, [[1.6, 2.68, 0.1], [1.9, 3.2, -0.25]], 0.05, 0.02, 3);
    limb(pb, [[0.7, 3.5, 0.05], [1.1, 4.2, 0.3]], 0.08, 0.025, 3);
  } else {
    limb(pb, [[0, -0.1, 0], [-0.05, 1.3, 0.05], [0.05, 2.6, 0]], 0.36, 0.25, 6);
    for (let i = 0; i < 4; i++) { const a = i * 1.6 + 0.3; pb.add(new THREE.ConeGeometry(0.11, 0.55 + rnd(i) * 0.4, 3), DEAD[1], [Math.sin(a) * 0.15, 2.75 + rnd(i) * 0.15, Math.cos(a) * 0.15, Math.cos(a) * 0.25, 0, -Math.sin(a) * 0.25]); }
    limb(pb, [[0.05, 1.8, 0], [0.8, 2.35, 0.25], [1.2, 3.2, 0.3]], 0.13, 0.05);
    limb(pb, [[-0.05, 2.1, 0], [-0.75, 2.7, -0.2], [-1.0, 3.5, -0.1]], 0.12, 0.05);
    pb.addFaces(new THREE.TorusGeometry(0.36, 0.14, 4, 8), (cx, cy, cz, nx, ny, nz, t) => (ny > 0.5 ? 0x5e4430 : t & 2 ? 0x8a6a46 : 0x77593a), [0.92, 2.62, 0.28, PI / 2, 0, 0.3, 1, 1, 0.8]);
  }
}

// ------------------------------------------------------------------------------------------
// stump: v0 sawn clean with year rings and roots, v1 the same with a felling axe left in it,
// v2 a splintered break with a pair of toadstools.
// ------------------------------------------------------------------------------------------
const RINGS = [0xd9b47c, 0xc0955c, 0xd2aa70, 0x9a6e46];
function stump(pb, v) {
  const tall = v === 2 ? 0.95 : 0.6;
  pb.addFaces(lathe([[0.58, -0.1], [0.47, 0.12], [0.42, tall * 0.8], [0.4, tall]], 8), (x, y, z) => (sector(x, z, 8) & 1 ? 0x6a5040 : 0x58402f), null);
  for (let i = 0; i < 4; i++) {
    const a = i * 1.57 + 0.4 + v;
    pb.addFaces(tube([[Math.sin(a) * 0.3, 0.3, Math.cos(a) * 0.3], [Math.sin(a) * 0.62, 0.06, Math.cos(a) * 0.62]], (k) => (k ? 0.07 : 0.15), { nu: 4, capStart: 0, capEnd: 1 }), stripes(4, 3, 0x6a5040, 0x58402f), null);
  }
  if (v < 2) {
    pb.addFaces(lathe([[0.4, tall], [0.28, tall], [0.15, tall], [0.001, tall]], 8), (x, y, z) => RINGS[Math.min(3, Math.floor(Math.hypot(x, z) / 0.135))], null);
    if (v === 1) {
      pb.add(new THREE.BoxGeometry(0.06, 0.8, 0.06), 0xb08850, [0.08, tall + 0.36, 0.05, 0, 0, -0.5]);
      pb.add(new THREE.BoxGeometry(0.05, 0.16, 0.32), 0x6e6a66, [-0.02, tall + 0.06, 0.05, 0, 0, -0.5]);
    }
  } else {
    for (let i = 0; i < 5; i++) { const a = i * 1.26; pb.add(new THREE.ConeGeometry(0.16, 0.3 + rnd(i + 3) * 0.35, 3), i & 1 ? 0xc0955c : 0xa87c4c, [Math.sin(a) * 0.24, tall + 0.1, Math.cos(a) * 0.24, Math.cos(a) * 0.2, a, -Math.sin(a) * 0.2]); }
    for (const [x, z, s] of [[0.55, 0.3, 1], [0.7, 0.05, 0.7]]) {
      pb.add(new THREE.CylinderGeometry(0.035 * s, 0.045 * s, 0.22 * s, 4, 1, true), 0xf0e6d0, [x, 0.11 * s, z]);
      pb.addFaces(new THREE.ConeGeometry(0.15 * s, 0.12 * s, 6), (cx, cy, cz, nx, ny) => (ny < -0.5 ? 0xf0e6d0 : 0xc8402e), [x, 0.26 * s, z]);
    }
  }
}

// ------------------------------------------------------------------------------------------
// bones: v0 a longhorn skull with two leg bones, v1 a ribcage half sunk in the sand, v2 a
// scattered coyote: skull, spine, leg bones.
// ------------------------------------------------------------------------------------------
const BONE = [0xede5d2, 0xd6caaf];
const boneFace = (cx, cy, cz, nx, ny) => (ny > 0.2 ? BONE[0] : BONE[1]);
function legBone(pb, x, z, ry, len = 0.55) {
  pb.add(new THREE.CylinderGeometry(0.035, 0.035, len, 4, 1, true), BONE[1], [x, 0.11, z, PI / 2, ry, 0]);
  for (const s of [1, -1]) pb.addFaces(new THREE.IcosahedronGeometry(0.065, 0), boneFace, [x + Math.sin(ry) * s * len * 0.5, 0.11, z + Math.cos(ry) * s * len * 0.5, 0, 0, 0, 1, 0.8, 1.2]);
}
function skull(pb, x, z, ry, s, horns) {
  const k = new PropBuilder();
  k.addFaces(new THREE.IcosahedronGeometry(0.2, 0), boneFace, [0, 0.16, 0, 0, 0, 0, 1.1, 0.78, 0.92]);
  k.addFaces(new THREE.CylinderGeometry(0.085, 0.14, 0.44, 5), boneFace, [0, 0.12, 0.28, PI / 2 + 0.25, 0, 0]);
  for (const sd of [1, -1]) k.add(new THREE.CircleGeometry(0.055, 5), 0x3a3028, [sd * 0.095, 0.2, 0.16, -0.5, sd * 0.35, 0]);
  if (horns) for (const sd of [1, -1]) {
    k.addFaces(tube([[sd * 0.14, 0.2, 0.02], [sd * 0.42, 0.22, 0], [sd * 0.62, 0.32, -0.05], [sd * 0.7, 0.52, 0]], (i) => [0.06, 0.05, 0.034, 0.012][i], { nu: 4, capStart: 0, capEnd: 0 }), (cx, cy, cz, nx, ny, nz, t) => (t >= 16 ? 0x4a3e30 : 0xd8c49a), null);
  }
  pb.addBuilder(k, [x, 0, z, 0, ry, 0, s, s, s]);
}
function bones(pb, v) {
  if (v === 0) {
    skull(pb, 0, 0.2, 0.3, 1, true);
    legBone(pb, 0.55, -0.45, 1.1); legBone(pb, -0.5, -0.3, 2.2, 0.45);
  } else if (v === 1) {
    pb.add(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 4, 1, true), BONE[1], [0, 0.08, 0, PI / 2, 0, 0]);
    for (let i = 0; i < 6; i++) {
      const z = -0.6 + i * 0.24, r = 0.5 - Math.abs(i - 2.5) * 0.05;
      pb.addFaces(new THREE.TorusGeometry(r, 0.04, 3, 6, PI * 0.82), boneFace, [0, 0.02, z, 0, 0, 0.08 + (i & 1) * 0.1]);
    }
    pb.addFaces(new THREE.IcosahedronGeometry(0.2, 0), boneFace, [0.05, 0.1, 1.0, 0, 0.4, 0, 0.9, 0.75, 1.3]);
  } else {
    skull(pb, -0.5, 0.42, -0.7, 0.62, false);
    for (let i = 0; i < 4; i++) pb.addFaces(new THREE.CylinderGeometry(0.055, 0.055, 0.11, 4), boneFace, [0.25 + i * 0.16, 0.08, 0.35 - i * 0.07, PI / 2, -0.4 + i * 0.1, 0]);
    legBone(pb, 0.3, -0.2, 0.5, 0.62);
    legBone(pb, 0.2, -0.3, 1.25, 0.55);
    legBone(pb, -0.35, -0.4, 2.3, 0.45);
  }
}

// ------------------------------------------------------------------------------------------
// reeds: v0 bulrushes (cattails), v1 dense marsh grass with two cattails, v2 reeds in plume.
// ------------------------------------------------------------------------------------------
const REED = { base: 0x58783a, tip: 0x9ab85a, stalk: 0x7a9a4a, head: 0x6b4a2c, plume: 0xdccca0 };
function reedBlades(pb, n, rMax, hMin, hVar, tilt, seed) {
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + seed, r = rMax * Math.sqrt((i + 0.5) / n), h = hMin + rnd(i + seed) * hVar, lean = tilt * (0.4 + r / rMax);
    pb.add(blade(0.045, h, 3), (x, y) => (y < 0.1 ? REED.base : REED.tip), [Math.sin(a) * r, 0, Math.cos(a) * r, Math.cos(a) * lean, rnd(i) * TAU, -Math.sin(a) * lean]);
  }
}
function cattail(pb, x, z, h, lean) {
  pb.add(new THREE.CylinderGeometry(0.014, 0.02, h, 3, 1, true), REED.stalk, [x, h / 2, z, 0, 0, lean]);
  const hx = x - Math.sin(lean) * h, hy = Math.cos(lean) * h;
  pb.addFaces(new THREE.CylinderGeometry(0.055, 0.055, 0.32, 5), (cx, cy, cz, nx, ny) => (Math.abs(ny) > 0.5 ? 0x5a3c22 : REED.head), [hx, hy - 0.1, z, 0, 0, lean]);
  pb.add(new THREE.ConeGeometry(0.012, 0.16, 3, 1, true), REED.stalk, [hx - Math.sin(lean) * 0.13, hy + 0.13, z, 0, 0, lean]);
}
function reeds(pb, v) {
  if (v === 0) {
    reedBlades(pb, 12, 0.45, 1.1, 0.7, 0.22, 0.5);
    [[0.1, 0.05, 1.9, 0.05], [-0.22, 0.15, 1.7, -0.12], [0.25, -0.2, 1.6, 0.15], [-0.05, -0.28, 1.45, -0.05], [0.3, 0.25, 1.35, 0.2]].forEach(([x, z, h, l]) => cattail(pb, x, z, h, l));
  } else if (v === 1) {
    reedBlades(pb, 36, 0.6, 0.8, 0.9, 0.3, 1.7);
    cattail(pb, 0.05, 0.1, 1.8, 0.06); cattail(pb, -0.25, -0.1, 1.55, -0.14);
  } else {
    reedBlades(pb, 22, 0.5, 1.0, 0.9, 0.26, 2.9);
    for (const [x, z, h, l] of [[0.1, 0.05, 2.1, 0.08], [-0.2, 0.12, 1.85, -0.15], [0.18, -0.22, 1.7, 0.18], [-0.1, -0.2, 1.95, -0.05]]) {
      pb.add(new THREE.CylinderGeometry(0.012, 0.018, h, 3, 1, true), REED.stalk, [x, h / 2, z, 0, 0, l]);
      pb.addFaces(new THREE.ConeGeometry(0.07, 0.42, 4), (cx, cy, cz, nx, ny, nz, t) => (t & 1 ? REED.plume : 0xc8b688), [x - Math.sin(l) * h, Math.cos(l) * h + 0.05, z, PI, 0, l]);
    }
  }
}

// ------------------------------------------------------------------------------------------
const BUILD = { pine, oak, cactus, rock: rockProp, bush, scrub, deadtree, stump, bones, reeds };
const SWAY = { pine: 0.5, oak: 0.35, bush: 0.25, scrub: 0.4, reeds: 0.8 };
// How each prop is boiled down for the far field (lod.js): how finely its outline is traced, and
// whether its like-coloured parts are one mass (a boulder, a tuft) or kept apart (tiers of needles,
// an oak's blobs: fused into one hull the crown turns into a dark-bellied mushroom).
const FAR = {
  pine: { dirs: 10 }, oak: { dirs: 14 }, cactus: { dirs: 10 }, rock: { dirs: 14, fuse: true }, bush: { dirs: 14, fuse: true },
  scrub: { dirs: 10, fuse: true }, deadtree: { dirs: 10 }, stump: { dirs: 10, fuse: true }, bones: { dirs: 10, fuse: true }, reeds: { dirs: 10, fuse: true },
};
const _cache = new Map();
/**
 * `{ geo, sway }` for an instanced scatter prop. The geometry is cached per type:variant and
 * shared (scenery.js builds one InstancedMesh per pair); unknown types give a magenta box.
 */
export function buildProp(type, v = 0) {
  v = (((v | 0) % 3) + 3) % 3;
  const key = `${type}:${v}`;
  let r = _cache.get(key);
  if (!r) {
    const pb = new PropBuilder();
    const f = BUILD[type];
    if (f) f(pb, v); else pb.add(new THREE.BoxGeometry(1, 1, 1), 0xff00ff, [0, 0.5, 0]);
    r = { geo: pb.build(), sway: SWAY[type] || 0 };
    r.geo.name = `prop:${key}`;
    _cache.set(key, r);
  }
  return { geo: r.geo, sway: r.sway };
}
/** The same prop as a coarse triangle soup `{ pos, col, tris }` for scenery's merged far meshes. Cached. */
export function buildFarProp(type, v = 0) {
  v = (((v | 0) % 3) + 3) % 3;
  const { geo } = buildProp(type, v), r = _cache.get(`${type}:${v}`);
  return r.far || (r.far = farProp(geo, FAR[type]));
}
