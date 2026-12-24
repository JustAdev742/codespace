import { BALANCE, DT, TEMPERS, WEAPONS } from '../../config/balance.ts';
import { TAU, clamp01, wrapAngle, yawOf } from '../../core/math.ts';
import type { Fighter } from '../fighter.ts';
import type { Flood } from '../flood.ts';
import type { Item } from '../loot.ts';
import { PASTE_SLOT, SLEEVE_SLOT, canPaste, canSleeve } from '../mend.ts';
import type { Sim } from '../sim.ts';
import { Button } from '../types.ts';
import type { InputCommand } from '../types.ts';
import { armed, fight, hide, useGadget, worth } from './fight.ts';
import type { Contact, Mind } from './mind.ts';
import { Nav } from './nav.ts';
import type { Point } from './nav.ts';
import { contactOf, sees, sense } from './senses.ts';
import { fly, look, push, setGoalPath, walk } from './steer.ts';

const B = BALANCE.bots, L = BALANCE.loot;
/** A pace a bot can keep up over open ground, detours included. */
const PACE = 5.2;

/** Everything an opponent does goes through the same buttons a player has. */
export function thinkBot(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  if (f.away) { if (sim.tick >= m.leaveAt) cmd.buttons |= Button.Jump; return; }
  if (f.flight) { fly(sim, f, cmd, m); return; }
  if ((sim.tick + f.id) % B.think === 0) { sense(sim, f, m, B.think * DT); decide(sim, f, m); }
  act(sim, f, cmd, m);
}

// ---------------------------------------------------------------- deciding

const later = (sim: Sim, seconds: number): number => sim.tick + Math.round(seconds / DT);

function decide(sim: Sim, f: Fighter, m: Mind): void {
  const { tick } = sim, T = TEMPERS[m.temper];
  const foe = pickFoe(sim, f, m), was = m.target;
  m.target = foe ? foe.id : -1;
  if (m.target !== was) { m.track = 0; m.burst = 0; m.flank = null; m.coverTick = -999; }

  // Dry land comes before everything that is not already shooting.
  const flood = sim.mode.flood ?? null, late = flood ? needsToLeave(sim, f, m, flood) : 0;
  const inside = f.inInk || sim.ink.at(f.pos.x, f.pos.z) > f.pos.y - 0.1;
  if (flood && (late > 0 || inside) && !(foe?.visible && late < 2 && !inside)) {
    if (m.goal.kind !== 'go' || m.goal.why !== 'dry' || tick > m.until || arrived(f, m.goal)) {
      const to = dryLand(sim, f, m, flood);
      go(m, 'dry', to.x, to.z, later(sim, 14));
    }
    return;
  }
  if (m.goal.kind === 'go' && m.goal.why === 'dry' && !arrived(f, m.goal) && tick < m.until) return;

  if (foe && armed(f)) {
    const strength = f.health + f.laminate, d = Math.hypot(foe.x - f.pos.x, foe.z - f.pos.z), seen = (tick - foe.seen) * DT;
    const provoked = f.sinceHurt < 3, quits = strength < T.quits && m.rng.next() < m.skill.judgement * 0.2;
    if (tick >= m.fleeUntil && quits && d > 9 && !(m.goal.kind === 'go' && m.goal.why === 'away')) { flee(sim, f, m, foe); return; }
    if (tick < m.fleeUntil) return;
    const keen = provoked || (foe.visible && (d < 16 || m.goal.kind === 'fight' || T.bold > 0.15 + (d / 90) * (1.1 - T.bold)));
    if (keen || (m.goal.kind === 'fight' && seen < 2 + T.bold * 5)) {
      if (m.goal.kind !== 'fight') { m.goal = { kind: 'fight' }; setGoalPath(m); }
      // Lost them: the better ones do not walk back into the same doorway.
      if (!foe.visible && seen > 0.7 && !m.flank && m.rng.next() < T.flanks * m.skill.judgement * 0.3) m.flank = flankOf(sim, f, m, foe);
      return;
    }
    // Heard but not seen: hunters go and look.
    if (!foe.visible && T.bold > 0.8 && m.goal.kind !== 'go' && m.rng.next() < 0.06) { go(m, 'noise', foe.x, foe.z, later(sim, 9)); return; }
  } else if (foe?.visible && !armed(f) && tick >= m.fleeUntil && Math.hypot(foe.x - f.pos.x, foe.z - f.pos.z) < 40) {
    // Nothing in hand: a weapon close by first, otherwise away.
    if (!(m.goal.kind === 'loot') && !findLoot(sim, f, m, 16, true)) flee(sim, f, m, foe);
    return;
  }
  if (m.goal.kind === 'fight') { m.goal = { kind: 'none' }; m.until = 0; }
  if (tick < m.fleeUntil) return;

  const calm = !foe || (tick - Math.max(foe.seen, foe.heard)) * DT > 2.5;
  if (calm && f.sinceHurt > 2.2 && ((canSleeve(f) && f.laminate < 60) || (canPaste(f) && f.health < 75))) { m.goal = { kind: 'mend' }; m.until = later(sim, 5); return; }
  if (m.goal.kind === 'mend' && (tick < m.until && f.mending)) return;
  if (tick < m.until && m.goal.kind !== 'none' && m.goal.kind !== 'mend' && !arrived(f, m.goal)) {
    // Something better may turn up on the way.
    if (m.goal.kind === 'go' && tick % 30 < B.think) findLoot(sim, f, m, 14 * T.greed, false);
    return;
  }
  if (m.goal.kind === 'loot' && tick >= m.until) m.skip.set(goalKey(m.goal), later(sim, 60));
  if (findLoot(sim, f, m, armed(f) ? 26 * T.greed : 60, false)) return;
  roam(sim, f, m, flood);
}

