import type RAPIER from '@dimforge/rapier3d-compat';
import { BALANCE, DT, STOCKS, WEAPONS } from '../config/balance.ts';
import type { Stock, WeaponId } from '../config/balance.ts';
import { DEG, TAU, clamp, clamp01, hypot, lerp, vec } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Fighter } from './fighter.ts';
import type { BodyShape, Plate } from './physics.ts';
import { BRIDGE, DOME, PANEL, SLOPE, cutAt, pieceSheets } from './pieceShapes.ts';
import type { P3 } from './pieceShapes.ts';
import type { Sim } from './sim.ts';
import type { FoldWhy, Gone, PieceKind } from './types.ts';

const F = BALANCE.fold;
const C = F.cell, H = F.level;
/** Grid steps for each quarter turn of the view: -Z, -X, +Z, +X. */
export const DIRS: ReadonlyArray<readonly [number, number]> = [[0, -1], [-1, 0], [0, 1], [1, 0]];

/**
 * A place on the grid. Squares are shared by the whole world, storeys are not: `j` counts storeys from
 * `foldBase` in steps of 1/32, so that a structure can start from whatever ground it stands on.
 */
export interface Spot { kind: PieceKind; i: number; j: number; k: number; dir: number }
const FINE = 32;
const fine = (j: number): number => (Math.round(j * FINE) + 0) / FINE;

/** One folded piece standing in the world. */
export interface Piece extends Spot {
  readonly id: number;
  readonly owner: number;
  readonly stock: Stock;
  cut: number;
  hp: number;
  /** Damage taken so far, for drawing wear while the piece is still gaining strength. */
  hurt: number;
  born: number;
  /** Tick of the last hit and of the last refold. */
  hitTick: number;
  cutTick: number;
  readonly grounded: boolean;
  /** Tick at which an unsupported piece lets go, or -1. */
  fallAt: number;
  /** 0 dry to 1 soaked, and how far ink climbs in from below. */
  wet: number;
  wick: number;
  /** Heat taken so far, tick it caught or -1, who lit it, and the ash it had before that. */
  heat: number;
  heatTick: number;
  litAt: number;
  litBy: number;
  char: number;
  /** Lowest point that is above ground. Ink that reaches it soaks the piece. */
  readonly low: number;
  colliders: RAPIER.Collider[];
  readonly x: number; readonly y: number; readonly z: number; readonly yaw: number;
  /** Bumps whenever something about it changes that is worth redrawing. */
  version: number;
}

export interface FoldTarget extends Spot { ok: boolean; why: FoldWhy | null }
export interface CutTarget { piece: Piece; cut: number; distance: number }

/** Grid keys pack a kind and three small signed numbers into one safe integer. */
const pack = (type: number, i: number, j: number, k: number): number => ((Math.round((j + 64) * FINE) * 4096 + i + 2048) * 4096 + k + 2048) * 8 + type;
const squareKey = (i: number, k: number): number => (i + 2048) * 4096 + k + 2048;
const ALONG_X = 0, ALONG_Z = 1, COLUMN = 2, FACE_X = 3, FACE_Z = 4, FLOOR = 5, VOLUME = 6;

/** The grid edge on side `dir` of a square: which way it runs, and its own coordinates. */
const edgeOf = (i: number, k: number, dir: number): readonly [number, number, number] =>
  dir === 0 ? [ALONG_X, i, k] : dir === 2 ? [ALONG_X, i, k + 1] : dir === 1 ? [ALONG_Z, i, k] : [ALONG_Z, i + 1, k];

/** Two pieces can never share a slot. */
export function slotKey(s: Spot): number {
  if (s.kind === PANEL) { const [a, i, k] = edgeOf(s.i, s.k, s.dir); return pack(a === ALONG_X ? FACE_X : FACE_Z, i, s.j, k); }
  return pack(s.kind === BRIDGE ? FLOOR : VOLUME, s.i, s.j, s.k);
}

