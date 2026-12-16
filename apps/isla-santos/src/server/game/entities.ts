import type { CharacterAppearance } from '../../client/core/contracts';
import { emptyMove, type MoveState } from '../../shared/net/move';
import type { PlayerInfo, ServerControlType, ServerPayload } from '../../shared/net/protocol';
import { QUAT_IDENTITY, dqHeading, qHeading, qPos, qVel, qVital } from '../../shared/net/quant';
import { EntityFrame, PF, PLAYER_MODES, PLAYER_STRIDE, VEHICLE_STRIDE, VF, type StringSource } from '../../shared/net/snapshot';
import type { MissionDef, MovementLimits, VehicleClassLimits } from '../../shared/services/catalog';
import { MAX_ARMOR, MAX_HEALTH } from '../../shared/services/catalog';
import { Mode, Motion, footLimits, vehicleLimits } from './movement';

/**
 * Server-side entities of a game session: players and vehicles, with their authoritative
 * state, the quantised form replicated in snapshots, and per-player replication state
 * (frames, string ids already sent). Everything a tick touches is preallocated.
 */

/** What a session needs from a client connection. */
export interface PlayerLink {
  readonly open: boolean;
  /** Bytes queued in the socket and not yet sent (backpressure). */
  readonly bufferedAmount: number;
  send<T extends ServerControlType>(type: T, payload: ServerPayload<T>): void;
  sendBytes(bytes: Uint8Array): void;
}

/** Interned strings of a session (weapon ids, vehicle models, tuning JSON); id 0 = null. */
export class StringTable {
  readonly #ids = new Map<string, number>();
  readonly #texts: string[] = [''];

  intern(s: string): number {
    let id = this.#ids.get(s);
    if (id === undefined) {
      id = this.#texts.length;
      this.#texts.push(s);
      this.#ids.set(s, id);
    }
    return id;
  }

  text(id: number): string | undefined {
    return id > 0 ? this.#texts[id] : undefined;
  }

  get size(): number {
    return this.#texts.length - 1;
  }
}

/** Moves buffered between ticks per player (clients send 20/s, the server ticks 30/s). */
export const MOVE_QUEUE = 8;
/** Position history kept for lag-compensated hit checks (ticks). */
export const HISTORY = 32;

export interface ActiveMission {
  attemptId: string;
  def: MissionDef;
  startedAtMs: number;
  /** Index of the next checkpoint to reach. */
  next: number;
}

export interface PlayerIdentity {
  accountId: string;
  username: string;
  guest: boolean;
  characterId: string;
  name: string;
  appearance: CharacterAppearance;
  repLevel: number;
}

export class ServerVehicle {
  /** Session-local network id (snapshot entity id; "17" on the wire as a string netId). */
  readonly netId: number;
  readonly netIdStr: string;
  readonly limits: MovementLimits;
  readonly seats: Array<ServerPlayer | null>;
  readonly motion = new Motion();
  readonly state = new Int32Array(VEHICLE_STRIDE);
  modelStr = 0;
  tuningStr = 0;
  /** Packed smallest-three quaternion (stored as int32). */
  rot = QUAT_IDENTITY | 0;
  vx = 0;
  vy = 0;
  vz = 0;
  steer = 127;
  throttle = 0;
  brake = 0;
  rpm = 0;
  flags = 0;
  /** 0..255 (qUnit); only ever increases until a server repair. */
  damage = 0;
  destroyedAt = 0;
  /** Last time a driver reported its state (ms). */
  lastDriven = 0;
  /** Index in the session's vehicle list (interest grid slot). */
  slot = -1;

  constructor(
    netId: number,
    readonly modelId: string,
    readonly cls: VehicleClassLimits,
    /** Personal vehicle: the owning character and its owned_vehicles row. */
    readonly ownerCharacterId: string | null,
    readonly ownedVehicleId: string | null,
    readonly plate: string | null,
    readonly tuningJson: string | null,
  ) {
    this.netId = netId;
    this.netIdStr = String(netId);
    this.limits = vehicleLimits(cls);
    this.seats = new Array<ServerPlayer | null>(cls.seats).fill(null);
  }

  get x(): number {
    return this.motion.x;
  }
  get y(): number {
    return this.motion.y;
  }
  get z(): number {
    return this.motion.z;
  }

