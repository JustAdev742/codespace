/**
 * Planar road graph builder: trunk alignments (3-D, with structures) and district street
 * candidates (2-D) in, a junction graph out — nodes at every junction and dead end, edges with
 * 3-D centrelines, one structure per edge.
 *
 *   1. Street deconfliction: a street sample is dropped where it runs parallel to an accepted
 *      road closer than their half-widths allow, or where it would cross a freeway that is at
 *      grade (no at-grade freeway crossings: the street is cut both sides; under viaducts it
 *      continues). Accepted pieces join the index, so later streets deconflict against them.
 *   2. Crossings: every pair of lines is intersected with a segment grid. Street × street and
 *      street × surface trunk crossings are junctions; crossings with freeways or with trunk
 *      structures (bridges, viaducts, tunnels) are grade-separated. Trunk × trunk junctions come
 *      from the trunk builder's crossing analysis.
 *   3. Dangling street ends snap onto a road within 18 m, or are extended straight ahead up to
 *      70 m onto one; the rest stay dead ends (turning circles).
 *   4. Junction records closer than 6 m (or 2 m apart along one line) merge (union–find).
 *   5. Connectivity: street components that do not reach the trunk network get a straight
 *      connector from a dead end to the nearest reachable road; what still cannot connect is
 *      dropped (reported in stats).
 *   6. Lines are split at their junctions (and trunk lines also where the structure changes)
 *      into edges; street profiles are solved between the junction heights (terrain-following,
 *      grade-limited), trunk edges keep the trunk profile.
 */
import { clamp, type Vec2 } from '../../math/geom2d';
import type { IslandGeo } from '../geo';
import type { MapSpec } from '../spec';
import type { LandMask } from './mask';
import { S_GROUND, S_TUNNEL, solveProfile } from './profile';
import {
  CLASS_PARAMS, carriagewayHalfWidth, corridorHalfWidth, STRUCTURES,
  type CrossSection, type NetClass, type NodeKind, type RoadEdge, type RoadNode, type Structure,
} from './roadTypes';
import { STREET_BLOCKED, streetAllowed, type StreetLine } from './streets';
import { segmentIntersection, SegmentGrid } from './spatial';
import type { TerrainModel } from './terrain';
import type { TrunkBuild, TrunkLine } from './trunk';

export const GRAPH_PARAMS = {
  /** Junction records closer than this merge into one node (m). */
  mergeRadius: 6,
  /** Cuts closer than this along one line belong to the same junction (m). */
  mergeAlong: 2.5,
  /** A dangling street end snaps onto a road this close (m). */
  snapRadius: 18,
  /** ... or is extended straight ahead up to this far onto one (m). */
  extendReach: 70,
  /** Streets parallel (|cos| > parallelCos) to an accepted road within their half-widths + this are dropped. */
  parallelGap: 4,
  parallelCos: 0.85,
  /** Clearance (m) below which a freeway counts as at grade for crossing streets. */
  freewayClearance: 5.5,
  /** Street pieces shorter than this after deconfliction are dropped (m). */
  minPiece: 25,
  /** Disconnected street components look this far for a connector (m). */
  connectReach: 160,
  /** Sample spacing of street profiles (m). */
  streetDs: 5,
} as const;

interface Attrs {
  cls: NetClass;
  name: string;
  ref: string | null;
  roadId: string;
  lanes: number;
  oneWay: boolean;
  speedKmh: number;
  district: string | null;
  trunk: boolean;
  culDeSac: [boolean, boolean];
}

interface Line {
  id: number;
  pts: Vec2[];
  cum: number[];
  length: number;
  attrs: Attrs;
  half: number;
  trunk: TrunkLine | null;
  /** Junction cuts: arc length and junction record id. */
  cutS: number[];
  cutJ: number[];
  removed: boolean;
}

export interface GraphStats {
  streetCandidates: number;
  streetPieces: number;
  junctionRecords: number;
  connectors: number;
  droppedComponents: number;
  droppedLength: number;
  /** One-way street edges opened to two-way traffic so no junction traps vehicles. */
  openedOneWays: number;
  ms: Record<string, number>;
}

export interface RoadGraph {
  nodes: RoadNode[];
  edges: RoadEdge[];
  stats: GraphStats;
}

export interface GraphInput {
  spec: MapSpec;
  geo: IslandGeo;
  terrain: TerrainModel;
  mask: LandMask;
  trunk: TrunkBuild;
  streets: StreetLine[];
}

