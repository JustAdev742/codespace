// The buggy: a rigid body on four sprung wheels, driven over the height field.
// Shared by the server (authoritative) and the driver's client (prediction).
//
// The number that matters to the game is `g`: the felt acceleration at the crate, in g,
// low-pass filtered so a one-frame numerical spike cannot crack an egg but a real jolt can.
// Local frame: +z forward, +y up, +x left.
import {
  clamp, clamp01, lerp, approach,
  v3add, v3addScaled, v3cross, v3dot, v3len, v3scale, v3sub,
  quatRotate, quatRotateInv, quatIntegrate, quatFromYaw, quatYaw,
} from '../math.js';
import { SURF } from '../surfaces.js';
import { WATER_Y } from '../world.js';

export const BUGGY = {
  MASS: 620,
  INERTIA: [560, 700, 360], // about local x (pitch), y (yaw), z (roll)
  HALF: [0.95, 0.4, 1.55],
  WHEELS: [[0.9, -0.2, 1.2], [-0.9, -0.2, 1.2], [0.9, -0.2, -1.1], [-0.9, -0.2, -1.1]],
  REST: 0.46, // suspension length at zero load
  TRAVEL: 0.25, // how far it can compress before the bump stop
  DROOP: 0.2, // how far it can extend past rest
  RADIUS: 0.44,
  K: 11500, // spring, N/m per wheel
  C: 1250, // damper, N s/m per wheel
  K_BUMP: 95000,
  ENGINE: 4300, // peak drive force, N
  TOP_SPEED: 14.5,
  REVERSE_SPEED: 6,
  BRAKE: 7600,
  ENGINE_BRAKE: 0.15, // share of the brake force the engine alone can muster
  LAT_GRIP: 15, // lateral velocity killed per second (x wheel load share)
  STEER_LOW: 0.58, // max steer angle at a crawl
  STEER_HIGH: 0.17, // at top speed
  STEER_RATE: 2.8,
  DRAG: 0.95,
  ROLL_RES: 30,
  SUBSTEPS: 4,
  CRATE: [0, 0.3, -0.95], // where the egg crate is bolted
  // driver, shotgun, then the two jump seats out on the rear fenders either side of the crate
  SEATS: [[0.45, 0.3, 0.25], [-0.45, 0.3, 0.25], [0.9, 0.45, -1.22], [-0.9, 0.45, -1.22]],
  BODY_CIRCLES: [1.05, 0, -1.05], // z offsets of the collision circles
  BODY_R: 0.98,
  G_TAU: 0.045, // low-pass time constant of the crate accelerometer
};

const MU = [];
MU[SURF.SAND] = 0.78; MU[SURF.GRASS] = 0.88; MU[SURF.ROCK] = 0.95; MU[SURF.ROAD] = 1.05; MU[SURF.MUD] = 0.62;
MU[SURF.SALT] = 0.92; MU[SURF.FOREST] = 0.82; MU[SURF.PLANK] = 0.9; MU[SURF.WATER] = 0.6;

const GRAV = 9.81;
// chassis points that can touch the ground: box corners + roll cage
const HULL = [];
for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
  HULL.push([sx * BUGGY.HALF[0], -BUGGY.HALF[1], sz * BUGGY.HALF[2]]);
  HULL.push([sx * BUGGY.HALF[0], BUGGY.HALF[1], sz * BUGGY.HALF[2]]);
}
HULL.push([0.7, 1.25, -0.1], [-0.7, 1.25, -0.1], [0.7, 1.25, -1.0], [-0.7, 1.25, -1.0]);

export function makeBuggy(x, z, yaw, world) {
  const s = {
    p: [x, world.heightAt(x, z) + BUGGY.REST + BUGGY.RADIUS - 0.1, z],
    q: quatFromYaw([0, 0, 0, 1], yaw),
    v: [0, 0, 0],
    w: [0, 0, 0],
    steer: 0,
    comp: [0.13, 0.13, 0.13, 0.13], // suspension compression per wheel (for visuals + damping)
    contact: 0, // bitmask of wheels on the ground
    spin: 0, // wheel roll angle (cosmetic)
    g: 0, // filtered felt acceleration at the crate beyond 1 g
    gPeak: 0, // max g this tick
    af: [0, 9.81, 0], // filtered crate acceleration (starts at rest: 1 g up)
    cv: [0, 0, 0], // crate point velocity last substep
    hit: 0, // strongest obstacle impact speed this tick
    up: 1, // world-up component of the buggy's up axis
    speed: 0, // signed forward speed
    air: 0, // seconds with no wheel on the ground
  };
  return s;
}

