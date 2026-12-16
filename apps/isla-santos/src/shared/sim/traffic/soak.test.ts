/**
 * Soak on the real island (seed 1): 200 cars around Downtown for 20 simulated minutes.
 *
 * What it proves: no two cars ever overlap; every car stays on its path; traffic keeps flowing
 * (the average speed does not decay into gridlock); nothing is left standing for ever (a car the
 * simulation cannot unblock is flagged and removed, and that has to stay a rare event).
 *
 * About 15 s under the test runner on this container (4 s of it generating the world).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Rng } from '../../math/rng';
import { islaSantosGeo, islaSantosSpec } from '../../world/mapData';
import { generateWorld, type WorldData } from '../../world/gen/world';
import { LaneGraph, projectOnPath } from '../nav/laneGraph';
import { BLOCK_NAMES, carsOverlap, type Agent } from './agent';
import { TrafficSim } from './sim';

const DT = 1 / 30;
const CARS = 200;
const MINUTES = 20;
/** Downtown reference spot (Saltillo Avenue). */
const CX = 156, CZ = -252, RADIUS = 700;

let world: WorldData;

beforeAll(() => {
  world = generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
}, 120_000);

describe('traffic soak on the island', () => {
  it(`runs ${CARS} cars for ${MINUTES} minutes without overlap, gridlock or lost cars`, () => {
    const g = new LaneGraph(world.roads);
    const sim = new TrafficSim(g);
    sim.removeStuck = true;
    const removed: string[] = [];
    sim.onRemove = (a) => removed.push(`t=${sim.time.toFixed(0)} car ${a.id} on link ${a.link} blocked by ${BLOCK_NAMES[a.block]} at ${a.px.toFixed(0)},${a.pz.toFixed(0)}`);
    // Start on lanes around Downtown; from there the cars wander where they like.
    const rng = new Rng(12345);
    const lanes: number[] = [];
    for (let l = 0; l < g.laneCount; l++) {
      if (g.laneClosed[l] || g.edgeOf(l).cls === 'service' || g.laneLength[l]! <= 20) continue;
      const n = world.roads.nodes[g.laneStart[l]!]!;
      if (Math.hypot(n.x - CX, n.z - CZ) < RADIUS) lanes.push(l);
    }
    for (let tries = 0; sim.count < CARS && tries < CARS * 50; tries++) {
      const l = lanes[Math.floor(rng.next() * lanes.length)]!;
      sim.spawn(l, rng.next() * g.path(l).length, { seed: rng.nextU32() });
    }
    expect(sim.count).toBe(CARS);

    const steps = Math.round((MINUTES * 60) / DT);
    const minuteSpeed = new Float64Array(MINUTES), minuteSamples = new Float64Array(MINUTES);
    const travelled = new Map<number, number>();
    const hit = { s: 0, lat: 0, seg: 0, d2: 0 };
    let overlapping = 0, offPath = 0, notFinite = 0, worstOff = 0, longestWait = 0, simMs = 0;
    const live: Agent[] = [];
    for (let s = 0; s < steps; s++) {
      const t = s * DT;
      const t0 = performance.now();
      sim.step(DT, t);
      simMs += performance.now() - t0;
      if (s % 6 !== 0) continue;
      live.length = 0;
      for (const a of sim.agents) if (a.alive) live.push(a);
      const minute = Math.min(MINUTES - 1, Math.floor(t / 60));
      for (const a of live) {
        minuteSpeed[minute]! += a.v;
        minuteSamples[minute]!++;
        travelled.set(a.id, (travelled.get(a.id) ?? 0) + a.v * DT * 6);
        longestWait = Math.max(longestWait, a.waitT);
        if (!Number.isFinite(a.px + a.py + a.pz + a.heading + a.v + a.s)) {
          notFinite++;
          continue;
        }
        // On its path: the front axle is where the link's centre line and the driver's sideways
        // offset say, and that offset never leaves the carriageway.
        const p = g.path(a.link);
        projectOnPath(p, a.x, a.z, hit);
        const off = Math.sqrt(hit.d2);
        worstOff = Math.max(worstOff, off);
        if (off > 4.2 || a.s < -0.01 || a.s > p.length + 0.01) offPath++;
      }
      for (let i = 0; i < live.length; i++) {
        for (let j = i + 1; j < live.length; j++) if (carsOverlap(live[i]!, live[j]!)) overlapping++;
      }
    }
    for (let m = 0; m < MINUTES; m++) minuteSpeed[m]! /= Math.max(1, minuteSamples[m]!);
    const mean = (from: number, to: number) => minuteSpeed.slice(from, to).reduce((x, y) => x + y, 0) / (to - from);
    const early = mean(2, 7), late = mean(MINUTES - 5, MINUTES);
    let idle = 0;
    for (const a of sim.agents) if (a.alive && (travelled.get(a.id) ?? 0) < 1500) idle++;
    console.log(
      `soak: ${CARS} cars, ${MINUTES} min: ${(simMs / steps).toFixed(3)} ms per step (${((simMs / steps / CARS) * 1000).toFixed(2)} us per car), ` +
        `mean speed minutes 2-7 ${early.toFixed(2)} m/s, last 5 ${late.toFixed(2)} m/s, worst offset from path ${worstOff.toFixed(2)} m, ` +
        `longest wait ${longestWait.toFixed(0)} s, removed as stuck ${sim.stats.removedStuck}, lane changes ${sim.stats.laneChanges}, pushes ${sim.stats.pushes}, forced ${sim.stats.forced}; ` +
        `${g.stats.pathsBuilt} paths (${(g.stats.pathBytes / 1e6).toFixed(1)} MB), ${g.stats.junctionsBuilt} junctions built`,
    );
    if (removed.length) console.log(removed.join('\n'));
    expect(notFinite).toBe(0);
    expect(overlapping).toBe(0);
    expect(offPath).toBe(0);
    // Flow: a city average of about 7.5 m/s (27 km/h) with signals; it must hold up.
    expect(early).toBeGreaterThan(5);
    expect(late).toBeGreaterThan(5);
    expect(late).toBeGreaterThan(early * 0.8);
    // Every car that got stuck was resolved (flagged and taken out), and that stays rare:
    // at most one in a hundred cars over the twenty minutes.
    expect(sim.stats.removedStuck).toBeLessThanOrEqual(2);
    expect(sim.count).toBe(CARS - sim.stats.removedStuck);
    for (const a of sim.agents) if (a.alive) expect(a.stuck).toBe(false);
    // The cut-off for flagging is 160 s of standing; nobody is left beyond it.
    expect(longestWait).toBeLessThan(165);
    // Everybody actually drove (1.5 km in 20 minutes is a crawl).
    expect(idle).toBe(0);
  }, 240_000);
});
