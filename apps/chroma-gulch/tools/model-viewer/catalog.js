// Everything the viewer and the smoke test can build: model specs, animation state presets and
// one-shot lists. A spec string names a factory call:
//   cham:<role>                  createChameleon(role)
//   bird:<kind>:<gang>           createBird(kind, gang)
//   buggy | horse[:coatHex] | plane
//   egg:<kind>:<gang index>      createEgg(kind, gang)
//   prop:<type>:<variant>[:<ground>] buildProp(type, variant) (instanced like scenery.js, tinted
//                                toward GROUND[ground] (default sand) for rock/bush/scrub)
//   struct:<t>[:<v>][:<gang>][:final]   buildStructure(p)
import * as THREE from 'three';
import {
  createChameleon, createBird, createBuggy, createHorse, createPlane, createEgg, buildProp, buildStructure, PROP_TYPES,
} from '../../src/client/src/render/models/index.js';
import { propMaterial } from '../../src/client/src/render/materials.js';
import { BS } from '../../src/shared/birds.js';
import { COVER } from '../../src/shared/nests.js';
import { GROUND } from '../../src/shared/world.js';

export const ROLES = ['tongue', 'tail', 'eyes', 'scales'];
export const GANG_NAMES = ['magpie', 'vulture', 'heron', 'rooster'];
export const BIRD_KINDS = ['sentry', 'patrol', 'sitter', 'pecker', 'runner', 'spitter', 'megaGull', 'miniEmu', 'vultureEye', 'boss', 'turncoat'];
export const BUILDINGS = {
  saloon: [15, 10, 8.5], store: [11, 9, 6.5], sheriff: [10, 9, 6], bank: [11, 10, 7], stable: [15, 11, 6.5],
  barn: [13, 12, 8], hotel: [12, 9, 9.5], smithy: [10, 8, 5.5], hangar: [16, 13, 7],
};
export const LANDMARKS = ['windmill', 'arch', 'sisters', 'steamboat', 'prickly', 'mine', 'hollow', 'lookout'];
export const COVERS = Object.keys(COVER);
export { PROP_TYPES, BS };

const CHAM_BASE = () => ({ speed: 0, vy: 0, grounded: true, sneak: false, sprint: false, swim: false, carry: 0, painting: false, dazed: false, busy: false, brace: false, shield: false, seated: false, hurt: false, mount: 0, steer: 0, aim: 0, talking: false, t: 0 });
/** Chameleon animation-state presets. */
export const CHAM_STATES = {
  idle: {},
  walk: { speed: 4.6 },
  sprint: { speed: 7.2, sprint: true },
  sneak: { speed: 2.2, sneak: true },
  sneakIdle: { sneak: true },
  carry1: { speed: 3.6, carry: 1 },
  carry1Idle: { carry: 1 },
  carry2: { speed: 3.6, carry: 2 },
  golden: { speed: 3.0, carry: 3 },
  goldenIdle: { carry: 3 },
  painting: { painting: true },
  dazed: { dazed: true },
  busy: { busy: true },
  brace: { brace: true },
  shield: { shield: true },
  seated: { seated: true },
  seatedTalk: { seated: true, talking: true },
  swim: { swim: true, speed: 2.5, grounded: false },
  rise: { grounded: false, vy: 5 },
  fall: { grounded: false, vy: -7 },
  hurtFlag: { hurt: true },
  aimLeft: { aim: 1.0, speed: 3 },
  drive: { mount: 1, steer: 0.6 },
  ride: { mount: 2 },
  horse: { mount: 3 },
  pilot: { mount: 4, steer: -0.4 },
  cradle: { mount: 5, carry: 3 }, // rear plane seat with the Golden Egg in its arms
  planeRear: { mount: 5 }, // rear plane seat, egg strapped in the basket: holds on
};
export function chamState(name) { return Object.assign(CHAM_BASE(), typeof name === 'string' ? CHAM_STATES[name] || {} : name || {}); }
export const CHAM_PLAYS = [
  ['attack', { reach: 7 }], ['attack', { reach: 24 }], ['ability', { reach: 12 }], ['super'], ['toss'], ['pickup'], ['deposit'], ['hurt'], ['flinch'],
  ['jump'], ['land'], ['vote'], ['whistle'], ['cheer'], ['defeat'],
  ...['howdy', 'point', 'laugh', 'shrug', 'cheer', 'accuse', 'sorry', 'thanks'].map((k) => ['emote', { k }]),
];

