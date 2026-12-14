// The posse's horses: stocky storybook mustangs in five coats (bay, chestnut, palomino, black,
// paint), saddled western-style with a striped blanket, bedroll, saddlebags and a lasso on the
// horn. One skinned toon mesh per horse (geometry cached per coat). Animation is procedural:
//   - gait chosen by speed: four-beat walk, two-beat trot, rocking transverse gallop (to 13 m/s);
//     stride length matches speed and the hooves are placed by IK, so they plant instead of skate
//   - the shoulders and hips swing with the legs (the reach a real scapula gives), the body bobs
//     and rocks with the gait, leans into turns (yaw rate read from the root) and the neck nods
//   - a tail that streams out at speed and swishes at rest, ears that flick and pin back at a
//     gallop, a cocked hind hoof and the odd graze when left standing
import * as THREE from 'three';
import { toonMaterial } from '../materials.js';
import {
  TAU, clamp, clamp01, lerp, damp, smooth, sstep, fin, hash, wander, wrapAngle, shade,
  SkinBuilder, rigDefs, makeBones, skinned, chainWeights, solveLeg, bean, tube, ellipsoid, M,
} from './kit.js';

const PI = Math.PI;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// coats: body, mane/tail, lower legs, muzzle, white socks per leg [FL, FR, HL, HR], blaze (0 none,
// 1 stripe, 2 broad), patch (paint horses)
export const HORSE_COATS = [
  { name: 'bay', body: 0x8c5532, mane: 0x2a201c, legs: 0x2e2420, muzzle: 0x3a2e28, hoof: 0x3e342e, socks: [0, 0, 1, 0], blaze: 1 },
  { name: 'chestnut', body: 0xb0602c, mane: 0xead09a, legs: 0x9a5226, muzzle: 0x6a3a22, hoof: 0x5a4a3e, socks: [1, 0, 0, 1], blaze: 2 },
  { name: 'palomino', body: 0xdcaa5e, mane: 0xf6eedb, legs: 0xcc9a52, muzzle: 0x8a6a4e, hoof: 0x7a6a58, socks: [0, 1, 1, 0], blaze: 1 },
  { name: 'black', body: 0x3a302c, mane: 0x1a1614, legs: 0x221c1a, muzzle: 0x2a2220, hoof: 0x2e2826, socks: [1, 1, 0, 0], blaze: 2 },
  { name: 'paint', body: 0xf0e9de, mane: 0x5a3a28, legs: 0xf0e9de, muzzle: 0xcaa596, hoof: 0x8a7a6a, socks: [0, 0, 0, 0], blaze: 0, patch: 0x8a5232 },
];
const SAD = {
  leather: 0x8a5530, dark: 0x55321c, horn: 0x5e3a22, red: 0xb5412f, cream: 0xf0deb0, teal: 0x2e6470,
  roll: 0xa24a34, rope: 0xd8c08a, wood: 0xa87a48, brass: 0xc9a34a, bridle: 0x4a2a18,
};

// ------------------------------------------------------------------------------------
// rig (model space, origin on the ground between the hooves, +z forward)
// ------------------------------------------------------------------------------------
const J = {
  body: [0, 1.12, 0.02], rump: [0, 1.15, -0.5],
  neck0: [0, 1.34, 0.56], neck1: [0, 1.6, 0.8], head: [0, 1.86, 0.97],
  earL: [0.085, 1.99, 0.93], earR: [-0.085, 1.99, 0.93],
  tail0: [0, 1.34, -0.84], tail1: [0, 1.2, -1.0], tail2: [0, 0.94, -1.08],
  FL: [0.17, 0.99, 0.52], FR: [-0.17, 0.99, 0.52], HL: [0.17, 1.01, -0.6], HR: [-0.17, 1.01, -0.6],
};
const LEGS = ['FL', 'FR', 'HL', 'HR'];
const SEG = { F: [0.45, 0.44], H: [0.46, 0.46] }; // upper, lower (pivot -> knee/hock -> fetlock)
const FETLOCK = 0.12; // fetlock height over the ground when the hoof is planted
const SEAT = [0, 1.53, -0.05]; // the saddle's seat surface: where a rider's root goes
// gait footfall offsets [FL, FR, HL, HR] (fraction of a cycle)
const GAIT = { walk: [0.25, 0.75, 0.0, 0.5], trot: [0.0, 0.5, 0.5, 0.0], gallop: [0.42, 0.56, 0.0, 0.12] };

