# Waystone in the browser, and on an iPhone

The web app is the same interface as the desktop app, built for the browser. The models
run on the phone itself: llama.cpp compiled to WebAssembly (wllama 4.1.0) answers inside
the browser, and nothing you type leaves the device. It installs from Safari with Add to
Home Screen. That needs no App Store, no Apple account, no developer certificate and no
re-signing every seven days. It updates itself.

**Status: built and tested in Chromium on Linux, at an iPhone's screen size. It has not
been run on an iPhone or in Safari yet.** The table at the end lists what was verified and
what was not.

## Install it on an iPhone

1. Open the app's address in **Safari**: `https://joviangame.me/codespace/app/`. It is
   **not published yet**: `.github/workflows/waystone-web.yml` publishes it from the default
   branch once the repository's Pages source is set to "GitHub Actions".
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

- Every answer is generated on this device, inside this browser. Waystone has no remote
  inference path.
- This app talks only to the site it came from, which serves the app and its updates, and
  to Hugging Face (huggingface.co) only when you install a model. Hugging Face may send the
  file from its own download servers. Each download is listed here.
- There is no account, no analytics, no telemetry, no crash reporting and no third-party
  CDN: the app, its fonts and the llama.cpp engine all come from that same site.
- Conversations, memories, projects and settings are kept in this browser's IndexedDB, and
  models in its private file system, for that site only. Nothing is synced to another device.

How this is enforced:

- The page carries a Content-Security-Policy that allows connections only to its own site,
  `huggingface.co` and Hugging Face's download hosts (`*.huggingface.co`, `*.hf.co`). The
  service worker sends the same policy as a header with the pages and scripts it serves.
- The download worker accepts only addresses on the app's own site or `https://huggingface.co`.
  It follows Hugging Face's redirect and records the final server in the egress ledger.
- Both llama.cpp WebAssembly builds are files of the site. Without the second one
  (`@wllama/wllama-compat`), wllama would fetch Safari's build from a CDN.

In the end-to-end test below, every request the page made went to the test server; a
request to any other host fails the test.

## Security

- **Who controls the code.** The app's code comes from the site that serves it. Whoever can
  publish to that site (for GitHub Pages: push to the repository's published branch, or run
  its Pages workflow) can change the app, and installed copies offer that version as an
  update. The SHA-256 list in `sw.js` keeps each version whole and uncorrupted, but it is
  not a signature, because it comes from the same site. You choose when to reload into an
  update, but nothing reviews it for you.
- **Who can read the data.** Browsers keep IndexedDB, the private file system and the
  cache per *origin*: scheme plus host, without the path. On GitHub Pages under a custom
  domain such as `joviangame.me`, every project of that account shares one origin. Any page
  published under that domain can therefore read Waystone's conversations, memories and
  models. Publish only trusted pages there, or give Waystone a host name of its own.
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
Only the model catalog is fetched network-first; offline, the stored copy is used.

## Several threads on GitHub Pages

llama.cpp runs several threads only on a page that is *cross-origin isolated*, which needs
two response headers (`Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: require-corp`). GitHub Pages cannot send custom headers.
The service worker adds them, with `Cross-Origin-Resource-Policy: same-origin`, to every
response it serves.

The very first page load comes from the site, before the worker exists, so it is not
isolated. Once the worker has stored the app and taken over, the page reloads itself once,
when nothing would be lost: no download, no answer being written, no model in memory, no
unsent text, no open dialog, nobody typing. If that reload still does not isolate the page,
the app remembers it for this browser version and does not try again. It then runs llama.cpp
on one thread. Settings, This app, shows which case applies.

In Chromium this works: the reloaded page is isolated and llama.cpp gets several threads.
Whether Safari on iOS honours headers that a service worker adds is **not verified**. If
it does not, the iPhone runs the single-threaded build, which is slower.

## On the iPhone screen

- **Safe areas.** The page covers the whole screen (`viewport-fit=cover`) and keeps its
  content clear of the status bar and the home indicator. The status bar style is `default`:
  dark text over the app's light top bar.