/** Everything on the grid that a piece touches. Two pieces hold each other up when they share any of it. */
export function anchors(s: Spot, cut: number): number[] {
  const out: number[] = [];
  const edge = (dir: number, level: number): void => { const [a, i, k] = edgeOf(s.i, s.k, dir); out.push(pack(a, i, level, k)); };
  const face = (dir: number): void => { const [a, i, k] = edgeOf(s.i, s.k, dir); out.push(pack(a === ALONG_X ? FACE_X : FACE_Z, i, s.j, k)); };
  if (s.kind === PANEL) {
    const [a, i, k] = edgeOf(s.i, s.k, s.dir);
    out.push(pack(a, i, s.j, k), pack(COLUMN, i, s.j, k), pack(COLUMN, a === ALONG_X ? i + 1 : i, s.j, a === ALONG_X ? k : k + 1));
    face(s.dir);
    // A low wall has no upper edge left to carry anything.
    if (cut !== 7) out.push(pack(a, i, s.j + 1, k));
  } else if (s.kind === BRIDGE) {
    for (let d = 0; d < 4; d++) if (cut < 2 || (cut - 2 + s.dir) % 4 !== d) edge(d, s.j);
  } else if (s.kind === SLOPE) {
    edge((s.dir + 2) % 4, s.j); edge((s.dir + 1) % 4, s.j); edge((s.dir + 3) % 4, s.j);
    edge(s.dir, s.j + 1);
    for (let d = 0; d < 4; d++) face(d);
  } else for (let d = 0; d < 4; d++) { edge(d, s.j); face(d); }
  return out;
}

export const quadrant = (yaw: number): number => ((Math.round((yaw / TAU) * 4) % 4) + 4) % 4;

const SURFACE = ['card', 'foil', 'vellum'] as const;
const NONE: readonly Piece[] = [];

/** Everything anybody has folded: where it goes, how strong it is, what holds it up. */
export class Folds {
  readonly pieces = new Map<number, Piece>();
  private readonly slots = new Map<number, Piece>();
  /** The same pieces by the square they were folded in. */
  private readonly squares = new Map<number, Piece[]>();
  private readonly touching = new Map<number, Piece[]>();
  private readonly soil = new Map<number, boolean>();
  private readonly falling: Piece[] = [];
  private readonly sim: Sim;
  private nextId = 1;
  /** Changes whenever anything about any piece that can be seen does. */
  version = 0;

  constructor(sim: Sim) { this.sim = sim; }

  private get base(): number { return this.sim.level.foldBase; }

  at(kind: PieceKind, i: number, j: number, k: number, dir = 0): Piece | undefined { return this.slots.get(slotKey({ kind, i, j, k, dir })); }

  /** World position of a spot's local origin. */
  origin(s: Spot): { x: number; y: number; z: number; yaw: number } {
    const d = DIRS[s.dir]!, out = s.kind === PANEL ? C / 2 : 0;
    return { x: (s.i + 0.5) * C + d[0] * out, y: this.base + s.j * H, z: (s.k + 0.5) * C + d[1] * out, yaw: (s.dir * Math.PI) / 2 };
  }

  private plates(s: Spot, cut: number): Plate[] {
    const o = this.origin(s), c = [1, 0, -1, 0][s.dir]!, n = [0, 1, 0, -1][s.dir]!;
    const to = (p: P3): P3 => [o.x + p[0] * c + p[2] * n, o.y + p[1], o.z - p[0] * n + p[2] * c];
    return pieceSheets(s.kind, cut).map((sheet) => ({ points: sheet.map(to), thickness: F.thickness }));
  }

  /** Whether a piece here would rest on the level itself. The level never changes, so answers are kept. */
  private rests(s: Spot): boolean {
    const key = slotKey(s) * 4 + (s.kind === SLOPE ? s.dir : s.kind === DOME ? 1 : 0) + (s.kind === DOME ? 0.5 : 0);
    let r = this.soil.get(key);
    if (r === undefined) {
      const o = this.origin(s), p = this.sim.physics, t = 0.1;
      if (s.kind === PANEL) r = p.touchesLevel(o.x, o.y + H / 2 - t / 2, o.z, C / 2 - 0.05, H / 2 + t / 2, t, o.yaw, 0);
      else if (s.kind === BRIDGE) r = p.touchesLevel(o.x, o.y, o.z, C / 2 - 0.05, t + 0.03, C / 2 - 0.05, 0, 0);
      else if (s.kind === SLOPE) r = p.touchesLevel(o.x, o.y + H / 2, o.z, C / 2 - 0.05, t, hypot(C, H) / 2, o.yaw, Math.atan2(H, C));
      else r = p.touchesLevel(o.x, o.y + 0.1, o.z, C / 2 - 0.1, 0.2, C / 2 - 0.1, 0, 0);
      this.soil.set(key, r);
    }
    return r;
  }

