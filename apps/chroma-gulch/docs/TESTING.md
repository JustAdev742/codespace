# Chroma Gulch - Testing record

What is tested, what has been measured, on what, and how to do it again. Numbers on this page
were produced by the commands shown next to them; nothing here is an estimate.

**Read this first.** Everything below ran in one cloud container: Node 22 on Linux, and headless
Chromium drawing through SwiftShader, a software rasteriser. There is no GPU in it. So:

- frame *times* from the browser are not what a player will see and are not quoted as such;
  draw calls, triangles, shader counts and script time are properties of the game and are;
- only Chromium has been run. Firefox and Safari have not;
- every client was on the same machine as the server. Latency, loss and jitter are untested;
- no session has been played by a group of people. Bots and scripted clients have played many.

## 1. Automated tests

```bash
npm test            # 233 tests: unit, simulation, room. About 55 s.
npm run test:e2e    # 7 tests: a real server process and real WebSocket clients. About 60 s.
npm run lint
```

| Suite | Tests | What it holds the game to |
|---|---|---|
| `tests/unit` | 24 | Maths, the wire format, the rules-and-modifiers system (every poll applies and reverses), tap-instead-of-hold, the keyboard and mouse reader (a tap that fits between two frames still counts) |
| `tests/sim/eggs` | 22 | One state per egg; pick up, hand over, stow, drop, toss, catch; cracks by impact speed, landing speed and crate stress; a named cause on every crack; the crate's books always balance |
| `tests/sim/camo` | 13 | Paint samples the ground; the same coat on other ground gives you away; light, shade, motion, water; an egg cannot be hidden; the Cuckoo's coat is a shade off |
| `tests/sim/detection` | 21 | Sight cones, range, cover, hearing, suspicion, the squawk, the alarm; pebbles; how a raid ends; birds never notice the Cuckoo |
| `tests/sim/showdown` | 24 | The hold-ten-eggs-for-fifteen-seconds contest; every attack, ability and super of the four chameleons; super charge; bird combat |
| `tests/sim/campfire` | 19 | The tally, cracked and fake eggs revealed, votes and their consequences (turncoat, Lone Ranger), public poll votes, ties, the Cuckoo's card, modifiers applied the next day and gone the day after |
| `tests/sim/cuckoo` | 14 | None with four players, exactly one with five to eight; swap needs solitude and looks like an honest look on the wire; one whistle a raid; birds never hit the Cuckoo; the flinch and the faint |
| `tests/sim/secrecy` | 6 | Whole sessions, every snapshot to every player: no identity, no fake, no private event reaches the wrong socket |
| `tests/sim/vehicles` | 18 | Buggy suspension, roll-over, brakes and the no-brakes poll; horses; the plane's take-off, stall and landing; seats; what a hard landing does to the eggs aboard |
| `tests/sim/roost` | 26 | The third day: the sneak, the ambush, Don Gallo's three phases and each of his attacks, the Golden Egg's three knocks, the pursuit, the flight out, both ways the session can end |
| `tests/sim/session` | 11 | Whole three-day sessions played by bots at every posse size; the same seed gives the same session to the tick; a second session starts clean; invited bots ride again and fill-ins go home; riders dropping out and coming back all evening |
| `tests/sim/bots` | 5 | The bot Cuckoo swaps without being obvious; loyal bots give it cover; bots take turns at the path search |
| `tests/sim/nestfield` | 7 | The nest-floor pattern the simulation judges is the one the shader draws |
| `tests/net/room` | 23 | Join, lobby, host, bot riders, seats and tokens, reconnection, a second window, strangers mid-session, the same posse back in the lobby after a ride, malformed and hostile messages, a tick that throws |
| `tests/e2e/server` | 7 | Over real sockets: HTTP and its headers, five friends joining by code, a dropped connection, a flooding client, a whole session to the results and round again, limits, shutdown |

The list in the brief, and where each item is held:

| Required | Held by |
|---|---|
| Eggs collected, carried, dropped, cracked; crate counts; fakes revealed at the campfire | `eggs`, `campfire` |
| Camouflage reacts to terrain; birds detect exposed players; abilities | `camo`, `detection`, `showdown` |
| Cuckoo assignment by player count; swap conditions; whistle once a raid; birds never attack the Cuckoo | `cuckoo`, `detection`, `showdown`, `roost` |
| Private information stays private | `secrecy`, `cuckoo` (wire differential), `net/room`, `e2e` |
| Voting consequences; the Lone Ranger | `campfire`, `eggs` (no crate for a Ranger), `secrecy` |
| Consistent state for all players; simultaneous egg interactions; disconnects; votes; polls; vehicles; abilities | `net/room`, `session`, `e2e`, `vehicles` |
| Days one to three; the boss; the Golden Egg; both victory conditions; sessions end | `session`, `roost`, `e2e` |

