# Chroma Gulch - Architecture

How the game is put together and why. The art and audio have their own pages
(`ART_DIRECTION.md`, `AUDIO.md`); what is finished and what is not is in `STATUS.md`; what has
been measured and how to measure it again is in `TESTING.md`.

## 1. Decisions

| Decision | Choice | Why |
|---|---|---|
| Platform | The browser | Four to eight friends join from a link. Nothing to install, nothing to patch, every desktop OS. |
| Renderer | three.js 0.187 on WebGL2 | Mature, small enough to ship (the whole game is 365 KB of script over the wire), and everything the look needs: instancing, custom shaders, shadow maps. |
| Authority | A Node 22 server runs the game; clients send intents | Social deduction cannot survive a client that knows the answer. Eggs, votes, abilities and the Cuckoo's secrets are decided and kept in one place. |
| Simulation | Plain JavaScript, no engine, no DOM, no sockets (`src/sim`) | The same code runs on the server, in the test runner at thousands of ticks a second, and in the page for solo play. |
| Transport | WebSocket (`ws`), JSON, packed arrays, permessage-deflate | Simple to debug and to test with real sockets. Compression is worth six times the traffic (section 6). |
| Language and build | ES modules, no transpiler; esbuild bundles the client | No build step for the server or the tests; a client build takes a quarter of a second. |
| Art and audio | Generated in code at start-up | One style, nothing to license, nothing to download but the script and three font files. |
| UI | DOM and CSS over the canvas | Real text, real focus order, real accessibility, for menus that are mostly words. |

The repository had no game in it when this began, so nothing was migrated or replaced.

## 2. Layout

```
src/shared/     deterministic code both sides run: the valley, nests, physics, rules, wire format
src/sim/        the authoritative game: Game, players, eggs, vehicles, birds, combat, boss, cuckoo, bots
src/sim/phases/ lobby, intro, trail, raid, showdown, campfire, boss, getaway, ending
src/server/     index.js (HTTP, WebSocket, limits)   room.js (lobby, seats, bots, the tick pump)
src/client/     index.html, styles/app.css, src/ (main, net, state, director, present, input,
                render/, ui/, audio/)
tests/          unit/ sim/ net/ e2e/ and helpers.mjs (the rig every simulation test uses)
tools/          build.mjs, perf.mjs, netbench.mjs, soak.mjs, coldstart.mjs, a11y.mjs, audio-check.mjs,
                model-viewer/, worldmap.mjs, trailer/
```

A rule that keeps this honest: `src/shared` imports nothing outside itself, `src/sim` imports only
`src/shared`, and neither touches a browser or Node API. The server and the client are the only
places that know which machine they are on.

## 3. One session

A session is three in-game days. Each is `TRAIL -> RAID -> (SHOWDOWN if spotted) -> CAMPFIRE`;
the third day's raid is the Roost: `BOSS (sneak, then fight) -> GETAWAY -> ENDING`.

`Game` (`src/sim/Game.js`) holds everything: players, eggs and the crate, vehicles, birds,
projectiles, the day's rules, the private ledger (`game.priv`: who the Cuckoo is, which eggs are
fake), and the event list for the current tick. A phase is a module with `enter`, `update`, `exit`
and an `actions` table; `game.state` is the phase's public state and is replaced on every phase
change. The systems that run in every playable phase (movement, vehicles, eggs, crate stress) are
in `phases/common.js`.

The simulation steps at 60 Hz with a fixed `DT`. The room's clock (`Room.start`, `pump`) wakes
when the next step is due, not between: a wake-up that comes late runs the steps that fell due,
six at most, and drops any backlog beyond that rather than chase it. All randomness comes from
two seeded generators on the game (`rng`, and `slyRng` for the Cuckoo's secrets so that hidden
rolls cannot be read off public ones). The same seed and the same inputs give the same session
to the tick; a test holds it to that.

## 4. Eggs: the system everything touches

`src/sim/eggs.js`. Every egg is in exactly one state:

`NEST -> CARRIED -> CRATE -> (CARGO -> DELIVERED)`, with `LOOSE` whenever one is dropped, thrown
or knocked free, `HOARD` when a bird has carried it home in a showdown, and `SMASHED` at the end
of the line.

