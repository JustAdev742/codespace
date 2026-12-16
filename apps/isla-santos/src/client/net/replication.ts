import type * as THREE from 'three';
import type { Context } from '../core/context';
import {
  DEFAULT_APPEARANCE, HudToken, LocalPlayerToken, RemoteAvatarFactoryToken, WorldQueryToken,
  type HudApi, type LocalPlayerApi, type PlayerSnapshot, type RemoteAvatar, type RemoteAvatarFactory, type Vec3Like,
} from '../core/contracts';
import { EventsToken, Phase, type System } from '../core/engine';
import { InputToken, type Input } from '../core/input';
import { CameraToken, SceneToken } from '../render/renderer';
import { ByteWriter } from '../../shared/net/bytes';
import { emptyMove, encodeMove, moveFromSnapshot } from '../../shared/net/move';
import { MsgType, type Correction, type Joined } from '../../shared/net/protocol';
import { EventKind } from '../../shared/net/rpc';
import { SnapshotDecoder, emptyPlayer } from '../../shared/net/snapshot';
import { CapsuleAvatarFactory, type CapsuleAvatar } from './avatars';
import type { NetHandlers, OnlineClient } from './client';
import { SnapshotTimeline } from './clock';
import { FallbackPlayer, FallbackStage, sceneIsEmpty } from './fallback';
import { RemoteHistory } from './interp';

/**
 * Real-time replication (online team), one engine system in the Network phase:
 *
 * - Inbound: decodes every Snapshot (quantised deltas against the last acknowledged frame),
 *   feeds the SnapshotTimeline (server tick -> local time) and one RemoteHistory per remote
 *   player. lateUpdate draws remote players ~100 ms in the past, interpolated between
 *   snapshots and briefly extrapolated when packets are late or lost, through
 *   RemoteAvatarFactoryToken (gameplay) or the capsule fallback avatars.
 * - The local player's own entity in each snapshot is server truth for health and armor
 *   (applied with LocalPlayerApi.setHealth).
 * - Outbound: publishes the local player (LocalPlayerToken, or the fallback walker when
 *   gameplay does not provide one) as a Move at the server's snapshot rate while moving and
 *   at IDLE_HZ while standing still, carrying the newest snapshot ack and correction ack.
 * - Corrections (rejected moves, respawns, server seat changes) are applied with
 *   LocalPlayerApi.teleport and acknowledged, as the server requires before it accepts
 *   further moves.
 * - Map blips for every session player (near ones from interpolated positions, far ones
 *   from the server's Blips message), and HUD notifications for combat/mission events.
 *
 * Hot paths (snapshot decode, sampling, Move encode) reuse preallocated objects.
 */

const IDLE_HZ = 5;
/** Drop a remote avatar not seen in any snapshot for this long (left interest or the session). */
const STALE_MS = 3_000;
const BLIP_REFRESH_S = 0.25;
const DEFAULT_TICK_HZ = 30;

declare module '../core/events' {
  interface GameEvents {
    /** The online session changed: joined (or resumed) one, or left it. */
    'net:session': { sessionId: string | null; resumed: boolean };
    /** The server corrected the local player (reason: speed, respawn, seat...). */
    'net:correction': { reason: string };
  }
}

interface Remote {
  id: number;
  history: RemoteHistory;
  avatar: RemoteAvatar | null;
  name: string;
  /** Last interpolated state (for netState and blips). */
  view: PlayerSnapshot;
  hasView: boolean;
}

export interface RemoteView {
  id: number;
  accountId: string | null;
  name: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  mode: string;
  extrapolating: boolean;
  /** ms since this player was last in a snapshot. */
  ageMs: number;
  samples: number;
}

export class NetReplication implements System, NetHandlers {
  readonly name = 'net-replication';
  readonly phase = Phase.Network;

