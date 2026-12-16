import { ByteWriter } from '../../shared/net/bytes';
import { encodeServer } from '../../shared/net/messages';
import { decodeMove, type MoveState } from '../../shared/net/move';
import { MsgType, type FireRequest, type ServerControlType, type ServerPayload, type SessionType } from '../../shared/net/protocol';
import { dqPos, dqVel, packQuat, qVel } from '../../shared/net/quant';
import { EventKind } from '../../shared/net/rpc';
import { PLAYER_STRIDE, VEHICLE_STRIDE, encodeSnapshot } from '../../shared/net/snapshot';
import { MAX_HEALTH, MOVEMENT_TOLERANCE, catalog, nearestRespawn, type VehicleClassLimits } from '../../shared/services/catalog';
import type { Log } from '../log';
import type { ServerMetrics } from '../metrics';
import { checkHit, checkShot, hitDamage, takeShot, HEAD_MIN_Y, type HitCheck } from './combat';
import type { WorldCollisionProvider } from './collision';
import { MOVE_QUEUE, ServerPlayer, ServerVehicle, StringTable, type PlayerLink } from './entities';
import { InterestGrid, sortAscending } from './interest';
import { Mode, MovementValidator, Resync, footLimits, type MoveVerdict } from './movement';

/**
 * One game session: a dedicated, host-less authority for up to `capacity` players sharing a
 * world instance. It owns every player's and vehicle's authoritative state and runs, each
 * tick (TICK_HZ, default 30):
 *
 *   1. movement: queued Move reports are validated (movement.ts); accepted ones become the
 *      authoritative state, rejected ones produce a Correction and the client's following
 *      moves are discarded until it acknowledges it (Move.correctionAck)
 *   2. vehicles: the driver's report moves the vehicle (validated with its class limits);
 *      passengers ride along; damage only ever increases until a server-side repair;
 *      wrecks are removed after WRECK_MS
 *   3. life: deaths, automatic respawn after respawnDelayMs, mission checkpoints reached
 *      (from validated positions only), lag-compensation history
 *   4. replication, SNAPSHOT_HZ of TICK_HZ ticks: a per-client delta snapshot of the
 *      entities in its interest area (interest.ts), and Blips (map markers of every member)
 *      every blipIntervalMs
 *
 * Persistence and anything asynchronous (database, Redis) happens outside, through
 * SessionHooks; the tick itself never awaits.
 */

export interface SessionOptions {
  tickHz: number;
  snapshotHz: number;
  interestNearM: number;
  interestFarM: number;
  interestFarDivisor: number;
  blipIntervalMs: number;
  /** A dead player respawns automatically after this long (ms). */
  respawnDelayMs: number;
  /** player.respawn is refused before this (ms after death). */
  minRespawnMs: number;
}

/** Side effects the owning server performs (persistence, presence, logging). */
export interface SessionHooks {
  readonly log: Log;
  readonly metrics: ServerMetrics;
  /** A player reached the next checkpoint of their active mission. */
  checkpoint(p: ServerPlayer, index: number, atMs: number): void;
  death(victim: ServerPlayer, killer: ServerPlayer | null, weapon: string | null, cause: string): void;
  vehicleDestroyed(v: ServerVehicle): void;
  /** A player was corrected VIOLATION_LIMIT times within VIOLATION_WINDOW_MS (cheating, or a hopeless connection). */
  violations(p: ServerPlayer, reason: string, count: number): void;
}

export interface Spawn {
  x: number;
  y: number;
  z: number;
  heading: number;
  snap: boolean;
}

/** Stop sending snapshots to a client whose socket has this much unsent data (bytes). */
export const SNAPSHOT_BACKPRESSURE_BYTES = 256 * 1024;
/** Destroyed vehicles stay visible this long (ms). */
export const WRECK_MS = 20_000;
/** Max distance (m) between a player and a vehicle they enter. */
export const ENTER_DISTANCE_M = 6;
/** Shots are announced to players within this distance (m). */
export const SHOT_EVENT_RADIUS_M = 300;
/** Chat: burst and refill (messages per second). */
/**
 * Movement corrections tolerated per window before the player is reported (and kicked by
 * the server). Honest players on a bad link see a correction now and then; a speed hacker
 * is corrected several times per second.
 */
