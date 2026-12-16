import type { PlayerSnapshot, VehicleSnapshot } from '../core/contracts';
import { PLAYER_STRIDE, emptyPlayer, emptyVehicle, type EntityFrame, type SnapshotDecoder } from '../../shared/net/snapshot';

/**
 * Snapshot interpolation buffer for one remote player (pure data, unit-tested).
 *
 * Every decoded snapshot that contains the player adds a sample stamped with the snapshot's
 * server tick time. Remote players are drawn at SnapshotTimeline.renderTime(), about 100 ms
 * behind the newest snapshot, by interpolating between the two samples around that time:
 * position and velocity linearly, heading along the shortest arc, a vehicle's rotation by
 * normalised quaternion lerp; discrete state (mode, weapon, flags) comes from the older
 * sample. When packets are late or lost and the render time passes the newest sample, the
 * state is extrapolated along the last velocity for at most `maxExtrapolationMs`, then held.
 *
 * Far players are refreshed only every few snapshots (server interest management repeats
 * their previous state in between). A sample whose raw quantised state equals the previous
 * one is therefore not added, so interpolation runs between real updates instead of
 * stopping and jumping.
 *
 * No allocation per sample: a fixed ring of preallocated snapshots, filled in place by the
 * decoder.
 */

export const HISTORY = 32;

interface Sample {
  t: number;
  raw: Int32Array;
  snap: PlayerSnapshot;
}

export class RemoteHistory {
  readonly #ring: Sample[] = [];
  #head = 0;
  #count = 0;
  /** Local time (ms) of the last snapshot that contained this player. */
  lastSeenMs = 0;
  /** True when the last sample() call extrapolated (lost or late packets). */
  extrapolating = false;

  constructor(readonly maxExtrapolationMs = 250) {
    for (let i = 0; i < HISTORY; i++) this.#ring.push({ t: 0, raw: new Int32Array(PLAYER_STRIDE), snap: emptyPlayer() });
  }

  get count(): number {
    return this.#count;
  }

  /** Newest sample time, or -Infinity. */
  get newestTime(): number {
    return this.#count ? this.#at(this.#count - 1).t : -Infinity;
  }

  clear(): void {
    this.#count = 0;
    this.#head = 0;
  }

  /** Add player `index` of `frame` (decoded by `decoder`) at server time `t`. */
  push(decoder: SnapshotDecoder, frame: EntityFrame, index: number, t: number, nowMs: number): void {
    this.lastSeenMs = nowMs;
    const off = index * PLAYER_STRIDE;
    const src = frame.pState;
    if (this.#count > 0) {
      const last = this.#at(this.#count - 1);
      if (t <= last.t) return;
      let same = true;
      for (let k = 0; k < PLAYER_STRIDE; k++) {
        if (last.raw[k] !== src[off + k]) {
          same = false;
          break;
        }
      }
      if (same && (last.snap.velocity.x !== 0 || last.snap.velocity.z !== 0 || last.snap.velocity.y !== 0)) return;
    }
    const slot = this.#next();
    slot.t = t;
    for (let k = 0; k < PLAYER_STRIDE; k++) slot.raw[k] = src[off + k]!;
    decoder.readPlayer(frame, index, slot.snap);
  }

  /** Add a decoded state directly (tests, local echo). */
  pushState(s: PlayerSnapshot, t: number): void {
    if (this.#count > 0 && t <= this.#at(this.#count - 1).t) return;
    const slot = this.#next();
    slot.t = t;
    slot.raw.fill(0);
    copyPlayer(s, slot.snap);
  }

  /**
   * Write the state at server time `t` into `out` (its vehicle object is reused). Returns
   * false when there is no sample yet.
   */
  sample(t: number, out: PlayerSnapshot): boolean {
    const n = this.#count;
    if (n === 0) return false;
    const newest = this.#at(n - 1);
    if (t >= newest.t) {
      const dt = Math.min(t - newest.t, this.maxExtrapolationMs) / 1000;
      this.extrapolating = t > newest.t;
      copyPlayer(newest.snap, out);
      out.position.x += newest.snap.velocity.x * dt;
      out.position.y += newest.snap.velocity.y * dt;
      out.position.z += newest.snap.velocity.z * dt;
      if (out.vehicle && newest.snap.vehicle) {
        const v = newest.snap.vehicle;
        out.vehicle.position.x += v.velocity.x * dt;
        out.vehicle.position.y += v.velocity.y * dt;
        out.vehicle.position.z += v.velocity.z * dt;
      }
      return true;
    }
    this.extrapolating = false;
    const oldest = this.#at(0);
    if (t <= oldest.t) {
      copyPlayer(oldest.snap, out);
      return true;
    }
    // newest sample at or before t (binary search over the ring order)
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.#at(mid).t <= t) lo = mid;
      else hi = mid - 1;
    }
    const a = this.#at(lo);
    const b = this.#at(lo + 1);
    const k = (t - a.t) / (b.t - a.t);
    lerpPlayer(a.snap, b.snap, k, out);
    return true;
  }

