# Chroma Gulch

A cooperative western egg heist for four to eight friends, with a traitor in the posse.

A posse of chameleon outlaws crosses a valley stealing eggs from bird gangs. Eggs are fragile:
they crack when the buggy is driven hard, when they are dropped, when a carrier lands badly.
With five or more riders, one of you is secretly a bird - the Cuckoo - swapping real eggs for
fakes. Three days, three raids, three campfires, and then the Roost.

It runs in a browser. One player starts a posse and shares a four-letter code. Play it at
<https://chroma-gulch.onrender.com>; on the free plan the first visit after a quiet spell waits
about 14 s for the page while the server wakes, and a posse is ready some 8 s after that.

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
| `npm run touch` | Play by touch in Chromium's emulation of two phones and an iPad: the stick, the buttons, the vehicles, a fight, chat and the campfire as the Cuckoo, with every panel checked for overlaps |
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

**It is hosted** at <https://chroma-gulch.onrender.com>: this branch, on Render's free plan, in
Singapore, where the account's other games are. Nobody signs up for anything and nothing is
stored: a posse lives in the server's memory while it plays, and each browser keeps its own
settings.

What the free plan does to a game (measured 15 December 2026, `docs/TESTING.md`, section 5c):

- **It sleeps.** Fifteen minutes after the last page with the game open is closed, Render puts it
  to sleep, and the next visitor waits while it wakes. Measured on 16 December: the page 13.9 s
  after it was asked for, a posse 22.3 s after. The page used to take 22.8 s, while the server
  laid out the valley before opening its port; it now opens the port first. Any page with the
  game open keeps it awake, in a session or waiting in a lobby.
- **Two posses at once.** The plan is 0.15 of a CPU and 512 MB. One posse of eight used a third
  of the processor on average, half of it in a raid, and about 60 MB by Render's meter (100 by the
  server's own count). Two at once, on a server here held to the same share, dropped nothing but
  stalled about three times as often, so the server holds two (`CG_MAX_ROOMS`), and each visitor
  may start one. Solo rides run in the browser and use none of it.
- **It stalls now and then.** The processor is handed out in slices, and a moment of extra work
  (a raid starting, the garbage collector) runs past one and the whole server waits for the
  next. A whole session played on it: the server ran late by under a tenth of a second in all
  but six minutes of 29, by 0.2-0.4 s as a raid or the Roost began, and once by two-thirds of a
  second, as the second raid began. Your own rider and vehicle keep moving (the browser predicts
  them); the others jump a little.
- **No compression** (`CG_WS_DEFLATE=0`). On this much processor it made the stalls at least
  three times as frequent. A rider downloads about 2 MB a minute instead of 0.3.
- **A restart ends the sessions in play.** Render may restart a free service at any time, and a
  deploy is a restart. The riders are told so and sent back to the title screen. Automatic
  deploys are off: push, then Manual Deploy in Render's dashboard, when nobody is riding.

The smallest paid plan, Starter, is half a CPU and does not sleep. Held to half a CPU here, a
posse rode for ten minutes without a stall, with compression or without. After changing the plan in the
dashboard, `CG_WS_DEFLATE` can be removed (compression on) and `CG_MAX_ROOMS` raised.

**To host it again, or elsewhere.**

*Any machine with Node 22.* `npm ci && npm run build`, then `node src/server/index.js`. At
run time the server loads its own source, the built client and one package, `ws`; the rest of
`package.json` is for building and testing. Told to stop (`SIGTERM`, or Ctrl-C) it says why to
every rider, closes their sockets and exits with code 0.

*A container.* `Dockerfile` builds the client in one stage and runs the server from another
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

