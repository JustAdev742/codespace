/**
 * Engine and gearbox on their own: pulling away on the clutch, shift points, the rev limiter,
 * and, through a straight-line model with the derived air drag, that every car's gearbox
 * carries it to its top speed rather than bogging down in a gear too tall for it.
 */
import { describe, expect, it } from 'vitest';
import { VEHICLES, vehicleDef } from '../../../shared/content/vehicles';
import { dragCoefficient, Powertrain } from './powertrain';

const DT = 1 / 60;
const RPM = 60 / (2 * Math.PI);
const radius = (id: string) => {
  const b = vehicleDef(id)!.body;
  return (b.front.radius + b.rear.radius) / 2;
};

/** Wheel speed (rad/s) that turns the engine at `rpm` in the powertrain's current gear. */
const omegaAt = (pt: Powertrain, rpm: number) => rpm / RPM / Math.abs(pt.ratio());

/** Hold a steady wheel speed until the gearbox has had time to decide. */
function settle(pt: Powertrain, throttle: number, omega: number, seconds = 1): void {
  for (let t = 0; t < seconds; t += DT) pt.update(throttle, omega, DT);
}

describe('powertrain', () => {
  it('pulls away from a standstill on a slipping clutch', () => {
    const def = vehicleDef('halden_civica')!;
    const pt = new Powertrain(def);
    let torque = 0;
    for (let i = 0; i < 30; i++) torque = pt.update(1, 0, DT);
    const launch = def.engine.idleRpm + (def.engine.redlineRpm - def.engine.idleRpm) * 0.35;
    expect(pt.rpm).toBeGreaterThan(launch * 0.9);
    expect(pt.rpm).toBeLessThan(launch * 1.05);
    expect(torque).toBeGreaterThan(0);
    expect(pt.gear).toBe(1);
  });

  it('shifts up late at full throttle and early when cruising', () => {
    const def = vehicleDef('brisa_sereno')!;
    const red = def.engine.redlineRpm;
    const full = new Powertrain(def);
    settle(full, 1, omegaAt(full, red * 0.8));
    expect(full.gear).toBe(1);
    const cruise = new Powertrain(def);
    settle(cruise, 0.2, omegaAt(cruise, red * 0.8));
    expect(cruise.gear).toBe(2);
  });

  it('kicks down when the throttle opens at low revs', () => {
    const def = vehicleDef('brisa_sereno')!;
    const pt = new Powertrain(def);
    settle(pt, 0.2, omegaAt(pt, def.engine.redlineRpm * 0.8));
    expect(pt.gear).toBe(2);
    // Now at 2nd-gear revs well below the full-throttle downshift point.
    settle(pt, 1, omegaAt(pt, def.engine.redlineRpm * 0.35));
    expect(pt.gear).toBe(1);
  });

  it('holds the gear its top speed is in when the next one would pull less', () => {
    // The used Civica tops out in 3rd: 4th at the same speed cannot hold it.
    const def = vehicleDef('halden_civica_starter')!;
    const pt = new Powertrain(def);
    pt.select(1);
    // Work up to 3rd at the redline.
    for (let i = 0; i < 20 && pt.gear < 3; i++) settle(pt, 1, omegaAt(pt, def.engine.redlineRpm), 0.4);
    expect(pt.gear).toBe(3);
    settle(pt, 1, omegaAt(pt, def.engine.redlineRpm * 0.97), 2);
    expect(pt.gear).toBe(3);
    // At the limiter it does shift.
    settle(pt, 1, omegaAt(pt, def.engine.redlineRpm * 1.0), 2);
    expect(pt.gear).toBe(4);
  });

  it('cuts the ignition at the redline', () => {
    const def = vehicleDef('solano_vela')!;
    const pt = new Powertrain(def);
    let limited = false;
    for (let i = 0; i < 20; i++) {
      pt.update(1, omegaAt(pt, def.engine.redlineRpm * 1.01), DT);
      limited ||= pt.limiter;
    }
    expect(limited).toBe(true);
  });

  it.each(Object.keys(VEHICLES))('%s reaches its top speed through the gears in a straight line', (id) => {
    const def = vehicleDef(id)!;
    const k = dragCoefficient(def);
    const r = radius(id);
    const pt = new Powertrain(def);
    let v = 0, top = 0;
    for (let t = 0; t < 120; t += DT) {
      const wheel = pt.update(1, v / r, DT);
      const force = wheel / r - k * v * v - def.tyres.rollingResistance * def.mass * 9.81;
      v = Math.max(0, v + (force / def.mass) * DT);
      top = Math.max(top, v);
    }
    expect(top).toBeGreaterThan(def.aero.topSpeed - 0.3);
    expect(top).toBeLessThan(def.aero.topSpeed + 0.3);
    // And settles there in a gear (not hunting between two).
    expect(v).toBeGreaterThan(def.aero.topSpeed - 0.3);
  });
});
