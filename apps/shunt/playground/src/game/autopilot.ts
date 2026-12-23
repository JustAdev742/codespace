// Drives the handling course. Two uses: demo laps, and measuring whether the car can be
// driven with a keyboard. The `keys` style may only press or release keys, sees the road
// `delay` seconds late and cannot change its mind faster than a person can.
import type { Controls, Vehicle } from 'shunt-physics';
import { COURSE_HALF, type Sample } from '../world/layout';

export interface Style { keys: boolean; delay: number; grip: number; hold: number }
export const styles: Record<'smooth' | 'keys', Style> = { smooth: { keys: false, delay: 0.08, grip: 0.80, hold: 0 }, keys: { keys: true, delay: 0.18, grip: 0.72, hold: 0.07 } };

export class Autopilot {
  private limit: Float32Array; private at = -1; private queue: { t: number; steer: number; throttle: number; brake: number }[] = []; private time = 0; private last = { steer: 0, throttle: 0, brake: 0, changed: -1 };
  /** Results so far. */
  lap = 0; lapTime = 0; best = 0; offTrack = 0; maxSlip = 0; spins = 0; topSpeed = 0; maxOffset = 0; private started = -1; private spun = false; private progress = 0;

  constructor(private readonly course: Sample[], readonly style: Style) {
    // Speed each point allows: corner grip first, then a backward pass for braking distance.
    const n = course.length, g = style.grip * 9.81, v = (this.limit = new Float32Array(n)), ds = course[1].s - course[0].s;
    for (let i = 0; i < n; ++i) { let k = 0; for (let j = -2; j <= 2; ++j) k += Math.abs(course[(i + j + n) % n].k) / 5; v[i] = Math.min(62, Math.sqrt(g / Math.max(k, 1e-4))); }
    for (let pass = 0; pass < 2; ++pass) for (let i = n - 1; i >= 0; --i) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % n] ** 2 + 2 * g * 0.72 * ds));
  }
  reset(): void { this.at = -1; this.queue.length = 0; this.last = { steer: 0, throttle: 0, brake: 0, changed: -1 }; }

  drive(v: Vehicle, dt: number, out: Partial<Controls>): void {
    const C = this.course, n = C.length, p = v.position, q = v.rotation, fx = 1 - 2 * (q.y * q.y + q.z * q.z), fz = 2 * (q.x * q.z - q.w * q.y), sp = Math.hypot(v.velocity.x, v.velocity.z); this.time += dt;
    let best = this.at < 0 ? 0 : this.at, bd = 1e9; const range = this.at < 0 ? n : 14; for (let j = -4; j < range; ++j) { const i = (((this.at < 0 ? 0 : this.at) + j) % n + n) % n, d = (C[i].x - p.x) ** 2 + (C[i].z - p.z) ** 2; if (d < bd) { bd = d; best = i; } }
    if (this.at >= 0) { let d = best - this.at; if (d < -n / 2) d += n; if (d > n / 2) d -= n; this.progress += d; } this.at = best;
    const c = C[best], off = -(p.x - c.x) * c.tz + (p.z - c.z) * c.tx, slip = sp > 3 ? Math.atan2(v.velocity.z * fx - v.velocity.x * fz, v.velocity.x * fx + v.velocity.z * fz) : 0;
    this.maxSlip = Math.max(this.maxSlip, Math.abs(slip)); this.maxOffset = Math.max(this.maxOffset, Math.abs(off)); this.topSpeed = Math.max(this.topSpeed, sp); if (Math.abs(off) > COURSE_HALF + 1) this.offTrack += dt; const spin = Math.abs(slip) > 1.3; if (spin && !this.spun) ++this.spins; this.spun = spin;
    if (this.started < 0 && sp > 1) { this.started = this.time; this.progress = 0; } if (this.progress >= n) { this.progress -= n; ++this.lap; this.lapTime = this.time - this.started; this.started = this.time; this.best = this.best ? Math.min(this.best, this.lapTime) : this.lapTime; }
    // Aim at a point ahead on the centre line, further ahead at speed.
    const ahead = Math.round((5 + sp * 0.62) / (C[1].s - C[0].s)), a = C[(best + ahead) % n], dx = a.x - p.x, dz = a.z - p.z, along = dx * fx + dz * fz, left = -(-dx * fz + dz * fx), curve = (2 * left) / Math.max(dx * dx + dz * dz, 9), lead = Math.round((sp * 0.16) / (C[1].s - C[0].s));
    const wheel = Math.atan(curve * v.info.wheelbase) * (1 + sp * sp * 0.0011), target = Math.max(-1, Math.min(1, wheel / v.info.steerLock)), want = along > 0 ? this.limit[(best + lead) % n] : 6; let steer = target, throttle = 0, brake = 0; const sliding = Math.abs(slip) > 0.16;
    if (this.style.keys) {
      // Tap the key when the wheels point less into the corner than they should.
      const e = target - v.steer; steer = Math.abs(e) < 0.022 + 0.1 * Math.abs(target) ? (Math.abs(target) > 0.05 ? Math.sign(target) : 0) : Math.sign(e); if (Math.sign(e) !== Math.sign(target) && Math.abs(target) > 0.02) steer = 0; throttle = sp < want - 0.4 ? 1 : 0; brake = sp > want + 1.6 ? 1 : 0;
      // Anyone lifts and steers into a slide once they notice it.
      if (sliding) { throttle = 0; brake = 0; steer = -Math.sign(slip); if (Math.abs(slip) > 1.2) { steer = 0; brake = 1; } }
    } else { throttle = Math.max(0, Math.min(1, (want - sp) * 0.5)); brake = Math.max(0, Math.min(1, (sp - want - 0.4) * 0.22)); }
    this.queue.push({ t: this.time + this.style.delay, steer, throttle, brake }); while (this.queue.length > 1 && this.queue[1].t <= this.time) this.queue.shift(); const s = this.queue[0]; if (s.t > this.time) { Object.assign(out, { steer: 0, throttle: 0, brake: 0 }); return; }
    if (this.time - this.last.changed >= this.style.hold && (s.steer !== this.last.steer || s.throttle !== this.last.throttle || s.brake !== this.last.brake)) this.last = { steer: s.steer, throttle: s.throttle, brake: s.brake, changed: this.time };
    out.steer = this.last.steer; out.throttle = this.last.throttle; out.brake = this.last.brake; out.handbrake = 0;
  }
}
