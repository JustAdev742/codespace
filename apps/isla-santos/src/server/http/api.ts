import { timingSafeEqual, createHash } from 'node:crypto';
import { DbId } from '../../shared/net/protocol';
import type { AuthService, Principal, RequestContext } from '../auth/authService';
import type { ServerConfig } from '../config';
import { ErrorCode, GameError } from '../errors';
import type { RateLimiter } from '../redis/rateLimit';
import type { SessionRegistry } from '../redis/sessionRegistry';
import type { CharacterService } from '../services/characters';
import type { Economy } from '../services/economy';
import type { FriendService } from '../services/friends';
import type { MissionService } from '../services/missions';
import type { HealthReport, MetricsReport } from '../status';
import { Reply, type HttpApi, type HttpRequest } from './http';

/**
 * The HTTP API (JSON). Documented in docs/BACKEND.md ("HTTP API").
 *
 *   GET  /health                      liveness/readiness: 200 ok|degraded, 503 down|draining
 *   GET  /metrics                     load and capacity numbers (Bearer METRICS_TOKEN if set;
 *                                     refused in production without one)
 *   POST /auth/register  {username,password}     -> 201 AuthResult
 *   POST /auth/login     {username,password}     -> AuthResult
 *   POST /auth/guest                              -> 201 AuthResult
 *   POST /auth/refresh   {refreshToken}          -> AuthResult (the old refresh token is spent)
 *   POST /auth/logout    {refreshToken}          -> {revoked}
 *   POST /auth/logout-all            (Bearer)    -> {revoked: n}
 *   POST /auth/upgrade   {username,password} (Bearer, guest) -> AuthResult
 *   GET  /auth/me                    (Bearer)    -> {account, authSessionId}
 *   GET  /auth/sessions              (Bearer)    -> {sessions}
 *   GET  /characters                 (Bearer)    -> {characters}
 *   POST /characters     {name,appearance} (Bearer) -> 201 {character}
 *   GET  /characters/:id             (Bearer)    -> character, inventory, vehicles, properties,
 *                                                   businesses, mission progress
 *   GET  /characters/:id/statement?limit=50 (Bearer) -> {lines} (ledger history)
 *   POST /characters/:id/appearance {appearance} (Bearer) -> {character}
 *   GET  /sessions                   (Bearer)    -> {sessions} public sessions (session browser)
 *   GET  /friends                    (Bearer)    -> {friends (with online), incoming, outgoing}
 *   POST /friends/request {username} (Bearer)    -> {status: requested|accepted, accountId}
 *   POST /friends/respond {accountId, accept} (Bearer) -> {ok}
 *   POST /friends/remove  {accountId} (Bearer)   -> {removed}
 *
 * Money and ownership never change through this API except character creation (starting
 * funds and starter car, server-defined). Purchases and payouts are game RPCs validated
 * against the player's server-side position and session (real-time layer).
 */

export interface ApiContext {
  cfg: ServerConfig;
  auth: AuthService;
  characters: CharacterService;
  economy: Economy;
  missions: MissionService;
  friends: FriendService;
  limiter: RateLimiter;
  /** Session browser source; absent = GET /sessions answers an empty list. */
  registry?: SessionRegistry;
  health(): Promise<HealthReport>;
  metrics(): Promise<MetricsReport>;
}

const BEARER_RE = /^Bearer ([A-Za-z0-9._~+/=-]{1,4096})$/;

