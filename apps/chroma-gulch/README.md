# Chroma Gulch

A cooperative western egg heist for four to eight friends, with a traitor in the posse.

A posse of chameleon outlaws crosses a valley stealing eggs from bird gangs. Eggs are fragile:
they crack when the buggy is driven hard, when they are dropped, when a carrier lands badly.
With five or more riders, one of you is secretly a bird - the Cuckoo - swapping real eggs for
fakes. Three days, three raids, three campfires, and then the Roost.

It runs in a browser. One player starts a posse and shares a four-letter code.

## Run it

Node 22 or newer.

```bash
npm install
```

```bash
npm start
```

That builds the client and serves the game on http://localhost:8080. Open it, choose
**Start a new posse** and share the code, or **Ride solo with bots** to play alone. Bots fill
the empty saddles up to four; the host can invite more in the lobby, and with five riders or
more one of them is the Cuckoo.

| Command | What it does |
|---|---|
| `npm start` | Build the client, then run the server |
| `npm run dev` | Rebuild on change and restart the server on change |
| `npm run build` / `npm run serve` | The two halves of `start` |
| `npm test` | Unit, simulation and network tests (about 45 s) |
| `npm run test:e2e` | A real server and real sockets, including a whole session over the wire |
| `npm run lint` | ESLint |
| `npm run perf` | Drive the game through every phase in headless Chromium and report frame, draw-call and shader numbers; fails if a shader compiles after the title screen |
| `npm run a11y` | One ride taken with the keyboard alone in headless Chromium: every screen audited against the WCAG A and AA rules, every card and vote worked without a mouse |
| `npm run netbench` | Measure bytes on the wire, latency and server cost with real sockets |

Server settings, all optional, all environment variables:

| Variable | Default | |
|---|---|---|
| `PORT`, `HOST` | `8080`, `0.0.0.0` | |
| `CG_MAX_ROOMS` | `40` | Posses at once |
| `CG_ROOMS_PER_ADDRESS` | 1 below 8 posses, else 2 | Posses one address may have open at once. A lobby nobody is in does not count. |
| `CG_MAX_PER_ADDRESS` | `24` | Lines from one address |
| `CG_PENDING_PER_ADDRESS` | `8` | Of those, lines that have not yet said which posse they want |
| `CG_MAX_PENDING` | `256` | Lines that have not yet said which posse they want, from everybody |
| `CG_MAX_SOCKETS` | the pending ones and eight a posse | Every line at once: a backstop, reached only if set lower |
| `CG_HELLO_SECONDS` | `10` | How long a new line has to say which posse it wants |
| `CG_SILENT_SECONDS` | `30` | How long a line in a posse may say nothing before it is let go. The server asks first, and the game answers even from a tab in the background. In a session the saddle waits, with autopilot on it. |
| `CG_LOBBY_IDLE_SECONDS` | `60` | How long an empty lobby stays open. A session nobody is in waits five minutes for its riders. |
| `CG_LOBBY_MAX_MINUTES` | `30` | When the valley is full and somebody starts a posse, a lobby nobody is in gives way to them, and so does one that has waited this long without riding out. A session never does. |
| `CG_TRUST_PROXY` | `0` | Behind proxies: how many of them add the address they were reached from to `x-forwarded-for`. The visitor is that many entries from the right; whatever is further left, the visitor wrote. |
| `CG_ADDRESS_HEADER` | none | A header the proxy in front sets to the visitor's address and a visitor cannot set through it, such as `cf-connecting-ip` behind Cloudflare. Used when present. |
| `CG_SHOW_FORWARDING` | off | Set to `1` to serve `/forwarding`, which shows what the proxies wrote and who the server takes you to be, while choosing the two settings above. A game line opened as `/ws?forwarding` gets the same answer, for the lines the game itself opens. Turn it off again afterwards. |
| `CG_WS_DEFLATE` | on | Set to `0` to turn WebSocket compression off: half the processor, six times the traffic |
| `CG_DEBUG` | off | Set to `1` to allow debug commands in rooms. Never in public. |

An IPv6 address counts by its /64, and the /56 and /48 around it may hold two and four times
an address's share of each limit. One address may ask for 20 different codes that lead nowhere
in ten minutes; after that every code is refused to it, right or wrong, except to a rider coming
back to their own saddle. A bad value in any of these is reported in the log and replaced by
its default.

The server is one process and keeps everything in memory: a restart ends the sessions in
progress. `GET /healthz` answers `ok`; `GET /stats` reports rooms, step times and memory.

## Host it

Nothing has been deployed anywhere. These are the files for doing it, and what could be checked
without a host (`docs/TESTING.md`, section 5a).