export function copyBuggy(d, s) {
  for (let i = 0; i < 3; i++) { d.p[i] = s.p[i]; d.v[i] = s.v[i]; d.w[i] = s.w[i]; d.af[i] = s.af[i]; d.cv[i] = s.cv[i]; }
  for (let i = 0; i < 4; i++) { d.q[i] = s.q[i]; d.comp[i] = s.comp[i]; }
  d.steer = s.steer; d.contact = s.contact; d.spin = s.spin; d.g = s.g; d.gPeak = s.gPeak; d.hit = s.hit; d.up = s.up; d.speed = s.speed; d.air = s.air;
  return d;
}

const _a = [0, 0, 0], _r = [0, 0, 0], _vp = [0, 0, 0], _n = [0, 1, 0], _f = [0, 0, 0], _l = [0, 0, 0];
const _F = [0, 0, 0], _T = [0, 0, 0], _t = [0, 0, 0], _t2 = [0, 0, 0], _down = [0, 0, 0], _fwd = [0, 0, 0], _left = [0, 0, 0], _upv = [0, 0, 0];
const _near = [];

function addForceAt(F, r, force, torque) {
  force[0] += F[0]; force[1] += F[1]; force[2] += F[2];
  v3cross(_t2, r, F);
  torque[0] += _t2[0]; torque[1] += _t2[1]; torque[2] += _t2[2];
}

/**
 * @param s buggy state (mutated)
 * @param inp { throttle: -1..1, steer: -1..1 (+ = left), brake: bool }
 * @param rules { buggyBrakes }
 */
