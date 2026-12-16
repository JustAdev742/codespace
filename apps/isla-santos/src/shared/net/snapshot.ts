import type { PlayerMode, PlayerSnapshot, VehicleSnapshot } from '../../client/core/contracts';
import { ByteReader, ByteWriter, ProtocolError } from './bytes';
import {
  dqGait, dqHeading, dqPos, dqRpm, dqSigned, dqUnit, dqVel, dqVital, headingDelta,
  qGait, qHeading, qPos, qRpm, qSigned, qUnit, qVel, qVital, packQuat, unpackQuat,
} from './quant';

/**
 * Quantised entity state and the delta-compressed world snapshot (S2C Snapshot).
 *
 * Model (Quake 3 style, adapted for a reliable transport):
 * - Every replicated entity has a fixed-layout integer state (PF / VF below) produced once per
 *   server tick by quantising the authoritative state.
 * - For each client the server builds a frame: the sorted set of entities that client is
 *   interested in, with their integer states. The frame is encoded as a delta against a
 *   baseline frame the client already holds and names that baseline's seq. The game server
 *   uses the last frame it SENT to that client: a WebSocket is reliable and ordered, so the
 *   client has always decoded it before the next one arrives (a snapshot skipped because of
 *   backpressure is simply not a baseline). Entities absent from the baseline are sent in
 *   full (delta from zero), changed entities send only changed field groups
 *   (positions/velocities as zigzag varint differences), and entities that left the frame
 *   are listed as removed. Unchanged entities cost nothing. The client echoes the newest
 *   decoded seq in Move.ackSnapshot (diagnostics, and what an unreliable transport would
 *   need to pick acknowledged baselines).
 * - Strings (weapon ids, vehicle model ids, tuning JSON) are interned in a per-session table;
 *   a frame carries the definitions of ids the client has not been sent yet.
 *
 * The client keeps a ring of decoded frames so any recent baseline can be rebuilt.
 */

export const PLAYER_MODES = ['onfoot', 'vehicle', 'swimming', 'falling', 'ragdoll', 'dead'] as const satisfies readonly PlayerMode[];
// Compile-time guarantee that PLAYER_MODES lists every PlayerMode.
const _modesComplete: Exclude<PlayerMode, (typeof PLAYER_MODES)[number]> extends never ? true : never = true;
void _modesComplete;

export function modeIndex(mode: PlayerMode): number {
  const i = PLAYER_MODES.indexOf(mode as (typeof PLAYER_MODES)[number]);
  if (i < 0) throw new ProtocolError('bad_mode', mode);
  return i;
}

/** Player state slots. */
export const PF = { X: 0, Y: 1, Z: 2, HEADING: 3, VX: 4, VY: 5, VZ: 6, MODE: 7, GAIT: 8, FLAGS: 9, WEAPON: 10, HEALTH: 11, ARMOR: 12, VEHICLE: 13, SEAT: 14 } as const;
export const PLAYER_STRIDE = 15;
/** Vehicle state slots. ROT holds a packed u32 quaternion (stored as int32; read with >>> 0). */
export const VF = { MODEL: 0, X: 1, Y: 2, Z: 3, ROT: 4, VX: 5, VY: 6, VZ: 7, STEER: 8, THROTTLE: 9, BRAKE: 10, RPM: 11, FLAGS: 12, DAMAGE: 13, TUNING: 14 } as const;
export const VEHICLE_STRIDE = 15;

export const PLAYER_FLAG_CROUCHED = 1;
export const PLAYER_FLAG_AIMING = 2;
export const VEHICLE_FLAG_LIGHTS = 1;
export const VEHICLE_FLAG_SIREN = 2;

// Field groups (bits of an entity's change mask).
const PG_POS = 1, PG_HEADING = 2, PG_VEL = 4, PG_STATE = 8, PG_WEAPON = 16, PG_VITALS = 32, PG_VEHICLE = 64;
const PG_ALL = 127;
const VG_MODEL = 1, VG_POS = 2, VG_ROT = 4, VG_VEL = 8, VG_CTRL = 16, VG_FLAGS = 32, VG_TUNING = 64;
const VG_ALL = 127;

/** Hard limits a decoder enforces (a frame exceeding them is malformed). */
export const SNAPSHOT_LIMITS = {
  maxPlayers: 512,
  maxVehicles: 2048,
  maxStringsPerFrame: 256,
  maxStringBytes: 4096,
  maxStringId: 1 << 20,
  maxEntityId: 2 ** 31 - 1,
} as const;