export const VIOLATION_LIMIT = 25;
export const VIOLATION_WINDOW_MS = 10_000;

export const CHAT_BURST = 5;
export const CHAT_PER_S = 0.5;
/** Self-reported environmental damage budget: burst and refill (health points per second). */
export const ENV_DAMAGE_BURST = 300;
export const ENV_DAMAGE_PER_S = 30;

export class GameSession {
  readonly players: ServerPlayer[] = [];
  readonly byId = new Map<number, ServerPlayer>();
  readonly byAccount = new Map<string, ServerPlayer>();
  readonly vehicles: ServerVehicle[] = [];
  readonly vehicleById = new Map<number, ServerVehicle>();
  /** Personal vehicle out in this session, by owner character id. */
  readonly personal = new Map<string, ServerVehicle>();
  readonly strings = new StringTable();
  readonly validator: MovementValidator;
  readonly createdAt: number;
  ownerAccountId: string | null;
  draining = false;
  closed = false;
  /** When the session last became empty (ms), 0 while it has members. */
  emptySince = 0;
  /** Bumped on every membership change (the server republishes the registry ad). */
  version = 0;
  /** Throttles error logs of a failing tick (ms). */
  lastErrorLogAt = 0;

  #nextPlayerId = 1;
  #nextNetId = 1;
  #snapAcc = 0;
  #lastBlipAt = 0;
  #tick = 0;
  readonly #pGrid: InterestGrid;
  readonly #vGrid: InterestGrid;
  #cand = new Int32Array(256);
  readonly #w = new ByteWriter(16 * 1024);
  readonly #near2: number;
  readonly #far2: number;
  readonly #hit: HitCheck = { heightAboveFeet: 0, distance: 0 };

  constructor(
    readonly id: string,
    readonly type: SessionType,
    readonly code: string | null,
    readonly capacity: number,
    ownerAccountId: string | null,
    readonly world: WorldCollisionProvider,
    readonly opts: SessionOptions,
    private readonly hooks: SessionHooks,
    now: number,
  ) {
    this.ownerAccountId = ownerAccountId;
    this.createdAt = now;
    this.emptySince = now;
    this.validator = new MovementValidator(world);
    const cell = Math.max(opts.interestNearM, opts.interestFarM / 3);
    this.#pGrid = new InterestGrid(world.bounds, cell, 64);
    this.#vGrid = new InterestGrid(world.bounds, cell, 64);
    this.#near2 = opts.interestNearM * opts.interestNearM;
    this.#far2 = opts.interestFarM * opts.interestFarM;
  }

  get size(): number {
    return this.players.length;
  }

  get connectedCount(): number {
    let n = 0;
    for (const p of this.players) if (p.connected) n++;
    return n;
  }

  get full(): boolean {
    return this.players.length >= this.capacity;
  }

  // --- membership ---------------------------------------------------------------------------

  allocPlayerId(): number {
    return this.#nextPlayerId++;
  }

  /** Add a player (already holding a link) and tell everyone. */
  add(p: ServerPlayer, spawn: Spawn, now: number): void {
    if (this.closed) throw new Error('[session] closed');
    p.slot = this.players.length;
    this.players.push(p);
    this.byId.set(p.id, p);
    this.byAccount.set(p.accountId, p);
    p.joinedAt = now;
    p.disconnectedAt = 0;
    p.motion.reset(spawn.x, spawn.y, spawn.z, now, spawn.snap ? Resync.Snap : Resync.Near);
    p.setHeading(spawn.heading);
    p.freeze();
    this.emptySince = 0;
    this.version++;
    this.#sendJoined(p, false, spawn.snap);
    this.broadcast(MsgType.PlayerJoined, p.info(), p);
  }

  /** A held (disconnected) player is back on a new link: resync it from scratch. */
  resume(p: ServerPlayer, link: PlayerLink, now: number): void {
    p.link = link;
    p.disconnectedAt = 0;
    p.resetReplication();
    // a new connection starts its correction acknowledgements from scratch; Joined carries the state
    p.awaitingCorrection = 0;
    if (p.vehicle) this.exitVehicle(p, now, false);
    const m = p.motion;
    m.reset(m.x, m.y, m.z, now, Resync.Near, 0);
    this.version++;
    this.#sendJoined(p, true, false);
  }