export function buildGraph(inp: GraphInput): RoadGraph {
  const P = GRAPH_PARAMS;
  const ms: Record<string, number> = {};
  let tp = nowMs();
  const lap = (k: string) => {
    const t = nowMs();
    ms[k] = t - tp;
    tp = t;
  };
  const { terrain, mask, trunk } = inp;
  const lines: Line[] = [];
  const grid = new SegmentGrid(48, 1 << 16);
  const addLine = (pts: Vec2[], attrs: Attrs, tl: TrunkLine | null): Line => {
    // Trunk lines use the trunk's own arc-length parameter (sample i at i · ds), which is what
    // trunk crossings, profiles and structures are indexed by; chord sums drift from it on
    // winding roads (15 m over 20 km of switchbacks).
    const cum = tl ? pts.map((_, i) => (i * tl.length) / Math.max(1, pts.length - 1)) : cumulative(pts);
    const half = corridorHalfWidth(layoutOf(attrs));
    const L: Line = { id: lines.length, pts, cum, length: cum[cum.length - 1]!, attrs, half, trunk: tl, cutS: [], cutJ: [], removed: false };
    lines.push(L);
    for (let i = 0; i + 1 < pts.length; i++) grid.add(L.id, i, pts[i]![0], pts[i]![1], pts[i + 1]![0], pts[i + 1]![1]);
    return L;
  };

  // ---- trunk lines ---------------------------------------------------------------------------
  for (const t of trunk.lines) {
    const pts: Vec2[] = [];
    for (let i = 0; i < t.x.length; i++) pts.push([t.x[i]!, t.z[i]!]);
    addLine(pts, {
      cls: t.cls, name: t.name, ref: t.ref, roadId: t.id, lanes: t.lanes, oneWay: t.oneWay, speedKmh: t.speedKmh,
      district: null, trunk: true, culDeSac: [false, false],
    }, t);
  }
  const nTrunk = lines.length;
  /** Freeways and their ramps: no at-grade street junctions, streets are cut where they are low. */
  const isFreewayLine = (id: number) => id < nTrunk && isFast(lines[id]!.attrs.cls);
  /** Trunk sample index nearest to segment j's start (trunk lines are uniformly sampled). */
  const trunkStructure = (id: number, seg: number, t: number) => {
    const tl = lines[id]!.trunk!;
    return tl.structure[Math.min(tl.structure.length - 1, seg + (t > 0.5 ? 1 : 0))]!;
  };
  /**
   * A street cannot pass under this trunk sample: it is on earth (an embankment is solid, however
   * high), or on a deck too low to clear traffic. Streets pass over tunnels.
   */
  const trunkLow = (id: number, seg: number, t: number) => {
    const tl = lines[id]!.trunk!;
    const k = Math.min(tl.y.length - 1, seg + (t > 0.5 ? 1 : 0));
    const st = tl.structure[k]!;
    if (st === S_TUNNEL) return false;
    return st === S_GROUND || tl.y[k]! - tl.ground[k]! < P.freewayClearance;
  };

  // ---- 1. street deconfliction --------------------------------------------------------------
  const allowed = streetAllowed(mask, STREET_BLOCKED);
  let pieces = 0;
  for (const s of inp.streets) {
    const attrs: Attrs = {
      cls: s.cls, name: s.name, ref: null, roadId: `st:${s.district}:${s.name}`, lanes: s.lanes, oneWay: s.oneWay,
      speedKmh: s.speedKmh, district: s.district, trunk: false, culDeSac: s.culDeSac,
    };
    const half = corridorHalfWidth(layoutOf(attrs));
    const pts = s.pts;
    // Sample every ~5 m with the source segment index, test each sample.
    const samples: Array<{ x: number; z: number; seg: number; ok: boolean }> = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(len / 5));
      const dx = (b[0] - a[0]) / (len || 1), dz = (b[1] - a[1]) / (len || 1);
      for (let k = i === 0 ? 0 : 1; k <= n; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n;
        let ok = true;
        const r = half + 30;
        grid.query(x - r, z - r, x + r, z + r, (sg) => {
          if (!ok) return;
          const o = grid.owner(sg);
          const O = lines[o]!;
          const ax = grid.ax(sg), az = grid.az(sg), bx = grid.bx(sg), bz = grid.bz(sg);
          const ex = bx - ax, ez = bz - az;
          const l2 = ex * ex + ez * ez;
          let t = l2 > 0 ? ((x - ax) * ex + (z - az) * ez) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = Math.hypot(ax + ex * t - x, az + ez * t - z);
          if (o < nTrunk && isFast(O.attrs.cls)) {
            if (d < O.half + 6 && trunkLow(o, grid.index(sg), t)) ok = false;
            else if (d < half + O.half + P.parallelGap && Math.abs((dx * ex + dz * ez) / (Math.sqrt(l2) || 1)) > P.parallelCos && trunkLow(o, grid.index(sg), t)) ok = false;
            return;
          }
          if (o < nTrunk && trunkStructure(o, grid.index(sg), t) !== S_GROUND) {
            // Under a bridge / over a tunnel: only parallel runs conflict.
            if (d < half + O.half + P.parallelGap && Math.abs((dx * ex + dz * ez) / (Math.sqrt(l2) || 1)) > P.parallelCos) ok = false;
            return;
          }
          if (d < half + O.half + P.parallelGap && Math.abs((dx * ex + dz * ez) / (Math.sqrt(l2) || 1)) > P.parallelCos) ok = false;
        });
        samples.push({ x, z, seg: i, ok });
      }
    }
    // Runs of accepted samples become pieces (polyline of the run's samples, thinned).
    let i0 = -1;
    const flush = (i1: number) => {
      if (i0 < 0) return;
      const run = samples.slice(i0, i1 + 1);
      i0 = -1;
      if (run.length < 2) return;
      const piece: Vec2[] = [[run[0]!.x, run[0]!.z]];
      for (let k = 1; k < run.length - 1; k++) {
        // Keep the source vertices' shape: keep a sample every ~15 m or where the segment changes.
        if (run[k]!.seg !== run[k + 1]!.seg || k % 3 === 0) piece.push([run[k]!.x, run[k]!.z]);
      }
      piece.push([run[run.length - 1]!.x, run[run.length - 1]!.z]);
      const len = cumulative(piece);
      if (len[len.length - 1]! < P.minPiece) return;
      const cul: [boolean, boolean] = [s.culDeSac[0] && i0Start === 0, s.culDeSac[1] && i1 === samples.length - 1];
      addLine(piece, { ...attrs, culDeSac: cul }, null);
      pieces++;
    };
    let i0Start = 0;
    for (let k = 0; k < samples.length; k++) {
      if (samples[k]!.ok) {
        if (i0 < 0) {
          i0 = k;
          i0Start = k;
        }
      } else flush(k - 1);
    }
    flush(samples.length - 1);
  }
  lap('deconflict');

  // ---- junction records ---------------------------------------------------------------------
  const jx: number[] = [], jz: number[] = [], jParent: number[] = [];
  const jHash = new Map<number, number[]>();
  const hkey = (x: number, z: number) => (Math.floor(x / 8) + 4096) * 8192 + (Math.floor(z / 8) + 4096);
  const find = (j: number): number => {
    while (jParent[j] !== j) {
      jParent[j] = jParent[jParent[j]!]!;
      j = jParent[j]!;
    }
    return j;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) jParent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const junction = (x: number, z: number): number => {
    const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const list = jHash.get((cx + dx + 4096) * 8192 + (cz + dz + 4096));
        if (!list) continue;
        for (const j of list) if ((jx[j]! - x) ** 2 + (jz[j]! - z) ** 2 < P.mergeRadius ** 2) return j;
      }
    }
    const id = jx.length;
    jx.push(x);
    jz.push(z);
    jParent.push(id);
    const k = hkey(x, z);
    const list = jHash.get(k);
    if (list) list.push(id);
    else jHash.set(k, [id]);
    return id;
  };
  const cut = (L: Line, s: number, j: number) => {
    L.cutS.push(clamp(s, 0, L.length));
    L.cutJ.push(j);
  };

  // ---- 2. crossings -------------------------------------------------------------------------
  // Trunk × trunk from the trunk analysis.
  for (const c of trunk.crossings) {
    if (!c.atGrade) continue;
    const A = lines[c.a]!, B = lines[c.b]!;
    if (A.attrs.cls === 'freeway' && B.attrs.cls === 'freeway') continue;
    // Profiles that could not meet (one road already on a bridge there) pass each other.
    if (Math.abs(trunkY(A, c.sa) - trunkY(B, c.sb)) > 2.5) continue;
    const j = junction(c.x, c.z);
    cut(A, c.sa, j);
    cut(B, c.sb, j);
  }
  // Everything involving a street.
  for (let li = nTrunk; li < lines.length; li++) {
    const L = lines[li]!;
    for (let i = 0; i + 1 < L.pts.length; i++) {
      const a = L.pts[i]!, b = L.pts[i + 1]!;
      grid.query(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), (sg) => {
        const o = grid.owner(sg);
        if (o >= li) return; // each pair once (o < li), never with itself
        const hit = segmentIntersection(a[0], a[1], b[0], b[1], grid.ax(sg), grid.az(sg), grid.bx(sg), grid.bz(sg));
        if (!hit) return;
        const O = lines[o]!;
        const oi = grid.index(sg);
        if (o < nTrunk) {
          if (isFast(O.attrs.cls)) return;
          if (trunkStructure(o, oi, hit[1]) !== S_GROUND) return;
        }
        const x = a[0] + (b[0] - a[0]) * hit[0], z = a[1] + (b[1] - a[1]) * hit[0];
        const j = junction(x, z);
        cut(L, L.cum[i]! + (L.cum[i + 1]! - L.cum[i]!) * hit[0], j);
        cut(O, O.cum[oi]! + (O.cum[oi + 1]! - O.cum[oi]!) * hit[1], j);
      });
    }
  }
  lap('crossings');

  // ---- 3. dangling street ends: snap or extend ------------------------------------------------
  const capable = (sg: number, self: number): boolean => {
    const o = grid.owner(sg);
    if (o === self || lines[o]!.removed) return false;
    if (o < nTrunk) {
      if (isFreewayLine(o)) return false;
      if (trunkStructure(o, grid.index(sg), 0.5) !== S_GROUND) return false;
    }
    return true;
  };
  const hasCutNear = (L: Line, s: number, tol: number) => L.cutS.some((c) => Math.abs(c - s) < tol);
  const snapEnd = (L: Line, atStart: boolean, reach: number): boolean => {
    const s = atStart ? 0 : L.length;
    const p = atStart ? L.pts[0]! : L.pts[L.pts.length - 1]!;
    const q = atStart ? L.pts[1]! : L.pts[L.pts.length - 2]!;
    const hit = grid.nearest(p[0], p[1], P.snapRadius, (sg) => capable(sg, L.id) && grid.owner(sg) !== L.id);
    if (hit) {
      const o = grid.owner(hit.seg);
      const O = lines[o]!;
      const oi = grid.index(hit.seg);
      const x = grid.ax(hit.seg) + (grid.bx(hit.seg) - grid.ax(hit.seg)) * hit.t;
      const z = grid.az(hit.seg) + (grid.bz(hit.seg) - grid.az(hit.seg)) * hit.t;
      const j = junction(x, z);
      cut(L, s, j);
      cut(O, O.cum[oi]! + (O.cum[oi + 1]! - O.cum[oi]!) * hit.t, j);
      // Move the end onto the junction so the edge geometry meets the road.
      if (atStart) L.pts[0] = [x, z];
      else L.pts[L.pts.length - 1] = [x, z];
      return true;
    }
    if (reach <= 0) return false;
    // Straight ahead along the last segment.
    let dx = p[0] - q[0], dz = p[1] - q[1];
    const l = Math.hypot(dx, dz);
    if (l < 1e-6) return false;
    dx /= l;
    dz /= l;
    const ex = p[0] + dx * reach, ez = p[1] + dz * reach;
    let best: { t: number; sg: number; u: number } | null = null;
    grid.query(Math.min(p[0], ex), Math.min(p[1], ez), Math.max(p[0], ex), Math.max(p[1], ez), (sg) => {
      if (!capable(sg, L.id)) return;
      const h = segmentIntersection(p[0], p[1], ex, ez, grid.ax(sg), grid.az(sg), grid.bx(sg), grid.bz(sg));
      if (!h || h[0] * reach < 1) return;
      if (!best || h[0] < best.t) best = { t: h[0], sg, u: h[1] };
    });
    const b = best as { t: number; sg: number; u: number } | null;
    if (!b) return false;
    const x = p[0] + (ex - p[0]) * b.t, z = p[1] + (ez - p[1]) * b.t;
    // The extension must stay on allowed ground and never cross a freeway at grade (the street
    // was cut back from it on purpose).
    const n = Math.max(2, Math.ceil((b.t * reach) / 4));
    for (let k = 1; k < n; k++) {
      const t = k / n;
      if (!allowed(p[0] + (x - p[0]) * t, p[1] + (z - p[1]) * t)) return false;
    }
    let throughFreeway = false;
    grid.query(Math.min(p[0], x), Math.min(p[1], z), Math.max(p[0], x), Math.max(p[1], z), (sg) => {
      if (throughFreeway || !isFreewayLine(grid.owner(sg))) return;
      const h = segmentIntersection(p[0], p[1], x, z, grid.ax(sg), grid.az(sg), grid.bx(sg), grid.bz(sg));
      if (h && trunkLow(grid.owner(sg), grid.index(sg), h[1])) throughFreeway = true;
    });
    if (throughFreeway) return false;
    const o = grid.owner(b.sg);
    const O = lines[o]!;
    const oi = grid.index(b.sg);
    if (atStart) L.pts.unshift([x, z]);
    else L.pts.push([x, z]);
    const shift = atStart ? b.t * reach : 0;
    if (shift > 0) for (let k = 0; k < L.cutS.length; k++) L.cutS[k]! += shift;
    L.cum = cumulative(L.pts);
    L.length = L.cum[L.cum.length - 1]!;
    const j = junction(x, z);
    cut(L, atStart ? 0 : L.length, j);
    cut(O, O.cum[oi]! + (O.cum[oi + 1]! - O.cum[oi]!) * b.u, j);
    // Index the extension so later lines can meet it.
    const a0 = atStart ? L.pts[0]! : L.pts[L.pts.length - 2]!, a1 = atStart ? L.pts[1]! : L.pts[L.pts.length - 1]!;
    grid.add(L.id, atStart ? 0 : L.pts.length - 2, a0[0], a0[1], a1[0], a1[1]);
    return true;
  };
  for (let li = nTrunk; li < lines.length; li++) {
    const L = lines[li]!;
    for (const atStart of [true, false]) {
      const s = atStart ? 0 : L.length;
      if (hasCutNear(L, s, 1.5)) continue;
      if (L.attrs.culDeSac[atStart ? 0 : 1]) continue;
      snapEnd(L, atStart, P.extendReach);
    }
  }
  lap('ends');

  // ---- 4. merge cuts along each line ----------------------------------------------------------
  for (const L of lines) {
    const order = L.cutS.map((_, k) => k).sort((a, b) => L.cutS[a]! - L.cutS[b]!);
    for (let k = 1; k < order.length; k++) {
      const a = order[k - 1]!, b = order[k]!;
      if (L.cutS[b]! - L.cutS[a]! < P.mergeAlong) union(L.cutJ[a]!, L.cutJ[b]!);
    }
  }

  // ---- 5. connectivity ------------------------------------------------------------------------
  let connectors = 0;
  const lineParent = lines.map((_, i) => i);
  const lfind = (i: number): number => {
    while (lineParent[i] !== i) {
      lineParent[i] = lineParent[lineParent[i]!]!;
      i = lineParent[i]!;
    }
    return i;
  };
  const lunion = (a: number, b: number) => {
    const ra = lfind(a), rb = lfind(b);
    if (ra !== rb) lineParent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const relink = () => {
    for (let i = 0; i < lines.length; i++) lineParent[i] = i;
    const firstLineOf = new Map<number, number>();
    for (const L of lines) {
      if (L.removed) continue;
      for (const j of L.cutJ) {
        const r = find(j);
        const f = firstLineOf.get(r);
        if (f === undefined) firstLineOf.set(r, L.id);
        else lunion(f, L.id);
      }
    }
  };
  relink();
  // The trunk network (line 0's component) is the main component.
  const mainRoot = () => lfind(0);
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    const main = mainRoot();
    for (let li = nTrunk; li < lines.length; li++) {
      const L = lines[li]!;
      if (L.removed || lfind(li) === main) continue;
      // Try this component's dead ends (any line of it) against main-component roads.
      for (const atStart of [true, false]) {
        const s = atStart ? 0 : L.length;
        if (hasCutNear(L, s, 1.5)) continue;
        const p = atStart ? L.pts[0]! : L.pts[L.pts.length - 1]!;
        // Candidates: closest points on main-component roads within reach, nearest first; the
        // first that is clear of other roads and not too steep wins.
        const cands: Array<{ sg: number; t: number; d2: number }> = [];
        const R = P.connectReach;
        grid.query(p[0] - R, p[1] - R, p[0] + R, p[1] + R, (sg) => {
          if (!capable(sg, L.id) || lfind(grid.owner(sg)) !== main) return;
          const ax = grid.ax(sg), az = grid.az(sg), dx = grid.bx(sg) - ax, dz = grid.bz(sg) - az;
          const l2 = dx * dx + dz * dz;
          let t = l2 > 0 ? ((p[0] - ax) * dx + (p[1] - az) * dz) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d2 = (ax + dx * t - p[0]) ** 2 + (az + dz * t - p[1]) ** 2;
          if (d2 <= R * R) cands.push({ sg, t, d2 });
        });
        cands.sort((u, v) => u.d2 - v.d2 || u.sg - v.sg);
        let hit: { seg: number; t: number } | null = null;
        let x = 0, z = 0;
        for (const c of cands.slice(0, 16)) {
          const cx = grid.ax(c.sg) + (grid.bx(c.sg) - grid.ax(c.sg)) * c.t;
          const cz = grid.az(c.sg) + (grid.bz(c.sg) - grid.az(c.sg)) * c.t;
          if (!connectorGradeOk(p, [cx, cz], inp.terrain)) continue;
          if (!clearPath(p, [cx, cz], allowed, grid, lines, nTrunk, L.id, grid.owner(c.sg), trunkLow)) continue;
          hit = { seg: c.sg, t: c.t };
          x = cx;
          z = cz;
          break;
        }
        if (!hit) continue;
        const C = addLine([p, [x, z]], { ...L.attrs, culDeSac: [false, false], roadId: `${L.attrs.roadId}:link` }, null);
        const O = lines[grid.owner(hit.seg)]!;
        const oi = grid.index(hit.seg);
        const j0 = junction(p[0], p[1]);
        cut(L, s, j0);
        cut(C, 0, j0);
        const j1 = junction(x, z);
        cut(C, C.length, j1);
        cut(O, O.cum[oi]! + (O.cum[oi + 1]! - O.cum[oi]!) * hit.t, j1);
        connectors++;
        changed = true;
        relink();
        break;
      }
    }
    if (!changed) break;
  }
  relink();
  let droppedComponents = 0, droppedLength = 0;
  {
    const main = mainRoot();
    const dropped = new Set<number>();
    for (const L of lines) {
      if (L.removed || lfind(L.id) === main) continue;
      L.removed = true;
      droppedLength += L.length;
      dropped.add(lfind(L.id));
    }
    droppedComponents = dropped.size;
  }
  lap('connect');

  // ---- 6. nodes and edges -------------------------------------------------------------------
  const nodes: RoadNode[] = [];
  const nodeOfRoot = new Map<number, number>();
  const newNode = (x: number, y: number, z: number, kind: NodeKind): number => {
    const id = nodes.length;
    nodes.push({ id, x, y, z, kind, edges: [], control: 'none', radius: 0, culDeSac: false, approaches: [], connections: [], phases: [] });
    return id;
  };
  // Junction node positions: on the most important trunk line through it (its cut nearest the
  // mean of all the junction's records), else the record mean.
  const best = new Map<number, { rank: number; x: number; y: number; z: number; d: number }>();
  const meanAcc = new Map<number, { x: number; z: number; n: number }>();
  for (const L of lines) {
    if (L.removed) continue;
    for (let k = 0; k < L.cutS.length; k++) {
      const r = find(L.cutJ[k]!);
      const p = pointAtS(L, L.cutS[k]!);
      const m = meanAcc.get(r) ?? { x: 0, z: 0, n: 0 };
      m.x += p[0];
      m.z += p[1];
      m.n++;
      meanAcc.set(r, m);
    }
  }
  for (const L of lines) {
    if (L.removed || !L.trunk) continue;
    const rank = CLASS_PARAMS[L.attrs.cls].rank;
    for (let k = 0; k < L.cutS.length; k++) {
      const r = find(L.cutJ[k]!);
      const p = pointAtS(L, L.cutS[k]!);
      const m = meanAcc.get(r)!;
      const d = Math.hypot(p[0] - m.x / m.n, p[1] - m.z / m.n);
      const cur = best.get(r);
      if (!cur || rank > cur.rank || (rank === cur.rank && d < cur.d)) best.set(r, { rank, x: p[0], y: trunkY(L, L.cutS[k]!), z: p[1], d });
    }
  }
  const nodeFor = (j: number): number => {
    const r = find(j);
    let id = nodeOfRoot.get(r);
    if (id === undefined) {
      const b = best.get(r);
      if (b) id = newNode(b.x, b.y, b.z, 'junction');
      else {
        const m = meanAcc.get(r)!;
        const x = m.x / m.n, z = m.z / m.n;
        id = newNode(x, terrain.height(x, z), z, 'junction');
      }
      nodeOfRoot.set(r, id);
    }
    return id;
  };
  const edges: RoadEdge[] = [];
  const edgePieces: Piece[] = [];
  for (const L of lines) {
    if (L.removed) continue;
    // Cuts: junctions, plus structure joints for trunk lines.
    const cuts: Array<{ s: number; node: number }> = [];
    for (let k = 0; k < L.cutS.length; k++) cuts.push({ s: L.cutS[k]!, node: nodeFor(L.cutJ[k]!) });
    if (L.trunk) {
      const st = L.trunk.structure;
      const ds = L.length / (st.length - 1);
      for (let i = 1; i < st.length; i++) {
        if (st[i] === st[i - 1]) continue;
        const s = (i - 0.5) * ds;
        if (cuts.some((c) => Math.abs(c.s - s) < 3)) continue;
        const p = pointAtS(L, s);
        cuts.push({ s, node: newNode(p[0], trunkY(L, s), p[1], 'joint') });
      }
    }
    cuts.sort((a, b) => a.s - b.s);
    // Collapse repeated nodes / near-identical positions.
    const clean: Array<{ s: number; node: number }> = [];
    for (const c of cuts) {
      const last = clean[clean.length - 1];
      if (last && (last.node === c.node || c.s - last.s < 0.5)) continue;
      clean.push(c);
    }
    if (!clean.length || clean[0]!.s > 1) {
      const p = L.pts[0]!;
      clean.unshift({ s: 0, node: newNode(p[0], L.trunk ? trunkY(L, 0) : terrain.height(p[0], p[1]), p[1], 'end') });
      if (!L.trunk) nodes[clean[0]!.node]!.culDeSac = true;
    }
    if (clean[clean.length - 1]!.s < L.length - 1) {
      const p = L.pts[L.pts.length - 1]!;
      clean.push({ s: L.length, node: newNode(p[0], L.trunk ? trunkY(L, L.length) : terrain.height(p[0], p[1]), p[1], 'end') });
      if (!L.trunk) nodes[clean[clean.length - 1]!.node]!.culDeSac = true;
    }
    for (let k = 0; k + 1 < clean.length; k++) {
      const c0 = clean[k]!, c1 = clean[k + 1]!;
      if (c0.node === c1.node || c1.s - c0.s < 1) continue;
      edgePieces.push({ L, s0: c0.s, s1: c1.s, a: c0.node, b: c1.node });
    }
  }
  relaxNodeHeights(nodes, edgePieces);
  for (const pc of edgePieces) edges.push(makeEdge(edges.length, pc.L, pc.s0, pc.s1, nodes[pc.a]!, nodes[pc.b]!, inp));
  // Remove duplicate edges (same node pair, overlapping) keeping the most important.
  const pairSeen = new Map<string, number>();
  const keep = new Uint8Array(edges.length).fill(1);
  for (const e of edges) {
    const k = e.a < e.b ? `${e.a}:${e.b}` : `${e.b}:${e.a}`;
    const prev = pairSeen.get(k);
    if (prev === undefined) {
      pairSeen.set(k, e.id);
      continue;
    }
    const pe = edges[prev]!;
    if (Math.abs(pe.length - e.length) > Math.max(10, 0.2 * e.length)) continue; // genuinely different routes
    if (CLASS_PARAMS[e.cls].rank > CLASS_PARAMS[pe.cls].rank) {
      keep[prev] = 0;
      pairSeen.set(k, e.id);
    } else keep[e.id] = 0;
  }
  // Drop dead-end stubs shorter than STUB_MIN (overshoots past a junction), repeatedly.
  const STUB_MIN = 8;
  for (let pass = 0; pass < 3; pass++) {
    const deg = new Int32Array(nodes.length);
    for (const e of edges) if (keep[e.id]) {
      deg[e.a]!++;
      deg[e.b]!++;
    }
    let removed = 0;
    for (const e of edges) {
      if (!keep[e.id] || e.length >= STUB_MIN) continue;
      if ((deg[e.a] === 1) !== (deg[e.b] === 1)) {
        keep[e.id] = 0;
        removed++;
      }
    }
    if (!removed) break;
  }
  // Street fragments the stub and duplicate removal cut off from the network go too.
  {
    const parent = new Int32Array(nodes.length);
    for (let i = 0; i < parent.length; i++) parent[i] = i;
    const root = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]!]!;
        i = parent[i]!;
      }
      return i;
    };
    for (const e of edges) if (keep[e.id]) parent[root(e.a)] = root(e.b);
    const size = new Map<number, number>();
    for (const e of edges) if (keep[e.id]) size.set(root(e.a), (size.get(root(e.a)) ?? 0) + 1);
    let main = -1, mainSize = -1;
    for (const [r, n] of size) if (n > mainSize) {
      main = r;
      mainSize = n;
    }
    for (const e of edges) {
      if (!keep[e.id] || e.trunk || root(e.a) === main) continue;
      keep[e.id] = 0;
      droppedLength += e.length;
    }
  }
  const finalEdges: RoadEdge[] = [];
  for (const e of edges) {
    if (!keep[e.id]) continue;
    e.id = finalEdges.length;
    finalEdges.push(e);
  }
  // Compact nodes: drop unused, rebuild incidence sorted clockwise.
  const used = new Int32Array(nodes.length).fill(-1);
  const finalNodes: RoadNode[] = [];
  for (const e of finalEdges) {
    for (const n of [e.a, e.b]) {
      if (used[n]! < 0) {
        used[n] = finalNodes.length;
        const nn = nodes[n]!;
        finalNodes.push({ ...nn, id: finalNodes.length, edges: [] });
      }
    }
    e.a = used[e.a]!;
    e.b = used[e.b]!;
  }
  for (const e of finalEdges) {
    finalNodes[e.a]!.edges.push(e.id);
    if (e.b !== e.a) finalNodes[e.b]!.edges.push(e.id);
  }
  const openedOneWays = repairOneWays(finalNodes, finalEdges);
  for (const n of finalNodes) {
    n.edges.sort((p, q) => leaveAngle(finalEdges[p]!, n.id) - leaveAngle(finalEdges[q]!, n.id));
    const deg = n.edges.length;
    if (n.kind === 'junction' && deg <= 2) n.kind = deg === 1 ? 'end' : 'joint';
    if (n.kind === 'end' && deg > 1) n.kind = deg === 2 ? 'joint' : 'junction';
    if (deg !== 1) n.culDeSac = false;
    let r = 0;
    for (const id of n.edges) r = Math.max(r, finalEdges[id]!.halfWidth);
    n.radius = n.culDeSac ? Math.max(9, r + 4) : deg >= 3 ? r + 2 : r;
  }
  lap('edges');
  return {
    nodes: finalNodes,
    edges: finalEdges,
    stats: {
      streetCandidates: inp.streets.length, streetPieces: pieces, junctionRecords: jx.length, connectors,
      droppedComponents, droppedLength, openedOneWays, ms,
    },
  };
}

