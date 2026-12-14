// The bird gangs. One rig for every bird: a teardrop body, a three-bone neck, a head with a
// hinged lower beak, two-bone wings that lie folded against the flank in the bind pose, a tail and
// two IK legs whose "backward knee" (the ankle) plants the feet at the bird's real speed.
// A species (per gang, plus gull, emu, cuckoo) sets the shape and palette; a kind adds its job gear.
// Geometry is cached per species+kind; every bird shares one toon material and one draw call
// (the boss adds a glow and a feather-burst mesh that are only visible during his moves).
import * as THREE from 'three';
import { toonMaterial } from '../materials.js';
import { GANGS } from '../../../../shared/nests.js';
import { BS } from '../../../../shared/birds.js';
import { rgbToHexNum } from '../../../../shared/colors.js';
import {
  TAU, clamp, clamp01, lerp, smooth, sstep, damp, dampAngle, wrapAngle, bump, wander, hash, fin,
  mix, shade, bean, ellipsoid, tube, slab, box, cyl, cone, torus, ico, brim, M,
  SkinBuilder, rigDefs, makeBones, skinned, chainWeights, solveLeg,
} from './kit.js';
import { starsMesh } from './chameleon.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const hexOf = (rgb) => rgbToHexNum(rgb);

// ------------------------------------------------------------------------------------
// species: shape + palette. Points are model-space (metres) in the bind pose.
// ------------------------------------------------------------------------------------
function speciesDef(name) {
  const G = (g) => ({ f: hexOf(GANGS[g].feather), a: hexOf(GANGS[g].accent) });
  switch (name) {
    case 'magpie': { const g = G('magpie'); return {
      leg: [0.3, 0.29, 0.045], hipX: 0.1, body: { c: [0, 0.8, -0.02], R: 0.235, L: 0.42, tilt: 0.5, w: 0.95, d: 1.0 },
      neck: [[0, 0.97, 0.15], [0, 1.04, 0.2], [0, 1.1, 0.225]], head: [0, 1.15, 0.245], headR: [0.13, 0.125, 0.145], neckR: 0.085,
      beak: { len: 0.17, r: 0.04, col: 0x2b2b30 }, eyeR: 0.048, wing: [0.52, 0.23], tail: { kind: 'long', len: 0.66, w: 0.13, pitch: -0.32 },
      col: { body: g.f, belly: 0xf2f0ea, back: g.f, head: g.f, wing: mix(g.f, g.a, 0.35), wingTip: g.f, wingPatch: 0xf2f0ea, tail: mix(g.f, g.a, 0.5), leg: 0x3a3a40, acc: g.a, eye: 0xfff8ec },
    }; }
    case 'vulture': { const g = G('vulture'); return {
      leg: [0.28, 0.26, 0.05], hipX: 0.13, body: { c: [0, 0.78, -0.04], R: 0.3, L: 0.44, tilt: 0.85, w: 1.0, d: 1.05 },
      neck: [[0, 1.0, 0.12], [0, 1.08, 0.24], [0, 1.08, 0.36]], head: [0, 1.06, 0.44], headR: [0.11, 0.11, 0.13], neckR: 0.06,
      beak: { len: 0.13, r: 0.045, col: 0xd9cdb6, hook: true }, eyeR: 0.042, wing: [0.66, 0.34], tail: { kind: 'fan', len: 0.32, w: 0.36, pitch: -0.45 },
      bald: 0xd99a88, ruff: 0xe8dcc4,
      col: { body: g.f, belly: shade(g.f, 1.15), back: shade(g.f, 0.85), head: 0xd99a88, wing: g.f, wingTip: shade(g.f, 0.7), wingPatch: 0x9a8a7a, tail: shade(g.f, 0.8), leg: 0xb9a39a, acc: g.a, eye: 0xfff3d6 },
    }; }
    case 'heron': { const g = G('heron'); return {
      leg: [0.46, 0.52, 0.04], hipX: 0.085, body: { c: [0, 1.12, -0.04], R: 0.19, L: 0.36, tilt: 0.42, w: 0.9, d: 1.0 },
      neck: [[0, 1.26, 0.18], [0, 1.43, 0.04], [0, 1.6, 0.16]], head: [0, 1.68, 0.24], headR: [0.085, 0.085, 0.115], neckR: 0.05, sNeck: true,
      beak: { len: 0.31, r: 0.032, col: g.a, dagger: true }, eyeR: 0.036, wing: [0.5, 0.25], tail: { kind: 'short', len: 0.2, w: 0.2, pitch: -0.6 },
      plume: 0x22252b,
      col: { body: g.f, belly: 0xe9edf0, back: shade(g.f, 0.85), head: 0xeef0f0, wing: g.f, wingTip: 0x3b4450, wingPatch: shade(g.f, 1.12), tail: shade(g.f, 0.85), leg: 0xb8a04a, acc: g.a, eye: 0xfff2a8 },
    }; }
    case 'rooster': { const g = G('rooster'); return {
      leg: [0.24, 0.24, 0.045], hipX: 0.11, body: { c: [0, 0.74, -0.02], R: 0.28, L: 0.38, tilt: 0.5, w: 0.95, d: 1.0 },
      neck: [[0, 0.95, 0.15], [0, 1.04, 0.18], [0, 1.12, 0.2]], head: [0, 1.18, 0.22], headR: [0.11, 0.115, 0.13], neckR: 0.1,
      beak: { len: 0.11, r: 0.04, col: 0xe8b84a }, eyeR: 0.042, wing: [0.44, 0.24], tail: { kind: 'sickle', len: 0.5, w: 0.3, pitch: 0.5 },
      comb: 0xd3312b, hackle: 0xd9822b,
      col: { body: g.f, belly: 0x3a1a16, back: shade(g.f, 0.9), head: g.f, wing: g.f, wingTip: 0x2a2018, wingPatch: 0xb5531e, tail: 0x1f2a24, leg: 0xd9b43a, acc: g.a, eye: 0xfff3d6 },
    }; }
    case 'hen': { const g = G('rooster'); return {
      leg: [0.2, 0.2, 0.045], hipX: 0.11, body: { c: [0, 0.66, -0.02], R: 0.31, L: 0.38, tilt: 0.38, w: 1.08, d: 1.0 },
      neck: [[0, 0.88, 0.16], [0, 0.96, 0.19], [0, 1.03, 0.2]], head: [0, 1.08, 0.22], headR: [0.105, 0.11, 0.125], neckR: 0.1,
      beak: { len: 0.1, r: 0.038, col: 0xe8b84a }, eyeR: 0.04, wing: [0.42, 0.26], tail: { kind: 'fan', len: 0.26, w: 0.3, pitch: 0.6 },
      comb: 0xd3312b, hackle: 0xc4793a, small: true,
      col: { body: 0xa0522d, belly: 0xc98a5a, back: shade(0xa0522d, 0.85), head: 0xa0522d, wing: 0x8a4526, wingTip: 0x5a2e1a, wingPatch: 0xc98a5a, tail: 0x5a2e1a, leg: 0xd9b43a, acc: g.a, eye: 0xfff3d6 },
    }; }
    case 'cuckoo': return { // the unmasked traitor: grey, barred chest, yellow eye-ring
      leg: [0.27, 0.27, 0.045], hipX: 0.1, body: { c: [0, 0.76, -0.02], R: 0.23, L: 0.4, tilt: 0.55, w: 0.95, d: 1.0 },
      neck: [[0, 0.94, 0.15], [0, 1.01, 0.2], [0, 1.08, 0.22]], head: [0, 1.13, 0.24], headR: [0.12, 0.12, 0.135], neckR: 0.085,
      beak: { len: 0.13, r: 0.036, col: 0x3a3632 }, eyeR: 0.048, wing: [0.48, 0.22], tail: { kind: 'long', len: 0.5, w: 0.15, pitch: -0.3 },
      barred: true, eyeRing: 0xf2c94c,
      col: { body: 0x8a8f96, belly: 0xeeeae2, back: 0x6f747c, head: 0x8a8f96, wing: 0x6f747c, wingTip: 0x4a4e55, wingPatch: 0x9aa0a8, tail: 0x5a5e66, leg: 0xe0b23a, acc: 0xb5412f, eye: 0xfff8ec, bar: 0x4a4e55 },
    };
    case 'gull': return { // the mega gull: emu-sized, mean, white and grey with black wingtips
      leg: [0.72, 0.68, 0.1], hipX: 0.28, body: { c: [0, 1.82, -0.05], R: 0.62, L: 1.0, tilt: 0.45, w: 0.95, d: 1.0 },
      neck: [[0, 2.27, 0.38], [0, 2.45, 0.48], [0, 2.62, 0.54]], head: [0, 2.75, 0.6], headR: [0.3, 0.29, 0.36], neckR: 0.24,
      beak: { len: 0.45, r: 0.1, col: 0xf2c43a, hook: true, spot: 0xd8402e }, eyeR: 0.09, wing: [1.3, 0.62], tail: { kind: 'fan', len: 0.55, w: 0.7, pitch: -0.3 },
      col: { body: 0xf4f2ee, belly: 0xffffff, back: 0xe2e2de, head: 0xf7f5f0, wing: 0x9aa3ad, wingTip: 0x22252b, wingPatch: 0xb9c1ca, tail: 0xf4f2ee, leg: 0xe8a0a0, acc: 0xd8402e, eye: 0xf2e6a0 },
    };
    case 'emu': return { // the mini emus: shaggy, leggy, cheap
      leg: [0.16, 0.17, 0.025], hipX: 0.06, body: { c: [0, 0.42, -0.02], R: 0.15, L: 0.2, tilt: 0.25, w: 0.9, d: 1.1 },
      neck: [[0, 0.5, 0.12], [0, 0.56, 0.15], [0, 0.61, 0.16]], head: [0, 0.64, 0.18], headR: [0.045, 0.045, 0.055], neckR: 0.035,
      beak: { len: 0.06, r: 0.016, col: 0x2a2622 }, eyeR: 0.016, wing: null, tail: null, cheap: true,
      col: { body: 0x6b5240, belly: 0x7d6450, back: 0x4f3b2e, head: 0x6f8594, wing: 0x4f3b2e, wingTip: 0x4f3b2e, wingPatch: 0x4f3b2e, tail: 0x4f3b2e, leg: 0x8a8580, acc: 0x6f8594, eye: 0x15100e },
    };
    default: return speciesDef('magpie');
  }
}

