// Grid A* across both floors. Doors, stairs, the elevator and ventilation ducts
// are edges whose cost is decided per agent, so the same graph serves a crew
// member planning around believed camera coverage, a police officer with a
// master badge, a cleaning robot, and the night cleaner.

import { GRID_H, GRID_W } from "./map/defs";
import { T_DOOR, type GameMap } from "./map/build";
import type { FloorId } from "./types";

export type StepKind = "walk" | "door" | "portal" | "vent";

export interface PathStep {
  f: FloorId;
  x: number;
  y: number;
  kind: StepKind;
  /** door index, portal index or vent index depending on kind */
  ref: number;
}

export interface NavCosts {
  /** Extra cost for standing on a tile; Infinity blocks it. */
  tile?(f: FloorId, i: number): number;
  /** Cost to pass a door; Infinity means impassable for this agent. */
  door(doorIndex: number): number;
  /** Cost to ride a portal (stairs/elevator); Infinity means unusable. */
  portal(portalIndex: number): number;
  /** Cost to crawl a vent; Infinity means unusable. */
  vent(ventIndex: number): number;
}

const N = GRID_W * GRID_H;
const TOTAL = N * 2;

class Heap {
  private ids: Int32Array;
  private pri: Float64Array;
  size = 0;
  constructor(cap: number) {
    this.ids = new Int32Array(cap);
    this.pri = new Float64Array(cap);
  }
  clear() {
    this.size = 0;
  }
  push(id: number, p: number) {
    if (this.size >= this.ids.length) {
      const ni = new Int32Array(this.ids.length * 2);
      ni.set(this.ids);
      const np = new Float64Array(this.pri.length * 2);
      np.set(this.pri);
      this.ids = ni;
      this.pri = np;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.pri[parent] <= p) break;
      this.ids[i] = this.ids[parent];
      this.pri[i] = this.pri[parent];
      i = parent;
    }
    this.ids[i] = id;
    this.pri[i] = p;
  }
  pop(): number {
    const top = this.ids[0];
    const lastId = this.ids[--this.size];
    const lastP = this.pri[this.size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.pri[c + 1] < this.pri[c]) c++;
      if (this.pri[c] >= lastP) break;
      this.ids[i] = this.ids[c];
      this.pri[i] = this.pri[c];
      i = c;
    }
    this.ids[i] = lastId;
    this.pri[i] = lastP;
    return top;
  }
}

interface Link {
  to: number;
  kind: "portal" | "vent";
  ref: number;
  base: number;
}

export class Navigator {
  private g = new Float64Array(TOTAL);
  private from = new Int32Array(TOTAL);
  private fromKind = new Uint8Array(TOTAL);
  private fromRef = new Int16Array(TOTAL);
  private stamp = new Uint32Array(TOTAL);
  private closed = new Uint32Array(TOTAL);
  private gen = 1;
  private heap = new Heap(4096);
  private links = new Map<number, Link[]>();
  /** pathfinding calls made (for profiling/tests) */
  calls = 0;

  constructor(private map: GameMap) {
    map.portals.forEach((p, pi) => {
      const a = p.y * GRID_W + p.x;
      const b = N + a;
      const base = p.kind === "stairs" ? 6 : 9;
      this.addLink(a, { to: b, kind: "portal", ref: pi, base });
      this.addLink(b, { to: a, kind: "portal", ref: pi, base });
    });
    map.vents.forEach((v, vi) => {
      const a = v.a.f * N + v.a.y * GRID_W + v.a.x;
      const b = v.b.f * N + v.b.y * GRID_W + v.b.x;
      const len = v.a.f !== v.b.f ? 14 : Math.hypot(v.a.x - v.b.x, v.a.y - v.b.y) * 2.2 + 3;
      this.addLink(a, { to: b, kind: "vent", ref: vi, base: len });
      this.addLink(b, { to: a, kind: "vent", ref: vi, base: len });
    });
  }

  private addLink(at: number, l: Link) {
    const arr = this.links.get(at) ?? [];
    arr.push(l);
    this.links.set(at, arr);
  }

  walkable(f: FloorId, x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return false;
    return !this.map.floors[f].solid[y * GRID_W + x];
  }