- **One door.** Every change of state goes through `setState()`, which keeps the holder, the crate
  slot, the nest spot and the replication dirty-set consistent. Nothing else writes `egg.state`.
- **Health, not chance.** An ordinary egg has two points (whole, cracked, smashed); the Golden Egg
  has three. Damage is decided by thresholds on measured quantities - impact speed of a loose egg,
  landing speed of a carrier, felt acceleration at the crate - never by a dice roll.
- **The crate feels the road.** The buggy is a rigid body on four sprung wheels
  (`shared/physics/buggy.js`). It reports `g`, the low-pass-filtered acceleration at the crate, so a
  single-frame numerical spike cannot crack an egg and a real jolt can. Above a safe line, stress
  builds; enough stress cracks an egg; padding and straw divide it. Impacts and roll-overs crack
  directly.
- **Every crack has a cause.** Each damage event carries a `CAUSE` (jolt, crash, rollover, fall,
  drop, hit, landing, plane crash, stomp, boss, rout) and, in the crate, who was driving. The HUD
  says it at the moment it happens and the campfire report repeats it.
- **Fakes.** A fake is a flag on an egg in the private ledger. It is never in a snapshot. It is
  revealed when the campfire tally reaches that egg, and nowhere else.
- **Nobody keeps one.** An egg can be taken out of a rider's arms, and then stays out of them
  (20 s, doubling each time); a Golden Egg thrown where nobody catches it costs the thrower the
  same; a driver hauled out of a seat does not get it back at once. On the last day the egg
  also stays on the mesa top and the plane's wheels are chocked until it is aboard
  (`phases/getaway.js`). All of it is written about what a rider did and never about which side
  they are on, so it gives nothing away: a loyal rider who dawdles is treated exactly as a
  Cuckoo who does. `TESTING.md`, section 2a, has what this was measured against.

## 5. Authority and hidden information

Clients send four things: `in` (a sequence number, move axes, yaw, button bits and an aim point,
60 times a second), `act` (a named action with arguments), `lobby` and `ping`. Every action is
validated where it is handled: phase, team, range, line of sight, cooldown, what is in the
player's hands. A client that says "I picked up egg 7" has only asked.

A snapshot (`src/sim/snapshot.js`) is built per client from two parts:

- `buildPublic()` once per tick: players, vehicles, birds, eggs that changed, public events, the
  phase state.
- `buildMe()` per player: their own body for prediction, cooldowns, prompts - and, for the Cuckoo
  only, its swap count, whistle, and poll card.

Three rules do the secret-keeping, and each has tests that read the wire as an opponent would:

1. **Who the Cuckoo is, and which eggs are fake, leave the server only through `buildMe()`** for
   the player they belong to, and through `results.js` when the session is over.
2. **A swap looks like a look.** The Cuckoo's swap is the crate's ordinary "look inside" hold on
   another button: same place to stand, same duration, same animation, same public event. No
   packet distinguishes them.
3. **The server withholds what a player should not see.** The Cuckoo's slightly-wrong paint is
   sent as it is only to viewers within 7 m; beyond that they are sent the colour an honest
   chameleon would have mixed. A player who has been thrown out and rides with the birds is not
   sent the position of a chameleon whose camouflage is working.

Events can be addressed (`{to}` / `{not}`), so "you are the Cuckoo" and "your card says B" reach
one socket.

## 6. Networking

- **Rooms** (`server/room.js`). A room is a lobby, a `Game` and its seats. A room code is four
  letters. A seat is held by a 128-bit token: a dropped connection keeps its saddle and the token
  brings the rider back into the running session; a second window with the same token takes the
  seat from the first, which is told so in words before its line is closed (a proxy can lose the
  close, and a window that thinks its line merely dropped would come back for the saddle). The page
  does not wait to be told that a line has died: one that has said nothing at all for 5 s after a
  ping went out is let go and ridden back into, as a phone changing networks leaves a line that
  simply stops, and on the route measured to the live server a line the server had closed stayed
  open at the page for 20 s more, its close lost. Empty saddles up to four are filled by bots for that ride, and
  the host can invite more bot riders (five riders or more deal a Cuckoo); invited bots are still
  in the lobby after the ride, fill-ins are not. A rider whose connection drops mid-session is
  steered by a bot until they are back, so the posse is never a body short.
