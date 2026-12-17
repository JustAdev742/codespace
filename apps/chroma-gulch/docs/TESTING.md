# Chroma Gulch - Testing record

What is tested, what has been measured, on what, and how to do it again. Numbers on this page
were produced by the commands shown next to them; nothing here is an estimate.

**Read this first.** Everything below ran in one cloud container: Node 22 on Linux, and headless
Chromium drawing through SwiftShader, a software rasteriser. There is no GPU in it. So:

- frame *times* from the browser are not what a player will see and are not quoted as such;
  draw calls, triangles, shader counts and script time are properties of the game and are;
- only Chromium has been run. Firefox and Safari have not;
- every client was on the same machine as the server, except in section 5c, where scripted
  riders played on the hosted server from a data centre 257 ms away. Loss and jitter are untested;
- no session has been played by a group of people. Bots and scripted clients have played many.

## 1. Automated tests

```bash
npm test            # 282 tests: unit, simulation, room. About 70 s.
npm run test:e2e    # 22 tests: a real server process and real WebSocket clients. About 70 s.
npm run lint
npm run a11y        # 147 checks in a browser: see section 8
npm run touch       # 314 checks by touch on four emulated devices: see section 4a
```

| Suite | Tests | What it holds the game to |
|---|---|---|
| `tests/unit` | 46 | Maths, the wire format, the valley laid out a slice at a time between other work (the same valley, field by field, as one laid out at once), whose address a visitor is behind proxies (ports, brackets and zones, a header sent twice, the IPv6 /64, /56 and /48 around an address), the rules-and-modifiers system (every poll applies and reverses), tap-instead-of-hold, the keyboard and mouse reader (a tap that fits between two frames still counts; a focused button keeps Space and Enter; Tab walks the campfire's buttons), one-time hints (shown once, never late, never under a card), the touch controls (the stick's dead zone and direction, running past its ring and stopping without flicker, a gentle push that joins walking without a jump in speed whatever the rider carries, which button a touch belongs to, the buttons for every situation, a button cluster with no overlaps and no button under 44 px) |
| `tests/sim/eggs` | 22 | One state per egg; pick up, hand over, stow, drop, toss, catch; cracks by impact speed, landing speed and crate stress; a named cause on every crack; the crate's books always balance |
| `tests/sim/camo` | 14 | Paint samples the ground; the same coat on other ground gives you away; light, shade, motion, water; an egg cannot be hidden; the Cuckoo's coat is a shade off; how much of a still chameleon shows, and that its wearer is told |
| `tests/sim/detection` | 25 | Sight cones, range, cover, hearing, suspicion, the squawk, the alarm; pebbles; how a raid ends; birds never notice the Cuckoo; the line the read-out calls Hidden is the line the birds keep; nobody is watched outside the nest, whatever the day's rule; every patrol beat can be walked without running into the furniture |
| `tests/sim/showdown` | 24 | The hold-ten-eggs-for-fifteen-seconds contest; every attack, ability and super of the four chameleons; super charge; bird combat |
| `tests/sim/campfire` | 19 | The tally, cracked and fake eggs revealed, votes and their consequences (turncoat, Lone Ranger), public poll votes, ties, the Cuckoo's card, modifiers applied the next day and gone the day after |
| `tests/sim/cuckoo` | 14 | None with four players, exactly one with five to eight; swap needs solitude and looks like an honest look on the wire; one whistle a raid; birds never hit the Cuckoo; the flinch and the faint |
| `tests/sim/secrecy` | 6 | Whole sessions, every snapshot to every player: no identity, no fake, no private event reaches the wrong socket |
| `tests/sim/vehicles` | 18 | Buggy suspension, roll-over, brakes and the no-brakes poll; horses; the plane's take-off, stall and landing; seats; what a hard landing does to the eggs aboard; hauling a driver out of the seat, and that neither of the two gets the plane's stick for it |
| `tests/sim/roost` | 26 | The third day: the sneak, the ambush, Don Gallo's three phases and each of his attacks, the Golden Egg's three knocks, the pursuit, the flight out, both ways the session can end; the plane does not leave the ground without the egg |
| `tests/sim/getaway` | 13 | Nothing on the mesa is won by sitting on it (section 2a): an egg taken out of a rider's arms stays out of them, for twice as long each time; so does a Golden Egg thrown where nobody catches it; it stays on the mesa top and out of the buggy; the plane's seat and its basket are different prompts; bots take a sat-on egg, run down a runaway, haul out a pilot who will not fly, will not load behind a rider the posse doubts, and queue for the stick; both of the bot Cuckoo's endings |
| `tests/sim/session` | 11 | Whole three-day sessions played by bots at every posse size; the same seed gives the same session to the tick; a second session starts clean; invited bots ride again and fill-ins go home; riders dropping out and coming back all evening |
| `tests/sim/bots` | 10 | The bot Cuckoo swaps without being obvious; loyal bots give it cover; bots take turns at the path search; where a bot judges that no bird will look for six seconds, none does; a Tail lifts two eggs in one go; a Tongue waits out a bird standing by its egg; a hold that ended with nothing done is let go; with no Cuckoo left to find (four riders, or the Cuckoo already thrown out) bots vote nobody out |
| `tests/sim/intro` | 4 | The intro waits for every connected human to close their role card, leaves three seconds at the fire however fast they read, is not held by a rider who dropped out, ends at 40 s, and starts afresh each session |
| `tests/sim/nestfield` | 7 | The nest-floor pattern the simulation judges is the one the shader draws |
| `tests/net/room` | 23 | Join, lobby, host, bot riders, seats and tokens, reconnection, a second window, strangers mid-session, the same posse back in the lobby after a ride, malformed and hostile messages, a tick that throws |
| `tests/e2e/server` | 22 | Over real sockets: HTTP and its headers, a posse asked for the moment the server opens its port (started once the valley is laid out, its line answered while it waits even when it floods, and a line refused then let go), five friends joining by code, a dropped connection, a flooding client, a whole session to the results and round again, limits; a host stopping the server (every rider told why, a clean exit, and the next server telling a rider who comes back what became of the posse). The open internet (section 5b): the address a proxy wrote, the line ceiling, posses per address, empty lobbies retiring, the wrong-code budget, lines that never say which posse they want, a seated rider let back in while their address is locked out, silent lines asked "still there?" and let go, a full valley making room, a lost answer to "start a posse", IPv6 blocks, settings that make no sense, and `/stats` naming no rooms |

The list in the brief, and where each item is held:

| Required | Held by |
|---|---|
| Eggs collected, carried, dropped, cracked; crate counts; fakes revealed at the campfire | `eggs`, `campfire` |
| Camouflage reacts to terrain; birds detect exposed players; abilities | `camo`, `detection`, `showdown` |
| Cuckoo assignment by player count; swap conditions; whistle once a raid; birds never attack the Cuckoo | `cuckoo`, `detection`, `showdown`, `roost` |
| Private information stays private | `secrecy`, `cuckoo` (wire differential), `net/room`, `e2e` |
| Voting consequences; the Lone Ranger | `campfire`, `eggs` (no crate for a Ranger), `secrecy` |
| Consistent state for all players; simultaneous egg interactions; disconnects; votes; polls; vehicles; abilities | `net/room`, `session`, `e2e`, `vehicles` |
| Days one to three; the boss; the Golden Egg; both victory conditions; sessions end | `session`, `roost`, `getaway`, `e2e` |

One of them could hang the run. The test of the valley laid out a slice at a time counted the turns
a timer took while it was laid out, and gave it 30 ms to take three; on a busy machine two came, the
test failed, and the timer it never cleared kept the run going for 14 minutes. It now waits for the
third turn however long it takes, and clears the timer however the test ends; given a valley laid
out in one go, it still fails, at once.

