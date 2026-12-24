import { BALANCE, DT } from '../../config/balance.ts';
import { clamp, hypot, wrapAngle, yawOf } from '../../core/math.ts';
import type { Fighter } from '../fighter.ts';
import { refoldTarget } from '../folding.ts';
import { COLUMNS, PANEL, SLOPE } from '../pieceShapes.ts';
import type { Sim } from '../sim.ts';
import { Button } from '../types.ts';
import type { InputCommand } from '../types.ts';
import type { Mind } from './mind.ts';
import { Nav } from './nav.ts';
import type { Point, Trip } from './nav.ts';

/** Turns the view towards a heading, no faster than this bot can. */
export function look(f: Fighter, cmd: InputCommand, m: Mind, yaw: number, pitch: number, share = 1): number {
  const off = wrapAngle(yaw - f.yaw), up = pitch - f.pitch, most = m.skill.turn * share * DT;
  // Quick at first, slower as it arrives, like a wrist.
  cmd.lookYaw = clamp(off * 0.24, -most, most);
  cmd.lookPitch = clamp(up * 0.24, -most, most);
  return hypot(off, up);
}

/** Pushes the stick towards a direction in the world, whichever way the view points. */
export function push(f: Fighter, cmd: InputCommand, x: number, z: number, share = 1): void {
  const l = hypot(x, z);
  if (l < 1e-4) return;
  const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
  cmd.moveX = ((x * c - z * s) / l) * share;
  cmd.moveY = ((-x * s - z * c) / l) * share;
}

export function setGoalPath(m: Mind): void { m.path.length = 0; m.local.length = 0; m.pathTick = m.localTick = -999; m.stuck = 0; }

/** One long search at a time, a little each tick. Whoever asks next waits until it is done, or until nobody asks for it any more. */
const trips = new WeakMap<Sim, { trip: Trip; owner: number; tick: number; toX: number; toZ: number }>();
function longWay(sim: Sim, nav: Nav, f: Fighter, from: Point, to: Point): Point[] | null {
  let s = trips.get(sim);
  if (!s) trips.set(sim, (s = { trip: nav.newTrip(), owner: -1, tick: -99, toX: 0, toZ: 0 }));
  if (s.owner >= 0 && s.owner !== f.id && sim.tick - s.tick < BALANCE.bots.plans.waits) return null;
  if (!sim.mayPlan('route')) return null;
  if (s.owner !== f.id || s.toX !== to.x || s.toZ !== to.z || sim.tick - s.tick >= BALANCE.bots.plans.waits) {
    s.owner = f.id; s.toX = to.x; s.toZ = to.z;
    nav.setOut(s.trip, from.x, from.z, to.x, to.z);
  }
  s.tick = sim.tick;
  if (!nav.search(s.trip, sim.ink, sim.fire, BALANCE.bots.plans.squares)) return null;
  s.owner = -1;
  return nav.wayOf(s.trip, sim.ink, f.inInk);
}

/** The whole way as points: down from where it stands, across the land, and up to where it is going. */
function plan(sim: Sim, f: Fighter, x: number, z: number, y: number | undefined): Point[] | null {
  const nav = Nav.of(sim.level), p = f.pos;
  let down = p.y > nav.floor(p.x, p.z) + 2 ? nav.climb(p.x, p.y, p.z) ?? [] : [], up = y !== undefined && y > nav.floor(x, z) + 2 ? nav.climb(x, y, z) ?? [] : [];
  const end: Point = up.length > 0 ? { x, z, y: y! } : { x, z };
  if (down.length > 0 && nav.house(p.x, p.z) === nav.house(x, z) && up.length > 0) {
    // Inside one house only the floors in between count.
    const same = Math.min(down.length, up.length);
    down = down.slice(same); up = up.slice(same);
    return [...down.reverse(), ...up, end];
  }
  down.reverse();
  const from = down[down.length - 1] ?? p, to = up[0] ?? end;
  let across: Point[] = [to];
  if (hypot(to.x - from.x, to.z - from.z) >= 26) {
    const way = longWay(sim, nav, f, from, to);
    if (!way) return null;
    across = way;
    // A way that ends with a bridge still has the last few steps after it.
    if (across[across.length - 1]!.y !== undefined) across.push(to); else across[across.length - 1] = to;
  }
  return up.length > 0 ? [...down, ...across, ...up.slice(1), end] : [...down, ...across];
}

