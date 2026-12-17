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

The predictor turns a start-up probe of memory-copy bandwidth into an effective
weight-streaming bandwidth, `effective = probe x PROBE_TO_EFFECTIVE`, and estimates
`tokens/s = 1 / (FIXED + GiB per token / effective)` (`crates/core/src/catalog.rs`).

- **FIXED** is the intercept of the quiet fit: 2.1 ms per token (it was 20 ms, from the
  loaded machine).
- **PROBE_TO_EFFECTIVE**: the slope of the fit, 58.9 ms per GiB, is an effective bandwidth of
  17.0 GiB/s. Ten probes on the quiet machine read 23.0, 30.3, 30.8, 31.4, 31.7, 31.8, 32.0,
  32.3, 32.5 and 33.0 GiB/s; median 31.8. The ratio is 0.53 (it was 0.55).

With the new constants and the median probe, the predictions for models that have not run
yet are 31.6, 13.7 and 6.5 tokens per second for the 0.8B, 2B and 4B models, against 30.1 to
30.7, 14.2 to 14.5 and 6.5 to 6.8 measured: within 5%. The old constants predicted 20.7,
11.3 and 6.0, up to 32% low. The probe itself is the weak point: one reading in ten was 28%
below the median, and an estimate made from such a reading is low by about as much. Once a
model has answered, its measured speed replaces the estimate, and the speeds of the models
that have not run are scaled from the nearest one that has.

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

### 4.1 Larger models for code: gpt-oss-20b and Qwen3.6-35B-A3B

Code and debugging are where the 4B model trails Opus 5.5 most, so larger models that still
fit a 16 GB machine were tried on Trail's 22 coding and debugging tasks. The first was OpenAI's open-weight
gpt-oss-20b (21B parameters, 3.6B of them used per token), the MXFP4 file ggml-org publishes,
pinned in the catalog as Flint. Conditions as above except where the model needs otherwise:
it always reasons, so it ran at its lowest reasoning effort ("low") with 1,500 tokens of room
for the reasoning on top of the 700-token answer cap, and with the sampling OpenAI recommends
for it (temperature 1.0, top-p 1.0, no top-k). Weights memory-mapped, 4 threads, no system
prompt. Run on 17 December 2026, 03:24 to 03:49 UTC, while other work shared the machine.
Raw records: `eval/results/gpt-oss-20b-mxfp4-low.jsonl`.

| Run | Code (14) | Debugging (8) | Both | Median per task | Time for the 22 |
|---|---|---|---|---|---|
| Qwen3.5-2B (Pebble) | 4 | 2 | 6 | 16 s | 7 min |
| Qwen3.5-4B (Cobble) | 9 | 6 | 15 | 28 s | 16 min |
| **gpt-oss-20b (Flint), effort low** | **12** | **8** | **20** | 59 s | 24 min |
| **Qwen3.6-35B-A3B, UD-Q2_K_XL (12.3 GB), no reasoning** | **13** | **8** | **21** | 29 s | 13 min |
| Waystone Balanced (section 6, before Flint was installed) | 4 | 7 | 11 | | |
| Claude Opus 5.5, effort low (section 5) | 14 | 8 | 22 | 1.8 s | under 1 min |

Paired on the same tasks: Flint solved 5 that the 4B missed and missed none that it solved
(exact McNemar test, p = 0.06); Opus solved 2 that Flint missed, and Flint none that Opus
missed (p = 0.5). With 22 tasks neither difference is statistically established. The two
tasks Flint missed (an expression evaluator and a word wrapper) are the two the 4B also
missed; both of Flint's programs gave a wrong result for an example the task itself states.

A second candidate ran the same tasks right after: Qwen3.6-35B-A3B, a 35-billion-parameter
mixture of experts with about 3 billion parameters active per token, in Unsloth's 2-bit
UD-Q2_K_XL file (12.3 GB, the largest of their files under 12.5 GB), answering directly
without reasoning, with the same settings as the Qwen3.5 runs above. It solved 21 of 22, in
half Flint's time: it writes 6.8 tokens per second and reads prompts at 40, because it
spends no tokens reasoning and its active weights are smaller. Its one miss was the
expression evaluator again, cut off at the 700-token cap. Against the 4B it solved 6 more
and none fewer (p = 0.03); against Flint, 1 more (p = 1). It loaded in 20 s from disk and its
resident memory peaked at 11.9 GB. Raw records: `eval/results/q36-35b-a3b-q2kxl-direct.jsonl`.

Notes on the comparison:

- **Answer length.** The 4B's run capped answers at 700 tokens, which cut off three of its
  code answers. Flint's longest reply, reasoning included, was 614 tokens, so the cap did not
  bind it. At effort low it reasoned briefly: a median of 89 characters before answering.
