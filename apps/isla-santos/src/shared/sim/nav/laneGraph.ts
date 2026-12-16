/**
 * Lane graph for driving: what a driver (ambient traffic now, police and mission cars later, the
 * server one day) needs to follow the road network lane by lane.
 *
 * The road data (shared/world/gen) already has lanes, junction approaches, lane-to-lane
 * connections and junction control. This module turns it into LINKS a car can follow:
 *
 *   lane link       one lane of one edge between its two junction boxes. Link id = lane id.
 *                   Its path is the edge centreline offset to the lane centre (mitred at bends,
 *                   sharp corners rounded) and trimmed by each end node's stop-line distance, so
 *                   the END OF A LANE LINK IS ITS STOP LINE. The centreline is the generator's
 *                   with its folds removed: about 2 % of the island's edges double back on
 *                   themselves for a few metres where they were snapped to a node, and a car
 *                   following that literally would reverse through the junction. Edges that are
 *                   nothing but such a fold, and dead-end stubs too short to turn round in, are
 *                   CLOSED: they keep their ids, but nothing is routed or spawned there.
 *   connector link  one movement through a junction, from the end of one lane link to the start
 *                   of another. Link id = laneCount + connector id. Its path is a cubic Bezier
 *                   whose handles make a circular arc when the geometry allows one (so a turn has
 *                   one radius and meets both lanes without a kink); the U-turn of a dead end is
 *                   a teardrop round the turning circle.
 *
 * Topology (successors, predecessors, turn kinds, the approach index for signalAspect, speed
 * limits, lane neighbours) is built eagerly: it is a handful of typed arrays and takes a few
 * milliseconds for the whole island. Geometry is built lazily, link by link, the first time a
 * car needs it, and cached; so are the conflict points of a junction (where two movements cross
 * or merge). Start-up never waits for geometry nobody drives on.
 *
 * Every path carries a "safe speed" per point: the speed limit, lowered where the path curves
 * (lateral acceleration A_LAT) and propagated backwards with a comfortable deceleration, so one
 * lookup tells a driver how fast it may go here and still take every bend further down the link.
 *
 * Pure TypeScript: no DOM, no three.js. Runs in Node (tests, the server).
 */
import type { JunctionControl, Lane, RoadEdge, RoadNode } from '../../world/gen/roadTypes';

/** The part of the road network the graph reads (RoadNetwork satisfies it). */
export interface NavRoads {
  readonly nodes: readonly RoadNode[];
  readonly edges: readonly RoadEdge[];
  readonly lanes: readonly Lane[];
  nearestRoadPoint?(x: number, z: number, maxDist?: number, yHint?: number): { edge: number; s: number; dist: number; lateral: number; y: number } | null;
}

/** Turn kinds as small integers (index into TURN_NAMES). */
export const TURN = { straight: 0, left: 1, right: 2, uturn: 3, merge: 4, diverge: 5 } as const;
export const TURN_NAMES = ['straight', 'left', 'right', 'uturn', 'merge', 'diverge'] as const;

/** Junction control as small integers (index into CONTROL_NAMES). */
export const CONTROL = { none: 0, signal: 1, stop: 2, allway_stop: 3, yield: 4, priority: 5 } as const;
export const CONTROL_NAMES: readonly JunctionControl[] = ['none', 'signal', 'stop', 'allway_stop', 'yield', 'priority'];

/** Lateral acceleration (m/s²) a calm driver accepts in a bend; sets the safe speed of curves. */
export const A_LAT = 2.3;
/** No bend, however tight the junction, asks for less than this (m/s). */
export const V_MIN_BEND = 2.6;
/** Deceleration (m/s²) used to propagate a bend's speed back along the path. */
export const B_PLAN = 1.8;

/** Centre path of a link: a polyline with cumulative horizontal length and a safe speed. */
export interface LinkPath {
  /** Number of points. */
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Horizontal arc length at each point (m). */
  s: Float32Array;
  /** Safe speed at each point (m/s) for a driver who keeps to the limit. */
  v: Float32Array;
  length: number;
}

/** Conflict points between the movements of one junction. */
export interface Junction {
  node: number;
  /** First connector id of the node and how many it has. */
  base: number;
  k: number;
  /**
   * at[i * k + j]: arc length along connector (base + i) where its path meets the path of
   * connector (base + j): where they cross, or where two movements into the same lane come
   * together. -1 when the two never meet (or leave from the same lane, which is following, not
   * a conflict).
   */
  at: Float32Array;
  /**
   * zin[i * k + j] .. zout[i * k + j]: the stretch of connector (base + i) on which a car is in
   * the way of connector (base + j): closer to its path than two cars can pass. A driver holding
   * for j keeps its nose before zin; one on i is clear of j once its tail is past zout. (For two
   * movements into the same lane zout is just past where they come together: from there the one
   * behind simply follows.) Undefined (0) where `at` is -1.
   */
  zin: Float32Array;
  zout: Float32Array;
  /** Number of other movements each connector meets. */
  conflicts: Uint8Array;
  /**
   * Per connector: how far before the end of its lane a waiting car must hold so that it does
   * not stand in the way of the junction's other movements (0 when the stop line is clear of
   * them; several metres where two arms leave the junction at a sharp angle).
   */
  back: Float32Array;
}

export interface Located {
  link: number;
  /** Arc length along the link's path. */
  s: number;
  /** Signed distance from the path, positive to the right of travel. */
  lat: number;
}