  readonly decoder = new SnapshotDecoder();
  readonly timeline = new SnapshotTimeline(1000 / DEFAULT_TICK_HZ, 100);
  readonly remotes = new Map<number, Remote>();
  /** Server truth about our own entity (last snapshot). */
  readonly self = emptyPlayer();
  selfSeen = false;
  fallback: FallbackPlayer | null = null;
  stage: FallbackStage | null = null;

  readonly stats = {
    snapshots: 0,
    snapshotErrors: 0,
    lostSnapshots: 0,
    movesSent: 0,
    corrections: 0,
    lastCorrection: '',
    /** Smoothed fraction of snapshots lost (seq gaps). */
    loss: 0,
  };

  #ctx!: Context;
  #scene: THREE.Scene | null = null;
  #camera: THREE.PerspectiveCamera | null = null;
  #input: Input | null = null;
  #capsules: CapsuleAvatarFactory | null = null;
  #localAvatar: CapsuleAvatar | null = null;
  readonly #move = emptyMove();
  readonly #writer = new ByteWriter(256);
  readonly #tmp = emptyPlayer();
  #sendAcc = 0;
  #sendHz = 20;
  #lastWeapon: string | null | undefined = undefined;
  #stillFor = 0;
  #lastSeq = 0;
  #blipAcc = 0;
  readonly #blipIds = new Set<number>();
  readonly #farBlips = new Map<number, [number, number]>();
  #cameraOverride = false;
  #appliedVitals = { health: -1, armor: -1 };
  #inSession = false;
  readonly #spawnPos: Vec3Like = { x: 0, y: 0, z: 0 };

  constructor(readonly client: OnlineClient) {
    client.handlers = this;
  }

  init(ctx: Context): void {
    this.#ctx = ctx;
    this.#scene = ctx.tryGet(SceneToken) ?? null;
    this.#camera = ctx.tryGet(CameraToken) ?? null;
    this.#input = ctx.tryGet(InputToken) ?? null;
    ctx.get(EventsToken).on('camera:override', (e) => {
      if (e.owner !== 'net') this.#cameraOverride = e.active;
    });
  }

  get inSession(): boolean {
    return this.#inSession;
  }

  /** The gameplay player when provided, else null (the fallback walker is used). */
  get localPlayer(): LocalPlayerApi | null {
    return this.#ctx?.tryGet(LocalPlayerToken) ?? null;
  }

  /** The state we publish: gameplay's player, or the fallback walker. */
  localSnapshot(): PlayerSnapshot | null {
    const lp = this.localPlayer;
    if (lp) return lp.snapshot();
    return this.fallback?.placed ? this.fallback.snap : null;
  }

  // --- NetHandlers (called by OnlineClient) -----------------------------------------------------

