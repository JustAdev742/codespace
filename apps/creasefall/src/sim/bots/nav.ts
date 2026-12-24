import { hypot } from '../../core/math.ts';
import type { Vec3 } from '../../core/math.ts';
import type { Fire } from '../fire.ts';
import type { Ink } from '../ink.ts';
import { STOREY } from '../island/parts.ts';
import { pieceQuat } from '../physics.ts';
import type { HousePlan, Level } from '../types.ts';

/** Fine squares are 1 m wide and say where a body fits. Coarse ones are 8 m wide and are for finding the way. */
const FINE = 1, COARSE = 8;
const SOLID = 1, DECK = 2, KERB = 4;
/** What crossing 8 m of ink is worth in 8 m stretches of dry land: it costs half the health to swim a channel. */
const SWIM = 26;
/** Extra effort of a step into a square that lies behind a wall. Not forbidden, for it may be the only thing left to try. */
const WALLED = 34;
/** And of one from the water on to the middle of a bridge, high above it. */
const SIDEWAYS = 70;
/** How strongly a search leans towards its goal. Over 1 it is quicker, and may miss the best way by as much at most. */
const EAGER = 1.25;

/** `y` marks a point that is not on the ground but on a stair or an upper floor: the way there is a straight line. */
export interface Point { x: number; z: number; y?: number }
type Bridge = NonNullable<Level['bridges']>[number];

/** Smallest-first queue of grid squares. */
class Heap {
  private readonly ids: number[] = [];
  private readonly costs: number[] = [];
  get size(): number { return this.ids.length; }
  clear(): void { this.ids.length = this.costs.length = 0; }
  push(id: number, cost: number): void {
    const { ids, costs } = this;
    let n = ids.length;
    ids.push(id); costs.push(cost);
    while (n > 0) {
      const up = (n - 1) >> 1;
      if (costs[up]! <= cost) break;
      ids[n] = ids[up]!; costs[n] = costs[up]!; n = up;
    }
    ids[n] = id; costs[n] = cost;
  }
  pop(): number {
    const { ids, costs } = this, top = ids[0]!, id = ids.pop()!, cost = costs.pop()!, size = ids.length;
    if (size > 0) {
      let n = 0;
      for (;;) {
        let k = n * 2 + 1;
        if (k >= size) break;
        if (k + 1 < size && costs[k + 1]! < costs[k]!) k++;
        if (costs[k]! >= cost) break;
        ids[n] = ids[k]!; costs[n] = costs[k]!; n = k;
      }
      ids[n] = id; costs[n] = cost;
    }
    return top;
  }
}

/** A search for a long way. It may stop half way and go on in the next tick, so that no single tick has to do it all. */
export class Trip {
  readonly heap = new Heap();
  readonly cost: Float32Array; readonly from: Int32Array; readonly mark: Int32Array;
  readonly done: Int32Array; readonly known: Int32Array; readonly price: Float32Array;
  run = 0; start = 0; goal = 0; ax = 0; az = 0; bx = 0; bz = 0; found = false;
  constructor(size: number) {
    this.cost = new Float32Array(size); this.from = new Int32Array(size); this.mark = new Int32Array(size);
    this.done = new Int32Array(size); this.known = new Int32Array(size); this.price = new Float32Array(size);
  }
}

const cache = new WeakMap<Level, Nav>();

/**
 * Where a body can walk. Worked out once per level from the same pieces the physics uses, so bots know the
 * buildings the way somebody does who has been here before. What players fold is not in it: bots have to
 * notice that for themselves.
 */
export class Nav {
  readonly x0: number; readonly z0: number;
  readonly cols: number; readonly rows: number;
  readonly flags: Uint8Array;
  readonly ground: Float32Array;
  readonly wide: number; readonly deep: number;
  /** Per coarse square: extra effort, height, whether a bridge crosses it, and the point to head for. */
  private readonly effort: Float32Array;
  private readonly height: Float32Array;
  private readonly deck: Uint8Array;
  private readonly spot: Float32Array;
  /** Height above which nothing of the level can be hit any more, per coarse square. */
  private readonly tops: Float32Array;
  private readonly houses = new Map<number, HousePlan[]>();
  private readonly bridges: ReadonlyArray<Bridge>;
  private readonly heap = new Heap();
  private trip: Trip | null = null;
  private mark = 0;

  static of(level: Level): Nav {
    let n = cache.get(level);
    if (!n) cache.set(level, (n = new Nav(level)));
    return n;
  }