/** The species a gang fields for a job. */
function speciesFor(kind, gang) {
  if (kind === 'megaGull') return 'gull';
  if (kind === 'miniEmu') return 'emu';
  if (kind === 'turncoat') return 'cuckoo';
  if (kind === 'boss') return 'rooster';
  if (gang === 'rooster') return kind === 'sitter' ? 'hen' : 'rooster';
  return GANGS[gang] ? gang : 'magpie';
}
const KIND_SCALE = { runner: 0.84, sitter: 1.04, pecker: 1.05, boss: 2.55, vultureEye: 1.0 };

// ------------------------------------------------------------------------------------
// rig
// ------------------------------------------------------------------------------------
const NECK = ['neck0', 'neck1', 'neck2', 'head'];
function birdRig(S, k) {
  const sc = (p) => V(p[0] * k, p[1] * k, p[2] * k);
  const [thigh, shin, ankle] = S.leg.map((v) => v * k);
  const hipJ = thigh + shin + ankle;
  const bc = sc(S.body.c);
  const n0 = sc(S.neck[0]), n1 = sc(S.neck[1]), n2 = sc(S.neck[2]), hd = sc(S.head);
  const R = S.body.R * k, L = S.body.L * k, tilt = S.body.tilt;
  const axis = V(0, Math.sin(tilt), Math.cos(tilt));
  const sh = bc.clone().addScaledVector(axis, L * 0.32).add(V(R * 0.78 * S.body.w, R * 0.32, 0));
  const tl = bc.clone().addScaledVector(axis, -L * 0.85);
  const hip = V(S.hipX * k, hipJ, bc.z - 0.02 * k);
  const wing = S.wing ? S.wing[0] * k : 0.3 * k;
  const span = V(0, -0.35, -1).normalize();
  const rel = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
  const defs = [
    ['body', null, [bc.x, bc.y, bc.z]],
    ['neck0', 'body', rel(n0, bc)], ['neck1', 'neck0', rel(n1, n0)], ['neck2', 'neck1', rel(n2, n1)], ['head', 'neck2', rel(hd, n2)],
    ['jaw', 'head', [0, -0.012 * k, S.headR[2] * k * 0.55]],
    ['wingL', 'body', rel(sh, bc)], ['wingL2', 'wingL', [0, span.y * wing * 0.5, span.z * wing * 0.5]],
    ['wingR', 'body', rel(V(-sh.x, sh.y, sh.z), bc)], ['wingR2', 'wingR', [0, span.y * wing * 0.5, span.z * wing * 0.5]],
    ['tail', 'body', rel(tl, bc)],
    ['thighL', 'body', rel(hip, bc)], ['shinL', 'thighL', [0, -thigh, 0]], ['footL', 'shinL', [0, -shin, 0]],
    ['thighR', 'body', rel(V(-hip.x, hip.y, hip.z), bc)], ['shinR', 'thighR', [0, -thigh, 0]], ['footR', 'shinR', [0, -shin, 0]],
    ['scarf', 'neck0', [0, 0, -S.neckR * k]],
  ];
  const rig = rigDefs(defs);
  Object.assign(rig, { k, thigh, shin, ankle, hipJ, bc, R, L, tilt, axis, span, wing });
  return rig;
}

// ------------------------------------------------------------------------------------
// geometry
// ------------------------------------------------------------------------------------
const _v0 = new THREE.Vector3();
function wingOutline(L, W) {
  return [[0, W * 0.32], [L * 0.32, W * 0.5], [L * 0.68, W * 0.44], [L * 0.94, W * 0.22], [L * 1.02, 0.02 * W], [L * 0.88, -W * 0.06], [L * 0.95, -W * 0.2],
    [L * 0.76, -W * 0.24], [L * 0.8, -W * 0.38], [L * 0.6, -W * 0.4], [L * 0.6, -W * 0.5], [L * 0.32, -W * 0.48], [0, -W * 0.3]];
}

