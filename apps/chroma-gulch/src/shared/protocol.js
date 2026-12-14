// Wire format. Snapshots are compact arrays; these pack/unpack pairs are the single
// definition of their layout, used by the simulation to write and the client to read.
import { EGG } from './constants.js';

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
export { r2, r3 };

/**
 * Everything a client may send is a flat bag of primitives with a string type: { t, ...fields }.
 * The check is made once, at the door, so that no handler further in can be handed an object
 * where it expects a number or a string - `String(x)` and `x | 0` both throw on an object that
 * has had its toString nulled out, and one such throw used to be enough to stop the server.
 */
export function plainMessage(m) {
  if (m === null || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return false;
  for (const k of Object.keys(m)) { const v = m[k]; if (v !== null && typeof v === 'object') return false; }
  return true;
}
/** A field that should be text: strings and numbers pass, anything else is `fallback`. */
export const text = (v, fallback = '') => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : fallback);

/** Public player flags. */
export const PF = {
  GROUND: 1, SNEAK: 2, SPRINT: 4, PAINTING: 8, DAZED: 16, SWIM: 32, BUSY: 64, SHIELD: 128,
  HIDDEN: 256, BRACE: 512, CAMERA: 1024, AIM: 2048, OFFLINE: 4096, HURT: 8192, SEATED: 16384,
  UNSEEN: 32768, // sent in place of a player this viewer cannot see: no position comes with it
};

export function packPlayer(p) {
  const b = p.body;
  return [
    p.id, r2(b.x), r2(b.y), r2(b.z), r3(b.yaw), r2(b.vx), r2(b.vz), p.flags,
    Math.round((p.shownHp / p.maxHp) * 100), p.paintInt, Math.round(p.paintCover * 100),
    p.mount ? p.mount.kind : 0, p.mount ? p.mount.id : 0, p.mount ? p.mount.seat : 0,
    Math.round(p.aimYaw * 100) / 100,
  ];
}
export function unpackPlayer(a, o = {}) {
  o.id = a[0]; o.x = a[1]; o.y = a[2]; o.z = a[3]; o.yaw = a[4]; o.vx = a[5]; o.vz = a[6]; o.flags = a[7];
  o.hp = a[8]; o.paint = a[9]; o.cover = a[10] / 100; o.mountKind = a[11]; o.mountId = a[12]; o.seat = a[13]; o.aim = a[14];
  return o;
}

export function packBody(b) {
  return [r3(b.x), r3(b.y), r3(b.z), r3(b.vx), r3(b.vy), r3(b.vz), r3(b.yaw), b.ground ? 1 : 0, r3(b.coy), r3(b.jbuf), b.jheld ? 1 : 0];
}
export function unpackBody(a, b) {
  b.x = a[0]; b.y = a[1]; b.z = a[2]; b.vx = a[3]; b.vy = a[4]; b.vz = a[5]; b.yaw = a[6];
  b.ground = !!a[7]; b.coy = a[8]; b.jbuf = a[9]; b.jheld = !!a[10];
  return b;
}

/** Vehicles: [id, kind, x,y,z, qx,qy,qz,qw, vx,vy,vz, a, b, flags, seat0..] - a/b are kind-specific. */
export function packVehicle(v) {
  const s = v.s;
  const out = [
    v.id, v.kind, r2(s.p[0]), r2(s.p[1]), r2(s.p[2]), r3(s.q[0]), r3(s.q[1]), r3(s.q[2]), r3(s.q[3]),
    r2(s.v[0]), r2(s.v[1]), r2(s.v[2]), r2(v.packA ? v.packA() : 0), r2(v.packB ? v.packB() : 0), v.flags | 0,
  ];
  for (const seat of v.seats) out.push(seat || 0);
  return out;
}
export function unpackVehicle(a, o = {}) {
  o.id = a[0]; o.kind = a[1];
  o.p = [a[2], a[3], a[4]]; o.q = [a[5], a[6], a[7], a[8]]; o.v = [a[9], a[10], a[11]];
  o.a = a[12]; o.b = a[13]; o.flags = a[14]; o.seats = a.slice(15);
  return o;
}

/** Eggs: [id, state, hp, kind, gang, a, b, c, d, e, f] - meaning of a..f depends on state. */
export function packEgg(e) {
  const out = [e.id, e.state, e.hp, e.kind, e.gang];
  switch (e.state) {
    case EGG.NEST: out.push(e.spot); break;
    case EGG.CARRIED: out.push(e.holder, e.holderBird ? 1 : 0); break;
    case EGG.CRATE: case EGG.HOARD: case EGG.CARGO: out.push(e.slot); break;
    case EGG.LOOSE: out.push(r2(e.x), r2(e.y), r2(e.z), r2(e.vx), r2(e.vy), r2(e.vz)); break;
    case EGG.SMASHED: out.push(r2(e.x), r2(e.y), r2(e.z)); break;
    default: break;
  }
  return out;
}
export function unpackEgg(a, o = {}) {
  o.id = a[0]; o.state = a[1]; o.hp = a[2]; o.kind = a[3]; o.gang = a[4];
  o.spot = o.slot = o.holder = -1; o.holderBird = false;
  switch (o.state) {
    case EGG.NEST: o.spot = a[5]; break;
    case EGG.CARRIED: o.holder = a[5]; o.holderBird = !!a[6]; break;
    case EGG.CRATE: case EGG.HOARD: case EGG.CARGO: o.slot = a[5]; break;
    case EGG.LOOSE: o.x = a[5]; o.y = a[6]; o.z = a[7]; o.vx = a[8]; o.vy = a[9]; o.vz = a[10]; break;
    case EGG.SMASHED: o.x = a[5]; o.y = a[6]; o.z = a[7]; break;
    default: break;
  }
  return o;
}

/** Birds: [id, kind, x, y, z, yaw, head, state, alert, hp, flags, carry] */
export const BIRD_KINDS = ['sentry', 'patrol', 'sitter', 'pecker', 'runner', 'spitter', 'megaGull', 'miniEmu', 'vultureEye', 'boss', 'turncoat'];
export function packBird(b) {
  return [b.id, b.kindIdx, r2(b.x), r2(b.y), r2(b.z), r3(b.yaw), r3(b.head), b.state, Math.round(b.alert * 100), Math.round((b.hp / b.maxHp) * 100), b.flags | 0, b.carry || 0, r2(b.sight)];
}
export function unpackBird(a, o = {}) {
  o.id = a[0]; o.kind = BIRD_KINDS[a[1]]; o.x = a[2]; o.y = a[3]; o.z = a[4]; o.yaw = a[5]; o.head = a[6];
  o.state = a[7]; o.alert = a[8] / 100; o.hp = a[9]; o.flags = a[10]; o.carry = a[11]; o.sight = a[12];
  return o;
}
export const BF = { STUNNED: 1, MARKED: 2, FLYING: 4, ATTACKING: 8, SLEEP: 16, CURIOUS: 32, ALARM: 64, PLAYER: 128 };
