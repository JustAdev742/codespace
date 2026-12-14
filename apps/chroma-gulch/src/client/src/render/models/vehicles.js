// The buggy (the horse and the plane live in horse.js and plane.js). Built in the physics body's
// frame (origin at the body centre, +z forward, +x LEFT, as in src/shared/physics/buggy.js),
// flat-shaded vertex colours on the shared prop material. Geometry is cached at module level; an
// instance only creates its meshes, pivots and a little animation state.
import * as THREE from 'three';
import { propMaterial } from '../materials.js';
import { BUGGY } from '../../../../shared/physics/buggy.js';
import { TAU, clamp, lerp, damp, fin, tube, torus, cone, cyl, ico, slab, M } from './kit.js';
import { PropBuilder, plank, band, rnd } from './propkit.js';

const WOOD = 0x9a6b40, WOOD_D = 0x6b4630, WOOD_P = 0xc49a62, IRON = 0x4a4644, RED = 0xb5412f, RED_D = 0x8e2f22,
  CREAM = 0xf0deb0, BRASS = 0xc9a34a, LEATHER = 0x7a3b24, CANVAS = 0xe2d3aa, TIRE = 0x2e2826, SPOKE = 0xe2b44a, STRAW = 0xe8c86a, IVORY = 0xf2e8d0;

