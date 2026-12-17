# Installing and running Waystone

Waystone today is one program, `waystone`, that serves the interface to your browser on
`127.0.0.1` and has a command line. It needs one more program next to it to run models:
`llama-server` from llama.cpp.

What exists and what does not:

| Platform | State |
|---|---|
| Linux x86_64 | Built, tested and measured by this project |
| Windows x86_64 | Built by CI; the program starts and reports the hardware on a CI machine. Not used interactively by this project. No sandbox yet, so model-written code is not executed for checks and every agent command asks |
| macOS arm64 | Built by CI; the program starts and reports the hardware on a CI machine. Not used interactively by this project |
| iPhone, iPad (web app) | Installs from Safari with Add to Home Screen; the models run in the browser. Tested in Chromium at phone size, not on a device. See `WEB.md` |
| Android | No native app. The web app should work in Chrome but has not been tested there |

There are no installers yet. You build the program, or take it from the Artifacts of the
"Waystone" workflow run for a commit.

## 1. Get the program

### From CI

Open the repository's Actions tab, pick the latest "Waystone" run, and download the
artifact for your system: `waystone-linux-x86_64`, `waystone-windows-x86_64` or
`waystone-macos-arm64`. Unpack it. On Linux and macOS make it executable:

```bash
chmod +x waystone
```

### From source

You need Rust 1.88 or newer and, for the interface, Node 22.

```bash
git clone https://github.com/JustAdev742/codespace
```

```bash
cd codespace/apps/waystone/ui && npm ci && npm run build
```

```bash
cd .. && cargo build --release -p waystone
```

The program is `target/release/waystone` (about 19 MB with the interface embedded). If
you skip the interface build, the program still builds and serves a page that says the
interface is missing; the command line works either way.

## 2. Get the engine

Waystone runs models through llama.cpp's `llama-server`. It was developed and measured
against llama.cpp commit `3f4c934` (December 2026). The Qwen3.5 models need a build from
that period or later.

**Prebuilt.** Download a release for your system from the llama.cpp releases page
(`github.com/ggml-org/llama.cpp/releases`): the CPU build works everywhere; the Vulkan,
CUDA and Metal builds use a graphics card. Keep the files of the archive together.

**From source** (this is the build the project's measurements used, CPU only):

```bash
cmake -S llama.cpp -B llama-build -G Ninja -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=ON -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_UI=OFF -DLLAMA_USE_PREBUILT_UI=OFF -DLLAMA_OPENSSL=OFF -DBUILD_SHARED_LIBS=OFF
```

```bash
cmake --build llama-build --target llama-server
```

That gives one self-contained `llama-server` of about 20 MB with no networking library in
it.

**Tell Waystone where it is.** Any one of these works; they are tried in this order:

1. `waystone --engine /path/to/llama-server …`
2. the environment variable `WAYSTONE_LLAMA_SERVER=/path/to/llama-server`
3. `llama-server` next to the `waystone` program, or in an `engine` folder next to it
4. an `engine` folder inside Waystone's data folder
5. `llama-server` on your `PATH`

Check what was found:

```bash
./waystone doctor
```

It prints the device, the memory, graphics cards the engine can use, the engine path, the
sandbox that is available and where data is kept.

## 3. Start it

```bash
./waystone serve --open
```

Waystone prints a link of the form `http://127.0.0.1:<port>/#token=…` and, with `--open`,
opens it in your browser. The link contains this run's access token; treat it like a
password. Nothing outside your device can reach the address.

On first start the interface walks you through choosing a model. Waystone suggests a tier
from your device's memory. The smallest, Pebble Lite, is a 0.53 GB download; the default
phone-class model, Pebble, is 1.28 GB.

## 4. Install a model

In the interface: Models, pick one, Install. Or from the command line:

```bash
./waystone models list
```

```bash
./waystone models install qwen3.5-2b-q4km
```

The download comes from `huggingface.co` and is checked against the SHA-256 in the catalog
before it is accepted. It resumes if interrupted. This is the only network access Waystone
makes, and it is listed under Privacy.

If you already have a GGUF file, no download is needed:

```bash
./waystone models import /path/to/model.gguf
```

A file that matches a catalog entry is recognised and marked verified. Any other GGUF
chat model is installed under its own name and marked unverified.

## 5. Use it offline

Once a model is installed nothing needs the network. Switch on **Offline** in Settings (or
set `"offline": true` through the API) and Waystone refuses every outbound request,
including downloads.

## 6. Let it learn your device

```bash
./waystone measure qwen3.5-2b-q4km
```

measures how fast the model reads and writes on this device and how much memory it uses.

```bash
./waystone calibrate
```

runs 54 built-in tasks with known answers on every installed chat model and stores how
each model did on each kind of task. Routing uses those numbers from then on. On the
development machine the first 50 of these tasks took 8 minutes for Pebble Lite and 21 for
Cobble, while the machine was also busy with other work. `--kinds code,debug` re-runs only
those kinds and keeps what was measured for the others. Both commands are also buttons in
Models.

## 7. Command line

```bash
./waystone ask "What is 17% of 2,340?" --route
```

answers one question and, with `--route`, prints the route card: which model answered,
with which strategy, what was checked.

| Command | What it does |
|---|---|
| `waystone serve [--port N] [--open]` | Start the local server (the default command) |
| `waystone doctor [--json]` | Report hardware, engine, sandbox, data folder |
| `waystone models list` | The catalog, what fits this device, what is installed |
| `waystone models install <id>` | Download and verify a catalog model |
| `waystone models import <file.gguf>` | Use a model file you already have |
| `waystone models remove <id>` | Delete an installed model |
| `waystone ask "<text>" [--mode speed\|balanced\|max] [--model <id>] [--route]` | One question |
| `waystone measure <id>` | Speed and memory of a model on this device |
| `waystone calibrate [<id> …] [--kinds a,b] [--json]` | Measure competence per kind of task |

Global options: `--data <folder>` (or `WAYSTONE_DATA`) chooses where conversations,
settings and models are kept; `--engine <path>` chooses the engine.

## 8. Use it from other tools

The server exposes an OpenAI-compatible endpoint on the same address, protected by the
same token: `POST /v1/chat/completions` and `GET /v1/models`. The model name `waystone`
lets Wayfinder choose; `waystone-speed`, `waystone-balanced` and `waystone-max` pick the
mode; an installed model's id pins that model. For scripts, set a token of your own
before starting:

```bash
WAYSTONE_TOKEN=use-at-least-16-characters ./waystone serve --port 18500
```

`docs/API.md` describes every endpoint.

## Where things are kept

| What | Where |
|---|---|
| Data folder | Linux `~/.local/share/Waystone`, macOS `~/Library/Application Support/Waystone`, Windows `%APPDATA%\Waystone`, or `WAYSTONE_DATA` |
| Database | `waystone.db` in the data folder (conversations, documents, memory, settings, ledgers) |
| Models | `models/` in the data folder |

To remove Waystone completely, delete the program and the data folder. Privacy, Erase
everything deletes conversations, documents, memory, projects, workspaces and the ledgers,
and keeps the installed models and your settings.

## Requirements

| | Minimum | Comfortable |
|---|---|---|
| Memory | 4 GB (Pebble Lite) | 8 GB and up; see the table in `MODELS.md` |
| Disk | 0.6 GB (program, engine, Pebble Lite) | 5 GB for two models |
| Linux sandbox | none, but then model-written code is not run | `bubblewrap` installed |
| Code checks | none | `python3` on `PATH`, to run Python the model wrote |
