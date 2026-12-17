# Waystone brand guide

How to name, describe and show Waystone, and which claims we can make. The rule behind all of
it: **say what we measured, under what conditions, and nothing more.** A claim that cannot be
traced to a result in `eval/results/` or a test in the code base does not go in front of a
user. `eval/check_claims.py` enforces the most common slips in CI.

## 1. What Waystone is

**One line:** Waystone is a private AI that runs on your own devices.

**One paragraph:** Waystone is a free assistant for chat, writing, documents and code that
runs on your own phone, laptop or desktop. It keeps a family of open-weight models on the
device, picks the smallest one that can do each job well, checks its work where a check
is possible (running code, redoing sums), and shows you which model answered and what was
checked. Once a model is installed nothing has to leave the device; there is no account, no
subscription and no hosted service behind it.

## 2. The name and its parts

A waystone marks a path for whoever comes next, and stays where it was put. The mark is a
small cairn of three stones, the top one in clay. The parts carry the same theme. Use these
names in the interface and the docs, always with their plain description the first time on a page:

| Name | What it is |
|---|---|
| Wayfinder | The router: reads each request and picks the model and the strategy |
| Assay | The checks: runs code against its tests, recomputes arithmetic, checks formats and sources |
| Quarry | Search over your own files and documents, on the device |
| Waypoint | A file that carries a conversation to another device |
| Trail | Waystone's own test suite, used for every number we publish |
| Coding Studio | The coding assistant that works in a folder you authorise |

## 3. The model family

Waystone names the slots, not the models. Each slot holds an open-weight model made by
someone else, and every Waystone name must be followed, the first time on a page, by what is
inside: **"Cobble (Qwen3.5-4B by Alibaba Cloud)"**. Model cards in [`docs/models/`](models/)
give the full facts for each.

| Waystone name | Inside | Made by | Licence | Download |
|---|---|---|---|---|
| Pebble Lite | Qwen3.5-0.8B, 4-bit | Alibaba Cloud (Qwen team) | Apache-2.0 | 0.53 GB |
| Pebble | Qwen3.5-2B, 4-bit | Alibaba Cloud (Qwen team) | Apache-2.0 | 1.28 GB |
| Cobble | Qwen3.5-4B, 4-bit | Alibaba Cloud (Qwen team) | Apache-2.0 | 2.74 GB |
| Boulder | Qwen3.5-9B, 4-bit | Alibaba Cloud (Qwen team) | Apache-2.0 | 5.68 GB |
| Boulder MoE | Qwen3.6-35B-A3B, 2-bit | Alibaba Cloud (Qwen team), packaged by Unsloth | Apache-2.0 | 12.29 GB |
| Flint | gpt-oss-20b | OpenAI | Apache-2.0 | 12.11 GB |
| Summit | Qwen3.8-27B, 4-bit | Alibaba Cloud (Qwen team) | Apache-2.0 | 16.56 GB |
| Summit MoE | Qwen3.6-35B-A3B, 4-bit | Alibaba Cloud (Qwen team) | Apache-2.0 | 22.13 GB |
| … Ternary | Ternary re-trainings of the above | PrismML | Apache-2.0 | see the cards |
| Quarry Embeddings | EmbeddingGemma 2 | Google | Apache-2.0 | 0.31 GB |

Rules:

- **Never say Waystone made, trained or fine-tuned a model.** It did not. Say "runs",
  "chooses", "checks". The in-app identity says the same (`crates/core/src/context.rs`,
  tested by the identity probes in `eval/tasks/identity.json`).
