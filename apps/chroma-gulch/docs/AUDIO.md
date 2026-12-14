# Chroma Gulch - Audio

Every sound, loop and note of score is synthesised in WebAudio at runtime: no samples, no audio
files, no dependencies, so there is nothing to license. Code: `src/client/src/audio/` (imports
nothing outside that folder). Verification: `node tools/audio-check.mjs` from `apps/chroma-gulch`.

## 1. Architecture

| Module | Role |
|---|---|
| `index.js` | `createAudio(settings, { context })`: the public API. No-ops before `unlock()`; remembers state (volumes, listener, music, ambience, slow-mo) and applies it when the context starts. Never throws. |
| `engine.js` | Node graph, voice pool, spatialisation, `update()`. `Bag`: owns the nodes of one sound and disconnects them all in `onended` of its last source. |
| `assets.js` | Pre-rendered `AudioBuffer` pools (2-6 random variants per asset) and the background render queue. |
| `dsp.js` | Sample-level DSP for renders: biquads, resonators, Karplus-Strong, noise, the slice clock. |
| `renders.js`, `textures.js` | Every pre-rendered element (crack, splat, KS notes, piano, drums, engine pulses...) and the ambience bed loops. |
| `synth.js`, `creatures.js`, `instruments.js` | Building blocks for recipes: tones, noise bursts, samples; bird calls and chameleon gibberish; plucks, strums, pads, the whistle / harmonica lead. |
| `sfx.js` | The one-shot catalogue (`SFX` recipes) and the level `TRIM` table. |
| `loops.js` | The persistent voices (`LOOPS`). |
| `music.js` | The leitmotif, 13 arrangements and the sequencer. |
| `ambience.js` | Biome beds and scheduled world calls. |

```
music ─vol─duck─┐                       ┌─ compressor ─ soft clip ─ master ─ out
amb ───vol─duck─┼─ world ─ slow-mo LP ─ mix
sfx ───vol──────┘                       │   (sting and ui buses join the mix after slow-mo)
every bus also sends to the reverb ─────┘   (generated "canyon" IR, convolved in 4 parts)
```

- **Limiter.** `DynamicsCompressor` (-6 dB, 10:1, 3 ms) then a soft-clip curve that is linear to
  0.8 and never exceeds 0.95. Volumes use a squared taper and are smoothed (50 ms).
- **Pre-rendered assets.** Noise bursts, KS notes and the like are rendered into buffers once and
  replayed with random rate and filter, so a play costs a few nodes. Rendering happens in a
  background queue driven by `update()`: about 2 ms a frame (5 ms while a sound or the score is
  waiting), never more than the frame has left under 6 ms. The queue runs highest priority first:
  the crack family and whatever a waiting sound needs, then the score's notes, reverb and noise,
  then the warm-up list. Renders are generators that check a clock every 1024 samples and yield
  after 1 ms, so a slice stays short even while V8 still runs the code unoptimised.
  `unlock()` renders nothing. The crack family is ready ~0.1 s after it, the reverb ~0.25 s
  after, and the whole warm-up list ~5 s after (~8 s with music playing).
- **First plays never render on the spot.** If a one-shot's buffers do not exist yet, the
  half-built voice is dropped and its renders jump the queue; the sound then plays, complete,
  a few frames later (replays get ~2 ms of a frame; the rest go next frame). Prio-3 sounds
  wait up to 1.5 s, others up to 0.35 s; past that they are skipped. Once warm-up is done this
  never happens: the harness checks that the warm-up list covers all 80 buffers the catalogue
  uses. Score notes never wait either: an unrendered note borrows the nearest rendered pitch
  (at most a semitone off once warm) and queues its own.
- **Oscillator wave tables** are treated the same way. Chromium builds a context's table for
  each shape - even `triangle` or `sawtooth` - the first time one is used, ~0.5-1 ms each, so
  the 11 shapes the engine uses are built one per frame after unlock (`sine` during unlock),
  and a first play that needs one not built yet waits for it like a missing buffer.