function horseRig() {
  const rel = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const defs = [
    ['body', null, J.body], ['rump', 'body', rel(J.rump, J.body)],
    ['neck0', 'body', rel(J.neck0, J.body)], ['neck1', 'neck0', rel(J.neck1, J.neck0)], ['head', 'neck1', rel(J.head, J.neck1)],
    ['earL', 'head', rel(J.earL, J.head)], ['earR', 'head', rel(J.earR, J.head)],
    ['tail0', 'rump', rel(J.tail0, J.rump)], ['tail1', 'tail0', rel(J.tail1, J.tail0)], ['tail2', 'tail1', rel(J.tail2, J.tail1)],
  ];
  for (const L of LEGS) {
    const hind = L[0] === 'H', [a, b] = SEG[L[0]];
    defs.push([`up${L}`, hind ? 'rump' : 'body', rel(J[L], hind ? J.rump : J.body)], [`lo${L}`, `up${L}`, [0, -a, 0]], [`ft${L}`, `lo${L}`, [0, -b, 0]]);
  }
  return rigDefs(defs);
}

// ------------------------------------------------------------------------------------
// geometry
// ------------------------------------------------------------------------------------
function buildHorse(C) {
  const rig = horseRig();
  const sb = new SkinBuilder(rig.names);
  const coat = C.patch
    ? (x, y, z) => ((Math.sin(x * 5.1 + z * 3.3) + Math.sin(z * 4.2 - y * 2.7 + 1.3) + Math.cos(x * 2.3 - y * 4.1 + z)) > 0.75 ? C.patch : C.body)
    : C.body;

  // barrel, chest, shoulders and haunches
  sb.add(bean({ nu: 12, nv: 10, sx: 0.78, prof: (v) => [0.37 * Math.pow(Math.sin(PI * v), 0.42) * (1 - 0.1 * sstep(0.7, 1, v)), (v - 0.5) * 1.64] }),
    { m: M(0, 1.12, -0.04, PI / 2, 0, 0), c: coat, b: (x, y, z) => { const r = clamp01((-z - 0.1) / 0.45); return [['body', 1 - r], ['rump', r]]; } });
  sb.add(ellipsoid(0.2, 0.24, 0.15, 7, 4), { m: M(0, 1.1, 0.72, -0.25, 0, 0), c: coat, b: 'body' });
  for (const s of [1, -1]) {
    const F = s > 0 ? 'FL' : 'FR', H = s > 0 ? 'HL' : 'HR';
    sb.add(ellipsoid(0.12, 0.25, 0.2, 7, 5), { m: M(s * 0.15, 1.08, 0.5, -0.35, 0, 0), c: coat, b: (x, y) => { const k = clamp01((1.1 - y) / 0.3) * 0.6; return [['body', 1 - k], [`up${F}`, k]]; } });
    sb.add(ellipsoid(0.15, 0.27, 0.25, 7, 5), { m: M(s * 0.15, 1.1, -0.58, 0.2, 0, 0), c: coat, b: (x, y) => { const k = clamp01((1.12 - y) / 0.3) * 0.6; return [['rump', 1 - k], [`up${H}`, k]]; } });
  }

  // legs: upper (blended into the body at the top), cannon (white sock below the knee if any), hoof
  LEGS.forEach((L, li) => {
    const hind = L[0] === 'H', [x, y0, z] = J[L], [a, b] = SEG[L[0]];
    const par = hind ? 'rump' : 'body', up = `up${L}`, lo = `lo${L}`, ft = `ft${L}`;
    const yk = y0 - a, yf = yk - b;
    sb.add(tube([[x, y0 + 0.16, z], [x, y0, z], [x, y0 - a * 0.55, z], [x, yk, z]], (i) => (hind ? [0.15, 0.13, 0.09, 0.064] : [0.13, 0.115, 0.08, 0.062])[i], { nu: 7, capStart: 0, capEnd: 0 }),
      { c: coat, b: (px, py, pz, r) => (r < 1 ? [[par, 1 - r], [up, r]] : r < 2.5 ? [[up, 1]] : [[up, 0.5], [lo, 0.5]]) });
    const sock = C.socks[li];
    sb.add(tube([[x, yk, z], [x, yk - b * 0.5, z], [x, yf, z], [x, yf - 0.05, z + 0.01]], (i) => [0.062, 0.05, 0.058, 0.064][i], { nu: 7, capStart: 0, capEnd: 0 }),
      { c: (px, py) => (sock && py < yk - b * 0.3 ? 0xf4efe6 : C.legs), b: (px, py, pz, r) => (r < 0.5 ? [[up, 0.5], [lo, 0.5]] : r < 2.5 ? [[lo, 1]] : [[ft, 1]]) });
    sb.add(new THREE.CylinderGeometry(0.074, 0.094, 0.1, 7), { m: M(x, yf - FETLOCK + 0.05, z + 0.012, 0.12, 0, 0), c: (px, py, pz, nx, ny) => (ny < -0.5 ? shade(C.hoof, 0.6) : C.hoof), b: ft });
  });

  // neck, mane, head
  sb.add(tube([[0, 1.16, 0.5], [0, 1.4, 0.68], [0, 1.64, 0.84], [0, 1.85, 0.95]], (i) => [0.28, 0.225, 0.175, 0.14][i], { nu: 10, capStart: 0, capEnd: 0, sx: 0.66 }),
    { c: coat, b: (x, y, z, r) => chainWeights(['body', 'neck0', 'neck1', 'head'], r) });
  const mane = [];
  const m0 = V(0, 1.43, 0.4), m1 = V(0, 2.0, 0.9);
  const tufts = 7;
  for (let i = 0; i <= tufts; i++) {
    const u = i / tufts, p = m0.clone().lerp(m1, u), up = 0.045 + 0.06 * Math.sin(PI * u);
    mane.push([p.z - 0.05, p.y - 0.06]);
    if (i < tufts) { const q = m0.clone().lerp(m1, u + 0.3 / tufts); mane.push([q.z - 0.15, q.y + up]); }
  }
  for (let i = tufts; i >= 0; i--) { const p = m0.clone().lerp(m1, i / tufts); mane.push([p.z + 0.03, p.y - 0.12]); }
  sb.add(slabYZ(mane, 0.09), { c: (x, y, z, nx) => (Math.abs(nx) > 0.6 ? C.mane : shade(C.mane, 0.8)), b: (x, y) => chainWeights(['body', 'neck0', 'neck1', 'head'], clamp((y - 1.3) / 0.64 * 3, 0, 3)) });
  sb.add(slabYZ([[0.93, 2.03], [1.04, 1.96], [1.0, 1.9], [1.07, 1.83], [0.98, 1.86], [0.9, 1.97]], 0.07), { c: C.mane, b: 'head' });

  const hd = V(0, -0.56, 0.83).normalize(), ha = Math.atan2(hd.z, hd.y);
  const F = V(0, 0.83, 0.56); // the face's front (forehead / bridge of the nose)
  const H0 = V(0, 1.93, 0.9);
  const HL = 0.67;
  const _p = new THREE.Vector3();
  sb.add(bean({ nu: 12, nv: 9, sx: 0.7, prof: (v) => [v < 0.3 ? lerp(0.11, 0.185, smooth(v / 0.3)) : v < 0.72 ? lerp(0.185, 0.125, smooth((v - 0.3) / 0.42)) : lerp(0.125, 0.142, smooth((v - 0.72) / 0.2)), v * HL] }),
    { m: M(H0.x, H0.y, H0.z, ha, 0, 0), b: 'head', c: (x, y, z, nx, ny, nz) => {
      const s = _p.set(x, y, z).sub(H0).dot(hd) / HL;
      if (s > 0.8) return C.muzzle;
      const front = nx * 0 + ny * F.y + nz * F.z;
      if (C.blaze && s > 0.12 && Math.abs(x) < (C.blaze === 2 ? 0.065 : 0.035) && front > 0.35) return 0xf6f1e8;
      return typeof coat === 'function' ? coat(x, y, z) : coat;
    } });
  for (const s of [1, -1]) {
    const e = H0.clone().addScaledVector(hd, 0.2).addScaledVector(F, 0.05); e.x = s * 0.122;
    sb.add(ellipsoid(0.05, 0.058, 0.058, 8, 5), { m: M(e.x, e.y, e.z), c: 0xfbf8f0, b: 'head' });
    sb.add(ellipsoid(0.022, 0.044, 0.04, 6, 4), { m: M(e.x + s * 0.034, e.y - 0.006, e.z + 0.01, 0, s * 0.3, 0), c: 0x24160e, b: 'head' });
    sb.add(ellipsoid(0.058, 0.03, 0.066, 7, 4), { m: M(e.x + s * 0.004, e.y + 0.034, e.z - 0.004, -0.3, 0, s * 0.3), c: shade(C.body, 0.9), b: 'head' });
    const n = H0.clone().addScaledVector(hd, HL * 0.93).addScaledVector(F, 0.035); n.x = s * 0.06;
    sb.add(ellipsoid(0.022, 0.03, 0.02, 5, 3), { m: M(n.x, n.y, n.z, ha - PI / 2, 0, 0), c: 0x1a1210, b: 'head' });
    // ears: cones on their own bones, darker inside
    const ear = J[s > 0 ? 'earL' : 'earR'];
    sb.add(new THREE.ConeGeometry(0.055, 0.17, 5), { m: M(ear[0] + s * 0.01, ear[1] + 0.07, ear[2], 0.1, 0, -s * 0.22, 1, 1, 0.6), c: (x, y, z, nx, ny, nz) => (nz > 0.5 ? shade(C.muzzle, 1.1) : C.body), b: s > 0 ? 'earL' : 'earR' });
  }
  // bridle: noseband and cheek straps; reins from the bit to the saddle horn
  sb.add(new THREE.TorusGeometry(0.115, 0.014, 3, 6), { m: M(H0.x, H0.y, H0.z, ha, 0, 0).multiply(M(0, HL * 0.74, 0, PI / 2, 0, 0, 0.72, 1, 1)), c: SAD.bridle, b: 'head' });
  for (const s of [1, -1]) {
    const bit = H0.clone().addScaledVector(hd, HL * 0.8).addScaledVector(F, -0.06); bit.x = s * 0.085;
    sb.add(tube([[bit.x, bit.y, bit.z], [s * 0.13, 1.47, 1.0], [s * 0.12, 1.47, 0.62], [s * 0.03, 1.63, 0.28]], 0.012, { nu: 3, capStart: 0, capEnd: 0 }),
      { c: SAD.bridle, b: (x, y, z, r) => chainWeights(['head', 'neck0', 'body', 'body'], r) });
    const cheek = H0.clone().addScaledVector(hd, HL * 0.4); cheek.x = s * 0.105;
    sb.add(new THREE.BoxGeometry(0.012, 0.26, 0.03), { m: M(cheek.x, cheek.y, cheek.z, ha - PI / 2 + 0.25, 0, 0), c: SAD.bridle, b: 'head' });
  }

  // tail
  sb.add(tube([[0, 1.34, -0.84], [0, 1.24, -0.98], [0, 1.0, -1.07], [0, 0.72, -1.1], [0, 0.5, -1.08]], (i) => [0.055, 0.1, 0.125, 0.11, 0.035][i], { nu: 8, capStart: 0, capEnd: 1 }),
    { c: (x, y, z, nx) => (Math.abs(nx) > 0.75 ? shade(C.mane, 0.82) : C.mane), b: (x, y, z, r) => chainWeights(['tail0', 'tail0', 'tail1', 'tail2', 'tail2'], r) });

  // saddle: striped blanket, seat with pommel, horn and cantle, skirts, fenders and stirrups,
  // cinch, bedroll, saddlebags, a coiled lasso
  const blanket = (z0, z1, colr) => sb.add(new THREE.CylinderGeometry(0.395, 0.395, z1 - z0, 10, 1, true, PI - 1.15, 2.3), { m: M(0, 1.12, (z0 + z1) / 2, PI / 2, 0, 0, 0.84, 1, 1), c: colr, b: 'body' });
  blanket(-0.44, -0.34, SAD.cream); blanket(-0.34, 0.16, SAD.red); blanket(0.16, 0.23, SAD.teal); blanket(0.23, 0.3, SAD.cream);
  sb.add(ellipsoid(0.2, 0.08, 0.3, 10, 4), { m: M(0, 1.48, -0.05), c: SAD.leather, b: 'body' });
  sb.add(ellipsoid(0.17, 0.08, 0.05, 7, 3), { m: M(0, 1.555, -0.3, 0.4, 0, 0), c: SAD.dark, b: 'body' });
  sb.add(ellipsoid(0.13, 0.08, 0.07, 7, 3), { m: M(0, 1.53, 0.2), c: SAD.leather, b: 'body' });
  sb.add(new THREE.CylinderGeometry(0.03, 0.036, 0.11, 6), { m: M(0, 1.63, 0.24, 0.25, 0, 0), c: SAD.horn, b: 'body' });
  sb.add(new THREE.CylinderGeometry(0.06, 0.06, 0.024, 8), { m: M(0, 1.69, 0.255, 0.25, 0, 0), c: SAD.dark, b: 'body' });
  for (const s of [1, -1]) {
    sb.add(new THREE.BoxGeometry(0.03, 0.26, 0.5), { m: M(s * 0.295, 1.36, -0.06, 0, 0, s * 0.4), c: SAD.leather, b: 'body' });
    sb.add(new THREE.BoxGeometry(0.025, 0.36, 0.13), { m: M(s * 0.35, 1.12, 0.0, 0, 0, s * 0.12), c: SAD.dark, b: 'body' });
    sb.add(new THREE.TorusGeometry(0.065, 0.02, 3, 5), { m: M(s * 0.37, 0.93, 0.02, 0, PI / 2, 0), c: SAD.wood, b: 'body' });
    sb.add(new THREE.BoxGeometry(0.07, 0.2, 0.22), { m: M(s * 0.33, 1.33, -0.47, 0, 0, s * 0.25), c: SAD.dark, b: 'rump' });
  }
  sb.add(new THREE.CylinderGeometry(0.38, 0.38, 0.07, 12, 1, true, -1.0, 2.0), { m: M(0, 1.12, 0.22, PI / 2, 0, 0, 0.82, 1, 1), c: SAD.dark, b: 'body' });
  sb.add(new THREE.CylinderGeometry(0.085, 0.085, 0.62, 8), { m: M(0, 1.56, -0.42, 0, 0, PI / 2), c: (x, y, z, nx) => (Math.abs(nx) > 0.6 ? SAD.cream : SAD.roll), b: 'rump' });
  sb.add(new THREE.TorusGeometry(0.11, 0.018, 3, 8), { m: M(0.2, 1.44, 0.22, 0, PI / 2, 0, 1, 1.2, 1), c: SAD.rope, b: 'body' });

  const geo = sb.build();
  const sphere = new THREE.Sphere(V(0, 1.05, 0), 1.75);
  return { rig, geo, sphere, tris: sb.triangles };
}
/** Flat outline of [z, y] points extruded along x (centred): manes, forelocks. */
function slabYZ(pts, depth) {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-PI / 2); // shape x -> world z, extrusion -> world x
  return g;
}

