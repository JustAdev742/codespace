# Isla Santos networking: the authoritative game server

Owner: Online & Infrastructure (Agent 2). Code: `src/server/game/**` (sessions, replication,
validation), `src/server/services/rpc.ts` (RPC router), `src/shared/net/**` (wire protocol shared
with the client), `src/shared/services/**` (catalogues and limits the server enforces). The
server process, database, ledger, authentication and Redis services underneath are described in
`docs/BACKEND.md`.

Everything below runs in the server process and is exercised by the integration tests
(`tests/integration`, real server, real PostgreSQL and Redis, several WebSocket clients) and the
load test (`tests/load/bots.ts`). The browser client does not speak this protocol yet (see
"Client integration"); the reference client is `src/server/testing/gameClient.ts`.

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
`shop.buyVehicle|buyProperty|buyWeapon|buyAmmo|buyItem`, `item.use`,
`garage.list|retrieve|store|repair|insure|claim`, `vehicle.enter|exit`,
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
npx vitest run --config tests/integration/vitest.config.ts     # 5 files, real servers on 8795-8802
npx tsx tests/load/bots.ts --bots 8,16,32,64 --layout downtown  # about 6 minutes
```

| File | Covers |
|---|---|
| `sessions.test.ts` | auth (bad token 4001, old protocol 4002, no Hello, replaced 4004), four players matchmade into one session, 20 Hz snapshots of each other, interest (near full rate, far reduced, beyond culled but on the map), private code, friends-only, invite-only, solo, leave and switch, chat limits, metrics, Origin and path refusal |
| `movement.test.ts` | honest running accepted, speed hack held to the envelope, kick after repeated violations, teleport, climb, bounds and mode corrections, unacknowledged moves ignored, vehicle ownership, seat push, replication, class top speed, store; combat damage, death and respawn, ammunition, refused shots, environmental damage |
| `economy.test.ts` | garage and vehicle purchase, insufficient funds, idempotency (replay, five concurrent retries charged once, mismatch, missing key, injected price), deposit/withdraw, items, repair, insurance claim, business production over server time and sale, a mission verified from server-observed checkpoints paid once |
| `resilience.test.ts` | reconnect within the grace (same session, entity and position), resume without a token, grace expiry saves and removes, malformed and oversized messages, flood, connect rate limit, drain on shutdown |
| `cluster.test.ts` | two servers sharing PostgreSQL and Redis: matchmaking on one lands in the other's session through Redirect and a single-use admission ticket, the players see each other, cluster totals in `/metrics`; a reconnect token presented to the wrong server redirects to the holding server, which resumes the character |
| `src/server/game/movement.test.ts` | validator and interest grid unit tests |

## Client integration (not done yet)

The browser client does not speak this protocol yet: `src/client/net/index.ts`
(`registerServices`) is still a stub. The client side has to follow the flow of
`src/server/testing/gameClient.ts`: Hello with the access token, Join, Move at 20 Hz with the
newest snapshot seq and correction id, adopt every Correction including `seat`, `exit` and
`respawn`, decode snapshots with `SnapshotDecoder`, call RPCs with idempotency keys. The
character controller and the vehicle physics must stay inside `MOVEMENT_LIMITS` and
`VEHICLE_CLASSES` (`src/shared/services`), or honest players get corrected. If the client walks on
the procedural terrain, run the server with `WORLD_COLLISION=terrain` and the client's
`WORLD_SEED`.

## Known limitations

- No server-side physics: inside the movement envelope the client is trusted (see above); with
  the default collision provider walls are not known to the server.
- Measured on one machine over loopback only: no WAN latency, jitter or packet loss, no real
  browsers, one server process under load (the cross-server redirect path is covered by
  `cluster.test.ts` with two servers, but no load test ran two processes).
- An admission ticket presented by the wrong account is refused and also used up (the intended
  player then matchmakes again); tickets are 24 random bytes handed only to their player.
- Chat strips Unicode format characters, which breaks some emoji sequences (joiners).
