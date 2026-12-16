import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { DEFAULT_APPEARANCE, type PlayerMode, type PlayerSnapshot, type VehicleSnapshot } from '../../client/core/contracts';
import { ByteWriter } from '../../shared/net/bytes';
import { decodeServer, encodeClient } from '../../shared/net/messages';
import { emptyMove, encodeMove, type MoveState } from '../../shared/net/move';
import {
  MsgType, PROTOCOL_VERSION,
  type ClientControlType, type ClientPayload, type Correction, type FireRequest, type Joined, type JoinRequest, type PlayerInfo,
  type ServerPayload, type Welcome,
} from '../../shared/net/protocol';
import { packQuat, qGait, qHeading, qPos, qSigned, qUnit, qVel } from '../../shared/net/quant';
import type { RpcMethod, RpcParams } from '../../shared/net/rpc';
import { SnapshotDecoder, emptyPlayer, emptyVehicle, modeIndex, type EntityFrame } from '../../shared/net/snapshot';

/**
 * Headless game client: speaks the real wire protocol over a real WebSocket. Used by the
 * integration tests (tests/integration) and the load-test bots (tests/load/bots.ts); it is
 * also the reference for what the browser client (src/client/net) has to do:
 *
 *   connect -> Hello { v, token } -> Welcome -> Join -> Joined
 *   then Move at the snapshot rate, apply Corrections (adopt the server position and echo
 *   the correction id in Move.correctionAck), decode Snapshots with SnapshotDecoder, call
 *   RPCs with ids (and an idempotency key for money/ownership methods).
 *
 * Everything received is kept in plain arrays so tests can assert on it.
 */

export interface ReceivedError {
  code: string;
  msg: string;
  fatal?: boolean;
}

export interface MoveInput {
  x: number;
  y: number;
  z: number;
  heading?: number;
  /** Velocity reported with the move (m/s); default: derived from the previous move. */
  vx?: number;
  vy?: number;
  vz?: number;
  mode?: PlayerMode;
  gait?: number;
  /** undefined = unchanged, null = unarmed. */
  weapon?: string | null;
  /** Driver only: the vehicle's state (position defaults to the player's). */
  vehicle?: { heading?: number; speed?: number; throttle?: number; steer?: number; damage?: number } | null;
}