export interface GraphStats {
  lanes: number;
  connectors: number;
  buildMs: number;
  /** Bytes of the topology arrays. */
  topologyBytes: number;
  pathsBuilt: number;
  pathBytes: number;
  junctionsBuilt: number;
  /** Movements whose turn kind was taken from the lanes instead of the road data. */
  turnsCorrected: number;
}

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class LaneGraph {
  readonly roads: NavRoads;
  readonly laneCount: number;
  readonly connCount: number;
  /** laneCount + connCount. */
  readonly linkCount: number;

  // --- per lane ---------------------------------------------------------------------------
  readonly laneEdge: Int32Array;
  readonly laneDir: Int8Array;
  /** 0 = kerbside. */
  readonly laneIndex: Uint8Array;
  /** Node at the start and at the end (the stop line) of the lane link. */
  readonly laneStart: Int32Array;
  readonly laneEnd: Int32Array;
  /** Speed limit (m/s). */
  readonly laneSpeed: Float32Array;
  /** Neighbour lanes of the same carriageway: towards the median (left) and the kerb (right), or -1. */
  readonly laneLeft: Int32Array;
  readonly laneRight: Int32Array;
  /** Approximate length of the lane link (centreline length minus the trims). */
  readonly laneLength: Float32Array;
  /** 1 = not for driving (see the module comment): never a successor, never a spawn point. */
  readonly laneClosed: Uint8Array;
  /** Length of each edge's centreline as driven (folds removed). */
  readonly edgeLength: Float32Array;
  /** Distance trimmed off the edge at its a and b ends (m along that centreline). */
  readonly trimA: Float32Array;
  readonly trimB: Float32Array;
  /** Connectors leaving the end of lane l: outConn[outStart[l] .. outStart[l + 1]). */
  readonly outStart: Int32Array;
  readonly outConn: Int32Array;
  /** Connectors arriving at the start of lane l. */
  readonly inStart: Int32Array;
  readonly inConn: Int32Array;

  // --- per connector ----------------------------------------------------------------------
  readonly connNode: Int32Array;
  readonly connFrom: Int32Array;
  readonly connTo: Int32Array;
  readonly connTurn: Uint8Array;
  /** Index into RoadNode.approaches (the argument of signalAspect), or -1. */
  readonly connApproach: Int16Array;
  /** 1 when the approach must stop or give way (Approach.yields). */
  readonly connYields: Uint8Array;
  /**
   * 1 = a movement no car can make: the two lane ends all but coincide at a sharp angle (two
   * arms that leave a junction side by side). Never chosen, never routed over.
   */
  readonly connClosed: Uint8Array;
  /** First connector id of every node (+ one past the end). */
  readonly connBase: Int32Array;
  /** Junction control per node (CONTROL). */
  readonly nodeControl: Uint8Array;
  /**
   * 1 where drivers have to sort out who goes first: every controlled junction, and the dead
   * ends of roads with two or more lanes each way, whose turning loops cross one another.
   * (Elsewhere, at the joints between two edges, cars simply follow the car ahead.)
   */
  readonly nodeManaged: Uint8Array;

  readonly #paths: Array<LinkPath | undefined>;
  readonly #junctions = new Map<number, Junction>();
  /** Cleaned centrelines of the edges that needed cleaning. */
  readonly #centres = new Map<number, Centre>();
  #heightAt: ((x: number, z: number) => number) | null = null;
  readonly stats: GraphStats;

  constructor(roads: NavRoads) {
    const t0 = nowMs();
    this.roads = roads;
    const { nodes, edges, lanes } = roads;
    const L = lanes.length;
    this.laneCount = L;
    this.laneEdge = new Int32Array(L);
    this.laneDir = new Int8Array(L);
    this.laneIndex = new Uint8Array(L);
    this.laneStart = new Int32Array(L);
    this.laneEnd = new Int32Array(L);
    this.laneSpeed = new Float32Array(L);
    this.laneLeft = new Int32Array(L).fill(-1);
    this.laneRight = new Int32Array(L).fill(-1);
    this.laneLength = new Float32Array(L);
    this.laneClosed = new Uint8Array(L);
    this.edgeLength = new Float32Array(edges.length);
    this.trimA = new Float32Array(edges.length);
    this.trimB = new Float32Array(edges.length);
    const edgeClosed = new Uint8Array(edges.length);

    // Centrelines and trims: each end of an edge loses its node's stop-line distance. A short
    // edge between two junction boxes keeps at least a quarter of its length as lane.
    for (const e of edges) {
      const c = cleanCentre(e);
      if (c) this.#centres.set(e.id, c);
      const len = c ? c.length : e.length;
      this.edgeLength[e.id] = len;
      let a = this.#nodeTrim(nodes[e.a]!, e), b = this.#nodeTrim(nodes[e.b]!, e);
      const deadEnd = nodes[e.a]!.edges.length === 1 || nodes[e.b]!.edges.length === 1;
      // A dead end with nothing left to drive on, or with no room to turn round in.
      if (deadEnd && (len < MIN_EDGE || len - a - b < MIN_STUB_LANE)) edgeClosed[e.id] = 1;
      const max = len * 0.75;
      if (a + b > max) {
        const k = max / (a + b);
        a *= k;
        b *= k;
      }
      this.trimA[e.id] = a;
      this.trimB[e.id] = b;
    }
    for (let l = 0; l < L; l++) {
      const lane = lanes[l]!;
      const e = edges[lane.edge]!;
      this.laneEdge[l] = lane.edge;
      this.laneDir[l] = lane.dir;
      this.laneIndex[l] = lane.index;
      this.laneStart[l] = lane.dir === 1 ? e.a : e.b;
      this.laneEnd[l] = lane.dir === 1 ? e.b : e.a;
      this.laneSpeed[l] = e.speedKmh / 3.6;
      this.laneLength[l] = Math.max(0.5, this.edgeLength[e.id]! - this.trimA[e.id]! - this.trimB[e.id]!);
      this.laneClosed[l] = edgeClosed[e.id]!;
      const count = lane.dir === 1 ? e.lanesF : e.lanesB;
      const first = lane.dir === 1 ? e.firstLane : e.firstLane + e.lanesF;
      if (lane.index + 1 < count) this.laneLeft[l] = first + lane.index + 1;
      if (lane.index > 0) this.laneRight[l] = first + lane.index - 1;
    }

    // Connectors: a global id per (node, connection index).
    this.connBase = new Int32Array(nodes.length + 1);
    let C = 0;
    for (let n = 0; n < nodes.length; n++) {
      this.connBase[n] = C;
      C += nodes[n]!.connections.length;
    }
    this.connBase[nodes.length] = C;
    this.connCount = C;
    this.linkCount = L + C;
    this.connNode = new Int32Array(C);
    this.connFrom = new Int32Array(C);
    this.connTo = new Int32Array(C);
    this.connTurn = new Uint8Array(C);
    this.connApproach = new Int16Array(C).fill(-1);
    this.connYields = new Uint8Array(C);
    this.connClosed = new Uint8Array(C);
    this.nodeControl = new Uint8Array(nodes.length);
    this.nodeManaged = new Uint8Array(nodes.length);
    this.outStart = new Int32Array(L + 1);
    this.inStart = new Int32Array(L + 1);
    for (let n = 0; n < nodes.length; n++) {
      const node = nodes[n]!;
      this.nodeControl[n] = Math.max(0, CONTROL_NAMES.indexOf(node.control));
      this.nodeManaged[n] = this.nodeControl[n] !== CONTROL.none || (node.edges.length === 1 && node.connections.length > 1) ? 1 : 0;
      const base = this.connBase[n]!;
      for (let i = 0; i < node.connections.length; i++) {
        const c = node.connections[i]!;
        const id = base + i;
        this.connNode[id] = n;
        this.connFrom[id] = c.from;
        this.connTo[id] = c.to;
        this.connTurn[id] = TURN[c.turn];
        const from = lanes[c.from]!;
        const ap = node.approaches.findIndex((a) => a.edge === from.edge && a.dir === from.dir);
        this.connApproach[id] = ap;
        this.connYields[id] = ap >= 0 && node.approaches[ap]!.yields ? 1 : 0;
        this.outStart[c.from + 1]!++;
        this.inStart[c.to + 1]!++;
      }
    }
    for (let l = 0; l < L; l++) {
      this.outStart[l + 1]! += this.outStart[l]!;
      this.inStart[l + 1]! += this.inStart[l]!;
    }
    this.outConn = new Int32Array(C);
    this.inConn = new Int32Array(C);
    const outFill = new Int32Array(L), inFill = new Int32Array(L);
    for (let id = 0; id < C; id++) {
      const f = this.connFrom[id]!, t = this.connTo[id]!;
      this.outConn[this.outStart[f]! + outFill[f]!++] = id;
      this.inConn[this.inStart[t]! + inFill[t]!++] = id;
    }
    // Movements with no drivable shape: a turn of more than 40 degrees whose two ends are so
    // close together that its radius would be under MIN_TURN_RADIUS.
    const ends = new Float32Array(L * 8);
    for (let l = 0; l < L; l++) this.#laneEnds(l, ends, l * 8);
    let corrected = 0;
    for (let c = 0; c < C; c++) {
      const turn = this.connTurn[c]!;
      if (turn !== TURN.left && turn !== TURN.right && turn !== TURN.straight) continue;
      const f = this.connFrom[c]! * 8 + 4, t = this.connTo[c]! * 8;
      const cos = ends[f + 2]! * ends[t + 2]! + ends[f + 3]! * ends[t + 3]!;
      // The road data names turns by the direction each edge leaves its node, which is wrong
      // for the folded edges: where the lanes themselves plainly bend the other way, go by them.
      // (Right is clockwise seen from above: x east, z south.)
      const deg = (Math.atan2(ends[f + 2]! * ends[t + 3]! - ends[f + 3]! * ends[t + 2]!, cos) * 180) / Math.PI;
      const fixed = turn === TURN.right ? (deg < -TURN_DOUBT ? TURN.left : turn)
        : turn === TURN.left ? (deg > TURN_DOUBT ? TURN.right : turn)
        : Math.abs(deg) > 75 && nodes[this.connNode[c]!]!.edges.length >= 3 ? (deg > 0 ? TURN.right : TURN.left) : turn;
      if (fixed !== turn) {
        this.connTurn[c] = fixed;
        corrected++;
      }
      const d = Math.hypot(ends[t]! - ends[f]!, ends[t + 1]! - ends[f + 1]!);
      if (d > 2 * MIN_TURN_RADIUS || cos > COS_40) continue;
      if (d / (2 * Math.sqrt((1 - cos) / 2)) < MIN_TURN_RADIUS) this.connClosed[c] = 1;
    }
    // A road that leads to nothing but closed stubs is a trap: close it too, until nothing
    // changes. (One LANE whose movements all lead into a stub is not: cars change out of it;
    // see laneExits.)
    for (let changed = true; changed; ) {
      changed = false;
      // A lane with no way on and too short to change out of: nothing should turn into it.
      for (let l = 0; l < L; l++) {
        if (this.laneClosed[l] || this.laneLength[l]! >= MIN_CHANGE_LANE || this.laneExits(l)) continue;
        this.laneClosed[l] = 1;
        changed = true;
      }
      for (const e of edges) {
        if (edgeClosed[e.id]) continue;
        for (let dir = 0; dir < 2 && !edgeClosed[e.id]; dir++) {
          const first = dir === 0 ? e.firstLane : e.firstLane + e.lanesF, count = dir === 0 ? e.lanesF : e.lanesB;
          if (count === 0) continue;
          let open = false;
          for (let l = first; l < first + count && !open; l++) {
            for (let i = this.outStart[l]!; i < this.outStart[l + 1]! && !open; i++) open = this.usable(this.outConn[i]!);
          }
          if (open) continue;
          edgeClosed[e.id] = 1;
          for (let k = 0; k < e.lanesF + e.lanesB; k++) this.laneClosed[e.firstLane + k] = 1;
          changed = true;
        }
      }
    }
    this.#paths = new Array<LinkPath | undefined>(this.linkCount);
    const bytes = (a: { byteLength: number }) => a.byteLength;
    this.stats = {
      lanes: L, connectors: C, buildMs: nowMs() - t0, pathsBuilt: 0, pathBytes: 0, junctionsBuilt: 0, turnsCorrected: corrected,
      topologyBytes: [this.laneEdge, this.laneDir, this.laneIndex, this.laneStart, this.laneEnd, this.laneSpeed, this.laneLeft, this.laneRight,
        this.laneLength, this.laneClosed, this.edgeLength, this.trimA, this.trimB, this.outStart, this.outConn, this.inStart, this.inConn, this.connNode, this.connFrom,
        this.connTo, this.connTurn, this.connApproach, this.connYields, this.connClosed, this.connBase, this.nodeControl, this.nodeManaged].reduce((s, a) => s + bytes(a), 0),
    };
  }

  /**
   * Ground height for junction interiors (connectors otherwise run straight between the heights
   * of the two lane ends). Set before any path is built.
   */
  setHeightSource(fn: ((x: number, z: number) => number) | null): void {
    this.#heightAt = fn;
  }

  isLane(link: number): boolean {
    return link < this.laneCount;
  }

  /** Connector id of a connector link. */
  conn(link: number): number {
    return link - this.laneCount;
  }

  /** Link id of a connector. */
  connLink(conn: number): number {
    return conn + this.laneCount;
  }

  /** Speed limit of a link (m/s): the lane's, or the slower of the two lanes a connector joins. */
  speedLimit(link: number): number {
    if (link < this.laneCount) return this.laneSpeed[link]!;
    const c = link - this.laneCount;
    return Math.min(this.laneSpeed[this.connFrom[c]!]!, this.laneSpeed[this.connTo[c]!]!);
  }

  /** Edge of a lane link. */
  edgeOf(lane: number): RoadEdge {
    return this.roads.edges[this.laneEdge[lane]!]!;
  }

  /** First lane id and lane count of the carriageway a lane belongs to. */
  carriageway(lane: number): { first: number; count: number } {
    const e = this.edgeOf(lane);
    return this.laneDir[lane] === 1 ? { first: e.firstLane, count: e.lanesF } : { first: e.firstLane + e.lanesF, count: e.lanesB };
  }

  /** True when a car may take connector `c`: it is drivable and leads into an open lane. */
  usable(c: number): boolean {
    return this.connClosed[c] === 0 && this.laneClosed[this.connTo[c]!] === 0;
  }

  /** True when at least one movement from the end of the lane leads somewhere open. */
  laneExits(lane: number): boolean {
    for (let i = this.outStart[lane]!; i < this.outStart[lane + 1]!; i++) if (this.usable(this.outConn[i]!)) return true;
    return false;
  }

  /** True when the lane ends in a dead end (the only way on is to turn round). */
  isDeadEnd(lane: number): boolean {
    for (let i = this.outStart[lane]!; i < this.outStart[lane + 1]!; i++) if (this.connTurn[this.outConn[i]!] !== TURN.uturn) return false;
    return true;
  }

  // --- geometry ----------------------------------------------------------------------------

  /** Centre path of a link, built on first use. */
  path(link: number): LinkPath {
    let p = this.#paths[link];
    if (!p) {
      p = link < this.laneCount ? this.#lanePath(link) : this.#connPath(link - this.laneCount);
      this.#paths[link] = p;
      this.stats.pathsBuilt++;
      this.stats.pathBytes += p.n * 20 + 96;
    }
    return p;
  }

  hasPath(link: number): boolean {
    return this.#paths[link] !== undefined;
  }

  /** Drop cached geometry further than `radius` from (x, z); returns how many paths went. */
  evict(x: number, z: number, radius: number): number {
    let n = 0;
    const r2 = radius * radius;
    for (let i = 0; i < this.#paths.length; i++) {
      const p = this.#paths[i];
      if (!p) continue;
      const dx = p.x[0]! - x, dz = p.z[0]! - z;
      if (dx * dx + dz * dz > r2) {
        this.#paths[i] = undefined;
        this.stats.pathsBuilt--;
        this.stats.pathBytes -= p.n * 20 + 96;
        n++;
      }
    }
    for (const [id, j] of this.#junctions) {
      const node = this.roads.nodes[j.node]!;
      if ((node.x - x) ** 2 + (node.z - z) ** 2 > r2) {
        this.#junctions.delete(id);
        this.stats.junctionsBuilt--;
      }
    }
    return n;
  }

  /**
   * How far before the end of a lane (m) the painted stop line is. Lanes end one metre outside the
   * junction box, which is right for crossing paths but is not where the street tells a driver to
   * wait: an urban arm has a pedestrian crossing there, with the stop bar behind it. The numbers
   * mirror the road painter (client/world/build/roadBuild.ts markParams and the marking shader:
   * the ribbon starts at min(radius, 0.45 length) from the node, the crossing covers 0.4 to 3.4 m
   * of it, the bar is centred 3.8 m in and 0.5 m wide), so a car stops where the paint says.
   */
  stopBack(lane: number): number {
    const node = this.roads.nodes[this.laneEnd[lane]!]!;
    if (node.kind !== 'junction' || node.edges.length < 3) return 0;
    const e = this.roads.edges[this.laneEdge[lane]!]!;
    const dir = this.laneDir[lane]!;
    const urban = e.section.sidewalk > 0;
    const ribbon = Math.min(node.radius, e.length * 0.45);
    let ap: RoadNode['approaches'][number] | null = null;
    for (const a of node.approaches) {
      if (a.edge === e.id && a.dir === dir) {
        ap = a;
        break;
      }
    }
    let line = 0;
    if (ap && (node.control === 'signal' || ap.yields)) line = Math.max(ap.stopLine, ribbon + (urban ? 3.8 : 0.4)) + 0.25;
    else if (urban) line = ribbon + 3.6;
    return Math.max(0, line - (dir === 1 ? this.trimB[e.id]! : this.trimA[e.id]!));
  }

  #nodeTrim(node: RoadNode, e: RoadEdge): number {
    const stop = Math.max(2, node.radius + 1);
    // A plain dead end (no turning circle) needs room for the U-turn loop before the road ends.
    if (node.edges.length === 1 && !node.culDeSac) return Math.max(stop, 2 * uturnRadius(node, e) + 4);
    return stop;
  }

  /**
   * Start and end of a lane link without building its path: writes start x, z, direction x, z,
   * then the same for the end, into `out` at `at`.
   */
  #laneEnds(l: number, out: Float32Array, at: number): void {
    const lane = this.roads.lanes[l]!;
    const e = this.roads.edges[lane.edge]!;
    const centre = this.#centres.get(e.id);
    const p = centre ? centre.pts : e.pts, cum = centre ? centre.cum : e.cum, n = cum.length;
    const sA = this.trimA[e.id]!, sB = this.edgeLength[e.id]! - this.trimB[e.id]!;
    for (let end = 0; end < 2; end++) {
      // In the edge's own direction the lane runs from sA to sB; a lane of the other direction
      // starts at sB and ends at sA, facing the other way.
      const first = (end === 0) === (lane.dir === 1);
      const s = first ? sA : sB;
      let i = 0;
      while (i < n - 2 && cum[i + 1]! <= s) i++;
      const seg = cum[i + 1]! - cum[i]! || 1;
      const t = Math.min(1, Math.max(0, (s - cum[i]!) / seg));
      const tx = (p[i * 3 + 3]! - p[i * 3]!) / seg, tz = (p[i * 3 + 5]! - p[i * 3 + 2]!) / seg;
      const o = at + end * 4;
      out[o] = p[i * 3]! + (p[i * 3 + 3]! - p[i * 3]!) * t - tz * lane.offset;
      out[o + 1] = p[i * 3 + 2]! + (p[i * 3 + 5]! - p[i * 3 + 2]!) * t + tx * lane.offset;
      out[o + 2] = tx * lane.dir;
      out[o + 3] = tz * lane.dir;
    }
  }

  #lanePath(l: number): LinkPath {
    const lane = this.roads.lanes[l]!;
    const e = this.roads.edges[lane.edge]!;
    const centre = this.#centres.get(e.id);
    const p = centre ? centre.pts : e.pts, cum = centre ? centre.cum : e.cum, n = cum.length;
    const o = lane.offset;
    const sA = this.trimA[e.id]!, sB = this.edgeLength[e.id]! - this.trimB[e.id]!;
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    // Unit direction of centreline segment i (i .. i+1).
    const dirX = (i: number) => (p[i * 3 + 3]! - p[i * 3]!) / (cum[i + 1]! - cum[i]! || 1);
    const dirZ = (i: number) => (p[i * 3 + 5]! - p[i * 3 + 2]!) / (cum[i + 1]! - cum[i]! || 1);
    const push = (x: number, y: number, z: number, tx: number, tz: number) => {
      // Never step backwards along the road (the inside of a sharp bend at a large offset).
      const k = xs.length;
      if (k > 0 && (x - xs[k - 1]!) * tx + (z - zs[k - 1]!) * tz < 0.05) return;
      xs.push(x);
      ys.push(y);
      zs.push(z);
    };
    const pointOn = (s: number) => {
      let i = 0;
      while (i < n - 2 && cum[i + 1]! <= s) i++;
      const seg = cum[i + 1]! - cum[i]! || 1;
      const t = Math.min(1, Math.max(0, (s - cum[i]!) / seg));
      const tx = dirX(i), tz = dirZ(i);
      push(p[i * 3]! + (p[i * 3 + 3]! - p[i * 3]!) * t - tz * o, p[i * 3 + 1]! + (p[i * 3 + 4]! - p[i * 3 + 1]!) * t, p[i * 3 + 2]! + (p[i * 3 + 5]! - p[i * 3 + 2]!) * t + tx * o, tx, tz);
    };
    pointOn(sA);
    for (let i = 1; i < n - 1; i++) {
      if (cum[i]! <= sA + 0.3 || cum[i]! >= sB - 0.3) continue;
      // Mitre: offset along the bisector of the two segment normals, lengthened so both
      // offset segments stay parallel to the centreline (capped at very sharp corners).
      const ax = dirX(i - 1), az = dirZ(i - 1), bx = dirX(i), bz = dirZ(i);
      let mx = -(az + bz), mz = ax + bx;
      const ml = Math.hypot(mx, mz);
      if (ml < 1e-6) {
        mx = -az;
        mz = ax;
      } else {
        mx /= ml;
        mz /= ml;
      }
      const cos = Math.max(0.6, mx * -az + mz * ax);
      const tl = Math.hypot(ax + bx, az + bz) || 1;
      push(p[i * 3]! + (mx * o) / cos, p[i * 3 + 1]!, p[i * 3 + 2]! + (mz * o) / cos, (ax + bx) / tl, (az + bz) / tl);
    }
    pointOn(sB);
    if (xs.length < 2) {
      // Degenerate (a stub shorter than its trims): a straight piece along the edge.
      const tx = dirX(0), tz = dirZ(0);
      xs.length = ys.length = zs.length = 0;
      const mid = (sA + sB) / 2;
      for (const s of [mid - 0.25, mid + 0.25]) {
        let i = 0;
        while (i < n - 2 && cum[i + 1]! <= s) i++;
        const t = Math.min(1, Math.max(0, (s - cum[i]!) / (cum[i + 1]! - cum[i]! || 1)));
        xs.push(p[i * 3]! + (p[i * 3 + 3]! - p[i * 3]!) * t - tz * o);
        ys.push(p[i * 3 + 1]! + (p[i * 3 + 4]! - p[i * 3 + 1]!) * t);
        zs.push(p[i * 3 + 2]! + (p[i * 3 + 5]! - p[i * 3 + 2]!) * t + tx * o);
      }
    }
    if (lane.dir === -1) {
      xs.reverse();
      ys.reverse();
      zs.reverse();
    }
    roundCorners(xs, ys, zs);
    return makePath(xs, ys, zs, this.laneSpeed[l]!);
  }

  #connPath(c: number): LinkPath {
    const from = this.connFrom[c]!, to = this.connTo[c]!;
    const A = this.path(from), B = this.path(to);
    const node = this.roads.nodes[this.connNode[c]!]!;
    const i0 = A.n - 1;
    const x0 = A.x[i0]!, y0 = A.y[i0]!, z0 = A.z[i0]!;
    let t0x = x0 - A.x[i0 - 1]!, t0z = z0 - A.z[i0 - 1]!;
    let l = Math.hypot(t0x, t0z) || 1;
    t0x /= l;
    t0z /= l;
    const x1 = B.x[0]!, y1 = B.y[0]!, z1 = B.z[0]!;
    let t1x = B.x[1]! - x1, t1z = B.z[1]! - z1;
    l = Math.hypot(t1x, t1z) || 1;
    t1x /= l;
    t1z /= l;
    const xs: number[] = [], zs: number[] = [];
    const sameEdge = this.laneEdge[from] === this.laneEdge[to];
    if (this.connTurn[c] === TURN.uturn && sameEdge) {
      teardrop(node, uturnRadius(node, this.edgeOf(from)), x0, z0, t0x, t0z, x1, z1, xs, zs);
    } else {
      const d = Math.hypot(x1 - x0, z1 - z0);
      if (d < 0.6) {
        xs.push(x0, x1);
        zs.push(z0, z1);
      } else {
        // Handle length of the cubic that best matches a circular arc through this turn.
        const delta = Math.acos(Math.max(-1, Math.min(1, t0x * t1x + t0z * t1z)));
        const k = Math.min(0.8 * d, d / (3 * Math.cos(delta / 4) ** 2));
        // Sample by length and by angle (no more than about 7 degrees between segments).
        const count = Math.max(5, Math.ceil((d * (1 + 0.5 * delta)) / 1.2) + 1, Math.ceil(delta / 0.12) + 1);
        bezier(x0, z0, x0 + t0x * k, z0 + t0z * k, x1 - t1x * k, z1 - t1z * k, x1, z1, Math.min(40, count), xs, zs);
      }
    }
    // Heights: straight between the two lane ends, or the ground under a junction at grade.
    const ys: number[] = new Array<number>(xs.length);
    let total = 0;
    const cumL: number[] = [0];
    for (let i = 1; i < xs.length; i++) cumL.push((total += Math.hypot(xs[i]! - xs[i - 1]!, zs[i]! - zs[i - 1]!)));
    const ground = this.#heightAt && this.edgeOf(from).structure === 'ground' && this.edgeOf(to).structure === 'ground' ? this.#heightAt : null;
    for (let i = 0; i < xs.length; i++) {
      const t = total > 0 ? cumL[i]! / total : 0;
      const lerp = y0 + (y1 - y0) * t;
      if (ground && i > 0 && i < xs.length - 1) {
        // Blend towards the ends so the path meets both lanes exactly.
        const g = ground(xs[i]!, zs[i]!);
        const w = Math.min(1, Math.min(cumL[i]!, total - cumL[i]!) / 3);
        ys[i] = Math.abs(g - lerp) < 1.5 ? lerp + (g - lerp) * w : lerp;
      } else ys[i] = lerp;
    }
    return makePath(xs, ys, zs, this.speedLimit(c + this.laneCount));
  }

  // --- junctions ---------------------------------------------------------------------------

  /** Conflict points of a node's movements, built on first use. */
  junction(nodeId: number): Junction {
    let j = this.#junctions.get(nodeId);
    if (j) return j;
    const base = this.connBase[nodeId]!, k = this.connBase[nodeId + 1]! - base;
    const at = new Float32Array(k * k).fill(-1);
    const zin = new Float32Array(k * k), zout = new Float32Array(k * k);
    const conflicts = new Uint8Array(k);
    for (let a = 0; a < k; a++) {
      const pa = this.path(this.laneCount + base + a);
      for (let b = a + 1; b < k; b++) {
        if (this.connFrom[base + a] === this.connFrom[base + b]) continue;
        const pb = this.path(this.laneCount + base + b);
        const merge = this.connTo[base + a] === this.connTo[base + b];
        if (meet(pa, pb, merge ? 2.0 : NEAR_MISS, _meet)) {
          const sa = _meet.sa, sb = _meet.sb;
          at[a * k + b] = sa;
          at[b * k + a] = sb;
          zone(pa, pb, sa, _zone);
          zin[a * k + b] = _zone.zin;
          zout[a * k + b] = merge ? Math.min(pa.length, sa + 1.9) : _zone.zout;
          zone(pb, pa, sb, _zone);
          zin[b * k + a] = _zone.zin;
          zout[b * k + a] = merge ? Math.min(pb.length, sb + 1.9) : _zone.zout;
          conflicts[a]!++;
          conflicts[b]!++;
        }
      }
    }
    // Hold-back: walk back along each arriving lane until a car there is clear of every movement
    // from the other approaches, and of the lanes they leave on (two arms that leave a junction
    // at a sharp angle overlap well outside its box).
    const back = new Float32Array(k);
    const done = new Map<number, number>();
    for (let a = 0; a < k; a++) {
      const lane = this.connFrom[base + a]!;
      let need = done.get(lane);
      if (need === undefined) {
        need = 0;
        const pl = this.path(lane);
        const reach = Math.min(HOLD_REACH, pl.length);
        const edge = this.laneEdge[lane]!;
        for (let b = 0; b < k; b++) {
          if (this.connApproach[base + b] === this.connApproach[base + a]) continue;
          const pb = this.path(this.laneCount + base + b);
          const to = this.connTo[base + b]!;
          // The lane it leaves on, unless that is this road's own other carriageway.
          const pt = this.laneEdge[to] === edge ? null : this.path(to);
          for (let d = reach; d > need; d -= 1) {
            const smp = samplePath(pl, pl.length - d, pl.n, _smp);
            if ((d <= 16 && distToPath(pb, smp.x, smp.z, Infinity) < HOLD_CLEAR) || (pt && distToPath(pt, smp.x, smp.z, HOLD_REACH) < HOLD_CLEAR)) {
              need = d;
              break;
            }
          }
        }
        need = need > 0 ? Math.min(pl.length, need + 1) : 0;
        // Never past the painted stop bar, nor on the pedestrian crossing.
        need = Math.max(need, Math.min(pl.length, this.stopBack(lane)));
        done.set(lane, need);
      }
      back[a] = need;
    }
    j = { node: nodeId, base, k, at, zin, zout, conflicts, back };
    this.#junctions.set(nodeId, j);
    this.stats.junctionsBuilt++;
    return j;
  }

  // --- lookup ------------------------------------------------------------------------------

  /**
   * The link under a point: the lane whose centre is nearest, or inside a junction box the
   * nearest movement (preferring one that runs along `heading` when given). Null off the road.
   */
  locate(x: number, z: number, yHint?: number, heading?: number, maxDist = 12): Located | null {
    const near = this.roads.nearestRoadPoint?.(x, z, 40, yHint);
    if (!near) return null;
    const e = this.roads.edges[near.edge]!;
    if (near.dist > e.halfWidth + maxDist) return null;
    const hx = heading === undefined ? 0 : Math.sin(heading), hz = heading === undefined ? 0 : -Math.cos(heading);
    // (near.s runs along the generator's centreline, the trims along the cleaned one: allow for it.)
    const slack = e.length - this.edgeLength[e.id]! + 1;
    const inBox = near.s < this.trimA[e.id]! + slack ? e.a : near.s > e.length - this.trimB[e.id]! - slack ? e.b : -1;
    let best: Located | null = null, bestScore = Infinity;
    const consider = (link: number) => {
      const p = this.path(link);
      const hit = projectOnPath(p, x, z, _proj);
      let score = Math.abs(hit.lat);
      if (heading !== undefined) {
        const i = Math.min(p.n - 2, hit.seg);
        const dx = p.x[i + 1]! - p.x[i]!, dz = p.z[i + 1]! - p.z[i]!;
        const dl = Math.hypot(dx, dz) || 1;
        score += 6 * (1 - (dx * hx + dz * hz) / dl);
      }
      if (hit.s <= 0 || hit.s >= p.length) score += 2;
      if (score < bestScore) {
        bestScore = score;
        best = { link, s: hit.s, lat: hit.lat };
      }
    };
    if (inBox >= 0) {
      const base = this.connBase[inBox]!, end = this.connBase[inBox + 1]!;
      for (let c = base; c < end; c++) if (!this.laneClosed[this.connFrom[c]!] && this.usable(c)) consider(this.laneCount + c);
    }
    for (let i = 0; i < e.lanesF + e.lanesB; i++) if (!this.laneClosed[e.firstLane + i]) consider(e.firstLane + i);
    return best;
  }
}

