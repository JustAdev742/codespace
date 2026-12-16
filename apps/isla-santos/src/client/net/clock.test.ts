import { describe, expect, it } from 'vitest';
import { ClockSync, SnapshotTimeline } from './clock';
import { backoffMs, MAX_ATTEMPTS } from './connection';
import { linkQuality } from './ui/Widgets';

describe('ClockSync', () => {
  it('estimates the server clock offset from symmetric round trips', () => {
    const c = new ClockSync();
    const offset = 5_000;
    for (let i = 0; i < 6; i++) {
      const sent = 1_000 + i * 2_000;
      const rtt = 80;
      c.pong(sent, sent + rtt / 2 + offset, sent + rtt);
    }
    expect(c.offsetMs).toBeCloseTo(offset, 6);
    expect(c.rttMs).toBeCloseTo(80, 6);
    expect(c.jitterMs).toBeCloseTo(0, 6);
    expect(c.serverNow(10_000)).toBeCloseTo(15_000, 6);
  });

  it('takes the offset from the lowest-RTT sample and tracks jitter', () => {
    const c = new ClockSync();
    const offset = -1_234;
    // queued replies: the return leg is slow, which biases their offset estimate
    const samples = [
      { rtt: 300, up: 40 },
      { rtt: 60, up: 30 }, // the clean one
      { rtt: 220, up: 40 },
      { rtt: 180, up: 40 },
    ];
    let t = 0;
    for (const s of samples) {
      t += 1_000;
      c.pong(t, t + s.up + offset, t + s.rtt);
    }
    expect(c.offsetMs).toBeCloseTo(offset, 6);
    expect(c.minRttMs).toBe(60);
    expect(c.jitterMs).toBeGreaterThan(30);
    c.reset();
    expect(c.samples).toBe(0);
    expect(c.offsetMs).toBe(0);
  });
});

describe('SnapshotTimeline', () => {
  const TICK = 1000 / 30;

  it('draws remote entities about delayMs behind the newest snapshot', () => {
    const tl = new SnapshotTimeline(TICK, 100);
    const latency = 45;
    const clockDiff = 9_000; // local clock ahead of the tick timeline
    for (let tick = 100; tick < 200; tick += 1.5) {
      const now = tick * TICK + latency + clockDiff;
      tl.observe(Math.round(tick), now);
    }
    const tick = 199;
    const now = tick * TICK + latency + clockDiff;
    // render time = newest tick time - delay (within rounding of the half ticks above)
    expect(tl.renderTime(now)).toBeGreaterThan(tl.tickTime(tick) - 100 - TICK);
    expect(tl.renderTime(now)).toBeLessThan(tl.tickTime(tick) - 100 + TICK);
  });

  it('absorbs jitter: render time advances smoothly at 60 fps while arrivals jitter', () => {
    const tl = new SnapshotTimeline(TICK, 100);
    const base = 50;
    // deterministic jitter of 0..40 ms; WebSocket delivery is in order, so an arrival is never
    // before the previous one
    const jitter = [0, 25, 10, 40, 5, 30, 15, 35, 0, 20];
    const arrivals: Array<{ tick: number; at: number }> = [];
    let last = 0;
    for (let tick = 0; tick < 300; tick++) {
      last = Math.max(last, tick * TICK + base + jitter[tick % jitter.length]!);
      arrivals.push({ tick, at: last });
    }
    let next = 0;
    let prev = -Infinity;
    let maxStep = 0;
    let minStep = Infinity;
    const frame = 1000 / 60;
    for (let now = 0; now < 300 * TICK; now += frame) {
      while (next < arrivals.length && arrivals[next]!.at <= now) tl.observe(arrivals[next]!.tick, arrivals[next++]!.at);
      if (!tl.ready || next < 30) continue;
      const r = tl.renderTime(now);
      if (prev > -Infinity) {
        maxStep = Math.max(maxStep, r - prev);
        minStep = Math.min(minStep, r - prev);
      }
      prev = r;
    }
    expect(tl.spreadMs).toBeGreaterThan(5);
    // never backwards, never a visible jump: each frame advances close to the frame time
    expect(minStep).toBeGreaterThan(frame * 0.8);
    expect(maxStep).toBeLessThan(frame * 1.25);
  });

  it('resynchronises after a large jump (server restart, long stall)', () => {
    const tl = new SnapshotTimeline(TICK, 100);
    tl.observe(10, 10 * TICK + 50);
    tl.observe(11, 11 * TICK + 50);
    const now = 5 * TICK + 50; // a new server process starts counting ticks again
    tl.observe(5, now);
    expect(tl.renderTime(now)).toBeCloseTo(5 * TICK - 100, 6);
  });
});

describe('reconnect backoff', () => {
  it('doubles from 0.5 s with +-25 % jitter and caps at 15 s', () => {
    expect(backoffMs(1, () => 0.5)).toBe(500);
    expect(backoffMs(2, () => 0.5)).toBe(1_000);
    expect(backoffMs(4, () => 0.5)).toBe(4_000);
    expect(backoffMs(10, () => 0.5)).toBe(15_000);
    expect(backoffMs(1, () => 0)).toBe(375);
    expect(backoffMs(1, () => 0.999999)).toBe(625);
    expect(backoffMs(MAX_ATTEMPTS, () => 1)).toBe(18_750);
  });

  it('tries several times inside the server reconnect grace (60 s), then keeps trying for minutes', () => {
    let t = 0;
    let insideGrace = 0;
    for (let n = 1; n <= MAX_ATTEMPTS; n++) {
      t += backoffMs(n, () => 1); // slowest jitter
      if (t <= 60_000) insideGrace++;
    }
    expect(insideGrace).toBeGreaterThanOrEqual(7);
    expect(t).toBeGreaterThan(4 * 60_000);
    expect(t).toBeLessThan(6 * 60_000);
  });
});

describe('linkQuality', () => {
  it('grades RTT, jitter and loss into signal bars', () => {
    expect(linkQuality(30, 4, 0)).toEqual({ quality: 'good', bars: 4 });
    expect(linkQuality(120, 10, 0)).toEqual({ quality: 'good', bars: 3 });
    expect(linkQuality(180, 40, 0)).toEqual({ quality: 'fair', bars: 2 });
    expect(linkQuality(60, 5, 0.1)).toEqual({ quality: 'fair', bars: 2 });
    expect(linkQuality(450, 60, 0.05)).toEqual({ quality: 'poor', bars: 1 });
  });
});
