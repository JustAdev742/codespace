import { describe, expect, it } from 'vitest';
import { MOVEMENT_LIMITS, VEHICLE_CLASSES } from '../../shared/services/catalog';
import { MapCollision, type WorldBounds, type WorldCollisionProvider } from './collision';
import { InterestGrid, sortAscending } from './interest';
import { Motion, MovementValidator, Resync, vehicleLimits } from './movement';

/** Flat world, no walls, optionally a ground height and one blocking wall at x = wallX. */
class TestWorld implements WorldCollisionProvider {
  readonly name = 'test';
  readonly bounds: WorldBounds = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000, minY: -80, maxY: 2600 };
  constructor(
    private readonly ground: number | null = null,
    private readonly wallX: number | null = null,
  ) {}
  groundHeight(): number | null {
    return this.ground;
  }
  waterLevel(): number | null {
    return null;
  }
  segmentBlocked(ax: number, _ay: number, _az: number, bx: number): boolean {
    return this.wallX !== null && (ax - this.wallX) * (bx - this.wallX) < 0;
  }
}

const FOOT = MOVEMENT_LIMITS.onfoot;

/** A motion state already synced at (0, 0, 0), client clock 1000 at server time 50 000. */
function synced(): Motion {
  const m = new Motion();
  m.reset(0, 0, 0, 50_000, Resync.Near);
  const v = new MovementValidator(new TestWorld());
  expect(v.check(m, 0, 0, 0, 1000, 50_000, FOOT)).toBe('ok');
  return m;
}

/** Feed `steps` reports of `stepMs` each, moving `speed` m/s along +x; returns the verdicts. */
function run(v: MovementValidator, m: Motion, speed: number, steps: number, stepMs = 50, lim = FOOT, clockRate = 1): string[] {
  const out: string[] = [];
  let x = m.x;
  let ct = m.clientTime;
  let st = m.recvAt;
  for (let i = 0; i < steps; i++) {
    ct += stepMs * clockRate;
    st += stepMs;
    x += (speed * stepMs * clockRate) / 1000;
    out.push(v.check(m, x, m.y, m.z, ct, st, lim));
  }
  return out;
}

