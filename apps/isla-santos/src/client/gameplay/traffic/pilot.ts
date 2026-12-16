/**
 * The driver of a physics car: turns what a traffic agent wants (an acceleration, a path to
 * follow) into the pedals and wheel of a Vehicle, every fixed step.
 *
 * The agent keeps deciding exactly as it does for a car on rails (TrafficSim: following,
 * signals, junctions, panic); the simulation is told where physics has put the car (report)
 * and no longer moves it. Steering is pure pursuit of a point on the agent's path a speed-
 * dependent distance ahead; speed is closed-loop through the agent itself, which sees the real
 * speed and asks for more or less.
 *
 * The automatic box selects reverse when the brake is held at a standstill, so a waiting driver
 * comes off both pedals (the car holds itself) instead of standing on the brake.
 */
import { MODE, type Agent } from '../../../shared/sim/traffic/agent';
import type { TrafficSim } from '../../../shared/sim/traffic/sim';
import type { Vehicle } from '../vehicles/system';
import type { TrafficModel } from './cars';

const _p = { x: 0, y: 0, z: 0, tx: 0, tz: 1 };
const _f = { x: 0, y: 0, z: 0 };

/** Body-frame forward (-z) of a rotation, in the world. */
function forward(q: { x: number; y: number; z: number; w: number }, out: { x: number; y: number; z: number }): typeof out {
  out.x = -2 * (q.x * q.z + q.w * q.y);
  out.y = -2 * (q.y * q.z - q.w * q.x);
  out.z = -(1 - 2 * (q.x * q.x + q.y * q.y));
  return out;
}

/** Tell the simulation where physics has put the car (call before TrafficSim.step). */
export function report(v: Vehicle, a: Agent, sim: TrafficSim, m: TrafficModel): void {
  const body = v.sim.body;
  const p = body.translation();
  const f = forward(body.rotation(), _f);
  const l = Math.hypot(f.x, f.z) || 1;
  const heading = Math.atan2(f.x, -f.z);
  sim.syncExternal(a, p.x + (f.x / l) * m.frontAxle, p.z + (f.z / l) * m.frontAxle, p.y, heading, Math.max(0, v.sim.speed));
}

/** Set the car's controls for this step from its agent (call after TrafficSim.step). */
export function drive(v: Vehicle, a: Agent, sim: TrafficSim, m: TrafficModel): void {
  const input = v.input;
  const body = v.sim.body;
  const p = body.translation();
  const f = forward(body.rotation(), _f);
  const l = Math.hypot(f.x, f.z) || 1;
  const fx = f.x / l, fz = f.z / l;
  const speed = v.sim.speed;
  const halted = a.mode === MODE.halt;

  // --- steering: pure pursuit from the rear axle ----------------------------------------------
  const look = Math.max(4, Math.min(16, 3 + 0.8 * Math.abs(speed)));
  sim.pursuit(a, look, _p);
  const rx = p.x - fx * m.rearAxle, rz = p.z - fz * m.rearAxle;
  const dx = _p.x - rx, dz = _p.z - rz;
  const ahead = dx * fx + dz * fz, side = dx * -fz + dz * fx;
  let steer: number;
  if (ahead < 1) steer = side >= 0 ? 1 : -1; // the path is behind: turn hard towards it
  else {
    const curvature = (2 * side) / (ahead * ahead + side * side);
    steer = Math.atan(m.shape.wheelbase * curvature) / v.sim.maxSteer(speed);
  }
  input.steer = halted ? 0 : Math.max(-1, Math.min(1, steer));

  // --- pedals ---------------------------------------------------------------------------------
  // Along a slope gravity does part of the work (f.y > 0: uphill).
  const want = a.a + 9.81 * f.y;
  let throttle = 0, brake = 0;
  if (v.sim.powertrain.gear === -1) {
    // Rolled back or knocked into reverse: back to drive (the box changes on throttle).
    throttle = 0.35;
  } else if (halted) {
    if (speed > 0.6) brake = 1;
  } else if (a.a > 0.12 && a.v0 > 0.3) {
    throttle = Math.max(0.06, Math.min(1, want / 4.2 + 0.05));
  } else if (a.a < -0.25 && speed > 0.5) {
    brake = Math.max(0.04, Math.min(1, -want / 8.5));
  }
  input.throttle = throttle;
  input.brake = brake;
  // A car that has stopped for good after a crash stays put when nudged.
  input.handbrake = halted && Math.abs(speed) < 0.6;
  v.horn = a.hornT > 0;
  v.indicator = halted ? 0 : a.blinker;
  v.hazard = halted;
}