let _mat = null;
function horseMat() { return _mat || (_mat = toonMaterial(0xffffff, { vertexColors: true })); }
const CACHE = new Map();
function horseData(C) {
  let d = CACHE.get(C.key);
  if (!d) { d = buildHorse(C); CACHE.set(C.key, d); }
  return d;
}
let _count = 0;
function coatOf(coat) {
  if (typeof coat === 'number' && Number.isFinite(coat)) {
    const c = coat & 0xffffff;
    return { key: `hex:${c}`, name: 'custom', body: c, mane: shade(c, 0.32), legs: shade(c, 0.6), muzzle: shade(c, 0.5), hoof: 0x3e342e, socks: [0, 0, 1, 0], blaze: 1 };
  }
  const i = typeof coat === 'string' ? Math.max(0, HORSE_COATS.findIndex((c) => c.name === coat)) : _count++ % HORSE_COATS.length;
  return { key: `coat:${i}`, ...HORSE_COATS[i] };
}

// ------------------------------------------------------------------------------------
// the factory
// ------------------------------------------------------------------------------------
const _mB = new THREE.Matrix4(), _mR = new THREE.Matrix4(), _t = new THREE.Vector3(), _q = new THREE.Quaternion(), _qf = new THREE.Quaternion();
const X = V(1, 0, 0), POLE_F = V(0, 0, 1), POLE_H = V(0, 0, -1);
const wrap01 = (d) => d - Math.round(d);
/** A smooth 0..1..0 bump `dur` long, once per `period`, at a hashed moment. */
function pulse(t, period, dur, seed) {
  const k = Math.floor((t + seed * 7.3) / period);
  const start = k * period + hash(k * 3.1 + seed) * (period - dur) - seed * 7.3;
  const u = (t - start) / dur;
  return u > 0 && u < 1 ? Math.sin(PI * u) : 0;
}

