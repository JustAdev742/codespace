// Procedural models. Every factory returns { root, update(dt, state), ... } with the origin at
// the feet/ground contact, +z forward, metres. The rest of the client only talks to this API:
//
//   createChameleon(role)  -> { root, height, anchors:{carry, carry2, tag, head}, setPaint(colorInt|-1, cover, fresh),
//                               setGhost(alpha), update(dt, s), play(name, opts), dispose() }
//      s: { speed, vy, grounded, sneak, sprint, swim, carry(0|1|2), painting, dazed, busy, brace, shield, seated,
//           hurt, mount(0 none|1 drive|2 ride|3 horse|4 pilot|5 cradle), steer(-1..1), aim(rad, relative), t }
//      play: 'attack' | 'ability' | 'super' | 'toss' | 'pickup' | 'hurt' | 'jump' | 'land' | 'vote' | 'emote' {k}
//   createBird(kind, gang) -> { root, height, anchors:{carry, tag, head}, update(dt, s), play(name) }
//      s: { speed, state, head(rad, relative), alert(0..1), flying, stunned, asleep, carrying, t }
//   createBuggy()          -> { root, seats:[4], crate, update(dt, { steer, comp:[4], spin, speed, engine }) }
//   createHorse()          -> { root, seat, update(dt, { speed, t }) }
//   createPlane()          -> { root, seats:[2], cargo, update(dt, { throttle, speed, air, pitch, roll }) }
//   createEgg(kind, gang)  -> { root, setCracked(bool), radius }
import * as THREE from 'three';
import { paintableMaterial, toonMaterial, eggMaterial, propMaterial, part, merge } from '../materials.js';
import { ROLE_DEFS } from '../../../../shared/roles.js';
import { GANGS } from '../../../../shared/nests.js';
import { BUGGY } from '../../../../shared/physics/buggy.js';
import { rgbToHexNum } from '../../../../shared/colors.js';

export { buildProp, buildStructure, PROP_TYPES } from './props.js';

const sphere = (r, w = 14, h = 10) => new THREE.SphereGeometry(r, w, h);
const cyl = (rt, rb, h, seg = 10) => new THREE.CylinderGeometry(rt, rb, h, seg);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cone = (r, h, seg = 10) => new THREE.ConeGeometry(r, h, seg);
const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m; };
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