const BIRD_BASE = () => ({ speed: 0, state: BS.IDLE, head: 0, alert: 0, flying: false, stunned: false, asleep: false, carrying: false, special: '', hp: 100, t: 0 });
export const BIRD_STATES = {
  idle: { state: BS.IDLE },
  patrol: { state: BS.PATROL, speed: 2.2 },
  suspicious: { state: BS.SUSPICIOUS, alert: 0.5, head: 0.6 },
  investigate: { state: BS.INVESTIGATE, alert: 0.6, speed: 1.6 },
  alert: { state: BS.ALERT, alert: 1 },
  chase: { state: BS.CHASE, alert: 1, speed: 6.5 },
  attack: { state: BS.ATTACK, alert: 1 },
  return: { state: BS.RETURN, speed: 2.2 },
  stunned: { state: BS.STUNNED, stunned: true },
  sleep: { state: BS.SLEEP, asleep: true },
  carry: { state: BS.CARRY, carrying: true, speed: 2.4 },
  distracted: { state: BS.DISTRACTED },
  down: { state: BS.DOWN, stunned: true },
  special: { state: BS.SPECIAL, special: 'glare', head: 0.8 },
  flying: { state: BS.PATROL, flying: true, speed: 6 },
};
export function birdState(name) { return Object.assign(BIRD_BASE(), typeof name === 'string' ? BIRD_STATES[name] || {} : name || {}); }
export const BIRD_PLAYS = ['attack', 'squawk', 'hurt', 'down', 'getup', 'pickup', 'grab', 'flinch'];
export const BOSS_PLAYS = ['charge', 'crow', 'storm', 'glare', 'slam', 'stagger', 'roar'];
export const BOSS_SPECIALS = ['charge', 'crow', 'storm', 'glare', 'slam', 'stagger', 'roar'];

const TINTED = { rock: [0.5, 0.48, 0.46, 0.42, 0.9], bush: [0.3, 0.46, 0.2, 0.62, 1], scrub: [0.56, 0.6, 0.4, 0.5, 0.95] };

