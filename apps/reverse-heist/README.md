# REVERSE-HEIST

It is 02:17 at a metropolitan bank and you are the only person on the night desk. A crew is
coming in tonight. You can't fight them, but the building answers to you: cameras, mag-locked
doors, lights, power, alarms, cleaning robots, the elevator and the phone line to the police.
Watch, work out what they're planning, and make the building fight back.

The crew is an AI that plans the job from what it can actually see: which cameras it has
found, which doors locked behind it, which feeds it believes you are watching. It remembers your
habits from one night to the next and plans around them. In multiplayer, people can play the crew
against a human operator.

Every feed is rendered from the simulation by a 3D engine with rigged, animated characters (and a lighter renderer for devices that need it), the music tightens as the crew gets closer to the
money, and after each night the debrief replays it on the floor plan: where they really went,
what you saw, and what you missed.

## Play it

- https://reverse-heist.onrender.com (game and multiplayer server; on the free plan it can take up
  to a minute to wake if nobody has played for a while)
- https://joviangame.me/codespace/ (GitHub Pages; multiplayer goes through the server above)
- The trailer: https://reverse-heist.onrender.com/trailer/ (watch it or download it; made with
  `tools/trailer/`)

## Quick start

Needs Node.js 20 or newer. No accounts, keys or paid services.

```bash
npm install
npm run dev
```

Open http://localhost:5173. `npm run dev` runs the Vite client and the match server together;
single-player works without the server, and multiplayer goes through it.

To run it the way it runs in production (one process serving the game and the multiplayer server):

```bash
npm run build
npm start
```

Then open http://localhost:8787. Other devices on your network can join at `http://<your-ip>:8787`.
See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) to put it on the internet.

## Modes

| Mode | What it is |
|---|---|
| **Campaign** | Twelve nights in three buildings. Chapter one at the Meridian Trust bank: First Night, Blind Spots, Power Failure, Inside Job, Silent Entry, False Signals, The Adaptive Crew, Maximum Security. Chapter two at the Ashcombe Auction House (Sale Night, Paddle Numbers) and the Northgate Data Exchange (Cold Aisle, Escrow). Briefings, a pre-shift planner, optional objectives, S–D ratings, XP, promotions and equipment unlocks. |
| **Quick Play** | One night in any building with your rules: difficulty, crew size, target, shift length and random night events. |
| **Endless Night** | One night after another, each crew bigger and better informed, with what earlier crews learned about you. Ends when a crew gets away. |
| **Multiplayer** | Host a room, share the five-letter code or invite link, take the operator's desk or a crew role. Empty seats are played by the AI. Works across desktop and phone. |
| **Crew practice** | The crew side offline, in your browser, against the automated security desk. |
| **Service record** | Your rank, career totals and 29 commendations to earn at the desk, as the crew and online. |
| **Accounts and leaderboards** | Optional: sign up with a username and password to sync your progress between devices and rank on the leaderboards. |

## Controls

Operator, desktop: click a camera or person on a feed to tag them, `1`–`9` put wall slots on the
main monitor, `[` `]` step through the wall, `Q`/`E` pan, `N`/`T` infrared and thermal, `P` call the
police, `O`/`B`/`L` open, badge-only or lock down the selected door, `Space` pause (single-player),
`?` for the full list. Select a tagged intruder and press **Follow** to keep them on the main
monitor as they move from camera to camera. Panels resize by dragging the dividers. Phones get a bottom bar (CCTV, map,
controls, log) and swipe between cameras.

Crew: tap or click to move, drag to pan, pinch or wheel to zoom, long-press or right-click to ping
the crew, `1`/`2`/`3` sneak, walk, run, `E` for the first action in reach, `Enter` for the radio.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Client with hot reload on :5173 plus the match server on :8787 |
| `npm run build` | Production client (`dist/client`) and bundled server (`dist/server/main.js`) |
| `npm start` | Serve the build: game and multiplayer on one port |
| `npm test` | Unit and integration tests (simulation, AI, server, protocol, CCTV models, doors and lighting, follow, commendations and saves, the title screen's director) |
| `npm run e2e` | Builds, starts the server, plays the game in a real browser (needs Playwright, see below) |
| `npm run typecheck` | TypeScript, strict |
| `npm run mp:bots -- --rooms 5 --drop` | Headless players fill rooms on a running server and play whole matches; reports bandwidth, latency, reconnection |
| `npm run sim:headless -- --all --runs 6` | AI crew against the scripted operator, no browser: balance and smoke runs |

`npm run e2e` uses Playwright. If it is not installed: `npm install --no-save playwright && npx playwright install chromium`.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the simulation, AI, renderers and multiplayer fit together
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): running locally, Docker, hosting, reverse proxies, configuration
- [docs/PROGRESS.md](docs/PROGRESS.md): what is done, what was tested and how, known limitations

All building systems are fictional and non-hazardous: nothing in the game describes how to defeat
real security equipment.
