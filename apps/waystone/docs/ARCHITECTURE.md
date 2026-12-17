# Waystone architecture

Waystone is a personal AI workspace that runs on the user's own device: a phone, a laptop
or a desktop with a graphics card. It needs no account, no subscription and no remote
inference service. This document covers the design, why it is built this way, and how far
the implementation has come.

Three labels are used throughout, and they are kept apart on purpose:

- **Built**: implemented in this repository and covered by tests or measurements.
- **Prototype**: implemented, but only exercised on one machine or with known gaps.
- **Planned**: designed, not implemented.

Measured numbers come from `docs/MEASUREMENTS.md`. Nothing in this document is a benchmark
claim unless it points there.

## 1. Name and identity

A waystone is a marker set beside a path: it tells a traveller where they are and how far
there is to go. The product does the same for a request. It works out what kind of task it
is, how far the models on this device can take it, and it shows the route it took.

| Name | What it is |
|---|---|
| **Waystone** | The product and the application |
| **Pebble, Cobble, Boulder, Summit** | Model tiers: phone, laptop, desktop, workstation |
| **Flint** | A specialist at Boulder size for code and maths: a model that reasons before it answers |
| **Wayfinder** | The routing engine: classifies the request and plans which models to use |
| **Assay** | The verification engine: mechanical checks on answers, repairs, escalation |
| **Quarry** | Local retrieval over the user's documents |
| **Waypoint** | The portable form of a conversation, so models and devices can be switched |
| **Trail** | The evaluation suite (101 tasks, automatic graders) |

Every answer carries a **route card**: which model answered, what was checked, what failed
and was repaired, how long each step took. The interface is built around that card rather
than around a single chat bubble, because on a small device the honest answer to "how good
is this reply?" depends on how it was produced.

## 2. Where the opportunity is

The usual way to make a compact assistant better is to make the model better. That work is
done well by laboratories with far more compute than this project has, and their results are
free to use: the open-weight models of late 2026 are strong for their size.

The opportunity this project takes is different. It comes from three observations, each
measured on this machine with unmodified open-weight models (Qwen3.5 at 0.8, 2 and 4 billion
parameters, Trail suite, no tools, no reasoning tokens):

1. **Small models do not fail evenly.** Overall the three sizes score 34, 48 and 76 of 101.
   But on tool calls all three score 7 of 8, and on admitting ignorance 8, 7 and 9 of 10,
   while on writing code they score 1, 4 and 9 of 14 and on long documents 4, 3 and 10 of 11.
   Size buys a great deal for some kinds of task and nothing for others.
2. **Many failures can be detected without a better model.** Code can be run. Arithmetic
   can be recomputed. JSON can be parsed. A citation can be checked against the sources
   that were supplied. None of that needs intelligence, only care.
3. **Some failures can be prevented with a tool.** A model that cannot multiply two
   four-digit numbers can still write down the multiplication for an exact calculator.

Put together: a device that holds two or three models, knows from measurement what each one
is good at, checks answers mechanically and spends more compute only when a check fails,
should give better answers per second and per joule than any one of its models alone. How
much better is an empirical question, and `docs/MEASUREMENTS.md` answers it for this machine.

None of the ingredients is new. Model cascades with a learned stopping rule were described
in FrugalGPT (Chen et al., 2023) and learned routers in RouteLLM (Ong et al., 2024).
Offloading computation to an interpreter is the idea of PAL (Gao et al., 2023), selecting
code by running it is CodeT (Chen et al., 2022), and sampling several answers is
self-consistency (Wang et al., 2022). Translating a puzzle into a program that a solver or a
search settles is Logic-LM (Pan et al., 2023) and SatLM (Ye et al., 2023), and checking
verifiable instructions mechanically is how IFEval (Zhou et al., 2023) grades them. Those systems route between hosted models with
per-token prices. What this project contributes is the combination on a personal device,
where the constraints are memory, battery and seconds rather than dollars:

| Contribution | Status |
|---|---|
| An expected-utility planner over chains of local models, with time as the cost | Built |
| On-device calibration: competence per kind of task and the quality of the checks, measured on the user's own hardware | Built |
| Verification-first escalation with a visible route card | Built |
| An arithmetic audit that recomputes sums a model wrote in prose | Built |
| Tests written from the request alone, without seeing the code, run against every version; in Max mode the version that does best is kept (after CodeT) | Built |
| A quantitative answer worked out a second time by a program the model writes, run in the sandbox (after PAL) | Built |
| A logic puzzle solved a second time by a program that tries every arrangement against the stated facts (after Logic-LM and SatLM, without a solver library) | Built, off by default: on 18 development puzzles it contradicted the 4B model twice and was wrong both times |
| Checks taken from the request itself: a call the request gives as a valid example must not raise; after a bug fix, the call the report quotes must not fail the same way again; a test the model writes that restates an example from the request counts as firm evidence, not as an opinion | Built. The first two raised no false alarm on the development set's 34 reference solutions, and caught none of its 137 known-wrong versions, because its requests rarely quote a call; the third is being measured |
| Requirements a request states exactly (counts, case, forbidden letters, endings, formats) checked mechanically, and a broken one sent back with what was wrong | Built |
| A speed predictor from one memory-bandwidth probe (the "bandwidth law") | Built, constant fitted on one machine |
| Conversations stored independently of any model (Waypoint), so the model can change between two messages | Built |
| A coding agent whose "verified" means a build or test succeeded after its last edit | Built |
| Trained Waystone weights (distilled router, tool-use adapters) | Planned, see section 9 |

What Waystone is **not**: it is not a new foundation model, and no language-model weights
were trained for this milestone. The tier names are product roles filled by upstream models
that are named and credited wherever they appear (section 3 and `docs/MODELS.md`). It does
not match a frontier hosted model. On the same 101 Trail tasks Claude Opus 5.5 solved 99 to
100 at each of three effort levels, against 76 for the best single local model
(`docs/MEASUREMENTS.md`, section 5).

## 3. The model family

A Waystone tier is a **role with a contract**, filled by an open-weight model that is
downloaded unmodified from its publisher's or packager's repository (usually as a 4-bit
quantised file the packager made), pinned to a revision and a SHA-256. The contract is what lets the rest of the system treat models as
interchangeable:

- a chat template the engine can render, with system, user, assistant and tool turns;
- tool calls in a format the engine parses into structured calls;
- optional reasoning tokens that can be switched off and capped, or, for a model that always
  reasons, a reasoning effort Waystone sets;
- output constrained to a JSON schema on request;
- token log-probabilities.

| Tier | Meant for | Default model (as shipped in the catalog) | Download | Licence |
|---|---|---|---|---|
| Pebble Lite | Phones with 4 GB of memory | Qwen3.5-0.8B, Q4_K_M | 0.53 GB | Apache-2.0 |
| Pebble | Phones and tablets | Qwen3.5-2B, Q4_K_M | 1.28 GB | Apache-2.0 |
| Pebble Ternary | Phones short on storage | Ternary Bonsai 2 2B (PrismML), Q2_0 | 0.55 GB | Apache-2.0 |
| Cobble | Laptops | Qwen3.5-4B, Q4_K_M | 2.74 GB | Apache-2.0 |
| Boulder | Desktops, 16 GB laptops | Qwen3.5-9B, Q4_K_M | 5.68 GB | Apache-2.0 |
| Flint | Code and maths on 16 GB machines | gpt-oss-20b (OpenAI; mixture of experts, 3.6B of 21B parameters active per token), MXFP4 | 12.1 GB | Apache-2.0, plus OpenAI's one-line usage policy |
| Boulder MoE | Code on 16 GB machines | Qwen3.6-35B-A3B (mixture of experts, about 3B active per token), Unsloth UD-Q2_K_XL | 12.3 GB | Apache-2.0 |
| Summit | Workstations, 24 GB graphics cards | Qwen3.8-27B, Q4_K_M | 16.6 GB | Apache-2.0 |
| Summit MoE | Workstations with 32 GB of memory | Qwen3.6-35B-A3B (mixture of experts, about 3B active per token), Q4_K_M | 22.1 GB | Apache-2.0 |
| Quarry Embeddings | Semantic search (optional) | EmbeddingGemma 2, Q8_0 | 0.31 GB | Apache-2.0 |

Ternary variants of Cobble, Boulder and Summit are also in the catalog. Of all these,
Pebble Lite, Pebble and Cobble were run through the full evaluation here, and Flint through
its coding and debugging tasks (20 of 22, against 15 for Cobble and 22 for Claude Opus 5.5;
`docs/MEASUREMENTS.md` section 4.1). The others are listed with their published facts and
marked as not measured by this project.

