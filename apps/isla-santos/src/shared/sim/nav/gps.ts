/**
 * The GPS line: the way along the roads from where the player is to a destination, as the
 * minimap and the map draw it. It is the route a car would drive (RoutePlanner's A* over the
 * lane graph: one-way streets, the turns a car may make, the time each costs), drawn along the
 * lane centres, from the player's own position to the destination's own position.
 *
 * Pure TypeScript; the planner and the lane graph are reused between calls.
 */
import type { LaneGraph } from './laneGraph';
import { RoutePlanner } from './route';

export interface GpsLine {
  /** Points in driving order (m): the first is the start, the last the destination itself. */
  x: number[];
  z: number[];
  /** Length of the line (m). */
  length: number;
}

/** How far a start or a destination may lie from a lane and still use the roads (m). */
export const GPS_REACH = 40;
/** Points closer together than this are merged (m): the minimap draws at 2-6 m a pixel. */
const STEP = 3;

export class GpsPlanner {
  readonly #g: LaneGraph;
  readonly #planner: RoutePlanner;

  constructor(g: LaneGraph) {
    this.#g = g;
    this.#planner = new RoutePlanner(g);
  }

  /**
   * The line from (x, z) to (tx, tz), leaving along `heading` (radians clockwise from north)
   * when it is given. Null when either end is further than GPS_REACH from a lane, or when the
   * roads do not join them.
   */
  plan(x: number, z: number, tx: number, tz: number, heading?: number, yHint?: number): GpsLine | null {
    const g = this.#g;
    const from = g.locate(x, z, yHint, heading, GPS_REACH);
    const to = g.locate(tx, tz, undefined, undefined, GPS_REACH);
    if (!from || !to) return null;
    const out: GpsLine = { x: [x], z: [z], length: 0 };
    // A start inside a junction follows its movement out first.
    let s0 = from.s;
    let startLane = from.link;
    if (!g.isLane(from.link)) {
      this.#append(out, from.link, from.s, Infinity);
      startLane = g.connTo[g.conn(from.link)]!;
      s0 = 0;
    }
    // A destination inside a junction: route to the lane the movement leaves, then along it.
    const endLane = g.isLane(to.link) ? to.link : g.connFrom[g.conn(to.link)]!;
    const endS = g.isLane(to.link) ? to.s : Infinity;
    const links = this.#route(startLane, s0, endLane, endS);
    if (!links) return null;
    for (let i = 0; i < links.length; i++) {
      const link = links[i]!, next = links[i + 1];
      // Two lanes in a row are a lane change: carry on along the next lane at the same distance.
      if (next !== undefined && g.isLane(link) && g.isLane(next)) continue;
      const last = i === links.length - 1;
      this.#append(out, link, s0, last ? endS : Infinity);
      s0 = 0;
    }
    if (!g.isLane(to.link)) this.#append(out, to.link, 0, to.s);
    push(out, tx, tz, true);
    return out;
  }

  /** Links from (startLane at s0) to (endLane at endS), going round when the end is behind. */
  #route(startLane: number, s0: number, endLane: number, endS: number): number[] | null {
    const g = this.#g;
    if (startLane !== endLane || endS >= s0) return this.#planner.plan(startLane, endLane);
    // The destination is behind on the same lane: leave by each way on and come round.
    let best: number[] | null = null, bestLength = Infinity;
    for (let i = g.outStart[startLane]!; i < g.outStart[startLane + 1]!; i++) {
      const c = g.outConn[i]!;
      if (!g.usable(c)) continue;
      const rest = this.#planner.plan(g.connTo[c]!, endLane);
      if (!rest) continue;
      let length = 0;
      for (const l of rest) if (g.isLane(l)) length += g.laneLength[l]!;
      if (length < bestLength) {
        bestLength = length;
        best = [startLane, g.connLink(c), ...rest];
      }
    }
    return best;
  }

  /** Adds the points of a link's path between arc lengths s0 and s1. */
  #append(out: GpsLine, link: number, s0: number, s1: number): void {
    const p = this.#g.path(link);
    const a = Math.max(0, s0), b = Math.min(p.length, s1);
    if (b <= a) return;
    pointAt(p, a, out);
    for (let i = 0; i < p.n; i++) if (p.s[i]! > a && p.s[i]! < b) push(out, p.x[i]!, p.z[i]!, false);
    pointAt(p, b, out);
  }
}

/** Adds the point at arc length s of a path. */
function pointAt(p: { n: number; x: Float32Array; z: Float32Array; s: Float32Array }, s: number, out: GpsLine): void {
  let i = 0;
  while (i < p.n - 2 && p.s[i + 1]! < s) i++;
  const span = p.s[i + 1]! - p.s[i]!;
  const t = span > 0 ? Math.min(1, Math.max(0, (s - p.s[i]!) / span)) : 0;
  push(out, p.x[i]! + (p.x[i + 1]! - p.x[i]!) * t, p.z[i]! + (p.z[i + 1]! - p.z[i]!) * t, false);
}

function push(out: GpsLine, x: number, z: number, keep: boolean): void {
  const n = out.x.length;
  const d = n ? Math.hypot(x - out.x[n - 1]!, z - out.z[n - 1]!) : 0;
  if (n && d < STEP && !keep) return;
  if (n && d < 0.01) return;
  out.x.push(x);
  out.z.push(z);
  out.length += d;
}

/**
 * Where the player is along a line: the index of the segment nearest (x, z) and the distance
 * to it, searching from segment `from` (lines are followed forwards).
 */
export function nearestOnLine(line: GpsLine, x: number, z: number, from = 0): { seg: number; dist: number } {
  let seg = Math.max(0, Math.min(from, line.x.length - 2)), best = Infinity;
  for (let i = seg; i < line.x.length - 1; i++) {
    const ax = line.x[i]!, az = line.z[i]!, dx = line.x[i + 1]! - ax, dz = line.z[i + 1]! - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
    if (d < best) {
      best = d;
      seg = i;
    }
  }
  return { seg, dist: best };
}