/** An edge centreline as the graph drives it: [x, y, z] triples and cumulative horizontal length. */
interface Centre {
  pts: Float64Array;
  cum: Float64Array;
  length: number;
}

/** A centreline shorter than this (m) once its folds are gone is no road at all. */
const MIN_EDGE = 8;
/** A left/right label is overruled when the lanes bend the other way by more than this (degrees). */
const TURN_DOUBT = 20;
/** The tightest turn (m, at the path) a movement may ask of a car. */
const MIN_TURN_RADIUS = 2.5;
const COS_40 = Math.cos((40 * Math.PI) / 180);
/** A lane whose movements all lead into closed stubs needs this much length (m) to change out of. */
const MIN_CHANGE_LANE = 45;
/** A dead end keeps at least this much lane (m) between its junction box and its turnaround. */
const MIN_STUB_LANE = 6;
/** A vertex where the centreline turns by more than this (cos) is a fold, not a bend. */
const FOLD_COS = Math.cos((100 * Math.PI) / 180);
/** ... as is a turn of more than this next to a segment shorter than HOOK_LEN (a snapping hook). */
const HOOK_COS = Math.cos((40 * Math.PI) / 180);
const HOOK_LEN = 2;

/**
 * The centreline of an edge without its folds, or null when it has none (nearly always).
 * Interior vertices are dropped, one at a time, while the line doubles back at them.
 */