/**
 * Walks towards a place: a rough way over the whole map, a fine one through the next few metres, and stairs
 * if it lies on another floor. Returns the distance left. `free` leaves the view alone, for walking while aiming.
 */
export function walk(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, x: number, z: number, free = false, y?: number): number {
  const nav = Nav.of(sim.level), { tick } = sim, p = f.pos;
  const left = hypot(x - p.x, z - p.z);
  if (left < 0.35 && (y === undefined || Math.abs(y - p.y) < 1.6)) return left;

  // The long way, now and then, or when the goal has moved.
  const end = m.path[m.path.length - 1];
  if ((!end || hypot(end.x - x, end.z - z) > 3 || Math.abs((y ?? -99) - m.pathY) > 1.6 || tick - m.pathTick > 900) && tick - m.pathTick > 20) {
    const way = plan(sim, f, x, z, y);
    if (way) { m.path = way; m.pathY = y ?? -99; m.pathTick = tick; m.local.length = 0; m.localTick = -999; }
  }
  while (m.path.length > 1 && hypot(m.path[0]!.x - p.x, m.path[0]!.z - p.z) < (m.path[0]!.y !== undefined || m.path[1]!.y !== undefined ? 0.6 : 3.4)) { m.path.shift(); m.local.length = 0; m.localTick = -999; }
  const next = m.path[0] ?? { x, z };
  // Fell off the stairs, or was pushed: from the start again.
  if (next.y !== undefined && tick - m.pathTick > 60 && p.y < next.y - 3.6) { m.path.length = 0; m.pathTick = tick - 10; }

  // The short way round whatever stands close by.
  if (next.y !== undefined) { if (m.local.length === 0) { m.local = [{ x: next.x, z: next.z }]; m.localTick = tick; } }
  else if (m.local.length === 0 ? tick - m.localTick > 24 : tick - m.localTick > 150) {
    if (nav.clear(sim.ink, p.x, p.z, next.x, next.z, sim.fire)) { m.local = [{ x: next.x, z: next.z }]; m.localTick = tick; }
    else if (sim.mayPlan('local')) { m.local = nav.local(sim.ink, sim.fire, p.x, p.z, next.x, next.z); m.localTick = tick; }
  }
  while (m.local.length > 0 && hypot(m.local[0]!.x - p.x, m.local[0]!.z - p.z) < 0.55) m.local.shift();
  const to = m.local[0] ?? next, dx = to.x - p.x, dz = to.z - p.z;

  if (free) push(f, cmd, dx, dz);
  else {
    const want = yawOf(dx, dz), off = Math.abs(wrapAngle(want - f.yaw));
    look(f, cmd, m, want, f.grounded ? -0.04 : f.pitch, 0.8);
    push(f, cmd, dx, dz, off > 1.2 ? 0.5 : 1);
    if (off < 0.6 && left > 5) cmd.buttons |= Button.Sprint;
  }
  // Up onto a floor that is too high to step on to.
  if (f.grounded && tick % 12 === f.id % 12) {
    const l = hypot(dx, dz) || 1, rise = nav.floor(p.x + dx / l, p.z + dz / l) - p.y;
    if (rise > 0.5 && rise < 2.2 && !nav.solid(p.x + dx / l, p.z + dz / l)) cmd.buttons |= Button.Jump;
  }
  if (!breach(sim, f, cmd, m, dx, dz)) unstick(sim, f, cmd, m);
  return left;
}