Several of these tests were checked against the bug they exist for: the fix was taken out, the
test was seen to fail with the right message, and the fix was put back. The rules of the last
day were checked wholesale: 31 one-line changes to them (a lock shortened, a check removed, a
comparison turned round, a bot's patience doubled), each run against the suite. All 31 make a
test fail; the first pass missed one (a Cuckoo that means to fly fumbling the egg first), and
the test that now catches it was added. The server's way of stopping was checked the same way:
six changes (no word before the line drops, the wrong close code, sockets left open, no
handler for the signal, and each of the two refusals given to the wrong caller), all six
caught by the end-to-end test. So was the start-up (section 5c): a valley laid out in slices
with one height, one prop, one nest or the paths changed is caught by its unit test, and a
server that leaves a waiting line's pings unanswered, lets the line's timer for saying nothing
run out while it waits, charges the waiting ask to the line's budget a second time, or keeps a
line it refused once the valley was ready with no time limit, is caught by the end-to-end test. That test runs the server
with V8's optimising compilers off, so the valley takes 6 s to lay out instead of 1 and the
wait is long enough to see.

## 2. Whole sessions played by bots

`botGame(n, { seed })` in `tests/helpers.mjs` plays a session with every seat a bot. Thirty-two
sessions after the last change to the bots (seeds 1-8 at four riders, 1-12 at five and at eight):

| | 4 riders | 5 riders | 8 riders |
|---|---|---|---|
| Sessions that reached a result | 8 of 8 | 12 of 12 | 12 of 12 |
| Bot errors | 0 | 0 | 0 |
| Game time | 16.6-18.5 min | 17.1-20.0 min | 16.8-25.6 min |
| Raids that raised the alarm | 0 of 16 | 2 of 24 | 7 of 24 |
| Eggs in the crate at the second fire | 19-24 | 20-23 | 34-51 |
| Winner | the posse, 8 of 8 | the posse, 11 of 12 | the posse, 12 of 12 |

**Raids.** The bots used to be seen in most raids, which made a solo game a string of brawls.
The same raids before and after the bots were taught to read the gang (24 seeds, days one and
two, so 48 raids at each size; "seen" is a bird spotting a rider, and leaves out the Cuckoo's
whistle and the watch coming back at the end of the night):

| | 4 riders | 5 riders | 6 riders | 8 riders |
|---|---|---|---|---|
| Seen, before (16 raids at each of two sizes) | - | 9 of 16 | - | 12 of 16 |
| Seen, now | 2 of 48 | 2 of 48 | 3 of 48 | 4 of 48 |
| Left unnoticed, now | 45 | 41 | 38 | 38 |
| Eggs brought out, now | 406 of 679 | 433 of 686 | 549 of 806 | 806 of 1093 |

Eleven of 192 raids end with a rider seen, most of them a Tongue carrying an egg out of the
heron nest on the second day. Getting there turned up four faults that were not the bots':

- **A coat the read-out called Hidden could still be seen.** A still chameleon showed a little
  at any match short of perfect, so a bird near enough would find it under a read-out that said
  Hidden. The read-out's line and the birds' line are now the same line, and the read-out says
  when it is movement that is showing ("Walking shows a little - creep, or keep still").
- **Patrols walked into the furniture.** 24 of the 58 legs of the gangs' beats ran through a
  rock or a cart, and a bird on one shuffled against it until it slid round: 22 stalls in 24
  bird-minutes of patrolling. Beats are now laid round whatever stands in them (0 legs blocked,
  0 stalls in 23.6 bird-minutes); they are 0.2-14% longer for it.
- **The giant gull could see the posse at its own buggy.** With the emu-sized seagull, or a
  raid at noon, a bird saw far enough to raise the alarm on riders who had not yet left the
  buggy: at all three nests, between 116 and 134 seconds in. A gang now watches its nest and
  not the road: nobody is seen beyond three metres outside the painted floor, and the read-out
  says so ("Outside the nest - nobody is watching out here").
- **Two riders reaching for one egg.** The slower hold ended with nothing done and its bot kept
  the button down for good. A hold that ends is now let go.

The bots judge a crossing by predicting where every bird will look. That prediction was checked
against what the birds then did: of 9914 spots judged clear for the next six seconds, 3 were
looked at (all one patrol stuck on a rock, since fixed); of 12604 judged watched, 10089 were.

**The Cuckoo.** What the bot Cuckoo got done in those sessions:

| | 5 riders, 12 sessions | 8 riders, 12 sessions |
|---|---|---|
| Eggs swapped for fakes | 35 | 28 |
| Fakes found at a fire | 27 | 26 |
| Whistles | 1 | 5 |
| Thrown out at a fire | 7 | 9 |
| A loyal rider thrown out instead | 0 | 0 |
| Golden Egg flown out whole / with one knock / broken | 10 / 1 / 1 | 11 / 1 / 0 |

A bot Cuckoo has now beaten a bot posse once (five riders, seed 2): it had not been found out,
it queued for the stick like anybody, and it flew the Golden Egg into the ground. Before the
last day was reworked (section 2a) it never had, in the same 24 sessions. Bots play faster than
people; 18 minutes of bot time says nothing about the 35-minute target.

## 2a. The last day, against a rider who will not play

The getaway could be lost to one stubborn rider: whoever held the Golden Egg, or the pilot's
seat, could simply keep it until the clock ran out. A script plays a person who is the Cuckoo in
a posse of four bots, starts as Don Gallo falls, and does one thing for the whole getaway. Six
seeds each; the outcome is the session's own result. "Before" is the same script against the
rules as they stood at the commit before this work.

| What the rider does | Before | Now |
|---|---|---|
| Lifts the egg and stands still | Cuckoo 6 of 6 (clock ran out) | posse 6 of 6, egg whole, in 78-83 s |
| Lifts it and runs from the plane | Cuckoo 6 of 6 (clock) | posse 6 of 6, whole, 95-121 s |
| Throws it, fetches it, throws it again | Cuckoo 6 of 6 (broken in 14 s) | posse 6 of 6, one knock, 72-83 s |
| Takes it off whoever has it, and throws it | Cuckoo 6 of 6 (broken in 14 s) | posse 6 of 6, one knock, 83-95 s |
| Stands over it and never lifts it | Cuckoo 1 of 6 | posse 6 of 6, whole, 71-91 s |
| Sits at the stick and never rolls | Cuckoo 6 of 6 (clock) | posse 6 of 6, whole, 100-112 s |
| Lifts it back out of the plane whenever it is loaded | Cuckoo 6 of 6 (clock) | posse 6 of 6, whole, 86-129 s |
| Hauls the pilot out of a loaded plane and goes for the seat | Cuckoo 6 of 6 (clock) | posse 6 of 6, whole, 86-98 s |
| Throws it once, then sits at the stick | Cuckoo 6 of 6 (flew it into the ground) | posse 6 of 6, one knock, 77-82 s |
| Does nothing wrong, is let have the stick, flies it into the ground | Cuckoo 6 of 6 | Cuckoo 18 of 18 (three ways of getting to the seat first) |

Before, 55 of the 60 runs in the table went to the Cuckoo. Now the first nine rows go to the
posse, 54 of 54, with at most one of the egg's three knocks spent. The last row is left as it
is on purpose. A rider nobody has cause to doubt, flying badly, is the Cuckoo's own trick, and
the answer to it is the three campfires before; the bots have no evidence against such a rider
and do not invent any. (Its three ways: in the seat from the first second, standing by the
cockpit until the egg is loaded, and waiting to haul out a pilot who never comes, because no bot
sits at the stick of an empty plane any more.) No bot error in any of the 144 runs.

What changed is rules about what a rider did, never about which side they are on:

- **Taken is taken.** An egg taken out of a rider's arms stays out of them for 20 s, and twice
  as long each time it happens to them again with that egg (20, 40, 80, 160). Whoever took it
  needs 3 s to get hold of it before it can be thrown.
- **Thrown away is the same.** The Golden Egg thrown where nobody catches it costs the thrower
  the same hands-off, whether or not the fall cost the egg a knock.
- **The seat.** A driver hauled out does not get that seat back for 20 s and the hauler cannot
  haul again for as long; on the plane the hauler does not get the stick either, so it goes to
  a third rider.
- **The wheels are chocked** until the egg is aboard. Before, the empty plane could be flown
  off or wrecked (wrecked in 9 s in the script; the posse then waited 20 s for another).
- **It stays on the mesa.** A carrier could walk the egg over the rim and down the slope
  unharmed, 46 m below the airstrip in about 14 s, where no plane comes. Now neither a carrier
  nor a throw takes it past the flat top (measured on every bearing: the top reaches 98 m from
  the middle at its narrowest, and the line is at 97), and it does not ride in the buggy.

Four faults turned up on the way that were not the bots':

- **The stick could not be taken from the ground.** With the egg strapped in and the seat
  empty, a rider beside the plane was only ever offered "Take the Golden Egg out of the plane".
  Bots never saw it: they do not read prompts. The seat is now offered anywhere alongside and
  the basket only at the tail, where it is.
- **Taking the egg ranked below climbing aboard**, so beside the plane a carrier could not be
  relieved of it at all.
- **Nobody flew.** With a person standing by the cockpit and not getting in, the bot that had
  loaded the egg walked 61 m off and the plane stood for 25 s before a bot took the stick. The
  two nearest bots now stand by a loaded plane: a person near it still has first call on the
  stick, for 14 s, and a bot is in the seat at 15; in a posse of bots, in under 1.5 s.
- **The plane could be parked off the flat top**, on the mesa's shoulder, where a carrier can
  no longer go. It now counts as "already up here" only where it can be reached.

The bots' part: each keeps its own account of what it has seen on the mesa (who threw the egg
away, who has carried it six seconds without bringing it nearer the plane or ten metres the
wrong way, who has sat twenty seconds at the stick of a loaded plane), and starts the day wary
of anyone most of them would have voted out at the last fire. In the 24 sessions of section 2
that have a Cuckoo, it was still in the posse on the last day in 8 and started that day
doubted in 2 of them; of 132 loyal riders, one did (in a posse of eight that doubted its
Cuckoo as well). A bot Cuckoo that has not been found out now picks an ending: four times in
ten it plays straight and queues for the stick, otherwise it throws the egg away once and may
snatch it once.

Measuring that turned up a fifth fault. Two more loyal riders started the last day doubted,
both in sessions where the Cuckoo had already been thrown out: the ledgers go on being kept,
and the bots went on acting on them with nobody left to find. They no longer do. In a posse of
four, or once the Cuckoo rides with the birds, a bot holds an old ledger against nobody on the
mesa and votes nobody out at the fire.

## 3. Simulation cost

