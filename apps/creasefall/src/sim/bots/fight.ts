import { BALANCE, DT, STOCKS, TEMPERS, WEAPONS } from '../../config/balance.ts';
import type { WeaponId } from '../../config/balance.ts';
import { DEG, TAU, clamp, clamp01, hypot, lerp, wrapAngle, yawOf } from '../../core/math.ts';
import type { Vec3 } from '../../core/math.ts';
import type { Fighter, WeaponState } from '../fighter.ts';
import { refoldTarget } from '../folding.ts';
import { PANEL, SLOPE } from '../pieceShapes.ts';
import type { Sim } from '../sim.ts';
import { Button } from '../types.ts';
import type { InputCommand } from '../types.ts';
import { scopeBlend } from '../weapons.ts';
import type { Contact, Mind } from './mind.ts';
import { Nav } from './nav.ts';
import type { Point } from './nav.ts';
import { sees } from './senses.ts';
import { look, push, walk } from './steer.ts';

const B = BALANCE.bots, C = BALANCE.camera;

/** Where each weapon is at home, in metres: from, best, to. */
const HOME: Readonly<Record<WeaponId, readonly [number, number, number]>> = {
  punch: [0, 5, 13], stapler: [2, 9, 26], band: [8, 28, 85], wax: [9, 20, 45], compass: [24, 60, 170],
};
const WORTH: Readonly<Record<WeaponId, number>> = { band: 5, stapler: 4.4, punch: 4, compass: 3.8, wax: 2.8 };

/** What a weapon is worth to a bot that has to choose. */
export const worth = (w: { id: WeaponId; rarity: number }): number => WORTH[w.id] + w.rarity * 0.8;

export const rounds = (f: Fighter, w: WeaponState): number => w.mag + f.refills[w.id];
export const armed = (f: Fighter): boolean => f.slots.some((s) => s !== null && rounds(f, s) > 0);

function suits(id: WeaponId, d: number): number {
  const [from, best, to] = HOME[id];
  if (d > to * 1.25) return 0.02;
  return d < best ? lerp(0.45, 1, clamp01((d - from * 0.3) / (best - from * 0.3 || 1))) : lerp(1, 0.2, clamp01((d - best) / (to - best)));
}

function chooseWeapon(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, d: number, foe: Contact): void {
  let best = -1, bestS = 0, now = 0;
  f.slots.forEach((w, i) => {
    if (!w || rounds(f, w) <= 0) return;
    let s = suits(w.id, d) * (WORTH[w.id] + w.rarity * 0.4);
    // Close up, a loaded weapon beats a better empty one.
    if (w.mag <= 0) s *= d < 16 ? 0.3 : 0.75;
    // Wax is for paper and dry grass, not for one's own feet.
    if (w.id === 'wax') s *= d < 8 ? 0.1 : m.burnUntil > sim.tick ? 9 : fireFavours(sim, f, foe) ? 1.9 : 0.8;
    if (i === f.active) now = s;
    if (s > bestS) { bestS = s; best = i; }
  });
  if (best >= 0 && best !== f.active && (bestS > now * 1.3 || now === 0) && f.equipLeft <= 0 && m.rng.next() < 0.3 + m.skill.judgement) cmd.slot = best;
}

/** Whether somebody stands behind card or in dry grass, so that fire would do the work. */
function waxHelps(sim: Sim, c: Contact): boolean {
  for (const p of sim.folds.near(c.x, c.z, 4)) if (p.litAt < 0 && p.wet < 0.4 && STOCKS[p.stock].burns && Math.abs(p.y - c.y) < 4) return true;
  return sim.fire.fuelAt(c.x, c.z);
}

/** Whether a fire lit over there would do more harm to them than to the one who lights it. */
function fireFavours(sim: Sim, f: Fighter, c: Contact): boolean {
  if (!waxHelps(sim, c)) return false;
  const dx = c.x - f.pos.x, dz = c.z - f.pos.z, l = hypot(dx, dz) || 1, along = (sim.wind.x * dx + sim.wind.z * dz) / l;
  return along > -1 || l > 26 || !sim.fire.fuelAt(f.pos.x, f.pos.z);
}

