import { BALANCE, DT, WEAPONS } from '../config/balance.ts';
import {
  approach, clamp, clamp01, copy, damp, forwardOf, lerp, rightOf, vec, wrapAngle, yawOf,
} from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { Nav } from './bots/nav.ts';
import type { Fighter } from './fighter.ts';
import type { BodyShape, MoveResult } from './physics.ts';
import type { Sim } from './sim.ts';
import { Button } from './types.ts';
import type { InputCommand } from './types.ts';

const M = BALANCE.move;
const S = BALANCE.slide;
const G = BALANCE.glide;
const B = BALANCE.body;

const fwd = vec();
const right = vec();
const wish = vec();
const moved: MoveResult = { dx: 0, dy: 0, dz: 0 };
const raised = vec();
/** Landing a little short of a ledge still counts. */
const AIR_CATCH = 0.3;
const SIDE = BALANCE.body.radius + 0.08;
const MIN_FLOOR = Math.cos((M.maxSlopeDeg * Math.PI) / 180);
const DOWN = vec(0, -1, 0);
const UP = vec(0, 1, 0);

export function bodyShape(f: Fighter): BodyShape {
  if (f.motion === 'slide') return 'slide';
  return f.crouched ? 'crouch' : 'stand';
}

export function stepMovement(sim: Sim, f: Fighter, cmd: InputCommand): void {
  const pressed = cmd.buttons & ~f.prevButtons;
  const held = cmd.buttons;

  f.sinceJump += DT;
  f.sinceLand += DT;
  f.sinceSlide += DT;
  f.sinceMantle += DT;
  f.jumpBuffer = pressed & Button.Jump ? M.jumpBuffer : Math.max(0, f.jumpBuffer - DT);

  if (f.motion === 'mantle') {
    stepMantle(f);
    settleHeights(f);
    return;
  }
  if (f.ribbon && stepRibbon(sim, f, pressed)) { settleHeights(f); return; }

  forwardOf(fwd, f.yaw, 0);
  rightOf(right, f.yaw);
  let mx = cmd.moveX, my = cmd.moveY;
  const ml = Math.hypot(mx, my);
  if (ml > 1) { mx /= ml; my /= ml; }
  wish.x = right.x * mx + fwd.x * my;
  wish.y = 0;
  wish.z = right.z * mx + fwd.z * my;
  const push = Math.min(ml, 1);

  if (f.motion === 'glide') {
    stepGlide(sim, f, cmd, pressed);
  } else {
    if (tryMantle(sim, f, my, pressed)) {
      settleHeights(f);
      return;
    }
    stepOnFoot(sim, f, cmd, pressed, held, push);
  }

  settleHeights(f);
}