// ------------------------------------------------------------------------------------------------

/**
 * One-way streets must never trap traffic. At every node, each arm that brings traffic in needs
 * another arm to leave by, and each arm that takes traffic out needs another arm to be fed from
 * (U-turns are only built at dead ends). Where that fails (a one-way dead end, one-way streets
 * that all point into one junction, a two-way street continuing as a one-way pointing at it), the
 * node's one-way street edges are opened to two-way traffic, repeatedly until every node passes.
 * Ramps and freeways keep their direction. Returns the number of edges opened.
 */
function repairOneWays(nodes: readonly RoadNode[], edges: readonly RoadEdge[]): number {
  const enters = (e: RoadEdge, n: number) => (e.b === n && e.lanesF > 0) || (e.a === n && e.lanesB > 0);
  const leaves = (e: RoadEdge, n: number) => (e.a === n && e.lanesF > 0) || (e.b === n && e.lanesB > 0);
  let opened = 0;
  for (let pass = 0; pass < 12; pass++) {
    let changed = 0;
    for (const n of nodes) {
      const arms = n.edges;
      let ok = true;
      if (arms.length === 1) ok = enters(edges[arms[0]!]!, n.id) === leaves(edges[arms[0]!]!, n.id);
      else {
        for (let i = 0; i < arms.length && ok; i++) {
          const e = edges[arms[i]!]!;
          let otherIn = false, otherOut = false;
          for (let j = 0; j < arms.length; j++) {
            if (j === i) continue;
            const o = edges[arms[j]!]!;
            if (enters(o, n.id)) otherIn = true;
            if (leaves(o, n.id)) otherOut = true;
          }
          if ((enters(e, n.id) && !otherOut) || (leaves(e, n.id) && !otherIn)) ok = false;
        }
      }
      if (ok) continue;
      for (const id of arms) {
        const e = edges[id]!;
        if (!e.oneWay || e.cls === 'ramp' || e.cls === 'freeway') continue;
        const layout = { lanesF: e.lanesF, lanesB: e.lanesF, oneWay: false, section: e.section };
        e.oneWay = false;
        e.lanesB = e.lanesF;
        e.halfWidth = carriagewayHalfWidth(layout);
        e.corridorHalf = corridorHalfWidth(layout);
        changed++;
      }
    }
    opened += changed;
    if (!changed) break;
  }
  return opened;
}

