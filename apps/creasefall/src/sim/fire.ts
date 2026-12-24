import { BALANCE, DT, STOCKS } from '../config/balance.ts';
import { clamp01, hypot } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Piece } from './build.ts';
import type { Fighter } from './fighter.ts';
import type { Sim } from './sim.ts';
import type { Level } from './types.ts';

const F = BALANCE.fire;
const EVERY = Math.round(F.interval / DT);
const C = F.cell;

export const FRESH = 0, BURNING = 1, BURNT = 2;
/** Neighbours of a square of ground: column, row, and how much of the heat reaches that far. */
const AROUND = [-1, 0, 1].flatMap((r) => [-1, 0, 1].map((c) => [c, r, 1 / hypot(c, r)] as const)).filter(([c, r]) => c !== 0 || r !== 0);

const surveyed = new WeakMap<Level, { dry: Uint8Array; ground: Float32Array }>();
/** What the ground is like square by square. It never changes, so a rematch does not measure it again. */
function survey(level: Level, cols: number, rows: number): { dry: Uint8Array; ground: Float32Array } {
  const had = surveyed.get(level);
  if (had) return had;
  const dry = new Uint8Array(cols * rows), ground = new Float32Array(cols * rows);
  for (let i = 0; i < dry.length; i++) {
    const x = level.bounds.x0 + ((i % cols) + 0.5) * C, z = level.bounds.z0 + (Math.floor(i / cols) + 0.5) * C;
    dry[i] = level.dryAt(x, z) ? 1 : 0;
    ground[i] = level.heightAt(x, z);
  }
  const made = { dry, ground };
  surveyed.set(level, made);
  return made;
}

/**
 * Fire over ground and folded pieces, by one rule: every flame warms what lies next to it, more so
 * downwind and uphill, and whatever has taken enough heat catches. Wet things never do.
 */
export class Fire {
  readonly cols: number;
  readonly rows: number;
  readonly x0: number;
  readonly z0: number;
  /** Per square: whether it can burn at all, its height, and where it is between fresh and ash. */
  readonly dry: Uint8Array;
  readonly ground: Float32Array;
  readonly state: Uint8Array;
  /** Tick a burning square caught, or a burnt one went out. */
  readonly since: Int32Array;
  private readonly heat: Float32Array;
  private readonly heatTick: Int32Array;
  private readonly by: Int16Array;
  private readonly driedTick: Int32Array;
  readonly burning: number[] = [];
  private readonly ash: number[] = [];
  readonly pieces = new Set<Piece>();
  /** Changes whenever a square of ground looks different. */
  version = 0;
  private readonly sim: Sim;
  private readonly spread = new Float64Array(8);

  constructor(sim: Sim) {
    this.sim = sim;
    const { bounds: b } = sim.level;
    this.x0 = b.x0; this.z0 = b.z0;
    this.cols = Math.ceil((b.x1 - b.x0) / C); this.rows = Math.ceil((b.z1 - b.z0) / C);
    const n = this.cols * this.rows;
    const { dry, ground } = survey(sim.level, this.cols, this.rows);
    this.dry = dry; this.ground = ground; this.state = new Uint8Array(n);
    this.heat = new Float32Array(n);
    this.since = new Int32Array(n); this.heatTick = new Int32Array(n);
    this.driedTick = new Int32Array(n).fill(-1);
    this.by = new Int16Array(n).fill(-1);
  }

  xOf(i: number): number { return this.x0 + ((i % this.cols) + 0.5) * C; }
  zOf(i: number): number { return this.z0 + (Math.floor(i / this.cols) + 0.5) * C; }

  /** Square under a point, or -1 outside the ground. */
  cellAt(x: number, z: number): number {
    const c = Math.floor((x - this.x0) / C), r = Math.floor((z - this.z0) / C);
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : r * this.cols + c;
  }

