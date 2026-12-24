import { BALANCE, DT, TEMPERS, WEAPONS } from '../../config/balance.ts';
import { DEG, TAU, clamp01, hypot, lerp, wrapAngle, yawOf } from '../../core/math.ts';
import type { Fighter } from '../fighter.ts';
import { BURNING } from '../fire.ts';
import type { Flood } from '../flood.ts';
import type { Item } from '../loot.ts';
import { canPaste, canSleeve } from '../mend.ts';
import type { Sim } from '../sim.ts';
import { armed, worth } from './fight.ts';
import type { Contact, Mind } from './mind.ts';
import { Nav } from './nav.ts';
import type { Point } from './nav.ts';
import { sees } from './senses.ts';
import { setGoalPath } from './steer.ts';

const B = BALANCE.bots;
/** A pace a bot can keep up over open ground, detours included. */
const PACE = 5.2;

export const later = (sim: Sim, seconds: number): number => sim.tick + Math.round(seconds / DT);

/** Settles what a bot is trying to do. Everything it knows is in its contacts and what lies in plain view. */
export function decide(sim: Sim, f: Fighter, m: Mind): void {
  const { tick } = sim, T = TEMPERS[m.temper];
  const foe = pickFoe(sim, f, m), was = m.target;
  m.target = foe ? foe.id : -1;
  if (m.target !== was) { m.track = 0; m.burst = 0; m.flank = null; m.coverTick = -999; m.rampUntil = m.burnUntil = 0; }
  if (m.panic) return;

  // Dry land comes before everything that is not already shooting.
  const flood = sim.mode.flood ?? null, late = flood ? needsToLeave(sim, f, m, flood) : 0;
  const inside = f.inInk || sim.ink.at(f.pos.x, f.pos.z) > f.pos.y - 0.1;
  if (flood && (late > 0 || inside) && !(foe?.visible && late < 2 && !inside)) {
    if (m.goal.kind !== 'go' || m.goal.why !== 'dry' || tick > m.until || arrived(f, m.goal)) {
      const to = m.refuge && !inside && m.refuge.phase === flood.phase ? m.refuge : dryLand(sim, f, m, flood);
      go(m, 'dry', to.x, to.z, later(sim, Math.max(14, hypot(to.x - f.pos.x, to.z - f.pos.z) / 3)));
    }
    return;
  }
  if (m.goal.kind === 'go' && m.goal.why === 'dry' && !arrived(f, m.goal) && tick < m.until) return;

  // Flames are moving this way.
  if (m.goal.kind === 'go' && m.goal.why === 'heat' && !arrived(f, m.goal) && tick < m.until) return;
  if (heatAt(sim, f.pos.x, f.pos.z, f.pos.y) > B.heat) {
    const to = outOfTheFire(sim, f, m);
    if (to) { go(m, 'heat', to.x, to.z, later(sim, 3.5)); return; }
  }

  if (foe && armed(f)) {
    const strength = f.health + f.laminate, d = hypot(foe.x - f.pos.x, foe.z - f.pos.z), seen = (tick - foe.seen) * DT;
    const provoked = f.sinceHurt < 3, quits = strength < T.quits && m.rng.next() < m.skill.judgement * 0.2;
    const away = m.goal.kind === 'go' && m.goal.why === 'away';
    // Nobody turns their back on somebody who is shooting unless there is something close by to get behind.
    if (tick >= m.fleeUntil && quits && d > 9 && !away && flee(sim, f, m, foe, provoked)) return;
    if (tick < m.fleeUntil) {
      // Still in plain view and still being hit: cornered, so turn round.
      if (!(away && foe.visible && f.sinceHurt < 0.5 && tick - m.fled > B.cornered / DT)) return;
      m.fleeUntil = 0;
    }
    if (foe.visible && tick > foe.settled) settle(sim, f, m, foe, d);
    const keen = provoked || (foe.visible && foe.engage);
    if (keen || (m.goal.kind === 'fight' && seen < 2 + T.bold * 5)) {
      if (m.goal.kind !== 'fight') { m.goal = { kind: 'fight' }; setGoalPath(m); }
      // Lost them: the better ones do not walk back into the same doorway.
      if (!foe.visible && seen > 0.7 && !m.flank && m.rng.next() < T.flanks * m.skill.judgement * 0.3) m.flank = flankOf(sim, f, m, foe);
      return;
    }
    // Seen, and better left alone: out of their sight before they look round.
    if (foe.visible && !foe.engage && T.bold < 0.3 && d < 70 && !away && flee(sim, f, m, foe, d < 25)) return;
    // Heard but not seen: the bold go and look.
    if (!foe.visible && T.bold > 0.8 && m.goal.kind !== 'go' && m.rng.next() < 0.06) { go(m, 'noise', foe.x, foe.z, later(sim, 9)); return; }
  } else if (foe?.visible && !armed(f) && tick >= m.fleeUntil && hypot(foe.x - f.pos.x, foe.z - f.pos.z) < 40) {
    // Nothing in hand: a weapon close by first, otherwise away.
    if (!(m.goal.kind === 'loot') && !findLoot(sim, f, m, 16, true)) flee(sim, f, m, foe);
    return;
  }
  if (m.goal.kind === 'fight') { m.goal = { kind: 'none' }; m.until = 0; }
  if (tick < m.fleeUntil) return;

  const calm = !foe || (tick - Math.max(foe.seen, foe.heard)) * DT > 2.5;
  if (calm && f.sinceHurt > 2.2 && ((canSleeve(f) && f.laminate < 60) || (canPaste(f) && f.health < 75))) {
    if (m.goal.kind !== 'mend') {
      // Builders do this behind walls of their own, and so does anybody who knows that somebody is about.
      const about = m.contacts.length > 0 ? 0.6 : 0.2;
      if (f.grounded && f.sheets[f.stock]! >= BALANCE.fold.cost * 4 && m.rng.next() < T.folds * about) m.spinUntil = later(sim, (TAU + 0.6) / m.skill.turn);
    }
    m.goal = { kind: 'mend' }; m.until = later(sim, 5); return;
  }
  if (m.goal.kind === 'mend' && (tick < m.until && f.mending)) return;
  if (m.goal.kind === 'watch' && tick < m.until) { if (tick % 30 < B.think) findLoot(sim, f, m, 9, false); return; }
  if (tick < m.until && m.goal.kind !== 'none' && m.goal.kind !== 'mend' && !arrived(f, m.goal)) {
    // Something better may turn up on the way.
    if (m.goal.kind === 'go' && tick % 30 < B.think) findLoot(sim, f, m, 14 * T.greed, false);
    return;
  }
  if (m.goal.kind === 'go' && m.spot >= 0) { m.been.add(m.spot); m.spot = -1; }
  if (m.goal.kind === 'loot' && tick >= m.until) m.skip.set(goalKey(m.goal), later(sim, 60));
  if (findLoot(sim, f, m, armed(f) ? 26 * T.greed : 60, false)) return;
  roam(sim, f, m, flood);
}

