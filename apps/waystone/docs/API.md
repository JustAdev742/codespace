# Waystone local API (v1)

The `waystone` program serves this API on `127.0.0.1` only. The interface, the desktop shell
and local tools all use it. Nothing here is reachable from another machine.

## Access rules

| Rule | Detail |
|---|---|
| Loopback only | The listener binds `127.0.0.1:<port>`. |
| Session token | Every `/api/*` and `/v1/*` request needs `Authorization: Bearer <token>`. The token is created at start-up and handed to the interface in the URL fragment (`http://127.0.0.1:<port>/#token=…`), which browsers never send to a server. A wrapping shell can set it through `WAYSTONE_TOKEN`. |
| Host check | The `Host` header must be `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` (stops DNS rebinding). |
| Origin check | A request with an `Origin` header must come from the interface's own origin; `Sec-Fetch-Site: cross-site` is refused. No CORS headers are sent. |
| Content policy | The interface is served with a CSP that allows only its own files and this server: no remote scripts, fonts, images or requests. |

Errors use one shape, with a matching HTTP status:

```json
{ "error": { "code": "not_found", "message": "That conversation no longer exists." } }
```

Codes: `not_found` 404, `invalid` 400, `denied` 403, `unauthorized` 401, `offline` 409,
`cancelled` 409, `integrity` 422, `memory` 503, `engine` 502, `network` 502, others 500.
Messages are written for people and can be shown as they are.

Streams are server-sent events: each event is one line `data: <json>` followed by a blank
line. Comment lines (starting with `:`) are keep-alives.

## Status, settings, events

### `GET /api/status`

```jsonc
{
  "version": "0.1.0",
  "hardware": {
    "os": "linux", "os_version": "…", "arch": "x86_64", "cpu_brand": "…",
    "physical_cores": 4, "logical_cores": 4, "simd": ["avx2", "avx512f"],
    "ram_total_mb": 16000, "ram_available_mb": 9000,
    "gpus": [{ "name": "Vulkan0", "description": "…", "total_mb": 12282, "free_mb": 11000 }],
    "battery": { "percent": 80, "charging": false },   // null on mains-only devices
    "disk_free_mb": 43000, "mem_bandwidth_gibs": 17.5,
    "class": "laptop"                                   // phone | tablet | laptop | desktop | workstation
  },
  "engine": { "found": true, "path": "…/llama-server", "runtime": "llama.cpp (llama-server)" },
  "sandbox": { "isolation": "bubblewrap", "description": "…", "runs_code": true },
  "offline": false,
  "loaded": [ LoadedInfo ],
  "installed": 2,                 // chat models installed
  "embeddings": false,            // the embedding model is installed
  "recommended_tier": "cobble",   // pebble | cobble | boulder | summit
  "data_dir": "…", "models_dir": "…",
  "busy": ["cnv_…"],              // conversations with an answer in progress
  "settings": Settings
}
```

`LoadedInfo`: `{ model_id, ctx, rss_mb, held_mb, estimate_mb, idle_s, busy, load_ms, embedding }`.
`rss_mb` is the engine's resident memory as the system reports it. `held_mb` is the memory
the model holds: its private memory (context state, scratch space, prompt cache) plus the
pages of the model file it reads for every token. It is the same figure whether the weights
are memory-mapped (the default) or copied into private memory, so it is the one to compare
with `estimate_mb`. `estimate_mb` leaves out the prompt cache, which can grow to 1/16 of the
device's memory (64 MB to 1 GB) per chat model.

### `GET /api/settings`, `PATCH /api/settings`

`PATCH` takes any subset of the fields; unknown fields and invalid values are refused and
change nothing.

```jsonc
{
  "mode": "balanced",            // speed | balanced | max
  "offline": false,              // block every network request, including model downloads
  "memory_enabled": true,        // use saved memories in conversations
  "ctx_tokens": null,            // context window override; null = each model's default
  "model_memory_mb": null,       // cap on memory used by loaded models; null = what the device can spare
  "threads": null,               // engine threads; null = performance cores
  "use_gpu": true,
  "idle_unload_minutes": 10,     // 0 keeps models loaded
  "battery_aware": true,         // prefer smaller models on battery
  "run_checks": true,            // let Assay run model-written code in the sandbox to check it
  "show_reasoning": false,
  "theme": "system",             // system | light | dark
  "onboarded": false
}
```