function cleanCentre(e: RoadEdge): Centre | null {
  const p = e.pts, n = p.length / 3;
  const bad = (a: number, b: number, c: number): boolean => {
    const ux = p[b * 3]! - p[a * 3]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[b * 3]!, vz = p[c * 3 + 2]! - p[b * 3 + 2]!;
    const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    if (lu < 0.05 || lv < 0.05) return true;
    const cos = (ux * vx + uz * vz) / (lu * lv);
    return cos < FOLD_COS || (cos < HOOK_COS && Math.min(lu, lv) < HOOK_LEN);
  };
  // Quick scan first (no square roots): nearly every edge passes it.
  let dirty = false;
  let ux = p[3]! - p[0]!, uz = p[5]! - p[2]!;
  for (let i = 1; i + 1 < n && !dirty; i++) {
    const vx = p[i * 3 + 3]! - p[i * 3]!, vz = p[i * 3 + 5]! - p[i * 3 + 2]!;
    const dot = ux * vx + uz * vz, uu = ux * ux + uz * uz, vv = vx * vx + vz * vz;
    dirty = uu < 0.0025 || vv < 0.0025 || dot < 0 || dot * dot < HOOK_COS * HOOK_COS * uu * vv;
    ux = vx;
    uz = vz;
  }
  if (!dirty) return null;
  dirty = false;
  for (let i = 1; i + 1 < n && !dirty; i++) dirty = bad(i - 1, i, i + 1);
  if (!dirty) return null;
  const keep: number[] = [];
  for (let i = 0; i < n; i++) keep.push(i);
  for (let k = 1; k + 1 < keep.length; ) {
    if (bad(keep[k - 1]!, keep[k]!, keep[k + 1]!)) {
      keep.splice(k, 1);
      if (k > 1) k--;
    } else k++;
  }
  const pts = new Float64Array(keep.length * 3), cum = new Float64Array(keep.length);
  let length = 0;
  for (let k = 0; k < keep.length; k++) {
    const i = keep[k]! * 3;
    pts[k * 3] = p[i]!;
    pts[k * 3 + 1] = p[i + 1]!;
    pts[k * 3 + 2] = p[i + 2]!;
    if (k > 0) length += Math.hypot(pts[k * 3]! - pts[k * 3 - 3]!, pts[k * 3 + 2]! - pts[k * 3 - 1]!);
    cum[k] = length;
  }
  return { pts, cum, length };
}