type Waiter = { test: () => boolean; resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

export class GameClient {
  readonly ws: WebSocket;
  readonly decoder = new SnapshotDecoder();
  welcome: Welcome | null = null;
  joined: Joined | null = null;
  redirect: ServerPayload<typeof MsgType.Redirect> | null = null;
  readonly corrections: Correction[] = [];
  readonly events: Array<{ k: string; d?: unknown }> = [];
  readonly errors: ReceivedError[] = [];
  readonly chats: Array<ServerPayload<typeof MsgType.ChatMsg>> = [];
  readonly playersJoined: PlayerInfo[] = [];
  readonly playersLeft: Array<{ id: number; reason: string }> = [];
  readonly lefts: string[] = [];
  blips: Array<[number, number, number]> = [];
  snapshots = 0;
  snapshotBytes = 0;
  bytesIn = 0;
  bytesOut = 0;
  msgsIn = 0;
  closeCode: number | null = null;
  closeReason = '';
  /** Apply corrections like a real client (adopt the position, ack the id). */
  autoCorrect = true;
  /** Called with every decoded snapshot frame (valid until the next one is decoded). */
  onSnapshot: ((frame: EntityFrame) => void) | null = null;
  readonly opened: Promise<void>;
  readonly closed: Promise<number>;
  /** Last reported position (after corrections). */
  readonly pos = { x: 0, y: 0, z: 0, heading: 0 };
  readonly move: MoveState = emptyMove();
  readonly #writer = new ByteWriter(128);
  readonly #rpcs = new Map<number, { done: (r: ServerPayload<typeof MsgType.RpcResult>) => void; fail: (e: Error) => void }>();
  readonly #waiters = new Set<Waiter>();
  readonly #t0 = performance.now();
  #rpcId = 0;
  #lastMoveAt = 0;

  constructor(
    readonly url: string,
    opts: { origin?: string; headers?: Record<string, string> } = {},
  ) {
    this.ws = new WebSocket(url, { perMessageDeflate: false, origin: opts.origin, headers: opts.headers, maxPayload: 1 << 20 });
    this.ws.binaryType = 'nodebuffer';
    this.opened = new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
      this.ws.once('unexpected-response', (_req, res) => reject(new Error(`upgrade refused: HTTP ${res.statusCode}`)));
    });
    this.closed = new Promise((resolve) => {
      this.ws.on('close', (code, reason) => {
        this.closeCode = code;
        this.closeReason = reason.toString();
        for (const r of this.#rpcs.values()) r.fail(new Error(`connection closed (${code} ${this.closeReason})`));
        this.#rpcs.clear();
        this.#poke();
        resolve(code);
      });
    });
    this.ws.on('error', () => undefined);
    this.ws.on('message', (data: Buffer, isBinary: boolean) => this.#onMessage(data, isBinary));
  }

  /** Open a connection (rejects if the upgrade is refused). */
  static async connect(url: string, opts?: { origin?: string; headers?: Record<string, string> }): Promise<GameClient> {
    const c = new GameClient(url, opts);
    await c.opened;
    return c;
  }

  /** Milliseconds since this client was created (the clock reported in Move.clientTime). */
  clientTime(): number {
    return Math.round(performance.now() - this.#t0);
  }

  get open(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  // --- sending --------------------------------------------------------------------------------

  send<T extends ClientControlType>(type: T, payload: ClientPayload<T>): void {
    this.sendRaw(encodeClient(type, payload));
  }

  sendRaw(bytes: Uint8Array | string, binary = true): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.bytesOut += typeof bytes === 'string' ? Buffer.byteLength(bytes) : bytes.length;
    this.ws.send(bytes, { binary });
  }

  async hello(token: string, extra: { reconnect?: string; character?: string; v?: number } = {}): Promise<Welcome> {
    this.send(MsgType.Hello, { v: extra.v ?? PROTOCOL_VERSION, token, reconnect: extra.reconnect, character: extra.character, client: 'headless' });
    await this.waitFor(() => this.welcome !== null || this.errors.some((e) => e.fatal) || this.closeCode !== null, 10_000, 'Welcome');
    if (!this.welcome) throw new Error(`no Welcome: ${JSON.stringify(this.errors.at(-1) ?? { close: this.closeCode })}`);
    return this.welcome;
  }

  /** Join and wait for Joined; rejects with the server's error (or a redirect). */
  async join(req: JoinRequest, timeoutMs = 10_000): Promise<Joined> {
    const errs = this.errors.length;
    this.joined = null;
    this.redirect = null;
    this.send(MsgType.Join, req);
    await this.waitFor(() => this.joined !== null || this.errors.length > errs || this.redirect !== null || this.closeCode !== null, timeoutMs, 'Joined');
    if (this.joined) return this.joined;
    if (this.redirect) throw new Error(`redirected: ${JSON.stringify(this.redirect)}`);
    const e = this.errors[errs];
    throw Object.assign(new Error(e ? `${e.code}: ${e.msg}` : `closed ${this.closeCode}`), { code: e?.code });
  }

  async leave(): Promise<string> {
    const n = this.lefts.length;
    this.send(MsgType.Leave, {});
    await this.waitFor(() => this.lefts.length > n, 5_000, 'Left');
    this.joined = null;
    return this.lefts.at(-1)!;
  }

  /** Call an RPC and wait for its result. */
  async rpc<M extends RpcMethod>(m: M, p?: RpcParams<M>, idem?: string): Promise<ServerPayload<typeof MsgType.RpcResult>> {
    const id = ++this.#rpcId;
    const done = new Promise<ServerPayload<typeof MsgType.RpcResult>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#rpcs.delete(id);
        reject(new Error(`rpc ${m} timed out`));
      }, 10_000);
      this.#rpcs.set(id, {
        done: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
        fail: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
    });
    this.send(MsgType.Rpc, { id, m, idem, p: p as Record<string, unknown> | undefined });
    return done;
  }

  /** RPC that must succeed: returns its result value. */
  async call<T = any>(m: RpcMethod, p?: Record<string, unknown>, idem?: string): Promise<T> {
    const r = await this.rpc(m as any, p as any, idem);
    if (!r.ok) throw Object.assign(new Error(`${m}: ${r.e.code}: ${r.e.msg}`), { code: r.e.code });
    return r.r as T;
  }

  chat(text: string): void {
    this.send(MsgType.Chat, { text });
  }

  fire(req: Omit<FireRequest, 't'>): void {
    this.send(MsgType.Fire, { ...req, t: this.clientTime() });
  }

  /** Report a predicted state. Velocity defaults to the displacement since the last move. */
  sendMove(m: MoveInput): void {
    const now = performance.now();
    const dt = this.#lastMoveAt ? (now - this.#lastMoveAt) / 1000 : 0;
    const vx = m.vx ?? (dt > 0 ? (m.x - this.pos.x) / dt : 0);
    const vy = m.vy ?? (dt > 0 ? (m.y - this.pos.y) / dt : 0);
    const vz = m.vz ?? (dt > 0 ? (m.z - this.pos.z) / dt : 0);
    this.#lastMoveAt = now;
    const heading = m.heading ?? this.pos.heading;
    const mv = this.move;
    mv.seq++;
    mv.clientTime = this.clientTime();
    mv.ackSnapshot = this.decoder.latest?.seq ?? 0;
    mv.x = qPos(m.x);
    mv.y = qPos(m.y);
    mv.z = qPos(m.z);
    mv.heading = qHeading(heading);
    mv.vx = qVel(vx);
    mv.vy = qVel(vy);
    mv.vz = qVel(vz);
    mv.mode = modeIndex(m.mode ?? 'onfoot');
    const hs = Math.hypot(vx, vz);
    mv.gait = qGait(m.gait ?? (hs < 0.2 ? 0 : hs < 2.5 ? 1 : hs < 6.5 ? 2 : 3));
    mv.flags = 0;
    mv.weapon = m.weapon;
    mv.hasVehicle = !!m.vehicle;
    if (m.vehicle) {
      const h = m.vehicle.heading ?? heading;
      mv.vX = mv.x;
      mv.vY = mv.y;
      mv.vZ = mv.z;
      mv.vRot = packQuat(0, Math.sin(-h / 2), 0, Math.cos(-h / 2));
      mv.vVx = mv.vx;
      mv.vVy = mv.vy;
      mv.vVz = mv.vz;
      mv.vSteer = qSigned(m.vehicle.steer ?? 0);
      mv.vThrottle = qUnit(m.vehicle.throttle ?? 0.5);
      mv.vBrake = 0;
      mv.vRpm = 100;
      mv.vFlags = 0;
      mv.vDamage = qUnit(m.vehicle.damage ?? 0);
    }
    this.pos.x = m.x;
    this.pos.y = m.y;
    this.pos.z = m.z;
    this.pos.heading = heading;
    this.#writer.reset();
    this.sendRaw(encodeMove(this.#writer, mv).toBytes());
  }

  /** Forget the previous move time (next move reports zero velocity unless given). */
  resetMoveClock(): void {
    this.#lastMoveAt = 0;
  }

  close(code = 1000): void {
    try {
      this.ws.close(code);
    } catch {
      this.ws.terminate();
    }
  }

  /** Drop the TCP connection without a close handshake (simulates a network loss). */
  drop(): void {
    this.ws.terminate();
  }

  // --- reading --------------------------------------------------------------------------------

  /** Player entity ids in the newest snapshot. */
  visiblePlayers(): number[] {
    const f = this.decoder.latest;
    return f ? Array.from(f.pIds.subarray(0, f.pCount)) : [];
  }

  visibleVehicles(): number[] {
    const f = this.decoder.latest;
    return f ? Array.from(f.vIds.subarray(0, f.vCount)) : [];
  }

  /** State of player `id` in the newest snapshot, or null when it is not in it. */
  player(id: number): PlayerSnapshot | null {
    const f: EntityFrame | null = this.decoder.latest;
    if (!f) return null;
    const i = f.findPlayer(id);
    return i < 0 ? null : this.decoder.readPlayer(f, i, emptyPlayer());
  }

  vehicle(netId: number): VehicleSnapshot | null {
    const f = this.decoder.latest;
    if (!f) return null;
    const i = f.findVehicle(netId);
    return i < 0 ? null : this.decoder.readVehicle(f, i, emptyVehicle());
  }

  /** Corrections that rejected a Move (not seat changes or respawns pushed by the server). */
  rejections(): Correction[] {
    return this.corrections.filter((c) => c.reason !== 'seat' && c.reason !== 'exit' && c.reason !== 'respawn');
  }

  eventsOf(kind: string): unknown[] {
    return this.events.filter((e) => e.k === kind).map((e) => e.d);
  }

  /** Resolve when `test` holds (checked after every message), reject after `timeoutMs`. */
  waitFor(test: () => boolean, timeoutMs = 5_000, what = 'condition'): Promise<void> {
    if (test()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const w: Waiter = {
        test,
        resolve: () => {
          clearTimeout(w.timer);
          this.#waiters.delete(w);
          resolve();
        },
        reject,
        timer: setTimeout(() => {
          this.#waiters.delete(w);
          reject(new Error(`timed out after ${timeoutMs} ms waiting for ${what}`));
        }, timeoutMs),
      };
      this.#waiters.add(w);
    });
  }

  #poke(): void {
    for (const w of this.#waiters) if (w.test()) w.resolve();
  }

  #onMessage(data: Buffer, isBinary: boolean): void {
    this.bytesIn += data.length;
    this.msgsIn++;
    if (!isBinary || data.length === 0) return;
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.length);
    if (bytes[0] === MsgType.Snapshot) {
      const frame = this.decoder.decode(bytes);
      this.snapshots++;
      this.snapshotBytes += bytes.length;
      this.onSnapshot?.(frame);
      this.#poke();
      return;
    }
    const msg = decodeServer(bytes);
    switch (msg.type) {
      case MsgType.Welcome:
        this.welcome = msg.data;
        break;
      case MsgType.Joined: {
        this.joined = msg.data;
        this.decoder.reset();
        const sp = msg.data.spawn;
        this.pos.x = sp.p[0];
        this.pos.y = sp.p[1];
        this.pos.z = sp.p[2];
        this.pos.heading = sp.h;
        this.#lastMoveAt = 0;
        break;
      }
      case MsgType.Left:
        this.lefts.push(msg.data.reason);
        break;
      case MsgType.Correction: {
        const c = msg.data;
        this.corrections.push(c);
        if (this.autoCorrect) {
          this.pos.x = c.p[0];
          this.pos.y = c.p[1];
          this.pos.z = c.p[2];
          this.pos.heading = c.h;
          this.move.correctionAck = c.id;
          this.#lastMoveAt = 0;
        }
        break;
      }
      case MsgType.RpcResult: {
        const cb = this.#rpcs.get(msg.data.id);
        this.#rpcs.delete(msg.data.id);
        cb?.done(msg.data);
        break;
      }
      case MsgType.ChatMsg:
        this.chats.push(msg.data);
        break;
      case MsgType.PlayerJoined:
        this.playersJoined.push(msg.data);
        break;
      case MsgType.PlayerLeft:
        this.playersLeft.push(msg.data);
        break;
      case MsgType.Event:
        this.events.push(msg.data);
        break;
      case MsgType.Error:
        this.errors.push(msg.data);
        break;
      case MsgType.Redirect:
        this.redirect = msg.data;
        break;
      case MsgType.Blips:
        this.blips = msg.data.b;
        break;
      default:
        break;
    }
    this.#poke();
  }
}

/** A fresh client idempotency key. */
export function idemKey(): string {
  return randomBytes(12).toString('base64url');
}

/** Sign up a guest over HTTP; returns its access token and account id. */
export async function guestLogin(httpBase: string): Promise<{ token: string; accountId: string; username: string }> {
  const r = await fetch(`${httpBase}/auth/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const j = (await r.json()) as any;
  if (!r.ok) throw new Error(`guest: ${r.status} ${JSON.stringify(j)}`);
  return { token: j.accessToken, accountId: j.account.id, username: j.account.username };
}

/** Create a character over HTTP; returns its id. */
export async function createCharacter(httpBase: string, token: string, name = 'Bot Driver'): Promise<string> {
  const r = await fetch(`${httpBase}/characters`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ name, appearance: DEFAULT_APPEARANCE }),
  });
  const j = (await r.json()) as any;
  if (!r.ok) throw new Error(`create character: ${r.status} ${JSON.stringify(j)}`);
  return j.character.id;
}