/** Whether to pick this fight at all. Made once per meeting, not again every moment, or everybody would always say yes. */
function settle(sim: Sim, f: Fighter, m: Mind, c: Contact, d: number): void {
  const T = TEMPERS[m.temper], reach = f.weapon && WEAPONS[f.weapon.id].scoped ? B.scopeReach : 1, near = Math.exp(-d / ((18 + 70 * T.bold) * reach)), fit = 0.55 + 0.45 * Math.min(1, (f.health + f.laminate) / 150);
  const busy = sim.fighters[c.id]!.sinceShot < 1 && f.sinceHurt > 3 ? 0.15 : 0;
  // Fresh out of the sky there are better things to do than to trade shots across a field.
  const early = (sim.tick - m.landed) * DT < B.unpack && d > 14 ? 0.4 : 1;
  // The fewer are left for how high the ink stands, the more there is to lose. Both are on everybody's screen.
  const wary = lerp(B.wary, 1, clamp01(sim.mode.crowd?.(sim) ?? 1) ** 2);
  // Looking down somebody's sights at this distance leaves little choice.
  const o = sim.fighters[c.id]!, aimed = d < B.aimedFrom && armed(o) && Math.abs(wrapAngle(yawOf(f.pos.x - o.pos.x, f.pos.z - o.pos.z) - o.yaw)) < 6 * DEG ? B.aimed * m.skill.judgement : 0;
  c.engage = m.rng.next() < near * B.appetite * early * wary * fit + (d < 9 ? 0.5 * wary : 0) + busy * T.bold * wary + aimed * lerp(0.5, 1, wary);
  c.settled = later(sim, m.rng.range(5, 9));
}