One step of an eight-rider session, bots and all. In the raids, where the bots think hardest
(six raids, 77,720 steps): mean 0.14 ms, median 0.06 ms, 99th percentile 1.1 ms, one step in
a thousand over 1.8 ms. Before the bots were taught to read the gang the mean was
0.10 ms and the 99th percentile 0.9 ms. Before the bots were made to take turns at the path
search the slowest step of a session was 25 ms. A step has 16.7 ms.

Re-measured on 15 December 2026, after the last day's rules and the bots' part in them: twelve
whole eight-rider sessions, run one at a time, every step timed (839,859 steps; all twelve won
by the posse in 16.8-25.6 minutes):

| Phase | Steps | Mean | Median | 99th percentile | 99.9th | Slowest |
|---|---|---|---|---|---|---|
| Trail | 282,368 | 0.019 ms | 0.016 | 0.056 | 0.31 | 8.4 |
| Raid | 279,945 | 0.110 | 0.055 | 0.86 | 1.43 | 11.1 |
| Showdown | 34,641 | 0.046 | 0.041 | 0.13 | 0.46 | 3.0 |
| Campfire | 73,106 | 0.016 | 0.013 | 0.055 | 0.29 | 2.9 |
| The Roost | 110,012 | 0.055 | 0.036 | 0.57 | 1.52 | 11.4 |
| Getaway | 57,615 | 0.038 | 0.032 | 0.11 | 0.49 | 8.8 |
| All | 839,859 | 0.056 | 0.030 | 0.59 | 1.27 | 11.4 |

Sixteen steps in the 839,859 took over 4 ms, five over 8 ms, none over 16.7. The slowest came
in the sneak up to the Roost; the raids' slowest is the first tick, when the bots map the nest.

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

**Download.** 386 KB of script with brotli (463 KB with gzip, 1.44 MB raw), 12 KB of CSS, 93 KB
of fonts, six requests, and the web manifest for browsers that read it (measured on 16 December
2026, with the touch controls in; it was 365 KB of script and 9 KB of CSS before). Files are
named after their contents and cached for good.

**Loading.** The title screen is up 3.8-4.5 s after navigation in the test browser, of which
0.6-0.8 s is the shader rehearsal. This is a software rasteriser on a shared machine; a real one
has not been timed.

`npm run perf` was run again on 15 December 2026, after the last day's rules and the hosting
work: draw calls and triangles within a few per cent of the table above at every stop, script
time 0.25 ms on the title screen and 0.8-1.4 ms in play, 45 programs at the title screen and
none compiled after it.

## 4a. Touch: phones and tablets

```bash
npm run touch                     # two phones and an iPad held both ways, every step
node tools/touch.mjs --device "Pixel 7 landscape" --steps raid,fight --shots out/touch
```

`tools/touch.mjs` starts its own server, opens the game in Chromium's emulation of each device
(its screen, pixel density, touch screen and user agent) and plays a solo game with bots by
touch: fingers put down, moved and lifted at points on the screen through the DevTools protocol,
one or two at a time, never a click on an element. Each step checks what the game did, from the
state the client holds and from the boxes of what is drawn on the page, and the run fails if any
check does.

| Step | What it checks |
|---|---|
| Title, lobby | A finger laid on the title or the lobby away from its buttons scrolls it, when it is taller than the screen |
| Stick | A thumb landing by the edge does not push the stick, and a slide then does; a second finger opens the map while a thumb holds the stick, and a tap on the map away from the pins marks a spot for the posse; losing the focus lets go of the stick and draws it at rest; a firm push walks, a push past the ring runs, and in a nest a gentle push creeps |
| Look, jump | A drag on the right turns the camera; the big button says Jump on foot, and jumps |
| Upright | A phone turned upright is asked to turn back by a card that holds the focus and puts the rest out of reach; the card goes when the phone turns; an upright tablet is not asked |
| Buggy, horse, plane | **Use** names the vehicle beside the rider, holding it takes the seat, the stick drives the buggy and rides the horse, the plane takes off and climbs, and **Step down** puts the rider back on foot |
| Raid, fight | In a nest the big button says Paint and holding it paints; in a fight it says Attack, and a tap attacks, even one too quick for a frame; an aimed ability dragged out and back onto its button is called off |
| Chat, emotes, menu | Chat, typing and Send post a line; a tap on the valley puts the chat away and keeps what was typed; at the campfire, a finger after the keyboard leaves the chat open with what was typed, a mouse after the finger keeps the keyboard in the chat, and the finger's first tap after the mouse presses nothing the touch layout moved under it and puts the chat away with what was typed kept; a mouse press on Send leaves the next finger free to put the chat away, with what was typed kept; a first tap just past a Vote button's edge presses it when the browser gives it the finger and the button has not moved, and nothing when the touch layout moved it; a first finger that drags leaves Enter on a focused button working; a tap on an emote sends it and closes the list; Settings has the size of the buttons |
| Banner and tips | On the trail, in a nest and in a fight, the banner, the tip on screen and the longest tip there is cover no panel and no button |
| Campfire | As the Cuckoo, at every stage: the stick is put away, the top buttons stay and can be tapped, nothing runs off the side and the stage's buttons show; the Cuckoo's card shows and covers nothing; a chat line can be read; the vote column shows on the sheet |

**The last full run**, on 17 December 2026, after the campfire's fourth review (section 7b):
314 of 314 checks passed.

| Device, in Chromium's emulation | Screen (CSS px) | Checks | Walk | Buggy | Horse | Plane |
|---|---|---|---|---|---|---|
| Galaxy S9+, on its side | 658x320 | 79 | 11.2 m | 18.9 m | 20.6 m | 85 m flown, 32 m up |
| iPhone 13, on its side | 750x342 | 79 | 11.4 m | 19.3 m | 20.9 m | 88 m, 33 m up |
| iPad (gen 7), on its side | 1080x810 | 78 | 7.8 m | 9.2 m | 13.2 m | 66 m, 21 m up |
| iPad (gen 7), upright | 810x1080 | 78 | 8.4 m | 10.8 m | 14.6 m | 70 m, 23 m up |

Each distance comes from one push of the stick: held 2 s on foot, 2.5 s on the buggy and the horse,
4 s in the plane. The iPad covers less ground in the same time only because the software renderer
draws its bigger screen, at medium quality, more slowly; a phone starts on the lowest setting. So
the checks ask a vehicle only to move more than 4 m. On every device a drag of 120 px turned the
camera 0.78 rad, and a thumb landing 6 px from the edge left the stick at rest until a slide pushed
it (to 0.77 of a full push on the phones, 0.62 on the iPad).

**Reported by a player, and fixed.** "I can't scroll down on the game." A rule meant to let
touches and clicks through the empty parts of the interface to the valley outranked the rule that
gave whole screens their pointer back, so on the title, the lobby, the map and the results a
finger or a mouse wheel anywhere but on a button fell through to the valley, whose handler eats
the wheel. Nothing could be scrolled but by the keyboard, and two more things were lost the same
way: a tap on the map marking a spot for the posse, and the title's Licences link. The screens
take the pointer themselves now. On the emulated phones a drag up the lobby moved it 0 px before
(the touch landed on the valley) and 145 px after on the Galaxy, 156 px on the iPhone on its side
and 317 px upright; the title moved 0 px before and 115 and 97 px after. This tool checks it on every device: the
three checks above fail against the old style sheet (the title moved 0 px for a 97 px drag, the
lobby 0 for 112, and the map took no mark) and pass against the new one. `npm run a11y` checks
the wheel (section 8).

An independent review of the fix found three more things, all fixed: while the posse chose a nest
on the map, a tap that missed one marked a spot for everyone; on a phone held upright the
campfire's column moved only under a finger on its words, not between its cards; and with the map
open in the valley, a tap near a nest landed on that nest's (disabled) vote button and marked
nothing. Two things it found were left as they are, being what any web page does: a pinch on a
trackpad, or Ctrl with the wheel, over a menu zooms the page (Ctrl with minus, or the same over the
pause card, zooms it back; letting it through over the valley would break the pinch that zooms the
camera); and a right-click on the title or the lobby opens the browser's menu. A second pass tried
every surface that can scroll, at 19 sizes and on the four devices (102 cases), and found four
more faults, fixed next.

**The campfire in small windows, the chat and the map, fixed.** In any desktop window narrower
than about 1000 px or shorter than about 600 the campfire's panels covered each other: the stage
lay over the tally sheet and the Cuckoo's card, the card over the banner, and the chat under the
sheet from 1280x720 down, so its lines could not be read and at 1280x577 and below neither could
the box being typed in. At 800x450 and below the mouse could not reach the sheet's Vote buttons,
and the poll ran off the top of the window at 720x405 (by 15 px) and 640x360 (58 px). The fire is
laid out again: in a window on its side, two columns, the Cuckoo's card above the sheet on the
left and on the right the talk above the stage, which scrolls in its own panel when it has more
than its room; in a window held upright, one column below the banner (card, talk and stage, then
the whole sheet) that scrolls, so what scrolls up goes out of sight rather than over the banner.
On a computer the chat moves into the talk's room and scrolls with the panels; a touch screen
keeps its chat by the thumbs.

