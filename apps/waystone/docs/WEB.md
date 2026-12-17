# Waystone in the browser, and on an iPhone

The web app is the same interface as the desktop app, built for the browser. The models
run on the phone itself: llama.cpp compiled to WebAssembly (wllama 4.1.0) answers inside
the browser, and nothing you type leaves the device. It installs from Safari with Add to
Home Screen. That needs no App Store, no Apple account, no developer certificate and no
re-signing every seven days. It updates itself.

**Status: published at https://waystone-k5vs.onrender.com/. Tested in Chromium on Linux at an
iPhone's screen size, and in WebKit, Safari's engine, on macOS. It has not been run on an
iPhone yet.** The table at the end lists what was verified and what was not.

## Install it on an iPhone

1. Open **https://waystone-k5vs.onrender.com/** in **Safari**.
2. Tap the **Share** button in Safari's toolbar. On iOS 26 it can be hidden: tap **More**
   (the three dots) first. Choose **Add to Home Screen**, then **Add**. If a switch called
   **Open as Web App** appears, leave it on.
3. Open **Waystone** from the Home Screen and install a model there.

Install the model *after* step 3, from the Home Screen app. On iOS a Home Screen app keeps
its data apart from Safari, so a model downloaded in a Safari tab is not visible to the
installed app.

The app shows these steps itself in Safari on an iPhone or iPad, and only there:
nowhere else, and not once the app is installed. **Not now** hides the hint for two weeks.

## What runs where

The Privacy page shows four statements. They come from the app itself (`privacyStatement()`
in `ui/src/local/api.ts`), with the site's own address filled in:

- Every answer is generated on this device, inside this browser, unless you added a
  service (below) and chose it for a conversation; the statement then names each service.
- This app talks only to the site it came from, which serves the app and its updates, and
  to Hugging Face (huggingface.co) only when you look up or install a model. Hugging Face
  may send the file from its own download servers. Each download is listed here.
- There is no account, no analytics, no telemetry, no crash reporting and no third-party
  CDN: the app, its fonts and the llama.cpp engine all come from that same site.
- Conversations, memories, projects and settings are kept in this browser's IndexedDB, and
  models in its private file system, for that site only. Nothing is synced to another device.

How this is enforced:

- The page carries a Content-Security-Policy that allows connections to its own site, to
  `https:` addresses and to `http://localhost` / `http://127.0.0.1` only. It cannot be
  narrower, because a service you add can be at any address you type. The code sends
  nothing to a service until you choose it for a conversation (below). The service worker
  sends the same policy as a header with the pages and scripts it serves.
- The download worker accepts only addresses on the app's own site or `https://huggingface.co`.
  It follows Hugging Face's redirect and records the final server in the egress ledger.
- Both llama.cpp WebAssembly builds are files of the site. Without the second one
  (`@wllama/wllama-compat`), wllama would fetch Safari's build from a CDN.

In the end-to-end test below, every request the page made went to the test server; a
request to any other host fails the test.

## Security

- **Who controls the code.** The app's code comes from the site that serves it. Whoever can
  publish to that site can change the app, and installed copies offer that version as an
  update. For the published copy, that is anyone who can push to the repository's `main`
  branch or change the Render service that builds it ("Publish it" below). The SHA-256 list
  in `sw.js` keeps each version whole and uncorrupted (the catalog and the images aside, see
  "Offline"), but it is not a signature, because it comes from the same site. You choose when
  to reload into an update, but nothing reviews it for you.
- **Who can read the data.** Browsers keep IndexedDB, the private file system and the
  cache per *origin*: scheme plus host, without the path. The published copy has a host name
  of its own, so no other page can read its conversations, memories and models. A copy under
  a shared host has no such protection: on GitHub Pages under a custom domain, for example,
  every project of that account shares one origin, and any page published there could read
  Waystone's data. Give every copy a host name of its own.
- **Models.** Each model's SHA-256 is pinned in the catalog built into the app. A
  downloaded file is checked before it is used and deleted if it does not match.
- **No code is run.** The web app never executes code a model wrote, so it needs no sandbox.
- Waystone does not encrypt stored data itself. The device's own encryption applies.

## Updates

Each build has a version, a hash of all its files. The service worker (`sw.js`, generated
by the build) carries the list of files with the SHA-256 of each. When a new version is
published:

1. The browser notices the new `sw.js`: when the app opens, every hour while it is open,
   when it comes back into view after half an hour, or when you press **Check for updates**
   in Settings, This app.