/** Somebody sits behind card or in straw where bullets do not reach: smoke them out. */
function burnThem(sim: Sim, f: Fighter, m: Mind, c: Contact, d: number): void {
  if (m.burnUntil > sim.tick || d < 10 || d > 44 || m.rng.next() > B.smokesOut * m.skill.judgement) return;
  if (!f.slots.some((w) => w?.id === 'wax' && rounds(f, w) > 0) || !fireFavours(sim, f, c)) return;
  // Not through one's own wall.
  const eye = { x: f.pos.x, y: f.pos.y + f.eye, z: f.pos.z }, dir = normalized(c.x - eye.x, c.y + 0.6 - eye.y, c.z - eye.z), hit = sim.physics.castRay(eye, dir, d);
  if (hit && hit.t < Math.min(8, d * 0.6)) return;
  m.burnUntil = sim.tick + 3.2 / DT;
}
const normalized = (x: number, y: number, z: number): Vec3 => { const l = hypot(x, y, z) || 1; return { x: x / l, y: y / l, z: z / l }; };

/** How much is going wrong, 0-1. */
export function stress(sim: Sim, f: Fighter, m: Mind): number {
  const hurt = f.sinceHurt < 1.2 ? 0.45 : 0, weak = clamp01(1 - (f.health + f.laminate) / 110) * 0.4;
  const crowd = m.contacts.filter((c) => c.visible || sim.tick - c.heard < 60).length > 1 ? 0.2 : 0;
  return Math.min(1, hurt + weak + crowd + (f.alight > 0 ? 0.3 : 0) + (1 - m.nerve) * 0.35);
}

/** Aim error in radians for this moment, before chance: grows with distance, speed and stress, shrinks while tracking. */
export function aimError(m: Mind, d: number, across: number, ownSpeed: number, strain: number, track: number): number {
  return m.skill.error * DEG * (1 - B.distanceGain + (B.distanceGain * d) / 30) * (1 + B.speedGain * (across + ownSpeed * 0.35)) * (1 + B.stressGain * strain)
    * lerp(1, B.settled, clamp01(track / B.settle));
}

/** One tick of a fight with somebody in sight or just out of it. */
export function fight(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, c: Contact): void {
  const { tick } = sim, p = f.pos, age = (tick - c.seen) * DT, T = TEMPERS[m.temper];
  // Where they are, or where they would be by now.
  const guess = Math.min(age, 0.5), tx = c.x + c.vx * guess, tz = c.z + c.vz * guess;
  const dx = tx - p.x, dz = tz - p.z, flat = hypot(dx, dz), d = hypot(flat, c.y - p.y);
  const w = f.weapon;
  if (tick % 15 === f.id % 15) chooseWeapon(sim, f, cmd, m, d, c);

  if (tick < m.rampUntil && climbTowards(f, cmd, m, dx, dz, flat)) return;
  aim(sim, f, cmd, m, c, tx, tz, d);
  if (!c.visible && age < 6 && tick % 10 === f.id % 10) burnThem(sim, f, m, c, d);
  if (tick < m.burnUntil && !c.visible) return;

  // ---- feet
  const strain = stress(sim, f, m), ux = dx / (flat || 1), uz = dz / (flat || 1);
  if (tick >= m.sideNext) { m.side = m.rng.next() < 0.5 ? -1 : 1; m.sideNext = tick + m.rng.range(0.45, 1.6) / DT; }
  const reloading = f.reloadLeft > 0.4, weak = f.health + f.laminate < T.quits;
  if ((reloading || weak || !c.visible) && hide(sim, f, cmd, m, c)) return;

  if (!c.visible && age > 0.7) {
    // Out of sight. The bold go and look, some of them from the side.
    if (m.flank && tick < m.flank.until) { if (walk(sim, f, cmd, m, m.flank.x, m.flank.z, flat < 18) < 2) m.flank = null; }
    else if (T.bold > m.rng.next() * 0.2 + 0.3) walk(sim, f, cmd, m, c.x, c.z, flat < 18, c.y > Nav.of(sim.level).floor(c.x, c.z) + 1.8 ? c.y : undefined);
    return;
  }
  const ideal = w ? HOME[w.id][1] * (m.temper === 'hunter' ? 0.8 : 1.1) : 30;
  const close = clamp((flat - ideal) / Math.max(6, ideal * 0.6), -1, 1);
  let mx = ux * close + uz * m.side * 0.9, mz = uz * close - ux * m.side * 0.9;
  // Not into ink, not into fire, not off the edge of something high.
  const nav = Nav.of(sim.level), l = hypot(mx, mz) || 1, ax = p.x + (mx / l) * 1.6, az = p.z + (mz / l) * 1.6;
  if (nav.solid(ax, az) || (!nav.onDeck(ax, az) && nav.floor(ax, az) < sim.ink.at(ax, az) + 0.1) || p.y - nav.floor(ax, az) > 5 || sim.fire.burnsAt(ax, az)) { m.side = -m.side; m.sideNext = tick + 40; mx = -mx; mz = -mz; }
  // Through a scope people stand still, as long as nobody makes them move.
  const poised = w !== null && w !== undefined && WEAPONS[w.id].scoped && c.visible && d > B.scopeFrom && f.sinceHurt > 1.2;
  if (poised) { if (Math.abs(close) > 0.6 && m.track < B.scopeWait * 0.6) push(f, cmd, mx, mz, 0.4); } else push(f, cmd, mx, mz);
  if (c.visible && f.grounded && d < 24 && tick >= m.hop) { m.hop = tick + m.rng.range(0.9, 4) / DT * (m.temper === 'hunter' ? 0.6 : 1); if (m.rng.next() < 0.6 + strain * 0.4) cmd.buttons |= Button.Jump; }
  else if (d > 30 && m.id2 > 0.2 && strain < 0.3) cmd.buttons |= Button.Crouch;

  gadgets(sim, f, cmd, m, c, d, weak);
  // They stand higher, or a builder wants to: fold a way up while there is paper for it.
  if (tick >= m.rampNext && c.visible && f.grounded && flat > 9 && flat < 34 && m.nerve > 0.45) {
    m.rampNext = tick + m.rng.range(3, 6) / DT;
    const higher = c.y - p.y > 2 ? 1 : m.temper === 'builder' ? 0.35 : 0;
    if (f.sheets[f.stock]! >= BALANCE.fold.cost * 6 && m.rng.next() < higher * T.ramps * (0.5 + m.skill.judgement * 0.5)) m.rampUntil = tick + m.rng.range(1, 1.9) / DT;
  }
  foldCover(sim, f, cmd, m, c, d, T.folds);
}

