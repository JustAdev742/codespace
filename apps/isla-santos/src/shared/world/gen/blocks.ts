/**
 * City blocks: the faces of the planar ground-level street graph.
 *
 * Only ground edges take part (bridges, viaducts and tunnels pass over or under blocks without
 * bounding them; every at-grade crossing is a graph node, so the ground subgraph is planar).
 * Faces are traced with the usual half-edge rule — at the end node of a half-edge take the next
 * outgoing edge clockwise from its twin — which walks every bounded face counter-clockwise in
 * (x, z) (positive signed area) and each component's outer boundary clockwise.
 *
 * A face's ring is the concatenation of its edges' centrelines (Douglas–Peucker simplified per
 * edge, so junction vertices are kept and every side maps to one edge). The buildable land of
 * the block is that ring inset by each side's corridor half-width (carriageway + sidewalk;
 * freeways and ramps get an extra verge and give no access). Dead-end streets inside a face
 * appear as out-and-back spikes; the inset turns them into a slot around the street with a
 * square turnaround (cul-de-sac bulb) at the tip. Where the raw offset crosses itself (a face
 * pinched by a dead end reaching the next street) it is split into its counter-clockwise loops,
 * one block per loop, all sharing the face. Street components nested inside another
 * component's face (a loop reached only by a bridge) become holes of that face.
 */
import { pointInPolygon, type Vec2 } from '../../math/geom2d';
import type { IslandGeo } from '../geo';
import type { Archetype } from '../spec';
import { NO_ACCESS } from './lots';
import { bboxOf, centroidOf, selfIntersects, signedArea } from './poly';
import type { RoadEdge, RoadNode } from './roadTypes';

export interface Block {
  id: number;
  /** Simplified centreline ring (CCW in x, z). */
  face: Vec2[];
  /** Road edge id per side of `face`. */
  faceEdges: number[];
  /** Buildable land: the face inset by the bounding corridors; null when the inset fails. */
  poly: Vec2[] | null;
  /** Per side of `poly`: the fronting road edge id, or NO_ACCESS. */
  tags: number[];
  /** Outer rings of street components nested inside this face (lots must avoid them). */
  holes: Vec2[][];
  /** Area of `poly` (or of the face when poly is null), m². */
  area: number;
  bbox: [number, number, number, number];
  district: string;
  archetype: Archetype;
  wealth: number;
  density: number;
  /** Large rural face (no inset; lots are placed along its frontage instead). */
  large: boolean;
}

export interface BlockStats {
  faces: number;
  blocks: number;
  outerRings: number;
  insetFailed: number;
  /** Faces whose buildable land came out as several pieces (one block each). */
  splitFaces: number;
  large: number;
  components: number;
  nested: number;
  ms: number;
}

export const BLOCK_PARAMS = {
  /** Douglas–Peucker tolerance per edge centreline (m). */
  simplify: 0.8,
  /** Extra verge beside freeways / ramps and beside highways and mountain roads (m). */
  freewayVerge: 5,
  ruralVerge: 2,
  /** Faces larger than this (m²) or with more vertices are "large" (rural frontage lots). */
  largeArea: 1_500_000,
  largeVertices: 700,
  /** Minimum block area worth keeping (m²). */
  minArea: 150,
} as const;

/** Inset failure counters (diagnostics). */
export const INSET_FAILS = { area: 0, self: 0, outside: 0 };

const NO_ACCESS_CLASSES = new Set(['freeway', 'ramp']);

