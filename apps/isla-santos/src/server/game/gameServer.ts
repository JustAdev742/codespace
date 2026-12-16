import { randomBytes, randomInt } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { isIP, type Socket } from 'node:net';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { ProtocolError } from '../../shared/net/bytes';
import { decodeClient } from '../../shared/net/messages';
import {
  ErrorCode, LIMITS, MsgType, PROTOCOL_VERSION, WS_PATH,
  type ClientPayload, type JoinRequest, type SessionType,
} from '../../shared/net/protocol';
import { EventKind, type SessionInfo, type VehicleDto } from '../../shared/net/rpc';
import { tuningToJson } from '../../shared/net/snapshot';
import { FIRST_SPAWNS, catalog, vehicleContentId, type VehicleId } from '../../shared/services/catalog';
import type { AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { Db } from '../db/db';
import { getCharacter, incrementStats, listCharacters, saveCharacterState, type Character } from '../db/repo/characters';
import { audit } from '../db/repo/audit';
import { areFriends } from '../db/repo/friends';
import { getInventory, spendAmmo } from '../db/repo/inventory';
import {
  getVehicle, markVehicleDestroyed, markVehicleOut, markVehicleStored, outSessionIds, returnVehiclesOfSessions, saveOutVehicleCondition,
} from '../db/repo/vehicles';
import { GameError, isUnavailableError } from '../errors';
import type { Log } from '../log';
import type { ServerMetrics } from '../metrics';
import type { InviteStore } from '../redis/invites';
import type { PresenceStore } from '../redis/presence';
import type { RateLimiter } from '../redis/rateLimit';
import type { ReconnectTokens } from '../redis/reconnect';
import type { SessionAd, SessionRegistry } from '../redis/sessionRegistry';
import type { AdmissionTickets } from '../redis/tickets';
import { vehicleDto, type Economy } from '../services/economy';
import type { CharacterService } from '../services/characters';
import type { MissionService } from '../services/missions';
import { RpcRouter, type RpcPlayer } from '../services/rpc';
import { MapCollision, type WorldCollisionProvider } from './collision';
import { ClientConnection, CloseCode, HELLO_TIMEOUT_MS, FLOOD_LIMIT, FLOOD_WINDOW_MS, MAX_PROTOCOL_ERRORS } from './connection';
import { ServerPlayer, type ServerVehicle } from './entities';
import type { GameHost } from './loop';
import { GameSession, type SessionHooks, type SessionOptions, type Spawn } from './session';

/**
 * The real-time game server of one process: the WebSocket endpoint (WS_PATH on the HTTP
 * server), authentication, matchmaking and admission, the sessions it hosts, reconnection,
 * persistence of players while they play, and the GameHost the tick loop drives.
 *
 * Connection flow:
 *   upgrade   path, Origin (CORS_ORIGINS), capacity, simultaneous connections per IP
 *             (MAX_CONNECTIONS_PER_IP), per-IP connect rate (RL_CONNECT_IP)
 *   Hello     protocol version, access token (AuthService.authenticate: signature, expiry,
 *             revoked login, ban), one connection per account (a newer one replaces the
 *             older, close 4004), character choice -> Welcome (+ reconnect token)
 *   Join      matchmake | create | code | invite | session (+ ticket) | friend:
 *             admission by session type, a seat reserved in the cluster registry, then
 *             Joined here, or Redirect to the server hosting the session with a ticket.
 *             Session slots are a shared resource: creating one is rate-limited per
 *             account (RL_SESSION_CREATE), non-public sessions may fill at most
 *             privateSessionLimit() of the MAX_SESSIONS slots (the rest stay free for
 *             matchmaking), and an empty non-public session closes after
 *             PRIVATE_EMPTY_MS instead of lingering like a public one. Code joins are
 *             rate-limited per account and per IP (RL_JOIN_CODE), and every Join per
 *             account (RL_JOIN_ACCOUNT).
 *   play      Move/Fire/Chat/EnvDamage into the session, RPCs through RpcRouter
 *   drop      the player is held frozen in its session for RECONNECT_GRACE_S; a new
 *             connection of the same account (any character choice but a different one)
 *             resumes it with Joined { resumed: true }; after the grace it is saved and
 *             removed. Leave removes at once.
 *
 * Persistence: position/health/armor autosave every AUTOSAVE_MS and on leave, rounds fired
 * flushed with it, the condition of a personal vehicle that is out saved with it, personal
 * vehicles stored back (with their condition) when their owner leaves, missions'
 * checkpoints written as they are reached. Housekeeping returns vehicles of sessions whose
 * server died (in their last autosaved condition).
 */

export interface GameServerDeps {
  cfg: ServerConfig;
  log: Log;
  db: Db;
  metrics: ServerMetrics;
  auth: AuthService;
  characters: CharacterService;
  economy: Economy;
  missions: MissionService;
  limiter: RateLimiter;
  presence: PresenceStore;
  registry: SessionRegistry;
  invites: InviteStore;
  reconnect: ReconnectTokens;
  tickets: AdmissionTickets;
  /** WebSocket URL other processes redirect players to for sessions hosted here. */
  publicUrl(): string;
}

export interface GameServerOptions {
  collision?: WorldCollisionProvider;
  clock?: () => number;
  respawnDelayMs?: number;
  minRespawnMs?: number;
  autosaveMs?: number;
  /** Empty sessions close after this long (ms). */
  emptySessionMs?: number;
  helloTimeoutMs?: number;
  /** Most simultaneous connections this process accepts. */
  maxConnections?: number;
}

const SESSION_AD_MS = 5_000;
const PRESENCE_MS = 20_000;
const KEEPALIVE_MS = 15_000;
const REAUTH_MS = 60_000;
const VEHICLE_HOUSEKEEPING_MS = 60_000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** An empty private/friends/invite/solo session closes after this long (nobody can matchmake into it). */
export const PRIVATE_EMPTY_MS = 5_000;

/**
 * How many of `maxSessions` slots non-public sessions may occupy: a quarter (at least one)
 * stays reserved for public matchmaking, so private/solo sessions alone cannot fill a
 * process. With a single slot there is nothing to reserve.
 */
export function privateSessionLimit(maxSessions: number): number {
  return maxSessions <= 1 ? maxSessions : maxSessions - Math.max(1, Math.floor(maxSessions / 4));
}

export class GameServer implements GameHost {
  readonly wss: WebSocketServer;
  readonly sessions = new Map<string, GameSession>();
  /** Every player on this process (connected or held), by account. */
  readonly players = new Map<string, ServerPlayer>();
  readonly connections = new Set<ClientConnection>();
  readonly rpc: RpcRouter;
  readonly world: WorldCollisionProvider;
  readonly sessionOpts: SessionOptions;
  readonly #sessionOf = new Map<ServerPlayer, GameSession>();
  readonly #connOf = new Map<string, ClientConnection>();
  readonly #hooks: SessionHooks;
  readonly #clock: () => number;
  readonly #opts: Required<Omit<GameServerOptions, 'collision' | 'clock'>>;
  readonly #cors: Set<string>;
  #accepting = true;
  #draining = false;
  #mmLock: Promise<unknown> = Promise.resolve();
  #lastSecond = 0;
  #lastAds = 0;
  #lastKeepalive = 0;
  #lastReauth = 0;
  #lastVehicleHousekeeping = 0;
  readonly #published = new Map<string, number>();
  /** Open and upgrading sockets per client IP (released when the socket closes). */
  readonly #ipSockets = new Map<string, number>();

  constructor(
    private readonly d: GameServerDeps,
    opts: GameServerOptions = {},
  ) {
    const g = d.cfg.game;
    this.#clock = opts.clock ?? Date.now;
    this.world = opts.collision ?? new MapCollision();
    this.#opts = {
      respawnDelayMs: opts.respawnDelayMs ?? 6_000,
      minRespawnMs: opts.minRespawnMs ?? 2_500,
      autosaveMs: opts.autosaveMs ?? 30_000,
      emptySessionMs: opts.emptySessionMs ?? 30_000,
      helloTimeoutMs: opts.helloTimeoutMs ?? HELLO_TIMEOUT_MS,
      maxConnections: opts.maxConnections ?? Math.max(64, g.maxSessions * g.sessionCapacity * 1.25),
    };
    this.sessionOpts = {
      tickHz: g.tickHz, snapshotHz: g.snapshotHz, interestNearM: g.interestNearM, interestFarM: g.interestFarM,
      interestFarDivisor: g.interestFarDivisor, blipIntervalMs: g.blipIntervalMs,
      respawnDelayMs: this.#opts.respawnDelayMs, minRespawnMs: this.#opts.minRespawnMs,
    };
    this.#cors = new Set(d.cfg.corsOrigins);
    this.rpc = new RpcRouter({
      db: d.db, economy: d.economy, missions: d.missions, limiter: d.limiter, rpcBucket: d.cfg.rateLimits.rpcAccount, metrics: d.metrics,
      log: d.log.child({ mod: 'rpc' }),
    });
    this.wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.maxClientMessageBytes, perMessageDeflate: false, clientTracking: false });
    const log = d.log;
    this.#hooks = {
      log, metrics: d.metrics,
      checkpoint: (p, index, atMs) => {
        const a = p.mission;
        if (!a) return;
        void this.rpc
          .serialize(p.characterId, () => d.missions.recordCheckpoint(p.characterId, a.attemptId, index, atMs))
          .catch((err: unknown) => log.warn({ err: errText(err), characterId: p.characterId }, '[game] checkpoint write failed'));
      },
      death: (victim, killer) => {
        void incrementStats(d.db, victim.characterId, { deaths: 1 }).catch(() => undefined);
        if (killer) void incrementStats(d.db, killer.characterId, { kills: 1 }).catch(() => undefined);
      },
      vehicleDestroyed: (v) => this.#vehicleDestroyed(v),
      // deferred: the session is iterating its players when this fires
      violations: (p, reason, count) => void setImmediate(() => this.#kickForViolations(p, reason, count)),
    };
  }

  get sessionCount(): number {
    return this.sessions.size;
  }

  get playerCount(): number {
    return this.players.size;
  }

  /** Accept WebSocket upgrades on the HTTP server. */
  attach(server: Server): void {
    server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
      void this.#onUpgrade(req, socket, head);
    });
  }

  // --- connection lifecycle -------------------------------------------------------------------

  async #onUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): Promise<void> {
    socket.on('error', () => socket.destroy());
    const path = (req.url ?? '/').split('?')[0];
    if (path !== WS_PATH) return rejectUpgrade(socket, 404, 'Not Found');
    if (!this.#accepting) return rejectUpgrade(socket, 503, 'Service Unavailable');
    const origin = req.headers.origin;
    if (typeof origin === 'string' && !this.#cors.has('*') && !this.#cors.has(origin)) return rejectUpgrade(socket, 403, 'Forbidden');
    if (this.connections.size >= this.#opts.maxConnections) return rejectUpgrade(socket, 503, 'Service Unavailable');
    const ip = clientIp(req, this.d.cfg.trustProxy);
    // Count the socket against its IP before the first await, so a burst of parallel
    // upgrades cannot all pass the check; the count drops when the socket closes, whatever
    // happens to it (refused below, handshake aborted by ws, or a WebSocket that ends).
    const ipKey = ip ?? 'unknown';
    const held = this.#ipSockets.get(ipKey) ?? 0;
    if (held >= this.d.cfg.game.maxConnectionsPerIp) {
      this.d.metrics.upgradesRefused++;
      return rejectUpgrade(socket, 429, 'Too Many Requests', 10);
    }
    this.#ipSockets.set(ipKey, held + 1);
    socket.once('close', () => {
      const n = (this.#ipSockets.get(ipKey) ?? 1) - 1;
      if (n > 0) this.#ipSockets.set(ipKey, n);
      else this.#ipSockets.delete(ipKey);
    });
    try {
      const rl = await this.d.limiter.take('connect', ip ?? 'unknown', this.d.cfg.rateLimits.connectIp);
      if (!rl.allowed) {
        this.d.metrics.upgradesRefused++;
        return rejectUpgrade(socket, 429, 'Too Many Requests', Math.ceil(rl.retryAfterMs / 1000));
      }
    } catch {
      // the limiter degrades to process-local buckets itself; never block on it
    }
    if (socket.destroyed) return;
    this.wss.handleUpgrade(req, socket, head, (ws) => this.#onConnection(ws, ip));
  }

  #onConnection(ws: WebSocket, ip: string | null): void {
    const now = this.#clock();
    const conn = new ClientConnection(ws, ip, this.d.metrics, now);
    if (!this.#accepting) {
      conn.close(CloseCode.Restart, 'server restarting');
      return;
    }
    this.connections.add(conn);
    conn.helloTimer = setTimeout(() => {
      if (conn.state === 'hello') {
        conn.error(ErrorCode.Unauthorized, 'send Hello first', true);
        conn.close(CloseCode.Unauthorized, 'hello timeout');
      }
    }, this.#opts.helloTimeoutMs);
    conn.helloTimer.unref();
    ws.on('message', (data: RawData, isBinary: boolean) => this.#onMessage(conn, data, isBinary));
    ws.on('close', () => this.#onClose(conn));
    ws.on('error', (err: Error) => {
      // oversized frames (1009) and broken sockets land here; ws closes the socket itself
      this.d.log.debug({ conn: conn.id, err: err.message }, '[game] socket error');
    });
    ws.on('pong', () => {
      conn.alive = true;
    });
  }

  #onClose(conn: ClientConnection): void {
    if (conn.state === 'closed') return;
    conn.state = 'closed';
    this.connections.delete(conn);
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    const accountId = conn.accountId;
    if (accountId && this.#connOf.get(accountId) === conn) this.#connOf.delete(accountId);
    const p = conn.player;
    conn.player = null;
    conn.session = null;
    if (accountId && !p && !this.players.has(accountId) && !this.#connOf.has(accountId)) {
      // a lobby connection went away: no longer online (a held player keeps its presence)
      void this.d.presence.clear(accountId, this.d.cfg.serverId).catch(() => undefined);
    }
    if (!p || p.link !== conn || this.#draining) return;
    const s = this.#sessionOf.get(p);
    if (!s) return;
    const now = this.#clock();
    s.hold(p, now);
    void this.d.reconnect
      .put(conn.reconnectToken, { accountId: p.accountId, characterId: p.characterId, sessionId: s.id, serverId: this.d.cfg.serverId, entityId: p.id })
      .catch(() => undefined);
    this.d.log.info({ session: s.id, player: p.id, accountId: p.accountId, graceS: this.d.cfg.game.reconnectGraceS }, '[game] player disconnected, held for reconnect');
  }

  #onMessage(conn: ClientConnection, data: RawData, isBinary: boolean): void {
    const now = this.#clock();
    const bytes = toBytes(data);
    this.d.metrics.bytesIn.add(bytes.length, now);
    this.d.metrics.msgsIn.add(1, now);
    if (conn.state === 'closed') return;
    if (!conn.takeMessageToken(now)) {
      if (now - conn.floodWindowAt > FLOOD_WINDOW_MS) {
        conn.floodWindowAt = now;
        conn.floodDrops = 0;
      }
      if (++conn.floodDrops > FLOOD_LIMIT) {
        conn.error(ErrorCode.RateLimited, 'too many messages', true);
        conn.close(CloseCode.RateLimited, 'flood');
      }
      return;
    }
    conn.lastRecvAt = now;
    if (!isBinary || bytes.length === 0) return this.#protocolError(conn, new ProtocolError('text', 'binary frames only'));
    if (bytes[0] === MsgType.Move) {
      const p = conn.player;
      const s = conn.session;
      if (conn.state !== 'session' || !p || !s) return; // in flight across a leave/switch
      try {
        s.enqueueMove(p, bytes, now);
      } catch (err) {
        this.#protocolError(conn, err);
      }
      return;
    }
    let msg;
    try {
      msg = decodeClient(bytes);
    } catch (err) {
      return this.#protocolError(conn, err);
    }
    switch (msg.type) {
      case MsgType.Hello:
        if (conn.state !== 'hello') return this.#protocolError(conn, new ProtocolError('state', 'Hello already received'));
        void this.#hello(conn, msg.data).catch((err: unknown) => this.#fail(conn, err, true));
        return;
      case MsgType.Ping:
        conn.send(MsgType.Pong, { t: msg.data.t, s: now });
        return;
      default:
        break;
    }
    if (conn.state !== 'lobby' && conn.state !== 'session') return this.#protocolError(conn, new ProtocolError('state', 'send Hello first'));
    switch (msg.type) {
      case MsgType.Join:
        void this.#join(conn, msg.data);
        return;
      case MsgType.Leave:
        void this.#leave(conn, 'left').catch((err: unknown) => this.#fail(conn, err, false));
        return;
      case MsgType.Rpc:
        void this.#rpc(conn, msg.data);
        return;
      default:
        break;
    }
    const p = conn.player;
    const s = conn.session;
    if (conn.state !== 'session' || !p || !s) return; // session-only messages in flight across a leave
    switch (msg.type) {
      case MsgType.Chat:
        if (!s.chat(p, msg.data.text, now)) conn.error(ErrorCode.RateLimited, 'you are sending messages too fast');
        else this.d.metrics.chatMessages++;
        return;
      case MsgType.Fire: {
        const refused = s.fire(p, msg.data, now);
        if (refused === null) this.d.metrics.shotsAccepted++;
        else this.d.metrics.shotsRejected++;
        return;
      }
      case MsgType.EnvDamage:
        s.envDamage(p, msg.data.a, msg.data.c, now);
        return;
      default:
        return;
    }
  }

  #protocolError(conn: ClientConnection, err: unknown): void {
    this.d.metrics.protocolErrors++;
    conn.protocolErrors++;
    const why = err instanceof ProtocolError ? `${err.code}${err.message && err.message !== err.code ? `: ${err.message}` : ''}` : 'malformed message';
    conn.error(ErrorCode.BadRequest, why);
    if (conn.protocolErrors >= MAX_PROTOCOL_ERRORS) {
      conn.error(ErrorCode.BadRequest, 'too many malformed messages', true);
      conn.close(CloseCode.PolicyViolation, 'protocol violations');
    }
  }

  /** Report a failed async step to the client (and close if it was fatal). */
  #fail(conn: ClientConnection, err: unknown, fatal: boolean): void {
    if (err instanceof GameError) {
      conn.error(err.code, err.message, fatal);
      if (fatal) conn.close(err.code === ErrorCode.Banned ? CloseCode.Banned : CloseCode.Unauthorized, err.code);
      return;
    }
    if (isUnavailableError(err)) {
      conn.error(ErrorCode.Unavailable, 'service temporarily unavailable, try again', fatal);
      if (fatal) conn.close(CloseCode.TryAgainLater, 'unavailable');
      return;
    }
    this.d.log.error({ err, conn: conn.id }, '[game] request failed');
    conn.error(ErrorCode.Internal, 'internal error', fatal);
    if (fatal) conn.close(CloseCode.TryAgainLater, 'internal error');
  }

  // --- Hello ----------------------------------------------------------------------------------

  async #hello(conn: ClientConnection, h: ClientPayload<typeof MsgType.Hello>): Promise<void> {
    conn.state = 'auth';
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    if (h.v !== PROTOCOL_VERSION) {
      conn.error(ErrorCode.ProtocolMismatch, `this server speaks protocol ${PROTOCOL_VERSION}, the client ${h.v}`, true);
      conn.close(CloseCode.ProtocolMismatch, 'protocol mismatch');
      return;
    }
    const principal = await this.d.auth.authenticate(h.token);
    if (conn.state !== 'auth') return; // closed meanwhile
    const accountId = principal.accountId;
    conn.principal = principal;
    const previous = this.#connOf.get(accountId);
    if (previous && previous !== conn) {
      previous.error('replaced', 'signed in from another connection', true);
      this.#releaseLink(previous);
      previous.close(CloseCode.Replaced, 'replaced');
    }
    this.#connOf.set(accountId, conn);

    let held = this.players.get(accountId) ?? null;
    if (held && h.character && h.character !== held.characterId) {
      await this.#removePlayer(held, 'switched character');
      held = null;
    }
    let redirect: SessionAd | null = null;
    if (!held && h.reconnect) {
      const grant = await this.d.reconnect.consume(h.reconnect, accountId);
      if (grant && grant.serverId !== this.d.cfg.serverId) {
        const ad = await this.d.registry.get(grant.sessionId);
        if (ad && !ad.draining && ad.serverId === grant.serverId) redirect = ad;
      }
    }
    let character: Character | null;
    if (held) character = await getCharacter(this.d.db, held.characterId);
    else if (h.character) character = await this.d.characters.get(accountId, h.character);
    else character = latestCharacter(await listCharacters(this.d.db, accountId));
    const info = character ? await this.d.characters.info(accountId, character.id) : null;
    if (conn.state !== 'auth') return;
    conn.character = character;
    conn.reconnectToken = this.d.reconnect.mint();
    conn.state = 'lobby';
    conn.send(MsgType.Welcome, {
      v: PROTOCOL_VERSION, serverId: this.d.cfg.serverId, accountId, username: principal.username, character: info,
      reconnect: conn.reconnectToken, resuming: held !== null, tickHz: this.d.cfg.game.tickHz, snapshotHz: this.d.cfg.game.snapshotHz,
      serverTime: this.#clock(),
    });
    if (held) this.#resume(conn, held);
    else {
      void this.#setLobbyPresence(conn).catch(() => undefined);
      if (redirect) conn.send(MsgType.Redirect, { url: redirect.url, sessionId: redirect.sessionId, ticket: null, reason: 'resume' });
    }
  }

  /**
   * Presence of a signed-in connection that is in no session (the online lobby): friends see
   * it online, "join friend" finds no session to join.
   */
  async #setLobbyPresence(conn: ClientConnection): Promise<void> {
    const accountId = conn.principal?.accountId;
    if (!accountId || conn.state !== 'lobby' || this.#connOf.get(accountId) !== conn) return;
    conn.lobbyPresenceAt = this.#clock();
    await this.d.presence.set({ accountId, serverId: this.d.cfg.serverId, sessionId: null, characterId: conn.character?.id ?? null, since: conn.lobbyPresenceAt });
  }

  /** Detach a connection that is being replaced: its player stays, held for the new one. */
  #releaseLink(conn: ClientConnection): void {
    const p = conn.player;
    conn.player = null;
    conn.session = null;
    conn.state = 'closed';
    this.connections.delete(conn);
    if (p && p.link === conn) this.#sessionOf.get(p)?.hold(p, this.#clock());
  }

  #resume(conn: ClientConnection, p: ServerPlayer): void {
    const s = this.#sessionOf.get(p);
    if (!s) return;
    conn.player = p;
    conn.session = s;
    conn.state = 'session';
    s.resume(p, conn, this.#clock());
    void this.#setPresence(p, s);
    this.d.log.info({ session: s.id, player: p.id, accountId: p.accountId }, '[game] player resumed');
  }

  // --- Join / Leave ---------------------------------------------------------------------------

  async #join(conn: ClientConnection, req: JoinRequest): Promise<void> {
    if (!conn.character) return conn.error(ErrorCode.NoCharacter, 'create a character first');
    if (conn.joining) return conn.error(ErrorCode.InvalidState, 'a join is already in progress');
    if (this.#draining) return conn.error(ErrorCode.Unavailable, 'server is restarting');
    conn.joining = true;
    try {
      // a join is several database and Redis round trips (and a save of the session left)
      await this.d.limiter.enforce('join', conn.principal!.accountId, this.d.cfg.rateLimits.joinAccount);
    } catch (err) {
      conn.joining = false;
      return this.#fail(conn, err, false);
    }
    // The current session is left only once the target has accepted the player (permission
    // checked, slot reserved): a refused join (wrong code, expired invite, full or friends-only
    // session) leaves the player where they were.
    const current = conn.player && conn.session ? conn.session.id : null;
    const leave = async (): Promise<void> => {
      if (conn.player && conn.session) await this.#leave(conn, 'switched session');
    };
    const notCurrent = (sessionId: string): void => {
      if (sessionId === current) throw new GameError(ErrorCode.InvalidState, 'already in that session');
    };
    try {
      switch (req.mode) {
        case 'matchmake':
          await leave();
          await this.#serial(() => this.#matchmake(conn));
          break;
        case 'create': {
          const type = req.type;
          const capacity = type === 'solo' ? 1 : Math.min(req.capacity ?? this.d.cfg.game.sessionCapacity, this.d.cfg.game.sessionCapacity);
          await this.d.limiter.enforce('session:create', conn.principal!.accountId, this.d.cfg.rateLimits.sessionCreate);
          const s = await this.#serial(() => this.#createSession(type, capacity, conn.principal!.accountId));
          await leave();
          await this.#admit(conn, s, null);
          break;
        }
        case 'code': {
          // 32^6 codes: guessing one takes ~10^8 tries per live session, so bound tries per
          // account and per IP (guest accounts are cheap, addresses less so)
          await this.d.limiter.enforce('join:code', conn.principal!.accountId, this.d.cfg.rateLimits.joinCode);
          await this.d.limiter.enforce('join:code:ip', conn.ip ?? 'unknown', this.d.cfg.rateLimits.joinCode);
          const ad = await this.d.registry.byCode(req.code);
          if (!ad || ad.type !== 'private') throw new GameError(ErrorCode.NotFound, 'no session with that code');
          notCurrent(ad.sessionId);
          await this.#enter(conn, ad, true, 'code', leave);
          break;
        }
        case 'invite': {
          const inv = await this.d.invites.consume(req.inviteId, conn.principal!.accountId);
          if (!inv) throw new GameError(ErrorCode.NotFound, 'that invite has expired or is not for you');
          const ad = await this.d.registry.get(inv.sessionId);
          if (!ad) throw new GameError(ErrorCode.NotFound, 'that session has ended');
          notCurrent(ad.sessionId);
          await this.#enter(conn, ad, true, 'invite', leave);
          break;
        }
        case 'session':
          notCurrent(req.sessionId);
          await this.#joinSession(conn, req.sessionId, req.ticket ?? null, leave);
          break;
        case 'friend': {
          const me = conn.principal!.accountId;
          if (!(await areFriends(this.d.db, me, req.accountId))) throw new GameError(ErrorCode.Forbidden, 'you can only join friends');
          const pres = await this.d.presence.get(req.accountId);
          if (!pres?.sessionId) throw new GameError(ErrorCode.NotFound, 'your friend is not in a session');
          const ad = await this.d.registry.get(pres.sessionId);
          if (!ad) throw new GameError(ErrorCode.NotFound, 'your friend is not in a session');
          notCurrent(ad.sessionId);
          await this.#enter(conn, ad, false, 'friend', leave);
          break;
        }
      }
    } catch (err) {
      this.#fail(conn, err, false);
    } finally {
      conn.joining = false;
    }
  }

  /** Run `fn` exclusively (session creation and matchmaking must not interleave). */
  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#mmLock.then(fn, fn);
    this.#mmLock = run.catch(() => undefined);
    return run;
  }

  async #matchmake(conn: ClientConnection): Promise<void> {
    const resv = await this.d.registry.matchmake();
    if (resv) {
      if (resv.session.serverId === this.d.cfg.serverId) {
        const s = this.sessions.get(resv.session.sessionId);
        if (s && !s.closed && !s.draining) return this.#admit(conn, s, resv.reservationId);
        await this.d.registry.release(resv.session.sessionId, resv.reservationId);
      } else {
        return this.#redirect(conn, resv.session, resv.reservationId, 'matchmake');
      }
    }
    const s = await this.#createSession('public', this.d.cfg.game.sessionCapacity, conn.principal!.accountId);
    await this.#admit(conn, s, null);
  }

  /**
   * Join a session from its registry ad: `granted` = the caller already proved permission.
   * `leave` (leaving the current session) runs once a slot is reserved.
   */
  async #enter(conn: ClientConnection, ad: SessionAd, granted: boolean, reason: string, leave: () => Promise<void>): Promise<void> {
    const accountId = conn.principal!.accountId;
    if (!granted && !(await this.#mayJoin(accountId, ad))) throw new GameError(ErrorCode.Forbidden, `that session is ${ad.type === 'friends' ? 'friends only' : 'invite only'}`);
    const r = await this.d.registry.reserve(ad.sessionId);
    if (r === 'not_found') throw new GameError(ErrorCode.NotFound, 'that session has ended');
    if (r === 'full') throw new GameError(ErrorCode.SessionFull, 'that session is full');
    if (r === 'draining') throw new GameError(ErrorCode.Unavailable, 'that session is closing');
    await leave();
    if (ad.serverId === this.d.cfg.serverId) {
      const s = this.sessions.get(ad.sessionId);
      if (!s) {
        await this.d.registry.release(ad.sessionId, r.reservationId);
        throw new GameError(ErrorCode.NotFound, 'that session has ended');
      }
      return this.#admit(conn, s, r.reservationId);
    }
    return this.#redirect(conn, r.session, r.reservationId, reason);
  }

  async #joinSession(conn: ClientConnection, sessionId: string, ticket: string | null, leave: () => Promise<void>): Promise<void> {
    const accountId = conn.principal!.accountId;
    const grant = ticket ? await this.d.tickets.consume(ticket, accountId, sessionId) : null;
    if (ticket && !grant) throw new GameError(ErrorCode.Forbidden, 'invalid or expired admission ticket');
    const s = this.sessions.get(sessionId);
    if (s && grant) {
      await leave();
      return this.#admit(conn, s, grant.reservationId);
    }
    if (grant?.reservationId) await this.d.registry.release(sessionId, grant.reservationId);
    const ad = await this.d.registry.get(sessionId);
    if (!ad) throw new GameError(ErrorCode.NotFound, 'that session has ended');
    await this.#enter(conn, ad, false, 'session', leave);
  }

  /** May `accountId` join a session of this type without an invite, code or ticket? */
  async #mayJoin(accountId: string, ad: { type: SessionType; ownerAccountId: string | null }): Promise<boolean> {
    if (ad.type === 'public') return true;
    if (ad.ownerAccountId === accountId) return ad.type !== 'solo';
    if (ad.type === 'friends') return ad.ownerAccountId !== null && areFriends(this.d.db, accountId, ad.ownerAccountId);
    return false;
  }

  async #redirect(conn: ClientConnection, ad: SessionAd, reservationId: string | null, reason: string): Promise<void> {
    const ticket = await this.d.tickets.issue({ accountId: conn.principal!.accountId, sessionId: ad.sessionId, reservationId });
    conn.send(MsgType.Redirect, { url: ad.url, sessionId: ad.sessionId, ticket, reason });
  }

  async #createSession(type: SessionType, capacity: number, ownerAccountId: string): Promise<GameSession> {
    const max = this.d.cfg.game.maxSessions;
    if (this.sessions.size >= max) throw new GameError(ErrorCode.Unavailable, 'this server is full, try again later');
    if (type !== 'public') {
      let nonPublic = 0;
      for (const x of this.sessions.values()) if (x.type !== 'public') nonPublic++;
      if (nonPublic >= privateSessionLimit(max)) {
        throw new GameError(ErrorCode.Unavailable, 'no room for another private session on this server, try again later or join a public one');
      }
    }
    let code: string | null = null;
    if (type === 'private') {
      for (let i = 0; i < 8 && code === null; i++) {
        const c = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
        if (!(await this.d.registry.byCode(c))) code = c;
      }
      if (code === null) throw new GameError(ErrorCode.Unavailable, 'could not allocate a join code');
    }
    const now = this.#clock();
    const s = new GameSession(randomBytes(12).toString('base64url'), type, code, capacity, ownerAccountId, this.world, this.sessionOpts, this.#hooks, now);
    this.sessions.set(s.id, s);
    await this.#publish(s);
    this.d.log.info({ session: s.id, type, capacity }, '[game] session created');
    return s;
  }

  /**
   * Seat the connection's character in a local session. Joined goes out as the last step of
   * the join (the client may send its next Join/Leave right after it); the registry ad,
   * presence and the reservation release follow without holding the join.
   */
  async #admit(conn: ClientConnection, s: GameSession, reservationId: string | null): Promise<void> {
    const release = async () => {
      if (reservationId) await this.d.registry.release(s.id, reservationId);
    };
    let p: ServerPlayer;
    try {
      if (s.closed || s.draining) throw new GameError(ErrorCode.Unavailable, 'that session is closing');
      if (s.full) throw new GameError(ErrorCode.SessionFull, 'that session is full');
      const stale = this.players.get(conn.principal!.accountId);
      if (stale) await this.#removePlayer(stale, 'replaced');
      p = await this.#loadPlayer(conn, s);
      // re-check after the awaits: the connection or the session may be gone, the seat taken
      if (conn.state !== 'lobby') throw new GameError(ErrorCode.InvalidState, 'connection closed while joining');
      if (s.closed || s.draining) throw new GameError(ErrorCode.Unavailable, 'that session is closing');
      if (s.full) throw new GameError(ErrorCode.SessionFull, 'that session is full');
    } catch (err) {
      await release();
      throw err;
    }
    const now = this.#clock();
    this.players.set(p.accountId, p);
    this.#sessionOf.set(p, s);
    conn.player = p;
    conn.session = s;
    conn.state = 'session';
    p.link = conn;
    p.lastSavedAt = now;
    s.add(p, this.#spawnFor(conn.character!), now);
    this.d.log.info({ session: s.id, player: p.id, accountId: p.accountId, players: s.size }, '[game] player joined');
    void (async () => {
      await this.#setPresence(p, s);
      await this.#publish(s);
      await release();
    })().catch((err: unknown) => this.d.log.warn({ err: errText(err), session: s.id }, '[game] post-join bookkeeping failed'));
  }

  async #loadPlayer(conn: ClientConnection, s: GameSession): Promise<ServerPlayer> {
    const c = await getCharacter(this.d.db, conn.character!.id);
    if (!c || c.accountId !== conn.principal!.accountId) throw new GameError(ErrorCode.NoCharacter, 'character not found');
    conn.character = c;
    const inv = await getInventory(this.d.db, c.id);
    const active = await this.d.missions.active(c.id);
    const p = new ServerPlayer(s.allocPlayerId(), {
      accountId: c.accountId, username: conn.principal!.username, guest: conn.principal!.guest, characterId: c.id, name: c.name,
      appearance: c.appearance, repLevel: c.repLevel,
    }, s.strings);
    p.setVitals(c.health > 0 ? c.health : 100, c.health > 0 ? c.armor : 0);
    for (const w of inv.weapons) p.ownedWeapons.add(w.id);
    for (const [k, n] of Object.entries(inv.ammo)) p.ammo.set(k, n);
    const def = active ? catalog.mission(active.missionId) : undefined;
    if (active && def) p.mission = { attemptId: active.id, def, startedAtMs: active.startedAt.getTime(), next: active.checkpoints.length };
    return p;
  }

  #spawnFor(c: Character): Spawn {
    const b = this.world.bounds;
    const pos = c.position;
    if (pos && pos.x > b.minX && pos.x < b.maxX && pos.z > b.minZ && pos.z < b.maxZ && pos.y > b.minY && pos.y < b.maxY) {
      return { x: pos.x, y: pos.y, z: pos.z, heading: pos.heading, snap: true };
    }
    // New characters arrive at the downtown hub (the first arrival point), spread on rings
    // so they do not stand inside each other and see other new arrivals straight away.
    let h = 0;
    for (const ch of c.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const sp = FIRST_SPAWNS[0]!;
    const angle = ((h % 12) / 12) * Math.PI * 2;
    const r = 3 + ((h >>> 4) % 3) * 2;
    return { x: sp.position[0] + Math.sin(angle) * r, y: sp.yHint, z: sp.position[1] - Math.cos(angle) * r, heading: sp.heading, snap: true };
  }

  async #leave(conn: ClientConnection, reason: string): Promise<void> {
    const p = conn.player;
    if (!p || !conn.session) return;
    conn.player = null;
    conn.session = null;
    conn.state = 'lobby';
    await this.#removePlayer(p, reason);
    conn.send(MsgType.Left, { reason });
  }

  /** Remove a player from its session and persist it (vehicle back to the garage). */
  async #removePlayer(p: ServerPlayer, reason: string): Promise<void> {
    const s = this.#sessionOf.get(p);
    if (!s) return;
    const now = this.#clock();
    this.#sessionOf.delete(p);
    if (this.players.get(p.accountId) === p) this.players.delete(p.accountId);
    const v = s.personal.get(p.characterId) ?? null;
    s.remove(p, reason, now);
    if (v) s.removeVehicle(v, now);
    p.link = null;
    this.d.log.info({ session: s.id, player: p.id, accountId: p.accountId, reason }, '[game] player left');
    try {
      await this.rpc.serialize(p.characterId, () => this.#persist(p, s.id, v, true));
    } catch (err) {
      this.d.log.warn({ err: errText(err), characterId: p.characterId }, '[game] save on leave failed');
    }
    const lobby = this.#connOf.get(p.accountId);
    if (lobby && lobby.state === 'lobby') await this.#setLobbyPresence(lobby).catch(() => undefined);
    else await this.d.presence.clear(p.accountId, this.d.cfg.serverId);
    await this.#publish(s);
  }

  /** Save position, vitals and rounds fired; store the personal vehicle if leaving. */
  async #persist(p: ServerPlayer, sessionId: string, v: ServerVehicle | null, leaving: boolean): Promise<void> {
    const db = this.d.db;
    const x = p.vehicle ? p.vehicle.x : p.x;
    const y = p.vehicle ? p.vehicle.y : p.y;
    const z = p.vehicle ? p.vehicle.z : p.z;
    await saveCharacterState(db, p.characterId, {
      position: { x, y, z, heading: p.headingRad() }, health: p.health, armor: p.armor, sessionId: leaving ? null : sessionId,
    });
    await this.#flushAmmo(p);
    if (v?.ownedVehicleId && !v.destroyed) {
      if (leaving) {
        await markVehicleStored(db, p.characterId, v.ownedVehicleId, v.condition).catch((err: unknown) => {
          if (!(err instanceof GameError)) throw err;
        });
      } else {
        // still out: keep its damage on record in case this process dies before it is stored
        await saveOutVehicleCondition(db, p.characterId, v.ownedVehicleId, v.condition);
      }
    }
    p.lastSavedAt = this.#clock();
  }

  /** Write rounds fired since the last flush (kept in memory between saves) to the inventory. */
  async #flushAmmo(p: ServerPlayer): Promise<void> {
    for (const [ammoId, n] of p.ammoSpent) {
      if (n <= 0) continue;
      p.ammoSpent.set(ammoId, 0);
      try {
        await spendAmmo(this.d.db, p.characterId, ammoId, n);
      } catch (err) {
        p.ammoSpent.set(ammoId, (p.ammoSpent.get(ammoId) ?? 0) + n); // retried at the next save
        throw err;
      }
    }
  }

  async #setPresence(p: ServerPlayer, s: GameSession): Promise<void> {
    p.lastPresenceAt = this.#clock();
    await this.d.presence.set({ accountId: p.accountId, serverId: this.d.cfg.serverId, sessionId: s.id, characterId: p.characterId, since: p.joinedAt });
  }

  #ad(s: GameSession): SessionAd {
    return {
      sessionId: s.id, serverId: this.d.cfg.serverId, url: this.d.publicUrl(), type: s.type, capacity: s.capacity, players: s.size,
      code: s.code, ownerAccountId: s.ownerAccountId, draining: s.draining || this.#draining,
    };
  }

  async #publish(s: GameSession): Promise<void> {
    this.#published.set(s.id, s.version);
    if (s.closed) return;
    await this.d.registry.publish(this.#ad(s));
  }

  // --- RPC ------------------------------------------------------------------------------------

  async #rpc(conn: ClientConnection, req: ClientPayload<typeof MsgType.Rpc>): Promise<void> {
    if (!conn.character || !conn.principal) {
      conn.send(MsgType.RpcResult, { id: req.id, ok: false, e: { code: ErrorCode.NoCharacter, msg: 'create a character first' } });
      return;
    }
    const result = await this.rpc.handle(new PlayerPort(this, conn), req);
    conn.send(MsgType.RpcResult, result);
  }

  // --- simulation -----------------------------------------------------------------------------

  tick(_dtS: number, tickNo: number): void {
    const now = this.#clock();
    for (const s of this.sessions.values()) {
      try {
        s.tick(now, tickNo);
      } catch (err) {
        // one broken session must not stall the others; log at most once per second per session
        if (now - s.lastErrorLogAt >= 1000) {
          s.lastErrorLogAt = now;
          this.d.log.error({ err, session: s.id }, '[game] session tick threw');
        }
      }
    }
    if (now - this.#lastSecond >= 1000) {
      this.#lastSecond = now;
      this.#everySecond(now);
    }
  }

  #everySecond(now: number): void {
    const graceMs = this.d.cfg.game.reconnectGraceS * 1000;
    for (const p of this.players.values()) {
      if (p.link === null && p.disconnectedAt > 0 && now - p.disconnectedAt > graceMs) {
        void this.#removePlayer(p, 'disconnected').catch((err: unknown) => this.d.log.warn({ err: errText(err) }, '[game] removal failed'));
        continue;
      }
      const s = this.#sessionOf.get(p);
      if (!s) continue;
      if (now - p.lastSavedAt >= this.#opts.autosaveMs) {
        p.lastSavedAt = now;
        void this.rpc
          .serialize(p.characterId, () => this.#persist(p, s.id, s.personal.get(p.characterId) ?? null, false))
          .catch((err: unknown) => this.d.log.warn({ err: errText(err), characterId: p.characterId }, '[game] autosave failed'));
      }
      if (p.connected && now - p.lastPresenceAt >= PRESENCE_MS) void this.#setPresence(p, s).catch(() => undefined);
    }
    for (const c of this.connections) {
      if (c.state === 'lobby' && c.principal && now - c.lobbyPresenceAt >= PRESENCE_MS) void this.#setLobbyPresence(c).catch(() => undefined);
    }
    for (const s of this.sessions.values()) {
      const linger = s.type === 'public' ? this.#opts.emptySessionMs : Math.min(this.#opts.emptySessionMs, PRIVATE_EMPTY_MS);
      if (s.size === 0 && s.emptySince > 0 && now - s.emptySince >= linger) {
        void this.#closeSession(s).catch((err: unknown) => this.d.log.warn({ err: errText(err), session: s.id }, '[game] closing session failed'));
        continue;
      }
      if (this.#published.get(s.id) !== s.version) void this.#publish(s);
    }
    if (now - this.#lastAds >= SESSION_AD_MS) {
      this.#lastAds = now;
      for (const s of this.sessions.values()) void this.#publish(s);
    }
    if (now - this.#lastKeepalive >= KEEPALIVE_MS) {
      this.#lastKeepalive = now;
      for (const c of this.connections) {
        if (!c.alive) {
          c.ws.terminate();
          continue;
        }
        c.alive = false;
        try {
          c.ws.ping();
        } catch {
          // closed
        }
      }
    }
    if (now - this.#lastReauth >= REAUTH_MS) {
      this.#lastReauth = now;
      void this.#reauthorize().catch((err: unknown) => this.d.log.debug({ err: errText(err) }, '[game] re-authorization check failed'));
    }
    if (now - this.#lastVehicleHousekeeping >= VEHICLE_HOUSEKEEPING_MS) {
      this.#lastVehicleHousekeeping = now;
      void this.#returnOrphanedVehicles().catch((err: unknown) => this.d.log.debug({ err: errText(err) }, '[game] vehicle housekeeping failed'));
    }
  }

  async #closeSession(s: GameSession): Promise<void> {
    if (s.closed) return;
    s.closed = true;
    this.sessions.delete(s.id);
    this.#published.delete(s.id);
    await this.d.registry.remove(s.id, s.code);
    await returnVehiclesOfSessions(this.d.db, [s.id]).catch(() => 0);
    this.d.log.info({ session: s.id, lifetimeS: Math.round((this.#clock() - s.createdAt) / 1000) }, '[game] session closed');
  }

  /** Close connections whose login was revoked or whose account was banned since they joined. */
  async #reauthorize(): Promise<void> {
    const bySid = new Map<string, ClientConnection>();
    for (const c of this.connections) if (c.principal) bySid.set(c.principal.authSessionId, c);
    if (bySid.size === 0) return;
    const { rows } = await this.d.db.query<{ id: string; revoked_at: Date | null; banned_until: Date | null }>(
      `SELECT s.id, s.revoked_at, a.banned_until FROM auth_sessions s JOIN accounts a ON a.id = s.account_id WHERE s.id = ANY($1::uuid[])`,
      [[...bySid.keys()]],
    );
    const now = this.#clock();
    for (const r of rows) {
      const c = bySid.get(r.id);
      if (!c) continue;
      if (r.banned_until && r.banned_until.getTime() > now) {
        c.error(ErrorCode.Banned, 'account suspended', true);
        c.close(CloseCode.Banned, 'banned');
      } else if (r.revoked_at) {
        c.error(ErrorCode.Unauthorized, 'signed out', true);
        c.close(CloseCode.Unauthorized, 'session revoked');
      }
    }
  }

  /** Vehicles still marked out by sessions that no longer exist anywhere go back to their garage. */
  async #returnOrphanedVehicles(): Promise<void> {
    const ids = await outSessionIds(this.d.db);
    const dead: string[] = [];
    for (const id of ids) {
      if (this.sessions.has(id)) continue;
      if (!this.d.registry.authoritative) return; // without the registry we cannot tell
      if (!(await this.d.registry.get(id))) dead.push(id);
    }
    if (dead.length) {
      const n = await returnVehiclesOfSessions(this.d.db, dead);
      if (n) this.d.log.info({ vehicles: n, sessions: dead.length }, '[game] returned vehicles of ended sessions');
    }
  }

  /** Too many movement corrections in a short window: audit, then disconnect (the player is removed at once). */
  #kickForViolations(p: ServerPlayer, reason: string, count: number): void {
    const s = this.#sessionOf.get(p);
    if (!s) return; // already gone
    const conn = this.#connOf.get(p.accountId);
    this.d.log.warn({ session: s?.id, player: p.id, accountId: p.accountId, reason, count }, '[game] kicking player: repeated movement violations');
    void audit(this.d.db, {
      action: 'game.violation', accountId: p.accountId, characterId: p.characterId, sessionId: s?.id ?? null, ip: conn?.ip ?? null,
      details: { reason, count, total: p.violations },
    }).catch(() => undefined);
    if (conn && conn.player === p) {
      conn.error('kicked', 'disconnected: repeated movement violations', true);
      this.#releaseLink(conn);
      conn.close(CloseCode.Kicked, 'movement violations');
    }
    // no reconnect grace for a kicked player
    void this.#removePlayer(p, 'kicked').catch(() => undefined);
  }

  #vehicleDestroyed(v: ServerVehicle): void {
    const owner = v.ownerCharacterId;
    const rowId = v.ownedVehicleId;
    if (!owner || !rowId) return;
    for (const s of this.sessions.values()) if (s.personal.get(owner) === v) s.personal.delete(owner);
    void this.rpc
      .serialize(owner, () => markVehicleDestroyed(this.d.db, owner, rowId))
      .catch((err: unknown) => this.d.log.warn({ err: errText(err), vehicleId: rowId }, '[game] could not record destroyed vehicle'));
  }

  // --- shutdown -------------------------------------------------------------------------------

  async drain(reason: string): Promise<void> {
    if (this.#draining) return;
    this.#accepting = false;
    this.#draining = true;
    const started = performance.now();
    for (const s of this.sessions.values()) {
      s.draining = true;
      void this.#publish(s);
    }
    for (const c of this.connections) c.send(MsgType.Event, { k: EventKind.Shutdown, d: { reason } });
    const saves: Array<Promise<unknown>> = [];
    for (const p of this.players.values()) {
      const s = this.#sessionOf.get(p);
      if (!s) continue;
      const v = s.personal.get(p.characterId) ?? null;
      saves.push(this.rpc.serialize(p.characterId, () => this.#persist(p, s.id, v, true)));
      void this.d.presence.clear(p.accountId, this.d.cfg.serverId);
    }
    const results = await Promise.allSettled(saves);
    const failed = results.filter((r) => r.status === 'rejected').length;
    for (const c of this.connections) c.close(CloseCode.Restart, 'server restarting');
    for (const s of this.sessions.values()) {
      s.closed = true;
      await this.d.registry.remove(s.id, s.code);
    }
    this.sessions.clear();
    this.players.clear();
    this.#sessionOf.clear();
    this.wss.close();
    this.d.log.info({ reason, saved: results.length - failed, failed, ms: Math.round(performance.now() - started) }, '[game] drained');
  }

  // --- used by PlayerPort ---------------------------------------------------------------------

  /** @internal */
  sessionOfPlayer(p: ServerPlayer): GameSession | null {
    return this.#sessionOf.get(p) ?? null;
  }

  /** @internal */
  connectionOf(accountId: string): ClientConnection | null {
    return this.#connOf.get(accountId) ?? null;
  }

  /** @internal */
  get deps(): GameServerDeps {
    return this.d;
  }

  /** @internal */
  now(): number {
    return this.#clock();
  }

  /** @internal Is `p` (still) a player of session `s` on this process? */
  hosts(p: ServerPlayer, s: GameSession): boolean {
    return this.#sessionOf.get(p) === s && this.sessions.get(s.id) === s;
  }

  /** @internal Reload the live player's weapons and ammunition after a purchase. */
  async reloadInventory(p: ServerPlayer): Promise<void> {
    await this.#flushAmmo(p);
    const inv = await getInventory(this.d.db, p.characterId);
    p.ownedWeapons.clear();
    for (const w of inv.weapons) p.ownedWeapons.add(w.id);
    p.ammo.clear();
    // rounds fired while the inventory was being read are not in it yet
    for (const [k, n] of Object.entries(inv.ammo)) p.ammo.set(k, Math.max(0, n - (p.ammoSpent.get(k) ?? 0)));
  }
}

/** RpcPlayer for one connection: the bridge between RPC handlers and the live session. */
class PlayerPort implements RpcPlayer {
  constructor(
    private readonly srv: GameServer,
    private readonly conn: ClientConnection,
  ) {}

  get accountId(): string {
    return this.conn.principal!.accountId;
  }
  get characterId(): string {
    return this.conn.character!.id;
  }
  get name(): string {
    return this.conn.character!.name;
  }
  get sessionId(): string | null {
    return this.conn.session?.id ?? null;
  }

  #live(): { p: ServerPlayer; s: GameSession } {
    const p = this.conn.player;
    const s = this.conn.session;
    if (!p || !s) throw new GameError(ErrorCode.NotInSession, 'join a session first');
    return { p, s };
  }

  vitals(): { health: number; armor: number } {
    const p = this.conn.player;
    if (p) return { health: p.health, armor: p.armor };
    const c = this.conn.character!;
    return { health: c.health, armor: c.armor };
  }

  assertAlive(): void {
    const { p } = this.#live();
    if (p.dead) throw new GameError(ErrorCode.InvalidState, 'you are dead');
  }

  applyItem(effect: { health?: number; armor?: number }): { health: number; armor: number } {
    const { p } = this.#live();
    if (!p.dead) p.setVitals(p.health + (effect.health ?? 0), p.armor + (effect.armor ?? 0));
    return { health: p.health, armor: p.armor };
  }

  async retrieveVehicle(vehicleId: string): Promise<{ netId: string; vehicle: VehicleDto }> {
    const { p, s } = this.#live();
    if (p.dead) throw new GameError(ErrorCode.InvalidState, 'you are dead');
    const db = this.srv.deps.db;
    const row = await getVehicle(db, p.characterId, vehicleId);
    if (!row) throw new GameError(ErrorCode.NotFound, 'vehicle not found');
    const current = s.personal.get(p.characterId);
    if (current && current.ownedVehicleId === vehicleId) return { netId: current.netIdStr, vehicle: vehicleDto(row) };
    const listing = catalog.vehicle(row.catalogueId);
    const cls = catalog.vehicleLimits(row.catalogueId);
    if (!listing || !cls) throw new GameError(ErrorCode.InvalidState, 'unknown vehicle model');
    if (current) await this.storeVehicle();
    const out = await markVehicleOut(db, p.characterId, vehicleId, s.id);
    // The player may have left (Leave, a session switch, a kick, a drop past the grace) or
    // the session may have closed while the row was being updated: the car must not appear
    // in a session its owner is no longer in (it would stay 'out' there, and block every
    // other retrieval, until that session ends). Put it back.
    if (this.conn.player !== p || this.conn.session !== s || s.closed || !this.srv.hosts(p, s)) {
      await markVehicleStored(db, p.characterId, vehicleId, out.condition);
      throw new GameError(ErrorCode.NotInSession, 'you left the session before the vehicle arrived');
    }
    // park it 4 m to the player's right, facing the same way
    const h = p.headingRad();
    const x = p.x + Math.cos(h) * 4;
    const z = p.z + Math.sin(h) * 4;
    const v = s.spawnVehicle(vehicleContentId(listing.id as VehicleId), cls, x, p.y, z, h, this.srv.now(), {
      characterId: p.characterId, ownedVehicleId: row.id, plate: row.plate, tuningJson: tuningToJson(row.tuning), condition: row.condition,
    });
    return { netId: v.netIdStr, vehicle: vehicleDto(out) };
  }

  async storeVehicle(): Promise<{ vehicle: VehicleDto }> {
    const { p, s } = this.#live();
    const v = s.personal.get(p.characterId);
    if (!v || !v.ownedVehicleId) throw new GameError(ErrorCode.InvalidState, 'you have no vehicle out');
    const condition = v.condition;
    s.removeVehicle(v, this.srv.now());
    const row = await markVehicleStored(this.srv.deps.db, p.characterId, v.ownedVehicleId, condition);
    return { vehicle: vehicleDto(row) };
  }

  liveVehicleCondition(vehicleId: string): number | null {
    const p = this.conn.player;
    const s = this.conn.session;
    if (!p || !s) return null;
    const v = s.personal.get(p.characterId);
    return v && v.ownedVehicleId === vehicleId && !v.destroyed ? v.condition : null;
  }

  vehicleRepaired(vehicleId: string): void {
    const p = this.conn.player;
    const v = p ? this.conn.session?.personal.get(p.characterId) : undefined;
    if (v && v.ownedVehicleId === vehicleId) v.damage = 0;
  }

  enterVehicle(netId: number, seat: number | undefined): { netId: string; seat: number } {
    const { p, s } = this.#live();
    const r = s.enterVehicle(p, netId, seat, this.srv.now());
    if ('error' in r) throw new GameError(ErrorCode.InvalidState, r.error);
    return { netId: String(netId), seat: r.seat };
  }

  exitVehicle(): void {
    const { p, s } = this.#live();
    if (!p.vehicle) throw new GameError(ErrorCode.InvalidState, 'not in a vehicle');
    s.exitVehicle(p, this.srv.now(), true);
  }

  respawn(): void {
    const { p, s } = this.#live();
    const now = this.srv.now();
    if (!p.dead) throw new GameError(ErrorCode.InvalidState, 'you are alive');
    if (now - p.diedAt < s.opts.minRespawnMs) throw new GameError(ErrorCode.InvalidState, 'wait a moment before respawning', );
    s.respawn(p, now);
  }

  sessionInfo(): SessionInfo {
    const { s } = this.#live();
    return { sessionId: s.id, type: s.type, code: s.code, capacity: s.capacity, ownerAccountId: s.ownerAccountId, players: s.size };
  }

  async invite(accountId: string): Promise<{ inviteId: string; expiresAtMs: number }> {
    const { s } = this.#live();
    if (s.type === 'solo') throw new GameError(ErrorCode.InvalidState, 'solo sessions cannot take guests');
    const d = this.srv.deps;
    if (!(await areFriends(d.db, this.accountId, accountId))) throw new GameError(ErrorCode.Forbidden, 'you can only invite friends');
    const inv = await d.invites.create({ fromAccountId: this.accountId, fromName: this.name, toAccountId: accountId, sessionId: s.id, serverId: d.cfg.serverId });
    const target = this.srv.connectionOf(accountId);
    target?.send(MsgType.Event, {
      k: EventKind.Invite, d: { inviteId: inv.id, fromAccountId: inv.fromAccountId, fromName: inv.fromName, sessionId: inv.sessionId, expiresAt: inv.expiresAt },
    });
    return { inviteId: inv.id, expiresAtMs: inv.expiresAt };
  }

  async invites(): Promise<Array<{ inviteId: string; fromAccountId: string; fromName: string; sessionId: string; expiresAtMs: number }>> {
    const list = await this.srv.deps.invites.list(this.accountId);
    return list.map((i) => ({ inviteId: i.id, fromAccountId: i.fromAccountId, fromName: i.fromName, sessionId: i.sessionId, expiresAtMs: i.expiresAt }));
  }

  missionStarted(attemptId: string, missionId: string, startedAtMs: number): void {
    const { p } = this.#live();
    const def = catalog.mission(missionId);
    if (def) p.mission = { attemptId, def, startedAtMs, next: 0 };
  }

  missionEnded(attemptId: string): void {
    const p = this.conn.player;
    if (p?.mission?.attemptId === attemptId) p.mission = null;
  }

  missionState(): { attemptId: string; missionId: string; checkpointsReached: number; startedAtMs: number } | null {
    const m = this.conn.player?.mission;
    return m ? { attemptId: m.attemptId, missionId: m.def.id, checkpointsReached: m.next, startedAtMs: m.startedAtMs } : null;
  }

  async syncInventory(): Promise<void> {
    const p = this.conn.player;
    if (p) await this.srv.reloadInventory(p);
  }
}

// --- helpers --------------------------------------------------------------------------------

function toBytes(data: RawData): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return new Uint8Array(data);
}

function rejectUpgrade(socket: Socket, status: number, text: string, retryAfterS?: number): void {
  if (socket.destroyed) return;
  const extra = retryAfterS ? `Retry-After: ${retryAfterS}\r\n` : '';
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n${extra}\r\n`);
  setTimeout(() => socket.destroy(), 1_000).unref();
}

function clientIp(req: IncomingMessage, trustProxy: boolean): string | null {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const last = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',').map((s) => s.trim()).filter(Boolean).pop();
    if (last && isIP(last)) return last;
  }
  const addr = req.socket.remoteAddress ?? null;
  if (!addr) return null;
  const v4 = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
  return isIP(v4) ? v4 : null;
}

function latestCharacter(list: Character[]): Character | null {
  if (list.length === 0) return null;
  return [...list].sort((a, b) => (b.lastPlayedAt?.getTime() ?? 0) - (a.lastPlayedAt?.getTime() ?? 0) || a.slot - b.slot)[0]!;
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
