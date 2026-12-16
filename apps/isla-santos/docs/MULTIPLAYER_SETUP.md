# Running Isla Santos multiplayer locally

Owner: Online & Infrastructure (Agent 2). How to run the authoritative game server with its
databases on one machine and connect two or more browser clients to it. How it works is in
`docs/NETWORK.md` (protocol, sessions, the browser client) and `docs/BACKEND.md` (server
process, database, auth, deployment).

All commands run in `apps/isla-santos`.

## 1. Databases: PostgreSQL 16 and Redis 7

```bash
npm ci
bash tools/dev-services.sh up        # = npm run services:up
bash tools/dev-services.sh status    # what is running and reachable
bash tools/dev-services.sh down      # stop both
```

`up` is idempotent. On its first run it creates `.env` from `.env.example` with a generated
`DB_PASSWORD` and `TOKEN_SECRET` (mode 600, gitignored), the `isla_santos` role, the dev
database `isla_santos` and the test database `isla_santos_test`. Redis keeps no data on disk:
it only holds presence, the session registry, invites, reconnect tokens and rate limits.

After a container or machine restart neither service is running: run `up` again.

## 2. The game server

Pick one:

| | Command | Database | Port |
|---|---|---|---|
| Development server | `npm run server` (`npm run dev:server` restarts on file changes) | `isla_santos`, migrated on start; accounts and progress persist | 8787 (`SERVER_PORT`) |
| Throwaway server | `npx tsx src/server/testing/e2eServer.ts` | a fresh schema in `isla_santos_test`, dropped on exit; Redis database 15 under a random prefix | 8791 (`SERVER_PORT=...` to change) |

```bash
npm run server
curl -s localhost:8787/health          # {"status":"ok",...}
```

The throwaway server is what the browser tests use. It also lifts the per-IP sign-up and connect
rate limits and accepts any page origin, so it is the easy way to try many clients from one
machine; everything it stored disappears when it stops (Ctrl+C). `STARTING_CASH` and
`STARTING_BANK` set the money of new characters on both servers (defaults 2,500 and 12,500).

Optional demo accounts on the development database:

```bash
npx tsx src/server/db/cli.ts seed-demo 3     # prints the usernames and their password
```

## 3. The browser client

```bash
npm run dev                                  # Vite on http://localhost:5173
```

Open `http://localhost:5173/?mode=online`. The client finds the server in this order:

1. `?server=http://host:port` in the page URL (for example `&server=http://localhost:8791` for
   the throwaway server);
2. `VITE_GAME_SERVER` at build time (`.env.example`, last section);
3. the page's own host on port 8787.

In online mode the Online hub opens at boot: create an account, sign in, or play as a guest,
then create a character. A sign-in is remembered by the browser (`localStorage`), so a reload
reconnects without the password. From the hub: **Quick Join** (matchmaking into a public
session), the **session browser** (public sessions with player counts), **Create Session**
(public, friends only, invite only or private, 4-32 players), **Join by Code**, **Friends** and
**Invites**. The hub is also in the pause menu (Esc, "Online").

In a session: WASD to walk (Shift to run) when the build has no gameplay player, mouse to look
(click to lock the pointer), **T** to chat, hold **Tab** for the player list. The connection
indicator shows the link quality and round-trip time; if the connection drops, the client
reconnects on its own and the server holds the character for 60 s.

Until gameplay's vehicles are wired to the server, a car is taken out from the browser console:
`__ISLA__.call('netVehicle')` brings your starter car out of the garage and seats you in it
(W/S throttle and brake, A/D steer), `__ISLA__.call('netExitVehicle')` gets you out. Other players
see the car move.

URL parameters: `mode=online` (online mode), `server=<http url>` (game server), `nohub` (do not
open the hub at boot), `quality=low|medium|high|ultra` (render quality; `low` is kind to machines
without a GPU).

## 4. Two or more players

Each player needs their own account and their own browser storage. A second ordinary tab of the
same browser shares the first one's sign-in: it would take over the same account, and the
server closes the older connection ("Signed in from another window or device"). On one machine:

- one normal window and one private (incognito) window, or
- two browser profiles, or two different browsers, or
- `http://localhost:5173/?mode=online` and `http://127.0.0.1:5173/?mode=online&server=http://127.0.0.1:8787`
  (different origins have separate storage; add `http://127.0.0.1:5173` to `CORS_ORIGINS` in
  `.env` and restart the server, or use the throwaway server, which accepts any origin).

Then sign in with different accounts (or as two guests) and Quick Join in both: matchmaking puts
both into the fullest public session with room. To play together in a closed session, one
creates a private session and reads its code out (the hub and the Tab list show it), the other
joins by code; or add each other as friends (Friends, add by username, accept) and use an
invite-only or friends-only session with invites.

### Other machines on the network

