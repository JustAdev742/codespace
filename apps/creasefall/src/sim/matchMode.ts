import { BALANCE, DT, TEMPERS } from '../config/balance.ts';
import type { Difficulty, PlaceId } from '../config/balance.ts';
import { TAU, clamp01, hypot, yawOf } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import { castNames } from './bots/names.ts';
import { castTempers, makeMind } from './bots/mind.ts';
import { Nav } from './bots/nav.ts';
import type { Point } from './bots/nav.ts';
import { meet } from './bots/senses.ts';
import type { Fighter } from './fighter.ts';
import { Flood, floodLength } from './flood.ts';
import { HILLS, LANDMARKS, LIGHTHOUSE, SITES, placeAt } from './island/plan.ts';
import type { Interactable, Mode, Sim } from './sim.ts';
import { Button } from './types.ts';

const M = BALANCE.match, G = BALANCE.flight;
const COPIES = 10;

export interface MatchOptions { bots: number; difficulty: Difficulty; /** Fixes the last hill, for tests. */ hill?: number; /** Leaves the player out: a field of bots alone. */ watch?: boolean }

/** A full match: out of the lamp, onto the island, and the last one folded wins. */
export class MatchMode implements Mode {
  readonly interactables: Interactable[] = [];
  player!: Fighter;
  flood!: Flood;
  readonly options: MatchOptions;
  /** Everybody who takes part, without decoys. */
  readonly field: Fighter[] = [];
  /** How many are still in it. */
  left = 0;
  winner = -1;
  over = false;
  /** Seconds since the match was decided. */
  sinceOver = 0;
  /** Whoever burst a decoy shows on its owner's map for a while. */
  readonly revealed = new Map<number, { id: number; until: number }>();

  constructor(options: MatchOptions) { this.options = options; }

  start(sim: Sim): void {
    const rng = new Rng(sim.seed ^ 0x6d617463), { spawn } = sim.level, { bots, difficulty } = this.options;
    const hill = HILLS[this.options.hill ?? rng.int(HILLS.length)]!;
    this.flood = new Flood(sim, hill);
    const player = sim.spawn('You', { kind: 'player' }, spawn.x, spawn.y, spawn.z, rng.range(0, TAU));
    this.player = player;
    if (this.options.watch) { player.alive = false; player.away = true; } else this.field.push(player);
    const names = castNames(rng, bots), tempers = castTempers(rng, bots);
    for (let n = 0; n < bots; n++) {
      const drop = this.dropFor(sim, rng, TEMPERS[tempers[n]!].crowds);
      const mind = makeMind(rng.int(0x7fffffff), tempers[n]!, difficulty, drop, Math.round(rng.range(G.earliest + 0.3, 6) / DT));
      this.field.push(sim.spawn(names[n]!, { kind: 'bot', mind }, spawn.x, spawn.y, spawn.z, yawOf(drop.x - spawn.x, drop.z - spawn.z) + rng.signed() * 0.25));
    }
    for (const f of this.field) {
      f.laminate = 0;
      f.slots = [null, null, null];
      f.sheets = [...BALANCE.loot.startSheets] as [number, number, number];
      f.away = f.grounded = true;
      f.motion = 'ground';
    }
    for (let n = 0; n < COPIES; n++) {
      const c = sim.spawn('', { kind: 'decoy', owner: -1, left: 0, yaw: 0 }, 0, -500, 0, 0);
      c.away = true;
    }
    this.left = this.field.length;
    sim.loot.fill(placeAt);
    this.flood.start(sim);
  }

  private readonly near = new Map<string, Point[]>();
  /** Somewhere open next to loot: mostly at a landmark, sometimes at one of the stops between. */
  private dropFor(sim: Sim, rng: Rng, crowds: number): Point {
    const nav = Nav.of(sim.level), spots = sim.level.spots ?? [];
    const at = rng.next() < crowds ? LANDMARKS[rng.int(LANDMARKS.length)]! : { ...SITES[rng.int(SITES.length)]!, radius: 22 };
    let near = this.near.get(`${at.x},${at.z}`);
    if (!near) this.near.set(`${at.x},${at.z}`, (near = spots.filter((s) => hypot(s.x - at.x, s.z - at.z) < at.radius && s.y < sim.level.heightAt(s.x, s.z) + 1.8)));
    for (let n = 0; n < 40; n++) {
      const s = near.length > 0 ? near[rng.int(near.length)]! : at, a = rng.range(0, TAU), r = rng.range(1, 9), x = s.x + Math.cos(a) * r, z = s.z + Math.sin(a) * r;
      if (!nav.solid(x, z) && nav.floor(x, z) > 0.6) return { x, z };
    }
    return { x: at.x, z: at.z };
  }

  step(sim: Sim): void {
    // While most are still in the air there is time to look the land over.
    Nav.of(sim.level).warm(100);
    for (const f of this.field) if (f.away && f.alive) this.hold(sim, f);
    this.flood.step(sim);
    this.stepCopies(sim);
    const down = this.field.filter((f) => !f.alive && f.tally.place === 0);
    if (down.length > 0) {
      // Whoever goes in the same instant shares the place.
      const place = this.left - down.length + 1;
      this.left -= down.length;
      for (const f of down) this.out(sim, f, place);
    }
    if (this.over) { this.sinceOver += DT; return; }
    if (this.left > 1) { if (sim.tick % 60 === 0) this.thinOut(sim); return; }
    // The last two can go down in the same instant; then whoever held out by health would be a coin toss, and nobody wins.
    this.over = true;
    const last = this.field.find((f) => f.alive);
    this.winner = last ? last.id : -1;
    if (last) { last.tally.place = 1; last.tally.outAt = sim.tick; }
    sim.emit({ type: 'over', winner: this.winner });
  }

