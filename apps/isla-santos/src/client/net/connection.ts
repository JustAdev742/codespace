import { decodeServer, encodeClient, type DecodedServer } from '../../shared/net/messages';
import { RPC_METHODS, type RpcMethod, type RpcParams } from '../../shared/net/rpc';
import {
  LIMITS, MsgType, PROTOCOL_VERSION,
  type ClientControlType, type ClientPayload, type Welcome,
} from '../../shared/net/protocol';
import { ServiceError } from '../../shared/services/api';
import { ClockSync } from './clock';
import type { HttpApi } from './http';

/**
 * The game socket: one WebSocket to the authoritative server, with
 *
 * - the handshake: a fresh access token (refreshed first if it is about to expire) in Hello,
 *   plus the reconnect token from the previous Welcome, so a dropped connection resumes the
 *   player the server is holding (RECONNECT_GRACE_S) instead of starting over;
 * - automatic reconnection with exponential backoff and jitter (0.5 s doubling to 15 s, at
 *   most MAX_ATTEMPTS tries) after any unexpected close; close codes that retrying cannot
 *   fix (protocol mismatch, banned, signed in elsewhere, kicked) stop with a reason instead;
 * - clock sync and link quality: Ping/Pong every 2 s (four quick ones after connecting) feed
 *   ClockSync (server clock offset, RTT, jitter);
 * - request/response RPCs with ids and timeouts. Money/ownership RPCs carry an idempotency
 *   key; when the connection drops before their answer they are sent again with the SAME key
 *   after reconnecting, so the server applies them at most once and the client still learns
 *   the outcome. Other pending RPCs fail with `unavailable`.
 *
 * Snapshots (binary, high rate) are handed to `onSnapshot` undecoded; control messages are
 * decoded and validated (zod) before `onMessage` sees them.
 */

export type ConnState = 'offline' | 'connecting' | 'online' | 'reconnecting' | 'failed';

export interface ConnectionListener {
  state(s: ConnState, why: string): void;
  welcome(w: Welcome): void;
  message(m: DecodedServer): void;
  snapshot(bytes: Uint8Array, nowMs: number): void;
}

interface PendingRpc {
  id: number;
  m: RpcMethod;
  p: Record<string, unknown> | undefined;
  idem: string | undefined;
  resolve(v: unknown): void;
  reject(e: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

export const MAX_ATTEMPTS = 20;
const RPC_TIMEOUT_MS = 15_000;
const PING_MS = 2_000;

/** Close codes the server uses (src/server/game/gameServer.ts CloseCode). */
const FATAL_CLOSES: Record<number, string> = {
  4002: 'This version of the game is out of date: reload the page.',
  4003: 'This account is banned.',
  4004: 'Signed in from another window or device.',
  4005: 'Removed from the session by the server.',
};

/** Backoff before reconnect attempt `n` (1-based), with +-25 % jitter. */
export function backoffMs(n: number, rand: () => number = Math.random): number {
  const base = Math.min(15_000, 500 * 2 ** Math.max(0, n - 1));
  return Math.round(base * (0.75 + rand() * 0.5));
}

const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** A fresh idempotency key: 16 random characters of [A-Za-z0-9_-] (96 bits). */
export function idemKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += KEY_ALPHABET[b & 63];
  return s;
}

export class Connection {
  state: ConnState = 'offline';
  welcome: Welcome | null = null;
  readonly clock = new ClockSync();
  /** Reconnect attempt counter (0 while connected). */
  attempt = 0;
  /** Local time (ms) of the next reconnect attempt, or 0. */
  retryAt = 0;
  /** Why the last connection ended / failed (shown by the UI). */
  lastReason = '';
  stats = { bytesIn: 0, bytesOut: 0, msgsIn: 0, msgsOut: 0, snapshots: 0, reconnects: 0 };
  /** Character to play (Hello.character); undefined = the account's most recent one. */
  character: string | undefined;

  #ws: WebSocket | null = null;
  #url: string;
  #reconnectToken: string | null = null;
  #intentional = false;
  #pingTimer: ReturnType<typeof setInterval> | null = null;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #connectWaiters: Array<{ resolve(w: Welcome): void; reject(e: Error): void }> = [];
  readonly #rpcs = new Map<number, PendingRpc>();
  #rpcId = 0;
  #pingsSent = 0;

  constructor(
    readonly http: HttpApi,
    url: string,
    private readonly listener: ConnectionListener,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.#url = url;
  }

  get url(): string {
    return this.#url;
  }

  get open(): boolean {
    return this.state === 'online' && this.#ws?.readyState === WebSocket.OPEN;
  }