A script measured the fire in 14 windows from 1920x1080 to 640x360, two of them upright, at the
talk, the vote and the poll, playing the Cuckoo with seven lines of chat said and the chat open:
whether one panel covers another (each panel cut to what scrolls it, with its column at the top
and at the foot), whether one runs off the window where scrolling cannot bring it back, whether
the column drifts sideways, whether the mouse reaches every Vote button and stage card, and how
many lines of the talk can be read. Against the build before the fix it finds a fault in 30 of the
42 cases: every case in a window smaller than 1024x768, the chat under the sheet at 1280x720 and
1280x577, and the poll's stage over the Cuckoo's card at 1024x768. With the fix, all 42 come back
clean, and 42 of 42 with Larger text.
The one case Larger text had found first, the open chat at 640x360, overlapped the stage by a pixel
until the talk's room was made to hold at least the line being typed. Where the poll's cards do
not fit, the stage scrolls inside its panel (`STATUS.md`, Known bugs, Low).

The chat kept seven lines and showed three to five; it keeps thirty now, and an open log scrolls
back through them. Its newest line stays at the foot through a resize and a move into the fire's
column, and when it holds more than it shows its oldest line fades at the top rather than being
cut. A script checked it on the emulated iPhone 13 and iPad held upright and in a 1280x720 window,
with and without Larger text, 23 checks each run, all passed: the open log holds more than it
shows and sits on its newest line, a finger (or the wheel) scrolls it back, a new line leaves the
reader where they are, closing it goes back to the newest line, and so does a resize. The same
script found the upright campfire's column no wider than the phone or the tablet (it had drifted
23 px sideways, 54-100 px with Larger text, because the sheet's hidden "Vote" heading was placed
against the column rather than the sheet) and a sideways finger drag moving nothing. On a phone
the script first taps "Play upright anyway": until then the card asking to turn the phone covers
the screen, as it should.

The map, with Larger text in a 1280x577 window, cut its footer hint by 7 px; it scrolls now, and
at 1280x577, 1366x641, 1024x600, 960x540 and 640x360 its footer can be reached and its top is on
screen. `npm run a11y` now checks the campfire in five windows (section 8).

**Found by playing, and fixed**, before the review:

- The route-planning map was taller than a phone on its side. On a short, wide screen its words
  now stand beside the map.
- At the campfire on a phone on its side, the tally sheet and the stage overlapped. The sheet now
  runs down the left and the stage down the right, each scrolling inside the screen.
- The onboarding tip was pinned a set distance from the bottom, so on a phone 320 px tall it
  landed on the score, the boss bar or the eye. On a phone the tip, the toasts and the Cuckoo's
  panel now sit in a column under the banner.
- The plane's instruments sat under the buttons; on a touch screen they sit low in the middle,
  between the thumbs.
- On a phone held upright the banner was squeezed to a sliver between the corner panels; it now
  runs under them, the full width of the screen.

**Reviewed.** Two independent reviewers, one on input and one on layout, played the build in
emulated devices and returned 20 findings, each with the steps to see it: 2 high, 8 medium and
10 low. All 20 are fixed. The high ones: a thumb resting by the bottom or left edge made the stick
walk without moving, and run in the corner (the stick now starts exactly under the thumb); and on
an upright tablet or phone the Cuckoo's card covered the top buttons for the whole campfire. The
medium ones: with a thumb on the stick, a tap on Map, Chat, Emote or the menu did nothing, because
a browser makes no click for a second finger (the game now makes it); a quick tap on Attack in the
top-down fight was lost if the finger lifted before the next frame; an aimed throw let go while the
stick was pushed went along the stick; a desktop window 560 px tall or less lost the tally sheet's
vote column off its right edge (that layout is now for touch screens only); on a phone on its side
the column under the banner ran down behind the camouflage read-out; as the Cuckoo on a phone the
stage was left about 108 px; chat lines at the campfire arrived under the tally sheet; and on an
upright tablet the showdown score and the boss bar ran under the corner panels. The low ones: a
phone turned with a thumb on the stick ran on under the card; the stick was drawn pushed after the
page lost the focus; a tap on the valley did not close the chat; an aimed throw dragged back fired
anyway; the first mouse click after touch was swallowed; the room kept for the banner was
narrower than the top buttons; an upright phone's panels sat under the buttons; the card asking
to turn the phone was not modal to a screen reader; the outer ring of buttons covered the crate
panel on short phones; and some labels were as small as 7.8 px.

The tool checks most of the fixes on every run. The rest were checked once by a scratch script:
an aimed Yank let go with the stick pushed the other way went 0.01 rad off its aim (1.84 rad off
the stick); a mouse click after touch took the mouse at once; the crowded ring hides the crate's
note; a desktop window 1280x540 keeps the whole tally sheet, its vote buttons on it; and an
iPhone held upright went through the campfire as the Cuckoo with the top buttons free, the
stage's buttons in full and the card covering nothing.

**Found while checking the fixes, and fixed:**

- The fix for the banner kept the same room on both sides of it on a phone, as much as the top
  buttons take: the banner was squeezed to about 204 px, and a raid tip ran into the camouflage
  read-out. The banner now starts after the posse list and ends before the top buttons.
- On a phone 320 px tall the sheet's vote column was below the bottom of the screen during the
  talk. The sheet now turns to the table when the talk begins.
- As the Cuckoo, it turned before the card was drawn, and the card pushed the table down again.
  The card is now laid out first, and on a short screen it leaves the question to the stage, which
  asks it anyway.
- On the iPad on its side the poll's two cards ran 13 px off the screen; they now shrink.
- The camouflage read-out's "you" and "ground" ran together on a phone once their type was made
  larger; its columns now stand further apart.
- The tool had never seen the Cuckoo's card. It turned Cuckoo after the fire was lit, and the card
  is dealt as it is lit. It turns first now, and checks the card.
- On an iPhone held upright the campfire kept clear the room that the corner panels take in play,
  though they are not shown at the fire, and as the Cuckoo the poll's second card was left 35% on
  the screen. At the fire the banner now comes up under the top buttons, and the cards below it
  scroll if they must.

**Not covered.** Safari: every browser on an iPhone or iPad is Safari underneath, and Chromium's
emulation of one is still Chromium. Real devices: frame rate, heat, battery and a real thumb. The
home-screen app, which should open full screen on its side under its own icon (the manifest and
icons are served, but no device has opened them). Big text on a phone. The Roost and the getaway by
touch: they use the fight's and the buggy's buttons, which are checked, but neither was played
through. An upright phone plays, but cramped; the game asks for it on its side.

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
| Server, one full room | 9.6% of a core (11.7% in an earlier run) | 4.4% (6.0%) |
| Round trip, loopback | 1.4-1.8 ms (worst 5.6) | 0.1-0.2 ms (worst 0.7) |
| Server memory | 112-123 MB | 110-114 MB |

The processor figures are the ones that move from run to run; the bytes do not. Those two are
with the server's threads free to use any of the machine's four cores, as `npm run netbench`
leaves them. Held to a single core (`taskset`), the clients kept off it:

| One core of a 2.3 GHz Xeon | Server, one full room | Snapshots | Round trip (worst) |
|---|---|---|---|
| The whole core, compression on | 6.8% of it | 19.9-20.0 a second | 1.1-1.4 ms (6.5) |
| The whole core, compression off | 4.3% | 19.9-20.0 | 0.1-0.3 ms (0.7) |
| The whole core, four riders, on | 4.7% | 20.0-20.1 | 0.8-1.0 ms (6.3) |
| About a tenth of it, compression on | 4.5% | 19.9-20.0 | 1.9-8.5 ms (38.6) |
| About a tenth of it, compression off | 3.0% | 20.0-20.2 | 0.1-1.8 ms (16.1) |
| About a seventieth, on | - | the session did not get past its opening in 20 s | - |

"A tenth" is the server at `nice 10` beside a process at the normal priority that never
rests, which leaves it 9.7% of the core when both want it; a seventieth is `nice 19`. That
shares the processor the way a small hosting plan's share does over time, not moment by
moment: a plan that hands out its tenth in bursts would show longer worst round trips than
these. A full room of eight fits in a tenth of this core with half of it unused. When a room
does not fit, it runs slow: it drops a backlog of steps rather than chase it
(`server/room.js`). Render's free plan does hand its share out in bursts: section 5c.

Other window sizes were measured before choosing: a 32 KB window gives 4.9 KB/s for the same
processor and more memory per socket; a 1 KB window at the fastest setting gives 15 KB/s.

## 5a. The hosting files, without a host

Written before anything was deployed: what could be checked without a host. Render has since
built the game from its source and runs it (section 5c). Docker has still never built the image.

**The container's file set.** There is no Docker in this workspace, so the image has never
been built. The `Dockerfile`'s two stages were replayed by hand in clean folders: the files its
`COPY` lines take, the commands its `RUN` lines run. The run-time folder comes to 2.6 MB: the
built client (1.7 MB), the server's source (0.6 MB) and one package, `ws` (0.25 MB). Before
`three` and the two fonts were moved to the build-time list it was 28 MB. Started from that
folder with `NODE_ENV=production` and nothing else, the server passed 19 checks: the page, its
script, stylesheet, three preloaded fonts and the licences; the image's own `HEALTHCHECK` command (exit 0
against the server, 1 against a dead port); two riders making and joining a posse over a real
WebSocket and starting a session; a debug command ignored; no fault in `/stats`; and a clean
stop.

