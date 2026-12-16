# Isla Santos backend: server foundation, persistence and auth

Owner: Online & Infrastructure (Agent 2). Code: `src/server/**`, shared wire types in
`src/shared/net/**`, server-side catalogues and rules in `src/shared/services/**`, deployment in
`deploy/**`, load tools in `tests/load/**`.

This document covers the foundation of the online lane: the server process, PostgreSQL
persistence, the money ledger, authentication, the Redis services and deployment. The real-time
layer on top of it (WebSocket game sessions, replication, movement and combat validation,
vehicles, matchmaking, invites, reconnection, the economy RPCs and the measured capacity) is
documented in `docs/NETWORK.md`.

## What exists and what does not (yet)

Works and is tested against the real PostgreSQL 16 and Redis 7:

- a server process with validated configuration, structured logs, an HTTP API (auth,
  characters, friends), `/health` and `/metrics`, a 30 Hz simulation loop, a registry heartbeat and
  graceful shutdown on SIGTERM/SIGINT;
- the schema for accounts, login sessions, characters, wallets and a double-entry ledger,
  inventory, vehicles, properties, businesses, friends, mission progress and an audit log, with
  a typed repository layer and server-validated economy and mission services;
- registration, login, guest accounts and their upgrade, rotating refresh tokens with theft
  detection, logout and logout-everywhere, bans;
- Redis presence, a cross-process session registry with matchmaking reservations, invites,
  token-bucket rate limits and reconnect tokens, each with a process-local fallback;
- a self-contained server bundle, a Dockerfile, a compose file and a backup/restore procedure
  that was executed end to end (below).