### `GET /api/events` (stream)

Application-wide events, each with a `type`:

| `type` | Fields | Meaning |
|---|---|---|
| `download` | `progress: { model_id, state, received, total, bytes_per_sec, message }` | `state`: `downloading`, `verifying`, `done`, `failed`, `cancelled` |
| `model` | `event`: `loading` / `loaded` / `unloaded` / `failed`, `model_id`, and `load_ms`, `reason` or `message` | A model changed state |
| `models_changed` | | Re-read `/api/models` |
| `settings_changed` | | Re-read settings |
| `indexed` | `embedded` | Documents finished indexing for semantic search |
| `conversation_changed` | `id` | Renamed or summarised in the background |
| `calibration` | `model_id`, `done`, `total`, `state` (`running`, `done`, `stopped`, `failed`), `message` | Progress of a calibration run. `stopped`: the user stopped it and the results so far were kept |
| `approval` | `request: Approval` | The coding assistant is waiting for a decision |
| `approval_resolved` | `id`, `decision` | A request was answered (`allow`, `deny`, `allow_always`) or `withdrawn` because the task was stopped |

## Models

### `GET /api/models` → `ModelView[]`

Every catalog model and every file the user added.

```jsonc
{
  "id": "qwen3.5-2b-q4km",
  "tier": "pebble",               // pebble | cobble | boulder | summit | tool
  "role": "chat",                 // chat | embed
  "name": "Pebble",               // Waystone's name for the slot
  "base": "Qwen/Qwen3.5-2B",      // the open-weight model actually inside the file
  "publisher": "Alibaba Cloud (Qwen team)",
  "packager": "…", "license": "Apache-2.0",
  "params_b": 2.0, "active_params_b": null, "quant": "Q4_K_M", "architecture": "…",
  "context_max": 262144, "default_ctx": 8192, "kv_bytes_per_token": 12288,
  "capabilities": ["tools", "thinking", "json"],
  "file": { "repo": "…", "revision": "…", "name": "….gguf", "bytes": 1280835840, "sha256": "…" },
  "speed_factor": 1.0, "measured_here": true, "summary": "…",

  "in_catalog": true,
  "installed": true, "verified": true, "path": "…",
  "loaded": LoadedInfo | null,
  "download": { "model_id": "…", "state": "downloading", "received": 1, "total": 2, "bytes_per_sec": 3, "message": null } | null,
  "assessment": {
    "fit": "good",                // good | tight | too_big
    "need_mb": 1570, "device": "cpu", // cpu | gpu
    "est_tps": 10.4, "tps_is_measured": true, "enough_disk": true,
    "reason": "Needs about 1.5 GB of this device's 16 GB of memory."
  },
  "speed": { "model_id": "…", "gen_tps": 10.4, "prompt_tps": 71.0, "load_ms": 2100, "rss_mb": 1520, "held_mb": 1520, "ctx": 8192, "threads": 4, "measured_at": 0, "samples": 5 } | null,
                                  // a measurement replaces earlier samples; everyday answers then add to it
  "recommended": true,            // part of the set suggested for this device
  "source_url": "https://huggingface.co/…",
  "scores": [ { "kind": "math", "label": "calculation", "strategy": "calc", "n": 6, "passed": 4, "mean_ms": 8000 } ]
}
```

Model names are roles (`Pebble`, `Cobble`, `Boulder`, `Summit`); `base`, `publisher` and
`license` always say what the file really contains.