*Render.* `render.yaml` describes the hosted service, setting for setting. In the dashboard: New,
Blueprint, this repository, and the Blueprint Path `apps/chroma-gulch/render.yaml`. (The live
service was made through Render's API with the same settings, not from this file.) It names:

- **The free plan**, written out, because Render picks a paid one when the line is missing.
- **The branch.** Render deploys the default branch unless one is named, and the game is not
  on it yet. Change or delete that line after a merge.
- **Node 22.23.5**, the version the tests run on, and automatic deploys off.
- **Who a visitor is**: `cf-connecting-ip`, which Cloudflare (in front of every Render service)
  writes and will not take from a visitor, with one hop of `x-forwarded-for` behind it. Both were
  measured on the live service, page requests and game lines separately (section 5c).
- **Two posses and no compression**, for the free plan's processor, as above.

## Play it

| | Keyboard and mouse | Gamepad | Touch |
|---|---|---|---|
| Move, look | `W A S D`, mouse | Left stick, right stick | A thumb down anywhere on the left is the stick; drag on the right to look |
| Sprint, sneak, jump | `Shift`, `Ctrl` or `C`, `Space` | Left stick click, `B`, `A` | Push past the stick's ring; push it gently; **Jump** |
| Paint yourself the colour of the ground | Hold right mouse | Left bumper | Hold **Paint** |
| Pick up, stow, climb aboard, look in the crate, take an egg out of a rider's arms | `E` (hold where a ring shows) | `X` | **Use**, which names what it will do (hold where a ring shows) |
| Attack, ability, super | Left mouse, `Q`, `R` | Right trigger, `Y`, right bumper | Hold **Attack** for the nearest bird, or drag from it to aim; the ability's button aims the same way; the super's button lights up when it is charged |
| Toss an egg, flick a pebble | `F`, `G` | | **Toss**, **Pebble** |
| Camera for landmark photos, map | `T`, `M` or `Tab` | | **Camera** then **Snap**; **Map** at the top |
| Ready to ride out of a raid, haul a driver or pilot out of a seat that is standing still | `L`, `H` | | **Ride out**, **Haul out** |
| Chat, emotes, help, pause | `Enter`, `B`, `F1`, `Esc` | | **Chat**, **Emote** and **☰** at the top; help is in the **☰** menu |

Buggy: `W`/`S` throttle and reverse, `A`/`D` steer, `Space` handbrake, `Q` horn. Plane: `Shift`
opens the throttle and `Ctrl` closes it, `S` raises the nose, `A`/`D` bank. The same card is in
the game under **How to play** (`F1`). Settings has mouse sensitivity, field of view, three
quality levels, volumes, and comfort options: reduced motion, larger text, a written camouflage
read-out, and tap instead of hold.

**On a phone or a tablet** the touch controls appear by themselves, and the buttons change with
what you are doing: on foot, in a nest, in a fight, at the reins, in the saddle, at the stick of
the plane, or flying with the gang. At the reins of the buggy the stick drives and steers, with
**Brake** and **Horn** beside it; on a horse, **Gallop**; in the plane, hold **Throttle +**, pull
the stick down to lift the nose and push it sideways to bank. A mouse click or a game key puts the keyboard controls back, and the
next touch brings the buttons back. Play a phone on its side. Phones start on the lowest
graphics setting, and Settings has the size of the buttons. For full screen, use **Full screen**
in the **☰** menu where the browser has one (Android), or add the game to the home screen (on an
iPhone or iPad: Safari's Share menu, then Add to Home Screen), where it opens full screen, on its
side, under its own icon. Touch has only been tried in Chromium's emulation of phones and an
iPad, not on a real device (`docs/TESTING.md`, section 4a).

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

**The launch trailer** is a second shots file, `tools/trailer/hype.js`: 80 seconds cut to a beat
sheet at 120 BPM, with its own score (`hype-score.js`). The score is an arrangement for the game's
music engine, composed bar by bar against the cut, plus designed hits (booms, risers, a record
scratch, a tape rewind) synthesised on the marks the shots leave. Music, game sounds and hits are
rendered as three stems and mixed, then mastered to -14 LUFS:

```bash
node tools/trailer/capture.mjs --file tools/trailer/hype.js --out dist/hype
```

```bash
node tools/trailer/cut.mjs --file tools/trailer/hype.js --out dist/hype --intro studio-ident.mp4
```

```bash
node tools/trailer/social.mjs --out dist/hype
```

The film is `dist/hype/chroma-gulch-launch-trailer.mp4`, with a lighter `-small` copy.
`social.mjs` recuts it for feeds, without the ident, into `dist/hype/social/`: a 1080x1920
vertical teaser that opens on its hook, short 1280x720 loops, and a thumbnail. How to use them is
in [`docs/LAUNCH.md`](docs/LAUNCH.md).

## Where things are

- `docs/ARCHITECTURE.md` - how it is built and why
- `docs/STATUS.md` - what is done, what is not, and the known bugs
- `docs/TESTING.md` - what has been tested and measured, and how to do it again
- `docs/ART_DIRECTION.md`, `docs/AUDIO.md` - the look and the sound, both generated in code
- `docs/ASSETS.md` - everything that ships, and its licence
