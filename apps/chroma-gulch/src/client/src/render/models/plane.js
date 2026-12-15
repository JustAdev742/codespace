// The crop-duster "Dust Devil": a rickety two-bay biplane. Red fabric fuselage with a cream
// cheat line, cream wings with red tips and a few patches, a seven-cylinder radial in a ring cowl,
// a yellow dust hopper ahead of the pilot, three open cockpits (pilot in front, two riders behind,
// matching PLANE.SEATS) and a straw-lined basket hatch behind them where the Golden Egg rides
// (`cargo`, egg centre).
//
// Frame: the physics body's (src/shared/physics/plane.js): origin PLANE.GEAR (0.95 m) above the
// wheel contact, +z forward, +y up, +x LEFT. Built level. The sim itself tips the plane 0.1 rad
// nose-up while it is slow on the ground (tail down) and levels it on the take-off run, so the
// tail wheel touches the ground at 0.1 rad and the main gear telescopes to keep its wheels planted
// at any attitude in between (and squats on touchdown).
//
// Draw calls: airframe, lettering, windscreens, gear legs, wheels, prop blades / blur disc,
// 2 ailerons, elevator, rudder; cargo straps only while the egg is aboard, exhaust puffs only
// while they live. Geometry is cached at module level; an instance makes meshes and pivots.
import * as THREE from 'three';
import { propMaterial } from '../materials.js';
import { PLANE } from '../../../../shared/physics/plane.js';
import { TAU, clamp, clamp01, lerp, damp, fin, wrapAngle, tube, torus, cone, cyl, ico, slab, M } from './kit.js';
import { PropBuilder, plank, lathe, rnd } from './propkit.js';
import { SignBuilder, signMaterial, signMesh, RYE } from './signs.js';

const RED = 0xb5412f, RED_D = 0x963421, RED_L = 0xcc5a3c, CREAM = 0xf0deb0, WING = 0xeedcb0, WING_B = 0xe3cfa1, WING_U = 0xc9b386,
  WOOD = 0x9a6b40, WOOD_D = 0x6b4630, IRON = 0x4a4644, STEEL = 0x8f8a84, METAL = 0xb3aea4, BRASS = 0xc9a34a, LEATHER = 0x7a3b24,
  LEATHER_D = 0x4a2418, TIRE = 0x2e2826, DARK = 0x221915, HOPPER = 0xe2a93a, STRAW = 0xe8c86a, WICKER = 0xb98b4e, WICKER_D = 0x94683a,
  PROP_WOOD = 0x8a5a32, TIP = 0xf2c43a, ROPE = 0xcaa66a;

const GEAR = PLANE.GEAR; // 0.95
const EY = 0.28; // thrust line: engine, cowl and prop hub height
const PROP_Z = 2.3, PROP_R = 1.0;
const WHEEL_R = 0.36, WHEEL_X = 0.95, AXLE_Z = 1.22;
const REST_PITCH = 0.1; // what the sim settles to on the ground below 6 m/s (tail down)
// wheel centre height (model frame) that puts the tyre on the ground at ground-relative pitch th
const axleY = (th) => (-GEAR - AXLE_Z * Math.sin(th)) / Math.cos(th) + WHEEL_R;
const AXLE_Y = axleY(REST_PITCH / 2); // built at mid-stroke
const TAIL_Z = -4.22, TAIL_R = 0.12;
const TAIL_Y = (-GEAR - TAIL_Z * Math.sin(REST_PITCH)) / Math.cos(REST_PITCH) + TAIL_R;
const BASKET_Z = PLANE.CARGO[2], EGG_Y = PLANE.CARGO[1];
// seats are 0.8 m apart behind the pilot: the two rear cockpits share the space and keep a gap
const COCKPITS = [{ z: PLANE.SEATS[0][2] + 0.03, r: 0.4 }, { z: PLANE.SEATS[1][2] + 0.05, r: 0.36 }, { z: PLANE.SEATS[2][2] - 0.02, r: 0.36 }];
const DECK_RIM = 0.945;

// ------------------------------------------------------------------------------------
// shape helpers
// ------------------------------------------------------------------------------------
/**
 * Closed-loop loft through rings of equal length. Face order: per gap j, per edge k, two triangles
 * (face f -> j = floor(f / 2n), k = floor(f / 2) % n); then the start cap fan, then the end cap.
 */
function loft(rings, { flip = false, capA = true, capB = true } = {}) {
  const n = rings[0].length, R = rings.length;
  const pos = [];
  for (const r of rings) for (const p of r) pos.push(p[0], p[1], p[2]);
  const idx = [];
  const tri = (a, b, c) => (flip ? idx.push(a, c, b) : idx.push(a, b, c));
  for (let j = 0; j < R - 1; j++) for (let k = 0; k < n; k++) {
    const a = j * n + k, b = j * n + ((k + 1) % n), c = (j + 1) * n + ((k + 1) % n), d = (j + 1) * n + k;
    tri(a, b, c); tri(a, c, d);
  }
  const cap = (j, first) => {
    let cx = 0, cy = 0, cz = 0;
    for (const p of rings[j]) { cx += p[0]; cy += p[1]; cz += p[2]; }
    const ci = pos.length / 3; pos.push(cx / n, cy / n, cz / n);
    for (let k = 0; k < n; k++) { const a = j * n + k, b = j * n + ((k + 1) % n); if (first) tri(ci, b, a); else tri(ci, a, b); }
  };
  if (capA) cap(0, true);
  if (capB) cap(R - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** Planform [x, z] lying flat, `th` thick (centred on y = 0). */
function flat(pts, th) { const g = slab(pts.map(([x, z]) => [x, -z]), th); g.rotateX(-Math.PI / 2); return g; }
/** Side profile [z, y] standing upright, `th` thick (centred on x = 0). */
function upright(pts, th) { const g = slab(pts.map(([z, y]) => [-z, y]), th); g.rotateY(Math.PI / 2); return g; }
/** Clip a [z, y] polygon to the band y0 <= y <= y1 (Sutherland-Hodgman). */
function clipY(poly, y0, y1) {
  const clip = (P, keep, edge) => {
    const out = [];
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], ka = keep(a[1]), kb = keep(b[1]);
      if (ka) out.push(a);
      if (ka !== kb) { const u = (edge - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * u, edge]); }
    }
    return out;
  };
  const P = clip(poly, (y) => y >= y0, y0);
  return P.length ? clip(P, (y) => y <= y1, y1) : P;
}
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3(), _bs = new THREE.Vector3();
/** Matrix taking a unit geometry along y (centred) to span a..b, `w` wide across and `d` deep (chordwise). */
function rodM(a, b, w, d = w) {
  _by.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _by.length() || 1e-4; _by.multiplyScalar(1 / len);
  _bz.set(0, 0, 1); _bx.crossVectors(_by, _bz);
  if (_bx.lengthSq() < 1e-6) { _bz.set(1, 0, 0); _bx.crossVectors(_by, _bz); }
  _bx.normalize(); _bz.crossVectors(_bx, _by).normalize();
  const m = new THREE.Matrix4().makeBasis(_bx, _by, _bz);
  m.scale(_bs.set(w, len, d));
  m.setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return m;
}

