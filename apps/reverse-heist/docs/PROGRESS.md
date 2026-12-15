# Progress

**Current milestone: 21, the trailer.** Milestones 1 to 20 are complete. Validation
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
| 13 | Presentation and depth: CCTV lighting, rebuilt characters, live title screen and shift start, crew map overhaul, commendations and service record | Done |
| 14 | Two new buildings and a second campaign chapter, the pre-shift planner, Quick Play, smarter crews and scripted operator, night events, accounts with cloud saves and leaderboards, a redesigned front end | Done |
| 15 | A 3D engine for the camera feeds (per-pixel light, materials, reflections, bloom, lens), digital zoom, weather on the feeds | Done (results below; its speed on a real graphics card is not verified, see Not verified) |
| 16 | A title screen with the building's cameras as its backdrop, the shift's beats called out on the desk, alarm lighting, a lock-on when you tag, cast shadows in the 3D engine | Done (the shadows, like the rest of the engine, are checked in screenshots only: see Not verified) |
| 17 | Rigged, textured, animated characters in the 3D engine (burglar, cleaner, IT technician, manager, police), made with Meshy and baked to a compact format | Done (seen in screenshots in every camera mode; their speed on a real graphics card is not verified) |
| 18 | Stills from the cameras at each turning point of a shift and a generated front page on the debrief; modelled cars and vans in the 3D engine | Done (the vehicles, like the engine, are checked in screenshots only) |
| 19 | A title screen that leads with the next thing to do, first-night coaching that lights the control in use, the Daily Shift with streaks and a daily leaderboard, results that can be shared | Done |
| 20 | A radio scanner that plays the crew's chatter for tagged intruders, the crew's reading of the desk in the top bar, callouts when they go loud or to ground, a bonus for winning unseen | Done |
| 21 | A trailer made from the game itself (`tools/trailer/`): real nights filmed from the game's cameras by the 3D engine, the real desk filmed frame by frame, the debrief's front page, an original synthesised score, opening on the Jovian Games ident; published at `/trailer/` with a player and a Download button, streamed in byte ranges | Done (the score was checked by measurement, not by ear: see Not verified) |

## Completed features

**The crew has a voice** (`sim/views.ts`, `game/Intercept.tsx`). The crew AI has always talked to
itself over the radio (the plan, a door that is locked, a breach, a feint being called, police
seen, "they know") and has always kept a running estimate of whether someone is working against
it, changing how it works once it is sure. None of that reached the desk, so its cleverness and
the consequences of the operator's own actions were invisible. Now:

- **The scanner.** The operator's view carries the last few lines said over the air. A line from a
  tagged intruder comes through in clear, under the name the desk knows them by, over the foot of
  the main monitor; a line from anyone untagged is noise of the same shape, and its words never
  leave the server. What a player types or pins is not picked up. A line takes just under a second
  to arrive and stays 18 seconds. Tagging now has a second pay-off.
- **The crew's reading.** The top bar shows how far the crew believes someone is against it:
  Unaware, Wary, Onto you, and then what it did about it, Lying low or Going loud. A rise shows at
  once; a fall only after the higher reading has stood eight seconds, because their suspicion
  fades within seconds of whatever raised it. Going loud and lying low are called out as beats.
- **Winning unseen.** Five points for a night won with someone in custody and a crew that never
  reached certainty or changed its plan. With the reading on screen this makes two ways to play:
  shut the building in their faces, or stay quiet until the police are at the door.
- **Less repetition.** Lines a crew says again and again (an alarm, a reader, a locked door, a
  breach, police) are worded differently after the first time, chosen by a count and not the
  dice, so nights play out exactly as before.

**The front door** (`screens/Menu.tsx`). The first row of the title screen is the one thing to do
next. Someone new sees "Start your first shift", which goes straight into night one with no
campaign list, briefing or planner in the way. Someone part-way through sees "Continue" and the
next night. The Daily Shift is the second row; the other ways to play (Campaign, Quick Play,
Endless Night, Multiplayer) are a line each beneath.

