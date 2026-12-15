// The bush plane: a forgiving little tail-dragger that will lift off a short strip and land
// on any flat ground - if you bring it in gently. Arcade flight, but the things that matter
// are real: it needs speed to fly, it stalls, it sinks in a steep bank, and how hard you put
// it down decides what happens to whatever is aboard.
// Shared by the server (authoritative) and the pilot's client (prediction).
import { clamp, clamp01, approach, wrapAngle, quatFromEuler } from '../math.js';
import { WATER_Y, WORLD_HALF } from '../world.js';

export const PLANE = {
  V_ROTATE: 16, // it will lift off at this speed (m/s)
  V_STALL: 13,
  V_MAX: 42,
  THRUST: 6.5, // m/s^2 at full throttle from rest
  DRAG: 0.00368, // per (m/s)^2: full throttle levels out at V_MAX
  PITCH_RATE: 0.85,
  ROLL_RATE: 1.9,
  MAX_BANK: 0.95,
  PITCH_UP: 0.5,
  PITCH_DOWN: -0.6,
  GEAR: 0.95, // height of the origin above the ground when on its wheels
  RADIUS: 2.4,
  CEILING: 240,
  SINK_HARD: 4.2, // touchdown sink rate (m/s) that rattles the cargo
  SINK_CRASH: 8.5,
  BANK_CRASH: 0.55,
  SEATS: [[0, 0.5, 0.55], [0, 0.56, -0.5], [0, 0.56, -1.3]],
  CARGO: [0, 1.0, -2.15], // the egg basket, behind the last seat: stand at the tail to get at it
};

export function makePlane(x, z, yaw, world) {
  const s = {
    p: [x, world.heightAt(x, z) + PLANE.GEAR, z], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0],
    yaw, pitch: 0, bank: 0, speed: 0, thr: 0, air: false, hit: 0, sink: 0, crash: 0, stall: 0,
  };
  quatFromEuler(s.q, 0, yaw, 0);
  return s;
}
export function copyPlane(d, s) {
  d.p[0] = s.p[0]; d.p[1] = s.p[1]; d.p[2] = s.p[2];
  d.q[0] = s.q[0]; d.q[1] = s.q[1]; d.q[2] = s.q[2]; d.q[3] = s.q[3];
  d.v[0] = s.v[0]; d.v[1] = s.v[1]; d.v[2] = s.v[2];
  d.yaw = s.yaw; d.pitch = s.pitch; d.bank = s.bank; d.speed = s.speed; d.thr = s.thr;
  d.air = s.air; d.hit = s.hit; d.sink = s.sink; d.crash = s.crash; d.stall = s.stall;
  return d;
}

const _pos = { x: 0, z: 0, hit: null };
const groundAt = (world, x, z) => Math.max(world.heightAt(x, z), WATER_Y);

function wreck(s, how) {
  s.crash = how; s.air = false; s.speed = 0; s.thr = 0;
  s.v[0] = s.v[1] = s.v[2] = 0;
}

/**
 * @param inp { pitch: -1..1 (+ pulls the nose up), turn: -1..1 (+ = left), up, down: throttle, brake }
 * After the step: s.sink > 0 on the tick it touched down (how hard), s.crash > 0 once it is a wreck.
 */