/**
 * createHorse(coat?) -> { root, seat, height, coat, update(dt, { speed, t }), dispose() }
 * coat: a preset name ('bay' | 'chestnut' | 'palomino' | 'black' | 'paint'), an sRGB hex for a
 * custom coat, or nothing (each new horse takes the next preset, so a string of horses varies).
 * seat: the saddle's seat surface (rides with the body's bob and rock).
 */
export function createHorse(coat) {
  const C = coatOf(coat);
  const D = horseData(C);
  const root = new THREE.Group();
  root.name = `horse:${C.name}`;
  const bones = makeBones(D.rig), B = bones.by;
  root.add(bones.root);
  const skeleton = new THREE.Skeleton(bones.list, D.rig.inverses);
  const mesh = skinned(D.geo, horseMat(), skeleton, D.sphere);
  mesh.name = 'horse';
  root.add(mesh);
  B.neck0.rotation.order = 'YXZ'; B.neck1.rotation.order = 'YXZ'; B.head.rotation.order = 'YXZ';
  const seat = new THREE.Object3D();
  seat.name = 'seat';
  seat.position.set(SEAT[0] - J.body[0], SEAT[1] - J.body[1], SEAT[2] - J.body[2]);
  B.body.add(seat);

  const seed = hash(_count * 1.7 + 0.3) * 10;
  const off = GAIT.walk.slice();
  let clock = 0, phase = 0, speedS = 0, accel = 0, yawPrev = null, yawRate = 0, idleT = 0, rest = 0, graze = 0, stream = 0;

  function update(dt, s = {}) {
    dt = clamp(fin(dt, 0), 0, 0.1);
    clock += dt;
    const t = fin(s.t, clock) + seed;
    const v = clamp(Math.abs(fin(s.speed, 0)), 0, 16);
    const prev = speedS;
    speedS = damp(speedS, v, 5, dt);
    accel = damp(accel, dt > 0 ? (speedS - prev) / dt : 0, 4, dt);
    // yaw rate from the root's facing, which entities.js sets every frame
    const q = root.quaternion;
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
    if (yawPrev !== null && dt > 0) yawRate = damp(yawRate, clamp(wrapAngle(yaw - yawPrev) / dt, -3, 3), 6, dt);
    yawPrev = yaw;

    // gait: weights, cadence, duty factor, stride
    const wWalk = 1 - sstep(2.3, 3.0, speedS), wGal = sstep(5.6, 7.2, speedS), wTrot = clamp01(1 - wWalk - wGal);
    const moving = sstep(0.12, 0.7, speedS);
    const f = wWalk * (0.9 + 0.3 * speedS) + wTrot * (1.4 + 0.12 * speedS) + wGal * (1.6 + 0.08 * speedS);
    const duty = wWalk * 0.62 + wTrot * 0.42 + wGal * 0.24;
    phase = (phase + f * dt * (0.25 + 0.75 * moving)) % 1;
    const S = Math.min(1.3, (speedS * duty) / f);
    const lift = moving * (wWalk * 0.1 + wTrot * 0.17 + wGal * 0.22);
    const gk = wWalk >= wTrot && wWalk >= wGal ? 'walk' : wTrot >= wGal ? 'trot' : 'gallop';
    for (let i = 0; i < 4; i++) off[i] += wrap01(GAIT[gk][i] - off[i]) * (1 - Math.exp(-5 * dt));

    // idle life
    idleT = speedS < 0.2 ? idleT + dt : 0;
    rest = damp(rest, idleT > 3 ? 1 : 0, 1.5, dt);
    graze = damp(graze, idleT > 6 && ((t * 0.07) % 1) < 0.36 ? 1 : 0, 1.1, dt);
    stream = damp(stream, sstep(3, 11, speedS), 3, dt);
    const still = 1 - moving;

    // body: bob and rock with the gait, lean into turns, sit back when braking
    const P = phase * TAU;
    const bob = moving * (wWalk * -0.014 * Math.cos(2 * P) + wTrot * (0.035 * Math.abs(Math.cos(P)) - 0.03) + wGal * (0.05 * Math.sin(P - 1.2) - 0.05));
    const pitch = moving * (wGal * 0.07 * Math.sin(P - 0.4) + wTrot * 0.012 * Math.sin(2 * P)) - clamp(accel * 0.012, -0.07, 0.07);
    const roll = clamp(-yawRate * speedS * 0.016, -0.15, 0.15) + moving * wWalk * 0.012 * Math.sin(P);
    const breathe = Math.sin(t * 1.6) * 0.004 * still;
    B.body.position.set(J.body[0], J.body[1] + bob + breathe - 0.008 - rest * 0.012, J.body[2]);
    B.body.rotation.set(pitch, 0, roll);
    B.rump.rotation.set(moving * wGal * 0.05 * Math.sin(P + 1.4), 0, -rest * 0.035);

    // legs: shoulders/hips swing with the leg, IK puts each fetlock on its target
    B.body.updateMatrix(); B.rump.updateMatrix();
    _mB.copy(B.body.matrix).invert();
    _mR.multiplyMatrices(B.body.matrix, B.rump.matrix).invert();
    for (let i = 0; i < 4; i++) {
      const L = LEGS[i], hind = i >= 2, [a, b] = SEG[L[0]];
      let p = (phase + off[i]) % 1; if (p < 0) p += 1;
      let dz, dy, flex;
      if (p < duty) { const u = p / duty; dz = S * (0.5 - u); dy = 0; flex = moving * sstep(0.7, 1, u) * 0.4; }
      else {
        const u = (p - duty) / (1 - duty);
        dz = S * (-0.5 + (1 - Math.cos(PI * u)) / 2);
        dy = lift * (hind ? 0.85 : 1.2) * Math.pow(Math.sin(PI * u), 0.8);
        flex = moving * (hind ? 0.8 : 1.5) * Math.sin(PI * Math.min(1, u * 1.2));
      }
      if (i === 3) { dy += rest * 0.06; dz += rest * 0.08; flex += rest * 0.9; } // resting hind hoof, tipped
      if (i === 0) { dz += graze * 0.12; } // grazing: one fore leg forward
      const up = B[`up${L}`], lo = B[`lo${L}`], ft = B[`ft${L}`];
      const bindZ = J[L][2] - (hind ? J.rump[2] : J.body[2]);
      up.position.z = bindZ + dz * (hind ? 0.38 : 0.42);
      _t.set(J[L][0], FETLOCK + dy, J[L][2] + dz + (hind ? -0.02 : 0.02)).applyMatrix4(hind ? _mR : _mB);
      solveLeg(up, lo, _t, a, b, hind ? POLE_H : POLE_F);
      _q.copy(B.body.quaternion); if (hind) _q.multiply(B.rump.quaternion);
      _q.multiply(up.quaternion).multiply(lo.quaternion).invert();
      ft.quaternion.copy(_q).multiply(_qf.setFromAxisAngle(X, flex));
    }

    // neck and head: nod with the gait, reach at a gallop, look into turns, graze, glance about
    const nod = moving * (wWalk * 0.07 * Math.sin(2 * P + 0.6) + wTrot * 0.03 * Math.sin(2 * P) + wGal * 0.12 * Math.sin(P + 0.9));
    const reach = moving * (wGal * 0.3 + wTrot * 0.08);
    const look = still * (1 - graze) * wander(t * 0.22, 3.1) * 0.45;
    const toss = still * (1 - graze) * pulse(t, 9, 0.9, 2);
    B.neck0.rotation.set(0.04 + reach * 0.55 + nod + graze * 0.95 - toss * 0.25, clamp(yawRate * 0.14, -0.3, 0.3) + look * 0.5, 0);
    B.neck1.rotation.set(reach * 0.25 + nod * 0.5 + graze * 0.45 - toss * 0.15, clamp(yawRate * 0.1, -0.2, 0.2) + look * 0.35, 0);
    B.head.rotation.set(-reach * 0.55 - nod * 0.6 + graze * 0.3 + toss * 0.35 + Math.sin(t * 9) * 0.04 * graze, look * 0.2, clamp(-yawRate * 0.06, -0.12, 0.12) + toss * 0.2);

    // ears: pricked forward at rest with flicks, pinned back at a gallop, swivel into turns
    for (const [ear, sd, sx] of [[B.earL, 1, 4.1], [B.earR, -1, 6.7]]) {
      const flick = pulse(t, 2.6 + sd * 0.7, 0.35, sx);
      ear.rotation.set(lerp(0.18, -0.7, stream) - flick * 0.45 + graze * 0.2, sd * (flick * 0.7 + 0.12) + yawRate * 0.15, 0);
    }

    // tail: streams out at speed, bounces with the gait, swishes at rest
    const swish = pulse(t, 3.4, 0.9, 5) * Math.sin(t * 9);
    const sway = moving * Math.sin(P + 1.0) * (0.12 - 0.08 * stream);
    B.tail0.rotation.set(0.1 + stream * 0.85 - pitch * 1.5 + moving * 0.05 * Math.sin(2 * P), swish * 0.35 + sway, 0);
    B.tail1.rotation.set(0.05 + stream * 0.25 + moving * 0.08 * Math.sin(2 * P - 1), swish * 0.45 + sway * 1.3, 0);
    B.tail2.rotation.set(stream * 0.15 + moving * 0.1 * Math.sin(2 * P - 2), swish * 0.5 + sway * 1.5 + wander(t * 0.7, 1) * 0.08, 0);
  }

  update(0, {});
  return { root, seat, height: 2.05, coat: C.name, update, dispose() { skeleton.dispose(); } };
}
export function horseStats(coat = 'bay') { const d = horseData(coatOf(coat)); return { tris: d.tris }; }