  /**
   * Find a path from a world position to a target tile. Returns null when the
   * target is unreachable for this agent. The first step is the start tile.
   */
  find(
    sf: FloorId,
    sx: number,
    sy: number,
    gf: FloorId,
    gx: number,
    gy: number,
    costs: NavCosts,
    maxCost = Infinity,
  ): PathStep[] | null {
    this.calls++;
    const start = sf * N + Math.floor(sy) * GRID_W + Math.floor(sx);
    const goal = gf * N + gy * GRID_W + gx;
    if (!this.walkable(gf, gx, gy)) return null;
    if (start === goal) return [{ f: sf, x: Math.floor(sx), y: Math.floor(sy), kind: "walk", ref: -1 }];

    const gen = ++this.gen;
    const heap = this.heap;
    heap.clear();
    this.g[start] = 0;
    this.stamp[start] = gen;
    this.from[start] = -1;
    heap.push(start, this.h(start, goal));
    const floors = this.map.floors;

    while (heap.size > 0) {
      const cur = heap.pop();
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      if (cur === goal) return this.rebuild(goal);
      const gc = this.g[cur];
      if (gc > maxCost) return null;
      const f = (cur >= N ? 1 : 0) as FloorId;
      const li = cur - f * N;
      const x = li % GRID_W;
      const y = (li - x) / GRID_W;
      const fl = floors[f];
      const curIsDoor = fl.tile[li] === T_DOOR;

      for (let d = 0; d < 8; d++) {
        const dx = DX[d];
        const dy = DY[d];
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) continue;
        const ni = ny * GRID_W + nx;
        if (fl.solid[ni]) continue;
        const diag = dx !== 0 && dy !== 0;
        const nIsDoor = fl.tile[ni] === T_DOOR;
        if (diag) {
          if (curIsDoor || nIsDoor) continue;
          if (fl.solid[y * GRID_W + nx] || fl.solid[ny * GRID_W + x]) continue;
          if (fl.tile[y * GRID_W + nx] === T_DOOR || fl.tile[ny * GRID_W + x] === T_DOOR) continue;
        }
        let step = diag ? 1.4142 : 1;
        let kind = 0;
        let ref = -1;
        if (nIsDoor) {
          const di = fl.door[ni];
          // entering a multi-tile door from another tile of the same door is free
          if (!(curIsDoor && fl.door[li] === di)) {
            const dc = costs.door(di);
            if (!isFinite(dc)) continue;
            step += dc;
          }
          kind = 1;
          ref = di;
        }
        if (costs.tile) {
          const tc = costs.tile(f, ni);
          if (!isFinite(tc)) continue;
          step += tc;
        }
        this.relax(cur, f * N + ni, gc + step, goal, kind, ref);
      }

      const links = this.links.get(cur);
      if (links) {
        for (const l of links) {
          const c = l.kind === "portal" ? costs.portal(l.ref) : costs.vent(l.ref);
          if (!isFinite(c)) continue;
          this.relax(cur, l.to, gc + l.base + c, goal, l.kind === "portal" ? 2 : 3, l.ref);
        }
      }
    }
    return null;
  }

  private relax(cur: number, nxt: number, ng: number, goal: number, kind: number, ref: number) {
    if (this.closed[nxt] === this.gen) return;
    if (this.stamp[nxt] === this.gen && this.g[nxt] <= ng) return;
    this.stamp[nxt] = this.gen;
    this.g[nxt] = ng;
    this.from[nxt] = cur;
    this.fromKind[nxt] = kind;
    this.fromRef[nxt] = ref;
    this.heap.push(nxt, ng + this.h(nxt, goal));
  }

  private h(a: number, b: number): number {
    const fa = a >= N ? 1 : 0;
    const fb = b >= N ? 1 : 0;
    const la = a - fa * N;
    const lb = b - fb * N;
    const ax = la % GRID_W;
    const ay = (la - ax) / GRID_W;
    const bx = lb % GRID_W;
    const by = (lb - bx) / GRID_W;
    if (fa === fb) return octile(ax, ay, bx, by);
    // must pass through a portal: cheapest detour through any of them
    let best = Infinity;
    for (const p of this.map.portals) {
      const v = octile(ax, ay, p.x, p.y) + octile(p.x, p.y, bx, by) + 6;
      if (v < best) best = v;
    }
    return best;
  }

  private rebuild(goal: number): PathStep[] {
    const out: PathStep[] = [];
    let cur = goal;
    while (cur !== -1) {
      const f = (cur >= N ? 1 : 0) as FloorId;
      const li = cur - f * N;
      const k = this.fromKind[cur];
      out.push({
        f,
        x: li % GRID_W,
        y: Math.floor(li / GRID_W),
        kind: k === 1 ? "door" : k === 2 ? "portal" : k === 3 ? "vent" : "walk",
        ref: k === 0 ? -1 : this.fromRef[cur],
      });
      const prev = this.from[cur];
      if (prev === -1) break;
      cur = prev;
    }
    out.reverse();
    out[0].kind = "walk";
    out[0].ref = -1;
    return out;
  }

  /** Total cost of the path last computed to the given node (valid right after find). */
  lastCost(f: FloorId, x: number, y: number): number {
    const i = f * N + y * GRID_W + x;
    return this.stamp[i] === this.gen ? this.g[i] : Infinity;
  }
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return dx > dy ? dx + 0.4142 * dy : dy + 0.4142 * dx;
}

/** Length in tiles of a path (portals/vents count as their crossing time). */
export function pathLength(path: PathStep[]): number {
  let len = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    if (a.f !== b.f || b.kind === "vent" || b.kind === "portal") len += 6;
    else len += Math.hypot(a.x - b.x, a.y - b.y);
  }
  return len;
}
