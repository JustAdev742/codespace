/**
 * Small hand-made road networks for tests of the lane graph and the traffic simulation: straight
 * edges between given points, run through the generator's own buildLanes so approaches,
 * connections, turn kinds and junction control come out exactly as they do on the island.
 *
 * Test support only: nothing in the game imports this.
 */
import { buildLanes } from '../../world/gen/lanes';
import { CLASS_PARAMS, carriagewayHalfWidth, corridorHalfWidth, type NetClass, type RoadEdge, type RoadNode } from '../../world/gen/roadTypes';
import type { NavRoads } from './laneGraph';

export interface TestNode {
  x: number;
  z: number;
  culDeSac?: boolean;
}

export interface TestEdge {
  a: number;
  b: number;
  cls: NetClass;
  /** Lanes a→b and b→a (default: the class default both ways). */
  lanesF?: number;
  lanesB?: number;
  oneWay?: boolean;
  speedKmh?: number;
  /** Edges with the same road name count as one road for wandering. */
  road?: string;
}

/** Build a road network from points and straight edges (sampled every 5 m like the generator's). */
export function buildTestNet(nodeSpecs: readonly TestNode[], edgeSpecs: readonly TestEdge[]): NavRoads {
  const nodes: RoadNode[] = nodeSpecs.map((n, id) => ({
    id, x: n.x, y: 0, z: n.z, kind: 'junction', edges: [], control: 'none', radius: 0, culDeSac: n.culDeSac === true,
    approaches: [], connections: [], phases: [],
  }));
  const edges: RoadEdge[] = edgeSpecs.map((spec, id) => {
    const params = CLASS_PARAMS[spec.cls];
    const a = nodes[spec.a]!, b = nodes[spec.b]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.round(length / 5));
    const pts = new Float64Array((steps + 1) * 3), cum = new Float64Array(steps + 1);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      pts[i * 3] = a.x + (b.x - a.x) * t;
      pts[i * 3 + 2] = a.z + (b.z - a.z) * t;
      cum[i] = length * t;
    }
    const oneWay = spec.oneWay === true;
    const lanesF = spec.lanesF ?? params.lanes, lanesB = oneWay ? 0 : (spec.lanesB ?? params.lanes);
    const layout = { lanesF, lanesB, oneWay, section: params.section };
    a.edges.push(id);
    b.edges.push(id);
    return {
      id, a: spec.a, b: spec.b, cls: spec.cls, name: spec.road ?? `Test Road ${id}`, ref: null, roadId: spec.road ?? `test:${id}`, trunk: false,
      district: 'test', structure: 'ground', oneWay, lanesF, lanesB, section: params.section,
      halfWidth: carriagewayHalfWidth(layout), corridorHalf: corridorHalfWidth(layout), speedKmh: spec.speedKmh ?? params.speedKmh,
      pts, cum, length, firstLane: 0, maxGrade: 0,
    };
  });
  for (const n of nodes) {
    const half = Math.max(0, ...n.edges.map((id) => edges[id]!.halfWidth));
    // The generator's rule for the junction box.
    n.radius = n.culDeSac ? Math.max(9, half + 4) : n.edges.length >= 3 ? half + 2 : half;
    n.kind = n.edges.length >= 3 ? 'junction' : n.edges.length === 1 ? 'end' : 'joint';
    // Clockwise by the direction each edge leaves the node (z is south, so atan2(dz, dx) grows clockwise).
    n.edges.sort((p, q) => leave(edges[p]!, n) - leave(edges[q]!, n));
  }
  const { lanes } = buildLanes(nodes, edges);
  return { nodes, edges, lanes };
}

function leave(e: RoadEdge, n: RoadNode): number {
  const other = e.a === n.id ? e.b : e.a;
  const k = e.pts.length / 3;
  const ox = other === e.b ? e.pts[(k - 1) * 3]! : e.pts[0]!, oz = other === e.b ? e.pts[(k - 1) * 3 + 2]! : e.pts[2]!;
  return Math.atan2(oz - n.z, ox - n.x);
}

/**
 * A crossroads at the origin with four arms of `arm` metres ending in dead ends, so cars that
 * leave come back: `ew` is the class of the east-west road, `ns` of the north-south one.
 * Nodes: 0 centre, 1 east, 2 south, 3 west, 4 north. Edges run from the centre outwards.
 */
export function crossroads(ew: NetClass, ns: NetClass, arm = 160): NavRoads {
  return buildTestNet(
    [{ x: 0, z: 0 }, { x: arm, z: 0 }, { x: 0, z: arm }, { x: -arm, z: 0 }, { x: 0, z: -arm }],
    [
      { a: 0, b: 1, cls: ew, road: 'East-West Road' },
      { a: 0, b: 2, cls: ns, road: 'North-South Road' },
      { a: 0, b: 3, cls: ew, road: 'East-West Road' },
      { a: 0, b: 4, cls: ns, road: 'North-South Road' },
    ],
  );
}