/** Radius of the U-turn loop at a dead end. */
function uturnRadius(node: RoadNode, e: RoadEdge): number {
  return node.culDeSac ? Math.max(5, Math.min(9, node.radius - 3.2)) : Math.max(4.6, Math.min(8, e.halfWidth - 2.2));
}

/**
 * Two movements that pass closer than this (m) without crossing conflict all the same: two cars
 * cannot be there side by side. (Lanes are 3 m wide or more, so parallel movements stay apart.)
 */
const NEAR_MISS = 2.2;
/** A car whose centre line is closer than this (m) to another movement's is in its way. */
const ZONE = 2.8;
const _zone = { zin: 0, zout: 0 };

/**
 * The stretch of path `a` around arc length `at` (where it meets `b`) that lies within ZONE of
 * path `b`: walks outwards from the meeting point, interpolating the two ends.
 */
function zone(a: LinkPath, b: LinkPath, at: number, out: { zin: number; zout: number }): void {
  let i0 = 0;
  while (i0 < a.n - 1 && a.s[i0]! < at) i0++;
  out.zin = 0;
  out.zout = a.length;
  let dNext = ZONE;
  for (let i = i0 - 1; i >= 0; i--) {
    const d = distToPath(b, a.x[i]!, a.z[i]!, Infinity);
    if (d >= ZONE) {
      const span = d - dNext;
      out.zin = a.s[i]! + (a.s[i + 1]! - a.s[i]!) * (span > 1e-6 ? (d - ZONE) / span : 1);
      break;
    }
    dNext = d;
  }
  let dPrev = ZONE;
  for (let i = i0; i < a.n; i++) {
    const d = distToPath(b, a.x[i]!, a.z[i]!, Infinity);
    if (d >= ZONE) {
      const span = d - dPrev;
      out.zout = i === 0 ? 0 : a.s[i - 1]! + (a.s[i]! - a.s[i - 1]!) * (span > 1e-6 ? (ZONE - dPrev) / span : 0);
      break;
    }
    dPrev = d;
  }
  if (out.zin > at) out.zin = Math.max(0, at - ZONE);
  if (out.zout < at) out.zout = Math.min(a.length, at + ZONE);
}

