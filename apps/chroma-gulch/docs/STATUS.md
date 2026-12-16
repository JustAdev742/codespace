# Chroma Gulch - Status

What is built, what is not, and what is wrong with it. Written 15 December 2026.
`TESTING.md` holds the evidence for every "tested" on this page.

## In one paragraph

The whole game can be played from the title screen to the results, alone with bots or with four
to eight people on one server: three days of trail, raid, showdown and campfire; the Cuckoo; the
four chameleons; buggy, horses and plane; six would-you-rathers; the Roost, Don Gallo and the
flight out. 282 automated tests and 22 end-to-end tests hold it to its rules. It plays by
keyboard and mouse, gamepad, or touch on a phone or tablet. It is hosted at
<https://chroma-gulch.onrender.com>, on Render's free plan, where scripted riders have played a
whole session over the internet. It has **not** been played by a group of people or drawn by a
real graphics card or a real phone, so pacing, balance, frame rate and feel on a bad connection are unknown. Everything seen and heard is
generated in code: nothing is a stand-in for an asset still to come, and that is also the ceiling
on how it looks.

## Roadmap

| Stage | State |
|---|---|
| 1. Foundation: stack, architecture, build, tests, conventions | Done |
| 2. Vertical slice: one valley, a nest, buggy, crate, fragile eggs, camouflage, birds, raid, showdown, campfire | Done |
| 3. Multiplayer: 4-8 players, authority, hidden information, reconnection | Done, and hosted: a whole session played on the live server by scripted riders 257 ms away (`TESTING.md`, section 5c). Not yet by people. |
| 4. Complete core: Cuckoo, four chameleons, horse, plane, three days, polls, Lone Ranger, the Roost, Golden Egg, boss | Done |
| 5. Presentation | Partly. Art, animation, audio, music, HUD, menus and onboarding exist throughout; see "Not built" for what the brief asks for that is missing. |
| 6. Quality assurance | Partly. Automated, bot-played and scripted-browser testing are done, and scripted riders have played on the live server. Human play, real hardware and home networks are not. |

## Built and tested

