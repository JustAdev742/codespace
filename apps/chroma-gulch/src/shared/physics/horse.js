// A horse: a quick, sure-footed scout. It goes where the rider points, but it has a turning
// circle, it will not climb a cliff or wade past its chest, and it does not carry eggs.
// Shared by the server (authoritative) and the rider's client (prediction).
import { clamp, clamp01, approach, approachAngle, angleDiff, wrapAngle, quatFromYaw, lerp } from '../math.js';
import { WORLD_HALF } from '../world.js';

export const HORSE = {
  WALK: 3.4,
  TROT: 8.2,
  GALLOP: 13,
  ACCEL: 8.5,
  DECEL: 15,
  TURN_SLOW: 3.6, // rad/s at a walk
  TURN_FAST: 1.6, // at a gallop
  RADIUS: 0.75,
  MAX_CLIMB: 0.95,
  WADE: 1.0, // deepest water it will enter
  SEATS: [[0, 1.36, -0.05]],
};

export function makeHorse(x, z, yaw, world) {
  const s = { p: [x, world.heightAt(x, z), z], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], yaw, speed: 0, hit: 0 };
  quatFromYaw(s.q, yaw);
  return s;
}
export function copyHorse(d, s) {
  d.p[0] = s.p[0]; d.p[1] = s.p[1]; d.p[2] = s.p[2];
  d.q[0] = s.q[0]; d.q[1] = s.q[1]; d.q[2] = s.q[2]; d.q[3] = s.q[3];
  d.v[0] = s.v[0]; d.v[1] = s.v[1]; d.v[2] = s.v[2];
  d.yaw = s.yaw; d.speed = s.speed; d.hit = s.hit;
  return d;
}

const _pos = { x: 0, z: 0, hit: null };

/** @param inp { mx, mz: world-space direction (|v| <= 1), sprint: gallop, walk: hold it to a walk } */
export function stepHorse(s, inp, dt, world) {
  const H = HORSE;
  s.hit = 0;
  const mx = inp.mx || 0, mz = inp.mz || 0;
  const mag = Math.min(1, Math.hypot(mx, mz));
  let want = 0;
  if (mag > 0.1) {
    const target = Math.atan2(mx, mz);
    const off = Math.abs(angleDiff(s.yaw, target));
    const turn = lerp(H.TURN_SLOW, H.TURN_FAST, clamp01(s.speed / H.GALLOP));
    s.yaw = wrapAngle(approachAngle(s.yaw, target, turn * dt));
    want = (inp.sprint ? H.GALLOP : inp.walk ? H.WALK : H.TROT) * mag;
    if (off > 1.1) want *= 0.35; // it slows to come about
  }
  const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw);
  const x = s.p[0], z = s.p[2], y = s.p[1];
  // hills and water take the edge off
  const ahead = world.heightAt(x + sx * 1.5, z + sz * 1.5);
  const grade = (ahead - y) / 1.5;
  if (grade > 0.25) want *= clamp(1.25 - grade, 0.35, 1);
  const depth = world.waterDepthAt(x, z);
  if (depth > 0.3) want *= 0.6;
  s.speed = approach(s.speed, want, (want > s.speed ? H.ACCEL : H.DECEL) * dt);

  let nx = x + sx * s.speed * dt, nz = z + sz * s.speed * dt;
  const lim = WORLD_HALF - 8;
  nx = clamp(nx, -lim, lim); nz = clamp(nz, -lim, lim);
  const run = Math.hypot(nx - x, nz - z);
  if (run > 1e-6) {
    const rise = world.heightAt(nx, nz) - y;
    if (rise > run * H.MAX_CLIMB + 0.02 || world.waterDepthAt(nx, nz) > H.WADE) {
      // it balks: a wall of rock, or water too deep
      nx = x; nz = z; s.hit = s.speed; s.speed = 0;
    }
  }
  _pos.x = nx; _pos.z = nz;
  world.resolveCircle(_pos, H.RADIUS, y);
  if (_pos.hit) { s.hit = Math.max(s.hit, s.speed); s.speed *= 0.5; }
  s.p[0] = _pos.x; s.p[2] = _pos.z;
  s.p[1] = Math.max(world.heightAt(_pos.x, _pos.z), -H.WADE);
  s.v[0] = (s.p[0] - x) / dt; s.v[1] = (s.p[1] - y) / dt; s.v[2] = (s.p[2] - z) / dt;
  quatFromYaw(s.q, s.yaw);
  return s;
}