describe('movement validation', () => {
  const v = new MovementValidator(new TestWorld());

  it('accepts honest running, sprinting and walking', () => {
    const m = synced();
    expect(run(v, m, 8.5, 60).every((r) => r === 'ok')).toBe(true);
    expect(run(v, m, 1.5, 20).every((r) => r === 'ok')).toBe(true);
  });

  it('accepts honest reports with network jitter (bursts after a stall)', () => {
    const m = synced();
    let ct = m.clientTime;
    let st = m.recvAt;
    let x = 0;
    const verdicts: string[] = [];
    for (let i = 0; i < 100; i++) {
      ct += 50;
      x += 0.4; // 8 m/s
      // every 10th report arrives 300 ms late, the next ones in a burst
      st += i % 10 === 0 ? 350 : i % 10 <= 6 ? 0 : 50;
      verdicts.push(v.check(m, x, 0, 0, ct, Math.max(st, m.recvAt), FOOT));
    }
    expect(verdicts.filter((r) => r !== 'ok')).toEqual([]);
  });

  it('honours a long frame hitch (one report over a long interval) but banks no idle time', () => {
    const m = synced();
    expect(run(v, m, 8, 10).every((r) => r === 'ok')).toBe(true);
    // the client hitched for 700 ms while sprinting at 8 m/s: one report covering 5.6 m
    expect(v.check(m, m.x + 5.6, 0, 0, m.clientTime + 700, m.recvAt + 700, FOOT)).toBe('ok');
    expect(run(v, m, 8, 10).every((r) => r === 'ok')).toBe(true);
    // standing still for 3 s earns nothing to spend later: a 3x burst is still too fast
    const idle = run(v, m, 0, 60);
    expect(idle.every((r) => r === 'ok')).toBe(true);
    expect(run(v, m, FOOT.maxSpeed * 3, 4)).toContain('speed');
  });

  it('rejects a speed hack (2x top speed)', () => {
    const m = synced();
    expect(run(v, m, FOOT.maxSpeed * 2, 5)).toContain('speed');
  });

  it('rejects a teleport', () => {
    const m = synced();
    expect(v.check(m, 500, 0, 0, m.clientTime + 50, m.recvAt + 50, FOOT)).toBe('teleport');
    // rejected reports do not move the accepted state
    expect(m.x).toBe(0);
  });

  it('catches a time-dilation speed hack through the clock check', () => {
    const m = synced();
    // client clock runs 1.5x fast, so displacement per client-ms looks legal
    const r = run(v, m, 8, 40, 50, FOOT, 1.5);
    expect(r.slice(0, 5).every((x) => x === 'ok')).toBe(true);
    expect(r).toContain('clock');
  });

  it('enforces vehicle class top speed and acceleration', () => {
    const lim = vehicleLimits(VEHICLE_CLASSES.compact);
    const m = new Motion();
    m.reset(0, 0, 0, 0, Resync.Near);
    expect(v.check(m, 0, 0, 0, 0, 0, lim)).toBe('ok');
    // 0 -> 45 m/s instantly: acceleration strikes
    expect(run(v, m, 45, 10, 50, lim)).toContain('accel');
    // honest: accelerate at 6 m/s^2 up to 48 m/s
    const h = new Motion();
    h.reset(0, 0, 0, 0, Resync.Near);
    expect(v.check(h, 0, 0, 0, 0, 0, lim)).toBe('ok');
    let x = 0;
    let speed = 0;
    let t = 0;
    const verdicts: string[] = [];
    for (let i = 0; i < 200; i++) {
      t += 50;
      speed = Math.min(48, speed + 6 * 0.05);
      x += speed * 0.05;
      verdicts.push(v.check(h, x, 0, 0, t, t, lim));
    }
    expect(verdicts.filter((r) => r !== 'ok')).toEqual([]);
    // keep accelerating past the class top speed (compact 50 m/s, +12 % tolerance): rejected
    // before the car is 12 % over (the session then corrects it back to the accepted state)
    const over: string[] = [];
    for (let i = 0; i < 100 && !over.some((r) => r !== 'ok'); i++) {
      t += 50;
      speed += 6 * 0.05;
      x += speed * 0.05;
      over.push(v.check(h, x, 0, 0, t, t, lim));
    }
    expect(['speed', 'accel']).toContain(over.at(-1));
    expect(speed).toBeLessThan(50 * 1.12);
    // cruising 15 % over the class top speed is rejected too, however it got there
    const cruise = new Motion();
    cruise.reset(0, 0, 0, 0, Resync.Near);
    expect(v.check(cruise, 0, 0, 0, 0, 0, lim)).toBe('ok');
    cruise.speed = 50;
    expect(run(v, cruise, 57.5, 40, 50, lim).some((r) => r !== 'ok')).toBe(true);
  });

  it('allows carried momentum after bailing out of a car, decaying', () => {
    const m = synced();
    m.speed = 30; // just left a car at 30 m/s
    expect(run(v, m, 25, 2, 50, MOVEMENT_LIMITS.ragdoll)).toEqual(['ok', 'ok']);
    // momentum decays: 25 m/s cannot be sustained on foot
    expect(run(v, m, 25, 40, 50, MOVEMENT_LIMITS.onfoot)).toContain('speed');
  });

  it('checks vertical limits: jumps ok, flying up is not', () => {
    const m = synced();
    expect(v.check(m, 0, 0.3, 0, m.clientTime + 50, m.recvAt + 50, FOOT)).toBe('ok');
    expect(v.check(m, 0, 5, 0, m.clientTime + 50, m.recvAt + 50, FOOT)).toBe('rise');
  });

  it('rejects positions outside the world bounds', () => {
    const m = synced();
    expect(v.check(m, 0, 0, 1000.5, m.clientTime + 50, m.recvAt + 50, FOOT)).toBe('bounds');
    expect(v.check(m, Number.NaN, 0, 0, m.clientTime + 50, m.recvAt + 50, FOOT)).toBe('bounds');
  });

  it('uses the collision provider: under the world and through walls', () => {
    const w = new MovementValidator(new TestWorld(0, 2));
    const m = new Motion();
    m.reset(0, 0, 0, 0, Resync.Near);
    expect(w.check(m, 0, 0, 0, 0, 0, FOOT)).toBe('ok');
    expect(w.check(m, 0.2, -20, 0, 50, 50, MOVEMENT_LIMITS.falling)).toBe('fall');
    m.reset(0, -11.9, 0, 100, Resync.Near);
    expect(w.check(m, 0, -11.9, 0, 100, 100, FOOT)).toBe('ok');
    expect(w.check(m, 0, -12.5, 0, 150, 150, FOOT)).toBe('under_world');
    m.reset(1.9, 0, 0, 200, Resync.Near);
    expect(w.check(m, 1.9, 0, 0, 200, 200, FOOT)).toBe('ok');
    expect(w.check(m, 2.3, 0, 0, 250, 250, FOOT)).toBe('collision');
  });

  it('resync after a ground-snapping spawn tolerates vertical settling only', () => {
    const m = new Motion();
    m.reset(100, 40, 100, 0, Resync.Snap);
    expect(v.check(m, 100.5, 12, 100.2, 777, 100, FOOT)).toBe('ok');
    m.reset(100, 40, 100, 0, Resync.Snap);
    expect(v.check(m, 160, 12, 100, 777, 100, FOOT)).toBe('teleport');
  });

  it('rejects a client clock that runs backwards', () => {
    const m = synced();
    expect(v.check(m, 0.1, 0, 0, m.clientTime - 500, m.recvAt + 50, FOOT)).toBe('stale');
  });

  it('works with the map provider (bounds of Isla Santos)', () => {
    const map = new MapCollision();
    const w = new MovementValidator(map);
    const m = new Motion();
    m.reset(0, 10, 0, 0, Resync.Near);
    expect(w.check(m, 0, 10, 0, 0, 0, FOOT)).toBe('ok');
    expect(map.bounds.maxX).toBeGreaterThan(5000);
    m.reset(map.bounds.maxX - 0.1, 0, 0, 0, Resync.Near);
    expect(w.check(m, map.bounds.maxX + 0.3, 0, 0, 0, 10, FOOT)).toBe('bounds');
  });
});