export function stepPlane(s, inp, dt, world) {
  const P = PLANE;
  s.hit = 0; s.sink = 0;
  if (s.crash > 0) return s;
  s.thr = clamp(s.thr + ((inp.up ? 1 : 0) - (inp.down ? 1 : 0)) * 0.8 * dt, 0, 1);
  const turn = clamp(inp.turn || 0, -1, 1), pull = clamp(inp.pitch || 0, -1, 1);
  const x = s.p[0], y = s.p[1], z = s.p[2];
  let nx, ny, nz;

  if (!s.air) {
    // --- on its wheels ---
    const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw);
    const grade = (world.heightAt(x + sx * 2, z + sz * 2) - world.heightAt(x - sx * 2, z - sz * 2)) / 4;
    const rough = world.roughnessAt(x, z);
    let acc = s.thr * P.THRUST - P.DRAG * s.speed * s.speed - grade * 9.81;
    if (s.speed > 0.05) acc -= (inp.brake ? 10 : 0.5) + rough * 2.5 * clamp01(s.speed / 4);
    s.speed = Math.max(0, s.speed + acc * dt);
    s.yaw = wrapAngle(s.yaw + turn * 1.0 * clamp01(s.speed / 5) * dt);
    s.bank = approach(s.bank, 0, 3 * dt);
    const lifting = s.speed > P.V_ROTATE * 0.8 && pull > 0.2;
    s.pitch = approach(s.pitch, lifting ? 0.14 : Math.atan(grade) + (s.speed < 6 ? 0.1 : 0), 1.2 * dt);
    _pos.x = x + Math.sin(s.yaw) * s.speed * dt; _pos.z = z + Math.cos(s.yaw) * s.speed * dt;
    const lim = WORLD_HALF - 2;
    _pos.x = clamp(_pos.x, -lim, lim); _pos.z = clamp(_pos.z, -lim, lim);
    world.resolveCircle(_pos, P.RADIUS, y - P.GEAR);
    if (_pos.hit) {
      s.hit = s.speed;
      if (s.speed > 9) { wreck(s, s.speed); return finish(s); }
      s.speed *= 0.2;
    }
    nx = _pos.x; nz = _pos.z;
    const g1 = groundAt(world, nx, nz);
    if (world.waterDepthAt(nx, nz) > 0.7) { s.p[0] = nx; s.p[2] = nz; s.p[1] = WATER_Y + 0.2; wreck(s, 3); return finish(s); }
    if (g1 - (y - P.GEAR) > 1.1 && s.speed > 8) { wreck(s, s.speed); return finish(s); } // ran into a bank
    if (s.speed >= P.V_ROTATE && pull > 0.2) { s.air = true; s.pitch = Math.max(s.pitch, 0.1); ny = Math.max(y, g1 + P.GEAR) + 0.03; }
    else if (y - P.GEAR > g1 + 0.8) { s.air = true; ny = y; } // rolled off an edge: flying, ready or not
    else ny = g1 + P.GEAR;
  } else {
    // --- flying ---
    s.pitch = clamp(s.pitch + pull * P.PITCH_RATE * dt - (pull === 0 ? s.pitch * 0.25 * dt : 0), P.PITCH_DOWN, P.PITCH_UP);
    s.bank = approach(s.bank, turn * P.MAX_BANK, P.ROLL_RATE * dt);
    const stall = clamp01((P.V_STALL - s.speed) / 4);
    s.stall = stall;
    const climb = s.pitch - stall * 0.8;
    const acc = s.thr * P.THRUST - P.DRAG * s.speed * s.speed - 9.81 * Math.sin(climb) * 0.9 - Math.abs(s.bank) * 0.8;
    s.speed = clamp(s.speed + acc * dt, 5, 60);
    s.yaw = wrapAngle(s.yaw + ((9.81 * Math.tan(s.bank)) / Math.max(s.speed, 12)) * dt);
    const vy = s.speed * Math.sin(climb) - stall * 8 - (1 - Math.cos(s.bank)) * 2.5;
    const h = s.speed * Math.cos(climb);
    nx = x + Math.sin(s.yaw) * h * dt; nz = z + Math.cos(s.yaw) * h * dt; ny = y + vy * dt;
    if (ny > P.CEILING) { ny = P.CEILING; s.pitch = Math.min(s.pitch, 0); }
    const g1 = groundAt(world, nx, nz);
    // things that stand up out of the ground
    if (ny - P.GEAR < g1 + 14) {
      _pos.x = nx; _pos.z = nz;
      world.resolveCircle(_pos, P.RADIUS * 0.7, ny - P.GEAR);
      if (_pos.hit) { s.p[0] = nx; s.p[1] = ny; s.p[2] = nz; s.hit = s.speed; wreck(s, s.speed); return finish(s); }
    }
    if (ny <= g1 + P.GEAR) {
      const sink = -vy;
      const water = world.waterDepthAt(nx, nz) > 0.7;
      const steep = world.normalAt(nx, nz)[1] < 0.9 && s.speed > 9;
      ny = g1 + P.GEAR;
      s.sink = Math.max(sink, 0.01);
      if (sink > P.SINK_CRASH || Math.abs(s.bank) > P.BANK_CRASH || s.pitch < -0.4 || water || steep) {
        s.p[0] = nx; s.p[1] = ny; s.p[2] = nz;
        wreck(s, Math.max(sink, 6));
        return finish(s);
      }
      s.air = false; s.speed = h; s.stall = 0;
    }
  }
  s.v[0] = (nx - x) / dt; s.v[1] = (ny - y) / dt; s.v[2] = (nz - z) / dt;
  s.p[0] = nx; s.p[1] = ny; s.p[2] = nz;
  return finish(s);
}
function finish(s) {
  // nose-up is a negative rotation about the (left-pointing) x axis; a left bank is a negative roll
  quatFromEuler(s.q, -s.pitch, s.yaw, -s.bank);
  return s;
}
/** Put a wreck back on its wheels where it lies. */
export function repairPlane(s, world) {
  s.crash = 0; s.air = false; s.speed = 0; s.thr = 0; s.pitch = 0; s.bank = 0;
  s.p[1] = Math.max(world.heightAt(s.p[0], s.p[2]), WATER_Y) + PLANE.GEAR;
  return finish(s);
}
