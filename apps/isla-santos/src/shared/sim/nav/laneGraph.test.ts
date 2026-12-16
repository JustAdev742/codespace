/**
 * Lane graph on the real island (seed 1): integrity of the topology, geometry of every lane and
 * connector, conflict tables, lookup, routes and wandering, and the measured build cost.
 *
 * Generating the world takes about 4 s; building every path and junction of the island (which
 * the game never does: geometry is lazy) about 2 s more.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { islaSantosGeo, islaSantosSpec } from '../../world/mapData';
import { generateWorld, type WorldData } from '../../world/gen/world';
import { LaneGraph, TURN, projectOnPath, samplePath, type LinkPath, type PathSample } from './laneGraph';
import { RoutePlanner, pickWander, wanderWeight } from './route';
import { buildTestNet, crossroads } from './testNet';

let world: WorldData;
let g: LaneGraph;

beforeAll(() => {
  world = generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
  g = new LaneGraph(world.roads);
}, 120_000);

/** Unit direction of segment i of a path. */
function dirOf(p: LinkPath, i: number): [number, number] {
  const dx = p.x[i + 1]! - p.x[i]!, dz = p.z[i + 1]! - p.z[i]!;
  const l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}

const angle = (a: [number, number], b: [number, number]): number => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))) * 180) / Math.PI;

describe('lane graph: topology of the island', () => {
  it('builds quickly and stays small', () => {
    expect(g.laneCount).toBe(world.roads.lanes.length);
    expect(g.connCount).toBeGreaterThan(50_000);
    // Measured on this container: 50-110 ms under the test runner, 3.7 MB of typed arrays.
    expect(g.stats.buildMs).toBeLessThan(1500);
    expect(g.stats.topologyBytes).toBeLessThan(6e6);
    console.log(`lane graph: ${g.laneCount} lanes, ${g.connCount} connectors, topology ${g.stats.buildMs.toFixed(1)} ms, ${(g.stats.topologyBytes / 1e6).toFixed(2)} MB`);
  });

  it('gives every lane end a successor, or marks why it has none', () => {
    let open = 0, closed = 0, deadEnds = 0, changeOut = 0;
    for (let l = 0; l < g.laneCount; l++) {
      if (g.laneClosed[l]) {
        closed++;
        continue;
      }
      open++;
      if (g.laneExits(l)) {
        if (g.isDeadEnd(l)) deadEnds++;
        continue;
      }
      // No movement of its own: only allowed on a lane long enough to change out of, next to
      // a lane of the same carriageway that does lead on.
      changeOut++;
      expect(g.laneLength[l]).toBeGreaterThanOrEqual(45);
      const { first, count } = g.carriageway(l);
      let neighbour = false;
      for (let k = first; k < first + count; k++) neighbour ||= g.laneExits(k);
      expect(neighbour, `lane ${l} is a trap`).toBe(true);
    }
    // Closed: dead-end stubs too short to turn round in and the generator's folded stubs.
    expect(closed / g.laneCount).toBeLessThan(0.03);
    expect(changeOut).toBeLessThan(40);
    expect(deadEnds).toBeGreaterThan(500);
    console.log(`lanes: ${open} open (${deadEnds} end in a turnaround, ${changeOut} must be changed out of), ${closed} closed`);
  });

  it('never leads an open lane into a closed one', () => {
    for (let c = 0; c < g.connCount; c++) {
      if (!g.usable(c)) continue;
      expect(g.laneClosed[g.connTo[c]!]).toBe(0);
    }
    // Wandering and routing only ever pick usable movements.
    for (let l = 0; l < g.laneCount; l += 7) {
      if (g.laneClosed[l]) continue;
      const c = pickWander(g, l, true, (l % 97) / 97);
      if (c >= 0) expect(g.usable(c)).toBe(true);
    }
  });

  it('carries the turn kinds, approaches and control of the road data', () => {
    const { nodes, lanes } = world.roads;
    let checked = 0, mismatched = 0;
    for (let n = 0; n < nodes.length; n += 3) {
      const node = nodes[n]!;
      const base = g.connBase[n]!;
      expect(g.connBase[n + 1]! - base).toBe(node.connections.length);
      node.connections.forEach((c, i) => {
        const id = base + i;
        expect(g.connFrom[id]).toBe(c.from);
        expect(g.connTo[id]).toBe(c.to);
        if (g.connTurn[id] !== TURN[c.turn]) mismatched++;
        expect(g.connNode[id]).toBe(n);
        // The lane it leaves ends at this node, the lane it enters starts here.
        expect(g.laneEnd[c.from]).toBe(n);
        expect(g.laneStart[c.to]).toBe(n);
        const from = lanes[c.from]!;
        const ap = g.connApproach[id]!;
        expect(ap).toBeGreaterThanOrEqual(0);
        expect(node.approaches[ap]!.edge).toBe(from.edge);
        expect(node.approaches[ap]!.dir).toBe(from.dir);
        expect(g.connYields[id]).toBe(node.approaches[ap]!.yields ? 1 : 0);
        checked++;
      });
    }
    expect(checked).toBeGreaterThan(20_000);
    // Turn kinds are the road data's, except where its folded edges got left and right wrong.
    expect(mismatched / checked).toBeLessThan(0.01);
    expect(g.stats.turnsCorrected).toBeLessThan(g.connCount * 0.01);
    console.log(`turn kinds: ${g.stats.turnsCorrected} of ${g.connCount} corrected from the lane geometry`);
  });

  it('labels turns the way they bend on the ground', () => {
    // Signed turn of a connector from the direction of the lane it leaves to that of the lane
    // it enters: right is clockwise seen from above (x east, z south), a positive cross product.
    let right = 0, left = 0, straight = 0, weak = 0;
    for (let c = 0; c < g.connCount; c++) {
      if (!g.usable(c) || g.laneClosed[g.connFrom[c]!]) continue;
      const A = g.path(g.connFrom[c]!), B = g.path(g.connTo[c]!);
      const a = dirOf(A, A.n - 2), b = dirOf(B, 0);
      const deg = (Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180) / Math.PI;
      const turn = g.connTurn[c]!;
      if (turn === TURN.right) {
        // Never the wrong way; a few are nearly straight on the ground (the road data names
        // turns by the direction of the arms 10 m out, the lanes can run straighter).
        expect(deg, `connector ${c}`).toBeGreaterThan(-25);
        if (deg < 8) weak++;
        right++;
      } else if (turn === TURN.left) {
        expect(deg, `connector ${c}`).toBeLessThan(25);
        if (deg > -8) weak++;
        left++;
      } else if (turn === TURN.straight && world.roads.nodes[g.connNode[c]!]!.edges.length >= 3) {
        // (Where only two edges meet the way on is 'straight' whatever the bend.)
        expect(Math.abs(deg), `connector ${c}`).toBeLessThan(80);
        straight++;
      }
    }
    expect(right).toBeGreaterThan(20_000);
    expect(left).toBeGreaterThan(20_000);
    expect(straight).toBeGreaterThan(20_000);
    expect(weak / (right + left)).toBeLessThan(0.01);
  });
});

