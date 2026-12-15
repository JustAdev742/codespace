import type { PlayerSnapshot, VehicleSnapshot } from '../../client/core/contracts';
import { ByteReader, ByteWriter, ProtocolError } from './bytes';
import { MsgType } from './protocol';
import {
  dqGait, dqHeading, dqPos, dqRpm, dqSigned, dqUnit, dqVel,
  packQuat, qGait, qHeading, qPos, qRpm, qSigned, qUnit, qVel, unpackQuat,
} from './quant';
import { PLAYER_FLAG_AIMING, PLAYER_FLAG_CROUCHED, PLAYER_MODES, VEHICLE_FLAG_LIGHTS, VEHICLE_FLAG_SIREN, modeIndex } from './snapshot';

/**
 * Move: the client's predicted state, sent at the snapshot rate (client -> server).
 *
 * Movement is client-predicted and server-validated: the client simulates its own character
 * (and the vehicle it drives) with full local physics and reports the result; the server
 * checks it against physical limits and world bounds and either accepts it as authoritative
 * or answers with a Correction. Health, armor, inventory and ownership are never taken from
 * the client.
 *
 * Wire layout (after the type byte), all positions in cm, velocities in cm/s:
 *   varu seq | varu clientTimeMs (u32, wraps) | varu ackSnapshot | varu correctionAck | u8 flags
 *   vari x y z | u16 heading | vari vx vy vz | u8 mode gait pflags
 *   [flags&1] weapon: varu byteLength (0 = unarmed) + utf8
 *   [flags&2] vehicle (driver only): vari x y z | u32 rot | vari vx vy vz | u8 steer throttle brake rpm vflags damage
 * About 25 bytes on foot and 48 bytes driving.
 */

const F_WEAPON = 1;
const F_VEHICLE = 2;
const MAX_WEAPON_BYTES = 48;

export interface MoveState {
  seq: number;
  clientTime: number;
  ackSnapshot: number;
  correctionAck: number;
  // player, quantised
  x: number; y: number; z: number;
  heading: number;
  vx: number; vy: number; vz: number;
  mode: number;
  gait: number;
  flags: number;
  /** undefined = unchanged since the previous Move; null = unarmed. */
  weapon: string | null | undefined;
  hasVehicle: boolean;
  // vehicle, quantised (valid when hasVehicle)
  vX: number; vY: number; vZ: number;
  vRot: number;
  vVx: number; vVy: number; vVz: number;
  vSteer: number; vThrottle: number; vBrake: number; vRpm: number;
  vFlags: number;
  vDamage: number;
}

export function emptyMove(): MoveState {
  return {
    seq: 0, clientTime: 0, ackSnapshot: 0, correctionAck: 0,
    x: 0, y: 0, z: 0, heading: 0, vx: 0, vy: 0, vz: 0, mode: 0, gait: 0, flags: 0, weapon: undefined,
    hasVehicle: false, vX: 0, vY: 0, vZ: 0, vRot: 0, vVx: 0, vVy: 0, vVz: 0, vSteer: 127, vThrottle: 0, vBrake: 0, vRpm: 0, vFlags: 0, vDamage: 0,
  };
}

/** Fill a MoveState from the local player's snapshot (client side). */
export function moveFromSnapshot(s: PlayerSnapshot, out: MoveState, includeWeapon: boolean, drivingVehicle: VehicleSnapshot | null): MoveState {
  out.x = qPos(s.position.x);
  out.y = qPos(s.position.y);
  out.z = qPos(s.position.z);
  out.heading = qHeading(s.heading);
  out.vx = qVel(s.velocity.x);
  out.vy = qVel(s.velocity.y);
  out.vz = qVel(s.velocity.z);
  out.mode = modeIndex(s.mode);
  out.gait = qGait(s.gait);
  out.flags = (s.crouched ? PLAYER_FLAG_CROUCHED : 0) | (s.aiming ? PLAYER_FLAG_AIMING : 0);
  out.weapon = includeWeapon ? s.weapon : undefined;
  out.hasVehicle = drivingVehicle !== null;
  if (drivingVehicle) {
    const v = drivingVehicle;
    out.vX = qPos(v.position.x);
    out.vY = qPos(v.position.y);
    out.vZ = qPos(v.position.z);
    out.vRot = packQuat(v.rotation[0], v.rotation[1], v.rotation[2], v.rotation[3]);
    out.vVx = qVel(v.velocity.x);
    out.vVy = qVel(v.velocity.y);
    out.vVz = qVel(v.velocity.z);
    out.vSteer = qSigned(v.steer);
    out.vThrottle = qUnit(v.throttle);
    out.vBrake = qUnit(v.brake);
    out.vRpm = qRpm(v.rpm);
    out.vFlags = (v.lights ? VEHICLE_FLAG_LIGHTS : 0) | (v.siren ? VEHICLE_FLAG_SIREN : 0);
    out.vDamage = qUnit(v.damage);
  }
  return out;
}

