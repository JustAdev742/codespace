// The four chameleon outlaws. One skinned rig per role (built once, cached), two skinned meshes
// per instance: the paintable skin (camouflage) and the gear (hat, bandana, belt, eyes, role kit)
// which never takes paint. Animation is procedural: damped state weights, IK legs that plant at
// the body's real speed, a lagging tail, independent eyes, and additive keyframed one-shots.
import * as THREE from 'three';
import { paintableMaterial, toonMaterial } from '../materials.js';
import { ROLE_DEFS } from '../../../../shared/roles.js';
import { rgbToHexNum } from '../../../../shared/colors.js';
import {
  TAU, clamp, clamp01, lerp, smooth, sstep, damp, dampAngle, wrapAngle, bump, wander, hash, fin, Spring,
  mix, shade, bean, ellipsoid, tube, slab, box, cyl, cone, torus, sphere, ico, brim, M,
  SkinBuilder, rigDefs, makeBones, skinned, chainWeights, compileClip, ClipPlayer, solveLeg,
} from './kit.js';
import { CHAM_CLIPS } from './chameleon-clips.js';

// ------------------------------------------------------------------------------------
// per-role build parameters (metres). prof = torso half-width along its height (x bodyR).
// ------------------------------------------------------------------------------------
const ROLE = {
  tongue: { thigh: 0.2, shin: 0.2, bodyR: 0.15, bodyZ: 0.135, torso: 0.42, belly: 0.025, neck: 0.12, neckR: 0.056, hs: 1.22, eyeR: 0.075, eyeOut: 0.112,
    armR: 0.043, upper: 0.2, fore: 0.19, handR: 0.068, legR: 0.056, tailN: 10, tailSeg: 0.1, tailR: 0.07, curl: 0.95, jaw: 1.4, shoulder: 0.16, armOut: 0.16,
    prof: [[0, 0], [0.07, 0.62], [0.25, 0.98], [0.5, 0.9], [0.72, 0.88], [0.88, 0.62], [1, 0.36]], ridge: 'spikes', skull: [0.135, 0.125, 0.17], snout: 0.17 },
  tail: { thigh: 0.165, shin: 0.165, bodyR: 0.25, bodyZ: 0.215, torso: 0.5, belly: 0.06, neck: 0.04, neckR: 0.095, hs: 1.15, eyeR: 0.075, eyeOut: 0.125,
    armR: 0.066, upper: 0.2, fore: 0.19, handR: 0.088, legR: 0.08, tailN: 10, tailSeg: 0.2, tailR: 0.16, curl: 1.0, jaw: 1.05, shoulder: 0.25, armOut: 0.3,
    prof: [[0, 0], [0.07, 0.65], [0.25, 1.0], [0.5, 1.02], [0.7, 1.04], [0.86, 0.8], [1, 0.38]], ridge: 'bumps', skull: [0.155, 0.13, 0.165], snout: 0.13 },
  eyes: { thigh: 0.15, shin: 0.15, bodyR: 0.15, bodyZ: 0.14, torso: 0.36, belly: 0.04, neck: 0.04, neckR: 0.065, hs: 1.3, eyeR: 0.118, eyeOut: 0.15,
    armR: 0.04, upper: 0.17, fore: 0.16, handR: 0.062, legR: 0.052, tailN: 10, tailSeg: 0.085, tailR: 0.062, curl: 0.95, jaw: 0.95, shoulder: 0.15, armOut: 0.2,
    prof: [[0, 0], [0.07, 0.66], [0.3, 1.0], [0.55, 0.95], [0.75, 0.82], [0.9, 0.6], [1, 0.45]], ridge: 'none', skull: [0.15, 0.135, 0.155], snout: 0.115 },
  scales: { thigh: 0.21, shin: 0.21, bodyR: 0.155, bodyZ: 0.14, torso: 0.46, belly: 0.02, neck: 0.13, neckR: 0.054, hs: 1.12, eyeR: 0.075, eyeOut: 0.112,
    armR: 0.045, upper: 0.2, fore: 0.19, handR: 0.066, legR: 0.058, tailN: 10, tailSeg: 0.11, tailR: 0.072, curl: 0.9, jaw: 1.0, shoulder: 0.16, armOut: 0.13,
    prof: [[0, 0], [0.07, 0.6], [0.24, 0.95], [0.48, 0.78], [0.72, 0.92], [0.88, 0.62], [1, 0.36]], ridge: 'sail', skull: [0.14, 0.13, 0.16], snout: 0.145 },
};
const HAT = { tongue: 0xb07a48, tail: 0xd8b46a, eyes: 0x6e5a48, scales: 0x2e2632 };
const LEATHER = 0x5a3a26, LEATHER_D = 0x3e281c, BRASS = 0xc9a34a, PUPIL = 0x15100e, EYEWHITE = 0xfff8ec, TONGUE = 0xe8476a, MOUTH = 0x4a1e22, MASK = 0x16121a;

const TAIL_BONES = (n) => Array.from({ length: n }, (_, i) => `tail${i}`);
const TONGUE_N = 6;
const TONGUE_BONES = Array.from({ length: TONGUE_N }, (_, i) => `tng${i}`);

/** Piecewise-smooth curve through [x, y] keys. */
function curve(keys) {
  return (v) => {
    if (v <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      if (v <= keys[i][0]) { const [a, ra] = keys[i - 1], [b, rb] = keys[i]; return lerp(ra, rb, smooth((v - a) / (b - a))); }
    }
    return keys[keys.length - 1][1];
  };
}
const _mm = new THREE.Matrix4();
const mul = (a, b) => new THREE.Matrix4().multiplyMatrices(a, b);

/** Bone layout for a role (bind pose, no rotations). */
function roleRig(P) {
  const ankle = 0.075;
  const hipJ = P.thigh + P.shin + ankle; // hip joint height when the leg is straight
  const hipsY = hipJ + 0.035;
  const hs = P.hs;
  const defs = [
    ['hips', null, [0, hipsY, 0]],
    ['spine', 'hips', [0, P.torso * 0.3, -0.01]],
    ['chest', 'spine', [0, P.torso * 0.34, 0.012]],
    ['neck', 'chest', [0, P.torso * 0.3, 0.02]],
    ['head', 'neck', [0, P.neck + 0.03, 0.03]],
    ['jaw', 'head', [0, 0.035 * hs, 0.07 * hs]],
    ['eyeL', 'head', [P.eyeOut * hs, 0.135 * hs, 0.05 * hs]],
    ['eyeR', 'head', [-P.eyeOut * hs, 0.135 * hs, 0.05 * hs]],
    ['hat', 'head', [0, 0.235 * hs, -0.005]],
    ['tng0', 'jaw', [0, 0.012, 0.06 * hs]],
    ...TONGUE_BONES.slice(1).map((b, i) => [b, TONGUE_BONES[i], [0, 0, 0.012]]),
    ['shL', 'chest', [P.shoulder * 0.55, P.torso * 0.2, -0.01]],
    ['armL', 'shL', [P.shoulder * 0.45, 0, 0]],
    ['foreL', 'armL', [0.012, -P.upper, 0]],
    ['handL', 'foreL', [0.004, -P.fore, 0.008]],
    ['shR', 'chest', [-P.shoulder * 0.55, P.torso * 0.2, -0.01]],
    ['armR', 'shR', [-P.shoulder * 0.45, 0, 0]],
    ['foreR', 'armR', [-0.012, -P.upper, 0]],
    ['handR', 'foreR', [-0.004, -P.fore, 0.008]],
    ['thighL', 'hips', [P.bodyR * 0.48, -0.035, 0]],
    ['shinL', 'thighL', [0, -P.thigh, 0]],
    ['footL', 'shinL', [0, -P.shin, 0]],
    ['thighR', 'hips', [-P.bodyR * 0.48, -0.035, 0]],
    ['shinR', 'thighR', [0, -P.thigh, 0]],
    ['footR', 'shinR', [0, -P.shin, 0]],
  ];
  const tb = TAIL_BONES(P.tailN);
  defs.push([tb[0], 'hips', [0, -0.07, -P.bodyZ * 0.82]]);
  for (let i = 1; i < P.tailN; i++) defs.push([tb[i], tb[i - 1], [0, 0, -P.tailSeg * Math.pow(0.86, i - 1)]]);
  const rig = rigDefs(defs);
  rig.hipsY = hipsY; rig.ankle = ankle;
  return rig;
}

