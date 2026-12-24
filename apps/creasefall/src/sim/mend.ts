import { BALANCE, DT, WEAPONS } from '../config/balance.ts';
import type { Fighter } from './fighter.ts';
import type { Sim } from './sim.ts';
import { Button } from './types.ts';
import type { InputCommand } from './types.ts';

const M = BALANCE.mend, B = BALANCE.body;

/** Rack places behind the three weapons of a match: laminate, then paste. */
export const SLEEVE_SLOT = 3, PASTE_SLOT = 4;

export const canSleeve = (f: Fighter): boolean => f.sleeves > 0 && f.laminate < B.maxLaminate;
export const canPaste = (f: Fighter): boolean => f.pastes > 0 && f.health < B.maxHealth;

/**
 * Putting on laminate and pasting tears. Pressing 4 or 5 starts it, and so does Reload when there is
 * nothing to reload. Firing, folding or picking a weapon stops it at once, and nothing is used up.
 * Returns whether the hands are busy.
 */
export function stepMend(sim: Sim, f: Fighter, cmd: InputCommand): boolean {
  const pressed = cmd.buttons & ~f.prevButtons;
  const pockets = f.slots.length <= SLEEVE_SLOT;
  if (f.mending) {
    const again = pockets && cmd.slot === (f.mending === 'sleeve' ? SLEEVE_SLOT : PASTE_SLOT);
    const other = cmd.slot >= 0 && !again;
    if (pressed & (Button.Fire | Button.Place | Button.Gadget) || cmd.piece >= 0 || other || again || f.motion === 'glide' || f.motion === 'mantle' || f.motion === 'reel' || f.folding >= 0) {
      stop(sim, f, 'cancel');
      if (again) cmd.slot = -1;
      if (!other) return false;
    } else {
      f.mendLeft -= DT;
      if (f.mendLeft > 0) return true;
      if (f.mending === 'sleeve') { f.sleeves--; f.laminate = Math.min(B.maxLaminate, f.laminate + M.sleeve); } else { f.pastes--; f.health = Math.min(B.maxHealth, f.health + M.paste); }
      stop(sim, f, 'end');
      return false;
    }
  }
  const w = f.weapon;
  const idle = (pressed & Button.Reload) !== 0 && (!w || (f.reloadLeft <= 0 && (w.mag >= WEAPONS[w.id].magazine || (f.refills[w.id] <= 0 && !f.infiniteReserve))));
  // Tears first when it is bad, laminate first when it is not.
  const best = canPaste(f) && (f.health <= 50 || !canSleeve(f)) ? 'paste' : canSleeve(f) ? 'sleeve' : null;
  const want = pockets && cmd.slot === SLEEVE_SLOT ? (canSleeve(f) ? 'sleeve' : null) : pockets && cmd.slot === PASTE_SLOT ? (canPaste(f) ? 'paste' : null) : idle ? best : null;
  if (!want || f.motion === 'glide' || f.motion === 'mantle' || f.motion === 'reel') return false;
  f.mending = want;
  f.mendLeft = want === 'sleeve' ? M.sleeveTime : M.pasteTime;
  f.reloadLeft = 0;
  if (f.folding >= 0) f.folding = -1;
  sim.emit({ type: 'mend', fighter: f.id, what: want, phase: 'start', duration: f.mendLeft });
  return true;
}

function stop(sim: Sim, f: Fighter, phase: 'end' | 'cancel'): void {
  sim.emit({ type: 'mend', fighter: f.id, what: f.mending!, phase, duration: 0 });
  f.mending = null;
  f.mendLeft = 0;
}