/** Something somebody folded stands in the way: through its door, or cut one, or shoot it down. Returns whether it is busy with that. */
function breach(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, dx: number, dz: number): boolean {
  const { tick } = sim, p = f.pos, { pieces } = sim.folds;
  if (pieces.size === 0) return false;
  if (m.breach < tick) {
    // After a try that came to nothing, other ways out get a turn.
    if ((tick + f.id) % 12 !== 0 || tick - m.breach < 100) return false;
    const l = hypot(dx, dz) || 1, hit = sim.physics.castRay({ x: p.x, y: p.y + 0.9, z: p.z }, { x: dx / l, y: 0, z: dz / l }, 1.5);
    if (!hit || hit.piece < 0 || Math.abs(hit.normal.y) >= 0.5) return false;
    // A wall that would not give the last time is left for one of the others.
    const others = m.breach > 0 && m.wall === hit.piece ? [...sim.folds.near(p.x, p.z, 3.5)].filter((w) => w.kind === PANEL && w.id !== hit.piece && Math.abs(w.y - p.y) < 2) : [];
    m.wall = others.length > 0 ? others[m.rng.int(others.length)]!.id : hit.piece;
    m.breach = tick + 160;
    m.wallSide = 0;
  }
  const w = pieces.get(m.wall);
  if (!w || w.fallAt >= 0) { m.breach = -999; return false; }
  cmd.moveX = cmd.moveY = 0;
  if (f.folding >= 0) cmd.piece = -2;
  const shoot = (): void => { if (f.weapon && f.weapon.mag > 0) cmd.buttons |= Button.Fire; else m.breach = Math.min(m.breach, tick + 20); };
  if (w.kind !== PANEL) {
    // Slopes and domes are cut wherever it stands.
    if (look(f, cmd, m, yawOf(w.x - p.x, w.z - p.z), clamp(Math.atan2(w.y + 1.4 - p.y - f.eye, hypot(w.x - p.x, w.z - p.z)), -1.2, 0.6)) < 0.12) { if (w.cut === 0 && tick - m.cutTick > 30) refold(sim, f, cmd, m, w.id); else shoot(); }
    if (w.cut > 0) push(f, cmd, dx, dz);
    return true;
  }
  // Seen from the wall itself: `along` runs with it, `off` away from it.
  const yaw = (w.dir * Math.PI) / 2, c = Math.cos(yaw), s = Math.sin(yaw), along = (p.x - w.x) * c - (p.z - w.z) * s, off = (p.x - w.x) * s + (p.z - w.z) * c;
  if (m.wallSide === 0) m.wallSide = off < 0 ? -1 : 1;
  // Through, or gone somewhere else.
  if (off * m.wallSide < -0.7 || Math.abs(off) > 4.5) { m.breach = -999; m.local.length = 0; m.localTick = -999; return false; }
  const doors = COLUMNS.map(([a, b]) => (a + b) / 2), open = w.cut >= 1 && w.cut <= 3;
  const door = open ? doors[w.cut - 1]! : doors.reduce((q, x) => (Math.abs(x - along) < Math.abs(q - along) ? x : q));
  const at = (u: number, v: number): [number, number] => [w.x + u * c + v * s - p.x, w.z - u * s + v * c - p.z];
  if (open) {
    // In front of the door first, then straight through it.
    const [gx, gz] = Math.abs(along - door) > 0.22 && off * m.wallSide > 0.3 ? at(door, m.wallSide * Math.max(0.75, off * m.wallSide * 0.8)) : at(door, -m.wallSide * 1.4);
    look(f, cmd, m, yawOf(gx, gz), 0, 0.8);
    push(f, cmd, gx, gz, 0.8);
    // A second wall right behind the door: that one is next.
    if ((tick + f.id) % 15 === 0) {
      const gl = hypot(gx, gz) || 1, more = sim.physics.castRay({ x: p.x, y: p.y + 0.9, z: p.z }, { x: gx / gl, y: 0, z: gz / gl }, 1.2);
      if (more && more.piece >= 0 && more.piece !== w.id && pieces.get(more.piece)?.kind === PANEL) { m.wall = more.piece; m.wallSide = 0; m.breach = tick + 160; }
    }
    return true;
  }
  const [hx, hz] = at(door, 0), flat = hypot(hx, hz);
  if (off * m.wallSide > 3) push(f, cmd, hx, hz);
  if (look(f, cmd, m, yawOf(hx, hz), Math.atan2(w.y + 0.7 - p.y - f.eye, flat)) > 0.1) return true;
  // Anything but a door is folded shut first; a second look then cuts one.
  if (tick - m.cutTick > 24 && !refold(sim, f, cmd, m, w.id)) shoot();
  return true;
}

