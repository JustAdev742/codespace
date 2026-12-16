/**
 * World generation acceptance tests on the real map spec (seed 1): determinism, network
 * topology, grades, water, junction and lane consistency, the railway, graded ground, building
 * placement rules, landmarks, the query facade, and measured generation times.
 *
 * Generating the world takes about 4 s on this container's CPU; the suite builds it three times
 * (two identical seeds for determinism, one other seed without the city).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { pointInPolygon, type Vec2 } from '../../math/geom2d';
import { islaSantosGeo, islaSantosSpec } from '../mapData';
import type { BuildingPlan } from './cityTypes';
import { LANDMARKS } from './landmarks';
import { CLASS_PARAMS, type NetClass, type RoadEdge } from './roadTypes';
import { RAIL_PARAMS } from './roads';
import { segmentIntersection } from './spatial';
import { CELL_SIZE, generateWorld, type WorldCell, type WorldData } from './world';

const spec = islaSantosSpec();
const geo = islaSantosGeo();

/** FNV-1a over numbers (rounded to the mm) and strings. */
class Hash {
  h = 0x811c9dc5;
  num(v: number): this {
    return this.str(Number.isFinite(v) ? (Math.round(v * 1000) / 1000).toString() : String(v));
  }
  str(s: string): this {
    for (let i = 0; i < s.length; i++) {
      this.h ^= s.charCodeAt(i);
      this.h = Math.imul(this.h, 0x01000193);
    }
    this.h ^= 0x2c;
    this.h = Math.imul(this.h, 0x01000193);
    return this;
  }
  arr(a: ArrayLike<number>): this {
    for (let i = 0; i < a.length; i++) this.num(a[i]!);
    return this;
  }
}

function roadsHash(w: WorldData): number {
  const h = new Hash();
  for (const n of w.roads.nodes) {
    h.num(n.x).num(n.y).num(n.z).str(n.kind).str(n.control);
    for (const c of n.connections) h.num(c.from).num(c.to);
  }
  for (const e of w.roads.edges) h.num(e.a).num(e.b).str(e.cls).str(e.name).str(e.structure).num(e.lanesF).num(e.lanesB).arr(e.pts);
  for (const r of w.roads.rails) h.arr(r.pts).arr(r.structure);
  return h.h >>> 0;
}

function cellHash(c: WorldCell): number {
  const h = new Hash();
  for (const l of c.lots) h.str(l.id).arr(l.poly.flat()).num(l.frontEdge).str(l.archetype);
  for (const b of c.buildings) {
    h.str(b.id).str(b.kind).str(b.styleId).num(b.height).num(b.baseY);
    for (const p of b.parts) h.arr(p.footprint.flat()).num(p.y0).num(p.y1).str(p.roof);
  }
  for (const d of c.decks) h.num(d.edge).num(d.ax).num(d.ay).num(d.az);
  return h.h >>> 0;
}

/** Cells overlapping the island's land, in row-major order. */
function landCells(w: WorldData): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const b = spec.bounds;
  for (let cz = Math.floor(b.minZ / CELL_SIZE); cz <= Math.floor(b.maxZ / CELL_SIZE); cz++) {
    for (let cx = Math.floor(b.minX / CELL_SIZE); cx <= Math.floor(b.maxX / CELL_SIZE); cx++) {
      let land = false;
      for (let j = 0; j <= 4 && !land; j++) for (let i = 0; i <= 4 && !land; i++) land = w.geo.isLand((cx + i / 4) * CELL_SIZE, (cz + j / 4) * CELL_SIZE);
      if (land) out.push([cx, cz]);
    }
  }
  return out;
}

function quantile(v: number[], q: number): number {
  const s = v.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
}

/** Union-find components of the edges passing `keep`. */
function components(w: WorldData, keep: (e: RoadEdge) => boolean): number[] {
  const parent = new Int32Array(w.roads.nodes.length).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (const e of w.roads.edges) if (keep(e)) parent[find(e.a)] = find(e.b);
  const size = new Map<number, number>();
  for (const e of w.roads.edges) if (keep(e)) size.set(find(e.a), (size.get(find(e.a)) ?? 0) + 1);
  return [...size.values()].sort((a, b) => b - a);
}