// --- fuselage: superellipse-ish sections, round at the nose, tapering to a knife-edge tail post
const SEC = [[0, 1], [0.42, 0.97], [0.76, 0.87], [0.95, 0.64], [1, 0.36], [1, 0.16], [0.98, -0.5], [0.87, -0.88], [0.5, -1], [0, -1]];
const LOOP = [...SEC, ...SEC.slice(1, -1).reverse().map(([x, y]) => [-x, y])]; // 18 points; edge 4 (and 13) is the cheat line
const FUS = [ // z, half width, bottom, top, roundness
  [1.8, 0.47, -0.19, 0.75, 0.8], [1.52, 0.52, -0.25, 0.86, 0.3], [1.0, 0.53, -0.26, 0.89, 0], [-1.8, 0.53, -0.26, 0.89, 0],
  [-2.45, 0.46, -0.21, 0.86, 0], [-3.05, 0.36, -0.13, 0.8, 0], [-3.55, 0.25, -0.06, 0.73, 0], [-4.0, 0.14, 0.0, 0.65, 0],
  [-4.34, 0.045, 0.04, 0.58, 0],
];
const fusRing = ([z, hw, yb, yt, rd]) => LOOP.map(([ux, uy]) => {
  const a = Math.atan2(ux, uy);
  const x = lerp(ux, Math.sin(a), rd), y = lerp(uy, Math.cos(a), rd);
  return [x * hw, yb + ((y + 1) / 2) * (yt - yb), z];
});

// --- wings: a flat-bottomed airfoil lofted along the span ---------------------------------
const AF = [[0, 0], [0.05, 0.05], [0.25, 0.082], [0.6, 0.055], [1, 0.006], [1, -0.006], [0.6, -0.02], [0.25, -0.03], [0.05, -0.022]];
const AF_TOP = AF.slice(0, 5), AF_BOT = [[0, 0], ...AF.slice(5).reverse()].sort((a, b) => a[0] - b[0]);
const afAt = (tab, f) => {
  for (let i = 1; i < tab.length; i++) if (f <= tab[i][0]) return lerp(tab[i - 1][1], tab[i][1], (f - tab[i - 1][0]) / (tab[i][0] - tab[i - 1][0] || 1));
  return tab[tab.length - 1][1];
};
const wingRing = (x, y, le, chord) => AF.map(([f, t]) => [x, y + t * chord, le - f * chord]);
const UW = { y: 1.45, dih: 0.017, le: 1.95, te: 0.65, cutX: 0.5, cutTE: 1.08, fullX: 0.78, ailIn: 2.37, ailOut: 4.05, hinge: 1.01, span: 4.5 };
const LW = { y: -0.08, dih: 0.044, root: 0.45, le: 1.72, te: 0.52, tip0: 3.6, span: 4.0 };
function tipRound(le, te, u) {
  const c0 = le - te, c = c0 * Math.sqrt(1 - 0.9 * u * u);
  const l = le - (c0 - c) * 0.42;
  return [l, l - c];
}
function upperAt(ax) {
  let le = UW.le, te = UW.te;
  if (ax <= UW.cutX) te = UW.cutTE;
  else if (ax < UW.fullX) te = lerp(UW.cutTE, UW.te, (ax - UW.cutX) / (UW.fullX - UW.cutX));
  if (ax >= UW.ailIn) te = UW.hinge;
  if (ax > UW.ailOut) [le, te] = tipRound(le, te, clamp01((ax - UW.ailOut) / (UW.span - UW.ailOut)));
  return { y: UW.y + ax * UW.dih, le, chord: le - te };
}
function lowerAt(ax) {
  let le = LW.le, te = LW.te;
  if (ax > LW.tip0) [le, te] = tipRound(le, te, clamp01((ax - LW.tip0) / (LW.span - LW.tip0)));
  return { y: LW.y + Math.max(0, ax - LW.root) * LW.dih, le, chord: le - te };
}
/** Surface point on a wing: top (or bottom) height at span x, chord position z. */
function wingY(at, x, z, top) {
  const w = at(Math.abs(x));
  const f = clamp01((w.le - z) / w.chord);
  return w.y + afAt(top ? AF_TOP : AF_BOT, f) * w.chord;
}
const UPPER_X = [0.5, 0.78, 1.3, 1.85, 2.35, 2.37, 2.9, 3.45, 4.05, 4.25, 4.4, 4.5];
const LOWER_X = [0.45, 1.0, 1.55, 2.1, 2.6, 3.1, 3.6, 3.8, 3.93, 4.0];

