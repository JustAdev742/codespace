import { BALANCE, DT, STOCKS } from '../config/balance.ts';
import { approach } from '../core/math.ts';
import type { Piece } from './build.ts';
import type { Fighter } from './fighter.ts';
import { leanAt } from './flood.ts';
import type { Sim } from './sim.ts';

const B = BALANCE.blotter, W = BALANCE.wet;
/** Ticks between two rounds of soaking. */
const EVERY = 6;
const STEP = EVERY * DT;

/** A sheet of blotting paper on the ground: ink inside its circle is drunk up while it lasts. */
export interface Blot { id: number; owner: number; x: number; y: number; z: number; left: number }

/** The ink: how high it stands, where it is held off, and what it has soaked. */
export class Ink {
  level: number;
  /** Away from this point it stands higher, by `lean` metres per metre. Flat ink has no lean. */
  readonly centre = { x: 0, z: 0 };
  lean = 0;
  prevLean = 0;
  /** What a second of wading costs. */
  damage: number = BALANCE.ink.damagePerSecond;
  /** One tick ago, for drawing. */
  prev: number;
  readonly blots: Blot[] = [];
  /** The highest it stood lately. Ground below this is still wet. */
  peak: number;
  peakTick = 0;
  /** Thick blotting paper that is part of the land. */
  readonly pads: ReadonlyArray<{ x: number; y: number; z: number; r: number }>;
  private nextId = 1;
  private readonly sim: Sim;

  constructor(sim: Sim) { this.sim = sim; this.level = this.prev = this.peak = sim.level.inkLevel; this.pads = sim.level.pieces.filter((p) => p.look === 'pad').map((p) => ({ x: p.x, y: p.y + p.sy / 2, z: p.z, r: p.sx / 2 + 1 })); }

  /** How much higher than over its centre it stands at a place. */
  lift(x: number, z: number): number { return this.lean === 0 ? 0 : leanAt(this.lean, Math.hypot(x - this.centre.x, z - this.centre.z)); }

  /** Height of the ink's surface at a place. Far below where something is drinking it. */
  at(x: number, z: number): number {
    const level = this.level + this.lift(x, z);
    for (const b of this.blots) if ((b.x - x) ** 2 + (b.z - z) ** 2 < B.radius * B.radius && level < b.y + B.height) return -1e6;
    for (const p of this.pads) if ((p.x - x) ** 2 + (p.z - z) ** 2 < p.r * p.r && level < p.y + BALANCE.ink.padHolds) return -1e6;
    return level;
  }

  /** Lays a blotter at a fighter's feet: everything in reach is dry at once and stays so while it drinks. */
  blot(f: Fighter, y: number): Blot {
    const { sim } = this;
    const b: Blot = { id: this.nextId++, owner: f.id, x: f.pos.x, y, z: f.pos.z, left: B.life };
    this.blots.push(b);
    for (const p of sim.folds.pieces.values()) if (p.wet > 0 && this.reaches(b, p)) { p.wet = 0; sim.folds.touch(p); }
    sim.fire.dryOut(b.x, b.z, B.radius);
    for (const o of sim.fighters) if (Math.hypot(o.pos.x - b.x, o.pos.z - b.z) < B.radius && Math.abs(o.pos.y - y) < B.height) o.soaked = 0;
    sim.emit({ type: 'blot', fighter: f.id, id: b.id, at: { x: b.x, y, z: b.z }, radius: B.radius });
    return b;
  }

  private reaches(b: Blot, p: Piece): boolean { return Math.hypot(p.x - b.x, p.z - b.z) < B.radius + 1 && Math.abs(p.y + 1.6 - b.y) < B.height; }

  /** Whether ink stands around the lowest part of a piece. */
  inInk(p: Piece): boolean { return this.at(p.x, p.z) > p.low + 0.05; }

  step(): void {
    const { sim, blots } = this;
    this.prev = this.level;
    this.prevLean = this.lean;
    if (this.level >= this.peak) { this.peak = this.level; this.peakTick = sim.tick; }
    else if ((sim.tick - this.peakTick) * DT > W.grassDry) this.peak = this.level;
    for (let i = blots.length - 1; i >= 0; i--) {
      const b = blots[i]!;
      b.left -= DT;
      if (b.left > 0) continue;
      blots.splice(i, 1);
      sim.emit({ type: 'blotGone', id: b.id, at: { x: b.x, y: b.y, z: b.z } });
    }
    if (sim.tick % EVERY === 0) this.soak();
  }

  private soak(): void {
    const { folds } = this.sim;
    for (const p of folds.pieces.values()) {
      const deep = this.inInk(p);
      if (!deep && p.wet === 0 && p.wick === 0) continue;
      const held = blotted(this.blots, p, this.reaches);
      const goal = held ? 0 : deep ? 1 : p.wick;
      p.wick = 0;
      const was = p.wet;
      p.wet = approach(p.wet, goal, STEP / (goal > p.wet ? STOCKS[p.stock].soak : held ? 0.6 : W.dry));
      if (p.wet !== was) {
        // Redrawn in steps small enough not to be seen as steps.
        if (Math.floor(p.wet * 24) !== Math.floor(was * 24) || p.wet === goal) folds.touch(p);
        if (p.wet >= 1 && was < 1) this.sim.emit({ type: 'soaked', piece: p.id, stock: p.stock, at: folds.middle(p) });
      }
    }
    // Ink climbs from a soaked sheet into whatever stands on it.
    for (const p of folds.pieces.values()) {
      if (p.wet < 0.9 || !this.inInk(p)) continue;
      for (const q of folds.neighbours(p)) if (q.y > p.y + 1) q.wick = W.wicks;
    }
  }

  /** Back to where it stood at the start. */
  reset(): void {
    this.level = this.prev = this.peak = this.sim.level.inkLevel;
    this.lean = this.prevLean = 0;
    this.blots.length = 0;
  }

  digest(add: (n: number) => void): void { add(this.level); add(this.lean); for (const b of this.blots) { add(b.x); add(b.z); add(b.left); } }
}

const blotted = (blots: readonly Blot[], p: Piece, reaches: (b: Blot, p: Piece) => boolean): boolean => blots.some((b) => reaches(b, p));