export function registerRoutes(http: HttpApi, c: ApiContext): void {
  const ctxOf = (req: HttpRequest): RequestContext => ({ ip: req.ip, userAgent: req.userAgent });

  const bearer = (req: HttpRequest): string => {
    const h = req.headers.authorization;
    const m = typeof h === 'string' ? BEARER_RE.exec(h) : null;
    if (!m) throw new GameError(ErrorCode.Unauthorized, 'missing or malformed Authorization: Bearer header');
    return m[1]!;
  };

  /** Authenticate the access token and charge the account's API budget. */
  const principal = async (req: HttpRequest): Promise<Principal> => {
    const p = await c.auth.authenticate(bearer(req));
    await c.limiter.enforce('rpc:account', p.accountId, c.cfg.rateLimits.rpcAccount);
    return p;
  };

  const characterId = (req: HttpRequest): string => {
    const r = DbId.safeParse(req.params.id);
    if (!r.success) throw new GameError(ErrorCode.NotFound, 'character not found');
    return r.data;
  };

  const metricsKey = c.cfg.metricsToken ? createHash('sha256').update(c.cfg.metricsToken).digest() : null;

  http.get('/health', async () => {
    const h = await c.health();
    return new Reply(h.status === 'ok' || h.status === 'degraded' ? 200 : 503, h);
  });

  http.get('/metrics', async (req) => {
    // fail closed in production: load numbers, player counts and pool state are not public
    if (!metricsKey && c.cfg.env === 'production') throw new GameError(ErrorCode.Forbidden, 'metrics are disabled until METRICS_TOKEN is set');
    if (metricsKey) {
      const h = req.headers.authorization;
      const given = typeof h === 'string' && h.startsWith('Bearer ') ? createHash('sha256').update(h.slice(7)).digest() : null;
      if (!given || !timingSafeEqual(given, metricsKey)) throw new GameError(ErrorCode.Unauthorized, 'metrics token required');
    }
    return c.metrics();
  });

  // --- auth ------------------------------------------------------------------------------
  http.post('/auth/register', async (req) => {
    const b = await req.json();
    return new Reply(201, await c.auth.register(b.username, b.password, ctxOf(req)));
  });

  http.post('/auth/login', async (req) => {
    const b = await req.json();
    return c.auth.login(b.username, b.password, ctxOf(req));
  });

  http.post('/auth/guest', async (req) => {
    await req.json();
    return new Reply(201, await c.auth.guest(ctxOf(req)));
  });

  http.post('/auth/refresh', async (req) => {
    const b = await req.json();
    return c.auth.refresh(b.refreshToken, ctxOf(req));
  });

  http.post('/auth/logout', async (req) => {
    const b = await req.json();
    return { revoked: await c.auth.logout(b.refreshToken, ctxOf(req)) };
  });

  http.post('/auth/logout-all', async (req) => {
    const p = await principal(req);
    return { revoked: await c.auth.logoutAll(p, ctxOf(req)) };
  });

  http.post('/auth/upgrade', async (req) => {
    const p = await principal(req);
    const b = await req.json();
    return c.auth.upgradeGuest(p, b.username, b.password, ctxOf(req));
  });

  http.get('/auth/me', async (req) => {
    const p = await principal(req);
    return { account: { id: p.accountId, username: p.username, guest: p.guest }, authSessionId: p.authSessionId };
  });

  http.get('/auth/sessions', async (req) => {
    const p = await principal(req);
    const sessions = await c.auth.sessions(p);
    return { sessions: sessions.map((s) => ({ ...s, current: s.id === p.authSessionId })) };
  });

  // --- characters --------------------------------------------------------------------------
  http.get('/characters', async (req) => {
    const p = await principal(req);
    return { characters: await c.characters.list(p.accountId) };
  });

  http.post('/characters', async (req) => {
    const p = await principal(req);
    const b = await req.json();
    return new Reply(201, { character: await c.characters.create(p.accountId, { name: b.name, appearance: b.appearance }, { ip: req.ip }) });
  });

  http.get('/characters/:id', async (req) => {
    const p = await principal(req);
    const id = characterId(req);
    const character = await c.characters.info(p.accountId, id); // not_found unless owned
    const inventory = await c.economy.inventory(id);
    const vehicles = await c.economy.vehicles(id);
    const properties = await c.economy.properties(id);
    const businesses = await c.economy.businesses(id);
    const missions = await c.missions.progress(id);
    const activeMission = await c.missions.active(id);
    return { character, inventory, vehicles, properties, businesses, missions, activeMission };
  });

  http.get('/characters/:id/statement', async (req) => {
    const p = await principal(req);
    const id = characterId(req);
    await c.characters.get(p.accountId, id);
    const limit = Math.min(200, Math.max(1, Number(req.query.get('limit') ?? 50) || 50));
    return { lines: await c.economy.statement(id, limit) };
  });

  http.post('/characters/:id/appearance', async (req) => {
    const p = await principal(req);
    const id = characterId(req);
    const b = await req.json();
    return { character: await c.characters.setAppearance(p.accountId, id, b.appearance, { ip: req.ip }) };
  });

  // --- session browser -----------------------------------------------------------------------
  http.get('/sessions', async (req) => {
    await principal(req);
    const ads = c.registry ? await c.registry.openSessions(50) : [];
    return {
      sessions: ads.map((a) => ({ sessionId: a.sessionId, type: a.type, players: a.players, capacity: a.capacity, serverId: a.serverId, full: a.players >= a.capacity })),
    };
  });

  // --- friends -----------------------------------------------------------------------------
  http.get('/friends', async (req) => {
    const p = await principal(req);
    return c.friends.list(p.accountId);
  });

  http.post('/friends/request', async (req) => {
    const p = await principal(req);
    const b = await req.json();
    return c.friends.request(p.accountId, b.username, req.ip);
  });

  http.post('/friends/respond', async (req) => {
    const p = await principal(req);
    const b = await req.json();
    await c.friends.respond(p.accountId, b.accountId, b.accept, req.ip);
    return { ok: true };
  });

  http.post('/friends/remove', async (req) => {
    const p = await principal(req);
    const b = await req.json();
    return { removed: await c.friends.remove(p.accountId, b.accountId, req.ip) };
  });
}
