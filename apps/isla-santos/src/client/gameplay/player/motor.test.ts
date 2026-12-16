/**
 * The player's movement against real Rapier on the test range's fixtures: stairs, a kerb,
 * crates, ramps, a wall, a ledge and the pool. Each case drives the same CharacterMotor the
 * game uses, 60 steps per second.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PhysicsWorld } from '../../physics/physics';
import { addRangeColliders, inPool, RANGE_FIXTURES, RANGE_POOL } from '../testRangeLayout';
import { BODY } from './body';
import { CharacterMotor } from './motor';
import { MOVE, NO_INTENT, modeOf, type MoveIntent } from './movement';

const DT = 1 / 60;
let physics: PhysicsWorld;
const motors: CharacterMotor[] = [];

beforeAll(async () => {
  await PhysicsWorld.initRapier();
  physics = new PhysicsWorld(-9.81);
  addRangeColliders(physics);
  physics.fixedUpdate(DT);
});

afterEach(() => {
  for (const m of motors.splice(0)) m.dispose();
});

function spawn(x: number, z: number, y = 0, heading = 0): CharacterMotor {
  const m = new CharacterMotor(physics, { x, y: y + BODY.skin, z });
  m.place({ x, y: y + BODY.skin, z }, heading);
  motors.push(m);
  physics.fixedUpdate(DT);
  return m;
}

interface Trace {
  maxY: number;
  airFrames: number;
}

/** Drive for `frames` fixed steps; jump and crouch fire on the first step only. */
function drive(m: CharacterMotor, intent: Partial<MoveIntent>, frames: number, each?: (m: CharacterMotor, i: number) => boolean | void): Trace {
  const t: Trace = { maxY: -Infinity, airFrames: 0 };
  for (let i = 0; i < frames; i++) {
    const f = m.body.feet;
    m.step({ ...NO_INTENT, ...intent, jump: i === 0 && !!intent.jump, crouchToggle: i === 0 && !!intent.crouchToggle }, inPool(f.x, f.z) ? RANGE_POOL.water : null, DT);
    physics.fixedUpdate(DT);
    t.maxY = Math.max(t.maxY, m.body.feet.y);
    if (!m.body.grounded) t.airFrames++;
    if (each?.(m, i) === true) break;
  }
  return t;
}

const S = RANGE_FIXTURES.stairs;
const TOP = S.rise * S.steps;