/** How much the flames around threaten a place, 0 for not at all. Those upwind count for more. */
export function heatAt(sim: Sim, x: number, z: number, y: number): number {
  const { fire, wind } = sim;
  let sum = 0;
  if (fire.burning.length > 0) {
    // Fire cannot follow onto bare ground.
    const fuel = fire.fuelAt(x, z) ? 1 : 0.35;
    fire.each(x, z, 9, (i, d) => {
      if (fire.state[i] !== BURNING || Math.abs(fire.ground[i]! - y) > 5) return;
      const l = Math.max(d, 1), along = (wind.x * (x - fire.xOf(i)) + wind.z * (z - fire.zOf(i))) / l;
      sum += (fuel * Math.exp(Math.min(2, along * 0.2))) / (l * 1.6);
    });
  }
  for (const p of fire.pieces) if (Math.abs(p.y - y) < 4) { const d = hypot(p.x - x, p.z - z); if (d < 5) sum += 0.9 / Math.max(1, d - 1); }
  return sum;
}

function outOfTheFire(sim: Sim, f: Fighter, m: Mind): Point | null {
  const nav = Nav.of(sim.level), p = f.pos;
  let best: Point | null = null, bestS = heatAt(sim, p.x, p.z, p.y);
  for (let n = 0; n < 10; n++) {
    const a = (n / 10) * TAU + m.rng.signed() * 0.3, r = m.rng.range(7, 15), x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
    if (nav.solid(x, z) || nav.floor(x, z) < sim.ink.at(x, z) + 0.2 || !nav.clear(sim.ink, p.x, p.z, x, z, sim.fire)) continue;
    const s = heatAt(sim, x, z, nav.floor(x, z)) + (sim.fire.fuelAt(x, z) ? 0.25 : 0);
    if (s < bestS) { bestS = s; best = { x, z }; }
  }
  return best;
}

const arrived = (f: Fighter, g: Mind['goal']): boolean => g.kind === 'go' && hypot(g.x - f.pos.x, g.z - f.pos.z) < 2.5 && (g.y === undefined || Math.abs(g.y - f.pos.y) < 1.6);
export const goalKey = (g: { item: number; envelope: number }): number => (g.envelope >= 0 ? -1 - g.envelope : g.item);

function go(m: Mind, why: Extract<Mind['goal'], { kind: 'go' }>['why'], x: number, z: number, until: number, y?: number): void {
  m.goal = y === undefined ? { kind: 'go', why, x, z } : { kind: 'go', why, x, z, y };
  m.spot = -1;
  m.until = until;
  setGoalPath(m);
}

/** Whom to worry about: in sight before heard, near before far, and whoever did the hurting. */
function pickFoe(sim: Sim, f: Fighter, m: Mind): Contact | null {
  let best: Contact | null = null, bestS = 0;
  for (const c of m.contacts) {
    const d = hypot(c.x - f.pos.x, c.y - f.pos.y, c.z - f.pos.z), age = (sim.tick - Math.max(c.seen, c.heard)) * DT;
    const s = (c.visible ? 3 : c.seen > 0 ? 1.4 : 0.8) * (1 / (1 + d / 25)) * Math.exp(-age / 4) * (c.id === m.target ? 1.35 : 1);
    if (s > bestS) { best = c; bestS = s; }
  }
  return bestS > 0.04 ? best : null;
}