  joined(j: Joined): void {
    this.#clearRemotes();
    this.decoder.reset();
    this.timeline.reset();
    const w = this.client.conn.welcome;
    this.timeline.tickMs = 1000 / (w?.tickHz ?? DEFAULT_TICK_HZ);
    this.#sendHz = w?.snapshotHz ?? 20;
    this.#lastSeq = 0;
    this.selfSeen = false;
    this.#move.correctionAck = 0;
    this.#lastWeapon = undefined;
    this.#inSession = true;
    this.#appliedVitals.health = -1;
    const [x, y, z] = j.spawn.p;
    this.#spawnPos.x = x;
    this.#spawnPos.y = j.spawn.snap ? this.#groundY(x, z, y) : y;
    this.#spawnPos.z = z;
    const lp = this.localPlayer;
    if (lp) {
      const cur = lp.snapshot().position;
      // a resumed player keeps playing from where it is when that is close to the server's view
      if (!j.resumed || Math.hypot(cur.x - x, cur.z - z) > 4) lp.teleport(this.#spawnPos, j.spawn.h);
      lp.setHealth(j.health, j.armor);
    } else {
      const f = this.#ensureFallback();
      if (f) {
        const cur = f.snap.position;
        if (!f.placed || !j.resumed || Math.hypot(cur.x - x, cur.z - z) > 4) f.place(this.#spawnPos.x, this.#spawnPos.y, this.#spawnPos.z, j.spawn.h);
        f.snap.health = j.health;
        f.snap.armor = j.armor;
      }
    }
    this.#ctx.get(EventsToken).emit('net:session', { sessionId: j.sessionId, resumed: j.resumed });
  }

  left(_reason: string): void {
    this.#inSession = false;
    this.#clearRemotes();
    this.decoder.reset();
    this.timeline.reset();
    this.#ctx.get(EventsToken).emit('net:session', { sessionId: null, resumed: false });
  }

  correction(c: Correction): void {
    const p = { x: c.p[0], y: c.p[1], z: c.p[2] };
    if (c.snap) p.y = this.#groundY(p.x, p.z, p.y);
    const lp = this.localPlayer;
    if (lp) lp.teleport(p, c.h);
    else if (this.fallback) {
      const f = this.fallback;
      f.place(p.x, p.y, p.z, c.h);
      // server truth for the seat: seated in `vehicle` (drive or ride from here) or on foot
      const cur = f.snap.vehicle;
      if ((cur?.netId ?? null) !== c.vehicle || (cur !== null && cur.seat !== c.seat)) f.seat(c.vehicle, c.seat);
    }
    this.#move.correctionAck = c.id;
    this.stats.corrections++;
    this.stats.lastCorrection = c.reason;
    this.#sendAcc = 1; // acknowledge on the next frame
    this.#ctx.get(EventsToken).emit('net:correction', { reason: c.reason });
  }

  snapshot(bytes: Uint8Array, nowMs: number): void {
    let frame;
    try {
      frame = this.decoder.decode(bytes);
    } catch {
      // stale (reordered) or a baseline we no longer hold: the next snapshot against our
      // newest ack resynchronises
      this.stats.snapshotErrors++;
      return;
    }
    this.stats.snapshots++;
    if (this.#lastSeq > 0 && frame.seq > this.#lastSeq + 1) {
      const lost = frame.seq - this.#lastSeq - 1;
      this.stats.lostSnapshots += lost;
      this.stats.loss += (1 - this.stats.loss) * 0.05 * lost;
    } else this.stats.loss *= 0.95;
    this.#lastSeq = frame.seq;
    this.timeline.observe(frame.tick, nowMs);
    const t = this.timeline.tickTime(frame.tick);
    const me = this.client.you;
    for (let i = 0; i < frame.pCount; i++) {
      const id = frame.pIds[i]!;
      if (id === me) {
        this.decoder.readPlayer(frame, i, this.self);
        this.selfSeen = true;
        continue;
      }
      let r = this.remotes.get(id);
      if (!r) {
        r = { id, history: new RemoteHistory(250), avatar: null, name: '', view: emptyPlayer(), hasView: false };
        this.remotes.set(id, r);
      }
      r.history.push(this.decoder, frame, i, t, nowMs);
    }
    if (this.selfSeen) this.#applySelfVitals();
  }

  blips(b: Array<[number, number, number]>): void {
    this.#farBlips.clear();
    for (const [id, x, z] of b) if (id !== this.client.you) this.#farBlips.set(id, [x, z]);
  }

  event(kind: string, data: unknown): void {
    const hud = this.#hud();
    const d = (data ?? {}) as Record<string, unknown>;
    switch (kind) {
      case EventKind.Death: {
        const victim = Number(d.victim);
        const killer = d.killer === null || d.killer === undefined ? null : Number(d.killer);
        if (victim === this.client.you) hud?.banner('Out cold', killer !== null ? `${this.client.playerName(killer)} got you` : 'Respawning at the nearest hospital', 4);
        else if (killer === this.client.you) hud?.notify(`You took down *${plain(this.client.playerName(victim))}*`, { kind: 'info' });
        break;
      }
      case EventKind.Respawn:
        hud?.notify(`Back on your feet at *${plain(String(d.name ?? 'the hospital'))}*`, { kind: 'info' });
        break;
      case EventKind.MissionCheckpoint:
        hud?.notify(`Checkpoint ${Number(d.index) + 1}/${Number(d.total)}: *${plain(String(d.label ?? ''))}*`, { kind: 'success' });
        break;
      case EventKind.VehicleDestroyed:
        hud?.notify('Your vehicle was destroyed. Claim it on insurance at a garage.', { kind: 'warning' });
        break;
      default:
        break;
    }
  }

  // --- System -----------------------------------------------------------------------------------

  update(dt: number): void {
    const lp = this.localPlayer;
    const f = this.fallback;
    if (!lp && f && this.#inSession) {
      f.update(dt, this.#cameraOverride ? null : this.#input, (x, z, y) => this.#groundY(x, z, y));
      this.stage?.follow(f.snap.position.x, f.snap.position.z);
    }
    if (lp && f) this.#dropFallback();
    this.#publish(dt);
  }

  lateUpdate(dt: number): void {
    const now = performance.now();
    if (this.remotes.size > 0 && this.timeline.ready) {
      const rt = this.timeline.renderTime(now);
      const factory = this.#factory();
      for (const r of this.remotes.values()) {
        if (now - r.history.lastSeenMs > STALE_MS) {
          this.#dropRemote(r);
          continue;
        }
        if (!r.history.sample(rt, this.#tmp)) continue;
        const v = r.view;
        v.position.x = this.#tmp.position.x;
        v.position.y = this.#tmp.position.y;
        v.position.z = this.#tmp.position.z;
        v.heading = this.#tmp.heading;
        v.mode = this.#tmp.mode;
        r.hasView = true;
        if (!r.avatar && factory) {
          const info = this.client.players.value.get(r.id);
          r.avatar = factory.create(String(r.id), info?.appearance ?? DEFAULT_APPEARANCE);
        }
        if (r.avatar) {
          const name = this.client.playerName(r.id);
          if (name !== r.name) {
            r.name = name;
            r.avatar.setDisplayName(name);
          }
          r.avatar.apply(this.#tmp);
        }
      }
    }
    this.#capsules?.update(dt);
    const f = this.fallback;
    if (f && !this.localPlayer && this.#inSession && this.#camera && !this.#cameraOverride) f.updateCamera(this.#camera, this.#input);
    this.#blipAcc += dt;
    if (this.#blipAcc >= BLIP_REFRESH_S) {
      this.#blipAcc = 0;
      this.#refreshBlips();
    }
  }

  dispose(): void {
    this.#clearRemotes();
    this.#dropFallback();
    this.#capsules?.dispose();
    this.#capsules = null;
  }

  // --- views for debug and UI ---------------------------------------------------------------------

  remoteViews(): RemoteView[] {
    const now = performance.now();
    const out: RemoteView[] = [];
    for (const r of this.remotes.values()) {
      const info = this.client.players.value.get(r.id);
      out.push({
        id: r.id, accountId: info?.accountId ?? null, name: this.client.playerName(r.id),
        x: round2(r.view.position.x), y: round2(r.view.position.y), z: round2(r.view.position.z), heading: round2(r.view.heading),
        mode: r.view.mode, extrapolating: r.history.extrapolating, ageMs: Math.round(now - r.history.lastSeenMs), samples: r.history.count,
      });
    }
    return out;
  }

  /** Debug/testing: walk the fallback player (or step gameplay's player) by an offset. */
  walk(dx: number, dz: number, speed = 4.2): boolean {
    const f = this.fallback;
    if (!this.localPlayer && f?.placed) {
      f.walkBy(dx, dz, speed);
      return true;
    }
    const lp = this.localPlayer;
    if (!lp) return false;
    this.#scripted = { lp, dx, dz, speed, done: 0, total: Math.hypot(dx, dz) };
    return true;
  }

  /** Scripted drive of the fallback player's vehicle (testing aid); false when not driving. */
  drive(dx: number, dz: number, speed?: number): boolean {
    const f = this.fallback;
    if (this.localPlayer || !f?.driving) return false;
    f.driveBy(dx, dz, speed);
    return true;
  }

  #scripted: { lp: LocalPlayerApi; dx: number; dz: number; speed: number; done: number; total: number } | null = null;

  /**
   * Debug/testing: turn the local player towards the nearest remote player. Gameplay's player
   * turns in place and its own camera follows; the fallback player also swings its chase camera
   * `cameraOffset` rad to the side so the two do not overlap on screen.
   */
  faceNearest(cameraOffset = 0.3): boolean {
    const lp = this.localPlayer;
    const f = this.fallback;
    const me = lp ? lp.snapshot().position : f?.placed ? f.snap.position : null;
    if (!me) return false;
    let best: Remote | null = null;
    let bestD = Infinity;
    for (const r of this.remotes.values()) {
      const d = Math.hypot(r.view.position.x - me.x, r.view.position.z - me.z);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    if (!best) return false;
    const to = best.view.position;
    if (lp) lp.teleport({ x: me.x, y: me.y, z: me.z }, Math.atan2(to.x - me.x, -(to.z - me.z)));
    else f!.face(to.x, to.z, cameraOffset);
    return true;
  }

  // --- internals ------------------------------------------------------------------------------

  #publish(dt: number): void {
    const conn = this.client.conn;
    if (!this.#inSession || !conn.open) return;
    this.#stepScripted(dt);
    const snap = this.localSnapshot();
    if (!snap) return;
    const moving = Math.abs(snap.velocity.x) + Math.abs(snap.velocity.z) + Math.abs(snap.velocity.y) > 0.05 || snap.mode === 'vehicle';
    this.#stillFor = moving ? 0 : this.#stillFor + dt;
    const hz = this.#stillFor > 1 ? IDLE_HZ : this.#sendHz;
    this.#sendAcc += dt * hz;
    if (this.#sendAcc < 1) return;
    this.#sendAcc = Math.min(this.#sendAcc - 1, 1);
    const m = this.#move;
    const weaponChanged = snap.weapon !== this.#lastWeapon;
    const v = snap.mode === 'vehicle' && snap.vehicle && snap.vehicle.seat === 0 ? snap.vehicle : null;
    moveFromSnapshot(snap, m, weaponChanged, v);
    m.seq = (m.seq + 1) >>> 0;
    m.clientTime = Math.round(performance.now()) >>> 0;
    m.ackSnapshot = this.decoder.latest?.seq ?? 0;
    this.#writer.reset();
    if (conn.sendRaw(encodeMove(this.#writer, m).toBytes())) {
      this.stats.movesSent++;
      if (weaponChanged) this.#lastWeapon = snap.weapon;
    }
  }

  /** netWalk with gameplay's player: step it along the path with teleports (testing aid). */
  #stepScripted(dt: number): void {
    const s = this.#scripted;
    if (!s) return;
    if (this.localPlayer !== s.lp) {
      this.#scripted = null;
      return;
    }
    const step = Math.min(s.speed * dt, s.total - s.done);
    if (step <= 0) {
      this.#scripted = null;
      return;
    }
    const p = s.lp.snapshot().position;
    const k = step / s.total;
    const x = p.x + s.dx * k;
    const z = p.z + s.dz * k;
    s.lp.teleport({ x, y: this.#groundY(x, z, p.y), z }, Math.atan2(s.dx, -s.dz));
    s.done += step;
  }

  #applySelfVitals(): void {
    const h = Math.round(this.self.health);
    const a = Math.round(this.self.armor);
    if (h === this.#appliedVitals.health && a === this.#appliedVitals.armor) return;
    this.#appliedVitals.health = h;
    this.#appliedVitals.armor = a;
    const lp = this.localPlayer;
    if (lp) lp.setHealth(h, a);
    else if (this.fallback) {
      this.fallback.snap.health = h;
      this.fallback.snap.armor = a;
    }
  }

  #factory(): RemoteAvatarFactory | null {
    const provided = this.#ctx.tryGet(RemoteAvatarFactoryToken);
    if (provided) return provided;
    return this.#capsuleFactory();
  }

  #capsuleFactory(): CapsuleAvatarFactory | null {
    if (!this.#capsules && this.#scene) {
      this.#capsules = new CapsuleAvatarFactory(this.#scene, this.#camera, () => this.#ctx.tryGet(WorldQueryToken));
    }
    return this.#capsules;
  }

  #ensureFallback(): FallbackPlayer | null {
    if (this.fallback) return this.fallback;
    const capsules = this.#capsuleFactory();
    if (!capsules || !this.#scene) return null;
    if (!this.#ctx.has(WorldQueryToken) && sceneIsEmpty(this.#scene)) this.stage = new FallbackStage(this.#scene);
    const appearance = this.client.character.value?.appearance ?? DEFAULT_APPEARANCE;
    this.#localAvatar = capsules.create('local', appearance, { local: true });
    this.fallback = new FallbackPlayer(this.#localAvatar);
    this.#ctx.get(EventsToken).emit('camera:override', { owner: 'net', active: true });
    return this.fallback;
  }

  #dropFallback(): void {
    if (!this.fallback) return;
    this.#localAvatar?.dispose();
    this.#localAvatar = null;
    this.fallback = null;
    this.stage?.dispose();
    this.stage = null;
    this.#ctx.get(EventsToken).emit('camera:override', { owner: 'net', active: false });
  }

  #groundY(x: number, z: number, y: number): number {
    const world = this.#ctx.tryGet(WorldQueryToken);
    if (!world) return this.stage ? 0 : y;
    return world.surfaceBelow(x, y + 2, z) ?? world.groundHeight(x, z);
  }

  #hud(): HudApi | null {
    return this.#ctx.tryGet(HudToken) ?? null;
  }

  #dropRemote(r: Remote): void {
    r.avatar?.dispose();
    this.remotes.delete(r.id);
  }

  #clearRemotes(): void {
    for (const r of this.remotes.values()) r.avatar?.dispose();
    this.remotes.clear();
    this.#farBlips.clear();
    this.#refreshBlips();
  }

  #refreshBlips(): void {
    const hud = this.#hud();
    if (!hud) return;
    const seen = new Set<number>();
    const players = this.client.players.value;
    if (this.#inSession) {
      for (const r of this.remotes.values()) {
        if (!r.hasView) continue;
        this.#setBlip(hud, r.id, r.view.position.x, r.view.position.z);
        seen.add(r.id);
      }
      for (const [id, [x, z]] of this.#farBlips) {
        if (seen.has(id) || !players.has(id)) continue;
        this.#setBlip(hud, id, x, z);
        seen.add(id);
      }
    }
    for (const id of this.#blipIds) {
      if (!seen.has(id)) {
        hud.removeBlip(`net:${id}`);
        this.#blipIds.delete(id);
      }
    }
  }

  #setBlip(hud: HudApi, id: number, x: number, z: number): void {
    const info = this.client.players.value.get(id);
    const friend = info ? this.client.isFriend(info.accountId) : false;
    hud.setBlip({ id: `net:${id}`, x, z, icon: friend ? 'friend' : 'player', label: this.client.playerName(id), color: friend ? undefined : '#5ec8ff' });
    this.#blipIds.add(id);
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Text safe inside the HUD's rich-text markup (*highlight*, [[action]]). */
export function plain(s: string): string {
  return s.replace(/[*[\]]/g, '');
}
