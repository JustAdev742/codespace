import { BALANCE, DT } from '../config/balance.ts';
import { clamp, clamp01, lerp, smoothstep } from '../core/math.ts';
import type { Hill } from './island/plan.ts';
import type { Sim } from './sim.ts';
import type { Level } from './types.ts';

const F = BALANCE.flood;
/** Distance between the points the land is measured at. */
const GRID = 12;

/** One position of the ink: how high it stands over the last hill, and how steeply it leans towards it. */
export interface Line { base: number; lean: number }
export type FloodStage = 'calm' | 'rise' | 'sink';

/** Height of a line above its own base at a distance from the last hill. */
export const leanAt = (lean: number, distance: number): number => lean * clamp(distance - F.core, 0, F.reach);

/**
 * Plans where the ink will stand after each phase. The first job is a fixed share of dry land per phase,
 * so that every hill gives the same pace; the lean only decides which land that is.
 */
export function planFlood(level: Level, hill: Hill): Line[] {
  const { bounds: b, heightAt } = level;
  const land: Array<{ h: number; d: number }> = [];
  for (let z = b.z0 + GRID / 2; z < b.z1; z += GRID) for (let x = b.x0 + GRID / 2; x < b.x1; x += GRID) {
    const h = heightAt(x, z);
    if (h > 0.3) land.push({ h, d: Math.hypot(x - hill.x, z - hill.z) });
  }
  // Lean just hard enough that every other summit is under while this hill still stands well clear.
  let need: number = F.leanMin;
  for (const p of land) if (p.d > hill.radius) need = Math.max(need, (p.h - hill.height * F.clears) / (p.d - F.core));
  const full = Math.min(need * 1.04, F.leanMax);
  const lines: Line[] = [];
  let last = 0;
  for (const [n, phase] of F.phases.entries()) {
    const lean = full * phase.lean, hi = hill.height - 1.2;
    let lo = last;
    // From the last but one on, nothing but the hill itself may stay dry: nobody should pick the wrong island.
    if (n >= F.phases.length - 2) for (const p of land) if (p.d > hill.radius) lo = Math.max(lo, p.h - leanAt(lean, p.d) + 0.4);
    const over = land.map((p) => p.h - leanAt(lean, p.d)).sort((p, q) => q - p);
    const base = clamp(over[Math.min(over.length - 1, Math.floor(over.length * phase.dry))]!, Math.min(lo, hi), hi);
    lines.push({ base, lean });
    last = base;
  }
  return lines;
}

/** The closing ink, phase by phase: known, then moving, and in the end over the last hill too. */
export class Flood {
  readonly hill: Hill;
  readonly lines: Line[];
  phase = 0;
  stage: FloodStage = 'calm';
  /** Seconds until the stage changes. */
  left: number;
  private sinking = 0;
  private readonly now: Line = { base: 0, lean: 0 };

  constructor(sim: Sim, hill: Hill) {
    this.hill = hill;
    this.lines = planFlood(sim.level, hill);
    this.left = F.phases[0].hold;
    sim.ink.centre.x = hill.x; sim.ink.centre.z = hill.z;
    sim.ink.damage = F.calm;
  }

  /** Where the ink is heading next, for the map. After the last phase there is nowhere left. */
  get next(): Line | null { return this.stage === 'sink' ? null : this.lines[this.phase] ?? null; }

  start(sim: Sim): void { sim.emit({ type: 'flood', phase: 0, stage: 'calm', seconds: this.left }); }

  step(sim: Sim): void {
    this.left -= DT;
    const { ink } = sim;
    if (this.stage === 'sink') {
      if (this.left > 0) return;
      this.sinking += DT;
      ink.level += (F.sinkSpeed + F.sinkGain * this.sinking) * DT;
      return;
    }
    const spec = F.phases[this.phase]!, to = this.lines[this.phase]!;
    if (this.stage === 'calm') {
      if (this.left > 0) return;
      this.stage = 'rise'; this.left = spec.rise;
      this.now.base = ink.level; this.now.lean = ink.lean;
      ink.damage = spec.damage;
      sim.emit({ type: 'flood', phase: this.phase, stage: 'rise', seconds: this.left });
      return;
    }
    const k = smoothstep(0, 1, clamp01(1 - this.left / spec.rise));
    ink.level = lerp(this.now.base, to.base, k);
    ink.lean = lerp(this.now.lean, to.lean, k);
    if (this.left > 0) return;
    this.phase++;
    const more = F.phases[this.phase];
    this.stage = more ? 'calm' : 'sink';
    this.left = more ? more.hold : F.sinkWait;
    sim.emit({ type: 'flood', phase: Math.min(this.phase, F.phases.length - 1), stage: this.stage, seconds: this.left });
  }

  /** Height the ink reaches at a place, from each phase on. */
  after(phase: number, x: number, z: number): number {
    const n = this.lines[phase];
    return n ? n.base + leanAt(n.lean, Math.hypot(x - this.hill.x, z - this.hill.z)) : Infinity;
  }

  /** Height the ink will reach at a place once the coming phase is done. */
  nextAt(x: number, z: number): number {
    return this.stage === 'sink' ? Infinity : this.after(this.phase, x, z);
  }
}

/** Seconds from the start until the last hill begins to sink. */
export const floodLength = (): number => F.phases.reduce((s, p) => s + p.hold + p.rise, 0) + F.sinkWait;