// ------------------------------------------------------------------------------------
// the buggy
// ------------------------------------------------------------------------------------
const CRATE_IN = { x: 0.66, z: 0.42 }; // interior half-extents of the crate (1.32 x 0.84 m)
const REAR_SEAT = { x: 0.9, y: 0.45, z: -1.22 }; // jump seats on the rear fenders (riders face backwards)
// steering wheel hub: where a seated driver's hands meet (measured from the chameleon rig, mount 1)
const STEER_HUB = [0.45, 0.72, 0.68], STEER_TILT = 0.58;
let _buggy = null;
function buggyGeo() {
  if (_buggy) return _buggy;
  const B = new PropBuilder(), E = new PropBuilder(), Wh = new PropBuilder(), Sw = new PropBuilder(), L = new PropBuilder();
  const R = BUGGY.RADIUS;
  const wonk = (i) => (rnd(i) - 0.5) * 0.04;

  // --- chassis and floor ---------------------------------------------------------------
  for (const sx of [1, -1]) B.add(plank(0.12, 0.14, 3.15), WOOD_D, [sx * 0.6, -0.3, 0]);
  for (const z of [1.25, 0.2, -0.75, -1.45]) B.add(plank(1.32, 0.1, 0.12), WOOD_D, [0, -0.3, z]); // cross members
  for (let i = 0; i < 6; i++) B.add(plank(0.21, 0.05, 0.62), i % 2 ? WOOD : WOOD_P, [-0.55 + i * 0.22, 0.005, 0.66, 0, wonk(i), 0]); // footboards (top at y 0.03)
  B.add(plank(1.32, 0.22, 0.05), WOOD_D, [0, -0.1, 0.36]); // riser under the footboards
  // --- the bed: a red-painted box under the crate, with cream trim -----------------------
  B.add(plank(1.38, 0.5, 1.2), RED, [0, 0.03, -0.95]);
  B.add(plank(1.44, 0.06, 1.26), CREAM, [0, 0.29, -0.95]); // deck lip
  for (const sx of [1, -1]) B.add(plank(0.02, 0.05, 1.18), CREAM, [sx * 0.7, 0.12, -0.95]); // pinstripes
  B.add(plank(1.38, 0.05, 0.02), CREAM, [0, 0.12, -1.56]);
  // --- cockpit sides: red boards with a cream cap, iron corner straps --------------------
  for (const sx of [1, -1]) {
    B.add(plank(0.07, 0.46, 1.3), RED, [sx * 0.7, 0.0, 0.2]);
    B.add(plank(0.11, 0.05, 1.34), CREAM, [sx * 0.7, 0.25, 0.2]);
    for (const z of [-0.42, 0.82]) B.add(plank(0.09, 0.48, 0.05), IRON, [sx * 0.71, 0.0, z]);
    B.add(plank(0.075, 0.03, 1.26), RED_D, [sx * 0.7, -0.07, 0.2]); // board seams
    B.add(plank(0.075, 0.03, 1.26), RED_D, [sx * 0.7, 0.09, 0.2]);
    // running board / step
    B.add(plank(0.26, 0.05, 1.0), WOOD_D, [sx * 0.86, -0.36, 0.08]);
    // grab rail for the shotgun rider's hand, from the cage upright to a post by the dash
    B.add(tube([[sx * 0.72, 0.62, -0.1], [sx * 0.74, 0.64, 0.3], [sx * 0.73, 0.62, 0.72], [sx * 0.71, 0.25, 0.8]], 0.022, { nu: 5, capStart: 0, capEnd: 0 }), IRON);
  }
  // a shovel strapped along the left side, a canteen hung on the right
  B.add(plank(0.03, 0.05, 0.9), WOOD_P, [0.76, 0.08, 0.15]);
  B.add(plank(0.02, 0.2, 0.22), 0x8a8a86, [0.765, 0.08, 0.66, 0, 0, 0]);
  B.add(plank(0.02, 0.06, 0.14), WOOD_P, [0.765, 0.08, -0.34]);
  for (const z of [-0.1, 0.4]) B.add(plank(0.05, 0.1, 0.03), LEATHER, [0.75, 0.08, z]);
  B.add(cyl(0.11, 0.11, 0.07, 8), 0x6b7a5a, M(-0.78, 0.02, 0.5, 0, 0, Math.PI / 2));
  B.add(cyl(0.02, 0.025, 0.05, 6), BRASS, [-0.78, 0.14, 0.5]);
  // --- the driver's bench: leather cushion on a box, tall slatted backrest ----------------
  B.add(plank(1.32, 0.34, 0.42), WOOD_D, [0, 0.07, 0.25]);
  B.add(plank(1.34, 0.1, 0.48), LEATHER, [0, 0.27, 0.25]); // seat top at y = 0.32
  for (const sx of [0.33, -0.33]) B.add(plank(0.6, 0.02, 0.4), 0x8e4a2e, [sx, 0.325, 0.25]);
  B.add(plank(1.36, 0.52, 0.09), LEATHER, [0, 0.6, 0.0, -0.16, 0, 0]);
  B.add(plank(1.42, 0.07, 0.12), WOOD_D, [0, 0.88, -0.05, -0.16, 0, 0]);
  // --- the dashboard (a cream footboard-dash) and the steering column --------------------------
  B.add(plank(1.3, 0.5, 0.06), CREAM, [0, 0.2, 0.93, -0.12, 0, 0]);
  B.add(plank(1.34, 0.05, 0.1), WOOD_D, [0, 0.46, 0.9, -0.12, 0, 0]);
  B.add(cyl(0.075, 0.075, 0.03, 10), BRASS, [-0.25, 0.3, 0.9, Math.PI / 2 - 0.12, 0, 0]); // gauge
  B.add(cyl(0.055, 0.055, 0.03, 8), 0xf8f0dc, [-0.25, 0.3, 0.905, Math.PI / 2 - 0.12, 0, 0]);
  B.add(tube([STEER_HUB, [STEER_HUB[0], STEER_HUB[1] - 0.26, STEER_HUB[2] + 0.4]], 0.03, { nu: 6, capStart: 0, capEnd: 0 }), IRON);
  // --- fenders over all four wheels (clear of full compression) -----------------------------
  for (const [wx, , wz] of BUGGY.WHEELS) {
    const sx = Math.sign(wx);
    const cy = BUGGY.WHEELS[0][1] - BUGGY.REST + BUGGY.TRAVEL + 0.02; // wheel centre at full bump
    B.add(band(R + 0.06, R + 0.12, 0.15, Math.PI - 0.15, 0.34, 9), wz > 0 ? RED : RED_D, M(wx, cy, wz, 0, -Math.PI / 2, 0));
    B.add(plank(0.2, 0.05, 0.05), IRON, [sx * 0.68, cy + R + 0.02, wz]); // bracket to the body
  }
  // --- roll cage (follows the physics hull points) -------------------------------------------
  const hoop = (z, y0) => tube([[0.72, y0, z], [0.72, 1.0, z], [0.68, 1.2, z], [0.5, 1.26, z], [0, 1.27, z], [-0.5, 1.26, z], [-0.68, 1.2, z], [-0.72, 1.0, z], [-0.72, y0, z]], 0.035, { nu: 5, capStart: 0, capEnd: 0 });
  B.add(hoop(-0.1, 0.25), IRON);
  B.add(hoop(-1.0, 0.3), IRON);
  for (const sx of [1, -1]) B.add(tube([[sx * 0.7, 1.21, -0.1], [sx * 0.7, 1.22, -0.55], [sx * 0.7, 1.21, -1.0]], 0.03, { nu: 5, capStart: 0, capEnd: 0 }), IRON);
  // --- jump seats for the two backwards riders, on the rear fenders beside the crate (so the
  //     crate stays open to the chase camera between them) ------------------------------------
  for (const sx of [1, -1]) {
    const x = sx * REAR_SEAT.x;
    B.add(plank(0.38, 0.08, 0.34), LEATHER, [x, REAR_SEAT.y - 0.04, REAR_SEAT.z]);
    B.add(plank(0.4, 0.03, 0.36), WOOD_D, [x, REAR_SEAT.y - 0.095, REAR_SEAT.z]);
    B.add(plank(0.36, 0.3, 0.06), LEATHER, [x, REAR_SEAT.y + 0.17, REAR_SEAT.z + 0.19, 0.12, 0, 0]); // backrest (riders face -z)
    B.add(plank(0.4, 0.05, 0.08), WOOD_D, [x, REAR_SEAT.y + 0.33, REAR_SEAT.z + 0.21, 0.12, 0, 0]);
    for (const dz of [0.12, -0.12]) B.add(plank(0.04, 0.3, 0.04), IRON, [x - sx * 0.12, REAR_SEAT.y - 0.25, REAR_SEAT.z + dz]);
    B.add(plank(0.05, 0.05, 0.5), IRON, [x - sx * 0.14, 0.08, REAR_SEAT.z]); // seat rail on the fender
    // a grab handle at the outer front corner of the seat for the outside hand
    B.add(tube([[sx * 1.08, REAR_SEAT.y - 0.06, REAR_SEAT.z - 0.12], [sx * 1.1, REAR_SEAT.y + 0.2, REAR_SEAT.z - 0.2], [sx * 1.08, REAR_SEAT.y + 0.3, REAR_SEAT.z - 0.3]], 0.02, { nu: 5, capStart: 0, capEnd: 1 }), IRON);
  }
  // --- rear bumper and a tailgate step --------------------------------------------------------
  B.add(plank(1.5, 0.1, 0.1), WOOD_D, [0, -0.3, -1.6]);
  // --- the crate (geometry lives in the body mesh; the `crate` anchor is an empty group) ------
  {
    const cx = 0, cy = BUGGY.CRATE[1], cz = BUGGY.CRATE[2];
    const ix = CRATE_IN.x, iz = CRATE_IN.z, th = 0.04, H = 0.44;
    B.add(plank(ix * 2 + th * 2 + 0.04, 0.06, iz * 2 + th * 2 + 0.04), WOOD_D, [cx, cy + 0.03, cz]); // base
    // straw bed with tufts; its surface is at local y ~0.18
    B.add(plank(ix * 2, 0.1, iz * 2), STRAW, [cx, cy + 0.12, cz]);
    for (let i = 0; i < 10; i++) {
      const x = (rnd(i * 3.1) - 0.5) * ix * 2 * 0.95, z = (rnd(i * 5.7) - 0.5) * iz * 2 * 0.95;
      B.add(cone(0.05 + rnd(i) * 0.03, 0.08 + rnd(i * 2.3) * 0.07, 4), i % 3 ? STRAW : 0xd9b052, [cx + x, cy + 0.19, cz + z, (rnd(i * 7.7) - 0.5) * 0.8, rnd(i) * 3, (rnd(i * 1.3) - 0.5) * 0.8]);
    }
    // straw poking over the rim
    for (let i = 0; i < 8; i++) { const a = rnd(i * 9.1) * TAU; B.add(cone(0.025, 0.2, 3), STRAW, [cx + Math.cos(a) * ix * 0.98, cy + H - 0.02, cz + Math.sin(a) * iz * 0.98, (rnd(i) - 0.5) * 1.2, 0, (rnd(i * 2) - 0.5) * 1.4]); }
    // slatted walls: three slats a side with gaps so eggs show through, pale boards
    for (let s = 0; s < 3; s++) {
      const y = cy + 0.1 + s * 0.13, hgt = 0.1;
      const c = s % 2 ? WOOD_P : 0xd4ab70;
      for (const sz of [1, -1]) B.add(plank(ix * 2 + th * 2, hgt, th), c, [cx, y + 0.02, cz + sz * (iz + th / 2), wonk(s * 7 + sz), 0, wonk(s * 3 + sz)]);
      for (const sx of [1, -1]) B.add(plank(th, hgt, iz * 2), c, [cx + sx * (ix + th / 2), y + 0.02, cz, 0, 0, wonk(s * 5 + sx)]);
    }
    // corner posts and iron corner straps
    for (const sx of [1, -1]) for (const sz of [1, -1]) {
      B.add(plank(0.07, H + 0.06, 0.07), WOOD_D, [cx + sx * (ix + th / 2), cy + (H + 0.06) / 2, cz + sz * (iz + th / 2)]);
      B.add(plank(0.09, 0.05, 0.09), IRON, [cx + sx * (ix + th / 2), cy + H + 0.03, cz + sz * (iz + th / 2)]);
    }
    // "FRAGILE" in carved letters? a cream stencil band on the back instead (reads from behind)
    B.add(plank(0.5, 0.05, 0.01), CREAM, [cx, cy + 0.35, cz - iz - th - 0.006]);
  }

  // --- the engine (its own mesh so it can shudder): hood, radiator, horns, lamps, exhaust ------
  E.add(plank(1.06, 0.5, 0.7), RED, [0, 0.0, 1.25]);
  E.add(cyl(0.53, 0.53, 0.7, 10, false), RED, M(0, 0.22, 1.25, Math.PI / 2, 0, 0, 1, 1, 0.42)); // rounded hood top
  for (const x of [-0.36, 0.36]) { // cream pinstripes riding the curve of the hood
    const u = x / 0.53, y = 0.22 + 0.22 * Math.sqrt(1 - u * u), slope = (-0.22 * u / 0.53) / Math.sqrt(1 - u * u);
    E.add(plank(0.05, 0.02, 0.71), CREAM, [x, y + 0.004, 1.25, 0, 0, Math.atan(slope)]);
  }
  E.add(plank(0.72, 0.62, 0.1), BRASS, [0, 0.08, 1.62]); // radiator shell
  E.add(plank(0.58, 0.48, 0.04), 0x2b2522, [0, 0.07, 1.67]);
  for (let i = 0; i < 6; i++) E.add(plank(0.03, 0.48, 0.03), BRASS, [-0.24 + i * 0.096, 0.07, 1.69]); // grille bars
  E.add(cyl(0.05, 0.06, 0.08, 8), BRASS, [0, 0.43, 1.6]); // radiator cap
  // longhorn steer horns across the grille: the buggy's silhouette from every angle
  E.add(ico(0.1, 0), IVORY, [0, 0.42, 1.68, 0, 0, 0, 1.3, 0.8, 0.8]);
  for (const sx of [1, -1]) {
    const pts = [];
    for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push([sx * (0.08 + t * 0.78), 0.42 + Math.sin(t * Math.PI * 0.9) * 0.12 + t * t * 0.25, 1.68 - t * 0.12 + t * t * 0.05]); }
    E.add(tube(pts, (i) => [0.065, 0.06, 0.052, 0.042, 0.032, 0.02, 0.008][i], { nu: 5, capStart: 0, capEnd: 1 }), (x) => (Math.abs(x) > 0.7 ? 0x4a3a2e : IVORY));
  }
  for (const sx of [1, -1]) { // headlamps on stalks
    E.add(cyl(0.11, 0.09, 0.14, 8), IRON, [sx * 0.55, 0.12, 1.52, Math.PI / 2, 0, 0]);
    E.add(cyl(0.09, 0.09, 0.02, 8), 0xfff2c4, [sx * 0.55, 0.12, 1.6, Math.PI / 2, 0, 0]);
    E.add(plank(0.04, 0.2, 0.04), IRON, [sx * 0.55, -0.02, 1.5]);
  }
  E.add(plank(1.5, 0.12, 0.12), WOOD_D, [0, -0.3, 1.72]); // front bumper beam
  // exhaust stack beside the hood on the right, with a flared cap and a rust band
  E.add(cyl(0.055, 0.06, 1.0, 7), 0x5a5552, [-0.62, 0.48, 1.05]);
  E.add(cyl(0.1, 0.06, 0.14, 7), 0x3a3634, [-0.62, 1.02, 1.05]);
  E.add(cyl(0.065, 0.065, 0.06, 7), 0xa0522d, [-0.62, 0.7, 1.05]);
  E.add(tube([[-0.62, 0.0, 1.05], [-0.56, -0.06, 1.12], [-0.5, -0.08, 1.2]], 0.05, { nu: 6, capStart: 0, capEnd: 0 }), 0x5a5552);
  E.add(plank(0.12, 0.04, 0.04), IRON, [-0.56, 0.3, 1.05]); // bracket to the hood
  // a striped bedroll strapped across the hood behind the radiator
  E.add(cyl(0.12, 0.12, 0.9, 9), (x) => (Math.floor((x + 0.45) / 0.15) % 2 ? 0xb5412f : CANVAS), M(0, 0.48, 1.02, 0, 0, Math.PI / 2));
  for (const sx of [0.25, -0.25]) E.add(plank(0.04, 0.26, 0.26), 0x5a3a26, [sx, 0.48, 1.02]);

  // --- wheel: fat tyre, yellow wagon spokes, brass hub --------------------------------------
  Wh.add(torus(R - 0.085, 0.085, 5, 12), TIRE, M(0, 0, 0, 0, Math.PI / 2, 0));
  Wh.add(torus(R - 0.17, 0.025, 3, 10), SPOKE, M(0, 0, 0, 0, Math.PI / 2, 0));
  for (let i = 0; i < 6; i++) Wh.add(plank(0.05, R - 0.17, 0.04), SPOKE, M(0, 0, 0, (i / 6) * Math.PI * 2, 0, 0).multiply(M(0, (R - 0.17) / 2, 0)));
  Wh.add(cyl(0.08, 0.1, 0.2, 8), BRASS, M(0, 0, 0, 0, 0, Math.PI / 2));

  // --- steering wheel (in its own plane: x-y, axis z) ----------------------------------------
  Sw.add(torus(0.19, 0.024, 4, 14), WOOD_D);
  for (let i = 0; i < 3; i++) Sw.add(plank(0.025, 0.19, 0.02), BRASS, M(0, 0, 0, 0, 0, (i / 3) * Math.PI * 2).multiply(M(0, 0.095, 0)));
  Sw.add(cyl(0.04, 0.04, 0.05, 8), BRASS, M(0, 0, 0, Math.PI / 2, 0, 0));

  // --- lantern (hangs from its hook at the origin) -------------------------------------------
  L.add(torus(0.035, 0.008, 3, 6), IRON, M(0, -0.02, 0, 0, Math.PI / 2, 0));
  L.add(cone(0.09, 0.07, 6), IRON, [0, -0.09, 0]);
  L.add(cyl(0.065, 0.075, 0.16, 6), 0xffd27a, [0, -0.2, 0]);
  L.add(cyl(0.085, 0.085, 0.03, 6), IRON, [0, -0.29, 0]);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; L.add(plank(0.012, 0.18, 0.012), IRON, [Math.sin(a) * 0.075, -0.2, Math.cos(a) * 0.075]); }

  _buggy = { body: B.build(), engine: E.build(), wheel: Wh.build(), steer: Sw.build(), lantern: L.build(), tris: B.triangles + E.triangles + Wh.triangles * 4 + Sw.triangles + L.triangles };
  return _buggy;
}
let _puffGeo = null, _puffMat = null;
const PUFF_AXIS = new THREE.Vector3(0.3, 1, 0.2).normalize();