describe('lane graph: geometry of the island', () => {
  it('builds every lane path finite, forward and at least as long as a car is wide', () => {
    let shortest = Infinity, total = 0;
    const t0 = performance.now();
    for (let l = 0; l < g.laneCount; l++) {
      if (g.laneClosed[l]) continue;
      const p = g.path(l);
      expect(p.n).toBeGreaterThanOrEqual(2);
      expect(p.length).toBeGreaterThan(1);
      shortest = Math.min(shortest, p.length);
      total += p.length;
      for (let i = 0; i < p.n; i++) {
        if (!Number.isFinite(p.x[i]! + p.y[i]! + p.z[i]! + p.v[i]!)) throw new Error(`lane ${l} has a non-finite point`);
        if (i > 0 && !(p.s[i]! > p.s[i - 1]!)) throw new Error(`lane ${l} does not advance at point ${i}`);
        if (!(p.v[i]! > 2 && p.v[i]! <= g.laneSpeed[l]! + 1e-3)) throw new Error(`lane ${l} has safe speed ${p.v[i]} at point ${i}`);
      }
    }
    console.log(`lane paths: ${(performance.now() - t0).toFixed(0)} ms for all, ${(total / 1000).toFixed(0)} km, shortest ${shortest.toFixed(2)} m`);
  });

  it('joins every connector to its two lanes in position and heading', () => {
    let worstGap = 0, worstEnd = 0, over12 = 0, kinked = 0, n = 0;
    const t0 = performance.now();
    for (let c = 0; c < g.connCount; c++) {
      if (!g.usable(c) || g.laneClosed[g.connFrom[c]!]) continue;
      n++;
      const p = g.path(g.laneCount + c), A = g.path(g.connFrom[c]!), B = g.path(g.connTo[c]!);
      // Position: the connector starts on the last point of one lane and ends on the first of the other.
      const gap = Math.max(
        Math.hypot(p.x[0]! - A.x[A.n - 1]!, p.z[0]! - A.z[A.n - 1]!),
        Math.hypot(p.x[p.n - 1]! - B.x[0]!, p.z[p.n - 1]! - B.z[0]!),
        Math.abs(p.y[0]! - A.y[A.n - 1]!), Math.abs(p.y[p.n - 1]! - B.y[0]!),
      );
      worstGap = Math.max(worstGap, gap);
      // Heading at both ends.
      const end = Math.max(angle(dirOf(A, A.n - 2), dirOf(p, 0)), angle(dirOf(p, p.n - 2), dirOf(B, 0)));
      worstEnd = Math.max(worstEnd, end);
      if (end > 12) over12++;
      // Inside: no vertex turns by more than 20 degrees.
      let kink = 0;
      for (let i = 0; i + 2 < p.n; i++) kink = Math.max(kink, angle(dirOf(p, i), dirOf(p, i + 1)));
      if (kink > 20) kinked++;
      for (let i = 0; i < p.n; i++) if (!Number.isFinite(p.x[i]! + p.y[i]! + p.z[i]! + p.v[i]!)) throw new Error(`connector ${c} has a non-finite point`);
    }
    console.log(`connectors: ${n} built in ${(performance.now() - t0).toFixed(0)} ms; worst end gap ${worstGap.toFixed(4)} m, worst end heading ${worstEnd.toFixed(1)} deg (${over12} over 12), ${kinked} with an interior kink over 20 deg`);
    expect(worstGap).toBeLessThan(0.01);
    expect(worstEnd).toBeLessThan(20);
    expect(over12 / n).toBeLessThan(0.001);
    // Cramped junction corners where no smooth curve fits between the two lanes (measured: 157).
    expect(kinked / n).toBeLessThan(0.004);
  });

  it('turns with a radius a car can drive', () => {
    // The safe speed of a path encodes its curvature: v² / A_LAT is the radius it was built for.
    let tight = 0, n = 0;
    for (let c = 0; c < g.connCount; c += 3) {
      if (!g.usable(c) || g.laneClosed[g.connFrom[c]!]) continue;
      const t = g.connTurn[c]!;
      if (t !== TURN.left && t !== TURN.right) continue;
      const p = g.path(g.laneCount + c);
      n++;
      // Length over the angle turned = mean radius.
      const turned = (angle(dirOf(p, 0), dirOf(p, p.n - 2)) * Math.PI) / 180;
      if (turned > 0.5 && p.length / turned < 3.2) tight++;
    }
    expect(tight / n).toBeLessThan(0.02);
  });

  it('samples and projects consistently', () => {
    const smp: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, ty: 0, v: 0, seg: 0 };
    const hit = { s: 0, lat: 0, seg: 0, d2: 0 };
    for (let l = 11; l < g.laneCount; l += 997) {
      if (g.laneClosed[l]) continue;
      const p = g.path(l);
      const s = p.length * 0.4;
      samplePath(p, s, 0, smp);
      expect(Math.hypot(smp.tx, smp.tz)).toBeCloseTo(1, 4);
      // A point 1.5 m to the right of the path projects back to the same place.
      projectOnPath(p, smp.x - smp.tz * 1.5, smp.z + smp.tx * 1.5, hit);
      expect(hit.lat).toBeGreaterThan(1.2);
      expect(hit.lat).toBeLessThan(1.6);
      expect(Math.abs(hit.s - s)).toBeLessThan(0.8);
    }
  });

  it('finds the lane under the downtown reference spot', () => {
    const at = g.locate(156.2, -252.3, 45.3, Math.PI / 2);
    expect(at).not.toBeNull();
    expect(g.isLane(at!.link)).toBe(true);
    const e = g.edgeOf(at!.link);
    expect(e.name).toBe('Saltillo Ave');
    expect(Math.abs(at!.lat)).toBeLessThan(2);
    // Facing east the lane found runs east.
    const p = g.path(at!.link);
    expect(p.x[p.n - 1]! - p.x[0]!).toBeGreaterThan(20);
    // Facing west at the same place gives a lane of the other carriageway.
    const back = g.locate(156.2, -252.3, 45.3, -Math.PI / 2);
    expect(back).not.toBeNull();
    const q = g.path(back!.link);
    expect(q.x[q.n - 1]! - q.x[0]!).toBeLessThan(-20);
    expect(g.locate(156.2, -252.3 + 300, 45.3)?.link).not.toBe(at!.link);
  });

  it('drops and rebuilds geometry on demand', () => {
    const before = g.stats.pathsBuilt;
    expect(before).toBeGreaterThan(10_000);
    const dropped = g.evict(156, -252, 600);
    expect(dropped).toBeGreaterThan(before * 0.5);
    expect(g.stats.pathsBuilt).toBe(before - dropped);
    const far = g.laneCount - 1;
    const again = g.path(far);
    expect(again.length).toBeGreaterThan(0);
  });
});