| Request | Effect |
|---|---|
| `POST /api/models/{id}/install` | Start downloading (202). Progress arrives on `/api/events`. Refused with `offline` in offline mode. |
| `POST /api/models/{id}/cancel` | Cancel a download (the partial file is kept for resuming). |
| `POST /api/models/import` `{ "path": "/abs/model.gguf" }` | Use a GGUF file already on the device. Returns the `ModelView`. Files that match the catalog by SHA-256 are marked verified. |
| `DELETE /api/models/{id}` | Uninstall. Files in Waystone's own folder are deleted; imported files are only forgotten. |
| `POST /api/models/{id}/load` | Load ahead of use. Returns `LoadedInfo`. |
| `POST /api/models/{id}/unload` | Free its memory. |
| `POST /api/models/{id}/measure` | Measure speed and memory here. Returns the `speed` object. |
| `POST /api/models/{id}/calibrate` | Run the 54 built-in calibration tasks on this model in the background (202, `{ ok, total }`). Progress: `calibration` events. One model at a time: a second request while one runs is refused with 400. Takes minutes to tens of minutes on a CPU |
| `DELETE /api/models/{id}/calibrate` | Stop the run for this model (`{ ok, stopped }`). What was measured so far is kept |
| `POST /api/plan` `{ "text": "…", "mode"?: "speed" \| "balanced" \| "max", "model"?: "id", "has_tools"?: false }` | What Wayfinder would do with this request, without running a model: `{ classification, plan, checks }`. `classification` is `{ kind, difficulty, signals, wants_json, only_json, language, has_tests }`; `plan` has the `planned`/`considered`/`notes` fields of a `RouteCard` (as `rungs`, `considered`, `notes`, `expected_p`, `expected_seconds`); `checks` is the measured quality of the check that would run, `{ detect, false_alarm, wrong_seen, right_seen }` |
| `GET /api/calibration` | Calibration rows: `{ model_id, kind, strategy, n, passed, mean_ms, measured_at }[]`. Three families of rows, told apart by `strategy`: a strategy name (`direct`, `direct+think`, `calc`, `code_check`, `structured`, `grounded`) counts graded calibration answers (`passed` = right); `usage:<strategy>` counts answers in everyday use (`passed` = passed their checks); `check:wrong` and `check:right` describe the checks themselves: of `n` wrong answers `passed` were caught, and of `n` right answers `passed` were wrongly rejected |

## Projects, conversations, turns

`Project`: `{ id, name, instructions, created_at, updated_at }` (times are Unix milliseconds).

| Request | Effect |
|---|---|
| `GET /api/projects` | List. |
| `POST /api/projects` `{ name, instructions? }` | Create (201). |
| `PATCH /api/projects/{id}` `{ name?, instructions? }` | Update. |
| `DELETE /api/projects/{id}` | Delete the project with its conversations, documents and memories. |

`Conversation`:

```jsonc
{ "id": "cnv_…", "project_id": null, "title": "…",
  "studio": "chat",               // chat | code | research | create
  "mode": null,                   // per-conversation override of the global mode
  "pinned_model": null,           // when set, routing is bypassed
  "workspace_id": null,           // code studio: the folder the assistant may work in
  "summary": "", "summary_upto": 0, "created_at": 0, "updated_at": 0 }
```

`Message`:

```jsonc
{ "id": "msg_…", "conversation_id": "…", "seq": 2, "role": "assistant", // user | assistant
  "content": "…", "reasoning": "", "tool_calls": [], "tool_call_id": null,
  "attachments": ["doc_…"],       // user messages: documents attached with this message
  "route": RouteCard | null,      // assistant messages: how the answer was produced
  "created_at": 0 }
```

| Request | Effect |
|---|---|
| `GET /api/conversations?project=&studio=&limit=` | Newest first. |
| `POST /api/conversations` `{ studio?, project_id?, title?, workspace_id? }` | Create (201). A `workspace_id` is only accepted for the `code` studio. |
| `GET /api/conversations/{id}` | `{ conversation, messages, attachments: Document[], busy }` |
| `PATCH /api/conversations/{id}` `{ title?, mode?, pinned_model?, project_id?, workspace_id? }` | `null` clears `mode`, `pinned_model`, `project_id`, `workspace_id`. |
| `DELETE /api/conversations/{id}` | Delete. |
| `POST /api/conversations/{id}/stop` | Stop the answer in progress; what was written is kept. |
| `GET /api/conversations/{id}/export?format=markdown` | Markdown file. |
| `GET /api/conversations/{id}/export?format=capsule&memory=false` | A Waypoint capsule (JSON) that another Waystone can open. |
| `POST /api/conversations/import` `{ capsule, project_id?, import_memory? }` | Open a capsule as a new conversation (201). |
| `GET /api/search?q=&limit=` | Full-text search over messages: `{ message_id, conversation_id, conversation_title, role, snippet, created_at }[]`. |