  /** Under the ink, or not yet dry since it was. */
  wetCell(i: number): boolean {
    const g = this.ground[i]!, { ink } = this.sim;
    // Compared against the ink as if it stood level, so a leaning flood follows the same rule.
    const x = this.xOf(i), z = this.zOf(i), flat = g - ink.lift(x, z);
    return flat < ink.peak && (g < ink.at(x, z) || (flat >= ink.level ? this.driedTick[i]! <= ink.peakTick : false));
  }

  dryOut(x: number, z: number, radius: number): void { this.each(x, z, radius, (i) => { this.driedTick[i] = this.sim.tick; }); }

  /** Dry grass that could still be lit here, and grass on fire here. */
  fuelAt(x: number, z: number): boolean { const i = this.cellAt(x, z); return i >= 0 && this.dry[i] === 1 && this.state[i] === FRESH && !this.wetCell(i); }
  burnsAt(x: number, z: number): boolean { const i = this.cellAt(x, z); return i >= 0 && this.state[i] === BURNING; }

  /** Whether anything burns in the few metres around, by a quick look. */
  burnsNear(x: number, z: number): boolean { return this.burnsAt(x, z) || this.burnsAt(x + 3, z + 1) || this.burnsAt(x - 3, z - 1) || this.burnsAt(x - 1, z + 3) || this.burnsAt(x + 1, z - 3); }