export function stepBuggy(s, inp, dt, world, rules) {
  const B = BUGGY;
  const h = dt / B.SUBSTEPS;
  s.gPeak = 0; s.hit = 0;
  const brakesWork = !rules || rules.buggyBrakes !== false;
  world.collidersNear(s.p[0], s.p[2], 5, _near);

  for (let sub = 0; sub < B.SUBSTEPS; sub++) {
    quatRotate(_fwd, s.q, [0, 0, 1]);
    quatRotate(_left, s.q, [1, 0, 0]);
    quatRotate(_upv, s.q, [0, 1, 0]);
    _down[0] = -_upv[0]; _down[1] = -_upv[1]; _down[2] = -_upv[2];
    const fwdSpeed = v3dot(s.v, _fwd);
    const speedAbs = Math.abs(fwdSpeed);

    // steering eases toward the input, with less lock at speed
    const lock = lerp(B.STEER_LOW, B.STEER_HIGH, clamp01(speedAbs / B.TOP_SPEED));
    s.steer = approach(s.steer, clamp(inp.steer, -1, 1) * lock, B.STEER_RATE * h);

    const force = _F, torque = _T;
    force[0] = 0; force[1] = -B.MASS * GRAV; force[2] = 0;
    torque[0] = 0; torque[1] = 0; torque[2] = 0;

    // throttle / brake intent
    let drive = 0, brake = 0;
    const th = clamp(inp.throttle, -1, 1);
    // With the brakes out (a poll can vote them away) the pedal and the handbrake do nothing;
    // leaning on the opposite gear still drags the engine, which slows it a fifth as hard.
    if (th > 0.01) {
      if (fwdSpeed < -0.6) brake = brakesWork ? 1 : B.ENGINE_BRAKE; else drive = th * clamp01(1 - fwdSpeed / B.TOP_SPEED) ** 0.7;
    } else if (th < -0.01) {
      if (fwdSpeed > 0.6) brake = brakesWork ? -th : -th * B.ENGINE_BRAKE; else drive = th * clamp01(1 - -fwdSpeed / B.REVERSE_SPEED) * 0.6;
    }
    if (inp.brake && brakesWork) brake = 1;
    const parked = Math.abs(th) < 0.01 && speedAbs < 0.8;

    let contacts = 0;
    for (let i = 0; i < 4; i++) {
      quatRotate(_r, s.q, B.WHEELS[i]); // attach point relative to COM, world space
      const ax = s.p[0] + _r[0], ay = s.p[1] + _r[1], az = s.p[2] + _r[2];
      if (_down[1] > -0.25) { s.comp[i] = approach(s.comp[i], -B.DROOP, 2 * h); continue; } // wheels pointing sideways/up
      const reach = B.REST + B.RADIUS;
      const gy = world.heightAt(ax + _down[0] * reach, az + _down[2] * reach);
      const len = (ay - gy) / -_down[1] - B.RADIUS; // suspension length needed to touch the ground
      if (len > B.REST + B.DROOP) { s.comp[i] = approach(s.comp[i], -B.DROOP, 3 * h); continue; }
      const comp = B.REST - len;
      const rate = (comp - s.comp[i]) / h; // + = compressing
      s.comp[i] = comp;
      let Fs = B.K * comp + B.C * clamp(rate, -6, 6);
      if (comp > B.TRAVEL) Fs += B.K_BUMP * (comp - B.TRAVEL);
      if (Fs <= 0) continue;
      Fs = Math.min(Fs, B.MASS * GRAV * 6);
      contacts |= 1 << i;

      // contact point and ground frame
      const cx = ax + _down[0] * (len + B.RADIUS), cz = az + _down[2] * (len + B.RADIUS);
      world.normalAt(cx, cz, _n, 0.8);
      _a[0] = cx - s.p[0]; _a[1] = gy - s.p[1]; _a[2] = cz - s.p[2];
      // wheel heading: front wheels steer
      const st = i < 2 ? s.steer : 0;
      const cs = Math.cos(st), sn = Math.sin(st);
      _f[0] = _fwd[0] * cs + _left[0] * sn; _f[1] = _fwd[1] * cs + _left[1] * sn; _f[2] = _fwd[2] * cs + _left[2] * sn;
      // project onto the ground plane
      const fn = v3dot(_f, _n);
      _f[0] -= _n[0] * fn; _f[1] -= _n[1] * fn; _f[2] -= _n[2] * fn;
      const fl = v3len(_f) || 1;
      _f[0] /= fl; _f[1] /= fl; _f[2] /= fl;
      v3cross(_l, _n, _f); // lateral (left) on the ground plane... n x f
      // velocity of the contact point
      v3cross(_vp, s.w, _a);
      _vp[0] += s.v[0]; _vp[1] += s.v[1]; _vp[2] += s.v[2];
      const vf = v3dot(_vp, _f), vl = v3dot(_vp, _l);

      const surf = world.surfaceAt(cx, cz);
      const mu = MU[surf] ?? 0.85;
      const share = B.MASS / 4;
      let Flat = -vl * share * B.LAT_GRIP;
      let Flong = 0;
      if (i >= 2) Flong += (drive * B.ENGINE) / 2;
      if (brake > 0) Flong += -Math.sign(vf) * Math.min((brake * B.BRAKE) / 4, (Math.abs(vf) * share) / h);
      else if (parked) Flong += -vf * share * 9;
      Flong += -vf * B.ROLL_RES * (surf === SURF.WATER ? 5 : surf === SURF.MUD ? 2.2 : surf === SURF.SAND ? 1.5 : 1) * 0.25;
      // friction circle
      const cap = mu * Fs;
      const mag = Math.hypot(Flat, Flong);
      if (mag > cap) { Flat *= cap / mag; Flong *= cap / mag; }
      _t[0] = _n[0] * Fs + _f[0] * Flong + _l[0] * Flat;
      _t[1] = _n[1] * Fs + _f[1] * Flong + _l[1] * Flat;
      _t[2] = _n[2] * Fs + _f[2] * Flong + _l[2] * Flat;
      // apply tyre forces a little above the contact patch: tames roll without hiding it
      _a[1] += 0.18;
      addForceAt(_t, _a, force, torque);
    }
    s.contact = contacts;

    // chassis touching the ground (rollovers, nose-dives)
    for (let i = 0; i < HULL.length; i++) {
      quatRotate(_r, s.q, HULL[i]);
      const px = s.p[0] + _r[0], py = s.p[1] + _r[1], pz = s.p[2] + _r[2];
      const gy = world.heightAt(px, pz);
      const depth = gy - py;
      if (depth <= 0) continue;
      world.normalAt(px, pz, _n, 0.8);
      v3cross(_vp, s.w, _r);
      _vp[0] += s.v[0]; _vp[1] += s.v[1]; _vp[2] += s.v[2];
      const vn = v3dot(_vp, _n);
      const Fn = Math.max(0, 70000 * Math.min(depth, 0.5) - 5200 * vn);
      // sliding friction
      _t[0] = _vp[0] - _n[0] * vn; _t[1] = _vp[1] - _n[1] * vn; _t[2] = _vp[2] - _n[2] * vn;
      const vt = v3len(_t);
      const Ff = vt > 1e-4 ? Math.min(0.75 * Fn, (vt * B.MASS * 0.25) / h) / vt : 0;
      _t[0] = _n[0] * Fn - _t[0] * Ff; _t[1] = _n[1] * Fn - _t[1] * Ff; _t[2] = _n[2] * Fn - _t[2] * Ff;
      addForceAt(_t, _r, force, torque);
    }

    // air drag; water drags hard
    const sp = v3len(s.v);
    let drag = B.DRAG * sp;
    if (s.p[1] - 0.6 < WATER_Y && world.waterDepthAt(s.p[0], s.p[2]) > 0.5) drag += 900;
    force[0] -= s.v[0] * drag; force[1] -= s.v[1] * drag * 0.3; force[2] -= s.v[2] * drag;

    // integrate
    s.v[0] += (force[0] / B.MASS) * h; s.v[1] += (force[1] / B.MASS) * h; s.v[2] += (force[2] / B.MASS) * h;
    quatRotateInv(_t, s.q, torque);
    _t[0] /= B.INERTIA[0]; _t[1] /= B.INERTIA[1]; _t[2] /= B.INERTIA[2];
    quatRotate(_t2, s.q, _t);
    s.w[0] += _t2[0] * h; s.w[1] += _t2[1] * h; s.w[2] += _t2[2] * h;
    const ad = 1 - (contacts ? 1.2 : 0.25) * h; // angular damping
    s.w[0] *= ad; s.w[1] *= ad; s.w[2] *= ad;
    const wl = v3len(s.w);
    if (wl > 9) v3scale(s.w, s.w, 9 / wl);

    // obstacles: three circles along the chassis against vertical prisms
    for (let ci = 0; ci < 3; ci++) {
      quatRotate(_r, s.q, [0, 0, B.BODY_CIRCLES[ci]]);
      const px = s.p[0] + _r[0], pz = s.p[2] + _r[2];
      for (let k = 0; k < _near.length; k++) {
        const c = _near[k];
        if (c.ghost) continue;
        if (s.p[1] - 0.55 > c.baseY + c.h) continue; // sailing over it
        let nx = 0, nz = 0, pen = 0;
        if (c.k === 0) {
          const dx = px - c.x, dz = pz - c.z, rr = B.BODY_R + c.r;
          const d2 = dx * dx + dz * dz;
          if (d2 >= rr * rr) continue;
          const d = Math.sqrt(d2) || 1e-4;
          nx = dx / d; nz = dz / d; pen = rr - d;
        } else {
          const dx = px - c.x, dz = pz - c.z;
          const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
          const qx = clamp(lx, -c.hx, c.hx), qz = clamp(lz, -c.hz, c.hz);
          let ox = lx - qx, oz = lz - qz;
          const d2 = ox * ox + oz * oz;
          if (d2 >= B.BODY_R * B.BODY_R) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-5) { // centre inside the box
            const ex = c.hx - Math.abs(lx), ez = c.hz - Math.abs(lz);
            if (ex < ez) { ox = Math.sign(lx) || 1; oz = 0; pen = ex + B.BODY_R; } else { ox = 0; oz = Math.sign(lz) || 1; pen = ez + B.BODY_R; }
            d = 1;
          } else pen = B.BODY_R - d;
          const lnx = ox / d, lnz = oz / d;
          nx = lnx * c.c + lnz * c.s; nz = -lnx * c.s + lnz * c.c;
        }
        // positional correction
        s.p[0] += nx * pen * 0.8; s.p[2] += nz * pen * 0.8;
        // velocity of the contact point (planar)
        const vpx = s.v[0] + s.w[1] * _r[2], vpz = s.v[2] - s.w[1] * _r[0];
        const vn = vpx * nx + vpz * nz;
        if (vn < 0) {
          const rxn = _r[2] * nx - _r[0] * nz; // (r x n).y
          const j = (-(1 + 0.18) * vn) / (1 / B.MASS + (rxn * rxn) / B.INERTIA[1]);
          s.v[0] += (nx * j) / B.MASS; s.v[2] += (nz * j) / B.MASS;
          s.w[1] += (rxn * j) / B.INERTIA[1];
          if (-vn > s.hit) s.hit = -vn;
        }
      }
    }

    s.p[0] += s.v[0] * h; s.p[1] += s.v[1] * h; s.p[2] += s.v[2] * h;
    quatIntegrate(s.q, s.w, h);

    // crate accelerometer: felt acceleration = coordinate acceleration + gravity
    quatRotate(_r, s.q, B.CRATE);
    v3cross(_vp, s.w, _r);
    _vp[0] += s.v[0]; _vp[1] += s.v[1]; _vp[2] += s.v[2];
    const k = 1 - Math.exp(-h / B.G_TAU);
    s.af[0] += ((_vp[0] - s.cv[0]) / h - s.af[0]) * k;
    s.af[1] += ((_vp[1] - s.cv[1]) / h + GRAV - s.af[1]) * k;
    s.af[2] += ((_vp[2] - s.cv[2]) / h - s.af[2]) * k;
    s.cv[0] = _vp[0]; s.cv[1] = _vp[1]; s.cv[2] = _vp[2];
    const felt = Math.hypot(s.af[0], s.af[1], s.af[2]) / GRAV;
    s.g = Math.max(0, felt - 1);
    if (s.g > s.gPeak) s.gPeak = s.g;
  }

  // world bounds: the mountains stop you long before this, but never leave the map
  const lim = world.half - 10;
  if (Math.abs(s.p[0]) > lim) { s.p[0] = clamp(s.p[0], -lim, lim); s.v[0] *= -0.2; }
  if (Math.abs(s.p[2]) > lim) { s.p[2] = clamp(s.p[2], -lim, lim); s.v[2] *= -0.2; }

  quatRotate(_fwd, s.q, [0, 0, 1]);
  quatRotate(_upv, s.q, [0, 1, 0]);
  s.up = _upv[1];
  s.speed = v3dot(s.v, _fwd);
  s.spin += (s.speed / B.RADIUS) * dt;
  s.air = s.contact ? 0 : s.air + dt;
  return s;
}

/** Stand the buggy back on its wheels where it lies. */
export function rightBuggy(s, world) {
  const yaw = quatYaw(s.q);
  quatFromYaw(s.q, yaw);
  s.p[1] = world.heightAt(s.p[0], s.p[2]) + BUGGY.REST + BUGGY.RADIUS + 0.25;
  s.v[0] = 0; s.v[1] = 0; s.v[2] = 0; s.w[0] = 0; s.w[1] = 0; s.w[2] = 0;
  s.af[0] = 0; s.af[1] = GRAV; s.af[2] = 0; s.cv[0] = 0; s.cv[1] = 0; s.cv[2] = 0;
  s.g = 0;
}

/** World position of a point given in the buggy's local frame. */
export function buggyPoint(s, local, out = [0, 0, 0]) {
  quatRotate(out, s.q, local);
  return v3add(out, out, s.p);
}
export function buggyYaw(s) { return quatYaw(s.q); }
export { v3addScaled, v3sub };