  /** Connect (or reconnect) and resolve with the Welcome; rejects when the attempt fails for good. */
  connect(url?: string): Promise<Welcome> {
    if (url) this.#url = url;
    this.#intentional = false;
    this.attempt = 0;
    const p = new Promise<Welcome>((resolve, reject) => this.#connectWaiters.push({ resolve, reject }));
    this.#open('connecting');
    return p;
  }

  /** Close on purpose (sign out, leave online): no reconnection. */
  disconnect(why = 'signed out'): void {
    this.#intentional = true;
    this.#clearTimers();
    this.#reconnectToken = null;
    const ws = this.#ws;
    this.#ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, 'bye');
    this.#failPending(new ServiceError('unavailable', 'disconnected'), true);
    this.#setState('offline', why);
  }

  /**
   * Drop the socket as if the network failed (no Leave, no close handshake on our side):
   * the server holds the player and this client reconnects and resumes. Debug/testing aid.
   */
  simulateDrop(): void {
    const ws = this.#ws;
    if (!ws) return;
    ws.close(4900, 'simulated network loss');
  }

  /** Move to another server process (Redirect); the caller sends Join after the Welcome. */
  switchServer(url: string): Promise<Welcome> {
    const ws = this.#ws;
    this.#ws = null;
    this.#clearTimers();
    if (ws && ws.readyState <= WebSocket.OPEN) {
      ws.onclose = null;
      ws.close(1000, 'redirect');
    }
    return this.connect(url);
  }

  send<T extends ClientControlType>(type: T, payload: ClientPayload<T>): boolean {
    return this.sendRaw(encodeClient(type, payload));
  }

  sendRaw(bytes: Uint8Array): boolean {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    if (bytes.length > LIMITS.maxClientMessageBytes) throw new Error(`[net] message of ${bytes.length} bytes exceeds the limit`);
    ws.send(bytes as Uint8Array<ArrayBuffer>);
    this.stats.bytesOut += bytes.length;
    this.stats.msgsOut++;
    return true;
  }

  /** Call a game RPC; money/ownership methods get an idempotency key automatically. */
  rpc<M extends RpcMethod>(m: M, p?: RpcParams<M>, idem?: string): Promise<unknown> {
    const key = idem ?? (RPC_METHODS[m].idem ? idemKey() : undefined);
    return new Promise((resolve, reject) => {
      const id = (this.#rpcId = (this.#rpcId + 1) >>> 0) || (this.#rpcId = 1);
      const entry: PendingRpc = {
        id, m, p: p as Record<string, unknown> | undefined, idem: key, resolve, reject,
        timer: setTimeout(() => {
          this.#rpcs.delete(id);
          reject(new ServiceError('timeout', `${m} timed out`));
        }, RPC_TIMEOUT_MS),
      };
      this.#rpcs.set(id, entry);
      if (!this.#sendRpc(entry) && !key) {
        this.#rpcs.delete(id);
        clearTimeout(entry.timer);
        reject(new ServiceError('unavailable', 'not connected'));
      }
    });
  }

  // --- internals -------------------------------------------------------------------------------

  #sendRpc(r: PendingRpc): boolean {
    if (this.state !== 'online') return false;
    return this.send(MsgType.Rpc, { id: r.id, m: r.m, idem: r.idem, p: r.p });
  }

  #setState(s: ConnState, why: string): void {
    if (why) this.lastReason = why;
    if (this.state === s && !why) return;
    this.state = s;
    this.listener.state(s, why);
  }

  #open(state: 'connecting' | 'reconnecting'): void {
    this.#setState(state, '');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.#url);
    } catch (e) {
      this.#scheduleRetry(`cannot open ${this.#url}: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.#ws = ws;
    ws.onopen = () => {
      void this.#hello(ws);
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (this.#ws !== ws || !(ev.data instanceof ArrayBuffer)) return;
      this.#onMessage(new Uint8Array(ev.data));
    };
    ws.onclose = (ev: CloseEvent) => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.#onClose(ev.code, ev.reason);
    };
    ws.onerror = () => undefined; // onclose follows with the details
  }

  async #hello(ws: WebSocket): Promise<void> {
    let token: string;
    try {
      token = await this.http.accessToken();
    } catch (e) {
      ws.close(1000, 'no token');
      this.#fail(e instanceof ServiceError && e.code === 'unavailable' ? 'Cannot reach the game server.' : 'Signed out: sign in again.');
      return;
    }
    if (this.#ws !== ws || ws.readyState !== WebSocket.OPEN) return;
    this.send(MsgType.Hello, {
      v: PROTOCOL_VERSION, token, reconnect: this.#reconnectToken ?? undefined, character: this.character, client: 'browser',
    });
  }