const arrived = (f: Fighter, g: Mind['goal']): boolean => g.kind === 'go' && Math.hypot(g.x - f.pos.x, g.z - f.pos.z) < 2.5;
const goalKey = (g: { item: number; envelope: number }): number => (g.envelope >= 0 ? -1 - g.envelope : g.item);

function go(m: Mind, why: Extract<Mind['goal'], { kind: 'go' }>['why'], x: number, z: number, until: number): void {
  m.goal = { kind: 'go', why, x, z };
  m.until = until;
  setGoalPath(m);
}

/** Whom to worry about: in sight before heard, near before far, and whoever did the hurting. */
function pickFoe(sim: Sim, f: Fighter, m: Mind): Contact | null {
  let best: Contact | null = null, bestS = 0;
  for (const c of m.contacts) {
    const d = Math.hypot(c.x - f.pos.x, c.y - f.pos.y, c.z - f.pos.z), age = (sim.tick - Math.max(c.seen, c.heard)) * DT;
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
    return Math.hypot(p.x - flood.hill.x, p.z - flood.hill.z) > flood.hill.flat * 0.6 ? 1 : 0;
  }
  if (flood.nextAt(p.x, p.z) < ground - 0.4) return 0;
  const time = flood.stage === 'calm' ? flood.left + BALANCE.flood.phases[flood.phase]!.rise * 0.45 : flood.left * 0.4;
  const way = Math.max(0, Math.min(flood.phase < 3 ? 190 : 1e9, Math.hypot(p.x - flood.hill.x, p.z - flood.hill.z)) - flood.hill.radius * 0.7) * 1.3 / PACE;
  const slack = time - way;
  // The careless notice late. Nobody notices so late that there is no way out.
  const margin = (8 + 34 * m.skill.judgement) * TEMPERS[m.temper].early;
  return slack < 6 ? 2 : slack < margin ? 1 : 0;
}