export function createBuggy() {
  const G = buggyGeo();
  const mat = propMaterial();
  const root = new THREE.Group();
  root.name = 'buggy';
  const mk = (geo) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m; };
  const body = mk(G.body);
  const engine = mk(G.engine);
  root.add(body, engine);
  // wheels: pivot at the suspension anchor; the wheel itself rides up and down under it
  const wheels = BUGGY.WHEELS.map((w, i) => {
    const piv = new THREE.Group();
    piv.position.set(w[0], w[1] - BUGGY.REST + 0.13, w[2]);
    const m = mk(G.wheel);
    piv.add(m); root.add(piv);
    return { piv, m, base: w, front: i < 2 };
  });
  const steerPiv = new THREE.Group();
  steerPiv.position.set(STEER_HUB[0], STEER_HUB[1], STEER_HUB[2]); steerPiv.rotation.x = STEER_TILT;
  const steer = mk(G.steer); steer.castShadow = false; steerPiv.add(steer); root.add(steerPiv);
  const lanternPiv = new THREE.Group();
  lanternPiv.position.set(0.5, 1.24, -1.0);
  const lantern = mk(G.lantern); lanternPiv.add(lantern); root.add(lanternPiv);
  // the crate: eggs are parented here by entities.js (open top, interior 1.32 x 0.84, floor at ~0.18)
  const crate = new THREE.Group(); crate.name = 'crate';
  crate.position.set(BUGGY.CRATE[0], BUGGY.CRATE[1], BUGGY.CRATE[2]);
  root.add(crate);
  // seats: anchors on the seat surfaces; the rear two are jump seats on the rear fenders, beside
  // the crate (entities.js turns those riders to face backwards)
  const seats = BUGGY.SEATS.map((s, i) => {
    const a = new THREE.Group(); a.name = `seat${i}`;
    if (i < 2) a.position.set(s[0], 0.32, s[2]); else a.position.set(Math.sign(s[0]) * REAR_SEAT.x, REAR_SEAT.y, REAR_SEAT.z);
    root.add(a);
    return a;
  });
  // exhaust puffs: a small pool of instances that grow, drift back and vanish (no allocation)
  if (!_puffGeo) { _puffGeo = ico(0.17, 0); _puffMat = new THREE.MeshLambertMaterial({ color: 0xf4efe6, emissive: 0x3a3630, transparent: true, opacity: 0.72, depthWrite: false, flatShading: true }); }
  const NP = 8;
  const puffs = new THREE.InstancedMesh(_puffGeo, _puffMat, NP);
  puffs.frustumCulled = false; puffs.castShadow = false;
  const life = new Float32Array(NP).fill(-1), px = new Float32Array(NP * 3), pv = new Float32Array(NP * 3);
  const _mm = new THREE.Matrix4(), _pp = new THREE.Vector3(), _qq = new THREE.Quaternion(), _ss = new THREE.Vector3();
  for (let i = 0; i < NP; i++) { puffs.setMatrixAt(i, _mm.makeScale(0, 0, 0)); }
  root.add(puffs);
  const STACK = [-0.62, 1.1, 1.05];
  let emitT = 0, next = 0, lastSpeed = 0, accel = 0, swingX = 0, swingZ = 0, vX = 0, vZ = 0, t0 = 0;

  return {
    root, seats, crate,
    update(dt, s) {
      dt = clamp(fin(dt, 0), 0, 0.1);
      s = s || {};
      const t = fin(s.t, (t0 += dt));
      const steerA = clamp(fin(s.steer, 0), -1, 1);
      const speed = fin(s.speed, 0);
      const comp = Array.isArray(s.comp) ? s.comp : null;
      for (let i = 0; i < 4; i++) {
        const w = wheels[i];
        const c = comp ? clamp(fin(comp[i], 0.13), -BUGGY.DROOP, BUGGY.TRAVEL) : 0.13;
        w.piv.position.y = w.base[1] - (BUGGY.REST - c);
        if (w.front) w.piv.rotation.y = steerA;
        w.m.rotation.x = fin(s.spin, 0);
      }
      steer.rotation.z = -steerA * 2.2;
      // engine shudder (and a little shake through the lantern)
      const on = !!s.engine;
      engine.position.y = on ? Math.sin(t * 47) * 0.006 + Math.sin(t * 31) * 0.004 : 0;
      engine.rotation.z = on ? Math.sin(t * 23) * 0.004 : 0;
      // lantern: a damped pendulum kicked by acceleration, cornering and bumps
      if (dt > 0) { accel = damp(accel, (speed - lastSpeed) / dt, 8, dt); lastSpeed = speed; }
      const bumpy = comp ? (comp[0] + comp[1] - comp[2] - comp[3]) : 0;
      const fx = clamp(-steerA * speed * 0.35, -4, 4) + (on ? Math.sin(t * 29) * 0.4 : 0), fz = clamp(-accel * 0.5, -5, 5) + bumpy * 8;
      vX += (fx - swingX * 30) * dt - vX * 2.2 * dt; swingX += vX * dt;
      vZ += (fz - swingZ * 30) * dt - vZ * 2.2 * dt; swingZ += vZ * dt;
      swingX = clamp(swingX, -0.6, 0.6); swingZ = clamp(swingZ, -0.6, 0.6);
      lanternPiv.rotation.set(swingZ * 0.6, 0, swingX * 0.6);
      // exhaust puffs
      if (on && dt > 0) {
        emitT += dt;
        const every = lerp(0.32, 0.11, clamp(Math.abs(speed) / 12, 0, 1));
        if (emitT >= every) {
          emitT = 0;
          const i = next; next = (next + 1) % NP;
          life[i] = 0;
          px[i * 3] = STACK[0]; px[i * 3 + 1] = STACK[1]; px[i * 3 + 2] = STACK[2];
          pv[i * 3] = (rnd(t * 13.1) - 0.5) * 0.3; pv[i * 3 + 1] = 0.7 + rnd(t * 7.3) * 0.4; pv[i * 3 + 2] = -0.3;
        }
      }
      for (let i = 0; i < NP; i++) {
        if (life[i] < 0) continue;
        life[i] += dt;
        const L = life[i] / 1.1;
        if (L >= 1) { life[i] = -1; puffs.setMatrixAt(i, _mm.makeScale(0, 0, 0)); continue; }
        // drift with the air: the buggy drives away from its smoke
        px[i * 3] += pv[i * 3] * dt; px[i * 3 + 1] += pv[i * 3 + 1] * dt; px[i * 3 + 2] += (pv[i * 3 + 2] - speed) * dt;
        const sc = Math.sin(Math.min(1, L * 1.6) * Math.PI * 0.5) * (1 - L * L) * 1.5 + 0.05;
        _pp.set(px[i * 3], px[i * 3 + 1], px[i * 3 + 2]); _ss.setScalar(sc);
        _qq.setFromAxisAngle(PUFF_AXIS, L * 2 + i);
        puffs.setMatrixAt(i, _mm.compose(_pp, _qq, _ss));
      }
      puffs.instanceMatrix.needsUpdate = true;
    },
    dispose() { puffs.dispose(); },
  };
}
export function buggyStats() { const G = buggyGeo(); return { tris: G.tris, body: G.body.index.count / 3, engine: G.engine.index.count / 3, wheel: G.wheel.index.count / 3 }; }