/** How urgent leaving is: 0 stay, 1 time to walk, 2 run. */
function needsToLeave(sim: Sim, f: Fighter, m: Mind, flood: Flood): number {
  const next = flood.next, p = f.pos, ground = Math.min(p.y, sim.level.heightAt(p.x, p.z) + 3.4);
  if (!next) {
    // The last hill is sinking: the only way is up to its middle.
    return hypot(p.x - flood.hill.x, p.z - flood.hill.z) > flood.hill.flat * 0.6 ? 1 : 0;
  }
  if (flood.nextAt(p.x, p.z) < ground - 0.4 && !cutOff(sim, m, flood, p.x, p.z)) return 0;
  // The map shows the line that is coming, so where to go and how far that is are no secret.
  if (!m.refuge || m.refuge.phase !== flood.phase || sim.tick - m.refuge.tick > 360) m.refuge = { ...dryLand(sim, f, m, flood), phase: flood.phase, tick: sim.tick };
  const rise = BALANCE.flood.phases[flood.phase]!.rise, time = flood.stage === 'calm' ? flood.left + rise * 0.3 : flood.left - rise * 0.7;
  const slack = time - effort(sim, p.x, p.z, m.refuge.x, m.refuge.z) / PACE;
  // The careless notice late. Nobody notices so late that there is no way out.
  const margin = 12 + (4 + 30 * m.skill.judgement) * TEMPERS[m.temper].early;
  return slack < 10 ? 2 : slack < margin ? 1 : 0;
}

/** The land that is left after each phase, worked out once for everybody: it is what the map shows. */
const charts = new WeakMap<Flood, { phase: number; lands: Int16Array; home: number }>();
function chart(sim: Sim, flood: Flood): { phase: number; lands: Int16Array; home: number } {
  let c = charts.get(flood);
  if (c?.phase !== flood.phase) {
    const nav = Nav.of(sim.level), lands = nav.lands((x, z) => flood.after(flood.phase, x, z));
    charts.set(flood, (c = { phase: flood.phase, lands, home: nav.land(lands, flood.hill.x, flood.hill.z) }));
  }
  return c;
}

/** Whether the bridges between a place and the last hill go under with the coming rise. The careless find out when they stand there. */
function cutOff(sim: Sim, m: Mind, flood: Flood, x: number, z: number): boolean {
  if (flood.phase >= 4 || Math.abs(m.id2) > m.skill.judgement * 1.25) return false;
  const c = chart(sim, flood);
  return Nav.of(sim.level).land(c.lands, x, z) !== c.home;
}

/** Length of a way over land, as good as it can be judged from a map: detours, and channels that have to be swum. */
function effort(sim: Sim, x0: number, z0: number, x1: number, z1: number): number {
  const nav = Nav.of(sim.level), d = hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(d / 16));
  let wet = 0;
  for (let i = 1; i < n; i++) { const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n; if (nav.floor(x, z) < sim.ink.at(x, z)) wet++; }
  return d * (1.3 + (wet / n) * 1.4);
}

/** The nearest place that stays dry through the next phase, by looking around, towards the hill, and at the hill itself. */
function dryLand(sim: Sim, f: Fighter, m: Mind, flood: Flood): Point {
  const nav = Nav.of(sim.level), { hill } = flood, p = f.pos, last = flood.next === null || flood.phase >= 4;
  let best: Point = { x: hill.x, z: hill.z }, bestS = Infinity;
  const d0 = hypot(hill.x - p.x, hill.z - p.z);
  for (let n = 0; n < 34; n++) {
    const a = m.rng.range(0, TAU);
    // Rings around the hill, the stretch between here and there, and what lies close by.
    const close = n >= 22 && !last, t = close ? 1 : n < 12 ? 0 : m.rng.range(0.1, 0.9), r = close ? m.rng.range(12, 130) : n < 12 ? m.rng.next() * (last ? hill.flat * 0.6 : hill.radius * 0.9) : 20 + 40 * m.rng.next();
    const x = hill.x + (p.x - hill.x) * t + Math.cos(a) * r, z = hill.z + (p.z - hill.z) * t + Math.sin(a) * r;
    if (nav.solid(x, z)) continue;
    const over = nav.floor(x, z) - (flood.next ? flood.nextAt(x, z) : sim.ink.at(x, z));
    if (over < 1) continue;
    // An island that is about to be cut off is no place to wait.
    if (!last && cutOff(sim, m, flood, x, z)) continue;
    const s = effort(sim, p.x, p.z, x, z) - Math.min(over, 8) * (last ? 12 : 3) + hypot(x - hill.x, z - hill.z) * (d0 > 200 ? 0.2 : 0.4);
    if (s < bestS) { bestS = s; best = { x, z }; }
  }
  return best;
}