  /** The player's connection dropped: hold it frozen for the reconnect grace period. */
  hold(p: ServerPlayer, now: number): void {
    p.link = null;
    p.ready = false;
    p.disconnectedAt = now;
    p.moveCount = 0;
    if (p.vehicle) {
      if (p.seat === 0) p.vehicle.park();
    }
    p.freeze();
    this.version++;
  }

  remove(p: ServerPlayer, reason: string, now: number): void {
    const i = this.players.indexOf(p);
    if (i < 0) return;
    if (p.vehicle) this.exitVehicle(p, now, false);
    this.players.splice(i, 1);
    for (let k = i; k < this.players.length; k++) this.players[k]!.slot = k;
    this.byId.delete(p.id);
    this.byAccount.delete(p.accountId);
    p.ready = false;
    p.slot = -1;
    this.broadcast(MsgType.PlayerLeft, { id: p.id, reason: reason.slice(0, 48) });
    if (this.players.length === 0) this.emptySince = now;
    if (this.ownerAccountId === p.accountId) {
      const next = this.players[0] ?? null; // earliest joined (ascending ids)
      this.ownerAccountId = next ? next.accountId : null;
      if (next) this.broadcast(MsgType.Event, { k: EventKind.SessionOwner, d: { accountId: next.accountId, id: next.id } });
    }
    this.version++;
  }