2. The new worker downloads the files that changed and checks each one against its SHA-256.
   Files that did not change, such as the 10 to 17 MB llama.cpp build, are copied from the
   current version instead of downloaded again. A version is stored whole or not at all.
3. The app shows **Update ready** with **Reload now** and **Later**. Nothing switches by
   itself. While an answer is being written or a model is downloading, Reload now waits.
4. Reload now asks the new worker to take over, and the page reloads once it has. The
   browser lets the old worker finish what it is answering first, which can take a few
   seconds; the page does not reload before that, because it would open the old version
   just as the new worker deletes the old version's files. If the new worker has not started
   taking over after 30 seconds, the app says so: closing Waystone and opening it again
   switches.
5. After the reload the new version runs and the old version's files are deleted.

Conversations, settings and memories (IndexedDB) and installed models (the browser's private
file system) are not part of the app's files, so an update does not touch them.

In offline mode Waystone does not look for updates itself. The browser may still fetch
`sw.js` from the app's own site when the app opens; the Privacy page says so.

## Offline

After the first visit the service worker has stored the app, and it opens with no network.
Conversations are in the browser, so they read as before, and an installed model can answer.
The model catalog and the images (the Home Screen icons) are fetched network-first, and the
stored copy is used offline. They are not checked against a hash: the catalog changes on its
own, and Render's network recompresses PNG files (Cloudflare Polish; the response says
`cf-polished`). When the worker still checked the icons, that kept it from installing at all,
so the published app had no offline use and one thread.

## Several threads on a static host

llama.cpp runs several threads only on a page that is *cross-origin isolated*, which needs
two response headers (`Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: require-corp`). GitHub Pages cannot send custom headers, and
the Render site is set up without any, so the app does not rely on them. The service worker
adds them, with `Cross-Origin-Resource-Policy: same-origin`, to every
response it serves.

The very first page load comes from the site, before the worker exists, so it is not
isolated. Once the worker has stored the app and taken over, the page reloads itself once,
when nothing would be lost: no download, no answer being written, no model in memory, no
unsent text, no open dialog, nobody typing. If that reload still does not isolate the page,
the app remembers it for this browser version and does not try again. It then runs llama.cpp
on one thread. Settings, This app, shows which case applies.

In Chromium this works: the reloaded page is isolated and llama.cpp gets several threads.
It works in WebKit on macOS too (CI). Whether Safari on iOS honours headers that a service
worker adds is **not verified**. If it does not, the iPhone runs the single-threaded build,
which is slower.

## The graphics processor

wllama can run llama.cpp on the graphics processor through WebGPU. Safari offers WebGPU, but
rejects how this llama.cpp build sets up a model's memory on it: in WebKit 26.6 on macOS,
loading a model failed with `GPUBindGroupEntry.resource is required`. Every browser on an
iPhone or iPad is WebKit, so there the engine never starts WebGPU and models run on the
processor; Settings and the Models page say so. In other browsers the engine uses WebGPU
when Settings allows it, and if a model fails to load that way, it loads the model again on
the processor (`ui/src/lib/webgpu.ts`, `ui/src/local/wllama-engine.ts`).

## On the iPhone screen

- **Safe areas.** The page covers the whole screen (`viewport-fit=cover`) and keeps its
  content clear of the status bar and the home indicator. The status bar style is `default`:
  dark text over the app's light top bar.
- **The on-screen keyboard.** The app follows the visible part of the screen (Visual
  Viewport API). While the keyboard is open, the composer sits directly above it, the newest
  message stays in view and the bottom navigation is hidden. Dialogs and notices move up
  with it.
- **Notices.** Update ready, the install hint and the note about a model that did not fit
  float at the bottom of the screen, above the navigation. While one shows, the screen ends
  above it, so the composer and a page's last buttons stay within reach.
- **Opened from the Home Screen or in a tab.** Settings, This app, says which. Only the
  installed app asks the browser to keep its data when space runs low
  (`navigator.storage.persist`). In a tab, Settings has a button to ask.
- **Storage.** Each model shows what it needs. When the browser does not allow enough
  space, Install is disabled and the card says how much the file needs and how much the
  browser still allows.
- **Memory.** Safari does not report how much memory the phone has, so a model may use 2 GB
  unless Settings says otherwise. A model that is probably too large is marked on its card.
  If the system closes the page while a model loads, the next start says that the model
  did not fit in memory. That model is then not loaded automatically again until you load
  it by hand.

## What needs the desktop app

These features show a short note instead of failing:

- project folders, running code and the coding agent;
- the document library and searching it;
- measuring a model's speed, and calibration;
- adding a model file of your own;
- exporting a conversation capsule.

Markdown export works. The phone catalog is the four models up to 1.3 GB:
`qwen3.5-0.8b-q4km`, `bonsai2-2b-q2`, `qwen3.5-2b-q4km` and `bonsai2-4b-q2`. Each uses the
desktop catalog's pinned file and SHA-256. One model answers each message: your answer mode
and the memory budget choose which. Each answer has a route card that says so. The only
check is that the answer is complete: no code is run and no sums are recomputed.

## Build it

```bash
cd ui && npm ci
```

```bash
VITE_BASE=/ WAYSTONE_BUILD_ID=$(git rev-parse --short HEAD) npm run build:web
```

The app goes to `ui/dist-web`. `VITE_BASE` is the path it is served under (default `/`): the
published copy is at the root of its host name, and a sub-path such as `/codespace/app/`
works too.
`WAYSTONE_BUILD_ID` labels the build in Settings. The build writes:

- `sw.js`, the service worker, left unminified so anyone can read what it does;
- `manifest.webmanifest`, whose `start_url` and `scope` are the base path;
- `icons/`, the Home Screen icons;
- `wllama/`, both llama.cpp builds;
- `catalog.json`, the phone catalog;
- `404.html`, a copy of the page.

Static hosts such as Render and GitHub Pages answer an address they have no file for (such
as `/chat/abc`, opened before the service worker is installed) with the site's `404.html`,
with status 404. With this copy there, the app opens instead of an error page. GitHub Pages
uses only the `404.html` at the root of what it publishes, so an app in a sub-folder of a
Pages site needs the site's 404 page to send such addresses to it;
`ui/scripts/pages-site.mjs` puts the app into a Pages site that way.

The icons are drawn as SVG in `ui/web/` from the brand mark and rasterised with Chromium:

```bash
node scripts/web-icons.mjs
```

The command writes `ui/web/icons/`: a 180 px `apple-touch-icon`, 192 and 512 px icons, and
maskable 192 and 512 px versions. It checks that the maskable mark stays inside the safe
circle.

The desktop build (`npm run build`) contains none of this: no wllama, no in-browser API, no
service worker and no manifest.

## Publish it

The published copy is a Render static site, `waystone`, at https://waystone-k5vs.onrender.com/.
Render builds it from this repository's `main` branch, with root directory
`apps/waystone/ui`, publish directory `dist-web`, the environment `VITE_BASE=/` and
`NODE_VERSION=22`, and this build command:

```bash
npm ci --include=dev && WAYSTONE_BUILD_ID="$(git log -1 --format=%h --abbrev=12 -- . ../models/catalog.json 2>/dev/null || printf %.12s "$RENDER_GIT_COMMIT")" npm run build:web
```

- Render is not told about pushes to this repository (its GitHub app is not installed on
  it), so every deploy is started by hand: in Render, **Manual Deploy**, then **Deploy latest
  commit**. With the app installed, Render would build each commit to `main` that changes a
  file under `apps/waystone/ui`; a commit that changes only
  `apps/waystone/models/catalog.json` would still need a deploy by hand.
- Render clones only the latest commit, so the label in Settings is the commit it built.
- Render's network keeps a copy of each file for up to five minutes (`s-maxage=300`), so a
  new version can take that long to reach installed copies, which then offer the update.
- Render's network recompresses PNG files after their first requests, so the icons a device
  gets are not the build's bytes. The worker does not check images for that reason
  ("Offline").
- `.github/workflows/waystone-web.yml` checks every change to the app: lint, types, unit
  tests, the build, and both browser tests, in Chromium on Linux and WebKit on macOS. It
  publishes nothing. The repository's GitHub Pages site serves other projects and is left
  alone.

## Test it

```bash
npm test
```

runs the unit tests, among them the service worker's routing, caching and header rules,
the update and reload rules, keyboard detection, the install hint and the build's
manifest.

```bash
WAYSTONE_E2E_MODEL=/path/to/Qwen3.5-0.8B-Q4_K_M.gguf npm run test:e2e:pwa
```

builds a second version of the app, then drives Chromium (Playwright) at 390 by 844 pixels
with an iPhone's safe areas. The test server behaves like a static host such as Render or
GitHub Pages: no custom headers, ten-minute caching, the site's `404.html` for unknown
addresses, and PNG files changed on the way, as Render's network changes them. The test:

1. opens the app once: the manifest, icons and iPhone tags load from the base path,
   Chromium finds the app installable, and the worker stores the version;