// ------------------------------------------------------------------------------------
// Chameleon
// ------------------------------------------------------------------------------------
export function createChameleon(role) {
  const def = ROLE_DEFS[role] || ROLE_DEFS.tongue;
  const skin = rgbToHexNum(def.skin), accent = rgbToHexNum(def.accent);
  const root = new THREE.Group();
  const rig = new THREE.Group(); // everything that bobs and leans
  root.add(rig);
  const mats = [];
  const pm = (c) => { const m = paintableMaterial(c); mats.push(m); return m; };
  const mSkin = pm(skin), mBelly = pm(new THREE.Color(skin).lerp(new THREE.Color(0xfff2c0), 0.45).getHex()), mHat = pm(0x6b4630), mAccent = pm(accent);
  const mEye = toonMaterial(0xffffff), mPupil = toonMaterial(0x15100e);

  const big = role === 'tail' ? 1.12 : role === 'eyes' ? 0.94 : 1;
  const body = mesh(sphere(0.36), mSkin, 0, 0.72, 0); body.scale.set(1 * big, 1.2, 0.95 * big);
  const belly = mesh(sphere(0.3), mBelly, 0, 0.68, 0.12); belly.scale.set(0.9 * big, 1.05, 0.7);
  const head = new THREE.Group(); head.position.set(0, 1.18, 0.06);
  const skull = mesh(sphere(0.27), mSkin); skull.scale.set(1, 0.92, 1.18);
  const snout = mesh(sphere(0.17), mSkin, 0, -0.06, 0.24); snout.scale.set(1, 0.7, 1.1);
  const casque = mesh(cone(0.17, 0.34, 8), mSkin, 0, 0.2, -0.16); casque.rotation.x = -0.75;
  head.add(skull, snout, casque);
  const eyeR = role === 'eyes' ? 0.15 : 0.11;
  const eyes = [];
  for (const sx of [-1, 1]) {
    const turret = new THREE.Group(); turret.position.set(sx * 0.21, 0.06, 0.1);
    turret.add(mesh(sphere(eyeR), mSkin), mesh(sphere(eyeR * 0.72), mEye, sx * eyeR * 0.45, 0, eyeR * 0.3), mesh(sphere(eyeR * 0.36), mPupil, sx * eyeR * 0.82, 0, eyeR * 0.52));
    head.add(turret); eyes.push(turret);
  }
  // hat: brim + crown, bandana in the role's accent
  const hat = new THREE.Group(); hat.position.set(0, 0.24, 0.02); hat.rotation.x = -0.12;
  const brim = mesh(cyl(0.42, 0.42, 0.035, 16), mHat); const crown = mesh(cyl(0.2, 0.24, 0.2, 12), mHat, 0, 0.11, 0);
  const band = mesh(cyl(0.245, 0.245, 0.05, 12), mAccent, 0, 0.04, 0);
  hat.add(brim, crown, band); head.add(hat);
  const bandana = mesh(cyl(0.25, 0.3, 0.12, 12), mAccent, 0, 1.0, 0.02);
  // limbs
  const limb = (x, y, z, len, r, mat) => { const g = new THREE.Group(); g.position.set(x, y, z); const m = mesh(cyl(r, r * 0.85, len, 8), mat, 0, -len / 2, 0); g.add(m, mesh(sphere(r * 1.25, 8, 6), mat, 0, -len, 0.03)); return g; };
  const armL = limb(0.34 * big, 0.96, 0.02, 0.4, 0.07, mSkin), armR = limb(-0.34 * big, 0.96, 0.02, 0.4, 0.07, mSkin);
  const legL = limb(0.17, 0.42, 0, 0.4, 0.09, mSkin), legR = limb(-0.17, 0.42, 0, 0.4, 0.09, mSkin);
  // tail: a curl of shrinking beads
  const tail = new THREE.Group(); tail.position.set(0, 0.55, -0.3);
  const tk = role === 'tail' ? 1.6 : 1;
  for (let i = 0; i < 9; i++) {
    const a = i * 0.62, r = 0.12 * tk * (1 - i / 11);
    tail.add(mesh(sphere(r, 8, 6), i % 3 === 2 && role === 'tail' ? mAccent : mSkin, 0, 0.26 * tk - Math.cos(a) * 0.26 * tk * (1 - i / 14), -Math.sin(a) * 0.26 * tk * (1 - i / 14) - i * 0.02));
  }
  if (role === 'scales') for (let i = 0; i < 5; i++) { const p = mesh(cone(0.07, 0.16, 4), mAccent, 0, 1.02 - i * 0.12, -0.3 - Math.sin(i * 0.5) * 0.04); p.rotation.x = -1.1; rig.add(p); }
  const tongue = mesh(sphere(0.06, 8, 6), toonMaterial(0xe8476a), 0, -0.1, 0.4); tongue.visible = role === 'tongue'; head.add(tongue);
  rig.add(body, belly, head, bandana, armL, armR, legL, legR, tail);

  const carry = new THREE.Group(); carry.position.set(0, 0.86, 0.46); rig.add(carry);
  const carry2 = new THREE.Group(); carry2.position.set(0, 0.62, -0.62); rig.add(carry2);
  const tag = new THREE.Group(); tag.position.set(0, 1.86, 0); root.add(tag);

  let cycle = 0, lean = 0, crouch = 0, act = 0, actName = '', spread = 1, ghost = 1, hurt = 0, sit = 0, hold = 0;
  const api = {
    root, height: 1.55, anchors: { carry, carry2, tag, head },
    setPaint(colorInt, cover, fresh) {
      if (fresh) spread = 0;
      for (const m of mats) { const u = m.userData.paint; if (colorInt >= 0) u.uPaint.value.setHex(colorInt); u.uCover.value = colorInt >= 0 ? cover : 0; }
    },
    setGhost(a) {
      if (a === ghost) return; ghost = a;
      root.traverse((o) => { if (o.isMesh) { o.material.transparent = a < 1; o.material.opacity = a; o.castShadow = a >= 1; } });
    },
    play(name) { actName = name; act = 1; if (name === 'hurt') hurt = 1; },
    update(dt, s) {
      const sp = s.speed || 0;
      cycle += dt * (2.2 + sp * 1.55);
      const moving = Math.min(1, sp / 2.2);
      const sw = Math.sin(cycle * 2) * 0.75 * moving;
      crouch = damp(crouch, s.sneak || s.painting ? 1 : 0, 10, dt);
      lean = damp(lean, s.sprint ? 0.3 : moving * 0.08, 8, dt);
      sit = damp(sit, s.seated || s.mount ? 1 : 0, 9, dt);
      hold = damp(hold, s.carry ? 1 : 0, 12, dt);
      spread = Math.min(1, spread + dt * 1.5);
      hurt = Math.max(0, hurt - dt * 4); act = Math.max(0, act - dt * 3.2);
      for (const m of mats) { m.userData.paint.uSpread.value = spread; m.userData.paint.uBaseY.value = root.position.y; }
      const bob = Math.abs(Math.sin(cycle * 2)) * 0.05 * moving + Math.sin(s.t * 2.1) * 0.012;
      rig.position.y = bob - crouch * 0.2 - sit * 0.3 + (s.grounded === false ? 0.04 : 0);
      rig.rotation.x = lean + crouch * 0.16 - hurt * 0.3 + (s.swim ? 0.9 : 0);
      rig.rotation.z = s.dazed ? Math.sin(s.t * 9) * 0.22 : 0;
      rig.scale.y = 1 - crouch * 0.08;
      legL.rotation.x = sit ? -1.45 * sit : sw; legR.rotation.x = sit ? -1.45 * sit : -sw;
      const paintWave = s.painting ? Math.sin(s.t * 16) : 0;
      const armBase = hold * -1.15 + (s.mount === 1 || s.mount === 4 ? -1.25 : 0) + (s.brace ? -0.9 : 0);
      armL.rotation.x = armBase + (hold ? 0 : -sw * 0.8) + paintWave * 0.9 - (actName === 'attack' ? Math.sin(act * 3.1) * 1.9 : 0);
      armR.rotation.x = armBase + (hold ? 0 : sw * 0.8) - paintWave * 0.9 - (actName === 'toss' || actName === 'vote' ? Math.sin(act * 3.1) * 2.2 : 0);
      armL.rotation.z = hold * -0.35 + (s.painting ? 0.6 : 0); armR.rotation.z = hold * 0.35 - (s.painting ? 0.6 : 0);
      head.rotation.y = THREE.MathUtils.clamp(s.aim || 0, -1.1, 1.1) * 0.6;
      head.rotation.x = -lean * 0.6 + (s.dazed ? 0.3 : 0) + Math.sin(s.t * 1.3) * 0.03;
      tail.rotation.x = Math.sin(cycle) * 0.12 * moving + Math.sin(s.t * 1.7) * 0.05 + (actName === 'super' ? Math.sin(act * 6) * 0.9 : 0);
      for (let i = 0; i < 2; i++) eyes[i].rotation.y = Math.sin(s.t * 0.7 + i * 2.4) * 0.35 * (role === 'eyes' ? 1.5 : 1);
      tongue.position.z = 0.4 + (actName === 'attack' || actName === 'ability' ? Math.sin(act * 3.1) * 1.4 : 0);
    },
    dispose() { root.traverse((o) => { if (o.isMesh) o.geometry.dispose(); }); for (const m of mats) m.dispose(); },
  };
  return api;
}