// ------------------------------------------------------------------------------------
// geometry (built once)
// ------------------------------------------------------------------------------------
let _G = null;
function planeGeo() {
  if (_G) return _G;
  const B = new PropBuilder(); // airframe
  const unitBox = new THREE.BoxGeometry(1, 1, 1), unitWire = new THREE.CylinderGeometry(0.5, 0.5, 1, 3, 1, true), unitRod = new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1, true);

  // --- fuselage --------------------------------------------------------------------------
  {
    const n = LOOP.length, gaps = FUS.length - 1;
    B.addFaces(loft(FUS.map(fusRing)), (cx, cy, cz, nx, ny, nz, f) => {
      const j = Math.floor(f / (2 * n));
      if (j >= gaps) return f < gaps * 2 * n + n ? IRON : RED_D; // firewall, tail post
      const k = Math.floor(f / 2) % n, e = k <= 8 ? k : 17 - k;
      if (e === 4) return CREAM; // the cheat line
      if (j === 0) return METAL; // pressed-metal nose panels behind the cowl
      return e <= 1 || e >= 7 ? RED_D : RED;
    });
  }

  // --- engine: crankcase, seven cylinders, exhaust collector, ring cowl ----------------------
  B.add(lathe([[0.001, 0], [0.19, 0], [0.24, 0.06], [0.24, 0.2], [0.17, 0.27], [0.001, 0.29]], 8), STEEL, M(0, EY, 1.8, Math.PI / 2, 0, 0));
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    const dx = Math.sin(a), dy = Math.cos(a);
    B.add(cyl(0.07, 0.082, 0.24, 5), IRON, M(dx * 0.31, EY + dy * 0.31, 1.99, 0, 0, -a));
    B.add(cyl(0.088, 0.088, 0.09, 5), STEEL, M(dx * 0.47, EY + dy * 0.47, 1.99, 0, 0, -a));
  }
  B.add(torus(0.36, 0.03, 3, 12), IRON, M(0, EY, 1.85));
  for (const s of [1, -1]) {
    B.add(tube([[s * 0.17, EY - 0.31, 1.85], [s * 0.36, -0.08, 1.62], [s * 0.47, -0.17, 1.36]], 0.04, { nu: 5, capStart: 0, capEnd: 0 }), IRON);
  }
  {
    const RING = [[0.55, 0], [0.61, 0.04], [0.64, 0.13], [0.62, 0.22], [0.57, 0.27], [0.53, 0.22], [0.52, 0.06], [0.55, 0]];
    const P = RING.length - 1;
    B.addFaces(lathe(RING, 12), (cx, cy, cz, nx, ny, nz, f) => {
      const e = Math.floor((f % (2 * P)) / 2);
      return e <= 2 ? RED : e <= 4 ? CREAM : DARK;
    }, M(0, EY, 1.93, Math.PI / 2, 0, 0));
  }

  // --- dust hopper with a brass filler cap, venturi under the belly, spray bar on the lower wing
  B.add(upright([[1.74, 0.8], [1.74, 0.98], [1.64, 1.09], [1.2, 1.09], [1.1, 1.0], [1.1, 0.8]], 0.58), HOPPER);
  B.add(plank(0.6, 0.05, 0.66), RED_D, [0, 0.93, 1.42]);
  B.add(cyl(0.1, 0.115, 0.07, 8), BRASS, [0, 1.12, 1.42]);
  B.add(plank(0.2, 0.035, 0.035), BRASS, [0, 1.17, 1.42]);
  B.add(cyl(0.12, 0.05, 0.42, 6), IRON, M(0, -0.32, 0.95, -Math.PI / 2, 0, 0));
  {
    const y = (x) => wingY(lowerAt, x, 0.52, false) - 0.05;
    B.add(tube([[-3.5, y(3.5), 0.44], [-0.5, y(0.5), 0.44], [0.5, y(0.5), 0.44], [3.5, y(3.5), 0.44]], 0.025, { nu: 4, capStart: 0, capEnd: 0 }), STEEL);
    for (const s of [1, -1]) for (let i = 0; i < 6; i++) {
      const x = s * (0.9 + i * 0.5);
      B.add(cone(0.028, 0.08, 4), BRASS, M(x, y(Math.abs(x)) - 0.04, 0.43, Math.PI + 0.5, 0, 0));
    }
  }

  // --- wings -------------------------------------------------------------------------------
  const wing = (xs, at, isUpper) => {
    const rings = xs.map((x) => { const w = at(Math.abs(x)); return wingRing(x, w.y, w.le, w.chord); });
    const n = AF.length, bays = xs.length - 1, tipX = isUpper ? UW.ailOut : LW.tip0;
    B.addFaces(loft(rings, { flip: true }), (cx, cy, cz, nx, ny, nz, f) => {
      const j = Math.floor(f / (2 * n));
      if (j >= bays) return RED; // tip caps
      const k = Math.floor(f / 2) % n;
      const ax = Math.abs((xs[j] + xs[j + 1]) / 2);
      if (ax > tipX) return k <= 4 || k === 8 ? RED : RED_D;
      if (k === 0 || k === 8) return RED_L; // painted leading edge
      if (k >= 5) return WING_U;
      if (!isUpper && ax < 1.0 && k <= 3) return 0x5a524a; // wing walk by the cockpit
      const rank = (isUpper ? UPPER_X : LOWER_X).findIndex((v) => v > ax);
      return rank % 2 ? WING : WING_B;
    });
  };
  const up = []; for (let i = UPPER_X.length - 1; i >= 0; i--) up.push(-UPPER_X[i]); for (const x of UPPER_X) up.push(x);
  wing(up, upperAt, true);
  wing(LOWER_X.map((x) => -x).reverse(), lowerAt, false);
  wing(LOWER_X, lowerAt, false);
  // patches on the fabric (a rickety plane: everyone has put a foot through it once)
  for (const [x, z, w, d, c, upper] of [[1.6, 1.3, 0.34, 0.3, 0xd2bd85, 1], [-3.15, 1.6, 0.28, 0.24, 0x7f9fb0, 1], [2.35, 1.0, 0.3, 0.26, 0xc39a6a, 0], [-1.25, 1.62, 0.22, 0.2, 0xa8b68a, 1]]) {
    const at = upper ? upperAt : lowerAt;
    B.add(plank(w, 0.012, d), c, M(x, wingY(at, x, z, true) + 0.004, z, -0.06, 0, 0));
  }

  // --- struts and wires ------------------------------------------------------------------------
  for (const s of [1, -1]) {
    // cabane: steel tubes from the fuselage shoulders up to the centre section
    const f0 = [s * 0.3, 0.83, 1.72], f1 = [s * 0.4, 1.45, 1.72], r0 = [s * 0.3, 0.83, 1.18], r1 = [s * 0.4, 1.45, 1.18];
    B.add(unitRod, IRON, rodM(f0, f1, 0.045)); B.add(unitRod, IRON, rodM(r0, r1, 0.045)); B.add(unitRod, IRON, rodM(r0, f1, 0.04));
    // interplane N-struts at 2.9 m, wooden and streamlined
    const x = s * 2.9;
    const uF = [x, wingY(upperAt, x, 1.74, false) + 0.02, 1.74], uR = [x, wingY(upperAt, x, 1.27, false) + 0.02, 1.27];
    const lF = [x, wingY(lowerAt, x, 1.45, true) - 0.02, 1.45], lR = [x, wingY(lowerAt, x, 0.88, true) - 0.02, 0.88];
    B.add(unitBox, WOOD, rodM(lF, uF, 0.04, 0.1)); B.add(unitBox, WOOD, rodM(lR, uR, 0.04, 0.1)); B.add(unitBox, WOOD_D, rodM(lR, uF, 0.035, 0.08));
    // flying and landing wires
    const lowRoot = (z) => [s * 0.52, wingY(lowerAt, 0.52, z, true), z], upRoot = (z) => [s * 0.42, wingY(upperAt, 0.42, z, false), z];
    B.add(unitWire, IRON, rodM(lowRoot(1.5), [x, uF[1], 1.7], 0.016));
    B.add(unitWire, IRON, rodM(lowRoot(1.0), [x, uR[1], 1.3], 0.016));
    B.add(unitWire, IRON, rodM(upRoot(1.62), [x, lF[1], 1.48], 0.016));
    B.add(unitWire, IRON, rodM(upRoot(1.2), [x, lR[1], 0.92], 0.016));
    // main gear shock-strut sleeves, with a cream bungee wrap (the rods slide inside, see gear)
    const W = [s * 0.6, -0.1, 1.36], A = [s * 0.86, AXLE_Y, AXLE_Z];
    const at = (u) => [lerp(W[0], A[0], u), lerp(W[1], A[1], u), lerp(W[2], A[2], u)];
    B.add(unitRod, IRON, rodM(W, at(0.56), 0.075));
    B.add(unitRod, CREAM, rodM(at(0.22), at(0.42), 0.1));
  }

  // --- tail: stabiliser, fin, tail wheel, a lucky horseshoe ------------------------------------
  B.add(flat([[-1.55, -4.18], [-1.62, -3.98], [-1.5, -3.76], [-0.95, -3.58], [-0.35, -3.48], [0.35, -3.48], [0.95, -3.58], [1.5, -3.76], [1.62, -3.98], [1.55, -4.18]], 0.06), WING, [0, 0.52, 0]);
  B.add(upright([[-3.42, 0.66], [-3.7, 0.9], [-3.98, 1.25], [-4.12, 1.42], [-4.2, 1.46], [-4.2, 0.56]], 0.06), RED);
  for (const s of [1, -1]) B.add(torus(0.1, 0.022, 3, 8, Math.PI * 1.4), STEEL, M(s * 0.036, 0.98, -3.93, 0, Math.PI / 2, -Math.PI / 2 - Math.PI * 0.7));
  B.add(unitBox, IRON, rodM([0, 0.08, -3.98], [0, TAIL_Y + 0.06, TAIL_Z + 0.02], 0.07, 0.025));
  for (const s of [1, -1]) B.add(plank(0.015, 0.12, 0.05), IRON, [s * 0.05, TAIL_Y + 0.05, TAIL_Z]);
  B.add(torus(TAIL_R - 0.035, 0.035, 4, 8), TIRE, M(0, TAIL_Y, TAIL_Z, 0, Math.PI / 2, 0));
  B.add(cyl(0.05, 0.05, 0.08, 6), BRASS, M(0, TAIL_Y, TAIL_Z, 0, 0, Math.PI / 2));

  // --- cockpits: padded leather rims round dark openings; windscreens --------------------------
  for (const { z, r } of COCKPITS) {
    B.add(new THREE.CircleGeometry(r - 0.02, 10), DARK, M(0, DECK_RIM - 0.02, z, -Math.PI / 2, 0, 0));
    B.add(cyl(r, r, 0.15, 10, true), LEATHER_D, [0, DECK_RIM - 0.08, z]);
    B.add(torus(r, 0.04, 3, 10), LEATHER, M(0, DECK_RIM, z, Math.PI / 2, 0, 0));
  }
  const screens = [];
  for (const [z, w, h] of [[COCKPITS[0].z + COCKPITS[0].r + 0.02, 0.46, 0.22], [COCKPITS[1].z + COCKPITS[1].r + 0.02, 0.38, 0.17]]) {
    const tilt = 0.5, base = [0, DECK_RIM + 0.01, z];
    const top = [0, base[1] + Math.cos(tilt) * h, z - Math.sin(tilt) * h];
    for (const s of [1, -1]) B.add(unitBox, BRASS, rodM([s * w / 2, base[1], base[2]], [s * w / 2, top[1], top[2]], 0.025, 0.025));
    B.add(unitBox, BRASS, rodM([w / 2, top[1], top[2]], [-w / 2, top[1], top[2]], 0.025, 0.025));
    screens.push({ w, h, tilt, c: [0, (base[1] + top[1]) / 2, (base[2] + top[2]) / 2] });
  }

  // --- the Golden Egg's basket hatch, a bedroll and a lasso ------------------------------------
  {
    // the straw bed sits just above the deck skin (0.874 here) so it shows inside the rim
    const BASK = [[0.29, 0.8], [0.335, 0.88], [0.35, 0.965], [0.32, 0.975], [0.3, 0.935], [0.28, 0.9], [0.001, 0.9]];
    const P = BASK.length - 1;
    B.addFaces(lathe(BASK, 10), (cx, cy, cz, nx, ny, nz, f) => {
      const i = Math.floor(f / (2 * P)), e = Math.floor((f % (2 * P)) / 2);
      if (e === P - 1) return STRAW;
      if (e === 2) return 0xcfa268;
      return (i + e) % 2 ? WICKER : WICKER_D;
    }, [0, 0, BASKET_Z]);
    for (let i = 0; i < 12; i++) { // straw poking out over the rim
      const a = (i / 12) * TAU + 0.3 + rnd(i + 3) * 0.3, lean = 0.6 + rnd(i) * 0.35;
      B.add(cone(0.04, 0.17 + rnd(i) * 0.07, 3), [STRAW, 0xd8b45a, 0xf2dc8c][i % 3], M(Math.sin(a) * 0.25, 0.89, BASKET_Z + Math.cos(a) * 0.25, Math.cos(a) * lean, 0, -Math.sin(a) * lean));
    }
    B.add(torus(0.37, 0.03, 3, 10), LEATHER_D, M(0, 0.9, BASKET_Z, Math.PI / 2, 0, 0));
  }
  B.addFaces(cyl(0.1, 0.1, 0.62, 8), (cx, cy) => (Math.floor((cy + 0.31) / 0.124) % 2 ? RED : CREAM), M(0, 0.9, -2.8, 0, 0, Math.PI / 2));
  for (const s of [1, -1]) B.add(plank(0.035, 0.215, 0.215), LEATHER, [s * 0.19, 0.9, -2.8]);
  B.add(torus(0.15, 0.022, 3, 8), ROPE, M(0.545, 0.5, 0.02, 0, Math.PI / 2, 0));
  B.add(torus(0.12, 0.02, 3, 8), ROPE, M(0.55, 0.47, 0.0, 0, Math.PI / 2, 0));

  // --- gear legs (move with the gear stroke; their tops slide into the fuselage) ---------------
  const Gr = new PropBuilder();
  for (const s of [1, -1]) {
    const A = [s * 0.86, AXLE_Y, AXLE_Z];
    Gr.add(unitBox, IRON, rodM([s * 0.27, -0.12, 1.62], A, 0.055, 0.055));
    Gr.add(unitBox, IRON, rodM([s * 0.27, -0.12, 0.82], A, 0.055, 0.055));
    const W = [s * 0.6, -0.1, 1.36];
    Gr.add(unitRod, STEEL, rodM([lerp(W[0], A[0], 0.36), lerp(W[1], A[1], 0.36), lerp(W[2], A[2], 0.36)], A, 0.04));
  }
  Gr.add(unitBox, IRON, rodM([-0.86, AXLE_Y, AXLE_Z], [0.86, AXLE_Y, AXLE_Z], 0.06, 0.04));
  // --- main wheels (one mesh spinning about the axle line) -----------------------------------
  const Wh = new PropBuilder();
  for (const s of [1, -1]) {
    Wh.add(torus(WHEEL_R - 0.105, 0.105, 5, 10), TIRE, M(s * WHEEL_X, 0, 0, 0, Math.PI / 2, 0));
    Wh.addFaces(cyl(0.26, 0.26, 0.15, 8), (cx, cy, cz) => (Math.floor((Math.atan2(cx, cz) + Math.PI) / (Math.PI / 4) + 0.5) % 2 ? RED : CREAM), M(s * WHEEL_X, 0, 0, 0, 0, Math.PI / 2));
    Wh.add(cone(0.075, 0.1, 6), BRASS, M(s * (WHEEL_X + 0.11), 0, 0, 0, 0, -s * Math.PI / 2));
  }

  // --- prop (hub at the origin, spins about z) ----------------------------------------------
  const Pr = new PropBuilder();
  const BLADE = [[-0.035, 0.1], [-0.07, 0.3], [-0.085, 0.55], [-0.07, 0.85], [-0.045, 0.97], [0, 1.0], [0.045, 0.97], [0.07, 0.85], [0.085, 0.55], [0.07, 0.3], [0.035, 0.1]];
  for (const k of [0, 1]) Pr.addFaces(slab(BLADE, 0.035), (cx, cy) => (cy > 0.86 ? TIP : PROP_WOOD), M(0, 0, 0, 0, 0, k * Math.PI).multiply(M(0, 0, 0, 0, 0.38, 0)));
  Pr.add(cyl(0.1, 0.1, 0.16, 8), STEEL, M(0, 0, -0.02, Math.PI / 2, 0, 0));
  {
    const SP = [[0.15, 0], [0.145, 0.08], [0.1, 0.17], [0.045, 0.22], [0.001, 0.235]];
    Pr.addFaces(lathe(SP, 8), (cx, cy, cz, nx, ny, nz, f) => (Math.floor((f % 8) / 2) >= 3 ? CREAM : RED), M(0, 0, 0.03, Math.PI / 2, 0, 0));
  }

  // --- moving surfaces, each built round its hinge -------------------------------------------
  const ail = new PropBuilder();
  ail.add(flat([[-0.82, 0], [0.82, 0], [0.82, -0.33], [0.78, -0.36], [-0.78, -0.36], [-0.82, -0.33]], 0.035), WING_B);
  ail.add(plank(1.6, 0.04, 0.03), RED_L, [0, 0, -0.36]);
  const El = new PropBuilder();
  for (const s of [1, -1]) El.add(flat([[0.1, 0], [1.55, 0], [1.6, -0.14], [1.48, -0.34], [1.1, -0.42], [0.33, -0.42]].map(([x, z]) => [s * x, z]), 0.045), WING_B);
  const Ru = new PropBuilder();
  {
    const RUD = [[0, 1.5], [-0.16, 1.56], [-0.36, 1.5], [-0.5, 1.28], [-0.55, 0.9], [-0.53, 0.42], [-0.44, 0.14], [-0.26, 0.06], [0, 0.06]];
    const bands = [0.06, 0.42, 0.72, 1.02, 1.3, 1.57];
    for (let i = 0; i < bands.length - 1; i++) {
      const P = clipY(RUD, bands[i], bands[i + 1]);
      if (P.length >= 3) Ru.add(upright(P, 0.05), i % 2 ? CREAM : RED);
    }
  }
  // --- cargo straps (shown while the egg is aboard) -------------------------------------------
  const St = new PropBuilder();
  for (const ax of [0, 1]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const ph = -1.72 + (3.44 * i) / 8, h = Math.sin(ph) * 0.29, v = Math.cos(ph) * 0.39;
      pts.push(ax ? [h, EGG_Y + v, BASKET_Z] : [0, EGG_Y + v, BASKET_Z + h]);
    }
    St.add(tube(pts, 0.016, { nu: 3, sx: 2.6, capStart: 0, capEnd: 0 }), LEATHER);
  }
  St.add(plank(0.1, 0.03, 0.1), BRASS, [0, EGG_Y + 0.4, BASKET_Z]);

  // --- glass (plain geometry, own material) ----------------------------------------------------
  const glass = [];
  for (const sc of screens) {
    const g = new THREE.PlaneGeometry(sc.w - 0.03, sc.h - 0.02);
    g.rotateX(-sc.tilt); g.translate(sc.c[0], sc.c[1], sc.c[2]);
    glass.push(g);
  }
  const glassGeo = mergePlain(glass);

  // --- lettering on both flanks ----------------------------------------------------------------
  const sb = new SignBuilder();
  const SX = 0.536, SY = 0.215, SZ = -0.95;
  sb.quad(1.4, 0.35, [0, 0.5, 1, 1], M(SX, SY, SZ, 0, Math.PI / 2, -0.028, 1, 1, 1, 'ZYX')); // tilted to lie on the flank facet
  sb.quad(1.4, 0.35, [0, 0.5, 1, 1], M(-SX, SY, SZ, 0, -Math.PI / 2, 0.028, 1, 1, 1, 'ZYX'));

  _G = {
    body: B.build(), legs: Gr.build(), wheels: Wh.build(), prop: Pr.build(), aileron: ail.build(), elevator: El.build(), rudder: Ru.build(),
    straps: St.build(), glass: glassGeo, sign: sb.build(), disc: new THREE.CircleGeometry(PROP_R + 0.02, 24),
  };
  _G.tris = B.triangles + Gr.triangles + Wh.triangles + Pr.triangles + ail.triangles * 2 + El.triangles + Ru.triangles + St.triangles + 4 + 4 + 24;
  _G.parts = { airframe: B.triangles, legs: Gr.triangles, wheels: Wh.triangles, prop: Pr.triangles, ailerons: ail.triangles * 2, elevator: El.triangles, rudder: Ru.triangles, straps: St.triangles };
  unitBox.dispose(); unitWire.dispose(); unitRod.dispose();
  return _G;
}
function mergePlain(list) {
  const pos = [], nor = [], idx = [];
  let base = 0;
  for (const g of list) {
    const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); }
    for (const i of g.index.array) idx.push(base + i);
    base += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  out.computeBoundingSphere();
  return out;
}