- No third-party name inside a Waystone product name: not "Waystone Qwen", not "Claude mode".
- Suffixes mean one thing each: **Lite** (smaller than the slot's usual model), **MoE**
  (mixture of experts: a large model of which a small part works on each word), **Ternary**
  (weights stored in three values).
- Sizes are download sizes in decimal gigabytes; memory needs are in GiB, as on the cards.

## 4. Voice

Plain, specific and calm. Short sentences. A number always travels with its conditions.

| Write | Not |
|---|---|
| "Runs on your device. Nothing leaves it unless you turn that on." | "100% private" <!-- claim-ok: wording we do not use --> |
| "Checks code by running it against its tests" | "Never makes mistakes" |
| "Solved 21 of 22 of our coding tasks on four CPU cores" | "Rivals the best AI" <!-- claim-ok: wording we do not use --> |
| "Free. No account." | "Free forever" (a promise about the future) <!-- claim-ok: wording we do not use --> |
| "Shows which model answered and what was checked" | "Transparent AI" |

## 5. Claims we can make today

Each row names its evidence. A claim whose evidence changes must be updated or removed.

| Claim | Evidence | Conditions to state |
|---|---|---|
| No account, no subscription, no paid API | No API keys or hosted endpoints in the code ([SECURITY.md](SECURITY.md), "No secrets in the code") | none |
| Offline mode blocks every outbound request and records the attempt | `net::tests::offline_mode_blocks_and_records_the_attempt` | none |
| Deleted memories and conversations are wiped from the database files, not just hidden | `store::tests::deleted_content_is_scrubbed_from_the_database_files` | none |
| Every answer shows which model answered, what was checked, and why | the route card on every message ([API.md](API.md), `RouteCard`) | none |
| On Waystone's 22 coding and debugging tasks, Boulder MoE solved 21, Flint 20 and Cobble 15; Claude Opus 5.5 solved 22 | `eval/results/q36-35b-a3b-q2kxl-direct`, `gpt-oss-20b-mxfp4-low`, `q35-4b-q4km-direct` (code and debug rows), `ref-opus-5.5-low` | the local models ran alone, not through Waystone's routing; four CPU cores, no graphics card; Opus through Anthropic's API at low effort |
| On all 101 Trail tasks, Waystone in Balanced mode solved 68 with a median answer time of 8 seconds; Cobble alone solved 76 in a median of 23 seconds; Claude Opus 5.5 solved 99 to 100 | `eval/results/waystone-balanced`, `q35-4b-q4km-direct`, `ref-opus-5.5-*` | 0.8B, 2B and 4B installed; four CPU cores |

Claims that are **pending** (the run is queued or the feature is not finished) are not used
until the result exists: working with no network at all (`eval/acceptance.py`, result file
`eval/results/acceptance-offline.json`), results on HumanEval+ for the local models, and the
agentic coding benchmark (Trail Projects).

## 6. Claims we do not make

- **That Waystone matches, rivals or beats Claude Opus 5.5 or any other frontier model.** <!-- claim-ok: a claim we rule out -->
  The measured gap is large on general tasks (68 to 76 of 101 against 99 to 100) and small
  on short coding tasks with the largest local model (21 of 22 against 22 of 22). We publish
  both, side by side.
- That it runs well on phones: nothing has been measured on a phone yet.
- "Fastest", "smartest", "most private", "unlimited", "best-in-class", or any superlative. <!-- claim-ok: wording we rule out -->
- That it is safe to run untrusted code because of the sandbox: the sandbox limits damage, and
  [SECURITY.md](SECURITY.md) lists its gaps.

## 7. Comparisons with other products

A comparison names the other product's exact version and settings, runs both on the same
tasks with the same graders, states the hardware, publishes every answer, and reports a paired
test where a difference is claimed. Product names of others are used only to say what was
compared (no logos, no suggestion of endorsement). Outputs of Anthropic's and OpenAI's models
are used to measure, never to train or tune Waystone's models: their terms forbid using outputs to
build a competing model. Before any marketing that names Claude or another company's product,
have counsel review it against that company's commercial and trademark terms.

## 8. Visual identity

- **Two themes, both designed:** Limestone (light: warm sand and chalk with basalt ink) and
  Basalt (dark: grey-black stone with limestone ink). Tokens in
  [`ui/src/styles/tokens.css`](../ui/src/styles/tokens.css). Every text and background pair
  meets WCAG 2.1 AA.
- **Accents carry fixed meanings, never decoration:** lichen = a check passed; ochre =
  caution, a check failed; clay = the one primary action on a screen, and links; garnet =
  destructive actions and errors.
- **Type:** Besley for display, Atkinson Hyperlegible Next for the interface, Atkinson
  Hyperlegible Mono for code. All under the SIL Open Font Licence.
- **Mark:** the cairn in [`ui/public/favicon.svg`](../ui/public/favicon.svg): three stones,
  basalt grey, sandstone, and a clay top stone.

## 9. Attribution that must appear

- Wherever a model is offered: its Waystone name, the model inside, its maker and licence,
  and a link to its card.
- In the About screen and the docs: "Waystone is not affiliated with or endorsed by Alibaba
  Cloud, OpenAI, Google, PrismML, Unsloth or Anthropic."
- The licence texts of the models and of the software Waystone ships (llama.cpp and the
  others) travel with every build.

## 10. Checking claims

`python3 eval/check_claims.py` scans what users read as product copy (the README, the install
and web guides, the model cards and the interface text) for comparative and superlative
wording ("beats", "outperforms", "as good as", "rivals", "state of the art", "fastest",
"unlimited", "100% private" and similar). <!-- claim-ok: describes the check --> Each hit must sit next to a reference to an existing
result in `eval/results/`, or carry a `<!-- claim-ok: reason -->` comment saying why the
wording is acceptable (a quotation, a rule like the ones in this file). CI runs it.
