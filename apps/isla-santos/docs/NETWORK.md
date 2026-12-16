# Isla Santos networking: the authoritative game server

Owner: Online & Infrastructure (Agent 2). Code: `src/server/game/**` (sessions, replication,
validation), `src/server/services/rpc.ts` (RPC router), `src/shared/net/**` (wire protocol shared
with the client), `src/shared/services/**` (catalogues and limits the server enforces). The
server process, database, ledger, authentication and Redis services underneath are described in
`docs/BACKEND.md`.

The server side is exercised by the integration tests (`tests/integration`, real server, real
PostgreSQL and Redis, several WebSocket clients) and the load test (`tests/load/bots.ts`); the
headless reference client is `src/server/testing/gameClient.ts`. The browser client
(`src/client/net/**`: sign-in, sessions, replication, the game services and the online UI) is
described in "The browser client" below and exercised by two-browser Playwright tests
(`tests/e2e/online.spec.ts`). How to run all of it on one machine: `docs/MULTIPLAYER_SETUP.md`.

## Topology

One Node process serves the HTTP API, the WebSocket endpoint `ws(s)://<host>/ws` and the tick loop
of every game session it hosts. Processes share nothing but PostgreSQL (system of record) and
Redis (presence, session registry, matchmaking reservations, invites, reconnect tokens, admission
tickets, rate limits). Any process can matchmake a player into a session hosted by another one:
it answers `Redirect { url, sessionId, ticket }` and the client reconnects there with the
one-time ticket.

A session is a dedicated, host-less authority: no player's machine is trusted or needed to keep
it alive. It lives as long as it has players (an empty session closes after 30 s).

## Authority model

| State | Authority |
|---|---|
| Money, inventory, ammunition, vehicles, properties, businesses, XP/level | Server only. Changed only by RPCs that validate against the catalogue and post through the double-entry ledger (`docs/BACKEND.md`). The client never sends an amount or a price. |
| Health, armor, damage, death, respawn | Server only. Damage is computed from the weapon catalogue after the server validated the shot; self-inflicted environmental damage (falls, crashes, drowning) may be reported by the client and is budgeted (30 HP/s, burst 300), it can only ever hurt the reporter. |
| Session membership, vehicles in the world, network ids | Server only. Vehicles are spawned by the server from the player's garage (ownership checked in the database) and get server-assigned net ids. |
| Mission progress and payout | Server only: checkpoints are recorded from server-validated positions, completion is checked against server timestamps, the payout comes from the mission catalogue. |
| Position, velocity, heading of the own character and of the vehicle it drives | Client-predicted, server-validated (below). |
| Aim and claimed hits | Client-claimed, server-validated against lag-compensated history (below). |

### Movement is client-predicted and server-validated