- **Memory.** Cached buffers take ~22 MB after warm-up, ~50 MB a minute into a game with music,
  ~66 MB after the harness's busy scene (three music states and 60 sounds in 10 s) and ~87 MB
  after visiting every music state and biome. Karplus-Strong notes are ~60% of that; each note
  keeps 2 variants (`KSNOTE` in `renders.js`), and setting that to 1 roughly halves their share.
- **Voices.** One-shots are recipes `{ fn, bus, prio, cap, level, ref, max, cull, rev, duck, vary }`
  (see the top of `sfx.js`). At most 28 world/UI voices plus 10 ambience voices; at most `cap`
  (default 4) of one name - the oldest is faded out. When full, the voice with the lowest
  `prio*10 + level*(0.25 + remaining)` is stolen, unless the newcomer matters less. Spatial
  voices use an equal-power `PannerNode`, inverse distance (`ref` 7 m by default), a distance
  low-pass past 15 m and a reverb share that grows with distance; past `cull` (140 m by default)
  nothing is created. Every recipe randomises pitch (`vary`), timing and filtering per play.
- **Loops** keep one bag of continuous layers steered by smoothed params; discrete events
  (hooves, clinks, bell strikes) are scheduled 0.12 s ahead as tiny self-freeing bags, so a loop
  never accumulates nodes. Out of earshot a loop mutes and schedules nothing.
- **Music.** One leitmotif, "The Ballad of Chroma Gulch" (8 bars: a call that leaps a fifth and
  climbs to the octave, a lonesome falling answer, a rise to the high tonic), restated by every
  state in its own mode, tempo and orchestration. A 16th-note sequencer schedules 0.15 s ahead
  from `update()`. Changes land on the next bar (urgent states - alarm, showdown, boss - on the
  next beat); the old arrangement stops generating and fades over about a beat, and every note
  has a finite envelope, so nothing can hang.
- **Ambience** is silent until the first `setAmbience()`. Continuous beds (wind, insects,
  crickets, frogs, rustle, creek, lake lap, fire, high-altitude roar) crossfade by biome and
  params; 22 kinds of scheduled calls (songbirds, owls, coyotes, ducks, frogs, the town's sign
  and piano, fire pops...) are placed at random around the listener as Poisson events, so the bed
  never audibly loops. `indoors` muffles the outside - beds and calls, a 600 Hz low-pass and
  14 dB quieter at 1 - but not the campfire, and adds a faint low room tone.
- **Slow-mo** lowers world pitch (`scale^0.3`) and score tempo (`scale^0.5`), closes a
  low-pass on the world buses (~1.3 kHz at 0.35) and grows the world's reverb send. UI, stings
  and the Quick Draw sounds are on buses after it: the harness checks a UI click comes out the
  same under slow-mo, sample for sample.

## 2. Integration notes

- Call `unlock()` from every `pointerdown` / `keydown` until `ready` is true (a no-op after).
  It creates the context, the graph and one wave table: 4-6 ms in the harness's headless
  Chromium, context included (opening a real audio device can take longer).
- `update(dt)` every frame; `suspend()` / `resume()` on `visibilitychange`.
- **Listener:** the local chameleon's head (`y + 1.6`) with the camera's yaw, not the camera:
  in fights the camera is ~25 m up, which would put every sound 10 dB down and far away.
- **Footsteps:** pass `amount` (sneak ~0.3, walk ~0.6, run 1): it sets loudness *and* timbre (a
  sneak is soft-soled and dull). `land`, `buggy.bump`, `buggy.crash`, `egg.crack`, `egg.smash`,
  `crate.rattle`, `hit.land` also scale with `amount`.