/** Runs at them with the fold button held down, one slope after the other. */
function climbTowards(f: Fighter, cmd: InputCommand, m: Mind, dx: number, dz: number, flat: number): boolean {
  if (flat < 7 || f.sheets[f.stock]! < BALANCE.fold.cost || f.sinceHurt < 0.2) { m.rampUntil = 0; cmd.piece = -2; return false; }
  look(f, cmd, m, yawOf(dx, dz), 0.12, 1.2);
  cmd.moveY = 1;
  cmd.piece = SLOPE;
  cmd.buttons |= Button.Place | Button.Sprint;
  return true;
}

function aim(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, c: Contact, tx: number, tz: number, d: number): void {
  const { tick } = sim, w = f.weapon, spec = w ? WEAPONS[w.id] : null, foe = sim.fighters[c.id]!;
  const dx = tx - f.pos.x, dz = tz - f.pos.z, flat = hypot(dx, dz) || 1;
  const across = Math.abs(c.vx * dz - c.vz * dx) / flat, strain = stress(sim, f, m);
  m.track = c.visible ? m.track + DT : Math.max(0, m.track - DT * 2);
  // The hand drifts, and is corrected a few times a second.
  if (tick >= m.err.next) {
    const e = aimError(m, d, across, hypot(f.vel.x, f.vel.z), strain, m.track) * (spec?.scoped ? lerp(1, B.scope, f.ads) : 1), a = m.rng.range(0, TAU), r = Math.sqrt(m.rng.next()) * e;
    m.err.toYaw = Math.cos(a) * r; m.err.toPitch = Math.sin(a) * r * 0.7;
    m.err.next = tick + m.rng.range(0.16, 0.5) / DT;
  }
  m.err.yaw += (m.err.toYaw - m.err.yaw) * 0.16; m.err.pitch += (m.err.toPitch - m.err.pitch) * 0.16;

  // Shots that fly need a lead.
  let lead = 0, drop = 0;
  if (spec?.projectile) { const t = d / spec.projectile.speed; lead = t * m.skill.judgement; drop = 0.5 * spec.projectile.gravity * t * t - 0.7; }
  const px = dx + c.vx * lead, pz = dz + c.vz * lead, dist = hypot(px, pz) || 1;
  // Over the shoulder the view stands to one side; through a scope it is the eye itself.
  const beside = spec?.scoped ? 1 - scopeBlend(f.ads) : 1, side = lerp(C.hipSide, C.adsSide, f.ads) * f.shoulderT * beside, up = lerp(C.hipUp, C.adsUp, f.ads) * beside;
  const eye = f.pos.y + f.eye, high = c.y + (foe.alive ? foe.height : 1.7) * (tick < m.burnUntil ? 0.15 : m.skill.judgement > 0.75 && d < 40 ? 0.72 : 0.6) + drop;
  const wantYaw = yawOf(px, pz) + Math.asin(clamp(side / Math.max(dist, 1.2), -0.5, 0.5)) + m.err.yaw, wantPitch = Math.atan2(high - eye - up, dist) + m.err.pitch;
  // Finding somebody is quick; staying on them is limited by the hand.
  const off = look(f, cmd, m, wantYaw, wantPitch, Math.abs(wrapAngle(wantYaw - f.yaw)) > 0.6 ? 1.3 : 1);
  if (!w || !spec) return;

  const burns = tick < m.burnUntil && w.id === 'wax', sure = burns || (c.visible && (tick - c.since) * DT >= m.skill.reaction);
  if (w.mag <= 0 || (w.mag < spec.magazine * 0.35 && !c.visible && m.skill.judgement > 0.5)) { cmd.buttons |= Button.Reload; }
  if (d > 13 || spec.scoped) cmd.buttons |= sure || spec.scoped ? Button.Aim : 0;
  if (!sure || d > HOME[w.id][2] * 1.3 || f.reloadLeft > 0) return;
  m.pause -= DT;
  const size = Math.atan2(0.45, d), loose = size + (w.id === 'punch' ? 3 : spec.scoped ? 0.2 : 1.6 + strain * 2) * DEG;
  if (m.pause > 0 || off > loose || (spec.scoped && (f.ads < 0.97 || (d > B.scopeFrom && m.track < B.scopeWait && f.sinceHurt > 1.2))) || (w.id === 'wax' && d < 7)) return;
  cmd.buttons |= Button.Fire;
  if (burns) { m.burnUntil = 0; m.pause = 0.8; return; }
  if (f.sinceShot < DT * 1.5 && --m.burst <= 0) {
    // Short bursts far off, long ones close up. Under stress people hold the trigger.
    m.burst = Math.round(m.rng.range(3, 7) * (d < 16 ? 2 : 1) * (1 + strain));
    m.pause = m.rng.range(0.14, 0.45) * (d < 12 ? 0.8 : 1) * (1.5 - m.skill.judgement * 0.7);
  }
}