function stepOnFoot(sim: Sim, f: Fighter, cmd: InputCommand, pressed: number, held: number, push: number): void {
  const v = f.vel;
  const speed = Math.hypot(v.x, v.z);
  const crouchHeld = (held & Button.Crouch) !== 0;
  const aiming = (held & Button.Aim) !== 0;
  const canGround = f.grounded || (f.airTime <= M.coyote && f.jumpedFromGround === false);

  // Sliding starts from a crouch press at speed, or by landing at speed with crouch held.
  if (f.motion !== 'slide' && f.grounded && crouchHeld && speed >= S.minEntrySpeed
    && ((pressed & Button.Crouch) !== 0 || f.sinceLand < 0.1)) {
    f.motion = 'slide';
    f.slideTime = 0;
    if (f.sinceSlide > S.boostCooldown) {
      const entry = clamp(speed * S.boost, speed, Math.max(speed, S.maxEntrySpeed));
      const k = entry / Math.max(speed, 1e-3);
      v.x *= k; v.z *= k;
    }
    sim.emit({ type: 'slide', fighter: f.id });
  }

  // Jump, with coyote time and a small buffer.
  if (f.jumpBuffer > 0 && canGround && sim.physics.fits(f.motion === 'slide' ? 'crouch' : 'stand', f.pos)) {
    const hop = f.sinceLand < M.hopPenaltyWindow && f.motion !== 'slide' ? M.hopPenalty : 1, spring = f.surface === 'pleat';
    v.y = spring ? BALANCE.match.pleatSpring : M.jumpSpeed * hop;
    if (spring) sim.emit({ type: 'spring', fighter: f.id, at: { ...f.pos } });
    f.jumpBuffer = 0;
    f.jumpedFromGround = true;
    f.grounded = false;
    f.airTime = 0;
    f.sinceJump = 0;
    if (f.motion === 'slide') f.sinceSlide = 0;
    f.motion = 'air';
    f.crouched = false;
    sim.emit({ type: 'jump', fighter: f.id });
  } else {
    // A press made too close to the ground is remembered, and opens the plane as soon as there is room.
    if (f.grounded) f.glideWish = 0;
    else if ((pressed & Button.Jump) !== 0 && f.airTime > M.coyote * 0.5) f.glideWish = G.wishTime;
    else if ((held & Button.Jump) === 0) f.glideWish = Math.max(0, f.glideWish - DT);
    // Nobody falls out of the sky at the start of a match: the plane opens by itself before the ground does.
    if (f.flight && v.y < -12 && sim.physics.castRay(f.pos, DOWN, BALANCE.flight.opensAt)) f.glideWish = Math.max(f.glideWish, DT);
    if (f.glideWish > 0 && tryOpenGlide(sim, f)) { f.glideWish = 0; f.jumpBuffer = 0; return; }
  }

  if (f.motion === 'slide') {
    stepSlide(f, crouchHeld);
  } else {
    // Stance.
    if (f.grounded) {
      if (crouchHeld) f.crouched = true;
      else if (f.crouched && sim.physics.fits('stand', f.pos)) f.crouched = false;
    }
    f.sprinting = (held & Button.Sprint) !== 0 && cmd.moveY > 0.35 && !aiming && !f.crouched
      && f.fireBuffer <= 0 && f.sinceShot > 0.18 && !f.mending;

    const top = topSpeed(f, cmd) * push;
    if (f.grounded) {
      const accel = top > 0.05 ? M.groundAccel : M.groundDecel;
      const tx = wish.x * (push > 0 ? top / push : 0);
      const tz = wish.z * (push > 0 ? top / push : 0);
      const dx = tx - v.x, dz = tz - v.z;
      const d = Math.hypot(dx, dz);
      // Speed left over from a slide or a landing bleeds off instead of snapping.
      const step = (speed > M.sprint + 0.4 ? 22 : accel) * DT;
      if (d <= step) { v.x = tx; v.z = tz; } else { v.x += (dx / d) * step; v.z += (dz / d) * step; }
    } else if (push > 0) {
      // Air control adds speed only up to a cap, but can always turn.
      const along = v.x * wish.x + v.z * wish.z;
      const add = Math.min(M.airAccel * DT, Math.max(0, Math.max(M.airMaxGain, speed) * push - along));
      v.x += wish.x * add;
      v.z += wish.z * add;
      const now = Math.hypot(v.x, v.z);
      const cap = Math.max(speed, M.airMaxGain);
      if (now > cap) { v.x *= cap / now; v.z *= cap / now; }
    }
  }

  if (f.inInk) {
    const cap = M.walk * BALANCE.ink.wadeScale;
    const now = Math.hypot(v.x, v.z);
    if (now > cap) { const k = lerp(1, cap / now, 0.25); v.x *= k; v.z *= k; }
  }

  if (!f.grounded) {
    v.y -= M.gravity * (v.y < 0 ? M.fallGravityScale : 1) * DT;
    if (v.y < -M.terminal) v.y = -M.terminal;
  }

  integrate(sim, f);
  footsteps(sim, f);
}

function topSpeed(f: Fighter, cmd: InputCommand): number {
  let top: number = f.crouched ? M.crouch : f.sprinting ? M.sprint : M.walk;
  if (cmd.moveY < -0.1) top *= M.backpedalScale;
  const w = f.weapon;
  if (f.mending) top *= BALANCE.mend.moveScale;
  if (w) top *= lerp(1, WEAPONS[w.id].adsMoveScale, f.ads);
  return top;
}