- **`buggy.roll.rattle`** is the egg-safety warning players learn: 0-0.3 a few clinks, 0.3-0.6
  constant clinking and creaks, 0.6-0.85 the box knocking, above 0.85 shell-stress crackles. Map
  it from the same crate shake value that decides when eggs crack.
- **Music params:** trail `intensity` = buggy speed / top speed; raid `danger` = the highest bird
  suspicion (heartbeat doubles at 0.45 and 0.8); showdown / boss `intensity` = fight heat. Use
  `alarm` while the gang is roused before a showdown, `vote` for the campfire vote, `victory` /
  `defeat` on the end screen (a ~20 s piece, then a quiet loop).
- `crate.count`: raise `opts.pitch` as the tally climbs (e.g. `1 + 0.03 * i`).
- `super.bomb` is Scales' activation, `paint.bomb` the burst; `camp.reveal_ranger` is the
  deflated "you threw out one of your own".
- Stings and the big set pieces duck the score themselves; `duck()` is there for anything else.
- Biome aliases: `rock`/`canyon` -> mesa, `sand`/`salt`/`road` -> desert, `mud` -> marsh,
  `water` -> lake, `plank` -> town, `roost` -> nest.
- `play()` returns `true` if a voice started, or will start within a few frames (a first play
  waiting for its buffers). It returns `false` if the sound was culled, stolen out, or played
  before unlock.
- In the first half second after unlock, a sound can start late while its buffers render
  (a few frames; up to ~0.5 s for a big sting when many are asked for at once), and an ordinary
  sound such as a footstep may be skipped. Unlock at the title screen, not on the click that
  starts a round.
- `stats()` adds these fields to `{ voices, loops, cpuHint }`: `nodes`, `jobs` (renders
  queued), `deferred` (first plays waiting, played late, dropped), `updateMs`, `updateMaxMs`,
  `worstMs` (per part) and `worstSlice`.

## 3. How to add a sound

1. Add a recipe to `SFX` in `sfx.js` with the right helper: `fx` (world, spatial), `ui`, or `st`
   (sting: 2D, ducks the score, immune to slow-mo). Layer it - a transient, a body, a tail - from
   `sample()` (pre-rendered assets), `tone()`, `noise()`, `thump()`, `chime()`, the creature
   voices or the instruments; randomise every layer (`rand()`), and use `v.at(dt)` for times.
2. A new pre-rendered element goes in `renders.js` as `asset(key, variants, render)`. Make it a
   generator that calls `if (over()) yield` between stages of work, and inside any per-sample
   loop longer than ~0.1 s.
3. Add any new buffer to `warmList()` in `sfx.js`, or to the recipe's `warm` field. A plucked
   or piano note only needs a warmed neighbour a semitone away. The harness's "warm-up coverage"
   row lists anything you missed.
4. Run `node tools/audio-check.mjs --only my.sound --table` and check its peak and length. Set a
   `TRIM` entry so its peak sits where it belongs: under `egg.crack`, stings ~6 dB under it.
5. Add the name to `SPEC_SOUNDS` in the harness only if it is part of the game's contract.

## 4. Catalogue