/** Distance from segment (a, b) to polygon `poly` (0 when they touch or the segment is inside). */
function segPolyDist(ax: number, az: number, bx: number, bz: number, poly: readonly Vec2[]): number {
  if (pointInPolygon(ax, az, poly) || pointInPolygon(bx, bz, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
    if (segmentIntersection(ax, az, bx, bz, p[0], p[1], q[0], q[1])) return 0;
    best = Math.min(best, ptSeg(p[0], p[1], ax, az, bx, bz), ptSeg(ax, az, p[0], p[1], q[0], q[1]), ptSeg(bx, bz, p[0], p[1], q[0], q[1]));
  }
  return best;
}

function ptSeg(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(ax + dx * t - x, az + dz * t - z);
}

/** Convex footprint pulled 5 cm towards its centroid: shared walls do not count as overlaps. */
function shrink(poly: readonly Vec2[]): Vec2[] {
  const cx = poly.reduce((s, q) => s + q[0], 0) / poly.length, cz = poly.reduce((s, q) => s + q[1], 0) / poly.length;
  return poly.map(([x, z]) => {
    const d = Math.hypot(x - cx, z - cz) || 1;
    return [x + ((cx - x) / d) * 0.05, z + ((cz - z) / d) * 0.05] as Vec2;
  });
}

function polysOverlap(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!, q = a[(i + 1) % a.length]!;
    if (segPolyDist(p[0], p[1], q[0], q[1], b) === 0) return true;
  }
  return false;
}

