import { BALANCE, DT, STOCKS } from '../config/balance.ts';
import type { Stock } from '../config/balance.ts';
import { rayStart, makeRig } from './aim.ts';
import type { Rig } from './aim.ts';
import type { CutTarget } from './build.ts';
import type { Fighter } from './fighter.ts';
import type { Sim } from './sim.ts';
import { Button } from './types.ts';
import type { InputCommand, PieceKind } from './types.ts';
import { fighterRig } from './weapons.ts';

const F = BALANCE.fold;
const rig = makeRig();

/** What refolding would act on right now, for the rules and for the preview. */
export function refoldTarget(sim: Sim, f: Fighter, r?: Rig): CutTarget | null {
  if (!f.here || f.motion === 'glide' || sim.folds.pieces.size === 0) return null;
  const g = r ?? fighterRig(sim, f, rig);
  const start = rayStart(g);
  const from = { x: g.cam.x + g.forward.x * start, y: g.cam.y + g.forward.y * start, z: g.cam.z + g.forward.z * start };
  const wall = sim.physics.castRay(from, g.forward, F.refoldReach + 3);
  return sim.folds.aimed(from, g.forward, g.pivot, F.refoldReach, wall ? wall.t : F.refoldReach + 3);
}

function leave(sim: Sim, f: Fighter): void {
  if (f.folding < 0) return;
  f.folding = -1;
  f.equipLeft = Math.max(f.equipLeft, F.exit);
  f.fireBuffer = 0;
  // A trigger still held from placing pieces must not become a shot.
  f.triggerSpent = true;
  sim.emit({ type: 'stance', fighter: f.id, piece: -1 });
}

/** Handles the folding side of a command. Returns whether a sheet is in hand, which keeps the weapon down. */
export function stepFolding(sim: Sim, f: Fighter, cmd: InputCommand): boolean {
  const pressed = cmd.buttons & ~f.prevButtons;
  f.foldWait -= DT;
  if (!(cmd.buttons & Button.Fire)) f.triggerSpent = false;

  const swap = cmd.piece >= 0 && cmd.piece < 4 && f.folding !== cmd.piece;
  if (swap) {
    if (f.folding < 0) f.triggerSpent = (cmd.buttons & Button.Fire) !== 0;
    f.folding = cmd.piece;
    f.foldWait = 0;
    sim.emit({ type: 'stance', fighter: f.id, piece: cmd.piece });
  } else if (f.folding >= 0 && (cmd.piece === -2 || cmd.slot >= 0 || pressed & (Button.Aim | Button.Next | Button.Prev))) leave(sim, f);

  if (pressed & Button.Stock || (f.folding >= 0 && pressed & Button.Reload)) {
    f.stock = ((f.stock + 1) % STOCKS.length) as Stock;
    sim.emit({ type: 'sheet', fighter: f.id, stock: f.stock });
  }
  stepRefold(sim, f, cmd, pressed);
  if (f.folding < 0) return false;

  const tap = pressed & Button.Place || (swap && cmd.buttons & Button.Place) || (pressed & Button.Fire && !f.triggerSpent);
  const held = cmd.buttons & Button.Place || (cmd.buttons & Button.Fire && !f.triggerSpent);
  if (tap) f.foldWait = 0;
  if (held && f.foldWait <= 1e-6 && f.motion !== 'glide' && f.motion !== 'mantle' && f.motion !== 'reel') {
    const made = sim.folds.fold(f, f.folding as PieceKind);
    if (typeof made === 'string') {
      if (tap) sim.emit({ type: 'nofold', fighter: f.id, why: made });
    } else {
      f.foldWait = F.interval;
      f.sinceFold = 0;
    }
  }
  return true;
}

function stepRefold(sim: Sim, f: Fighter, cmd: InputCommand, pressed: number): void {
  f.sinceFold += DT;
  if (!(cmd.buttons & Button.Refold) || f.motion === 'glide' || f.motion === 'mantle') { f.refoldPiece = -1; f.refoldTime = 0; return; }
  if (pressed & Button.Refold) {
    const t = refoldTarget(sim, f);
    f.refoldTime = 0;
    f.refoldPiece = t ? t.piece.id : -1;
    if (t && t.piece.owner === f.id) {
      if (!sim.folds.cut(t.piece, t.cut, f.id)) sim.emit({ type: 'nofold', fighter: f.id, why: 'blocked' });
      f.sinceFold = 0;
      f.refoldPiece = -1;
    }
    return;
  }
  // Somebody else's piece takes a moment, during which it has to stay in reach and in view.
  if (f.refoldPiece < 0) return;
  const t = refoldTarget(sim, f);
  if (!t || t.piece.id !== f.refoldPiece) { f.refoldPiece = -1; f.refoldTime = 0; return; }
  f.refoldTime += DT;
  f.sinceFold = 0;
  if (f.refoldTime < F.refoldOthers) return;
  sim.folds.cut(t.piece, t.cut, f.id);
  f.refoldPiece = -1;
  f.refoldTime = 0;
}