| Group | Names | Design |
|---|---|---|
| UI | `ui.*` (18) | Wood blocks, ticks, bells and plucked banjo / guitar in the score's key (D); 2D, immune to slow-mo. `ui.error` is a muffled two-note horn falling a third over a knock, `ui.super_ready` four rising bells (D major) and a spur jingle. |
| Footsteps | `step.sand grass rock road mud salt forest plank water` | 6 pre-rendered variants per surface (crunch grains, grass swish, rock tick, mud suck, salt crust, pine needles, hollow plank, splash), random rate and onset; `amount` darkens and softens. |
| Movement | `jump land swim daze recover` | Cartoon-physical: a springy hop whoosh, a soft thud scaled by `amount`, paddling slaps, a woozy tweeting circle, a perky shake-off. |
| Paint | `paint.done off bomb touchup` | `done`: a wet splat and a D-pentatonic shimmer rising out of it (the camouflage reward). `off`: flakes and a falling whistle. `bomb`: deep thud, splats and a chime burst. `touchup`: dart swoosh, small splat, two chimes. |
| Eggs | `egg.*` (10) | **`egg.crack`**: a brittle double snap (2-6 kHz, where the score leaves room) that rings the shell's modes, spreading micro-cracks, a wet give and a soft falling two-note whistled "aww"; the loudest world sound bar `smash`, it ducks music and ambience. `smash` adds a splatter and a lower sigh. `golden` is a rising bell cascade over a soft pad; `golden_crack` a heavier crack with a tin ring and a slow falling whistle lament. |
| Crate | `crate.*` (8) | Straw rustle, clinks and knocks; `count` is a tuned tick for the tally; `fake` a hollow wooden clonk and a twangy shrug; `cracked` / `missing` short sad cues; `swap` barely-there. |
| Vehicles | `mount dismount buggy.* horse.* plane.*` | Spring seat sproings, a sputtering start that catches, suspension bumps scaled by `amount`, crashes with wood and tin, a two-honk bulb horn, a formant horse neigh and snort, the biplane's cough-and-catch start and its stall. |
| Birds | `bird.*`, `whistle` | Formant-filtered squawks per species (magpie chatter, vulture croak, heron gronk, rooster crow, gull cries, emu booms); `curious` a soft "hm" and a rising chirp; `spot` a sharp alarm squawk over a dissonant piano stab and trembling strings (ducks); `alarm` the whole gang cawing with wing flutter; `lost` two relaxed falling chirps; `stun` a tin bonk and circling tweets. `whistle` (the Cuckoo): two whistled notes falling a third, a ghost an octave below, mostly reverb. |
| Combat | `hit.* hurt shield heal pebble.* ability.* super.* hold.* showdown.*` | Tongue-lash snap, tail-sweep whoosh and thud, a shot crack with a ricochet whistle, paint splashes, a wobbling shield, a rising chime heal; `super.reel` an accelerating ratchet, `super.slam` a ground-shaking thud with debris and a jaw-harp boing. Quick Draw runs on the sting bus so it stays crisp while the world slows. `showdown.start` is the "Draw!": a low bell toll, a whip crack, a whistle call and the band. |
| Boss | `boss.*` (9) | Don Gallo: the rooster crow pitched down and doubled an octave below, stomps with a low thump and debris, a scrabbling charge, wing-wind gusts, a shriek, a phase change (a boom, a piano cluster, trembling strings) and a long falling squawk ending in a crash and settling feathers. |
| Campfire | `camp.*` (9) | A shuffle, a knock and a creak for `sit`; `accuse` a piano stab and a bent twang; `verdict_out` a tom roll, a clang and a falling D-minor line; `verdict_safe` a brush roll and a harmonica rising to the tonic; `reveal_cuckoo` the Cuckoo's two-note whistle, then a dark piano cluster and a jaw-harp sneer; `reveal_ranger` a deflated harmonica "wah". |
| Voices | `emote.*` (8) x role | Formant gibberish with per-role voices: tongue bright and quick (330 Hz), tail low and gruff (118 Hz, rough), eyes nasal and precise, scales soft and melodic (vibrato). |
| Stings | `sting.*` (10) | Short phrases in D built on the leitmotif: `day` the theme's call on whistle with strummed guitar; `dusk` the theme on harmonica over a warm pad; `nightfall` the theme in minor on whistle over a dark pad and bells; `spotted` a dissonant piano stab with a bent twang; `victory` the theme with the full band; `defeat` a chromatic harmonica "wah wah wah waaah"; `cuckoo_wins` the Cuckoo's whistle twice over a dark Phrygian pad, then a jaw-harp sneer; `golden` a bell cascade and the theme on high whistle. |