// ------------------------------------------------------------------------------------
// hats, built in hat space (origin = where the crown meets the head, scaled with the head)
// ------------------------------------------------------------------------------------
function hatParts(role, ACC0, ranger = false) {
  // the Lone Ranger wears the same shape in white felt with a black band
  const c = ranger ? 0xf2eee6 : HAT[role], ACC = ranger ? 0x1c1a1e : ACC0;
  const out = []; // [geo, matrix | null, colour]
  const t01 = (r, a, b) => clamp01((r - a) / (b - a));
  if (role === 'tongue') {
    // tall pinched cattleman: creased crown, brim rolled up at the sides and dipping at the front
    out.push([bean({ nu: 12, nv: 6, sx: 0.92, sz: 1.1,
      prof: (v) => [0.118 * (1 - 0.1 * v) * (v > 0.8 ? 1 - (v - 0.8) * 1.6 : 1), v * 0.25],
      warp: (x, y, z, u, v, o) => { if (v > 0.55) { o[1] -= Math.max(0, 0.045 - Math.abs(x) * 0.6) * (v - 0.55) * 2.6; o[0] *= 1 - 0.22 * Math.max(0, z) / 0.13 * (v - 0.55); } } }), null, c]);
    out.push([brim(0.09, 0.29, 0.016, 18, (x, y, z, a, r, o) => { const t = t01(r, 0.09, 0.29); o[1] += t * t * (0.085 * Math.sin(a) ** 2 - 0.022 * Math.cos(a)); o[2] *= 1.06; }), M(0, 0.012, 0), shade(c, 0.88)]);
    out.push([cyl(0.121, 0.121, 0.042, 12, true), M(0, 0.035, 0, 0, 0, 0, 0.93, 1, 1.1), ACC]);
  } else if (role === 'tail') {
    // straw sombrero: wide upturned brim with a zig-zag stripe, tall rounded crown, hanging pom-poms
    const rIn = 0.1, rOut = 0.47;
    out.push([brim(rIn, rOut, 0.02, 20, (x, y, z, a, r, o) => { o[1] += Math.pow(t01(r, rIn, rOut), 3) * 0.11; }), M(0, 0.005, 0), (x, y, z) => {
      const r = Math.hypot(x, z), a = Math.atan2(x, z);
      return r > 0.33 + Math.sin(a * 10) * 0.018 && r < 0.4 + Math.sin(a * 10) * 0.018 ? ACC : c;
    }]);
    out.push([bean({ nu: 12, nv: 6, prof: (v) => [0.14 * Math.pow(1 - v, 0.5) + 0.004, v * 0.28] }), null, c]);
    out.push([cyl(0.13, 0.14, 0.05, 12, true), M(0, 0.03, 0), ACC]);
    for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU + 0.25; out.push([ico(0.024, 0), M(Math.sin(a) * 0.455, 0.07, Math.cos(a) * 0.455), ACC]); }
  } else if (role === 'eyes') {
    // floppy slouch hat drooping fore and aft; brass goggles pushed up on the crown
    out.push([brim(0.1, 0.25, 0.016, 18, (x, y, z, a, r, o) => { const t = t01(r, 0.1, 0.25); o[1] -= Math.pow(t, 1.6) * (0.07 * Math.cos(a) ** 2 - 0.02 * Math.sin(a) ** 2); }), null, shade(c, 0.9)]);
    out.push([bean({ nu: 12, nv: 5, prof: (v) => [0.135 * Math.pow(Math.max(0, 1 - v * v), 0.45) + 0.003, v * 0.155] }), null, c]);
    out.push([cyl(0.137, 0.137, 0.03, 12, true), M(0, 0.022, 0), ACC]);
    for (const sx of [1, -1]) {
      out.push([torus(0.045, 0.013, 4, 10), M(sx * 0.05, 0.085, 0.112, -0.5, 0, 0), BRASS]);
      out.push([cyl(0.04, 0.04, 0.012, 10), M(sx * 0.05, 0.085, 0.114, Math.PI / 2 - 0.5, 0, 0), 0x8cc6e0]);
    }
    out.push([torus(0.137, 0.009, 3, 14), M(0, 0.07, 0, Math.PI / 2 - 0.32, 0, 0), LEATHER_D]);
  } else {
    // flat-crowned gambler with a sweeping plume
    out.push([brim(0.09, 0.3, 0.013, 18, (x, y, z, a, r, o) => { const t = t01(r, 0.09, 0.3); o[1] += t * t * 0.035 * Math.sin(a) ** 2; }), null, c]);
    out.push([cyl(0.118, 0.126, 0.14, 12), M(0, 0.07, 0), c]);
    out.push([cyl(0.129, 0.129, 0.036, 12, true), M(0, 0.02, 0), ACC]);
    const plume = [];
    for (let i = 0; i <= 6; i++) { const t = i / 6; plume.push([0.11 + t * 0.06, 0.05 + Math.sin(t * 2.4) * 0.17, -0.03 - t * 0.28]); }
    out.push([tube(plume, (i) => [0.012, 0.03, 0.04, 0.038, 0.032, 0.022, 0.008][i], { nu: 5, capStart: 1, capEnd: 1, sx: 0.4 }), null, (x, y, z, nx, ny, nz, k, r) => (ranger ? (r > 3.2 ? 0x1c1a1e : 0xf2eee6) : r > 3.2 ? 0x3fb6c8 : 0xe8476a)]);
  }
  return out;
}
const HAT_TOP = { tongue: 0.27, tail: 0.29, eyes: 0.17, scales: 0.15 };