// --- shared materials -------------------------------------------------------------------------
let _glassMat = null, _discTex, _puffGeo = null, _puffMat = null;
function glassMaterial() {
  return _glassMat || (_glassMat = new THREE.MeshLambertMaterial({ color: 0xd8eef4, emissive: 0x2a3a40, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }));
}
function discTexture() {
  if (_discTex !== undefined) return _discTex;
  if (typeof document === 'undefined') return (_discTex = null);
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(110,80,52,0)'); grd.addColorStop(0.18, 'rgba(110,80,52,0.12)'); grd.addColorStop(0.55, 'rgba(126,90,58,0.42)');
  grd.addColorStop(0.83, 'rgba(126,90,58,0.38)'); grd.addColorStop(0.87, 'rgba(242,196,58,0.9)'); grd.addColorStop(0.96, 'rgba(242,196,58,0.75)'); grd.addColorStop(1, 'rgba(242,196,58,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  _discTex = new THREE.CanvasTexture(c);
  _discTex.colorSpace = THREE.SRGBColorSpace;
  return _discTex;
}
function signMat() {
  return signMaterial('plane:dustdevil', (ctx) => {
    ctx.font = RYE(78); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = 10; ctx.strokeStyle = '#5a1a10'; ctx.strokeText('DUST DEVIL', 256, 68, 480);
    ctx.fillStyle = '#f4e4b8'; ctx.fillText('DUST DEVIL', 256, 68, 480);
  }, { alphaTest: 0.5 });
}

// ------------------------------------------------------------------------------------
// the factory
// ------------------------------------------------------------------------------------
const _e = new THREE.Euler(), _m4 = new THREE.Matrix4(), _pp = new THREE.Vector3(), _qq = new THREE.Quaternion(), _ss = new THREE.Vector3();
const PUFF_AXIS = new THREE.Vector3(0.4, 1, 0.3).normalize();
const _white = new THREE.Color(0xf2ede4), _dark = new THREE.Color(0x4a4440), _smoke = new THREE.Color(0x2e2a28), _pc = new THREE.Color();

export function createPlane() {
  const G = planeGeo();
  const mat = propMaterial();
  const root = new THREE.Group();
  root.name = 'plane';
  const body = new THREE.Group(); body.name = 'airframe';
  root.add(body);
  const mk = (geo, parent, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m; };
  mk(G.body, body);
  const sm = signMat();
  const sign = signMesh(G.sign, sm);
  if (sign) body.add(sign);
  const glass = new THREE.Mesh(G.glass, glassMaterial()); glass.renderOrder = 2; body.add(glass);

  // gear: legs and wheels ride the stroke; the wheels spin about the axle line
  const gear = new THREE.Group(); gear.name = 'gear'; body.add(gear);
  mk(G.legs, gear);
  const wheels = mk(G.wheels, gear); wheels.position.set(0, AXLE_Y, AXLE_Z);

  // prop and its blur
  const prop = new THREE.Group(); prop.position.set(0, EY, PROP_Z); body.add(prop);
  const blades = mk(G.prop, prop);
  const tex = discTexture();
  const discMat = new THREE.MeshBasicMaterial({ map: tex, color: tex ? 0xffffff : 0xb09a78, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const disc = new THREE.Mesh(G.disc, discMat); disc.position.set(0, EY, PROP_Z + 0.05); disc.visible = false; disc.renderOrder = 3; body.add(disc);

  // control surfaces on their hinge lines
  const hinge = (x, y, z, geo) => { const p = new THREE.Group(); p.position.set(x, y, z); body.add(p); mk(geo, p); return p; };
  const ailX = (UW.ailIn + UW.ailOut) / 2;
  const ailL = hinge(ailX, UW.y + ailX * UW.dih, UW.hinge, G.aileron);
  const ailR = hinge(-ailX, UW.y + ailX * UW.dih, UW.hinge, G.aileron);
  const elevator = hinge(0, 0.52, -4.18, G.elevator);
  const rudder = hinge(0, 0, -4.2, G.rudder);

  // the egg: straps appear once something is parented to `cargo`
  const straps = mk(G.straps, body); straps.visible = false;
  const cargo = new THREE.Group(); cargo.name = 'cargo'; cargo.position.set(0, EGG_Y, BASKET_Z); body.add(cargo);
  // seat anchors on the seat surfaces (riders' feet origin), exactly PLANE.SEATS
  const seats = PLANE.SEATS.map((s, i) => { const a = new THREE.Group(); a.name = `seat${i}`; a.position.set(s[0], s[1], s[2]); body.add(a); return a; });

  // exhaust puffs (and smoke from a wreck): a small pool of instances, no allocation
  if (!_puffGeo) {
    _puffGeo = ico(0.16, 0); // 20 faceted tris: up to 12 alive
    _puffMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x2a2622, transparent: true, opacity: 0.7, depthWrite: false, flatShading: true });
  }
  const NP = 12;
  const puffs = new THREE.InstancedMesh(_puffGeo, _puffMat, NP);
  puffs.frustumCulled = false; puffs.castShadow = false; puffs.visible = false;
  for (let i = 0; i < NP; i++) { puffs.setMatrixAt(i, _m4.makeScale(0, 0, 0)); puffs.setColorAt(i, _white); }
  root.add(puffs);
  const life = new Float32Array(NP).fill(-1), span = new Float32Array(NP), size = new Float32Array(NP), px = new Float32Array(NP * 3), pv = new Float32Array(NP * 3);
  let next = 0;
  const emit = (x, y, z, vx, vy, vz, L, sc, c) => {
    const i = next; next = (next + 1) % NP;
    life[i] = 0; span[i] = L; size[i] = sc;
    px[i * 3] = x; px[i * 3 + 1] = y; px[i * 3 + 2] = z; pv[i * 3] = vx; pv[i * 3 + 1] = vy; pv[i * 3 + 2] = vz;
    puffs.setColorAt(i, c); puffs.instanceColor.needsUpdate = true;
  };

  let t0 = 0, first = true, lastP = 0, lastR = 0, lastY = 0, lastH = 0, pRate = 0, rRate = 0, yRate = 0, vy = 0;
  let rpm = 0, propAng = rnd(7) * TAU, wasEngine = false, cough = 0, emitT = 0, side = 1, smokeT = 0;
  let relP = REST_PITCH, wasAir = false, squat = 0, squatV = 0, wheelAng = 0, wheelRate = 0;
  let elevS = 0, ailS = 0, rudS = 0;

  return {
    root, seats, cargo, height: 2.6,
    update(dt, s) {
      dt = clamp(fin(dt, 0), 0, 0.1);
      s = s || {};
      const t = fin(s.t, (t0 += dt));
      const thr = clamp01(fin(s.throttle, 0));
      const speed = Math.max(0, fin(s.speed, 0));
      const air = !!s.air, wrecked = !!s.wrecked;
      _e.setFromQuaternion(root.quaternion, 'YXZ');
      const pitch = Number.isFinite(s.pitch) ? s.pitch : -_e.x, roll = Number.isFinite(s.roll) ? s.roll : -_e.z, yaw = _e.y;
      const h = root.position.y;
      if (first) { first = false; lastP = pitch; lastR = roll; lastY = yaw; lastH = h; }
      if (dt > 0) {
        pRate = damp(pRate, clamp((pitch - lastP) / dt, -3, 3), 8, dt);
        rRate = damp(rRate, clamp(wrapAngle(roll - lastR) / dt, -4, 4), 8, dt);
        yRate = damp(yRate, clamp(wrapAngle(yaw - lastY) / dt, -3, 3), 8, dt);
        vy = clamp((h - lastH) / dt, -30, 30);
      }
      lastP = pitch; lastR = roll; lastY = yaw; lastH = h;

      // engine: idles at a slow chug, spools with throttle; coughs into life, coasts to a stop
      const engine = !wrecked && (s.engine !== undefined ? !!s.engine : (thr > 0.02 || air || speed > 0.6));
      if (engine && !wasEngine) {
        cough = 0.7;
        for (let i = 0; i < 3; i++) emit(0.47 * (i % 2 ? 1 : -1), -0.17, 1.36, (i % 2 ? 1 : -1) * 0.5, 0.5, -0.6, 1.0, 1.25, _dark);
      }
      wasEngine = engine;
      cough = Math.max(0, cough - dt);
      rpm = damp(rpm, engine ? 10 + thr * 38 : 0, engine ? 1.8 : 0.7, dt);
      propAng = (propAng + rpm * dt) % TAU;
      prop.rotation.z = -propAng + (cough > 0 ? Math.sin(t * 31) * 0.15 * cough : 0);
      const blur = clamp01((rpm - 16) / 18);
      blades.visible = rpm < 34;
      disc.visible = blur > 0.01;
      discMat.opacity = blur * 0.6;

      // gear: the sim keeps the origin GEAR above the ground whatever the attitude; follow the
      // ground-relative pitch it settles to (tail down below 6 m/s, level on the take-off run)
      if (!air) relP += clamp((speed < 6 ? REST_PITCH : 0) - relP, -1.2 * dt, 1.2 * dt);
      const strokeT = air ? -0.09 : axleY(relP) - AXLE_Y;
      if (wasAir && !air) squatV += clamp(-vy * 0.2, 0, 1.2) + 0.12;
      wasAir = air;
      squatV += (-squat * 160 - squatV * 13) * dt;
      squat = clamp(squat + squatV * dt, -0.06, 0.14);
      const rumble = air ? 0 : (Math.sin(t * 21.3) * 0.5 + Math.sin(t * 33.7) * 0.3 + Math.sin(t * 12.1) * 0.2) * 0.012 * clamp01(speed / 10);
      body.position.y = -squat + rumble;
      gear.position.y = clamp(strokeT + squat - rumble, -0.12, 0.22); // the wheels stay planted while the airframe moves
      wheelRate = air ? damp(wheelRate, 0, 0.6, dt) : speed / WHEEL_R;
      wheelAng = (wheelAng + wheelRate * dt) % TAU;
      wheels.rotation.x = wheelAng;

      // the whole airframe shudders with the engine (most at idle), buffets near the stall
      const shake = (engine ? lerp(1, 0.35, thr) * (air ? 0.4 : 1) + cough * 2.5 : 0) + (air ? clamp01(fin(s.stall, 0)) * 2 : 0);
      body.rotation.x = Math.sin(t * 37.3) * 0.0022 * shake;
      body.rotation.z = Math.sin(t * 43.1 + 1) * 0.0035 * shake;

      // control surfaces: deflect with what the pilot is doing (rates), droop when parked
      const parked = !engine && !air;
      const elevT = parked ? -0.16 : clamp(pRate * 0.6 + (air ? pitch * 0.2 : 0), -0.45, 0.45);
      const ailT = parked ? 0.07 : clamp(rRate * 0.28 + roll * 0.12, -0.4, 0.4);
      const rudT = parked ? 0.12 : clamp(-yRate * 0.5, -0.45, 0.45);
      elevS = damp(elevS, elevT, 7, dt); ailS = damp(ailS, ailT, 7, dt); rudS = damp(rudS, rudT, 7, dt);
      const wash = engine && !air ? 0.03 * (0.5 + thr) : 0; // prop wash flutter on the ground
      elevator.rotation.x = elevS + Math.sin(t * 14.3) * wash;
      ailL.rotation.x = ailS + Math.sin(t * 12.1) * wash * 0.6;
      ailR.rotation.x = -ailS + Math.sin(t * 12.9 + 1) * wash * 0.6;
      rudder.rotation.y = rudS + Math.sin(t * 11.3) * wash * 0.5;

      straps.visible = cargo.children.length > 0;

      // exhaust puffs from alternate stubs; black smoke from a wreck
      if (engine && dt > 0) {
        emitT += dt;
        const every = lerp(0.34, 0.09, thr) * (cough > 0 ? 0.5 : 1);
        if (emitT >= every) {
          emitT = 0; side = -side;
          const c = _pc.copy(_white).lerp(_dark, cough > 0 ? 0.8 : thr * 0.25);
          emit(side * 0.47, -0.17, 1.36, side * (0.4 + rnd(t * 3.1) * 0.3), 0.25 + rnd(t * 7.7) * 0.3, -0.9, 0.95 / (1 + speed * 0.08), lerp(1.1, 0.7, thr), c);
        }
      }
      if (wrecked && dt > 0) {
        smokeT += dt;
        if (smokeT >= 0.22) { smokeT = 0; emit((rnd(t) - 0.5) * 0.3, 0.75, 1.9, (rnd(t * 1.3) - 0.5) * 0.3, 1.1, -0.15, 2.4, 1.8, _smoke); }
      }
      let alive = false;
      for (let i = 0; i < NP; i++) {
        if (life[i] < 0) continue;
        life[i] += dt;
        const L = life[i] / span[i];
        if (L >= 1) { life[i] = -1; puffs.setMatrixAt(i, _m4.makeScale(0, 0, 0)); continue; }
        alive = true;
        // the plane leaves its smoke behind it
        px[i * 3] += pv[i * 3] * dt; px[i * 3 + 1] += pv[i * 3 + 1] * dt; px[i * 3 + 2] += (pv[i * 3 + 2] - speed * 0.9) * dt;
        const sc = (Math.sin(Math.min(1, L * 1.6) * Math.PI * 0.5) * (1 - L * L) * 1.4 + 0.05) * size[i];
        _pp.set(px[i * 3], px[i * 3 + 1], px[i * 3 + 2]); _ss.setScalar(sc);
        _qq.setFromAxisAngle(PUFF_AXIS, L * 2 + i);
        puffs.setMatrixAt(i, _m4.compose(_pp, _qq, _ss));
      }
      puffs.visible = alive;
      if (alive) puffs.instanceMatrix.needsUpdate = true;
    },
    dispose() { puffs.dispose(); discMat.dispose(); },
  };
}

export function planeStats() { const G = planeGeo(); return { tris: G.tris, ...G.parts }; }