function buildBird(kind, gang) {
  const spName = speciesFor(kind, gang);
  const S = speciesDef(spName);
  const k = KIND_SCALE[kind] || 1;
  const boss = kind === 'boss';
  if (boss) { // Don Gallo: glossy black breast, blood-red saddle, flame-gold hackles, bottle-green sickles
    S.col = { ...S.col, body: 0x5e1812, belly: 0x1a1720, back: 0xa82e1e, head: 0x8e2b22, wing: 0x6e1a14, wingTip: 0x1a1720, wingPatch: 0xc2501f, tail: 0x12261e };
    S.hackle = 0xe8902a; S.comb = 0xe2332a;
  }
  const rig = birdRig(S, k);
  const W = rig.world, w = (n) => W.get(n);
  const C = S.col;
  const sb = new SkinBuilder(rig.names);
  const cheap = !!S.cheap;
  const q = boss ? 1.5 : cheap ? 0.6 : 1; // tessellation factor
  const nn = (n) => Math.max(3, Math.round(n * q));
  const bc = rig.bc;

  // --- body: a teardrop along the tilted axis ---------------------------------------------
  const B = S.body, R = rig.R, L = rig.L;
  const plump = kind === 'sitter' ? 1.12 : kind === 'pecker' ? 1.06 : 1;
  const bodyGeo = bean({ nu: nn(12), nv: nn(9), sx: B.w * plump, sz: B.d,
    prof: (v) => [R * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(v, 1.3))), 0.6), (v - 0.5) * 2 * L],
    warp: cheap ? (x, y, z, u, v, o) => { const f = hash(Math.round(u * 40) + Math.round(v * 30) * 7); o[0] *= 1 + (f - 0.5) * 0.25; o[2] *= 1 + (f - 0.5) * 0.25; } : null });
  const bodyM = M(bc.x, bc.y, bc.z, Math.PI / 2 - rig.tilt, 0, 0);
  const bodyCol = (x, y, z, nx, ny, nz) => {
    if (S.barred && nz > 0.1 && ny < 0.5) return C.belly;
    if (ny < -0.35 || (nz > 0.55 && ny < 0.35)) return C.belly;
    if (ny > 0.55) return C.back;
    return C.body;
  };
  sb.add(bodyGeo, { m: bodyM, c: bodyCol, b: (x, y, z) => {
    // the front of the body leans into the neck a little; the rump into the tail
    const ax = _v0.set(x - bc.x, y - bc.y, z - bc.z).dot(rig.axis) / L;
    if (ax > 0.55) return [['body', 1 - (ax - 0.55) * 0.7], ['neck0', (ax - 0.55) * 0.7]];
    if (ax < -0.6) return [['body', 1 + (ax + 0.6) * 0.8], ['tail', -(ax + 0.6) * 0.8]];
    return [['body', 1]];
  } });
  if (S.barred) { // the cuckoo's barred breast: dark arcs hugging the chest and belly
    for (let i = 0; i < 6; i++) {
      const v = 0.36 + i * 0.09, yl = (v - 0.5) * 2 * L;
      const r = R * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(v, 1.3))), 0.6) * B.w;
      const arc = 2.3 - Math.abs(i - 3) * 0.12;
      sb.add(torus(r, 0.013 * k, 3, 7, arc), { m: new THREE.Matrix4().multiplyMatrices(bodyM, M(0, yl, 0, Math.PI / 2, 0, Math.PI / 2 - arc / 2)), c: C.bar, b: 'body' });
    }
  }

  // --- neck and head -------------------------------------------------------------------------
  const n0 = w('neck0'), hd = w('head');
  const neckPts = [[0, n0.y - S.neckR * k, n0.z - S.neckR * k * 0.4], [n0.x, n0.y, n0.z], [0, w('neck1').y, w('neck1').z], [0, w('neck2').y, w('neck2').z], [0, hd.y, hd.z]];
  const nr = S.neckR * k;
  const neckColF = S.bald ? (x, y, z, nx, ny, nz, kk, r) => (r > 2.2 ? S.bald : C.body) : (x, y, z, nx, ny, nz) => (spName === 'heron' ? (nz > 0.2 ? C.belly : C.head) : nz > 0.5 && ny < 0.4 ? C.belly : spName === 'magpie' || spName === 'cuckoo' ? C.head : C.body);
  sb.add(tube(neckPts, (i) => nr * [1.3, 1.1, 0.95, 0.9, 0.85][i], { nu: nn(7), capStart: 0, capEnd: 1 }), {
    c: neckColF, b: (x, y, z, r) => chainWeights(NECK, Math.max(0, r - 1)),
  });
  const HR = S.headR.map((v) => v * k);
  const headCol = (x, y, z, nx, ny, nz) => (S.bald ? S.bald : spName === 'heron' && ny > 0.55 ? 0x22252b : spName === 'magpie' && ny < -0.3 ? C.belly : C.head);
  sb.add(ellipsoid(HR[0], HR[1], HR[2], nn(10), nn(7)), { m: M(hd.x, hd.y, hd.z), c: headCol, b: 'head' });
  // beak: upper on the head, lower on the jaw
  const bk = S.beak, bl = bk.len * k, br = bk.r * k;
  const beakZ = hd.z + HR[2] * 0.78;
  sb.add(cone(br, bl, nn(7)), { m: M(0, hd.y - HR[1] * 0.08, beakZ + bl * 0.5, Math.PI / 2 + (bk.hook ? 0.12 : 0.03), 0, 0, 1, 1, bk.dagger ? 0.9 : 0.7), c: (x, y, z) => (bk.spot && z > beakZ + bl * 0.6 && y < hd.y - HR[1] * 0.12 ? bk.spot : bk.col), b: 'head' });
  if (bk.hook) sb.add(ellipsoid(br * 0.7, br * 0.9, br * 0.8, 5, 4), { m: M(0, hd.y - HR[1] * 0.2, beakZ + bl * 0.9, 0.5, 0, 0), c: shade(bk.col, 0.8), b: 'head' });
  sb.add(cone(br * 0.75, bl * 0.85, nn(6)), { m: M(0, hd.y - HR[1] * 0.3, beakZ + bl * 0.4, Math.PI / 2 + 0.12, 0, 0, 1, 1, 0.55), c: shade(bk.col, 0.86), b: 'jaw' });
  // eyes: big cartoon eyes with angry brows (or a sleepy-mean look for vultures)
  for (const sx of [1, -1]) {
    const er = S.eyeR * k;
    const a = 0.62, ex = hd.x + sx * Math.sin(a) * HR[0] * 0.86, ez = hd.z + Math.cos(a) * HR[2] * 0.8, ey = hd.y + HR[1] * 0.2;
    const yaw = sx * 0.62;
    if (S.eyeRing) sb.add(torus(er * 1.02, er * 0.22, 4, 9), { m: M(ex, ey, ez, 0, yaw, 0), c: S.eyeRing, b: 'head' });
    sb.add(ellipsoid(er, er * 1.1, er * 0.5, nn(7), nn(5)), { m: M(ex, ey, ez, 0, yaw, 0), c: C.eye, b: 'head' });
    sb.add(ellipsoid(er * 0.5, er * 0.58, er * 0.3, nn(6), 4), { m: M(ex + Math.sin(yaw) * er * 0.35 - sx * er * 0.12, ey - er * 0.05, ez + Math.cos(yaw) * er * 0.35, 0, yaw, 0), c: 0x15100e, b: 'head' });
    if (!cheap) sb.add(box(er * 2.3, er * 0.5, er * 0.6), { m: M(ex - sx * er * 0.1, ey + er * 0.95, ez + er * 0.1, 0.1, yaw, sx * (S.bald ? 0.12 : -0.42)), c: shade(S.bald || C.head, 0.55), b: 'head' });
  }

  // --- wings ----------------------------------------------------------------------------------
  if (S.wing) {
    const [wl0, wc0] = S.wing, wl = wl0 * k * (kind === 'vultureEye' ? 1.3 : 1), wc = wc0 * k;
    const span = rig.span, chord = V(0, 1, -0.35).normalize();
    for (const [side, s2] of [[1, 'L'], [-1, 'R']]) {
      const sh = w(`wing${s2}`);
      const nrm = V(side, 0, 0);
      const m = new THREE.Matrix4().makeBasis(span, chord, nrm).setPosition(sh.x + side * 0.012 * k, sh.y, sh.z);
      const g = slab(wingOutline(wl, wc), 0.03 * k);
      sb.add(g, {
        m,
        c: (x, y, z) => { const s = _v0.set(x - sh.x, y - sh.y, z - sh.z).dot(span) / wl, c = _v0.dot(chord) / wc; return s > 0.72 ? C.wingTip : c > 0.22 && s < 0.5 ? C.wingPatch : C.wing; },
        b: (x, y, z) => { const s = _v0.set(x - sh.x, y - sh.y, z - sh.z).dot(span) / wl; return s < 0.42 ? [[`wing${s2}`, 1]] : s < 0.58 ? [[`wing${s2}`, 1 - (s - 0.42) / 0.16], [`wing${s2}2`, (s - 0.42) / 0.16]] : [[`wing${s2}2`, 1]]; },
      });
    }
  }

  // --- tail -------------------------------------------------------------------------------------
  if (S.tail) {
    const T = S.tail, tb = w('tail'), tl = T.len * k, tw = T.w * k;
    const dir = V(0, Math.sin(T.pitch), -Math.cos(T.pitch)).normalize();
    const X = V(1, 0, 0), Z = new THREE.Vector3().crossVectors(X, dir);
    const tm = new THREE.Matrix4().makeBasis(X, dir, Z).setPosition(tb.x, tb.y, tb.z);
    let pts;
    const tipCol = (x, y, z) => (_v0.set(x - tb.x, y - tb.y, z - tb.z).dot(dir) > tl * 0.78 ? shade(C.tail, 0.75) : C.tail);
    if (T.kind === 'fan') {
      // a cupped fan of broad feathers: the outer ones splay wide and lift, so it reads from the side too
      const n = 5, fw = (tw / n) * 0.95;
      const fp = [[-fw * 0.7, 0], [fw * 0.7, 0], [fw * 1.15, tl * 0.72], [fw * 0.5, tl], [-fw * 0.5, tl], [-fw * 1.15, tl * 0.72]];
      for (let i = 0; i < n; i++) {
        const a = (i / (n - 1) - 0.5) * 1.1, lift = Math.abs(a) * tl * 0.22;
        sb.add(slab(fp, 0.022 * k), { m: new THREE.Matrix4().multiplyMatrices(tm, M(0, 0, lift + (i % 2) * 0.012 * k, 0, Math.abs(a) * 0.5 * Math.sign(a), a)), c: i % 2 ? shade(C.tail, 0.9) : C.tail, b: 'tail' });
      }
    } else {
      if (T.kind === 'long') pts = [[-tw * 0.3, 0], [tw * 0.3, 0], [tw * 0.5, tl * 0.75], [tw * 0.3, tl], [0, tl * 0.92], [-tw * 0.3, tl], [-tw * 0.5, tl * 0.75]];
      else pts = [[-tw * 0.2, 0], [tw * 0.2, 0], [tw * 0.5, tl * 0.8], [tw * 0.34, tl], [tw * 0.12, tl * 0.88], [0, tl], [-tw * 0.12, tl * 0.88], [-tw * 0.34, tl], [-tw * 0.5, tl * 0.8]];
      if (T.kind !== 'sickle' || boss) sb.add(slab(pts, 0.03 * k), { m: tm, c: tipCol, b: 'tail' });
    }
    if (T.kind === 'sickle') {
      // rooster sickles: arching green-black plumes up and over
      const n = boss ? 5 : 3;
      for (let i = 0; i < n; i++) {
        const sx = (i - (n - 1) / 2) * 0.05 * k, h = (0.42 + 0.1 * Math.sin(i * 2.1)) * k * (boss ? 1.25 : 1), back = (0.36 + 0.06 * i) * k;
        const p = [];
        for (let j = 0; j <= 6; j++) { const t = j / 6; p.push([tb.x + sx * (1 + t), tb.y + Math.sin(t * 2.6) * h, tb.z - t * back - 0.02 * k]); }
        sb.add(tube(p, (j) => (0.045 - j * 0.006) * k, { nu: 4, capStart: 1, capEnd: 1, sx: 0.45 }), { c: i % 2 ? C.tail : mix(C.tail, 0x2f7a5a, 0.45), b: 'tail' });
      }
    }
  }

  // --- legs -------------------------------------------------------------------------------------
  for (const [side, s2] of [[1, 'L'], [-1, 'R']]) {
    const hp = w(`thigh${s2}`), kn = w(`shin${s2}`), an = w(`foot${s2}`);
    const lr = (cheap ? 0.03 : 0.045) * k * (spName === 'heron' ? 0.62 : spName === 'gull' ? 0.7 : 1);
    sb.add(tube([[hp.x, hp.y + 0.03 * k, hp.z], [hp.x, lerp(hp.y, kn.y, 0.5), hp.z], [kn.x, kn.y, kn.z]], (i) => lr * [1.9, 1.5, 1.0][i], { nu: nn(6), capStart: 1, capEnd: 0 }),
      { c: spName === 'heron' || spName === 'gull' || spName === 'emu' ? C.leg : C.body, b: (x, y, z, r) => (r < 1.4 ? [[`thigh${s2}`, 1]] : [[`thigh${s2}`, 1 - (r - 1.4) / 0.6], [`shin${s2}`, (r - 1.4) / 0.6]]) });
    sb.add(tube([[kn.x, kn.y, kn.z], [kn.x, lerp(kn.y, an.y, 0.5), kn.z], [an.x, an.y, an.z]], (i) => lr * [0.9, 0.75, 0.7][i], { nu: nn(5), capStart: 1, capEnd: 1 }), { c: C.leg, b: `shin${s2}` });
    // toes: three forward, one back; boss gets golden spurs
    const toe = (cheap ? 0.07 : 0.11) * k * (spName === 'heron' ? 1.25 : 1);
    for (const [a, len] of [[-0.45, 1], [0, 1.15], [0.45, 1], [Math.PI, 0.6]]) {
      const ya = a + side * 0.08;
      sb.add(cone(lr * 0.7, toe * len, 4), { m: M(an.x + Math.sin(ya) * toe * len * 0.5, an.y - rig.ankle * 0.6, an.z + Math.cos(ya) * toe * len * 0.5, Math.PI / 2, ya, 0, 1, 1, 0.6, 'YXZ'), c: C.leg, b: `foot${s2}` });
    }
    if (boss) { // golden fighting spurs with a gold band above them
      const sy = lerp(kn.y, an.y, 0.62);
      sb.add(cone(lr * 0.62, 0.12 * k, 6), { m: M(kn.x, sy - 0.02 * k, kn.z - lr * 0.7 - 0.05 * k, -Math.PI / 2 - 0.45, 0, 0), c: 0xf2c94c, b: `shin${s2}` });
      sb.add(cyl(lr * 0.95, lr * 0.95, 0.035 * k, 8, true), { m: M(kn.x, sy + 0.03 * k, kn.z), c: 0xe9b93a, b: `shin${s2}` });
    }
  }

  // --- species extras ----------------------------------------------------------------------------
  if (S.bald) { // vulture ruff: a fluffy collar of feathers where the bald neck starts
    const rc = n0.clone().lerp(w('neck1'), 0.6), nd = w('neck1').clone().sub(n0).normalize();
    const tiltR = -Math.atan2(nd.y, nd.z);
    sb.add(torus(0.1 * k, 0.065 * k, 5, 12), { m: M(rc.x, rc.y, rc.z, tiltR, 0, 0, 1, 1.1, 1), c: S.ruff, b: 'neck0' });
    for (let i = 0; i < 12; i++) { // shaggy points
      const a = (i / 12) * TAU;
      sb.add(cone(0.045 * k, 0.12 * k, 4), { m: new THREE.Matrix4().multiplyMatrices(M(rc.x, rc.y, rc.z, tiltR, 0, 0), M(Math.cos(a) * 0.15 * k, Math.sin(a) * 0.15 * k, -0.03 * k, 0, 0, a - Math.PI / 2 + (i % 2 ? 0.25 : -0.25))), c: i % 3 ? S.ruff : shade(S.ruff, 0.88), b: 'neck0' });
    }
  }
  if (S.plume) { // heron: black crest plumes streaming back from the head
    for (const sx of [0.012, -0.012]) sb.add(tube([[hd.x + sx * k, hd.y + HR[1] * 0.6, hd.z - HR[2] * 0.3], [hd.x + sx * k, hd.y + HR[1] * 0.75, hd.z - HR[2] * 1.4], [hd.x + sx * 2 * k, hd.y + HR[1] * 0.3, hd.z - HR[2] * 2.6]], (i) => [0.012, 0.01, 0.004][i] * k, { nu: 3, capStart: 1, capEnd: 1 }), { c: S.plume, b: 'head' });
  }
  if (S.comb) { // rooster/hen: comb lobes on the crown, wattles under the beak, hackle cape
    // (the boss wears his hat pushed back, so his towering comb stands up in front of the crown)
    const n = boss ? 5 : S.small ? 3 : 5, big = boss ? 1.45 : S.small ? 0.6 : 1;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), z = hd.z + (boss ? lerp(HR[2] * 0.85, HR[2] * 0.02, t) : lerp(HR[2] * 0.75, -HR[2] * 0.6, t));
      const hgt = (0.06 + 0.035 * Math.sin(t * Math.PI) + (boss ? 0.025 * (1 - t) : 0)) * k * big;
      sb.add(ellipsoid(0.02 * k * big, hgt, 0.034 * k * big, 5, 4), { m: M(0, hd.y + HR[1] * (boss ? 0.78 : 0.85) + hgt * 0.6, z, -0.2 + t * 0.4 - (boss ? 0.25 : 0), 0, 0), c: S.comb, b: 'head' });
    }
    for (const sx of [1, -1]) sb.add(ellipsoid(0.026 * k * big, 0.05 * k * big, 0.022 * k * big, 5, 4), { m: M(sx * 0.022 * k, hd.y - HR[1] * 0.75, beakZ + 0.01 * k), c: S.comb, b: 'jaw' });
    if (!S.small) { // hackles: a pointed cape of golden feathers over the shoulders
      for (let i = 0; i < 9; i++) {
        const a = (i / 8 - 0.5) * 3.6, p = n0.clone().lerp(w('neck1'), 0.4);
        sb.add(cone(0.05 * k, 0.2 * k, 4), { m: M(p.x + Math.sin(a) * nr * 1.2, p.y - 0.02 * k, p.z + Math.cos(a) * nr * 1.0 - 0.02 * k, Math.PI - 0.45 - Math.abs(Math.cos(a)) * 0.2, a, 0, 1.4, 1, 0.5, 'YXZ'), c: i % 2 ? S.hackle : shade(S.hackle, 0.85), b: 'neck0' });
      }
    }
  }
  if (spName === 'magpie') { // stolen bling: a gold chain with a ring hanging on the chest
    const p = n0.clone().lerp(w('neck1'), 0.1);
    sb.add(torus(nr * 1.35, 0.012 * k, 3, 12), { m: M(p.x, p.y - 0.02 * k, p.z, Math.PI / 2 + 0.5, 0, 0), c: 0xe9b93a, b: 'neck0' });
    sb.add(torus(0.028 * k, 0.01 * k, 3, 8), { m: M(p.x, p.y - 0.11 * k, p.z + nr * 1.45), c: 0xe9b93a, b: 'neck0' });
    sb.add(ico(0.016 * k, 0), { m: M(p.x, p.y - 0.085 * k, p.z + nr * 1.5), c: 0x3fd8e8, b: 'neck0' });
  }
  if (spName === 'gull') { // a ragged scar of a brow and a fish-bone in the beak corner
    sb.add(box(0.03 * k, 0.025 * k, 0.16 * k), { m: M(0.08 * k, hd.y - HR[1] * 0.22, beakZ + 0.05 * k, 0, 0.5, 0), c: 0xe8e2d0, b: 'jaw' });
  }

  // --- job gear ---------------------------------------------------------------------------------
  const crown = V(hd.x, hd.y + HR[1] * 0.82, hd.z - HR[2] * 0.05);
  const chest = bc.clone().addScaledVector(rig.axis, L * 0.45).add(V(0, -R * 0.15, R * 0.55));
  const ACC = C.acc;
  const hatM = boss ? M(crown.x - HR[0] * 0.08, crown.y - HR[1] * 0.1, crown.z - HR[2] * 0.5, -0.42, 0, 0.14, k * 0.74) : M(crown.x, crown.y, crown.z, -0.15, 0, 0, k);
  const hatOn = (parts) => { for (const [g, m, c] of parts) sb.add(g, { m: new THREE.Matrix4().multiplyMatrices(hatM, m || new THREE.Matrix4()), c, b: 'head' }); };
  const wingTip = (s2) => { const sh = w(`wing${s2}`); return sh.clone().addScaledVector(rig.span, rig.wing * 0.98); };
  if (kind === 'sentry') {
    // a lookout's campaign hat with a pinched crown, and a tin star
    hatOn([[brim(0.06, 0.2, 0.012, 14), M(0, 0.0, 0), 0x8a6a42], [bean({ nu: 9, nv: 5, prof: (v) => [0.085 * (1 - v * 0.3), v * 0.13] }), null, 0x9a7a4e], [cyl(0.087, 0.087, 0.022, 9, true), M(0, 0.015, 0), ACC]]);
    sb.add(slab([[0, 0.05], [0.014, 0.016], [0.048, 0.015], [0.02, -0.008], [0.03, -0.042], [0, -0.022], [-0.03, -0.042], [-0.02, -0.008], [-0.048, 0.015], [-0.014, 0.016]].map(([x, y]) => [x * k, y * k]), 0.01 * k), { m: M(chest.x + 0.08 * k, chest.y + 0.06 * k, chest.z + 0.03 * k, -0.35, 0.3, 0), c: 0xd9d4c8, b: 'body' });
  } else if (kind === 'patrol') {
    // a lantern swinging from the left wingtip, and an accent armband
    const tip = wingTip('L');
    sb.add(cyl(0.05 * k, 0.06 * k, 0.12 * k, 6), { m: M(tip.x + 0.02 * k, tip.y - 0.12 * k, tip.z), c: 0xffd27a, b: 'wingL2' });
    sb.add(cone(0.065 * k, 0.06 * k, 6), { m: M(tip.x + 0.02 * k, tip.y - 0.03 * k, tip.z), c: 0x4a4644, b: 'wingL2' });
    sb.add(torus(0.03 * k, 0.008 * k, 3, 6), { m: M(tip.x + 0.02 * k, tip.y + 0.01 * k, tip.z, 0, Math.PI / 2, 0), c: 0x4a4644, b: 'wingL2' });
    const sh = w('wingR'), ab = sh.clone().addScaledVector(rig.span, rig.wing * 0.25);
    sb.add(cyl(0.075 * k, 0.075 * k, 0.07 * k, 8, true), { m: M(ab.x - 0.012 * k, ab.y, ab.z, Math.PI / 2 - 0.35, 0, 0, 0.55, 1, 1.1), c: ACC, b: 'wingR' });
  } else if (kind === 'sitter') {
    // a frilled bonnet tied under the beak, and a knitted shawl over the shoulders
    hatOn([[bean({ nu: 10, nv: 5, sx: 1.15, prof: (v) => [0.12 * Math.sqrt(Math.max(0, 1 - v * v)) + 0.003, v * 0.1] }), M(0, -0.03, -0.02), 0xf4efe4],
      [brim(0.11, 0.155, 0.02, 12, (x, y, z, a, r, o) => { o[1] -= Math.max(0, Math.cos(a)) * 0.0; o[1] += Math.sin(a * 6) * 0.008; }), M(0, -0.01, 0.0, 0.5, 0, 0), ACC]]);
    sb.add(torus(nr * 1.55, 0.05 * k, 4, 10), { m: M(n0.x, n0.y - 0.03 * k, n0.z - 0.02 * k, Math.PI / 2 + 0.35, 0, 0, 1.25, 1, 1), c: shade(ACC, 0.9), b: 'neck0' });
    sb.add(slab([[-0.2, 0], [0.2, 0], [0, -0.24]].map(([x, y]) => [x * k, y * k]), 0.02 * k), { m: M(bc.x, n0.y - 0.04 * k, bc.z - R * 0.62, 0.45, 0, 0), c: (x, y) => (Math.floor(y / (0.04 * k)) % 2 ? ACC : shade(ACC, 0.8)), b: 'body' });
  } else if (kind === 'pecker') {
    // boxing gloves on both wingtips and a sweatband
    for (const s2 of ['L', 'R']) { const tip = wingTip(s2); sb.add(ellipsoid(0.085 * k, 0.075 * k, 0.1 * k, 8, 6), { m: M(tip.x, tip.y, tip.z + 0.02 * k), c: 0xc8342a, b: `wing${s2}2` }); sb.add(cyl(0.05 * k, 0.05 * k, 0.04 * k, 7), { m: M(tip.x, tip.y, tip.z - 0.07 * k, Math.PI / 2 + 0.35, 0, 0), c: 0xf4efe4, b: `wing${s2}2` }); }
    sb.add(torus(HR[0] * 0.98, 0.018 * k, 3, 12), { m: M(hd.x, hd.y + HR[1] * 0.42, hd.z - 0.01 * k, Math.PI / 2 - 0.2, 0, 0, 1, HR[2] / HR[0], 1), c: ACC, b: 'head' });
  } else if (kind === 'runner') {
    // racing goggles on the forehead and a long scarf that streams behind
    for (const sx of [1, -1]) sb.add(torus(0.032 * k, 0.011 * k, 3, 8), { m: M(hd.x + sx * 0.04 * k, hd.y + HR[1] * 0.62, hd.z + HR[2] * 0.55, -0.6, 0, 0), c: 0xc9a34a, b: 'head' });
    sb.add(torus(HR[0] * 1.0, 0.008 * k, 3, 12), { m: M(hd.x, hd.y + HR[1] * 0.55, hd.z, Math.PI / 2 - 0.45, 0, 0), c: 0x3e281c, b: 'head' });
    sb.add(torus(nr * 1.3, 0.03 * k, 4, 10), { m: M(n0.x, n0.y + 0.02 * k, n0.z, Math.PI / 2 + 0.3, 0, 0), c: ACC, b: 'neck0' });
    const sp = [];
    for (let i = 0; i <= 6; i++) { const t = i / 6; sp.push([0.02 * k * Math.sin(t * 5), n0.y - t * 0.12 * k, n0.z - nr - t * 0.5 * k]); }
    sb.add(tube(sp, 0.022 * k, { nu: 4, capStart: 1, capEnd: 1, sx: 2.2 }), { c: (x, y, z, nx, ny, nz, kk, r) => (Math.round(r) % 2 ? ACC : shade(ACC, 0.78)), b: 'scarf' });
  } else if (kind === 'spitter') {
    // a peashooter clamped in the beak and a bandolier of dried peas
    sb.add(cyl(0.022 * k, 0.026 * k, 0.3 * k, 7), { m: M(0, hd.y - HR[1] * 0.12, beakZ + bl * 0.55 + 0.05 * k, Math.PI / 2, 0, 0), c: 0x5c8a3a, b: 'head' });
    sb.add(torus(0.028 * k, 0.008 * k, 3, 7), { m: M(0, hd.y - HR[1] * 0.12, beakZ + bl * 0.55 + 0.2 * k), c: 0x3e6a2a, b: 'head' });
    const a = bc.clone().addScaledVector(rig.axis, L * 0.55).add(V(R * 0.6, R * 0.2, 0)), b2 = bc.clone().addScaledVector(rig.axis, -L * 0.1).add(V(-R * 0.75, -R * 0.4, 0));
    const strap = [];
    for (let i = 0; i <= 5; i++) { const t = i / 5; const p = a.clone().lerp(b2, t); strap.push([p.x, p.y, p.z + R * 0.9 * Math.sin(Math.PI * (0.3 + t * 0.4)) * B.d]); }
    sb.add(tube(strap, 0.02 * k, { nu: 4, capStart: 0, capEnd: 0, sx: 1.8 }), { c: 0x5a3a26, b: 'body' });
    for (let i = 1; i < 5; i++) sb.add(ico(0.026 * k, 0), { m: M(strap[i][0], strap[i][1] + 0.01 * k, strap[i][2] + 0.03 * k), c: 0x8fc24a, b: 'body' });
  } else if (kind === 'vultureEye') {
    // a brass spyglass held up to one eye, and a flying cap
    sb.add(cyl(0.028 * k, 0.04 * k, 0.26 * k, 7), { m: M(hd.x + HR[0] * 0.75, hd.y + HR[1] * 0.2, hd.z + HR[2] * 0.95, Math.PI / 2 - 0.15, 0.25, 0), c: 0xc9a34a, b: 'head' });
    hatOn([[bean({ nu: 9, nv: 4, prof: (v) => [0.1 * Math.sqrt(Math.max(0, 1 - v * v)) + 0.003, v * 0.08] }), M(0, -0.03, 0), 0x6b4630], [cyl(0.03, 0.03, 0.14, 5), M(0.09, -0.06, -0.06, 0.3, 0, 0.2), 0x6b4630]]);
  } else if (kind === 'turncoat') {
    // a battered chameleon-style hat: dented crown, a torn brim, a patch
    hatOn([[brim(0.07, 0.21, 0.014, 14, (x, y, z, a, r, o) => { o[1] += Math.sin(a) ** 2 * 0.05 * (r - 0.07) / 0.14 + (a > 2 && a < 2.6 ? -0.03 : 0); }), M(0, 0, 0, 0, 0, 0.18), 0x7a5a3a],
      [bean({ nu: 9, nv: 5, prof: (v) => [0.08 * (1 - 0.15 * v) + 0.002, v * 0.15], warp: (x, y, z, u, v, o) => { if (v > 0.6) o[1] -= Math.max(0, 0.03 - Math.abs(x) * 0.4) * 1.5; } }), M(0, 0, 0, 0, 0, 0.18), 0x8a6a46],
      [box(0.05, 0.04, 0.01), M(0.05, 0.08, 0.075, -0.1, 0.5, 0.2), 0x5a7a9a]]);
  }

  // --- the boss: Don Gallo's finery --------------------------------------------------------------
  if (boss) {
    // gambler's flat-crowned hat
    hatOn([[brim(0.09, 0.27, 0.014, 18, (x, y, z, a, r, o) => { o[1] += Math.sin(a) ** 2 * 0.02 * (r - 0.09) / 0.18; }), null, 0x1c1a1e], [cyl(0.1, 0.104, 0.1, 14), M(0, 0.05, 0), 0x241f24], [cyl(0.106, 0.106, 0.026, 14, true), M(0, 0.018, 0), 0xb5412f]]);
    // the sash, shoulder to hip
    const a = bc.clone().addScaledVector(rig.axis, L * 0.62).add(V(R * 0.55, R * 0.35, 0)), b2 = bc.clone().addScaledVector(rig.axis, -L * 0.15).add(V(-R * 0.8, -R * 0.3, 0));
    const sash = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8; const p = a.clone().lerp(b2, t); sash.push([p.x, p.y, p.z + R * 0.97 * Math.sin(Math.PI * (0.32 + t * 0.36))]); }
    sb.add(tube(sash, 0.05 * k * 0.4, { nu: 4, capStart: 0, capEnd: 0, sx: 2.6 }), { c: (x, y, z, nx, ny, nz, kk, r) => (Math.round(r) % 3 ? 0xb5412f : 0xe9b93a), b: 'body' });
    // a heavy gold chain draped over the black breast, with a big medallion
    const p = n0.clone().lerp(w('neck1'), 0.05);
    sb.add(torus(nr * 1.45, 0.014 * k, 4, 16), { m: M(p.x, p.y - 0.06 * k, p.z + 0.01 * k, Math.PI / 2 + 0.75, 0, 0, 1, 1.12, 1), c: 0xe9b93a, b: 'neck0' });
    const md = V(p.x, p.y - 0.25 * k, p.z + nr * 1.5 + 0.03 * k);
    sb.add(cyl(0.05 * k, 0.05 * k, 0.014 * k, 12), { m: M(md.x, md.y, md.z, Math.PI / 2 - 0.25, 0, 0), c: 0xf2c94c, b: 'body' });
    sb.add(cyl(0.032 * k, 0.032 * k, 0.018 * k, 6), { m: M(md.x, md.y + 0.003 * k, md.z + 0.006 * k, Math.PI / 2 - 0.25, 0, 0), c: 0xb5412f, b: 'body' });
  }

  const geo = sb.build();
  const top = hd.y + HR[1] + (boss ? 0.45 * k * 0.4 + 0.15 * k : S.comb ? 0.1 * k : 0.05 * k) + (['sentry', 'sitter', 'turncoat', 'vultureEye'].includes(kind) ? 0.12 * k : 0);
  const sphere = new THREE.Sphere(new THREE.Vector3(0, top * 0.5, 0), Math.max(top * 0.62, (S.wing ? S.wing[0] * k * 1.4 : 0.4) + 0.2));
  return { S, spName, rig, geo, height: top, sphere, tris: sb.triangles };
}