  #onMessage(bytes: Uint8Array): void {
    this.stats.bytesIn += bytes.length;
    this.stats.msgsIn++;
    if (bytes.length === 0) return;
    const now = this.now();
    if (bytes[0] === MsgType.Snapshot) {
      this.stats.snapshots++;
      this.listener.snapshot(bytes, now);
      return;
    }
    let msg: DecodedServer;
    try {
      msg = decodeServer(bytes);
    } catch (e) {
      console.warn('[net] dropped an invalid server message', e);
      return;
    }
    switch (msg.type) {
      case MsgType.Welcome:
        this.#onWelcome(msg.data);
        break;
      case MsgType.Pong:
        this.clock.pong(msg.data.t, msg.data.s, now);
        break;
      case MsgType.RpcResult: {
        const r = this.#rpcs.get(msg.data.id);
        if (!r) break;
        this.#rpcs.delete(msg.data.id);
        clearTimeout(r.timer);
        if (msg.data.ok) r.resolve(msg.data.r);
        else r.reject(new ServiceError(msg.data.e.code, msg.data.e.msg));
        break;
      }
      case MsgType.Error:
        if (msg.data.fatal) this.lastReason = msg.data.msg;
        break;
      default:
        break;
    }
    this.listener.message(msg);
  }

  #onWelcome(w: Welcome): void {
    this.welcome = w;
    this.#reconnectToken = w.reconnect;
    if (this.attempt > 0) this.stats.reconnects++;
    this.attempt = 0;
    this.retryAt = 0;
    this.#setState('online', '');
    this.#startPings();
    // money/ownership requests interrupted by the drop: same idempotency key, applied once
    for (const r of this.#rpcs.values()) this.#sendRpc(r);
    this.listener.welcome(w);
    const waiters = this.#connectWaiters;
    this.#connectWaiters = [];
    for (const c of waiters) c.resolve(w);
  }

  #onClose(code: number, reason: string): void {
    this.#clearTimers();
    if (this.#intentional) return;
    const fatal = FATAL_CLOSES[code];
    if (fatal) {
      this.#failPending(new ServiceError('unavailable', fatal), true);
      this.#fail(fatal);
      return;
    }
    if (code === 4001) {
      // the access token was refused: refresh once, then retry
      this.http.refresh().then(
        () => this.#scheduleRetry('Session expired: reconnecting'),
        () => this.#fail('Signed out: sign in again.'),
      );
      return;
    }
    this.#failPending(new ServiceError('unavailable', 'connection lost'), false);
    this.#scheduleRetry(reason || (code === 1012 ? 'Server restarting' : 'Connection lost'));
  }

  #scheduleRetry(why: string): void {
    this.attempt++;
    if (this.attempt > MAX_ATTEMPTS) {
      this.#failPending(new ServiceError('unavailable', 'connection lost'), true);
      this.#fail(`${why}: gave up after ${MAX_ATTEMPTS} attempts.`);
      return;
    }
    const delay = backoffMs(this.attempt);
    this.retryAt = this.now() + delay;
    this.#setState('reconnecting', why);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      this.#open('reconnecting');
    }, delay);
  }

  #fail(why: string): void {
    this.#clearTimers();
    this.#setState('failed', why);
    const waiters = this.#connectWaiters;
    this.#connectWaiters = [];
    for (const c of waiters) c.reject(new ServiceError('unavailable', why));
  }

  /** Reject pending RPCs; idempotent ones survive a reconnect unless `all`. */
  #failPending(err: Error, all: boolean): void {
    for (const [id, r] of this.#rpcs) {
      if (!all && r.idem) continue;
      this.#rpcs.delete(id);
      clearTimeout(r.timer);
      r.reject(err);
    }
  }

  #startPings(): void {
    this.#pingsSent = 0;
    const ping = () => {
      this.#pingsSent++;
      this.send(MsgType.Ping, { t: this.now() });
    };
    ping();
    // four quick pings for a fast first estimate, then one every PING_MS
    let quick = 0;
    this.#pingTimer = setInterval(() => {
      ping();
      if (++quick === 4 && this.#pingTimer) {
        clearInterval(this.#pingTimer);
        this.#pingTimer = setInterval(ping, PING_MS);
      }
    }, 250);
  }

  #clearTimers(): void {
    if (this.#pingTimer) clearInterval(this.#pingTimer);
    this.#pingTimer = null;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
  }
}
