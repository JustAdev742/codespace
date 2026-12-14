# Architecture

REVERSE-HEIST is one TypeScript codebase with three parts that share a single simulation:

```
src/sim/      the game: building, systems, people, detection, crew AI, scoring   (no DOM, no Node APIs)
src/net/      the multiplayer wire protocol and its validators                     (shared)
src/server/   the match server: rooms, seats, snapshots, static hosting             (Node)
src/client/   React UI, canvas renderers, audio, local saves, network client        (browser)
```

```
            single-player                                    multiplayer
 ┌──────────────── browser ───────────────┐      ┌──────── server ────────┐      ┌──── browser ────┐
 │ Workstation ◄── OpView ── LocalMatch ──┤      │ Room ── Sim ── views ──┼─ws──► RemoteOpSource  │
 │      │                      │  Sim     │      │   ▲          │          │      │ Workstation     │
 │      └── OpCommand ─────────┘          │      │   └ commands ┘          │      ├─────────────────┤
 │ CrewScreen ◄─ CrewView ── LocalCrewMatch (crew practice, AI desk)       │◄─ws──┤ RemoteCrewSource│
 └────────────────────────────────────────┘      └────────────────────────┘      │ CrewScreen      │
                                                                                  └─────────────────┘
```

The simulation never knows which mode it is in. Every mode builds a `MatchConfig`
(`src/sim/config.ts`, `src/sim/missions.ts`), the `Sim` runs it, and players only ever receive a
*role view* of it. The workstation and the crew screen are written against small source interfaces
(`OpSource`, `CrewSource`), so the same UI runs a local match or a remote one.

## The simulation (`src/sim`)

**Tick.** Fixed 10 Hz step (`TICK_HZ`), all randomness from a seeded generator (`rng.ts`). Given a
config and a seed, a match replays identically; `tests/sim.test.ts` checks this. Time only advances
through `Sim.step()`, which is how the server, the browser and the tests drive it.

**The building** (`map/defs.ts`, `map/build.ts`). A two-floor bank on a 52×31 tile grid: 26 rooms,
38 doors (mag-locks, badge readers, exterior doors, roll-down shutters, the time-locked vault), 26
cameras (fixed and pan-tilt), 34 light groups on four power zones, motion sensors, ventilation
ducts, stairs and an elevator, and interactive objects (power panels, generator, NVR recorder, phone
line, safe, data core, fire pull stations, loot). The map is data; geometry, room graph, light
groups and access tiles are derived from it once.

**Navigation** (`nav.ts`). Grid A* across both floors where doors, stairs, the elevator and vents
are edges whose cost is supplied by the caller. The crew passes costs from what it *believes*
(a door it saw locked, a camera it thinks is watched); police use master badges; robots avoid
vents. One graph, many agents.

**Building systems** (`sim.ts`, `operator.ts`). Doors have real modes (open, badge-only, lockdown)
with a capacity limit on simultaneous lockdowns; mag-locks fail safe when their power zone goes
down while the vault fails secure. Power zones can be cut or restored, the generator has fuel and
start-up time and restores critical loads. Lights are per group and affect both what cameras can
read and what people can see. Alarms, sirens and the fire panel (which releases mag-locks by fire
code) have cooldowns. Robots patrol, block corridors, sound horns and carry cameras. The NVR
recorder can be tapped and its feeds looped by the crew; a reboot reveals loops. The phone line can
be cut; the police respond with an ETA that is shorter for a verified call. Overrides (shutters,
elevator stop, radio jammer, vault seal) are a recharging resource.

Every operator control is one `OpCommand` handled by `applyOp`, which checks the mission's enabled
systems, resources, cooldowns and power before changing anything, and answers with a reason when
it refuses. Crew players send `CrewCommand`s through `applyCrew`, validated against the same action
rules (position, role, equipment) the AI uses (`actions.ts`).

**People** (`npc.ts`). Night staff with schedules who react to alarms, cleaning robots, and police
who arrive, sweep, detain and escort. Staff count against you if they are trapped behind your
lockdowns or tagged as intruders.

**Detection** (`detection.ts`). Cameras see actors through their real view cone, range and line of
sight (walls, props, closed doors), and the light level decides how readable the picture is. Only
feeds the operator is actually showing build up an identification; unwatched cameras at most raise
motion alerts if analytics are unlocked. A looped feed shows the recorded frame, not the room.