/** The integer form of a vehicle netId ("17" -> 17). Online vehicle netIds are server-assigned decimal integers. */
export function netIdToInt(netId: string): number {
  const n = Number(netId);
  if (!Number.isInteger(n) || n <= 0 || n > SNAPSHOT_LIMITS.maxEntityId) throw new ProtocolError('bad_net_id', netId);
  return n;
}

/** Interns strings to small integer ids (0 is reserved for null). */
export interface StringInterner {
  intern(s: string): number;
}

/** Quantise a PlayerSnapshot into `out` at `off`. `vehicleNetId` and vitals are written as given. */
export function quantisePlayer(s: PlayerSnapshot, strings: StringInterner, out: Int32Array, off = 0): void {
  out[off + PF.X] = qPos(s.position.x);
  out[off + PF.Y] = qPos(s.position.y);
  out[off + PF.Z] = qPos(s.position.z);
  out[off + PF.HEADING] = qHeading(s.heading);
  out[off + PF.VX] = qVel(s.velocity.x);
  out[off + PF.VY] = qVel(s.velocity.y);
  out[off + PF.VZ] = qVel(s.velocity.z);
  out[off + PF.MODE] = modeIndex(s.mode);
  out[off + PF.GAIT] = qGait(s.gait);
  out[off + PF.FLAGS] = (s.crouched ? PLAYER_FLAG_CROUCHED : 0) | (s.aiming ? PLAYER_FLAG_AIMING : 0);
  out[off + PF.WEAPON] = s.weapon === null ? 0 : strings.intern(s.weapon);
  out[off + PF.HEALTH] = qVital(s.health);
  out[off + PF.ARMOR] = qVital(s.armor);
  out[off + PF.VEHICLE] = s.vehicle ? netIdToInt(s.vehicle.netId) : 0;
  out[off + PF.SEAT] = s.vehicle ? s.vehicle.seat & 0xff : 0;
}

/** Quantise a VehicleSnapshot (its seat is per-occupant and lives in the player state). */
export function quantiseVehicle(s: VehicleSnapshot, strings: StringInterner, tuningJson: string | null, out: Int32Array, off = 0): void {
  out[off + VF.MODEL] = strings.intern(s.modelId);
  out[off + VF.X] = qPos(s.position.x);
  out[off + VF.Y] = qPos(s.position.y);
  out[off + VF.Z] = qPos(s.position.z);
  out[off + VF.ROT] = packQuat(s.rotation[0], s.rotation[1], s.rotation[2], s.rotation[3]) | 0;
  out[off + VF.VX] = qVel(s.velocity.x);
  out[off + VF.VY] = qVel(s.velocity.y);
  out[off + VF.VZ] = qVel(s.velocity.z);
  out[off + VF.STEER] = qSigned(s.steer);
  out[off + VF.THROTTLE] = qUnit(s.throttle);
  out[off + VF.BRAKE] = qUnit(s.brake);
  out[off + VF.RPM] = qRpm(s.rpm);
  out[off + VF.FLAGS] = (s.lights ? VEHICLE_FLAG_LIGHTS : 0) | (s.siren ? VEHICLE_FLAG_SIREN : 0);
  out[off + VF.DAMAGE] = qUnit(s.damage);
  out[off + VF.TUNING] = tuningJson === null ? 0 : strings.intern(tuningJson);
}

/** Canonical JSON of a tuning blob (sorted keys) so equal tunings intern to one id. */
export function tuningToJson(tuning: Record<string, unknown> | null): string | null {
  if (tuning === null) return null;
  return JSON.stringify(tuning, Object.keys(tuning).sort());
}

/**
 * One frame of entity states for one client, entities sorted by ascending id.
 * Arrays grow on demand and are reused between frames.
 */
export class EntityFrame {
  seq = 0;
  baseline = 0;
  tick = 0;
  /** Last client Move seq the server had processed when this frame was built. */
  ackMove = 0;
  pCount = 0;
  pIds: Int32Array;
  pState: Int32Array;
  vCount = 0;
  vIds: Int32Array;
  vState: Int32Array;

  constructor(playerCapacity = 64, vehicleCapacity = 64) {
    this.pIds = new Int32Array(playerCapacity);
    this.pState = new Int32Array(playerCapacity * PLAYER_STRIDE);
    this.vIds = new Int32Array(vehicleCapacity);
    this.vState = new Int32Array(vehicleCapacity * VEHICLE_STRIDE);
  }

  clear(): void {
    this.seq = 0;
    this.baseline = 0;
    this.tick = 0;
    this.ackMove = 0;
    this.pCount = 0;
    this.vCount = 0;
  }

  /** Append a player; ids must be added in ascending order. */
  addPlayer(id: number, src: Int32Array, srcOff: number): void {
    if (this.pCount === this.pIds.length) this.#growPlayers();
    const i = this.pCount++;
    this.pIds[i] = id;
    this.pState.set(src.subarray(srcOff, srcOff + PLAYER_STRIDE), i * PLAYER_STRIDE);
  }