function stepSlide(f: Fighter, crouchHeld: boolean): void {
  const v = f.vel;
  f.slideTime += DT;
  let speed = Math.hypot(v.x, v.z);
  if (f.grounded) {
    // Gravity along the slope feeds the slide; friction ends it.
    v.x += f.groundNormal.x * S.slopeAccel * DT;
    v.z += f.groundNormal.z * S.slopeAccel * DT;
    speed = Math.hypot(v.x, v.z);
    const next = clamp(speed - S.friction * DT, 0, S.maxSpeed);
    if (speed > 1e-3) { v.x *= next / speed; v.z *= next / speed; }
    speed = next;
    // A little steering towards the stick.
    if (wish.x !== 0 || wish.z !== 0) {
      const have = yawOf(v.x, v.z);
      const want = yawOf(wish.x, wish.z);
      const delta = wrapAngle(want - have);
      if (Math.abs(delta) < 2) {
        const yaw = have + clamp(delta, -S.steer * DT, S.steer * DT);
        v.x = -Math.sin(yaw) * speed;
        v.z = -Math.cos(yaw) * speed;
      }
    }
  }
  if ((speed < S.exitSpeed || !crouchHeld) && f.slideTime > S.minTime) {
    f.motion = f.grounded ? 'ground' : 'air';
    f.crouched = true;
    f.sinceSlide = 0;
  }
}

/**
 * One step over open ground far from every player, without asking the physics engine: same speed, same height, a tenth
 * of the work. Returns false as soon as there is anything around that would need a closer look.
 */
function stride(sim: Sim, f: Fighter, dx: number, dz: number): boolean {
  if (f.motion !== 'ground' || f.inInk) return false;
  const { level } = sim, nav = Nav.of(level), p = f.pos, x = p.x + dx, z = p.z + dz;
  // The body is wider than the point it stands on, and a wall may begin right behind the next square.
  if (!nav.bare(x - SIDE, z - SIDE) || !nav.bare(x + SIDE, z - SIDE) || !nav.bare(x - SIDE, z + SIDE) || !nav.bare(x + SIDE, z + SIDE) || Math.abs(p.y - level.heightAt(p.x, p.z)) > 0.2) return false;
  const y = level.heightAt(x, z);
  if (Math.abs(y - p.y) > 0.3 || y < sim.ink.at(x, z) + 0.05) return false;
  for (const _ of sim.folds.near(x, z, 2.5)) return false;
  p.x = x; p.y = y; p.z = z;
  f.airTime = 0;
  const cell = sim.fire.cellAt(x, z);
  f.surface = cell >= 0 && sim.fire.dry[cell] ? 'grass' : 'paper';
  return true;
}