Since stage 2 the process also hosts the real-time game server (`src/server/game`, see
`docs/NETWORK.md`): the WebSocket endpoint, game sessions, replication, validation and the
economy RPCs that make purchases, garages, businesses and missions reachable from the game. The
player capacity measured on this machine is in `docs/NETWORK.md` ("Measured capacity"). Since
stage 3 the browser game is a client of all of it (`src/client/net`, `docs/NETWORK.md`, "The
browser client"); running a server and several clients locally is described in
`docs/MULTIPLAYER_SETUP.md`.

## Layout

```
src/server/
  main.ts            process entry: .env, config, logger, App, signals, exit codes
  app.ts             composition root and lifecycle (start, health, metrics, graceful stop)
  config.ts          zod-validated environment (every variable documented in .env.example)
  log.ts             pino JSON logs (child loggers per module, secrets redacted)
  metrics.ts         tick percentiles, byte/message rates, CPU, memory
  status.ts          /health and /metrics shapes
  errors.ts          GameError + error code -> HTTP status, "backend unavailable" detection
  http/http.ts       node:http JSON layer: routes, bounded bodies, CORS, client IP, errors
  http/api.ts        the HTTP API routes
  game/loop.ts       fixed-rate tick loop and the GameHost interface
  game/gameServer.ts WebSocket endpoint, Hello/auth, matchmaking and admission, reconnection,
                     persistence of playing characters, housekeeping (docs/NETWORK.md)
  game/session.ts    one game session: movement, vehicles, combat, replication
  game/movement.ts   movement validation;  game/combat.ts  shot validation
  game/interest.ts   spatial grid for interest management;  game/collision.ts  world providers
  game/connection.ts one client socket: protocol state, rate limits, close codes
  game/entities.ts   server-side player and vehicle state
  auth/              password.ts (scrypt), tokens.ts (access JWT, refresh tokens), authService.ts
  db/db.ts           pg pool, transactions with retry, ping, pool stats
  db/migrate.ts      migration runner;  db/migrations/*.sql  the schema
  db/cli.ts          migrate | status | verify | seed-demo
  db/repo/*.ts       typed repositories (one per table group)
  redis/*.ts         link, rate limits, presence, session registry, invites, reconnect tokens
  services/*.ts      characters, economy (purchases, businesses, insurance), missions,
                     rpc.ts (the game RPC router)
  testing/           test environment (throwaway schema / Redis prefix), fixtures,
                     gameClient.ts (headless client speaking the real protocol) and
                     e2eServer.ts (a throwaway game server for browser tests, see
                     docs/MULTIPLAYER_SETUP.md)
deploy/              build-server.mjs, Dockerfile.server, docker-compose.yml, gen-secrets.sh
tests/integration/   real server in-process + WebSocket clients (sessions, movement, economy,
                     resilience, cluster, services)
tests/load/          http-bench.ts, ledger-bench.ts, bots.ts (game-server load test),
                     client-remotes.ts (browser client cost with N remote players)
tests/e2e/online*.spec.ts  browsers against a real server (docs/NETWORK.md, "Client tests")
```

## Local setup

Requirements: Node 22, PostgreSQL 16 and Redis 7 installed locally (the dev container has both).

```bash
cd apps/isla-santos
npm ci
bash tools/dev-services.sh up        # starts PostgreSQL + Redis, creates .env with generated
                                     # DB_PASSWORD and TOKEN_SECRET, the role and both databases
npx tsx src/server/main.ts           # = npm run server; migrations apply on start
curl -s localhost:8787/health
npx tsx src/server/db/cli.ts seed-demo 3   # optional demo accounts (prints their password)
```

`.env` is gitignored and created with mode 600; real environment variables always win over it.
After a container restart PostgreSQL and Redis are not running: run `bash tools/dev-services.sh up`
again (it is idempotent).

Tests (they use the database `isla_santos_test`, never the dev one; each test file migrates its
own throwaway schema and drops it afterwards; Redis tests use logical database 15 under a random
key prefix):

```bash
npx vitest run src/server src/shared   # or: npm test (everything)
```

When PostgreSQL or Redis is unreachable the affected test groups are skipped with one line such
as `[test] PostgreSQL unavailable (...): skipping its tests. Start it with: bash tools/dev-services.sh up`.
Tests that start servers use ports 8791-8794 (unit tests), 8795-8803 (integration tests:
`npx vitest run --config tests/integration/vitest.config.ts`), 8791 (load test `bots.ts`, and
the game server of the online e2e tests), 8792 (`tests/load/client-remotes.ts`).

## Configuration

All variables, their defaults and meaning are in `.env.example`; `src/server/config.ts` validates
them at startup and stops the process (exit code 2) with a list of every invalid variable. Blank
values (`KEY=`) mean "use the default". Highlights:

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | development | `production` requires `TOKEN_SECRET`, `DB_PASSWORD` (or `DATABASE_URL`) and `SERVER_PUBLIC_URL`; `test` selects `DB_NAME_TEST` |
| `SERVER_HOST`, `SERVER_PORT` | 0.0.0.0, 8787 | HTTP (and later WebSocket) listener |
| `SERVER_PUBLIC_URL` | derived | WebSocket URL published in the registry for cross-server redirects |
| `CORS_ORIGINS` | the Vite dev origins | comma list, `*` for any; tokens never travel in cookies |
| `TRUST_PROXY` | false | take the client IP from the right-most `X-Forwarded-For` entry |
| `METRICS_TOKEN` | unset | when set, `/metrics` needs `Authorization: Bearer <token>` |
| `SHUTDOWN_GRACE_MS` | 10000 | in-flight work allowance on SIGTERM; hard exit 5 s later |
| `DB_*`, `DATABASE_URL`, `DB_SCHEMA`, `DB_POOL_MAX` | | `DB_SCHEMA` sets `search_path` |
| `DB_MIGRATE_ON_START` | true | when false the server refuses to start on an outdated schema |
| `REDIS_URL`, `REDIS_KEY_PREFIX` | `redis://127.0.0.1:6379/0`, `isla:` | |
| `TOKEN_SECRET`, `TOKEN_SECRET_PREVIOUS` | generated / unset | HS256 key (>= 32 chars); previous key verifies only |
| `ACCESS_TOKEN_TTL_S`, `REFRESH_TOKEN_TTL_S` | 900, 2592000 | |
| `GUEST_ACCOUNTS` | true | allow `POST /auth/guest` |
| `RL_AUTH_IP`, `RL_AUTH_ACCOUNT`, `RL_GUEST_IP`, `RL_CONNECT_IP`, `RL_RPC_ACCOUNT` | 20/30, 8/10, 5/3, 30/60, 40/240 | token buckets `<burst>/<refill per minute>` |
| `TICK_HZ`, `SNAPSHOT_HZ` | 30, 20 | simulation and snapshot rates |
| `SESSION_CAPACITY`, `MAX_SESSIONS` | 32, 8 | players per session (at most 128; up to 64 measured), sessions per process (8 x 32 = 256 players: the largest measured load) |
| `INTEREST_NEAR_M`, `INTEREST_FAR_M`, `INTEREST_FAR_DIVISOR`, `BLIP_INTERVAL_MS` | 250, 900, 4, 2000 | interest management (`docs/NETWORK.md`) |
| `RECONNECT_GRACE_S`, `INVITE_TTL_S` | 60, 600 | |
| `RESPAWN_DELAY_MS`, `AUTOSAVE_S` | 6000, 30 | automatic respawn; position/vitals autosave |
| `WORLD_COLLISION`, `WORLD_SEED` | map, 1337 | static collision for movement validation: `map` (bounds, water) or `terrain` (+ terrain height, same seed as the client) |

Secrets: nothing secret is committed. Locally `tools/dev-services.sh` generates `.env`; for the
compose deployment `deploy/gen-secrets.sh` generates `deploy/.env`. Without `TOKEN_SECRET` outside
production the server uses a random per-process key and warns (tokens die with the process).

Token key rotation: set `TOKEN_SECRET_PREVIOUS` to the current key and `TOKEN_SECRET` to a new one
on every process, restart them one by one, and remove `TOKEN_SECRET_PREVIOUS` after
`ACCESS_TOKEN_TTL_S`. Refresh tokens are not signed (random, stored hashed), so they survive it.

## HTTP API

JSON in and out. Errors are always `{"error": {"code", "message", ...detail}}`; codes are the
`ErrorCode` strings in `src/shared/net/protocol.ts`:

| Status | Codes |
|---|---|
| 400 | `bad_request` (also bad JSON, wrong content type, malformed URL), `protocol_mismatch`, `idempotency_required` |
| 401 | `unauthorized`, `invalid_credentials` (wrong username or password: deliberately the same answer), `token_expired` (refresh it) |
| 403 | `forbidden`, `banned` (detail: `until`, `reason`) |
| 404 | `not_found`, `no_character` |
| 405 | wrong method for a known path (`Allow` header) |
| 409 | `conflict`, `already_owned`, `idempotency_mismatch`, `invalid_state`, `limit_reached`, `insufficient_funds`, `session_full`, `not_in_session` |
| 413 | `payload_too_large` (bodies are limited to 16 KiB) |
| 429 | `rate_limited` (detail `retryAfterMs`, header `Retry-After` in seconds) |
| 503 | `unavailable` (database or Redis outage reached the request; header `Retry-After: 5`) |
| 500 | `internal` (logged with the request id; the body carries only `requestId`) |

Every response has `X-Request-Id`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

| Endpoint | Auth | Body | Result |
|---|---|---|---|
| `GET /health` | | | see below (200 ok/degraded, 503 down/draining) |
| `GET /metrics` | `METRICS_TOKEN` if set | | see below |
| `POST /auth/register` | | `{username, password}` | 201 AuthResult |
| `POST /auth/login` | | `{username, password}` | AuthResult |
| `POST /auth/guest` | | | 201 AuthResult (`guest_xxxxxxxxxx`, no password) |
| `POST /auth/refresh` | | `{refreshToken}` | AuthResult; the presented refresh token is spent |
| `POST /auth/logout` | | `{refreshToken}` | `{revoked}` |
| `POST /auth/logout-all` | Bearer | | `{revoked: n}` |
| `POST /auth/upgrade` | Bearer (guest) | `{username, password}` | AuthResult, same account id |
| `GET /auth/me` | Bearer | | `{account, authSessionId}` |
| `GET /auth/sessions` | Bearer | | `{sessions: [{id, createdAt, lastUsedAt, userAgent, ip, current}]}` |
| `GET /characters` | Bearer | | `{characters: CharacterInfo[]}` |
| `POST /characters` | Bearer | `{name, appearance}` | 201 `{character}` (starting funds and starter car included) |
| `GET /characters/:id` | Bearer | | character, inventory, vehicles, properties, businesses, missions, activeMission |
| `GET /characters/:id/statement?limit=50` | Bearer | | `{lines}` (ledger history, newest first) |
| `POST /characters/:id/appearance` | Bearer | `{appearance}` | `{character}`; others see it from their next join |
| `GET /sessions` | Bearer | | `{sessions: [{sessionId, type, players, capacity, serverId, full}]}`: open public sessions cluster-wide, fullest first, at most 50 (the session browser) |
| `GET /friends` | Bearer | | `{friends: [{accountId, username, since, online, inSession}], incoming, outgoing}` (online = signed in, in the menus or a session; inSession = in a session, so joinable) |
| `POST /friends/request` | Bearer | `{username}` | `{status: requested \| accepted, accountId}` (asking someone who already asked you accepts) |
| `POST /friends/respond` | Bearer | `{accountId, accept}` | `{ok: true}`; 404 when there is no pending request |
| `POST /friends/remove` | Bearer | `{accountId}` | `{removed}` (also cancels or declines a pending request) |

`AuthResult` = `{account: {id, username, guest}, accessToken, accessExpiresAt, refreshToken,
refreshExpiresAt}` (times in epoch milliseconds). Usernames are 3-20 letters, digits or `_`,
unique case-insensitively; `guest_` is reserved. Passwords are 8-128 characters, not the
username, not one repeated character. Other accounts' characters answer 404, not 403.

Example:

```bash
curl -s -X POST localhost:8787/auth/register -H 'content-type: application/json' \
  -d '{"username":"marisol","password":"a decent passphrase"}'
curl -s localhost:8787/auth/me -H "authorization: Bearer $ACCESS_TOKEN"
```

### /health and /metrics

`/health` (cached pings, at most one database and one Redis round trip per second):

```json
{"status":"ok","serverId":"vm-8356","protocol":1,"uptimeS":5,"sessions":0,"players":0,
 "db":{"status":"up","latencyMs":0.76},
 "redis":{"status":"up","latencyMs":0.5,"mode":"shared","downForS":null,"lastError":null},
 "degraded":[]}
```

| status | meaning | HTTP |
|---|---|---|
| `ok` | PostgreSQL and Redis reachable | 200 |
| `degraded` | Redis down: rate limits, presence, invites, reconnect tokens and the registry are process-local; cross-server matchmaking is off. `degraded[]` says so in words. | 200 |
| `down` | PostgreSQL unreachable: logins, characters and the economy fail with 503 | 503 |
| `draining` | shutting down: take the process out of rotation | 503 |

`/metrics` returns: `sessions` and `players` (this process, cluster totals from the Redis
registry or null when Redis is down), `servers` (live processes), `tick` (hz, p50/p95/p99/mean and
`windowMaxMs` over the last 60 s of ticks, `maxMs` since start, tick count, late ticks), `net`
(WebSocket payload bytes and messages in/out per second over the last 5 complete seconds, totals,
open connections), `game` (snapshot build time percentiles, snapshots sent and skipped for
backpressure, moves accepted and rejected, protocol errors, shots accepted and rejected, RPC calls
and errors, chat messages, all since start), `http` (requests,
4xx, 5xx, in flight), `db` (status, latency, pool total/idle/waiting/max, serialization retries),
`redis` (status, latency, mode), `auth` (registrations, guests, logins, failures, refreshes,
refresh reuse, logouts since start), `rateLimit` (allowed/limited per backend, Redis errors) and
`process` (CPU %, RSS, heap, uptime, event-loop delay p50/p99/max).

## Database

PostgreSQL 16. One SQL file per migration in `src/server/db/migrations`, applied in version
order. The runner (`db/migrate.ts`) takes a PostgreSQL advisory lock (several server processes
can start at once), applies each pending file in its own transaction together with its row in
`schema_migrations (version, name, checksum, applied_at)`, and refuses to continue when an
already-applied file changed (SHA-256 of its text, line endings normalised). Migrations are
forward-only: a fix is a new file. `db/cli.ts status` lists applied, pending and modified files.

```bash
npx tsx src/server/db/cli.ts migrate | status | verify | seed-demo [n]
node dist/server/db-cli.mjs migrate                   # same, from the deploy bundle
```

### Schema

| Table | Purpose and key constraints |
|---|---|
| `accounts` | username (unique on `lower(username)`), scrypt `password_hash` (NULL only for guests), `is_guest` (consistent with the `guest_` prefix), ban until/reason, created/updated/last login timestamps. Never hard-deleted (characters own ledger history). |
| `auth_sessions` | one per login per device (a refresh-token family): account, created/last used, user agent, IP, `revoked_at` + reason (`logout`, `logout_all`, `refresh_reuse`, `banned`, `password_changed`, `admin`) |
| `refresh_tokens` | SHA-256 of the token (unique), session, expiry, `used_at` (rotation) |
| `audit_log` | action (`auth.*`, `character.create`, `economy.*`, `mission.*`, `friend.*`), account, character, IP, JSON details (never secrets) |
| `characters` | account (max 2, slot 0-1), name, appearance JSON (the `CharacterAppearance` contract), stats JSON, `rep_xp`/`rep_level`, health/armor, last position + heading (all or none), last session |
| `wallets` | `cash` and `bank` per character, plus the system wallets `system:mint` and `system:vendor`; `CHECK (balance >= 0)` for player wallets |
| `ledger_transactions` | idempotency key (unique), character, reason, request fingerprint, metadata and stored result |
| `ledger_entries` | transaction, wallet, signed amount (never 0), `balance_after` |
| `inventory_weapons` / `inventory_ammo` / `inventory_items` | catalogue ids (`weapon:`, `ammo:`, `item:`), attachments JSON, quantities 0-100000 |
| `owned_properties` | catalogue `property:` id (unique per character), purchase price |
| `owned_vehicles` | catalogue `vehicle:` id, unique 8-character plate, tuning JSON, condition 0-1, state `stored`/`out`/`destroyed`/`impounded`, garage property + slot (unique per character, `NULLS NOT DISTINCT` so street parking is one slot too), insured flag, destroyed time, purchase price, the session it is out in; at most one vehicle out per character |
| `businesses` | type (`nightclub`, `cargo_warehouse`, `vehicle_workshop`, `counterfeit_...`), linked owned property (unique, same owner enforced by a composite foreign key), supplies, stock, upgrades (`equipment`, `staff`, `security`), last production time, total earned |
| `friendships` | requester, addressee, `pending`/`accepted`, one row per pair in either direction; at most 200 friends and 50 outgoing requests per account |
| `mission_progress` | per character and mission: completions, best time, last completion, total earned |
| `mission_attempts` | server-recorded attempts: status, checkpoints reached (server-observed positions), payout, XP, the ledger transaction that paid it; at most one active per character |
| `rpc_results` | idempotency for game RPCs that change state without moving money (`item.use`): key, character, method, request hash, stored result; purged after a day |

### Invariants (enforced in SQL, not only in code)

- **Money only moves through the ledger.** A trigger on `wallets` rejects any balance change that
  does not come from inserting a `ledger_entries` row (direct `UPDATE wallets SET balance` fails
  with "wallet balances change only through ledger entries"); the entry trigger maintains the
  balance and `balance_after`.
- **No negative balances.** `CHECK (balance >= 0)` on player wallets: an overdraft aborts the
  whole SQL transaction, including the asset it was paying for.
- **Double entry.** A deferred constraint trigger checks at COMMIT that every ledger transaction
  has at least two entries summing to zero. Money enters only from `system:mint` (starting funds,
  mission payouts, business sales) and leaves only to `system:vendor` (purchases, fees), so
  `sum(player balances) + mint + vendor = 0` always (`db/cli.ts verify` checks this and that every
  wallet equals the sum of its entries).
- **Append-only history.** `UPDATE`, `DELETE` and `TRUNCATE` on the ledger tables are rejected.
- **Idempotency.** Every ledger transaction has a unique key (`<character>:<method>:<client key>`
  for client requests, `mission:<attempt>` for payouts, `starting_funds:<character>`) and a
  fingerprint of the request. A retry with the same key returns the stored result without moving
  money again; the same key with a different request is `idempotency_mismatch`.
- **Row locks and one transaction per mutation.** `runLedgerOp` locks the character row
  (`FOR UPDATE`) and its wallets, re-reads balances, validates against the server catalogue,
  posts the entries and changes the owned rows (vehicle, property, business, inventory, mission
  attempt) in the same transaction. Two concurrent purchases by one character serialise on the
  character row; transactions are retried on serialization failures and deadlocks.
- **Ownership.** Unique plates; unique garage slots; a garage must be a property of the same
  character (composite foreign key); one business per property; one vehicle out per character;
  one active mission attempt per character; a completed attempt must reference its payout
  transaction.

Tests prove these on the real database (`src/server/db/repo/ledger.test.ts`,
`src/server/services/*.test.ts`): no negative balance even with direct SQL, idempotent retries,
concurrent purchases that cannot double-spend, triggers that refuse tampering, and the audit.

## Authentication

- **Passwords:** scrypt (node:crypto) with a random 16-byte salt per password, N=2^15, r=8, p=1
  (32 MiB), 32-byte key; stored as `scrypt$N$r$p$salt$hash` so the cost can be raised later
  (logins re-hash weaker hashes). Input is NFKC-normalised. Unknown usernames spend the same
  scrypt time as a wrong password and both answer `invalid_credentials`, so responses do not reveal
  which usernames exist. Hashing runs on libuv's thread pool, not the event loop.
- **Access tokens:** HS256 JWTs (`iss`, `aud`, `sub` = account id, `usr`, `gst`, `sid` = login
  session, `iat`, `exp`), 15 minutes by default. Verification accepts exactly the expected header
  (no `alg: none`, no algorithm confusion), compares signatures in constant time, rejects unknown
  claims and allows 60 s of clock skew for `iat`. `authenticate()` additionally checks in one
  indexed query that the login session is not revoked and the account not banned, so logout and
  bans take effect immediately, not at token expiry.
- **Refresh tokens:** 256-bit random (`rt_` + 43 base64url characters), stored as SHA-256 only,
  30 days by default, **rotated on every use**. Presenting a token that was already used means a
  copy exists: the whole login session is revoked (the legitimate holder's newest tokens die too),
  audited as `auth.refresh_reuse`. Concurrent refreshes of one token serialise on its row lock:
  one wins, the other is treated as reuse.
- **Logout:** `/auth/logout` revokes the login session of the presented refresh token;
  `/auth/logout-all` revokes every session of the account.
- **Guests:** `POST /auth/guest` creates `guest_<10 hex>` without a password (the refresh token is
  the credential); `POST /auth/upgrade` gives it a username and password, keeping the account id
  and everything it owns. The upgrade rotates the refresh token like a refresh does: the guest's
  token is spent and must be replaced by the one in the response.
- **Bans:** `accounts.banned_until` blocks login, refresh and every authenticated request.
- **Rate limits:** token buckets per client IP for every auth call (`RL_AUTH_IP`), per username
  for logins (`RL_AUTH_ACCOUNT`, so a distributed guess at one account is throttled too), per IP
  for guest creation (`RL_GUEST_IP`), per account for authenticated API calls (`RL_RPC_ACCOUNT`)
  and per IP for WebSocket connects (`RL_CONNECT_IP`, configured now, used once the real-time
  layer accepts connections).

## Redis

Redis holds only ephemeral, reconstructible state; PostgreSQL is the system of record. Keys carry
`REDIS_KEY_PREFIX` (default `isla:`). The link fails fast (no offline queue, 1 s command timeout)
and reconnects in the background with backoff; while it is down every service falls back to
process memory and `/health` says `degraded`.

| Keys | Type | TTL | Use | Without Redis |
|---|---|---|---|---|
| `rl:<scope>:<id>` | hash | until refilled | token buckets (one Lua script using Redis `TIME`, so all processes agree) | per-process buckets (limits apply per process) |
| `presence:<account>` | string (JSON) | 60 s, refreshed | which server/session an account is in; cleared only by its owner server | per-process map |
| `server:<id>`, `servers` | hash, zset | 15 s | live server processes and their load (heartbeat every 5 s) | none (cluster totals null) |
| `session:<id>`, `session:<id>:resv`, `sessions:open`, `sessioncode:<code>` | hash, zset, zset, string | 15 s | session registry, matchmaking index (fullest public session with room first), seat reservations (20 s) so concurrent matchmaking cannot overfill, private session codes | this process's sessions only |
| `invite:<id>`, `invites:<account>` | hash, zset | `INVITE_TTL_S` | invites (max 20 pending per account), consumed atomically by a Lua script | per-process |
| `reconnect:<token>` | string (JSON) | `RECONNECT_GRACE_S` | one-time reconnect grants (GETDEL), bound to the account | per-process; a token issued while Redis was up lives only in Redis, so it can never be used twice |
| `admit:<sha256(ticket)>` | string (JSON) | 30 s | one-time admission tickets for a session on another process (Redirect), bound to account, session and seat reservation | per-process (a redirect then fails and the client matchmakes where it is) |

The Lua scripts touch keys derived inside the script, so this requires a single Redis instance
(or a primary with replicas), not Redis Cluster. Redis runs without persistence in both the dev
script and the compose file; a Redis restart costs at most a few seconds of matchmaking state that
the servers re-publish on their next heartbeat.

## Process lifecycle

Startup: load `.env`, validate configuration, wait up to 30 s for PostgreSQL, apply (or verify)
migrations, connect Redis (2 s; continue degraded if it is not there), listen, start the tick
loop, publish the server heartbeat, run housekeeping (purge expired refresh tokens, expire stale
mission attempts) every 60 s.

Shutdown on SIGTERM or SIGINT: `/health` turns `draining` (503) at once, the process leaves the
registry, the game host drains, the HTTP server stops accepting, idle keep-alive connections close,
in-flight requests finish (connections still open after `SHUTDOWN_GRACE_MS` are cut), then Redis and
the PostgreSQL pool close and the process exits 0. A second signal exits immediately; a shutdown
that exceeds `SHUTDOWN_GRACE_MS` + 5 s exits 1. Exit codes: 0 clean, 1 crash or startup failure,
2 invalid configuration. `src/server/http/http.test.ts` spawns `main.ts`, sends SIGTERM and checks
the exit code and the drain log lines.

## Deployment

The deploy bundle is self-contained: `node deploy/build-server.mjs` (esbuild, a declared dev
dependency) writes `dist/server/main.mjs`, `dist/server/db-cli.mjs`, their source maps and
`dist/server/migrations/`. Every npm package is inlined, so the bundle runs with nothing but Node 22:

```bash
node deploy/build-server.mjs
NODE_ENV=production TOKEN_SECRET=... DB_PASSWORD=... SERVER_PUBLIC_URL=wss://play.example.org/ws \
  node --enable-source-maps dist/server/main.mjs
```

Docker (build context = `apps/isla-santos`):

```bash
bash deploy/gen-secrets.sh                        # writes deploy/.env (mode 600, gitignored)
docker compose -f deploy/docker-compose.yml up -d --build
curl -s localhost:8787/health
docker compose -f deploy/docker-compose.yml logs -f server
```

- `deploy/Dockerfile.server`: stage 1 installs dependencies and bundles; stage 2 is
  `node:22-bookworm-slim` with only `dist/server`, running as the `node` user, with a
  `HEALTHCHECK` on `/health` and `STOPSIGNAL SIGTERM`. `deploy/Dockerfile.server.dockerignore`
  keeps `.env` files and everything not needed out of the build context.
- `deploy/docker-compose.yml`: `postgres:16-alpine` (volume `pgdata`), `redis:7-alpine` (no
  persistence, 256 MB, `volatile-lru`), and the server (waits for both to be healthy, publishes
  port 8787 on `SERVER_BIND`, default 127.0.0.1, `stop_grace_period: 20s`). Compose refuses to start
  while `DB_PASSWORD` or `TOKEN_SECRET` is missing.
- In front of it put a TLS-terminating reverse proxy (WebSocket upgrade enabled) and set
  `TRUST_PROXY=true`, `SERVER_PUBLIC_URL=wss://...`, `CORS_ORIGINS` to the game's origin and
  `METRICS_TOKEN`.
- Several server processes share one PostgreSQL and one Redis; give each a distinct `SERVER_ID`
  and `SERVER_PUBLIC_URL`. Migrations on start are safe with several processes (advisory lock).

**What was verified here and what was not.** The Docker daemon is not running in the development
container (`/var/run/docker.sock` does not exist), so **the image was never built and the compose
stack was never started**. Verified instead: `docker compose -f deploy/docker-compose.yml config`
accepts the file with generated secrets and rejects it without them; the bundle the image would
contain was run with `NODE_ENV=production` from an empty directory (no `node_modules`, no `.env`)
against a fresh database: migrations applied from `dist/server/migrations`, Redis connected,
`/health` ok, `/metrics` refused without the token, registration, login and character creation
worked, SIGTERM drained and exited 0.

## Backup and recovery

PostgreSQL is the only state worth backing up. Logical backups with `pg_dump` in custom format
are consistent snapshots taken without stopping the server.

Procedure executed on 2026-12-16 in the development container (PostgreSQL 16.15): a fresh database
`isla_santos_drill` was populated by the production bundle (6 accounts, 6 characters, 31 ledger
transactions, 11 vehicles, 5 properties, weapons, ammo, 24 audit rows), then:

```bash
export PGPASSWORD=...                                   # the isla_santos role's password
pg_dump -h 127.0.0.1 -U isla_santos -d isla_santos_drill -Fc -Z 6 -f drill.dump      # 64.6 KB, 0.08 s
runuser -u postgres -- psql -d postgres -c "CREATE DATABASE isla_santos_restore OWNER isla_santos"
pg_restore -h 127.0.0.1 -U isla_santos -d isla_santos_restore \
  --exit-on-error --no-owner --single-transaction drill.dump                          # 0.10 s
DB_NAME=isla_santos_restore node dist/server/db-cli.mjs verify                       # "ledger OK"
DB_NAME=isla_santos_restore node dist/server/db-cli.mjs status                       # 4/4 applied
```

Checks performed on the restored database: row counts of all 13 tables identical to the source;
an MD5 over every wallet id and balance identical; `verify` OK (balances equal entry sums,
transactions balanced, money conserved); the integrity triggers are active again (a direct
`UPDATE wallets` and a `DELETE FROM ledger_entries` were both refused); the production bundle
started on the restored database, an account created before the backup logged in, and a new
registration received id 7 (sequences restored past the existing 6 rows). The drill databases
were dropped afterwards.

`pg_restore` loads table data before it creates triggers and constraints (they are in the
post-data section), so the ledger guards do not interfere with a restore.

With the compose stack the same procedure is:

```bash
docker compose -f deploy/docker-compose.yml exec -T postgres pg_dump -U isla_santos -Fc isla_santos > isla-$(date +%F).dump
# restore into an empty database (stop the server first, or restore into a new database and repoint DB_NAME)
docker compose -f deploy/docker-compose.yml exec -T postgres createdb -U isla_santos isla_santos_restore
docker compose -f deploy/docker-compose.yml exec -T postgres pg_restore -U isla_santos -d isla_santos_restore \
  --exit-on-error --no-owner --single-transaction < isla-2026-12-16.dump
```

(The compose variant was not executed here, see Deployment.) Recommended schedule: a nightly
`pg_dump` kept off the host, plus WAL archiving or a managed database's point-in-time recovery if
losing up to a day of progress is unacceptable (not set up or tested here). Restoring a backup
rolls every player back to the backup time; the ledger stays internally consistent because each
dump is one snapshot.

## Measurements

All numbers were measured in the development container on 2026-12-16 (4 CPU cores, no GPU,
PostgreSQL 16.15 and Redis 7.0.15 on the same machine, Node 22.23.5). Client and server share the
same 4 cores, so throughput figures are lower bounds for a dedicated server.

| What | Result | How |
|---|---|---|
| scrypt N=2^15, r=8, p=1 | about 67 ms per hash (median of 5); N=2^14 32.7 ms, 2^16 134 ms, 2^17 281 ms; 8 parallel N=2^15 hashes 149 ms in total | `node:crypto` scrypt timed in a scratch script |
| Registration | 53 req/s, p50 221 ms, p95 1001 ms (64 users, 16 concurrent) | `tests/load/http-bench.ts` against the bundled server (rate limits lifted) |
| Login | 54 req/s, p50 217 ms, p95 1085 ms | same run; bound by scrypt on libuv's 4 threads (about 4 x 15 hashes/s), so p95 is queueing |
| Character creation | 464 req/s, p50 29 ms | same run (one transaction: account lock, character, wallets, starting funds, starter car, audit) |
| `GET /auth/me` | 4004 req/s, p50 3.4 ms, p99 11.1 ms (5000 requests, 16 concurrent) | same run (token verification + one indexed query + Redis rate limit) |
| `GET /characters/:id` | 1514 req/s, p50 10.4 ms, p99 15.3 ms | same run (about ten sequential queries per request) |
| Server process during that run | CPU 186 % (one core = 100 %), RSS 119 MB, heap 38 MB, event-loop delay p99 3.7 ms | the server's own `/metrics` after the run |
| Ledger transactions, many characters | 2057 transfers/s, p50 7.4 ms, p99 16.1 ms (4000 transfers over 32 characters, 16 concurrent, pool 10) | `tests/load/ledger-bench.ts` (in-process) |
| Ledger transactions, one character | 674 transfers/s, p50 23 ms (4000, 16 concurrent, serialised on the row lock) | same run; afterwards the ledger audit was OK over 8033 transactions |
| Idle tick | p50 0.003-0.004 ms, p99 0.02-0.03 ms at 30 Hz, 0 late ticks | `/metrics` of idle servers (tsx and bundle runs); the stage-1 host does no work per tick, so this only shows the loop's own overhead |
| Startup | 68 ms from "starting" to "ready" including 4 migrations on an empty database (bundle); 83 ms under tsx | server logs (`startupMs`) |
| Shutdown | 1-2 ms from SIGTERM to "stopped" with no requests in flight | server logs |
| Backup / restore | 64.6 KB dump, 84 ms; restore 99 ms (small database) | backup drill above |

Player capacity, tick time under load and bandwidth per player are measured with
`tests/load/bots.ts` and reported in `docs/NETWORK.md` ("Measured capacity").

## Tests

| File | Covers |
|---|---|
| `src/server/config.test.ts` | `.env.example` parses; defaults; production requirements; invalid values named |
| `src/server/db/migrate.test.ts` | ordered application, idempotent re-run, concurrent runners, modified-file detection, failure rollback |
| `src/server/db/repo/ledger.test.ts` | no negative balances (also via direct SQL), guard and append-only triggers, double entry at commit, idempotent retries, mismatched retries, concurrent purchases cannot double-spend, audit |
| `src/server/services/economy.test.ts`, `missions.test.ts` | catalogue-validated purchases, limits, garages, insurance, businesses, mission payout rules and replay protection |
| `src/server/auth/tokens.test.ts` | token tampering, `alg: none`, foreign keys, strict claims, expiry, key rotation, refresh token format, password hashing and policy |
| `src/server/auth/authService.test.ts` | register/login, identical answers for unknown users and wrong passwords, expired access and refresh tokens, rotation, reuse detection revoking the family, concurrent refresh, logout and logout-all, bans, guests and upgrade, rate limits per IP, per username and for guests |
| `src/server/redis/redis.test.ts` | token buckets (Redis, exact under concurrency, and the local fallback), presence ownership, matchmaking into the fullest session across servers, no overfilling when many servers matchmake at once, dead servers forgotten, invites delivered once before expiry, reconnect tokens usable once, by their account, on any server |
| `src/server/http/http.test.ts` | the whole API over real HTTP on 8791 (auth, characters, friends with online status), Redis-backed 429 with `Retry-After`, body limits, CORS, 404/405, draining, degraded mode with Redis unreachable (8792), `main.ts` spawned on 8793 and stopped with SIGTERM, and 503 `unavailable` plus `/health` down with PostgreSQL unreachable (8794) |
| `src/server/game/movement.test.ts` | movement validator (honest movement with jitter and hitches, speed hacks, teleports, clock dilation, vehicle classes, momentum, vertical limits, bounds, collision providers) and the interest grid |
| `tests/integration/*.test.ts` | the game server end to end over WebSockets: see `docs/NETWORK.md` ("Tests") |

## Known limitations

- The Docker image and compose stack were not run (no Docker daemon here).
- Redis Cluster is not supported (single instance or primary/replica only).
- Process-local fallbacks are not merged back into Redis when it returns; rate limits are per
  process while Redis is down.
- Account deletion (for example a privacy request) needs an anonymisation procedure: accounts are
  never hard-deleted because their characters own ledger history.
- Property display names embed district names from `data/world/isla-santos.map.json`; if the map's
  districts are renamed (see the naming note in `docs/WORLD_SPEC.md`), rename them in
  `src/shared/services/catalogProperties.ts` too.