  get driver(): ServerPlayer | null {
    return this.seats[0] ?? null;
  }

  get occupied(): boolean {
    for (const s of this.seats) if (s) return true;
    return false;
  }

  get destroyed(): boolean {
    return this.destroyedAt > 0;
  }

  /** Condition as stored in the garage (1 = pristine). */
  get condition(): number {
    return 1 - this.damage / 255;
  }

  writeState(): Int32Array {
    const s = this.state;
    s[VF.MODEL] = this.modelStr;
    s[VF.X] = qPos(this.motion.x);
    s[VF.Y] = qPos(this.motion.y);
    s[VF.Z] = qPos(this.motion.z);
    s[VF.ROT] = this.rot;
    s[VF.VX] = this.vx;
    s[VF.VY] = this.vy;
    s[VF.VZ] = this.vz;
    s[VF.STEER] = this.steer;
    s[VF.THROTTLE] = this.throttle;
    s[VF.BRAKE] = this.brake;
    s[VF.RPM] = this.rpm;
    s[VF.FLAGS] = this.flags;
    s[VF.DAMAGE] = this.damage;
    s[VF.TUNING] = this.tuningStr;
    return s;
  }

  /** Parked: no driver input, no velocity. */
  park(): void {
    this.vx = this.vy = this.vz = 0;
    this.throttle = 0;
    this.brake = 0;
    this.steer = 127;
    this.rpm = 0;
  }
}

export class ServerPlayer {
  readonly motion = new Motion();
  readonly state = new Int32Array(PLAYER_STRIDE);
  link: PlayerLink | null = null;
  /** Index in the session's player list (interest grid slot). */
  slot = -1;

  // --- replicated state (quantised where it is replicated that way) ---
  heading = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  mode: number = Mode.onfoot;
  gait = 0;
  flags = 0;
  weapon: string | null = null;
  weaponStr = 0;
  health: number = MAX_HEALTH;
  armor = 0;
  vehicle: ServerVehicle | null = null;
  seat = 0;

  // --- replication ---
  readonly #frames = [new EntityFrame(32, 16), new EntityFrame(32, 16)];
  #frameIdx = 0;
  /** Last frame sent on the current connection (the delta baseline), or null. */
  sent: EntityFrame | null = null;
  snapshotSeq = 0;
  readonly sentStrings = new Set<number>();
  /** Snapshot string source bound to this player (allocated once). */
  readonly stringSource: StringSource;
  /** Joined sent on the current link: snapshots may flow. */
  ready = false;

  // --- movement input ---
  readonly moves: MoveState[] = Array.from({ length: MOVE_QUEUE }, emptyMove);
  readonly moveRecvAt = new Float64Array(MOVE_QUEUE);
  moveHead = 0;
  moveCount = 0;
  movesDropped = 0;
  lastMoveSeq = 0;
  /** Newest Move seq processed (echoed in snapshots). */
  ackMove = 0;
  correctionId = 0;
  /** Correction the client has not acknowledged yet (0 = none): its moves are discarded. */
  awaitingCorrection = 0;
  /** Movement corrections since joining, and within the current violation window. */
  violations = 0;
  windowViolations = 0;
  violationWindowAt = 0;

  // --- lag compensation history (positions at tick times) ---
  readonly histT = new Float64Array(HISTORY);
  readonly histX = new Float32Array(HISTORY);
  readonly histY = new Float32Array(HISTORY);
  readonly histZ = new Float32Array(HISTORY);
  histHead = 0;
  histCount = 0;

  // --- lifecycle ---
  joinedAt = 0;
  disconnectedAt = 0;
  diedAt = 0;
  lastSavedAt = 0;
  lastPresenceAt = 0;

  // --- inventory mirror (the database stays the source of truth for purchases) ---
  readonly ownedWeapons = new Set<string>();
  readonly ammo = new Map<string, number>();
  /** Rounds fired since the last flush to the database. */
  readonly ammoSpent = new Map<string, number>();
  lastShotAt = 0;
  shotTokens = 2;

  // --- abuse control ---
  chatTokens = 5;
  chatAt = 0;
  envTokens = 300;
  envAt = 0;