// ------------------------------------------------------------------------------------
// Birds
// ------------------------------------------------------------------------------------
const KIND_SCALE = { sentry: 1, patrol: 1, sitter: 1.1, pecker: 1, runner: 0.9, spitter: 1, megaGull: 2.6, miniEmu: 0.5, boss: 2.9, turncoat: 1.05 };
export function createBird(kind, gang) {
  const g = GANGS[gang] || GANGS.magpie;
  const feather = rgbToHexNum(g.feather), accent = rgbToHexNum(g.accent);
  const sc = KIND_SCALE[kind] || 1;
  const root = new THREE.Group();
  const rig = new THREE.Group(); rig.scale.setScalar(sc); root.add(rig);
  const mF = toonMaterial(kind === 'megaGull' ? 0xf2f2ee : kind === 'miniEmu' ? 0x8a6a4a : feather), mA = toonMaterial(accent), mBeak = toonMaterial(gang === 'heron' ? 0xe8c23a : 0xf0a43a), mLeg = toonMaterial(0x3a2c26);
  const tall = gang === 'heron' ? 1.5 : gang === 'vulture' ? 1.1 : 1;
  const body = mesh(sphere(0.38), mF, 0, 0.72 * tall, 0); body.scale.set(0.9, 0.95, 1.3);
  const chest = mesh(sphere(0.25), gang === 'magpie' ? toonMaterial(0xf4f4f0) : mA, 0, 0.66 * tall, 0.22); chest.scale.set(0.9, 0.9, 0.8);
  const neck = new THREE.Group(); neck.position.set(0, 0.95 * tall, 0.3);
  const neckLen = gang === 'heron' ? 0.55 : gang === 'vulture' ? 0.32 : 0.16;
  neck.add(mesh(cyl(0.09, 0.12, neckLen, 8), gang === 'vulture' ? toonMaterial(0xd9a08a) : mF, 0, neckLen / 2, 0));
  const head = new THREE.Group(); head.position.set(0, neckLen + 0.12, 0.02);
  head.add(mesh(sphere(0.19), gang === 'vulture' ? toonMaterial(0xd9a08a) : mF));
  const beak = mesh(cone(0.08, gang === 'heron' ? 0.55 : 0.3, 6), mBeak, 0, -0.02, gang === 'heron' ? 0.4 : 0.28); beak.rotation.x = Math.PI / 2; head.add(beak);
  for (const sx of [-1, 1]) { head.add(mesh(sphere(0.05, 8, 6), toonMaterial(0xffffff), sx * 0.13, 0.05, 0.1), mesh(sphere(0.025, 6, 4), toonMaterial(0x111111), sx * 0.16, 0.05, 0.13)); }
  if (kind === 'boss' || gang === 'rooster') { const comb = mesh(box(0.06, 0.2, 0.3), toonMaterial(0xd3312b), 0, 0.22, 0); head.add(comb, mesh(sphere(0.07, 6, 5), toonMaterial(0xd3312b), 0, -0.17, 0.14)); }
  if (kind === 'sentry' || kind === 'boss') { const hat = mesh(cyl(0.3, 0.3, 0.03, 12), toonMaterial(0x2a1f1a), 0, 0.17, 0); hat.add(mesh(cyl(0.14, 0.17, 0.16, 10), toonMaterial(0x2a1f1a), 0, 0.09, 0)); head.add(hat); }
  neck.add(head);
  const wing = (sx) => { const w = new THREE.Group(); w.position.set(sx * 0.33, 0.8 * tall, 0); const m = mesh(sphere(0.3, 10, 8), mF, sx * 0.04, -0.1, -0.06); m.scale.set(0.25, 0.8, 1.2); w.add(m); return w; };
  const wingL = wing(1), wingR = wing(-1);
  const tail = mesh(cone(0.2, 0.55, 6), gang === 'magpie' ? mA : mF, 0, 0.72 * tall, -0.6); tail.rotation.x = -1.9;
  const leg = (sx) => { const l = new THREE.Group(); l.position.set(sx * 0.14, 0.45 * tall, 0); l.add(mesh(cyl(0.03, 0.03, 0.45 * tall, 6), mLeg, 0, -0.22 * tall, 0), mesh(box(0.12, 0.03, 0.2), mLeg, 0, -0.44 * tall, 0.05)); return l; };
  const legL = leg(1), legR = leg(-1);
  rig.add(body, chest, neck, wingL, wingR, tail, legL, legR);
  const carry = new THREE.Group(); carry.position.set(0, 0.5 * tall, 0.5); rig.add(carry);
  const tag = new THREE.Group(); tag.position.set(0, (1.55 * tall + neckLen) * sc, 0); root.add(tag);
  let cycle = 0, peck = 0, flap = 0;
  return {
    root, height: (1.4 * tall + neckLen) * sc, anchors: { carry, tag, head },
    play(name) { if (name === 'attack') peck = 1; },
    update(dt, s) {
      const sp = s.speed || 0;
      cycle += dt * (3 + sp * 2.2) / Math.sqrt(sc);
      const moving = Math.min(1, sp / 1.5);
      const sw = Math.sin(cycle * 2) * 0.7 * moving;
      legL.rotation.x = sw; legR.rotation.x = -sw;
      peck = Math.max(0, peck - dt * 4);
      flap = damp(flap, s.flying || s.alert > 0.95 ? 1 : 0, 8, dt);
      const fl = Math.sin(s.t * 22) * flap;
      wingL.rotation.z = -0.1 - flap * 0.9 - fl * 0.6; wingR.rotation.z = 0.1 + flap * 0.9 + fl * 0.6;
      rig.position.y = Math.abs(Math.sin(cycle * 2)) * 0.05 * moving * sc + (s.asleep ? -0.25 * sc : 0);
      rig.rotation.z = s.stunned ? Math.sin(s.t * 10) * 0.25 : 0;
      rig.rotation.x = peck * 0.7 + (s.asleep ? 0.3 : 0);
      neck.rotation.y = THREE.MathUtils.clamp(s.head || 0, -2.4, 2.4);
      neck.rotation.x = peck * 0.5 + Math.sin(cycle * 2 + 1) * 0.12 * moving + (s.asleep ? 1.0 : 0) - (s.alert || 0) * 0.15;
      tail.rotation.x = -1.9 + Math.sin(s.t * 2 + cycle) * 0.08;
    },
  };
}