function makeEdge(id: number, L: Line, s0: number, s1: number, A: RoadNode, B: RoadNode, inp: GraphInput): RoadEdge {
  const P = GRAPH_PARAMS;
  const attrs = L.attrs;
  const layout = layoutOf(attrs);
  const section = layout.section;
  // Horizontal geometry: the line's points strictly inside (s0, s1), ends on the nodes.
  const xz: Vec2[] = [[A.x, A.z]];
  for (let i = 0; i < L.pts.length; i++) {
    const s = L.cum[i]!;
    if (s > s0 + 0.5 && s < s1 - 0.5) xz.push(L.pts[i]!);
  }
  xz.push([B.x, B.z]);
  let y: number[];
  let pts2: Vec2[];
  let structure: Structure = 'ground';
  if (L.trunk) {
    pts2 = xz;
    // Trunk heights from the trunk profile at the corresponding arc lengths.
    const cum = cumulative(pts2);
    const span = s1 - s0;
    const total = cum[cum.length - 1]! || 1;
    y = pts2.map((_, k) => trunkY(L, s0 + (cum[k]! / total) * span));
    // A junction shared with a more important road takes that road's height: blend the
    // difference in over up to 80 m instead of a step in the last segment.
    const d0 = A.y - y[0]!, d1 = B.y - y[y.length - 1]!;
    const ramp = Math.min(80, total / 2);
    for (let k = 0; k < y.length; k++) {
      const c = cum[k]!;
      if (c < ramp) y[k]! += d0 * (1 - c / ramp);
      if (total - c < ramp) y[k]! += d1 * (1 - (total - c) / ramp);
    }
    y[0] = A.y;
    y[y.length - 1] = B.y;
    const st = L.trunk.structure;
    const ds = L.length / (st.length - 1);
    structure = STRUCTURES[st[Math.min(st.length - 1, Math.round((s0 + s1) / 2 / ds))]!]!;
  } else {
    // Streets: resample, follow the terrain within the class grade between the node heights.
    pts2 = resampleKeep(xz, P.streetDs);
    const ground = new Float64Array(pts2.length);
    for (let k = 0; k < pts2.length; k++) ground[k] = inp.terrain.height(pts2[k]![0], pts2[k]![1]);
    const cum = cumulative(pts2);
    const len = cum[cum.length - 1]!;
    const cp = CLASS_PARAMS[attrs.cls];
    if (pts2.length >= 3 && len > 0) {
      const h = solveProfile({ ds: len / (pts2.length - 1), ground, maxGrade: cp.maxGrade, smoothWindow: cp.smoothWindow, start: A.y, end: B.y });
      y = Array.from(h);
    } else y = pts2.map((_, k) => (k === 0 ? A.y : B.y));
  }
  const n = pts2.length;
  const pts = new Float64Array(n * 3);
  for (let k = 0; k < n; k++) {
    pts[k * 3] = pts2[k]![0];
    pts[k * 3 + 1] = y[k]!;
    pts[k * 3 + 2] = pts2[k]![1];
  }
  const cum = new Float64Array(cumulative(pts2));
  const mid = pts2[n >> 1]!;
  const district = attrs.district ?? inp.geo.districtAt(mid[0], mid[1]).id;
  const yArr = Float64Array.from(y);
  const length = cum[n - 1]!;
  return {
    id, a: A.id, b: B.id, cls: attrs.cls, name: attrs.name, ref: attrs.ref, roadId: attrs.roadId, trunk: attrs.trunk,
    district, structure, oneWay: attrs.oneWay, lanesF: attrs.lanes, lanesB: attrs.oneWay ? 0 : attrs.lanes, section,
    halfWidth: carriagewayHalfWidth(layout), corridorHalf: corridorHalfWidth(layout), speedKmh: attrs.speedKmh,
    pts, cum, length, firstLane: 0,
    maxGrade: n >= 2 ? maxGradeAlong(yArr, cum, 20) : 0,
  };
}