function integrate(sim: Sim, f: Fighter): void {
  const v = f.vel;
  const p = f.pos;
  const shape = bodyShape(f);
  const wasGrounded = f.grounded;
  const dx = v.x * DT, dz = v.z * DT;
  const dy = wasGrounded ? 0 : v.y * DT;
  const fallSpeed = -v.y;

  // Standing still costs nothing, apart from a regular look at whether the floor is still there.
  if (wasGrounded && dx === 0 && dz === 0 && !f.inInk && (sim.tick + f.id) % 4 !== 0) return;

  if (f.far && wasGrounded && stride(sim, f, dx, dz)) return;
  if (f.flight && !wasGrounded && f.brain.kind === 'bot' && Nav.of(sim.level).open(p.x, p.y, p.z)) {
    // Between the lamp and the roofs there is nothing to bump into.
    p.x += dx; p.y += dy; p.z += dz;
    f.airTime += DT;
    f.peakFall = Math.max(f.peakFall, -v.y);
    return;
  }

  const r = sim.physics.move(shape, p, dx, dy, dz, moved);
  let mx = r.dx, mz = r.dz;
  const my = r.dy;

  // Bumping into something removes the speed that was going into it.
  const want = Math.hypot(dx, dz);
  const got = Math.hypot(mx, mz);
  if (want > 1e-6 && got < want * 0.98) {
    const s = got > 1e-5 ? (Math.hypot(v.x, v.z) * clamp01(got / want)) / got : 0;
    v.x = mx * s;
    v.z = mz * s;
  }
  if (dy > 0 && my < dy * 0.4) v.y = 0;
  // Scraping down something steep is no free fall: speed that did not happen must not hurt later.
  if (dy < 0 && my > dy * 0.6) v.y = my / DT;

  const y0 = p.y;
  p.x += mx; p.z += mz;
  if (!wasGrounded) p.y += my;
  if (want > 1e-6 && !sim.physics.fits(shape, p)) {
    copy(raised, p);
    // Out of the wall again, or not into it in the first place.
    if (sim.physics.release(shape, raised)) { mx += raised.x - p.x; mz += raised.z - p.z; p.x = raised.x; p.z = raised.z; if (!wasGrounded) p.y = raised.y; }
    else { p.x -= mx; p.z -= mz; mx = mz = 0; }
  }

  // Find the floor. On foot it may be a step up or a slope down; in the air only a catch from above.
  let floor = null;
  if (v.y <= 0.01 || wasGrounded) {
    const up = wasGrounded ? (shape === 'slide' ? 0.3 : M.stepHeight) : AIR_CATCH;
    floor = sim.physics.ground(p, wasGrounded ? up : Math.max(up, y0 - p.y + 0.02), wasGrounded ? M.snap : 0.02);
    if (floor && floor.normal.y < MIN_FLOOR) {
      // Too steep to stand on: slide down along it.
      const n = floor.normal;
      const into = v.x * n.x + v.y * n.y + v.z * n.z;
      if (into < 0) { v.x -= n.x * into; v.y -= n.y * into; v.z -= n.z * into; }
      // Up on to it only as far as the head has room.
      if (p.y < floor.y) p.y += sim.physics.move(shape, p, 0, floor.y - p.y, 0, moved).dy;
      floor = null;
    }
  }

  if (floor && floor.y - p.y > 0.02) {
    // Stepping up needs headroom; without it the step is a wall.
    copy(raised, p);
    const lift = floor.y - p.y;
    const got = sim.physics.move(shape, raised, 0, lift, 0, moved).dy;
    if (got < lift - 0.02) {
      p.x -= mx; p.z -= mz;
      mx = mz = 0;
      v.x = v.z = 0;
      floor = wasGrounded ? sim.physics.ground(p, 0.1, M.snap) : null;
    }
  }

  // Deep ink carries a body up instead of closing over it.
  const surface = sim.ink.at(p.x, p.z), afloat = surface - BALANCE.flood.float;
  if (p.y < afloat && v.y < 1) {
    const lift = Math.min(afloat - p.y, BALANCE.flood.rise * DT + Math.max(0, -v.y) * DT);
    p.y += sim.physics.move(shape, p, 0, lift, 0, moved).dy;
    if (!floor || floor.y < p.y - 0.02) floor = { y: p.y, normal: UP, surface: 'ink' as const };
  }

  if (floor) {
    const rise = floor.y - p.y;
    p.y = floor.y;
    // A step pops the body up at once; the view and the model catch up over a few frames.
    const slope = -(floor.normal.x * mx + floor.normal.z * mz) / Math.max(0.4, floor.normal.y);
    const pop = rise - (wasGrounded ? slope : 0);
    if (Math.abs(pop) > 0.03) f.stepOffset = clamp(f.stepOffset - pop, -0.6, 0.6);
    copy(f.groundNormal, floor.normal);
    f.surface = floor.surface;
    f.grounded = true;
    if (!wasGrounded && land(sim, f, fallSpeed)) return;
    v.y = 0;
    f.airTime = 0;
    f.jumpedFromGround = false;
    if (f.motion === 'air') f.motion = 'ground';
    f.glideLeft = Math.min(G.charge, f.glideLeft + DT * 4);
    f.flight = false;
  } else {
    if (wasGrounded) {
      if (f.motion !== 'slide') f.motion = 'air';
      v.y = 0;
      f.jumpedFromGround = false;
    }
    // Caught between two steep things with nothing to stand on: that counts as standing, or nobody could ever leave.
    // Trembling in one spot counts as well.
    const { hung } = f, still = !wasGrounded && dy < 0 && Math.hypot(p.x - f.prevPos.x, p.y - f.prevPos.y, p.z - f.prevPos.z) < 0.004;
    if (wasGrounded || Math.hypot(p.x - hung.x, p.y - hung.y, p.z - hung.z) > 0.12) { copy(hung, p); f.wedged = 0; }
    else f.wedged += still ? DT * 3 : DT;
    if (f.wedged > 0.36) { f.wedged = 0; f.grounded = true; f.airTime = 0; f.jumpedFromGround = false; f.peakFall = 0; f.sinceLand = 9; v.y = 0; if (f.motion === 'air' || f.motion === 'glide') f.motion = 'ground'; f.flight = false; return; }
    f.grounded = false;
    f.airTime += DT;
    f.peakFall = Math.max(f.peakFall, -v.y);
  }

  const wet = p.y < surface - 0.12;
  if (wet && !f.inInk) sim.emit({ type: 'splash', fighter: f.id });
  f.inInk = wet;
}

