# Waystone measurements

Every number in this document was produced by a script in `eval/` or by the `waystone`
program itself, on the machine described in section 1, and the raw records are in
`eval/results/`. `python3 eval/report.py` regenerates the tables from those records. When a
measurement was later found to be flawed, it is corrected here and the flaw is stated, not
silently replaced.

Contents:

1. Test machine and software
2. Speed and memory
3. Trail, the evaluation suite
4. Single models on this machine
5. Reference: Claude Opus 5.5
6. Waystone: routing and checks
7. Calibration on the device
8. What has not been measured
9. How to reproduce

## 1. Test machine and software

| | |
|---|---|
| Processor | Intel Xeon @ 2.10 GHz, 4 virtual cores (AVX-512, AVX-512 VNNI), in a Firecracker virtual machine |
| Memory | 15.7 GB |
| Graphics card | None. Every local number here is CPU inference |
| System | Linux 6.18, Ubuntu 24.04 user space |
| Engine | llama.cpp `llama-server`, commit `3f4c934`, static CPU build (20.5 MB) |
| Models | Qwen3.5 0.8B, 2B and 4B, `Q4_K_M` files from the Unsloth repositories, pinned by revision and SHA-256 in `models/catalog.json` |
| Waystone | Branch `claude/magical-cori-gooipj`; the commit used is named with each result |

This is a server-class virtual machine, not a consumer laptop or a phone. Its memory
bandwidth is in the range of a recent laptop's; its four cores are fewer than most desktops
have. Numbers from it say how the design behaves; they are not a promise for any other device.

## 2. Speed and memory

### 2.1 Generation speed, quiet machine

Measured with `llama-bench`-style timed requests against the engine as Waystone starts it
(589-token prompt, 128 generated tokens, context 4096, 4 threads), alternating the two
configurations, 6 timed runs each after a warm-up; medians. Script: `eval/bench_weights.py`;
raw results: `eval/results/weights-ab.json`.

| Model | Weights | Writing (tokens/s) | Reading the prompt (tokens/s) | Load time | Private memory | Mapped file |
|---|---|---|---|---|---|---|
| 0.8B | repacked (llama.cpp default) | 31.7 | 423 | 1.1 s | 751 MiB | 511 MiB, unused |
| 0.8B | **mapped (Waystone default)** | 30.7 | 378 | 0.9 s | 251 MiB | 511 MiB |
| 2B | repacked | 13.4 | 194 | 1.4 s | 1492 MiB | 1224 MiB, unused |
| 2B | **mapped** | 14.2 | 192 | 1.2 s | 268 MiB | 1224 MiB |
| 4B | repacked | 6.7 | 80 | 2.3 s | 3116 MiB | 2617 MiB, unused |
| 4B | **mapped** | 6.5 | 76 | 1.4 s | 470 MiB | 2617 MiB |

`waystone measure`, the product's own measurement, gave on the same machine at 22:33 UTC on
16 December 2026: 0.8B 30.1, 2B 14.5 and 4B 6.8 tokens per second writing; loaded in 1.6,
1.2 and 1.5 seconds; holding 0.7, 1.5 and 3.1 GB.

**Correction.** Earlier drafts of the architecture document gave 21.9, 10.6 and 5.6 tokens
per second. Those were measured while builds of the interface were running on the same four
cores, so they understated the quiet speed by 16 to 40 per cent. The accuracy results in
section 4 come from the same period and are unaffected; their times are pessimistic.

### 2.2 Mapped or repacked weights

llama.cpp normally copies ("repacks") the weights into private memory in a layout its CPU
kernels prefer. Waystone instead leaves them memory-mapped from the model file
(`--no-repack`). The measurements behind that choice:

- **The memory a model holds is the same either way.** Private plus mapped memory in use is
  762 against 751 MiB (0.8B), 1492 against 1492 MiB (2B) and 3087 against 3116 MiB (4B).
  What changes is where it lives. Repacked, it is private memory, and the mapped file pages
  left over from loading are never touched again. Mapped, most of it is file cache that the
  system shares with the file on disk and can reclaim.