/** The nearest place that stays dry through the next phase, by looking around and towards the hill. */
function dryLand(sim: Sim, f: Fighter, m: Mind, flood: Flood): Point {
  const nav = Nav.of(sim.level), { hill } = flood, p = f.pos, last = flood.next === null || flood.phase >= 4;
  let best: Point = { x: hill.x, z: hill.z }, bestS = Infinity;
  const d0 = Math.hypot(hill.x - p.x, hill.z - p.z);
  for (let n = 0; n < 26; n++) {
    const a = m.rng.range(0, TAU);
    // Rings around the hill, and the stretch between here and there.
    const t = n < 13 ? 0 : m.rng.range(0.1, 0.9), r = n < 13 ? m.rng.next() * (last ? hill.flat * 0.6 : hill.radius * 0.9) : 20 + 40 * m.rng.next();
    const x = hill.x + (p.x - hill.x) * t + Math.cos(a) * r, z = hill.z + (p.z - hill.z) * t + Math.sin(a) * r;
    if (nav.solid(x, z)) continue;
    const over = nav.floor(x, z) - (flood.next ? flood.nextAt(x, z) : sim.ink.at(x, z));
    if (over < 1) continue;
    const s = Math.hypot(x - p.x, z - p.z) - Math.min(over, 8) * (last ? 12 : 3) + Math.hypot(x - hill.x, z - hill.z) * (d0 > 200 ? 0.2 : 0.4);
    if (s < bestS) { bestS = s; best = { x, z }; }
  }
  return best;
}

function flee(sim: Sim, f: Fighter, m: Mind, foe: Contact): void {
  const nav = Nav.of(sim.level), away = Math.atan2(f.pos.z - foe.z, f.pos.x - foe.x), eye = { x: foe.x, y: foe.y + 1.5, z: foe.z };
  let best: Point | null = null, bestS = -Infinity;
  for (let n = 0; n < 9; n++) {
    const a = away + m.rng.signed() * 1.3, r = m.rng.range(14, 34), x = f.pos.x + Math.cos(a) * r, z = f.pos.z + Math.sin(a) * r;
    if (nav.solid(x, z) || nav.floor(x, z) < sim.ink.at(x, z) + 0.2 || (sim.mode.flood?.nextAt(x, z) ?? -99) > nav.floor(x, z)) continue;
    const s = Math.hypot(x - foe.x, z - foe.z) + (sees(sim, eye, { x, y: nav.floor(x, z) + 1.2, z }) ? 0 : 40);
    if (s > bestS) { bestS = s; best = { x, z }; }
  }
  if (!best) return;
  go(m, 'away', best.x, best.z, later(sim, 6));
  m.fleeUntil = later(sim, m.rng.range(3, 5.5));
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
  const { loot, tick } = sim, p = f.pos, flood = sim.mode.flood;
  const options: Array<{ s: number; x: number; y: number; z: number; item: number; envelope: number }> = [];
  const add = (x: number, y: number, z: number, worthIt: number, item: number, envelope: number): void => {
    // Upstairs is for those who are upstairs already.
    if (worthIt <= 0 || y > p.y + 1.9 || p.y - y > 9 || sim.ink.at(x, z) > y - 0.3 || (flood && flood.stage === 'rise' && flood.nextAt(x, z) > y)) return;
    if (y > sim.level.heightAt(x, z) + 1.8 && Math.abs(y - p.y) > 1.2) return;
    if ((m.skip.get(envelope >= 0 ? -1 - envelope : item) ?? 0) > tick) return;
    options.push({ s: worthIt / (4 + Math.hypot(x - p.x, z - p.z)), x, y, z, item, envelope });
  };
  loot.near(p.x, p.z, reach, (i) => { if (!weapons || i.kind === 'weapon') add(i.x, loot.height(i), i.z, value(sim, f, i), i.id, -1); });
  if (!weapons) for (const e of loot.envelopes) if (e.openAt < 0 && Math.hypot(e.x - p.x, e.z - p.z) < reach * 1.2) add(e.x, loot.height(e), e.z, 7, -1, e.id);
  options.sort((a, b) => b.s - a.s);
  const eye = { x: p.x, y: p.y + f.eye, z: p.z };
  for (const o of options.slice(0, 6)) {
    if (Math.hypot(o.x - p.x, o.z - p.z) > 11 && !sees(sim, eye, { x: o.x, y: o.y + 0.4, z: o.z })) continue;
    m.goal = { kind: 'loot', item: o.item, envelope: o.envelope, x: o.x, y: o.y, z: o.z };
    m.until = later(sim, 5 + Math.hypot(o.x - p.x, o.z - p.z) / 3);
    setGoalPath(m);
    return true;
  }
  return false;
}