/** Returns whether the floor threw the fighter straight back up. */
function land(sim: Sim, f: Fighter, speed: number): boolean {
  f.sinceLand = 0;
  if (f.surface === 'pleat' && speed > 5.5 && !f.crouched && f.motion !== 'slide' && f.motion !== 'glide') {
    f.vel.y = Math.min(BALANCE.match.pleatSpring, speed * 0.82);
    f.grounded = false; f.motion = 'air'; f.airTime = 1; f.jumpedFromGround = true; f.peakFall = 0;
    sim.emit({ type: 'spring', fighter: f.id, at: { ...f.pos } });
    return true;
  }
  sim.emit({ type: 'land', fighter: f.id, speed, surface: f.surface });
  const { safeSpeed, lethalSpeed } = BALANCE.fall;
  if (speed > safeSpeed && !f.inInk && f.surface !== 'ink' && f.surface !== 'pleat' && !f.flight) {
    const share = clamp01((speed - safeSpeed) / (lethalSpeed - safeSpeed));
    sim.damage(f, Math.round(200 * share), f.id, 'fall', f.pos, DOWN, false, 0);
  }
  f.peakFall = 0;
  return false;
}

function footsteps(sim: Sim, f: Fighter): void {
  if (!f.grounded || f.motion === 'slide') return;
  const speed = Math.hypot(f.vel.x, f.vel.z);
  if (speed < 0.6) { f.stepDistance = 0.4; return; }
  f.stepDistance += speed * DT;
  const stride = strideLength(speed);
  if (f.stepDistance >= stride) {
    f.stepDistance -= stride;
    f.leftFoot = !f.leftFoot;
    const loud = f.crouched ? 0.28 : f.sprinting ? 1 : 0.6;
    sim.emit({ type: 'step', fighter: f.id, surface: f.inInk ? 'ink' : f.surface, loud, left: f.leftFoot });
  }
}

/** Ground covered by one step. The run cycle uses the same number so feet do not skate. */
export function strideLength(speed: number): number {
  return lerp(0.72, 1.62, clamp01((speed - 1) / 6.4));
}

// ---------------------------------------------------------------- mantle

const probe = vec();
const top = vec();

/** Finds a ledge in front of the fighter. Returns its height above the feet, or 0. */
export function findLedge(sim: Sim, f: Fighter, dirX: number, dirZ: number, minH: number, maxH: number, out: Vec3): number {
  const p = f.pos;
  const ahead = B.radius + 0.3;
  probe.x = p.x + dirX * ahead;
  probe.y = p.y + maxH + 0.25;
  probe.z = p.z + dirZ * ahead;
  let hit = sim.physics.castRay(probe, DOWN, maxH + 0.25 - minH);
  if (!hit || hit.t < 1e-4) {
    probe.x = p.x + dirX * (B.radius + BALANCE.mantle.reach);
    probe.z = p.z + dirZ * (B.radius + BALANCE.mantle.reach);
    hit = sim.physics.castRay(probe, DOWN, maxH + 0.25 - minH);
  }
  if (!hit || hit.t < 1e-4 || hit.normal.y < 0.72) return 0;
  const height = hit.point.y - p.y;
  if (height < minH || height > maxH) return 0;
  // There has to be a face to climb, not just a floating floor further away.
  const chest = { x: p.x, y: hit.point.y - 0.1, z: p.z };
  const face = sim.physics.castRay(chest, { x: dirX, y: 0, z: dirZ }, B.radius + BALANCE.mantle.reach + 0.05);
  if (!face || Math.abs(face.normal.y) > 0.6) return 0;
  const facing = -(face.normal.x * dirX + face.normal.z * dirZ);
  if (facing < 0.55) return 0;
  out.x = p.x + dirX * (face.t + 0.24);
  out.y = hit.point.y + 0.02;
  out.z = p.z + dirZ * (face.t + 0.24);
  // Room to pull up here, and room to stand or crouch there.
  if (!sim.physics.fits('crouch', { x: p.x, y: out.y, z: p.z })) return 0;
  if (!sim.physics.fits('crouch', out)) return 0;
  return height;
}

