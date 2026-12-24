import { BALANCE, DT, TEMPERS } from '../../config/balance.ts';
import { TAU, hypot, yawOf } from '../../core/math.ts';
import type { Fighter } from '../fighter.ts';
import { PANEL } from '../pieceShapes.ts';
import type { Sim } from '../sim.ts';
import { Button } from '../types.ts';
import type { InputCommand } from '../types.ts';
import type { Contact, Mind, Panic } from './mind.ts';
import { look, push } from './steer.ts';

const N = BALANCE.bots.nerve;

/** What each temperament tends to do when its nerve goes, likeliest first. */
const BREAKS: Readonly<Record<Mind['temper'], readonly [Panic, Panic]>> = {
  hunter: ['rush', 'spray'], builder: ['box', 'run'], scavenger: ['run', 'spray'], survivor: ['run', 'freeze'],
};

/** Takes stock of what has happened to it since the last look. `gap` is the time in between. */
export function feel(sim: Sim, f: Fighter, m: Mind, gap: number): void {
  const T = TEMPERS[m.temper], now = f.health + f.laminate, lost = Math.max(0, m.strength - now), { tick } = sim;
  m.strength = now;
  const attackers = f.sinceHurt < 2 ? m.contacts.filter((c) => tick - Math.max(c.seen, c.heard) < 90).length : 0;
  m.nerve = Math.min(1, m.nerve + N.heals * gap);
  // Good judgement is also knowing that one hit is not the end.
  m.nerve -= (lost * N.hit * (1.4 - 0.6 * m.skill.judgement) + (f.alight > 0 ? N.burning * gap : 0) + Math.max(0, attackers - 1) * N.crowd * gap) / T.steady;
  if (m.nerve > N.breaks || tick < m.steadyUntil) { m.nerve = Math.max(0.02, m.nerve); return; }
  m.steadyUntil = tick + N.rest / DT;
  m.nerve = 0.45;
  // Those who play better keep their head more often.
  if (m.rng.next() > N.chance * (1.5 - m.skill.judgement)) return;
  const kind = BREAKS[m.temper][m.rng.next() < 0.65 ? 0 : 1];
  const foe = m.contacts.find((c) => c.id === m.target);
  // Away from the trouble, more or less. Nobody checks what lies that way.
  const away = foe ? yawOf(f.pos.x - foe.x, f.pos.z - foe.z) : m.rng.range(0, TAU);
  m.panic = { kind, until: tick + m.rng.range(N.lasts[0], N.lasts[1]) / DT, yaw: away + m.rng.signed() * 0.9 };
  sim.emit({ type: 'panic', fighter: f.id, kind });
}

/** Acts without thinking. Returns false once it has come to its senses. */
export function lose(sim: Sim, f: Fighter, cmd: InputCommand, m: Mind, c: Contact | null): boolean {
  const { tick } = sim, p = m.panic;
  if (!p) return false;
  if (tick >= p.until) { m.panic = null; if (f.folding >= 0) cmd.piece = -2; return false; }
  // However frightened, nobody shelters in ink.
  if (f.inInk && (p.kind === 'box' || p.kind === 'freeze')) p.kind = 'run';
  const left = (p.until - tick) * DT;
  const hop = f.grounded && (tick + f.id) % 38 < 2;
  switch (p.kind) {
    case 'freeze':
      cmd.buttons |= Button.Crouch;
      if (left < 0.6) p.kind = 'run';
      return true;
    case 'box':
      // Sheets all round, whether or not they are where the shots come from.
      if (f.sheets[f.stock]! < BALANCE.fold.cost) { p.kind = 'run'; return true; }
      spin(f, cmd, m);
      return true;
    case 'run': {
      if (f.folding >= 0) cmd.piece = -2;
      look(f, cmd, m, p.yaw + Math.sin(tick * 0.09 + f.id) * 0.35, 0, 1.2);
      cmd.moveY = 1;
      cmd.buttons |= Button.Sprint | (hop ? Button.Jump : 0);
      return true;
    }
    default: {
      // Runs at them, or stands and strafes, with the trigger held down either way.
      if (!c) { p.kind = 'run'; return true; }
      const dx = c.x - f.pos.x, dz = c.z - f.pos.z, far = hypot(dx, dz);
      const wild = Math.sin(tick * 0.31 + f.id) * 0.1 + Math.sin(tick * 0.13) * 0.08;
      look(f, cmd, m, yawOf(dx, dz) + wild, Math.atan2(c.y + 1.1 - f.pos.y - f.eye, far) + wild * 0.4, 1.3);
      if (p.kind === 'rush') { if (far > 3) push(f, cmd, dx, dz); } else push(f, cmd, dz * m.side, -dx * m.side);
      if (hop) cmd.buttons |= Button.Jump;
      if (f.weapon && f.weapon.mag > 0) cmd.buttons |= Button.Fire; else cmd.buttons |= Button.Reload;
      return true;
    }
  }
}

/** Turns on the spot with the fold button held, which puts a wall on every side. */
export function spin(f: Fighter, cmd: InputCommand, m: Mind): void {
  cmd.lookYaw = m.skill.turn * DT * m.side;
  cmd.lookPitch = -f.pitch * 0.2;
  cmd.piece = PANEL;
  cmd.buttons |= Button.Place;
}
