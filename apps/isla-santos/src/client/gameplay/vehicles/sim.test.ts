/**
 * Every car's handling against real Rapier on flat ground (and a slope), 60 steps per second,
 * through the same VehicleSim the game drives: settling and sleeping, launches and top speed,
 * braking, cornering, power-on stability, handbrake turns, reverse and parking on a hill.
 * Speeds and accelerations are also checked against the server's class limits, which reject
 * movement faster than a class allows.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { interactionGroups, Layer, PhysicsWorld, RAPIER } from '../../physics/physics';
import { VEHICLES, type VehicleDef } from '../../../shared/content/vehicles';
import { VEHICLE_CLASSES, VEHICLES as CATALOGUE } from '../../../shared/services/catalogVehicles';
import { NO_DRIVE, VehicleSim, type DriveInput } from './sim';

const DT = 1 / 60;
const KMH = 1 / 3.6;
const DEG = Math.PI / 180;

beforeAll(async () => {
  await PhysicsWorld.initRapier();
});

interface Rig {
  physics: PhysicsWorld;
  sim: VehicleSim;
  step(input?: Partial<DriveInput>, occupied?: boolean): void;
  run(steps: number, input?: Partial<DriveInput>, occupied?: boolean): void;
  /** Sideways speed (m/s, + to the right). */
  sideways(): number;
  up(): number;
}

/** A car on a 20 km flat slab (optionally tilted about x, nose uphill), settled on its wheels. */
function rig(def: VehicleDef, slopeDeg = 0): Rig {
  const physics = new PhysicsWorld(-9.81);
  const a = slopeDeg * DEG;
  physics.world.createCollider(
    RAPIER.ColliderDesc.cuboid(10_000, 0.5, 10_000)
      .setTranslation(0, -0.5, 0)
      .setRotation({ x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) })
      .setCollisionGroups(interactionGroups(Layer.Terrain)),
  );
  // On a slope, start high enough for the nose to clear the rising ground.
  const sim = new VehicleSim(physics.world, def, { x: 0, y: 0.05 + Math.tan(a) * 3, z: 0, heading: 0 });
  const r: Rig = {
    physics,
    sim,
    step(input = {}, occupied = true) {
      sim.step({ ...NO_DRIVE, ...input }, DT, occupied);
      physics.fixedUpdate(DT);
    },
    run(steps, input = {}, occupied = true) {
      for (let i = 0; i < steps; i++) r.step(input, occupied);
    },
    sideways() {
      const v = sim.body.linvel(), h = sim.heading;
      return v.x * Math.cos(h) + v.z * Math.sin(h);
    },
    up() {
      const q = sim.body.rotation();
      return 1 - 2 * (q.x * q.x + q.z * q.z);
    },
  };
  r.run(120, {}, false);
  return r;
}

/** Accelerate flat out to a speed (m/s); fails if it takes over a minute. */
function reach(r: Rig, speed: number): void {
  for (let i = 0; i < 3600 && r.sim.speed < speed; i++) r.step({ throttle: 1 });
  expect(r.sim.speed).toBeGreaterThanOrEqual(speed);
}

const cars = Object.values(VEHICLES);

