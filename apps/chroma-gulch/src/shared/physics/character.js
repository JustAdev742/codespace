// Kinematic character controller. Runs on the server (authoritative) and on the owning
// client (prediction) with identical code and inputs, so it must stay deterministic and
// depend only on (body, input, dt, world, mods).
import { clamp, approachAngle, wrapAngle } from '../math.js';
import { WATER_Y, WORLD_HALF } from '../world.js';

export const CHAR = {
  RADIUS: 0.45,
  HEIGHT: 1.5,
  WALK: 4.6,
  SPRINT: 7.2,
  SNEAK: 2.2,
  CARRY: 3.6, // one egg in arms: no sprinting
  CARRY_HEAVY: 3.1, // two eggs (Tail) or the Golden Egg
  SWIM: 2.4,
  ACCEL: 46,
  DECEL: 38,
  AIR_ACCEL: 10,
  GRAVITY: 27,
  JUMP: 8.3,
  TURN: 14,
  AIM_TURN: 22,
  COYOTE: 0.1,
  JUMP_BUFFER: 0.12,
  MAX_CLIMB: 1.2, // rise/run above this is a wall
  STEP_DOWN: 0.5,
  SWIM_DEPTH: 1.05,
};

export function makeBody(x, z, world, yaw = 0) {
  return { x, y: world.heightAt(x, z), z, vx: 0, vy: 0, vz: 0, yaw, ground: true, coy: 0, jbuf: 0, jheld: false, impact: 0, swim: false };
}

export function copyBody(dst, src) {
  dst.x = src.x; dst.y = src.y; dst.z = src.z;
  dst.vx = src.vx; dst.vy = src.vy; dst.vz = src.vz;
  dst.yaw = src.yaw; dst.ground = src.ground; dst.coy = src.coy; dst.jbuf = src.jbuf; dst.jheld = src.jheld;
  dst.impact = src.impact; dst.swim = src.swim;
  return dst;
}

const _pos = { x: 0, z: 0, hit: null };

/**
 * @param b body (mutated)
 * @param inp { mx, mz, yaw|null, jump, sprint, sneak } - mx/mz is a world-space move vector, length <= 1
 * @param mods { speed, carry (0|1|2), frozen, noJump, slow }
 */