// ------------------------------------------------------------------------------------
// shared materials, caches
// ------------------------------------------------------------------------------------
let _mat = null, _glowMat = null, _featherGeo = null, _glowGeo = null;
function birdMat() { return _mat || (_mat = toonMaterial(0xffffff, { vertexColors: true })); }
const CACHE = new Map();
function birdData(kind, gang) {
  const key = `${speciesFor(kind, gang)}|${kind}`;
  let d = CACHE.get(key);
  if (!d) { d = buildBird(kind, gang); CACHE.set(key, d); }
  return d;
}
function bossExtras() {
  if (!_glowMat) _glowMat = new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.95, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  if (!_glowGeo) _glowGeo = ellipsoid(1, 1, 0.6, 8, 6);
  if (!_featherGeo) {
    const sb = new SkinBuilder(['p']);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU, r = 1.2 + (i % 3) * 0.35;
      sb.add(slab([[0, 0], [0.09, 0.12], [0.04, 0.38], [0, 0.44], [-0.04, 0.38], [-0.09, 0.12]], 0.02), { m: M(Math.sin(a) * r, 1.2 + (i % 4) * 0.45, Math.cos(a) * r, 0.6 * (i % 2 ? 1 : -1), a, 0.9), c: i % 3 ? 0x8e2b22 : 0xd9822b, b: 'p' });
    }
    _featherGeo = sb.build(); _featherGeo.deleteAttribute('skinIndex'); _featherGeo.deleteAttribute('skinWeight');
  }
}