// ------------------------------------------------------------------------------------
// Buggy
// ------------------------------------------------------------------------------------
export function createBuggy() {
  const root = new THREE.Group();
  const wood = 0x8a5a36, dark = 0x3a2a22, metal = 0x6f6a66, red = 0xb5412f;
  const bodyGeo = merge([
    part(box(1.7, 0.16, 3.0), wood, [0, -0.2, 0]),
    part(box(1.7, 0.42, 0.1), red, [0, 0.05, 1.5]), part(box(1.7, 0.3, 0.1), red, [0, 0, -1.5]),
    part(box(0.1, 0.32, 3.0), red, [0.85, 0.0, 0]), part(box(0.1, 0.32, 3.0), red, [-0.85, 0.0, 0]),
    part(box(1.5, 0.12, 0.5), dark, [0, 0.12, 0.2]), part(box(1.5, 0.5, 0.1), dark, [0, 0.36, -0.08]), // bench seat
    part(box(1.4, 0.1, 0.4), dark, [0, 0.28, -1.25]),
    part(cyl(0.035, 0.035, 1.3, 6), metal, [0.78, 0.75, -0.1]), part(cyl(0.035, 0.035, 1.3, 6), metal, [-0.78, 0.75, -0.1]),
    part(cyl(0.035, 0.035, 1.3, 6), metal, [0.78, 0.75, -1.0]), part(cyl(0.035, 0.035, 1.3, 6), metal, [-0.78, 0.75, -1.0]),
    part(box(1.66, 0.06, 1.0), metal, [0, 1.4, -0.55]),
    part(box(0.5, 0.5, 0.5), metal, [0, 0.12, 1.2]), // engine block
    part(cyl(0.05, 0.05, 0.7, 6), dark, [0.3, 0.6, 1.3]), // exhaust stack
  ]);
  const body = new THREE.Mesh(bodyGeo, propMaterial()); body.castShadow = true; root.add(body);
  const wheelGeo = merge([part(cyl(BUGGY.RADIUS, BUGGY.RADIUS, 0.26, 14), 0x2b2522, [0, 0, 0, 0, 0, Math.PI / 2]), part(cyl(0.2, 0.2, 0.28, 8), 0xc9b98a, [0, 0, 0, 0, 0, Math.PI / 2]), part(box(0.29, 0.12, 0.7), 0xc9b98a)]);
  const wheels = BUGGY.WHEELS.map((w) => { const piv = new THREE.Group(); piv.position.set(w[0], w[1], w[2]); const m = new THREE.Mesh(wheelGeo, propMaterial()); m.castShadow = true; piv.add(m); root.add(piv); return { piv, m, base: w }; });
  const wheel = new THREE.Group(); wheel.position.set(0.45, 0.72, 0.62); wheel.rotation.x = -0.5;
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 6, 16), toonMaterial(dark))); root.add(wheel);
  // the crate: open-topped so the eggs are visible to anyone who looks
  const crate = new THREE.Group(); crate.position.set(BUGGY.CRATE[0], BUGGY.CRATE[1] - 0.2, BUGGY.CRATE[2]);
  const crateGeo = merge([
    part(box(1.3, 0.06, 0.9), 0xb98a52, [0, 0.03, 0]), part(box(1.3, 0.42, 0.06), 0xa5773f, [0, 0.24, 0.45]), part(box(1.3, 0.42, 0.06), 0xa5773f, [0, 0.24, -0.45]),
    part(box(0.06, 0.42, 0.9), 0xa5773f, [0.65, 0.24, 0]), part(box(0.06, 0.42, 0.9), 0xa5773f, [-0.65, 0.24, 0]), part(box(1.2, 0.1, 0.8), 0xe3cf85, [0, 0.11, 0]),
  ]);
  const cm = new THREE.Mesh(crateGeo, propMaterial()); cm.castShadow = true; crate.add(cm); root.add(crate);
  const seats = BUGGY.SEATS.map((s) => { const a = new THREE.Group(); a.position.set(s[0], s[1] - 0.3, s[2]); root.add(a); return a; });
  return {
    root, seats, crate,
    update(dt, s) {
      for (let i = 0; i < 4; i++) {
        const w = wheels[i];
        w.piv.position.y = w.base[1] - (BUGGY.REST - (s.comp ? s.comp[i] : 0.13));
        if (i < 2) w.piv.rotation.y = s.steer || 0;
        w.m.rotation.x = s.spin || 0;
      }
      wheel.rotation.z = -(s.steer || 0) * 2.2;
      body.position.y = s.engine ? Math.sin(s.t * 38) * 0.006 : 0;
    },
  };
}