export function extractBlocks(nodes: readonly RoadNode[], edges: readonly RoadEdge[], geo: IslandGeo): { blocks: Block[]; stats: BlockStats } {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const E = edges.length;
  const ground = new Uint8Array(E);
  for (const e of edges) ground[e.id] = e.structure === 'ground' && e.a !== e.b ? 1 : 0;
  // Outgoing half-edges per node in CCW order (node.edges is sorted by leave angle).
  const out: number[][] = nodes.map(() => []);
  const pos = new Int32Array(E * 2).fill(-1);
  for (const n of nodes) {
    const list = out[n.id]!;
    for (const id of n.edges) {
      if (!ground[id]) continue;
      const e = edges[id]!;
      const h = e.a === n.id ? id * 2 : id * 2 + 1;
      pos[h] = list.length;
      list.push(h);
    }
  }
  const headOf = (h: number) => (h & 1 ? edges[h >> 1]!.a : edges[h >> 1]!.b);
  const next = (h: number): number => {
    const twin = h ^ 1;
    const v = headOf(h);
    const list = out[v]!;
    const i = pos[twin]!;
    return list[(i - 1 + list.length) % list.length]!;
  };

  // Simplified centreline per edge (a→b), reused for both directions.
  const simp: Vec2[][] = new Array(E);
  for (const e of edges) {
    if (!ground[e.id]) continue;
    const n = e.pts.length / 3;
    const pts: Vec2[] = [];
    for (let i = 0; i < n; i++) pts.push([e.pts[i * 3]!, e.pts[i * 3 + 2]!]);
    simp[e.id] = dpOpen(pts, BLOCK_PARAMS.simplify);
  }

  // Components (union-find over ground edges).
  const parent = new Int32Array(nodes.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (const e of edges) if (ground[e.id]) parent[find(e.a)] = find(e.b);

  // Trace faces.
  const seen = new Uint8Array(E * 2);
  const faces: Array<{ ring: Vec2[]; sides: number[]; area: number; comp: number; halfEdges: number }> = [];
  for (let h0 = 0; h0 < E * 2; h0++) {
    if (seen[h0] || !ground[h0 >> 1]) continue;
    const ring: Vec2[] = [];
    const sides: number[] = [];
    let h = h0;
    let guard = 0;
    let count = 0;
    do {
      seen[h] = 1;
      count++;
      const id = h >> 1;
      const p = simp[id]!;
      if (h & 1) for (let i = p.length - 1; i >= 1; i--) {
        ring.push(p[i]!);
        sides.push(id);
      }
      else for (let i = 0; i + 1 < p.length; i++) {
        ring.push(p[i]!);
        sides.push(id);
      }
      h = next(h);
      if (++guard > 200000) break;
    } while (h !== h0);
    if (ring.length < 2) continue;
    faces.push({ ring, sides, area: signedArea(ring), comp: find(edges[h0 >> 1]!.a), halfEdges: count });
  }

  // Component sizes (by edge count) to tell outer rings from faces and to find nesting.
  const compEdges = new Map<number, number>();
  for (const e of edges) if (ground[e.id]) compEdges.set(find(e.a), (compEdges.get(find(e.a)) ?? 0) + 1);

  const blocks: Block[] = [];
  let outerRings = 0, insetFailed = 0, large = 0, nested = 0, splitFaces = 0;
  const inner = faces.filter((f) => f.area > BLOCK_PARAMS.minArea);
  const outer = faces.filter((f) => f.area <= 0);
  outerRings = outer.length;
  // Spatial lookup of bounded faces for nesting tests.
  const faceBoxes = inner.map((f) => bboxOf(f.ring));
  const holesOf = new Map<number, Vec2[][]>();
  for (const o of outer) {
    if (Math.abs(o.area) < 1) continue; // a tree: its streets are still avoided via the road index
    const [qx, qz] = o.ring[0]!;
    let host = -1, hostArea = Infinity;
    for (let k = 0; k < inner.length; k++) {
      const f = inner[k]!;
      if (f.comp === o.comp) continue;
      const b = faceBoxes[k]!;
      if (qx < b[0] || qx > b[2] || qz < b[1] || qz > b[3]) continue;
      if (f.area < hostArea && pointInPolygon(qx, qz, f.ring)) {
        host = k;
        hostArea = f.area;
      }
    }
    if (host >= 0) {
      const list = holesOf.get(host) ?? [];
      list.push(o.ring.slice().reverse());
      holesOf.set(host, list);
      nested++;
    }
  }

  for (let k = 0; k < inner.length; k++) {
    const f = inner[k]!;
    const isLarge = f.area > BLOCK_PARAMS.largeArea || f.ring.length > BLOCK_PARAMS.largeVertices;
    let pieces: Array<{ pts: Vec2[]; tags: number[] }> | null = null;
    if (!isLarge) {
      pieces = insetFace(f.ring, f.sides, edges, nodes);
      if (!pieces) {
        // Retry on a coarser ring: junction kinks of a few metres are what usually breaks it.
        const c = simplifyTagged(f.ring, f.sides, edges, 4);
        if (c.ring.length >= 3) pieces = insetFace(c.ring, c.sides, edges, nodes);
      }
      if (!pieces) insetFailed++;
      else if (pieces.length > 1) splitFaces++;
    } else large++;
    const bbox = bboxOf(f.ring);
    const push = (poly: Vec2[] | null, tags: number[]) => {
      const area = poly ? signedArea(poly) : f.area;
      if (poly && area < BLOCK_PARAMS.minArea) return;
      const [cx, cz] = centroidOf(poly ?? f.ring);
      const d = geo.districtAt(cx, cz);
      blocks.push({
        id: blocks.length, face: f.ring, faceEdges: f.sides, poly, tags, holes: holesOf.get(k) ?? [], area, bbox,
        district: d.id, archetype: d.archetype, wealth: d.wealth, density: d.density, large: isLarge,
      });
    };
    if (pieces) for (const p of pieces) push(p.pts, p.tags);
    else push(null, []);
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    blocks,
    stats: { faces: faces.length, blocks: blocks.length, outerRings, insetFailed, splitFaces, large, components: compEdges.size, nested, ms: t1 - t0 },
  };
}

/** Inset distance and tag for a side fronting edge `e`. */
function sideRule(e: RoadEdge): { d: number; tag: number } {
  if (NO_ACCESS_CLASSES.has(e.cls)) return { d: e.corridorHalf + BLOCK_PARAMS.freewayVerge, tag: NO_ACCESS };
  if (e.cls === 'highway' || e.cls === 'mountain') return { d: e.corridorHalf + BLOCK_PARAMS.ruralVerge, tag: e.id };
  return { d: e.corridorHalf + 0.3, tag: e.id };
}

/**
 * Mitred inset of a face ring with per-side distances. Antiparallel consecutive sides (the tip
 * of a dead-end street) get a square cap around the tip sized for the turnaround bulb.
 */
export function insetFace(ring: readonly Vec2[], sides: readonly number[], edges: readonly RoadEdge[], nodes: readonly RoadNode[]): Array<{ pts: Vec2[]; tags: number[] }> | null {
  // Merge consecutive duplicate points.
  const P: Vec2[] = [];
  const S: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) < 1e-6) continue;
    P.push(a);
    S.push(sides[i]!);
  }
  const n = P.length;
  if (n < 3) return null;
  const L: Array<{ px: number; pz: number; dx: number; dz: number; d: number; tag: number }> = [];
  for (let i = 0; i < n; i++) {
    const a = P[i]!, b = P[(i + 1) % n]!;
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz);
    dx /= l;
    dz /= l;
    const r = sideRule(edges[S[i]!]!);
    // Inward (left in x, z) normal of a CCW ring: (−dz, dx).
    L.push({ px: a[0] - dz * r.d, pz: a[1] + dx * r.d, dx, dz, d: r.d, tag: r.tag });
  }
  const pts: Vec2[] = [];
  const tags: number[] = [];
  for (let i = 0; i < n; i++) {
    const L0 = L[(i + n - 1) % n]!, L1 = L[i]!;
    const v = P[i]!;
    const den = L0.dx * L1.dz - L0.dz * L1.dx;
    const dot = L0.dx * L1.dx + L0.dz * L1.dz;
    const tx = L0.dx, tz = L0.dz;
    const nx = -tz, nz = tx; // inward normal of L0 (left of a CCW ring)
    if (dot < -0.98) {
      // Dead-end tip: cap around v, sized for the turnaround bulb of a cul-de-sac.
      const e = edges[S[i]!]!;
      const node = nearestEnd(e, v, nodes);
      const bulb = node && node.culDeSac ? node.radius + e.section.sidewalk + 0.5 : L0.d;
      const R = Math.max(L0.d, bulb);
      if (R > L0.d + 0.5) {
        pts.push([v[0] - tx * R + nx * L0.d, v[1] - tz * R + nz * L0.d]);
        tags.push(L0.tag);
        pts.push([v[0] - tx * R + nx * R, v[1] - tz * R + nz * R]);
        tags.push(L0.tag);
        pts.push([v[0] + tx * R + nx * R, v[1] + tz * R + nz * R]);
        tags.push(L0.tag);
        pts.push([v[0] + tx * R - nx * R, v[1] + tz * R - nz * R]);
        tags.push(L1.tag);
        pts.push([v[0] - tx * R - nx * R, v[1] - tz * R - nz * R]);
        tags.push(L1.tag);
        pts.push([v[0] - tx * R - nx * L1.d, v[1] - tz * R - nz * L1.d]);
        tags.push(L1.tag);
      } else {
        pts.push([v[0] + tx * R + nx * L0.d, v[1] + tz * R + nz * L0.d]);
        tags.push(L0.tag);
        pts.push([v[0] + tx * R - nx * L1.d, v[1] + tz * R - nz * L1.d]);
        tags.push(L1.tag);
      }
      continue;
    }
    if (den < 0 && dot < -0.2) {
      // Sharp reflex turn: square cap instead of a long mitre spike.
      const mx = -L1.dz, mz = L1.dx;
      pts.push([v[0] + nx * L0.d + tx * L0.d, v[1] + nz * L0.d + tz * L0.d]);
      tags.push(L0.tag);
      pts.push([v[0] + mx * L1.d - L1.dx * L1.d, v[1] + mz * L1.d - L1.dz * L1.d]);
      tags.push(L1.tag);
      continue;
    }
    if (Math.abs(den) < 0.02) {
      pts.push([L1.px, L1.pz]);
      tags.push(L1.tag);
      continue;
    }
    const t = ((L1.px - L0.px) * L1.dz - (L1.pz - L0.pz) * L1.dx) / den;
    const x = L0.px + L0.dx * t, z = L0.pz + L0.dz * t;
    pts.push([x, z]);
    tags.push(L1.tag);
  }
  // tags[k] belongs to the side starting at pts[k].
  removeLocalLoops(pts, tags, 12);
  if (pts.length < 3) {
    INSET_FAILS.area++;
    return null;
  }
  // A raw offset of a complex face crosses itself where the face pinches (a cul-de-sac bulb
  // reaching the next street, a narrow neck): split it at every crossing and keep the loops that
  // run counter-clockwise (inverted loops are where the offset collapsed).
  const loops = splitPositiveLoops(pts, tags);
  const kept: Array<{ pts: Vec2[]; tags: number[] }> = [];
  for (const l of loops) {
    if (signedArea(l.pts) < BLOCK_PARAMS.minArea) continue;
    if (l.pts.length <= 1200 && selfIntersects(l.pts)) {
      INSET_FAILS.self++;
      continue;
    }
    // Every inset vertex must stay inside the face (a narrow face collapses otherwise).
    let inside = true;
    for (const q of l.pts) if (!pointInPolygon(q[0], q[1], ring)) {
      inside = false;
      break;
    }
    if (!inside) {
      INSET_FAILS.outside++;
      continue;
    }
    kept.push(l);
  }
  if (!kept.length) {
    INSET_FAILS.area++;
    return null;
  }
  return kept;
}