/**
 * Steepest grade over `window` metres of arc length (non-uniform samples: trunk edges start and
 * end at junctions between profile samples). Shorter polylines report their end-to-end grade.
 */
export function maxGradeAlong(y: ArrayLike<number>, cum: ArrayLike<number>, window: number): number {
  const n = y.length;
  if (n < 2) return 0;
  const total = cum[n - 1]!;
  if (total <= window) return total > 1e-6 ? Math.abs(y[n - 1]! - y[0]!) / total : 0;
  let best = 0;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (j < i) j = i;
    while (j < n - 1 && cum[j]! - cum[i]! < window) j++;
    const d = cum[j]! - cum[i]!;
    if (d < window) break;
    best = Math.max(best, Math.abs(y[j]! - y[i]!) / d);
  }
  return best;
}

function layoutOf(a: Attrs): { lanesF: number; lanesB: number; oneWay: boolean; section: CrossSection } {
  const base = CLASS_PARAMS[a.cls].section;
  // Local one-way streets have parking both sides; avenues with 2 lanes get a median.
  const section: CrossSection = a.cls === 'collector' && a.lanes >= 2 ? { ...base, median: 2.5 } : base;
  return { lanesF: a.lanes, lanesB: a.oneWay ? 0 : a.lanes, oneWay: a.oneWay, section };
}