The server listens on all interfaces (`SERVER_HOST=0.0.0.0`) and Vite serves the LAN too
(`host: true`). On the other machine open `http://<your-ip>:5173/?mode=online`; the client then
uses `<your-ip>:8787` by itself. Add that page origin, for example
`http://192.168.1.20:5173`, to `CORS_ORIGINS` in `.env` and restart the server, or browsers on
other machines are refused (HTTP 403 on sign-in and on the WebSocket). Open ports 5173 and 8787
in the firewall if there is one.

### Several server processes

Processes that share PostgreSQL and Redis form one cluster: matchmaking on any of them can place
a player in a session hosted by another (the client follows the `Redirect`). Give each process
its own `SERVER_PORT`, a unique `SERVER_ID` and a `SERVER_PUBLIC_URL` that clients can reach:

```bash
SERVER_PORT=8787 SERVER_ID=a SERVER_PUBLIC_URL=ws://localhost:8787/ws npm run server
SERVER_PORT=8788 SERVER_ID=b SERVER_PUBLIC_URL=ws://localhost:8788/ws npm run server
```

## 5. Configuration

Every server variable, with its default, is documented in `.env.example` and validated at
startup (`src/server/config.ts`; an invalid value stops the server with a list of what is
wrong). Real environment variables win over `.env`. The ones that matter for local multiplayer:

| Variable | Default | Use |
|---|---|---|
| `SERVER_HOST`, `SERVER_PORT` | 0.0.0.0, 8787 | where the HTTP API and the WebSocket (`/ws`) listen |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:5191,http://localhost:4173` (`.env.example`) | page origins allowed to sign in and connect; `*` for any |
| `SESSION_CAPACITY`, `MAX_SESSIONS` | 32, 8 | players per session (up to 64 measured), sessions per process |
| `GUEST_ACCOUNTS` | true | allow "Play as Guest" |
| `RL_AUTH_IP`, `RL_GUEST_IP`, `RL_CONNECT_IP` | 20/30, 5/3, 30/60 | per-IP limits as `<burst>/<per minute>`: many guests from one address hit `RL_GUEST_IP` first |
| `RECONNECT_GRACE_S` | 60 | how long a dropped player is held for a reconnect |
| `STARTING_CASH`, `STARTING_BANK` | 2500, 12500 | money of new characters |
| `TICK_HZ`, `SNAPSHOT_HZ` | 30, 20 | simulation and snapshot rates |
| `WORLD_COLLISION`, `WORLD_SEED` | map, 1337 | static collision the server validates movement against |
| `VITE_GAME_SERVER` | unset | (client, build time) the server the browser connects to |

## 6. Ports

| Port | What |
|---|---|
| 5432 | PostgreSQL (`DB_PORT`) |
| 6379 | Redis (`REDIS_URL`) |
| 8787 | game server: HTTP API, `/health`, `/metrics`, WebSocket `/ws` |
| 5173 | Vite dev server (the game) |
| 4173 | `vite preview` of a production build |
| 5191 | Vite started by the agents' Playwright runs (`E2E_PORT=5191`) |
| 8791 | throwaway server of the online e2e tests (`E2E_SERVER_PORT`) and of `tests/load/bots.ts` |
| 8792 | throwaway server of `tests/load/client-remotes.ts` |
| 8791-8803 | servers started by unit and integration tests |

## 7. Tests and measurements

```bash
bash tools/dev-services.sh up
npm test                                                        # unit tests (server ones use isla_santos_test)
npx vitest run --config tests/integration/vitest.config.ts      # real servers + WebSocket clients
E2E_PORT=5191 npx playwright test tests/e2e/online.spec.ts --trace off          # two browsers, one server
E2E_PORT=5191 npx playwright test tests/e2e/online-services.spec.ts --trace off # single-player services
npx tsx tests/load/bots.ts --bots 8,16,32,64 --layout downtown  # server capacity (docs/NETWORK.md)
npx tsx tests/load/client-remotes.ts --bots 0,8,16,31           # browser client cost with N remote players
```

The online e2e spec starts the databases, a throwaway server on 8791 and Vite itself (it fails
at once if something already answers on 8791). Tests never touch the development database.

## 8. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "Cannot reach the game server" in the hub | the server is not running, or the client looks at the wrong host: check `curl localhost:8787/health` and the `?server=` parameter |
| `/health` says `down` or the server exits at start | PostgreSQL is not running: `bash tools/dev-services.sh up` |
| `/health` says `degraded` | Redis is not running: the server keeps working on one process (no cross-process matchmaking); run `up` |
| sign-in fails with 403 or the socket closes at once from another machine | the page origin is not in `CORS_ORIGINS` |
| "Signed in from another window or device" | the same account connected elsewhere, usually a second tab of the same browser: use a private window or another profile |
| "Too many attempts in a short time" when creating many guests | `RL_GUEST_IP` (5 at once, 3 per minute per address): sign up accounts instead, raise the limit in `.env`, or use the throwaway server |
| "This version of the game is out of date" | client and server speak different protocol versions: reload the page after updating both |
| port 8787 or 8791 already in use | another server is running: stop it, or set `SERVER_PORT` (and `?server=`) |