  #at(i: number): Sample {
    return this.#ring[(this.#head + i) % HISTORY]!;
  }

  #next(): Sample {
    if (this.#count < HISTORY) {
      const s = this.#at(this.#count);
      this.#count++;
      return s;
    }
    const s = this.#ring[this.#head]!;
    this.#head = (this.#head + 1) % HISTORY;
    return s;
  }
}

/** Shortest signed angle from a to b (radians). */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function copyPlayer(s: PlayerSnapshot, out: PlayerSnapshot): void {
  out.position.x = s.position.x;
  out.position.y = s.position.y;
  out.position.z = s.position.z;
  out.heading = s.heading;
  out.velocity.x = s.velocity.x;
  out.velocity.y = s.velocity.y;
  out.velocity.z = s.velocity.z;
  out.mode = s.mode;
  out.gait = s.gait;
  out.crouched = s.crouched;
  out.aiming = s.aiming;
  out.weapon = s.weapon;
  out.health = s.health;
  out.armor = s.armor;
  if (s.vehicle) {
    const v = out.vehicle ?? emptyVehicle();
    copyVehicle(s.vehicle, v);
    out.vehicle = v;
  } else out.vehicle = null;
}

function copyVehicle(s: VehicleSnapshot, o: VehicleSnapshot): void {
  o.netId = s.netId;
  o.modelId = s.modelId;
  o.seat = s.seat;
  o.position.x = s.position.x;
  o.position.y = s.position.y;
  o.position.z = s.position.z;
  o.rotation[0] = s.rotation[0];
  o.rotation[1] = s.rotation[1];
  o.rotation[2] = s.rotation[2];
  o.rotation[3] = s.rotation[3];
  o.velocity.x = s.velocity.x;
  o.velocity.y = s.velocity.y;
  o.velocity.z = s.velocity.z;
  o.steer = s.steer;
  o.throttle = s.throttle;
  o.brake = s.brake;
  o.rpm = s.rpm;
  o.lights = s.lights;
  o.siren = s.siren;
  o.damage = s.damage;
  o.tuning = s.tuning;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

function lerpPlayer(a: PlayerSnapshot, b: PlayerSnapshot, k: number, out: PlayerSnapshot): void {
  copyPlayer(a, out);
  out.position.x = lerp(a.position.x, b.position.x, k);
  out.position.y = lerp(a.position.y, b.position.y, k);
  out.position.z = lerp(a.position.z, b.position.z, k);
  out.heading = a.heading + angleDelta(a.heading, b.heading) * k;
  out.velocity.x = lerp(a.velocity.x, b.velocity.x, k);
  out.velocity.y = lerp(a.velocity.y, b.velocity.y, k);
  out.velocity.z = lerp(a.velocity.z, b.velocity.z, k);
  out.gait = lerp(a.gait, b.gait, k);
  out.health = lerp(a.health, b.health, k);
  out.armor = lerp(a.armor, b.armor, k);
  const va = a.vehicle;
  const vb = b.vehicle;
  const vo = out.vehicle;
  if (va && vb && vo && va.netId === vb.netId) {
    vo.position.x = lerp(va.position.x, vb.position.x, k);
    vo.position.y = lerp(va.position.y, vb.position.y, k);
    vo.position.z = lerp(va.position.z, vb.position.z, k);
    vo.velocity.x = lerp(va.velocity.x, vb.velocity.x, k);
    vo.velocity.y = lerp(va.velocity.y, vb.velocity.y, k);
    vo.velocity.z = lerp(va.velocity.z, vb.velocity.z, k);
    vo.steer = lerp(va.steer, vb.steer, k);
    vo.throttle = lerp(va.throttle, vb.throttle, k);
    vo.rpm = lerp(va.rpm, vb.rpm, k);
    // normalised lerp along the shorter arc
    const qa = va.rotation;
    const qb = vb.rotation;
    const dot = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
    const s = dot < 0 ? -1 : 1;
    let x = lerp(qa[0], qb[0] * s, k);
    let y = lerp(qa[1], qb[1] * s, k);
    let z = lerp(qa[2], qb[2] * s, k);
    let w = lerp(qa[3], qb[3] * s, k);
    const len = Math.hypot(x, y, z, w) || 1;
    x /= len;
    y /= len;
    z /= len;
    w /= len;
    vo.rotation[0] = x;
    vo.rotation[1] = y;
    vo.rotation[2] = z;
    vo.rotation[3] = w;
  }
}