/**
 * Split a closed ring at its self-crossings into simple loops and keep the counter-clockwise
 * ones. Side tags travel with the sides; the crossing point starts the remainder of the side it
 * lies on.
 */
function splitPositiveLoops(pts0: Vec2[], tags0: number[]): Array<{ pts: Vec2[]; tags: number[] }> {
  const out: Array<{ pts: Vec2[]; tags: number[] }> = [];
  const stack: Array<{ pts: Vec2[]; tags: number[] }> = [{ pts: pts0, tags: tags0 }];
  let guard = 0;
  while (stack.length) {
    const { pts, tags } = stack.pop()!;
    const n = pts.length;
    if (n < 3) continue;
    if (++guard > 400) {
      if (signedArea(pts) > 0) out.push({ pts, tags });
      continue;
    }
    // Side bounding boxes for a cheap prefilter.
    const bx0 = new Float64Array(n), bx1 = new Float64Array(n), bz0 = new Float64Array(n), bz1 = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[i]!, b = pts[(i + 1) % n]!;
      bx0[i] = Math.min(a[0], b[0]);
      bx1[i] = Math.max(a[0], b[0]);
      bz0[i] = Math.min(a[1], b[1]);
      bz1[i] = Math.max(a[1], b[1]);
    }
    let hit: { i: number; j: number; P: Vec2 } | null = null;
    for (let i = 0; i < n && !hit; i++) {
      const a = pts[i]!, b = pts[(i + 1) % n]!;
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        if (bx0[j]! > bx1[i]! || bx1[j]! < bx0[i]! || bz0[j]! > bz1[i]! || bz1[j]! < bz0[i]!) continue;
        const c = pts[j]!, d = pts[(j + 1) % n]!;
        const rx = b[0] - a[0], rz = b[1] - a[1], sx = d[0] - c[0], sz = d[1] - c[1];
        const den = rx * sz - rz * sx;
        if (Math.abs(den) < 1e-12) continue;
        const qx = c[0] - a[0], qz = c[1] - a[1];
        const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
        if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) continue;
        hit = { i, j, P: [a[0] + rx * t, a[1] + rz * t] };
        break;
      }
    }
    if (!hit) {
      if (signedArea(pts) > 0) out.push({ pts, tags });
      continue;
    }
    const { i, j, P } = hit;
    // Loop A: i+1 .. j, then P (P continues side i). Loop B: j+1 .. i (cyclic), then P (side j).
    const A: Vec2[] = [], At: number[] = [];
    for (let k = i + 1; k <= j; k++) {
      A.push(pts[k]!);
      At.push(tags[k]!);
    }
    A.push(P);
    At.push(tags[i]!);
    const B: Vec2[] = [], Bt: number[] = [];
    for (let k = (j + 1) % n; ; k = (k + 1) % n) {
      B.push(pts[k]!);
      Bt.push(tags[k]!);
      if (k === i) break;
    }
    B.push(P);
    Bt.push(tags[j]!);
    stack.push({ pts: A, tags: At }, { pts: B, tags: Bt });
  }
  return out;
}