// ------------------------------------------------------------------------------------
// one-shots: procedural, additive, cross-faded
// ------------------------------------------------------------------------------------
const SHOT_DUR = { attack: 0.55, spit: 0.6, squawk: 1.1, hurt: 0.45, down: 0.6, getup: 0.7, emote: 1.2, pickup: 0.6,
  charge: 1.1, crow: 2.0, storm: 2.6, glare: 7.7, slam: 1.9, stagger: 4.2, roar: 1.8 };

/** Pose offsets a bird is driven by (all additive). */
function newPose() { return { by: 0, bz: 0, bx: 0, pitch: 0, yaw: 0, roll: 0, neck: 0, neckYaw: 0, head: 0, headYaw: 0, headRoll: 0, beak: 0, open: 0, flap: 0, flapRate: 0, wrap: 0, tail: 0, crouch: 0, liftL: 0, liftR: 0, fwdL: 0, fwdR: 0, inflate: 0, spin: 0, glow: 0, feathers: 0, stars: 0, tall: 0 }; }
function addShot(P, name, t, w, ranged) {
  const u = (a, b) => clamp01((t - a) / (b - a));
  switch (name) {
    case 'attack': if (ranged) { shotSpit(P, t, w, u); break; } {
      // peck: rear back (anticipation), lunge, snap, recover
      const back = bump(t, 0, 0.24), strike = bump(t, 0.18, 0.42);
      P.neck += w * (-0.55 * back + 1.0 * strike); P.head += w * (-0.25 * back + 0.35 * strike); P.pitch += w * (-0.12 * back + 0.3 * strike);
      P.bz += w * (-0.05 * back + 0.14 * strike); P.beak += w * (0.5 * back + 0.6 * bump(t, 0.24, 0.36)); P.open += w * 0.2 * strike; P.tail += w * 0.3 * back;
      break;
    }
    case 'spit': shotSpit(P, t, w, u); break;
    case 'squawk': {
      // raise the alarm: wings flung out, head thrown back, beak wide
      const e = bump(t, 0, 1.1);
      P.open += w * e * 0.95; P.flap += w * e * Math.sin(t * 26) * 0.5; P.neck += w * -0.5 * e; P.head += w * -0.6 * e; P.beak += w * 0.9 * e;
      P.by += w * 0.05 * bump(t, 0.05, 0.35); P.tail += w * 0.5 * e; P.headRoll += w * Math.sin(t * 9) * 0.15 * e;
      break;
    }
    case 'hurt': {
      const e = bump(t, 0, 0.45) * (1 - u(0.1, 0.45) * 0.5);
      P.pitch += w * -0.35 * e; P.neck += w * -0.4 * e; P.head += w * -0.4 * e; P.headRoll += w * 0.3 * e; P.open += w * 0.4 * e; P.beak += w * 0.7 * e; P.bz += w * -0.08 * e; P.inflate += w * 0.12 * e;
      break;
    }
    case 'down': { // the fall onto the back (the DOWN pose itself is a state)
      const e = bump(t, 0, 0.6);
      P.open += w * 0.8 * e; P.flap += w * Math.sin(t * 20) * 0.4 * e; P.beak += w * 0.6 * e; P.by += w * 0.15 * bump(t, 0, 0.3);
      break;
    }
    case 'pickup': { // snatch something off the ground: dip, beak snap, back up with it
      const dip = bump(t, 0.03, 0.52);
      P.crouch += w * 0.1 * dip; P.pitch += w * 0.5 * dip; P.neck += w * 0.8 * dip; P.head += w * 0.45 * dip;
      P.beak += w * 0.6 * bump(t, 0.16, 0.34); P.tail += w * 0.4 * dip; P.open += w * 0.2 * dip;
      break;
    }
    case 'getup': {
      const e = bump(t, 0, 0.7);
      P.by += w * 0.12 * bump(t, 0.1, 0.45); P.open += w * 0.7 * e; P.flap += w * Math.sin(t * 22) * 0.5 * e; P.neck += w * -0.2 * e; P.crouch += w * 0.1 * bump(t, 0, 0.15);
      break;
    }
    case 'emote': {
      const e = bump(t, 0, 1.2);
      P.open += w * 0.6 * e; P.flap += w * Math.sin(t * 14) * 0.3 * e; P.head += w * -0.4 * e; P.beak += w * 0.6 * Math.max(0, Math.sin(t * 12)) * e; P.by += w * 0.06 * Math.abs(Math.sin(t * 8)) * e;
      break;
    }
    // --- Don Gallo --------------------------------------------------------------------------
    case 'charge': {
      // wind-up: lower the head, scrape the ground with the right foot twice, then thunder forward
      const wind = 1 - u(0.95, 1.15);
      const scrape = t < 1.0 ? Math.max(0, Math.sin(t * TAU * 2.2)) : 0;
      P.neck += w * (0.7 * wind + 0.9 * (1 - wind)); P.head += w * (0.25 * wind - 0.1 * (1 - wind)); P.pitch += w * (0.18 * wind + 0.35 * (1 - wind));
      P.crouch += w * 0.18 * wind; P.liftR += w * scrape * 0.1 * wind; P.fwdR += w * (scrape - 0.5) * -0.35 * wind; P.open += w * (0.25 + 0.3 * (1 - wind)); P.tail += w * 0.4;
      P.beak += w * 0.2 * Math.max(0, Math.sin(t * 5));
      break;
    }
    case 'crow': {
      // chest inflates (anticipation) ... then the blast
      const inflate = sstep(0, 1.2, t) * (1 - u(1.3, 1.45)), blast = bump(t, 1.25, 2.0);
      P.inflate += w * (0.35 * inflate + 0.12 * blast); P.neck += w * (-0.5 * inflate + 0.45 * blast); P.head += w * (-0.7 * inflate + 0.25 * blast);
      P.by += w * (0.08 * inflate); P.tall += w * 0.12 * inflate; P.beak += w * (0.15 * inflate + 1.0 * blast); P.open += w * (0.3 * inflate + 0.95 * blast); P.flap += w * blast * Math.sin(t * 30) * 0.25;
      P.pitch += w * (-0.2 * inflate + 0.15 * blast); P.tail += w * 0.6 * inflate; P.headRoll += w * blast * Math.sin(t * 40) * 0.06;
      break;
    }
    case 'storm': {
      // spin like a top, wings out, feathers flying
      const e = sstep(0, 0.5, t) * (1 - u(2.2, 2.6));
      P.spin += w * e * (t < 0.9 ? t * t * 6 : 4.9 + (t - 0.9) * 14); P.open += w * e; P.flap += w * e * 0.25; P.crouch += w * 0.08 * e; P.feathers += w * sstep(0.7, 1.0, t) * (1 - u(2.3, 2.6));
      P.neck += w * -0.2 * e; P.beak += w * 0.5 * e;
      break;
    }
    case 'glare': {
      // rises tall, the eyes catch fire, the head sweeps (s.head drives where)
      const rise = sstep(0, 1.6, t) * (1 - u(7.3, 7.7));
      P.tall += w * 0.22 * rise; P.by += w * 0.12 * rise; P.neck += w * -0.35 * rise; P.head += w * 0.15 * rise; P.glow += w * sstep(1.1, 1.7, t) * (1 - u(7.4, 7.7)); P.open += w * 0.3 * rise; P.tail += w * 0.5 * rise;
      break;
    }
    case 'slam': {
      // crouch ... leap ... STOMP
      const crouch = bump(t, 0, 0.75) * (t < 0.75 ? 1 : 0), air = bump(t, 0.7, 1.3), land = bump(t, 1.25, 1.9);
      P.crouch += w * (0.3 * sstep(0, 0.6, t) * (1 - u(0.6, 0.75)) + 0.25 * land);
      P.by += w * (1.6 * air - 0.1 * land); P.open += w * (0.9 * air + 0.4 * land); P.flap += w * air * Math.sin(t * 18) * 0.6; P.liftL += w * 0.25 * air; P.liftR += w * 0.25 * air;
      P.neck += w * (0.3 * crouch - 0.3 * air + 0.5 * land); P.inflate += w * -0.08 * land; P.beak += w * 0.8 * land; P.pitch += w * (0.2 * crouch - 0.15 * air + 0.25 * land);
      break;
    }
    case 'stagger': {
      // rammed a pillar: dizzy wobble, stars, staggering
      const e = sstep(0, 0.2, t) * (1 - u(3.8, 4.2));
      P.roll += w * Math.sin(t * 3.2) * 0.22 * e; P.yaw += w * Math.sin(t * 1.7) * 0.4 * e; P.headRoll += w * Math.sin(t * 4.1) * 0.35 * e; P.neck += w * 0.3 * e;
      P.beak += w * 0.4 * e; P.open += w * 0.35 * e; P.stars += w * e; P.liftL += w * Math.max(0, Math.sin(t * 4.4)) * 0.08 * e; P.liftR += w * Math.max(0, -Math.sin(t * 4.4)) * 0.08 * e;
      break;
    }
    case 'roar': {
      const e = bump(t, 0, 1.8);
      P.tall += w * 0.15 * e; P.open += w * e; P.flap += w * Math.sin(t * 20) * 0.35 * e; P.neck += w * -0.45 * e; P.head += w * -0.5 * e; P.beak += w * 1.0 * e;
      P.headRoll += w * Math.sin(t * 16) * 0.18 * e; P.inflate += w * 0.2 * e; P.tail += w * 0.6 * e;
      break;
    }
    default: break;
  }
}
function shotSpit(P, t, w) {
  // ranged: draw a breath (inflate, head back), then PTOO with a forward jerk
  const draw = bump(t, 0, 0.36), spit = bump(t, 0.3, 0.55);
  P.inflate += w * 0.18 * draw; P.neck += w * (-0.35 * draw + 0.55 * spit); P.head += w * (-0.3 * draw + 0.2 * spit); P.beak += w * 0.5 * spit; P.bz += w * 0.05 * spit; P.pitch += w * 0.12 * spit;
}