  #sendJoined(p: ServerPlayer, resumed: boolean, snap: boolean): void {
    const link = p.link;
    if (!link) return;
    link.send(MsgType.Joined, {
      sessionId: this.id, type: this.type, code: this.code, capacity: this.capacity, you: p.id, resumed,
      players: this.players.map((q) => q.info()),
      spawn: { p: [p.x, p.y, p.z], h: p.headingRad(), snap },
      health: p.health, armor: p.armor,
    });
    p.ready = true;
  }

  // --- messaging ------------------------------------------------------------------------------

  broadcast<T extends ServerControlType>(type: T, payload: ServerPayload<T>, except: ServerPlayer | null = null): void {
    let bytes: Uint8Array | null = null;
    for (const q of this.players) {
      if (q === except || !q.ready || !q.link) continue;
      // encode once: every recipient gets the same frame
      bytes ??= encodeOnce(type, payload);
      q.link.sendBytes(bytes);
    }
  }

  /** Queue a binary Move from `p` (validated at the next tick). Throws ProtocolError if malformed. */
  enqueueMove(p: ServerPlayer, bytes: Uint8Array, recvAt: number): void {
    if (p.moveCount === MOVE_QUEUE) {
      // the client sends faster than we tick: keep the newest reports
      p.moveHead = (p.moveHead + 1) % MOVE_QUEUE;
      p.moveCount--;
      p.movesDropped++;
    }
    const i = (p.moveHead + p.moveCount) % MOVE_QUEUE;
    decodeMove(bytes, p.moves[i]!);
    p.moveRecvAt[i] = recvAt;
    p.moveCount++;
  }

  chat(p: ServerPlayer, text: string, now: number): boolean {
    p.chatTokens = Math.min(CHAT_BURST, p.chatTokens + ((now - p.chatAt) / 1000) * CHAT_PER_S);
    p.chatAt = now;
    if (p.chatTokens < 1) return false;
    // strip control and invisible formatting characters, collapse whitespace
    const clean = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
    if (!clean) return true;
    p.chatTokens -= 1;
    this.broadcast(MsgType.ChatMsg, { from: p.id, name: p.who.name, text: clean, t: now });
    return true;
  }

  // --- tick -----------------------------------------------------------------------------------

  tick(now: number, tickNo: number): void {
    this.#tick = tickNo;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i]!;
      if (p.moveCount > 0) this.#processMoves(p, now);
      if (p.dead && now - p.diedAt >= this.opts.respawnDelayMs) this.respawn(p, now);
      p.sampleHistory(now);
    }
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i]!;
      if (v.destroyed && now - v.destroyedAt > WRECK_MS) this.removeVehicle(v, now);
    }
    this.#snapAcc += this.opts.snapshotHz / this.opts.tickHz;
    if (this.#snapAcc >= 1 - 1e-9) {
      this.#snapAcc -= 1;
      const t0 = performance.now();
      this.#sendSnapshots(tickNo);
      this.hooks.metrics.snapshotMs.push(performance.now() - t0);
    }
    if (now - this.#lastBlipAt >= this.opts.blipIntervalMs) {
      this.#lastBlipAt = now;
      this.#sendBlips();
    }
  }

  #processMoves(p: ServerPlayer, now: number): void {
    const metrics = this.hooks.metrics;
    while (p.moveCount > 0) {
      const m = p.moves[p.moveHead]!;
      const recvAt = p.moveRecvAt[p.moveHead]!;
      p.moveHead = (p.moveHead + 1) % MOVE_QUEUE;
      p.moveCount--;
      if (m.seq <= p.lastMoveSeq) continue;
      p.lastMoveSeq = m.seq;
      p.ackMove = m.seq;
      if (p.awaitingCorrection !== 0) {
        if (m.correctionAck < p.awaitingCorrection) continue; // predicted before the correction arrived
        p.awaitingCorrection = 0;
      }
      if (p.dead) continue;
      if (m.weapon !== undefined) {
        const w = m.weapon;
        if (w === null) p.setWeapon(null);
        else if (p.ownedWeapons.has(w) && catalog.weapon(w)) p.setWeapon(w);
      }
      let verdict: MoveVerdict;
      if (p.vehicle) {
        if (m.mode !== Mode.vehicle) {
          // the client left the vehicle on its own: an exit is always allowed
          this.exitVehicle(p, now, false);
          verdict = this.#moveOnFoot(p, m, recvAt);
        } else verdict = this.#moveSeated(p, m, recvAt, now);
      } else if (m.mode === Mode.vehicle || m.mode === Mode.dead) {
        // only the server seats players (vehicle.enter) and kills them
        this.correct(p, m.seq, 'mode', now);
        metrics.movesRejected++;
        continue;
      } else {
        verdict = this.#moveOnFoot(p, m, recvAt);
      }
      if (verdict === 'ok') {
        metrics.movesAccepted++;
        if (p.mission) this.#checkMission(p, now);
      } else {
        metrics.movesRejected++;
        this.correct(p, m.seq, verdict, now);
      }
    }
  }

  #moveOnFoot(p: ServerPlayer, m: MoveState, recvAt: number): MoveVerdict {
    const verdict = this.validator.check(p.motion, dqPos(m.x), dqPos(m.y), dqPos(m.z), m.clientTime, recvAt, footLimits(m.mode));
    if (verdict !== 'ok') return verdict;
    p.mode = m.mode;
    p.heading = m.heading;
    p.gait = m.gait;
    p.flags = m.flags;
    this.#setPlayerVelocity(p, m);
    return verdict;
  }

  #moveSeated(p: ServerPlayer, m: MoveState, recvAt: number, now: number): MoveVerdict {
    const v = p.vehicle!;
    p.heading = m.heading;
    p.flags = m.flags;
    p.gait = 0;
    if (p.seat !== 0 || !m.hasVehicle || v.destroyed) return 'ok';
    const verdict = this.validator.check(v.motion, dqPos(m.vX), dqPos(m.vY), dqPos(m.vZ), m.clientTime, recvAt, v.limits);
    if (verdict !== 'ok') return verdict;
    v.rot = m.vRot | 0;
    const cap = Math.max(v.limits.maxSpeed, v.motion.speed) * MOVEMENT_TOLERANCE.speedFactor;
    clampVelocity(v, m.vVx, m.vVy, m.vVz, cap, v.limits.maxFall);
    v.steer = m.vSteer;
    v.throttle = m.vThrottle;
    v.brake = m.vBrake;
    v.rpm = m.vRpm;
    v.flags = m.vFlags;
    if (m.vDamage > v.damage) v.damage = m.vDamage;
    v.lastDriven = now;
    p.vx = v.vx;
    p.vy = v.vy;
    p.vz = v.vz;
    const pm = p.motion;
    pm.x = v.x;
    pm.y = v.y;
    pm.z = v.z;
    if (v.damage >= 255) this.destroyVehicle(v, now);
    return verdict;
  }

  #setPlayerVelocity(p: ServerPlayer, m: MoveState): void {
    const lim = footLimits(m.mode);
    const cap = Math.max(lim.maxSpeed, p.motion.speed) * MOVEMENT_TOLERANCE.speedFactor;
    let vx = dqVel(m.vx);
    let vz = dqVel(m.vz);
    const h = Math.hypot(vx, vz);
    if (h > cap) {
      vx *= cap / h;
      vz *= cap / h;
    }
    const vy = Math.max(-lim.maxFall, Math.min(lim.maxRise, dqVel(m.vy)));
    p.vx = qVel(vx);
    p.vy = qVel(vy);
    p.vz = qVel(vz);
  }

  /** Reject the client's state: send the authoritative one and wait for its acknowledgement. */
  correct(p: ServerPlayer, seq: number, reason: string, now: number, snap = false): void {
    if (reason !== 'respawn') {
      p.violations++;
      if (now - p.violationWindowAt > VIOLATION_WINDOW_MS) {
        p.violationWindowAt = now;
        p.windowViolations = 0;
      }
      if (++p.windowViolations === VIOLATION_LIMIT) this.hooks.violations(p, reason, p.windowViolations);
    }
    const body = p.vehicle ? p.vehicle.motion : p.motion;
    body.reset(body.x, body.y, body.z, now, snap ? Resync.Snap : Resync.Strict, body.speed);
    this.pushState(p, reason, seq, snap);
    if (reason !== 'respawn') this.hooks.log.debug({ session: this.id, player: p.id, reason, violations: p.violations }, '[session] movement corrected');
  }

  /**
   * Send the player its authoritative state (Correction) and discard its Moves until it
   * acknowledges it (Move.correctionAck): after a rejection, and after server-side changes
   * the client did not predict (seated in or taken out of a vehicle).
   */
  pushState(p: ServerPlayer, reason: string, seq = 0, snap = false): void {
    p.correctionId++;
    p.awaitingCorrection = p.correctionId;
    const v = p.vehicle;
    const body = v ? v.motion : p.motion;
    const vx = v ? v.vx : p.vx;
    const vy = v ? v.vy : p.vy;
    const vz = v ? v.vz : p.vz;
    p.link?.send(MsgType.Correction, {
      id: p.correctionId, seq, p: [body.x, body.y, body.z], v: [dqVel(vx), dqVel(vy), dqVel(vz)], h: p.headingRad(),
      mode: p.modeName(), vehicle: v ? v.netIdStr : null, seat: v ? p.seat : 0, reason, snap,
    });
  }

  #checkMission(p: ServerPlayer, now: number): void {
    const a = p.mission!;
    const cp = a.def.checkpoints[a.next];
    if (!cp) return;
    const x = p.vehicle ? p.vehicle.x : p.x;
    const z = p.vehicle ? p.vehicle.z : p.z;
    if (Math.hypot(x - cp.position[0], z - cp.position[1]) > cp.radius) return;
    const index = a.next++;
    this.hooks.checkpoint(p, index, now);
    p.link?.send(MsgType.Event, { k: EventKind.MissionCheckpoint, d: { attemptId: a.attemptId, index, total: a.def.checkpoints.length, label: cp.label } });
  }

  // --- combat and health ----------------------------------------------------------------------

  /** Handle a Fire report. Returns why it was refused, or null. */
  fire(p: ServerPlayer, f: FireRequest, now: number): string | null {
    if (p.dead || !p.ready) return 'dead';
    const w = catalog.weapon(f.w);
    if (!w || !p.ownedWeapons.has(f.w)) return 'weapon';
    if (!takeShot(p, w, now)) return 'rate';
    if (w.ammo) {
      const left = p.ammo.get(w.ammo) ?? 0;
      if (left <= 0) return 'no_ammo';
      p.ammo.set(w.ammo, left - 1);
      p.ammoSpent.set(w.ammo, (p.ammoSpent.get(w.ammo) ?? 0) + 1);
    }
    if (p.weapon !== f.w) p.setWeapon(f.w);
    const bad = checkShot(p, f);
    if (bad) return bad;
    this.#announceShot(p, f);
    if (f.tp === undefined || !f.hp) return null;
    const target = this.byId.get(f.tp);
    if (!target || target === p || target.dead) return 'no_target';
    const miss = checkHit(target, w, f.o, f.d, f.hp, now, this.world, this.#hit);
    if (miss) return miss;
    const headshot = f.hs === true && this.#hit.heightAboveFeet >= HEAD_MIN_Y;
    const dmg = hitDamage(w, headshot, this.#hit.distance);
    const killed = this.damage(target, dmg, p, w.id, 'weapon', now);
    p.link?.send(MsgType.Event, { k: EventKind.Hit, d: { target: target.id, amount: dmg, killed, headshot } });
    return null;
  }

  #announceShot(p: ServerPlayer, f: FireRequest): void {
    const r2 = SHOT_EVENT_RADIUS_M * SHOT_EVENT_RADIUS_M;
    let bytes: Uint8Array | null = null;
    for (const q of this.players) {
      if (q === p || !q.ready || !q.link) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      if (dx * dx + dz * dz > r2) continue;
      bytes ??= encodeOnce(MsgType.Event, { k: EventKind.Shot, d: { by: p.id, w: f.w, o: f.o, d: f.d } });
      q.link.sendBytes(bytes);
    }
  }

  /** Self-reported environmental damage (falls, crashes, drowning, fire), budgeted. */
  envDamage(p: ServerPlayer, amount: number, cause: string, now: number): void {
    if (p.dead) return;
    p.envTokens = Math.min(ENV_DAMAGE_BURST, p.envTokens + ((now - p.envAt) / 1000) * ENV_DAMAGE_PER_S);
    p.envAt = now;
    const a = Math.min(amount, p.envTokens);
    if (a <= 0) return;
    p.envTokens -= a;
    this.damage(p, a, null, null, cause, now);
  }

  /** Apply damage (armor absorbs first). Returns true if it killed. */
  damage(victim: ServerPlayer, amount: number, attacker: ServerPlayer | null, weapon: string | null, cause: string, now: number): boolean {
    if (victim.dead || amount <= 0) return false;
    const absorbed = Math.min(victim.armor, amount);
    victim.setVitals(victim.health - (amount - absorbed), victim.armor - absorbed);
    victim.link?.send(MsgType.Event, { k: EventKind.Damage, d: { by: attacker ? attacker.id : null, amount, health: victim.health, armor: victim.armor, cause } });
    if (victim.health > 0) return false;
    this.#kill(victim, attacker, weapon, cause, now);
    return true;
  }

  #kill(victim: ServerPlayer, killer: ServerPlayer | null, weapon: string | null, cause: string, now: number): void {
    if (victim.vehicle) this.exitVehicle(victim, now, false);
    victim.mode = Mode.dead;
    victim.health = 0;
    victim.diedAt = now;
    victim.freeze();
    victim.moveCount = 0;
    this.broadcast(MsgType.Event, { k: EventKind.Death, d: { victim: victim.id, killer: killer ? killer.id : null, weapon, cause } });
    this.hooks.death(victim, killer, weapon, cause);
  }

  /** Bring a dead player back at the nearest hospital. */
  respawn(p: ServerPlayer, now: number): void {
    const sp = nearestRespawn(p.x, p.z);
    p.setVitals(MAX_HEALTH, 0);
    p.mode = Mode.onfoot;
    p.diedAt = 0;
    p.freeze();
    p.motion.reset(sp.position[0], sp.yHint, sp.position[1], now, Resync.Snap, 0);
    p.setHeading(sp.heading);
    this.correct(p, 0, 'respawn', now, true);
    p.link?.send(MsgType.Event, { k: EventKind.Respawn, d: { spawnId: sp.id, name: sp.name } });
  }

  // --- vehicles -------------------------------------------------------------------------------

  spawnVehicle(
    modelId: string, cls: VehicleClassLimits, x: number, y: number, z: number, heading: number, now: number,
    owner: { characterId: string; ownedVehicleId: string; plate: string; tuningJson: string | null; condition: number } | null,
  ): ServerVehicle {
    const v = new ServerVehicle(this.#nextNetId++, modelId, cls, owner?.characterId ?? null, owner?.ownedVehicleId ?? null, owner?.plate ?? null, owner?.tuningJson ?? null);
    v.modelStr = this.strings.intern(modelId);
    v.tuningStr = owner?.tuningJson ? this.strings.intern(owner.tuningJson) : 0;
    v.rot = yawQuat(heading);
    v.damage = owner ? Math.round((1 - Math.min(1, Math.max(0, owner.condition))) * 255) : 0;
    v.motion.reset(x, y, z, now, Resync.Snap, 0);
    v.slot = this.vehicles.length;
    this.vehicles.push(v);
    this.vehicleById.set(v.netId, v);
    if (owner) this.personal.set(owner.characterId, v);
    return v;
  }

  removeVehicle(v: ServerVehicle, now: number): void {
    for (const occupant of v.seats) if (occupant) this.exitVehicle(occupant, now, true);
    const i = this.vehicles.indexOf(v);
    if (i >= 0) {
      this.vehicles.splice(i, 1);
      for (let k = i; k < this.vehicles.length; k++) this.vehicles[k]!.slot = k;
    }
    this.vehicleById.delete(v.netId);
    if (v.ownerCharacterId && this.personal.get(v.ownerCharacterId) === v) this.personal.delete(v.ownerCharacterId);
  }

  /** Seat `p` in vehicle `netId` (seat 0 = driver). Returns an error message or the seat taken. */
  enterVehicle(p: ServerPlayer, netId: number, seat: number | undefined, now: number): { seat: number } | { error: string } {
    if (p.dead) return { error: 'you are dead' };
    if (p.vehicle) return { error: 'already in a vehicle' };
    const v = this.vehicleById.get(netId);
    if (!v || v.destroyed) return { error: 'no such vehicle' };
    if (Math.hypot(v.x - p.x, v.z - p.z) > ENTER_DISTANCE_M || Math.abs(v.y - p.y) > ENTER_DISTANCE_M) return { error: 'too far from the vehicle' };
    const mayDrive = v.ownerCharacterId === null || v.ownerCharacterId === p.characterId;
    let s = seat;
    if (s === undefined) {
      s = mayDrive && !v.seats[0] ? 0 : v.seats.findIndex((o, k) => k > 0 && o === null);
      if (s < 0) return { error: 'vehicle is full' };
    }
    if (s >= v.seats.length) return { error: 'no such seat' };
    if (v.seats[s]) return { error: 'seat taken' };
    if (s === 0 && !mayDrive) return { error: 'only the owner can drive a personal vehicle' };
    v.seats[s] = p;
    p.vehicle = v;
    p.seat = s;
    p.mode = Mode.vehicle;
    p.freeze();
    if (s === 0) v.motion.reset(v.x, v.y, v.z, now, Resync.Near, v.motion.speed);
    // moves already in flight were predicted on foot: discard them until the client has this
    this.pushState(p, 'seat');
    return { seat: s };
  }

  /**
   * Leave the vehicle (always allowed). The player stands where the vehicle is. `notify`: the
   * server decided it (RPC, wreck, vehicle stored), so the client is told with a state push;
   * false when the client's own Move left the vehicle, or Joined/death messages cover it.
   */
  exitVehicle(p: ServerPlayer, now: number, notify: boolean): void {
    const v = p.vehicle;
    if (!v) return;
    if (v.seats[p.seat] === p) v.seats[p.seat] = null;
    const carried = v.motion.speed;
    p.vehicle = null;
    p.seat = 0;
    if (p.mode === Mode.vehicle) p.mode = Mode.onfoot;
    p.motion.reset(v.x, v.y, v.z, now, Resync.Near, carried);
    p.vx = v.vx;
    p.vy = v.vy;
    p.vz = v.vz;
    if (!v.driver) v.park();
    if (notify) this.pushState(p, 'exit');
  }

  destroyVehicle(v: ServerVehicle, now: number): void {
    if (v.destroyed) return;
    v.destroyedAt = now;
    v.damage = 255;
    for (const occupant of v.seats) if (occupant) this.exitVehicle(occupant, now, true);
    v.park();
    this.broadcast(MsgType.Event, { k: EventKind.VehicleDestroyed, d: { netId: v.netIdStr } });
    this.hooks.vehicleDestroyed(v);
  }

  // --- replication ----------------------------------------------------------------------------

  #sendSnapshots(tickNo: number): void {
    const players = this.players;
    const vehicles = this.vehicles;
    const metrics = this.hooks.metrics;
    this.#pGrid.clear();
    this.#vGrid.clear();
    for (let i = 0; i < players.length; i++) {
      const p = players[i]!;
      p.writeState();
      this.#pGrid.insert(i, p.vehicle ? p.vehicle.x : p.x, p.vehicle ? p.vehicle.z : p.z);
    }
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i]!;
      v.writeState();
      this.#vGrid.insert(i, v.x, v.z);
    }
    const need = Math.max(players.length, vehicles.length);
    if (this.#cand.length < need) this.#cand = new Int32Array(need * 2);
    const cand = this.#cand;
    const divisor = this.opts.interestFarDivisor;
    const far = this.opts.interestFarM;
    for (let r = 0; r < players.length; r++) {
      const me = players[r]!;
      const link = me.link;
      if (!me.ready || !link || !link.open) continue;
      if (link.bufferedAmount > SNAPSHOT_BACKPRESSURE_BYTES) {
        metrics.snapshotsSkipped++;
        continue;
      }
      const prev = me.sent;
      const f = me.nextFrame();
      f.clear();
      f.seq = ++me.snapshotSeq;
      f.tick = tickNo;
      f.ackMove = me.ackMove;
      const mx = me.vehicle ? me.vehicle.x : me.x;
      const mz = me.vehicle ? me.vehicle.z : me.z;
      // players (slot order == ascending id order)
      let n = this.#pGrid.query(mx, mz, far, cand);
      sortAscending(cand, n);
      for (let k = 0; k < n; k++) {
        const q = players[cand[k]!]!;
        const qx = q.vehicle ? q.vehicle.x : q.x;
        const qz = q.vehicle ? q.vehicle.z : q.z;
        const d2 = (qx - mx) * (qx - mx) + (qz - mz) * (qz - mz);
        if (q === me || d2 <= this.#near2 || prev === null || (f.seq + q.id) % divisor === 0) {
          f.addPlayer(q.id, q.state, 0);
        } else {
          const pi = prev.findPlayer(q.id);
          if (pi >= 0) f.addPlayer(q.id, prev.pState, pi * PLAYER_STRIDE);
          else f.addPlayer(q.id, q.state, 0);
        }
      }
      // vehicles (slot order == ascending net id order)
      n = this.#vGrid.query(mx, mz, far + 10, cand);
      sortAscending(cand, n);
      for (let k = 0; k < n; k++) {
        const v = vehicles[cand[k]!]!;
        const d2 = (v.x - mx) * (v.x - mx) + (v.z - mz) * (v.z - mz);
        if (v === me.vehicle || d2 <= this.#near2 || prev === null || (f.seq + v.netId) % divisor === 0) {
          f.addVehicle(v.netId, v.state, 0);
        } else {
          const vi = prev.findVehicle(v.netId);
          if (vi >= 0) f.addVehicle(v.netId, prev.vState, vi * VEHICLE_STRIDE);
          else f.addVehicle(v.netId, v.state, 0);
        }
      }
      const w = this.#w.reset();
      encodeSnapshot(w, MsgType.Snapshot, f, prev, me.stringSource);
      link.sendBytes(w.toBytes());
      me.sent = f;
      metrics.snapshotsSent++;
    }
  }

  #sendBlips(): void {
    if (this.players.length === 0) return;
    const b: Array<[number, number, number]> = [];
    for (const p of this.players) b.push([p.id, Math.round(p.vehicle ? p.vehicle.x : p.x), Math.round(p.vehicle ? p.vehicle.z : p.z)]);
    this.broadcast(MsgType.Blips, { b });
  }

  /** Server tick number of the last tick (for diagnostics). */
  get tickNo(): number {
    return this.#tick;
  }
}

function encodeOnce<T extends ServerControlType>(type: T, payload: ServerPayload<T>): Uint8Array {
  return encodeServer(type, payload);
}

/** Clamp a reported vehicle velocity (quantised cm/s) to plausible magnitudes and store it. */
function clampVelocity(v: ServerVehicle, qx: number, qy: number, qz: number, capH: number, capFall: number): void {
  let vx = dqVel(qx);
  let vz = dqVel(qz);
  const h = Math.hypot(vx, vz);
  if (h > capH) {
    vx *= capH / h;
    vz *= capH / h;
  }
  const vy = Math.max(-capFall, Math.min(v.limits.maxRise * MOVEMENT_TOLERANCE.speedFactor, dqVel(qy)));
  v.vx = qVel(vx);
  v.vy = qVel(vy);
  v.vz = qVel(vz);
}

/** Packed quaternion for a heading (0 = north/-z, clockwise positive seen from above). */
function yawQuat(heading: number): number {
  const half = -heading / 2;
  return packQuat(0, Math.sin(half), 0, Math.cos(half)) | 0;
}