  private check(s: Spot): FoldWhy | null {
    if (s.j < -8 || s.j > 50 || Math.abs(s.i) > 2000 || Math.abs(s.k) > 2000) return 'buried';
    if (this.slots.has(slotKey(s))) return 'taken';
    const o = this.origin(s);
    if (this.sim.level.heightAt(o.x, o.z) > o.y + (s.kind === BRIDGE ? 0.12 : H - 0.5)) return 'buried';
    if (this.rests(s)) return null;
    for (const a of anchors(s, 0)) if (this.touching.get(a)?.some((p) => p.fallAt < 0)) return null;
    return 'floating';
  }

  /**
   * Where a piece would go right now. Works from where the fighter stands and which way they look, so
   * the answer is the same for the preview, the placement and a bot. The first spot that works wins.
   */
  target(f: Fighter, kind: PieceKind): FoldTarget | null {
    const list = this.spots(f, kind);
    let first: FoldTarget | null = null;
    for (const s of list) {
      const why = this.check(s);
      if (why === null) {
        const short = !f.infiniteSheets && f.sheets[f.stock]! < this.sim.foldCost(f);
        return { ...s, ok: !short, why: short ? 'sheets' : null };
      }
      if (!first || (first.why === 'taken' && why !== 'taken')) first = { ...s, ok: false, why };
    }
    return first;
  }

  private spots(f: Fighter, kind: PieceKind): Spot[] {
    const out: Spot[] = [];
    const r = quadrant(f.yaw), d = DIRS[r]!, back = (r + 2) % 4;
    const i = Math.floor(f.pos.x / C), k = Math.floor(f.pos.z / C);
    const height = (f.pos.y - this.base) / H, own = this.frame(f, height);
    let j = own.j;
    // How far through the square the fighter is in the direction they face, 0-1.
    const along = d[0] !== 0 ? (d[0] > 0 ? f.pos.x / C - i : 1 - (f.pos.x / C - i)) : d[1] > 0 ? f.pos.z / C - k : 1 - (f.pos.z / C - k);
    const add = (s: number, level: number, dir = r): void => {
      const at: Spot = { kind, i: i + d[0] * s, j: fine(level), k: k + d[1] * s, dir };
      // The first wall of a structure stands on the ground it covers, not on the ground you stand on.
      if (kind === PANEL && own.fresh && level === j) at.j = fine(this.footing(at, f.pos.y));
      out.push(at);
    };
    const up = f.pitch > 34 * DEG, down = f.pitch < -48 * DEG;

    // Feet on a slope that rises the way they face. Near its top they already count as a storey higher.
    const rising = (level: number): boolean => {
      const p = this.at(SLOPE, i, level, k);
      return p !== undefined && p.kind === SLOPE && p.dir === r && Math.abs(height - level - along) < 0.32;
    };
    const climbing = rising(j) || rising(j - 1);
    if (climbing && !rising(j)) j--;
    const part = height - j;
    // Behind a wall, the free square is the one they stand in.
    const walled = !climbing && this.at(PANEL, i, j, k, r) !== undefined;

    if (kind === PANEL) {
      if (climbing && part > 0.5) add(1, j + 1);
      add(0, j);
      if (climbing) add(1, j + 1);
      if (up) add(0, j + 1);
      if (down) add(0, j - 1);
    } else if (kind === SLOPE) {
      const high = height * H + this.base - this.sim.level.heightAt(f.pos.x, f.pos.z) > 1.5;
      if (climbing) add(1, j + 1);
      else {
        if (f.pitch < -35 * DEG && high) add(1, j - 1, back);
        if (along < 0.4 || walled) { add(0, j); add(1, j); } else { add(1, j); add(0, j); }
        if (up) { add(0, j + 1); add(1, j + 1); }
      }
    } else if (kind === BRIDGE) {
      if (up) { add(0, j + 1); add(1, j + 1); }
      if (climbing) { add(1, j + 1); }
      else if (!f.grounded) {
        // Catches a fall: the nearest storey under the feet.
        const below = own.fresh ? height - 0.03 : Math.floor(height + 0.01 - (j - Math.floor(j))) + (j - Math.floor(j));
        add(0, below); add(1, below);
      } else if (along > 0.3 && !walled) { add(1, j); add(0, j); } else { add(0, j); add(1, j); }
    } else {
      if (up) add(0, j + 1);
      if (climbing) add(1, j + 1);
      add(0, j); add(1, j);
    }
    return out;
  }