describe('interest grid', () => {
  const bounds = { minX: -8000, maxX: 8000, minZ: -8800, maxZ: 8400 };

  it('returns exactly the entries within the radius', () => {
    const g = new InterestGrid(bounds, 300, 4);
    const pts: Array<[number, number]> = [];
    // deterministic pseudo-random points
    let s = 12345;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < 500; i++) pts.push([-8000 + rnd() * 16000, -8800 + rnd() * 17200]);
    pts.forEach(([x, z], i) => g.insert(i, x, z));
    const out = new Int32Array(500);
    for (const [qx, qz, r] of [[0, 0, 900], [7990, 8390, 250], [-8000, -8800, 1500], [123, -456, 10]] as const) {
      const n = g.query(qx, qz, r, out);
      const got = Array.from(out.subarray(0, n)).sort((a, b) => a - b);
      const want = pts.flatMap(([x, z], i) => (Math.hypot(x - qx, z - qz) <= r ? [i] : []));
      expect(got).toEqual(want);
    }
  });

  it('clear() empties it and entries outside the bounds land in edge cells', () => {
    const g = new InterestGrid(bounds, 250);
    g.insert(0, 100, 100);
    g.insert(1, 99_999, 0);
    const out = new Int32Array(4);
    expect(g.query(100, 100, 50, out)).toBe(1);
    expect(g.query(99_990, 0, 50, out)).toBe(1);
    g.clear();
    expect(g.query(100, 100, 50, out)).toBe(0);
    expect(g.count).toBe(0);
  });

  it('sortAscending sorts a prefix in place', () => {
    const a = Int32Array.from([5, 3, 9, 1, 7, 100]);
    sortAscending(a, 5);
    expect(Array.from(a)).toEqual([1, 3, 5, 7, 9, 100]);
  });
});