/**
 * Remove the swallowtail loops a raw mitred offset forms at short kinks (junction approaches):
 * where side i crosses side j (within `window` sides), the vertices between are replaced by
 * the crossing point.
 */
function removeLocalLoops(pts: Vec2[], tags: number[], window: number): void {
  for (let guard = 0; guard < 400; guard++) {
    const n = pts.length;
    if (n < 4) return;
    let found = false;
    for (let i = 0; i < n && !found; i++) {
      const a = pts[i]!, b = pts[(i + 1) % n]!;
      for (let k = 2; k <= window && k < n - 1; k++) {
        const j = (i + k) % n;
        const c = pts[j]!, d = pts[(j + 1) % n]!;
        const rx = b[0] - a[0], rz = b[1] - a[1], sx = d[0] - c[0], sz = d[1] - c[1];
        const den = rx * sz - rz * sx;
        if (Math.abs(den) < 1e-12) continue;
        const qx = c[0] - a[0], qz = c[1] - a[1];
        const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
        if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) continue;
        const P: Vec2 = [a[0] + rx * t, a[1] + rz * t];
        // Keep vertices j+1 .. i (cyclically), then P (its side continues along side j).
        const np: Vec2[] = [];
        const nt: number[] = [];
        for (let m = (j + 1) % n; ; m = (m + 1) % n) {
          np.push(pts[m]!);
          nt.push(tags[m]!);
          if (m === i) break;
        }
        np.push(P);
        nt.push(tags[j]!);
        pts.length = 0;
        tags.length = 0;
        for (let m = 0; m < np.length; m++) {
          pts.push(np[m]!);
          tags.push(nt[m]!);
        }
        found = true;
        break;
      }
    }
    if (!found) return;
  }
}