// ------------------------------------------------------------------------------------
// geometry
// ------------------------------------------------------------------------------------
function buildRole(role) {
  const P = ROLE[role];
  const def = ROLE_DEFS[role];
  const SKIN = rgbToHexNum(def.skin), ACC = rgbToHexNum(def.accent);
  const BELLY = mix(SKIN, 0xfff2c0, 0.45), BACK = shade(SKIN, 0.72);
  const rig = roleRig(P);
  const W = rig.world; // bone positions (model space)
  const w = (n) => W.get(n);
  const hs = P.hs;
  const skin = new SkinBuilder(rig.names);
  const gear = new SkinBuilder(rig.names);
  const ranger = []; // extra gear parts only for the Lone Ranger outfit [geo, opts]

  // colour helpers: pale throat and belly, darker dorsal band
  const bodyCol = (x, y, z, nx, ny, nz) => {
    const front = nz * 0.9 - Math.abs(nx) * 0.35 - ny * 0.2;
    if (front > 0.4 && y < w('neck').y + 0.04) return BELLY;
    if (nz < -0.5 && Math.abs(nx) < 0.55) return BACK;
    return SKIN;
  };
  const limbCol = (x, y, z, nx, ny, nz) => (nz > 0.55 && ny < 0.2 ? mix(SKIN, BELLY, 0.5) : nz < -0.6 ? shade(SKIN, 0.86) : SKIN);

  // --- torso ---------------------------------------------------------------------
  const yBot = w('hips').y - P.bodyR * 0.85, yTop = w('neck').y + 0.035;
  const H = yTop - yBot;
  const torsoW = (x, y) => {
    const s = w('spine').y, c = w('chest').y;
    if (y < s) { const t = sstep(yBot + H * 0.12, s, y); return [['hips', 1 - t * 0.5], ['spine', t * 0.5]]; }
    if (y < c) { const t = (y - s) / (c - s); return [['spine', 1 - t * 0.6], ['chest', t * 0.6]]; }
    const t = sstep(c, yTop, y);
    return [['chest', 1 - t * 0.35], ['neck', t * 0.35]];
  };
  const prof = curve(P.prof);
  skin.add(bean({
    nu: 14, nv: 10,
    prof: (v) => [Math.max(0.001, prof(v) * P.bodyR), yBot + v * H],
    sx: 1, sz: P.bodyZ / P.bodyR,
    warp: (x, y, z, u, v, o) => { // belly pushes forward, chest out a little
      const front = Math.cos(u * TAU);
      if (front > 0) o[2] += front * front * (P.belly * bump(v, 0.12, 0.62) + 0.02 * bump(v, 0.55, 0.85));
    },
  }), { c: bodyCol, b: (x, y) => torsoW(x, y) });

  // --- neck ------------------------------------------------------------------------
  const nk = w('neck'), hd = w('head');
  skin.add(tube([[0, nk.y - 0.06, nk.z - 0.005], [0, nk.y + 0.02, nk.z + 0.01], [0, hd.y + 0.03, hd.z + 0.01]], (i) => P.neckR * (1.25 - i * 0.12), { nu: 8, capStart: 0, capEnd: 0 }),
    { c: bodyCol, b: (x, y) => { const t = sstep(nk.y - 0.04, hd.y + 0.02, y); return [['neck', 1 - t], ['head', t]]; } });

  // --- head --------------------------------------------------------------------------
  const hy = hd.y, hz = hd.z;
  const HC = (x, y, z) => [x * hs, hy + y * hs, hz + z * hs];
  const headCol = (x, y, z, nx, ny, nz) => {
    const ly = (y - hy) / hs;
    if (ny < -0.55) return BELLY;
    if (ly > 0.2 && nz < 0.3 && Math.abs(nx) < 0.55) return BACK; // top of the skull darker
    return SKIN;
  };
  const SK = P.skull;
  skin.add(ellipsoid(SK[0], SK[1], SK[2], 11, 8), { m: M(...HC(0, 0.12, 0.02), 0, 0, 0, hs), c: headCol, b: 'head' });
  // snout: a rounded wedge forward of the skull
  const sn = P.snout;
  skin.add(ellipsoid(0.105, 0.075, sn, 10, 7), { m: M(...HC(0, 0.085, 0.12), -0.12, 0, 0, hs), c: headCol, b: 'head' });
  // the casque: a helmet crest sweeping back from the crown, emerging under the hat brim
  skin.add(tube([HC(0, 0.2, 0.0), HC(0, 0.235, -0.08), HC(0, 0.22, -0.17), HC(0, 0.165, -0.235)], (i) => [0.08, 0.07, 0.045, 0.014][i] * hs, { nu: 7, capStart: 1, capEnd: 1, sx: 0.55 }),
    { c: (x, y, z, nx, ny) => (ny > 0.5 ? BACK : SKIN), b: 'head' });
  // brow ridges over the turrets give the face its attitude
  for (const sx of [1, -1]) skin.add(ellipsoid(0.07, 0.03, 0.06, 5, 3), { m: M(...HC(sx * 0.085, 0.205, 0.085), 0.2, sx * 0.4, sx * 0.25, hs), c: BACK, b: 'head' });
  // lower jaw (moves): big and jutting for Tongue
  const jw = w('jaw');
  const jl = P.jaw;
  skin.add(ellipsoid(0.098 * (role === 'tongue' ? 1.12 : 1), 0.056, 0.12 * jl, 10, 6), { m: M(jw.x, jw.y - 0.035 * hs, jw.z + 0.045 * jl * hs, 0.08, 0, 0, hs), c: (x, y, z, nx, ny) => (ny > 0.86 ? MOUTH : BELLY), b: 'jaw' });
  // mouth interior (shows when the jaw opens), a smile line, nostrils
  gear.add(ellipsoid(0.085, 0.04, 0.11, 8, 5), { m: M(...HC(0, 0.035, 0.11), 0, 0, 0, hs), c: MOUTH, b: 'head' });
  const smile = [];
  for (let i = 0; i <= 6; i++) { const a = (i / 6 - 0.5) * 2.5; smile.push(HC(Math.sin(a) * 0.106, 0.05 + Math.abs(Math.sin(a)) * 0.024, 0.1 + Math.cos(a) * (sn + 0.004))); }
  gear.add(tube(smile, 0.0075 * hs, { nu: 4, capStart: 1, capEnd: 1 }), { c: shade(SKIN, 0.42), b: 'head' });
  for (const sx of [1, -1]) gear.add(ellipsoid(0.012, 0.009, 0.008, 5, 3), { m: M(...HC(sx * 0.032, 0.118, 0.115 + sn * 0.9)), c: MOUTH, b: 'head' });

  // turret eyes: a skin turret on a swivel, the eye (white, pupil, glint) at its tip, never painted
  const turretLen = role === 'eyes' ? 1.25 : 1.1;
  for (const [side, bn] of [[1, 'eyeL'], [-1, 'eyeR']]) {
    const e = w(bn), r = P.eyeR * hs;
    const out = new THREE.Vector3(side * 0.52, 0.06, 0.85).normalize(); // resting gaze: forward and a little out
    const yaw = Math.atan2(out.x, out.z), at = (k) => [e.x + out.x * r * k, e.y + out.y * r * k, e.z + out.z * r * k];
    skin.add(ellipsoid(r, r, r * turretLen, 9, 7), { m: M(e.x, e.y, e.z, 0, yaw, 0), c: (x, y, z, nx, ny) => (ny > 0.6 ? BACK : SKIN), b: bn });
    skin.add(torus(r * 0.6, r * 0.15, 4, 8), { m: M(...at(turretLen * 0.86), 0, yaw, 0), c: shade(SKIN, 0.9), b: bn });
    gear.add(ellipsoid(r * 0.6, r * 0.6, r * 0.2, 8, 4), { m: M(...at(turretLen * 0.9), 0, yaw, 0), c: EYEWHITE, b: bn });
    gear.add(ellipsoid(r * 0.32, r * 0.32, r * 0.12, 7, 4), { m: M(...at(turretLen * 0.9 + 0.14), 0, yaw, 0), c: PUPIL, b: bn });
    const g = at(turretLen * 0.9 + 0.24);
    gear.add(ico(r * 0.085, 0), { m: M(g[0] + r * 0.12 * Math.cos(yaw), g[1] + r * 0.13, g[2] - r * 0.12 * Math.sin(yaw)), c: EYEWHITE, b: bn });
  }

  if (role === 'tongue') {
    // the cheek where the tongue lives: a fat pouch on the left of the jaw with the coil showing
    const cc = new THREE.Vector3(jw.x + 0.082 * hs, jw.y - 0.012 * hs, jw.z + 0.035 * hs), cr = [0.062 * hs, 0.058 * hs, 0.068 * hs];
    skin.add(ellipsoid(cr[0], cr[1], cr[2], 8, 6), { m: M(cc.x, cc.y, cc.z), c: mix(SKIN, BELLY, 0.25), b: 'jaw' });
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const a = i * 0.75, rr = 0.75 * (1 - i / 15);
      const dy = Math.sin(a) * rr, dz = Math.cos(a) * rr;
      pts.push([cc.x + Math.sqrt(Math.max(0.02, 1 - dy * dy - dz * dz)) * cr[0] + 0.004, cc.y + dy * cr[1], cc.z + dz * cr[2]]);
    }
    gear.add(tube(pts, (i) => 0.011 * hs * (1 - i / 26), { nu: 4, capStart: 1, capEnd: 1 }), { c: TONGUE, b: 'jaw' });
    // the lash: a tube along the tongue chain with a sticky ball on the end (peeks out of the mouth at rest)
    const tb = TONGUE_BONES.map((b) => w(b));
    gear.add(tube(tb.map((p) => [p.x, p.y, p.z]), (i) => 0.022 - i * 0.0015, { nu: 6, capStart: 1, capEnd: 0 }), { c: TONGUE, b: (x, y, z, r) => chainWeights(TONGUE_BONES, r) });
    const tip = tb[TONGUE_N - 1];
    gear.add(ellipsoid(0.042, 0.038, 0.042, 7, 5), { m: M(tip.x, tip.y, tip.z + 0.028), c: 0xf0607e, b: TONGUE_BONES[TONGUE_N - 1] });
  }

  // --- arms ----------------------------------------------------------------------------
  for (const [side, s] of [[1, 'L'], [-1, 'R']]) {
    const sh = w(`arm${s}`), el = w(`fore${s}`), wr = w(`hand${s}`);
    const pts = [[sh.x, sh.y + 0.01, sh.z], [lerp(sh.x, el.x, 0.5), lerp(sh.y, el.y, 0.5), sh.z], [el.x, el.y, el.z], [lerp(el.x, wr.x, 0.5), lerp(el.y, wr.y, 0.5), lerp(el.z, wr.z, 0.5)], [wr.x, wr.y + 0.02, wr.z]];
    const rr = [1.2, 1.0, 0.88, 0.84, 0.76].map((k) => k * P.armR);
    skin.add(tube(pts, (i) => rr[i], { nu: 7, capStart: 1, capEnd: 0 }), {
      c: limbCol,
      b: (x, y, z, r) => (r < 1.5 ? [[`arm${s}`, 1]] : r < 2.5 ? [[`arm${s}`, 0.5], [`fore${s}`, 0.5]] : [[`fore${s}`, 1]]),
    });
    // mitten hand: palm + two-finger lobe + opposed thumb lobe (zygodactyl grip)
    const hr = P.handR;
    skin.add(ellipsoid(hr * 0.78, hr, hr * 0.85, 6, 4), { m: M(wr.x + side * 0.005, wr.y - hr * 0.6, wr.z + 0.005), c: SKIN, b: `hand${s}` });
    skin.add(ellipsoid(hr * 0.44, hr * 0.72, hr * 0.52, 5, 4), { m: M(wr.x + side * 0.004, wr.y - hr * 1.45, wr.z + hr * 0.38, 0.35, 0, 0), c: SKIN, b: `hand${s}` });
    skin.add(ellipsoid(hr * 0.38, hr * 0.62, hr * 0.44, 5, 3), { m: M(wr.x - side * 0.002, wr.y - hr * 1.25, wr.z - hr * 0.5, -0.5, 0, 0), c: mix(SKIN, BELLY, 0.3), b: `hand${s}` });
  }

  // --- legs ----------------------------------------------------------------------------
  for (const [side, s] of [[1, 'L'], [-1, 'R']]) {
    const hp = w(`thigh${s}`), kn = w(`shin${s}`), an = w(`foot${s}`);
    const pts = [[hp.x, hp.y + 0.03, hp.z], [hp.x, lerp(hp.y, kn.y, 0.5), hp.z], [kn.x, kn.y, kn.z + 0.005], [kn.x, lerp(kn.y, an.y, 0.5), kn.z], [an.x, an.y + 0.015, an.z]];
    const rr = [1.35, 1.12, 0.88, 0.78, 0.66].map((k) => k * P.legR);
    skin.add(tube(pts, (i) => rr[i], { nu: 7, capStart: 1, capEnd: 0 }), {
      c: limbCol,
      b: (x, y, z, r) => (r < 1.5 ? [[`thigh${s}`, 1]] : r < 2.5 ? [[`thigh${s}`, 0.5], [`shin${s}`, 0.5]] : [[`shin${s}`, 1]]),
    });
    // two-toed foot: a front toe bundle and a back heel bundle, splayed like a chameleon's grip
    const fl = P.legR * 2.3;
    skin.add(ellipsoid(P.legR * 1.0, P.legR * 0.66, fl, 7, 4), { m: M(an.x + side * 0.008, an.y - 0.035, an.z + fl * 0.6, -0.1, side * 0.12, 0), c: (x, y, z, nx, ny) => (ny < -0.5 ? BELLY : SKIN), b: `foot${s}` });
    skin.add(ellipsoid(P.legR * 0.72, P.legR * 0.52, fl * 0.45, 5, 4), { m: M(an.x - side * 0.005, an.y - 0.045, an.z - fl * 0.35, 0.1, -side * 0.2, 0), c: SKIN, b: `foot${s}` });
    // a little brass spur at the heel (gear)
    gear.add(torus(0.024, 0.006, 3, 7), { m: M(an.x, an.y - 0.012, an.z - fl * 0.62, 0, Math.PI / 2, 0), c: BRASS, b: `foot${s}` });
  }

  // --- tail ----------------------------------------------------------------------------
  {
    const tb = TAIL_BONES(P.tailN);
    const sub = 2;
    const pts = [], bf = [];
    for (let i = 0; i < P.tailN; i++) {
      const a = w(tb[i]), b = i + 1 < P.tailN ? w(tb[i + 1]) : w(tb[i]).clone().add(new THREE.Vector3(0, 0, -P.tailSeg * Math.pow(0.86, P.tailN - 1)));
      for (let k = 0; k < sub; k++) { const t = k / sub; pts.push([lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t)]); bf.push(i + t); }
    }
    const last = w(tb[P.tailN - 1]);
    pts.push([last.x, last.y, last.z - P.tailSeg * Math.pow(0.86, P.tailN - 1) * 0.9]); bf.push(P.tailN - 1);
    // start the tube inside the body so bending at the root never opens a gap
    pts.unshift([0, w(tb[0]).y + 0.02, w(tb[0]).z + 0.08]); bf.unshift(0);
    const n = pts.length;
    const rad = (i) => P.tailR * Math.pow(1 - i / (n + 1.5), 0.85) * (i === 0 ? 1.15 : 1);
    skin.add(tube(pts, rad, { nu: 7, capStart: 0, capEnd: 2 }), {
      c: (x, y, z, nx, ny, nz, k, r) => {
        const seg = bf[Math.round(r)];
        if (ny < -0.45) return BELLY;
        if (Math.round(r) % 2 === 1 && seg > 0.5) return role === 'tail' ? mix(SKIN, ACC, 0.55) : shade(SKIN, 0.82);
        return SKIN;
      },
      b: (x, y, z, r) => chainWeights(tb, bf[Math.round(r)] + (r - Math.round(r)) / sub),
    });
  }

  // --- dorsal ridge / crest ------------------------------------------------------------
  const backBone = (y) => (y > w('chest').y ? 'chest' : y > w('spine').y ? 'spine' : 'hips');
  if (P.ridge === 'spikes' || P.ridge === 'bumps') {
    for (let i = 0; i < 6; i++) {
      const t = i / 5, y = lerp(w('neck').y + 0.02, w('hips').y - 0.02, t);
      const zBack = -P.bodyZ * (0.86 + 0.1 * Math.sin(t * Math.PI));
      if (P.ridge === 'spikes') skin.add(cone(0.024, 0.065, 4), { m: M(0, y, zBack, -1.25, 0, 0), c: BACK, b: backBone(y) });
      else skin.add(ellipsoid(0.034, 0.034, 0.026, 5, 3), { m: M(0, y, zBack - 0.005), c: BACK, b: backBone(y) });
    }
  } else if (P.ridge === 'sail') {
    // Scales: a fan of big ridged scales down the back and tail, splayed left/right so they read
    // from behind as well as in profile; accent-coloured tips
    const plate = (h, wd) => slab([[-wd, 0], [wd, 0], [wd * 0.75, h * 0.55], [wd * 0.2, h], [-wd * 0.45, h * 0.8], [-wd * 0.8, h * 0.4]], 0.02);
    const place = (pos, h, tilt, splay, bone) => {
      // local x runs along the spine, local y points out of the back (backward and up), z = thickness
      const X = new THREE.Vector3(0, 1, 0.25).normalize();
      const Y = new THREE.Vector3(Math.sin(splay), Math.sin(tilt), -Math.cos(tilt)).normalize();
      const Z = new THREE.Vector3().crossVectors(X, Y).normalize();
      const m = new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(pos);
      skin.add(plate(h, 0.045 + h * 0.15), { m, c: (x, y, z) => (_v0.set(x, y, z).sub(pos).dot(Y) > h * 0.55 ? mix(SKIN, ACC, 0.7) : BACK), b: bone });
    };
    for (let i = 0; i < 7; i++) {
      const t = i / 6, y = lerp(w('neck').y + 0.03, w('hips').y - 0.05, t);
      const ht = 0.1 + 0.17 * Math.sin(Math.PI * (0.12 + t * 0.8));
      place(new THREE.Vector3(0, y, -P.bodyZ * (0.78 + 0.1 * Math.sin(t * Math.PI))), ht, 0.45 - t * 0.5, (i % 2 ? 1 : -1) * 0.22, i === 0 ? 'neck' : backBone(y));
    }
    const tb = TAIL_BONES(P.tailN);
    for (let i = 0; i < 5; i++) {
      const p = w(tb[i]);
      place(new THREE.Vector3(p.x, p.y + P.tailR * 0.7, p.z - 0.02), 0.12 - i * 0.017, 1.25, (i % 2 ? 1 : -1) * 0.2, tb[i]);
    }
    // and a small crest on the casque
    const cm = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)).setPosition(new THREE.Vector3(...HC(0, 0.215, -0.11)));
    skin.add(slab([[-0.06, 0], [0.07, 0], [0.02, 0.075], [-0.03, 0.05]], 0.016), { m: cm, c: mix(SKIN, ACC, 0.5), b: 'head' });
  }

  // --- gear: bandana, belt -------------------------------------------------------------
  const chest = w('chest');
  {
    // knotted neckerchief: a collar ring, a triangle over the chest and a knot at the back
    const ny = w('neck').y - 0.025, r0 = P.neckR * 1.35 + 0.012;
    gear.add(torus(r0, 0.027, 4, 10), { m: M(0, ny, w('neck').z + 0.005, Math.PI / 2 + 0.25, 0, 0, 1, 1, (P.bodyZ / P.bodyR) * 1.05), c: ACC, b: 'chest' });
    const tw = role === 'tail' ? 1.35 : 1;
    gear.add(slab([[-0.13, 0], [0.13, 0], [0, -0.17]], 0.018), { m: M(0, ny - 0.005, w('neck').z + r0 * 0.95 + 0.012, -0.32, 0, 0, tw, 1, 1), c: (x, y) => (Math.abs(x) < 0.02 && y < ny - 0.1 ? shade(ACC, 0.82) : ACC), b: 'chest' });
    gear.add(ellipsoid(0.03, 0.025, 0.025, 5, 4), { m: M(0, ny + 0.005, w('neck').z - r0 - 0.005), c: shade(ACC, 0.85), b: 'chest' });
    gear.add(cone(0.03, 0.08, 4), { m: M(0.02, ny - 0.04, w('neck').z - r0 - 0.012, 0.3, 0, 0.4), c: ACC, b: 'chest' });
  }
  {
    // belt with a brass buckle
    const by = w('hips').y + 0.02;
    const pr = prof((by - yBot) / H);
    const rx = P.bodyR * pr + 0.012, rz = P.bodyZ * pr + 0.012 + P.belly * 0.4;
    gear.add(cyl(1, 1, 0.055, 14, true), { m: M(0, by, 0.006, 0, 0, 0, rx, 1, rz), c: LEATHER, b: 'hips' });
    gear.add(cyl(1, 1, 0.055, 14, true), { m: M(0, by, 0.006, 0, 0, 0, rx - 0.004, 1, rz - 0.004), c: LEATHER_D, b: 'hips' });
    const bw = role === 'tail' ? 0.11 : 0.075;
    gear.add(box(bw, bw * 0.75, 0.02), { m: M(0, by, rz + 0.008), c: BRASS, b: 'hips' });
    gear.add(box(bw * 0.6, bw * 0.38, 0.024), { m: M(0, by, rz + 0.01), c: shade(BRASS, 0.7), b: 'hips' });
  }


  // --- role extras ------------------------------------------------------------------------
  if (role === 'eyes') {
    // a spyglass on the belt (the slingshot is its own little mesh, drawn on shots)
    gear.add(cyl(0.022, 0.026, 0.16, 6), { m: M(-P.bodyR - 0.01, w('hips').y - 0.03, 0.02, 0, 0, 0.15), c: BRASS, b: 'hips' });
    gear.add(cyl(0.027, 0.027, 0.03, 6), { m: M(-P.bodyR - 0.022, w('hips').y - 0.11, 0.02, 0, 0, 0.15), c: LEATHER_D, b: 'hips' });
  }
  if (role === 'scales') {
    // bandolier of paint pots from the left shoulder to the right hip
    const a = new THREE.Vector3(P.bodyR * 0.8, chest.y + 0.12, 0), b = new THREE.Vector3(-P.bodyR * 0.95, w('hips').y + 0.03, 0);
    const pts = [];
    for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push([lerp(a.x, b.x, t), lerp(a.y, b.y, t)]); }
    const zAt = (x, y, sgn) => sgn * (Math.sqrt(Math.max(0, 1 - (x / (P.bodyR * 1.05)) ** 2)) * (P.bodyZ * prof(clamp01((y - yBot) / H)) / 0.9 + 0.022) + 0.012);
    const strapF = pts.map(([x, y]) => [x, y, zAt(x, y, 1)]);
    const strapB = pts.map(([x, y]) => [x, y, zAt(x, y, -1)]);
    gear.add(tube(strapF, 0.017, { nu: 4, capStart: 0, capEnd: 0, sx: 2.2 }), { c: LEATHER, b: (x, y) => torsoW(x, y) });
    gear.add(tube(strapB, 0.017, { nu: 4, capStart: 0, capEnd: 0, sx: 2.2 }), { c: LEATHER, b: (x, y) => torsoW(x, y) });
    const pots = [0xd9472f, 0x3f6fd8, 0xf2e24b, 0xf4efe4];
    for (let i = 0; i < 3; i++) {
      const p = strapF[1 + i * 2];
      gear.add(cyl(0.034, 0.03, 0.07, 6), { m: M(p[0], p[1] - 0.01, p[2] + 0.028), c: 0x9a8f86, b: (x, y) => torsoW(x, y) });
      gear.add(cyl(0.035, 0.035, 0.022, 6), { m: M(p[0], p[1] + 0.034, p[2] + 0.028), c: pots[i], b: (x, y) => torsoW(x, y) });
    }
  }
  if (role === 'tail') {
    // leather wrist cuffs for the strongman
    for (const s of ['L', 'R']) { const wr = w(`hand${s}`); gear.add(cyl(P.armR * 0.98, P.armR * 1.02, 0.07, 8, true), { m: M(wr.x, wr.y + 0.05, wr.z), c: LEATHER, b: `fore${s}` }); }
  }
  if (role === 'tongue') {
    // a pouch on the belt
    gear.add(box(0.07, 0.08, 0.04), { m: M(P.bodyR * 0.85, w('hips').y - 0.03, 0.06, 0, 0.5, 0), c: LEATHER, b: 'hips' });
  }

  // --- the Lone Ranger outfit: black domino mask over the eyes, and a white hat --------------
  {
    const maskPts = [];
    for (let i = 0; i <= 8; i++) { const a = (i / 8 - 0.5) * 2.6; maskPts.push(HC(Math.sin(a) * (SK[0] + 0.014), 0.16 + Math.cos(a * 1.6) * 0.012, 0.03 + Math.cos(a) * (SK[2] + 0.014))); }
    ranger.push([tube(maskPts, 0.032 * hs, { nu: 4, capStart: 1, capEnd: 1, sy: 0.55 }), { c: MASK, b: 'head' }]);
    for (const [side, bn] of [[1, 'eyeL'], [-1, 'eyeR']]) {
      const e = w(bn), r = P.eyeR * hs;
      const out = new THREE.Vector3(side * 0.52, 0.06, 0.85).normalize();
      const yaw = Math.atan2(out.x, out.z), k = turretLen * 0.8;
      ranger.push([torus(r * 0.74, r * 0.16, 3, 9), { m: M(e.x + out.x * r * k, e.y + out.y * r * k, e.z + out.z * r * k, 0, yaw, 0), c: MASK, b: bn }]);
    }
  }

  // --- hats (on the hat bone, scaled with the head): the posse hat, or the Ranger's white one + mask
  const hat = w('hat');
  const HM = M(hat.x, hat.y, hat.z, 0, 0, 0, hs);
  const gearR = gear.clone();
  for (const [sb, isR] of [[gear, false], [gearR, true]]) {
    for (const [g, m, c] of hatParts(role, ACC, isR)) sb.add(g, { m: m ? mul(HM, m) : HM, c: typeof c === 'function' ? (x, y, z, ...rest) => c((x - hat.x) / hs, (y - hat.y) / hs, (z - hat.z) / hs, ...rest) : c, b: 'hat' });
  }
  for (const [g, o] of ranger) gearR.add(g, o);
  const gearPosse = gear.build();
  const rangerGear = gearR.build();
  const skinGeo = skin.build();
  const height = w('head').y + 0.25 * hs;
  const hatTop = hat.y + HAT_TOP[role] * hs;
  const sphereB = new THREE.Sphere(new THREE.Vector3(0, hatTop * 0.5, -0.15), Math.max(1.0, hatTop * 0.62) + (role === 'tail' ? 0.25 : 0.1));
  return { P, rig, skinGeo, gearGeo: gearPosse, rangerGeo: rangerGear, height, hatTop, sphere: sphereB, tris: { skin: skin.triangles, gear: gear.triangles, ranger: gearR.triangles } };
}
const _v0 = new THREE.Vector3();

