import { BALANCE, DT } from '../config/balance.ts';
import { DEG, clamp, lerp, wrapAngle, yawOf } from '../core/math.ts';
import { thinkBot } from './bots/bot.ts';
import type { Fighter } from './fighter.ts';
import { BURNING } from './fire.ts';
import { refoldTarget } from './folding.ts';
import type { Sim } from './sim.ts';
import { Button } from './types.ts';
import type { InputCommand } from './types.ts';

/**
 * Practice partners for the yard. They act only through commands, like a player, so they obey the
 * same movement, reload and recoil rules. Full opponents arrive in stage 5 on the same interface.
 */
export function think(sim: Sim, f: Fighter, cmd: InputCommand): void {
  cmd.moveX = 0; cmd.moveY = 0; cmd.lookYaw = 0; cmd.lookPitch = 0; cmd.buttons = 0; cmd.slot = -1; cmd.piece = -1;
  if (!f.alive) return;
  const b = f.brain;
  switch (b.kind) {
    case 'player':
    case 'still':
      return;
    case 'bot':
      thinkBot(sim, f, cmd, b.mind);
      return;
    case 'decoy':
      pretend(f, cmd, b);
      return;
    case 'strafe': {
      b.t += DT;
      if (f.pos.x > b.maxX) b.dir = -1;
      if (f.pos.x < b.minX) b.dir = 1;
      // Facing the firing line (+Z), the fighter's right is world -X.
      cmd.moveX = -b.dir;
      if (b.jumps) {
        const beat = b.t % 4.2;
        if (beat < DT * 1.5) cmd.buttons |= Button.Jump;
        if (beat > 2.2 && beat < 3) cmd.buttons |= Button.Crouch;
      }
      return;
    }
    case 'sparrer':
      spar(sim, f, cmd, b);
  }
}

/** A decoy runs on, stops, and looks about as if it had heard something. */
function pretend(f: Fighter, cmd: InputCommand, b: Extract<Fighter['brain'], { kind: 'decoy' }>): void {
  const D = BALANCE.decoy, age = D.life - b.left;
  b.left -= DT;
  if (f.away) return;
  if (age < D.run) {
    cmd.moveY = 1;
    cmd.buttons |= Button.Sprint;
    if (Math.floor(age * 1.4) !== Math.floor((age - DT) * 1.4) && age > 0.5) cmd.buttons |= Button.Jump;
    return;
  }
  const beat = (age - D.run) * 0.9 + f.id, look = b.yaw + Math.sin(beat) * 1.3;
  cmd.lookYaw = clamp(wrapAngle(look - f.yaw), -3 * DT, 3 * DT);
  cmd.moveX = Math.sin(beat * 1.7) > 0.2 ? 1 : Math.sin(beat * 1.7) < -0.2 ? -1 : 0;
  if (Math.sin(beat * 0.6) > 0.75) cmd.buttons |= Button.Crouch;
}

function spar(sim: Sim, f: Fighter, cmd: InputCommand, b: Extract<Fighter['brain'], { kind: 'sparrer' }>): void {
  const y = BALANCE.yard;
  if (!b.active) return;
  // On fire, nothing else matters: away from the flames, up to speed, and down onto the ground.
  if (f.alight > 0) {
    let ax = -sim.wind.x, az = -sim.wind.z;
    sim.fire.each(f.pos.x, f.pos.z, 4, (i, d) => { if (sim.fire.state[i] === BURNING) { const w = 6 / Math.max(d, 0.5); ax += (f.pos.x - sim.fire.xOf(i)) * w; az += (f.pos.z - sim.fire.zOf(i)) * w; } });
    const off = wrapAngle(yawOf(ax, az) - f.yaw), quick = 9 * DT;
    cmd.lookYaw = clamp(off, -quick, quick);
    if (Math.abs(off) < 0.7) { cmd.moveY = 1; cmd.buttons |= Button.Sprint; if (Math.hypot(f.vel.x, f.vel.z) > BALANCE.slide.minEntrySpeed + 0.3 || f.motion === 'slide') cmd.buttons |= Button.Crouch; }
    return;
  }
  const foe = sim.fighters.find((o) => o.brain.kind === 'player' && o.alive);
  if (!foe) { b.seen = 0; return; }

  const dx = foe.pos.x - f.pos.x, dz = foe.pos.z - f.pos.z;
  const d = Math.hypot(dx, dz);
  const eye = { x: f.pos.x, y: f.pos.y + f.eye, z: f.pos.z };
  const sees = d < y.sparrerRange && sim.physics.clear(eye, { x: foe.pos.x, y: foe.pos.y + foe.eye - 0.15, z: foe.pos.z });
  b.seen = sees ? b.seen + DT : Math.max(0, b.seen - DT * 2);

  const wantYaw = yawOf(dx, dz) + b.errYaw;
  const dy = foe.pos.y + foe.height * 0.6 - eye.y;
  const wantPitch = Math.atan2(dy, d) + b.errPitch;
  if (sees) {
    const turn = 5.5 * DT;
    cmd.lookYaw = clamp(wrapAngle(wantYaw - f.yaw), -turn, turn);
    cmd.lookPitch = clamp(wantPitch - f.pitch, -turn, turn);
  }

  b.sideT -= DT;
  if (b.sideT <= 0) { b.side = sim.rng.int(3) - 1; b.sideT = sim.rng.range(0.6, 1.5); }
  // Stay near the assigned post, or drift back to it.
  const hx = f.home.x - f.pos.x, hz = f.home.z - f.pos.z;
  const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
  if (Math.hypot(hx, hz) > 3.2) {
    const l = Math.hypot(hx, hz);
    cmd.moveX = (hx * c - hz * s) / l;
    cmd.moveY = (-hx * s - hz * c) / l;
  } else if (sees) {
    cmd.moveX = b.side;
  }

  // Stung, it folds a wall between you, then cuts itself a window to shoot from.
  if (sees && f.sinceHurt < 0.3 && f.sinceFold > 5 && f.reloadLeft <= 0) {
    cmd.piece = 0;
    cmd.buttons |= Button.Place;
    return;
  }
  if (f.folding >= 0 && f.sinceFold > 0.2) cmd.piece = -2;
  if (!sees && f.folding < 0 && f.sinceFold > 1.4 && f.sinceFold < 1.4 + DT * 2) {
    const t = refoldTarget(sim, f);
    if (t && t.cut > 0 && t.piece.owner === f.id) cmd.buttons |= Button.Refold;
  }

  b.pause -= DT;
  if (sees && b.seen > y.sparrerReaction && b.pause <= 0 && f.reloadLeft <= 0) {
    if (b.burst <= 0) {
      b.burst = y.sparrerBurst;
      const err = y.sparrerErrorDeg * DEG * lerp(0.7, 1.5, clamp(d / y.sparrerRange, 0, 1));
      b.errYaw = sim.rng.signed() * err;
      b.errPitch = sim.rng.signed() * err * 0.6;
    }
    cmd.buttons |= Button.Fire | Button.Aim;
    if (f.sinceShot < DT * 1.5) {
      b.burst--;
      if (b.burst <= 0) b.pause = y.sparrerPause * sim.rng.range(0.8, 1.4);
    }
  }
}