/** Nothing going on: on to the next place that might have something, never far from where it will stay dry. */
function roam(sim: Sim, f: Fighter, m: Mind, flood: Flood | null): void {
  const nav = Nav.of(sim.level), spots = sim.level.spots ?? [], p = f.pos;
  let best: Point | null = null, bestS = -Infinity;
  for (let n = 0; n < 16; n++) {
    const s = spots.length > 0 ? spots[m.rng.int(spots.length)]! : { x: p.x + m.rng.signed() * 40, y: p.y, z: p.z + m.rng.signed() * 40 };
    const d = Math.hypot(s.x - p.x, s.z - p.z), floor = nav.floor(s.x, s.z);
    if (d < 14 || s.y > floor + 1.8 || floor < sim.ink.at(s.x, s.z) + 0.2) continue;
    const wet = flood && flood.nextAt(s.x, s.z) > floor - 0.3 ? 1 : 0;
    // Hunters go to where it is loud, survivors to where they will end up anyway.
    const home = flood ? Math.hypot(s.x - flood.hill.x, s.z - flood.hill.z) : 0;
    const score = -d - wet * 260 - home * (m.temper === 'survivor' ? 0.8 : 0.35) + m.rng.next() * 60;
    if (score > bestS) { bestS = score; best = s; }
  }
  if (!best && flood) best = dryLand(sim, f, m, flood);
  if (best) go(m, 'roam', best.x, best.z, later(sim, 45));
  else { m.goal = { kind: 'none' }; m.until = later(sim, 1); }
}

// ---------------------------------------------------------------- doing

function act(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  const { tick } = sim, foe = m.target >= 0 ? contactOf(m, m.target) ?? null : null;
  if (!f.grounded && f.vel.y < -11 && f.motion === 'air' && (sim.tick + f.id) % 6 === 0) cmd.buttons |= Button.Jump;
  if (f.alight > 0 && f.health < 90 && rollOut(sim, f, cmd, m)) return;
  if (f.inInk && tick % 20 === f.id % 20) {
    const blot = f.gadgets.findIndex((g) => g.id === 'blotter' && g.charge >= 1);
    if (blot >= 0 && sim.mode.flood?.stage !== 'rise') useGadget(f, cmd, blot);
  }

  const { goal } = m;
  if (goal.kind === 'fight' && foe) { fight(sim, f, cmd, m, foe); return; }
  if (goal.kind === 'mend') {
    if (foe && hide(sim, f, cmd, m, foe)) { /* behind something first */ } else cmd.buttons |= Button.Crouch;
    if (!f.mending && f.reloadLeft <= 0 && tick % 10 === f.id % 10) cmd.slot = canPaste(f) && f.health < 55 ? PASTE_SLOT : canSleeve(f) ? SLEEVE_SLOT : canPaste(f) ? PASTE_SLOT : -1;
    return;
  }
  if (goal.kind === 'loot') { fetch(sim, f, cmd, m, goal); return; }
  if (goal.kind === 'go') {
    const backwards = goal.why === 'away' && foe?.visible === true && armed(f) && m.skill.judgement > 0.6 && Math.hypot(foe.x - f.pos.x, foe.z - f.pos.z) < 22;
    if (backwards) { fight(sim, f, cmd, m, foe!); cmd.moveX = cmd.moveY = 0; }
    walk(sim, f, cmd, m, goal.x, goal.z, backwards);
    if (goal.why === 'away' && f.gadgets.length > 0 && tick % 30 === f.id % 30) { const d = f.gadgets.findIndex((g) => g.id === 'decoy' && g.charge >= 1); if (d >= 0) useGadget(f, cmd, d); }
    tidy(sim, f, cmd, m, foe);
    return;
  }
  idle(sim, f, cmd, m);
  tidy(sim, f, cmd, m, foe);
}

