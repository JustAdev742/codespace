# Performance

What has been measured, how, and what has not. Everything here was measured in the development
container: 4 cores, 16 GB, **no GPU**. WebGL runs on SwiftShader, a software rasteriser, so a
frame takes seconds there and no frame rate in this file says anything about a player's device.
CPU-side costs (world generation, cell builds, simulation) and memory are measured for real.

## Phones: memory

iOS closes a browser tab that holds much more than a gigabyte or so, with no warning to the
page; on 16 December the owner's iPhone 14 Pro kept crashing in the demo. Memory is measured
on an emulated iPhone 14 Pro in Chromium: 852 × 393 CSS px at 3×, held sideways, an iPhone's
user agent, `navigator.hardwareConcurrency` 4 as Safari reports it, default settings (medium,
capped by the phone profile in `core/settings.ts`), the hosted demo's start options. The figure
is the anonymous resident memory of the page's renderer process plus the GPU process, read from
`/proc` every half second. Chromium is not Safari: an earlier audit estimated that WebKit's
JavaScript engine holds about 1.6 times V8's memory for the generated island (397 MB against
249 MB at peak), so Safari's figures for the island's part are higher than these.

| Build (17 Dec) | Peak (page + graphics) | Free roam, 30 s in | Area streamed after a teleport |
|---|---|---|---|
| One world worker, traffic on (before) | 1,068 MB, while loading | 495-512 + 380 MB | 35 s and 68 s |
| No world worker: cells built on the page's thread | 858 MB, while loading | 335 + 371 MB | 99 s, and 11 cells still waiting after 243 s (one job per frame) |
| … paced by rests, not frames; model pictures and the overlay's copy let go of; detail maps at 512 px (the build now live) | 803 MB, while loading | 361 + 325 MB | 68 s and 144 s |

What made the difference, largest first:

- **No second island.** A world worker generates its own copy of the island (the page needs
  one for synchronous queries): about 250 MB at peak in V8, measured by the audit. Phones now
  build cells on the page's thread (`world/streaming/localPool.ts`, docs/WORLD_GENERATION.md).
- **Model pictures let go of after upload** (`core/gltf.ts`): 18 decoded car and character
  pictures (72 MB) stayed alive after they were on the graphics card. Now a texture drops its
  picture once uploaded and the browser frees it at its next garbage collection: none were left
  at the later readings.
- **The ground overlay** (2048 × 2176 px) no longer starts as an empty 17 MB array, and its
  17 MB copy is dropped once uploaded.
- **Detail maps at half size on phones** (normal, roughness, metalness, occlusion: 512 px
  instead of 1024): the texture census showed 18 non-colour model maps of 1024 px holding
  96 MB of graphics memory. Now 12 of them are 512 px (16 MB) and 6, whose pictures are shared
  with another texture, stay at 1024 px (32 MB): 48 MB instead of 96.

Graphics memory on the phone profile, by the texture census (traffic on, before the detail
maps were halved): 241.6 MB of textures, of which models 139 MB (26 maps of 1024 px), ground
layers 64 MB, the overlay 22.7 MB, sky and shadows the rest.

The cost of building on the page's thread is time on it: a cell takes 12-120 ms to build here.
Jobs run one at a time and, during play, rest 1.5 times their length after each, so building
takes at most 40 % of the thread; while loading, or while the player waits for the ground under
them, they run back to back. In this container a new area streams 2-3 times slower than with a
worker, because the software rasteriser holds the page's thread for most of each 2.4 s frame.
On a phone, frames are short and that wait is gone; the price there is a hitch of one cell build
now and then while cells stream in, which has not been measured on a real phone.

How to measure again: `node tools/check-demo.mjs` fails its phone pass above 900 MB (page and
graphics processes; that pass runs at quality low with 1x pixels and peaked at 817 MB on 17 Dec);
the audit scripts used for the table are not in the repository.

## After a crash

A crash leaves no trace a page can read, so the game keeps a journal (`core/bootJournal.ts`):
the build, the loading stage reached, the first frame, a heartbeat every 10 s while shown, and
whether the page was left normally. A run that ended while shown, without being left, crashed;
the next start is a safe one: low quality (which stays), one parked car, a third of the traffic,
and the skyline at half the distance. The title screen says so, and both the loading and title
screens show the build's label, so a player can say which build they ran.

## World generation and streaming

See docs/WORLD_GENERATION.md, "Client measurements": start-up 10.4 s on a desktop profile
(world generation on the main thread 3.3 s, workers 5.3-5.5 s each in parallel), worker builds
of 81 / 61 / 12 ms per cell at LOD 0 / 1 / 2.

## Not measured

- Frame rate and GPU time on any real device: there is no GPU here.
- Memory in Safari on a real iPhone: the figures above are Chromium's.
- Server capacity (players per session) under load.