- **The on-screen keyboard.** The app follows the visible part of the screen (Visual
  Viewport API). While the keyboard is open, the composer sits directly above it, the newest
  message stays in view and the bottom navigation is hidden. Dialogs and notices move up
  with it.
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
VITE_BASE=/codespace/app/ WAYSTONE_BUILD_ID=$(git rev-parse --short HEAD) npm run build:web
```

The app goes to `ui/dist-web`. `VITE_BASE` is the path it is served under (default `/`).
`WAYSTONE_BUILD_ID` labels the build in Settings. The build writes:

- `sw.js`, the service worker, left unminified so anyone can read what it does;
- `manifest.webmanifest`, whose `start_url` and `scope` are the base path;
- `icons/`, the Home Screen icons;
- `wllama/`, both llama.cpp builds;
- `catalog.json`, the phone catalog;
- `404.html`, a copy of the page.

GitHub Pages answers an address it has no file for (such as `/codespace/app/chat/abc`,
opened before the service worker is installed) with the site's `404.html`. With this copy
there, the app opens instead of an error page. A project site uses the `404.html` at the
root of what it publishes, so a deployment that puts the app in a sub-folder must copy the
file there too.

The icons are drawn as SVG in `ui/web/` from the brand mark and rasterised with Chromium:

```bash
node scripts/web-icons.mjs
```

The command writes `ui/web/icons/`: a 180 px `apple-touch-icon`, 192 and 512 px icons, and
maskable 192 and 512 px versions. It checks that the maskable mark stays inside the safe
circle.

The desktop build (`npm run build`) contains none of this: no wllama, no in-browser API, no
service worker and no manifest.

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
with an iPhone's safe areas. The test server behaves like GitHub Pages: no custom headers,
ten-minute caching, and the site's `404.html` for unknown addresses. The test:

1. opens the app once: the manifest, icons and iPhone tags load from the base path,
   Chromium finds the app installable, and the worker stores the version;
2. checks that the page reloads exactly once into a cross-origin isolated page served by
   the worker;
3. installs the 0.8B model through the first-run screen, checked against its SHA-256, and
   asks a question in the composer;
4. cuts the network (the browser's offline mode and a server that refuses every
   connection), reloads the conversation's address, reads it, and asks another question;
5. publishes the second version, presses **Check for updates**, then **Reload now** while
   the old worker is kept busy for 8 seconds (the server holds one of its requests), and
   checks the result: the page reloaded only once the new worker served it, the new version
   runs, one cache is left, the llama.cpp build was not downloaded again, and the model and
   conversation are still there;
6. simulates the keyboard and checks that the composer sits right above it;
7. crashes the page's renderer while the model loads, as iOS ends a tab that asks for too
   much memory, and checks that the next start says the model did not fit;
8. as Safari on an iPhone, opens an address inside the app with no worker yet: it is
   answered by `404.html` and starts, and the Add to Home Screen hint shows and stays
   away after **Not now**;
9. makes the browser report 1 GB of memory and 700 MB, then 400 MB, of storage, and checks
   that the Models page explains each before a download: a model that may not fit in memory
   gets a caution, and one that does not fit in the storage left cannot be installed;
10. takes screenshots of each screen into `ui/e2e/results/screens/`.

`WAYSTONE_E2E_OUT=e2e/results/web-pwa.json` writes the measurements.

Last run on this project's 4-core Linux machine, under `nice -n 19` while another
measurement kept it busy (`ui/e2e/results/web-pwa.json`):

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

The engine has its own end-to-end test, `npm run test:e2e:web`. It calls the in-browser API
directly: a copy with one byte changed is refused by the SHA-256 check and deleted, the real
file installs, answers stream, everything is still there after a reload, and both llama.cpp
builds answer. The 0.8B model sometimes answers the counting request with one word; the test
then asks again, up to three times, because it needs a long answer to see streaming. Its last
run, on the same busy machine (`ui/e2e/results/web-engine.json`):

| | Main build, 2 threads, isolated | Safari's (compat) build, 1 thread, not isolated |
|---|---|---|
| Model load (0.8B, 533 MB) | 5.8 s | 5.2 s |
| Reading the prompt | 27.6 to 30.3 tokens/s | 9.2 to 9.9 tokens/s |
| Writing the answer | 12.2 tokens/s | 4.5 tokens/s |
| First text after sending, first message | 11.3 s | 20.2 s |

The first message waits mostly for the 147-token system prompt to be read.

None of these timings says anything about an iPhone.

## Verified and not verified

| | State |
|---|---|
| Manifest, icons, iPhone tags under a sub-path | Verified in Chromium; Chromium reports the app installable |
| Service worker: stores the version whole, serves offline, updates on request | Verified in Chromium |
| Models and conversations survive an update | Verified in Chromium |
| Reload now waits for a new worker that is slow to take over | Verified in Chromium (old worker kept busy for 8 s) |
| Messages for a model too large for memory and for too little storage | Verified in Chromium with the reported memory and storage set by the test |
| Isolation (several threads) through the worker's headers | Verified in Chromium. **Not verified in Safari on iOS** |
| Add to Home Screen, opening from the Home Screen, standalone mode | **Not verified**: no iPhone was available |
| "Did not fit in memory" after the page is killed while a model loads | Verified in Chromium by crashing the renderer. Whether iOS ends the page that way, and at what size, is not verified |
| Safe areas and status bar on a real notch or Dynamic Island | Emulated in Chromium only |
| On-screen keyboard | Simulated in Chromium only (the visible height was set by the test) |
| Home Screen storage kept apart from Safari's | Apple's documented behaviour; not observed here |
| `navigator.storage.persist` on iOS | Not verified |
| Install-hint wording against Safari's menus on iOS 26 | Not verified |
| Real Hugging Face downloads (redirects, CORS, resume) | Not verified: the tests download from the test server |
| Speed and memory on an iPhone 14 Pro | Unknown |
| Android, Firefox | Not tested |