/** Two car centre lines closer than this (m) are in each other's way. */
const HOLD_CLEAR = 2.5;
/** How far from a junction box (m) arms are checked for overlapping each other. */
const HOLD_REACH = 30;
const _meet = { sa: 0, sb: 0 };
const _smp: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, ty: 0, v: 0, seg: 0 };

/** Distance from a point to a path (only its first `upTo` metres). */
function distToPath(p: LinkPath, x: number, z: number, upTo: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < p.n && p.s[i]! < upTo; i++) {
    const ax = p.x[i]!, az = p.z[i]!, dx = p.x[i + 1]! - ax, dz = p.z[i + 1]! - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - (ax + dx * t), ez = z - (az + dz * t);
    const d2 = ex * ex + ez * ez;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}
const _proj = { s: 0, lat: 0, seg: 0, d2: 0 };

/** Cubic Bezier sampled into n points (appended to xs/zs). */
function bezier(x0: number, z0: number, x1: number, z1: number, x2: number, z2: number, x3: number, z3: number, n: number, xs: number[], zs: number[]): void {
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    xs.push(a * x0 + b * x1 + c * x2 + d * x3);
    zs.push(a * z0 + b * z1 + c * z2 + d * z3);
  }
}

/**
 * The turnaround at a dead end: swing out to the right, round the turning circle to the left,
 * and back into the opposite lane. (x0, z0) with direction t0 is the end of the arriving lane,
 * (x1, z1) the start of the leaving one.
 */