Why this family and not another:

- **One lineage for the small tiers.** Qwen3.5 at 0.8, 2, 4 and 9 billion parameters share a
  tokenizer and a chat template, so a conversation renders identically for each and prompt
  engineering is done once.
- **Licence.** Everything in the catalog is Apache-2.0. Families with field-of-use or
  revenue restrictions were left out.
- **Architecture suited to memory-bound devices.** Qwen3.5 mixes gated linear-attention
  layers with full attention, which keeps the per-token state small: the engine reports
  about 12 KiB per context token at 2B, so an 8k-token window costs under 100 MB.
- **A mixture-of-experts option at the top.** On CPU, generation speed is set by how many
  bytes of weights are read per token (section 6). A 35B model with 3B active parameters
  reads roughly a tenth of its weights per token, which is the right shape for a
  workstation without a large graphics card.

Any GGUF file can be imported and takes part in routing. An imported model is described
from its own metadata, shown under its own name and marked as unverified.

Thinking of the family as roles also makes replacement cheap: a better 2B model next year
becomes the new Pebble by changing one catalog entry, and calibration re-measures it on
each device. The application does not change.

## 4. Wayfinder: choosing how to answer

Every request goes through the same five steps.

**1. Classify.** A rule-based classifier files the request under one of twelve kinds (chat,
reasoning, arithmetic, writing code, debugging, strict formatting, extraction to JSON,
answering from documents, summarising, creative writing, factual questions, tool use) and
one of three difficulty levels. It runs in microseconds and uses no model. Its reasons are
listed on the route card. Two rules matter more than the others. Words such as "summary" count
only in the asker's own instruction, not in material the request supplies, so a question about
a pasted report with a "Summary" heading is answered from the report. And a stated problem, a
few sentences of facts followed by a question with one definite answer (a day, a number, a
person), is filed as reasoning or arithmetic, never as conversation, which would send it to
the smallest model.

**2. Gather the candidates.** For each installed chat model: does it fit in memory right
now (possibly after unloading an idle model), is it already loaded, how fast is it on this
device, and what context window can it be given.

**3. Plan.** For each candidate Wayfinder knows, for this kind of task:

- *p*, the chance its answer is right: measured by calibration, or estimated from model
  size until calibration has run;
- *t*, the expected seconds: prompt tokens over the measured reading speed, plus expected
  output tokens over the measured writing speed, plus load time if the model is not loaded;
- for the checks that apply to this kind of task, *d*, the chance a wrong answer is caught,
  and *f*, the chance a right answer is rejected: also measured by calibration.

A plan is a chain of models in ascending size. The answer of each model is checked; if the
checks pass it is shown, otherwise the next model tries. For a chain the planner computes,
from the last model backwards:

```
accept = p(1 - f) + (1 - p)(1 - d)          chance this model's answer is shown
P      = p(1 - f) + (1 - accept) * P_rest   chance the answer finally shown is right
T      = t + (1 - accept) * T_rest          expected seconds
utility = P - price * T
```

It evaluates every ascending chain up to the mode's length and takes the best. The **mode**
is the price of a second: *Speed* gives up one point of expected correctness for 0.45
seconds saved and never escalates; *Balanced* trades a point for 3 seconds; *Max* for 200
seconds. On battery the price doubles, and in battery saver it quadruples.

This formula has consequences that a fixed "small model first" rule does not:

- When the checks for a kind are weak (*d* near zero), starting small buys nothing, because
  a wrong answer would be shown anyway. The planner then starts with the model it would
  have finished with.
- When a small model is nearly as good as a large one for a kind (tool calls, in the
  measurements above), the large one is never loaded.
- When no model is likely to succeed, the planner still picks the best available and the
  route card says how likely the answer is to be wrong.

**4. Run with a strategy.** Each kind has a way of working that makes small models safer:

| Strategy | Used for | What happens |
|---|---|---|
| direct | chat, writing, facts, reasoning | Answer; reasoning tokens if the mode allows. A reasoning puzzle with a short answer (a name, a day, a place) is also handed to a program that tries every arrangement, keeps those consistent with the stated facts and prints the answer they share; a search that finds none, or several answers, is no evidence. Requirements the request states exactly ("in exactly two sentences", "without the letter q", "end with a question mark") are checked on instruction, writing and summary requests; a broken one is sent back with what was wrong |
| calc | arithmetic | The model is given an exact calculator and calls it for every operation. It also writes a short program that computes the answer from the request; the sandbox runs it and the two answers are compared. A program that fails, prints nothing, or prints a result typed into it rather than computed (the small models' habit is `print("Answer: 12557")` after working it out in comments) counts as no evidence, and one more program is asked for. Disagreement sends the answer back to be worked through again; it is never settled in the program's favour by itself |
| code_check | writing code, debugging | The code is run in the sandbox: smoke checks derived from the request, the tests the request states (asserts, doctests, test functions, "`f(2)` should return `4`" in prose, and examples in a stub's docstring written as `f(2) == 4`, `f(2) ➞ 4` or `f(2) => 4`), and otherwise tests the model writes from the request without seeing the code. Firm failures are sent back for repair: a crash, a failed stated test, an exception from a call the request gives as a valid example, a bug report's failure that recurs after the fix, and a written test that restates the request's own example. A disagreement with other written tests, which may be wrong themselves, hands the task on. In Max mode four versions are written and the one that does best on the tests, and agrees most with the others, is kept |
| structured | extraction | The reply must parse as JSON, and where a schema is supplied the engine constrains output to it |
| grounded | documents | Passages are numbered; citations are checked against what was supplied |
| agent | Code Studio | A loop with file and command tools (section 5) |

**5. Check, repair, escalate.** Assay runs the checks. A failed check with a concrete
finding (a traceback, a wrong sum, invalid JSON) goes back to the same model once or twice,
because a repair with the error message in hand is cheaper than starting over on a larger
model. If the repair fails too, the next model in the chain takes over, receiving the
original request, not the failed attempt. If nothing passes, the best attempt is shown and
marked as unverified.

What the planner takes into account, against the list in the brief:

| Input | How it is used |
|---|---|
| Device hardware | Probed at start: cores, memory, graphics cards, battery, memory bandwidth |
| Memory and video memory | A model is a candidate only if it fits now, with a reserve for the system |
| Storage | The catalog view marks what fits on the disk before a download starts |
| Battery | Raises the price of time, so lighter plans win |
| Task difficulty | Kind and difficulty select *p*, the strategy and the token budget |
| Context length | Models whose window cannot hold the request are dropped from the plan |
| Latency | Expected seconds are the cost term |
| Offline | Routing never needs the network; all inference is local |
| Privacy | There is no remote route to choose (section 8) |
| Is a larger model necessary | The utility comparison itself |

**Calibration.** `waystone calibrate`, or the Calibrate button in Models, runs 62 built-in
tasks with known answers on a model, through this same pipeline. Fourteen of them are coding
tasks and ten debugging tasks, eight of those at the size of real requests: easy tasks alone
rated a 2B and a 4B model equal at coding, while the larger is far better on real requests. It stores the pass rate
per kind and what the checks did with right and wrong answers. The calibration tasks are
separate from Trail, and the builder refuses any overlap, so published scores are not
measured on what the planner learned from. Everyday use adds to the picture: how fast each
model really was (a median of recent answers) and how often its answers passed their checks.

**Switching models without losing the thread.** A conversation is stored as text: messages,
a running summary of older turns, and the memories the user allowed. The engine's cached
state belongs to one model and is treated as disposable. So the second message of a
conversation can go to a different model than the first, and each model gets the history
rendered to fit its own window. The same representation, exported as a Waypoint capsule
(a JSON file), moves a conversation between devices. Automatic sync between devices is
planned, not built: today the capsule is exported and imported by hand.

## 5. Application architecture

```
                 +---------------------------------------------------+
                 |  Interface: React + TypeScript, one responsive    |
                 |  build for phone, tablet and desktop widths       |
                 +--------------------------+------------------------+
                                            | HTTP + server-sent events, 127.0.0.1 only
                 +--------------------------+------------------------+
                 |  waystone (Rust): local server and command line   |
                 |  session token, Host and Origin checks, no CORS   |
                 +--------------------------+------------------------+
                                            |
   +-----------+-----------+-----------+----+------+-----------+-------------+
   | Wayfinder | Assay     | Quarry    | Store     | Models    | Workspaces  |
   | classify  | checks    | ingest    | SQLite    | catalog   | approvals   |
   | plan      | sandbox   | search    | FTS5      | downloads | agent       |
   | run turn  | graders   | embed     | audit log | pool      | sandbox     |
   +-----------+-----------+-----------+-----------+-----+-----+-------------+
                                                         |
                                  Engine trait           |
                 +---------------------------------------+-----------+
                 | llama.cpp: one llama-server process per loaded    |
                 | model on desktop; in-process library on mobile    |
                 +---------------------------------------------------+
```

**The core is one Rust library** (`crates/core`). It contains everything that decides or
remembers: routing, checks, retrieval, storage, model management, the sandbox, the coding
agent. It has no user interface and no network listener.

**The engine sits behind a trait.** On desktop systems each loaded model is a
`llama-server` child process bound to the loopback interface with its own key. A crashed
or runaway engine cannot take the application down, models load and unload independently,
and the engine binary can be replaced without rebuilding Waystone (CPU, Vulkan, CUDA or
Metal builds). A pool decides what stays loaded, using a memory estimate per model and a
reserve for the rest of the system, and unloads models that sit idle.

**Why llama.cpp.** It was chosen after looking at the alternatives named in the brief:

| Runtime | Verdict for this project |
|---|---|
| llama.cpp | **Chosen.** One model format (GGUF) on every target; CPU, Metal, Vulkan and CUDA back ends; official builds for Windows, Linux, macOS and Android; tool calls, JSON-schema constrained output, reasoning budgets and log-probabilities in one server; the widest and fastest-moving coverage of new open models |
| LiteRT-LM (Google) | The strongest second engine for phones with supported accelerators; needs its own model format per model. Planned as an optional mobile engine behind the same trait |
| ExecuTorch (Meta) | Good on-device runtime, but each model must be exported and lowered per back end; little coverage of the newest open models at release |
| MLC-LLM | Fast on graphics processors through compiled model libraries; a compile step per model and device family conflicts with "any GGUF can be imported" |
| ONNX Runtime GenAI | Solid on Windows with DirectML; model coverage and quantisation variety lag GGUF |

**The interface is a web application** served by the local server, so the same build is the
desktop interface, the tablet interface and the phone interface. The desktop shell is a
small native window around it.

| Platform | Shell | Engine | Status |
|---|---|---|---|
| Linux | `waystone serve` in a browser; native window through Tauri 2 | llama-server child processes | Server and CLI **built** and measured here; native window **planned** |
| Windows | same | same | Compiles in CI; **not run on a Windows machine by this project** |
| macOS | same | same, Metal build of the engine | Compiles in CI; **not run on a Mac by this project** |
| Android | Tauri 2 mobile shell or native Compose shell around the same interface | llama.cpp linked in-process (Android forbids executing downloaded programs) | **Planned.** Not built, not tested on a device |
| iOS, iPadOS | Tauri 2 mobile shell | llama.cpp linked in-process, Metal | **Planned** |
| Any current browser; iPhone through Add to Home Screen | The same interface as an installable web app, with a service worker for offline use and updates (`WEB.md`) | llama.cpp compiled to WebAssembly (wllama), inside the page | **Built**; tested in Chromium at phone size, **not on a phone** |

The mobile ports are real work, not packaging. The platform research for this project
found the constraints that shape them: Android applications that target current API levels
cannot execute files from their data folder, so the engine must be a library; a per-app
memory limiter and the low-memory killer mean the context size has to follow what the
system grants at run time; downloads have to run as user-initiated transfer jobs; iOS
allows no child processes at all. The core was written with this in mind (the engine trait,
no reliance on child processes outside the engine module, a memory budget passed in from
outside) but none of it has been exercised on a phone.

**Code Studio.** A workspace is a folder the user authorised. Inside it the assistant can
list, read and search freely. Edits and commands are requests that the user sees as a diff
or a command line and allows or refuses. Commands run in a sandbox with no network access,
write access to the workspace only, and credential folders hidden. Commands that delete,
overwrite, reconfigure or reach the network always ask and can never be pre-approved. The
agent reports "verified" only when a build or test command succeeded after its last edit.

**Research.** Documents are split into passages and indexed for keyword search (SQLite
FTS5) and, when the optional embedding model is installed, for semantic search; the two are
merged. Answers cite numbered passages and Assay checks that every citation points at a
passage that was actually supplied. Waystone has no browsing: there is no code path that
fetches web pages, so it cannot claim to have looked something up.

**Voice and images** are not built. The design keeps them optional: the catalog has a
`role` per model (chat, embed), and speech and vision models would be further roles with
their own downloads, so a phone user is never made to fetch them.

## 6. Performance model

Two measured regularities drive the engineering.

**The bandwidth law.** On a processor, generating one token reads every active weight once,
so speed is set by memory bandwidth, not by arithmetic. On this machine (4 virtual cores,
nothing else running) the three measured models fit

```
milliseconds per token = 2.1 + 58.9 * (GiB of weights read per token)
```

that is, an effective 17 GiB/s, about 0.53 of what a short memory-copy probe reads at
start-up (`docs/MEASUREMENTS.md`, sections 2.3 and 2.4).

That is why quantisation matters twice (smaller download and faster generation), why a
mixture-of-experts model is attractive on CPU, and why Waystone can predict the speed of a
model it has never run from one short memory probe at start-up. The prediction is replaced
by real measurements as soon as the model has answered a few times.

**The memory model.** A loaded model needs its weights, a state that grows with the context
window, and a fixed overhead. Waystone computes this before loading and shortens the context
window rather than failing when memory is tight. The weights stay memory-mapped from the
model file instead of being copied into private memory: the total held is the same, loading
is faster, and the system can reclaim the pages under pressure. Because the system then
reports those pages as cache rather than as used, the pool subtracts the mapped weights of
the models it keeps from the memory reported as available. `docs/MEASUREMENTS.md`
(section 2.2) has the measurements.

Other measures that are in place: prompt caching in the engine, so a conversation only pays
for its new tokens; stable prompt prefixes so the cache hits; reasoning tokens off by
default and capped when on; one generation slot per engine; idle unload; and a context
budget that drops old turns into a summary instead of truncating blindly.

Techniques that were considered and **not** adopted, with the reason:

| Technique | Decision |
|---|---|
| Speculative decoding with a draft model | Not used. Published gains are for graphics processors with dense models; on a bandwidth-bound CPU the draft model competes for the same memory bus. Unverified here, so not claimed either way |
| Running several models at once and voting | Not used on small devices: it multiplies the bandwidth cost. Sequential escalation gets most of the benefit at a fraction of the expected cost |
| Ternary weights everywhere | Offered as an option, not the default: half the download and similar generation speed, but reading the prompt was about three times slower with the current CPU kernels |
| Training a model from scratch | Out of reach, and not where a small project adds value (section 2) |

## 7. Hardware and storage

Sizes are exact download sizes. Memory is what the engine needs for the model with its
default context window; speeds marked *measured* were taken on this project's machine
(4 virtual Xeon cores, no graphics card), everything else is an estimate and says so.

| Device | Memory | Suggested set | Download | Notes |
|---|---|---|---|---|
| Phone, entry | 4 GB | Pebble Lite | 0.53 GB | Context reduced to 2k to 4k tokens |
| Phone, mid-range | 6 to 8 GB | Pebble (or Pebble Ternary) | 1.28 GB (0.55 GB) | The default phone setup |
| Phone flagship, tablet | 12 to 16 GB | Pebble + Cobble | 4.0 GB | Cobble for code and documents |
| Laptop | 8 GB | Pebble + Cobble | 4.0 GB | |
| Laptop | 16 GB | Cobble + Boulder | 8.4 GB | |
| Desktop, 8 to 12 GB graphics card | 16 to 32 GB | Cobble + Boulder on the card | 8.4 GB | |
| Desktop, 24 GB graphics card | 32 GB | Boulder + Summit | 22.2 GB | |
| Workstation | 64 GB | Boulder + Summit MoE | 27.8 GB | Mixture of experts suits CPU inference |

The application itself is a 19 MB program plus the engine (20.5 MB for the static CPU
build used here), so the smallest useful installation, Waystone with Pebble Lite, is under
0.6 GB, and the default phone setup is 1.3 GB. Both are within the brief's "a few
gigabytes, preferably substantially smaller". These are desktop figures; the phone build
does not exist yet (`docs/ROADMAP.md`).

Measured generation speed on the development machine, with nothing else running: Pebble
Lite 30.1 tokens per second, Pebble 14.5, Cobble 6.8 (`docs/MEASUREMENTS.md`, section 2.1,
which also explains why earlier drafts gave lower figures). Third-party measurements of the same engine on flagship phones
report roughly 35 to 55 tokens per second for 1.5B to 2B models. That is a reference, not
a measurement of this project: Waystone has not been run on a phone.

The model catalog, the per-model memory needs and the tier logic are in `docs/MODELS.md`.

## 8. Privacy and security

- **There is no remote inference path.** The only outbound connections Waystone can make
  are model downloads from one allow-listed host, and each is recorded in an egress log the
  user can read. Offline mode blocks those too. This is enforced in one module (`net`), and
  inference engines are started with networking features off and bound to the loopback
  interface.
- **No account, no telemetry.** There is no code that reports usage anywhere.
- **Downloads are verified.** Every catalog file is pinned to a repository revision and a
  SHA-256; a file whose hash differs is refused and deleted.
- **The local server is not an open port.** It listens on 127.0.0.1 only, requires a
  per-session token, checks the Host and Origin headers, refuses cross-site requests and
  sends a strict content security policy.
- **Memory is the user's.** Memories are created only on request, listed in full, editable
  and erasable; one switch turns their use off.
- **Model-written code runs in a sandbox** with no network and no access outside its
  working folder, with time and output limits. Where no file-confining sandbox exists
  (Windows today), model-written code is not run for checking and every agent command asks.
- **Storage** is a SQLite file and model files in a per-user folder with owner-only
  permissions. Encryption at rest is **planned**, not built.

`docs/SECURITY.md` has the threat model and the known gaps.

## 9. Roadmap

Each phase ends with something measured.

| Phase | Content | State |
|---|---|---|
| 1. Research and design | Model and runtime survey, licences, this document | Done |
| 2. Working prototype | Engine pool, catalog, verified downloads, chat with streaming and history, documents, offline operation, local server, command line | Built |
| 3. Intelligence and coding | Wayfinder, Assay, calculator and code strategies, retrieval with citations, calibration, Code Studio agent with approvals | Built |
| 4. Performance engineering | Bandwidth law, memory model, quantisation comparison, speed tracking; graphics-card and phone measurements | Partly: CPU measured, GPU and phone **not measured** |
| 5. Cross-platform release | Desktop packages for Linux, Windows and macOS with a signed update manifest; Android and iOS shells with the in-process engine | Planned; CI builds the desktop program |
| 6. Continuous improvement | See below | Planned |

Planned work on intelligence, in the order it is expected to pay off:

1. **A learned classifier.** Replace the rule-based classifier with a small text classifier
   trained on the route cards the device has accumulated (kind, difficulty, and whether the
   first model's answer passed). This is an afternoon of training on a laptop, not a
   foundation model, and it is where on-device data is uniquely available.
2. **Tool-use and format adapters.** Low-rank adapters for the Pebble and Cobble models,
   trained on verified transcripts (calculator use, repair after a traceback, strict JSON),
   so that the small models need fewer repairs. Data comes from larger local models whose
   answers passed Assay's checks, which gives a quality filter that needs no human labels.
   Needs one consumer graphics card for a few days.
3. **Verifier models.** A small cross-encoder that scores whether an answer is supported by
   the supplied passages, to raise the catch rate for document answers above what citation
   checks give.
4. **Per-kind specialists.** When a specialist of the same size beats the generalist for one
   kind in calibration, Wayfinder already routes to it; the catalog needs the entries.
5. **Quantisation-aware variants.** Evaluate ternary and 3-bit variants as kernels improve,
   by the same calibration, and switch tier defaults when the measurements say so.

Each of these produces weights that would be a genuine Waystone contribution, and each will
be described as trained only when it has been.

## 10. First milestone: what works today

Everything in this list has been run, not only compiled:

- Install, verify, import and remove models; hardware and engine report (`waystone doctor`).
- Chat with streaming, history, regenerate, edit, stop, search, export and import.
- Routing across installed models with the route card, in three modes, with battery,
  memory and context taken into account.
- Calculator, code-check, structured and grounded strategies with repair and escalation.
- Calibration of installed models on the device.
- Documents: text, Markdown, HTML, PDF and source code (office formats and images are
  refused with a message that says so); keyword retrieval, with semantic retrieval when
  the embedding model is installed; cited answers.
- User-controlled memory: list, edit, delete, switch off.
- Code Studio: authorise a folder, browse, edit with diffs, run commands in the sandbox,
  git status, and an agent that fixed planted bugs in a multi-file project and ran its tests.
- An OpenAI-compatible endpoint on the loopback interface, so local tools get the same
  routing.
- Offline operation and the privacy ledger.

What is not done is listed where it belongs in this document, and collected in
`docs/ROADMAP.md`.