**Stopping.** The server had no handler for the signal a host stops it with. A posse would
have watched "Connection lost - riding back…" until the next server answered that it had never
heard of them, and as process 1 in a container Node would not have stopped at all until
killed. Now, measured with riders connected: once the server has been up a few seconds it
tells them, closes their sockets and exits with code 0 in 8-20 ms. Stopped during its first
second or two it takes up to 1.3 s (the start-up compression of the client finishes first);
with sockets that never answer, 2.0 s, which is its own limit.

**In the browser** (headless Chromium, a hosted posse on the trail, 9 checks, no page error).
Stopped politely, the server's sentence is on the title screen 62 ms later, the page has let
go of its seat and is not reconnecting behind it. Killed outright, the page says it is riding
back and keeps trying; when a new server comes up on the port, the page is told that the posse
is gone because the server was restarted, where it used to be told that there was no posse by
that name.

**Licences.** The works by others that every player is sent (three.js and the two typefaces)
now have their licence texts sent with them: `/licenses.txt`, text, linked from the title
screen and opened in a new tab without leaving the game (checked in the browser and by the
end-to-end test). With one of the three taken off the build's list, the build stops and names
it.

**The Render blueprint.** `render.yaml` validates against the JSON schema Render publishes
for these files (fetched 15 December 2026) with no errors. The validator can say no: seven
broken copies are each refused - an unknown plan, an unknown runtime, an unknown region, a
misspelt key, a variable with no name, a service with no name, and `off` left unquoted, which
YAML reads as a boolean. Render's own facts in the file and in the README (what the free plan
is, what happens when `plan` is left out, how the Node version is chosen) are from its
documentation as read that day.

## 5b. The open internet: an independent review of the server's defences

Before the game went on a public address, its defences (commit `323727d`) were reviewed by a
second engineer from the code alone, who wrote a script for every claim and ran it against a
real server, and through a real page where the claim was about the page. Nine findings, all
reproduced, all fixed. Each fix was checked by running the reviewer's script again, unchanged.
Three were given a twin as well: one waited for the fault and, with the fault gone, never stopped
waiting; two looked at 20 and 30 seconds, before a silent line's 30 are up. The end-to-end suite
has a test for each finding.

| | Found | Now | The reviewer's script, again |
|---|---|---|---|
| Critical | Three addresses could keep the line ceiling full, so nobody else got in: a line counted until its far end finished closing (30 s if it never does), and a new line held its place for 15 s without saying which posse it wanted | A line stops counting when the server lets it go, and one that will not finish closing is cut 2 s later. Lines that have not said which posse they want are capped, 8 an address and 256 in all; the game says it the moment its line opens | With room for one line, the next got in after 10 s (45 s before). Twelve visitors filling the server together: all twelve got in (none before) |
| High | Any refusal made the page forget its saddle, so a rider refused once after a blip (valley full, too many from one place) never got it back, and on joining again took a bot's saddle: two of them in one session | Every refusal carries a word as well as a sentence. The page forgets its saddle only when the answer is final (the posse is gone or rode on without you, another window took the seat, the server restarted) and otherwise keeps it, with the code filled in | Refused with "The valley is full right now", the code is filled in, Join gives back the same saddle, and the roster has one of her |
| High | Somebody else at the rider's address (a household, a school, a phone network) trying 20 wrong codes locked a seated rider out of their own posse for ten minutes | A seat token is let in whatever the address has been guessing | Over a socket and through the page: mid-session, the rider's line drops while the address is locked out, and the page rides back into the same saddle |
| High | Nothing let go of a line in a posse that went quiet: three lobby tabs left open held every posse a three-posse server has, for as long as they stayed open, and a rider whose device slept was never handed to autopilot | The server asks a quiet line "still there?", which the game answers; one silent for 30 s is let go, and mid-session its saddle goes to autopilot. With the valley full, an empty lobby gives way to a new posse, then one that has waited 30 minutes without riding out; a session never does. A server with room for fewer than eight posses lets each address start one | After 40 s the silent lines are closed ("silent"), their posses gone, and three other visitors each start one. The sleeping rider is on autopilot |
| High | IPv6 was counted by the /64, which multiplied every per-address limit by 256 for a /56 and by 65,536 for a /48: a /48 could try 1.3 million codes in ten minutes, against 331,776 codes | Every limit is kept per /64 and also per /56 (twice the share) and /48 (four times) | Five /64s in one /56 start 4 posses, then no more (10 before). 8,424 codes tried from 468 /64s in five seconds: 80 looked up, the /48's budget, the rest refused. Lines that never speak, from three /64s: 10 more held, which fills the /56's allowance (72 before) |
| Medium | A reconnect timer left over from an unanswered server opened a real socket in the middle of a solo game, and the server's answer stopped it | The timer is kept and cleared, and solo play never opens a socket | Solo stays solo: no socket, no posse on the server, Ride out works |
| Medium | Asking again to start a posse, after the answer was lost on the way, made a second posse (and a third) | "Start a posse" carries a one-off word, kept on the posse it made; asking again with it gives that posse back, even after the line that asked first has closed | Two answers cut by a proxy: one posse on the server (three before) |
| Low | Timing and limit settings were not checked: `15s` closed every line before it spoke, `60s` ran the sweep every millisecond, a typo turned a limit off | Every setting is checked; one that makes no sense is named in the log and its default used | The bad values are named and posses can be started |
| Low | An address written with a port was read as IPv6, so every connection was a new visitor; a header sent twice gave the visitor's own copy | Ports, brackets and zones are stripped and the result checked; the last copy of a header is the edge's | Ports stripped; the last copy used |

Also run again: a household riding back after a restart; 1,180 lines opening and closing every
way a line can, after which every counter is back where it started; the page's messages while
the server is out, back, and gone for good. All as before.

Left as it is: someone with many addresses can still fill a small server (two posses on the
free plan), and guessing codes from many addresses at once is limited per address, not in total.
A code guessed right lets a stranger into a lobby, or into a bot's saddle mid-session; never
into a person's saddle, which takes a 128-bit token.

## 5c. The live service

The game has been on Render's free plan since 15 December 2026, at
<https://chroma-gulch.onrender.com>, built from this branch in Singapore. Everything here was
measured on that service, or on a server in this workspace held to what was measured there.
`tools/soak.mjs` plays a posse on a server over real sockets for as long as a session lasts;
`tools/coldstart.mjs` times a server from launch to a posse.