// ------------------------------------------------------------------------------------
// Horse and plane
// ------------------------------------------------------------------------------------
export function createHorse(coat = 0x8a5a3a) {
  const root = new THREE.Group(); const rig = new THREE.Group(); root.add(rig);
  const m = toonMaterial(coat), d = toonMaterial(0x2c211c);
  const body = mesh(sphere(0.5), m, 0, 1.15, 0); body.scale.set(0.8, 0.85, 1.7);
  const neck = new THREE.Group(); neck.position.set(0, 1.4, 0.7); neck.rotation.x = 0.7;
  neck.add(mesh(cyl(0.2, 0.26, 0.8, 8), m, 0, 0.35, 0));
  const head = mesh(sphere(0.22), m, 0, 0.85, 0.05); head.scale.set(0.8, 0.8, 1.6); neck.add(head, mesh(box(0.06, 0.5, 0.5), d, 0, 0.45, -0.22));
  const legs = [[0.25, 0.7], [-0.25, 0.7], [0.25, -0.7], [-0.25, -0.7]].map(([x, z]) => { const l = new THREE.Group(); l.position.set(x, 0.95, z); l.add(mesh(cyl(0.09, 0.07, 0.95, 6), m, 0, -0.47, 0), mesh(cyl(0.085, 0.085, 0.1, 6), d, 0, -0.93, 0)); rig.add(l); return l; });
  const tail = mesh(cone(0.12, 0.8, 6), d, 0, 1.1, -0.95); tail.rotation.x = -2.7;
  const saddle = mesh(box(0.6, 0.12, 0.7), toonMaterial(0x5a3422), 0, 1.6, -0.05);
  rig.add(body, neck, tail, saddle);
  const seat = new THREE.Group(); seat.position.set(0, 1.42, -0.05); rig.add(seat);
  let cycle = 0;
  return {
    root, seat,
    update(dt, s) {
      const sp = Math.abs(s.speed || 0);
      cycle += dt * (1.5 + sp * 1.1);
      const k = Math.min(1, sp / 3), gal = Math.min(1, sp / 9);
      legs.forEach((l, i) => { l.rotation.x = Math.sin(cycle * 2 + (i === 0 || i === 3 ? 0 : Math.PI) + (i > 1 ? gal * 1.2 : 0)) * (0.5 + gal * 0.5) * k; });
      rig.position.y = Math.abs(Math.sin(cycle * 2)) * 0.1 * k;
      rig.rotation.x = Math.sin(cycle * 2) * 0.06 * gal;
      neck.rotation.x = 0.7 + Math.sin(cycle * 2 + 1) * 0.12 * k;
    },
  };
}