/** Gets behind something. Returns whether there was anything to get behind. */
export function hide(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, c: Contact): boolean {
  const { tick } = sim, p = f.pos;
  if (tick - m.coverTick > 80 && sim.mayPlan('cover')) {
    m.coverTick = tick;
    m.cover = m.rng.next() < 0.25 + m.skill.judgement * 0.8 ? findCover(sim, f, m, c) : null;
  }
  if (!m.cover) return false;
  if (hypot(m.cover.x - p.x, m.cover.z - p.z) < 0.7) { if (f.sinceHurt > 1) cmd.buttons |= Button.Crouch; return true; }
  walk(sim, f, cmd, m, m.cover.x, m.cover.z, true);
  if (f.reloadLeft <= 0 && Math.abs(cmd.moveY) > 0.8 && !c.visible) cmd.buttons |= Button.Sprint;
  return true;
}

function findCover(sim: Sim, f: Fighter, m: Mind, c: Contact): Point | null {
  const nav = Nav.of(sim.level), eye = { x: c.x, y: c.y + 1.5, z: c.z }, turn = m.rng.range(0, TAU);
  let best: Point | null = null, bestS = Infinity, looks = 0;
  for (let n = 0; n < 22 && looks < 9; n++) {
    const a = turn + n * 2.39996, r = 2 + n * 0.55, x = f.pos.x + Math.cos(a) * r, z = f.pos.z + Math.sin(a) * r;
    if (nav.solid(x, z) || nav.floor(x, z) < sim.ink.at(x, z) + 0.2) continue;
    const near = hypot(x - c.x, z - c.z);
    if (near < 5) continue;
    looks++;
    if (sees(sim, eye, { x, y: nav.floor(x, z) + 1.2, z })) continue;
    const s = r + (near < 12 ? 6 : 0);
    if (s < bestS) { bestS = s; best = { x, z }; }
  }
  return best;
}