  /**
   * The storey a fighter builds on. Close to something folded it is one of its storeys, so that pieces
   * meet. Otherwise a new structure starts at their feet.
   */
  private frame(f: Fighter, height: number): { j: number; fresh: boolean } {
    let best: Piece | null = null, bestD = Infinity;
    for (const p of this.near(f.pos.x, f.pos.z, 6)) {
      if (p.fallAt >= 0 || Math.abs(p.y - f.pos.y) > H * 2.1) continue;
      const d = hypot(p.x - f.pos.x, p.z - f.pos.z) + Math.abs(p.y - f.pos.y) * 0.4;
      if (d < bestD) { best = p; bestD = d; }
    }
    const { physics } = this.sim;
    if (best) {
      const phase = best.j - Math.floor(best.j), j = Math.floor(height + 0.06 - phase) + phase, part = height - j;
      if (part <= 0.36 || !f.grounded) return { j, fresh: false };
      // High above that storey: right if they stand on something folded, wrong if the land has risen.
      const i = Math.floor(f.pos.x / C), k = Math.floor(f.pos.z / C);
      for (const level of [j, j - 1, j + 1]) for (const kind of [SLOPE, BRIDGE, DOME] as const) if (this.at(kind, i, level, k)) return { j, fresh: false };
    }
    if (f.grounded) return { j: fine(height), fresh: true };
    const floor = physics.ground(f.pos, 0.1, 2.6);
    return { j: fine(floor ? (floor.y - this.base) / H : height), fresh: true };
  }

  /** Storey for a wall that starts a structure: down to the lower end of the ground under it, within reason. */
  private footing(s: Spot, feet: number): number {
    const o = this.origin(s), { heightAt } = this.sim.level, along = s.dir % 2 === 0;
    if (Math.abs(heightAt(o.x, o.z) - feet) > 2.4) return (feet - this.base) / H;
    let low = Infinity;
    for (const a of [-1.9, 0, 1.9]) low = Math.min(low, along ? heightAt(o.x + a, o.z) : heightAt(o.x, o.z + a));
    return (clamp(low, feet - 1.3, feet + 0.9) - this.base) / H;
  }

  /** Every piece folded in the squares around a point, in a list of its own. */
  near(x: number, z: number, reach: number): readonly Piece[] {
    if (this.pieces.size === 0) return NONE;
    let out: Piece[] | null = null;
    const i0 = Math.floor((x - reach) / C), i1 = Math.floor((x + reach) / C), k0 = Math.floor((z - reach) / C), k1 = Math.floor((z + reach) / C);
    for (let i = i0; i <= i1; i++) for (let k = k0; k <= k1; k++) {
      const l = this.squares.get(squareKey(i, k));
      if (l) for (let n = 0; n < l.length; n++) (out ??= []).push(l[n]!);
    }
    return out ?? NONE;
  }

  /** Folds a piece where the fighter is looking. Says why if it cannot. */
  fold(f: Fighter, kind: PieceKind): Piece | FoldWhy {
    const t = this.target(f, kind);
    if (!t) return 'floating';
    if (!t.ok) return t.why!;
    const p = this.put(t, f.stock, f.id);
    if (typeof p === 'string') return p;
    if (!f.infiniteSheets) f.sheets[f.stock]! -= this.sim.foldCost(f);
    f.tally.folded++;
    return p;
  }