## Buildings (`src/sim/map`, `src/sim/maps.ts`)

Each building is a `MapSource` (`map/meridian.ts`, `map/ashcombe.ts`, `map/northgate.ts`): rooms,
outdoor areas, doors, cameras, props, vents, sensors, stairs and lift, entries, docks, light
groups, plus what the simulation must not hard-code: staff, dark rooms, police arrival, the vault
door, room and zone, lift zones, the recorder zone, zone names, which cameras a desk starts on
(`deskFeeds`) and which ones a careful operator keeps up (`choke`, `rotation`) or a title-screen
tour shows (`showcase`). Every building uses the same 52 × 31 grid per floor and the same power
and alarm zone ids, so grid indexing and the zone tables stay global. `buildFrom(source)` turns
a source into a `GameMap`; `registerMap(id, build)` adds it; `getMap(id)` builds each building
once. A `Sim` holds its own map (`cfg.mapId`, the bank when absent), so server rooms on different
buildings never share one. The browser plays one match at a time and its renderers read the
*active* map, which a new `Sim` sets, and which the planner, lobby and title screen set before
drawing a building. `MAP_LIST` (`maps.ts`) is what the client lists. Online rooms carry `mapId`
in their settings and the `start` message names the map.

## The pre-shift plan (`src/sim/prep.ts`)

A `PrepPlan` is the starting wall, door modes and equipment (`sensor`, `mat`, `decoy`,
`reinforce`) placed on the plan. `prepLimits(cfg)` gives the points budget and lock capacity,
`checkPrep` validates a plan (the planner shows it live), `placementError` says whether a spot is
allowed, and `applyPrep(sim, plan)` applies it when the `Sim` starts (an invalid plan is refused
with a logged notice). Sensors work like the map's own; a mat raises an alert with the position of
whoever steps on it, usable like any contact; a decoy enters a crew's knowledge as a camera when
they see it (a tapped recorder reveals it); a reinforced door takes twice as long to force, drill
or hack (the vault door 1.5 times). The operator view lists them (`OpView.deploys`); mats are
never in the crew view.

## Night events (`src/sim/events.ts`)

When `cfg.randomEvents` is set (Quick Play), a seeded schedule of events: storm, utility dip,
staff working late, courier at the dock, false alarm, phone line down. They start no earlier than
25 seconds in, never overlap, log what they do and show in `OpView.conditions` while active.

## The crew AI (`src/sim/crew`)

Utility-based, team-level planning with per-member execution. No behaviour scripts, no random
walks, no access to the operator's inputs.

- **Knowledge** (`knowledge.ts`). Everything the crew knows is filled from perception: cameras a
  member has laid eyes on (or the scout found with the lens detector), doors whose readers they
  saw, robots, staff and police in line of sight, alarms they can hear, lights over their heads.
  After the technician taps the recorder, which feeds are being watched. Beliefs go stale.
- **Memory of the operator** (`memory.ts`). A bounded profile: per-camera "watched" scores,
  per-door lock tendencies, robot blocking, response latency, responsiveness, lockdown vs. alarm
  preference, generator use, police latency. Updated only from observable consequences (a door
  locking soon after they crossed a camera, sirens soon after an exposure) as exponential moving
  averages, capped at 64 keys per map, decayed between nights, sanitised on load. It is saved with
  the player's profile, which is how crews in Endless Night and the later campaign nights know you.