- **Host.** The server is the authority, so there is no simulation to migrate. "Host" is only who
  may start the ride and set the bots; if the host leaves, the role passes to the next rider.
- **Snapshots** go out every third tick (20 a second). Remote players, vehicles and birds are
  interpolated on the client; the local player, and a vehicle the local player is driving, are
  predicted with the same physics code the server runs and corrected from `me` (`client/state.js`).
- **Failure.** A tick that throws is counted, not fatal; thirty in a row abandons the session to
  the lobby with a notice. A message whose handler throws is counted and dropped. Limits: rooms
  (40), lines per address (24), wrong room codes per socket (6), message size (4 KB), message
  rate.
- **Open internet** (`server/index.js`, `server/address.js`). Behind a proxy the visitor's address
  is read from what the proxy wrote, and every per-address limit is kept per IPv6 /64 and, at two
  and four times the share, per /56 and /48. A line that has not said which posse it wants is
  *pending*: the game says so the moment its line opens, so the allowance (8 an address, 256 in
  all) only ever stops lines that hold a place and say nothing. A line the server lets go stops
  counting at once, not when the far end finishes closing. A line in a posse that goes quiet is
  asked "still there?" (`hb`), which the game answers from its message handler, so a tab in the
  background keeps its saddle; one that does not answer in 30 s is let go and its saddle goes
  to autopilot. Every refusal carries a word (`why`) as well as a sentence: the page forgets
  its saved saddle only when the answer is final (`gone`, `unseated`, `restart`, `closed`), and
  keeps it, with the code filled in, when it may pass (`busy`, `crowded`, `full`). 20 different
  codes that lead nowhere from one address in ten minutes, and every code is refused to it,
  except a seat token's own. "Start a posse" carries a one-off word, kept on the posse it made, so
  asking again after a lost answer gives back the same posse, and the same saddle while it is held. With the valley full, an empty lobby, or one that
  has waited 30 minutes without riding out, gives way to a new posse; a session never does.
- **Starting.** The server opens its port first and lays the valley out after it, a few
  milliseconds at a time between requests (`buildWorldSoon` in `shared/world.js`; the same
  valley, a test holds it to that). A host that wakes the server for a visitor has the page
  served at once: about 2 s, where it was 10, on the free plan's share of a processor. A posse
  asked for in the meantime waits for the valley, its line answered while it does. The waiting
  ask is not charged to the line's message budget a second time; refused once the valley is
  ready (the valley full, say), the line has the usual 10 s to ask again; and once the server has
  been told to stop it starts no posse at all.
- **Stopping.** Sessions live in the server's memory and end with it. Told to stop (`SIGTERM`
  from a host, Ctrl-C), the server sends every socket one sentence saying so, closes it with the
  code that means "on purpose" so that the page does not sit reconnecting, and exits 0. A rider
  who comes back with a seat token to a room that is no longer there is told what became of it;
  a code with no seat behind it is still just a wrong code.
- **Cost** (measured, `tools/netbench.mjs`, eight clients each sending input 60 times a second):
  a snapshot is 1.3-2.3 KB of JSON; compressed with a 4 KB sliding window that carries over from
  one message to the next, a client receives 5.9 KB/s and sends 1.5 KB/s, about 12 MB for a
  35-minute session. Without compression it is 35.8 KB/s down and 73 MB. Compression costs the
  server about as much processor again as the room itself (4.4% -> 9.6% of a core for a full
  room in the latest run; 4.3% -> 6.8% with the server held to one core) and adds 1.5 ms to a
  round trip; `CG_WS_DEFLATE=0` turns it off. Delta-encoding snapshots
  by hand was considered and not done: the compressor already removes what a delta would.
- **Solo.** "Ride solo" runs the same `Room` in the page (`LocalLink` in `client/net.js`) with bots
  in the other saddles. There is no second code path for single-player.

## 7. Rules and polls