  /** Adds a piece at an exact spot, moving anybody in its way. */
  put(s: Spot, stock: Stock, owner: number): Piece | FoldWhy {
    const why = this.check(s);
    if (why) return why;
    const { physics } = this.sim;
    const id = this.nextId;
    const o = this.origin(s), bodies = this.bodies(o);
    const colliders = physics.addFold(id, this.plates(s, 0), SURFACE[stock]);
    physics.sync();
    if (!this.makeRoom(bodies, { ...s, ...o })) { physics.removeFold(colliders); physics.sync(); return 'blocked'; }
    this.nextId++;
    const tick = this.sim.tick;
    const p: Piece = {
      kind: s.kind, i: s.i, j: s.j, k: s.k, dir: s.dir, id, owner, stock, cut: 0, hp: STOCKS[stock].start, hurt: 0,
      born: tick, hitTick: -999, cutTick: -999, grounded: this.rests(s), fallAt: -1, colliders, ...o, version: 0,
      wet: 0, wick: 0, heat: 0, heatTick: tick, litAt: -1, litBy: -1, char: 0, low: this.lowest(s, o),
    };
    this.pieces.set(id, p);
    this.slots.set(slotKey(p), p);
    const square = squareKey(p.i, p.k), here = this.squares.get(square);
    if (here) here.push(p); else this.squares.set(square, [p]);
    this.link(p);
    this.version++;
    this.sim.emit({ type: 'fold', piece: id, fighter: owner, kind: p.kind, stock, at: this.middle(p) });
    return p;
  }

  private lowest(s: Spot, o: { x: number; y: number; z: number }): number {
    const { heightAt } = this.sim.level, along = s.dir % 2 === 0;
    const points = s.kind === PANEL ? [[-1.8, 0], [0, 0], [1.8, 0]] : [[0, 0], [-1.8, -1.8], [1.8, -1.8], [1.8, 1.8], [-1.8, 1.8]];
    return Math.max(o.y, Math.min(...points.map(([a, b]) => (along ? heightAt(o.x + a!, o.z + b!) : heightAt(o.x + b!, o.z + a!)))));
  }

  /** Marks a piece for redrawing. */
  touch(p: Piece): void { p.version++; this.version++; }

  /** Pieces that share an edge, a corner or a face with this one. */
  neighbours(p: Piece): Set<Piece> {
    const out = new Set<Piece>();
    for (const a of anchors(p, p.cut)) for (const q of this.touching.get(a)!) if (q !== p) out.add(q);
    return out;
  }


  middle(p: Spot & { x: number; y: number; z: number }): Vec3 { return { x: p.x, y: p.y + (p.kind === BRIDGE ? 0 : p.kind === DOME ? 1.4 : H / 2), z: p.z }; }

  private link(p: Piece): void {
    for (const a of anchors(p, p.cut)) { const l = this.touching.get(a); if (l) l.push(p); else this.touching.set(a, [p]); }
  }
  private unlink(p: Piece, cut = p.cut): void {
    for (const a of anchors(p, cut)) {
      const l = this.touching.get(a)!;
      l.splice(l.indexOf(p), 1);
      if (!l.length) this.touching.delete(a);
    }
  }

  // ------------------------------------------------------------- bodies

  /** Bodies close enough to matter that are not stuck in something already. */
  private bodies(o: { x: number; y: number; z: number }): Array<readonly [Fighter, BodyShape]> {
    const out: Array<readonly [Fighter, BodyShape]> = [];
    for (const f of this.sim.fighters) {
      if (!f.here || f.motion === 'mantle' || Math.abs(f.pos.x - o.x) > C || Math.abs(f.pos.z - o.z) > C || Math.abs(f.pos.y - o.y) > H * 1.5) continue;
      const shape: BodyShape = f.motion === 'slide' ? 'slide' : f.crouched ? 'crouch' : 'stand';
      if (this.sim.physics.fits(shape, f.pos)) out.push([f, shape]);
    }
    return out;
  }

