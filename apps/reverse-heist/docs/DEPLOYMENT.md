# Running and deploying REVERSE-HEIST

The production build is one Node.js process that serves the game and runs the multiplayer
server on the same port. Rooms live in memory. Players' progress is stored in their own browser;
optional accounts add a cloud copy of it and leaderboards (see [Accounts](#accounts-cloud-saves-and-leaderboards)),
kept in JSON files by default or in Postgres when `DATABASE_URL` is set.

## Local development

```bash
npm install
npm run dev
```

- Game with hot reload: http://localhost:5173 (Vite)
- Match server: :8787, reached by the game through Vite's proxy (`/ws`, `/api`)

`npm run dev:client` and `npm run dev:server` run the two halves separately. Single-player and crew
practice need only the client.

To try multiplayer with several devices on your network, open `http://<your-computer's-ip>:5173`
on each (Vite listens on all interfaces). Or use several browser profiles or private windows on one
computer: tabs of the same browser profile share one saved identity, so a second tab takes over
the first one's seat (the first tab then offers to take it back).

### Testing tools

```bash
npm test                                                  # simulation, AI, server, protocol (vitest)
npm run e2e                                               # real browser against the production build
SIM_LATENCY_MS=150 npm run e2e -- --no-build multiplayer  # the online match under 300 ms round trip
npm run mp:bots -- --rooms 10 --crew 3 --drop             # headless players, whole matches, reconnection
npm run mp:bots -- --seconds 60                           # measure bandwidth for a minute
```

`npm run e2e` starts its own server on port 8795 with `HEIST_SIM_SPEED=8` so online matches finish
quickly, and needs Playwright (`npm install --no-save playwright && npx playwright install chromium`).
`mp:bots` talks to a server you have already started (default `ws://localhost:8787/ws`, change with
`--url`); start one with `HEIST_SIM_SPEED=10 npm run dev:server` to play matches out faster.

## Production build

```bash
npm ci
npm run build      # dist/client (static game) + dist/server/main.js (bundled server)
npm start          # node dist/server/main.js
```

`dist/server/main.js` is a single bundled file that includes its only runtime dependency, so a
deployment needs Node.js 20+ and the `dist/` folder, nothing else.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` (or `HEIST_SERVER_PORT`) | `8787` | Listen port |
| `HEIST_STATIC` | `dist/client` | Built client to serve. Point at nothing useful if the client is hosted elsewhere. |
| `HEIST_DATA` | `data` | Directory for `matches.jsonl`, the log of finished online matches, and (without `DATABASE_URL`) `accounts/`, the account files |
| `ALLOWED_ORIGINS` | any | Comma-separated origins allowed to open game sockets and call the account API (CORS), e.g. `https://heist.example.com` |
| `DATABASE_URL` | unset | Postgres connection string. When set, accounts, cloud saves and leaderboards live there instead of in `HEIST_DATA` |
| `DATABASE_SSL` | automatic | `disable`, `require` (TLS, certificate not checked) or `verify` (TLS, certificate checked). Automatic: TLS unless the host is `localhost`, an IP address or has no dot (Render's internal URLs) |
| `TRUST_PROXY` | `0` (`1` on Render) | How many reverse proxies sit in front of the server. Above 0, the client address used for rate limits is the `X-Forwarded-For` entry that many places from the end; at 0 the header is ignored |
| `HEIST_MAX_ROOMS` | `150` | Concurrent rooms before new ones are refused ("server is full") |
| `SIM_LATENCY_MS` | `0` | Testing only: delay every outgoing message |
| `HEIST_SIM_SPEED` | `1` | Testing only: run matches faster than real time (max 50) |

Build-time, for a client hosted separately from the server:

| Variable | Meaning |
|---|---|
| `VITE_HEIST_SERVER` | Base URL of the match server, e.g. `https://heist-api.example.com`. The client connects to `wss://…/ws`. |

### Endpoints

| Path | What |
|---|---|
| `/` and everything else | The game (single-page app; unknown paths fall back to `index.html`) |
| `/ws` | WebSocket for multiplayer |
| `/api/health` | `{"ok":true,"protocol":1,"rooms":…,"players":…,"uptime":…}` for load balancers and uptime checks |
| `/api/room/<CODE>` | Whether a room exists and its phase |
| `/api/account/…`, `/api/leaderboard/…` | Accounts, cloud saves and leaderboards, described below |

Static responses carry `X-Content-Type-Options`, `Referrer-Policy` and a Content Security Policy;
hashed assets are cached for a year, `index.html` is revalidated.

## Accounts, cloud saves and leaderboards

Accounts are optional: the game always plays from the browser's own save. Signing in adds a cloud copy
of that save (synced after each change and when the game opens), so progress follows the player to
another device, and puts their best scores on the leaderboards (one per campaign night, deepest Endless
night, career XP). An account is a username (3 to 20 letters, digits, `_` and `-`, unique ignoring case) and a
password (8 to 200 characters). There is no email or other personal data, so there is **no password
reset**; the sign-up form says so.

### Storage

| | When | Where |
|---|---|---|
| JSON files | `DATABASE_URL` not set (local development, tests, a host with a persistent disk) | `$HEIST_DATA/accounts/index.json` (users, sessions, leaderboard rows) and `saves/<id>.json`, one per account. Every write goes to a temporary file that is renamed over the target. |
| Postgres | `DATABASE_URL` set | Tables `heist_users`, `heist_saves`, `heist_sessions` and `heist_scores`, created on start if missing. All queries are parameterised. Connections use TLS unless the host is local or internal (see `DATABASE_SSL`). |

**On Render's free plan the disk is wiped on every deploy and restart, so file storage loses every
account.** Create a Render Postgres database and set `DATABASE_URL` on the web service to its
**Internal Database URL** (no TLS needed inside Render's network; the External URL also works and is
detected automatically). Render's free Postgres instances expire after a set period, so back it up or use a paid one for anything
players should keep. If the database cannot be reached the game, rooms and multiplayer carry on: the
account endpoints answer `503`, the game keeps playing from the player's own save and retries later, and
the server retries the database every 15 seconds.

The Postgres driver is bundled into `dist/server/main.js` like `ws`, so the runtime image still needs no
`node_modules`. `npm run build` marks the driver's optional native add-on (`pg-native`) as external.

To check the store contract against a real database: `TEST_DATABASE_URL=postgres://… npm test -- accounts`
(it drops and recreates the `heist_*` tables, so use a scratch database).

### Security properties

- Passwords: scrypt (N 2^15, r 8, p 2, about 170 ms) with a random 16-byte salt per user; the parameters are stored with
  each hash, so the cost can be raised later. Constant-time comparison. A login for an unknown name does the same
  work and gets the same answer as a wrong password.
- Sessions: a random 32-byte token sent as `Authorization: Bearer`, stored only as its SHA-256, valid for 30 days,
  at most 8 per account. The token lives in the browser's `localStorage` (not a cookie), so there is no ambient
  credential for other sites to ride on. Signing out deletes it on the server.
- Limits, all in memory and so per instance: 240 requests a minute per client address; 10 new accounts an hour per
  address (400 an hour overall); 5 failed sign-ins for one name from one address, 12 for one name from anywhere, or 40
  from one address lock that name or address out for 15 minutes (`429` with `Retry-After`); 30 cloud saves a minute and
  30 score submissions per 10 minutes per account. A lockout counts names that do not exist too, so it reveals nothing.
  A determined attacker with many addresses can still lock a known name out for 15 minutes at a time; the lockout is the
  price of making guessing impractical.
- Bodies must be `application/json`, are cut off at 2 KB (sign-in), 8 KB (scores) and 260 KB (saves; the save itself is
  limited to 256 KB), time out after 10 s and are parsed inside `try`/`catch`. Saves must be a JSON object with a numeric
  `version`, nested at most 14 levels, and may not contain `__proto__`, `constructor` or `prototype` keys. The server
  never reads the game data inside a save.
- Cloud saves are versioned. A write states the version it was based on; if the account's save has moved on the server
  answers `409` with the current save, and the client offers *merge*, *use account save* or *keep this device*.
- Leaderboard scores come from each player's own browser, so they cannot be verified. They are clamped (campaign score
  0 to 100, Endless night 0 to 200, XP 0 to 1,000,000), one row per account per board, and only ever raised.
  Treat the boards as friendly competition.
- CORS: only the origins in `ALLOWED_ORIGINS` (and the server's own origin) may call the API; a request from any other
  origin is refused, preflights included. With the variable unset any origin is allowed, as for sockets. Set it to
  `https://reverse-heist.onrender.com,https://joviangame.me,https://justadev742.github.io` for the public deployment.
- Nothing secret is logged: passwords, tokens and request bodies never reach the log, and neither do addresses.
  The log has account ids on create and delete, and store errors.

### Behind a proxy

Rate limits need the real client address. Behind a reverse proxy (Render, nginx, Caddy) set `TRUST_PROXY` to the number
of proxies in front of the server; it is `1` by default when `RENDER` is set. The server logs, once, how many addresses
the first `X-Forwarded-For` header carried (never the addresses) so you can check the setting. Too low a value makes
every player share one rate-limit bucket (sign-ups from one place then run out quickly); too high a value lets a client
choose its own address. With the setting at 0 the header is ignored.

### Endpoints

| Method and path | Auth | What |
|---|---|---|
| `POST /api/account/register` | | `{username, password}` → `{token, expiresAt, user}` |
| `POST /api/account/login` | | same; `401` "Wrong username or password." for either mistake |
| `POST /api/account/logout` | token | ends this session |
| `GET /api/account/me` | token | the account and its cloud save's `{version, updatedAt}` |
| `GET /api/account/save[?since=N]` | token | `{version, updatedAt, save}`; with `since` equal to the current version, `{unchanged: true}` |
| `PUT /api/account/save` | token | `{save, baseVersion}` → `{version, updatedAt}`, or `409` with the current save |
| `POST /api/account/delete` | token | `{password}` removes the account, its save, sessions and leaderboard rows |
| `POST /api/leaderboard/submit` | token | `{entries: [{board, value}]}` (at most 40); unknown boards and bad values are skipped and listed in `ignored` |
| `GET /api/leaderboard/boards` | | the boards: `mission.<night id>`, `endless`, `xp` |
| `GET /api/leaderboard/<board>` | optional | the top 20 and, with a token, the caller's own rank |

## Docker

```bash
docker build -t reverse-heist .
docker run -d --name heist -p 8787:8787 -v heist-data:/data --restart unless-stopped reverse-heist
```

The image builds in a Node stage and runs the bundle on `node:22-alpine` as the unprivileged `node`
user, with a health check on `/api/health`. The match log and the account files (unless `DATABASE_URL` is set) go to the `/data` volume.

## Hosting

Any host that runs a long-lived Node process and lets WebSockets through works: a VPS, Fly.io,
Render, Railway, a container platform, a home server. Serverless functions do not, because rooms
live in the memory of one process.

**Single instance.** Run one instance. Rooms are in memory, so two instances behind a load balancer
would each have their own rooms and a room code would only work on one of them. Measured cost: a
four-player room takes about 0.4 ms of CPU per 100 ms tick (simulation plus everyone's snapshots),
so one core saturates at roughly 250 such rooms before compression and network I/O; the server
refuses new rooms past `HEIST_MAX_ROOMS` (150 by default) and players per room are capped at 6.
Traffic is about 1 KB/s per player on the wire. If you need more than one instance, route by room
code (sticky sessions) and give the client the instance address, or put rooms in a shared store;
neither is needed at hobby or small-community scale.

**Restarts** end matches in progress (players are told the server is restarting). Saves are in the
players' browsers and are unaffected; accounts persist if they are in Postgres or on a persistent disk.

### Platform notes

- **Render / Railway / Fly.io:** build command `npm ci && npm run build`, start command `npm start`,
  health check path `/api/health`. These platforms set `PORT`; the server reads it. On Fly, keep
  one machine (`fly scale count 1`) and turn off auto-stop if you want rooms to survive idle periods.
- **VPS with systemd:**

  ```ini
  # /etc/systemd/system/reverse-heist.service
  [Service]
  WorkingDirectory=/opt/reverse-heist
  ExecStart=/usr/bin/node dist/server/main.js
  Environment=PORT=8787 HEIST_DATA=/var/lib/reverse-heist ALLOWED_ORIGINS=https://heist.example.com
  Restart=always
  User=www-data

  [Install]
  WantedBy=multi-user.target
  ```

### Behind a reverse proxy (TLS)

Browsers on HTTPS pages can only open `wss://` sockets, so terminate TLS in front of the server
and pass WebSocket upgrades through.

nginx:

```nginx
server {
  listen 443 ssl http2;
  server_name heist.example.com;
  # ssl_certificate …; ssl_certificate_key …;

  location /ws {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 120s;
  }
  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
  }
}
```

Caddy does all of that, certificates included, with:

```
heist.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

The server pings every socket every 15 s, so proxy idle timeouts of 60 s or more are fine.

### Client and server on different hosts

To put the static game on a CDN or static host and run the server elsewhere:

```bash
VITE_HEIST_SERVER=https://heist-api.example.com npm run build:static
```

`build:static` builds only the client, with relative asset paths so it works from a sub-path such
as `https://user.github.io/repo/`. Upload `dist/client` to the static host and run
`dist/server/main.js` on the server host with `ALLOWED_ORIGINS=https://your-static-host`. The CSP
the server sends only applies to pages it serves itself. A page built this way that cannot reach
its server at first says the server is starting (for up to 75 s) rather than unreachable, since
free hosting tiers put idle servers to sleep.

## The public deployment

| What | Where | How it updates |
|---|---|---|
| Game and match server | https://reverse-heist.onrender.com (Render web service `reverse-heist`, free plan, Singapore) | From `claude/fervent-curie-jbsvnx`, but pushes have not triggered deploys (most likely Render's GitHub app is not installed on this repository): deploy with **Manual Deploy → Deploy latest commit** in the Render dashboard, or install the app for automatic deploys |
| Game on GitHub Pages | https://joviangame.me/codespace/ (the account's Pages domain; `justadev742.github.io/codespace/` redirects there). Multiplayer goes through the Render server | `.github/workflows/reverse-heist-pages.yml` builds it on every push that touches the game and force-pushes the result to the `gh-pages` branch |

The Render service runs from the repository root, so its commands change directory first:

| Setting | Value |
|---|---|
| Runtime | Node, `NODE_VERSION=22` |
| Build command | `cd apps/reverse-heist && npm ci && npm run build` |
| Start command | `cd apps/reverse-heist && npm start` |
| `ALLOWED_ORIGINS` | `https://reverse-heist.onrender.com,https://joviangame.me,https://justadev742.github.io` |
| `DATABASE_URL` | The Neon Postgres connection string (set in the Render dashboard only; never in the repository) |
| `DATABASE_SSL` | `verify` (TLS with the certificate checked; Neon's certificates are public) |

One-time step for Pages, done by a repository admin in GitHub: **Settings → Pages → Build and
deployment → Source: Deploy from a branch → `gh-pages` / `(root)` → Save.** The workflow creates the
branch on its first run; GitHub then republishes on every push to it. If Pages is pointed at any
other branch it shows that branch's README instead of the game. To point the Pages build at
another server, set the repository variable `HEIST_SERVER_URL` and add the Pages origin to that
server's `ALLOWED_ORIGINS`.

Because the Pages build updates on every push and the server does not, deploy the server after a
change to the protocol (`src/net`), or the Pages game and the server will speak different versions
and online play from Pages will fail.

Render's free plan sleeps after about 15 minutes without traffic and takes up to a minute to wake;
a restart or sleep ends matches in progress. A paid instance stays up.

## What was verified

- `npm run build` then `node dist/server/main.js` from a directory containing only `dist/`: serves
  the game, health endpoint, SPA fallback, rejects path traversal (403) and malformed URLs (400).
- The e2e suite runs against exactly that build and server.
- Accounts: `tests/accounts.test.ts` runs the routes against a real server on a random port (file store in a temp
  directory), the store contract against the memory and file stores (and Postgres when `TEST_DATABASE_URL` is set; it
  passes against PostgreSQL 16), the client's save merge, and the client's sync engine against those routes. The bundled
  `dist/server/main.js` was run from a directory with no `node_modules` against PostgreSQL 16: register, sign in, leaderboard
  reads and writes all worked. Not tested against Render's own Postgres service or its proxy headers.
- The Dockerfile was written for this setup but could not be built in the development container
  (no Docker daemon there). Build it once before relying on it.