| | What there is | Held by |
|---|---|---|
| Session | Lobby, intro, three days of trail (vote on a nest, travel) - raid - showdown if spotted - campfire, then the Roost, the getaway and a results screen; "ride again" returns the same posse to the lobby | `session`, `e2e` |
| Eggs | One state per egg, one door between states; cracks from impact, landing and crate stress, each with a named cause shown to the players; straw from landmark photographs absorbs cracks; fakes look real until the campfire | `eggs`, `campfire` |
| Stealth | Paint samples the ground under your feet; judged against the ground you stand on, in the light you stand in; a coat the read-out calls Hidden shows nothing while you keep still, and the read-out says what walking or running is costing you; shade, reeds and water count; an egg in the hands cannot be hidden; a gang watches its nest and not the road, so the buggy is safe ground; sight cones, hearing, suspicion, a squawk that can be escaped, pebbles to distract; patrols walk beats that go round the furniture | `camo`, `detection`, `nestfield` |
| Showdown | Top-down, two minutes, first side to hold ten eggs for fifteen seconds; an attack, an ability and a super for each chameleon; supers charged by blows that land | `showdown` |
| Chameleons | Tongue (reach, yank, Reel In), Tail (two eggs, brace, Tail Slam), Eyes (sees gazes, marks, Quick Draw), Scales (repaints a friend, mends, Colour Bomb) | `showdown`, `camo`, `eggs` |
| Cuckoo | None at four riders, one at five to eight; swap at the crate when alone, indistinguishable on the wire from an honest look; one whistle a raid; birds never attack it and its coat is a shade off; a secret card for each poll, an extra swap for winning it; flinch and faint to act hurt | `cuckoo`, `secrecy`, `detection` |
| Campfire | The tally (cracked, missing, fake), a vote anyone can call, nobody removed: a found-out Cuckoo rides with the birds, a wronged rider becomes the Lone Ranger; one public would-you-rather with ties to whoever carried most | `campfire` |
| Polls | Six, as data: gull or emus, brakes or map, paint or tongue, noon or night, many or padded, fakes or vote; applied the next day, gone the day after | `rules`, `campfire` |
| Vehicles | Buggy with suspension, roll-over and a crate that feels every bump; horses; a plane with take-off, stall and landings that can break eggs; the driver's own vehicle predicted and corrected | `vehicles` |
| The Roost | A sneak that can earn the first blow, Don Gallo in three phases with warned attacks, the Golden Egg (three knocks), a pursuit, the flight out; every ending. Nothing up there is won by sitting on it: an egg can be taken out of a rider's arms and then stays out of them, a pilot can be hauled off the stick and does not get it back, the plane's wheels are chocked until the egg is aboard, and the egg leaves the mesa by plane or not at all | `roost`, `getaway`, `vehicles` |
| World | One valley 1.3 km across: a town, three gang nests, the Roost mesa, a lake, desert, grass, woods and canyon; eight landmarks to photograph; 2500 props; morning to dusk on the trail, sunset and night | `nestfield`, by eye |
| Multiplayer | One authoritative server; posses by four-letter code; per-player snapshots with secrets only where they belong; reconnection by token; a bot keeps an absent rider's saddle; limits on rooms, sockets, rates and message sizes; a tick that throws ends one room, not the server; a server told to stop tells its riders why and leaves cleanly | `net/room`, `secrecy`, `e2e` |
| Bots | Play every role including the Cuckoo, fill empty saddles, and can be invited by the host to make a posse of five or more; they read where each bird will look next and cross a nest from shade to shade, so a raid with bots is a raid and not a brawl (seen in 11 of 192 raids); on the mesa they take the egg from a rider who will not move it, haul out a pilot who will not fly, and will not load it behind a rider most of them would have voted out | `bots`, `getaway`, `session` |
| Interface | Title, lobby (code, invite link, chameleon pick, ready, bot riders), HUD (crate, camouflage read-out, abilities, objectives, posse), valley map, role card, campfire, results, how-to-play, pause (leaving asks first), settings; one-time hints taught at the moment they matter | `hints`, by eye, in a scripted browser |
| Accessibility | Seventeen states of the page, from title to results, pass an automated audit against the WCAG A and AA rules; menus, lobby, cards, the plan map, campfire votes, the poll and the results work from the keyboard alone, with the keyboard kept inside the card on top and handed back afterwards; screens scroll rather than clip in short windows and at 200% zoom, under the mouse wheel as well as the keyboard | `input`, `npm run a11y` (64 checks; see `TESTING.md`, section 8) |
| Comfort | Reduce motion, larger text, camouflage in words, tap instead of hold, camera shake off, field of view, sensitivity, invert look, four volumes, three quality levels, gamepad | `latch`, `input`, by eye |
| Touch | A stick wherever the left thumb lands (past its ring runs, a gentle push creeps), drag to look, and buttons that change with what you are doing: on foot, in a nest, in a fight, at the reins, in the saddle, at the plane's stick, flying with the gang. Hold Attack for the nearest bird or drag from it to aim; the ability aims the same way. Chat, emotes, the map, menus and the campfire by tap; a title or lobby taller than the phone scrolls under a finger, and a tap on the map marks a spot for the posse. On a phone: a compact HUD, the lowest graphics setting to start with, a card asking to turn the phone on its side, full screen, and a home-screen icon that opens the game on its side | `touch` (unit); `npm run touch`, a script playing with real touch events in Chromium's emulation of two phones on their side and an iPad held both ways (`TESTING.md`, section 4a) |
| Audio | 149 effects, 10 loops and a score in 14 states that follows the phase, all synthesised in code; positional | `tools/audio-check.mjs` (78 checks; see `docs/AUDIO.md`) |
| Trailer | About 97 seconds at 1920x1080 (1 minute 44 with the studio ident the owner supplied in front of it), plus a lighter copy for phones, cut from the running game: 25 shots, each a moment of a seeded session with bots, staged with a scripted camera, captions and where needed a debug command to reach the moment, drawn a frame at a time; the soundtrack is the game's own effects and score, rendered offline from what the game played during the shots (quick repeats of one sound thinned) and mastered to -15.5 LUFS | `tools/trailer/` (README, "The trailer"); by eye, frame sheets and a level meter; the ident's join measured: each part's sound starts on its own first frame, to the sample, and the trailer's picture is as faithful to the captured frames as it was without the ident; an independent review of the result found five faults (in the ident's static, a bitrate that would stall a stream; an encoder level above what phones promise; no true black at either end; score.wav 3 ms late; chroma siting unlabelled), all fixed and measured again |

## Not built

Asked for in the brief and absent. In rough order of how much each would be missed:

1. **Weather.** Time of day changes; there is no rain, dust or wind system.
2. **Interiors.** Buildings are exteriors only.
3. **Cinematics.** Phases open with a title card; there are no cut scenes.
4. **Key rebinding.** The bindings are a table in `input.js`; there is no screen to change them.
5. **Lobby chat and removing a rider.** Chat exists in play, not in the lobby; a host cannot kick.

## Not known

Each of these needs something this workspace does not have:

- **Whether it is fun, and whether it takes 35 minutes.** Bots finish in 17-26 minutes. No group
  of people has played. Balance between the chameleons, the difficulty of the raids, and whether
  the Cuckoo can win are all untested against humans.
- **Frame rate.** Draw calls, triangles and script time are measured; the frame rate, its 1% and
  0.1% lows and video memory on a real graphics card are not.
- **A bad connection.** Scripted riders played a whole session on the live server from a data
  centre 257 ms away without losing a line. Loss, jitter, a home or phone connection, and how
  driving feels with the server that far away are untried.
- **How it sounds.** The audio has been measured (levels, spectra, timing, leaks) and never
  listened to. The picture has only been seen through a software rasteriser.
- **Other browsers.** Only Chromium has run it.
- **Real phones and tablets.** Touch has only run in Chromium's emulation of them, drawn by a
  software renderer. Safari on an iPhone or iPad, a phone's frame rate and heat, and how the
  buttons feel under real thumbs are untried.
- **The container image.** It has never been built by Docker. Render builds the game from
  its source instead, and that is what is hosted.
- **Whether the free plan's stalls are felt.** They are measured (below); whether a rider minds
  them is for people to say.
- **Assistive technology.** No screen reader has been run against the menus, and nobody with a
  colour-vision deficiency has tried the camouflage read-out written for them.

## Known bugs

**Critical** (cannot play, or the session is corrupted): none known.

**High** (an important system is broken)

- The campfire in a desktop window narrower than about 1000 px or shorter than about 600: the
  stage lies over the tally sheet or the Cuckoo's card, and in the poll at 720x405 and smaller it
  runs off the top of the window. At 800x450 and smaller the mouse cannot reach the sheet's Vote
  buttons (the keyboard can). In a window narrower than 900 px the Cuckoo's card lies over the
  banner. And at 1280x720 and smaller the chat sits under the tally sheet: its lines cannot be
  seen, and at 1280x577 and smaller neither can the box you type in.

**Medium**

- A bot Cuckoo beats a bot posse once in 24 sessions (it kept its cover, was let have the
  stick, and flew the Golden Egg into the ground). It swaps two or three eggs a session, the
  fire finds them, and the posse throws it out in 16 of the 24 without once throwing out the
  wrong rider. Whether that is the bots or the Cuckoo's odds cannot be told without people.
- A person playing the Cuckoo in a posse of bots wins the last day if they give the bots no
  cause for doubt all session and then take the stick: the bots judge what they have seen, and
  they have seen nothing. People would have had three campfires to talk about it.
- A long, flared landing can run off the end of the town airstrip.
- If a found-out Cuckoo carries the Golden Egg back to its perch, the bots' response is untested.
- The slowest step of a session with eight bots takes 11 ms of the 16.7 a step has (the first
  tick of a raid, when the bots map the nest, and once in the sneak up to the Roost). The mean
  is 0.06 ms.
- On Render's free plan the hosted server stalls for a moment at its busiest, because the plan
  hands out its 0.15 of a processor in slices: in a whole session it ran late by under a tenth of
  a second in all but six minutes of 29, by 0.2-0.4 s as a raid or the Roost began, and once by
  two-thirds of a second, as the second raid began. The other riders jump; your own does not.
  Half a CPU, the smallest paid plan, had none in a ten-minute test (`TESTING.md`, section 5c).

- The chat keeps the last seven lines, but on a phone or in a short window it shows three to five,
  and the rest cannot be scrolled back to.
- On a phone held upright, the campfire's column can be dragged 23 px sideways (54-100 px with
  Larger text): the sheet's hidden "Vote" heading is placed against the column, not the sheet.

**Low**

- With Larger text in a 1280x577 window, the map's footer hint is cut off by 7 px.
- A yellow-green patch shows on the rim of a mesa west of Bonewash Canyon.
- The red-dust paint board at Bonewash Canyon is close in colour to the desert around it.
- No message is shown when a bot takes over the wheel of a stopped buggy.
- The terrain alone costs 167-187 draw calls in the widest views.
- The stars on the results screen do not allow for the size of the posse: eight riders carry
  more eggs than five and reach three stars more easily.
- A rider whose line drops in the lobby comes back as a new arrival: their chameleon and Ready
  are gone, and if they were the host the reins have passed to the next rider. (In a session the
  saddle is held, and the same blip changes nothing.)

## What to do next

1. Play it: one evening with five or more people, on their own machines, at
   <https://chroma-gulch.onrender.com>. Nothing else on this page can be settled without that.
2. Measure on real hardware (`npm run perf` works against any Chromium) and set frame-rate targets.
3. Play it on a real phone and tablet, an iPhone in Safari above all: the touch controls have
   only run in emulation.
4. Judge the Cuckoo's odds with people; the bots cannot settle it.
5. Work down "Not built" from the top.