  /** Lifts or pushes every body that something solid now runs through. False if one cannot be freed. */
  private makeRoom(bodies: ReadonlyArray<readonly [Fighter, BodyShape]>, p: Spot & { x: number; y: number; z: number }): boolean {
    const { physics } = this.sim;
    const moves: Array<[Fighter, Vec3]> = [];
    for (const [f, shape] of bodies) {
      if (physics.fits(shape, f.pos) && !(p.kind === DOME && this.shutOut(f.pos, p))) continue;
      const to = (p.kind === DOME ? this.inward(f, shape, p) : null) ?? this.freeSpot(f, shape);
      if (!to) return false;
      moves.push([f, to]);
    }
    for (const [f, to] of moves) {
      const lift = to.y - f.pos.y;
      f.pos.x = to.x; f.pos.y = to.y; f.pos.z = to.z;
      f.prevPos.y += lift;
      // The view and the drawn body rise smoothly after the feet.
      f.stepOffset = clamp(f.stepOffset - lift, -F.maxLift, F.maxLift);
      f.prevEye -= lift;
      if (lift > 0.05) f.vel.y = Math.max(0, f.vel.y);
    }
    return true;
  }

  /** In a dome's square, but in a corner outside its walls. */
  private shutOut(at: Vec3, p: Spot & { x: number; z: number }): boolean {
    const x = Math.abs(at.x - p.x), z = Math.abs(at.z - p.z);
    return x < C / 2 && z < C / 2 && Math.max(x, z, (x + z) * Math.SQRT1_2) > 1.6;
  }

  /** A dome closes around whoever stands in its square, corners included. */
  private inward(f: Fighter, shape: BodyShape, p: Spot & { x: number; z: number }): Vec3 | null {
    if (Math.floor(f.pos.x / C) !== p.i || Math.floor(f.pos.z / C) !== p.k) return null;
    const dx = p.x - f.pos.x, dz = p.z - f.pos.z, l = hypot(dx, dz) || 1;
    for (let r = 0.1; r < Math.min(l, 2); r += 0.1) {
      const to = { x: f.pos.x + (dx / l) * r, y: f.pos.y, z: f.pos.z + (dz / l) * r };
      if (!this.shutOut(to, p) && this.sim.physics.fits(shape, to)) return to;
    }
    return null;
  }

  private freeSpot(f: Fighter, shape: BodyShape): Vec3 | null {
    const { physics } = this.sim;
    const try2 = (dx: number, dz: number): Vec3 | null => {
      const x = f.pos.x + dx, z = f.pos.z + dz;
      const flat = { x, y: f.pos.y, z };
      const g = physics.ground(flat, F.maxLift, 0.3);
      const y = g && g.normal.y > 0.6 ? Math.max(g.y, f.pos.y) : f.pos.y;
      for (const feet of y > f.pos.y + 0.02 ? [{ x, y, z }, flat] : [flat]) if (physics.fits(shape, feet)) return feet;
      return null;
    };
    const chest = f.pos.y + f.height * 0.62;
    const straight = try2(0, 0);
    if (straight) return straight;
    for (let r = 0.1; r <= F.maxPush + 1e-6; r += 0.1) {
      for (let n = 0; n < 8; n++) {
        const a = (n / 8) * TAU, dx = Math.sin(a) * r, dz = Math.cos(a) * r;
        const to = try2(dx, dz);
        // Never out through the far side of the new sheet.
        if (to && physics.clear({ x: f.pos.x, y: chest, z: f.pos.z }, { x: to.x, y: chest + to.y - f.pos.y, z: to.z })) return to;
      }
    }
    return null;
  }

  // ------------------------------------------------------------- strength

  /** Structure damage already multiplied and dropped off. A wet piece takes it harder. Returns what it took. */
  damage(id: number, raw: number, by: number, weapon: WeaponId, point: Vec3, normal: Vec3): number {
    const p = this.pieces.get(id);
    if (!p || raw <= 0) return 0;
    const amount = Math.min(p.hp, Math.max(1, Math.round(raw / (1 - BALANCE.wet.weakens * p.wet))));
    p.hp -= amount;
    p.hurt += amount;
    p.hitTick = this.sim.tick;
    p.version++;
    this.version++;
    this.sim.emit({ type: 'pieceHit', piece: id, fighter: by, weapon, amount, left: p.hp, max: STOCKS[p.stock].max, stock: p.stock, point: { ...point }, normal: { ...normal } });
    if (p.hp <= 0) this.remove(p, 'broken', by);
    return amount;
  }