function tryMantle(sim: Sim, f: Fighter, forward: number, pressed: number): boolean {
  if (forward < 0.3) return false;
  const l = Math.hypot(wish.x, wish.z);
  if (l < 0.3) return false;
  const jump = f.jumpBuffer > 0 || (pressed & Button.Jump) !== 0;
  const C = BALANCE.mantle;
  if (f.grounded && !jump) return false;
  if (!f.grounded && (f.vel.y > 5.4 || f.sinceMantle < 0.1)) return false;
  // From the ground, a jump press climbs what a jump would not clear cleanly.
  const minH = f.grounded ? 0.8 : 0.3;
  const maxH = f.grounded ? C.maxHeight : 1.75;
  const height = findLedge(sim, f, wish.x / l, wish.z / l, minH, maxH, top);
  if (height === 0) return false;

  f.motion = 'mantle';
  f.jumpBuffer = 0;
  f.mantle.t = 0;
  f.mantle.duration = C.baseTime + C.timePerMetre * height;
  copy(f.mantle.from, f.pos);
  copy(f.mantle.to, top);
  f.mantle.exit = Math.max(C.exitSpeed, Math.min(Math.hypot(f.vel.x, f.vel.z), M.sprint));
  f.grounded = false;
  f.sprinting = false;
  f.crouched = !sim.physics.fits('stand', top);
  f.vel.x = f.vel.y = f.vel.z = 0;
  f.peakFall = 0;
  sim.emit({ type: 'mantle', fighter: f.id, height, duration: f.mantle.duration });
  return true;
}

function stepMantle(f: Fighter): void {
  const m = f.mantle;
  m.t = Math.min(1, m.t + DT / m.duration);
  // Up first, then over.
  const up = 1 - (1 - clamp01(m.t / 0.72)) ** 2.2;
  const over = clamp01((m.t - 0.38) / 0.62) ** 1.4;
  const p = f.pos;
  p.x = lerp(m.from.x, m.to.x, over);
  p.y = lerp(m.from.y, m.to.y, up);
  p.z = lerp(m.from.z, m.to.z, over);
  if (m.t >= 1) {
    const dx = m.to.x - m.from.x, dz = m.to.z - m.from.z;
    const l = Math.hypot(dx, dz) || 1;
    f.vel.x = (dx / l) * m.exit;
    f.vel.z = (dz / l) * m.exit;
    f.vel.y = 0;
    f.motion = 'ground';
    f.grounded = true;
    f.airTime = 0;
    f.jumpedFromGround = false;
    f.sinceMantle = 0;
  }
}

// ---------------------------------------------------------------- glide

function tryOpenGlide(sim: Sim, f: Fighter): boolean {
  if (f.glideLeft < 0.15 || f.sinceMantle < 0.05) return false;
  const ground = sim.physics.castRay(f.pos, DOWN, G.minClearance);
  if (ground) return false;
  f.motion = 'glide';
  f.glideTime = 0;
  f.vel.y = Math.max(f.vel.y, G.openLift);
  f.crouched = false;
  f.sprinting = false;
  f.reloadLeft = 0;
  f.peakFall = 0;
  sim.emit({ type: 'glide', fighter: f.id, open: true });
  return true;
}

export function closeGlide(sim: Sim, f: Fighter): void {
  if (f.motion !== 'glide') return;
  f.motion = 'air';
  f.airTime = 1;
  f.jumpedFromGround = true;
  sim.emit({ type: 'glide', fighter: f.id, open: false });
}