### `POST /api/conversations/{id}/turn` (stream)

```jsonc
{ "text": "…",
  "attachments": ["doc_…"],       // uploaded with conversation_id = this conversation
  "mode": "max",                  // optional, this turn only
  "model": "qwen3.5-4b-q4km",     // optional, this turn only: no routing
  "regenerate": false,            // answer the last user message again
  "edit_seq": null,               // replace the user message with this seq and everything after it
  "use_library": null,            // search the project library (default: on in research)
  "agent": false }                // code studio with a workspace: let the assistant work on the
                                  // project with tools. Refused (400) without a workspace.
```

The answer is generated and stored even if the client disconnects. Events, in order:

| `type` | Fields | Meaning |
|---|---|---|
| `user` | `message` | The user's message as stored. |
| `retrieved` | `method`, `passages`, `documents` | Passages were looked up (`whole_document`, `keyword`, `hybrid`), or, in a code conversation with a workspace, files the message names were read (`workspace_files`; `documents` holds their paths). |
| `plan` | `card: RouteCard` | The plan, before any model runs (`stages` is still empty). |
| `loading` | `model_id`, `name` | A model has to be loaded first. |
| `stage` | `index`, `model_id`, `name`, `strategy`, `attempt` | A model starts generating. |
| `reasoning` | `text` | Thinking tokens (a fragment). |
| `text` | `text` | Answer tokens (a fragment). |
| `reset` | `reason` | Discard the text shown so far. Either the draft failed a check and is being corrected or handed to a larger model, or (agent turns) the assistant is about to use a tool and `reason` says what it is doing, e.g. "Reading src/app.py". |
| `check` | `check: { name, passed, detail }` | One verification result. |
| `tool_call` | `name`, `arguments` | The model called a tool (the built-in calculator, or a workspace tool in agent turns). |
| `tool_result` | `name`, `result` | What the tool returned. |
| `approval` | `request: Approval` | Agent turns: waiting for the user's decision. |
| `approval_resolved` | `id`, `decision` | Agent turns: the request was answered (`allow`, `deny`, `allow_always`) or `withdrawn`. |
| `done` | `message: Message \| null`, `conversation` | Finished. `message` is null when the user stopped before anything was written. |
| `error` | `code`, `message` | The turn failed. The user's message is kept and can be answered again. |

### `RouteCard`

Shown with every answer: what kind of request it was, which models were considered and
why, what each stage did, and whether the answer passed its checks.

```jsonc
{
  "kind": "math", "kind_label": "calculation",
  "difficulty": "medium",               // low | medium | high
  "mode": "balanced",
  "signals": ["numbers to work out"],   // why it was classified this way
  "planned": [ { "model_id": "…", "name": "Pebble", "strategy": "calc", "think_budget": 0,
                 "repairs": 1, "max_tokens": 1024, "p": 0.62, "evidence": 6, "seconds": 9.5 } ],
  "considered": [ { "model_id": "…", "name": "Cobble", "p": 0.7, "evidence": 0, "seconds": 40,
                    "fits": true, "chosen": false, "note": null } ],
  "notes": ["Pebble starts: about 62% expected for calculation (6 measured tasks), roughly 10 s."],
  "expected_p": 0.71, "expected_seconds": 14,
  "stages": [ {
      "model_id": "…", "name": "Pebble", "strategy": "calc", "attempt": 0, "think_budget": 0,
      "load_ms": 2100, "ms": 9400, "prompt_tokens": 310, "cached_tokens": 0, "completion_tokens": 96,
      "gen_tps": 10.3, "prompt_tps": 70.1,
      "confidence": { "mean_logprob": -0.21, "min_logprob": -2.4, "tail_logprob": -0.1, "tokens": 96 } | null,
      "checks": [ { "name": "arithmetic", "passed": true, "detail": "2 calculations re-computed, all correct" } ],
      "outcome": "accepted",            // accepted | repair | escalate | best_available | skipped | stopped
      "note": null } ],
  "answered_by": { "model_id": "…", "name": "Pebble", "base_model": "Qwen3.5-2B", "publisher": "…" } | null,
  "verified": true,                     // true: checks ran and passed; false: a check failed and the
                                        // answer is shown anyway; null: nothing checkable
  "escalations": 0, "repairs": 0, "total_ms": 11500,
  "prompt_tokens": 310, "completion_tokens": 96,
  "sources": [ { "n": 1, "document_id": "doc_…", "document": "minutes.txt", "chunk_id": 12, "cited": true } ],
  "retrieval": "whole_document" | null,
  "dropped_turns": 0,                   // earlier turns that no longer fit the model's context
  "stopped": false,
  "local": true,                        // false only in the web app, for an answer from a service the user added
  "agent": null                         // agent turns: { steps: AgentStep[], changed_files: string[],
                                        //   rounds: number, hit_limit: boolean }
}
```