  mission: ActiveMission | null = null;
  /** Serialises this player's database work (RPCs, checkpoints, saves) in arrival order. */
  chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly id: number,
    readonly who: PlayerIdentity,
    readonly strings: StringTable,
  ) {
    this.stringSource = {
      takeUnsent: (sid: number): string | null => {
        if (this.sentStrings.has(sid)) return null;
        this.sentStrings.add(sid);
        return strings.text(sid) ?? null;
      },
    };
  }

  get accountId(): string {
    return this.who.accountId;
  }
  get characterId(): string {
    return this.who.characterId;
  }
  get x(): number {
    return this.motion.x;
  }
  get y(): number {
    return this.motion.y;
  }
  get z(): number {
    return this.motion.z;
  }
  get dead(): boolean {
    return this.mode === Mode.dead;
  }
  get connected(): boolean {
    return this.link !== null && this.link.open;
  }

  info(): PlayerInfo {
    return { id: this.id, accountId: this.who.accountId, name: this.who.name, appearance: this.who.appearance, repLevel: this.who.repLevel };
  }

  /** Limits for validating this player's own body in its current mode. */
  footLimits(): MovementLimits {
    return footLimits(this.mode);
  }

  /** New connection: forget replication state so the next snapshot is a full one. */
  resetReplication(): void {
    this.sent = null;
    this.sentStrings.clear();
    this.ready = false;
    this.moveHead = 0;
    this.moveCount = 0;
    this.lastMoveSeq = 0;
    this.awaitingCorrection = 0;
  }

  /** The frame to build next (never the one held as baseline). */
  nextFrame(): EntityFrame {
    this.#frameIdx ^= 1;
    const f = this.#frames[this.#frameIdx]!;
    if (f === this.sent) {
      this.#frameIdx ^= 1;
      return this.#frames[this.#frameIdx]!;
    }
    return f;
  }

  setWeapon(weapon: string | null): void {
    this.weapon = weapon;
    this.weaponStr = weapon === null ? 0 : this.strings.intern(weapon);
  }

  setHeading(rad: number): void {
    this.heading = qHeading(rad);
  }

  headingRad(): number {
    return dqHeading(this.heading);
  }

  /** Stop all motion (disconnected, dead, seated by the server). */
  freeze(): void {
    this.vx = this.vy = this.vz = 0;
    this.gait = 0;
  }

  setVelocityMps(x: number, y: number, z: number): void {
    this.vx = qVel(x);
    this.vy = qVel(y);
    this.vz = qVel(z);
  }

  writeState(): Int32Array {
    const s = this.state;
    const inVehicle = this.vehicle !== null;
    s[PF.X] = qPos(inVehicle ? this.vehicle!.x : this.motion.x);
    s[PF.Y] = qPos(inVehicle ? this.vehicle!.y : this.motion.y);
    s[PF.Z] = qPos(inVehicle ? this.vehicle!.z : this.motion.z);
    s[PF.HEADING] = this.heading;
    s[PF.VX] = this.vx;
    s[PF.VY] = this.vy;
    s[PF.VZ] = this.vz;
    s[PF.MODE] = this.mode;
    s[PF.GAIT] = this.gait;
    s[PF.FLAGS] = this.flags;
    s[PF.WEAPON] = this.weaponStr;
    s[PF.HEALTH] = qVital(this.health);
    s[PF.ARMOR] = qVital(this.armor);
    s[PF.VEHICLE] = inVehicle ? this.vehicle!.netId : 0;
    s[PF.SEAT] = inVehicle ? this.seat : 0;
    return s;
  }

  /** Record the current position for lag compensation. */
  sampleHistory(now: number): void {
    const i = this.histHead;
    this.histT[i] = now;
    this.histX[i] = this.vehicle ? this.vehicle.x : this.motion.x;
    this.histY[i] = this.vehicle ? this.vehicle.y : this.motion.y;
    this.histZ[i] = this.vehicle ? this.vehicle.z : this.motion.z;
    this.histHead = (i + 1) % HISTORY;
    if (this.histCount < HISTORY) this.histCount++;
  }

  modeName(): (typeof PLAYER_MODES)[number] {
    return PLAYER_MODES[this.mode] ?? 'onfoot';
  }

  /** Clamp health/armor to their ranges. */
  setVitals(health: number, armor: number): void {
    this.health = Math.min(MAX_HEALTH, Math.max(0, health));
    this.armor = Math.min(MAX_ARMOR, Math.max(0, armor));
  }
}