**First-night coaching** (`game/Guide.tsx`). The training card that sat in a corner of the desk
is a strip across its top: five steps, one at a time, each a plain instruction ("Find the
intruders and click them") with the control it is done with ringed on the desk (the wall, the
main monitor, the Police & Comms tab, the schematic, the police countdown). A step still
completes from what happens in the simulation. Hide training turns it off.

**The Daily Shift** (`sim/daily.ts`, `lib/daily.ts`). One night a day, the same for everyone: the
UTC date alone decides the building (they take turns), the size of the crew (three to five), what
they are after and the seed. It is played at one difficulty whatever the player's setting, with
no planner, and opens once the first night of the campaign has been played. This browser keeps
the best score of each recent day and a streak of consecutive days, shown on the title screen
with the time until the next night. With an account, the day's best score goes on that day's
leaderboard (`daily.YYYY-MM-DD`), which the server opens for its own day and the day after and
keeps readable for a fortnight. The streak is kept beside the save, not in it, so it belongs to
the device.

**Sharing a night** (`lib/share.ts`). The debrief's Share result button hands a few lines to the
phone's share sheet, or copies them on a computer: what was played, how it ended, a square per
intruder (held, away with the take, seen, never identified), the morning paper's headline and
where to play. A Daily Shift adds its number and the streak.

**The night on camera** (`lib/evidence.ts`, `screens/Evidence.tsx`). During a shift a still is
taken from a camera at each beat one can show: an intruder tagged, someone in custody, the vault
door open, police on site, and the last frame of the night. The camera is one the desk is
watching that shows the beat (the person tagged, an officer, the vault), the main monitor for
choice; the still is drawn at 640 by 360 for the purpose, not copied off a screen, a moment after
the beat so a tag's brackets have closed. At most eight are kept (four tags). The debrief opens
with the next morning's front page of The Morning Ledger: a headline, a deck and three or four
sentences written from the result alone (who was held, what left the building, how fast the
first intruder was picked out, whether police were called and on what kind of call), led by the
still that tells the night best (an arrest for a win, the open vault for a loss). Below it the
stills, each of which opens larger. Nothing is saved: the reel lasts one shift and its debrief.

**Modelled vehicles** (3D engine; `public/props/`). The cars and vans in the car parks, on the
street and at the loading bays are Meshy models (a saloon, a hatchback, a panel van; about 4,700
triangles and a 512-pixel texture each, 160 KB a file), baked by the same tool as the characters
in a prop mode: one joint that never moves, length along X. Each built vehicle names the model
that may stand in for it, where it stands, which way its nose points and its paint; the engine
draws the model there with the paint laid over its pale bodywork, and rebuilds scenery made
before a model arrived. A car keeps its proportions; a van is fitted to its bay and to the
height the built van has.

**Rigged characters** (`render/characters.ts`, `tools/bake_character.py`, `public/characters/`).
In the 3D engine the people on the feeds are modelled characters: a burglar in a balaclava with a
backpack, a cleaner in teal coveralls, an IT technician, a manager in a suit and a police officer
in a high-visibility vest, each about 6,300 triangles with a 1,024-pixel texture and a 28-joint
skeleton. They walk, run and stand idle; burglars also sneak in a crouch and squat over their
work at a safe or a vault door. A change of animation is cross-faded. One burglar model plays
the whole crew, told apart by build and by a shade of kit (charcoal, navy, olive, pale grey,
near black). Loot bags are still drawn beside whoever carries them. The characters are lit from
the lamp nearest them, cast shadows, show in infrared and thermal, and are mirrored in polished
floors like everything else.

The models were made with Meshy on the owner's Pro account: a reference picture from a text
prompt, a low-polygon model from the picture (`meshy-t2.5` geometry, `meshy-n1` texture, T-pose),
Meshy's rig (the Mixamo skeleton) and clips from its animation library. `tools/bake_character.py`
turns the downloaded glTF files into the game's own format: the mesh in the game's axes, a JPEG
texture, and for every clip one skinning matrix per joint per frame at 15 frames a second, so the
browser does no skeleton maths. The burglar's clips are carried over to the other four
characters joint by joint at bake time, which is why only the burglar needed animating. Each file
is 360 to 540 KB (2.1 MB for the five). They are fetched once the engine has shown it can run
on the machine, so a machine on the canvas renderer never downloads them, and the figures built
in `figures.ts` stand in until a file arrives. The canvas renderer keeps those built figures.