// small props that change hands: Eyes' slingshot, Scales' big brush
let _sling = null, _brush = null;
function slingshotGeo() {
  if (_sling) return _sling;
  const sb = new SkinBuilder(['p']);
  sb.add(cyl(0.012, 0.014, 0.12, 6), { m: M(0, -0.06, 0), c: 0x7a5032, b: 'p' });
  sb.add(cyl(0.01, 0.012, 0.09, 6), { m: M(0.03, 0.03, 0, 0, 0, -0.5), c: 0x7a5032, b: 'p' });
  sb.add(cyl(0.01, 0.012, 0.09, 6), { m: M(-0.03, 0.03, 0, 0, 0, 0.5), c: 0x7a5032, b: 'p' });
  sb.add(cyl(0.004, 0.004, 0.1, 4), { m: M(0, 0.06, -0.01, 0, 0, Math.PI / 2), c: 0xc9473a, b: 'p' });
  const g = sb.build(); g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight');
  return (_sling = g);
}
function brushGeo() {
  if (_brush) return _brush;
  const sb = new SkinBuilder(['p']);
  sb.add(cyl(0.012, 0.016, 0.34, 6), { m: M(0, 0.05, 0), c: 0xc49a62, b: 'p' });
  sb.add(cyl(0.022, 0.018, 0.04, 6), { m: M(0, 0.24, 0), c: 0x9a9a9a, b: 'p' });
  sb.add(cone(0.032, 0.1, 7), { m: M(0, 0.31, 0, Math.PI, 0, 0), c: 0xf2e24b, b: 'p' });
  const g = sb.build(); g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight');
  return (_brush = g);
}
// spinning stars for the dazed wobble (shared by every instance)
let _stars = null, _starMat = null;
function starsGeo() {
  if (_stars) return _stars;
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    const pts = [];
    for (let k = 0; k < 8; k++) { const r = k % 2 ? 0.032 : 0.085, b = (k / 8) * TAU; pts.push([Math.sin(b) * r, Math.cos(b) * r]); }
    const g = slab(pts, 0.025);
    g.applyMatrix4(M(Math.sin(a) * 0.26, Math.sin(a * 2) * 0.03, Math.cos(a) * 0.26, 0, a, 0));
    parts.push(g);
  }
  const sb = new SkinBuilder(['p']);
  for (const g of parts) sb.add(g, { c: 0xffd23a, b: 'p' });
  const g = sb.build(); g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight');
  return (_stars = g);
}
export function starsMesh() {
  if (!_starMat) _starMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
  const m = new THREE.Mesh(starsGeo(), _starMat);
  m.visible = false;
  return m;
}