  /** A blast hurts every piece it reaches, most in the middle. */
  blast(at: Vec3, radius: number, edge: number, damage: number, by: number, weapon: WeaponId, direct: number): void {
    for (const p of [...this.near(at.x, at.z, radius + C)]) {
      const d = p.id === direct ? 0 : this.distance(p, at);
      if (d < radius) this.damage(p.id, damage * WEAPONS[weapon].structure * lerp(1, edge, clamp01(d / radius)), by, weapon, at, vec(0, 1, 0));
    }
  }

  /** From a point to the nearest part of a piece, or Infinity when it is nowhere near. */
  distance(p: Piece, at: Vec3): number {
    if (hypot(p.x - at.x, p.y + H / 2 - at.y, p.z - at.z) > 9) return Infinity;
    const q = this.local(p, at);
    if (p.kind === SLOPE) {
      // Across the sheet, up along it, and off its face.
      const l = hypot(C, H), z = C / 2 - q[2], along = (z * C + q[1] * H) / l;
      return hypot(q[0] - clamp(q[0], -C / 2, C / 2), along - clamp(along, 0, l), (q[1] * C - z * H) / l);
    }
    let best = Infinity;
    for (const sheet of pieceSheets(p.kind, p.cut)) {
      // Close enough for a blast: the nearest point of the sheet's own box.
      let s = 0;
      for (let a = 0; a < 3; a++) {
        let lo = Infinity, hi = -Infinity;
        for (const v of sheet) { lo = Math.min(lo, v[a]!); hi = Math.max(hi, v[a]!); }
        s += (q[a]! - clamp(q[a]!, lo, hi)) ** 2;
      }
      best = Math.min(best, Math.sqrt(s));
    }
    return best;
  }

  private local(p: { x: number; y: number; z: number; dir: number }, at: Vec3): P3 {
    const c = [1, 0, -1, 0][p.dir]!, n = [0, 1, 0, -1][p.dir]!, x = at.x - p.x, z = at.z - p.z;
    return [x * c - z * n, at.y - p.y, x * n + z * c];
  }

  remove(p: Piece, why: Gone, by: number): void {
    if (!this.pieces.delete(p.id)) return;
    this.slots.delete(slotKey(p));
    const square = squareKey(p.i, p.k), here = this.squares.get(square)!;
    here.splice(here.indexOf(p), 1);
    if (here.length === 0) this.squares.delete(square);
    this.sim.fire.drop(p);
    this.unlink(p);
    this.sim.physics.removeFold(p.colliders);
    this.sim.physics.sync();
    this.version++;
    this.sim.emit({ type: 'pieceGone', piece: p.id, fighter: by, why, kind: p.kind, stock: p.stock, at: this.middle(p) });
    if (why !== 'cleared') this.settle(anchors(p, p.cut));
  }

  clear(which: (p: Piece) => boolean = () => true): void {
    for (const p of [...this.pieces.values()]) if (which(p)) this.remove(p, 'cleared', -1);
  }

  /** Looks for pieces near a loss that no longer lead to the ground, and lets them go from the loss outwards. */
  private settle(lost: readonly number[]): void {
    const seen = new Set<Piece>();
    for (const start of lost.flatMap((a) => this.touching.get(a) ?? [])) {
      if (seen.has(start) || start.fallAt >= 0) continue;
      const group: Array<[Piece, number]> = [[start, 0]];
      const mine = new Set<Piece>([start]);
      let held = false;
      for (let n = 0; n < group.length && !held; n++) {
        const [p, steps] = group[n]!;
        if (p.grounded) { held = true; break; }
        for (const a of anchors(p, p.cut)) {
          for (const q of this.touching.get(a)!) if (!mine.has(q) && q.fallAt < 0) { mine.add(q); group.push([q, steps + 1]); }
        }
      }
      for (const p of mine) seen.add(p);
      if (held) continue;
      for (const [p, steps] of group) {
        p.fallAt = this.sim.tick + Math.round((F.collapseDelay + steps * F.collapseStep) / DT);
        p.version++;
        this.version++;
        this.falling.push(p);
      }
    }
  }