export function createPlane() {
  const root = new THREE.Group();
  const cream = 0xe6d2a0, red = 0xb5412f, dark = 0x33282a;
  const geo = merge([
    part(cyl(0.55, 0.3, 5.2, 10), red, [0, 1.25, -0.4, Math.PI / 2]),
    part(sphere(0.55, 10, 8), dark, [0, 1.25, 2.2, 0, 0, 0, 1, 1, 0.7]),
    part(box(8.6, 0.1, 1.35), cream, [0, 2.15, 0.7]), part(box(7.8, 0.1, 1.25), cream, [0, 0.95, 0.5]),
    part(cyl(0.04, 0.04, 1.2, 5), dark, [2.6, 1.55, 0.6]), part(cyl(0.04, 0.04, 1.2, 5), dark, [-2.6, 1.55, 0.6]),
    part(box(2.6, 0.08, 0.8), cream, [0, 1.35, -2.8]), part(box(0.08, 0.9, 0.9), red, [0, 1.8, -2.75]),
    part(cyl(0.05, 0.05, 0.9, 5), dark, [0.7, 0.6, 1.0, 0, 0, 0.25]), part(cyl(0.05, 0.05, 0.9, 5), dark, [-0.7, 0.6, 1.0, 0, 0, -0.25]),
    part(cyl(0.34, 0.34, 0.16, 12), dark, [0.85, 0.34, 1.0, 0, 0, Math.PI / 2]), part(cyl(0.34, 0.34, 0.16, 12), dark, [-0.85, 0.34, 1.0, 0, 0, Math.PI / 2]),
    part(cyl(0.12, 0.12, 0.08, 8), dark, [0, 0.5, -2.9, 0, 0, Math.PI / 2]),
  ]);
  const body = new THREE.Mesh(geo, propMaterial()); body.castShadow = true; root.add(body);
  const prop = new THREE.Group(); prop.position.set(0, 1.25, 2.62);
  prop.add(new THREE.Mesh(merge([part(box(2.3, 0.16, 0.05), 0x5a3a22), part(sphere(0.14, 8, 6), dark)]), propMaterial())); root.add(prop);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1.15, 20), new THREE.MeshBasicMaterial({ color: 0xcccccc, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })); disc.position.copy(prop.position); root.add(disc);
  const seats = [[0, 1.3, 0.35], [0, 1.3, -0.75]].map((s) => { const a = new THREE.Group(); a.position.set(s[0], s[1] - 0.45, s[2]); root.add(a); return a; });
  const cargo = new THREE.Group(); cargo.position.set(0, 1.5, -0.75); root.add(cargo);
  let spin = 0;
  return {
    root, seats, cargo,
    update(dt, s) {
      const th = s.throttle || 0;
      spin += dt * (2 + th * 60);
      prop.rotation.z = spin;
      prop.visible = th < 0.5; disc.material.opacity = th < 0.5 ? 0 : 0.25;
    },
  };
}