const CACHE = new Map();
function roleData(role) {
  let d = CACHE.get(role);
  if (!d) {
    d = buildRole(role);
    d.chan = new Map();
    const chans = [...d.rig.names, 'rig', 'ftL', 'ftR', 'sq', 'tongue', 'tailC', 'eyes', 'hatT', 'prop', 'look'];
    chans.forEach((c, i) => d.chan.set(c, i));
    d.chans = chans;
    d.clips = {};
    for (const k in CHAM_CLIPS) d.clips[k] = compileClip(CHAM_CLIPS[k], d.chan);
    CACHE.set(role, d);
  }
  return d;
}

// ------------------------------------------------------------------------------------
// the factory
// ------------------------------------------------------------------------------------
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler();
const _target = new THREE.Vector3(), _pole = new THREE.Vector3(), _hipInv = new THREE.Matrix4(), _q3 = new THREE.Quaternion();
const MOUNT_KEYS = ['', 'drive', 'ride', 'horse', 'pilot', 'cradle'];
const SIDES = ['L', 'R'].map((s) => ({ s, arm: `arm${s}`, fore: `fore${s}`, hand: `hand${s}`, sh: `sh${s}`, ft: `ft${s}`, thigh: `thigh${s}`, shin: `shin${s}`, foot: `foot${s}` }));
const ST = { d: 0, lift: 0, load: 0 };
let _seed = 0;
const MOUNT_FEET = { // ankle targets relative to the seat surface (root), per mount kind
  1: [0.16, -0.36, 0.42], 2: [0.17, -0.38, 0.36], 3: [0.36, -0.52, 0.04], 4: [0.15, -0.3, 0.42], 5: [0.16, -0.34, 0.34],
};