  addVehicle(id: number, src: Int32Array, srcOff: number): void {
    if (this.vCount === this.vIds.length) this.#growVehicles();
    const i = this.vCount++;
    this.vIds[i] = id;
    this.vState.set(src.subarray(srcOff, srcOff + VEHICLE_STRIDE), i * VEHICLE_STRIDE);
  }

  /** Index of player `id` or -1 (binary search). */
  findPlayer(id: number): number {
    return bsearch(this.pIds, this.pCount, id);
  }

  findVehicle(id: number): number {
    return bsearch(this.vIds, this.vCount, id);
  }

  copyFrom(o: EntityFrame): void {
    this.seq = o.seq;
    this.baseline = o.baseline;
    this.tick = o.tick;
    this.ackMove = o.ackMove;
    this.pCount = 0;
    this.vCount = 0;
    for (let i = 0; i < o.pCount; i++) this.addPlayer(o.pIds[i]!, o.pState, i * PLAYER_STRIDE);
    for (let i = 0; i < o.vCount; i++) this.addVehicle(o.vIds[i]!, o.vState, i * VEHICLE_STRIDE);
  }

  #growPlayers(): void {
    const n = this.pIds.length * 2;
    const ids = new Int32Array(n);
    ids.set(this.pIds);
    const st = new Int32Array(n * PLAYER_STRIDE);
    st.set(this.pState);
    this.pIds = ids;
    this.pState = st;
  }

  #growVehicles(): void {
    const n = this.vIds.length * 2;
    const ids = new Int32Array(n);
    ids.set(this.vIds);
    const st = new Int32Array(n * VEHICLE_STRIDE);
    st.set(this.vState);
    this.vIds = ids;
    this.vState = st;
  }
}

