# Waystone

Waystone is a private AI assistant that runs open-weight language models on your own device.
For each request it chooses the smallest installed model likely to answer well, checks the
answer mechanically where that is possible (runs the code, recomputes the sums, parses the
JSON, matches the citations), and moves to a larger model only when a check fails or the
measured odds say it should. It needs no account, no subscription and no hosted service:
once a model is downloaded, everything runs offline.

**Status: research prototype.** It runs on Linux, where it was built, tested and measured.
Windows and macOS builds come out of CI but have not been used interactively. For phones
there is a web app that installs on an iPhone from Safari, with no App Store, and runs the
models in the browser; it has been tested in Chromium at phone size, not yet on an iPhone
(`docs/WEB.md`). Nothing here is a trained model: the language models are open-weight
releases, used as their publishers or packagers distribute them (mostly 4-bit quantised
files) and credited by name. `docs/ROADMAP.md` says what is done, half done and
planned.

## How it works

| Part | What it does |
|---|---|
| **Wayfinder** | Classifies each request (kind, difficulty, signals) and plans a chain of models and strategies by expected benefit against expected time, using what calibration measured on this device |
| **Assay** | The checks: calculator and arithmetic audit, code run in a sandbox (against the request's own tests when it has them), JSON schema, citations against the supplied sources |
| **Quarry** | Documents and retrieval: text, Markdown, HTML, PDF and source code, keyword search, optional embeddings |
| **Waypoint** | Conversations stored independently of any model, so the model can change between two messages without losing context |
| **Trail** | The evaluation suite: 101 tasks with automatic graders, plus a separate 54-task calibration set |

Every answer carries a route card: which models were considered and why, what each stage
did, which checks ran and whether they passed.

The model family is a set of roles filled by open-weight models (all Apache-2.0), from
Pebble Lite (Qwen3.5 0.8B, a 0.53 GB download) through Pebble (2B), Cobble (4B) and Boulder
(9B) to the Summit models (27B dense, 35B mixture of experts), with ternary variants at half
the download. Flint (OpenAI's gpt-oss-20b) is a coding and maths specialist for machines with
16 GB of memory. `docs/MODELS.md` lists them with sizes, memory needs and measured speeds.

## Measured

On a 4-core virtual machine without a graphics card (`docs/MEASUREMENTS.md` has the method,
the raw records and the caveats):

| Configuration | Trail, tasks passed of 101 | Median time per task |
|---|---|---|
| Qwen3.5 0.8B alone | 34 | 2 s |
| Qwen3.5 2B alone | 48 | 8 s |
| Qwen3.5 4B alone | 76 | 23 s |
| **Waystone, Balanced mode** (all three, routed and checked) | **68** | 8 s |
| Claude Opus 5.5, hosted, for reference | 99 to 100 (three effort levels) | 2 s |

The single-model times come from a period when the machine was also building software, so
they are pessimistic; on a quiet machine the three models write 30.1, 14.5 and 6.8 tokens
per second. Waystone's run was on the quiet machine and took 34 minutes for all 101 tasks. The Opus runs used a key the user supplied, sent only Trail's task
prompts, and cost about $1.78 in all.

What the comparison shows: a 4B model on a CPU is far from a frontier model on maths, code,
exact instructions and multi-step reasoning, and close to it on long documents, conversation
context, tool calls, data extraction and saying "I don't know". Waystone in Balanced mode
solves 20 more tasks than the 2B model in about the same time, and 8 fewer than the 4B in
about half its time. Where a check or a tool applies it beats both: 9 of 12 maths tasks,
against 6 and 4 (`eval/results/waystone-balanced.jsonl`). Where the check is weak it does
not: on code it trusted the smaller model and scored 4 of 14, against 9 for the 4B. Section 6
of `docs/MEASUREMENTS.md` has the causes and `docs/ROADMAP.md` the fixes.

On Trail's 22 coding and debugging tasks alone (section 4.1 of `docs/MEASUREMENTS.md`):

| Model | Code and debugging, passed of 22 | Median time per task |
|---|---|---|
| Cobble (Qwen3.5 4B) | 15 | 28 s |
| **Flint (gpt-oss-20b), on the same four CPU cores** | **20** | 59 s |
| **Boulder MoE (Qwen3.6-35B-A3B in a 2-bit, 12.3 GB file), same cores** | **21** | 29 s |
| Claude Opus 5.5, hosted, effort low | 22 | 2 s |

Twenty-two tasks are too few to call either gap significant, and these are single functions
that state their own examples; harder coding work has not been measured. Boulder MoE is now in
the catalog; neither it nor Flint has yet been calibrated or run inside Waystone's routing.

## Quick start

You need Rust 1.88 or newer, Node 22 for the interface, and llama.cpp's `llama-server`
(`docs/INSTALL.md` covers prebuilt engines, building one, and every option).

```bash
git clone https://github.com/JustAdev742/codespace
```

```bash
cd codespace/apps/waystone/ui && npm ci && npm run build
```

```bash
cd .. && cargo build --release -p waystone
```

```bash
WAYSTONE_LLAMA_SERVER=/path/to/llama-server ./target/release/waystone serve --open
```

The interface opens in your browser on `127.0.0.1` and walks you through installing a
model. From the command line instead:

```bash
./target/release/waystone models install qwen3.5-2b-q4km
```

```bash
./target/release/waystone ask "What is 17% of 2,340?" --route
```

## On an iPhone

The web app is the same interface, built for the browser, with llama.cpp compiled to
WebAssembly. Open https://waystone-k5vs.onrender.com/ in Safari, tap Share (on iOS 26, More
first), then Add to Home Screen.
No Apple account or developer certificate is involved, and it updates itself: when a new
version is published it says "Update ready" and switches when you tap Reload now. Install a
model from the Home Screen app, not from the Safari tab, because the two keep separate
storage. The phone catalog is the four models up to 1.3 GB, and everything works offline
once a model is installed. On an iPhone the models run on the processor, because Safari's
WebGPU cannot run this llama.cpp build. Building, publishing and what has and has not been
verified are in `docs/WEB.md`.

## Privacy

Waystone makes one kind of network request: a model download from the catalog's pinned
repository, checked against its SHA-256, and listed in an egress log you can read. Offline
mode blocks even that. Model-written code runs only in a sandbox without network. The
server listens on the loopback interface only and needs a per-session token.
`docs/SECURITY.md` describes the threat model and lists the known gaps.

The web app talks only to the site it is served from (the app and its updates) and to
Hugging Face when you install a model. It has no analytics and uses no third-party CDN:
the llama.cpp engine and the fonts are files of the same site.

## Documents

| Document | Contents |
|---|---|
| `docs/ARCHITECTURE.md` | The design, the reasoning behind it, and what was considered and rejected |
| `docs/MODELS.md` | The model catalog, sizes per quantisation, memory, speed, planned training |
| `docs/MEASUREMENTS.md` | Every measurement, how it was made, and its limits |
| `docs/INSTALL.md` | Installing, running, the command line |
| `docs/WEB.md` | The web app: installing it on an iPhone, updates, offline use, building and testing it |
| `docs/BIG-MODELS.md` | Six large open models on a phone: sizes, what was measured, projections, what it would take |
| `docs/API.md` | The local HTTP API and the OpenAI-compatible endpoint |
| `docs/SECURITY.md` | Threat model, sandboxing, known gaps |
| `docs/ROADMAP.md` | What is done, half done and next |

## Licence

The code is declared Apache-2.0 in `Cargo.toml`. Each model has its own licence, shown in
the catalog and the interface; every model in the catalog is Apache-2.0.