interface Piece {
  L: Line;
  s0: number;
  s1: number;
  a: number;
  b: number;
}

/**
 * Street junction heights start on the terrain; where two junctions of a street piece differ
 * more than the class's grade allows over its length (a side street meeting an arterial in a
 * cutting, a short link up a bank), the free (non-trunk) ends are moved towards each other —
 * Gauss–Seidel passes of a Lipschitz projection, trunk nodes fixed. The street profiles and the
 * terrain grading then cut and fill to the new heights.
 */
function relaxNodeHeights(nodes: RoadNode[], pieces: readonly Piece[]): void {
  const fixed = new Uint8Array(nodes.length);
  for (const pc of pieces) if (pc.L.trunk) fixed[pc.a] = fixed[pc.b] = 1;
  const street = pieces.filter((pc) => !pc.L.trunk);
  for (let pass = 0; pass < 200; pass++) {
    let worst = 0;
    for (const pc of street) {
      const A = nodes[pc.a]!, B = nodes[pc.b]!;
      // The edge runs between the node positions, which can sit closer than the cut positions.
      const run = Math.min(pc.s1 - pc.s0, Math.hypot(B.x - A.x, B.z - A.z));
      const lim = CLASS_PARAMS[pc.L.attrs.cls].maxGrade * 0.9 * run;
      const d = B.y - A.y;
      const ex = Math.abs(d) - lim;
      if (ex <= 1e-3) continue;
      worst = Math.max(worst, ex);
      const sg = Math.sign(d);
      if (fixed[pc.a] && fixed[pc.b]) continue;
      if (fixed[pc.a]) B.y -= sg * ex;
      else if (fixed[pc.b]) A.y += sg * ex;
      else {
        A.y += (sg * ex) / 2;
        B.y -= (sg * ex) / 2;
      }
    }
    if (worst < 0.01) break;
  }
}

