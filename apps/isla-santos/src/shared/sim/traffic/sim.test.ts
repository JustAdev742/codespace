/**
 * Driver behaviour on small hand-made junctions (the generator's own lane and control rules, see
 * nav/testNet.ts): car following, stopping at a stop line, signals, an all-way stop.
 *
 * Everything is deterministic: the simulation has no clock of its own and every driver's random
 * numbers come from its seed.
 */
import { describe, expect, it } from 'vitest';
import { signalAspect, signalPlan } from '../../world/signals';
import { CONTROL, LaneGraph, TURN } from '../nav/laneGraph';
import { buildTestNet, crossroads } from '../nav/testNet';
import { BLOCK, MODE, carsOverlap, type Agent } from './agent';
import { TrafficSim } from './sim';

const DT = 1 / 30;

/** Spread `count` cars over the lanes of a network, deterministically. */
function populate(sim: TrafficSim, count: number, seed: number): void {
  const g = sim.graph;
  let state = seed;
  const rand = () => ((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
  for (let tries = 0; sim.count < count && tries < count * 60; tries++) {
    const lane = Math.floor(rand() * g.laneCount);
    if (g.laneClosed[lane]) continue;
    sim.spawn(lane, rand() * g.path(lane).length, { seed: (rand() * 0xffffffff) | 0 });
  }
  expect(sim.count).toBe(count);
}

/** Count overlapping pairs among the live cars. */
function overlaps(sim: TrafficSim): number {
  let n = 0;
  const cars = sim.agents;
  for (let i = 0; i < cars.length; i++) {
    if (!cars[i]!.alive) continue;
    for (let j = i + 1; j < cars.length; j++) if (cars[j]!.alive && carsOverlap(cars[i]!, cars[j]!)) n++;
  }
  return n;
}

/**
 * Pairs of cars inside the junction at `node`, on movements that cross (not merge), each within
 * the stretch where it is in the other's way: the junction manager must never allow one.
 */
function conflictsInside(sim: TrafficSim, node: number): number {
  const g = sim.graph, L = g.laneCount;
  const j = g.junction(node);
  let n = 0;
  const cars = sim.agents;
  for (let a = 0; a < cars.length; a++) {
    const A = cars[a]!;
    if (!A.alive || A.link < L || g.connNode[A.link - L] !== node) continue;
    for (let b = a + 1; b < cars.length; b++) {
      const B = cars[b]!;
      if (!B.alive || B.link < L || g.connNode[B.link - L] !== node) continue;
      const ia = A.link - L - j.base, ib = B.link - L - j.base;
      if (ia === ib || j.at[ia * j.k + ib]! < 0) continue;
      if (g.connTo[A.link - L] === g.connTo[B.link - L]) continue; // a merge: one follows the other
      const inA = A.s + A.front > j.zin[ia * j.k + ib]! + 0.3 && A.s - A.wheelbase - A.rear < j.zout[ia * j.k + ib]! - 0.3;
      const inB = B.s + B.front > j.zin[ib * j.k + ia]! + 0.3 && B.s - B.wheelbase - B.rear < j.zout[ib * j.k + ia]! - 0.3;
      if (inA && inB) n++;
    }
  }
  return n;
}

/**
 * Distance from a car's nose to where it has to wait at the end of its lane: the painted stop bar
 * behind the pedestrian crossing, or further back where junction arms overlap (LaneGraph.junction
 * `back`). Negative once the nose is past it.
 */
function toHoldLine(g: LaneGraph, a: Agent): number {
  const lane = a.link;
  const back = g.outStart[lane + 1]! > g.outStart[lane]! ? (() => {
    const c = g.outConn[g.outStart[lane]!]!;
    const j = g.junction(g.connNode[c]!);
    return j.back[c - j.base]!;
  })() : 0;
  return g.path(lane).length - back - a.s - a.front;
}

describe('car following', () => {
  it('keeps a platoon apart behind a slow leader and when it stops dead', () => {
    // One long road with a turning circle at each end.
    const g = new LaneGraph(buildTestNet([{ x: 0, z: 0, culDeSac: true }, { x: 900, z: 0, culDeSac: true }], [{ a: 0, b: 1, cls: 'collector' }]));
    const sim = new TrafficSim(g);
    const lane = 0;
    const cars: Agent[] = [];
    for (let i = 0; i < 8; i++) {
      const a = sim.spawn(lane, 20 + i * 24, { seed: 1000 + i, speed: 6 });
      expect(a).not.toBeNull();
      cars.push(a!);
    }
    cars.sort((p, q) => q.s - p.s);
    const leader = cars[0]!;
    leader.speedFactor = 0.45; // dawdles at about 6 m/s on a 50 km/h road
    let minGap = Infinity, minHeadway = Infinity, harshest = 0;
    const gaps = () => {
      for (let i = 1; i < cars.length; i++) {
        const front = cars[i - 1]!, back = cars[i]!;
        // (A car pulling round another is beside it, not behind it.)
        if (front.link !== lane || back.link !== lane || Math.abs(front.lat - back.lat) > 0.6) continue;
        const gap = front.s - front.wheelbase - front.rear - back.s - back.front;
        minGap = Math.min(minGap, gap);
        if (back.v > 3) minHeadway = Math.min(minHeadway, gap / back.v);
        harshest = Math.min(harshest, back.a);
      }
    };
    let t = 0;
    for (; t < 45; t += DT) {
      sim.step(DT, t);
      gaps();
      expect(overlaps(sim)).toBe(0);
    }
    // Settled behind the leader: everyone at its speed, at a sensible distance.
    expect(leader.v).toBeGreaterThan(4);
    expect(leader.v).toBeLessThan(7.5);
    for (const c of cars) expect(Math.abs(c.v - leader.v)).toBeLessThan(0.6);
    expect(minGap).toBeGreaterThan(1);
    expect(minHeadway).toBeGreaterThan(0.7);
    expect(harshest).toBeGreaterThan(-3);
    // The leader stops dead (as a car the player has shot would): nobody runs into anybody.
    leader.mode = MODE.halt;
    harshest = 0;
    minGap = Infinity;
    for (const end = t + 5; t < end; t += DT) {
      sim.step(DT, t);
      gaps();
      expect(overlaps(sim)).toBe(0);
    }
    expect(leader.v).toBe(0);
    expect(minGap).toBeGreaterThan(0.5);
    // A comfortable stop behind a car that brakes at twice a driver's comfortable rate.
    expect(harshest).toBeGreaterThan(-6);
    expect(cars[1]!.v).toBeLessThan(0.1);
    expect(cars[1]!.block).toBe(BLOCK.leader);
    // ... and after a while the ones behind pull round it and drive on.
    for (const end = t + 60; t < end; t += DT) {
      sim.step(DT, t);
      expect(overlaps(sim)).toBe(0);
    }
    expect(sim.stats.passes).toBeGreaterThan(0);
    const past = cars.filter((c) => c !== leader && (c.link !== lane || c.s > leader.s + 10)).length;
    expect(past).toBeGreaterThanOrEqual(3);
  });

  it('stops a platoon at a stop line, one full stop each, then takes its turn', () => {
    // A local road crossing a collector: stop signs on the local road.
    const roads = crossroads('collector', 'local', 200);
    const g = new LaneGraph(roads);
    expect(g.nodeControl[0]).toBe(CONTROL.stop);
    const sim = new TrafficSim(g);
    // The lane of the north arm that runs into the junction.
    let lane = -1;
    for (let l = 0; l < g.laneCount; l++) if (g.laneEnd[l] === 0 && g.edgeOf(l).cls === 'local' && g.path(l).z[0]! < -50) lane = l;
    expect(lane).toBeGreaterThanOrEqual(0);
    const cars: Agent[] = [];
    for (let i = 0; i < 6; i++) cars.push(sim.spawn(lane, 12 + i * 22, { seed: 77 + i })!);
    // Cross traffic on the collector so the platoon has gaps to wait for.
    for (let l = 0; l < g.laneCount; l++) {
      if (g.edgeOf(l).cls !== 'collector') continue;
      for (let i = 0; i < 2; i++) sim.spawn(l, 30 + i * 70, { seed: 500 + l * 7 + i });
    }
    const stopped = new Set<Agent>(), entered = new Set<Agent>();
    let harshest = 0;
    for (let t = 0; t < 150; t += DT) {
      sim.step(DT, t);
      expect(overlaps(sim)).toBe(0);
      expect(conflictsInside(sim, 0)).toBe(0);
      for (const c of cars) {
        if (entered.has(c)) continue;
        if (c.link !== lane) {
          // Over the line: only after standing still at it.
          expect(stopped.has(c), `car ${c.id} ran the stop sign`).toBe(true);
          entered.add(c);
          continue;
        }
        harshest = Math.min(harshest, c.a);
        const toLine = toHoldLine(g, c);
        // At the head of the queue and standing: nose behind the line, and close to it.
        if (c.v < 0.25 && toLine < 3.5) {
          expect(toLine).toBeGreaterThan(-0.05);
          stopped.add(c);
        }
      }
    }
    expect(entered.size).toBe(6);
    // Braking to the line is planned, not an emergency.
    expect(harshest).toBeGreaterThan(-3.2);
  });
});

describe('the driver pool', () => {
  it('takes a driver off the road and puts it on again between steps without tangling the lists', () => {
    // The client does this all the time: a car is taken away (the player's car is placed on it,
    // or it went out of range) and the pooled driver is spawned again before the next step,
    // sometimes on the same lane. A stale list head pointing at it made the walk endless.
    const g = new LaneGraph(buildTestNet([{ x: 0, z: 0, culDeSac: true }, { x: 600, z: 0, culDeSac: true }], [{ a: 0, b: 1, cls: 'collector' }]));
    const sim = new TrafficSim(g);
    const lone = sim.spawn(0, 120, { seed: 7, speed: 8 })!;
    const other = sim.spawn(1, 200, { seed: 8, speed: 8 })!;
    expect(lone).not.toBeNull();
    expect(other).not.toBeNull();
    for (let i = 0; i < 10; i++) sim.step(DT, i * DT);
    expect(sim.checkIndex()).toBeNull();
    // Off, and straight back on the same lane a little further along (the same pooled driver).
    sim.remove(lone);
    const again = sim.spawn(0, 150, { seed: 9, speed: 8 });
    expect(again).toBe(lone);
    expect(sim.checkIndex()).toBeNull();
    // And on a lane of its own: removed from one, spawned on another.
    sim.remove(other);
    const moved = sim.spawn(0, 40, { seed: 10, speed: 8 });
    expect(moved).toBe(other);
    expect(sim.checkIndex()).toBeNull();
    for (let i = 10; i < 400; i++) {
      sim.step(DT, i * DT);
      if (i % 50 === 0) expect(sim.checkIndex()).toBeNull();
    }
    expect(overlaps(sim)).toBe(0);
    expect(moved.v).toBeGreaterThan(0);
  });
});

describe('a signal junction', () => {
  it('stops on red, goes on green and never has crossing movements inside together', () => {
    const roads = crossroads('arterial', 'collector', 220);
    const g = new LaneGraph(roads);
    expect(g.nodeControl[0]).toBe(CONTROL.signal);
    const plan = signalPlan(roads.edges, roads.nodes[0]!)!;
    expect(plan).not.toBeNull();
    const sim = new TrafficSim(g);
    populate(sim, 30, 4242);
    const L = g.laneCount;
    const wasOn = new Map<Agent, number>();
    const entries = { green: 0, amber: 0, red: 0 };
    const byApproach = new Map<number, number>();
    let waitedAtRed = 0, longestWait = 0;
    for (let t = 0; t < 420; t += DT) {
      for (const a of sim.agents) if (a.alive) wasOn.set(a, a.link);
      sim.step(DT, t);
      expect(overlaps(sim)).toBe(0);
      expect(conflictsInside(sim, 0)).toBe(0);
      for (const a of sim.agents) {
        if (!a.alive) continue;
        longestWait = Math.max(longestWait, a.waitT);
        const before = wasOn.get(a)!;
        if (a.link >= L && before < L && g.connNode[a.link - L] === 0) {
          // Its front axle has just crossed the stop line: what did the signal show?
          const ap = g.connApproach[a.link - L]!;
          entries[signalAspect(plan, ap, t)]++;
          byApproach.set(ap, (byApproach.get(ap) ?? 0) + 1);
        }
        // Standing at a red: the nose is behind the line.
        if (a.link < L && g.laneEnd[a.link] === 0 && a.block === BLOCK.signal && a.v < 0.1) {
          waitedAtRed++;
          expect(toHoldLine(g, a)).toBeGreaterThan(-0.05);
        }
      }
    }
    console.log(`signal junction, 30 cars, 7 min: entries on green ${entries.green}, amber ${entries.amber}, red ${entries.red}; longest wait ${longestWait.toFixed(0)} s`);
    expect(entries.red).toBe(0);
    expect(entries.green).toBeGreaterThan(100);
    // Amber is for those too close to stop: a small share.
    expect(entries.amber).toBeLessThan(entries.green * 0.2);
    expect(byApproach.size).toBe(4);
    expect(waitedAtRed).toBeGreaterThan(100);
    // Nobody waits much longer than a cycle, nobody had to push through.
    expect(longestWait).toBeLessThan(plan.cycle + 30);
    expect(sim.stats.forced).toBe(0);
    expect(sim.agents.filter((a) => a.alive && a.stuck).length).toBe(0);
  });

  it('lets an unprotected left turn wait in the middle for a gap', () => {
    const roads = crossroads('arterial', 'collector', 220);
    const g = new LaneGraph(roads);
    const sim = new TrafficSim(g);
    populate(sim, 30, 99);
    const L = g.laneCount;
    let leftsWaitingInside = 0, lefts = 0;
    const counted = new Set<Agent>();
    for (let t = 0; t < 420; t += DT) {
      sim.step(DT, t);
      for (const a of sim.agents) {
        if (!a.alive || a.link < L || g.connTurn[a.link - L] !== TURN.left) continue;
        if (!counted.has(a)) {
          counted.add(a);
          lefts++;
        }
        if (a.v < 0.2 && a.block === BLOCK.cross) leftsWaitingInside++;
      }
      if (counted.size > 400) counted.clear();
    }
    expect(lefts).toBeGreaterThan(5);
    expect(leftsWaitingInside).toBeGreaterThan(0);
  });
});

describe('an all-way stop', () => {
  it('takes turns in order of arrival and never locks up', () => {
    const roads = crossroads('local', 'local', 150);
    const g = new LaneGraph(roads);
    expect(g.nodeControl[0]).toBe(CONTROL.allway_stop);
    const sim = new TrafficSim(g);
    populate(sim, 14, 2024);
    const L = g.laneCount;
    const j = g.junction(0);
    const wasOn = new Map<Agent, number>();
    const stoppedAt = new Map<Agent, number>();
    let crossings = 0, longestWait = 0, outOfTurn = 0;
    for (let t = 0; t < 480; t += DT) {
      for (const a of sim.agents) if (a.alive) wasOn.set(a, a.link);
      // Who is standing at a line, and since when.
      for (const a of sim.agents) {
        if (!a.alive || a.link >= L || g.laneEnd[a.link] !== 0) continue;
        const toLine = toHoldLine(g, a);
        if (a.v < 0.25 && toLine < 3.5 && !stoppedAt.has(a)) stoppedAt.set(a, t);
      }
      sim.step(DT, t);
      expect(overlaps(sim)).toBe(0);
      expect(conflictsInside(sim, 0)).toBe(0);
      for (const a of sim.agents) {
        if (!a.alive) continue;
        longestWait = Math.max(longestWait, a.waitT);
        const before = wasOn.get(a)!;
        if (!(a.link >= L && before < L && g.connNode[a.link - L] === 0)) continue;
        crossings++;
        // A full stop first.
        expect(stoppedAt.has(a), `car ${a.id} did not stop`).toBe(true);
        const mine = stoppedAt.get(a)!;
        stoppedAt.delete(a);
        // First come, first served: nobody whose path crosses mine has been standing at
        // their line for clearly longer.
        const ia = a.link - L - j.base;
        for (const [other, since] of stoppedAt) {
          if (other.next < 0 || since > mine - 1.5) continue;
          if (j.at[ia * j.k + (other.next - j.base)]! >= 0) outOfTurn++;
        }
      }
    }
    console.log(`all-way stop, 14 cars, 8 min: ${crossings} crossings, longest wait ${longestWait.toFixed(1)} s, out of turn ${outOfTurn}`);
    expect(crossings).toBeGreaterThan(120);
    expect(longestWait).toBeLessThan(30);
    expect(outOfTurn).toBeLessThanOrEqual(crossings * 0.02);
    expect(sim.stats.forced).toBe(0);
    expect(sim.stats.removedStuck).toBe(0);
    expect(sim.agents.filter((a) => a.alive && a.stuck).length).toBe(0);
  });
});