`src/shared/rules.js`. A day's rules are always rebuilt from `BASE_RULES` plus the list of active
modifiers; a modifier is a list of `[ruleKey, 'set' | 'mul' | 'add', value]`. So a modifier is
reversible by construction - drop it from the list and the rule is back - and adding a poll is
adding an entry to `POLLS`. No system knows a poll by name; systems read rules
(`rules.buggyBrakes`, `rules.sightMul`, `rules.fragility`...). The same mechanism carries "heat":
a raid that ended in an alarm leaves the next gang on edge for a day.

## 8. Stealth

- **Ground.** Outside nests, ground colour comes from the valley's surface map. A nest's floor is
  a patchwork of crisp colour patches - the camouflage puzzle - defined once in
  `shared/nestfield.js` and evaluated identically by the simulation (to judge a coat) and by the
  fragment shader (to draw the floor), so players are never judged against a floor they cannot see.
- **Paint.** Holding paint samples the ground under the player. Camouflage is the colour distance
  between coat and ground, scaled by the light at that time of day; it is recomputed as the player
  moves, so walking from sand to grass exposes a sand coat.
- **Birds** (`sim/birds.js`) have posts, patrols, sight cones, hearing and suspicion. How visible
  a chameleon is depends on how wrong its paint is; an egg cannot be painted, so a carrier is
  always visible. Suspicion that fills becomes a squawk and the raid becomes a showdown.

## 9. The client

- `main.js` boots, then runs one loop: input -> prediction -> `state` (interpolation) ->
  `entities` -> `director` (camera, light, music for the phase) -> render -> UI.
- **Input** (`input.js`) reads keyboard, mouse and gamepad into one set of button bits and axes,
  the same that go to the server. `touch.js` is a fourth reader feeding the same bits: a stick
  where the left thumb lands, a look drag on the right, and a cluster of buttons chosen each frame
  from what the rider is doing (`touchMode`: walk, sneak, fight, drive, ride, fly, bird...). It
  decides nothing a key could not: a tap on **Swap** sends the bit `X` sends, and the server judges
  it the same way.
  On a phone it also sets the `phone` class, which compacts the HUD.
- `render/engine.js`: three quality tiers (pixel ratio, shadow map, view distance, detail
  distance), optional dynamic resolution, and a frame profiler that `tools/perf.mjs` reads.
- **World.** The terrain is the physics height field drawn as 16x16 chunks with distance LODs.
  2,364 scattered props are instanced per 160 m patch near the camera and replaced beyond 260 m by
  one merged mesh of convex stand-ins per patch.
- **Lights are constant.** One sun, one sky light and one firelight that is moved to whichever
  campfire is lit. A three.js shader is compiled per material *and per set of light counts*, so a
  light that came and went with its campfire recompiled every shader in the game on the way out of
  town.
- **Shaders are compiled before the title screen.** `render/rehearsal.js` builds one of everything
  that can ever appear - every chameleon (solid and ghosted), every bird, the vehicles, both eggs,
  every effect - and compiles the scene behind the boot card. After that, nothing compiles during
  play; `npm run perf` fails if anything does.
- **UI** (`ui/`): menu, lobby, HUD, valley map, campfire (tally, talk, vote, poll), results,
  settings, help. All DOM. The page is served with a Content-Security-Policy that allows only its
  own script and styles.

## 10. Risks, as assessed at the start, and where they stand

| Risk | Answer | State |
|---|---|---|
| Hidden information leaking to clients | Per-client snapshots; secrets only in `buildMe()`; tests that read the wire | Held by `tests/sim/secrecy.test.mjs` and the e2e session |
| Vehicle physics that differ between server and driver | One physics module, run by both; driver predicted and corrected | Held by `tests/sim/vehicles.test.mjs`; not yet tried on a bad connection |
| Eggs cracking for no reason anyone can see | Thresholds on filtered physical quantities; a named cause on every crack | Held by `tests/sim/eggs.test.mjs` |
| A browser renderer that hitches | Instancing, far LOD, constant lights, shaders compiled at boot, measured | Measured on a software rasteriser only; a real GPU run is outstanding |
| A game only its author has played | Whole sessions played by bots across seeds; real-socket sessions | No session with human players has been run yet |
| Scope | One compact valley, three nests and the Roost; vertical slice before content | Held |