export function stepCharacter(b, inp, dt, world, mods) {
  b.impact = 0;
  let mx = inp.mx, mz = inp.mz;
  let mlen = Math.hypot(mx, mz);
  if (mlen > 1) { mx /= mlen; mz /= mlen; mlen = 1; }
  if (mods.frozen) { mx = 0; mz = 0; mlen = 0; }

  const h0 = world.heightAt(b.x, b.z);
  const depth = WATER_Y - h0;
  b.swim = depth > CHAR.SWIM_DEPTH && world.waterDepthAt(b.x, b.z) > 0;

  // --- target speed ---
  let speed = CHAR.WALK;
  if (mods.carry === 2) speed = CHAR.CARRY_HEAVY;
  else if (mods.carry === 1) speed = CHAR.CARRY;
  else if (inp.sneak) speed = CHAR.SNEAK;
  else if (inp.sprint && b.ground) speed = CHAR.SPRINT;
  if (mods.carry && inp.sneak) speed = Math.min(speed, CHAR.SNEAK);
  if (b.swim) speed = Math.min(speed, CHAR.SWIM);
  else if (depth > 0.3 && world.waterDepthAt(b.x, b.z) > 0) speed *= 0.72; // wading
  speed *= mods.speed ?? 1;

  // --- horizontal velocity ---
  const tx = mx * speed, tz = mz * speed;
  const grounded = b.ground || b.swim;
  const rate = (grounded ? (mlen > 0.01 ? CHAR.ACCEL : CHAR.DECEL) : CHAR.AIR_ACCEL) * dt;
  let dvx = tx - b.vx, dvz = tz - b.vz;
  const dv = Math.hypot(dvx, dvz);
  if (dv > rate) { dvx = (dvx / dv) * rate; dvz = (dvz / dv) * rate; }
  if (grounded || mlen > 0.01) { b.vx += dvx; b.vz += dvz; }

  // --- facing ---
  if (!mods.frozen) {
    if (inp.yaw !== null && inp.yaw !== undefined) b.yaw = approachAngle(b.yaw, inp.yaw, CHAR.AIM_TURN * dt);
    else if (mlen > 0.05) b.yaw = approachAngle(b.yaw, Math.atan2(mx, mz), CHAR.TURN * dt);
    b.yaw = wrapAngle(b.yaw);
  }

  // --- jump (buffered, with coyote time) ---
  const jumpPressed = inp.jump && !b.jheld;
  b.jheld = !!inp.jump;
  b.jbuf = jumpPressed ? CHAR.JUMP_BUFFER : Math.max(0, b.jbuf - dt);
  b.coy = b.ground ? CHAR.COYOTE : Math.max(0, b.coy - dt);
  if (b.jbuf > 0 && b.coy > 0 && !mods.noJump && !mods.frozen && !b.swim) {
    b.vy = CHAR.JUMP;
    b.ground = false;
    b.coy = 0; b.jbuf = 0;
  }

  // --- move horizontally, refusing walls of terrain ---
  let nx = b.x + b.vx * dt, nz = b.z + b.vz * dt;
  const lim = WORLD_HALF - 8;
  nx = clamp(nx, -lim, lim); nz = clamp(nz, -lim, lim);
  if (b.ground) {
    const run = Math.hypot(nx - b.x, nz - b.z);
    if (run > 1e-6) {
      const rise = world.heightAt(nx, nz) - b.y;
      if (rise > run * CHAR.MAX_CLIMB + 0.02) {
        // too steep: try sliding along each axis, else stay put
        const rx = world.heightAt(nx, b.z) - b.y, rz = world.heightAt(b.x, nz) - b.y;
        const okx = rx <= Math.abs(nx - b.x) * CHAR.MAX_CLIMB + 0.02;
        const okz = rz <= Math.abs(nz - b.z) * CHAR.MAX_CLIMB + 0.02;
        if (okx && (!okz || rx <= rz)) { nz = b.z; b.vz = 0; }
        else if (okz) { nx = b.x; b.vx = 0; }
        else { nx = b.x; nz = b.z; b.vx = 0; b.vz = 0; }
      }
    }
  }
  _pos.x = nx; _pos.z = nz;
  world.resolveCircle(_pos, CHAR.RADIUS, b.y);
  if (_pos.hit) {
    // kill velocity into the obstacle so we do not jitter against it
    const px = _pos.x - nx, pz = _pos.z - nz;
    const pl = Math.hypot(px, pz);
    if (pl > 1e-6) {
      const into = (b.vx * px + b.vz * pz) / pl;
      if (into < 0) { b.vx -= (px / pl) * into; b.vz -= (pz / pl) * into; }
    }
  }
  b.x = _pos.x; b.z = _pos.z;
  if (mods.arena) {
    // a fight has a ring: nobody strolls out of it
    const ax = b.x - mods.arena[0], az = b.z - mods.arena[1], ad = Math.hypot(ax, az);
    if (ad > mods.arena[2]) { b.x = mods.arena[0] + (ax / ad) * mods.arena[2]; b.z = mods.arena[1] + (az / ad) * mods.arena[2]; }
  }

  // --- vertical ---
  const h = world.heightAt(b.x, b.z);
  const floor = world.waterDepthAt(b.x, b.z) > CHAR.SWIM_DEPTH ? WATER_Y - CHAR.SWIM_DEPTH : h;
  if (b.ground) {
    if (b.y - floor > CHAR.STEP_DOWN) {
      b.ground = false; // walked off a ledge
      b.vy = 0;
    } else {
      b.y = floor; b.vy = 0;
    }
  }
  if (!b.ground) {
    b.vy -= CHAR.GRAVITY * dt;
    b.y += b.vy * dt;
    if (b.y <= floor) {
      b.impact = floor > h + 0.01 ? 0 : -b.vy; // landing in deep water is soft
      b.y = floor; b.vy = 0; b.ground = true;
    }
  }
  return b;
}