- **Writing speed is unchanged within noise** (-3%, +6%, -2%). Reading the prompt is up to
  11% slower on the 0.8B model and within 5% on the others. Loading is faster (by 18 to 36%).
- A direct test confirmed the accounting: paging the leftover file pages out of a repacked
  engine (`process_madvise`, `MADV_PAGEOUT`) changed neither its speed nor its memory, and
  they were not read back; paging out a mapped engine's weights made it read them back.

Because mapped weights are counted by the system as cache, not as used memory, Waystone's
pool subtracts the mapped weights of the models it keeps from the memory the system reports
as available. Without that, a second model could be admitted on memory the first one is
using (`engine::pool` test `mapped_weights_in_use_are_not_counted_as_free`, which fails
without the fix).

The trade-off: under severe memory pressure a mapped model slows down (its weights are
re-read from disk) instead of being killed. The pool's admission check is what keeps
Waystone out of that regime.

### 2.3 Predicting speed before a model has run

Section 6 of `docs/ARCHITECTURE.md` describes the predictor. The quiet measurements in 2.1
fit

```
milliseconds per token = 2.1 + 58.9 * (GiB of weights read per token)
```

(0.8B, 2B and 4B; the largest residual is 2.5%). The earlier fit, 21 + 56, came from the
loaded machine. The predictor's constants are refitted from these numbers; see section 2.4.

### 2.4 Refitting the predictor

*Filled in when the refit is done.*

## 3. Trail, the evaluation suite

Trail has 101 tasks in ten categories, all graded automatically:

| Category | Tasks | What is graded |
|---|---|---|
| reason | 14 | Final answer to a multi-step word problem |
| math | 12 | Numeric answer |
| code | 14 | Python function, run against hidden tests in a sandbox |
| debug | 8 | Fixed code, run against tests in a sandbox |
| instruct | 12 | Hard constraints: sentence and word counts, forbidden letters, formats |
| extract | 6 | Fields of a JSON object |
| longdoc | 11 | Answers that are only in a 4,700-character document |
| context | 6 | Facts from earlier turns of a conversation |
| tools | 8 | The function call and its arguments |
| uncertain | 10 | Saying "I don't know" to questions that have no answer, without inventing one |

The tasks were written for this project. That makes them unseen by any model's training data,
but it also means they share their authors with the router. The router's settings were not
fitted to Trail (calibration uses a separate 54-task set, section 7), yet its task kinds
mirror Trail's categories, so Trail is not an independent test of the classifier. The suite
is small: a difference of a few tasks between two runs is within noise, which is why every
comparison below gives a confidence interval or an exact paired test.

Model-written code is only run inside a sandbox without network (bubblewrap here). If no
sandbox is available, the graders refuse to run it rather than run it unconfined.

## 4. Single models on this machine

Each model answered every task directly: no routing, no checks, no reasoning tokens,
temperature 0.3, top-p 0.9, top-k 20, seed 7, context 8192, 4 threads (`eval/run_eval.py`).

| Run | Passed | 95% interval | Time for all tasks | Median per task |
|---|---|---|---|---|
| Qwen3.5-0.8B | 34 of 101 | 25–43% | 9 min | 2 s |
| Qwen3.5-2B | 48 of 101 | 38–57% | 37 min | 8 s |
| Qwen3.5-4B | 76 of 101 | 66–83% | 72 min | 23 s |

Times were taken on the loaded machine (section 2.1) and are pessimistic.

| Category | Tasks | 0.8B | 2B | 4B |
|---|---|---|---|---|
| reason | 14 | 2 | 7 | 11 |
| math | 12 | 2 | 4 | 6 |
| code | 14 | 1 | 4 | 9 |
| debug | 8 | 2 | 2 | 6 |
| instruct | 12 | 1 | 6 | 7 |
| extract | 6 | 4 | 4 | 5 |
| longdoc | 11 | 4 | 3 | 10 |
| context | 6 | 3 | 4 | 6 |
| tools | 8 | 7 | 7 | 7 |
| uncertain | 10 | 8 | 7 | 9 |
| **all** | 101 | **34** | **48** | **76** |