function trunkY(L: Line, s: number): number {
  const t = L.trunk!;
  const ds = L.length / (t.y.length - 1);
  const f = clamp(s / ds, 0, t.y.length - 1);
  const i = Math.min(t.y.length - 2, Math.floor(f));
  const u = f - i;
  return t.y[i]! * (1 - u) + t.y[i + 1]! * u;
}

function pointAtS(L: Line, s: number): Vec2 {
  const c = L.cum;
  if (s <= 0) return L.pts[0]!;
  if (s >= L.length) return L.pts[L.pts.length - 1]!;
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (c[m]! <= s) lo = m;
    else hi = m;
  }
  const seg = c[hi]! - c[lo]!;
  const t = seg > 0 ? (s - c[lo]!) / seg : 0;
  const a = L.pts[lo]!, b = L.pts[hi]!;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function cumulative(pts: readonly Vec2[]): number[] {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  return out;
}

/** Resample to about `step` spacing, keeping the first and last points exactly. */
function resampleKeep(pts: readonly Vec2[], step: number): Vec2[] {
  const cum = cumulative(pts);
  const total = cum[cum.length - 1]!;
  const n = Math.max(1, Math.round(total / step));
  const out: Vec2[] = [];
  let j = 0;
  for (let k = 0; k <= n; k++) {
    const s = (total * k) / n;
    while (j + 1 < cum.length - 1 && cum[j + 1]! < s) j++;
    const seg = cum[j + 1]! - cum[j]!;
    const t = seg > 0 ? (s - cum[j]!) / seg : 0;
    const a = pts[j]!, b = pts[Math.min(j + 1, pts.length - 1)]!;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  out[0] = pts[0]!;
  out[out.length - 1] = pts[pts.length - 1]!;
  return out;
}

/** Direction angle (atan2(dz, dx)) of an edge leaving node `n`. */
export function leaveAngle(e: RoadEdge, n: number): number {
  const p = e.pts;
  const k = p.length / 3;
  if (e.a === n) {
    const j = Math.min(k - 1, pickAhead(e, true));
    return Math.atan2(p[j * 3 + 2]! - p[2]!, p[j * 3]! - p[0]!);
  }
  const j = Math.max(0, pickAhead(e, false));
  return Math.atan2(p[j * 3 + 2]! - p[(k - 1) * 3 + 2]!, p[j * 3]! - p[(k - 1) * 3]!);
}

/** Index of the point ~10 m in from the given end (robust leave direction). */
function pickAhead(e: RoadEdge, fromA: boolean): number {
  const k = e.cum.length;
  if (fromA) {
    for (let i = 1; i < k; i++) if (e.cum[i]! >= Math.min(10, e.length * 0.5)) return i;
    return k - 1;
  }
  for (let i = k - 2; i >= 0; i--) if (e.length - e.cum[i]! >= Math.min(10, e.length * 0.5)) return i;
  return 0;
}

/**
 * A straight connector must be drivable: end-to-end grade within CONNECTOR_GRADE and no 30 m
 * stretch of the ground under it steeper than twice that (the profile cuts and fills the rest).
 */
export const CONNECTOR_GRADE = 0.14;

function connectorGradeOk(a: Vec2, b: Vec2, terrain: { height(x: number, z: number): number }): boolean {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1) return true;
  const ha = terrain.height(a[0], a[1]), hb = terrain.height(b[0], b[1]);
  if (Math.abs(hb - ha) / len > CONNECTOR_GRADE) return false;
  const n = Math.max(1, Math.ceil(len / 10));
  let prev = ha;
  const step = len / n;
  const win: number[] = [ha];
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    const h = terrain.height(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
    win.push(h);
    const back = Math.max(0, win.length - 1 - Math.ceil(30 / step));
    if (Math.abs(h - win[back]!) / (step * (win.length - 1 - back)) > 2 * CONNECTOR_GRADE) return false;
    prev = h;
  }
  void prev;
  return true;
}

/** A straight connector must stay on allowed ground and not cross any road (other than its ends). */
function clearPath(
  a: Vec2, b: Vec2, allowed: (x: number, z: number) => boolean, grid: SegmentGrid, lines: Line[], nTrunk: number,
  self: number, target: number, trunkLow: (id: number, seg: number, t: number) => boolean,
): boolean {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(2, Math.ceil(len / 4));
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if (!allowed(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false;
  }
  let crosses = false;
  grid.query(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), (sg) => {
    if (crosses) return;
    const o = grid.owner(sg);
    if (o === self || o === target || lines[o]!.removed) return;
    const h = segmentIntersection(a[0], a[1], b[0], b[1], grid.ax(sg), grid.az(sg), grid.bx(sg), grid.bz(sg));
    if (!h || h[0] < 0.02 || h[0] > 0.98) return;
    if (o < nTrunk && isFast(lines[o]!.attrs.cls) && !trunkLow(o, grid.index(sg), h[1])) return; // passes under
    crosses = true;
  });
  return !crosses;
}

function isFast(cls: NetClass): boolean {
  return cls === 'freeway' || cls === 'ramp';
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