describe('character motor on the test range (real Rapier)', () => {
  it.each([
    ['slow walk', { z: -0.2 }, 0.2 / 0.55 * MOVE.walk],
    ['walk', { z: -1, walk: true }, MOVE.walk],
    ['run', { z: -1 }, MOVE.run],
    ['sprint', { z: -1, sprint: true }, MOVE.sprint],
  ] as const)('climbs the stairs at a %s without stalling or leaving the ground', (_, intent, speed) => {
    const m = spawn(S.x, S.zStart + 1);
    let tStart = -1, tEnd = -1;
    const trace = drive(m, intent, Math.ceil((6 / speed) * 60) + 60, (mm, i) => {
      const z = mm.body.feet.z;
      if (tStart < 0 && z < S.zStart) tStart = i;
      if (tEnd < 0 && z < S.zStart - S.run * S.steps) tEnd = i;
      return z < S.landingZ + 1.5;
    });
    expect(trace.maxY).toBeCloseTo(TOP + BODY.skin, 1);
    expect(trace.airFrames).toBe(0);
    // Ten steps (3 m) at no worse than 80 % of the flat speed.
    expect(tEnd).toBeGreaterThan(0);
    expect(((tEnd - tStart) / 60) * speed).toBeLessThan((S.run * S.steps) / 0.8);
  });

  it('runs down the stairs on its feet', () => {
    const m = spawn(S.x, S.zStart - S.run * S.steps - 1, TOP, Math.PI);
    const trace = drive(m, { z: 1 }, 80);
    expect(m.body.feet.y).toBeLessThan(0.05);
    expect(m.body.feet.z).toBeGreaterThan(S.zStart);
    expect(trace.airFrames).toBeLessThanOrEqual(2);
  });

  it('steps up a kerb at walking pace', () => {
    const K = RANGE_FIXTURES.kerb;
    const m = spawn(20, K.z1 + 1.5);
    drive(m, { z: -1, walk: true }, 150);
    expect(m.body.feet.z).toBeLessThan(K.z1 - 1.5);
    expect(m.body.feet.y).toBeCloseTo(K.height + BODY.skin, 2);
  });

  it('needs a jump for a 0.5 m crate, and cannot jump onto a 1 m crate', () => {
    const low = spawn(12, -11.5);
    drive(low, { z: -1 }, 60);
    expect(low.body.feet.y).toBeLessThan(0.05);
    expect(low.body.feet.z).toBeGreaterThan(-13.5 + BODY.radius - 0.05);
    // Jump and stop pushing once standing on top (the crate is 1 m deep).
    drive(low, { z: -1, jump: true }, 60, (mm, i) => i > 5 && mm.body.grounded && mm.body.feet.z < -13.5 + BODY.radius - 0.05);
    expect(low.body.feet.y).toBeCloseTo(0.5 + BODY.skin, 1);
    drive(low, {}, 30);
    expect(low.body.feet.y).toBeCloseTo(0.5 + BODY.skin, 2);
    expect(low.body.grounded).toBe(true);

    const high = spawn(14.5, -11.5);
    drive(high, { z: -1 }, 60);
    const trace = drive(high, { z: -1, jump: true }, 60);
    expect(trace.maxY).toBeGreaterThan(0.6);
    expect(high.body.feet.y).toBeLessThan(0.05);
  });

  it('climbs the 20° ramp and not the 55° one', () => {
    const r20 = RANGE_FIXTURES.ramp20, r55 = RANGE_FIXTURES.ramp55;
    const walkable = spawn(r20.x, r20.zStart + 1.5);
    let frames = 0;
    drive(walkable, { z: -1 }, 240, (mm, i) => {
      frames = i;
      return mm.body.feet.z < r20.zStart - 4;
    });
    expect(walkable.body.feet.y).toBeCloseTo(4 * Math.tan((r20.deg * Math.PI) / 180), 0);
    // 5.5 m (1.5 flat, 4 up the ramp) in under 1.8 s: the slope costs some speed, not most of it.
    expect(frames / 60).toBeLessThan(1.8);

    const steep = spawn(r55.x, r55.zStart + 1.5);
    const trace = drive(steep, { z: -1, sprint: true }, 120);
    expect(trace.maxY).toBeLessThan(0.45);
  });

  it('stops at a wall without passing through, and loses its speed', () => {
    const W = RANGE_FIXTURES.wall;
    const m = spawn(-20, W.z + 4);
    drive(m, { z: -1, sprint: true }, 120);
    expect(m.body.feet.z).toBeGreaterThan(W.z + W.half + BODY.radius - 0.05);
    expect(m.move.speed).toBeLessThan(0.5);
    // Pushing into the wall at 45° slides along it at the speed the angle leaves (cos 45°).
    const x0 = m.body.feet.x;
    drive(m, { x: Math.SQRT1_2, z: -Math.SQRT1_2 }, 60);
    expect(m.body.feet.x - x0).toBeGreaterThan(MOVE.run * Math.SQRT1_2 * 0.75);
    expect(m.body.feet.z).toBeGreaterThan(W.z + W.half + BODY.radius - 0.05);
  });

  it('jumps about 0.8 m and lands on its feet', () => {
    const m = spawn(0, 6);
    const trace = drive(m, { jump: true }, 90);
    expect(trace.maxY).toBeGreaterThan(0.7);
    expect(trace.maxY).toBeLessThan(0.95);
    expect(m.body.grounded).toBe(true);
    expect(m.body.feet.y).toBeLessThan(0.05);
  });

  it('walks off a 1.8 m ledge, falls and lands', () => {
    const m = spawn(S.x, S.landingZ + 2, TOP, -Math.PI / 2);
    let fell = false;
    drive(m, { x: -1, walk: true }, 150, (mm) => {
      if (modeOf(mm.move) !== 'onfoot' || !mm.body.grounded) fell = true;
    });
    expect(fell).toBe(true);
    expect(m.body.feet.y).toBeLessThan(0.05);
    expect(m.body.grounded).toBe(true);
  });

  it('wades into the pool, swims at the surface and walks out', () => {
    const P = RANGE_POOL;
    const m = spawn((P.x0 + P.x1) / 2, P.z1 + 3);
    let swam = 0;
    drive(m, { z: -1 }, 360, (mm) => {
      if (mm.move.swimming) swam++;
    });
    expect(swam).toBeGreaterThan(60);
    expect(m.move.swimming).toBe(true);
    expect(m.body.feet.y).toBeCloseTo(P.water - MOVE.floatDepth, 1);
    drive(m, { z: 1 }, 600, (mm) => mm.body.feet.z > P.z1 + 1);
    expect(m.move.swimming).toBe(false);
    expect(m.body.feet.y).toBeLessThan(0.05);
    expect(m.body.feet.z).toBeGreaterThan(P.z1);
  });
});
