import { BALANCE, DT, TEMPERS, WEAPONS } from '../../config/balance.ts';
import { TAU, clamp, clamp01, wrapAngle, yawOf } from '../../core/math.ts';
import type { Fighter } from '../fighter.ts';
import { refoldTarget } from '../folding.ts';
import { PASTE_SLOT, SLEEVE_SLOT, canPaste, canSleeve } from '../mend.ts';
import { PANEL } from '../pieceShapes.ts';
import type { Sim } from '../sim.ts';
import { Button } from '../types.ts';
import type { InputCommand } from '../types.ts';
import { decide, goalKey, hookOn, later } from './decide.ts';
import { armed, fight, hide, useGadget, worth } from './fight.ts';
import type { Contact, Mind } from './mind.ts';
import { Nav } from './nav.ts';
import { feel, lose, spin } from './nerve.ts';
import { contactOf, sense } from './senses.ts';
import { fly, look, push, walk } from './steer.ts';

const B = BALANCE.bots, L = BALANCE.loot;

/** Everything an opponent does goes through the same buttons a player has. */
export function thinkBot(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  if (f.away) { if (sim.tick >= m.leaveAt) cmd.buttons |= Button.Jump; return; }
  if (f.flight) { fly(sim, f, cmd, m); return; }
  if (m.landed < 0) m.landed = sim.tick;
  const every = f.far ? B.think * 2 : B.think;
  if ((sim.tick + f.id) % every === 0) { sense(sim, f, m, every * DT); feel(sim, f, m, every * DT); decide(sim, f, m); }
  if (!lose(sim, f, cmd, m, m.target >= 0 ? contactOf(m, m.target) ?? null : null)) act(sim, f, cmd, m);
  // A long way down: the plane. Somebody who has lost their head remembers it late.
  if (!f.grounded && f.vel.y < (m.panic ? -16 : -11) && f.motion === 'air' && (sim.tick + f.id) % 6 < 3) cmd.buttons |= Button.Jump;
}

function act(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  const { tick } = sim, foe = m.target >= 0 ? contactOf(m, m.target) ?? null : null;
  if (f.alight > 0 && f.health < 90 && rollOut(sim, f, cmd, m)) return;
  if (f.inInk && tick % 20 === f.id % 20) {
    const blot = f.gadgets.findIndex((g) => g.id === 'blotter' && g.charge >= 1);
    if (blot >= 0 && sim.mode.flood?.stage !== 'rise') useGadget(f, cmd, blot);
  }

  const { goal } = m;
  // Walls all round, once started, are finished first.
  if (tick < m.spinUntil && f.grounded && !f.inInk && f.sheets[f.stock]! >= BALANCE.fold.cost) { spin(f, cmd, m); return; }
  if (m.hook) { if (swing(f, cmd, m, tick)) return; }
  if (goal.kind === 'watch') { watch(sim, f, cmd, m, goal); tidy(sim, f, cmd, m, foe); return; }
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
    // A sheet between itself and whoever is shooting, without stopping.
    if (goal.why === 'away' && foe && tick >= m.foldAt && f.sinceHurt < 0.4 && f.grounded && f.sheets.some((n) => n >= BALANCE.fold.cost)) {
      m.foldAt = later(sim, m.rng.range(1.4, 3));
      if (m.rng.next() < 0.25 + TEMPERS[m.temper].folds * 0.75) m.shieldUntil = later(sim, 0.75);
    }
    const shield = tick < m.shieldUntil && foe !== null && !f.inInk;
    walk(sim, f, cmd, m, goal.x, goal.z, backwards || shield, goal.y);
    if (shield && look(f, cmd, m, yawOf(foe.x - f.pos.x, foe.z - f.pos.z), 0, 1.4) < 0.35) {
      if (f.sheets[f.stock]! < BALANCE.fold.cost) { if (tick % 4 === 0) cmd.buttons |= Button.Stock; }
      else { cmd.piece = PANEL; cmd.buttons |= Button.Place; m.shieldUntil = Math.min(m.shieldUntil, tick + 3); }
    }
    // Running away in a straight line is asking for it.
    if (goal.why === 'away' && !backwards && foe && tick - foe.seen < 120) { cmd.moveX = clamp(cmd.moveX + Math.sin(tick * 0.11 + f.id) * 0.75, -1, 1); if (f.grounded && (tick + f.id * 7) % 75 === 0) cmd.buttons |= Button.Jump; }
    if (goal.why === 'dry' && f.inInk) hookOn(sim, f, m, goal.x - f.pos.x, goal.z - f.pos.z);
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
  const up = g.y > Nav.of(sim.level).floor(g.x, g.z) + 1.8;
  walk(sim, f, cmd, m, g.x, g.z, false, up ? g.y : undefined);
  if (Math.abs(g.y - f.pos.y) > 1.6 || d > (e ? L.envelope : L.swap) * 0.85) return;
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

/** Aims the ribbon at what it found and lets go. */
function swing(f: Fighter, cmd: InputCommand, m: Mind, tick: number): boolean {
  const h = m.hook!, own = f.gadgets.findIndex((g) => g.id === 'ribbon' && g.charge >= 1);
  if (tick > h.until || own < 0 || f.ribbon) { m.hook = null; return false; }
  if (look(f, cmd, m, h.yaw, h.pitch, 1.3) < 0.06) useGadget(f, cmd, own);
  cmd.moveY = 0.6;
  return true;
}

/** Up at a lookout, or behind walls of its own: turns from one side to the next, and cuts itself a window to see out of. */
function watch(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, g: Extract<Mind['goal'], { kind: 'watch' }>): void {
  const { tick } = sim;
  if (g.since === 0) {
    if (walk(sim, f, cmd, m, g.x, g.z) > 1.6) return;
    g.since = tick;
    m.until = Math.min(m.until, later(sim, m.rng.range(B.watch[0], B.watch[1]) * (g.fort ? 2.5 : 1)));
    if (g.fort) { m.spinUntil = later(sim, (TAU + 0.6) / m.skill.turn); return; }
  }
  if (tick >= m.gazeNext) { m.gazeNext = later(sim, m.rng.range(0.8, 1.7)); m.gaze = f.yaw + m.side * m.rng.range(0.7, 1.8); }
  const off = look(f, cmd, m, m.gaze, g.fort ? 0.02 : -0.08, 0.4);
  if (m.temper === 'survivor' || g.fort) cmd.buttons |= Button.Crouch;
  if (!g.fort || off > 0.15 || f.folding >= 0 || tick - m.cutTick < 50) return;
  const t = refoldTarget(sim, f);
  if (t && t.cut > 0 && t.piece.owner === f.id && !t.piece.cut) { cmd.buttons |= Button.Refold; m.cutTick = tick; }
}