  /** In the lamp: look around, then leave. */
  private hold(sim: Sim, f: Fighter): void {
    const t = sim.tick * DT, pressed = f.command.buttons & (Button.Jump | Button.Fire);
    if (!((pressed && t >= G.earliest) || t >= G.latest)) return;
    const s = sim.level.spawn, dx = -Math.sin(f.yaw), dz = -Math.cos(f.yaw), { yaw, pitch } = f;
    f.place(s.x + dx * 7.4, s.y + LIGHTHOUSE.lamp - LIGHTHOUSE.cap, s.z + dz * 7.4, yaw);
    f.pitch = f.prevPitch = Math.min(0.1, pitch);
    f.away = f.grounded = false;
    f.flight = true;
    f.motion = 'glide';
    f.glideTime = 0;
    f.vel.x = dx * G.throw; f.vel.z = dz * G.throw; f.vel.y = G.throwUp;
    f.prevButtons = f.command.buttons;
    sim.emit({ type: 'launch', fighter: f.id });
  }

  private out(sim: Sim, f: Fighter, place: number): void {
    f.tally.place = place;
    f.tally.outAt = sim.tick;
    const by = f.report ? sim.fighters[f.report.by] : undefined;
    if (by && by !== f && by.brain.kind !== 'decoy') by.tally.defeats++;
    sim.loot.spill(f);
    sim.emit({ type: 'out', fighter: f.id, by: f.report?.by ?? -1, cause: f.report?.cause ?? 'fall', place: f.tally.place, left: this.left });
  }

  private stepCopies(sim: Sim): void {
    for (const c of sim.fighters) {
      const b = c.brain;
      if (b.kind !== 'decoy' || c.away || (c.alive && b.left > 0)) continue;
      const by = c.alive ? -1 : c.report?.by ?? -1;
      if (by >= 0 && by !== b.owner) this.revealed.set(b.owner, { id: by, until: sim.tick + BALANCE.decoy.reveals / DT });
      sim.emit({ type: 'decoy', fighter: b.owner, decoy: c.id, phase: 'gone', by, at: { ...c.pos } });
      c.alive = true; c.away = true; c.report = null; c.motion = 'air';
      c.place(0, -500, 0, 0);
    }
  }

  /** Bots feel a hit the way a player does: roughly from where. */
  hurt(target: Fighter, source: Fighter | null): void {
    if (target.brain.kind !== 'bot' || !source || source === target) return;
    const m = target.brain.mind, d = hypot(source.pos.x - target.pos.x, source.pos.z - target.pos.z);
    const c = meet(m, source.id, 0);
    if (c.visible) return;
    const blur = Math.min(12, d * 0.14);
    c.x = source.pos.x + m.rng.signed() * blur; c.y = source.pos.y; c.z = source.pos.z + m.rng.signed() * blur; c.vx = c.vz = 0;
    c.heard = Math.max(c.heard, m.noiseTick); c.notice = Math.max(c.notice, 0.6);
  }

  foldCost(f: Fighter): number { return BALANCE.fold.cost * (this.place(f) === 'corrugate' ? M.corrugateCost : 1); }
  place(f: { pos: { x: number; z: number } }): PlaceId { return placeAt(f.pos.x, f.pos.z); }

  /** The oldest pieces that nobody is near come down first when the island fills up. */
  private thinOut(sim: Sim): void {
    let extra = sim.folds.pieces.size - M.maxPieces;
    if (extra <= 0) return;
    for (const p of [...sim.folds.pieces.values()]) {
      if (extra <= 0) break;
      if (this.field.some((f) => f.here && hypot(f.pos.x - p.x, f.pos.z - p.z) < 60)) continue;
      sim.folds.remove(p, 'cleared', -1);
      extra--;
    }
  }

  /**
   * How many are left, against how many there usually are with the ink this high. A field thins out by the same share every
   * minute, and comes down to the last few when the last hill does.
   */
  crowd(sim: Sim): number {
    const all = this.field.length, usual = all * Math.pow(Math.min(1, BALANCE.bots.last / all), Math.min(1, (sim.tick * DT) / floodLength()));
    return this.left / Math.max(1, usual);
  }

  /** Whom the screen follows once the player is out, or -1. The rest of the island is worked out around them. */
  watching = -1;
  far(sim: Sim, f: Fighter, was: boolean): boolean {
    const near = this.watching >= 0 ? sim.fighters[this.watching]! : this.options.watch ? null : this.player;
    if (!near) return true;
    if (near === f) return false;
    return hypot(f.pos.x - near.pos.x, f.pos.z - near.pos.z) > (was ? BALANCE.bots.near : BALANCE.bots.far);
  }

  /** How tense things are, 0-1, for the music. */
  heat(sim: Sim): number {
    const f = this.flood, player = this.player, last = clamp01((f.phase + (f.stage === 'rise' ? 0.5 : 0)) / 6);
    const wet = clamp01(1 - (player.pos.y - sim.ink.at(player.pos.x, player.pos.z)) / 6);
    return clamp01(0.12 + last * 0.6 + (this.left <= 5 ? 0.15 : 0) + wet * 0.2);
  }

  interact(): void {}
  discStruck(points: number): number { return points; }
  discMissed(): void {}
}
