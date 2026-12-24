import { BALANCE, DT } from '../../config/balance.ts';
import { DEG, clamp01, hypot, normalize, set, vec, wrapAngle, yawOf } from '../../core/math.ts';
import type { Vec3 } from '../../core/math.ts';
import type { Fighter } from '../fighter.ts';
import { chestY, headY } from '../hit.ts';
import type { Sim } from '../sim.ts';
import type { SimEvent } from '../types.ts';
import type { Contact, Mind } from './mind.ts';

const B = BALANCE.bots;

/** A sound in the world: who made it, where, and how far it carries. */
export interface Noise { by: number; x: number; y: number; z: number; reach: number; tick: number; loud: boolean }

/** Turns events into sounds. The same events give the player their sounds, so nobody hears more than anybody else. */
export function noiseOf(sim: Sim, e: SimEvent): void {
  const H = B.hears;
  const add = (by: number, reach: number, at?: Vec3, loud = false): void => {
    const p = at ?? sim.fighters[by]?.pos;
    if (p) sim.noises.push({ by, x: p.x, y: p.y, z: p.z, reach, tick: sim.tick, loud });
  };
  switch (e.type) {
    case 'shot': add(e.fighter, H.shot, undefined, true); break;
    case 'explosion': add(e.source, H.explosion, e.point, true); break;
    // Steps ring on foil and are soft in grass.
    case 'step': add(e.fighter, H.step * e.loud * (e.surface === 'foil' ? 1.4 : e.surface === 'grass' ? 0.8 : 1)); break;
    case 'land': if (e.speed > 4) add(e.fighter, H.step * 0.9); break;
    case 'fold': add(e.fighter, H.fold, e.at); break;
    case 'pieceGone': if (e.why === 'broken' || e.why === 'fell') add(e.fighter, H.tear, e.at); break;
    case 'glide': if (e.open) add(e.fighter, H.glide); break;
    case 'open': add(e.fighter, H.open, e.at); break;
    case 'gust': add(e.fighter, H.gust, e.origin); break;
    default:
  }
}

const dir = vec();
/** Whether an eye can see a point. Vellum is see-through for everybody, smoke for nobody. */
export function sees(sim: Sim, from: Vec3, to: Vec3): boolean { return clear(sim, from, to) && !sim.fire.hides(from, to); }

const o = vec();
function clear(sim: Sim, from: Vec3, to: Vec3): boolean {
  set(o, from.x, from.y, from.z);
  for (let n = 0; n < 4; n++) {
    dir.x = to.x - o.x; dir.y = to.y - o.y; dir.z = to.z - o.z;
    const l = normalize(dir);
    if (l < 0.02) return true;
    const hit = sim.physics.castRay(o, dir, l - 0.01);
    if (!hit) return true;
    if (hit.surface !== 'vellum') return false;
    o.x = hit.point.x + dir.x * 0.25; o.y = hit.point.y + dir.y * 0.25; o.z = hit.point.z + dir.z * 0.25;
    if (l - hit.t <= 0.26) return true;
  }
  return false;
}

/** How quickly somebody is noticed, per second. 0 outside the view. */
export function noticing(d: number, off: number, speed: number, crouched: boolean, shooting: boolean): number {
  if (d > B.sight || off > B.viewDeg * DEG) return 0;
  const near = clamp01(1 - d / B.sight), centre = off < B.focusDeg * DEG ? 1 : 0.35;
  return (0.25 + 9 * near ** 3) * centre * (0.7 + Math.min(1, speed / 6) * 0.6) * (crouched ? 0.55 : 1) * (shooting ? 3 : 1);
}

export const contactOf = (m: Mind, id: number): Contact | undefined => m.contacts.find((c) => c.id === id);

export function meet(m: Mind, id: number, tick: number): Contact {
  let c = contactOf(m, id);
  if (!c) { c = { id, x: 0, y: 0, z: 0, vx: 0, vz: 0, visible: false, since: tick, seen: -9999, heard: -9999, notice: 0, engage: false, settled: -1 }; m.contacts.push(c); }
  return c;
}

/** The closest bodies of one look, nearest first. Kept between looks, for there are a thousand a second. */
const LOOKS = 7;
const close = Array.from({ length: LOOKS + 1 }, () => ({ o: null as Fighter | null, d: 0, off: 0 }));
const eye = vec(), chest = vec(), head = vec();
const seenNow = new Set<number>(), glimpsed = new Set<number>();