Strategies: `direct`, `calc` (calculator tool), `code_check` (code is run in the sandbox),
`structured` (JSON validated or grammar-constrained), `grounded` (answer from numbered
sources), `agent` (one model works through a task with workspace tools); `+think` is
appended when a reasoning budget is used. Check names: `complete`, `arithmetic`, `runs`,
`syntax`, `json`, `tool_call`, `citations`, `confidence`, `tests`.

An agent turn has one stage. Its `tests` check exists only when the assistant changed files
and afterwards ran a build or test command: it passes when that command succeeded. `verified`
is therefore `true` only when something the assistant ran confirms its final state, `false`
when that run failed or the task ended at its step limit, and `null` otherwise (for example,
files were changed but nothing was run; a note on the card says so).

## Memory

`MemoryItem`: `{ id, project_id, text, source, enabled, created_at, updated_at }`. Memory is
only ever written by these requests; models cannot write to it.

| Request | Effect |
|---|---|
| `GET /api/memory` | Everything saved, all projects. |
| `POST /api/memory` `{ text, project_id? }` | Save (201). Without `project_id` it applies everywhere. |
| `PATCH /api/memory/{id}` `{ text?, enabled? }` | Edit or switch off. |
| `DELETE /api/memory/{id}` | Delete one. |
| `DELETE /api/memory` | Delete all. |

## Documents and retrieval

`Document`: `{ id, project_id, conversation_id, name, kind, bytes, sha256, chars, chunk_count, created_at }`.
Only the extracted text is stored, split into passages; the original file is not kept.

| Request | Effect |
|---|---|
| `GET /api/documents?project=` | Library documents (not chat attachments). |
| `POST /api/documents` | Multipart: `file`, plus `project_id` (library) or `conversation_id` (attachment). Returns `{ document, note }` (201). Text, Markdown, code, HTML and PDFs with a text layer; up to 64 MB. |
| `GET /api/documents/{id}` | `{ document, chunks: [{ id, ord, text }] }` |
| `DELETE /api/documents/{id}` | Delete. |
| `POST /api/retrieve` `{ query, project_id?, documents?, limit? }` | `{ method, passages: [{ n, document_id, document, chunk_id, text, score }] }` |

## Workspaces and the coding assistant

A workspace is a folder the user has authorised. The assistant can never read or write
outside it (symbolic links that lead out are refused too), commands run in the sandbox
without network access, and edits and commands need approval unless the user has allowed
them for that workspace. The file-system root, the home folder itself and Waystone's own
data folder cannot be authorised.

`Workspace`: `{ id, path, name, auto_edit, allowed_commands, created_at }`.