**Any machine with Node 22.** `npm ci && npm run build`, then `node src/server/index.js`. At
run time the server loads its own source, the built client and one package, `ws`; the rest of
`package.json` is for building and testing. Told to stop (`SIGTERM`, or Ctrl-C) it says why to
every rider, closes their sockets and exits with code 0.

**A container.** `Dockerfile` builds the client in one stage and runs the server from another
that holds 2.6 MB on top of the Node image.

```bash
docker build -t chroma-gulch .
```

```bash
docker run -p 8080:8080 chroma-gulch
```

There was no Docker where this was written, so the image itself has never been built. Its
steps were replayed by hand in clean folders, the same files copied and the same commands run,
and the server was started from the result and used.

**Render.** `render.yaml` describes one web service. In the dashboard: New, Blueprint, this
repository, and the Blueprint Path `apps/chroma-gulch/render.yaml`. The file passes Render's
published schema; it has not been deployed. What it chooses, and why:

- **The free plan**, written out, because Render picks a paid one when the line is missing.
  Free is a tenth of a CPU. A full room of eight fitted in a tenth of one 2.3 GHz core here,
  using about half of it; whether Render's tenth is as much is not known until it is tried.
  A free service sleeps after fifteen minutes without traffic (a session in play is traffic)
  and takes about a minute to wake, and Render says it may restart one at any time. The
  smallest paid plan, `0.5c-512mb`, does not sleep.
- **A restart ends the sessions in play, on any plan.** The riders are told so in a sentence
  and put back at the title screen. So automatic deploys are off: deploy by hand when nobody
  is riding.
- **The branch.** Render deploys the default branch unless one is named, and the game is not
  on it yet, so the file names the branch it is on. Change or delete that line after a merge.
- **Node 22.23.5**, the version the tests run on, and three rooms at once. A full room of
  eight took 5-7% of one core, so a third busy room at the same time may run slow on the free
  plan. Raise `CG_MAX_ROOMS` with the plan.

## Play it

| | Keyboard and mouse | Gamepad |
|---|---|---|
| Move, look | `W A S D`, mouse | Left stick, right stick |
| Sprint, sneak, jump | `Shift`, `Ctrl` or `C`, `Space` | Left stick click, `B`, `A` |
| Paint yourself the colour of the ground | Hold right mouse | Left bumper |
| Pick up, stow, climb aboard, look in the crate, take an egg out of a rider's arms | `E` (hold where a ring shows) | `X` |
| Attack, ability, super | Left mouse, `Q`, `R` | Right trigger, `Y`, right bumper |
| Toss an egg, flick a pebble | `F`, `G` | |
| Camera for landmark photos, map | `T`, `M` or `Tab` | |
| Ready to ride out of a raid, haul a driver or pilot out of a seat that is standing still | `L`, `H` | |
| Chat, emotes, help, pause | `Enter`, `B`, `F1`, `Esc` | |

Buggy: `W`/`S` throttle and reverse, `A`/`D` steer, `Space` handbrake, `Q` horn. Plane: `Shift`
opens the throttle and `Ctrl` closes it, `S` raises the nose, `A`/`D` bank. The same card is in
the game under **How to play** (`F1`). Settings has mouse sensitivity, field of view, three
quality levels, volumes, and comfort options: reduced motion, larger text, a written camouflage
read-out, and tap instead of hold.

## The trailer

`tools/trailer/` makes the trailer out of the game itself. Each shot stages a moment of a real,
seeded session with bots (a camera path, captions, sometimes a debug command to skip ahead), and
headless Chromium draws it a frame at a time on a virtual clock. The soundtrack is the sounds
the game made during the shots (a sound repeated within 0.15 s is played once), rendered offline
by the game's own audio engine, with the music cued by act and mastered to -15.5 LUFS.

```bash
npm run build
```

```bash
node tools/trailer/capture.mjs
```

```bash
node tools/trailer/cut.mjs
```

Out comes `dist/trailer/chroma-gulch-trailer.mp4`: 1920x1080, 30 fps, about 97 seconds (ffmpeg
must be installed), and `chroma-gulch-trailer-small.mp4`, the same at under half the size, for
phones. The capture took about twenty minutes on four cores with the software renderer;
`--shots open,nest --stills 4` draws four stills of each named shot for a quick look.
`node tools/trailer/cut.mjs --intro studio-ident.mp4` opens the trailer on a studio ident,
fitted to its size, frame rate, colour and loudness. The ident is not in the repository.

## Where things are

- `docs/ARCHITECTURE.md` - how it is built and why
- `docs/STATUS.md` - what is done, what is not, and the known bugs
- `docs/TESTING.md` - what has been tested and measured, and how to do it again
- `docs/ART_DIRECTION.md`, `docs/AUDIO.md` - the look and the sound, both generated in code
- `docs/ASSETS.md` - everything that ships, and its licence