/** One look around and one moment of listening. `gap` is the time since the last. */
export function sense(sim: Sim, f: Fighter, m: Mind, gap: number): void {
  const { tick } = sim;
  set(eye, f.pos.x, f.pos.y + f.eye, f.pos.z);

  // Eyes: the few closest bodies in view, each checked against walls.
  let count = 0;
  for (const o of sim.fighters) {
    if (o === f || !o.here || (o.brain.kind === 'decoy' && o.brain.owner === f.id)) continue;
    const dx = o.pos.x - f.pos.x, dz = o.pos.z - f.pos.z, d = hypot(dx, dz, o.pos.y - f.pos.y);
    if (d > B.sight) continue;
    if (count === LOOKS && d >= close[LOOKS - 1]!.d) continue;
    // Into its place among the others; the last one drops out.
    const spare = close[count]!;
    let n = count;
    for (; n > 0 && close[n - 1]!.d > d; n--) close[n] = close[n - 1]!;
    close[n] = spare;
    spare.o = o; spare.d = d; spare.off = d < 1.5 ? 0 : Math.abs(wrapAngle(yawOf(dx, dz) - f.yaw));
    if (count < LOOKS) count++;
  }
  seenNow.clear(); glimpsed.clear();
  for (let n = 0; n < count; n++) {
    const look = close[n]!, o = look.o!, d = look.d, off = look.off;
    const rate = noticing(d, off, hypot(o.vel.x, o.vel.z), o.crouched, o.sinceShot < 0.4);
    if (rate === 0) continue;
    set(chest, o.pos.x, chestY(o), o.pos.z); set(head, o.pos.x, headY(o), o.pos.z);
    if (!sees(sim, eye, chest) && !sees(sim, eye, head)) continue;
    // A stranger is only a movement at the edge of the eye until enough looks have added up.
    if (!contactOf(m, o.id)) {
      const sum = (m.glimpses.get(o.id) ?? 0) + rate * gap;
      m.glimpses.set(o.id, sum); glimpsed.add(o.id);
      if (sum < 1) continue;
      meet(m, o.id, tick).notice = 1;
    }
    const c = meet(m, o.id, tick), was = c.visible;
    // Somebody known is found again at once.
    c.notice = Math.min(1, c.notice + rate * gap * (tick - Math.max(c.seen, c.heard) < 180 ? 2.5 : 1));
    if (c.notice < 1 && !was) continue;
    seenNow.add(o.id);
    if (!was) c.since = tick;
    c.visible = true; c.seen = tick;
    c.x = o.pos.x; c.y = o.pos.y; c.z = o.pos.z; c.vx = o.vel.x; c.vz = o.vel.z;
  }

  if (m.glimpses.size > 0) for (const [id, sum] of m.glimpses) {
    if (contactOf(m, id)) m.glimpses.delete(id);
    else if (!glimpsed.has(id)) { if (sum - gap * 0.35 <= 0) m.glimpses.delete(id); else m.glimpses.set(id, sum - gap * 0.35); }
  }

  // Ears: everything since the last listen, each only as far as it carries.
  for (const n of sim.noises) {
    if (n.tick <= m.noiseTick || n.by === f.id || n.by < 0) continue;
    const who = sim.fighters[n.by];
    if (!who || (who.brain.kind === 'decoy' && who.brain.owner === f.id)) continue;
    const d = hypot(n.x - f.pos.x, n.y - f.pos.y, n.z - f.pos.z);
    if (d > n.reach) continue;
    if (n.loud && !seenNow.has(n.by)) m.loud = { x: n.x + m.rng.signed() * d * 0.12, z: n.z + m.rng.signed() * d * 0.12, tick };
    const c = meet(m, n.by, tick);
    c.heard = tick;
    if (seenNow.has(n.by)) continue;
    // A sound gives a direction and a rough distance, no more.
    const blur = d * 0.12;
    c.x = n.x + m.rng.signed() * blur; c.y = n.y; c.z = n.z + m.rng.signed() * blur; c.vx = c.vz = 0;
    c.notice = Math.max(c.notice, 0.5);
  }
  m.noiseTick = tick;

  for (let i = m.contacts.length - 1; i >= 0; i--) {
    const c = m.contacts[i]!, o = sim.fighters[c.id]!;
    if (!seenNow.has(c.id)) { c.visible = false; c.notice = Math.max(0, c.notice - gap * 0.35); }
    // Whoever unfolded in plain sight is forgotten; the rest fade with time.
    const old = (tick - Math.max(c.seen, c.heard)) * DT;
    if (old > B.remembers || (!o.here && old < 1.5) || (!o.here && hypot(c.x - f.pos.x, c.z - f.pos.z) < 14)) m.contacts.splice(i, 1);
  }
}