describe('generateWorld (Isla Santos, seed 1)', () => {
  let W: WorldData;
  let W2: WorldData;
  let cells: Array<[number, number]>;
  const cellMs: number[] = [];

  beforeAll(() => {
    W = generateWorld(spec, geo, 1);
    W2 = generateWorld(spec, geo, 1);
    cells = landCells(W);
    for (const [cx, cz] of cells) cellMs.push(W.cell(cx, cz).ms);
  });

  it('reports global and per-cell generation times', () => {
    const t = W.timings;
    console.info(
      `[world] generateWorld ${t.total!.toFixed(0)} ms: terrain ${t.terrain!.toFixed(0)}, roads ${t.roads!.toFixed(0)} ` +
        `(trunk ${t['roads.trunk']!.toFixed(0)}, interchanges ${t['roads.interchanges']!.toFixed(0)}, streets ${t['roads.streets']!.toFixed(0)}, graph ${t['roads.graph']!.toFixed(0)}, ` +
        `lanes ${t['roads.lanes']!.toFixed(0)}, rails ${t['roads.rails']!.toFixed(0)}), city ${t.city!.toFixed(0)} | ` +
        `${cells.length} land cells: per cell p50 ${quantile(cellMs, 0.5).toFixed(1)} ms, p95 ${quantile(cellMs, 0.95).toFixed(1)} ms, ` +
        `max ${Math.max(...cellMs).toFixed(1)} ms, sum ${cellMs.reduce((a, b) => a + b, 0).toFixed(0)} ms`,
    );
    // Budgets with generous headroom for a loaded CI machine (measured ≈ 4 s and ≈ 10 ms / cell).
    expect(t.total!).toBeLessThan(20_000);
    expect(quantile(cellMs, 0.95)).toBeLessThan(250);
  });

  it('is deterministic: same seed → identical network and cells, whatever order cells are requested in', () => {
    expect(roadsHash(W2)).toBe(roadsHash(W));
    expect(W2.city!.blocks.length).toBe(W.city!.blocks.length);
    expect(W2.city!.landmarks.map((p) => p.id + p.parts.map((q) => q.footprint.flat().join()).join())).toEqual(
      W.city!.landmarks.map((p) => p.id + p.parts.map((q) => q.footprint.flat().join()).join()),
    );
    // W2 plans its cells in reverse order.
    const sample = cells.filter((_, i) => i % 7 === 0);
    for (const [cx, cz] of sample.slice().reverse()) W2.cell(cx, cz);
    for (const [cx, cz] of sample) expect(cellHash(W2.cell(cx, cz))).toBe(cellHash(W.cell(cx, cz)));
  });

  it('a different seed gives a different street network', () => {
    const other = generateWorld(spec, geo, 2, { city: false });
    expect(roadsHash(other)).not.toBe(roadsHash(W));
  });

  it('the trunk network is one connected component and every street network connects to it', () => {
    const trunk = components(W, (e) => e.trunk);
    expect(trunk.length).toBe(1);
    const all = components(W, () => true);
    expect(all.length).toBe(1);
    // Every spec road is present.
    const ids = new Set(W.roads.edges.map((e) => e.roadId));
    for (const r of spec.roads) expect(ids.has(r.id), r.id).toBe(true);
    // Every district with a street pattern has streets.
    const streets = new Map<string, number>();
    for (const e of W.roads.edges) if (!e.trunk) streets.set(e.district, (streets.get(e.district) ?? 0) + 1);
    for (const d of spec.districts) if (d.streets.pattern !== 'none') expect(streets.get(d.id) ?? 0, d.id).toBeGreaterThan(0);
  });

  it('keeps every edge within its class grade limit', () => {
    const worst: Partial<Record<NetClass, number>> = {};
    for (const e of W.roads.edges) worst[e.cls] = Math.max(worst[e.cls] ?? 0, e.maxGrade);
    console.info(`[world] steepest edge per class: ${JSON.stringify(Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, +v!.toFixed(3)])))}`);
    for (const e of W.roads.edges) {
      // Generated hillside streets follow the terrain: up to 18 % allowed (design target 15 %).
      // Trunk classes: the design limit plus 0.5 % for the junction height blends on short edges.
      const limit = e.cls === 'local' || e.cls === 'service' ? 0.18 : CLASS_PARAMS[e.cls].maxGrade + 0.005;
      expect(e.maxGrade, `${e.cls} ${e.roadId} edge ${e.id}`).toBeLessThanOrEqual(limit);
    }
    expect(worst.freeway!).toBeLessThanOrEqual(0.061);
  });

  it('crosses water only on bridges (roads and rail)', () => {
    for (const e of W.roads.edges) {
      if (e.structure === 'bridge' || e.structure === 'viaduct') continue;
      for (let i = 0; i < e.pts.length / 3; i++) expect(geo.isLand(e.pts[i * 3]!, e.pts[i * 3 + 2]!), `${e.roadId} ${e.structure}`).toBe(true);
    }
    for (const r of W.roads.rails) {
      for (let i = 0; i < r.pts.length / 3; i++) {
        if (r.structure[i] === 1 || r.structure[i] === 2) continue;
        expect(geo.isLand(r.pts[i * 3]!, r.pts[i * 3 + 2]!), `${r.id} sample ${i}`).toBe(true);
      }
    }
  });

  it('harbour bridges leave a navigation channel and Miramar Blvd bridges the lake', () => {
    for (const [id, minChannel] of [['terminal_island_bridge', 200], ['port_gateway_bridge', 200], ['miramar_blvd', 0]] as const) {
      let channel = 0, run = 0, wet = 0;
      for (const e of W.roads.edges) {
        if (e.roadId !== id) continue;
        for (let i = 0; i + 1 < e.pts.length / 3; i++) {
          const x = e.pts[i * 3]!, z = e.pts[i * 3 + 2]!;
          const wl = W.terrain.waterLevelAt(x, z);
          if (wl === null || geo.isLand(x, z)) {
            run = 0;
            continue;
          }
          wet++;
          expect(e.structure, `${id} over water`).toBe('bridge');
          run = e.pts[i * 3 + 1]! - wl >= 20 ? run + (e.cum[i + 1]! - e.cum[i]!) : 0;
          channel = Math.max(channel, run);
        }
      }
      expect(wet, id).toBeGreaterThan(0);
      expect(channel, `${id}: longest stretch with ≥ 20 m clearance`).toBeGreaterThanOrEqual(minChannel);
    }
  });

  it('freeways never meet other roads at grade except at their termini', () => {
    for (const n of W.roads.nodes) {
      const cls = n.edges.map((id) => W.roads.edges[id]!.cls);
      const fw = cls.filter((c) => c === 'freeway').length;
      if (!fw || cls.every((c) => c === 'freeway' || c === 'ramp')) continue;
      expect(fw, `node ${n.id} at ${n.x.toFixed(0)},${n.z.toFixed(0)}: ${cls.join()}`).toBe(1);
    }
  });

  it('has a junction wherever two ground-level roads cross', () => {
    const idx = W.roads.index;
    const E = W.roads.edges;
    let unnoded = 0;
    for (const e of E) {
      if (e.structure !== 'ground') continue;
      const p = e.pts;
      for (let i = 0; i + 1 < p.length / 3; i++) {
        const ax = p[i * 3]!, az = p[i * 3 + 2]!, bx = p[i * 3 + 3]!, bz = p[i * 3 + 5]!;
        idx.query(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), (sg) => {
          const o = E[idx.owner(sg)]!;
          if (o.id <= e.id || o.structure !== 'ground') return;
          const k = idx.index(sg);
          const q = o.pts;
          const hit = segmentIntersection(ax, az, bx, bz, q[k * 3]!, q[k * 3 + 2]!, q[k * 3 + 3]!, q[k * 3 + 5]!);
          if (!hit || hit[0] <= 1e-6 || hit[0] >= 1 - 1e-6 || hit[1] <= 1e-6 || hit[1] >= 1 - 1e-6) return;
          const x = ax + (bx - ax) * hit[0], z = az + (bz - az) * hit[0];
          const shared = [e.a, e.b].filter((nd) => nd === o.a || nd === o.b).map((nd) => W.roads.nodes[nd]!);
          if (shared.some((nd) => Math.hypot(nd.x - x, nd.z - z) < 12)) return;
          unnoded++;
        });
      }
    }
    expect(unnoded).toBe(0);
  });

  it('junction lane connectivity is consistent and every lane can reach every other', () => {
    const { nodes, edges, lanes } = W.roads;
    let wrong = 0, traps = 0;
    for (const n of nodes) {
      const from = new Set<number>();
      for (const c of n.connections) {
        const lf = lanes[c.from]!, lt = lanes[c.to]!;
        const ef = edges[lf.edge]!, et = edges[lt.edge]!;
        const enters = (lf.dir === 1 ? ef.b : ef.a) === n.id;
        const leaves = (lt.dir === 1 ? et.a : et.b) === n.id;
        if (!enters || !leaves) wrong++;
        from.add(c.from);
      }
      for (const id of n.edges) {
        const e = edges[id]!;
        const enterDir = e.b === n.id ? 1 : -1;
        for (let k = e.firstLane; k < e.firstLane + e.lanesF + e.lanesB; k++) if (lanes[k]!.dir === enterDir && !from.has(k)) traps++;
      }
      if (n.edges.length >= 3 && n.kind === 'junction') expect(['signal', 'stop', 'allway_stop', 'yield', 'priority']).toContain(n.control);
    }
    expect(wrong).toBe(0);
    expect(traps).toBe(0);
    // Strongly connected components of the lane graph (iterative Tarjan).
    const N = lanes.length;
    const adj: number[][] = Array.from({ length: N }, () => []);
    for (const n of nodes) for (const c of n.connections) adj[c.from]!.push(c.to);
    const idx = new Int32Array(N).fill(-1), low = new Int32Array(N), on = new Uint8Array(N);
    const st: number[] = [];
    let counter = 0, largest = 0;
    for (let s = 0; s < N; s++) {
      if (idx[s]! >= 0) continue;
      const stack: Array<[number, number]> = [[s, 0]];
      idx[s] = low[s] = counter++;
      st.push(s);
      on[s] = 1;
      while (stack.length) {
        const top = stack[stack.length - 1]!;
        const v = top[0];
        if (top[1] < adj[v]!.length) {
          const u = adj[v]![top[1]++]!;
          if (idx[u]! < 0) {
            idx[u] = low[u] = counter++;
            st.push(u);
            on[u] = 1;
            stack.push([u, 0]);
          } else if (on[u]) low[v] = Math.min(low[v]!, idx[u]!);
        } else {
          stack.pop();
          if (stack.length) low[stack[stack.length - 1]![0]] = Math.min(low[stack[stack.length - 1]![0]]!, low[v]!);
          if (low[v] === idx[v]) {
            let size = 0, u: number;
            do {
              u = st.pop()!;
              on[u] = 0;
              size++;
            } while (u !== v);
            largest = Math.max(largest, size);
          }
        }
      }
    }
    expect(largest).toBe(N);
  });

  it('builds diamond interchanges: kerbside diverges and merges, signalised ramp terminals', () => {
    const { nodes, edges, lanes } = W.roads;
    const ics = W.roads.stats.interchanges;
    expect(ics.length).toBeGreaterThanOrEqual(8);
    expect(ics.filter((ic) => ic.ramps.length === 4).length).toBeGreaterThanOrEqual(7);
    const ramps = edges.filter((e) => e.cls === 'ramp');
    for (const e of ramps) {
      expect(e.oneWay).toBe(true);
      expect(e.lanesF).toBe(1);
    }
    // Travel direction of a lane where it touches node n.
    const dirAt = (laneId: number, n: number): [number, number] => {
      const L = lanes[laneId]!;
      const e = edges[L.edge]!;
      const p = e.pts, k = p.length / 3;
      const atA = e.a === n && !(e.b === n && L.dir === 1);
      const i0 = atA ? 0 : k - 1, i1 = atA ? Math.min(k - 1, 3) : Math.max(0, k - 4);
      const dx = p[i1 * 3]! - p[i0 * 3]!, dz = p[i1 * 3 + 2]! - p[i0 * 3 + 2]!;
      const l = Math.hypot(dx, dz) || 1;
      // (dx, dz) points away from the node; a lane arriving along the edge travels the other way.
      const arrives = (L.dir === 1 ? e.b : e.a) === n;
      return arrives ? [-dx / l, -dz / l] : [dx / l, dz / l];
    };
    let merges = 0, diverges = 0, terminals = 0;
    for (const n of nodes) {
      const cls = n.edges.map((id) => edges[id]!.cls);
      if (!cls.includes('ramp')) continue;
      if (cls.includes('freeway')) {
        expect(['merge', 'diverge']).toContain(n.kind);
        expect(n.control).toBe('priority');
        if (n.kind === 'merge') merges++;
        else diverges++;
        for (const c of n.connections) {
          const ef = edges[lanes[c.from]!.edge]!, et = edges[lanes[c.to]!.edge]!;
          if ((ef.cls === 'ramp') === (et.cls === 'ramp')) continue;
          // Kerbside lane to kerbside lane, in the same direction of travel (never across the median).
          expect(c.turn).toBe(ef.cls === 'ramp' ? 'merge' : 'diverge');
          expect(lanes[c.from]!.index).toBe(0);
          expect(lanes[c.to]!.index).toBe(0);
          const a = dirAt(c.from, n.id), b = dirAt(c.to, n.id);
          expect(a[0] * b[0] + a[1] * b[1]).toBeGreaterThan(0.7);
        }
        // Ramp approaches yield, freeway approaches do not.
        for (const ap of n.approaches) expect(ap.yields).toBe(edges[ap.edge]!.cls === 'ramp');
      } else if (n.edges.length >= 3) {
        terminals++;
        expect(n.control).toBe('signal');
      }
    }
    expect(merges + diverges).toBeGreaterThanOrEqual(30);
    expect(merges).toBe(diverges);
    expect(terminals).toBeGreaterThanOrEqual(15);
  });

  it('railway: grade limit and consistent crossings (level, or over / under with clearance)', () => {
    for (const r of W.roads.rails) {
      for (let k = 0; k + 4 < r.pts.length / 3; k++) {
        const g = Math.abs(r.pts[(k + 4) * 3 + 1]! - r.pts[k * 3 + 1]!) / (r.cum[k + 4]! - r.cum[k]!);
        expect(g).toBeLessThanOrEqual(RAIL_PARAMS.maxGrade + 0.0005);
      }
      expect(r.crossings.length).toBeGreaterThan(0);
      for (const c of r.crossings) {
        const e = W.roads.edges[c.edge]!;
        if (c.kind === 'level') {
          expect(Math.abs(c.dy), `level crossing ${e.name}`).toBeLessThanOrEqual(0.1);
          expect(e.trunk).toBe(false);
        } else if (c.kind === 'over') expect(c.dy, `rail over ${e.name}`).toBeGreaterThanOrEqual(5.5);
        else if (e.structure !== 'tunnel') expect(c.dy, `rail under ${e.name}`).toBeLessThanOrEqual(-5.5);
      }
    }
  });

  it('grades the terrain to the roads: ground equals the road surface along carriageways', () => {
    let n = 0;
    let worst = 0;
    for (const e of W.roads.edges) {
      if (e.structure !== 'ground' || e.length < 60 || e.id % 5) continue;
      const p = e.pts;
      for (let i = 0; i < p.length / 3; i++) {
        if (e.cum[i]! < 25 || e.cum[i]! > e.length - 25) continue;
        const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!;
        // Skip points inside another corridor (junction mouths, parallel roads).
        const near = W.roads.nearestRoadPoint(x, z, 1);
        if (!near || near.edge !== e.id) continue;
        worst = Math.max(worst, Math.abs(W.groundHeight(x, z) - y));
        n++;
      }
    }
    expect(n).toBeGreaterThan(5000);
    expect(worst).toBeLessThan(0.05);
  });

  it('building plans stay clear of roads, rails, water, parks and each other', () => {
    const sample = cells.filter((_, i) => i % 3 === 0);
    const plans = new Map<string, BuildingPlan>();
    for (const [cx, cz] of sample) for (const b of W.cell(cx, cz).buildings) plans.set(b.id, b);
    for (const b of W.city!.landmarks) plans.set(b.id, b);
    expect(plans.size).toBeGreaterThan(15000);
    const idx = W.roads.index;
    const protectedZones = spec.zones.filter((z) => z.kind === 'park' || z.kind === 'beach' || z.kind === 'plaza');
    const ground: Array<{ id: string; poly: Vec2[]; box: [number, number, number, number] }> = [];
    for (const b of plans.values()) {
      for (const part of b.parts) {
        if (part.y0 > b.groundY + 1) continue; // elevated parts (canopies, crane booms, platforms)
        const poly = part.footprint;
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (const [x, z] of poly) {
          x0 = Math.min(x0, x);
          z0 = Math.min(z0, z);
          x1 = Math.max(x1, x);
          z1 = Math.max(z1, z);
        }
        ground.push({ id: b.id, poly: shrink(poly), box: [x0, z0, x1, z1] });
        if (b.id === 'corona_dam') continue; // the reservoir road runs along the dam crest by design
        // Roads (any structure but tunnels): footprint outside the corridor.
        idx.query(x0 - 30, z0 - 30, x1 + 30, z1 + 30, (sg) => {
          const e = W.roads.edges[idx.owner(sg)]!;
          if (e.structure === 'tunnel') return;
          const k = idx.index(sg);
          const p = e.pts;
          const d = segPolyDist(p[k * 3]!, p[k * 3 + 2]!, p[k * 3 + 3]!, p[k * 3 + 5]!, poly);
          expect(d, `${b.id} vs ${e.cls} ${e.name}`).toBeGreaterThanOrEqual(e.corridorHalf - 0.01);
        });
        // Rail bed (except tunnels).
        W.roads.railIndex.query(x0 - 12, z0 - 12, x1 + 12, z1 + 12, (sg) => {
          const r = W.roads.rails[W.roads.railIndex.owner(sg)]!;
          const k = W.roads.railIndex.index(sg);
          if (r.structure[k] === 3) return;
          const d = segPolyDist(r.pts[k * 3]!, r.pts[k * 3 + 2]!, r.pts[k * 3 + 3]!, r.pts[k * 3 + 5]!, poly);
          expect(d, `${b.id} vs rail`).toBeGreaterThanOrEqual(r.halfWidth);
        });
        // Water.
        for (const [x, z] of poly) {
          expect(geo.isLand(x, z), `${b.id} on land`).toBe(true);
          const wl = W.terrain.waterLevelAt(x, z);
          if (wl !== null) expect(W.groundHeight(x, z), `${b.id} above water`).toBeGreaterThanOrEqual(wl);
        }
        // Parks, beaches, plazas: only the landmarks that belong there.
        if (b.kind !== 'landmark') {
          for (const zn of protectedZones) expect(polysOverlap(poly, zn.polygon as Vec2[]), `${b.id} in ${zn.kind} ${zn.id}`).toBe(false);
        }
      }
    }
    // Pairwise: no two buildings' ground parts overlap (grid-bucketed).
    const B = 64;
    const buckets = new Map<number, number[]>();
    ground.forEach((g, i) => {
      for (let kz = Math.floor(g.box[1] / B); kz <= Math.floor(g.box[3] / B); kz++)
        for (let kx = Math.floor(g.box[0] / B); kx <= Math.floor(g.box[2] / B); kx++) {
          const key = (kx + 512) * 1024 + kz + 512;
          const l = buckets.get(key);
          if (l) l.push(i);
          else buckets.set(key, [i]);
        }
    });
    const checked = new Set<number>();
    let overlaps = 0;
    for (const list of buckets.values()) {
      for (let a = 0; a < list.length; a++) {
        for (let c = a + 1; c < list.length; c++) {
          const i = Math.min(list[a]!, list[c]!), j = Math.max(list[a]!, list[c]!);
          const A = ground[i]!, C = ground[j]!;
          if (A.id === C.id || A.box[0] > C.box[2] || C.box[0] > A.box[2] || A.box[1] > C.box[3] || C.box[1] > A.box[3]) continue;
          const key = i * 1_000_003 + j;
          if (checked.has(key)) continue;
          checked.add(key);
          if (polysOverlap(A.poly, C.poly) || pointInPolygon(C.poly[0]![0], C.poly[0]![1], A.poly)) overlaps++;
        }
      }
    }
    expect(overlaps).toBe(0);
  });

  it('places every landmark at its POI, named from the spec', () => {
    expect(W.city!.stats.landmarkFailed).toEqual([]);
    const pois = new Map(spec.pois.map((p) => [p.id, p]));
    for (const def of LANDMARKS) {
      const poi = pois.get(def.poi)!;
      const plan = W.city!.landmarks.find((p) => p.id === def.id);
      expect(plan, def.id).toBeDefined();
      expect(plan!.name).toBe(poi.name);
      const f = plan!.footprint;
      const cx = f.reduce((a, q) => a + q[0], 0) / f.length, cz = f.reduce((a, q) => a + q[1], 0) / f.length;
      expect(Math.hypot(cx - poi.position[0], cz - poi.position[1]), def.id).toBeLessThan(120);
    }
    const meridian = W.city!.landmarks.find((p) => p.id === 'meridian_tower')!;
    expect(meridian.height).toBeCloseTo(330, 0);
    expect(W.city!.landmarks.some((p) => p.id === 'corona_dam')).toBe(true);
    expect(W.city!.landmarks.filter((p) => p.kind === 'crane').length).toBeGreaterThanOrEqual(10);
  });

  it('answers the shared queries', () => {
    // A point on I-3's centreline: asphalt, named, the road surface is the ground (or a deck).
    const e = W.roads.edges.find((q) => q.roadId === 'i3' && q.structure === 'ground' && q.length > 200)!;
    const k = Math.floor(e.pts.length / 6);
    const x = e.pts[k * 3]!, y = e.pts[k * 3 + 1]!, z = e.pts[k * 3 + 2]!;
    expect(W.surfaceType(x, z)).toBe('asphalt');
    expect(W.streetName(x, z)).toBe(e.name);
    const p = W.nearestRoadPoint(x + 3, z + 3)!;
    expect(p.edge).toBe(e.id);
    expect(p.dist).toBeLessThan(5);
    expect(Math.abs(W.groundHeight(x, z) - y)).toBeLessThan(0.05);
    // Open sea (the south-east corner of the map).
    expect(W.surfaceType(7800, 8200)).toBe('water');
    expect(W.streetName(7800, 8200)).toBeNull();
    // A bridge deck over the harbour.
    const b = W.roads.edges.find((q) => q.roadId === 'terminal_island_bridge' && q.structure === 'bridge')!;
    const m = Math.floor(b.pts.length / 6);
    const bx = b.pts[m * 3]!, by = b.pts[m * 3 + 1]!, bz = b.pts[m * 3 + 2]!;
    expect(W.deckHeight(bx, bz)).toBeCloseTo(by, 1);
    expect(W.surfaceBelow(bx, by + 2, bz)).toBeCloseTo(by, 1);
    // Cells carry collision data and a heightfield.
    const [cx, cz] = [WorldDataCell(bx), WorldDataCell(bz)];
    const cell = W.cell(cx, cz);
    expect(cell.decks.some((d) => d.edge === b.id)).toBe(true);
    const hf = W.heightfield(cx, cz, 17);
    expect(hf.length).toBe(17 * 17);
    expect(hf.every((h) => Number.isFinite(h))).toBe(true);
  });
});

function WorldDataCell(v: number): number {
  return Math.floor(v / CELL_SIZE);
}