describe.each(cars.map((d) => [d.id, d] as const))('%s', (_id, def) => {
  it('settles level on all four wheels and sleeps when parked', () => {
    const r = rig(def);
    r.run(360, {}, false);
    expect(r.sim.wheels.every((w) => w.grounded)).toBe(true);
    expect(r.up()).toBeGreaterThan(Math.cos(2 * DEG));
    expect(r.sim.body.isSleeping()).toBe(true);
  });

  it('launches briskly and holds its top speed without passing it', () => {
    const r = rig(def);
    let t100 = NaN, top = 0, peakAccel = 0;
    let window = r.sim.speed;
    for (let i = 1; i <= 60 * 90; i++) {
      r.step({ throttle: 1 });
      top = Math.max(top, r.sim.speed);
      if (Number.isNaN(t100) && r.sim.speed >= 100 * KMH) t100 = i * DT;
      // Acceleration over quarter-second windows, as the server sees it between snapshots.
      if (i % 15 === 0) {
        peakAccel = Math.max(peakAccel, (r.sim.speed - window) / 0.25);
        window = r.sim.speed;
      }
    }
    expect(t100).toBeLessThan(def.class === 'van' ? 15 : def.class === 'compact' ? 11 : 10);
    expect(top).toBeGreaterThan(def.aero.topSpeed - 0.6);
    expect(top).toBeLessThan(def.aero.topSpeed + 0.3);
    // The server's class envelope (with no tolerance): speed and acceleration.
    const listing = CATALOGUE.find((l) => l.id === `vehicle:${def.id}`);
    if (listing) {
      const limits = VEHICLE_CLASSES[listing.class];
      expect(top).toBeLessThanOrEqual(limits.maxSpeed * 0.95);
      expect(peakAccel).toBeLessThanOrEqual(limits.maxAccel);
    }
  });

  it('brakes from 100 km/h in a straight line', () => {
    const r = rig(def);
    reach(r, 100 * KMH);
    const p0 = r.sim.body.translation(), h0 = r.sim.heading;
    let steps = 0;
    while (r.sim.speed > 0.3 && steps < 600) {
      r.step({ brake: 1 });
      steps++;
    }
    const p = r.sim.body.translation();
    const dist = Math.hypot(p.x - p0.x, p.z - p0.z);
    expect(dist).toBeGreaterThan(30);
    expect(dist).toBeLessThan(55);
    expect(Math.abs(p.x - p0.x)).toBeLessThan(0.5);
    expect(Math.abs(r.sim.heading - h0)).toBeLessThan(2 * DEG);
  });

  it('corners at full lock without rolling over', () => {
    const r = rig(def);
    reach(r, 20);
    let peak = 0, minUp = 1;
    for (let i = 0; i < 60 * 6; i++) {
      r.step({ throttle: r.sim.speed < 20 ? 0.6 : 0.15, steer: 1 });
      const v = r.sim.body.linvel(), w = r.sim.body.angvel();
      if (i > 120) peak = Math.max(peak, Math.abs(w.y) * Math.hypot(v.x, v.z));
      minUp = Math.min(minUp, r.up());
    }
    expect(peak / 9.81).toBeGreaterThan(0.85);
    expect(peak / 9.81).toBeLessThan(1.3);
    expect(minUp).toBeGreaterThan(0.9);
  });

  it('stays driveable flooring it out of a bend (stability control)', () => {
    const r = rig(def);
    reach(r, 12);
    let maxSlip = 0;
    for (let i = 0; i < 60 * 4; i++) {
      r.step({ throttle: 1, steer: 0.6 });
      const slip = Math.atan2(Math.abs(r.sideways()), Math.max(1, Math.abs(r.sim.speed)));
      maxSlip = Math.max(maxSlip, slip);
    }
    // The back may step out (more on the muscle and sports cars) but is caught: no spin.
    expect(maxSlip).toBeLessThan(30 * DEG);
    expect(r.sim.speed).toBeGreaterThan(8);
  });

  it('swings round on the handbrake', () => {
    const r = rig(def);
    reach(r, 18);
    const h0 = r.sim.heading;
    for (let i = 0; i < 90; i++) r.step({ steer: 1, handbrake: i < 50 });
    let turned = r.sim.heading - h0;
    if (turned < -Math.PI) turned += 2 * Math.PI;
    expect(turned).toBeGreaterThan(80 * DEG);
  });

  it('reverses on the brake pedal from a standstill, at a limited speed', () => {
    const r = rig(def);
    r.run(240, { brake: 1 });
    expect(r.sim.powertrain.gear).toBe(-1);
    expect(r.sim.speed).toBeLessThan(-3);
    expect(r.sim.speed).toBeGreaterThan(-12.5);
  });
});

describe('parked on a hill', () => {
  it.each(cars.map((d) => [d.id, d] as const))('%s holds on a 12 degree slope', (_id, def) => {
    const r = rig(def, 12);
    r.run(60, {}, false);
    const p0 = r.sim.body.translation();
    r.run(300, {}, false);
    const p = r.sim.body.translation();
    expect(Math.hypot(p.x - p0.x, p.y - p0.y, p.z - p0.z)).toBeLessThan(0.05);
  });
});