/** Reloads when nobody is about, and puts sheets away. */
function tidy(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, foe: Contact | null): void {
  if (f.folding >= 0 && f.sinceFold > 0.4) cmd.piece = -2;
  const w = f.weapon;
  if (w && !foe?.visible && f.reloadLeft <= 0 && !f.mending && f.refills[w.id] > 0 && w.mag < 0.7 * magazine(w.id) && (sim.tick + f.id) % 40 === 0 && m.skill.judgement > 0.3) cmd.buttons |= Button.Reload;
  if ((!w || w.mag + f.refills[w.id] <= 0) && (sim.tick + f.id) % 30 === 0) { const i = f.slots.findIndex((s) => s && s.mag + f.refills[s.id] > 0); if (i >= 0) cmd.slot = i; }
}
const magazine = (id: keyof typeof WEAPONS): number => WEAPONS[id].magazine;

function fetch(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, g: Extract<Mind['goal'], { kind: 'loot' }>): void {
  const i = g.item >= 0 ? sim.loot.items.get(g.item) : null, e = g.envelope >= 0 ? sim.loot.envelopes[g.envelope]! : null;
  if ((!i && !e) || (e && e.openAt >= 0)) { m.goal = { kind: 'none' }; m.until = 0; return; }
  const d = Math.hypot(g.x - f.pos.x, g.z - f.pos.z);
  walk(sim, f, cmd, m, g.x, g.z);
  if (d > (e ? L.envelope : L.swap) * 0.85) return;
  if (e || (i && i.kind === 'weapon' && !sim.loot.wants(f, i)) || (i && i.kind === 'gadget' && !sim.loot.wants(f, i))) {
    // Gives up the least of what it carries.
    if (i?.kind === 'weapon' && !f.slots.some((s) => s?.id === i.weapon)) {
      let worst = 0;
      f.slots.forEach((s, n) => { if (s && worth(s) < worth(f.slots[worst]!)) worst = n; });
      if (worst !== f.active) { cmd.slot = worst; return; }
    }
    // With several things lying together, only when it is the right one that would be taken.
    if ((sim.tick + f.id) % 9 === 0) {
      if (sim.loot.offer(f)?.id === (e ? `envelope:${e.id}` : `item:${g.item}`)) cmd.buttons |= Button.Interact;
      else if (d < 0.6) { m.skip.set(goalKey(g), later(sim, 60)); m.goal = { kind: 'none' }; m.until = 0; return; }
    }
  }
  if (sim.tick > m.until - 20) { m.skip.set(goalKey(g), later(sim, 60)); m.goal = { kind: 'none' }; m.until = 0; }
}

/** Away from the flames, up to speed, and down onto the ground. */
function rollOut(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): boolean {
  let ax = -sim.wind.x * 0.5, az = -sim.wind.z * 0.5;
  sim.fire.each(f.pos.x, f.pos.z, 4, (i, d) => { if (sim.fire.burnsAt(sim.fire.xOf(i), sim.fire.zOf(i))) { const w = 6 / Math.max(d, 0.5); ax += (f.pos.x - sim.fire.xOf(i)) * w; az += (f.pos.z - sim.fire.zOf(i)) * w; } });
  const want = yawOf(ax, az), off = Math.abs(wrapAngle(want - f.yaw));
  look(f, cmd, m, want, 0, 1.3);
  if (off < 0.9) {
    cmd.moveY = 1; cmd.buttons |= Button.Sprint;
    if (Math.hypot(f.vel.x, f.vel.z) > BALANCE.slide.minEntrySpeed + 0.3 || f.motion === 'slide') cmd.buttons |= Button.Crouch;
  } else push(f, cmd, ax, az);
  return true;
}

/** Stands and looks around. */
function idle(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  if (sim.tick >= m.gazeNext) { m.gazeNext = later(sim, m.rng.range(0.7, 2)); m.gaze = f.yaw + m.rng.signed() * 1.8; }
  look(f, cmd, m, m.gaze, 0, 0.35 + clamp01(m.skill.judgement) * 0.2);
}