/** Makes for somewhere out of their sight. With `hidden`, only if there is such a place. Returns whether it goes. */
function flee(sim: Sim, f: Fighter, m: Mind, foe: Contact, hidden = false): boolean {
  const nav = Nav.of(sim.level), away = Math.atan2(f.pos.z - foe.z, f.pos.x - foe.x), eye = { x: foe.x, y: foe.y + 1.5, z: foe.z };
  let best: Point | null = null, bestS = -Infinity;
  for (let n = 0; n < 9; n++) {
    const a = away + m.rng.signed() * 1.3, r = m.rng.range(14, 34), x = f.pos.x + Math.cos(a) * r, z = f.pos.z + Math.sin(a) * r;
    if (nav.solid(x, z) || nav.floor(x, z) < sim.ink.at(x, z) + 0.2 || (sim.mode.flood?.nextAt(x, z) ?? -99) > nav.floor(x, z)) continue;
    const seen = sees(sim, eye, { x, y: nav.floor(x, z) + 1.2, z });
    if (seen && hidden) continue;
    const s = hypot(x - foe.x, z - foe.z) + (seen ? 0 : 40) - (hidden ? r * 2 : 0);
    if (s > bestS) { bestS = s; best = { x, z }; }
  }
  if (!best) return false;
  go(m, 'away', best.x, best.z, later(sim, 6));
  hookOn(sim, f, m, best.x - f.pos.x, best.z - f.pos.z);
  m.fleeUntil = later(sim, m.rng.range(3, 5.5));
  m.fled = sim.tick;
  return true;
}

function flankOf(sim: Sim, f: Fighter, m: Mind, foe: Contact): Mind['flank'] {
  const nav = Nav.of(sim.level), to = Math.atan2(f.pos.z - foe.z, f.pos.x - foe.x);
  for (let n = 0; n < 8; n++) {
    const side = n % 2 === 0 ? m.side : -m.side, a = to + side * m.rng.range(1.1, 2.2), r = m.rng.range(8, 17), x = foe.x + Math.cos(a) * r, z = foe.z + Math.sin(a) * r;
    if (!nav.solid(x, z) && nav.floor(x, z) > sim.ink.at(x, z) + 0.2) return { x, z, until: later(sim, 8) };
  }
  return null;
}

/** How much a bot would like to have something, 0 for not at all. */
function value(sim: Sim, f: Fighter, i: Item): number {
  if (i.kind === 'weapon') {
    const same = f.slots.find((s) => s?.id === i.weapon);
    if (same) return i.rarity > same.rarity ? 2 + (i.rarity - same.rarity) : 0;
    if (f.slots.includes(null)) return armed(f) ? 5 : 12;
    const worst = Math.min(...f.slots.map((s) => worth(s!)));
    return worth({ id: i.weapon!, rarity: i.rarity }) > worst + 0.7 ? 3 : 0;
  }
  if (!sim.loot.wants(f, i)) return 0;
  switch (i.kind) {
    case 'refill': return f.slots.some((s) => s?.id === i.weapon) ? 3 : 0.3;
    case 'sheets': return f.sheets[i.stock]! < 120 ? 2 : 0.8;
    case 'sleeve': return 5;
    case 'paste': return 3.5;
    case 'gadget': return 2;
  }
}