  /** Calls back for every square whose middle lies within a circle. */
  each(x: number, z: number, radius: number, go: (i: number, d: number) => void): void {
    const c0 = Math.max(0, Math.floor((x - radius - this.x0) / C)), c1 = Math.min(this.cols - 1, Math.floor((x + radius - this.x0) / C));
    const r0 = Math.max(0, Math.floor((z - radius - this.z0) / C)), r1 = Math.min(this.rows - 1, Math.floor((z + radius - this.z0) / C));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const i = r * this.cols + c, d = hypot(this.xOf(i) - x, this.zOf(i) - z);
      if (d <= radius) go(i, d);
    }
  }

  // ------------------------------------------------------------- catching

  /** Some grass needs a little more heat than the next, so a front never runs in straight lines. */
  private limit(i: number): number { return 0.8 + 0.4 * ((((Math.imul(i, 0x27d4eb2d) ^ (i >>> 3)) >>> 0) % 1000) / 1000); }

  /** Adds heat to a square of ground. It catches once it has taken enough. */
  warm(i: number, amount: number, by: number): void {
    if (i < 0 || this.state[i] !== FRESH || !this.dry[i] || amount <= 0) return;
    const tick = this.sim.tick;
    this.heat[i] = Math.max(0, this.heat[i]! - (tick - this.heatTick[i]!) * DT * F.cooling) + amount;
    this.heatTick[i] = tick;
    if (this.heat[i]! >= this.limit(i)) this.lightCell(i, by);
  }

  lightCell(i: number, by: number): boolean {
    if (i < 0 || this.state[i] !== FRESH || !this.dry[i] || this.wetCell(i)) return false;
    this.state[i] = BURNING; this.since[i] = this.sim.tick; this.by[i] = by; this.heat[i] = 0;
    this.burning.push(i);
    this.version++;
    this.sim.emit({ type: 'ignite', piece: -1, by, at: { x: this.xOf(i), y: this.ground[i]!, z: this.zOf(i) } });
    return true;
  }

  warmPiece(p: Piece, amount: number, by: number): void {
    const s = STOCKS[p.stock], tick = this.sim.tick;
    if (!s.burns || p.litAt >= 0 || amount <= 0 || p.wet > F.dampLimit) return;
    p.heat = Math.max(0, p.heat - (tick - p.heatTick) * DT * F.cooling) + amount * s.catches;
    p.heatTick = tick;
    if (p.heat >= 1) this.lightPiece(p, by);
  }

  lightPiece(p: Piece, by: number): boolean {
    if (!STOCKS[p.stock].burns || p.litAt >= 0 || p.wet > F.dampLimit || !this.sim.folds.pieces.has(p.id)) return false;
    p.litAt = this.sim.tick; p.litBy = by; p.heat = 0;
    this.pieces.add(p);
    this.sim.folds.touch(p);
    this.sim.emit({ type: 'ignite', piece: p.id, by, at: this.sim.folds.middle(p) });
    return true;
  }

  /** Burning wax lands: dry grass and paper close to it catch at once. */
  ignite(at: Vec3, radius: number, by: number, direct = -1): void {
    const { folds, ink } = this.sim;
    if (at.y < ink.at(at.x, at.z) + 0.15) return;
    this.each(at.x, at.z, radius * 0.7, (i) => { if (Math.abs(this.ground[i]! - at.y) < 2) this.lightCell(i, by); });
    for (const p of [...folds.pieces.values()]) if (p.id === direct || folds.distance(p, at) < radius * 0.5) this.lightPiece(p, by);
  }

  // ------------------------------------------------------------- going out

  /** Puts a square out. Grass that had barely caught can burn again; the rest is ash. */
  douseCell(i: number, wet: boolean): void {
    if (this.state[i] !== BURNING) return;
    this.burning.splice(this.burning.indexOf(i), 1);
    const young = (this.sim.tick - this.since[i]!) * DT < F.grassBurn * 0.25;
    this.state[i] = young ? FRESH : BURNT;
    this.since[i] = this.sim.tick;
    if (!young) this.ash.push(i);
    this.version++;
    this.sim.emit({ type: 'douse', piece: -1, at: { x: this.xOf(i), y: this.ground[i]!, z: this.zOf(i) }, wet });
  }

  dousePiece(p: Piece, wet: boolean): void {
    if (p.litAt < 0) return;
    p.char = charOf(p, this.sim.tick);
    p.litAt = -1; p.heat = 0;
    this.pieces.delete(p);
    this.sim.folds.touch(p);
    this.sim.emit({ type: 'douse', piece: p.id, at: this.sim.folds.middle(p), wet });
  }

  /** Forgets a piece that is gone. */
  drop(p: Piece): void { this.pieces.delete(p); }

  /** Everything out and all grass fresh again. */
  clear(): void {
    for (const i of this.burning) this.state[i] = FRESH;
    for (const i of this.ash) this.state[i] = FRESH;
    this.burning.length = this.ash.length = 0;
    for (const p of [...this.pieces]) this.dousePiece(p, false);
    this.version++;
  }

  /** Grass that burnt this long ago comes back. */
  regrow(seconds: number): void {
    const old = this.sim.tick - seconds / DT;
    for (let n = this.ash.length - 1; n >= 0; n--) {
      const i = this.ash[n]!;
      if (this.since[i]! > old) continue;
      this.state[i] = FRESH; this.heat[i] = 0;
      this.ash[n] = this.ash[this.ash.length - 1]!;
      this.ash.pop();
      this.version++;
    }
  }

  // ------------------------------------------------------------- what others feel

  /** Whose fire is touching a body, or null. -1 is nobody's in particular. */
  touching(f: Fighter): number | null {
    const { pos } = f, i = this.cellAt(pos.x, pos.z);
    if (i >= 0 && this.state[i] === BURNING && pos.y < this.ground[i]! + F.flameHeight) return this.by[i]!;
    for (const p of this.pieces) {
      if (Math.abs(p.x - pos.x) > 3.2 || Math.abs(p.z - pos.z) > 3.2 || p.y > pos.y + 2.4 || p.y < pos.y - 4) continue;
      const { folds } = this.sim, reach = BALANCE.body.radius + F.touch;
      for (const up of [0.1, f.height * 0.6]) if (folds.distance(p, { x: pos.x, y: pos.y + up, z: pos.z }) < reach) return p.litBy;
    }
    return null;
  }

  /** How strongly hot air rises here, 0-1. */
  updraft(at: Vec3): number {
    if (this.burning.length === 0 && this.pieces.size === 0) return 0;
    let sum = 0;
    const share = (y: number): number => (at.y > y ? clamp01(1 - (at.y - y) / F.updraftHeight) : 0);
    this.each(at.x, at.z, 5, (i) => { if (this.state[i] === BURNING) sum += share(this.ground[i]!) * 0.2; });
    for (const p of this.pieces) if (hypot(p.x - at.x, p.z - at.z) < 5) sum += share(p.y) * 0.4;
    return clamp01(sum);
  }

  /** Smoke at a point, 0-1. It climbs from a flame and leans with the wind, as it does on screen. */
  private smokeAt(x: number, y: number, z: number): number {
    const { wind } = this.sim, i = this.cellAt(x, z), g = i < 0 ? 0 : this.ground[i]!, h = y - g;
    let thick = 0;
    if (h > 0 && h < F.smokeHeight && this.burning.length > 0) {
      const t = h / F.smokeRise, sx = x - wind.x * t, sz = z - wind.z * t;
      if (this.burnsAt(sx, sz)) thick += 0.7;
      if (this.burnsAt(sx + C, sz)) thick += 0.3;
      if (this.burnsAt(sx - C, sz)) thick += 0.3;
      if (this.burnsAt(sx, sz + C)) thick += 0.3;
      if (this.burnsAt(sx, sz - C)) thick += 0.3;
    }
    if (this.pieces.size > 0) for (const p of this.pieces) {
      const t = (y - p.y) / F.smokeRise;
      if (t > -0.3 && t * F.smokeRise < F.smokeHeight && hypot(x - p.x - wind.x * t, z - p.z - wind.z * t) < 2.4) thick += 0.6;
    }
    return Math.min(1, thick) * clamp01(1.25 - h / F.smokeHeight);
  }

  /** A box around everything that burned at the last measure, and the version of the fire it was measured at. */
  private readonly box = { x0: 0, z0: 0, x1: 0, z1: 0, version: -1, tick: -1 };
  /** Whether the line between two points keeps clear of all fire, and of everywhere its smoke could drift. */
  private awayFromSmoke(a: Vec3, b: Vec3): boolean {
    const { box, burning } = this, { tick, wind } = this.sim;
    if (box.tick !== tick || box.version !== this.version) {
      box.x0 = box.z0 = Infinity; box.x1 = box.z1 = -Infinity; box.tick = tick; box.version = this.version;
      const add = (x: number, z: number): void => { if (x < box.x0) box.x0 = x; if (x > box.x1) box.x1 = x; if (z < box.z0) box.z0 = z; if (z > box.z1) box.z1 = z; };
      for (let n = 0; n < burning.length; n++) add(this.xOf(burning[n]!), this.zOf(burning[n]!));
      for (const p of this.pieces) add(p.x, p.z);
    }
    const drift = F.smokeHeight / F.smokeRise, dx = Math.abs(wind.x) * drift + C * 2, dz = Math.abs(wind.z) * drift + C * 2;
    return Math.max(a.x, b.x) < box.x0 - dx || Math.min(a.x, b.x) > box.x1 + dx || Math.max(a.z, b.z) < box.z0 - dz || Math.min(a.z, b.z) > box.z1 + dz;
  }

  /** Whether there is so much smoke between two points that nobody could make somebody out through it. */
  hides(a: Vec3, b: Vec3): boolean {
    if (this.burning.length + this.pieces.size < 3 || this.awayFromSmoke(a, b)) return false;
    const l = hypot(b.x - a.x, b.y - a.y, b.z - a.z), n = Math.ceil(l / 1.5);
    let sum = 0;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      sum += this.smokeAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t) * (l / n);
      if (sum > F.smokeBlocks) return true;
    }
    return false;
  }

  // ------------------------------------------------------------- spreading

  step(): void {
    if (this.sim.tick % EVERY !== 0 || (this.burning.length === 0 && this.pieces.size === 0)) return;
    const { x, z } = this.sim.wind;
    AROUND.forEach(([c, r, share], n) => { this.spread[n] = share * Math.exp(F.windPower * (x * c + z * r) * share); });
    this.stepGround();
    this.stepPieces();
  }

  private readonly round: number[] = [];
  private stepGround(): void {
    const { sim, cols, rows, burning } = this;
    const { tick, folds } = sim;
    // Whatever catches during this round waits for the next one.
    const round = this.round;
    round.length = 0;
    for (let n = 0; n < burning.length; n++) round.push(burning[n]!);
    for (let n = 0; n < round.length; n++) {
      const i = round[n]!, age = (tick - this.since[i]!) * DT;
      if (age >= F.grassBurn) {
        burning.splice(burning.indexOf(i), 1);
        this.state[i] = BURNT; this.since[i] = tick;
        this.ash.push(i);
        this.version++;
        continue;
      }
      if (this.wetCell(i)) { this.douseCell(i, true); continue; }
      const power = Math.min(1, age / 0.7) * F.interval, g = this.ground[i]!, by = this.by[i]!;
      const c = i % cols, r = Math.floor(i / cols);
      for (let k = 0; k < 8; k++) {
        const dc = AROUND[k]![0], dr = AROUND[k]![1];
        if (c + dc < 0 || c + dc >= cols || r + dr < 0 || r + dr >= rows) continue;
        const j = i + dr * cols + dc;
        if (this.state[j] === FRESH && this.dry[j]) this.warm(j, F.grassToGrass * power * this.spread[k]! * Math.exp(F.climbPower * (this.ground[j]! - g)), by);
      }
      if (folds.pieces.size === 0) continue;
      const x = this.xOf(i), z = this.zOf(i), at = { x, y: g + 0.5, z };
      for (const p of folds.near(x, z, 3)) {
        if (p.litAt >= 0 || !STOCKS[p.stock].burns || p.y > g + 1.6 || folds.distance(p, at) > 1.5) continue;
        this.warmPiece(p, F.grassToPiece * power * this.push(p.x - x, p.z - z, 0), by);
      }
    }
  }

  private stepPieces(): void {
    const { sim } = this, { tick, folds } = sim;
    for (const p of [...this.pieces]) {
      if (p.litAt < 0 || !folds.pieces.has(p.id)) { this.pieces.delete(p); continue; }
      if (p.wet > F.dampLimit) { this.dousePiece(p, true); continue; }
      const s = STOCKS[p.stock], age = (tick - p.litAt) * DT, by = p.litBy;
      p.hp -= (s.max / s.burn) * F.interval;
      if (p.hp <= 0 || charOf(p, tick) >= 1) { folds.remove(p, 'burnt', by); continue; }
      const power = Math.min(1, age / 0.9) * F.interval;
      for (const q of folds.neighbours(p)) this.warmPiece(q, F.pieceToPiece * power * this.push(q.x - p.x, q.z - p.z, q.y - p.y), by);
      const under = this.cellAt(p.x, p.z);
      if (under < 0 || p.low > this.ground[under]! + 1) continue;
      this.each(p.x, p.z, 2.9, (i) => { this.warm(i, F.pieceToGrass * power * this.push(this.xOf(i) - p.x, this.zOf(i) - p.z, 0), by); });
    }
  }

  /** How much more, or less, heat goes that way because of the wind and the climb. */
  private push(dx: number, dz: number, dy: number): number {
    const l = hypot(dx, dz), { wind } = this.sim;
    return Math.exp((l > 0.1 ? F.windPower * ((wind.x * dx + wind.z * dz) / l) : 0) + F.climbPower * Math.max(-3, Math.min(3, dy)));
  }

  digest(add: (n: number) => void): void {
    for (const i of this.burning) { add(i); add(this.since[i]!); }
    add(this.ash.length);
    for (const p of this.pieces) add(p.id);
  }
}

/** How much of a piece is ash, 0-1. */
export const charOf = (p: Piece, tick: number): number => (p.litAt < 0 ? p.char : Math.min(1, p.char + ((tick - p.litAt) * DT) / STOCKS[p.stock].burn));