describe('lane graph: junction conflicts', () => {
  it('finds the crossings of the signal junction on Santos Avenue', () => {
    // Node 395: Santos Avenue x Saltillo Avenue, the nearest signal to the reference spot.
    const node = world.roads.nodes[395]!;
    expect(node.control).toBe('signal');
    const j = g.junction(395);
    expect(j.k).toBe(node.connections.length);
    let straights = 0;
    for (let i = 0; i < j.k; i++) {
      const c = j.base + i;
      for (let o = 0; o < j.k; o++) {
        const at = j.at[i * j.k + o]!;
        if (at < 0) continue;
        // Symmetric, inside the path, and the zone brackets the meeting point.
        expect(j.at[o * j.k + i]).toBeGreaterThanOrEqual(0);
        const len = g.path(g.laneCount + c).length;
        expect(at).toBeLessThanOrEqual(len + 1e-3);
        expect(j.zin[i * j.k + o]).toBeLessThanOrEqual(at + 1e-3);
        expect(j.zout[i * j.k + o]).toBeGreaterThanOrEqual(at - 1e-3);
        // Movements out of the same lane follow each other: never a conflict.
        expect(g.connFrom[c]).not.toBe(g.connFrom[j.base + o]);
      }
      if (g.connTurn[c] === TURN.straight) {
        straights++;
        // Going straight across a four-arm junction crosses the other road's traffic.
        expect(j.conflicts[i]).toBeGreaterThanOrEqual(4);
      }
    }
    expect(straights).toBeGreaterThanOrEqual(4);
  });

  it('crosses perpendicular straights in the middle of a test crossroads', () => {
    const net = new LaneGraph(crossroads('local', 'local'));
    const j = net.junction(0);
    expect(net.nodeControl[0]).toBe(3); // all-way stop
    let crossings = 0;
    for (let i = 0; i < j.k; i++) {
      for (let o = i + 1; o < j.k; o++) {
        const a = j.base + i, b = j.base + o;
        if (net.connTurn[a] !== TURN.straight || net.connTurn[b] !== TURN.straight) continue;
        if (net.connApproach[a] === net.connApproach[b]) continue;
        const pa = net.path(net.laneCount + a), pb = net.path(net.laneCount + b);
        const da = dirOf(pa, 0), db = dirOf(pb, 0);
        if (Math.abs(da[0] * db[0] + da[1] * db[1]) > 0.5) {
          // Opposite directions pass each other.
          expect(j.at[i * j.k + o]).toBe(-1);
          continue;
        }
        crossings++;
        const at = j.at[i * j.k + o]!;
        expect(at).toBeGreaterThan(0);
        // The crossing point lies on both paths.
        const s: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, ty: 0, v: 0, seg: 0 };
        samplePath(pa, at, 0, s);
        const x = s.x, z = s.z;
        samplePath(pb, j.at[o * j.k + i]!, 0, s);
        expect(Math.hypot(s.x - x, s.z - z)).toBeLessThan(0.05);
        expect(Math.hypot(x, z)).toBeLessThan(3);
      }
    }
    expect(crossings).toBe(4);
  });

  it('turns round at the end of a dead-end road', () => {
    const net = new LaneGraph(buildTestNet([{ x: 0, z: 0 }, { x: 200, z: 0 }, { x: 200, z: 120, culDeSac: true }], [
      { a: 0, b: 1, cls: 'local' },
      { a: 1, b: 2, cls: 'local' },
    ]));
    for (let l = 0; l < net.laneCount; l++) expect(net.laneClosed[l]).toBe(0);
    let uturns = 0;
    for (let c = 0; c < net.connCount; c++) {
      if (net.connTurn[c] !== TURN.uturn) continue;
      uturns++;
      const p = net.path(net.laneCount + c), A = net.path(net.connFrom[c]!), B = net.path(net.connTo[c]!);
      expect(net.isDeadEnd(net.connFrom[c]!)).toBe(true);
      expect(Math.hypot(p.x[0]! - A.x[A.n - 1]!, p.z[0]! - A.z[A.n - 1]!)).toBeLessThan(0.01);
      expect(Math.hypot(p.x[p.n - 1]! - B.x[0]!, p.z[p.n - 1]! - B.z[0]!)).toBeLessThan(0.01);
      // The loop turns the car right round and nowhere tighter than a car can.
      expect(angle(dirOf(p, 0), dirOf(p, p.n - 2))).toBeGreaterThan(150);
      for (let i = 0; i + 2 < p.n; i++) expect(angle(dirOf(p, i), dirOf(p, i + 1))).toBeLessThan(20);
      expect(p.length).toBeGreaterThan(15);
    }
    expect(uturns).toBe(2);
  });
});

