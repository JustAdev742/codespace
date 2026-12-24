import type { Vec3 } from '../../core/math.ts';
import { pieceQuat } from '../physics.ts';
import type { Ink } from '../ink.ts';
import type { Level } from '../types.ts';

/** Fine squares are 1 m wide and say where a body fits. Coarse ones are 8 m wide and are for finding the way. */
const FINE = 1, COARSE = 8;
const SOLID = 1, DECK = 2;

export interface Point { x: number; z: number }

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
  private readonly heap = new Heap();
  private readonly gCoarse: Float32Array; private readonly fromCoarse: Int32Array; private readonly markCoarse: Int32Array;
  private mark = 0;

  static of(level: Level): Nav {
    let n = cache.get(level);
    if (!n) cache.set(level, (n = new Nav(level)));
    return n;
  }

  constructor(level: Level) {
    const { bounds: b } = level;
    this.x0 = b.x0; this.z0 = b.z0;
    this.cols = Math.ceil((b.x1 - b.x0) / FINE); this.rows = Math.ceil((b.z1 - b.z0) / FINE);
    const n = this.cols * this.rows;
    this.flags = new Uint8Array(n);
    this.ground = new Float32Array(n);
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) this.ground[r * this.cols + c] = level.heightAt(b.x0 + c + 0.5, b.z0 + r + 0.5);
    this.raster(level);

    this.wide = Math.ceil(this.cols / COARSE); this.deep = Math.ceil(this.rows / COARSE);
    const m = this.wide * this.deep;
    this.effort = new Float32Array(m); this.height = new Float32Array(m); this.deck = new Uint8Array(m); this.spot = new Float32Array(m * 2);
    this.gCoarse = new Float32Array(m); this.fromCoarse = new Int32Array(m); this.markCoarse = new Int32Array(m);
    this.summarise();
  }

  private raster(level: Level): void {
    const { flags, ground, cols, rows } = this;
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
        if (p.shape === 'cylinder' ? Math.hypot(x, z) > hx + grow : Math.abs(x * ux.x + z * ux.z) > hx * Math.hypot(ux.x, ux.z) + hy * Math.abs(uy.x * ux.x + uy.z * ux.z) + grow || Math.abs(x * uz.x + z * uz.z) > hz * Math.hypot(uz.x, uz.z) + hy * Math.abs(uy.x * uz.x + uy.z * uz.z) + grow) continue;
        const lo = p.y - ry, hi = p.y + ry;
        if (flat && lo > g + 1.7) { if (g < 0.8) flags[i]! |= DECK; continue; }
        if (hi > g + 0.62 && lo < g + 1.55) flags[i]! |= SOLID;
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
        const d = Math.hypot(x + 0.5 - (c + 0.5) * COARSE, z + 0.5 - (r + 0.5) * COARSE);
        if (d < best) { best = d; bx = x; bz = z; }
      }
      const crosses = decks >= 14;
      this.deck[i] = crosses ? 1 : 0;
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
  onDeck(x: number, z: number): boolean { return (this.flags[this.cell(x, z)]! & DECK) !== 0; }
  /** Height of the bare ground. */
  floor(x: number, z: number): number { return this.ground[this.cell(x, z)]!; }

  /** Whether one could walk there in a straight line without bumping into the level or wading. */
  clear(ink: Ink | null, ax: number, az: number, bx: number, bz: number): boolean {
    const l = Math.hypot(bx - ax, bz - az), n = Math.ceil(l / 0.6);
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, c = this.cell(x, z), f = this.flags[c]!;
      if (f & SOLID && !(f & DECK)) return false;
      if (ink && !(f & DECK) && this.ground[c]! < ink.at(x, z) - 0.25) return false;
    }
    return true;
  }

  /** The way from one place to another over the whole map, as a few points to head for in turn. */
  route(ink: Ink, ax: number, az: number, bx: number, bz: number): Point[] {
    const { wide, deep, effort, height, heap, gCoarse, fromCoarse, markCoarse } = this;
    const at = (x: number, z: number): number => Math.min(deep - 1, Math.max(0, Math.floor((z - this.z0) / COARSE))) * wide + Math.min(wide - 1, Math.max(0, Math.floor((x - this.x0) / COARSE)));
    const start = at(ax, az), goal = at(bx, bz), gc = goal % wide, gr = Math.floor(goal / wide), mark = ++this.mark;
    heap.clear();
    gCoarse[start] = 0; fromCoarse[start] = -1; markCoarse[start] = mark;
    heap.push(start, 0);
    let found = false;
    for (let guard = 0; heap.size > 0 && guard < 9000; guard++) {
      const i = heap.pop();
      if (i === goal) { found = true; break; }
      const c = i % wide, r = Math.floor(i / wide), g = gCoarse[i]!;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if ((dc === 0 && dr === 0) || c + dc < 0 || c + dc >= wide || r + dr < 0 || r + dr >= deep) continue;
        const j = i + dr * wide + dc;
        let e = effort[j]!;
        if (e === Infinity) { if (j !== goal) continue; e = 6; }
        const x = this.x0 + (c + dc + 0.5) * COARSE, z = this.z0 + (r + dr + 0.5) * COARSE;
        // Wading hurts and is slow, but it beats being cut off.
        if (height[j]! < ink.at(x, z) + 0.2) e += 7;
        const climb = this.deck[i] || this.deck[j] ? 0 : Math.max(0, height[j]! - height[i]! - 2) * 0.35;
        const cost = g + (e + climb) * Math.hypot(dc, dr);
        if (markCoarse[j] === mark && gCoarse[j]! <= cost) continue;
        markCoarse[j] = mark; gCoarse[j] = cost; fromCoarse[j] = i;
        heap.push(j, cost + Math.hypot(c + dc - gc, r + dr - gr));
      }
    }
    if (!found) return [{ x: bx, z: bz }];
    const out: Point[] = [{ x: bx, z: bz }];
    for (let i = fromCoarse[goal]!; i >= 0 && i !== start; i = fromCoarse[i]!) out.push({ x: this.spot[i * 2]!, z: this.spot[i * 2 + 1]! });
    out.reverse();
    // Drop points that a straight line makes unnecessary. Bridges are kept, so nobody walks off their side.
    const short: Point[] = [];
    let ox = ax, oz = az;
    for (let n = 0; n < out.length; n++) {
      const next = out[n + 1], p = out[n]!;
      if (next && !this.deck[at(p.x, p.z)] && Math.hypot(next.x - ox, next.z - oz) < 46 && this.clear(ink, ox, oz, next.x, next.z)) continue;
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
  local(ink: Ink, ax: number, az: number, bx: number, bz: number): Point[] {
    const S = Nav.SPAN, { cols, rows, flags, ground, heap, gFine, fromFine, markFine } = this, mark = ++this.mark;
    // The window lies around the start, shifted towards the goal.
    const far = Math.hypot(bx - ax, bz - az), pull = Math.min(18, far / 2) / (far || 1);
    const c0 = Math.floor(ax + (bx - ax) * pull - this.x0) - S / 2, r0 = Math.floor(az + (bz - az) * pull - this.z0) - S / 2;
    const inside = (v: number): number => Math.min(S - 1, Math.max(0, v));
    const sc = inside(Math.floor(ax - this.x0) - c0), sr = inside(Math.floor(az - this.z0) - r0), tc = Math.floor(bx - this.x0) - c0, tr = Math.floor(bz - this.z0) - r0;
    const start = sr * S + sc;
    heap.clear();
    gFine[start] = 0; fromFine[start] = -1; markFine[start] = mark;
    heap.push(start, 0);
    let best = start, bestD = Math.hypot(sc - tc, sr - tr);
    for (let guard = 0; heap.size > 0 && guard < 2600; guard++) {
      const i = heap.pop(), c = i % S, r = Math.floor(i / S), g = gFine[i]!, d = Math.hypot(c - tc, r - tr);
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
        let cost = Math.hypot(dc, dr);
        if (!deck && ground[w]! < ink.at(this.x0 + wc + 0.5, this.z0 + wr + 0.5) - 0.2) cost *= 5;
        const j = nr * S + nc, total = g + cost;
        if (markFine[j] === mark && gFine[j]! <= total) continue;
        markFine[j] = mark; gFine[j] = total; fromFine[j] = i;
        heap.push(j, total + Math.hypot(nc - tc, nr - tr));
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