/** Build a model from a spec string. Returns { spec, kind, root, api, tick(dt, t, state) }. */
export function makeModel(spec) {
  const [k, a, b, c] = spec.split(':');
  switch (k) {
    case 'cham': {
      const api = createChameleon(a);
      if (b === 'ranger') api.setOutfit('ranger');
      return { spec, kind: 'cham', root: api.root, api, tick: (dt, t, s) => { s.t = t; api.update(dt, s); } };
    }
    case 'bird': {
      const api = createBird(a, b || 'magpie');
      return { spec, kind: 'bird', root: api.root, api, tick: (dt, t, s) => { s.t = t; api.update(dt, s); } };
    }
    case 'buggy': {
      const api = createBuggy();
      return { spec, kind: 'vehicle', root: api.root, api, tick: (dt, t, s) => { s.t = t; api.update(dt, s); } };
    }
    case 'horse': {
      const api = createHorse(a ? (/^[0-9a-f]{6}$/i.test(a) ? parseInt(a, 16) : a) : undefined);
      return { spec, kind: 'vehicle', root: api.root, api, tick: (dt, t, s) => { s.t = t; api.update(dt, s); } };
    }
    case 'plane': {
      const api = createPlane();
      return { spec, kind: 'vehicle', root: api.root, api, tick: (dt, t, s) => { s.t = t; api.update(dt, s); } };
    }
    case 'egg': {
      const api = createEgg(+a || 0, +b || 0);
      if (c === 'cracked') api.setCracked(true);
      return { spec, kind: 'egg', root: api.root, api, tick: () => {} };
    }
    case 'prop': {
      const { geo, sway } = buildProp(a, +b || 0);
      const im = new THREE.InstancedMesh(geo, propMaterial(), 1);
      im.setMatrixAt(0, new THREE.Matrix4());
      const tint = TINTED[a];
      const colr = new THREE.Color(1, 1, 1);
      if (tint) {
        const gc = GROUND[c] || GROUND.sand;
        colr.setRGB((gc[0] + (tint[0] - gc[0]) * tint[3]) * tint[4], (gc[1] + (tint[1] - gc[1]) * tint[3]) * tint[4], (gc[2] + (tint[2] - gc[2]) * tint[3]) * tint[4], THREE.SRGBColorSpace);
      }
      im.setColorAt(0, colr);
      im.castShadow = true;
      const root = new THREE.Group(); root.add(im);
      return { spec, kind: 'prop', root, api: { geo, sway }, tick: () => {} };
    }
    case 'struct': {
      const p = { t: a, x: 0, y: 0, z: 0, r: 0, s: 1 };
      if (a === 'building') { const dims = BUILDINGS[b] || [10, 9, 6]; Object.assign(p, { v: b, w: dims[0], d: dims[1], h: dims[2] }); }
      else if (a === 'landmark' || a === 'cover') { p.v = b; p.gang = c || 'magpie'; }
      else { p.gang = b || 'magpie'; p.final = c === 'final'; }
      const api = buildStructure(p, null);
      if (a === 'camp' && api.object.userData.setLit) api.object.userData.setLit(true);
      return { spec, kind: 'struct', root: api.object, api, p, tick: (dt, t) => { if (api.update) api.update(dt, t); } };
    }
    case 'helper': { // viewer-only stand-ins: a 0.38 m camp log seat
      const root = new THREE.Group();
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 1.3, 10), new THREE.MeshLambertMaterial({ color: 0x7a5236 }));
      log.rotation.z = Math.PI / 2; log.position.y = 0.19; log.castShadow = log.receiveShadow = true;
      root.add(log);
      return { spec, kind: 'helper', root, api: {}, tick: () => {} };
    }
    default: throw new Error(`unknown spec ${spec}`);
  }
}

/** Every spec, for the smoke test and the triangle table. */
export function allSpecs() {
  const out = [];
  for (const r of ROLES) out.push(`cham:${r}`);
  for (const kd of BIRD_KINDS) for (const g of GANG_NAMES) out.push(`bird:${kd}:${g}`);
  out.push('buggy', 'horse', 'horse:bay', 'horse:chestnut', 'horse:palomino', 'horse:black', 'horse:paint', 'horse:3a2a20', 'horse:e8dcc8', 'plane');
  for (let g = 0; g <= 4; g++) out.push(`egg:0:${g}`);
  out.push('egg:1:4');
  for (const t of PROP_TYPES) for (let v = 0; v < 3; v++) out.push(`prop:${t}:${v}`);
  for (const bn of Object.keys(BUILDINGS)) out.push(`struct:building:${bn}`);
  out.push('struct:watertower');
  for (const l of LANDMARKS) out.push(`struct:landmark:${l}`);
  for (const cv of COVERS) for (const g of GANG_NAMES) out.push(`struct:cover:${cv}:${g}`);
  for (const g of GANG_NAMES) out.push(`struct:perch:${g}`, `struct:hoard:${g}`, `struct:clutch:${g}`);
  out.push('struct:hoard:rooster:final', 'struct:hitch', 'struct:camp');
  return out;
}
export { chamState as CHAM_STATE_FN };
