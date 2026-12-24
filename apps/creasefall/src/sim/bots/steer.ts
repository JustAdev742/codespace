import { BALANCE, DT } from '../../config/balance.ts';
import { clamp, wrapAngle, yawOf } from '../../core/math.ts';
import type { Fighter } from '../fighter.ts';
import { SLOPE } from '../pieceShapes.ts';
import type { Sim } from '../sim.ts';
import { Button } from '../types.ts';
import type { InputCommand } from '../types.ts';
import type { Mind } from './mind.ts';
import { Nav } from './nav.ts';

/** Turns the view towards a heading, no faster than this bot can. */
export function look(f: Fighter, cmd: InputCommand, m: Mind, yaw: number, pitch: number, share = 1): number {
  const off = wrapAngle(yaw - f.yaw), up = pitch - f.pitch, most = m.skill.turn * share * DT;
  // Quick at first, slower as it arrives, like a wrist.
  cmd.lookYaw = clamp(off * 0.24, -most, most);
  cmd.lookPitch = clamp(up * 0.24, -most, most);
  return Math.hypot(off, up);
}

/** Pushes the stick towards a direction in the world, whichever way the view points. */
export function push(f: Fighter, cmd: InputCommand, x: number, z: number, share = 1): void {
  const l = Math.hypot(x, z);
  if (l < 1e-4) return;
  const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
  cmd.moveX = ((x * c - z * s) / l) * share;
  cmd.moveY = ((-x * s - z * c) / l) * share;
}

export function setGoalPath(m: Mind): void { m.path.length = 0; m.local.length = 0; m.pathTick = m.localTick = -999; m.stuck = 0; }

/**
 * Walks towards a place: a rough way over the whole map, a fine one through the next few metres.
 * Returns the distance left. `free` leaves the view alone, for walking while aiming.
 */
export function walk(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, x: number, z: number, free = false): number {
  const nav = Nav.of(sim.level), { tick } = sim, p = f.pos;
  const left = Math.hypot(x - p.x, z - p.z);
  if (left < 0.35) return left;

  // The long way, now and then, or when the goal has moved.
  const end = m.path[m.path.length - 1];
  if (!end || Math.hypot(end.x - x, end.z - z) > 3 || tick - m.pathTick > 900) {
    if (tick - m.pathTick > 20) {
      m.path = left < 26 ? [{ x, z }] : nav.route(sim.ink, p.x, p.z, x, z);
      m.path[m.path.length - 1] = { x, z };
      m.pathTick = tick; m.local.length = 0; m.localTick = -999;
    }
  }
  while (m.path.length > 1 && Math.hypot(m.path[0]!.x - p.x, m.path[0]!.z - p.z) < 3.4) { m.path.shift(); m.local.length = 0; m.localTick = -999; }
  const next = m.path[0] ?? { x, z };

  // The short way round whatever stands close by.
  if (m.local.length === 0 ? tick - m.localTick > 24 : tick - m.localTick > 150) {
    m.localTick = tick;
    m.local = nav.clear(sim.ink, p.x, p.z, next.x, next.z) ? [{ x: next.x, z: next.z }] : nav.local(sim.ink, p.x, p.z, next.x, next.z);
  }
  while (m.local.length > 0 && Math.hypot(m.local[0]!.x - p.x, m.local[0]!.z - p.z) < 0.55) m.local.shift();
  const to = m.local[0] ?? next, dx = to.x - p.x, dz = to.z - p.z;

  if (free) push(f, cmd, dx, dz);
  else {
    const want = yawOf(dx, dz), off = Math.abs(wrapAngle(want - f.yaw));
    look(f, cmd, m, want, f.grounded ? -0.04 : f.pitch, 0.8);
    push(f, cmd, dx, dz, off > 1.2 ? 0.5 : 1);
    if (off < 0.6 && left > 5) cmd.buttons |= Button.Sprint;
  }
  unstick(sim, f, cmd, m);
  return left;
}

/** Notices that it is getting nowhere, and tries something else each time. */
function unstick(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  const { tick } = sim, p = f.pos;
  if (tick - m.last.tick >= 36) {
    const went = Math.hypot(p.x - m.last.x, p.z - m.last.z);
    const old = tick - m.last.tick > 60;
    m.last = { x: p.x, z: p.z, tick };
    m.stuck = went < 0.9 && !old ? m.stuck + 1 : Math.max(0, m.stuck - 1);
  }
  if (m.stuck === 0) return;
  const beat = tick - m.last.tick;
  // A hop clears a kerb, and a hop at a ledge climbs it.
  if (beat === 4 && m.stuck % 2 === 1) cmd.buttons |= Button.Jump;
  if (m.stuck >= 2 && beat < 22) push(f, cmd, Math.cos(f.yaw + m.id2 * 0.6) * m.side, -Math.sin(f.yaw + m.id2 * 0.6) * m.side);
  if (m.stuck === 2 && beat === 0) { m.side = -m.side; m.local.length = 0; m.localTick = -999; }
  // Still here? Then this way is no way: somewhere open first, and from there again.
  if (m.stuck >= 5 && beat === 30) {
    const nav = Nav.of(sim.level);
    for (let n = 0; n < 12; n++) {
      const a = m.rng.range(0, Math.PI * 2), r = m.rng.range(3, 12), x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
      if (nav.solid(x, z) || !sim.physics.clear({ x: p.x, y: p.y + 1.3, z: p.z }, { x, y: p.y + 1.3, z })) continue;
      if (m.goal.kind === 'loot') m.skip.set(m.goal.envelope >= 0 ? -1 - m.goal.envelope : m.goal.item, tick + 3600);
      m.goal = { kind: 'go', why: 'roam', x, z };
      m.until = tick + 180;
      setGoalPath(m);
      m.path = [{ x, z }]; m.local = [{ x, z }]; m.pathTick = m.localTick = tick;
      return;
    }
  }
  // Walls have an answer in this world.
  if (m.stuck >= 3 && beat === 8 && f.sheets[f.stock]! >= BALANCE.fold.cost && f.grounded) { cmd.piece = SLOPE; cmd.buttons |= Button.Place; }
  if (f.folding >= 0 && beat > 14) cmd.piece = -2;
}

/** Glides from the lamp to where it means to land. */
export function fly(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  const p = f.pos, dx = m.drop.x - p.x, dz = m.drop.z - p.z, d = Math.hypot(dx, dz);
  const floor = sim.level.heightAt(m.drop.x, m.drop.z), h = p.y - Math.max(floor, sim.ink.at(m.drop.x, m.drop.z)), above = p.y - sim.level.heightAt(p.x, p.z);
  // How far the plane carries from here if nothing changes. The wind helps or it does not.
  const carry = 5.3 + (sim.wind.x * dx + sim.wind.z * dz) / (d || 1) * 0.12;
  if (f.motion !== 'glide') { look(f, cmd, m, yawOf(dx, dz), -0.3); return; }
  // Too much height right above it: fold the wings, fall, and let the plane catch itself.
  if (d < 7 && above > 24 && f.glideTime > 0.6) { cmd.buttons |= Button.Jump; return; }
  const spare = h * carry - d;
  look(f, cmd, m, d < 5 ? f.yaw + 0.5 : yawOf(dx, dz), spare > 12 ? -clamp(spare / Math.max(40, d) * 0.9, 0, 0.9) : spare < -10 ? 0.1 : 0);
}