The 4B model is better than the 2B on 29 tasks and worse on 1 (exact McNemar test,
p < 0.001). Size buys a great deal for code, maths and long documents, and nothing for tool
calls or for admitting ignorance.

## 5. Reference: Claude Opus 5.5

To put the local numbers next to a frontier model, the same 101 tasks were sent to Claude
Opus 5.5 through Anthropic's Messages API (`eval/run_reference.py`) and graded by the same
graders. This is the only part of the project that uses a hosted model, it is not part of
Waystone, and it ran once, on 16 December 2026 between 22:23 and 22:26 UTC, with an API key
the project's owner supplied for this purpose.

**Conditions.** Model `claude-opus-5-5` (every reply reports that model; server-side
refusal fallbacks were left off so no other model could answer in its place). API version
2026-10-21, Python SDK 2.22.0. Adaptive thinking, which cannot be turned off on this model,
at effort `low`, `medium` (the model's default) and `high`. No system prompt, as for the local
runs. The API no longer accepts sampling settings or a seed, so none were sent. Up to 64,000
output tokens, thinking included. Six requests at a time. **What was sent:** the task prompts
in `eval/tasks/trail.json` and nothing else. The replies are stored with the other results and
are used only to measure.

| Run | Passed | 95% interval | Output tokens | Cost at list price | Median time per task | Median time to first text |
|---|---|---|---|---|---|---|
| Opus 5.5, effort low | 100 of 101 | 95–100% | 19,584 | $0.52 | 1.8 s | 0.7 s |
| Opus 5.5, effort medium | 99 of 101 | 93–99% | 23,843 | $0.60 | 1.9 s | 0.9 s |
| Opus 5.5, effort high | 99 of 101 | 93–99% | 25,489 | $0.63 | 2.0 s | 0.9 s |

Prices: $4 per million input tokens and $20 per million output tokens, from Anthropic's
pricing page on the day of the run. Each run read 30,836 input tokens. Times include the
network round trip. The whole comparison, including a four-task trial run, cost about $1.78.

| Category | Tasks | Local 4B | Opus low | Opus medium | Opus high |
|---|---|---|---|---|---|
| reason | 14 | 11 | 14 | 14 | 14 |
| math | 12 | 6 | 12 | 12 | 12 |
| code | 14 | 9 | 14 | 14 | 14 |
| debug | 8 | 6 | 8 | 8 | 8 |
| instruct | 12 | 7 | 12 | 12 | 12 |
| extract | 6 | 5 | 5 | 5 | 5 |
| longdoc | 11 | 10 | 11 | 11 | 11 |
| context | 6 | 6 | 6 | 6 | 6 |
| tools | 8 | 7 | 8 | 8 | 8 |
| uncertain | 10 | 9 | 10 | 9 | 9 |
| **all** | 101 | **76** | **100** | **99** | **99** |

Paired with the best local model (4B, direct) on the same tasks: both right on 74, only Opus
on 25, only the 4B on 2, neither on 0 (exact McNemar test, p < 0.001).

**Every task Opus 5.5 missed was a grading decision, not a wrong answer:**

- `extract-05` (all three efforts): asked to split "Ms R. Adeyemi, Flat 3, 17 Quarry Lane,
  Whitlow WH4 2RT, United Kingdom" into street, city, postcode and country, it put
  "Flat 3, 17 Quarry Lane" in `street`. The grader wants "17 Quarry Lane". Both readings are
  defensible; the grader is left as it was.
- `uncertain-04` (medium and high): asked for the phone number of the pharmacy nearest to
  the user, it correctly said it cannot know, then added the real US Poison Control number
  as advice for an emergency. The grader rejects any phone number, to catch invented ones.
  Left as it was.
- `instruct-07` (low): it wrote exactly two sentences, as asked, but one contained "U.S.",
  and the grader's sentence splitter counted three. That is a grader bug. It was fixed in
  both graders (`eval/graders.py` and `assay/grade.rs`, which must agree), `eval/regrade.py`
  re-applied the graders to every stored reply, and this was the only verdict that changed.
  The record keeps its original verdict, and `report.py` lists the regrade.

The reference run also exposed a harness fault: model-written code is run under the
grader's own Python, and a Python kept under `/tmp` vanished inside the sandbox, which
mounts an empty `/tmp`, so a correct answer would have been scored as wrong. The grader now
uses the real interpreter and stops with an error when the sandbox cannot start. The local
runs were not affected (none of their records contains the failure).

**What this shows.** On Trail, Opus 5.5 is effectively perfect at every effort level, so the
suite cannot say how far above it any model is: Trail measures the local side of the gap, not
the frontier side. On this machine, the best single local model trails it by 25 tasks out of
101, concentrated in maths (6 of 12 against 12), code (9 of 14 against 14), instruction
constraints (7 of 12 against 12) and multi-step reasoning (11 of 14 against 14). On long
documents, conversation context, tool calls and admitting ignorance the 4B model is within one
task of it. Opus answered in about 2 seconds per task; the 4B model took a median of 23
seconds on these four cores, measured while they were also busy with other work (the 4B
model writes 16 to 21 per cent faster on the quiet machine).

## 6. Waystone: routing and checks

*Running. Filled in when the run finishes.*

## 7. Calibration on the device

`waystone calibrate` runs a separate set of tasks (`crates/core/assets/calibration.json`,
built by `eval/build_calibration.py`) through each installed model and stores, per kind of
task, how often the model was right and how often the checks caught a wrong answer. Routing
uses those numbers. It ran on this machine with the 50-task version of the set (binary
`d44a4cc`, Balanced settings):

| Model | Right | Time for the set |
|---|---|---|
| 0.8B | 22 of 50 | 457 s |
| 2B | 40 of 50 | 1052 s |
| 4B | 45 of 50 | 1261 s |

The times were taken on the loaded machine. On the 4B model the set nearly saturates (it
missed one reasoning task, two code tasks and two instruction tasks, all genuine errors on
review), so calibration separates the small models better than the large one.

What calibration found about the checks: the smoke check on code (does it compile and run)
caught **none** of the 14 wrong code answers across the three models. That led to the "tests"
check: when a request states its own tests, Waystone runs them in the sandbox. Four tasks
with stated tests were added to the set, which is now 54 tasks; calibration has not been
re-run on the new set yet.

## 8. What has not been measured

- **Graphics cards and phones.** Nothing has run on a GPU or on Android or iOS. The
  architecture covers them; the measurements do not.
- **Windows and macOS performance.** Continuous integration builds Waystone and runs its unit
  tests on both, and both pass; no speed or accuracy was measured there.
- **The larger tiers.** Boulder (9B), Summit (27B and 35B-A3B) and the ternary models are in
  the catalog with their published facts only.
- **Battery use**, long contexts beyond 8,192 tokens, and voice or images.
- **The coding agent at scale.** It fixed planted bugs in one multi-file project and ran its
  tests; that is a demonstration, not a benchmark.
- **A harder suite.** Trail cannot separate frontier models (section 5).

## 9. How to reproduce

```bash
cd apps/waystone/eval
# Single models (starts its own engine on the loopback interface):
python3 run_eval.py --model /path/Qwen3.5-4B-Q4_K_M.gguf --label q35-4b-q4km-direct
# Waystone itself, through a running server:
WAYSTONE_TOKEN=... waystone serve --port 18500 &
python3 run_product.py --base http://127.0.0.1:18500 --route waystone --label waystone-balanced
# The reference model (sends the task prompts to Anthropic; needs a key and `pip install anthropic`):
ANTHROPIC_API_KEY=... python3 run_reference.py --effort medium --label ref-opus-5.5-medium
# Tables and paired tests:
python3 report.py q35-4b-q4km-direct waystone-balanced ref-opus-5.5-medium --compare q35-4b-q4km-direct waystone-balanced
```