// ------------------------------------------------------------------------------------
// factory
// ------------------------------------------------------------------------------------
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler();
const _tgt = new THREE.Vector3(), _pole = new THREE.Vector3(), _inv = new THREE.Matrix4(), _hip = new THREE.Vector3();
let _seed = 0;
const RANGED = new Set(['sentry', 'spitter', 'vultureEye']);

export function createBird(kind, gang) {
  if (!['sentry', 'patrol', 'sitter', 'pecker', 'runner', 'spitter', 'megaGull', 'miniEmu', 'vultureEye', 'boss', 'turncoat'].includes(kind)) kind = 'patrol';
  if (!GANGS[gang]) gang = 'magpie';
  const D = birdData(kind, gang);
  const rig = D.rig, S = D.S, k = rig.k;
  const root = new THREE.Group();
  root.name = `bird:${kind}:${gang}`;
  const bones = makeBones(rig);
  const Bn = bones.by;
  root.add(bones.root);
  for (const n of ['wingL', 'wingR', 'wingL2', 'wingR2']) Bn[n].rotation.order = 'ZXY';
  const skeleton = new THREE.Skeleton(bones.list, rig.inverses);
  const mesh = skinned(D.geo, birdMat(), skeleton, D.sphere);
  mesh.name = 'bird';
  root.add(mesh);
  const boss = kind === 'boss', emu = kind === 'miniEmu';
  if (emu) mesh.castShadow = false; // twenty of them: blob shadows are enough
  const stars = emu ? new THREE.Group() : starsMesh(); // twenty emus: the HUD's star icon is enough
  Bn.head.add(stars); stars.position.set(0, S.headR[1] * k + 0.2 * k * (boss ? 0.5 : 1), 0); stars.scale.setScalar(k * (boss ? 0.5 : 1));
  let glow = null, feathers = null;
  if (boss) {
    bossExtras();
    glow = new THREE.Group();
    for (const sx of [1, -1]) { // over each eye (same placement as buildBird's eyes), proud of the pupil
      const g = new THREE.Mesh(_glowGeo, _glowMat);
      const er = S.eyeR * k, yaw = sx * 0.62;
      g.scale.set(er * 1.25, er * 1.35, er); g.userData.base = g.scale.clone();
      g.position.set(sx * Math.sin(0.62) * S.headR[0] * k * 0.86 + Math.sin(yaw) * er * 0.6, S.headR[1] * k * 0.2, Math.cos(0.62) * S.headR[2] * k * 0.8 + Math.cos(yaw) * er * 0.6);
      g.rotation.y = yaw;
      glow.add(g);
    }
    glow.visible = false; Bn.head.add(glow);
    feathers = new THREE.Mesh(_featherGeo, birdMat());
    feathers.visible = false; root.add(feathers);
  }

  // anchors: the egg in the wings in front of the chest; tag above the head
  const carry = new THREE.Group(); carry.name = 'carry';
  Bn.body.add(carry);
  carry.position.copy(rig.axis).multiplyScalar(rig.L * 0.42).add(_p.set(0, -rig.R * 0.55, rig.R * 0.95));
  const tag = new THREE.Group(); tag.name = 'tag'; tag.position.set(0, D.height + 0.45, 0); root.add(tag);

  // state
  const seed = ++_seed;
  let phase = hash(seed * 1.3), speedS = 0, yawPrev = null, yawRate = 0, hasLast = false, timeAcc = hash(seed * 7.7) * 50, headS = 0, lookT = 0, lookY = 0;
  const vel = new THREE.Vector3(), lastPos = new THREE.Vector3();
  const Wt = { walk: 0, sus: 0, alert: 0, chase: 0, atk: 0, stun: 0, sleep: 0, carry: 0, distr: 0, down: 0, fly: 0, sit: 0, special: 0 };
  const P = newPose();
  let cur = null, prev = null, lastSpecial = '', lastState = -1, atkT = 0, forceDown = 0;
  const feet = [new THREE.Vector3(), new THREE.Vector3()];
  const legLen = rig.thigh + rig.shin;
  const ranged = RANGED.has(kind);
  const trail = !!S.sNeck || D.spName === 'gull'; // long legs trail behind in flight

  const start = (name) => {
    if (cur) prev = { ...cur, fade: 0 };
    cur = { name: name === 'attack' && ranged ? 'spit' : name, t: 0, dur: SHOT_DUR[name] || 1 };
  };

  const api = {
    root, height: D.height, anchors: { carry, tag, head: Bn.head }, kind, gang,
    play(name) {
      if (typeof name !== 'string') return;
      if (name === 'down') forceDown = 1.4;
      if (name === 'getup') forceDown = 0;
      if (name === 'flinch') name = 'hurt';
      if (name === 'grab' || name === 'deposit') name = 'pickup';
      if (!SHOT_DUR[name]) { if (kind === 'turncoat') name = name === 'toss' ? 'attack' : 'emote'; else return; }
      if (!boss && ['charge', 'crow', 'storm', 'glare', 'slam', 'stagger', 'roar'].includes(name)) name = 'squawk';
      start(name);
    },
    update(dt, s) {
      dt = clamp(fin(dt, 0), 0, 0.1);
      s = s || {};
      const t = fin(s.t, timeAcc += dt);
      const speed = clamp(fin(s.speed, 0), 0, 30);
      const st = s.state | 0;
      const kr = (r) => 1 - Math.exp(-r * dt);

      // measure motion (in-game and in the viewer)
      root.getWorldPosition(_p);
      if (hasLast && dt > 0) { const dx = _p.x - lastPos.x, dz = _p.z - lastPos.z; if (Math.abs(dx) + Math.abs(dz) > 4) vel.set(0, 0, 0); else { vel.x += (dx / dt - vel.x) * kr(10); vel.z += (dz / dt - vel.z) * kr(10); } }
      lastPos.copy(_p); hasLast = true;
      root.getWorldQuaternion(_q); _e.setFromQuaternion(_q, 'YXZ');
      if (yawPrev !== null && dt > 0) { const dy = wrapAngle(_e.y - yawPrev); yawRate = damp(yawRate, Math.abs(dy) > 1.2 ? 0 : clamp(dy / dt, -6, 6), 6, dt); }
      yawPrev = _e.y;
      const sY = Math.sin(-_e.y), cY = Math.cos(-_e.y);
      let mvx = vel.x * cY + vel.z * sY, mvz = -vel.x * sY + vel.z * cY;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.5) { mvx /= ml; mvz /= ml; } else { mvx = 0; mvz = 1; }

      // states -> damped weights
      const flying = !!s.flying || kind === 'vultureEye';
      const tc = kind === 'turncoat';
      const down = st === BS.DOWN || forceDown > 0;
      forceDown = Math.max(0, forceDown - dt);
      speedS = damp(speedS, flying ? 0 : speed, 8, dt);
      const set = (key, on, rate) => { Wt[key] = damp(Wt[key], on ? 1 : 0, rate, dt); };
      set('fly', flying && !down, 5);
      set('down', down, 7);
      set('stun', (s.stunned || st === BS.STUNNED || (tc && s.dazed)) && !down, 6);
      set('sleep', (s.asleep || st === BS.SLEEP) && !down, 3);
      set('sit', tc && (s.mount > 0 || s.seated), 6);
      set('sus', (st === BS.SUSPICIOUS || st === BS.INVESTIGATE) && !down, 6);
      set('alert', st === BS.ALERT, 7);
      set('chase', st === BS.CHASE || (tc && s.sprint), 5);
      set('atk', st === BS.ATTACK, 6);
      set('carry', (s.carrying || st === BS.CARRY || (tc && s.carry > 0)) && !down, 7);
      set('distr', st === BS.DISTRACTED, 4);
      set('special', st === BS.SPECIAL, 5);
      const wStill = 1 - Math.max(Wt.down, Wt.sleep, Wt.fly, Wt.sit);
      Wt.walk = damp(Wt.walk, sstep(0.15, 1.0, speedS) * wStill, 9, dt);
      // the boss: replicated move names drive his set pieces
      const sp = typeof s.special === 'string' ? s.special : '';
      if (sp !== lastSpecial) { if (boss && SHOT_DUR[sp] && sp !== 'stagger') start(sp); lastSpecial = sp; }
      if (boss && st !== lastState && st === BS.STUNNED && !(cur && cur.name === 'stagger')) start('stagger');
      lastState = st;
      if (Wt.atk > 0.5 && !boss) { atkT -= dt; if (atkT <= 0) { start('attack'); atkT = 0.95 + hash(seed + t) * 0.3; } } else atkT = 0.2;

      // one-shots
      const Pz = P;
      for (const key in Pz) Pz[key] = 0;
      const env = (a) => Math.min(1, a.t / 0.08, (a.dur - a.t) / 0.15);
      if (prev) { prev.t += dt; prev.fade += dt / 0.15; const wv = (1 - smooth(prev.fade)) * clamp01(env(prev)); if (wv <= 0.001 || prev.t >= prev.dur) prev = null; else addShot(Pz, prev.name, prev.t, wv, ranged); }
      if (cur) { cur.t += dt; if (cur.t >= cur.dur) cur = null; else addShot(Pz, cur.name, cur.t, clamp01(env(cur)), ranged); }

      // gait
      const run = Wt.walk;
      const legs = legLen;
      const duty = lerp(lerp(0.58, 0.38, Wt.chase), 0.55, Wt.carry);
      const half = Math.min(legs * lerp(0.42, 0.62, Wt.chase), 0.05 * k + speedS * 0.07);
      const freq = speedS > 0.05 ? clamp((speedS * duty) / (2 * Math.max(0.04, half)), 0.6, 6) : 1;
      if (run > 0.01) phase = (phase + freq * dt) % 1;
      const ankle = rig.ankle;
      let lift = 0;
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1, ph = i ? (phase + 0.5) % 1 : phase;
        let d, up;
        if (ph < duty) { const u2 = ph / duty; d = (0.5 - u2) * 2 * half; up = 0; } else { const u2 = (ph - duty) / (1 - duty); d = (-0.5 + smooth(u2)) * 2 * half; up = Math.sin(u2 * Math.PI) * (0.07 + 0.08 * Wt.chase) * k * (S.sNeck ? 1.6 : 1); }
        lift += up;
        const f = feet[i].set(side * S.hipX * k * 1.05, ankle, 0.01 * k);
        f.x += mvx * d * run; f.z += mvz * d * run; f.y += up * run;
        if (i === 0) { f.y += Pz.liftL; f.z += Pz.fwdL; } else { f.y += Pz.liftR; f.z += Pz.fwdR; }
        // stunned: a drunken shuffle
        if (Wt.stun > 0.01) { f.x += Wt.stun * Math.sin(t * 2.6 + side) * 0.05 * k; f.y += Wt.stun * Math.max(0, Math.sin(t * 5.2 + (side > 0 ? 0 : Math.PI))) * 0.04 * k; }
        // sleeping / sitting: folded under the body
        const sitW = Math.max(Wt.sleep, Wt.sit);
        if (sitW > 0.01) { _tgt.set(side * S.hipX * k * 1.2, ankle, 0.1 * k); f.lerp(_tgt, sitW); }
      }

      // distracted: head down in the dirt, pecking, with a wary look up every few seconds
      const pc = (t * 0.8 + seed * 0.37) % 3.2;
      const lookUp = sstep(2.3, 2.55, pc) * (1 - sstep(2.95, 3.2, pc));
      const peck = Wt.distr * (1 - lookUp) * (0.75 + Math.max(0, Math.sin(t * 11 + seed)) ** 2 * 0.45);

      // body: height, lean, bob
      const tall = Pz.tall + Wt.sus * 0.06;
      const stand = rig.hipJ - legs * (0.1 + 0.08 * Wt.chase + 0.05 * Wt.carry + Pz.crouch * 1.2 + peck * 0.16 - tall) - (S.sNeck ? 0.02 : 0);
      const bob = run * (Math.cos(phase * TAU * 2) * 0.018 - 0.012) * k;
      let hipY = stand + bob + Math.sin(t * 2.1 + seed) * 0.004 * k + Pz.by;
      hipY = lerp(hipY, legs * 0.42 + rig.ankle, Math.max(Wt.sleep, Wt.sit));
      const flyY = rig.hipJ - legs * 0.1 + Math.sin(t * (kind === 'vultureEye' ? 1.2 : 6)) * 0.05 * k;
      hipY = lerp(hipY, flyY, Wt.fly);
      const bodyY = rig.bc.y + (hipY - rig.hipJ);
      const downY = rig.R * (S.body.d || 1) * 0.92 + 0.02 * k;
      const by = lerp(bodyY, downY, Wt.down);
      const lean = run * (0.08 + 0.3 * Wt.chase) + Wt.atk * 0.12 + peck * (S.sNeck ? 0.35 : 0.75) + Wt.carry * -0.08 + Wt.alert * -0.15 + Wt.sus * -0.12;
      const flyPitch = Wt.fly * (rig.tilt * 0.85);
      const bank = Wt.fly * clamp(-yawRate * 0.35, -0.7, 0.7) + clamp(-yawRate * speedS * 0.02, -0.25, 0.25) * (1 - Wt.fly);
      const strut = run * Math.sin(phase * TAU) * (S.bald ? 0.12 : 0.05) + Wt.carry * run * Math.sin(phase * TAU) * 0.1;
      const roll = bank + strut + Pz.roll + Wt.stun * Math.sin(t * 3.3) * 0.18;
      Bn.body.position.set(Pz.bx * k, by, rig.bc.z + Pz.bz * k);
      _e.set(lean + flyPitch + Pz.pitch, Pz.yaw + Pz.spin + Wt.stun * Math.sin(t * 1.9) * 0.25, roll);
      _q.setFromEuler(_e);
      _q2.setFromAxisAngle(_p.set(0, 0, 1), Math.PI * smooth(Wt.down)); // onto its back
      Bn.body.quaternion.copy(_q2).multiply(_q);
      const infl = 1 + Pz.inflate + Wt.alert * 0.05 + Math.sin(t * 2.4 + seed) * 0.012;
      Bn.body.scale.set(infl, 1 + Pz.inflate * 0.6, infl);

      // neck and head: stabilise, look (s.head), behave
      const lookIn = clamp(wrapAngle(fin(s.head, 0)), -1.7, 1.7);
      // idle birds glance around on their own when the sim's head is still
      if (t > lookT) { lookT = t + 1.2 + hash(seed + Math.floor(t)) * 2.4; lookY = (hash(seed * 3 + Math.floor(t * 0.7)) * 2 - 1) * 0.7; }
      const idleLook = lookY * (1 - run) * (1 - Wt.sus) * (1 - Wt.alert) * (1 - Wt.special);
      headS = dampAngle(headS, lookIn + idleLook + yawRate * 0.12, 12, dt);
      const pigeon = run * (((phase * 2) % 1) < 0.6 ? -0.25 : 0.35) * (S.sNeck ? 0.3 : 1); // head bob: hold, then thrust
      const sleepTuck = Wt.sleep;
      // (in flight the neck undoes most of the body's dive, so the head leads, level, eyes on the ground)
      const nPitch = (-0.25 * Wt.sus - 0.2 * Wt.alert + 0.45 * Wt.chase + peck * 0.9 + 0.2 * Wt.carry + Pz.neck - (lean - peck * 0.5) * 0.6 - flyPitch * 0.85 + 0.35 * Wt.stun + pigeon * 0.25) * (1 - sleepTuck);
      const neckYaw = headS * 0.45 * (1 - sleepTuck) + sleepTuck * 1.2;
      const s3 = S.sNeck ? [0.5, -0.6, 0.9] : [0.4, 0.3, 0.3];
      Bn.neck0.rotation.set(nPitch * s3[0] + sleepTuck * 0.6 + Wt.down * -0.5 + (S.sNeck ? peck * 0.75 : 0), neckYaw * 0.4, Wt.stun * Math.sin(t * 2.7) * 0.2);
      Bn.neck1.rotation.set(nPitch * s3[1] + (S.sNeck ? -Wt.sus * 0.5 : 0) + sleepTuck * 0.5, neckYaw * 0.3 + sleepTuck * 0.6, 0);
      Bn.neck2.rotation.set(nPitch * s3[2] + (S.sNeck ? Wt.sus * 0.3 : 0) + sleepTuck * 0.6, neckYaw * 0.3 + sleepTuck * 0.6, 0);
      const headP = (-nPitch * 0.55 + Pz.head + peck * 0.6 + Wt.alert * -0.3 - flyPitch * 0.3) * (1 - sleepTuck) + sleepTuck * 0.9;
      Bn.head.rotation.set(headP, headS * 0.55 * (1 - sleepTuck) + Pz.headYaw, Pz.headRoll + Wt.stun * Math.sin(t * 3.9) * 0.3 + wander(t * 0.5, seed) * 0.06 + Wt.sus * 0.12);
      const caw = Wt.alert * Math.max(0, Math.sin(t * 13)) * 0.7 + Wt.chase * 0.15;
      Bn.jaw.rotation.set(clamp(Pz.beak * 0.55 + caw + Wt.down * 0.4 + Wt.stun * 0.25, 0, 0.9), 0, 0);

      // wings: folded / open / flap; wrapped forward round the egg when carrying
      const flapRate = Wt.fly ? (kind === 'vultureEye' ? 0 : 9) : 0;
      const soar = kind === 'vultureEye' ? Math.max(0, Math.sin(t * 0.7)) ** 8 : 0;
      const open = clamp01(Wt.fly + Wt.alert * 0.95 + Pz.open + Wt.chase * 0.3 + Wt.stun * 0.35 + Wt.down * 0.5 + (S.bald ? 0.15 : 0) * (1 - Wt.carry));
      const flap = Wt.fly * (flapRate ? Math.sin(t * flapRate) * 0.75 : Math.sin(t * 9) * 0.6 * soar + 0.06) + Wt.alert * Math.sin(t * 24) * 0.75 + Pz.flap + Wt.down * Math.sin(t * 7) * 0.2 + Wt.chase * Math.sin(phase * TAU * 2) * 0.12;
      const wrap = Wt.carry * (1 - Wt.fly);
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1, wb = i ? Bn.wingR : Bn.wingL, w2 = i ? Bn.wingR2 : Bn.wingL2;
        const o = open * (1 - wrap);
        wb.rotation.set(o * Math.PI / 2, -side * o * Math.PI / 2 + side * wrap * 2.2, side * (flap + wrap * -0.35 + Wt.sleep * 0.1));
        w2.rotation.set(0, side * wrap * 0.7 - side * o * 0.1, side * (Math.sin(t * (flapRate || 24) - 0.9) * 0.25 * (Wt.fly + Wt.alert)));
      }
      // tail: perks up when alert, fans when strutting, wags with the step
      Bn.tail.rotation.set(-0.15 * Wt.alert - Pz.tail * 0.5 + Wt.sleep * 0.15 - Wt.fly * 0.3 + Wt.sus * -0.1, run * Math.sin(phase * TAU) * 0.15 + Wt.stun * Math.sin(t * 2) * 0.2, 0);
      Bn.scarf.rotation.set(-0.3 * clamp01(speedS / 6) + Math.sin(t * 9) * 0.05 * clamp01(speedS / 4), Math.sin(t * 6.3) * 0.12 * clamp01(speedS / 4), 0);

      // legs: IK in body space; on its back the feet point at the sky and kick
      Bn.body.updateMatrix();
      _inv.copy(Bn.body.matrix).invert();
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1, th = i ? Bn.thighR : Bn.thighL, sh = i ? Bn.shinR : Bn.shinL, ft = i ? Bn.footR : Bn.footL;
        _tgt.copy(feet[i]).applyMatrix4(_inv); // into body space
        if (Wt.fly > 0.01) {
          // in flight: long legs trail straight out behind (herons, gulls), short ones tuck up under the tail
          if (trail) _hip.copy(th.position).addScaledVector(rig.axis, -legs * 0.93).add(_p.set(0, -legs * 0.12, 0));
          else _hip.copy(th.position).addScaledVector(rig.axis, -legs * 0.32).add(_p.set(0, -legs * 0.5, 0));
          _tgt.lerp(_hip, Wt.fly);
        }
        if (Wt.down > 0.01) {
          // straight "down" in body space = up to the sky once rolled over, with a twitch
          _hip.copy(th.position).add(_p.set(0, -legs * (0.82 + 0.1 * Math.sin(t * 9 + side)), 0.05 * k * Math.sin(t * 5 + i)));
          _tgt.lerp(_hip, Wt.down);
        }
        // backward "knee" (the ankle) like a real bird; trailing legs fold downward instead
        _pole.set(side * 0.15, trail ? -Wt.fly : 0, trail ? -(1 - Wt.fly) : -1);
        solveLeg(th, sh, _tgt, rig.thigh, rig.shin, _pole);
        // toes: flat on the ground (or curled in flight)
        _q.copy(Bn.body.quaternion).multiply(th.quaternion).multiply(sh.quaternion).invert();
        _e.set(Wt.fly * 0.9 + Wt.down * -0.4, 0, 0); _q2.setFromEuler(_e);
        ft.quaternion.copy(_q).multiply(_q2);
      }

      // stars, glow, feathers
      const starW = Math.max(Wt.stun, Pz.stars, Wt.down * 0.8);
      stars.visible = starW > 0.1;
      if (stars.visible) { stars.rotation.y = t * 4; stars.rotation.z = Math.sin(t * 3) * 0.15; }
      if (glow) { // scale each eye's glow about its own centre (scaling the group would sink them into the head)
        glow.visible = Pz.glow > 0.05;
        if (glow.visible) { const g = Math.max(0.05, Pz.glow * (0.88 + Math.sin(t * 20) * 0.12)); for (const c of glow.children) c.scale.copy(c.userData.base).multiplyScalar(g); }
      }
      if (feathers) { feathers.visible = Pz.feathers > 0.02; if (feathers.visible) { feathers.rotation.y = -t * 9; const f = 0.6 + (cur && cur.name === 'storm' ? cur.t * 0.9 : 1.5); feathers.scale.set(f * k * 0.42, k * 0.42, f * k * 0.42); } }
    },
    dispose() { skeleton.dispose(); },
  };
  return api;
}
export function birdStats(kind, gang) { const d = birdData(kind, gang); return { tris: d.tris, height: d.height, species: d.spName }; }