- **Speed and memory.** Flint wrote a median 5.0 tokens per second and read prompts at 22
  tokens per second, about a third of the 4B's prompt speed, which is typical of
  mixture-of-experts models on a CPU. It loaded in 2.2 s from the page cache. The process's
  resident memory peaked at 11.9 GB, most of it pages of the memory-mapped file.
- **What Trail can and cannot show.** Trail's coding tasks are single Python functions whose
  requests state examples. Opus solves all of them (section 5), so they show how much of the
  gap a local model closes on tasks of this size, not how the two compare on harder work.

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

### 5.1 HumanEval+: published coding problems

Trail's 22 coding and debugging tasks no longer separate the frontier model from the larger
local ones (section 4.1: Opus 22, Qwen3.6-35B-A3B 21, gpt-oss-20b 20). A second, larger set
gives the coding comparison more room: HumanEval+ from EvalPlus, the 164 HumanEval problems
with about 80 times as many test inputs per problem, built by `eval/build_humanevalplus.py`
from a pinned revision of the dataset (SHA-256 checked). One problem is left out
(HumanEval/32, whose test no program can pass), so the set has 163. Each problem asks for the
function with EvalPlus's own instruction for chat models, and is graded by running the
dataset's `check` function against the reply's code in the sandbox.

**Caveat: these problems are public and five years old.** Every model measured may have seen
them, or close variants, in training. A score here says how a model does on well-known
function-level problems, not on new work; the agentic benchmark in preparation (Trail
Projects, new multi-file tasks written for Waystone) is the test of new work.

| Run | Passed | 95% interval | Output tokens | Cost at list price | Median time per task |
|---|---|---|---|---|---|
| Claude Opus 5.5, effort low (`eval/results/hep-ref-opus-5.5-low`) | 155 of 163 | 91–97% | 65,580 | $1.45 | 3.2 s |

Run on 17 December 2026 between 04:04 and 04:07 UTC, three requests at a time, every reply
served by `claude-opus-5-5`, with the same conditions as above (adaptive thinking, no system
prompt, refusal fallbacks off). **Its eight misses are edge cases where the problem statement
and the tests disagree or say nothing, not careless errors.** In each case the first failing
input was run again in the sandbox to confirm the cause:

- `HumanEval/22` and `HumanEval/151`: it treated `True` and `False` as integers, which they
  are in Python; the tests expect booleans to be left out.
- `HumanEval/99`: it computed the exact answer for a 19-digit decimal string
  (-578000000007654321); the tests expect the value the reference solution gets by going
  through a float (-578000000007654272).
- `HumanEval/125`: splitting on commas, it dropped an empty string the tests keep.
- `HumanEval/91`, `HumanEval/124`, `HumanEval/132` and `HumanEval/141`: it gave the opposite
  verdict on an input whose answer the docstring does not settle (a sentence count of 1
  against 0, `True` against `False`, "No" against "Yes"), following the docstring's wording
  where the tests follow the reference implementation.

About 95 per cent is therefore close to the ceiling a careful model can reach on this set
without adopting the reference implementation's quirks. The local runs are queued: the 4B
model alone, the two 35B-A3B mixture-of-experts models alone, and Waystone with the 4B model
in Balanced mode, where the examples in each problem's docstring become tests that Assay runs
before an answer is accepted.

## 6. Waystone: routing and checks

The whole product, answering Trail through its own API (`eval/run_product.py`): Balanced
mode, checks on, the three models installed with the calibration of section 7, weights
memory-mapped, binary of commit `77efa23`, nothing else running on the machine. Raw records:
`eval/results/waystone-balanced.jsonl`, each with its route card.

| Run | Passed | 95% interval | Time for all tasks | Median per task |
|---|---|---|---|---|
| Qwen3.5 2B alone | 48 of 101 | 38–57% | 37 min (busy machine) | 8 s |
| Qwen3.5 4B alone | 76 of 101 | 66–83% | 72 min (busy machine) | 23 s |
| **Waystone, Balanced** | **68 of 101** | 58–76% | **34 min (quiet machine)** | 8 s |
| Claude Opus 5.5, medium effort | 99 of 101 | 93–99% | 4 min of requests | 2 s |

The single-model times were taken while the machine was also building software (section
2.1). On a quiet machine the 4B writes 16 to 21% faster and the 2B about 37% faster, so their
quiet totals would be roughly 60 and 27 minutes. That adjustment is an estimate, not a
measurement.