describe('routes and wandering', () => {
  it('plans a drivable route across downtown', () => {
    const planner = new RoutePlanner(g);
    const from = g.locate(156.2, -252.3, 45.3, Math.PI / 2)!.link;
    const to = g.locate(-700, 420, undefined, undefined, 30);
    expect(to).not.toBeNull();
    const t0 = performance.now();
    const route = planner.plan(from, to!.link);
    const ms = performance.now() - t0;
    expect(route).not.toBeNull();
    const r = route!;
    expect(r[0]).toBe(from);
    expect(r[r.length - 1]).toBe(to!.link);
    let length = 0;
    for (let i = 0; i + 1 < r.length; i++) {
      const a = r[i]!, b = r[i + 1]!;
      if (g.isLane(a) && g.isLane(b)) {
        // Two lanes in a row: a lane change within one carriageway.
        expect(g.laneLeft[a] === b || g.laneRight[a] === b).toBe(true);
      } else if (g.isLane(a)) {
        expect(g.connFrom[g.conn(b)]).toBe(a);
        expect(g.usable(g.conn(b))).toBe(true);
        length += g.laneLength[a]!;
      } else {
        expect(g.connTo[g.conn(a)]).toBe(b);
        expect(g.laneClosed[b]).toBe(0);
      }
    }
    // About 1.1 km as the crow flies: the route is not a tour of the island.
    expect(length).toBeGreaterThan(900);
    expect(length).toBeLessThan(2600);
    console.log(`route: ${r.length} links, ${length.toFixed(0)} m, ${planner.expanded} lanes expanded in ${ms.toFixed(1)} ms`);
  });

  it('keeps wandering cars on the bigger roads and out of dead ends', () => {
    // Follow one wandering car for 4000 junctions from the reference spot.
    let lane = g.locate(156.2, -252.3, 45.3, Math.PI / 2)!.link;
    let seed = 12345;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
    const metres: Record<string, number> = {};
    let total = 0, deadEnds = 0, uturns = 0;
    for (let i = 0; i < 4000; i++) {
      const e = g.edgeOf(lane);
      metres[e.cls] = (metres[e.cls] ?? 0) + g.laneLength[lane]!;
      total += g.laneLength[lane]!;
      const c = pickWander(g, lane, true, rand());
      expect(c).toBeGreaterThanOrEqual(0);
      expect(wanderWeight(g, c)).toBeGreaterThan(0);
      if (g.connTurn[c] === TURN.uturn) uturns++;
      lane = g.connTo[c]!;
      if (g.isDeadEnd(lane)) deadEnds++;
    }
    const share = (cls: string) => (metres[cls] ?? 0) / total;
    const big = share('arterial') + share('collector') + share('highway') + share('freeway') + share('ramp');
    console.log(`wander: ${(total / 1000).toFixed(0)} km; arterial ${(share('arterial') * 100).toFixed(0)} %, collector ${(share('collector') * 100).toFixed(0)} %, local ${(share('local') * 100).toFixed(0)} %, freeway+ramp ${((share('freeway') + share('ramp')) * 100).toFixed(0)} %, highway ${(share('highway') * 100).toFixed(0)} %, service ${(share('service') * 100).toFixed(1)} %; dead ends entered ${deadEnds}, U-turns ${uturns}`);
    expect(big).toBeGreaterThan(0.6);
    expect(share('service')).toBeLessThan(0.03);
    expect(deadEnds / 4000).toBeLessThan(0.02);
  });
});
