# Running and deploying REVERSE-HEIST

The production build is one Node.js process that serves the game and runs the multiplayer
server on the same port. Rooms live in memory; there is no database to set up. Players' progress
is stored in their own browser.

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
| `HEIST_DATA` | `data` | Directory for `matches.jsonl`, the log of finished online matches |
| `ALLOWED_ORIGINS` | any | Comma-separated origins allowed to open game sockets, e.g. `https://heist.example.com` |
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

Static responses carry `X-Content-Type-Options`, `Referrer-Policy` and a Content Security Policy;
hashed assets are cached for a year, `index.html` is revalidated.

## Docker

```bash
docker build -t reverse-heist .
docker run -d --name heist -p 8787:8787 -v heist-data:/data --restart unless-stopped reverse-heist
```

The image builds in a Node stage and runs the bundle on `node:22-alpine` as the unprivileged `node`
user, with a health check on `/api/health`. The match log goes to the `/data` volume.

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
players' browsers and are unaffected.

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
- The Dockerfile was written for this setup but could not be built in the development container
  (no Docker daemon there). Build it once before relying on it.