**The plan.** Render's metrics give the service 0.15 of a processor and 512 MB. Its processor is
slower than this workspace's: from launch to an open port the server took 14.7 s there and
10-11 s here held to the same share. Linux hands out such a share as a slice of every 100 ms by
default (Render's period cannot be seen from outside), so the runs below hold a server here to
15 ms in every 100 with a cgroup, which needs root:

```bash
mkdir /sys/fs/cgroup/cpu/cg015 && echo 15000 > /sys/fs/cgroup/cpu/cg015/cpu.cfs_quota_us
```

```bash
sh -c 'echo $$ > /sys/fs/cgroup/cpu/cg015/cgroup.procs; exec node src/server/index.js'
```

**Who a visitor is.** Measured with `CG_SHOW_FORWARDING=1`, since turned off, for page requests
and for the game's own lines. Cloudflare is in front of Render's proxy. `cf-connecting-ip` names
the visitor on both, and Cloudflare refuses a request that brings its own (403, "error code:
1000"). `x-forwarded-for` is "visitor, Cloudflare, Render" on a page request but "whatever the
visitor wrote, visitor" on a game line; `true-client-ip` is overwritten, `x-real-ip` removed,
`forwarded` passed on as sent. So the server reads `cf-connecting-ip` (`CG_ADDRESS_HEADER`), with
one hop of `x-forwarded-for` behind it (`CG_TRUST_PROXY=1`).

**A whole session**, played from this workspace through its proxy
(`node tools/soak.mjs --minutes 45 --walkers 4`):

| A posse of eight on the live server | |
|---|---|
| Riders | One who never touches a key, four walking in circles who send input 60 times a second, three bots |
| The session | 29.3 minutes, all 14 phases, to the ending and back to the lobby |
| Lines dropped, rides back, errors, faults | None |
| Snapshots | 34,977 to each walker, 19.9 a second |
| Round trip, 877 pings | Median 257 ms, 95th percentile 264, 99th 284, worst 416 |
| Down, per rider | 2.1 MB a minute; the lines were not compressed (below) |
| The server's processor | 4.4% of one of Render's processors on the trail and at the campfire, 7.1% in a raid or a showdown |
| Memory | 41-60 MB by Render's meter; 104 MB by the server's own count at the end |
| The server's loop, late | 99% of the time by at most 4 ms, except in the first raid (22 and 60 ms). The worst moment of a minute: under 100 ms in all but six, which were the first raid's start (202 ms), the second raid's (657 ms), the Roost's (375 ms) and three of 171-182 ms |
| Steps over 50 ms | 28; the longest 282 ms, at the Roost |

The server offered compression and no line took it up. The lines went through this workspace's
proxy, which is the likely reason: its notes say it does not carry WebSocket upgrades at all, and
the lines it did carry lost their closes (below). A browser elsewhere would have had compression,
until the blueprint turned it off for this plan (below).

The slowest steps, timed one by one in bot sessions of eight with this workspace's whole
processor, are the first one or two of a raid or of the Roost: 4-16 ms, nearly all of it the bots
planning their sneaks. Every other step is under 5 ms, and the average is 0.08 ms. That is not
enough to explain 657 ms on its own; a garbage collection under the 15 ms share would, but the
server's log cannot tell which it was.

**Asleep and awake.** The free plan stops a service that nobody has called for 15 minutes. This
one was stopped at 13:08:43, 15 minutes to the second after the session above ended. A page
request at 13:10:31 woke it: Render had it running at 13:10:36, the server opened its port at
13:10:51, and the request was answered 22.8 s after it was sent. The valley was then laid out
before the port opened (below). Then one posse sat in its lobby for 19 minutes, its line
pinging every 2 s as the page does, and nothing else called the server
(`--lobby --quiet`). The line stayed open, and the server at the end was the one from the
start: up 18 s at the first reading, 1,161 s at the last, 1,142 s later. So a page with the
game open keeps the server awake, in a session or in a lobby. Render's request log for the
service came back empty, so whether it counts the line's messages or only the open line is not
known.

**Starting sooner.** The server used to lay the valley out before it opened its port: 0.8 s of
its 1 s of start-up work, and 10 s on the free plan's share, while the visitor who woke it
waited. Now the port opens first and the valley is laid out after it, a few milliseconds at a
time between requests (`buildWorldSoon` in `src/shared/world.js`). A posse asked for meanwhile
waits for the valley, its line answered while it does, and the menu says "Rounding up a posse…".
`node tools/coldstart.mjs --runs 3`, then `--cpu 0.15 --runs 2`, each also with `--app` set to a
copy of the game from before:

| From launch | Before, whole processor | Now | Before, held to 0.15 | Now |
|---|---|---|---|---|
| Port open | 0.98-1.30 s | 0.08-0.13 s | 9.3-10.0 s | 0.9-1.0 s |
| The page answered | 1.00-1.32 s | 0.14-0.23 s | 9.4-10.1 s | 1.8-2.0 s |
| The files it asks for next | 1.01-1.32 s | 0.23-0.34 s | 9.5-10.2 s | 2.7-3.7 s |
| A posse started | 1.02-1.34 s | 1.13-1.30 s | 9.6-10.3 s | 11.2-12.1 s |

On a cold server a posse now comes a second or two later than before, because the page and its
files are served first. A visitor is still reading the menu by then.

**A cold wake, live**, on 16 December 2026, with the port opened first. The service had been
asleep since 07:50, stopped 15 minutes after its last caller. At 10:28:20 this workspace asked for
the page, then the six files it names, then for a posse over a game line, and timed each answer;
Render's log of the same wake sits alongside:

| After the request | |
|---|---|
| 5.3 s | Render starts the server |
| 7.3 s | its port is open |
| 12.4 s | Render's health check calls it |
| 13.9 s | the page arrives |
| 15.3 s | and its six files |
| 16.4 s | the game line is open |
| 22.3 s | the posse: the valley was laid out 16.7 s after the server started, and the posse began in the same millisecond |

The page comes 9 s sooner than the 22.8 s before the change, and the posse at about the time the
page used to. Most of what is left is Render's: 5.3 s to start the server, then 5 s before its
health check calls and the visitor is let through. The valley took 16.7 s here, against
11.2-12.1 s on a server held to 0.15 of a processor in this workspace; two other wakes in the
log that night, by visitors unknown, took 16.7 and 17.4 s.

**Reviewed.** An independent review of the change, each finding checked by a second reviewer,
confirmed two faults. A posse asked for while the valley was laid out switched the line's 10 s
limit off for good, so a line refused once the valley was ready (the valley full), or whose
waiting ask was dropped because it had used up its message budget meanwhile, stayed open with no
limit and held one of its address's 8 places, and one of the server's 256, for lines without a
posse. And a posse asked for just before a host stopped the server was still started, as was one
asked for after the signal on a warm server. Both are fixed, and the end-to-end test catches each
if it is put back (section 1). The review's own five scripts, run again on the fixed server: no
posse started after the signal, warm or cold; refused lines let go within 2 s of the valley being
ready; a flooding line still given its posse; and the count of lines without a posse back to 0.

**Stalls, and why.** A snapshot is due every 50 ms. Held to 15 ms of every 100, the server stops
whenever it and its helper threads (the garbage collector's, the compressor's) have used their
15 ms, until the next 100 begins, so a moment of extra work costs whole periods. A posse of eight
(five scripted riders, three bots) for ten minutes on a server here, the gaps between snapshots
at one walker:

| Held to | Gaps over 100 ms | Over 150 | Over 250 | Longest | Periods held back, of 6,000 |
|---|---|---|---|---|---|
| 0.15, no compression (three runs) | 6-14 | 1-3 | 0-1 | 212-263 ms | 73-124 |
| 0.15, compression | 47 | 16 | 4 | 354 ms | 359 |
| 0.5, no compression | 0 | 0 | 0 | 80 ms | 3 |
| 0.5, compression | 0 | 0 | 0 | 92 ms | 5 |

Running the garbage collector on one thread (`--single-threaded-gc`) or with one helper
(`--v8-pool-size=1`) made no difference larger than the spread between identical runs.
Compression made at least three times the stalls, so the blueprint turns it off on the free plan
(`CG_WS_DEFLATE=0`): a rider downloads 2.1 MB a minute instead of 0.3. On half a processor, the
smallest paid plan, nothing stalled either way.

**Two posses at once.** Two posses like that on one server held to 0.15, no compression, ten
minutes: no line dropped and no fault. The gaps between snapshots at a walker: over 100 ms 32-36
times (one posse alone: 6-14), over 150 ms 3-6, over 250 ms once, the longest 262 and 362 ms. The
server used 38 s of this workspace's processor in 606 s and was held back in 379 of 6,050
periods (28 s). The blueprint allows two (`CG_MAX_ROOMS=2`); three were not tried.

**The room's clock.** A room used to look at the clock every 4 ms and run the steps that had
fallen due; it now sleeps until the next one is due. One posse for ten minutes: 3.2% less
processor with the whole processor (27.3 s to 26.4 s), 2.6% held to 0.15 (27.2 s to 26.5 s).
Held to 0.15 the stalls were no different beyond the spread between runs (6 and 8 gaps over
100 ms; the longest 259 and 263 ms).

**A line that loses its close.** From this workspace, a line the server closed lost its close on
the way: the server's last words arrived, the close did not, and the line stayed open at the
page for about 20 s more. A window whose saddle is taken up in another window is now told so in
words first, and the page lets go of a line that has said nothing for 5 s after a ping and rides
back into the same saddle. In a real page behind a proxy that freezes the line, a dead line was
noticed in 7.7 s in the lobby and 6.9 s in a session, and the rider was back in the same saddle
at 8.8 and 8.1 s. Before, the page sat frozen for 33-36 s, and in the lobby came back as a
stranger.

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
- The camouflage read-out against what the server says is showing, in a raid: "Outside the nest"
  at the buggy, "Hidden" painted and still, "Hidden - creeping", "Walking shows a little" and
  "Running shows through any coat", each at the moment the simulation's own figure changed.
- The last day's new rules as a player meets them, with real keys in two getaways (33 checks,
  no page error): "Take the stick" at the cockpit; the pilot's panel and a notice saying the
  wheels are chocked, and a plane that does not roll at full throttle; the walk to the rim that
  stops at it and says why; the thrown egg, the notice to the thrower and "Hands off this one
  for 18 s" with no hold ring; a bot taking the egg from a rider who sat on it, the notice
  naming who and for how long, and the same read-out beside the new carrier; hauling a bot off
  the stick, being told it is not yours either, and being offered only a passenger's seat.
- The campfire's tally sheet with eight riders, at thirteen window sizes from 900x600 to
  1920x1080, six of them with Big text: every Vote button inside the sheet, nothing to scroll
  sideways, every row the same height, names and buttons centred in their rows. Before, on the
  hosted game at 1280x720, the buttons ran 65 px past the sheet's edge and were cut off; at
  1024x768 with Big text the new width was still 71 px short until the columns were let close up.
- At the campfire, the "Night n" card, the banner at the top (also with the third line a poll
  rule adds) and the tally sheet, at eight sizes: no two overlap. Before, the sheet covered the
  left half of the card and a corner of the banner, and in narrow windows the banner's second line.
- A hint and the action prompt at eight window heights from 600 to 1080: apart at every one.
  Before, below about 930 px the hint sat on top of the prompt.
- The intro with two people in a hosted posse: the one who has closed their card is told the
  posse is waiting for the rest; six seconds in, with the second still reading, the fire waits;
  the trail begins 45 ms after the second closes theirs.

## 7a. The launch trailer and its social cuts

Measured on the files `tools/trailer/` made (`dist/hype`, not committed), not asserted by a test:

- Every one of the 34 shots looked at in frame sheets, first at 640x360 and again at 1920x1080.
  Those that read badly at first were restaged and looked at again: the camera sat inside the
  buggy's roll cage for the swap, the tossed egg left the frame, the accuser stood behind the
  campfire's flame, the zoom on the Cuckoo's card landed on the wrong column, the tally sheet was
  too small to read, and the horse, spotted and quick-draw shots were framed too wide.
- The score rendered as three stems and measured: the music's onsets fall within 10 ms of the
  eighth-note grid at 120 beats a minute; each of the 29 designed hits starts on the mark its shot
  set (2.50, 7.96, 24.00, 31.43, 37.90, 41.99, 47.30, 50.33, 51.99, 59.43, 60.33, 68.00 and
  73.59 s among them). The game's own sounds sat 19-26 dB under the music in the heist and were
  raised by about 5 dB.
- Loudness of the whole file, ident included: -14.1 LUFS, range 5.9 LU; the score's peak is
  -1.3 dBFS. Streams: H.264 High at level 4.1, 1920x1080 at 30 frames a second, BT.709 at
  limited range; AAC-LC at 48 kHz, stereo.
- Flashes, by a check that follows WCAG 2.3.1 on an 8x4 grid of the frame (a flash is a pair of
  opposing changes of 0.1 in relative luminance with the darker side under 0.8): the trailer holds
  at most four changes, two flashes, in any one second. The studio ident in front holds eight,
  four flashes, in the seconds that start between 5.63 and 6.03 s, over the limit of three. It is
  the owner's film and left as they made it.
- Found and fixed while cutting: the rewind's frames were saved with full colour resolution
  (JPEG 4:4:4) and the rest at 4:2:0. ffmpeg rebuilds its filters when the format changes in the
  middle of a sequence, and that restarts the frame counts its trims and fades go by: the vertical
  teaser came out 24 s long, made of the wrong shots, and the trailer's fades would have landed
  wrong. The rewind is now written at 4:2:0 like the rest, and the teaser runs its 32 s.
- The vertical teaser (1080x1920, 32 s), the six clips and the thumbnail looked at frame by frame
  in sheets. Over a bright shot (the tally's paper, the sky behind the horse) the words above and
  below the film were hard to read; a dark band behind them fixed it.

## 7b. The campfire and the chat, reviewed again

An independent review of the campfire's layout and the chat's scrolling (section 7) found nine
faults. Each was shown in a browser before it was fixed, then fixed, then checked again by a second
reviewer who had not made the fix, with the first reviewers' scripts and new ones of its own:

| Fault | Before | After |
|---|---|---|
| On a touchscreen laptop or a tablet with a keyboard, a finger at the fire closed the chat | the chat shut and what was typed was lost | it stays open with the draft, and Enter sends it |
| Back online across the fire's start or end, the campfire did not follow | lit on the next day's trail, or dark at the fire with no Vote buttons | it follows the game's state every frame |
| A reader scrolled back in the chat was thrown to the newest line when the chat moved into or out of the fire's column | 200 px back became 0 | 200 px stays 200 |
| With the chat open but the keyboard elsewhere after a click, Y, N and Escape did nothing and Enter pressed the clicked button again | a second "Let them stay" sent | Y and N vote, Escape pauses, Enter sends the message; a button reached with Tab still answers Enter |
| In an upright window each chat line pushed the stage and the sheet down | about 20 px a line; a click aimed at one rider's Vote called a vote on another | nothing moves |
| On a narrow sheet, headings and a count showed over or beside the pinned Vote column | four headings drawn over it | only its own blank heading |
| The tally sheet jumped as the Cuckoo's card came and went | its top at 100, 240, then 100 px | it stays put |
| The emote menu opened under the campfire's panels | 0-3 of its 8 buttons could be clicked | 8 of 8 |
| In an upright window Tab visited the sheet before the stage drawn above it | the sheet and its Vote buttons, then the stage | the stage, then the sheet |

Twenty-two checks in `npm run a11y` and four in `npm run touch` now catch these; run against the
build before the fixes, they fail.

The second reviewer found one new fault, made by the fifth fix: the chat's fixed height in an
upright window was kept even with nothing said, and pushed the sheet's Vote buttons down by about
255 px, out of the window. The first answer let the chat give up room to the sheet, down to about
four lines. A third reviewer, again one who had not made it, broke that: folding the tally sheet
gave its room back to the chat, the fold button moved 146 px down, and a second click there picked
a card in the poll. So the chat has a fixed height again, set by the window alone and lower than
the first: 12% of the window's height plus about two lines, and never less than the newest line at
its longest (140 letters) with Larger text. Nothing said, folded, opened or shown moves it. At the
start of the talk (the first Vote button's top, and how far the campfire's column runs past the
window):

| Window | First fixed height | The chat giving up room | Now |
|---|---|---|---|
| 760x1000, as the Cuckoo | 933 px, 209 px | 796 px, 72 px | 833 px, 109 px |
| 760x1000, in the posse | 815 px, 90 px (the reviewer's run) | 725 px, 0 | 715 px, 0 |
| 900x900, in the posse | 791 px, 164 px | 677 px, 49 px | 701 px, 74 px |
| 600x800, as the Cuckoo | 952 px, 423 px | 817 px, 288 px | 872 px, 343 px |

Measured again after the fourth review's fixes below (the talk now keeps a line for riders who are
ready), the first Vote button starts at 740 px at 760x1000 in the posse (the column 16 px past the
window), 838 px there as the Cuckoo (114 px), 825 px at 900x900 as the Cuckoo (198 px) and 855 px at
600x800 as the Cuckoo (327 px).

The giving-up chat put the first Vote button 24-55 px higher in three of the four windows; that is
traded for a layout in which nothing moves under the pointer. In each window, through new lines,
the chat opening and the sheet folding, the chat, the stage, the sheet and the Vote buttons stayed
where they were, and a real click on a Vote button called the vote on the rider aimed at. At
360x640 the chat is 120 px tall (143 px with Larger text), and the newest line, at 140 letters,
shows whole.

The third reviewer also found faults that were there before either answer, and the first answer's
own two (the stage's buttons rose 16-26 px as the stage grew; a browser without `:has()` dropped
the chat's height) went with it. Each was shown in a browser, fixed, and run again:

| Fault | Before | After |
|---|---|---|
| Held upright and scrolled down to the sheet, with the chat across the column's top and full (each new line drops the oldest), the browser held a chat line still on screen by scrolling the whole column | 23-59 px a line; a real click aimed at Pickles called the vote on Clementine | nothing moves, through 4 lines at each of 25 scroll positions in the talk, the vote and the poll; the click calls the vote on the rider aimed at |
| Folding the tally sheet, held upright | its fold button moved 146 px, and a second click picked a card in the poll | the fold stays under the pointer |
| On a touch screen, putting the keyboard away (a tap on one of the fire's panels) | what was typed was thrown away | it waits for the chat to open again, as after a tap on the valley |
| A mouse on the chat being typed in, after a finger (a touchscreen laptop's) | on a tablet the keyboard left the chat (typing went nowhere, Escape paused the game); on a phone the caret jumped to the middle of the line | the chat moves into the fire's column with the keyboard, the caret where it was |
| In a phone-sized window held upright, the banner wraps to three lines | it covered the top 16-19 px of the campfire's column | the column starts below the banner, however many lines it has (the HUD measures it) |
| One word as long as the line | the chat scrolled sideways | it breaks |

One more turned up while these were checked. The touch layout stacks the fire's panels another
way, and the first finger after a mouse brings it in as it lands; the browser then gave the tap's
click to whatever the new layout had put under the finger. On both emulated phones a tap aimed at
one rider's Vote button called a vote on another (Juniper's on Slim; Biscuit's on Hank). The tap
that brings the touch layout in now does nothing else when a different control has come under the
finger; where the same one is still there (an iPad on its side), it is pressed as aimed.

Eighteen checks in `npm run a11y` and twelve in `npm run touch` (three on each device) now cover
these. Run against the code before these fixes, they fail: the column scrolling under new lines,
the fold and the banner in `npm run a11y`, and on all four devices the mouse, the draft and (on the
phones and the upright iPad) the first tap in `npm run touch`.

A fourth reviewer, who had made none of these fixes, then tried to break them, with the earlier
reviewers' scripts and 29 of its own. New chat lines, the chat opening, the banner's place, one very
long word and the draft kept on a tap all held. It found nine faults, four of them clicks that
landed on the wrong control. Five came in with the fixes above (one of those four, and four smaller
faults); the other four were older. Each was shown in a browser, fixed, and the reviewer's own
scripts run again on the fix:

| Fault | Before | After |
|---|---|---|
| Held upright, the "Ready to move on" line came up under the talk as riders got ready | every Vote button moved about 26 px down, and a click aimed at one rider called the vote on the rider above | the line is always there, with room for every name; through seven riders getting ready nothing moved, and the click called the vote on the rider aimed at |
| Poll cards stacked upright grew and shrank as picks came in | with Larger text, a pointer resting on card A ended up over card B, and the click picked B | each card keeps room for every rider's pick, shown in seating order; the click picks the card aimed at |
| A vote being called put "Let them stay" where "I've said my piece" had been | a click aimed at the Ready button voted | a button that has just come up ignores a mouse click or a tap for a second; a key is answered at once |
| Folding the tally sheet with the column scrolled down to its end | the column was pulled back to its new end: the fold moved 282-432 px and the second click picked a poll card | the fold stays under the pointer, and a second click opens the sheet again |
| The chat opened from the keyboard with its field out of sight (upright) | the column scrolled to the field and stayed there after sending, the pointer over something else | it scrolls back to where it was as the chat closes |
| The first finger after the mouse, when it dragged | for 1.5 s it swallowed Enter or Space on the focused button | only a tap's own click is held back |
| A first tap just past a button's edge, which Chrome moves onto the button | pressed nothing (7 of 7 on an iPad on its side) | presses it, when the button has not moved |
| A mouse press on Send, then a finger | the finger could not put the chat away | it can, and what was typed is kept |
| Phone-sized windows and Larger text: the banner was taller at the talk than the rest of the night | the column jumped 18-23 px about 0.1 s after the talk began or ended | the banner keeps the height of its longest line all night, and the column is placed under it in the same frame; Chrome's record of layout shifts shows none at the fire's start |

Two more turned up while the fold was checked. Chrome's own scroll anchoring answered the fold
too, and the two together overshot by the column's 10 px gap. And at the talk, where what was left
after folding was shorter than the window, the blank kept at the column's foot was too short, and
the fold still moved 208 px. Both are fixed: the reviewer's fold script passes at the talk and the
poll, from 380 px down and from the end, as the Cuckoo and with Larger text, and scrolling back up
afterwards moves nothing in sight while the blank goes.

What this costs: a quick second click may be needed right after a vote is called or a poll comes
up; held upright, the ready line and the poll's cards take room for every rider's name; in narrow
windows the banner keeps a line it does not always need.

Twenty-three checks in `npm run a11y` and twelve in `npm run touch` (three on each device) now
cover these, and pass. Run against the code before these fixes, the fold from just above the sheet
and from the column's end, and the ready line, fail at 600x800 and 360x640; in `npm run touch` the
press on Send fails on all four devices, and the edge tap on the iPad on its side. The others have
not yet been shown to fail there: the walk on that code stopped at the vote, and the touch check for
a drag then Enter looked for the ready button by a name only the fix gives it (it now finds it by
its label).

## 8. Accessibility

```bash
npm run a11y        # one ride with the keyboard alone: 147 checks, 17 states audited. About 105 s.
```

`tools/a11y.mjs` takes one ride from the title screen to the results in headless Chromium and
fails if any check does. The phases between the stops are skipped with the debug commands;
every choice a player makes on the way is made by pressing keys. It checks four things.

**The rules (17 checks).** Seventeen states of the page are audited against the WCAG A and AA
rules with AccessLint (`@accesslint/core` 0.21, run inside the page, each state at rest): title,
settings, how-to-play, lobby, role card, plan map, trail HUD, pause, the leave card, raid HUD,
showdown HUD, the campfire while talking, while voting and at its poll, the Roost HUD, getaway
HUD, results. All seventeen come back with nothing.

The first audit, of ten of those states and before anything was changed, came back with 48
findings, which were seven defects seen over and over:

| | First audit, ten states | Now, seventeen |
|---|---|---|
| Serious | 17, from three defects: the primary button (paper on rust, 4.27:1; ten times), the lobby's ready tags (white on green, 3.48:1; four times), the posse-code field named differently from its visible label (three times) | 0 |
| Moderate | 30, from three: no main landmark (ten times), content outside any landmark (nineteen), a heading level skipped on the lobby's cards (once) | 0 |
| Minor | 1: an empty table header at the campfire | 0 |

**The keyboard (34 checks).** Rules cannot see where the keyboard is, where it may go, or
whether the control it lands on does its job:

- **Cards** (settings, how-to-play, role card, pause, leave): each opens as a named dialog with
  the keyboard inside it. Twenty-five presses of Tab in the settings card reach its nine
  controls and nothing behind it. Escape closes a card and the keyboard goes back to the button
  that opened it. Settings and how-to-play opened from the pause card return to the pause card.
- **Leaving** asks first, and the answer that keeps you in the game has the keyboard.
- **The lobby** takes the keyboard when it opens, on its heading and not on a button, so a key
  still held from the title screen starts nothing. Space on a chameleon card picks it and the
  card says so; Enter on the bot stepper adds a rider.
- **The plan map**: the keyboard goes to the map but to no nest (Space and Enter pressed as it
  opens vote for nothing); Tab walks the nests on offer and Enter votes.
- **The campfire**: Tab reaches each "Call a vote on ..." button, Enter calls the vote without
  opening the chat box, Space on "Let them stay" casts it, Enter on a would-you-rather card
  picks it, and the chosen button says so. Before this pass the game kept Tab and Space for
  itself at the fire and none of this could be done without a mouse.
- **The results** take the keyboard on "Ride again", everything behind them is out of reach,
  and Enter brings the posse back to the lobby.
- **Sliders** say their value as it is written beside them: 59° for the field of view, a
  percentage for a volume, not a bare number.

**Small windows (13 checks).** At 1280x577, 1366x641, 1024x600 and 640x360 (a 1280x720 window at
200% zoom) the title and the lobby either fit or scroll, with their top on screen, their last
control reachable, and nothing off to the side. Before, the lobby's top was cut off in any
window shorter than its content. Where one scrolls (the title at 640x360, the lobby at all four),
the mouse wheel turned over its words must move it. That part came late: the check used to scroll
the screen by script, which always works, and so it never saw that the wheel and every touch fell
through the title and the lobby to the valley behind (section 4a). Against the old style sheet the
five wheel checks fail, the wheel landing on the canvas; with the fix, none do.

**The campfire in small windows (24 checks).** The walk rides its campfire as the Cuckoo, whose
card is the panel most likely to crowd the others, and stops the fire's clock while it tries the
four windows above and two held upright (600x800, and 360x640, a phone's size, added with the third
review of section 7b), at the talk and at the poll. In each, no panel
may cover another (the tally sheet, the Cuckoo's card, the stage, the banner, the chat; each cut
to whatever scrolls it, with the campfire's column at its top and at its foot), nothing may run
off the side, the mouse must reach every Vote button and every card on the stage, and the talk's
newest line must be readable, in the campfire's column. Run against the build before the fix, all
twenty fail and the other 64 checks pass: the chat lies under the sheet at 1280x577, 1366x641 and
1024x600; at 640x360 the card, sheet, stage and banner cover each other and four Vote buttons
cannot be clicked; held upright, the card lies over the banner. With the fix, none fail. At
360x640 the banner wraps to three lines and, before the third review, covered the card.

**The campfire held still (59 checks).** In the same six windows, at the talk and at the poll:
a new line in the talk must move neither the stage, the sheet nor any Vote button; where the
sheet is too narrow for its table, the Vote column must stay under its own heading at both ends
of its scroll and stand at the sheet's edge; and each of the emote menu's eight buttons must be
the thing under the mouse at its centre. In the window held upright, the stage must also come
before the sheet in the page, as it is drawn, so Tab takes it first. Held upright, the column is
then scrolled to put the talk across its top, with the chat full (each new line drops the oldest),
and three new lines must move neither the column nor the panels; and a real click on the tally
sheet's fold must leave the fold under the pointer, so that a second click opens the sheet again,
from the column's top, from just above the sheet and from the column's end. Riders saying they are
ready, and picks coming in at the poll and changing sides, must move nothing under the pointer; the
chat opened from the keyboard with its field out of sight must show it, and closing it must put
the column back; the banner must be as tall at the poll as at the talk, in all six windows; and a
mouse click the moment a vote comes up, where the talk's buttons were, must change nothing.
Against the build before the second review's fixes (section 7b) the first of these fail, against
the build before the third review's the next two do, and against the build before the fourth
review's the fold from just above the sheet and from the column's end, and the ready line, do (the
rest have not yet been run against it; section 7b).

The tool was run once against a build with the old button colour and with the campfire's Tab
rule taken out: 14 of the 59 checks it had then failed (ten rule audits, four at the campfire). With both
put back, none do.

Looked at once, by hand, and not part of the tool:

- The contrast of states the audit never met (a "throw them out" chip, an empty saddle, a
  waiting voter, an error line, placeholder text, the focus ring on each paper tone) was
  computed and brought to 4.5:1 for words and 3:1 for the ring.
- One-time hints: one that belongs to the trail is no longer shown over the raid, none appears
  under a card, and one that never got its turn is offered again another day (`tests/unit/hints`
  holds the rules; a fresh browser was watched doing it).

What none of this makes it: the play itself is a 3D action game and needs sight, a pointer or
gamepad, and quick hands. No screen reader has been run against any of it, and nobody with a
colour-vision deficiency has tried the camouflage read-out that was written for them.

## 9. Not tested

- A real GPU, at any quality level. Frame rate, 1% and 0.1% lows and VRAM are unmeasured.
- People. No group has played a session; pacing (35 minutes), balance and whether the social
  game works are unverified.
- A bad connection. The hosted server has been played from one place, a data centre 257 ms
  away, by scripted riders who predict nothing (section 5c). Loss, jitter, a home or phone
  connection, and driving against a distant server are untested.
- Firefox, Safari, and real phones and tablets: touch has run only in Chromium's emulation of
  them, drawn by a software renderer (section 4a).
- More than two posses at once under load, or two for longer than ten minutes (section 5c).
  The longest session played on the live server was 29 minutes.
- A container runtime: the image has never been built (section 5a). Render builds the game
  from its source instead.