| Request | Effect |
|---|---|
| `GET /api/workspaces` | List. |
| `POST /api/workspaces` `{ path, name? }` | Authorise a folder by its absolute path (201). Authorising the same folder again returns the existing workspace. |
| `PATCH /api/workspaces/{id}` `{ name?, auto_edit?, allowed_commands? }` | `auto_edit`: apply file edits without asking. `allowed_commands`: command prefixes that run without asking, e.g. `["pytest", "cargo test"]`. Entries that could destroy work, or that are not a single plain command, are refused (400). |
| `DELETE /api/workspaces/{id}` | Withdraw the authorisation. Files are not touched. |
| `GET /api/workspaces/{id}/tree?path=&depth=` | `{ entries: [{ path, name, dir, bytes }], truncated }` in depth-first name order, leaving out what `.gitignore` ignores, `.git` and generated folders such as `node_modules`. Default depth 4. |
| `GET /api/workspaces/{id}/file?path=` | `{ path, text, bytes, truncated, language }` (at most 512 KiB of text; binary files are refused). |
| `PUT /api/workspaces/{id}/file` `{ path, text }` | Save a file from the editor (the user's own action): `{ path, created, bytes }`. Nothing is written inside `.git`. |
| `POST /api/workspaces/{id}/run` `{ command, timeout_seconds? }` | Run a command the user typed, in the sandbox: `{ code, stdout, stderr, timed_out, truncated, duration_ms, isolation }`. Output arrives when the command ends (default limit 120 s, at most 600 s). |
| `GET /api/workspaces/{id}/git` | `{ is_repo, branch, files: [{ path, state }], diff, truncated }`. `state`: `modified`, `added`, `deleted`, `renamed`, `untracked`, `conflict`. Read-only; nothing the repository configures is executed. |
| `GET /api/approvals` | Requests waiting for a decision: `Approval[]` (for an interface that was reloaded mid-task). |
| `POST /api/approvals/{id}` `{ decision }` | `allow`, `deny`, or `allow_always` (remember for this workspace). Returns `{ ok, decision }` with the decision that was applied: `allow_always` on a request marked `destructive` comes back as `allow`, because such requests are never remembered. 404 when the request is no longer waiting. |

`Approval`:

```jsonc
{ "id": "apr_…", "conversation_id": "…", "workspace_id": "…",
  "kind": "edit",                 // edit | run
  "title": "Edit src/app.py",     // or "Create …", "Run pytest -q"
  "path": "src/app.py",           // edits
  "diff": "--- a/src/app.py\n+++ b/src/app.py\n@@ …",
  "command": null,                // runs
  "destructive": false,           // could delete or overwrite work, discard history, publish or
                                  // raise privileges; also true for any command on a device
                                  // without a file-confining sandbox. Never pre-approved.
  "reason": "The assistant wants to change this file." }
```

When the assistant asks:

| Action | Runs without asking when | Always asks when |
|---|---|---|
| Read, list, search, `git_diff` | always (inside the workspace) | n/a |
| Edit or create a file | `auto_edit` is on | the change empties a file or removes far more than it adds |
| Run a command | it matches an `allowed_commands` prefix, is a single plain command, and the sandbox confines files | it deletes, moves or overwrites files, rewrites git history, pushes, uses the network, asks for administrator rights, refers to paths outside the workspace, or chains, pipes or redirects |

Every decision, including automatic ones, is written to the audit ledger (`GET /api/privacy`).

`AgentStep`: `{ tool, arguments, result, ok, approval, said? }` where `approval` is `null`
(nothing needed approval), `"auto"`, `"allowed"` or `"denied"`, and `said` is what the
assistant wrote before using the tool. Tools: `list_files`, `read_file`, `search`,
`edit_file`, `write_file`, `run`, `git_diff`. A turn makes at most 8, 16 or 28 model calls
in speed, balanced and max mode.

## Privacy

| Request | Effect |
|---|---|
| `GET /api/privacy` | `{ offline, egress: [{ id, ts, purpose, host, path, allowed, status, bytes_received }], audit: [{ id, ts, kind, summary, decision }], statement: string[] }` — every network request Waystone made, and every permission decision. |
| `POST /api/privacy/erase` `{ "confirm": "erase" }` | Delete all conversations, projects, documents, memories and both ledgers. Models and settings are kept. |

## OpenAI-compatible endpoint

`POST /v1/chat/completions` accepts the Chat Completions request shape (`messages`,
`tools`, `response_format`, `max_tokens`, `seed`, `stream`) so that local tools can use
Waystone as their model. `GET /v1/models` lists the names below.

| `model` | Meaning |
|---|---|
| `waystone` | Routed by Wayfinder with the mode from settings. |
| `waystone-speed`, `waystone-balanced`, `waystone-max` | Routed with that mode. |
| an installed model id | That model only (its checks and repairs still apply). |

The response adds `waystone.route` (the route card) and, when the model reasoned,
`choices[0].message.reasoning_content`. With `stream: true` the answer is sent as one chunk
once it is final, because a draft that fails a check is replaced and the protocol cannot
retract text. Tools passed by the caller are never executed by Waystone; calls are returned.
Images and audio are refused with a clear error.