function bsearch(arr: Int32Array, n: number, id: number): number {
  let lo = 0, hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = arr[mid]!;
    if (v === id) return mid;
    if (v < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

const ZERO_PLAYER = new Int32Array(PLAYER_STRIDE);
const ZERO_VEHICLE = new Int32Array(VEHICLE_STRIDE);

/** Header fields of an encoded snapshot. */
export interface SnapshotHeader {
  seq: number;
  baseline: number;
  tick: number;
  ackMove: number;
}

/**
 * Collects the string ids a frame needs. The server passes a callback that tells whether the
 * client already knows an id and returns its text otherwise.
 */
export interface StringSource {
  /** Text of `id` if the client has not been sent it yet (and marks it sent), else null. */
  takeUnsent(id: number): string | null;
}

const playerRemovedScratch = new ByteWriter(256);
const playerUpdateScratch = new ByteWriter(4096);
const vehicleRemovedScratch = new ByteWriter(256);
const vehicleUpdateScratch = new ByteWriter(4096);
const stringIdScratch: number[] = [];
const stringTextScratch: string[] = [];
let activeStrings: StringSource | null = null;

function needString(id: number): void {
  if (id === 0 || activeStrings === null) return;
  const text = activeStrings.takeUnsent(id);
  if (text !== null) {
    stringIdScratch.push(id);
    stringTextScratch.push(text);
  }
}

/**
 * Encode `cur` as a delta against `base` (null = full snapshot) into `w`, prefixed with the
 * message type byte. Returns the number of bytes written.
 *
 * Layout: varu seq | varu baseline (0 = full) | varu tick | varu ackMove
 *   | varu nStrings { varu id, str text }
 *   | varu nRemovedPlayers { varu idGap } | varu nPlayers { varu idGap, varu mask, groups... }
 *   | varu nRemovedVehicles { varu idGap } | varu nVehicles { varu idGap, varu mask, groups... }
 * Ids are strictly ascending and written as gaps (id - previous - 1).
 */
export function encodeSnapshot(w: ByteWriter, msgType: number, cur: EntityFrame, base: EntityFrame | null, strings: StringSource): number {
  const start = w.length;
  stringIdScratch.length = 0;
  stringTextScratch.length = 0;
  activeStrings = strings;
  const nRemovedP = writeRemoved(playerRemovedScratch.reset(), base ? base.pIds : null, base ? base.pCount : 0, cur.pIds, cur.pCount);
  const nP = writePlayerUpdates(playerUpdateScratch.reset(), cur, base);
  const nRemovedV = writeRemoved(vehicleRemovedScratch.reset(), base ? base.vIds : null, base ? base.vCount : 0, cur.vIds, cur.vCount);
  const nV = writeVehicleUpdates(vehicleUpdateScratch.reset(), cur, base);
  activeStrings = null;

  w.u8(msgType);
  w.varu(cur.seq).varu(base ? base.seq : 0).varu(cur.tick).varu(cur.ackMove);
  w.varu(stringIdScratch.length);
  for (let i = 0; i < stringIdScratch.length; i++) w.varu(stringIdScratch[i]!).str(stringTextScratch[i]!);
  w.varu(nRemovedP).bytes(playerRemovedScratch.view());
  w.varu(nP).bytes(playerUpdateScratch.view());
  w.varu(nRemovedV).bytes(vehicleRemovedScratch.view());
  w.varu(nV).bytes(vehicleUpdateScratch.view());
  return w.length - start;
}

function writePlayerUpdates(ew: ByteWriter, cur: EntityFrame, base: EntityFrame | null): number {
  let count = 0;
  let prev = -1;
  let bi = 0;
  const c = cur.pState;
  for (let i = 0; i < cur.pCount; i++) {
    const id = cur.pIds[i]!;
    while (base && bi < base.pCount && base.pIds[bi]! < id) bi++;
    const inBase = !!base && bi < base.pCount && base.pIds[bi] === id;
    const b = inBase ? base!.pState : ZERO_PLAYER;
    const bo = inBase ? bi * PLAYER_STRIDE : 0;
    const co = i * PLAYER_STRIDE;
    let mask = 0;
    if (c[co + PF.X] !== b[bo + PF.X] || c[co + PF.Y] !== b[bo + PF.Y] || c[co + PF.Z] !== b[bo + PF.Z]) mask |= PG_POS;
    if (c[co + PF.HEADING] !== b[bo + PF.HEADING]) mask |= PG_HEADING;
    if (c[co + PF.VX] !== b[bo + PF.VX] || c[co + PF.VY] !== b[bo + PF.VY] || c[co + PF.VZ] !== b[bo + PF.VZ]) mask |= PG_VEL;
    if (c[co + PF.MODE] !== b[bo + PF.MODE] || c[co + PF.GAIT] !== b[bo + PF.GAIT] || c[co + PF.FLAGS] !== b[bo + PF.FLAGS]) mask |= PG_STATE;
    if (c[co + PF.WEAPON] !== b[bo + PF.WEAPON]) mask |= PG_WEAPON;
    if (c[co + PF.HEALTH] !== b[bo + PF.HEALTH] || c[co + PF.ARMOR] !== b[bo + PF.ARMOR]) mask |= PG_VITALS;
    if (c[co + PF.VEHICLE] !== b[bo + PF.VEHICLE] || c[co + PF.SEAT] !== b[bo + PF.SEAT]) mask |= PG_VEHICLE;
    if (inBase && mask === 0) continue;
    ew.varu(id - prev - 1);
    prev = id;
    ew.varu(mask);
    if (mask & PG_POS) ew.vari(c[co + PF.X]! - b[bo + PF.X]!).vari(c[co + PF.Y]! - b[bo + PF.Y]!).vari(c[co + PF.Z]! - b[bo + PF.Z]!);
    if (mask & PG_HEADING) ew.vari(headingDelta(c[co + PF.HEADING]!, b[bo + PF.HEADING]!));
    if (mask & PG_VEL) ew.vari(c[co + PF.VX]! - b[bo + PF.VX]!).vari(c[co + PF.VY]! - b[bo + PF.VY]!).vari(c[co + PF.VZ]! - b[bo + PF.VZ]!);
    if (mask & PG_STATE) ew.u8(c[co + PF.MODE]!).u8(c[co + PF.GAIT]!).u8(c[co + PF.FLAGS]!);
    if (mask & PG_WEAPON) { ew.varu(c[co + PF.WEAPON]!); needString(c[co + PF.WEAPON]!); }
    if (mask & PG_VITALS) ew.varu(c[co + PF.HEALTH]!).varu(c[co + PF.ARMOR]!);
    if (mask & PG_VEHICLE) ew.varu(c[co + PF.VEHICLE]!).u8(c[co + PF.SEAT]!);
    count++;
  }
  return count;
}

function writeVehicleUpdates(ew: ByteWriter, cur: EntityFrame, base: EntityFrame | null): number {
  let count = 0;
  let prev = -1;
  let bi = 0;
  const c = cur.vState;
  for (let i = 0; i < cur.vCount; i++) {
    const id = cur.vIds[i]!;
    while (base && bi < base.vCount && base.vIds[bi]! < id) bi++;
    const inBase = !!base && bi < base.vCount && base.vIds[bi] === id;
    const b = inBase ? base!.vState : ZERO_VEHICLE;
    const bo = inBase ? bi * VEHICLE_STRIDE : 0;
    const co = i * VEHICLE_STRIDE;
    let mask = 0;
    if (c[co + VF.MODEL] !== b[bo + VF.MODEL]) mask |= VG_MODEL;
    if (c[co + VF.X] !== b[bo + VF.X] || c[co + VF.Y] !== b[bo + VF.Y] || c[co + VF.Z] !== b[bo + VF.Z]) mask |= VG_POS;
    if (c[co + VF.ROT] !== b[bo + VF.ROT]) mask |= VG_ROT;
    if (c[co + VF.VX] !== b[bo + VF.VX] || c[co + VF.VY] !== b[bo + VF.VY] || c[co + VF.VZ] !== b[bo + VF.VZ]) mask |= VG_VEL;
    if (c[co + VF.STEER] !== b[bo + VF.STEER] || c[co + VF.THROTTLE] !== b[bo + VF.THROTTLE] || c[co + VF.BRAKE] !== b[bo + VF.BRAKE] || c[co + VF.RPM] !== b[bo + VF.RPM]) mask |= VG_CTRL;
    if (c[co + VF.FLAGS] !== b[bo + VF.FLAGS] || c[co + VF.DAMAGE] !== b[bo + VF.DAMAGE]) mask |= VG_FLAGS;
    if (c[co + VF.TUNING] !== b[bo + VF.TUNING]) mask |= VG_TUNING;
    if (inBase && mask === 0) continue;
    ew.varu(id - prev - 1);
    prev = id;
    ew.varu(mask);
    if (mask & VG_MODEL) { ew.varu(c[co + VF.MODEL]!); needString(c[co + VF.MODEL]!); }
    if (mask & VG_POS) ew.vari(c[co + VF.X]! - b[bo + VF.X]!).vari(c[co + VF.Y]! - b[bo + VF.Y]!).vari(c[co + VF.Z]! - b[bo + VF.Z]!);
    if (mask & VG_ROT) ew.u32(c[co + VF.ROT]! >>> 0);
    if (mask & VG_VEL) ew.vari(c[co + VF.VX]! - b[bo + VF.VX]!).vari(c[co + VF.VY]! - b[bo + VF.VY]!).vari(c[co + VF.VZ]! - b[bo + VF.VZ]!);
    if (mask & VG_CTRL) ew.u8(c[co + VF.STEER]!).u8(c[co + VF.THROTTLE]!).u8(c[co + VF.BRAKE]!).u8(c[co + VF.RPM]!);
    if (mask & VG_FLAGS) ew.u8(c[co + VF.FLAGS]!).u8(c[co + VF.DAMAGE]!);
    if (mask & VG_TUNING) { ew.varu(c[co + VF.TUNING]!); needString(c[co + VF.TUNING]!); }
    count++;
  }
  return count;
}

/** Write ids present in `baseIds` but not in `curIds` (both ascending) as gaps; returns the count. */
function writeRemoved(w: ByteWriter, baseIds: Int32Array | null, baseCount: number, curIds: Int32Array, curCount: number): number {
  let n = 0;
  if (baseIds) {
    let ci = 0;
    let prev = -1;
    for (let i = 0; i < baseCount; i++) {
      const id = baseIds[i]!;
      while (ci < curCount && curIds[ci]! < id) ci++;
      if (ci < curCount && curIds[ci] === id) continue;
      w.varu(id - prev - 1);
      prev = id;
      n++;
    }
  }
  return n;
}

const RING = 64;

/**
 * Client-side decoder: rebuilds frames from deltas, keeps the last RING frames as possible
 * baselines, owns the string table and the parsed tuning cache.
 */
export class SnapshotDecoder {
  readonly strings = new Map<number, string>();
  readonly #tuning = new Map<number, Record<string, unknown> | null>();
  readonly #ring: EntityFrame[] = [];
  readonly #removed = new Int32Array(SNAPSHOT_LIMITS.maxVehicles);
  #latest: EntityFrame | null = null;
  readonly #quat: [number, number, number, number] = [0, 0, 0, 1];

  constructor() {
    for (let i = 0; i < RING; i++) this.#ring.push(new EntityFrame());
  }

  /** Newest decoded frame (the one to acknowledge), or null. */
  get latest(): EntityFrame | null {
    return this.#latest;
  }

  /** Forget everything (new connection). */
  reset(): void {
    this.strings.clear();
    this.#tuning.clear();
    for (const f of this.#ring) f.clear();
    this.#latest = null;
  }

  /** Decode a Snapshot message (including its type byte). Throws ProtocolError when malformed. */
  decode(bytes: Uint8Array): EntityFrame {
    const r = new ByteReader(bytes, 1);
    const seq = r.varuMax(2 ** 32 - 1, 'seq');
    const baseline = r.varuMax(2 ** 32 - 1, 'baseline');
    const tick = r.varu();
    const ackMove = r.varu();
    if (seq === 0) throw new ProtocolError('bad_seq');
    if (this.#latest && seq <= this.#latest.seq) throw new ProtocolError('stale_seq', `${seq} <= ${this.#latest.seq}`);
    let base: EntityFrame | null = null;
    if (baseline !== 0) {
      if (baseline >= seq || seq - baseline >= RING) throw new ProtocolError('bad_baseline');
      const candidate = this.#ring[baseline % RING]!;
      if (candidate.seq !== baseline) throw new ProtocolError('missing_baseline', `baseline ${baseline} not held`);
      base = candidate;
    }
    const nStrings = r.varuMax(SNAPSHOT_LIMITS.maxStringsPerFrame, 'strings');
    for (let i = 0; i < nStrings; i++) {
      const id = r.varuMax(SNAPSHOT_LIMITS.maxStringId, 'string id');
      if (id === 0) throw new ProtocolError('bad_string_id');
      this.strings.set(id, r.str(SNAPSHOT_LIMITS.maxStringBytes));
      this.#tuning.delete(id);
    }
    const out = this.#ring[seq % RING]!;
    if (out === base) throw new ProtocolError('bad_baseline');
    out.clear();
    out.seq = seq;
    out.baseline = baseline;
    out.tick = tick;
    out.ackMove = ackMove;
    this.#decodePlayers(r, base, out);
    this.#decodeVehicles(r, base, out);
    r.expectEnd();
    this.#latest = out;
    return out;
  }

  #readRemoved(r: ByteReader, base: EntityFrame | null, max: number): number {
    const n = r.varuMax(max, 'removed');
    if (n > 0 && !base) throw new ProtocolError('removed_without_baseline');
    let prev = -1;
    for (let i = 0; i < n; i++) {
      const id = prev + 1 + r.varu();
      if (id > SNAPSHOT_LIMITS.maxEntityId) throw new ProtocolError('bad_entity_id');
      this.#removed[i] = id;
      prev = id;
    }
    return n;
  }

  #decodePlayers(r: ByteReader, base: EntityFrame | null, out: EntityFrame): void {
    const nRemoved = this.#readRemoved(r, base, base ? base.pCount : 0);
    const nUpd = r.varuMax(SNAPSHOT_LIMITS.maxPlayers, 'players');
    let ri = 0;
    let bi = 0;
    const baseCount = base ? base.pCount : 0;
    let prev = -1;
    let updRead = 0;
    let nextUpd = nUpd > 0 ? (prev = prev + 1 + r.varu()) : Infinity;
    if (nextUpd !== Infinity) updRead = 1;
    while (bi < baseCount || nextUpd !== Infinity) {
      const bid = bi < baseCount ? base!.pIds[bi]! : Infinity;
      if (nextUpd <= bid) {
        if (nextUpd > SNAPSHOT_LIMITS.maxEntityId) throw new ProtocolError('bad_entity_id');
        const inBase = nextUpd === bid;
        if (inBase && ri < nRemoved && this.#removed[ri] === bid) throw new ProtocolError('update_of_removed');
        if (out.pCount >= SNAPSHOT_LIMITS.maxPlayers) throw new ProtocolError('limit', 'players');
        out.addPlayer(nextUpd, inBase ? base!.pState : ZERO_PLAYER, inBase ? bi * PLAYER_STRIDE : 0);
        applyPlayerDelta(r, out.pState, (out.pCount - 1) * PLAYER_STRIDE);
        if (inBase) bi++;
        if (updRead < nUpd) {
          nextUpd = prev = prev + 1 + r.varu();
          updRead++;
        } else nextUpd = Infinity;
      } else {
        while (ri < nRemoved && this.#removed[ri]! < bid) ri++;
        if (!(ri < nRemoved && this.#removed[ri] === bid)) out.addPlayer(bid, base!.pState, bi * PLAYER_STRIDE);
        bi++;
      }
    }
  }

  #decodeVehicles(r: ByteReader, base: EntityFrame | null, out: EntityFrame): void {
    const nRemoved = this.#readRemoved(r, base, base ? base.vCount : 0);
    const nUpd = r.varuMax(SNAPSHOT_LIMITS.maxVehicles, 'vehicles');
    let ri = 0;
    let bi = 0;
    const baseCount = base ? base.vCount : 0;
    let prev = -1;
    let updRead = 0;
    let nextUpd = nUpd > 0 ? (prev = prev + 1 + r.varu()) : Infinity;
    if (nextUpd !== Infinity) updRead = 1;
    while (bi < baseCount || nextUpd !== Infinity) {
      const bid = bi < baseCount ? base!.vIds[bi]! : Infinity;
      if (nextUpd <= bid) {
        if (nextUpd > SNAPSHOT_LIMITS.maxEntityId) throw new ProtocolError('bad_entity_id');
        const inBase = nextUpd === bid;
        if (inBase && ri < nRemoved && this.#removed[ri] === bid) throw new ProtocolError('update_of_removed');
        if (out.vCount >= SNAPSHOT_LIMITS.maxVehicles) throw new ProtocolError('limit', 'vehicles');
        out.addVehicle(nextUpd, inBase ? base!.vState : ZERO_VEHICLE, inBase ? bi * VEHICLE_STRIDE : 0);
        applyVehicleDelta(r, out.vState, (out.vCount - 1) * VEHICLE_STRIDE);
        if (inBase) bi++;
        if (updRead < nUpd) {
          nextUpd = prev = prev + 1 + r.varu();
          updRead++;
        } else nextUpd = Infinity;
      } else {
        while (ri < nRemoved && this.#removed[ri]! < bid) ri++;
        if (!(ri < nRemoved && this.#removed[ri] === bid)) out.addVehicle(bid, base!.vState, bi * VEHICLE_STRIDE);
        bi++;
      }
    }
  }

  /** Fill `out` with player `index` of `frame`; `out.vehicle` is filled from the frame's vehicles. */
  readPlayer(frame: EntityFrame, index: number, out: PlayerSnapshot): PlayerSnapshot {
    const s = frame.pState;
    const o = index * PLAYER_STRIDE;
    out.position.x = dqPos(s[o + PF.X]!);
    out.position.y = dqPos(s[o + PF.Y]!);
    out.position.z = dqPos(s[o + PF.Z]!);
    out.heading = dqHeading(s[o + PF.HEADING]!);
    out.velocity.x = dqVel(s[o + PF.VX]!);
    out.velocity.y = dqVel(s[o + PF.VY]!);
    out.velocity.z = dqVel(s[o + PF.VZ]!);
    out.mode = PLAYER_MODES[s[o + PF.MODE]!] ?? 'onfoot';
    out.gait = dqGait(s[o + PF.GAIT]!);
    out.crouched = (s[o + PF.FLAGS]! & PLAYER_FLAG_CROUCHED) !== 0;
    out.aiming = (s[o + PF.FLAGS]! & PLAYER_FLAG_AIMING) !== 0;
    const weapon = s[o + PF.WEAPON]!;
    out.weapon = weapon === 0 ? null : this.strings.get(weapon) ?? null;
    out.health = dqVital(s[o + PF.HEALTH]!);
    out.armor = dqVital(s[o + PF.ARMOR]!);
    const vid = s[o + PF.VEHICLE]!;
    const vi = vid === 0 ? -1 : frame.findVehicle(vid);
    if (vi < 0) out.vehicle = null;
    else {
      const v = out.vehicle ?? emptyVehicle();
      this.readVehicle(frame, vi, v);
      v.seat = s[o + PF.SEAT]!;
      out.vehicle = v;
    }
    return out;
  }

  /** Fill `out` with vehicle `index` of `frame` (seat is left at 0: it is per occupant). */
  readVehicle(frame: EntityFrame, index: number, out: VehicleSnapshot): VehicleSnapshot {
    const s = frame.vState;
    const o = index * VEHICLE_STRIDE;
    out.netId = String(frame.vIds[index]);
    out.modelId = this.strings.get(s[o + VF.MODEL]!) ?? '';
    out.seat = 0;
    out.position.x = dqPos(s[o + VF.X]!);
    out.position.y = dqPos(s[o + VF.Y]!);
    out.position.z = dqPos(s[o + VF.Z]!);
    const q = unpackQuat(s[o + VF.ROT]! >>> 0, this.#quat);
    out.rotation[0] = q[0];
    out.rotation[1] = q[1];
    out.rotation[2] = q[2];
    out.rotation[3] = q[3];
    out.velocity.x = dqVel(s[o + VF.VX]!);
    out.velocity.y = dqVel(s[o + VF.VY]!);
    out.velocity.z = dqVel(s[o + VF.VZ]!);
    out.steer = dqSigned(s[o + VF.STEER]!);
    out.throttle = dqUnit(s[o + VF.THROTTLE]!);
    out.brake = dqUnit(s[o + VF.BRAKE]!);
    out.rpm = dqRpm(s[o + VF.RPM]!);
    out.lights = (s[o + VF.FLAGS]! & VEHICLE_FLAG_LIGHTS) !== 0;
    out.siren = (s[o + VF.FLAGS]! & VEHICLE_FLAG_SIREN) !== 0;
    out.damage = dqUnit(s[o + VF.DAMAGE]!);
    out.tuning = this.#tuningOf(s[o + VF.TUNING]!);
    return out;
  }

  #tuningOf(id: number): Record<string, unknown> | null {
    if (id === 0) return null;
    if (this.#tuning.has(id)) return this.#tuning.get(id)!;
    const text = this.strings.get(id);
    let parsed: Record<string, unknown> | null = null;
    if (text !== undefined) {
      try {
        const v: unknown = JSON.parse(text);
        if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }
    this.#tuning.set(id, parsed);
    return parsed;
  }
}

function applyPlayerDelta(r: ByteReader, s: Int32Array, o: number): void {
  const mask = r.varuMax(PG_ALL, 'player mask');
  if (mask & PG_POS) {
    s[o + PF.X] = s[o + PF.X]! + r.vari();
    s[o + PF.Y] = s[o + PF.Y]! + r.vari();
    s[o + PF.Z] = s[o + PF.Z]! + r.vari();
  }
  if (mask & PG_HEADING) s[o + PF.HEADING] = (s[o + PF.HEADING]! + r.vari()) & 0xffff;
  if (mask & PG_VEL) {
    s[o + PF.VX] = s[o + PF.VX]! + r.vari();
    s[o + PF.VY] = s[o + PF.VY]! + r.vari();
    s[o + PF.VZ] = s[o + PF.VZ]! + r.vari();
  }
  if (mask & PG_STATE) {
    const mode = r.u8();
    if (mode >= PLAYER_MODES.length) throw new ProtocolError('bad_mode');
    s[o + PF.MODE] = mode;
    s[o + PF.GAIT] = r.u8();
    s[o + PF.FLAGS] = r.u8();
  }
  if (mask & PG_WEAPON) s[o + PF.WEAPON] = r.varuMax(SNAPSHOT_LIMITS.maxStringId, 'weapon');
  if (mask & PG_VITALS) {
    s[o + PF.HEALTH] = r.varuMax(65535, 'health');
    s[o + PF.ARMOR] = r.varuMax(65535, 'armor');
  }
  if (mask & PG_VEHICLE) {
    s[o + PF.VEHICLE] = r.varuMax(SNAPSHOT_LIMITS.maxEntityId, 'vehicle');
    s[o + PF.SEAT] = r.u8();
  }
}

function applyVehicleDelta(r: ByteReader, s: Int32Array, o: number): void {
  const mask = r.varuMax(VG_ALL, 'vehicle mask');
  if (mask & VG_MODEL) s[o + VF.MODEL] = r.varuMax(SNAPSHOT_LIMITS.maxStringId, 'model');
  if (mask & VG_POS) {
    s[o + VF.X] = s[o + VF.X]! + r.vari();
    s[o + VF.Y] = s[o + VF.Y]! + r.vari();
    s[o + VF.Z] = s[o + VF.Z]! + r.vari();
  }
  if (mask & VG_ROT) s[o + VF.ROT] = r.u32() | 0;
  if (mask & VG_VEL) {
    s[o + VF.VX] = s[o + VF.VX]! + r.vari();
    s[o + VF.VY] = s[o + VF.VY]! + r.vari();
    s[o + VF.VZ] = s[o + VF.VZ]! + r.vari();
  }
  if (mask & VG_CTRL) {
    s[o + VF.STEER] = r.u8();
    s[o + VF.THROTTLE] = r.u8();
    s[o + VF.BRAKE] = r.u8();
    s[o + VF.RPM] = r.u8();
  }
  if (mask & VG_FLAGS) {
    s[o + VF.FLAGS] = r.u8();
    s[o + VF.DAMAGE] = r.u8();
  }
  if (mask & VG_TUNING) s[o + VF.TUNING] = r.varuMax(SNAPSHOT_LIMITS.maxStringId, 'tuning');
}

/** A blank PlayerSnapshot for decoders to fill. */
export function emptyPlayer(): PlayerSnapshot {
  return {
    position: { x: 0, y: 0, z: 0 }, heading: 0, velocity: { x: 0, y: 0, z: 0 }, mode: 'onfoot', gait: 0,
    crouched: false, aiming: false, weapon: null, health: 0, armor: 0, vehicle: null,
  };
}

export function emptyVehicle(): VehicleSnapshot {
  return {
    netId: '', modelId: '', seat: 0, position: { x: 0, y: 0, z: 0 }, rotation: [0, 0, 0, 1], velocity: { x: 0, y: 0, z: 0 },
    steer: 0, throttle: 0, brake: 0, rpm: 0, lights: false, siren: false, damage: 0, tuning: null,
  };
}