  step(): void {
    const tick = this.sim.tick;
    for (const p of this.pieces.values()) {
      const s = STOCKS[p.stock], age = (tick - p.born) * DT;
      if (age <= s.fold && p.hp > 0 && p.litAt < 0) p.hp = Math.min(s.max, p.hp + ((s.max - s.start) / s.fold) * DT);
    }
    for (let n = this.falling.length - 1; n >= 0; n--) {
      const p = this.falling[n]!;
      if (tick < p.fallAt && this.pieces.has(p.id)) continue;
      this.falling.splice(n, 1);
      if (this.pieces.has(p.id)) this.remove(p, 'fell', -1);
    }
  }

  // ------------------------------------------------------------- refolding

  /** The piece under a ray and the cut asked for there, looking through openings already cut. */
  aimed(o: Vec3, d: Vec3, from: Vec3, reach: number, wall: number): CutTarget | null {
    let best: CutTarget | null = null;
    let nearest = wall + 0.2;
    for (const p of this.near(from.x, from.z, reach + C)) {
      if (p.fallAt >= 0 || Math.abs(p.x - from.x) > reach + C || Math.abs(p.z - from.z) > reach + C || Math.abs(p.y - from.y) > reach + H) continue;
      const a = this.local(p, o), b = this.local({ x: 0, y: 0, z: 0, dir: p.dir }, d);
      for (const sheet of pieceSheets(p.kind, 0)) {
        const t = hitSheet(a, b, sheet);
        if (t >= nearest) continue;
        const w = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
        if (hypot(w.x - from.x, w.y - from.y, w.z - from.z) > reach) continue;
        nearest = t;
        best = { piece: p, cut: p.cut !== 0 ? 0 : cutAt(p.kind, a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t), distance: t };
      }
    }
    return best;
  }

  /** Cuts an opening, or folds one shut. Closing on somebody moves them out of the way first. */
  cut(p: Piece, cut: number, by: number): boolean {
    if (p.cut === cut || !this.pieces.has(p.id)) return false;
    const { physics } = this.sim, bodies = this.bodies(p);
    const fresh = physics.addFold(p.id, this.plates(p, cut), SURFACE[p.stock]);
    physics.removeFold(p.colliders);
    physics.sync();
    const old = p.cut;
    if (!this.makeRoom(bodies, p)) {
      physics.removeFold(fresh);
      p.colliders = physics.addFold(p.id, this.plates(p, old), SURFACE[p.stock]);
      physics.sync();
      return false;
    }
    const before = anchors(p, old);
    this.unlink(p, old);
    p.cut = cut;
    p.colliders = fresh;
    p.cutTick = this.sim.tick;
    p.version++;
    this.version++;
    this.link(p);
    this.sim.emit({ type: 'cut', piece: p.id, fighter: by, cut, stock: p.stock, at: this.middle(p) });
    this.settle(before);
    return true;
  }
}

/** Distance along a ray to a flat convex sheet, from either side. */
function hitSheet(o: P3, d: P3, s: readonly P3[]): number {
  const [a, b, c] = s as [P3, P3, P3];
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - b[0], vy = c[1] - b[1], vz = c[2] - b[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const slope = d[0] * nx + d[1] * ny + d[2] * nz;
  if (Math.abs(slope) < 1e-9) return Infinity;
  const t = ((a[0] - o[0]) * nx + (a[1] - o[1]) * ny + (a[2] - o[2]) * nz) / slope;
  if (t < 0) return Infinity;
  const x = o[0] + d[0] * t, y = o[1] + d[1] * t, z = o[2] + d[2] * t;
  for (let n = 0; n < s.length; n++) {
    const p = s[n]!, q = s[(n + 1) % s.length]!;
    const ex = q[0] - p[0], ey = q[1] - p[1], ez = q[2] - p[2], wx = x - p[0], wy = y - p[1], wz = z - p[2];
    if ((ey * wz - ez * wy) * nx + (ez * wx - ex * wz) * ny + (ex * wy - ey * wx) * nz < 0) return Infinity;
  }
  return t;
}
