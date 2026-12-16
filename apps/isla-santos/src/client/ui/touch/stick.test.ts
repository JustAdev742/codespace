import { describe, expect, it } from 'vitest';
import { baseFor, runs, shapeStick, steerCurve, STICK } from './stick';

describe('on-screen stick', () => {
  const R = 56;

  it('does nothing inside the dead zone and starts from zero at its edge', () => {
    const rest = shapeStick(3, -4, R);
    expect([rest.x, rest.y, rest.mag]).toEqual([0, 0, 0]);
    // The knob still follows the thumb, so the stick never looks stuck.
    expect([rest.knobX, rest.knobY]).toEqual([3, -4]);
    const edge = shapeStick(0, -(STICK.dead * R + 0.01), R);
    expect(edge.mag).toBeGreaterThan(0);
    expect(edge.mag).toBeLessThan(0.001);
  });

  it('reads up the screen as forward and right as right', () => {
    const up = shapeStick(0, -R, R);
    expect(up.x).toBeCloseTo(0, 9);
    expect(up.y).toBeCloseTo(1, 9);
    const right = shapeStick(R, 0, R);
    expect(right.x).toBeCloseTo(1, 9);
    expect(right.y).toBeCloseTo(0, 9);
    const downLeft = shapeStick(-R, R, R);
    expect(downLeft.x).toBeLessThan(0);
    expect(downLeft.y).toBeLessThan(0);
    expect(Math.hypot(downLeft.x, downLeft.y)).toBeCloseTo(1, 9);
  });

  it('grows evenly from the dead zone to the rim', () => {
    let last = -1;
    for (let px = 0; px <= R; px += 2) {
      const o = shapeStick(px, 0, R);
      expect(o.mag).toBeGreaterThanOrEqual(last);
      expect(o.mag).toBeLessThanOrEqual(1);
      last = o.mag;
    }
    const half = shapeStick(R * (STICK.dead + (1 - STICK.dead) / 2), 0, R);
    expect(half.mag).toBeCloseTo(0.5, 6);
  });

  it('holds the output and the knob at the rim when the thumb goes past it, and still reports the reach', () => {
    const far = shapeStick(0, -R * 2.5, R);
    expect(far.y).toBeCloseTo(1, 9);
    expect(far.mag).toBe(1);
    expect(Math.hypot(far.knobX, far.knobY)).toBeCloseTo(R, 6);
    expect(far.reach).toBeCloseTo(2.5, 9);
  });

  it('writes into the object it is given, without allocating', () => {
    const out = { x: 9, y: 9, mag: 9, knobX: 9, knobY: 9, reach: 9 };
    expect(shapeStick(0, 0, R, out)).toBe(out);
    expect(out).toEqual({ x: 0, y: 0, mag: 0, knobX: 0, knobY: 0, reach: 0 });
  });

  it('starts a run past the ring and keeps it until the thumb is well back inside', () => {
    expect(runs(STICK.runAt - 0.01, false)).toBe(false);
    expect(runs(STICK.runAt, false)).toBe(true);
    // Between the two limits the answer is whatever it was: no flicker at the ring.
    const between = (STICK.runAt + STICK.runBelow) / 2;
    expect(runs(between, true)).toBe(true);
    expect(runs(between, false)).toBe(false);
    expect(runs(STICK.runBelow - 0.01, true)).toBe(false);
  });

  it('steers finely near the middle and fully at the rim, the same both ways', () => {
    expect(steerCurve(0)).toBe(0);
    expect(steerCurve(1)).toBe(1);
    expect(steerCurve(-1)).toBe(-1);
    expect(steerCurve(1.7)).toBe(1);
    expect(steerCurve(0.5)).toBeLessThan(0.5);
    expect(steerCurve(0.5)).toBeGreaterThan(0.25);
    expect(steerCurve(-0.3)).toBeCloseTo(-steerCurve(0.3), 12);
    let last = 0;
    for (let x = 0.05; x <= 1; x += 0.05) {
      expect(steerCurve(x)).toBeGreaterThan(last);
      last = steerCurve(x);
    }
  });

  it('keeps the whole ring on the screen wherever the thumb lands', () => {
    expect(baseFor(300, 200, R, 844, 390)).toEqual([300, 200]);
    expect(baseFor(4, 386, R, 844, 390)).toEqual([R + 8, 390 - R - 8]);
    expect(baseFor(840, 2, R, 844, 390)).toEqual([844 - R - 8, R + 8]);
  });
});