function teardrop(node: RoadNode, radius: number, x0: number, z0: number, fx: number, fz: number, x1: number, z1: number, xs: number[], zs: number[]): void {
  // Right of the arriving direction.
  const rx = -fz, rz = fx;
  let R = radius;
  // Room between the end of the arriving lane and the end of the road.
  const avail = (node.x - x0) * fx + (node.z - z0) * fz;
  let cx = node.x, cz = node.z;
  if (node.culDeSac) {
    // Centre: the turning circle's. A very short street leaves less room to swing out.
    R = Math.min(R, Math.max(3, 2 * (avail - 2.5)));
  } else {
    // No turning circle: the loop has to fit on the road before it ends, round a centre on the
    // centreline. On a stub too short for that the loop is as tight as a car can turn.
    R = Math.max(3, Math.min(R, (avail - 3.5) / 1.5));
    const side = (x0 - node.x) * rx + (z0 - node.z) * rz;
    cx = x0 - rx * side + fx * (0.5 * R + 3);
    cz = z0 - rz * side + fz * (0.5 * R + 3);
  }
  const at = (deg: number): [number, number, number, number] => {
    const a = (deg * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
    // Position on the circle and the direction of travel there (the angle runs down).
    return [cx + R * (co * fx + si * rx), cz + R * (co * fz + si * rz), si * fx - co * rx, si * fz - co * rz];
  };
  const [ex, ez, etx, etz] = at(120);
  const [qx, qz, qtx, qtz] = at(-120);
  const k0 = Math.hypot(ex - x0, ez - z0) / 3;
  bezier(x0, z0, x0 + fx * k0, z0 + fz * k0, ex - etx * k0, ez - etz * k0, ex, ez, 13, xs, zs);
  for (let deg = 110; deg >= -110; deg -= 10) {
    const [px, pz] = at(deg);
    xs.push(px);
    zs.push(pz);
  }
  const k1 = Math.hypot(x1 - qx, z1 - qz) / 3;
  bezier(qx, qz, qx + qtx * k1, qz + qtz * k1, x1 + fx * k1, z1 + fz * k1, x1, z1, 13, xs, zs);
}

/**
 * Round corners sharper than about 12 degrees with a short curve (radius up to 7 m, as far as
 * the neighbouring segments allow), in place.
 */
function roundCorners(xs: number[], ys: number[], zs: number[]): void {
  for (let i = xs.length - 2; i >= 1; i--) {
    const ax = xs[i]! - xs[i - 1]!, az = zs[i]! - zs[i - 1]!;
    const bx = xs[i + 1]! - xs[i]!, bz = zs[i + 1]! - zs[i]!;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < 1e-3 || lb < 1e-3) continue;
    const ang = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
    if (ang < 0.21) continue;
    const d = Math.min(0.45 * la, 0.45 * lb, 7 * Math.tan(Math.min(ang, 2.6) / 2));
    if (d < 0.3) continue;
    const px = xs[i]! - (ax / la) * d, pz = zs[i]! - (az / la) * d;
    const qx = xs[i]! + (bx / lb) * d, qz = zs[i]! + (bz / lb) * d;
    const y = ys[i]!, py = y + (ys[i - 1]! - y) * (d / la), qy = y + (ys[i + 1]! - y) * (d / lb);
    const steps = Math.max(2, Math.min(8, Math.ceil(ang / 0.2)));
    const nx: number[] = [], ny: number[] = [], nz: number[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps, u = 1 - t;
      nx.push(u * u * px + 2 * u * t * xs[i]! + t * t * qx);
      ny.push(u * u * py + 2 * u * t * y + t * t * qy);
      nz.push(u * u * pz + 2 * u * t * zs[i]! + t * t * qz);
    }
    xs.splice(i, 1, ...nx);
    ys.splice(i, 1, ...ny);
    zs.splice(i, 1, ...nz);
  }
}