/** Presses the button that cuts, if the piece it means is the one it would cut. Somebody else's has to be held for a moment. */
function refold(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, id: number): boolean {
  const t = refoldTarget(sim, f);
  if (!t) return false;
  // Something nearer turned up: that one first.
  if (t.piece.id !== id) { m.wall = t.piece.id; m.wallSide = 0; }
  cmd.buttons |= Button.Refold;
  if (t.piece.owner === f.id) m.cutTick = sim.tick;
  return true;
}

/** Notices that it is getting nowhere, and tries something else each time. */
function unstick(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  const { tick } = sim, p = f.pos;
  if (tick - m.last.tick >= 36) {
    const went = hypot(p.x - m.last.x, p.z - m.last.z);
    const old = tick - m.last.tick > 60;
    m.last = { x: p.x, z: p.z, tick };
    m.stuck = went < 0.9 && !old ? m.stuck + 1 : Math.max(0, m.stuck - 1);
  }
  if (m.stuck === 0) return;
  const beat = tick - m.last.tick;
  // A hop clears a kerb, and a hop at a ledge climbs it.
  if (beat === 4 && m.stuck % 2 === 1) cmd.buttons |= Button.Jump;
  // Wedged in a crack: every way out starts with a hop.
  if (f.motion === 'air' && f.airTime < 0.3 && Math.abs(f.vel.y) < 1 && beat % 12 < 3) cmd.buttons |= Button.Jump;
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
  // Boxed in by paper, its own or somebody else's: one sheet after another has to go.
  const folded = m.stuck >= 3 ? [...sim.folds.near(p.x, p.z, 3)].filter((w) => w.fallAt < 0 && Math.abs(w.y - p.y) < 2.4) : [];
  if (m.stuck >= 4 && beat === 8 && folded.length > 0) { m.wall = folded[m.rng.int(folded.length)]!.id; m.breach = tick + 200; m.wallSide = 0; return; }
  // Walls have an answer in this world.
  if (m.stuck >= 3 && folded.length < 2 && beat === 8 && f.sheets[f.stock]! >= BALANCE.fold.cost && f.grounded) { cmd.piece = SLOPE; cmd.buttons |= Button.Place; }
  if (f.folding >= 0 && beat > 14) cmd.piece = -2;
}

/** Glides from the lamp to where it means to land. */
export function fly(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind): void {
  const p = f.pos, dx = m.drop.x - p.x, dz = m.drop.z - p.z, d = hypot(dx, dz);
  const floor = sim.level.heightAt(m.drop.x, m.drop.z), h = p.y - Math.max(floor, sim.ink.at(m.drop.x, m.drop.z)), above = p.y - sim.level.heightAt(p.x, p.z);
  // How far the plane carries from here if nothing changes. The wind helps or it does not.
  const carry = 5.3 + (sim.wind.x * dx + sim.wind.z * dz) / (d || 1) * 0.12;
  if (f.motion !== 'glide') { look(f, cmd, m, yawOf(dx, dz), -0.3); return; }
  // Too much height right above it: fold the wings, fall, and let the plane catch itself.
  if (d < 7 && above > 24 && f.glideTime > 0.6) { cmd.buttons |= Button.Jump; return; }
  const spare = h * carry - d;
  look(f, cmd, m, d < 5 ? f.yaw + 0.5 : yawOf(dx, dz), spare > 12 ? -clamp(spare / Math.max(40, d) * 0.9, 0, 0.9) : spare < -10 ? 0.1 : 0);
}
