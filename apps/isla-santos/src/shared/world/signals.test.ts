import { describe, expect, it } from 'vitest';
import { generateWorld } from './gen/world';
import { islaSantosGeo, islaSantosSpec } from './mapData';
import { ALL_RED_S, AMBER_S, greenRemaining, secondsToGreen, signalAspect, signalPlan, walkAspect } from './signals';

const world = generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
const { nodes, edges } = world.roads;
const signalled = nodes.filter((n) => n.control === 'signal');

describe('traffic signal timing', () => {
  it('gives every signalled junction a plan and no other junction one', () => {
    expect(signalled.length).toBeGreaterThan(20);
    for (const n of nodes) {
      const plan = signalPlan(edges, n);
      if (n.control === 'signal') {
        expect(plan).not.toBeNull();
        expect(plan!.approaches.length).toBe(n.approaches.length);
        expect(plan!.cycle).toBeGreaterThan(20);
        expect(plan!.cycle).toBeLessThan(120);
      } else expect(plan).toBeNull();
    }
  });

  it('never shows green to two phases at once, and every approach gets its turn', () => {
    for (const n of signalled) {
      const plan = signalPlan(edges, n)!;
      const sawGreen = new Set<number>();
      for (let t = 0; t < plan.cycle; t += 0.25) {
        const green = new Set<number>();
        n.approaches.forEach((_, i) => {
          if (signalAspect(plan, i, t) !== 'red') green.add(n.phases.findIndex((p) => p.includes(i)));
          if (signalAspect(plan, i, t) === 'green') sawGreen.add(i);
        });
        expect(green.size).toBeLessThanOrEqual(1);
      }
      expect(sawGreen.size).toBe(n.approaches.length);
    }
  });

  it('runs green, then amber, then red, and repeats every cycle', () => {
    const n = signalled[0]!;
    const plan = signalPlan(edges, n)!;
    const a = plan.approaches[0]!;
    const start = a.greenStart - plan.offset;
    expect(signalAspect(plan, 0, start + 0.01)).toBe('green');
    expect(signalAspect(plan, 0, start + a.greenLen - 0.01)).toBe('green');
    expect(signalAspect(plan, 0, start + a.greenLen + 0.01)).toBe('amber');
    expect(signalAspect(plan, 0, start + a.greenLen + AMBER_S + 0.01)).toBe('red');
    expect(signalAspect(plan, 0, start + plan.cycle + 0.01)).toBe('green');
    expect(signalAspect(plan, 0, start - 3 * plan.cycle + 0.01)).toBe('green');
    expect(greenRemaining(plan, 0, start + 1)).toBeCloseTo(a.greenLen - 1, 6);
    expect(secondsToGreen(plan, 0, start + 1)).toBe(0);
    expect(secondsToGreen(plan, 0, start + a.greenLen + 1)).toBeCloseTo(plan.cycle - a.greenLen - 1, 6);
  });

  it('lets people cross only while the traffic on that road is held, with time to clear', () => {
    for (const n of signalled.slice(0, 40)) {
      const plan = signalPlan(edges, n)!;
      for (let t = 0; t < plan.cycle; t += 0.5) {
        n.approaches.forEach((_, i) => {
          const walk = walkAspect(plan, i, t);
          if (signalAspect(plan, i, t) !== 'red') expect(walk).toBe('stop');
          if (walk === 'walk') expect(secondsToGreen(plan, i, t)).toBeGreaterThan(ALL_RED_S);
        });
      }
    }
  });

  it('does not switch every junction at the same moment', () => {
    const offsets = new Set(signalled.slice(0, 30).map((n) => Math.round(signalPlan(edges, n)!.offset)));
    expect(offsets.size).toBeGreaterThan(8);
  });
});
