import { WebSocket } from 'ws';
import { encodeServer } from '../../shared/net/messages';
import { MsgType, type ServerControlType, type ServerPayload } from '../../shared/net/protocol';
import type { Principal } from '../auth/authService';
import type { Character } from '../db/repo/characters';
import type { ServerMetrics } from '../metrics';
import type { PlayerLink, ServerPlayer } from './entities';
import type { GameSession } from './session';

/**
 * One client WebSocket on the game server, and its protocol state:
 *
 *   hello     connected; must send Hello within HELLO_TIMEOUT_MS (else close 4001)
 *   auth      Hello received, access token being verified
 *   lobby     authenticated: may Join, call RPCs that need no session, Ping
 *   session   in a game session: Move, Fire, Chat, EnvDamage, Leave, RPCs, Join (switch)
 *   closed
 *
 * Abuse control per connection: a message token bucket (MSG_BURST, MSG_PER_S; excess is
 * dropped and, past FLOOD_LIMIT drops within FLOOD_WINDOW_MS, the connection is closed 4008),
 * and a protocol error counter (malformed messages are answered with Error bad_request; past
 * MAX_PROTOCOL_ERRORS the connection is closed 1008). Frames above
 * LIMITS.maxClientMessageBytes never reach this code: ws closes them with 1009.
 *
 * Close codes: 4001 unauthorized, 4002 protocol mismatch, 4003 banned, 4004 replaced by a
 * newer connection of the same account, 4005 kicked, 4008 rate limit / flood, 1008 protocol
 * violations, 1009 message too big, 1012 server restarting, 1013 try again later.
 */

export const CloseCode = {
  Unauthorized: 4001,
  ProtocolMismatch: 4002,
  Banned: 4003,
  Replaced: 4004,
  Kicked: 4005,
  RateLimited: 4008,
  PolicyViolation: 1008,
  TooBig: 1009,
  Restart: 1012,
  TryAgainLater: 1013,
} as const;

export type ConnState = 'hello' | 'auth' | 'lobby' | 'session' | 'closed';

export const HELLO_TIMEOUT_MS = 5_000;
export const MSG_BURST = 120;
export const MSG_PER_S = 60;
export const FLOOD_LIMIT = 300;
/** Dropped messages are counted over this window, so rare bursts of an honest client never add up. */
export const FLOOD_WINDOW_MS = 10_000;
export const MAX_PROTOCOL_ERRORS = 20;
/**
 * A peer that stops reading lets the server's send buffer grow. Snapshots already pause at
 * 256 KiB (session.ts); everything else (events, chat, RPC results, blips) would keep
 * queueing in memory, so past this the connection is cut (the player is held for the
 * reconnect grace like any other drop).
 */
export const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;

let nextConnId = 1;

export class ClientConnection implements PlayerLink {
  readonly id = nextConnId++;
  state: ConnState = 'hello';
  principal: Principal | null = null;
  /** The character this connection plays (chosen at Hello). */
  character: Character | null = null;
  player: ServerPlayer | null = null;
  session: GameSession | null = null;
  reconnectToken = '';
  helloTimer: NodeJS.Timeout | null = null;
  /** A Join is being processed (joins are not concurrent). */
  joining = false;
  /** Answered a WebSocket ping since the last keepalive round. */
  alive = true;
  /** When lobby presence (online, in no session) was last written for this connection (ms). */
  lobbyPresenceAt = 0;
  protocolErrors = 0;
  floodDrops = 0;
  floodWindowAt = 0;
  lastRecvAt: number;
  #tokens = MSG_BURST;
  #tokensAt: number;

  constructor(
    readonly ws: WebSocket,
    readonly ip: string | null,
    private readonly metrics: ServerMetrics,
    now: number,
  ) {
    this.lastRecvAt = now;
    this.#tokensAt = now;
  }

  get open(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  get bufferedAmount(): number {
    return this.ws.bufferedAmount;
  }

  get accountId(): string | null {
    return this.principal?.accountId ?? null;
  }

  send<T extends ServerControlType>(type: T, payload: ServerPayload<T>): void {
    if (!this.open) return;
    this.sendBytes(encodeServer(type, payload));
  }

  sendBytes(bytes: Uint8Array): void {
    if (!this.open) return;
    if (this.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.metrics.slowConsumersCut++;
      this.ws.terminate();
      return;
    }
    this.ws.send(bytes, { binary: true });
    this.metrics.bytesOut.add(bytes.length);
    this.metrics.msgsOut.add(1);
  }

  error(code: string, msg: string, fatal = false): void {
    this.send(MsgType.Error, { code, msg: msg.slice(0, 300), fatal });
  }

  close(code: number, reason: string): void {
    if (this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) return;
    this.ws.close(code, reason.slice(0, 120));
    // a peer that never completes the closing handshake is cut off
    setTimeout(() => {
      if (this.ws.readyState !== WebSocket.CLOSED) this.ws.terminate();
    }, 2_000).unref();
  }

  /** Message token bucket; false means drop this message. */
  takeMessageToken(now: number): boolean {
    this.#tokens = Math.min(MSG_BURST, this.#tokens + ((now - this.#tokensAt) / 1000) * MSG_PER_S);
    this.#tokensAt = now;
    if (this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }
}