/** Looks for something worth taking that it can see, or that is in the same room. */
function findLoot(sim: Sim, f: Fighter, m: Mind, reach: number, weapons: boolean): boolean {
  const { loot, tick } = sim, p = f.pos, flood = sim.mode.flood, nav = Nav.of(sim.level);
  const options: Array<{ s: number; x: number; y: number; z: number; item: number; envelope: number }> = [];
  const add = (x: number, y: number, z: number, worthIt: number, item: number, envelope: number): void => {
    if (worthIt <= 0 || p.y - y > 9 || sim.ink.at(x, z) > y - 0.3 || (flood && flood.stage === 'rise' && flood.nextAt(x, z) > y)) return;
    // Upstairs needs stairs. What lies on a ledge is for those who are up there already.
    if (y > sim.level.heightAt(x, z) + 1.8 && Math.abs(y - p.y) > 1.2 && !nav.climb(x, y, z)?.length) return;
    if ((m.skip.get(envelope >= 0 ? -1 - envelope : item) ?? 0) > tick) return;
    options.push({ s: worthIt / (4 + hypot(x - p.x, z - p.z) + Math.max(0, y - p.y - 1.9) * 3), x, y, z, item, envelope });
  };
  loot.near(p.x, p.z, reach, (i) => { if (!weapons || i.kind === 'weapon') add(i.x, loot.height(i), i.z, value(sim, f, i), i.id, -1); });
  if (!weapons) for (const e of loot.envelopes) if (e.openAt < 0 && hypot(e.x - p.x, e.z - p.z) < reach * 1.2) add(e.x, loot.height(e), e.z, 7, -1, e.id);
  options.sort((a, b) => b.s - a.s);
  const eye = { x: p.x, y: p.y + f.eye, z: p.z };
  for (const o of options.slice(0, 6)) {
    if (!sees(sim, eye, { x: o.x, y: o.y + 0.4, z: o.z })) continue;
    m.spot = -1;
    m.goal = { kind: 'loot', item: o.item, envelope: o.envelope, x: o.x, y: o.y, z: o.z };
    m.until = later(sim, 5 + hypot(o.x - p.x, o.z - p.z) / 3);
    setGoalPath(m);
    return true;
  }
  return false;
}