function stepGlide(sim: Sim, f: Fighter, cmd: InputCommand, pressed: number): void {
  const v = f.vel;
  f.glideTime += DT;
  // Thrown from the lighthouse, the plane is quicker and lasts until it is down.
  const fast = f.flight ? BALANCE.flight.speed : 1;
  // High up it waits for the ground to come closer, so no height is a trap.
  const high = f.pos.y - Math.max(sim.level.heightAt(f.pos.x, f.pos.z), sim.ink.at(f.pos.x, f.pos.z)) > G.keepsAbove;
  f.glideLeft = f.flight ? G.charge : high ? f.glideLeft : Math.max(0, f.glideLeft - DT);
  const folded = f.glideTime > G.foldTime;

  // Nose down trades height for speed, nose up the other way round.
  const dive = clamp01(-f.pitch / 0.95);
  const flare = clamp01(f.pitch / 0.7);
  const speed = Math.hypot(v.x, v.z);
  const target = lerp(lerp(G.cruise, G.diveSpeed, dive), G.minSpeed, flare) * fast;
  const next = approach(speed, target, G.accel * DT * (target > speed ? 1 : 0.6));
  let heading = speed > 0.5 ? yawOf(v.x, v.z) : f.yaw;
  const steer = wrapAngle(f.yaw + cmd.moveX * -0.5 - heading);
  heading += clamp(steer, -G.turnRate * DT, G.turnRate * DT);
  v.x = -Math.sin(heading) * next;
  v.z = -Math.cos(heading) * next;
  const lift = clamp01(speed / G.cruise);
  const sink = lerp(lerp(G.sink, G.diveSink, dive), G.flareSink + (1 - lift) * 5, flare) * (f.flight ? BALANCE.flight.sink : 1);
  // Hot air carries a plane, and holds the paper stiff while it does.
  const hot = sim.lift(f.pos);
  if (hot > 0) f.glideLeft = Math.min(G.charge, f.glideLeft + DT * Math.min(1, hot * 2));
  v.y = lerp(v.y, hot * BALANCE.fire.updraft - sink, damp(folded ? 5 : 2.5, DT));

  const wx = sim.wind.x * G.windShare, wz = sim.wind.z * G.windShare;
  v.x += wx; v.z += wz;
  integrate(sim, f);
  if (f.motion === 'glide') { v.x -= wx; v.z -= wz; }

  if (f.grounded) {
    f.motion = 'ground';
    sim.emit({ type: 'glide', fighter: f.id, open: false });
    return;
  }
  const wantsOut = folded && (pressed & (Button.Jump | Button.Crouch | Button.Fire)) !== 0;
  if (wantsOut || f.glideLeft <= 0) closeGlide(sim, f);
}

// ---------------------------------------------------------------- ribbon

/** Flies out, takes hold, and reels the fighter in. Returns whether it is doing the moving. */
function stepRibbon(sim: Sim, f: Fighter, pressed: number): boolean {
  const R = BALANCE.ribbon, r = f.ribbon!, v = f.vel, p = f.pos;
  r.t += DT;
  if (f.motion !== 'reel') {
    if (r.t < r.reach) return false;
    f.motion = 'reel';
    f.grounded = f.crouched = f.sprinting = false;
    f.reloadLeft = 0;
    sim.emit({ type: 'ribbon', fighter: f.id, phase: 'hold', at: { x: r.x, y: r.y, z: r.z } });
  }
  const dx = r.x - p.x, dy = r.y - 0.7 - p.y, dz = r.z - p.z, d = Math.hypot(dx, dy, dz) || 1;
  const pull = (have: number, to: number): number => approach(have, (to / d) * R.speed, R.accel * DT);
  v.x = pull(v.x, dx); v.y = pull(v.y, dy); v.z = pull(v.z, dz);
  const m = sim.physics.move('crouch', p, v.x * DT, v.y * DT, v.z * DT, moved), went = Math.hypot(m.dx, m.dy, m.dz);
  p.x += m.dx; p.y += m.dy; p.z += m.dz;
  const stuck = r.t > r.reach + 0.12 && went < 0.25 * Math.hypot(v.x, v.y, v.z) * DT;
  const jump = (pressed & Button.Jump) !== 0;
  if (d > R.release && !stuck && !jump && r.t < R.longest) return true;
  // Let go with a hop, so that a ledge just above is within reach.
  f.ribbon = null;
  f.motion = 'air'; f.airTime = 1; f.jumpedFromGround = true; f.peakFall = 0; f.jumpBuffer = 0; f.sinceMantle = 9;
  v.x *= 0.55; v.z *= 0.55; v.y = Math.max(v.y * 0.4, dy > -1.5 || jump ? R.hop : 0);
  sim.emit({ type: 'ribbon', fighter: f.id, phase: 'end', at: { x: r.x, y: r.y, z: r.z } });
  return true;
}

// ---------------------------------------------------------------- shared

function settleHeights(f: Fighter): void {
  const eye = f.motion === 'slide' ? B.slideEye : f.crouched ? B.crouchEye : B.standEye;
  const height = f.motion === 'slide' ? B.slideHeight : f.crouched ? B.crouchHeight : B.standHeight;
  const k = damp(17, DT);
  f.eye = lerp(f.eye, eye, k);
  f.height = lerp(f.height, height, k);
  f.stepOffset = Math.abs(f.stepOffset) < 1e-3 ? 0 : f.stepOffset * (1 - damp(15, DT));
  f.shoulderT = lerp(f.shoulderT, f.shoulder, damp(14, DT));
}