function gadgets(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, c: Contact, d: number, weak: boolean): void {
  if (sim.tick % 12 !== f.id % 12 || f.gadgets.length === 0 || f.gadgetWait > 0) return;
  const has = (id: string): number => f.gadgets.findIndex((g) => g.id === id && g.charge >= 1);
  const edge = nearDanger(sim, c), fan = has('fan'), copy = has('decoy');
  let want = -1;
  // The fan: off a ledge, into ink or flames, or just out of arm's reach.
  if (fan >= 0 && d < 7 && c.visible && m.rng.next() < (edge ? 0.7 : 0.25) * m.skill.judgement) want = fan;
  // Flames between the two of them: send them over.
  if (want < 0 && fan >= 0 && d > 6 && d < 26 && c.visible && flamesAhead(sim, f, c) && m.rng.next() < 0.6 * m.skill.judgement) want = fan;
  if (want < 0 && copy >= 0 && weak && m.rng.next() < 0.5 * m.skill.judgement) want = copy;
  if (want >= 0) useGadget(f, cmd, want);
}

/** Swaps to a gadget if it has to, and uses it. */
export function useGadget(f: Fighter, cmd: InputCommand, want: number): void {
  if (want === f.gadget) cmd.buttons |= Button.Gadget;
  else if (!(f.prevButtons & Button.GadgetNext)) cmd.buttons |= Button.GadgetNext;
}

function flamesAhead(sim: Sim, f: Fighter, c: Contact): boolean {
  if (sim.fire.burning.length === 0) return false;
  const l = hypot(c.x - f.pos.x, c.z - f.pos.z) || 1, ux = (c.x - f.pos.x) / l, uz = (c.z - f.pos.z) / l;
  for (const r of [4, 6, 8]) if (sim.fire.burnsAt(f.pos.x + ux * r, f.pos.z + uz * r)) return true;
  return false;
}

function nearDanger(sim: Sim, c: Contact): boolean {
  for (let n = 0; n < 6; n++) {
    const a = (n / 6) * TAU, x = c.x + Math.cos(a) * 4, z = c.z + Math.sin(a) * 4;
    if (sim.level.heightAt(x, z) < sim.ink.at(x, z) || c.y - sim.level.heightAt(x, z) > 7 || sim.fire.burnsAt(x, z)) return true;
  }
  return false;
}

/** Hit in the open, a sheet goes up between you. */
function foldCover(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, c: Contact, d: number, chance: number): void {
  if (f.folding >= 0) {
    if (f.sinceFold > 0.12) cmd.piece = -2; else cmd.buttons |= Button.Place;
    return;
  }
  // Behind a wall of its own it cuts itself a window.
  if (!c.visible && f.sinceFold > 1.2 && f.sinceFold < 1.2 + DT * 2 && m.skill.judgement > 0.5) {
    const t = refoldTarget(sim, f);
    if (t && t.cut > 0 && t.piece.owner === f.id && f.reloadLeft <= 0) cmd.buttons |= Button.Refold;
  }
  if (f.inInk || sim.tick < m.foldAt || f.sinceHurt > 0.35 || d < 5 || !f.grounded) return;
  m.foldAt = sim.tick + m.rng.range(1.2, 3.5) / DT;
  if (m.rng.next() > chance) return;
  const stock = ([1, 0, 2] as const).find((s) => f.sheets[s] >= BALANCE.fold.cost);
  if (stock === undefined) return;
  if (stock !== f.stock && f.sheets[f.stock]! < BALANCE.fold.cost) { cmd.buttons |= Button.Stock; m.foldAt = sim.tick + 2; return; }
  cmd.piece = PANEL;
  cmd.buttons |= Button.Place;
  m.coverTick = sim.tick; m.cover = { x: f.pos.x, z: f.pos.z };
}