Several of these tests were checked against the bug they exist for: the fix was taken out, the
test was seen to fail with the right message, and the fix was put back.

## 2. Whole sessions played by bots

`botGame(n, { seed })` in `tests/helpers.mjs` plays a session with every seat a bot. Twelve seeds
at eight riders and twelve at five (24 sessions, 48 raids), after the last change to the bots:

| | 8 riders | 5 riders |
|---|---|---|
| Sessions that reached a result | 12 of 12 | 12 of 12 |
| Bot errors | 0 | 0 |
| Game time | 16.5-18.6 min | 16.5-24.0 min |
| Raids that ended unseen | 2 of 24 | 8 of 24 |
| Eggs brought out per raid | 16.5 of about 23 | 9.0 of about 14 |
| Winner | the posse, 12 of 12 | the posse, 12 of 12 |

Two things this shows that are not yet right: bots are spotted in most raids, and a bot Cuckoo
has never beaten a bot posse. Both are in `STATUS.md`. Bots play faster than people; 17 minutes of
bot time says nothing about the 35-minute target.

## 3. Simulation cost

One step of an eight-rider session, timed over a whole session (about 70,000 steps): mean
0.06 ms, 99th percentile 0.48 ms, slowest 14 ms (the first tick of a raid, when the bots' map of
the nest is built). Before the bots were made to take turns at the path search the slowest was
25 ms. A step has 16.7 ms.

## 4. The browser

```bash
npm run perf                      # medium quality, every phase, fails on a late shader
node tools/perf.mjs --quality low --secs 5 --out perf.json
```

`tools/perf.mjs` starts its own server, opens the game in headless Chromium at 1280x720, plays
solo with bots, and at each stop reports draw calls, triangles, script time by subsystem, and the
shader programs in use.

**Scenery level of detail.** Triangles and draw calls per frame, medium quality:

| View | Before | After |
|---|---|---|
| Title screen | 709k tris, 264 calls | 212k, 299 |
| On foot in town | 746k, 320 | 270k, 374 |
| The valley from the south rim | 757k, 349 | 231k, 390 |
| Town street | 765k, 373 | 298k, 422 |
| Lake shore | 687k, 208 | 123k, 210 |
| The Roost at sunset | 773k, 170 | 153k, 185 |
| Raid at Glint Hollow | 744k, 301 | 277k, 365 |
| Showdown | 584k, 130 | 131k, 151 |
| Campfire | 691k, 137 | 177k, 169 |
| Boss fight | 676k, 131 | 129k, 121 |

Draw calls rose slightly because the scenery is now drawn in patches that can be culled and
switched one by one. Terrain accounts for 167-187 of the calls in the widest views.

**Shader compilation.** A shader compiled in the middle of play is a dropped frame at best.

| | Before | After |
|---|---|---|
| Programs when the title screen appears | 17 | 45 (41 on low) |
| Programs compiled during a session | 34 | 0 |
| Worst case | 13 compiled on leaving town: a frame of 1267 ms against a usual 217 in the test browser | none |
| Cost | - | 0.6-0.8 s behind the loading card |

Checked on all three quality levels, through every phase, and through states the standard run
does not reach (a hidden chameleon, a Lone Ranger, every effect, raids at all three nests, a lost
showdown, the Golden Egg smashing). `npm run perf` exits non-zero if any program appears after
the title screen.

**Script time** per frame, all of it (prediction, entities, camera and music direction, world,
UI, audio): 0.3 ms on the title screen, 0.9-1.6 ms in play. Submitting the draw calls takes a
further 1.9-4.8 ms on this machine.

**Download.** 364 KB of script with brotli (436 KB with gzip, 1.36 MB raw), 9 KB of CSS, 93 KB of
fonts, six requests. Files are named after their contents and cached for good.

**Loading.** The title screen is up 4.0-4.5 s after navigation in the test browser, of which
0.6-0.8 s is the shader rehearsal. This is a software rasteriser on a shared machine; a real one
has not been timed.

## 5. The network