export function createChameleon(role) {
  if (!ROLE[role]) role = 'tongue';
  const D = roleData(role);
  const P = D.P, rig = D.rig;
  const root = new THREE.Group();
  root.name = `chameleon:${role}`;
  const bones = makeBones(rig);
  const B = bones.by;
  root.add(bones.root);
  const skeleton = new THREE.Skeleton(bones.list, rig.inverses);
  const skinMat = paintableMaterial(0xffffff, { vertexColors: true });
  skinMat.userData.paint.uHeight.value = D.height + 0.05;
  const gearMat = toonMaterial(0xffffff, { vertexColors: true });
  const skinMesh = skinned(D.skinGeo, skinMat, skeleton, D.sphere);
  const gearMesh = skinned(D.gearGeo, gearMat, skeleton, D.sphere);
  skinMesh.name = 'skin'; gearMesh.name = 'gear';
  root.add(skinMesh, gearMesh);
  const mats = [skinMat];

  // hand props
  let prop = null, propHome = null, propHand = null;
  if (role === 'eyes' || role === 'scales') {
    prop = new THREE.Mesh(role === 'eyes' ? slingshotGeo() : brushGeo(), gearMat);
    prop.castShadow = true;
    propHome = role === 'eyes' ? { bone: B.hips, p: [P.bodyR * 0.95, -0.02, -0.05], r: [0.2, 0, -0.35] } : { bone: B.chest, p: [-0.04, 0.02, -P.bodyZ - 0.05], r: [0, 0, 0.6] };
    propHand = role === 'eyes' ? { bone: B.handL, p: [0, -0.1, 0.03], r: [-1.2, 0, 0] } : { bone: B.handR, p: [0, -0.07, 0.02], r: [Math.PI, 0, 0] };
    const attach = (spec) => { spec.bone.add(prop); prop.position.set(...spec.p); prop.rotation.set(...spec.r); };
    attach(propHome);
    prop.userData.attach = attach;
  }
  const stars = starsMesh();
  B.head.add(stars); stars.position.set(0, 0.42 * P.hs, -0.02);

  // anchors
  const carry = new THREE.Group(); carry.name = 'carry'; B.chest.add(carry);
  const carry2 = new THREE.Group(); carry2.name = 'carry2';
  if (role === 'tail') { B.tail4.add(carry2); carry2.position.set(0, 0.2, 0.02); } else { B.chest.add(carry2); carry2.position.set(P.bodyR + 0.12, -0.12, 0.06); }
  const tag = new THREE.Group(); tag.name = 'tag'; tag.position.set(0, D.hatTop + 0.42, 0); root.add(tag);

  // ---- animation state ----------------------------------------------------------
  const nC = D.chans.length;
  const pose = new Float32Array(nC * 3);
  const ci = (n) => D.chan.get(n) * 3;
  const CI = {}; for (const n of D.chans) CI[n] = ci(n);
  const clips = new ClipPlayer(D.clips);
  const C = (n, j) => pose[CI[n] + j];
  const W = { move: 0, sneak: 0, sprint: 0, carry: 0, gold: 0, paint: 0, dazed: 0, busy: 0, brace: 0, shield: 0, seat: 0, swim: 0, air: 0, hurt: 0, talk: 0, drive: 0, ride: 0, horse: 0, pilot: 0, cradle: 0, hold: 0, ghost: 1 };
  const feet = [new THREE.Vector3(), new THREE.Vector3()];
  const seed = ++_seed;
  let phase = hash(seed * 3.7), speedS = 0, aimS = 0, steerS = 0, yawPrev = null, yawRate = 0, accel = 0, prevSpeed = 0;
  const vel = new THREE.Vector3(), lastPos = new THREE.Vector3(); let hasLast = false;
  let landSq = 0, wasGrounded = true, airTime = 0, vyS = 0, busyT = 0, timeAcc = hash(seed * 9.1) * 100;
  const eyeState = [{ y: 0, p: 0, ty: 0, tp: 0, next: 0 }, { y: 0, p: 0, ty: 0, tp: 0, next: 0.7 }];
  const tailHist = new Float32Array(48), tailHistV = new Float32Array(48); let tailHead = 0;
  const hatSpring = new Spring(3.2, 0.35);
  let spread = 1, ghost = 1, outfit = 'posse', reach = 6.5, holdDefeat = 0;
  const tongueBones = TONGUE_BONES.map((n) => B[n]);
  const tailBones = TAIL_BONES(P.tailN).map((n) => B[n]);
  const baseCurl = TAIL_BONES(P.tailN).map((_, i) => {
    const t = i / (P.tailN - 1);
    if (role === 'tail') return [0.02, -0.06, 0.12, 0.42, 0.62, 0.78, 0.92, 1.05, 1.15, 1.2][i]; // a big spiral held off the ground
    return (-0.32 + t * 1.15 + (t > 0.3 ? 0.15 : 0)) * P.curl;
  });

  const api = {
    root, height: D.height, anchors: { carry, carry2, tag, head: B.head },
    role,
    setPaint(colorInt, cover, fresh) {
      if (fresh) spread = 0;
      for (const m of mats) {
        const u = m.userData.paint;
        if (colorInt >= 0) u.uPaint.value.setHex(colorInt);
        u.uCover.value = colorInt >= 0 ? clamp01(fin(cover, 1)) : 0;
      }
    },
    setGhost(a) {
      a = clamp01(fin(a, 1));
      if (a === ghost) return;
      const was = ghost < 1;
      ghost = a;
      for (const m of [skinMat, gearMat]) { m.opacity = a; if ((a < 1) !== was) { m.transparent = a < 1; m.depthWrite = true; m.needsUpdate = true; } }
      skinMesh.castShadow = gearMesh.castShadow = a >= 1;
      if (prop) prop.castShadow = a >= 1;
    },
    setOutfit(name) {
      outfit = name === 'ranger' ? 'ranger' : 'posse';
      gearMesh.geometry = outfit === 'ranger' ? D.rangerGeo : D.gearGeo;
    },
    play(name, opts = {}) {
      opts = opts || {};
      let clip = name;
      if (name === 'flinch') clip = 'hurt';
      if (name === 'emote') clip = `emote_${opts.k || 'howdy'}`;
      if (name === 'attack' || name === 'ability' || name === 'super') clip = `${name}_${role}`;
      if (!D.clips[clip]) { if (name === 'emote') clip = 'emote_howdy'; else return; }
      if (clip === 'attack_tongue' || clip === 'ability_tongue') {
        reach = clamp(fin(opts.reach, clip === 'attack_tongue' ? ROLE_DEFS.tongue.attack.range : 12), 1, 28);
        // longer lashes take a little longer to reach and to reel back
        clips.play(clip, 1 / (0.75 + reach / 28 * 0.75));
      } else if (clip === 'land') {
        if (landSq > 0.5) return;
        landSq = 1; clips.play(clip);
      } else clips.play(clip);
      if (clip === 'defeat') holdDefeat = 1;
    },
    update(dt, s) {
      dt = clamp(fin(dt, 0), 0, 0.1);
      s = s || {};
      const t = fin(s.t, timeAcc += dt);
      const speed = clamp(fin(s.speed, 0), 0, 14);
      const mount = clamp(Math.round(fin(s.mount, 0)), 0, 5);
      // what is really in the arms: carried eggs are parented to anchors.carry, and the Golden
      // Egg (eggs.js names its root 'egg:golden') always gets the two-armed hug, even from a
      // caller that only counts eggs
      let carryN = clamp(Math.round(fin(s.carry, 0)), 0, 3), inArms = 0;
      for (const c of carry.children) if (c.visible) { inArms++; if (c.name === 'egg:golden') carryN = 3; }
      // a rear plane seat (mount 5) cradles only when there is something to cradle; with the
      // egg strapped into the plane's own basket the rider is a passenger holding on
      const cradling = mount === 5 && (carryN > 0 || inArms > 0);
      const grounded = s.grounded !== false || mount > 0 || s.seated;
      const k = (r) => 1 - Math.exp(-r * dt);

      // --- measure the root's motion (works in-game and in the viewer) ---
      root.getWorldPosition(_v);
      if (hasLast && dt > 0) {
        const dx = _v.x - lastPos.x, dz = _v.z - lastPos.z;
        if (Math.abs(dx) + Math.abs(dz) > 3) vel.set(0, 0, 0); else { vel.x += (dx / dt - vel.x) * k(10); vel.z += (dz / dt - vel.z) * k(10); }
      }
      lastPos.copy(_v); hasLast = true;
      root.getWorldQuaternion(_q);
      _e.setFromQuaternion(_q, 'YXZ');
      const yaw = _e.y;
      if (yawPrev !== null && dt > 0) { const dy = wrapAngle(yaw - yawPrev); yawRate = damp(yawRate, Math.abs(dy) > 1.2 ? 0 : clamp(dy / dt, -8, 8), 9, dt); }
      yawPrev = yaw;
      // movement direction in the body frame (forward if unknown)
      const sY = Math.sin(-yaw), cY = Math.cos(-yaw);
      let mvx = vel.x * cY + vel.z * sY, mvz = -vel.x * sY + vel.z * cY;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.6 && !mount) { mvx /= ml; mvz /= ml; } else { mvx = 0; mvz = 1; }

      // --- damped state weights ---
      const busy = !!s.busy && !mount;
      speedS = damp(speedS, mount ? 0 : speed, 10, dt);
      accel = damp(accel, dt > 0 ? clamp((speedS - prevSpeed) / dt, -20, 20) : 0, 6, dt); prevSpeed = speedS;
      W.move = damp(W.move, sstep(0.12, 1.0, speedS) * (mount || s.seated ? 0 : 1), 9, dt);
      W.sneak = damp(W.sneak, s.sneak && !mount ? 1 : 0, 8, dt);
      W.sprint = damp(W.sprint, s.sprint && !mount ? sstep(3, 6, speedS) : 0, 6, dt);
      W.carry = damp(W.carry, carryN > 0 && carryN < 3 ? 1 : 0, 9, dt);
      W.gold = damp(W.gold, carryN === 3 ? 1 : 0, 7, dt);
      W.paint = damp(W.paint, s.painting && !mount ? 1 : 0, 8, dt);
      W.dazed = damp(W.dazed, s.dazed ? 1 : 0, 5, dt);
      W.busy = damp(W.busy, busy ? 1 : 0, 6, dt);
      W.brace = damp(W.brace, s.brace && !mount ? 1 : 0, 11, dt);
      W.shield = damp(W.shield, s.shield ? 1 : 0, 8, dt);
      W.seat = damp(W.seat, s.seated && !mount ? 1 : 0, 5, dt);
      W.swim = damp(W.swim, s.swim && !mount ? 1 : 0, 5, dt);
      W.hurt = damp(W.hurt, s.hurt ? 1 : 0, 12, dt);
      W.talk = damp(W.talk, s.talking ? 1 : 0, 6, dt);
      W.drive = damp(W.drive, mount === 1 ? 1 : 0, 7, dt);
      W.ride = damp(W.ride, mount === 2 ? 1 : 0, 7, dt);
      W.horse = damp(W.horse, mount === 3 ? 1 : 0, 7, dt);
      W.pilot = damp(W.pilot, mount === 4 ? 1 : 0, 7, dt);
      W.cradle = damp(W.cradle, mount === 5 ? 1 : 0, 7, dt);
      W.hold = damp(W.hold, cradling ? 1 : 0, 7, dt);
      const wMount = Math.min(1, W.drive + W.ride + W.horse + W.pilot + W.cradle);
      const wSit = Math.min(1, W.seat + wMount);
      vyS = damp(vyS, fin(s.vy, 0), 12, dt);
      if (!grounded) airTime += dt; else airTime = 0;
      W.air = damp(W.air, !grounded && !s.swim && airTime > 0.06 ? 1 : 0, 14, dt);
      if (grounded && !wasGrounded && airTime === 0 && !mount) { // touchdown: squash by how hard we hit
        const hard = clamp01((-vyS - 2) / 8);
        if (landSq < 0.5 && hard > 0.05) { landSq = 0.4 + hard * 0.6; clips.play('land', 1); }
      }
      wasGrounded = grounded;
      landSq = Math.max(0, landSq - dt * 2.2);
      aimS = dampAngle(aimS, clamp(wrapAngle(fin(s.aim, 0)), -2.6, 2.6), 10, dt);
      steerS = damp(steerS, clamp(fin(s.steer, 0), -1, 1), 8, dt);
      if (busy) busyT += dt; else busyT = 0;
      if (holdDefeat > 0 && (speedS > 0.6 || mount)) holdDefeat = 0;
      spread = Math.min(1, spread + dt * 1.5);
      for (const m of mats) { m.userData.paint.uSpread.value = spread; m.userData.paint.uBaseY.value = root.position.y; }

      // --- clips (additive pose offsets) ---
      pose.fill(0);
      clips.update(dt, pose);

      // --- locomotion phase: cadence chosen so stance feet move at the body's speed ---
      const legLen = P.thigh + P.shin;
      const wCarryAny = Math.max(W.carry, W.gold);
      const duty = lerp(lerp(lerp(0.42, 0.62, W.sneak), 0.3, W.sprint), 0.52, wCarryAny * (1 - W.sprint));
      const halfMax = legLen * lerp(lerp(lerp(0.6, 0.42, W.sneak), 0.78, W.sprint), 0.4, wCarryAny);
      const half = Math.min(halfMax, 0.08 + speedS * 0.09);
      const freq = speedS > 0.05 ? clamp((speedS * duty) / (2 * Math.max(0.05, half)), 0.8, 5.2) : 1.2;
      if (W.move > 0.01 || W.swim > 0.01) phase = (phase + freq * dt) % 1;
      const run = W.move;

      // --- feet (root space), then hips height, then IK ---
      const ankle = rig.ankle;
      const footX = P.bodyR * 0.5 + lerp(0.035, 0.09, W.brace) + 0.03 * wCarryAny;
      const stance = (ph) => {
        if (ph < duty) { const u = ph / duty; ST.d = (0.5 - u) * 2 * half; ST.lift = 0; ST.load = 1 - Math.abs(u - 0.5) * 2; return; }
        const u = (ph - duty) / (1 - duty);
        const lift = lerp(lerp(0.09, 0.16, W.sneak), 0.2, W.sprint) * (0.4 + 0.6 * sstep(0.5, 3, speedS)) * (1 - 0.4 * wCarryAny);
        ST.d = (-0.5 + smooth(u)) * 2 * half; ST.lift = Math.sin(u * Math.PI) * lift; ST.load = 0;
      };
      let compress = 0;
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1, SD = SIDES[i], ph = i ? (phase + 0.5) % 1 : phase;
        stance(ph);
        const d = ST.d, lift = ST.lift;
        compress += ST.load;
        const tgt = feet[i].set(side * footX, ankle, 0.01 + W.brace * 0.12 * side);
        // walking target: along the movement direction
        tgt.x += mvx * d * run; tgt.z += mvz * d * run; tgt.y += lift * run;
        // tiptoe when sneaking: heels up
        tgt.y += W.sneak * 0.03;
        // dazed: stumbling feet
        if (W.dazed > 0.01) { tgt.x += W.dazed * Math.sin(t * 2.3 + side) * 0.06; tgt.z += W.dazed * Math.sin(t * 1.7 + side * 2) * 0.07; tgt.y += W.dazed * Math.max(0, Math.sin(t * 4.6 + (side > 0 ? 0 : Math.PI))) * 0.05; }
        // busy: feet set apart at the crate
        tgt.x += W.busy * side * 0.04; tgt.z += W.busy * (side > 0 ? 0.06 : -0.05);
        // seated (camp log, 0.38 m): feet forward on the ground
        tgt.lerp(_v2.set(side * (footX + 0.03), ankle, 0.42), W.seat);
        // mounts: relative to the seat surface
        for (let mk = 1; mk <= 5; mk++) {
          const wv = W[MOUNT_KEYS[mk]];
          if (wv < 0.001) continue;
          const mf = MOUNT_FEET[mk];
          const legs = mk === 3 ? 1 : legLen / 0.5;
          _v2.set(side * mf[0], mf[1] * Math.min(1.15, legs), mf[2] * Math.min(1.1, legs));
          tgt.lerp(_v2, wv);
        }
        // swimming: a frog kick behind the body
        if (W.swim > 0.01) { const sw = Math.sin(ph * TAU); _v2.set(side * (footX + 0.05 + 0.05 * sw), 0.32 + 0.05 * sw, -0.42 - 0.12 * Math.cos(ph * TAU)); tgt.lerp(_v2, W.swim); }
        // airborne: tuck going up, reach down coming down
        if (W.air > 0.01) { const up = clamp01(vyS / 6); _v2.set(side * (footX + 0.02), ankle + lerp(0.08, 0.24, up), lerp(0.04, 0.12, up) + side * 0.04); tgt.lerp(_v2, W.air); }
        // clip offsets
        tgt.x += C(SD.ft, 0) * side; tgt.y += C(SD.ft, 1); tgt.z += C(SD.ft, 2);
      }
      compress /= 2;

      // hips height and attitude
      const crouchH = -0.035 + lerp(0, -0.1, W.sneak) - 0.045 * W.sprint - 0.035 * wCarryAny - 0.05 * W.paint - 0.06 * W.brace - 0.05 * W.busy;
      const bobRun = run * (Math.cos(phase * TAU * 2) * lerp(0.025, 0.045, W.sprint) * (1 - 0.6 * W.sneak) - 0.02 - 0.02 * W.sprint);
      const breathe = Math.sin(t * 1.9) * 0.006;
      let hipsY = rig.hipsY + crouchH + bobRun + breathe - landSq * 0.13;
      hipsY = lerp(hipsY, 0.38 + 0.13, W.seat); // butt on the log
      hipsY = lerp(hipsY, 0.12 + (W.horse * 0.03) + Math.abs(Math.sin(t * 7.5)) * 0.012 * (W.horse + W.ride * 0.4), wMount);
      hipsY = lerp(hipsY, rig.hipsY * 0.55, W.swim);
      hipsY += W.air * (clamp01(vyS / 6) * 0.06 - 0.02);
      hipsY += C('rig', 1);
      const sway = run * Math.sin(phase * TAU) * (0.012 + 0.035 * wCarryAny + (role === 'tail' ? 0.012 : 0));
      B.hips.position.set(sway + C('rig', 0), hipsY, -W.seat * 0.02 + C('rig', 2) + W.drive * 0.04);
      // lean: speed, sprint, acceleration, turns
      const lean = run * (0.07 + 0.25 * W.sprint + 0.12 * W.sneak - 0.12 * wCarryAny) + clamp(accel * 0.02, -0.15, 0.2) * run + W.busy * 0.1 + W.paint * 0.12 + W.brace * 0.22;
      const turnRoll = clamp(-yawRate * speedS * 0.025, -0.35, 0.35) * (1 - wMount);
      const waddle = run * wCarryAny * Math.sin(phase * TAU) * (role === 'tail' ? 0.16 : 0.12);
      const twist = run * Math.sin(phase * TAU) * (0.16 + 0.08 * W.sprint) * (1 - wCarryAny * 0.6);
      const swimPitch = W.swim * 1.15;
      const dz = W.dazed * Math.sin(t * 3.1) * 0.16;
      B.hips.rotation.set(lean * 0.6 + swimPitch - W.seat * 0.05 + C('hips', 0) - wMount * 0.04, twist * 0.6 + C('hips', 1) + W.dazed * Math.sin(t * 1.4) * 0.2, turnRoll + waddle + dz + C('hips', 2));
      const sq = 1 - landSq * 0.16 + C('sq', 0);
      B.hips.scale.set(1 + (1 - sq) * 0.5, sq, 1 + (1 - sq) * 0.5);

      // spine and chest: counter-twist, hunch, breathe
      const hunch = W.sneak * 0.32 + W.busy * 0.42 + W.paint * 0.22 + W.seat * 0.18 + W.drive * 0.12 + W.pilot * 0.1 - wCarryAny * 0.12 - W.gold * 0.06;
      B.spine.rotation.set(lean * 0.25 + hunch * 0.45 + breathe * 1.5 + C('spine', 0) - swimPitch * 0.1, -twist * 0.5 + C('spine', 1), -waddle * 0.4 + C('spine', 2) - dz * 0.6);
      const busyCyc = W.busy * Math.sin(busyT * TAU / 1.6) * 0.06;
      B.chest.rotation.set(lean * 0.2 + hunch * 0.55 + breathe * 2 + C('chest', 0) + busyCyc, -twist * 0.7 + C('chest', 1) + aimS * 0.25 * (1 - wMount), -waddle * 0.3 + C('chest', 2) + Math.sin(busyT * TAU / 3.2) * W.busy * 0.08);

      // neck and head: stabilise against the bob, look where we aim, glance into turns
      const look = clamp(aimS * 0.6 + yawRate * 0.08 + C('look', 1), -1.25, 1.25);
      const headPitch = -lean * 0.65 - hunch * 0.55 + W.dazed * 0.25 + W.busy * 0.55 + W.paint * 0.3 - swimPitch * 0.85 + W.seat * 0.08 - bobRun * 1.2;
      const nod = W.talk * (Math.sin(t * 5.3) * 0.06 + Math.sin(t * 2.1) * 0.04);
      B.neck.rotation.set(headPitch * 0.4 + C('neck', 0), look * 0.35 + C('neck', 1), C('neck', 2) + W.dazed * Math.sin(t * 2.6) * 0.15);
      B.head.rotation.set(headPitch * 0.6 + C('head', 0) + nod + Math.sin(t * 0.9) * 0.02, look * 0.65 + C('head', 1) + wander(t * 0.3, 3) * 0.12 * (1 - run) * (1 - W.busy), C('head', 2) - turnRoll * 0.6 + W.dazed * Math.sin(t * 3.7) * 0.22 + wander(t * 0.2, 9) * 0.05);
      const talkJaw = W.talk * Math.max(0, Math.sin(t * 13) * 0.5 + Math.sin(t * 7.3) * 0.5) * 0.28;
      B.jaw.rotation.set(0.02 + talkJaw + C('jaw', 0) + W.dazed * 0.18 + W.sprint * 0.1 + Math.max(0, -bobRun) * 0.5, C('jaw', 1), C('jaw', 2));

      // eyes: independent saccades; lock forward toward the aim when fighting or acting
      const focus = clamp01(Math.abs(aimS) > 0.05 ? 0.7 : 0) * (1 - W.dazed);
      const eyeRange = role === 'eyes' ? 1.25 : 0.85;
      for (let i = 0; i < 2; i++) {
        const E = eyeState[i];
        if (t >= E.next || t < E.next - 6) {
          const h = hash(Math.floor(t * 3.1) + i * 17.3 + role.length);
          E.ty = (h * 2 - 1) * eyeRange; E.tp = (hash(h * 91.7) * 2 - 1) * 0.35;
          E.next = t + 0.45 + hash(h * 13.1) * 1.6;
        }
        const side = i === 0 ? 1 : -1;
        let ty = E.ty, tp = E.tp;
        // converge on the aim (a turret eye points forward by swinging inward)
        ty = lerp(ty, -side * 0.55 + aimS * 0.4, focus);
        tp = lerp(tp, 0.05, focus);
        if (W.dazed > 0.01) { ty = lerp(ty, Math.sin(t * 6 + i * 3) * 1.2, W.dazed); tp = lerp(tp, Math.cos(t * 6 + i * 3) * 0.5, W.dazed); }
        ty += C('eyes', 0) * -side + C('eyes', 2) * side; tp += C('eyes', 1);
        E.y = damp(E.y, ty, 16, dt); E.p = damp(E.p, tp, 16, dt);
        const eb = i === 0 ? B.eyeL : B.eyeR;
        eb.rotation.set(-E.p, E.y, 0);
      }

      // hat: a sprung brim that lags the head
      const hatT = hatSpring.step(-lean * 0.2 - bobRun * 2 + landSq * 0.25, dt);
      B.hat.position.set(0, 0.235 * P.hs + C('hatT', 1) + Math.max(0, hatT) * 0.04, -0.005 + C('hatT', 2));
      B.hat.rotation.set(-0.1 + hatT * 0.35 + C('hat', 0), (role === 'tongue' ? 0.08 : 0) + C('hat', 1), (role === 'tail' ? -0.06 : role === 'eyes' ? 0.12 : role === 'scales' ? -0.1 : 0.05) + C('hat', 2));

      // --- arms (FK), right side mirrored so poses read symmetric ---
      const swing = run * Math.sin(phase * TAU) * lerp(lerp(0.55, 0.85, W.sprint), 0.1, W.sneak) * (1 - wCarryAny);
      const armPose = (s2, side) => {
        const sw = s2 === 'L' ? -swing : swing; // arms counter the legs
        let ax = sw - 0.08, az = P.armOut + breathe * 2, ay = 0, fx = -0.45 - W.sprint * 0.9 - Math.abs(sw) * 0.2, fy = 0, fz = 0, hx = 0, hz = 0;
        // sneaking: cartoon burglar paws up
        ax = lerp(ax, -0.75 + sw * 0.3, W.sneak); fx = lerp(fx, -1.55, W.sneak); hx = lerp(hx, 0.9, W.sneak); az = lerp(az, 0.22, W.sneak);
        // carrying one/two eggs: both arms cradle in front of the chest
        ax = lerp(ax, -0.62, W.carry); az = lerp(az, -0.08, W.carry); fx = lerp(fx, -1.3, W.carry); fy = lerp(fy, 0.75, W.carry); hx = lerp(hx, -0.2, W.carry);
        // the Golden Egg: a big hug, elbows wide
        ax = lerp(ax, -0.85, W.gold); az = lerp(az, 0.5, W.gold); fx = lerp(fx, -1.0, W.gold); fy = lerp(fy, 1.1, W.gold);
        // painting: scrubbing paint over the body
        const pc = Math.sin(t * 9 + (side > 0 ? 0 : Math.PI));
        ax = lerp(ax, -0.55 + pc * 0.35, W.paint); az = lerp(az, -0.1 + pc * 0.15, W.paint); fx = lerp(fx, -1.7, W.paint); fy = lerp(fy, 0.5, W.paint);
        // busy at the crate: reach down and rummage, the same loop every time
        const bc = Math.sin(busyT * TAU / 1.6 + (side > 0 ? 0 : 2.1));
        ax = lerp(ax, -0.95 + bc * 0.22, W.busy); az = lerp(az, 0.08, W.busy); fx = lerp(fx, -0.55 + bc * 0.3, W.busy); hx = lerp(hx, 0.4, W.busy);
        // brace: forearms crossed as a guard
        ax = lerp(ax, -1.05, W.brace); az = lerp(az, -0.25, W.brace); fx = lerp(fx, -1.5, W.brace); fy = lerp(fy, 0.9, W.brace);
        // shield (buffed): fists up, guard
        ax = lerp(ax, -0.6, W.shield * (1 - W.brace)); fx = lerp(fx, -1.9, W.shield * (1 - W.brace));
        // dazed: floppy
        az = lerp(az, 0.5 + Math.sin(t * 3 + side) * 0.3, W.dazed); ax = lerp(ax, Math.sin(t * 2.2 + side * 2) * 0.4, W.dazed); fx = lerp(fx, -0.2, W.dazed);
        // seated: hands on knees; talking adds a gesturing right hand
        const talkG = s2 === 'R' ? W.talk * (0.5 + Math.sin(t * 2.7) * 0.25) : 0;
        ax = lerp(ax, -0.55 - talkG * 0.6, W.seat); az = lerp(az, 0.06, W.seat); fx = lerp(fx, -0.75 - talkG * 0.8, W.seat); fy = lerp(fy, talkG * 0.6, W.seat);
        // driving: hands on the wheel, steering
        const st = steerS * (s2 === 'L' ? 1 : -1);
        ax = lerp(ax, -1.0 - st * 0.3, W.drive); az = lerp(az, 0.0, W.drive); fx = lerp(fx, -0.85 + st * 0.3, W.drive); fy = lerp(fy, 0.5, W.drive);
        // riding the buggy: one hand on the rail, one on the knee
        ax = lerp(ax, s2 === 'L' ? -0.3 : -0.5, W.ride); az = lerp(az, s2 === 'L' ? 0.75 : 0.05, W.ride); fx = lerp(fx, s2 === 'L' ? -0.4 : -0.9, W.ride);
        // horseback: reins low and forward
        ax = lerp(ax, -0.7, W.horse); az = lerp(az, 0.05, W.horse); fx = lerp(fx, -1.05, W.horse); fy = lerp(fy, 0.45, W.horse);
        // pilot: stick and throttle
        ax = lerp(ax, s2 === 'R' ? -0.75 - steerS * 0.15 : -0.5, W.pilot); fx = lerp(fx, -1.0, W.pilot); fy = lerp(fy, 0.3, W.pilot);
        // cradling the egg in the plane
        const wc = W.cradle * W.hold, wp = W.cradle - wc;
        ax = lerp(ax, -0.55, wc); az = lerp(az, -0.05, wc); fx = lerp(fx, -1.35, wc); fy = lerp(fy, 0.8, wc);
        // a passenger in the plane: one hand clamps the hat on against the wind, one grips the rim
        if (s2 === 'R') { ax = lerp(ax, -2.5, wp); az = lerp(az, 0.45, wp); fx = lerp(fx, -1.7, wp); fy = lerp(fy, 0.2, wp); }
        else { ax = lerp(ax, -0.8, wp); az = lerp(az, 0.15, wp); fx = lerp(fx, -0.9, wp); fy = lerp(fy, 0.3, wp); }
        // swimming: doggy paddle
        const pd = (phase + (side > 0 ? 0 : 0.5)) * TAU;
        ax = lerp(ax, -1.5 + Math.sin(pd) * 0.6, W.swim); fx = lerp(fx, -0.9 + Math.cos(pd) * 0.5, W.swim); az = lerp(az, 0.15, W.swim);
        // airborne: arms fly up on the way up and flail coming down
        const up = clamp01(vyS / 6);
        ax = lerp(ax, lerp(-0.6 + Math.sin(t * 14 + side) * 0.3, -2.4, up) * (1 - wCarryAny), W.air * (1 - wCarryAny)); az = lerp(az, 0.55, W.air * (1 - wCarryAny));
        // hurt flag: recoil
        ax -= W.hurt * 0.4; az += W.hurt * 0.3;
        const b = side, SD = SIDES[side > 0 ? 0 : 1];
        B[SD.arm].rotation.set(ax + C(SD.arm, 0), (ay + C(SD.arm, 1)) * b, (az + C(SD.arm, 2)) * b);
        B[SD.fore].rotation.set(fx + C(SD.fore, 0), (fy + C(SD.fore, 1)) * b, (fz + C(SD.fore, 2)) * b);
        B[SD.hand].rotation.set(hx + C(SD.hand, 0), C(SD.hand, 1) * b, (hz + C(SD.hand, 2)) * b);
        B[SD.sh].rotation.set(C(SD.sh, 0), C(SD.sh, 1) * b, (breathe * 3 + W.shield * 0.1 + C(SD.sh, 2)) * b);
      };
      armPose('L', 1); armPose('R', -1);

      // --- tail: base curl + a delayed whip of the body's sway ---
      tailHead = (tailHead + 1) % tailHist.length;
      tailHist[tailHead] = -twist * 0.9 - yawRate * 0.12 + W.dazed * Math.sin(t * 2) * 0.5 + C('tailC', 1);
      tailHistV[tailHead] = -bobRun * 3 + accel * 0.02 + landSq * 0.5;
      const uncurl = clamp01(0.55 * W.sprint + 0.25 * run * (1 - wCarryAny) + 0.3 * W.swim + 0.5 * W.air - 0.3 * W.sneak + C('tailC', 0));
      const lift = C('tailC', 2) + W.brace * 0.25 - W.seat * 0.2 - wMount * 0.15;
      const nT = tailBones.length;
      for (let i = 0; i < nT; i++) {
        const delay = Math.min(tailHist.length - 1, Math.round(i * 1.6));
        const j = (tailHead - delay + tailHist.length) % tailHist.length;
        const c = baseCurl[i] * (1 - uncurl * 0.85) + (i === 0 ? lift : 0) + tailHistV[j] * 0.06 + Math.sin(t * 1.3 - i * 0.45) * 0.03 * (1 + i * 0.1);
        tailBones[i].rotation.set(c, tailHist[j] * (0.12 + i * 0.03) + (i === 0 ? W.seat * 0.0 : 0), 0);
      }

      // --- tongue: rest inside the mouth; the lash extends along the head's facing ---
      const tng = clamp01(C('tongue', 0));
      const L = tng * (clips.name.startsWith('super_tongue') ? 2.4 : reach);
      const segL = Math.max(0.012, L / (TONGUE_N - 1));
      const wave = C('tongue', 1);
      for (let i = 1; i < TONGUE_N; i++) {
        tongueBones[i].position.set(0, 0, segL);
        tongueBones[i].rotation.set(Math.sin(t * 20 + i) * wave * 0.08, Math.sin(t * 17 - i * 1.3) * wave * 0.15, 0);
      }
      // aim the lash: whatever the head has not turned, the tongue root turns; dip toward chest height at range
      const headYaw = B.head.rotation.y + B.neck.rotation.y;
      tongueBones[0].rotation.set(-B.jaw.rotation.x * 0.8 + Math.atan2(Math.max(0, D.height * 0.62 - 0.8), Math.max(1, L)) * tng, clamp(aimS - headYaw, -0.9, 0.9) * tng, 0);
      tongueBones[0].position.z = 0.06 * P.hs - (1 - tng) * 0.03;
      gearMesh.frustumCulled = tng < 0.02;
      if (clips.name.startsWith('super_tongue') && tng > 0.05) { // lasso: spin the extended tongue overhead
        tongueBones[0].rotation.set(-1.2, t * 14, 0);
      }

      // --- hand props: drawn for shots / paint flicks ---
      if (prop) {
        const want = C('prop', 0) > 0.5;
        const inHand = prop.parent === propHand.bone;
        if (want !== inHand) prop.userData.attach(want ? propHand : propHome);
      }

      // --- anchors ---
      carry.position.set(0, lerp(lerp(-0.15, -0.24, W.gold), -0.16, W.cradle * W.hold), lerp(lerp(P.bodyZ + 0.12, P.bodyZ + 0.27, W.gold), P.bodyZ + 0.14, W.cradle * W.hold) + P.belly);

      // --- stars ---
      stars.visible = W.dazed > 0.08;
      if (stars.visible) { stars.rotation.y = t * 4.2; stars.scale.setScalar(0.4 + 0.6 * W.dazed); stars.rotation.z = Math.sin(t * 3) * 0.15; }

      // --- legs: IK in the hips' parent (= root) space ---
      B.hips.updateMatrix();
      _hipInv.copy(B.hips.matrix).invert();
      _q3.copy(B.hips.quaternion).invert();
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? 1 : -1, SD = SIDES[i];
        const thigh = B[SD.thigh], shin = B[SD.shin], foot = B[SD.foot];
        _target.copy(feet[i]).applyMatrix4(_hipInv);
        // knee pole: forward and a little outward (bow-legged around a horse)
        _pole.set(side * (0.45 + W.horse * 1.6 + W.seat * 0.15), 0, 1).applyQuaternion(_q3);
        solveLeg(thigh, shin, _target, P.thigh, P.shin, _pole);
        // foot: level with the ground, rolling heel-to-toe with the step (tiptoe when sneaking)
        const ph = i === 0 ? phase : (phase + 0.5) % 1;
        const roll = run * (ph < duty ? lerp(0.15, -0.35, ph / duty) : lerp(-0.5, 0.2, (ph - duty) / (1 - duty))) * (1 - W.sneak * 0.5) - W.sneak * 0.35 + W.air * 0.45 - (wSit - W.seat) * 0.25 + W.swim * 0.9;
        _q.copy(B.hips.quaternion).multiply(thigh.quaternion).multiply(shin.quaternion).invert();
        _e.set(roll, side * 0.08, 0);
        _q2.setFromEuler(_e);
        foot.quaternion.copy(_q).multiply(_q2);
      }
      if (holdDefeat <= 0 && clips.name === 'defeat') clips.stop();
    },
    dispose() { skeleton.dispose(); skinMat.dispose(); gearMat.dispose(); },
  };
  api.setOutfit('posse');
  return api;
}
export const CHAMELEON_ROLES = Object.keys(ROLE);
export function chameleonStats(role) { const d = roleData(role); return { skin: d.tris.skin, gear: d.tris.gear, ranger: d.tris.ranger, stars: starsGeo().index.count / 3, height: d.height, hatTop: d.hatTop }; }