/** Typed path with arc lengths and safe speeds from plain point lists. */
function makePath(xs: number[], ys: number[], zs: number[], limit: number): LinkPath {
  // Drop points closer than 5 cm to the previous one (keep the last).
  const keep: number[] = [0];
  for (let i = 1; i < xs.length; i++) {
    const k = keep[keep.length - 1]!;
    if (Math.hypot(xs[i]! - xs[k]!, zs[i]! - zs[k]!) > 0.05) keep.push(i);
    else if (i === xs.length - 1 && keep.length > 1) keep[keep.length - 1] = i;
  }
  if (keep.length < 2) keep.push(xs.length - 1);
  const n = keep.length;
  const p: LinkPath = { n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), s: new Float32Array(n), v: new Float32Array(n), length: 0 };
  for (let i = 0; i < n; i++) {
    const k = keep[i]!;
    p.x[i] = xs[k]!;
    p.y[i] = ys[k]!;
    p.z[i] = zs[k]!;
    if (i > 0) p.s[i] = p.s[i - 1]! + Math.hypot(p.x[i]! - p.x[i - 1]!, p.z[i]! - p.z[i - 1]!);
  }
  p.length = p.s[n - 1]!;
  // Curvature from three consecutive points (Menger); the ends take their neighbour's.
  for (let i = 0; i < n; i++) p.v[i] = limit;
  for (let i = 1; i < n - 1; i++) {
    const ax = p.x[i]! - p.x[i - 1]!, az = p.z[i]! - p.z[i - 1]!;
    const bx = p.x[i + 1]! - p.x[i]!, bz = p.z[i + 1]! - p.z[i]!;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz), lc = Math.hypot(ax + bx, az + bz);
    if (la < 1e-4 || lb < 1e-4 || lc < 1e-4) continue;
    const kappa = (2 * Math.abs(ax * bz - az * bx)) / (la * lb * lc);
    if (kappa > 1e-4) p.v[i] = Math.min(limit, Math.max(V_MIN_BEND, Math.sqrt(A_LAT / kappa)));
  }
  if (n > 2) {
    p.v[0] = Math.min(p.v[0]!, Math.max(p.v[1]!, 1));
    p.v[n - 1] = Math.min(p.v[n - 1]!, Math.max(p.v[n - 2]!, 1));
  }
  // A bend must be reached at its speed: carry it back with a calm deceleration.
  for (let i = n - 2; i >= 0; i--) {
    const reach = Math.sqrt(p.v[i + 1]! ** 2 + 2 * B_PLAN * (p.s[i + 1]! - p.s[i]!));
    if (reach < p.v[i]!) p.v[i] = reach;
  }
  return p;
}

/**
 * Where two paths meet: the first crossing of their polylines; failing that (movements into the
 * same lane, movements that pass closer than `near` without crossing) the first point of each
 * within `near` of the other. Writes the arc lengths into `out`.
 */
function meet(a: LinkPath, b: LinkPath, near: number, out: { sa: number; sb: number }): boolean {
  let crossA = Infinity, crossB = 0, nearA = Infinity, nearB = 0;
  const n2 = near * near;
  for (let i = 0; i + 1 < a.n; i++) {
    const ax = a.x[i]!, az = a.z[i]!, adx = a.x[i + 1]! - ax, adz = a.z[i + 1]! - az;
    for (let j = 0; j + 1 < b.n; j++) {
      const bx = b.x[j]!, bz = b.z[j]!, bdx = b.x[j + 1]! - bx, bdz = b.z[j + 1]! - bz;
      const den = adx * bdz - adz * bdx;
      if (Math.abs(den) > 1e-9) {
        const t = ((bx - ax) * bdz - (bz - az) * bdx) / den;
        const u = ((bx - ax) * adz - (bz - az) * adx) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
          const sa = a.s[i]! + (a.s[i + 1]! - a.s[i]!) * t;
          if (sa < crossA) {
            crossA = sa;
            crossB = b.s[j]! + (b.s[j + 1]! - b.s[j]!) * u;
          }
          continue;
        }
      }
      // Not crossing here: are the two segment starts within reach of each other?
      const dx = bx - ax, dz = bz - az;
      if (dx * dx + dz * dz < n2 && a.s[i]! < nearA) {
        nearA = a.s[i]!;
        nearB = b.s[j]!;
      }
    }
  }
  if (crossA < Infinity) {
    out.sa = crossA;
    out.sb = crossB;
    return true;
  }
  if (nearA === Infinity) {
    // The last points (lane starts of a merge) are not segment starts: check them too.
    const dx = a.x[a.n - 1]! - b.x[b.n - 1]!, dz = a.z[a.n - 1]! - b.z[b.n - 1]!;
    if (dx * dx + dz * dz >= n2) return false;
    nearA = a.length;
    nearB = b.length;
  }
  out.sa = nearA;
  out.sb = nearB;
  return true;
}

/**
 * Closest point of a path to (x, z): arc length, signed lateral distance (positive to the right
 * of travel) and segment index. Beyond either end the arc length runs past 0 / length.
 */
export function projectOnPath(p: LinkPath, x: number, z: number, out: { s: number; lat: number; seg: number; d2: number }): { s: number; lat: number; seg: number; d2: number } {
  let best = Infinity;
  for (let i = 0; i + 1 < p.n; i++) {
    const ax = p.x[i]!, az = p.z[i]!, dx = p.x[i + 1]! - ax, dz = p.z[i + 1]! - az;
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-9) continue;
    let t = ((x - ax) * dx + (z - az) * dz) / l2;
    const raw = t;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - (ax + dx * t), ez = z - (az + dz * t);
    const d2 = ex * ex + ez * ez;
    if (d2 < best) {
      best = d2;
      const len = Math.sqrt(l2);
      // Past the ends the arc length keeps counting along the end segment.
      const tt = (i === 0 && raw < 0) || (i === p.n - 2 && raw > 1) ? raw : t;
      out.s = p.s[i]! + len * tt;
      out.lat = ((x - ax) * -dz + (z - az) * dx) / len;
      out.seg = i;
      out.d2 = d2;
    }
  }
  return out;
}

/** Scratch for samplePath. */
export interface PathSample {
  x: number;
  y: number;
  z: number;
  /** Unit direction of travel. */
  tx: number;
  tz: number;
  /** Slope dy/ds. */
  ty: number;
  /** Safe speed here (m/s). */
  v: number;
  /** Segment index (pass it back as the next hint). */
  seg: number;
}

/**
 * Position, direction and safe speed at arc length s (clamped to the path). `hint` is a segment
 * index near the answer (the value returned last time): the search walks from it.
 */
export function samplePath(p: LinkPath, s: number, hint: number, out: PathSample): PathSample {
  let i = hint < 0 ? 0 : hint > p.n - 2 ? p.n - 2 : hint;
  while (i > 0 && p.s[i]! > s) i--;
  while (i < p.n - 2 && p.s[i + 1]! <= s) i++;
  const s0 = p.s[i]!, len = p.s[i + 1]! - s0 || 1;
  const t = s <= s0 ? 0 : s >= s0 + len ? 1 : (s - s0) / len;
  const dx = p.x[i + 1]! - p.x[i]!, dz = p.z[i + 1]! - p.z[i]!, dy = p.y[i + 1]! - p.y[i]!;
  out.x = p.x[i]! + dx * t;
  out.y = p.y[i]! + dy * t;
  out.z = p.z[i]! + dz * t;
  out.tx = dx / len;
  out.tz = dz / len;
  out.ty = dy / len;
  out.v = p.v[i]! + (p.v[i + 1]! - p.v[i]!) * t;
  out.seg = i;
  return out;
}