2. checks that the page reloads exactly once into a cross-origin isolated page served by
   the worker;
3. installs the 0.8B model through the first-run screen, checked against its SHA-256, and
   asks a question in the composer;
4. cuts the network (the browser's offline mode and a server that refuses every
   connection), reloads the conversation's address, reads it, and asks another question. In
   WebKit only the server is cut: Playwright's offline mode there also fails what the service
   worker serves, even `blob:` addresses, so it cannot show what works offline;
5. publishes the second version, presses **Check for updates**, then **Reload now** while
   the old worker is kept busy for 8 seconds (the server holds one of its requests), and
   checks the result: the page reloaded only once the new worker served it, the new version
   runs, one cache is left, the llama.cpp build was not downloaded again, and the model and
   conversation are still there;
6. simulates the keyboard and checks that the composer sits right above it;
7. crashes the page's renderer while the model loads, as iOS ends a tab that asks for too
   much memory, and checks that the next start says the model did not fit;
8. as Safari on an iPhone, opens an address inside the app with no worker yet: it is
   answered by `404.html` and starts; the Add to Home Screen hint shows, covers nothing (the
   first-run screen's last button, scrolled to, is clear of it) and stays away after
   **Not now**;
9. makes the browser report 1 GB of memory and 700 MB, then 400 MB, of storage, and checks
   that the Models page explains each before a download: a model that may not fit in memory
   gets a caution, and one that does not fit in the storage left cannot be installed;
10. takes screenshots of each screen into `ui/e2e/results/screens/`.

`WAYSTONE_E2E_OUT=e2e/results/web-pwa.json` writes the measurements.

A run on this project's 4-core Linux machine, with the app built for `/codespace/app/` and
under `nice -n 19` while another measurement kept the machine busy
(`ui/e2e/results/web-pwa.json`):

| Step | Result |
|---|---|
| First visit | 57 files stored (with the main llama.cpp build); one reload; cross-origin isolated 1.1 s after opening |
| Model install from the first-run screen | 533 MB in 11.1 s, SHA-256 checked in the browser |
| Question online ("Say hello in five words.") | 9.7 s including the model load: "Hello" |
| Reload with the network cut | The conversation opened from the worker's copy and still isolated; "Name one colour." answered in 9.1 s ("Blue"). The only connection tried was the browser's own check of `sw.js` |
| Update | 17 changed files, 1.10 MB; llama.cpp not fetched again; one cache left; model and conversations kept |
| Update while the old worker is busy for 8 s | The page waited and reloaded under the new worker 9.5 s after **Reload now** |
| Keyboard (simulated, 508 px visible) | Composer ends at 508 px with the newest answer above it; bottom navigation hidden |
| Page killed while a model loads | The next start says "Pebble Lite did not fit in memory"; **Open Models** dismisses it |
| Address inside the app before the worker exists | Answered 404 with the app's page, which started and was then isolated |
| 1 GB of memory and 700 MB, then 400 MB, of storage reported | "Probably too large" caution with Install still possible; then "Not enough storage: this file needs 533 MB and the browser lets Waystone store about 400 MB more", with Install off |
| Other hosts | No request (186 requests, all to the test server) |

An earlier run of this test found a fault in the update, since fixed: **Reload now** used to
reload after a fixed 5 seconds even if the new worker had not taken over, which opened the
old version just as the new worker deleted its files, and the page came up blank. The
8-second step was added for it. With the old code put back it fails that way; with the fix
it passed in each of the five runs since.

The latest run, of the app as published (built for `/`, with the Safari change), on the same
machine with nothing else running, passed every step: the model installed in 6.9 s, the
online answer took 8.1 s with the model load, the offline answer 7.2 s, and the update
fetched 18 changed files (1.20 MB) without the llama.cpp build.

The engine has its own end-to-end test, `npm run test:e2e:web`. It calls the in-browser API
directly: a copy with one byte changed is refused by the SHA-256 check and deleted, the real
file installs, answers stream, everything is still there after a reload, and both llama.cpp
builds answer. The 0.8B model sometimes answers the counting request with one word; the test
then asks again, at most twice, spelling out the list it wants, because it needs a long answer
to see streaming. A run on the same busy machine (`ui/e2e/results/web-engine.json`):

| | Main build, 2 threads, isolated | Safari's (compat) build, 1 thread, not isolated |
|---|---|---|
| Model load (0.8B, 533 MB) | 5.8 s | 5.2 s |
| Reading the prompt | 27.6 to 30.3 tokens/s | 9.2 to 9.9 tokens/s |
| Writing the answer | 12.2 tokens/s | 4.5 tokens/s |
| First text after sending, first message | 11.3 s | 20.2 s |

The first message waits mostly for the 147-token system prompt to be read. In the latest
run, with nothing else running, the main build loaded the model in 2.6 s, read prompts at 28
to 29 tokens/s and wrote 12.6 tokens/s; the compat build loaded it in 3.3 s and wrote
4.3 tokens/s.

In WebKit 26.6 on a GitHub-hosted macOS runner (CI), the main build loaded the model in 4.1 s
and wrote 16.3 tokens/s; the compat build loaded it in 6.4 s and wrote 6.5 tokens/s.

None of these timings says anything about an iPhone.

## Verified and not verified

| | State |
|---|---|
| Manifest, icons, iPhone tags, at the root of a host name and under a sub-path | Verified in Chromium and in WebKit 26.6; Chromium reports the app installable |
| A model loads and answers in WebKit, Safari's engine | Verified in WebKit 26.6 on macOS, on the processor: the main build on 2 threads and the compat build on one |
| Service worker: stores the version whole, serves offline, updates on request | Verified in Chromium and in WebKit 26.6 (offline in WebKit: the test server refusing every connection) |
| The worker installs when the host's network changes PNG files, as Render's does | Verified in Chromium and in WebKit 26.6 on macOS (CI); the worker before this change never installed in that test |
| Models and conversations survive an update | Verified in Chromium and in WebKit 26.6 |
| Reload now waits for a new worker that is slow to take over | Verified in Chromium (old worker kept busy for 8 s); WebKit 26.6 did the same, recorded rather than required |
| Messages for a model too large for memory and for too little storage | Verified in Chromium and in WebKit 26.6, with the reported memory and storage set by the test |
| Notices leave the end of the screen free | The test checks the first-run screen in Chromium and WebKit 26.6; all nine screens checked in Chromium at 393 by 852 with the install hint showing |
| Isolation (several threads) through the worker's headers | Verified in Chromium and in WebKit 26.6 on macOS. **Not verified in Safari on iOS** |
| The graphics processor (WebGPU) | Off in WebKit browsers. Not tested on a graphics processor: the test machines have none |
| The published copy, https://waystone-k5vs.onrender.com/ | Checked on version a38e422 with Chromium, Safari's user agent and an iPhone's screen size: the worker installed and the page was isolated after 9.6 s; the first-run screen suggested Pebble, which downloaded from huggingface.co (sent on to us.aws.cdn.hf.co) and passed its SHA-256 check in 48 s; it answered in 21 s with the model load, and again offline after a reload in 19 s; Settings and Models said the models run on the processor; no other host was contacted. Earlier: an address inside the app answered by `404.html` |
| Add to Home Screen, opening from the Home Screen, standalone mode | **Not verified**: no iPhone was available |
| "Did not fit in memory" after the page is killed while a model loads | Verified in Chromium by crashing the renderer (the test cannot crash WebKit). Whether iOS ends the page that way, and at what size, is not verified |
| Safe areas and status bar on a real notch or Dynamic Island | Emulated in Chromium only |
| On-screen keyboard | Simulated in Chromium and WebKit 26.6 (the visible height was set by the test) |
| Home Screen storage kept apart from Safari's | Apple's documented behaviour; not observed here |
| `navigator.storage.persist` on iOS | Not verified |
| Install-hint wording against Safari's menus on iOS 26 | Not verified |
| Real Hugging Face downloads (redirects, CORS, resume) | Not verified: the tests download from the test server |
| Speed and memory on an iPhone 14 Pro | Unknown |
| Android, Firefox | Not tested |

## Models from Hugging Face, and services you add

**A model from a Hugging Face link** (Models, Add a model from Hugging Face). Paste a
repository page, a file's page, `owner/name` or `owner/name:Q4_K_M`. The app asks Hugging
Face's API for the repository's GGUF files at the current commit, with each file's exact
size and SHA-256, and lists them. Files a browser cannot run are listed but not offered:
image adapters (`mmproj`), models split into several files, and files of 4 GB or more.
When you choose one, the app asks Hugging Face again (the page never supplies a checksum),
reads the file's GGUF header with a range request (usually a few megabytes) to learn its
size, context length and the memory each token of context takes, and then downloads it the
same way as the catalog's models: pinned to that commit, resumable, and checked against the
SHA-256 before it can be used. A file the catalog already lists installs as that model.
Removing a model added this way takes it off the list. Waystone has not tested these models.
Private and gated repositories are not supported (they need a Hugging Face sign-in).

**A service you add** (Models, Services you add). Any server that answers the
OpenAI-compatible chat API (`POST {address}/chat/completions`) works: llama-server, Ollama
or LM Studio on this device, or a hosted provider you choose. You give its address, the
model name and, if it needs one, a key.

- Nothing is sent to it until you choose it in a conversation's model menu, where services
  are listed apart under "messages leave this device". Wayfinder never chooses one.
- While a conversation uses it, the composer says so and names the host. Each message sends
  the conversation so far, the project's instructions and Waystone's instructions, which
  tell the model that the conversation goes to that service. Saved memory is never sent.
- Every request is in the network ledger under Privacy. Offline mode stops them.
- The key is kept in this browser's IndexedDB on this device, is sent only to that service,
  and is never shown again. Erasing everything under Privacy deletes the services and keys.
- The address must be `https://`, or `http://localhost` for a server on this device: a page
  served over https cannot call plain http elsewhere, so a computer on your network needs
  https. The service must also accept requests from web pages (CORS). OpenRouter does.
  Anthropic does for its OpenAI-compatible address (`https://api.anthropic.com/v1`), and
  the app sends the header and key form it requires for that host. Tested on 17 December
  2026 in Chromium: a streamed reply from `claude-opus-5-5` through that address.
- Removing a service returns its conversations to the models on this device.

## Qwen4 35B-A3B, experimental

The catalog lists one experimental model: Qwen4-35B-A3B (Qwen, Apache-2.0), Unsloth's
`UD-IQ2_XXS` files from `unsloth/Qwen4-35B-A3B-GGUF`, pinned to commit `3260a77`. It is
the one model in the catalog that does not fit a phone's memory the usual way: its two
files are 23.4 GB. It runs on a different engine, the expert pager of `engine/`, which
keeps the weights in the browser's storage and reads each layer, and the 8 of 256 experts
each token uses, as it writes.

What the app does differently for it:

- **Download.** Both files come from huggingface.co, one after the other, each pinned to
  the commit and checked against its SHA-256. A finished file stays if the second one is
  interrupted, and Resume download continues where it stopped. Before it starts, the app
  asks the browser how much more it may store and refuses with a message if 23.4 GB do not
  fit. A dialog says how big and how slow the model is before anything is downloaded.
- **Loading.** The app reads each file's header, plans parts under 1.9 GiB with the
  planner of `ui/src/local/gguf-resplit.ts` (13 parts for Qwen4) and hands the engine
  those parts as slices of the stored files. Nothing is copied.
- **Engine.** `wllama-pager.wasm` where the browser has JSPI (Chrome, and WebKit 26.6 in
  CI) and `wllama-pager-compat.wasm` where it does not, on one thread with a 128 MiB expert
  cache and 4-token batches. The service worker fetches
  the engine only when this model first loads (about 8 and 14 MB).
- **Choice.** Wayfinder never picks it. It answers only in a conversation pinned to it
  (the model button by the message box), and its answers are capped at 384 tokens, with
  no second pass. The answer card says it is experimental and slow.

What was measured, and what was not:

| | State |
|---|---|
| Qwen4 on the pager engine in a browser | Measured in Chromium on 4 processor cores with Safari's build (one thread), from files picked on disk: engine memory 832 MiB, page process peak 1,404 MiB, first word after 123 s, then 7.85 s per token. Details in `docs/BIG-MODELS.md`, section 3 |
| The app's own path: download into the browser's storage, parts, load, pinned answer | Tested end to end in Chromium with the 0.8B test model cut into two files (`e2e/web-engine.spec.mjs`, step 7): both files stored and checked in 7.1 s, then "Hello!" on the pager engine's main build (first text after 63 s) and its compat build on one thread (75 s), against 7 s on the regular engine. The pager re-reads every layer from storage for each 4-token batch of the prompt, so a small model gains nothing from it. An unpinned conversation was refused with the experimental message. The same passed in CI in Chromium on Linux and in WebKit 26.6 on macOS (first text after 52 s on the main build, 59 s on the compat build). **Not** tested with Qwen4: this machine has about 5 GB of free disk |
| Speed reading from the browser's storage instead of a picked file | Not measured |
| Any of it on an iPhone | **Not tested.** Whether Safari lets a site store 23.4 GB, and whether iOS keeps a page with about 1.4 GB in memory alive, are unknown |