- **Planning** (`team.ts`). The leader scores each entry by believed route risk (camera coverage
  weighted by how watched each camera is believed to be, light, sensors, robots, staff) plus time
  lost at doors, and scores optional preparation (cut power, tap the network, loop specific
  cameras, cut the phone, crack the manager's safe for a keycard, a diversion) by marginal value
  against the operator profile. A softmax picks the plan, so a different operator gets a different
  crew. The debrief prints the plan and the reasons in plain language.
- **Execution.** Phases (staging, prep, objective, extract, abort) with tasks assigned by role:
  leader drills the vault, technician hacks and loops, scout crawls vents and spots cameras,
  infiltrator walks in on a badge, distractor makes noise. Members re-plan around doors they find
  locked, hold rally points while others work, coordinate over the radio (which the operator can
  jam), race the police when the scanner tells them the ETA, extract early once sirens start, and
  abort on heat, police inside, half the crew lost or the clock. Difficulty sets reaction time,
  caution, aggression, how fast the crew adapts, its abort threshold, how deterministic its plan
  choice is (softmax temperature) and action speed. It never grants knowledge.

**Styles and coordination.** Each night's crew has a style (`ghosts`, `smash`, `insider`, `balanced`)
chosen from its make-up, nerve, the difficulty and the mission, or forced with `cfg.ai.style`; it
shifts how they weigh exposure, noise, heat and time. On top of the planner: a coordinated feint
(the team waits off camera while a distractor sets something off on the far side, then moves),
split routes so one lockdown cannot stop everyone, a lookout who calls out staff and robots so the
others hide (hiding halves identification and staff spotting range), re-planning around
shutters, closed vents, lockdowns and darkness, reading the operator's visible moves, dropping the
take when police close in, and propping the vault door against the time lock. Everything still
comes from what the crew knows.

The AI is measurable: `tests/sim.test.ts` checks it completes a heist unopposed, is deterministic,
only knows what recon gave it, plays every campaign mission against the scripted operator without
errors, carries habits between nights, and that a camera believed watched raises route cost.
`npm run sim:headless` runs batches for balance.

**The scripted operator** (`opbot.ts`) plays from the operator view only, at human command rates.
It covers an empty operator seat in multiplayer, runs crew practice, and is the opponent in the AI
tests.

## Role views (`views.ts`)

`operatorView` and `crewView` are the only things clients receive. The operator view contains feeds
and what is visible on them, door and system state, tracks (tagged people), alarms, police, the
event log and objectives. The crew view contains the crew, its beliefs about cameras, doors and
lights, people it has seen recently, its radio, exposure (on camera, light level, noise), the
actions in reach and the objective. Neither view carries the other side's hidden state, which is
what makes the server authoritative and cheating structurally hard.

## Scoring and progression (`scoring.ts`, `client/lib/store.ts`)

Objectives are evaluated live and at the end. The result has a rating (S, A, B, C or D), score, XP, detection
and response statistics, what the crew did and learned, the plan, a timeline and the most watched
feeds, and the **night replay** (`sim/replay.ts`). The replay is recorded by the simulation itself,
one frame a second: every person and robot (floor, position in tenths of a tile, flags for loot,
tagged, detained, gone) and every door as one character, plus marks for each alert and each operator
action as they happen (repeats folded together). It costs nothing at runtime, never touches the
random number generator, and a whole night is 20–40 KB of JSON (3–5 KB compressed). Because it shows
the truth for both sides it only leaves the simulation inside the final result. The client saves profile, settings, campaign records, unlocks, Endless Night state, match
history and the crew's memory of you in `localStorage`, versioned and validated on load so a
corrupted save cannot break the game. There is no account system and no database; the server keeps
a JSON-lines log of finished online matches.

**Commendations and career** (`client/lib/commendations.ts`, `client/lib/store.ts`). A commendation
is a pure rule over the night just finished (its `MatchResult`, the side and mode it was played
in) and the saved record; `newlyEarned` returns the ones a night adds. `recordResult` folds each
finished night into the save's career totals once (recording the same result twice does nothing)
and stores what it earned with the time. A save written before these existed has its totals
rebuilt from the campaign records and history it holds and is awarded what that record already
earns.

## The client (`src/client`)

React 19 for panels and screens; everything that moves is drawn on canvas outside React.

- **CCTV** (`render/cctv.ts`, `game/feeds.ts`). Each feed is a perspective render of the simulated
  building from that camera: walls, doors, props, lights and people come from the same state the
  simulation uses. A painter's-algorithm renderer with a per-camera cached scene: floors with
  per-room materials, seams and painted lines, ceilings with light fixtures for each light group,
  additive pools of light under lit fixtures, soft contact shadows under props, per-room wall
  colours, glowing screens and exit signs. Night vision, thermal, interference, compression and
  scanlines are post effects.
  - **Light.** A lighting group has one level in the simulation (on, off, brownout); the renderer
    adds where that light actually lands. `illumOn` bakes a field per floor from the ceiling
    fixtures of each group (inverse-square-like falloff summed over the group's fixtures,
    normalised to the group's brightest tile, with corners dulled), about 0.5 to 1.15. It scales
    the shade of floor runs (split wherever it changes by 3 %), walls, ceilings, whole props and
    doors at scene build, and people every frame (interpolated between tile centres so nobody
    pops as they walk). `lightTints` gives each group a lamp colour by its rooms, and the ambient
    term is blue, so lit rooms read warm or cold and unlit ones read as night. Wall bases are
    merged into runs and darken the floor beside them; prop shadows and people's shadows lean
    away from the nearest fixture of their own group. None of it feeds back into detection, which
    still uses the group's level alone.
  - **The 3D engine** (`render/gl.ts`, WebGL2). The high-detail picture. It takes the same scenes
    (built "raw", without the light field folded into their shade) and turns them into triangle
    meshes: opaque geometry, an alpha layer (wall-base and ceiling shade, furniture shadows,
    painted lines, the lines and bands the canvas renderer draws on faces) and glass; doors,
    status lamps and people are rebuilt each frame. A 52 × 31 light-map texture is filled every
    frame from the lighting groups' levels, lamp colours and the baked falloff, and sampled per
    pixel a little into the room from each surface, so light never leaks through a wall face.
    The fragment shader adds procedural materials by a per-vertex material id and, on polished
    floors, a highlight and the mirrored scene (drawn first, upside down, at half size). The
    result goes through bloom and a camera shader (lens, fringing, grain, scanlines, vignette,
    infrared, thermal, interference, compression) and is copied onto the feed's own 2D canvas,
    where rain, tags and the on-screen text are drawn as before; hit boxes are projected on the
    CPU and passed through the same lens formula. One shared context serves every feed. The
    engine starts "probing": the main monitor's first frames are timed end to end, and it either
    becomes "ok" or gives up for the session, after which `renderFeedGL` returns null and callers
    use `renderFeed`. A frame is re-timed every so often, and context loss also falls back.
  - **Models** (`render/mesh.ts`, `render/props.ts`). Each prop is built once per scene as flat
    faces in its own frame (across its front, into its depth, up), mapped onto its map footprint
    and turned to face its room: a long side for oblong props, the back to a wall for square ones.
    Primitives are boxes, profiles swept across the prop (car bodies, sloped desks, reclined
    backrests) and prisms (pots, pipes, the tank); every face keeps an outward normal for culling
    and a fixed key light. Details ride on a parent face as decals (screens, wheels, handles,
    lamps), painted straight after it and culled with it. A model is sorted against walls and
    people as one object, and inside it faces are painted by support level (what rests on a desk
    after the desk, while the camera looks down) then far to near. Long runs (counters, shelving,
    the deposit wall, racks) are cut into tile-sized modules, and shelving into the halves either
    side of its spine, so a person sorts against the part beside them. Small parts are left out of
    thumbnails, models wholly outside the view are skipped, and faces carry a warmth for thermal.
  - **People and robots** (`render/figures.ts`). Jointed figures rebuilt each frame from an actor's
    view state: gait from moving, running and keeping low; kneeling, reaching and overhead poses
    from the action in progress; outfits by role; bags in the hands; a torch in the right hand. The
    torso is a hull of rounded-rectangle sections stacked from hips to shoulders, limbs are
    six-sided prisms (four when the figure is a few pixels tall), heads are stacked rings. Faces
    are culled and sorted per figure, shaded by a key light, their edges sealed with a hairline of
    their own colour, and the hit box for tagging is the projected figure.
  - **Doors** (`render/doors.ts`). Every door is a 3D model built twice, shut and open, and the
    renderer shows whichever matches what the operator's view says (a glass door is open only
    while someone is in the doorway; a shutter is up only once it has stopped). Each has a frame,
    a lintel flush with the wall on both sides, and its own leaf: swinging doors in wood or steel
    with kick plates, vision panels, levers or a panic bar on the inside of exits; sliding glass
    with aluminium rails; lift doors with a floor indicator; a roll-down shutter in guide
    channels; a sectional garage door that rides up under the ceiling; and the vault's round
    door, which swings out on its hinge when open. The side a door opens to (the street, the
    landing, the vault antechamber) comes from the map. Card readers and lift call buttons sit on
    the wall beside the latch, or the hinge where the latch side has no wall, and their LED shows
    the door's mode. Door faces take the brighter light of the two rooms they join.
  One shared animation loop (`FeedLoop`) draws every visible feed, interpolates people between the
  last two snapshots, caps resolution and frame rate for thumbnails, spreads the thumbnails over
  the frames between their draws (oldest first) so no frame paints the whole wall, and enforces a
  bandwidth budget (more or heavier feeds lower picture quality). Click hit-boxes come from the
  same projection, so tagging is clicking the person you see. Screens mounted with the desk get a
  power-on time from the loop (main monitor first, then along the wall) and draw a tube coming on
  over the picture until it has passed; the workstation shows a title card for the same moment.
- **Rigged characters** (`render/characters.ts`). A character file (`public/characters/*.rhc`,
  written by `tools/bake_character.py`) is a header, 28-byte vertices (position, normal, uv, four
  joints, four weights), indices, a JPEG, and per clip a block of 3x4 skinning matrices, one per
  joint per frame. `parseCharacter` reads it; `samplePose` blends two frames of a clip into a
  palette; `stanceOf` maps what an actor is doing to a clip. The engine draws each character with
  its own program (`SKIN_VS` with the scene's fragment shader, as material 14): one palette upload
  and one indexed draw per character per pass. Poses come from the clock alone, so every screen
  showing someone in a frame agrees. The figure from `figures.ts` is still built for each person:
  it gives the click box and the shape of the cast shadow, and is what is drawn until the file
  has loaded.
- **The scanner and the crew's reading** (`sim/views.ts`, `game/Intercept.tsx`). `operatorView`
  adds `radio` (from `sim.crewMsgs`, kind `radio` only, clear text for tagged speakers and noise
  otherwise) and `crew` (`CrewTeam.readLevel` in steps of 0.05 and `stance`; null when no crew
  member is AI). `crewRead` turns that into a word and a level; `heldRead` keeps the word from
  flickering. `CrewTeam.reword` varies repeated lines by count, so it draws nothing from the RNG.
- **The shift's beats** (`game/moments.tsx`). `momentsBetween(prev, next)` is a pure function of two
  operator views: it returns what is worth calling out (a new track, a rise in `detainedCount`, the
  vault door, the recorder, police, an alarm zone, an objective changing state, a new condition).
  `MomentBanner` keeps the queue and shows one at a time; `deskMood(view)` picks the desk's
  lighting. Nothing here reads the event log's text, and nothing is sent over the network for it.
- **Title screen** (`screens/AttractMonitor.tsx`). `AttractDemo` runs a campaign night in the
  browser with the crew AI and the scripted operator (`sim/opbot.ts`), skipping the quiet minute
  before the crew comes in and starting another night a few seconds after each ends. Its director
  scores every camera by who it sees (`feedSees`) and how well they are framed, cuts only for a
  clearly better picture and never faster than its minimum hold, and tours the building when
  nothing is in view. The monitor renders that camera with `renderFeed`, people placed between
  the last two ticks.
- **Schematic** (`render/schematic.ts`, `game/MapPanel.tsx`): floor plan with live door, light and
  sensor state, camera cones and tracks; zoom, pan, pinch, select, robot targeting.
- **Workstation** (`game/Workstation.tsx` and panels): CCTV wall, schematic, inspector, control
  deck (doors, power, alarms, robots, police and comms, network and badges), event log, objectives.
  Resizable split, three layouts, keyboard shortcuts. **Follow** (`game/follow.ts`): with a tagged
  intruder selected, the main monitor cuts to whichever feed on the wall has them; when none does,
  it tries cameras off the wall that cover where the track puts them or, once the track goes stale,
  where they were heading, one camera at a time. It uses only what the operator has (the feeds,
  the track, the camera plan and the doors as the view shows them), and taking the monitor ends it. Alerts appear in the top bar, never over the
  monitor; repeats of the same alert merge into one line with a count, and clicking it puts the
  camera that saw it on the monitor. Under 860 px it becomes a tabbed phone layout with a bottom bar
  and swipe between cameras; there the newest alert is one tappable line over the monitor's title.
- **Debrief** (`screens/Results.tsx`, `screens/ReplayPanel.tsx`, `render/replay.ts`): stats,
  objectives, the crew and their plan, and the night replay on the floor plan: play at 4, 8 or 16×
  or scrub, follow the crew between floors, crew trails, door states, pings where alerts fired and
  where the operator acted, a timeline with every mark and buttons for the key moments.
- **Crew screen** (`crew/CrewScreen.tsx`, `crew/crew.css`, `render/tactical.ts`): the tactical
  map is an architect's plan at night, drawn only from the crew view: walls with a drop shadow,
  floors tinted by how secure the room is and by what the crew believes about its lights,
  furniture outlines, icons for stairs, lift, vents, exits and interactables, door glyphs by
  belief, camera cones clipped by walls, soft-edged fog over what nobody on the crew sees, noise
  rings, the route, role tokens. Every label goes through one layout pass with priorities (crew
  names win), so nothing overprints. Around it: phase tracker, heat meter, stealth panel, team,
  kit, objective, radio with quick phrases, context actions, pings. On phones the side panel is a
  bottom sheet.
- **Audio** (`lib/audio.ts`): procedural WebAudio, no sample files: UI clicks, relays, static,
  alerts, radio, sirens, police, ambience, and an adaptive score. The score is generative: a D minor
  loop (pad and sub bass always on, notes scheduled a fraction of a second ahead of the audio clock)
  whose layers come in as the night's tension rises: a heartbeat pulse, ticking hats, an arpeggio,
  chord stabs, faster tempo, and a rising swell when things take a turn; stray bells when the
  building is quiet. Tension (`lib/tension.ts`) is worked out from each side's own view: for the
  operator, motion, sightings, tracks, alarms, police and someone on camera carrying loot; for the
  crew, exposure, heat, alarms and police. Rises are quick, falls are slow.
- **Accessibility.** Every screen has one `main` and one `h1` (visually hidden on the two play
  screens), text meets WCAG AA contrast (4.5:1) on every panel colour, scrollable logs are
  focusable, controls are real buttons with names, the camera wall and schematic have text
  equivalents (event log, inspector, door list, objectives), and reduced motion is a setting.
  The canvases themselves are not described to screen readers beyond those panels.

## Accounts (`src/server/accounts`, `src/client/account`)

HTTP endpoints next to the game server: `/api/account/` (register, login, logout, me, save get and
put, delete) and `/api/leaderboard/` (submit, read). Passwords are hashed with scrypt and a
per-user salt and compared in constant time; an unknown name costs the same as a wrong password.
Session tokens are 32 random bytes, sent as `Authorization: Bearer`, stored as SHA-256 hashes,
valid 30 days. Logins and sign-ups are rate-limited per address and per name; saves are capped in
size and depth and refuse `__proto__`-style keys; saves carry a version, and a stale write gets
409 with the cloud copy. CORS follows `ALLOWED_ORIGINS`. Storage is an interface with a JSON file
store (atomic writes under `HEIST_DATA/accounts`) and a Postgres store used when `DATABASE_URL` is
set (tables created on start, parameterised queries; the API answers 503 and retries while the
database is down, and rooms are unaffected). Leaderboards keep each account's best per board
(`mission.<id>`, `endless`, `xp`), clamped to plausible ranges.

The client (`account/sync.ts`) pushes the save after changes (debounced, retried offline), offers
cloud / this device / merge when they differ (`merge.ts`: best of each night, union of unlocks
and commendations, the higher XP and totals), and re-submits leaderboard bests when they change.
A rejected session signs out without touching the local save.

## Multiplayer (`src/net`, `src/server`, `src/client/net`)

**Server-authoritative.** The server runs the `Sim`. Clients send intents (`op`/`crew` commands)
and receive role views; nothing the client says is trusted beyond "this player asks for X".

**Protocol** (`net/protocol.ts`). JSON messages tagged `t`, versioned (`PROTOCOL_VERSION`). A
client's message is at most 8 KB once parsed, and the socket refuses frames over 16 KB. Every incoming message is parsed and rebuilt by a sanitiser with checked types and
ranges before it reaches the room; names are cleaned, codes normalised, settings clamped.

**Rooms** (`server/room.ts`). Five-character codes from an unambiguous alphabet. The first player
is host; seats are the operator plus the crew roles for the chosen crew size; empty seats are
filled by AI. The host sets the rules and starts once everyone is seated and ready; a five-second
countdown cancels if anyone stands up or drops. When the match ends, everyone gets the result for
their side, night replay included, and the host can reopen the lobby for a rematch.

**Synchronisation.** The room steps the simulation in real time and sends each player their role
view after every step. Only top-level keys whose content changed are sent (compared as JSON), and
the event log / radio are sent incrementally from a per-player cursor; a full snapshot is sent on
start and on reconnection. Clients merge deltas and interpolate positions between the last two
snapshots, so movement stays smooth at any frame rate and under latency. Commands are
acknowledged with the same result object single-player uses, and the acting player gets an
immediate snapshot so the effect shows without waiting for the next tick.

**Disconnects.** A crew player who drops is taken over by the crew AI at once and handed back on
reconnection. A missing operator is covered by the scripted desk, and the crew hears that the
console went to automated monitoring. Tokens issued on join let a reloaded page or a phone that
changed networks reclaim its seat (`hello` with token → full resync). Lobby players gone for a
minute are removed; rooms empty for two minutes are closed.

**Abuse limits.** WebSocket upgrades only on `/ws`, optional origin allow-list, 16 KB frame cap, a
token-bucket rate limit per socket (burst 60, 40 messages/s), heartbeat pings, a room cap
(`HEIST_MAX_ROOMS`, default 150) and 6 players per room.

**Measured traffic.** Snapshots go out at the simulation rate (10 per second). Times in views are
absolute (`at`, compared with the view's `t`) rather than "seconds ago", so entries that did not
change are not resent, and the crew's route is sent whole only when it is re-planned. The server
compresses messages (permessage-deflate with a shared window). `npm run mp:bots -- --seconds 45`
against a local server: about 14 KB/s of JSON to the operator and 8 KB/s to each crew player before
compression, under 1 KB/s each on the wire. The e2e multiplayer test also passes with
`SIM_LATENCY_MS=150` (the server delays every outgoing message by 150 ms, so 300 ms round trip).

## Testing

| Layer | Where | What |
|---|---|---|
| Simulation and AI | `tests/sim.test.ts` | map integrity, pathfinding, line of sight, every building system, detection rules, crew AI behaviour, memory, determinism, every campaign mission, scoring |
| CCTV models | `tests/models.test.ts` | every prop builds finite geometry with unit outward normals inside its footprint, faces its room, long runs split into modules, the counter has its glass; figures stand on the floor in every pose, torch only with free hands; every door builds shut and open, opens the right way (exits to the street, the lift to its landing, the vault into its antechamber), and every badge door has a reader on a real wall |
| Commendations and career | `tests/commendations.test.ts` | every rule from real match results, career totals folded once per night, old saves migrating and earning what they already qualify for, unknown ids dropped on load |
| Light field and title screen | `tests/presentation.test.ts` | the light field stays in range, falls off between lamps, dulls corners, is cached; every group has a lamp colour; the director plays a real night on five fixed seeds, never cuts faster than its hold, keeps the crew on screen most of the time and hands the renderer only who that camera sees |
| Buildings | `tests/maps.test.ts` | every building builds; every room reachable from every entry; doors join two places; cameras inside and seeing floor; entries reach the objective; camera lists cover every camera; whole nights on each with the scripted operator at three skills |
| Crew AI | `tests/ai.test.ts` | styles differ measurably; feints happen before a watched choke point; routes split; the lookout's warning makes members hide; locked routes are re-planned; night events |
| Pre-shift plan | `tests/prep.test.ts`, `tests/planner.test.ts` | each deployable does what it says; invalid plans refused; the planner's coverage, placement and auto-plan, accepted by the simulation on every building |
| Accounts | `tests/accounts.test.ts` | routes on a real server against the file store (and Postgres when `TEST_DATABASE_URL` is set): sessions, conflicts, limits, CORS, leaderboards, no hashes in responses; the client merge and sync engine |
| Follow | `tests/follow.test.ts` | cameras covering a spot (nearest first, not through walls or onto the other floor), cuts to the wall feed that has the intruder, hands off to off-wall cameras one at a time with a cooldown, lets go of an untracked intruder |
| Server and protocol | `tests/server.test.ts` | seating, start rules, settings, role separation, deltas, command authority, AI takeover and hand-back, bot operator to a result, rematch, hostile input |
| Browser end to end | `e2e/` | production build behind the real server: menus and saves, a full operator night on desktop and phone, a two-device online match through results and rematch, crew practice, two tabs of one player; fails on any console error; checks every screen has one `h1`, one `main` and no skipped heading levels |
| Load and network | `scripts/mp-bots.ts` | many rooms of headless players, reconnection, bandwidth and latency |
| Balance | `scripts/headless.ts` | batches of AI-vs-AI matches per mission and skill |
