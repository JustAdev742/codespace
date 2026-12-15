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
| `CG_MAX_PER_ADDRESS` | `24` | Sockets from one address |
| `CG_TRUST_PROXY` | off | Set to `1` behind a proxy that sets `x-forwarded-for` |
| `CG_WS_DEFLATE` | on | Set to `0` to turn WebSocket compression off: half the processor, six times the traffic |
| `CG_DEBUG` | off | Set to `1` to allow debug commands in rooms. Never in public. |

The server is one process and keeps everything in memory: a restart ends the sessions in
progress. `GET /healthz` answers `ok`; `GET /stats` reports rooms, step times and memory.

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

## Where things are

- `docs/ARCHITECTURE.md` - how it is built and why
- `docs/STATUS.md` - what is done, what is not, and the known bugs
- `docs/TESTING.md` - what has been tested and measured, and how to do it again
- `docs/ART_DIRECTION.md`, `docs/AUDIO.md` - the look and the sound, both generated in code
- `docs/ASSETS.md` - everything that ships, and its licence
