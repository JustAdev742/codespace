# Progress

**Current milestone: 13, presentation and depth.** Milestones 1 to 12 are complete. Validation
(functional, gameplay, AI, multiplayer, responsive, performance, accessibility and regression
testing) was run after milestone 9 and again after each milestone since; every defect it found
has been fixed and the results below are from the latest run. What has not been checked, and why, is
listed under [Not verified](#not-verified).

## Milestones

| # | Milestone | Status |
|---|---|---|
| 1 | Foundation: project, build, deterministic simulation core, tests | Done |
| 2 | Security workstation: CCTV wall, main monitor, schematic, inspector, control deck, log | Done |
| 3 | Building simulation: two-floor bank, doors, power and generator, lights, vents, lift, robots, NPCs | Done |
| 4 | Security mechanics: detection, tagging, lockdowns, alarms, police, comms, recorder, fire panel, overrides | Done |
| 5 | Criminal AI: knowledge-limited, utility-based planning, roles, cross-night memory | Done |
| 6 | Single-player campaign: 8 nights, briefings, objectives, ratings, XP, unlocks, Endless Night | Done |
| 7 | Multiplayer: authoritative server, rooms, seats, reconnection, crew client, lobby, results | Done |
| 8 | Polish: procedural sound, animation, performance, accessibility, phone layouts | Done |
| 9 | Final validation | Done |
| 10 | Improvements: CCTV renderer, night replay, adaptive score, alert handling | Done |
| 11 | CCTV models: jointed 3D people and robots, 3D furniture, machines and vehicles | Done |
| 12 | 3D doors on the feeds, follow a tagged intruder, camera framing | Done |
| 13 | Presentation and depth: CCTV lighting, rebuilt characters, live title screen and shift start, crew map overhaul, commendations and service record | Done (results below) |

## Completed features

**Simulation** (`src/sim`). Fixed-step 10 Hz, seeded and deterministic. A two-floor bank (ground
floor and basement) with mag-locked doors (open / badge-only / lockdown, capacity-limited), shutters,
the vault door, lighting groups, power zones with brownouts, generator and UPS, vents, a lift,
motion sensors, zone alarms, the fire panel, access readers and badge cloning, cleaning robots,
a recorder (NVR) that crews can loop or tap, phone and radio comms, staff NPCs and police response.
Mag-locks fail safe on power loss, the vault fails secure. All fictional and non-hazardous.

**Detection.** Cameras see what their geometry, lighting and mode (day, infrared, thermal) allow.
Only a feed someone is watching identifies people; unwatched cameras raise motion only. Tracks
decay when nobody keeps eyes on them. Looped feeds show the recording, not the room.

**Crew AI** (`src/sim/crew`). Each member plans from its own knowledge: cameras found by recon or
seen, doors it tried, what it heard. Utility scoring over goals (loot, data, hack, breach, distract,
regroup, hide, leave), A* routes weighted by believed camera exposure, light and noise. Five
roles (leader, technician, scout, infiltrator, distractor), each with its own kit and jobs: cracking
the vault and safes, hacking and badge-cloning readers, cutting power and the phone line, tapping
or looping cameras, spraying lenses, disabling robots, pulling fire alarms, throwing noisemakers,
forcing hatches, crawling vents. The crew talks on its
radio, reacts to alarms, lockdowns, darkness and police, aborts when the job turns. Memory of the
operator's habits (watched cameras, favourite lockdowns, police timing, light use) carries between
nights, is bounded and is sanitized on load. No access to the operator's view or hidden state.

**Operator workstation.** CCTV wall of 4, 6 or 9 feeds rendered from simulation state (perspective
rooms with per-room floors and wall colours, ceilings and light fixtures, pools of light, glowing
screens), main monitor with pan, infrared, thermal, reboot, locate and full
screen; bandwidth budget; click-to-tag on the feed itself; schematic with live state, zoom, pan,
pinch; alerts in the top bar that merge repeats ("×3") and put the camera that saw them on the
monitor when clicked, never covering the monitor; inspector for the selected thing; control deck tabs (doors, lights and power, alarms and
sensors, robots, police and comms, network and badges); event log with filters; objectives;
training guide; keyboard shortcuts; resizable panels; pause and 1/2/3x speed in single player.

**CCTV models.** People are jointed 3D figures: hips, knees, shoulders and elbows posed by what
they are doing (a walk, run or sneak gait, kneeling at the vault or a safe, reaching for a reader or
a camera, crouching to hide), with outfits for the crew (balaclavas, rucksacks, varied tops),
cleaners, IT staff, the manager and hi-vis police, bags carried in the hands and a torch beam that
lights the floor or glares into the lens. Robots are wheeled drums with a lidar turret, a lit eye
and a status lamp. Furniture, machines and vehicles are 3D models built from the same map
footprints the simulation uses: desks with drawer pedestals, monitors, keyboards and swivel chairs;
the reception desk with a raised visitors' ledge; the security console's video wall; teller
counters with glass screens; double-sided shelving stocked with boxes and files; lockers with a
bench, filing cabinets, the safe-deposit wall, the safe; cash pallets in the vault; server racks
with blinking LEDs and the glowing data core; switchgear, the generator set and the fuel tank;
ATMs and kiosks with lit screens; sofas, benches, plants, pillars (hazard-banded in the car park);
cars and vans with glass, wheels, lights and plates. Everything faces into its room, casts a soft
contact shadow, reads in infrared, and machines that run show warm in thermal.

**CCTV lighting.** Light on the feeds comes from the ceiling fixtures themselves. Each floor has a
light field worked out from where its lamps are: brightest under a fixture, falling off between
them, duller in corners. Floors, walls, ceilings, furniture and people are all shaded by it, on
top of each lighting group's level (on, off, brownout), so switching a room's lights off still
does exactly what it did. Lamps have a colour by room (warm in the public rooms, cold white in
the vault, server room and security office, sodium on the street) and the dark is blue. Floors
darken where they meet a wall, finished walls carry a dado and the ceiling's shadow, and
furniture and people throw a shadow away from the nearest lamp.

**Characters.** People are built from rounded, tapering sections (hips, a narrower waist, chest,
sloped shoulders) with six-sided limbs, tapered shoes, soft rucksacks and duffels, instead of
boxes. The crew's dark kit is lifted off pure black so a jacket separates from the shadow behind
it, and facets are sealed so no seams show between them.

**Title screen and shift start.** The monitor on the title screen shows a real night: the crew AI
working the building against the scripted operator, with a director cutting to whichever camera
has the best view of the action and the newest event-log line underneath. Every visit is a
different job. A shift opens with a title card while the desk powers up: the main monitor snaps
on from a line, then the wall comes on one screen after another, with relay clicks.

**Doors on the feeds.** Every door is a 3D model in a real frame, with a lintel flush with the wall
on both sides, and is drawn as the operator's systems report it: a swinging door stands open
against the wall at 90°, sliding glass parts only while someone is in the doorway, a shutter rolls
down its guide channels, the garage door rides up under the ceiling, the lift doors part, and the
vault's round door swings out on its hinge to show the bore. Each kind has its own leaf: wood or
steel with a kick plate, wired-glass vision panels on the basement and stair doors, a panic bar on
the inside of exits, aluminium-framed glass, a lift floor indicator. Exits open towards the street
and carry a lit exit sign inside. Card readers sit on the wall beside each badge door with an LED
showing its mode, and the lift has call buttons on each landing. A door between a lit and a dark
room is lit from whichever side the camera sees.

**Follow.** Select a tagged intruder and press Follow: the main monitor cuts to whichever feed on
the wall has them, and when they slip off every feed it tries the cameras that cover where the
track puts them, or where they were heading once it goes stale, one camera at a time. A badge on
the monitor says who is being followed and whether they are in view; taking the monitor yourself,
or clicking the badge, ends it. It uses only what the operator has: the feeds, the track and
the camera plan.

**Debrief and night replay.** After every night (campaign, Endless, crew practice and online, for
both sides) the debrief has the stats, objectives, the crew and its plan, and a replay of the whole
night on the floor plan: where everyone really was, doors as they stood, crew trails, who carried
the take, pings where alerts fired and where the operator acted. Play at 4, 8 or 16×, scrub, follow
the crew between floors or pick a floor, jump to key moments. The simulation records it once a
second (20–40 KB a night, 3–5 KB compressed); online matches send it with the result.

**Campaign.** Eight nights (First Night, Blind Spots, Power Failure, Inside Job, Silent Entry,
False Signals, The Adaptive Crew, Maximum Security), each introducing systems and a smarter crew.
Briefing dossiers with intel and expected crew, primary and optional objectives, S–D ratings, XP,
operator rank, equipment unlocks, four difficulty levels, per-mission best records.

**Endless Night.** Successive nights with bigger, better-informed crews that inherit what earlier
crews learned; resumable runs; personal bests.

**Multiplayer** (`src/server`, `src/net`, `src/client/net`). One Node process serves the game and
a WebSocket match server. Five-letter room codes and invite links, call signs, seat selection
(operator or any crew role), host-set rules (security level, crew size, target, shift length),
ready-up, a 5 s countdown, server-authoritative simulation, per-role views (the crew never receives
operator-only state and vice versa), per-player deltas of changed keys, incremental events and
radio, interpolation on the client, command acks, reconnection with a token (the AI covers a
dropped crew member, the bot covers a dropped operator, both hand back on return), one seat per
identity across tabs, results on both sides, rematch lobby, room cap, 16 KB message cap, a
per-socket token bucket (40 messages/s), input validation, origin allow-list, health endpoint.

**Crew client.** Tactical map of what the crew knows, drawn as an architect's plan at night: walls
with depth, floors tinted by how secure the room is, furniture as soft outlines, icons for stairs,
the lift, vents, exits and fire pulls, door glyphs by what the crew believes about each door,
camera cones clipped by walls, soft-edged fog over what nobody on the crew can see, noise rings,
an animated route, role tokens with status and progress, and labels laid out so nothing prints
over anything else. The HUD has a phase tracker (staging, prep, on target, extracting, abort), a
segmented heat meter and a stealth panel (in the light, on camera, noise). Tap or click to move,
sneak / walk / run, every action the AI crew has (by role and position), noisemaker throws,
hiding, leaving with the take, pings, team panel, kit, objective, radio with quick phrases. Phone
layout with a bottom sheet. Playable offline as **crew practice** against the automated operator.

**Service record and commendations.** 29 commendations across the desk, a whole career, crew jobs
and online play (three stay classified until earned), each decided only from a night's debrief
and the saved record, so every one can really be earned. The save keeps career totals: nights by
mode, time at the desk, intruders tagged and detained, bags lost and recovered, police calls,
streaks, ratings, crew jobs. The service record screen shows rank and XP, the ribbon rack, the
totals and every commendation with its date or its requirement. The debrief animates the XP bar
from before to after, calls out a promotion and presents what the night earned. Saves from before
this version load unchanged, get their totals rebuilt from what they hold and are awarded what
they already qualify for.

**Polish.** Procedural WebAudio sound (UI, relays, static, alerts, radio, shutters, results, room
ambience) and an adaptive score that builds with the night's tension: quiet bells and a pad while
the building is empty, then a heartbeat pulse, ticking, an arpeggio and a faster tempo as intruders
are seen, alarms go off, police come and the loot moves; separate volume settings for effects,
ambience and music; CRT effect toggle; reduced-motion setting; feed frame-rate setting;
dark diegetic UI; dedicated phone layouts for both roles (bottom navigation, swipe between cameras,
bottom sheet for the crew); accessibility pass (see below).

**Persistence.** Profile, settings, campaign progress, unlocks, Endless runs and crew memory in
`localStorage` (`reverse-heist/save/v1`), versioned and validated on load. Finished online
matches are appended to `matches.jsonl` on the server.

**Tooling and docs.** Vitest suites, Playwright e2e suite, headless balance runner, multiplayer
bots, GitHub workflow, Dockerfile, [README](../README.md), [ARCHITECTURE](ARCHITECTURE.md),
[DEPLOYMENT](DEPLOYMENT.md).

## Partially implemented

- **Screen-reader access to the canvases.** Panels, controls and logs are accessible and the scan
  is clean, but the CCTV feeds, schematic and crew map are canvases. Their content reaches a
  screen reader only through the event log, inspector, door list, team list and objectives, not
  as a description of the picture. Playing the operator by screen reader alone is not practical.
- **Balance** has been tuned with the scripted operator, not with human playtesters (numbers
  below). Inside Job and Silent Entry are the hardest nights for the bot.

## Outstanding

Nothing from the brief is left unimplemented. Things deliberately out of scope:

- Horizontal scaling of the match server (rooms live in one process's memory; see
  [DEPLOYMENT](DEPLOYMENT.md#hosting) for how to route by room code if ever needed).
- Accounts, server-side saves, leaderboards and matchmaking. Progress lives in the browser; online
  play is by room code.

## Known bugs and limitations

- A server restart ends matches in progress (players are told). Saves are unaffected.
- Two tabs of the same browser profile are one player: the newer tab takes the seat and the
  older one offers to take it back. Use another profile or a private window to test two players
  on one computer.
- On the crew map, area labels wider than their room (e.g. the basement emergency exit) can run
  over neighbouring labels; crew names sit on a backing plate so they stay readable.
- The client bundle is 693 KB of JavaScript (225 KB gzipped), one chunk.
- People can walk through a desk chair: chairs stand in the open tile in front of a desk, which the
  simulation treats as floor.

No open functional bugs are known. Defects found during validation and fixed:

| Found by | Defect | Fix |
|---|---|---|
| e2e | Crew map rendered black on first load | Canvas effects now wait until the view exists |
| e2e | Phone bottom sheet covered the crew action bar | Main area clips; sheet sized to 62 % |
| e2e | Tapping off the map sent a command the server rejected | Checked on the client with a clear message |
| Manual | Crew names overprinted when bunched | Labels stack, and have a backing plate |
| mp:bots | 20 KB/s per operator | Absolute timestamps, routes sent on change, compression: ~1 KB/s |
| Fuzzing | A malformed URL crashed the server | 400 response; handlers guarded; fuzz test added |
| Load test | Room capacity was over-claimed | Measured, default cap set to 150 rooms |
| Manual | Two tabs of one player fought over a seat | Replaced tab parks; e2e 06 |
| Screenshots | CCTV feeds read as flat grey boxes: no ceilings, black door jambs and counters, floating chair slabs | Renderer rebuilt (ceilings, fixtures, light pools, materials, furniture); unlit tiles take a neighbour's light |
| Screenshots | Alert toasts covered the main monitor and stacked repeats of the same alert | Alerts moved to the top bar, repeats merged with a count; one slim line on phones |
| Screenshots | Mid-night, the replay caption read "Nothing on the wire yet" | Reworded to "Quiet for the moment" |
| Screenshots | The manager's desk and a teller desk faced the room with a short end, putting the chair 1.7 m from its monitor | Oblong props face the room with a long side; square ones put their back to a wall (cash machines faced the wall) |
| Screenshots | The locker-room bench broke into one piece per tile | Built as one run across the modules |
| Frame timing | With the new models the workstation fell to 49 fps (p95 33 ms): every thumbnail redrew in the same frame | The feed loop spreads thumbnails over the frames between their draws; projection no longer allocates |
| Screenshots | Glass doors were never drawn shut, and the inspector called the lobby doors open, because a glass door never blocks sight | The operator's view now reports a glass door open only while someone is in the doorway; sight through it is unchanged |
| Screenshots | A door between a lit hall and a dark room rendered black from the lit side | Door faces take the light of the side the camera sees; edges take the brighter |
| Screenshots | C01, the main entrance camera, opened on a blank corner; the C19 tunnel floor flared white | C01 moved to the north wall facing the doors (a plant moved out of its way); light halos behind the camera are capped and skipped off screen |
| Screenshots | A tag label printed over the camera title when the person was at the top of the frame, and two tagged people standing together printed their labels over each other | Labels go below the box when the title is in the way and stack when they would overlap |
| e2e script on a phone | The crew map threw "radius is negative" for a frame when its canvas collapsed on the way to the debrief | The map draws nothing into a canvas with no room, and door glyph sizes are clamped |
| Screenshots | A ceiling light panel right over a camera smeared a white band across the top of the picture; a far row of panels merged into one in the car park | Panels over the lens are skipped and halos fade with distance |
| Screenshots | The title screen's director chose cameras where the intruder was only just in view | Shots are scored by how well the person is framed (off-axis angle and distance), not only by who is visible |
| Accessibility scan | The service record's header failed contrast: two stacked gradients left no plain background to measure against; a duration on an amber action key was 3.9:1 | The amber wash moved to its own layer under the text over a plain panel; secondary text on coloured keys takes a lighter tint of the key's hue |
| Accessibility scan | 123 contrast failures (muted text 4.1–4.5:1, faded tabs 2.2:1), skipped heading levels, missing `h1`/`main`, unfocusable radio log | Muted text raised to 4.6–6.2:1 on the panels it sits on, unavailable tabs struck through instead of faded, headings re-levelled, outline checked in e2e |

## Test results

Run on the final build in the development container (Linux, Node 22, headless Chromium). The
GitHub workflow (`.github/workflows/reverse-heist.yml`) runs typecheck, tests, build, the e2e suite
and the 300 ms multiplayer test on every push; it passed on GitHub's Ubuntu runner as well.

| Suite | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | clean (strict) |
| Simulation, AI, replay, tension | `npm test` (`tests/sim.test.ts`) | 32 / 32 pass |
| Commendations, career totals, save migration | `npm test` (`tests/commendations.test.ts`) | 13 / 13 pass |
| Light field, title screen director | `npm test` (`tests/presentation.test.ts`) | 9 / 9 pass |
| Server, protocol, fuzzing | `npm test` (`tests/server.test.ts`) | 10 / 10 pass |
| CCTV models and doors | `npm test` (`tests/models.test.ts`) | 14 / 14 pass |
| Follow | `npm test` (`tests/follow.test.ts`) | 4 / 4 pass |
| Browser e2e | `npm run e2e` | 6 / 6 pass, no console errors |
| Multiplayer under 300 ms RTT | `SIM_LATENCY_MS=150 npm run e2e -- --no-build multiplayer` | pass |
| Headless players | `npm run mp:bots -- --rooms 3 --drop` | every room plays to a result, dropped players reconnect |
| Accessibility scan | accesslint (WCAG 2.2 A/AA) on menu, briefing, workstation, lobby, crew screen, results at 1440×900 and 390×844; then the debrief with the replay (desktop and phone), settings, and the phone workstation with an alert showing; then the workstation with Follow running (desktop and phone); then the title screen, the service record (mostly earned on desktop, empty on a phone), the debrief with awards (desktop and phone) and the crew screen (desktop and phone) | 0 violations on all 25 |

**e2e coverage.** 01 menus, manual, settings persistence, campaign locks, Endless start and
abandon. 02 a desktop operator night: wall, focus, lockdown, tagging on the feed, police, results,
the replay (scrub, play, caption), saved progress. 03 the phone workstation: bottom navigation, no horizontal overflow, swipe between
cameras. 04 two devices online (laptop host, phone guest by invite link): wrong code, rules, seats,
ready, countdown, commands both ways, radio, reload and reconnect, results and the replay on both
sides, rematch.
05 crew practice: movement, keyboard, actions, to the end. 06 two tabs of one player. Every test
fails on any console error and checks the document outline.

**Balance** (`npm run sim:headless -- --all --runs 6`, scripted operator at three skill levels,
security wins out of 6; re-run after milestones 10 and 12 with identical results):

| Night | Absent (0.0) | Average (0.5) | Strong (0.9) |
|---|---|---|---|
| First Night | 0 | 5 | 5 |
| Blind Spots | 0 | 6 | 6 |
| Power Failure | 0 | 4 | 4 |
| Inside Job | 0 | 1 | 2 |
| Silent Entry | 0 | 2 | 2 |
| False Signals | 0 | 5 | 5 |
| The Adaptive Crew | 0 | 5 | 6 |
| Maximum Security | 0 | 6 | 6 |

An absent operator always loses, so nothing wins the night for you; the crew reacts to what the
operator does.

**Performance** (production build, headless Chromium with software rendering, so a real GPU does
better; with the lighting, 3D models and doors, the score playing and the crew inside; re-run
after milestone 13):

| Measure | Result |
|---|---|
| Workstation, desktop 1600×950, 6 feeds | 59.9 fps, p95 frame 16.7 ms |
| Same, with the busiest scenes on the main monitor (car park, server room, teller line, main entrance, vault entrance) | 60.3–60.4 fps, p95 16.7 ms (the car park dipped to 51–55 fps in some runs of earlier builds; not in this run) |
| Workstation, phone 390×844 @3x | 60.1–60.3 fps, p95 frame 16.8 ms, every scene |
| Crew screen with the new map, desktop | 60.2 fps, p95 16.7 ms |
| One CCTV render, main monitor 960×540 / thumbnail 240×135 | 1.8–3.9 ms / 1.0–2.6 ms on the development server: the lighting and rounder figures cost roughly 1 ms a render over the previous build (0.8–2.5 / 0.6–1.5 ms) |
| Simulation step, in the browser | 0.04 ms |
| JS heap after a forced GC, desktop / phone | 24 MB / 23 MB |
| Server, one 4-player room | 0.4 ms CPU per 100 ms tick (≈250 rooms per core) |
| Network per player | ≈1 KB/s on the wire (8–14 KB/s JSON before compression) |

## Not verified

- **Real phones and other browsers.** Phone layouts were tested with Chromium's device emulation
  (touch, viewport, pixel ratio), not on physical iOS or Android devices, and only Chromium was
  available here. Safari and Firefox have not been run.
- **The Docker image.** The Dockerfile was written but could not be built here (no Docker daemon).
- **The music and sound by ear.** The score and effects were checked by measurement in the browser
  (levels at each tension step, peaks well below clipping, no errors), not listened to here.
- **Human playtesting.** Difficulty and pacing were tuned against the scripted operator and by
  playing individual nights during development, not with outside players.