**The title screen** (`screens/Menu.tsx`, `screens/front.css`). The building's cameras fill the
screen: the live night the title screen always showed in a small monitor is now the backdrop,
under a shade that keeps the left of the picture dark enough to read on. Over it: the name, the
four modes in large type (arrow keys move between them), the desk's links in a row, the operator
and account at the top, the newest update folded into one line that opens the notes above it, and
the camera's caption (building, camera, clock, what the crew is doing) bottom right. On a phone
the cameras are a banner across the top with the name on its lower edge. The backdrop is drawn at
no more than 960 pixels wide and brightened inside its own canvas.

**The shift's beats** (`game/moments.tsx`). Tagging an intruder, someone taken into custody, the
vault door opening, the recorder going down or coming back, a fire alarm, police called (with
their ETA) and arriving, an alarm zone sounding, an objective completing or failing and a
condition of the night beginning are each called out once in a banner over the monitors, queued
when several land together. They are read off the difference between two views of the night, so
they are the same in single player and online. The desk's light follows the building: red strips
down its sides and a line under the top bar while an alarm sounds, amber once the vault is open or
the recorder is down, blue and red when police are on site; steady, not pulsing, with motion
reduced. A new tag locks on: the brackets on the feed start wide and close on the figure.

**Cast shadows** (3D engine). People and robots cast shadows on the floor from the two lamps
nearest them, the nearer the stronger, so a shadow swings round as someone walks under a lamp;
the light on a figure comes from that lamp too. Lamps that are off cast nothing.

**The 3D engine** (`src/client/render/gl.ts`). With Picture quality set to high detail (the
default), the camera feeds are drawn by a WebGL2 engine instead of the canvas painter: real depth,
light worked out per pixel from a light map of the floor (each lighting group's level times the
falloff from its fixtures, so a room whose lights you switch off goes dark exactly as before),
surface materials (veined marble with joints, carpet, vinyl, raised floor, concrete, steel plate,
asphalt that turns slick in rain, plaster with a dado and skirting, painted blockwork, facade
glazing, ceiling tiles), the room mirrored in polished floors, soft shade where walls meet floors
and ceilings and under furniture and people, smooth edges (4× multisampling on the main monitor),
and a camera pass: glow from lamps and screens, lens distortion, colour fringing, grain,
scanlines, vignette, infrared and thermal. Each camera also sets its own gain: a dim but lit
room (the car park, the vault corridor) is opened up and gets noisier, and the gain lags a change
in the light; a room with its lights out is left dark, so night vision is still the answer there.
Labels, tags and clicks follow the lens. The canvas
renderer is still there as the Performance picture and as the fallback: the first frames on the
main monitor are timed, and a machine that cannot keep up (no graphics acceleration) goes back
to it for the rest of the session. `?gl=force` and `?gl=off` in the address override the choice.

**Digital zoom and weather.** The main monitor zooms to 3× (Z, the mouse wheel or the Zoom key)
and the picture can be dragged around within the camera's own view; it changes only what you
see, not what the camera detects. During a storm, outdoor cameras show rain and lightning.

**Buildings.** Three buildings, each a full two-floor map on the same grid: the **Meridian Trust**
bank (the original), the **Ashcombe Auction House** (an open saleroom with the stairs and lift
opening onto it, a loading dock with its own roller door, a basement strongroom; 30 cameras, 46
doors) and the **Northgate Data Exchange** (46-metre spine corridors, heavy doors, rack aisles in
the data halls, an escrow vault; 32 cameras, 41 doors). Every building supports both objectives
(the vault and the data core). The simulation reads everything building-specific from the map:
staff, dark rooms, police arrival, the vault door and zone, lift zones, the recorder, which
cameras a desk starts on and which ones the scripted operator watches.

**Campaign chapter two.** Four more nights, two per new building: Sale Night and Paddle Numbers
at Ashcombe, Cold Aisle and Escrow at Northgate, each with its own briefing, intel and objectives.
The campaign screen groups nights into chapters by building with a plan of each.