| Category | Tasks | 2B alone | 4B alone | Waystone | Opus 5.5 |
|---|---|---|---|---|---|
| reason | 14 | 7 | 11 | 10 | 14 |
| math | 12 | 4 | 6 | **9** | 12 |
| code | 14 | 4 | 9 | 4 | 14 |
| debug | 8 | 2 | 6 | **7** | 8 |
| instruct | 12 | 6 | 7 | 6 | 12 |
| extract | 6 | 4 | 5 | 5 | 5 |
| longdoc | 11 | 3 | 10 | 7 | 11 |
| context | 6 | 4 | 6 | 4 | 6 |
| tools | 8 | 7 | 7 | **8** | 8 |
| uncertain | 10 | 7 | 9 | 8 | 9 |

**Against the 2B alone**, in about the same time, Waystone solved 23 tasks the 2B missed and
missed 3 it solved (exact McNemar test, p < 0.001). **Against the 4B alone** it solved 8 the
4B missed and missed 16 it solved: 8 fewer in all, a difference within noise on this many
tasks (p = 0.15), in about half the time (34 against roughly 60 minutes on a quiet machine).
It did not reach the 4B's score, which is what Balanced mode is meant to approach at lower
cost. Max mode, which gives the larger model a reasoning budget, was not run: at the 4B's
6.8 tokens per second its budgets would take an estimated 3 to 4 hours for the suite.

Who answered: the 2B 53 tasks (35 right), the 4B 31 (24 right), the 0.8B 17 (9 right). An
answer was handed to a larger model 8 times (6 then right) and repaired by the same model 3
times (2 then right). Wayfinder forecast 74.7 right answers and 37 minutes; the graders
counted 68 and the run took 34 minutes. Its success forecasts were optimistic by 7 tasks.

What worked:

- **Maths: 9 of 12, more than either model alone (6 and 4).** Arithmetic written for the
  calculator and recomputed sums fixed answers the models get wrong in their heads.
- **Debugging 7 of 8 and tool calls 8 of 8**, one more than the 4B alone in each.

What did not, with the cause found in the route cards:

1. **Code: 4 of 14, against 9 for the 4B alone.** Wayfinder gave every coding task to the 2B.
   Calibration had measured the 2B and the 4B as equally good at code (4 of 6 calibration
   tasks each), so the 4B's extra time bought nothing in the planner's arithmetic. The code
   check without tests then passed 10 of the 2B's 10 wrong programs, so nothing was handed
   on. Trail's coding tasks are harder than calibration's, and harder tasks are where the
   two models differ.
2. **The calibration set is too easy to tell the 2B from the 4B.** They scored the same on
   code, maths, extraction, documents and facts there (section 7). With equal measured
   competence the planner always prefers the faster model. This is the main reason
   Balanced fell short of the 4B.
3. **Classification.** Five multi-step word problems were classified as conversation; four
   of them went to the 0.8B with no check, and three of those were wrong. Six questions about
   a long document were classified as requests for a summary; all six went to the 0.8B, which
   got three wrong.
4. **Half the answers had nothing to check.** For 51 of the 101 tasks no check applied beyond
   "the answer is complete"; 34 of them were right.

None of these were fixed before this run, and no setting was tuned on Trail. Fixing them
now (harder calibration tasks, a better classifier) means that a later Trail run has seen
these failures; it will be reported as such. `ROADMAP.md` lists the fixes in order.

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
review), so calibration separates the small models better than the large one. Worse, it
does not separate the 2B from the 4B: they scored the same in five of the nine kinds (code 4
of 6 each; maths, extraction and documents 6 of 6; facts 4 of 4). Section 6 shows what that
costs: with equal measured competence, Balanced mode chose the faster 2B for every coding
task. The set needs harder tasks in each kind, enough that the models' scores differ.

What calibration found about the checks: the smoke check on code (does it compile and run)
caught **none** of the 14 wrong code answers across the three models. That led to the "tests"
check: when a request states its own tests, Waystone runs them in the sandbox. Four coding tasks
were added to the set (two of them state their own tests), which is now 54 tasks; calibration has not been
re-run on the new set yet.

## 8. What has not been measured

- **Graphics cards and phones.** Nothing has run on a GPU or on Android or iOS. The
  architecture covers them; the measurements do not.
- **Windows and macOS performance.** Continuous integration builds Waystone and runs its unit
  tests on both, and both pass; no speed or accuracy was measured there.
- **The larger tiers.** Boulder (9B) has been timed but not evaluated. Flint (gpt-oss-20b) has
  run Trail's coding and debugging tasks only (section 4.1) and has not yet been calibrated or
  run inside Waystone. Summit (27B and 35B-A3B) and the ternary models are in the catalog with
  their published facts only.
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