// ------------------------------------------------------------------------------------
// Eggs
// ------------------------------------------------------------------------------------
const EGG_TINT = [0xf3e9d2, 0xbfdfe8, 0xe9dcc6, 0xcfe3bf, 0xf2c94c]; // by gang index: posse stake, magpie, vulture, heron, rooster
let eggGeo = null, crackGeo = null;
function eggGeometry() {
  if (eggGeo) return eggGeo;
  const pts = [];
  for (let i = 0; i <= 14; i++) { const t = i / 14, a = t * Math.PI; const r = Math.sin(a) * (0.78 + 0.2 * Math.cos(a) * -1) ; pts.push(new THREE.Vector2(Math.max(0.0001, r * 0.78), -Math.cos(a) * 1.02)); }
  eggGeo = new THREE.LatheGeometry(pts, 14);
  const c = [];
  let x = -0.5, y = 0.25;
  for (let i = 0; i < 9; i++) { const nx = x + 0.12, ny = y + (i % 2 ? 0.22 : -0.2) * (0.6 + (i * 37 % 5) / 6); c.push(x, y, nx, ny); x = nx; y = ny; }
  crackGeo = new THREE.BufferGeometry();
  const verts = [];
  for (let i = 0; i < c.length; i += 4) for (const [px, py] of [[c[i], c[i + 1]], [c[i + 2], c[i + 3]]]) { const a = px * 2.2; const rr = 0.8 * Math.sqrt(Math.max(0, 1 - (py / 1.02) ** 2)); verts.push(Math.sin(a) * rr * 1.012, py, Math.cos(a) * rr * 1.012); }
  crackGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return eggGeo;
}
const crackMat = new THREE.LineBasicMaterial({ color: 0x2a1c14 });
export function createEgg(kind = 0, gang = 0) {
  const golden = kind === 1;
  const radius = golden ? 0.36 : 0.22;
  const root = new THREE.Group();
  const mat = golden ? eggMaterial(0xf5c542, { roughness: 0.22, metalness: 0.75, emissive: 0x6b4a00, emissiveIntensity: 0.9 }) : eggMaterial(EGG_TINT[gang] ?? EGG_TINT[0]);
  const shell = new THREE.Mesh(eggGeometry(), mat); shell.castShadow = true; shell.scale.setScalar(radius);
  const crack = new THREE.LineSegments(crackGeo, crackMat); crack.scale.setScalar(radius); crack.visible = false;
  root.add(shell, crack);
  return { root, radius, golden, setCracked(on) { crack.visible = !!on; } };
}