The client simulates its own character and the vehicle it drives with full local physics
(Rapier, the generated world's colliders) and reports the result 20 times a second (`Move`). The
server does **not** re-simulate physics. It checks every report against hard physical limits and
the static world it knows, accepts it as the authoritative state, or rejects it and sends an
authoritative `Correction` (the last accepted state); the client must adopt it and acknowledge
its id before any further report is considered.

Why this model and not server-side simulation with input upload:

- **Feel at any latency.** Driving and running respond in the same frame on the player's machine;
  with server simulation every input would wait a round trip, or the client would need full
  rollback prediction of a physics engine whose results differ between machines.
- **The server has no physics world.** The world, its terrain and its colliders are generated on
  the client from the shared spec and seed. A Rapier world per session (vehicles with
  suspension, ragdolls) would add a physics step per session to every tick (not measured here);
  validation alone keeps a session of 64 players at 7-8 % of one core (measured below).
- **Cheating stays bounded.** A modified client can only move within the envelope the server
  enforces: top speed and acceleration per movement mode and vehicle class, climb and fall rates,
  clock speed, world bounds and the collision the provider knows. It cannot teleport, fly, speed
  hack or slow its clock to cover more ground, and anything it cannot do also cannot earn
  anything: money, items and damage are server-side.

The cost, stated plainly: inside the envelope the server trusts the client. Until the world
team's static colliders are plugged in (`WorldCollisionProvider`), the default provider knows
only the map bounds, altitude limits and water, so a modified client could walk through
buildings at legal speed. `WORLD_COLLISION=terrain` adds the natural terrain height (paths
through hills and positions deep underground are corrected).

## Connection lifecycle

```
WebSocket upgrade  path /ws, Origin in CORS_ORIGINS (non-browser clients send none), process
                   connection cap, per-IP connect rate (RL_CONNECT_IP) -> 403/429/503 otherwise
Hello              { v, token, reconnect?, character? } within 5 s; protocol version must match
                   (close 4002); the access token must verify (signature, expiry, login not
                   revoked, account not banned: close 4001/4003)
Welcome            account, character, a fresh reconnect token, tick and snapshot rates
                   (a second connection of the same account replaces the first: close 4004)
Join               matchmake | create (type, capacity) | code | invite | friend | session+ticket
Joined             session, your entity id, members, spawn, health, armor
play               Move (binary, 20 Hz), Fire, Chat, EnvDamage, Rpc; the server sends Snapshot
                   (binary, 20 Hz), Correction, Event, ChatMsg, PlayerJoined/Left, Blips, RpcResult
Leave / Join       leave the session, or switch to another one on the same connection
```

Close codes: 4001 unauthorized, 4002 protocol mismatch, 4003 banned, 4004 replaced by a newer
connection, 4005 kicked (repeated movement violations), 4008 flood, 1008 protocol violations,
1009 message too big, 1012 server restarting, 1013 try again later.

## Rates

| What | Rate | Setting |
|---|---|---|
| Simulation tick | 30 Hz (fixed step, catches up at most 3 ticks after a stall) | `TICK_HZ` |
| Snapshots to each client | 20 Hz (every 1.5 ticks on average) | `SNAPSHOT_HZ` |
| Client `Move` reports | 20 Hz (the client's choice; the validator uses the client's own elapsed time) | client |
| Map blips (every member's position) | 0.5 Hz | `BLIP_INTERVAL_MS` |
| Autosave of position, health, armor, rounds fired | every 30 s, and on leave, grace expiry and shutdown | `AUTOSAVE_S` |
| Re-authorisation of every connection (bans, revoked logins) | every 60 s, one batched query | |

## Wire format

Binary WebSocket frames, `[u8 type][payload]` (`src/shared/net/protocol.ts`, version 2). The two
high-rate messages have hand-written codecs; everything else is msgpack validated by strict zod
schemas after a structural pre-scan (depth, sizes) so a hostile frame cannot make the decoder do
unbounded work.

- **Move** (`move.ts`): sequence, client clock, newest snapshot decoded, newest correction
  applied, quantised position (1 cm), heading (u16), velocity (1 cm/s), mode, gait, flags,
  weapon when it changes, and the driven vehicle's state. About 25 bytes on foot, 48 driving.
- **Snapshot** (`snapshot.ts`): per client, the entities in its interest area as fixed-layout
  integer states, delta-encoded against the last frame sent to that client (the transport is
  reliable and ordered, so the client always holds it): new entities in full, changed entities
  only their changed field groups as zigzag varints, removed entities by id. Strings (weapon and
  model ids) are interned per session. Measured averages: 43 bytes with 8 players in view, 215
  bytes with 60 in view spread over downtown, 414 bytes with 64 in view all at full rate (load
  test below).
- Limits: client messages over 8 KiB are closed with 1009 by the ws layer; chat at most 200
  characters; RPC parameters are strict objects (unknown keys refused).

## Interest management

`src/server/game/interest.ts`: every snapshot tick the session inserts every player and vehicle
into a uniform grid (allocation-free), then queries it per recipient:

| Distance from the recipient | Replication |
|---|---|
| up to 250 m (`INTEREST_NEAR_M`) | every snapshot (20 Hz) |
| 250-900 m (`INTEREST_FAR_M`) | every 4th snapshot (5 Hz, `INTEREST_FAR_DIVISOR`), staggered by entity id; in between the last sent state is repeated, which costs nothing in the delta encoding |
| beyond 900 m | culled (removed from the client's view); still on the map through Blips |

The recipient's own character and the vehicle it sits in are always at full rate. Shots are
announced (`Event shot`) to players within 300 m of the shooter only.

## Movement validation

`src/server/game/movement.ts`, limits in `src/shared/services/catalogMovement.ts` (on foot,
swimming, falling, ragdoll, dead) and `catalogVehicles.ts` (11 vehicle classes). Per report,
against the client's elapsed time between reports, while the client clock itself is checked
against the server's:

| Check | Rule |
|---|---|
| clock | the client clock may run at most 350 ms ahead of the server's receive clock (time-dilation speed hacks) |
| teleport | a jump beyond max(40 m, 3x the allowed distance) |
| speed | a distance budget earning max(mode/class top speed, decaying carried momentum) x elapsed x 1.12 per report; unspent budget carries over capped at 0.6 m + 0.15 s of movement (no banking while idle; a long frame hitch is honoured) |
| acceleration | speed gain beyond (max acceleration [+ g downhill]) x dt + 2.5 m/s is a strike; 3 outstanding strikes are a violation |
| rise / fall | the same budget scheme for climbing; falling at most terminal velocity |
| bounds | inside the provider's world volume (map bounds, altitude -80..2600 m) |
| world | not deeper than 12 m under the known ground; the straight path not blocked by static geometry (provider) |
| mode | only the server seats players and kills them: reporting `vehicle` without a seat or `dead` is corrected; a dead player's reports are ignored until respawn |

A rejected report produces a `Correction { id, seq, reason, p, v, h, mode, vehicle, seat }`. The
client's next reports are discarded until one carries `correctionAck >= id`; the first report
after that must start within 10 cm of the corrected position (plus what the mode allows for the
time since), so being corrected over and over earns nothing. 25 corrections within 10 s are a
violation: the server logs and audits it, sends `Error kicked` and closes with 4005 (no reconnect
grace). Server-made changes use the same message without counting as a violation: `seat`
(entered a vehicle: the character is moved into it), `exit` (put out of a vehicle by the
server), `respawn`.

The world the validator sees is pluggable (`src/server/game/collision.ts`):

```ts
interface WorldCollisionProvider {
  readonly name: string;
  readonly bounds: Readonly<WorldBounds>;            // playable volume
  groundHeight(x: number, z: number): number | null;  // walkable ground, null when unknown
  waterLevel(x: number, z: number): number | null;    // null over dry land
  segmentBlocked(ax, ay, az, bx, by, bz): boolean;    // static solids between two points
}
new App(cfg, log, { collision: myProvider })          // or WORLD_COLLISION=map|terrain
```

`MapCollision` (default) uses the canonical map (bounds, water); `TerrainCollision` adds the
shared `TerrainModel` height (same `WORLD_SEED` as the client; about 0.9 s and 70 MB to build at
startup). When the world team's generator exports building and road colliders, a provider on top
of them makes the server reject paths through buildings too.

## Vehicles

- A vehicle exists in a session only because its owner took it out of a garage:
  `garage.retrieve { vehicleId }` checks ownership and state in the database, marks it `out`
  (one per character), and spawns it 4 m beside the owner with a server-assigned net id.
  Retrieving the car that is already out returns the same net id.
- `vehicle.enter { netId, seat? }`: within 6 m; only the owner may take the driver's seat, anyone
  may ride as a passenger. The server pushes the seat change (`Correction seat`).
- The driver's reports move the vehicle, validated with its class limits (top speed,
  acceleration, climb). Passengers ride along. Damage reported by the driver can only increase;
  it is reset only by a paid `garage.repair`. At full damage the vehicle is destroyed (database
  state `destroyed`, an insured one can be claimed with `garage.claim`), the wreck disappears
  after 20 s.
- Occupied and parked vehicles are replicated as `VehicleSnapshot` (`src/client/core/contracts.ts`)
  with the same interest rules as players.
- When the owner leaves, the vehicle is stored back with its condition; a housekeeping pass
  returns vehicles left `out` by sessions whose server died.

## Combat

Hit-scan weapons. The client reports `Fire { weapon, origin, direction, claimed target and hit
point, headshot }`; the server counts the shot only if the weapon is owned, has ammunition (the
server counts rounds) and respects its fire interval, the muzzle is within reach of the shooter's
validated position, the direction is a unit vector, the hit point lies on the ray within the
weapon's range, the target's body contained the hit point at one of its positions over the last
600 ms (lag compensation), and the static world (as far as the collision provider knows it) does
not block the line. Damage comes from the
catalogue (headshot multiplier, shotgun pellets with fall-off). Health and armor are replicated in
snapshots; death and respawn (automatic after 6 s, at the nearest hospital) are events.

## Sessions, matchmaking and invites

| Type | Who may join |
|---|---|
| `public` | anyone; matchmaking target |
| `private` | anyone with its 6-character join code (and invitees) |
| `friends` | friends of the session's owner (and invitees) |
| `invite` | invitees only (and the owner) |
| `solo` | the creator only (capacity 1) |

- Capacity: `SESSION_CAPACITY` (default 32, at most 128) or less when creating; `MAX_SESSIONS`
  per process (default 8). 64 players in one session and 256 in one process were measured
  (below); higher values are allowed by configuration but not measured.
- Matchmaking: the fullest public session with room anywhere in the cluster (Redis registry),
  with a seat reservation so concurrent matchmaking cannot overfill it; if there is none, a new
  public session on this process. A session on another process answers with a `Redirect` and an
  admission ticket.
- Invites: `session.invite { accountId }` (friends only, `INVITE_TTL_S`), delivered as an `invite`
  event if the friend is online; `Join { mode: 'invite', inviteId }` consumes it once.
- Join a friend: `Join { mode: 'friend', accountId }` follows a friend's presence into their
  session if its type admits you.
- Session browser: `GET /sessions` lists open public sessions cluster-wide (fullest first, at
  most 50, draining ones hidden) with players and capacity; `Join { mode: 'session',
  sessionId }` joins one (a session on another process answers with a `Redirect`).
- A join is checked before anything is given up: a player who is already in a session and asks
  for another one (code, invite, friend, browser) keeps their seat when the target refuses
  (`not_found`, `forbidden`, `session_full`, or `invalid_state` for the session they are
  already in). Only once the target has admitted them do they leave the old session
  (`PlayerLeft { reason: 'switched session' }` there). Matchmaking and "create" leave first.
- Presence: a signed-in player is online from Welcome, in the menus or in a session (Redis
  `presence:<accountId>`, refreshed every 20 s, expires 60 s after the last refresh). `GET
  /friends` answers `online` (signed in anywhere) and `inSession` (in a session), so the
  friends list offers "Join" only when there is a session to join.

## Reconnection

When a connection drops without `Leave`, its player is held frozen in the session for
`RECONNECT_GRACE_S` (60 s). A vehicle it was driving is parked. A new connection that says
Hello with the reconnect token from its Welcome (or simply the same account, on the same
server) resumes the same character in the same session at the same position with
`Joined { resumed: true }`; the token is one-time and bound to the account, and works on any
server through Redis (the session's host is found in the registry). After the grace period the
player is saved and removed (`PlayerLeft { reason: 'disconnected' }`). On shutdown
(`SIGTERM`) every player gets `Event server.shutdown`, is saved, and is closed with 1012.

## Persistence

| What | When |
|---|---|
| Money, inventory, ownership, garage state, business state, XP | in the same database transaction as the RPC that changes them (ledger, idempotency key) |
| Rounds fired | counted in memory per shot, flushed with the autosave, on leave, and before any inventory read (`character.state`, ammo purchases) |
| Position, heading, health, armor | autosave every 30 s, on leave, at grace expiry, on shutdown; the next join spawns there |
| Mission checkpoints | as they are reached (server-observed) |
| Vehicle condition | when stored, repaired, destroyed |

## Economy RPC

`Rpc { id, m, idem?, p? }` -> `RpcResult { id, ok, r | e }`. Methods and their schemas are in
`src/shared/net/rpc.ts`: `character.state`, `wallet.deposit|withdraw`,
`shop.buyVehicle|buyProperty|sellProperty|buyWeapon|buyAmmo|buyItem`, `item.use`,
`garage.list|retrieve|store|repair|insure|claim|customise`, `vehicle.enter|exit`,
`mission.list|start|complete|abandon`, `business.list|buySupplies|sell|upgrade`,
`session.info|invite|invites`, `player.respawn`.

- The character is the one bound to the connection; parameters are strict schemas; prices,
  payouts and limits come from the server catalogue (a client-sent price is `bad_request`).
- Every method that moves money or ownership requires an idempotency key: a retry with the same
  key returns the first result without charging again (also when five retries race), the same
  key with different parameters is `idempotency_mismatch`.
- One character's requests run strictly in arrival order. Per-account rate limit
  `RL_RPC_ACCOUNT` (40 burst, 240/min) across the cluster.
- Missions: `mission.start` records an attempt; checkpoints are observed from validated movement;
  `mission.complete` pays only if every checkpoint was reached in order, the elapsed server time
  is at least the mission's plausible minimum and within its limit, and only once
  (ledger key `mission:<attemptId>`).
- Businesses produce stock from supplies over server time (`rules.ts`), computed when the
  business is read or sold; selling pays the catalogue unit value and reputation XP.
- Progression: XP comes only from server-verified activities (mission completions, business
  sales); level is derived from XP (`rules.ts`).
- No pay-to-win and no gambling: there is no real-money currency, no purchasable advantage, no
  loot boxes, no random rewards for money.

## Security summary

- Authentication on connect (access JWT, 15 min) and re-checked every 60 s: a ban or a revoked
  login disconnects within a minute.
- Origin allow-list for browsers, per-IP connect rate limit, process connection cap.
- Per-connection message token bucket (burst 120, 60/s; 300 dropped messages within 10 s close with 4008),
  8 KiB frame limit (1009), 20 malformed messages close with 1008; malformed messages are
  answered with `Error bad_request` and never crash the process (tested with nine kinds of
  garbage, a text frame, an oversized frame and a flood).
- Chat: 200 characters, control and format characters stripped, 5-message burst then one
  per 2 s.
- No client-sent amounts, prices, damage, health, inventory or ownership anywhere in the protocol.

## Measured capacity

Measured on 2026-12-16 in the development container: 4 vCPU (Intel Xeon @ 2.30 GHz), 16 GB,
Linux 6.18, Node 22.23.5, PostgreSQL 16 and Redis 7 on the same machine, everything over
loopback. Tool: `tests/load/bots.ts`. The server runs as its own process
(`node --import tsx src/server/main.ts`, production settings: 30 Hz tick, 20 Hz snapshots,
interest 250 m / 900 m, autosave every 30 s, `WORLD_COLLISION=map`); the bots run in a second
process on the same 4 cores and speak the real protocol over real WebSockets. About 60 % of the
bots are pedestrians (walk 1.3-1.8 m/s, sometimes jog or run, wait at crossings, draw a pistol
and fire three shots every ~20 s), about 40 % drive their starter car (12-22 m/s, 3 m/s^2,
braking for turns and red lights) along the lanes of the downtown street grid. Every bot reports
at 20 Hz, calls `character.state` every ~30 s and chats every ~45 s. All randomness is seeded.
Each row: 15 s warm-up, then a 60 s window. Raw results: `tests/load/results/*.json`.

How each number was obtained:

- tick: the server's own `/metrics` (`tick.p50Ms/p95Ms/p99Ms/windowMaxMs`: every tick of the
  60 s window, 1800 samples, measured with `performance.now()` around the whole tick);
- CPU: utime + stime of the server process from `/proc/<pid>/stat` over the window (100 % = one
  core; Node runs the game on one thread);
- RSS: `VmRSS` at the end of the window and `VmHWM` (peak since start) from `/proc/<pid>/status`;
- bandwidth per client: bytes read and written on each bot's TCP socket over the window
  (WebSocket frames including their headers; IP/TCP headers not included), averaged over bots;
- snapshot size, players in view (including the bot itself): decoded by the bots;
- moves rejected: the server's counters; every bot is honest, so any rejection is a false positive.

**One session, players spread over downtown** (`--layout downtown`: lanes within +-460 m of the
centre, 9 x 9 blocks; most players are within 900 m of each other, the nearest ones within 250 m):

| players | tick p50 / p95 / p99 / max (ms) | server CPU | RSS end (peak) MB | down per client | up per client | snapshot | players in view | moves rejected |
|---|---|---|---|---|---|---|---|---|
| 8 | 0.20 / 0.36 / 0.57 / 1.9 | 2.3 % | 97 (127) | 973 B/s | 824 B/s | 43 B | 7.9 | 0 of 9,600 |
| 16 | 0.35 / 0.63 / 0.90 / 2.2 | 3.2 % | 97 (127) | 1,357 B/s | 823 B/s | 60 B | 14.8 | 0 of 19,201 |
| 32 | 0.60 / 1.19 / 1.82 / 4.1 | 4.0 % | 107 (142) | 2,698 B/s | 836 B/s | 120 B | 30.6 | 0 of 38,420 |
| 64 | 1.65 / 3.12 / 3.78 / 8.3 | 7.4 % | 139 (139) | 4,843 B/s | 842 B/s | 215 B | 59.8 | 0 of 76,839 |

**One session, everyone in one spot** (`--layout hotspot`: lanes within +-115 m, everybody inside
everybody's 250 m full-rate radius; the worst case for bandwidth):

| players | tick p50 / p95 / p99 / max (ms) | server CPU | RSS end (peak) MB | down per client | up per client | snapshot | players in view | moves rejected |
|---|---|---|---|---|---|---|---|---|
| 8 | 0.20 / 0.38 / 0.62 / 4.0 | 2.3 % | 94 (121) | 1,533 B/s | 804 B/s | 69 B | 8 | 0 of 9,605 |
| 16 | 0.30 / 0.58 / 0.79 / 1.9 | 2.6 % | 97 (129) | 2,897 B/s | 806 B/s | 132 B | 16 | 0 of 19,212 |
| 32 | 0.58 / 1.04 / 1.51 / 3.0 | 3.6 % | 126 (127) | 4,842 B/s | 818 B/s | 219 B | 32 | 0 of 38,398 |
| 64 | 1.59 / 2.86 / 3.56 / 7.7 | 7.3 % | 140 (140) | 9,086 B/s | 817 B/s | 414 B | 64 | 0 of 76,843 |

**Several sessions in one process** (downtown layout, `SESSION_CAPACITY=64`: matchmaking filled
sessions of 64):

| players | sessions | tick p50 / p95 / p99 / max (ms) | server CPU | RSS end MB | down per client | up per client | moves rejected |
|---|---|---|---|---|---|---|---|
| 128 | 2 | 3.30 / 4.59 / 5.59 / 8.2 | 12.4 % | 143 | 4,547 B/s | 837 B/s | 0 of 153,692 |
| 256 | 4 | 4.93 / 7.81 / 9.97 / 14.7 | 22.8 % | 153 | 4,642 B/s | 837 B/s | 0 of 307,378 |

**The deploy bundle** (`node deploy/build-server.mjs`, then `--server bundle`: the artifact the
Docker image runs), 64 players downtown: tick 1.80 / 2.89 / 3.66 / 6.7 ms, 7.5 % CPU, RSS 135 MB
(peak 137), 4,755 B/s down and 842 B/s up per client, 211-byte snapshots, 0 of 76,801 moves
rejected: the same as under tsx within run-to-run variation.

In every run: no late tick, no snapshot skipped for backpressure, no shot rejected, no RPC error,
no bot disconnected, and not one correction of an honest bot (about 826,000 moves in total).
Hello to Joined through matchmaking took p50 21-36 ms and p95 at most 52 ms per bot (bots
joining 8 at a time, loopback). The bot process stayed at or below 23 % of one core, so the load
generator was not the bottleneck.

What this supports, and what it does not:

- **64 players in one session** run with tick p99 under 4 ms (about 11 % of the 33 ms budget at 30 Hz)
  and 7-8 % of one core. The cost per session grows with players x players in view (snapshot
  building), roughly linearly from 8 to 64 here. `SESSION_CAPACITY` up to 64 is measured; values
  up to 128 are accepted by the configuration but **not measured**.
- **256 players in one process** (4 sessions of 64) used 23 % of one core with tick p99 10 ms.
  The process limit on this machine is higher, but it was not measured, so the default
  `MAX_SESSIONS=8` (8 x 32 = 256 players) stays inside what was.
- Bandwidth: 4.6-4.8 KB/s down per player in a spread-out city of 64, 9.1 KB/s when all 64 stand
  in one spot, about 0.8 KB/s up. Interest management halves the downstream between those two
  cases (players 250-900 m away are refreshed at 5 Hz and cost nothing in between). Culling
  beyond 900 m is not exercised by these layouts (players in view were 59.8 of 64), so a session
  spread over the whole island would need less.
- Not measured: real browsers; WAN latency, jitter and packet loss (loopback only); more than
  one server process at once; sessions above 64 players; players spread over the whole island;
  heavy economy traffic (the bots make one purchase each at the start, then read their state
  every 30 s; the ledger alone was measured at 2,057 transactions/s, `docs/BACKEND.md`).

## Tests

```bash
bash tools/dev-services.sh up
npx vitest run --config tests/integration/vitest.config.ts     # 6 files, real servers on 8795-8803
npx tsx tests/load/bots.ts --bots 8,16,32,64 --layout downtown  # about 6 minutes
npx tsx tests/load/client-remotes.ts --bots 0,8,16,31          # browser client cost, about 3 minutes
E2E_PORT=5191 npx playwright test tests/e2e/online.spec.ts --trace off   # two browsers
```

| File | Covers |
|---|---|
| `sessions.test.ts` | auth (bad token 4001, old protocol 4002, no Hello, replaced 4004), four players matchmade into one session, 20 Hz snapshots of each other, interest (near full rate, far reduced, beyond culled but on the map), private code, friends-only, invite-only, solo, leave and switch, chat limits, metrics, Origin and path refusal; refused joins (bad code, friends-only, the same session) keep the player in their session; presence in the menus, in a session, after leaving and after closing |
| `movement.test.ts` | honest running accepted, speed hack held to the envelope, kick after repeated violations, teleport, climb, bounds and mode corrections, unacknowledged moves ignored, vehicle ownership, seat push, replication, class top speed, store; combat damage, death and respawn, ammunition, refused shots, environmental damage |
| `economy.test.ts` | garage and vehicle purchase, insufficient funds, idempotency (replay, five concurrent retries charged once, mismatch, missing key, injected price), deposit/withdraw, items, repair, insurance claim, business production over server time and sale, a mission verified from server-observed checkpoints paid once |
| `resilience.test.ts` | reconnect within the grace (same session, entity and position), resume without a token, grace expiry saves and removes, malformed and oversized messages, flood, connect rate limit, drain on shutdown |
| `cluster.test.ts` | two servers sharing PostgreSQL and Redis: matchmaking on one lands in the other's session through Redirect and a single-use admission ticket, the players see each other, cluster totals in `/metrics`; a reconnect token presented to the wrong server redirects to the holding server, which resumes the character |
| `services.test.ts` | selling a property back (half the price, refused while its garage holds a car), vehicle customisation with catalogue prices and level gates, the session browser (public sessions with player counts, not private ones), appearance changes of own characters only, career stats in `character.state` |
| `src/server/game/movement.test.ts` | validator and interest grid unit tests |

## The browser client

Code: `src/client/net/**` (owner: Online & Infrastructure). `registerServices(boot)` in
`src/client/net/index.ts` is called by `main.ts` in every mode; in online mode (`?mode=online`)
it installs everything below. It speaks exactly the protocol above, the same way as the headless
reference client, and never decides anything the server owns.

```
src/client/net/
  index.ts          registerServices(boot): game services in every mode; online client, replication and UI online
  config.ts         where the server is: ?server=http://host:port, else VITE_GAME_SERVER, else <page host>:8787
  http.ts           HTTP API (auth, characters, friends, session browser) and the token store
  connection.ts     the game socket: Hello, reconnection with backoff, clock sync, RPCs with idempotency keys
  client.ts         OnlineClient: sign-in, the session flow, roster, chat, invites (Preact signals)
  clock.ts          ClockSync (offset, RTT, jitter) and SnapshotTimeline (server tick -> local time); pure
  interp.ts         RemoteHistory: interpolation/extrapolation buffer per remote player; pure
  replication.ts    NetReplication (engine system, Network phase): snapshots in, Move out, corrections
  avatars.ts        fallback remote avatars (capsule figure + name tag)
  fallback.ts       FallbackPlayer and FallbackStage for builds without gameplay/world
  debug.ts          online debug commands;  servicesDebug.ts  service debug commands (every mode)
  services/         tokens.ts, common.ts, local.ts (single-player), online.ts (RPC)
  save/             idb.ts (IndexedDB key-value wrapper), store.ts (save slots with backups)
  ui/               Hub, Chat, Widgets, RealEstate, Saves (Preact) and online.css
```

### Sign-in and the connection

- Accounts: register, log in, or play as a guest (`POST /auth/register|login|guest`). The access
  token (15 min) and the rotating refresh token are kept in `localStorage` (`isla.auth.v1`), so a
  reload or a reconnect does not ask for the password again. The access token is refreshed 60 s
  before it expires; concurrent refreshes are coalesced into one request because a refresh token
  is single-use (reuse revokes the whole family). A stored sign-in connects at boot.
- The socket (`connection.ts`): Hello with a fresh access token and the reconnect token of the
  previous Welcome; Welcome says whether the server still holds the player (`resuming`).
- Reconnection: after any unexpected close the client retries with exponential backoff and
  jitter: attempt n waits min(15 s, 0.5 s x 2^(n-1)) x [0.75, 1.25), at most 20 attempts (about
  4-6 minutes in total, at least 7 of them inside the server's 60 s grace; unit-tested in
  `clock.test.ts`). Close codes that retrying cannot fix stop at once with a sentence for the
  player: 4002 (outdated client), 4003 (banned), 4004 (signed in elsewhere), 4005 (removed by
  the server). Within the grace the server resumes the same character in the same session at the
  same position (`Joined { resumed: true }`); after it, the client asks to join the same session
  again, and tells the player if that session has ended.
- RPCs: `Rpc { id, m, idem?, p }` with a 15 s timeout. Methods that move money or ownership carry
  a fresh 96-bit idempotency key; if the connection drops before the answer, they are sent again
  after reconnecting with the SAME key, so the server applies them at most once and the client
  still learns the outcome. Other pending calls fail with `unavailable`.
- Clock sync: `Ping { t }` -> `Pong { t, s }` every 2 s (four quick ones after connecting). The
  server clock offset comes from the lowest-RTT sample of the last 8 (least queuing); RTT and
  jitter (mean deviation of RTT) are moving averages. Loss is estimated from gaps in the
  snapshot sequence numbers (moving average).

### Sessions

`OnlineClient` (`client.ts`) runs the session flow on top of the socket: quick-join a public
session (`Join { mode: 'matchmake' }`), create a public, private, friends-only or invite-only
session (capacity 4, 8, 16 or 32 in the UI), join by code, accept an invite, join a friend, join
a session from the browser (`GET /sessions`), leave. A `Redirect` to another server process is
followed with its admission ticket. The roster, chat (last 100 lines) and invites are signals
the UI renders. A refused join (wrong code, full, not a friend) leaves the player where they
were: the server checks the target before giving up the current seat.

### Replication

`NetReplication` (`replication.ts`) is one engine system in the Network phase:

- Inbound: every binary Snapshot is decoded with the shared `SnapshotDecoder` (quantised deltas
  against the last acknowledged frame). `SnapshotTimeline` maps server ticks to local time; it
  follows the earliest arrivals quickly and later ones slowly, so network jitter becomes buffer
  instead of stutter. Remote players are drawn at render time = now - lateness - 100 ms, i.e.
  about 100 ms behind the newest snapshot, by interpolating between the two samples around that
  time in each player's `RemoteHistory` (a preallocated ring of 32 samples: position and velocity
  linear, heading along the shortest arc, vehicle rotation by normalised quaternion lerp). When
  packets are late or lost the state is extrapolated along the last velocity for at most 250 ms,
  then held. Far players (refreshed at 5 Hz by interest management) repeat their previous state in
  between; such repeats are skipped, so interpolation runs between real updates. A remote absent
  from snapshots for 3 s is removed.
- Outbound: the local player is published as `Move` at the server's snapshot rate (20 Hz) while
  moving and at 5 Hz while standing still, with the newest snapshot ack and correction ack. The
  source is `LocalPlayerToken` when gameplay provides it; otherwise the fallback player below.
- Corrections (rejected move, respawn, server seat change, exit) are applied through
  `LocalPlayerApi.teleport` and acknowledged, as the server requires before it accepts further
  moves. The local player's own entity in each snapshot is server truth for health and armor
  (`LocalPlayerApi.setHealth`).
- Remote avatars come from `RemoteAvatarFactoryToken` when gameplay provides it; otherwise
  `CapsuleAvatarFactory` (`avatars.ts`): a capsule figure in the character's outfit colours with
  a visor, a ground ring and a name tag that keeps about 2 % of the view height up to 90 m and
  fades out by 160 m; feet are placed on the ground through `WorldQueryToken` when the world
  provides it. One shared geometry set per factory, one material and one tag texture per avatar,
  no per-frame allocation.
- Map blips for every session player (near ones from interpolated positions, far ones from the
  server's `Blips` message), and HUD notifications (HudToken) for combat, mission and session
  events.
- Fallbacks for a build without gameplay or world (`fallback.ts`): `FallbackPlayer` is the
  "camera position" publisher made walkable (WASD relative to the camera, 4.2 m/s, Shift 7 m/s,
  inside the 9 m/s on-foot limit, chase camera with mouse look); `FallbackStage` lays a lit
  proving ground with a metre grid under the player when the scene has no lights and the world
  gives no ground. Neither runs when gameplay provides `LocalPlayerToken`. Seated by the server
  in the driver's seat (a 'seat' correction after `garage.retrieve` + `vehicle.enter`), the
  fallback player drives a simple car (W/S throttle, brake and reverse, A/D steer) kept at 80 % of
  the class's top speed and 60 % of its acceleration, so the server accepts every move; an
  'exit' correction puts it back on foot. Remote drivers are drawn as a placeholder car in their
  outfit colour (body, cabin, wheels, lamps) turned by the interpolated vehicle rotation;
  passengers are hidden inside, so a shared car is drawn once.

### Game services (every mode)

Contracts in `src/shared/services/api.ts`: `EconomyService` (balances, history, purchase,
deposit/withdraw, payout), `InventoryService`, `GarageService` (owned vehicles, store/retrieve,
customise, repair, insurance and claims), `PropertyService` (offers, buy/sell, spawn points,
garage capacity), `BusinessService` (status, supplies, upgrades, sell stock),
`ProgressionService` (RP/level, unlocks, stats), `ProfileService` (characters, appearance) and
`SaveService`. Tokens in `src/client/net/services/tokens.ts` (`EconomyServiceToken`...,
`GameServicesToken` for all of them); `WalletToken` (the HUD's cash and bank) is provided from
the economy service in every mode. Errors are `ServiceError` with the server's error codes in
both backends, so UI code handles `insufficient_funds` the same way offline and online.

- Online (`services/online.ts`): every change is an RPC; the server prices it from its own
  catalogue and checks level, limits, slots and funds in one transaction. The client caches what
  the server answered (`character.state`, patched with each result) and can grant nothing.
- Story and free roam (`services/local.ts`): `LocalEconomy` (`src/shared/services/localEconomy.ts`)
  applies the same rules to a save document, all or nothing. Saves are JSON documents in
  IndexedDB (`save/idb.ts`, with an in-memory fallback when IndexedDB is unavailable) in slots
  `autosave` and `slot1`-`slot3`; each write keeps the previous document as `slot:<id>:bak`, so
  a torn write or a corrupt document falls back to the last good one. The format is versioned
  (`src/shared/services/save.ts`, currently v2, with a migration from v1); a save from a newer
  version is refused, never truncated. Autosave: 1.5 s after any change, every
  `autosaveIntervalS` (settings) and when the tab is hidden.

### Online UI

Registered through `UiToken` from `src/client/net/ui/index.tsx` (nothing in `src/client/ui` is
edited), in the principal's design language (`.screen`, `.menu`, amber accent, Barlow Condensed,
`useMenuNav` for keyboard and gamepad, `uiSound`); extra styles in `online.css`.

| Screen / widget | What it does |
|---|---|
| `online` (hub; pause-menu entry "Online", online mode only; opens at boot unless `?nohub`) | sign in, create account, play as guest; create a character (name, outfit colours); Play: quick join, session browser with player counts, create session (type, capacity), join by code; Friends: add by username, accept or decline, join a friend who is in a session; Invites: inbox with a badge, join |
| `chat` (T; HUD stays visible, game not paused, pointer kept) | send chat; the chat feed widget shows the last 6 lines for 12 s |
| player list widget (hold Tab) | session type, players / capacity, names, you marked |
| connection widget | link grade from RTT + 2 x jitter + 2000 x loss (good, fair, poor), RTT in ms |
| reconnecting overlay | reason, next attempt countdown, attempt n of 20; after the last one: Reconnect or Online Menu |
| `properties` (Real Estate; every mode) | listings with status (owned, available, short of money, level locked, limit), purchase dialog with confirmation; online the result (new balances) comes from the server |
| `saves` (Save & Load; story and free roam) | autosave and three slots with character, reputation, money, play time and age; save, load, delete with confirmations |

### Debug commands

Through `window.__ISLA__.call(name, ...args)` (online mode unless noted):

| Command | Result |
|---|---|
| `netState()` | connection state and reason, server, account, character, session (id, type, code, capacity, you), roster, remote players with interpolated positions, `remoteCount`, the local player, RTT, jitter, clock offset, render delay, loss, counters (bytes, kbit/s, snapshots, corrections, reconnects), wallet, invites, last chat lines |
| `onlineLogin(u, p)`, `onlineRegister(u, p)`, `onlineGuest()`, `netCharacter(name)` | sign in / create the character |
| `quickJoin()`, `netCreate(type, capacity?)`, `netJoinCode(code)`, `netJoinSession(id)`, `netLeave()` | session flow |
| `netFriend(username)`, `netFriends()`, `netInvite(username)`, `netInvites()`, `netJoinFriend(username)` | friends and invites |
| `netChat(text)`, `netWalk(dx, dz, speed?)`, `netFace(offset?)`, `netDrop()` | chat; scripted walk of the fallback player; face the nearest remote; drop the socket (simulated network loss) |
| `netVehicle()`, `netDrive(dx, dz, speed?)`, `netExitVehicle()` | take the first garage vehicle out and get in (`{netId, model, driving}`); scripted drive to a point ahead (stops there); get out |
| `netBuyProperty(id, pay?)` | server-validated purchase: `{price, balances}` or `{error, message}` |
| `svcState()`, `svcPurchase(kind, id, n?)`, `svcDeposit(n)`, `svcWithdraw(n)` | every mode: the installed services |
| `saveSlots()`, `saveNow(slot?)`, `saveLoad(slot)` | story and free roam: save slots |

### Client measurements

Measured on 2026-12-16 in the development container (4 cores, no GPU: Chromium renders WebGL2
through SwiftShader, so frame rates are meaningless and not reported). Tool:
`tests/load/client-remotes.ts`: a throwaway game server (`src/server/testing/e2eServer.ts` on
8792), N headless bots (`gameClient.ts`) walking circles of 6-30 m radius at 1.5-6 m/s around the
spawn plaza and reporting at 20 Hz, and one real browser client (Chromium, `?quality=low`)
standing among them in the same public session. Each row: 8 s warm-up, then a 20 s window sampled
every 500 ms. CPU times come from the game's own profiler (`stats()`: per-system exponential
moving average of `performance.now()` around each system, per frame); draw calls and triangles
from the renderer's counters; bytes from the client's socket counters (WebSocket payloads).
Raw results: `tests/load/results/client-remotes.json`.

| remote players | net-replication ms/frame (avg / max sample) | frame CPU ms | render CPU ms | draw calls | triangles | download | upload | snapshots/s | RTT | corrections |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 | 0.087 / 0.278 | 0.86 | 0.32 | 4 | 742 | 2.3 kbit/s | 1.0 kbit/s | 20 | 36 ms | 0 |
| 8 | 0.115 / 0.261 | 0.91 | 0.41 | 12 | 3,654 | 12.5 kbit/s | 1.0 kbit/s | 20 | 37 ms | 0 |
| 16 | 0.167 / 0.638 | 1.29 | 0.52 | 16 | 5,110 | 24.0 kbit/s | 1.0 kbit/s | 20 | 37 ms | 0 |
| 31 | 0.185 / 0.334 | 1.12 | 0.45 | 27 | 9,114 | 43.5 kbit/s | 1.0 kbit/s | 20 | 40 ms | 0 |

- Receiving, decoding, interpolating and applying 31 remote players (a full 32-player session)
  costs the client about 0.19 ms of CPU per frame; draw calls grow by under one per remote (only
  avatars inside the view are drawn: the capsule and the tag), about 270 triangles each.
- Download grows linearly, about 1.3 kbit/s (170 B/s) per remote player in full-rate range;
  the standing client uploads 1 kbit/s (5 Hz idle moves). Every snapshot arrived (20/s), no
  correction of the honest client.
- RTT 36-40 ms is this machine with the browser, the server, 31 bots and Vite sharing 4 cores,
  not a network figure. Not measured: WAN latency, jitter or loss; a GPU; the gameplay
  avatars of `RemoteAvatarFactoryToken` (not in this build).

### Client tests

| File | Covers |
|---|---|
| `src/client/net/clock.test.ts` | clock offset from the lowest-RTT sample, RTT and jitter, the snapshot timeline's delay, jitter absorption (steps at 60 fps stay within 0.8-1.25 frames), resync after a jump, backoff schedule, link grades |
| `src/client/net/interp.test.ts` | interpolation, heading wrap, extrapolation capped at 250 ms, late and duplicate samples, the ring, real snapshots encoded and decoded, repeated far-player states skipped |
| `src/client/net/services/local.test.ts` | single-player defaults, purchases validated and autosaved, continuing after reopen, slots (save, load, create, delete refusing the current one), a corrupt slot falling back to its backup |
| `src/shared/services/*.test.ts` | catalogues, rules, the single-player economy engine, save format and migrations |
| `tests/e2e/online.spec.ts` | two browsers, two accounts (one signs up through the hub UI): both in one public session (joined from the session browser), each sees the other walk (positions change and converge), Tab list, chat both ways, a property bought through the Real Estate dialog updates the wallet from the server (checked against the database), a second purchase refused for insufficient funds with nothing changed, a dropped connection shows the reconnecting overlay and resumes the same session and character, A takes the starter car out and drives 30 m while B watches it move (no correction of the driven moves), then gets out; then friends (request, accept), an invite-only session joined from the invites inbox, a private session joined by code (a wrong code shows an error and keeps the session), joining a friend's friends-only session, leave |
| `tests/e2e/online-services.spec.ts` | free roam: single-player services through the HUD wallet, a purchase, a refused purchase, Real Estate statuses, saving to slot 2 from the pause menu and continuing it after a reload |

## Known limitations

- No server-side physics: inside the movement envelope the client is trusted (see above); with
  the default collision provider walls are not known to the server.
- Measured on one machine over loopback only: no WAN latency, jitter or packet loss, one server
  process under load (the cross-server redirect path is covered by `cluster.test.ts` with two
  servers, but no load test ran two processes). Server capacity was measured with headless bots;
  real browsers were measured as clients (one browser among 31 bots, "Client measurements") and
  in the two-browser e2e tests, not as a crowd of browsers.
- This build has no gameplay player, world queries or gameplay avatars (`LocalPlayerToken`,
  `WorldQueryToken`, `RemoteAvatarFactoryToken` are not provided in this worktree), so online
  play, the e2e tests and the client measurements run with the fallback player, the proving
  ground and the capsule avatars. The code paths that use the gameplay tokens exist (publishing
  `LocalPlayerApi.snapshot()`, `teleport` for corrections, `setHealth`, ground placement) but
  have not run against the real controller.
- Vehicles on the client: the fallback player can take its own car out of the garage, drive it
  and get out (`garage.retrieve`, `vehicle.enter`, `vehicle.exit`; tested end to end), and remote
  drivers are drawn as a plain placeholder car. With gameplay's player, the client publishes the
  vehicle state whenever `LocalPlayerApi` reports driving a server vehicle, but there is no
  contract yet for gameplay to ask for a server vehicle or to be seated by a 'seat' correction:
  a car taken from the street is not a server vehicle, so driving it online would be corrected.
  Parked and empty server vehicles (snapshot vehicle entities without a driver) are not drawn.
- Chat (T) and the player list (Tab) listen to raw key codes, not to input actions, so they are
  not rebindable and have no gamepad binding.
- Client frame rate was not measured (no GPU here; SwiftShader); only CPU time per system,
  draw calls, triangles, memory and bandwidth.
- An admission ticket presented by the wrong account is refused and also used up (the intended
  player then matchmakes again); tickets are 24 random bytes handed only to their player.
- Chat strips Unicode format characters, which breaks some emoji sequences (joiners).