/** Nothing going on: after the noise, up somewhere high, or on to the next place that might have something. */
function roam(sim: Sim, f: Fighter, m: Mind, flood: Flood | null): void {
  const nav = Nav.of(sim.level), spots = sim.level.spots ?? [], p = f.pos, T = TEMPERS[m.temper], ready = armed(f), { loud } = m;
  const fits = (x: number, z: number): boolean => !nav.solid(x, z) && nav.floor(x, z) > sim.ink.at(x, z) + 0.2 && (!flood || flood.nextAt(x, z) < nav.floor(x, z) - 0.3);

  if (ready && loud && sim.tick - loud.tick < 18 / DT) {
    const quiet = (sim.tick - loud.tick) * DT, d = hypot(loud.x - p.x, loud.z - p.z), strength = f.health + f.laminate;
    // Hunters join a fight, but stop short of it. Scavengers wait until it is over, and see what is left.
    const joins = m.temper === 'hunter' && strength > 90 && m.rng.next() < 0.3, gleans = m.temper === 'scavenger' && quiet > 3.5 && d < 110 && m.rng.next() < 0.6;
    if ((joins || gleans) && d > 12) {
      const k = joins ? Math.max(0, 1 - 24 / d) : 1, x = p.x + (loud.x - p.x) * k, z = p.z + (loud.z - p.z) * k;
      if (fits(x, z)) { m.loud = null; go(m, joins ? 'noise' : 'spoils', x, z, later(sim, Math.min(40, 6 + d / 4))); return; }
    }
  }
  const late = flood !== null && flood.phase >= 3, home = flood ? hypot(p.x - flood.hill.x, p.z - flood.hill.z) : 0;
  if (ready && m.rng.next() < (late ? 0.5 : T.scouts)) {
    const hold = late && home < flood!.hill.radius * 1.3 && (m.temper === 'builder' || m.temper === 'survivor');
    const at = lookout(sim, f, m, hold ? 16 : 60, fits);
    if (at) {
      m.goal = { kind: 'watch', x: at.x, z: at.z, fort: hold && f.sheets.some((n) => n >= BALANCE.fold.cost * 5) && m.rng.next() < T.folds, since: 0 };
      m.until = later(sim, 8 + hypot(at.x - p.x, at.z - p.z) / 3 + m.rng.range(B.watch[0], B.watch[1]) * (hold ? 2.5 : 1));
      m.spot = -1;
      setGoalPath(m);
      return;
    }
  }

  let best = -1, bestS = -Infinity;
  for (let n = 0; n < 18 && spots.length > 0; n++) {
    const i = m.rng.int(spots.length), s = spots[i]!, d = hypot(s.x - p.x, s.z - p.z), floor = nav.floor(s.x, s.z);
    if (d < 3 || m.been.has(i) || Math.max(floor, s.y) < sim.ink.at(s.x, s.z) + 0.2 || (s.y > floor + 1.8 && !nav.climb(s.x, s.y, s.z)?.length)) continue;
    const wet = flood && flood.nextAt(s.x, s.z) > floor - 0.3 ? 1 : 0;
    // Survivors go where they will end up anyway, and keep away from noise.
    const far = flood ? hypot(s.x - flood.hill.x, s.z - flood.hill.z) : 0;
    const noisy = m.temper === 'survivor' && loud && sim.tick - loud.tick < 30 / DT ? Math.max(0, 80 - hypot(s.x - loud.x, s.z - loud.z)) : 0;
    const score = -d - wet * 260 - far * (m.temper === 'survivor' ? 0.8 : 0.35) - noisy * 2 + m.rng.next() * 60;
    if (score > bestS) { bestS = score; best = i; }
  }
  if (best >= 0) {
    const s = spots[best]!, up = s.y > nav.floor(s.x, s.z) + 1.8;
    go(m, 'roam', s.x, s.z, later(sim, 45), up ? s.y : undefined);
    m.spot = best;
  } else if (flood) { const to = dryLand(sim, f, m, flood); go(m, 'roam', to.x, to.z, later(sim, 20)); }
  else { m.goal = { kind: 'none' }; m.until = later(sim, 1); }
}

/** Somewhere higher than here with a view, not too far off. */
function lookout(sim: Sim, f: Fighter, m: Mind, reach: number, fits: (x: number, z: number) => boolean): Point | null {
  const nav = Nav.of(sim.level), p = f.pos;
  let best: Point | null = null, bestS = reach < 20 ? -2 : 3;
  for (let n = 0; n < 14; n++) {
    const a = m.rng.range(0, TAU), r = reach * (0.25 + 0.75 * m.rng.next()), x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
    if (!fits(x, z)) continue;
    const s = nav.floor(x, z) - nav.floor(p.x, p.z) - r * 0.04;
    if (s > bestS) { bestS = s; best = { x, z }; }
  }
  return best;
}

/** With a ribbon in the bag, looks for something high in a direction that it could be pulled up to. */
export function hookOn(sim: Sim, f: Fighter, m: Mind, dx: number, dz: number): void {
  if (sim.tick < m.hookNext || !f.gadgets.some((g) => g.id === 'ribbon' && g.charge >= 1)) return;
  m.hookNext = later(sim, 5);
  const eye = { x: f.pos.x, y: f.pos.y + f.eye, z: f.pos.z }, base = yawOf(dx, dz);
  for (let n = 0; n < 7; n++) {
    const yaw = base + m.rng.signed() * 0.7, pitch = m.rng.range(0.12, 0.75), c = Math.cos(pitch);
    const hit = sim.physics.castRay(eye, { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c }, BALANCE.ribbon.range - 2);
    if (hit && hit.t > 11) { m.hook = { yaw, pitch, until: later(sim, 0.9) }; return; }
  }
}