function nearestEnd(e: RoadEdge, v: Vec2, nodes: readonly RoadNode[]): RoadNode | null {
  const A = nodes[e.a]!, B = nodes[e.b]!;
  const da = (A.x - v[0]) ** 2 + (A.z - v[1]) ** 2, db = (B.x - v[0]) ** 2 + (B.z - v[1]) ** 2;
  const n = da <= db ? A : B;
  return Math.min(da, db) < 4 ? n : null;
}

/**
 * Douglas–Peucker on a closed ring with side tags: each kept side takes the edge whose
 * original sides contribute most length to it.
 */
function simplifyTagged(ring: readonly Vec2[], sides: readonly number[], edges: readonly RoadEdge[], tol: number): { ring: Vec2[]; sides: number[] } {
  const n = ring.length;
  if (n <= 4) return { ring: ring.slice(), sides: sides.slice() };
  const closed = [...ring, ring[0]!];
  const kept = dpOpenIdx(closed, tol);
  const outR: Vec2[] = [];
  const outS: number[] = [];
  for (let k = 0; k + 1 < kept.length; k++) {
    const i0 = kept[k]!, i1 = kept[k + 1]!;
    outR.push(ring[i0 % n]!);
    // The widest corridor among the merged sides wins (conservative inset).
    let best = sides[i0 % n]!, bestW = -1;
    for (let i = i0; i < i1; i++) {
      const id = sides[i % n]!;
      const w = edges[id]!.corridorHalf;
      if (w > bestW) {
        bestW = w;
        best = id;
      }
    }
    outS.push(best);
  }
  return { ring: outR, sides: outS };
}