**Pre-shift planner.** Before a night (from the briefing, Quick Play or Endless), a full-screen
planning stage on the building's floor plan: build the camera wall (4, 6 or 9 feeds, picked on
the plan or from a list, with coverage, watched ways in and blind rooms shown), set each door's
starting mode within the lock capacity, and spend a points budget on equipment placed on the
plan: motion sensors, hidden pressure mats that pinpoint whoever steps on them, decoy cameras
that crews believe and waste kit on, and door reinforcement (forcing, drilling or hacking takes
twice as long; the vault door 1.5 times). Intel lists the likely ways in. Undo, reset and an
auto-plan; the last plan for each night is remembered. "Start shift" on the briefing still goes
straight in. Planned equipment shows on the in-game schematic.

**Quick Play.** One night in any building with the rules you choose: difficulty, crew of 2 to 5,
the vault or the data core, shift length, and random night events on or off.

**Smarter crews.** Four crew styles chosen per night (ghosts: patient and quiet; smash and grab:
fast and loud; insider: badges and cover; balanced). Crews stage coordinated feints (they wait off
camera while a distractor sets something off on the far side, then move), split their routes so
one lockdown cannot stop everyone, post a lookout who calls out staff and robots so the others
hide, re-plan around shutters, closed vents, lockdowns and darkness, read what the operator does
(ghosts lie low, smash crews go all in), drop the take when police are on them, and prop the vault
door so the time lock cannot seal anyone in. Decoys enter their knowledge as real cameras; a
tapped recorder reveals them. Staff now hear loud crew work nearby and report it. The scripted
operator (crew practice, online without a human operator, the title screen) uses far more of the
building: locks on the routes to the objective, vents, robots, shutters, the vault lock, lights,
radio jamming, sensors and mat leads.

**Night events.** Seeded random events in Quick Play: a storm (outdoor cameras flicker, rain
covers footsteps), a utility dip, staff working late, a courier at the dock, a false alarm, the
phone line down. Active ones show in the workstation's top bar; they never overlap and never
start in the first 25 seconds.

**Debrief notes.** The debrief adds how the night went (the turning points, marked good or bad
for your side), the crew's style, bonuses earned and lessons for next time.

**Accounts, cloud saves and leaderboards.** Sign up with a username and password (no email or
other personal data) and your progress follows you between devices. Saves sync after each change
and work offline; when two devices disagree you choose the cloud copy, this device's, or a real
merge (best of each night, all unlocks and commendations, the higher XP and totals).
Leaderboards for every campaign night, the deepest Endless night and career XP, with your rank.
A "What's new" panel on the title screen lists updates and marks unread ones. Server side:
scrypt password hashes with a per-user salt, hashed 30-day session tokens, lockouts and rate
limits, size and depth limits on saves, CORS limited to the game's own sites, a JSON file store
locally and Postgres when `DATABASE_URL` is set. Leaderboard scores from single-player are
reported by the browser, so they are clamped to plausible ranges but not proof against tampering.

**Title screen.** Redesigned around the live heist on the monitor, which now plays in a random
building: the modes grouped as Play (Campaign, Quick Play, Endless Night, Multiplayer) and Your
desk (Service record, Leaderboards, Operator manual, Settings), the account chip and What's new.
Arrow, Home and End keys move between modes. Settings adds a picture-quality switch.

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
  below). The Adaptive Crew, Maximum Security and Silent Entry are now the hardest nights for an
  average desk.

## Outstanding

Nothing from the brief is left unimplemented. Things deliberately out of scope:

- Horizontal scaling of the match server (rooms live in one process's memory; see
  [DEPLOYMENT](DEPLOYMENT.md#hosting) for how to route by room code if ever needed).
- Matchmaking. Online play is by room code.

## Known bugs and limitations

- Quick Play nights are recorded like campaign nights without a mission record, so
  commendations that ask for a campaign night (e.g. "win a campaign night on Elite") can also be
  earned in Quick Play.
- The four chapter-two nights give XP but no new equipment unlock.
- Leaderboard scores from single-player nights are reported by the browser (see above).

- A server restart ends matches in progress (players are told). Saves are unaffected.
- Two tabs of the same browser profile are one player: the newer tab takes the seat and the
  older one offers to take it back. Use another profile or a private window to test two players
  on one computer.
- On the crew map, area labels wider than their room (e.g. the basement emergency exit) can run
  over neighbouring labels; crew names sit on a backing plate so they stay readable.
- The client bundle is 884 KB of JavaScript (281 KB gzipped), one chunk. Splitting it by screen would speed up the first load.
- People can walk through a desk chair: chairs stand in the open tile in front of a desk, which the
  simulation treats as floor.

No open functional bugs are known. Defects found during validation and fixed:

| Found by | Defect | Fix |
|---|---|---|
| Review | The Picture quality switch in Settings changed nothing (the renderer it was meant for had not been built) | It now chooses between the 3D engine and the canvas renderer |
| Screenshots | The engine's first frame was black: creating a render target displaced the light map from its texture unit | Textures are rebound before every pass |
| Screenshots | The engine drew tile joints that thickened with distance into a heavy grid, and the car park and vault corridor came out under-exposed, with the parked cars hard to make out | Joints are a constant thin width, faded by how much of a pixel they cover; each camera sets a gain from the light in front of it |
| Review | The match server sent every file outside the hashed bundles with `no-cache` and no validator, so 2 MB of character models would have been downloaded again on every visit | Files under `characters/` are cacheable for a day |
| Accessibility scan | Scanner lines faded to a quarter strength over their last seconds, and a paused night left them there, unreadable (contrast 1.7:1) | A line stays at full strength until the scanner drops it |
| Screenshots (phone) | The scanner, the alert line and the callout banner all sat on a phone's small monitor at once | On a phone the scanner shows its latest line only and the callout sits over the foot of the screen |
| e2e | The crew-practice test failed one run in several: the practice night is seeded from the clock, so the crew sometimes starts at a door from which the one point the test clicked is out of reach | The test tries up to three points and still requires the click to move the player |
| Frame timing | The new title screen ran at 26 fps without graphics acceleration: its full-screen backdrop was brightened with a CSS filter, which the compositor repainted every frame | The picture is brightened inside its own canvas and drawn at no more than 960 pixels wide; 57 to 60 fps on the same machine |
| Frame timing | A red glow over the whole desk during an alarm cost a third of the frame rate without graphics acceleration (34 to 42 fps against 46 to 58), because it was blended over every monitor on every frame | The light is two narrow strips down the sides of the desk and a line under the top bar; no measurable cost (55.7 fps with and without) |
| Review | Callouts were skipped and shown out of order in development builds: the next one was taken off the queue inside a state updater, which React runs twice there | The queue is advanced once, outside any updater; the order is covered by a test run in the browser |
| Frame timing | On software rendering the engine ran at 6 fps and its speed check never tripped, because it did not time the copy out to the feed's canvas | The check times whole frames end to end, with a tighter budget, and repeats now and then |
| Screenshots | The vault door's frame plates (cut round the bore) were drawn as fans and came out wrong | Concave polygons are ear-clipped |
| Planner tests | A night whose config named no building loaded whichever building the title screen or planner had drawn last | No building means the bank; the active building always follows the match's own map |
| Review | The CCTV renderer's baked light, fixtures and scenes and the crew map's plans were cached per floor or camera, so a second building in one page showed the first one's rooms | All caches are keyed per building |
| Review | The crew map drew the bank's exits on every building | Exits come from the building's own map |
| Accessibility scan | Locked campaign nights and unearned equipment were faded to 2.4–3.0:1; chapter headers and the selected Quick Play card had stacked gradients under their text | Locked items keep readable text with a dashed outline; the amber washes moved to a layer under the text over a plain panel |
| Accessibility scan | Each night's button had a hidden name ("Night 1: First Night") that did not contain its visible text, which voice control needs | The button's visible text is its name |
| Screenshots | The debrief said "identified 0 s after they came in" for a crew spotted on a street camera before entering | It says they were identified before they got inside |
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
| Crew AI: styles, feints, split routes, lookout, re-planning, events | `npm test` (`tests/ai.test.ts`) | 35 / 35 pass |
| Buildings: reachability, doors, cameras, routes, whole nights on each | `npm test` (`tests/maps.test.ts`) | 37 / 37 pass |
| Pre-shift plan: each deployable, validation, application | `npm test` (`tests/prep.test.ts`) | 16 / 16 pass |
| Planner screen logic: coverage, placement, auto-plan on every building | `npm test` (`tests/planner.test.ts`) | 23 / 23 pass |
| Accounts: routes, storage, sessions, limits, CORS, sync and merge, daily boards | `npm test` (`tests/accounts.test.ts`) | 65 / 65 pass |
| Commendations, career totals, save migration | `npm test` (`tests/commendations.test.ts`) | 13 / 13 pass |
| Light field, title screen director | `npm test` (`tests/presentation.test.ts`) | 9 / 9 pass |
| The shift's beats, the desk's mood, which camera a still comes from | `npm test` (`tests/moments.test.ts`) | 11 / 11 pass |
| Character and prop files: mesh, weights, clips, stances | `npm test` (`tests/characters.test.ts`) | 35 / 35 pass |
| The stills reel and the front page | `npm test` (`tests/evidence.test.ts`) | 10 / 10 pass |
| The Daily Shift, streaks, the day's leaderboard, share text | `npm test` (`tests/daily.test.ts`) | 12 / 12 pass |
| The scanner, the crew's reading, rewording, the unseen bonus | `npm test` (`tests/scanner.test.ts`) | 11 / 11 pass |
| Server, protocol, fuzzing | `npm test` (`tests/server.test.ts`) | 10 / 10 pass |
| CCTV models and doors | `npm test` (`tests/models.test.ts`) | 14 / 14 pass |
| Follow | `npm test` (`tests/follow.test.ts`) | 4 / 4 pass |
| Browser e2e | `npm run e2e` | 6 / 6 pass, no console errors |
| Multiplayer under 300 ms RTT | `SIM_LATENCY_MS=150 npm run e2e -- --no-build multiplayer` | pass |
| Headless players | `npm run mp:bots -- --rooms 3 --drop` | every room plays to a result, dropped players reconnect |
| Accessibility scan | accesslint (WCAG 2.2 A/AA) on menu, briefing, workstation, lobby, crew screen, results at 1440×900 and 390×844; then the debrief with the replay (desktop and phone), settings, and the phone workstation with an alert showing; then the workstation with Follow running (desktop and phone); then the title screen, the service record (mostly earned on desktop, empty on a phone), the debrief with awards (desktop and phone) and the crew screen (desktop and phone); then the new title screen (desktop and phone), Quick Play, the planner (desktop and phone), the campaign chapters, the account screen (desktop and phone), leaderboards, the debrief with notes and a Quick Play workstation | 0 violations on all 36 |

**e2e coverage.** 01 menus, manual, settings persistence, campaign locks, Endless start and
abandon. 02 a desktop operator night: wall, focus, lockdown, tagging on the feed, police, results,
the replay (scrub, play, caption), saved progress. 03 the phone workstation: bottom navigation, no horizontal overflow, swipe between
cameras. 04 two devices online (laptop host, phone guest by invite link): wrong code, rules, seats,
ready, countdown, commands both ways, radio, reload and reconnect, results and the replay on both
sides, rematch.
05 crew practice: movement, keyboard, actions, to the end. 06 two tabs of one player. Every test
fails on any console error and checks the document outline.

**Balance** (`npm run sim:headless -- --all --runs 6`, scripted operator at three skill levels,
security wins out of 6; re-run after milestone 14 with the smarter crews and the smarter
scripted operator; the milestone 13 numbers for the first eight nights are in brackets):

| Night | Absent (0.0) | Average (0.5) | Strong (0.9) |
|---|---|---|---|
| First Night | 0 | 6 (5) | 6 (5) |
| Blind Spots | 0 | 6 (6) | 6 (6) |
| Power Failure | 0 | 4 (4) | 6 (4) |
| Inside Job | 0 | 5 (1) | 5 (2) |
| Silent Entry | 0 | 1 (2) | 4 (2) |
| False Signals | 0 | 3 (5) | 5 (5) |
| The Adaptive Crew | 0 | 0 (5) | 4 (6) |
| Maximum Security | 0 | 2 (6) | 5 (6) |
| Sale Night (Ashcombe) | 0 | 6 | 6 |
| Paddle Numbers (Ashcombe) | 0 | 2 | 3 |
| Cold Aisle (Northgate) | 0 | 2 | 6 |
| Escrow (Northgate) | 0 | 5 | 6 |

The late nights are now much harder for an average desk (The Adaptive Crew, Maximum Security,
Silent Entry), while a strong desk still wins most nights. A sensible pre-shift plan matters: on
the seven non-tutorial bank nights at skill 0.5 (12 seeds each), reinforcing the vault door and
placing two mats raised security's wins from 43 to 57 of 84, almost all of it from the
reinforcement.

An absent operator always loses, so nothing wins the night for you; the crew reacts to what the
operator does.

**Performance** (after milestone 15 on a slower test machine: the previous build measured 44–59 fps on it and this one 40–55 fps on the canvas fallback; the table below is from the faster machine used until milestone 14)

**Performance, earlier machine** (production build, headless Chromium with software rendering, so a real GPU does
better; with the lighting, 3D models and doors, the score playing and the crew inside; re-run
after milestone 14):

| Measure | Result |
|---|---|
| Workstation, desktop 1600×950, 6 feeds | 59.7 fps, p95 frame 16.7 ms |
| Same, with the busiest scenes on the main monitor (car park, server room, teller line, main entrance, vault entrance) | 59.9–60.4 fps; the car park dipped to 54.8 fps (p95 33 ms) in this run, as it has in some runs of earlier builds |
| Workstation, phone 390×844 @3x | 60.2–60.4 fps, p95 frame 16.7 ms, every scene |
| Crew screen, desktop | 60.2 fps, p95 16.7 ms |
| Simulation step in node, with the smarter crews | median 0.09 ms, p90 0.20 ms (route planning spikes lift the mean to 0.45 ms) |
| One CCTV render, main monitor 960×540 / thumbnail 240×135 | 1.8–3.9 ms / 1.0–2.6 ms on the development server: the lighting and rounder figures cost roughly 1 ms a render over the previous build (0.8–2.5 / 0.6–1.5 ms) |
| Simulation step, in the browser | 0.04 ms |
| JS heap after a forced GC, desktop / phone | 24 MB / 23 MB |
| Server, one 4-player room | 0.4 ms CPU per 100 ms tick (≈250 rooms per core) |
| Network per player | ≈1 KB/s on the wire (8–14 KB/s JSON before compression) |

## Not verified

- **The trailer's sound** (`tools/trailer/score.py`) was checked by measurement only: its structure against the edit on a spectrogram, its level (-14 LUFS), its octave balance and a scan for clicks. Nobody has listened to it.

- **The rigged characters in motion, at speed.** They have been checked as still frames (every
  camera mode, each clip at several moments, the whole cast together, in a live shift) and by
  tests on the files, not watched moving at full frame rate: this container draws the engine at a
  few frames a second. How well the walk keeps pace with the ground at the game's speeds, and how
  the cross-fades read, has not been judged by eye.
- **The 3D engine on a real graphics card.** This container renders in software, where the
  engine draws correctly (screenshots in every camera mode, tagging, all tests) but far too
  slowly, so here the game falls back to the canvas renderer as designed. How fast the engine
  runs on real graphics hardware, phones included, has not been measured; the automatic fallback
  is the safety net if a device cannot hold the frame rate.

- **Accounts against the live database from this container.** The development container cannot
  open Postgres connections to the internet, so the Postgres store was tested against a local
  PostgreSQL 16 and the Neon database was checked over its HTTPS query endpoint; the live server's
  own connection is checked after deployment (see the commit that deploys it).

- **Real phones and other browsers.** Phone layouts were tested with Chromium's device emulation
  (touch, viewport, pixel ratio), not on physical iOS or Android devices, and only Chromium was
  available here. Safari and Firefox have not been run.
- **The Docker image.** The Dockerfile was written but could not be built here (no Docker daemon).
- **The music and sound by ear.** The score and effects were checked by measurement in the browser
  (levels at each tension step, peaks well below clipping, no errors), not listened to here.
- **Human playtesting.** Difficulty and pacing were tuned against the scripted operator and by
  playing individual nights during development, not with outside players.