```bash
node tools/netbench.mjs --clients 8 --bots 0 --secs 7
node tools/netbench.mjs --clients 8 --bots 0 --secs 7 --env CG_WS_DEFLATE=0
```

`tools/netbench.mjs` starts a server, seats real WebSocket clients that send input sixty times a
second as a browser does, walks a session through its phases and counts TCP bytes at each client.
Eight clients, no bots, per client:

| | Compression on (default) | Off |
|---|---|---|
| Snapshot, as JSON | 1.3-2.3 KB, twenty a second | the same |
| Down, on the wire | 5.9 KB/s (2.9 at the campfire, 9.9 in a showdown) | 35.8 KB/s |
| Up, on the wire | 1.5 KB/s | 5.0 KB/s |
| A 35-minute session | 12 MB | 73 MB |
| Server, one full room | 11.7% of a core | 6.0% |
| Round trip, loopback | 1.7-2.0 ms (worst 5.6) | 0.3 ms (worst 5.7) |
| Server memory | 110-119 MB | 112-117 MB |

Other window sizes were measured before choosing: a 32 KB window gives 4.9 KB/s for the same
processor and more memory per socket; a 1 KB window at the fastest setting gives 15 KB/s.

## 6. Leaks

Three sessions back to back in one page (`leak.cjs`, a scratch script, low quality), measured in
the lobby after each with the garbage collector run first:

| | First lobby | After 1 | After 2 | After 3 |
|---|---|---|---|---|
| JS heap | 57.2 MB | 61.7 | 62.4 | 62.1 |
| Shader programs | 41 | 41 | 41 | 41 |
| Objects in the scene | 1231 | 1432 | 1436 | 1436 |
| DOM nodes | 338 | 695 | 615 | 615 |
| Textures on the GPU | 50 | 58 | 58 | 62 |
| Geometries on the GPU | 328 | 396 | 402 | 489 |

Heap, shaders, scene and DOM settle after the first session. The geometry count does not, so it
was traced: every buffer the renderer draws was recorded and matched afterwards against what was
still in the scene. After one session 12 geometries were on the GPU with nothing in the scene
using them, after two, 13. All of them are kept on purpose - one body and one set of gear per
chameleon role, one body per kind of bird in each gang - so that the next rider or bird of that
sort costs no upload; the thirteenth was a kind of bird first met in the second session. The
rest of the rise is the valley itself: the renderer counts a geometry the first time it draws
it, so the number climbs until every part of the valley has been looked at, and then stops.
Nothing grows per session.

The same run found a real fault. The lobby after a session still held one bird and six eggs from
the ride before (200 objects in the scene that the first lobby did not have). That is fixed:
after a session the lobby now has no bird and no egg, and 1235 objects against the first
lobby's 1231.

## 7. Checked by hand, in the browser

Each of these was driven by a script and the result looked at, not asserted by a test:

- Every screen under the Content-Security-Policy (menu, lobby, map, pause, raid, showdown,
  campfire, boss, getaway, ending): no violation, no console error, no failed request.
- The far scenery stand-ins against full detail at the distance they switch: no visible seam.
- The shared campfire light: lit at the title screen and at each camp, dark on the trail.
- A second session in the same page: the keys are obeyed (a 2.5 s walk moved the rider 9.8 m on
  the server).
- Tap instead of hold, with real key and mouse events: one 60 ms right click paints a whole coat
  and lets go; one tap of `E` at the tailgate lifts the lid. With the setting off the same click
  paints nothing.
- The lobby's bot riders, with real clicks and the keyboard: the count, its two limits, the
  Cuckoo line under it, a ride with five and the same five in the lobby afterwards; in a hosted
  posse the host has the control and the guest only sees its result.
- The camouflage read-out in a real raid: empty-handed in front of a sentry, with an egg in a
  bird's view and out of it, and a second into the showdown that followed.
- The valley map with eight riders in town and with the posse spread out: every pair of printed
  labels compared, none overlapping.

## 8. Not tested

- A real GPU, at any quality level. Frame rate, 1% and 0.1% lows and VRAM are unmeasured.
- People. No group has played a session; pacing (35 minutes), balance and whether the social
  game works are unverified.
- The internet. No latency, loss or jitter; vehicle prediction has only been corrected against a
  server on the same machine.
- Firefox, Safari, mobile browsers, touch.
- More than one room at once under load, and sessions longer than about 25 minutes of game time.