function dpOpenIdx(p: readonly Vec2[], tol: number): number[] {
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, p.length - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop()!;
    if (i1 - i0 < 2) continue;
    const a = p[i0]!, b = p[i1]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz);
    let best = -1, bd = tol;
    for (let i = i0 + 1; i < i1; i++) {
      const q = p[i]!;
      const d = l > 1e-9 ? Math.abs((q[0] - a[0]) * dz - (q[1] - a[1]) * dx) / l : Math.hypot(q[0] - a[0], q[1] - a[1]);
      if (d > bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i0, best], [best, i1]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < p.length; i++) if (keep[i]) out.push(i);
  return out;
}

/** Douglas–Peucker on an open polyline (endpoints kept). */
function dpOpen(p: readonly Vec2[], tol: number): Vec2[] {
  if (p.length <= 2) return p.slice();
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, p.length - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop()!;
    const a = p[i0]!, b = p[i1]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz);
    let best = -1, bd = tol;
    for (let i = i0 + 1; i < i1; i++) {
      const q = p[i]!;
      const d = l > 1e-9 ? Math.abs((q[0] - a[0]) * dz - (q[1] - a[1]) * dx) / l : Math.hypot(q[0] - a[0], q[1] - a[1]);
      if (d > bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i0, best], [best, i1]);
    }
  }
  const out: Vec2[] = [];
  for (let i = 0; i < p.length; i++) if (keep[i]) out.push(p[i]!);
  return out;
}