export function encodeMove(w: ByteWriter, m: MoveState): ByteWriter {
  w.u8(MsgType.Move);
  w.varu(m.seq).varu(m.clientTime >>> 0).varu(m.ackSnapshot).varu(m.correctionAck);
  w.u8((m.weapon !== undefined ? F_WEAPON : 0) | (m.hasVehicle ? F_VEHICLE : 0));
  w.vari(m.x).vari(m.y).vari(m.z).u16(m.heading).vari(m.vx).vari(m.vy).vari(m.vz);
  w.u8(m.mode).u8(m.gait).u8(m.flags);
  if (m.weapon !== undefined) {
    if (m.weapon === null) w.varu(0);
    else w.str(m.weapon);
  }
  if (m.hasVehicle) {
    w.vari(m.vX).vari(m.vY).vari(m.vZ).u32(m.vRot >>> 0).vari(m.vVx).vari(m.vVy).vari(m.vVz);
    w.u8(m.vSteer).u8(m.vThrottle).u8(m.vBrake).u8(m.vRpm).u8(m.vFlags).u8(m.vDamage);
  }
  return w;
}

const POS_MAX = 2 ** 30;
const VEL_MAX = 100_000;

/** Decode a Move message (with its type byte) into `out`. Throws ProtocolError if malformed. */
export function decodeMove(bytes: Uint8Array, out: MoveState): MoveState {
  if (bytes.length > 256) throw new ProtocolError('too_large', 'move too large');
  const r = new ByteReader(bytes, 1);
  out.seq = r.varuMax(2 ** 32 - 1, 'seq');
  out.clientTime = r.varuMax(2 ** 32 - 1, 'clientTime');
  out.ackSnapshot = r.varuMax(2 ** 32 - 1, 'ackSnapshot');
  out.correctionAck = r.varuMax(2 ** 32 - 1, 'correctionAck');
  const flags = r.u8();
  if (flags & ~(F_WEAPON | F_VEHICLE)) throw new ProtocolError('bad_flags');
  out.x = bounded(r.vari(), POS_MAX);
  out.y = bounded(r.vari(), POS_MAX);
  out.z = bounded(r.vari(), POS_MAX);
  out.heading = r.u16();
  out.vx = bounded(r.vari(), VEL_MAX);
  out.vy = bounded(r.vari(), VEL_MAX);
  out.vz = bounded(r.vari(), VEL_MAX);
  out.mode = r.u8();
  if (out.mode >= PLAYER_MODES.length) throw new ProtocolError('bad_mode');
  out.gait = r.u8();
  out.flags = r.u8();
  if (out.flags & ~(PLAYER_FLAG_CROUCHED | PLAYER_FLAG_AIMING)) throw new ProtocolError('bad_flags');
  if (flags & F_WEAPON) {
    const s = r.str(MAX_WEAPON_BYTES);
    out.weapon = s.length === 0 ? null : s;
  } else out.weapon = undefined;
  out.hasVehicle = (flags & F_VEHICLE) !== 0;
  if (out.hasVehicle) {
    out.vX = bounded(r.vari(), POS_MAX);
    out.vY = bounded(r.vari(), POS_MAX);
    out.vZ = bounded(r.vari(), POS_MAX);
    out.vRot = r.u32();
    out.vVx = bounded(r.vari(), VEL_MAX);
    out.vVy = bounded(r.vari(), VEL_MAX);
    out.vVz = bounded(r.vari(), VEL_MAX);
    out.vSteer = r.u8();
    if (out.vSteer > 254) throw new ProtocolError('bad_steer');
    out.vThrottle = r.u8();
    out.vBrake = r.u8();
    out.vRpm = r.u8();
    out.vFlags = r.u8();
    if (out.vFlags & ~(VEHICLE_FLAG_LIGHTS | VEHICLE_FLAG_SIREN)) throw new ProtocolError('bad_flags');
    out.vDamage = r.u8();
  }
  r.expectEnd();
  return out;
}

function bounded(v: number, max: number): number {
  if (v > max || v < -max) throw new ProtocolError('range', 'value out of range');
  return v;
}

/** Dequantised view helpers for server-side validation. */
export const moveMetres = {
  x: (m: MoveState) => dqPos(m.x),
  y: (m: MoveState) => dqPos(m.y),
  z: (m: MoveState) => dqPos(m.z),
  heading: (m: MoveState) => dqHeading(m.heading),
  speed: (m: MoveState) => Math.hypot(dqVel(m.vx), dqVel(m.vy), dqVel(m.vz)),
  gait: (m: MoveState) => dqGait(m.gait),
};

/** Fill a VehicleSnapshot's dynamic fields from a Move's vehicle block (server side). */
export function vehicleFromMove(m: MoveState, out: VehicleSnapshot): VehicleSnapshot {
  out.position.x = dqPos(m.vX);
  out.position.y = dqPos(m.vY);
  out.position.z = dqPos(m.vZ);
  unpackQuat(m.vRot >>> 0, out.rotation);
  out.velocity.x = dqVel(m.vVx);
  out.velocity.y = dqVel(m.vVy);
  out.velocity.z = dqVel(m.vVz);
  out.steer = dqSigned(m.vSteer);
  out.throttle = dqUnit(m.vThrottle);
  out.brake = dqUnit(m.vBrake);
  out.rpm = dqRpm(m.vRpm);
  out.lights = (m.vFlags & VEHICLE_FLAG_LIGHTS) !== 0;
  out.siren = (m.vFlags & VEHICLE_FLAG_SIREN) !== 0;
  return out;
}