| Loop | Params | Design |
|---|---|---|
| `buggy.engine` | `rpm load speed` | Two-stroke putter: pre-rendered firing pulses whose rate follows rpm, an exhaust-body resonance, a pulsed rasp under load, valve tick. |
| `buggy.roll` | `speed surface rattle` | Per-surface tyre beds (gravel crackle, grass swish, mud squelch, plank clatter, water wash) plus the crate layer described above. |
| `buggy.skid` | `amount` | Gravel scrape and a band of hiss that rises with amount. |
| `horse.gallop` | `speed surface` | Walk, trot and gallop hoof patterns from pre-rendered hooves per surface, with breath. |
| `plane.engine` | `throttle speed altitude` | Seven-cylinder radial drone with a prop blade-pass beat; reverb fades with altitude. |
| `plane.wind` | `speed` | Rushing air and wire whistle rising with speed. |
| `paint.brush` | `progress` | Wet strokes over a gloopy bed and a glassy note gliding up an octave as the coat completes (rises by itself if no progress is given). |
| `hold.channel` | `progress` | Soft ratchet that quickens and rises. |
| `showdown.hold` | `side progress` | Tremolo strings that tighten and climb, a ticking clock; posse in major, birds in minor. |
| `alarm.bell` | - | The nest's hand bell rung back and forth, with pauses for breath. |

| Music state | Arrangement |
|---|---|
| `menu` | 82 bpm: fingerpicked guitar and a harmonica phrase, then the theme on whistle over bass and pad, a shaker later |
| `lobby` | 104 bpm swing, boom-chick guitar and bass, honky-tonk piano takes the theme |
| `intro` | 66 bpm, a dark pad, heartbeat, glints of bell and a fragment of the theme |
| `trail` | 80-98 bpm with `intensity`: Travis guitar, bass, whistle theme; brushes, shaker, banjo roll and kick join as the buggy speeds up, and at full tilt the guitar strums and the harmonica doubles the theme |
| `raid` | 76-90 bpm with `danger`: plucked banjo ostinato in D minor, a twang fragment of the theme while calm, a low heartbeat that doubles (at 0.45 and 0.8), a pad that opens and trembles; rattles, wood blocks and a high guitar double come in as danger rises |
| `alarm` | 138 bpm Phrygian dominant: kick, claps, shaker, a pumping bass, twang motif, trembling pad |
| `showdown` | 146-160 bpm gallop in D minor: strummed guitar, twang lead with the theme, harmonica answer, claps, jaw harp, banjo and tambourine with `intensity` |
| `campfire` | 70 bpm swing: fingerpicked guitar and bass, the theme on harmonica, brushes and a soft pad |
| `vote` | 64 bpm Phrygian dominant: ticking wood blocks, a dark pad, a sparse guitar arpeggio, a heartbeat, a fragment of the theme on harmonica |
| `boss` | 150-166 bpm Phrygian dominant: the full theme on whistle and twang, then harmonica, banjo and a high whistle, piano stabs, toms |
| `getaway` | 118 bpm in E: the theme soaring on whistle, then the harmonica takes it with the whistle a third above, over a banjo roll |
| `victory` | 112 bpm: the full theme with the band, a build, a final chord; then a quiet I-IV guitar loop |
| `defeat` | 64 bpm: the theme on a lonely harmonica, a cartoon "wah wah wah waaah", then a quiet loop |
| `silence` | everything fades out over 1.5 s |

## 5. Measured numbers

From `node tools/audio-check.mjs --table` (headless Chromium 158, a 4-core 2.3 GHz Xeon VM):
**78 checks, 0 failed**, 3 minutes. Offline renders are 48 kHz at the harness's volumes (master
0.8, music 0.6, sfx 0.9, ambience 0.7); peaks are after the limiter unless stated. The checks
that compare two renders seed `Math.random`, and the harness renders the shared noise and
reverb from a fixed seed, so those comparisons come out the same on every run; the real-time
numbers depend on the machine.