  constructor(level: Level) {
    const { bounds: b } = level;
    this.x0 = b.x0; this.z0 = b.z0;
    this.bridges = level.bridges ?? [];
    this.cols = Math.ceil((b.x1 - b.x0) / FINE); this.rows = Math.ceil((b.z1 - b.z0) / FINE);
    const n = this.cols * this.rows;
    this.flags = new Uint8Array(n);
    this.ground = new Float32Array(n);
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) this.ground[r * this.cols + c] = level.heightAt(b.x0 + c + 0.5, b.z0 + r + 0.5);
    this.raster(level);

    this.wide = Math.ceil(this.cols / COARSE); this.deep = Math.ceil(this.rows / COARSE);
    const m = this.wide * this.deep;
    this.effort = new Float32Array(m); this.height = new Float32Array(m); this.deck = new Uint8Array(m); this.spot = new Float32Array(m * 2); this.tops = new Float32Array(m).fill(-1e9);
    this.joins = new Uint8Array(m * 9); this.built = new Uint8Array(m);
    this.summarise();
    this.skyline(level);
  }

  private coarse(x: number, z: number): number {
    return Math.min(this.deep - 1, Math.max(0, Math.floor((z - this.z0) / COARSE))) * this.wide + Math.min(this.wide - 1, Math.max(0, Math.floor((x - this.x0) / COARSE)));
  }

  private skyline(level: Level): void {
    const raise = (x: number, z: number, reach: number, top: number): void => {
      for (let u = -reach; ; u = Math.min(reach, u + COARSE)) {
        for (let v = -reach; ; v = Math.min(reach, v + COARSE)) { const i = this.coarse(x + u, z + v); this.tops[i] = Math.max(this.tops[i]!, top); if (v >= reach) break; }
        if (u >= reach) break;
      }
    };
    for (const p of level.pieces) if (p.collide) raise(p.x, p.z, hypot(p.sx, p.sy, p.shape === 'cylinder' ? p.sx : p.sz) / 2 + 1, p.y + hypot(p.sx, p.sy, p.sz) / 2);
    for (let i = 0; i < this.ground.length; i++) { const c = i % this.cols, r = Math.floor(i / this.cols), k = Math.floor(r / COARSE) * this.wide + Math.floor(c / COARSE); this.tops[k] = Math.max(this.tops[k]!, this.ground[i]!); }
    for (const h of level.houses ?? []) {
      const reach = hypot(h.w, h.d) / 2 + 1, seen = new Set<number>();
      for (let u = -reach; u <= reach; u += 4) for (let v = -reach; v <= reach; v += 4) seen.add(this.coarse(h.x + u, h.z + v));
      for (const i of seen) { const l = this.houses.get(i); if (l) l.push(h); else this.houses.set(i, [h]); }
    }
  }

  /** Whether the air here holds nothing but what players have folded. */
  open(x: number, y: number, z: number): boolean { return y > this.tops[this.coarse(x, z)]! + 3; }

  /** The bridge whose deck passes over a point, if any. */
  private bridge(x: number, z: number): Bridge | null {
    for (const b of this.bridges) {
      const dx = b.b.x - b.a.x, dz = b.b.z - b.a.z, t = Math.min(1, Math.max(0, ((x - b.a.x) * dx + (z - b.a.z) * dz) / (dx * dx + dz * dz)));
      if (hypot(x - b.a.x - dx * t, z - b.a.z - dz * t) < 6) return b;
    }
    return null;
  }

  /** Whether one gets from a square on land on to the bridge in the square next to it: close to one of its ends. */
  private landing(land: number, deck: number): boolean {
    const mid = (i: number): Point => ({ x: this.x0 + ((i % this.wide) + 0.5) * COARSE, z: this.z0 + (Math.floor(i / this.wide) + 0.5) * COARSE });
    const d = mid(deck), l = mid(land), b = this.bridge(d.x, d.z) ?? this.bridge(this.spot[deck * 2]!, this.spot[deck * 2 + 1]!);
    return b === null || Math.min(hypot(b.a.x - l.x, b.a.z - l.z), hypot(b.b.x - l.x, b.b.z - l.z)) < 14;
  }
  /** How far a point lies to the side of a bridge. */
  private beside(b: Bridge, x: number, z: number): number {
    const dx = b.b.x - b.a.x, dz = b.b.z - b.a.z;
    return Math.abs((x - b.a.x) * dz - (z - b.a.z) * dx) / hypot(dx, dz);
  }

  /** Whether a point lies beside a bridge rather than beyond one of its ends. */
  private along(b: Bridge, p: Point): boolean {
    const dx = b.b.x - b.a.x, dz = b.b.z - b.a.z, l = hypot(dx, dz), t = ((p.x - b.a.x) * dx + (p.z - b.a.z) * dz) / l;
    return t > -3 && t < l + 3 && Math.abs((p.x - b.a.x) * dz - (p.z - b.a.z) * dx) / l < 13;
  }

  /** The house a point lies in, if any. */
  house(x: number, z: number): HousePlan | null {
    for (const h of this.houses.get(this.coarse(x, z)) ?? []) {
      const dx = x - h.x, dz = z - h.z, c = Math.cos(h.ry), s = Math.sin(h.ry);
      if (Math.abs(dx * c - dz * s) < h.w / 2 && Math.abs(dx * s + dz * c) < h.d / 2) return h;
    }
    return null;
  }

  /** The open metre inside a house that is nearest to a point, or null when the point itself is open. */
  private within(h: HousePlan, p: Point): Point | null {
    if (!this.solid(p.x, p.z)) return null;
    let best: Point | null = null, least = 5;
    for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) {
      const x = Math.floor(p.x) + dx + 0.5, z = Math.floor(p.z) + dz + 0.5, d = hypot(x - p.x, z - p.z);
      if (d < least && !this.solid(x, z) && this.house(x, z) === h) { least = d; best = { x, z }; }
    }
    return best;
  }

  /** The way up to a floor from the ground, or down again: stairs, one after the other. Null if there are none. */
  climb(x: number, y: number, z: number): Point[] | null {
    const h = this.house(x, z);
    if (!h) return null;
    const out: Point[] = [], storey = Math.round((y - h.y) / STOREY);
    for (let n = 0; n < storey; n++) {
      const s = h.stairs[n];
      if (!s) return null;
      // On the ground floor the usual search leads into the room; from there on it is straight ahead. The foot of the stairs
      // is often so close to a wall that the search would end on the wrong side of it.
      if (n === 0) {
        const near = this.within(h, s.side);
        out.push(near ?? { x: s.side.x, z: s.side.z });
        if (near) out.push({ ...s.side });
      } else out.push({ ...s.side });
      out.push({ ...s.foot }, { ...s.top });
    }
    return out;
  }

  /** Floors a hop above the ground, such as jetties and huts on stilts, are ground too. */
  private lift(level: Level): void {
    const { flags, ground, cols, rows } = this, under = ground.slice();
    for (const p of level.pieces) {
      if (!p.collide || p.shape === 'cylinder' || (p.look !== 'floor' && p.look !== 'plank' && p.look !== 'ruler') || p.sx < 1.6 || p.sz < 1.6) continue;
      const q = pieceQuat(p), sin = 2 * (q.x * q.z + q.w * q.y), cos = 1 - 2 * (q.x * q.x + q.y * q.y);
      if (1 - 2 * (q.x * q.x + q.z * q.z) < 0.98) continue;
      const top = p.y + p.sy / 2, reach = hypot(p.sx, p.sz) / 2;
      for (let r = Math.max(0, Math.floor(p.z - reach - this.z0)); r <= Math.min(rows - 1, Math.floor(p.z + reach - this.z0)); r++) for (let c = Math.max(0, Math.floor(p.x - reach - this.x0)); c <= Math.min(cols - 1, Math.floor(p.x + reach - this.x0)); c++) {
        const i = r * cols + c, x = this.x0 + c + 0.5 - p.x, z = this.z0 + r + 0.5 - p.z, up = top - under[i]!;
        if (up < 0.6 || up > 1.95 || top < ground[i]! || Math.abs(x * cos - z * sin) > p.sx / 2 || Math.abs(x * sin + z * cos) > p.sz / 2) continue;
        ground[i] = top; flags[i]! |= KERB;
      }
    }
  }

  private raster(level: Level): void {
    const { flags, ground, cols, rows } = this;
    this.lift(level);
    for (const p of level.pieces) {
      if (!p.collide) continue;
      // Corners of the turned box give its footprint; thin leaning sheets are close enough.
      const q = pieceQuat(p), hx = p.shape === 'cylinder' ? p.sx / 2 : p.sx / 2, hz = p.shape === 'cylinder' ? p.sx / 2 : p.sz / 2, hy = p.sy / 2;
      const axis = (x: number, y: number, z: number): Vec3 => {
        const tx = 2 * (q.y * z - q.z * y), ty = 2 * (q.z * x - q.x * z), tz = 2 * (q.x * y - q.y * x);
        return { x: x + q.w * tx + q.y * tz - q.z * ty, y: y + q.w * ty + q.z * tx - q.x * tz, z: z + q.w * tz + q.x * ty - q.y * tx };
      };
      const ux = axis(1, 0, 0), uy = axis(0, 1, 0), uz = axis(0, 0, 1);
      const rx = Math.abs(ux.x) * hx + Math.abs(uy.x) * hy + Math.abs(uz.x) * hz, rz = Math.abs(ux.z) * hx + Math.abs(uy.z) * hy + Math.abs(uz.z) * hz;
      const ry = Math.abs(ux.y) * hx + Math.abs(uy.y) * hy + Math.abs(uz.y) * hz, grow = 0.4;
      const flat = (p.look === 'ruler' || p.look === 'plank') && p.sy <= 0.42 && uy.y > 0.9 && p.sx > 1.6;
      const c0 = Math.max(0, Math.floor(p.x - rx - grow - this.x0)), c1 = Math.min(cols - 1, Math.floor(p.x + rx + grow - this.x0));
      const r0 = Math.max(0, Math.floor(p.z - rz - grow - this.z0)), r1 = Math.min(rows - 1, Math.floor(p.z + rz + grow - this.z0));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const i = r * cols + c, x = this.x0 + c + 0.5 - p.x, z = this.z0 + r + 0.5 - p.z, g = ground[i]!;
        // Into the box's own frame, flattened: height only matters for whether it is in the way.
        if (p.shape === 'cylinder' ? hypot(x, z) > hx + grow : Math.abs(x * ux.x + z * ux.z) > hx * hypot(ux.x, ux.z) + hy * Math.abs(uy.x * ux.x + uy.z * ux.z) + grow || Math.abs(x * uz.x + z * uz.z) > hz * hypot(uz.x, uz.z) + hy * Math.abs(uy.x * uz.x + uy.z * uz.z) + grow) continue;
        const lo = p.y - ry, hi = p.y + ry;
        if (flat && lo > g + 1.7) { if (g < 0.8) flags[i]! |= DECK; continue; }
        if (lo > g + 1.95 || hi < g + 0.01) continue;
        // Low things are stepped over, but they are there.
        flags[i]! |= hi > g + 0.62 && lo < g + 1.55 ? SOLID : KERB;
      }
    }
    // Steep ground is a wall too.
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) {
      const i = r * cols + c, dx = ground[i + 1]! - ground[i - 1]!, dz = ground[i + cols]! - ground[i - cols]!;
      if (dx * dx + dz * dz > 5.2) flags[i]! |= SOLID;
    }
  }

  private summarise(): void {
    const { cols, rows, wide, deep, flags, ground } = this;
    for (let r = 0; r < deep; r++) for (let c = 0; c < wide; c++) {
      const i = r * wide + c;
      let solid = 0, sum = 0, count = 0, dx = 0, dz = 0, decks = 0, best = Infinity, bx = 0, bz = 0;
      let lo = Infinity, hi = -Infinity;
      for (let z = r * COARSE; z < Math.min(rows, (r + 1) * COARSE); z++) for (let x = c * COARSE; x < Math.min(cols, (c + 1) * COARSE); x++) {
        const f = flags[z * cols + x]!, g = ground[z * cols + x]!;
        count++; sum += g; lo = Math.min(lo, g); hi = Math.max(hi, g);
        if (f & DECK) { decks++; dx += x; dz += z; }
        if (f & SOLID) { solid++; continue; }
        const d = hypot(x + 0.5 - (c + 0.5) * COARSE, z + 0.5 - (r + 0.5) * COARSE);
        if (d < best) { best = d; bx = x; bz = z; }
      }
      const crosses = decks >= 14;
      this.deck[i] = crosses ? 1 : 0;
      this.built[i] = solid > 0 ? 1 : 0;
      this.height[i] = crosses ? 99 : sum / count;
      this.effort[i] = solid / count > 0.86 && !crosses ? Infinity : 1 + (solid / count) * 2.2 + Math.max(0, hi - lo - 3) * 0.16;
      this.spot[i * 2] = this.x0 + (crosses ? dx / decks : bx) + 0.5;
      this.spot[i * 2 + 1] = this.z0 + (crosses ? dz / decks : bz) + 0.5;
    }
  }

  private cell(x: number, z: number): number {
    const c = Math.min(this.cols - 1, Math.max(0, Math.floor(x - this.x0))), r = Math.min(this.rows - 1, Math.max(0, Math.floor(z - this.z0)));
    return r * this.cols + c;
  }

  solid(x: number, z: number): boolean { return (this.flags[this.cell(x, z)]! & SOLID) !== 0; }
  /** Nothing here but the ground itself. */
  bare(x: number, z: number): boolean { return this.flags[this.cell(x, z)] === 0; }
  onDeck(x: number, z: number): boolean { return (this.flags[this.cell(x, z)]! & DECK) !== 0; }
  /** Height of the bare ground. */
  floor(x: number, z: number): number { return this.ground[this.cell(x, z)]!; }

  /** Whether one could walk there in a straight line without bumping into the level, wading, or getting burnt. */
  clear(ink: Ink | null, ax: number, az: number, bx: number, bz: number, fire: Fire | null = null): boolean {
    const l = hypot(bx - ax, bz - az), n = Math.ceil(l / 0.6);
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, c = this.cell(x, z), f = this.flags[c]!;
      if (f & SOLID && !(f & DECK)) return false;
      if (ink && !(f & DECK) && this.ground[c]! < ink.at(x, z) - 0.25) return false;
      if (fire && fire.burning.length > 0 && fire.burnsAt(x, z)) return false;
    }
    return true;
  }

  /** Whether the ink has come up to the deck of the bridge here. */
  private sunk(ink: Ink, x: number, z: number): boolean {
    const b = this.bridge(x, z);
    return b !== null && Math.min(b.a.y - ink.at(b.a.x, b.a.z), b.b.y - ink.at(b.b.x, b.b.z)) < 0;
  }

  /** Numbers the pieces of land that are left, bridges included, once the ink stands at `level`. 0 is under. */
  lands(level: (x: number, z: number) => number): Int16Array {
    const { wide, deep, height, deck, effort } = this, out = new Int16Array(wide * deep), todo: number[] = [];
    const dry = (i: number): boolean => {
      const x = this.x0 + ((i % wide) + 0.5) * COARSE, z = this.z0 + (Math.floor(i / wide) + 0.5) * COARSE;
      if (!deck[i]) return effort[i] !== Infinity && height[i]! > level(x, z) + 0.2;
      const b = this.bridge(x, z);
      return b !== null && Math.min(b.a.y - level(b.a.x, b.a.z), b.b.y - level(b.b.x, b.b.z)) > 0;
    };
    const known = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) known[i] = dry(i) ? 1 : 0;
    let id = 0;
    for (let s = 0; s < out.length; s++) {
      if (!known[s] || out[s]) continue;
      out[s] = ++id; todo.push(s);
      while (todo.length > 0) {
        const i = todo.pop()!, c = i % wide, r = Math.floor(i / wide);
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const j = i + dr * wide + dc;
          if (c + dc < 0 || c + dc >= wide || r + dr < 0 || r + dr >= deep || !known[j] || out[j]) continue;
          out[j] = id; todo.push(j);
        }
      }
    }
    return out;
  }
  /** Which of those a point lies on. The square itself may be a beach, so its neighbours count too. */
  land(lands: Int16Array, x: number, z: number): number {
    const i = this.coarse(x, z);
    for (const d of [0, 1, -1, this.wide, -this.wide]) { const l = lands[i + d]; if (l) return l; }
    return 0;
  }

  /** Per coarse square and direction: 0 not looked at yet, 1 one can walk across, 2 there is a wall in between. */
  private readonly joins: Uint8Array;
  /** Coarse squares with anything solid in them. */
  private readonly built: Uint8Array;
  private readonly seen = new Int32Array(576);
  private readonly todo = new Int16Array(576);
  /** Whether one can walk from a point into the next square over without a detour of more than a few metres. */
  private reaches(ax: number, az: number, j: number): boolean {
    const { cols, rows, flags, seen, todo } = this, S = 24, mark = ++this.mark;
    const bx = Math.floor(this.spot[j * 2]! - this.x0), bz = Math.floor(this.spot[j * 2 + 1]! - this.z0), sx = Math.floor(ax - this.x0), sz = Math.floor(az - this.z0);
    const c0 = Math.floor((sx + bx - S) / 2), r0 = Math.floor((sz + bz - S) / 2);
    if (Math.abs(sx - bx) >= S || Math.abs(sz - bz) >= S) return false;
    const goal = (bz - r0) * S + bx - c0, start = (sz - r0) * S + sx - c0;
    seen[start] = mark; todo[0] = start;
    for (let head = 0, tail = 1; head < tail; head++) {
      const i = todo[head]!, c = i % S, r = Math.floor(i / S);
      if (i === goal) return true;
      for (let d = 0; d < 4; d++) {
        const nc = c + (d === 0 ? 1 : d === 1 ? -1 : 0), nr = r + (d === 2 ? 1 : d === 3 ? -1 : 0), wc = nc + c0, wr = nr + r0, n = nr * S + nc;
        if (nc < 0 || nr < 0 || nc >= S || nr >= S || wc < 0 || wr < 0 || wc >= cols || wr >= rows || seen[n] === mark || flags[wr * cols + wc]! & SOLID) continue;
        seen[n] = mark; todo[tail++] = n;
      }
    }
    return false;
  }
  /** Whether two neighbouring squares are joined by a plain L of open metres, first one way and then the other: quicker than a search. */
  private straight(i: number, j: number): boolean {
    const { cols, flags, spot } = this, ax = Math.floor(spot[i * 2]! - this.x0), az = Math.floor(spot[i * 2 + 1]! - this.z0), bx = Math.floor(spot[j * 2]! - this.x0), bz = Math.floor(spot[j * 2 + 1]! - this.z0);
    if (Math.abs(ax - bx) >= 24 || Math.abs(az - bz) >= 24) return false;
    const dx = Math.sign(bx - ax), dz = Math.sign(bz - az);
    let open = true;
    for (let x = ax; open; x += dx) { if (x !== ax && flags[az * cols + x]! & SOLID) open = false; if (x === bx) break; }
    for (let z = az; open; z += dz) { if (z !== az && flags[z * cols + bx]! & SOLID) open = false; if (z === bz) break; }
    if (open) return true;
    for (let z = az; ; z += dz) { if (z !== az && flags[z * cols + ax]! & SOLID) return false; if (z === bz) break; }
    for (let x = ax; ; x += dx) { if (x !== ax && flags[bz * cols + x]! & SOLID) return false; if (x === bx) break; }
    return true;
  }
  private joined(i: number, dc: number, dr: number): boolean {
    const j = i + dr * this.wide + dc, k = i * 9 + (dr + 1) * 3 + dc + 1;
    if (this.deck[i] || this.deck[j] || (!this.built[i] && !this.built[j])) return true;
    if (this.joins[k] === 0) {
      // There and back is the same way, so one look answers for both.
      const v = this.straight(i, j) || this.reaches(this.spot[i * 2]!, this.spot[i * 2 + 1]!, j) ? 1 : 2;
      this.joins[k] = v; this.joins[j * 9 + (1 - dr) * 3 + 1 - dc] = v;
    }
    return this.joins[k] === 1;
  }

  private warmed = 0;
  /** Looks at a few more squares ahead of time, so that no single search has to look at them all. Changes no answer. */
  warm(most: number): void {
    const { wide, deep } = this;
    for (let n = 0; n < most && this.warmed < wide * deep; this.warmed++) {
      const i = this.warmed, c = i % wide, r = Math.floor(i / wide);
      if (this.effort[i] === Infinity || this.deck[i]) continue;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if ((dc === 0 && dr === 0) || c + dc < 0 || c + dc >= wide || r + dr < 0 || r + dr >= deep) continue;
        const j = i + dr * wide + dc;
        if (this.effort[j] === Infinity || (!this.built[i] && !this.built[j])) continue;
        this.joined(i, dc, dr); n++;
      }
    }
  }

  newTrip(): Trip { return new Trip(this.wide * this.deep); }
  private squareAt(x: number, z: number): number {
    const { wide, deep } = this;
    return Math.min(deep - 1, Math.max(0, Math.floor((z - this.z0) / COARSE))) * wide + Math.min(wide - 1, Math.max(0, Math.floor((x - this.x0) / COARSE)));
  }

  /** The way from one place to another over the whole map, as a few points to head for in turn. */
  route(ink: Ink, fire: Fire, ax: number, az: number, bx: number, bz: number, afloat = false): Point[] {
    const t = (this.trip ??= this.newTrip());
    this.setOut(t, ax, az, bx, bz);
    this.search(t, ink, fire, Infinity);
    return this.wayOf(t, ink, afloat);
  }

  /** Starts a search that `search` then carries on with. */
  setOut(t: Trip, ax: number, az: number, bx: number, bz: number): void {
    t.ax = ax; t.az = az; t.bx = bx; t.bz = bz; t.start = this.squareAt(ax, az); t.goal = this.squareAt(bx, bz); t.found = false;
    const mark = ++t.run;
    t.heap.clear();
    t.cost[t.start] = 0; t.from[t.start] = -1; t.mark[t.start] = mark;
    t.heap.push(t.start, 0);
  }

  /** Looks at `most` more squares. Returns whether the search is over. */
  search(t: Trip, ink: Ink, fire: Fire, most: number): boolean {
    const { wide, deep, effort, height } = this, { heap, cost: gCoarse, from: fromCoarse, mark: markCoarse, done, known, price, start, goal, ax, az, run: mark } = t;
    const gc = goal % wide, gr = Math.floor(goal / wide), hot = fire.burning.length > 0;
    for (let n = 0; heap.size > 0; n++) {
      if (n >= most) return false;
      const i = heap.pop();
      if (i === goal) { t.found = true; return true; }
      if (done[i] === mark) continue;
      done[i] = mark;
      const c = i % wide, r = Math.floor(i / wide), g = gCoarse[i]!;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if ((dc === 0 && dr === 0) || c + dc < 0 || c + dc >= wide || r + dr < 0 || r + dr >= deep) continue;
        const j = i + dr * wide + dc;
        if (done[j] === mark) continue;
        // What a square costs by itself is worked out once a search, and what a step into it adds below.
        if (known[j] !== mark) {
          known[j] = mark;
          let v = effort[j]!;
          if (v === Infinity && j === goal) v = 6;
          if (v !== Infinity) {
            const x = this.x0 + (c + dc + 0.5) * COARSE, z = this.z0 + (r + dr + 0.5) * COARSE;
            // Wading hurts and is slow, but it beats being cut off.
            if (this.deck[j] ? this.sunk(ink, x, z) : height[j]! < ink.at(x, z) + 0.2) v += SWIM;
            if (hot && fire.burnsNear(x, z)) v += 6;
          }
          price[j] = v;
        }
        let e = price[j]!;
        if (e === Infinity) continue;
        const step = dc !== 0 && dr !== 0 ? Math.SQRT2 : 1;
        // Everything below only makes it dearer.
        if (markCoarse[j] === mark && gCoarse[j]! <= g + e * step) continue;
        // On to a bridge, or off it, only at its ends.
        if (this.deck[i] !== this.deck[j] && !this.landing(this.deck[j] ? i : j, this.deck[j] ? j : i)) e += SIDEWAYS;
        // The first step starts from where it really stands, which may be the other side of a wall.
        if (!(i === start && !this.deck[i] && !this.deck[j] ? this.reaches(ax, az, j) : this.joined(i, dc, dr))) e += WALLED;
        const climb = this.deck[i] || this.deck[j] ? 0 : Math.max(0, height[j]! - height[i]! - 2) * 0.35;
        const cost = g + (e + climb) * step;
        if (markCoarse[j] === mark && gCoarse[j]! <= cost) continue;
        markCoarse[j] = mark; gCoarse[j] = cost; fromCoarse[j] = i;
        heap.push(j, cost + hypot(c + dc - gc, r + dr - gr) * EAGER);
      }
    }
    return true;
  }

  /** The points of a finished search. */
  wayOf(t: Trip, ink: Ink, afloat: boolean): Point[] {
    const { ax, az, bx, bz, start, goal, found, from: fromCoarse } = t, at = (x: number, z: number): number => this.squareAt(x, z);
    if (!found) return [{ x: bx, z: bz }];
    const out: Point[] = [{ x: bx, z: bz }];
    for (let i = fromCoarse[goal]!; i >= 0 && i !== start; i = fromCoarse[i]!) out.push({ x: this.spot[i * 2]!, z: this.spot[i * 2 + 1]! });
    out.reverse();
    // Drop points that a straight line makes unnecessary. Bridges are kept, so nobody walks off their side.
    const short: Point[] = [];
    let ox = ax, oz = az, crossed: Bridge | null = null;
    for (let n = 0; n < out.length; n++) {
      const next = out[n + 1], p = out[n]!;
      // A bridge is two points, its near end and its far end, with nothing but a straight line in between.
      const b = this.deck[at(p.x, p.z)] ? this.bridge(p.x, p.z) : null;
      // The square around its far end may count as bridge as well: that part is done.
      if (b && b === crossed) continue;
      // Somebody in the ink below it cannot use it, and swims on.
      if (b && !(afloat && ox === ax && oz === az && this.along(b, { x: ax, z: az })) && !this.sunk(ink, p.x, p.z)) {
        let last = n;
        while (last + 1 < out.length && this.along(b, out[last + 1]!)) last++;
        const to = out[last]!, first = hypot(b.a.x - to.x, b.a.z - to.z) > hypot(b.b.x - to.x, b.b.z - to.z), near = first ? b.a : b.b, far = first ? b.b : b.a;
        if (last > n || hypot(near.x - ox, near.z - oz) < hypot(far.x - ox, far.z - oz)) {
          while (short.length > 0 && this.along(b, short[short.length - 1]!)) { short.pop(); ox = short[short.length - 1]?.x ?? ax; oz = short[short.length - 1]?.z ?? az; }
          // Starting out on the deck there is no need to go back to its beginning.
          if (this.beside(b, ox, oz) > 3 || (ox - near.x) * (far.x - near.x) + (oz - near.z) * (far.z - near.z) < 0) {
            // A few steps of run-up, or it would come at the deck from the side and find a kerb.
            const l = hypot(far.x - near.x, far.z - near.z), run = { x: near.x - ((far.x - near.x) / l) * 3.5, z: near.z - ((far.z - near.z) / l) * 3.5 };
            if (!this.solid(run.x, run.z)) short.push(run);
            short.push({ ...near });
          }
          short.push({ ...far });
          ox = far.x; oz = far.z; n = last; crossed = b;
          continue;
        }
      }
      if (next && !this.deck[at(p.x, p.z)] && hypot(next.x - ox, next.z - oz) < 46 && this.clear(ink, ox, oz, next.x, next.z)) continue;
      short.push(p);
      ox = p.x; oz = p.z;
    }
    return short;
  }

  private static readonly SPAN = 56;
  private readonly gFine = new Float32Array(Nav.SPAN * Nav.SPAN);
  private readonly fromFine = new Int16Array(Nav.SPAN * Nav.SPAN);
  private readonly markFine = new Int32Array(Nav.SPAN * Nav.SPAN);

  /** The way round what stands close by: through doors, round corners. Ends as near as it can get. */
  local(ink: Ink, fire: Fire, ax: number, az: number, bx: number, bz: number): Point[] {
    const S = Nav.SPAN, { cols, rows, flags, ground, heap, gFine, fromFine, markFine } = this, mark = ++this.mark;
    // The window lies around the start, shifted towards the goal.
    const far = hypot(bx - ax, bz - az), pull = Math.min(18, far / 2) / (far || 1);
    const c0 = Math.floor(ax + (bx - ax) * pull - this.x0) - S / 2, r0 = Math.floor(az + (bz - az) * pull - this.z0) - S / 2;
    const inside = (v: number): number => Math.min(S - 1, Math.max(0, v));
    const sc = inside(Math.floor(ax - this.x0) - c0), sr = inside(Math.floor(az - this.z0) - r0), tc = Math.floor(bx - this.x0) - c0, tr = Math.floor(bz - this.z0) - r0;
    const start = sr * S + sc;
    heap.clear();
    gFine[start] = 0; fromFine[start] = -1; markFine[start] = mark;
    heap.push(start, 0);
    const hot = fire.burning.length > 0;
    let best = start, bestD = hypot(sc - tc, sr - tr);
    for (let guard = 0; heap.size > 0 && guard < 2600; guard++) {
      const i = heap.pop(), c = i % S, r = Math.floor(i / S), g = gFine[i]!, d = hypot(c - tc, r - tr);
      if (d < bestD) { bestD = d; best = i; if (d < 0.8) break; }
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const nc = c + dc, nr = r + dr;
        if ((dc === 0 && dr === 0) || nc < 0 || nr < 0 || nc >= S || nr >= S) continue;
        const wc = nc + c0, wr = nr + r0;
        if (wc < 0 || wr < 0 || wc >= cols || wr >= rows) continue;
        const w = wr * cols + wc, f = flags[w]!, deck = (f & DECK) !== 0;
        if (f & SOLID && !deck) continue;
        // No cutting corners.
        if (dc !== 0 && dr !== 0 && ((flags[wr * cols + wc - dc]! & SOLID) || (flags[(wr - dr) * cols + wc]! & SOLID))) continue;
        const j = nr * S + nc, step = dc !== 0 && dr !== 0 ? Math.SQRT2 : 1;
        // Everything below only makes it dearer.
        if (markFine[j] === mark && gFine[j]! <= g + step) continue;
        let cost = step + (ground[w]! - ground[r0 * cols + c0 + r * cols + c]! > 0.6 ? 3 : 0);
        if (!deck && ground[w]! < ink.at(this.x0 + wc + 0.5, this.z0 + wr + 0.5) - 0.2) cost *= 5;
        if (hot && fire.burnsAt(this.x0 + wc + 0.5, this.z0 + wr + 0.5)) cost *= 9;
        const total = g + cost;
        if (markFine[j] === mark && gFine[j]! <= total) continue;
        markFine[j] = mark; gFine[j] = total; fromFine[j] = i;
        heap.push(j, total + hypot(nc - tc, nr - tr));
      }
    }
    const back: Point[] = [];
    for (let i = best; i >= 0 && i !== start; i = fromFine[i]!) back.push({ x: this.x0 + c0 + (i % S) + 0.5, z: this.z0 + r0 + Math.floor(i / S) + 0.5 });
    back.reverse();
    const out: Point[] = [];
    let ox = ax, oz = az;
    for (let n = 0; n < back.length; n++) {
      const next = back[n + 1];
      if (next && this.clear(ink, ox, oz, next.x, next.z)) continue;
      out.push(back[n]!);
      ox = back[n]!.x; oz = back[n]!.z;
    }
    return out;
  }
}