| Area | Measured |
|---|---|
| Catalogue, API | 149 one-shots, 10 loops, 14 music states: the whole spec. No throw or context before `unlock()`, unknown names warn once, culling past 140 m, the 4-per-name cap and the 28-voice limit all hold. |
| One-shots | All 149 clean: peak 0.04-0.59, audible 0.7-6.4 s, no NaN, no clipping, a silent tail, every node disconnected afterwards. |
| `egg.crack` | Peak ~0.57 after the limiter and 0.58-0.79 before it (it varies per play), where only `egg.smash` and `bird.spot` have ever topped its quieter plays (the limiter squeezes every loud sound towards one ceiling, so the hierarchy is judged before it). Attack centroid 2.8-3.6 kHz. At the busiest moment - showdown at full intensity, full wind, the buggy flat out 2.5 m away and a boss stomp landing with it - it lifts 2-6 kHz by 7.8 dB over its first 60 ms. |
| Variation | 52 sounds that must vary (steps, birds, voices, hits, cracks, pecks...): no two plays alike, smallest normalised difference 0.32. |
| Slow-mo 0.35 | `hit.shot` centroid 2479 -> 1518 Hz, `egg.crack` 1113 -> 608 Hz (highs x0.11); `ui.click` unchanged (peak x1.000). |
| Loops | All 10, swept for 3 s: peak 0.10-0.37, 11-74 nodes each, silent after `stopLoop`, nothing leaked. |
| Music | 13 states x 20 s: RMS 0.014-0.044, peak 0.11-0.23, 24-184 onsets, energy in at least two of the low / mid / high bands. `victory` drops from the piece to its loop (RMS 0.033 -> 0.007), `defeat` 0.018 -> 0.006. trail -> raid -> showdown -> silence ends at exactly 0 with no note alive. |
| Ambience | 8 biomes x day / night: RMS 0.006-0.018, peak under 0.12. wind 0 -> 1 RMS x4.1, water x3.7, fire x3.0 (8 pops in 16 s), altitude x3.9. indoors: beds -10 dB with the centroid 1226 -> 197 Hz, a call outside -14 dB. Day -> night swaps insects (0.14 -> 0.01) for crickets (0.005 -> 0.13). |
| Real time | unlock -> ready 4.2 ms. A 10 s busy scene (score trail -> raid -> showdown, ambience, 3 loops, 60 one-shots including 24 inside 0.4 s, slow-mo in and out): `update()` avg 1.58 ms, p95 2.6, p99 4.9, max 5.3 ms over 545 frames, none over 8 ms (other runs: p99 4.3-5.0, max 5.3-6.2; one run had a single 17 ms frame, a machine stall). Peak 27 one-shot voices, 719 live AudioNodes. Worst `play()` 1.5 ms. 66 MB of buffers cached at the end, 42 MB of it Karplus-Strong notes. |
| Cold engine | 10 heavy sounds asked for together right after unlock: worst `play()` 1.8 ms, the last starts 0.45 s late, the footstep among them is dropped; `update()` max 6.5 ms. |
| WAVs | `crack.wav` 1.44 s, centroid ~0.8 kHz, 1-4 onsets across runs (the snaps and the two-note sigh; the detector is coarse); `paint_done.wav` 1.6 s, 1.4-1.8 kHz, 1-2 onsets (splat, shimmer); 12 s of `trail`: centroid 1.1 kHz, mid band 0.67, 37 onsets; 12 s of `showdown`: centroid 0.7 kHz, low band 0.61, 61 onsets. |

What is verified numerically and what is judgement: the harness proves levels, lengths, absence
of NaN, clipping, hung notes and leaks, per-play variation, spectra (e.g. the crack's attack sits
at 2.8-3.6 kHz), band balance and timing. Whether a sound is *good* - the crack's heartbreak, the
character of the voices, the feel of the score - is design judgement; none of it has been
listened to.
