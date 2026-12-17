# Waystone roadmap

This is the working plan: what is done, what is half done, and what comes next, in the order
it is expected to pay off. "Done" means it ran and was tested or measured. Numbers are in
`MEASUREMENTS.md`.

## Where the project stands against the brief

| Area | State | Notes |
|---|---|---|
| Local model, streaming chat, history, search, export | Done | Linux; server and command line |
| Model catalog, verified downloads, import, removal | Done | 11 entries, all Apache-2.0, pinned to revision and SHA-256 |
| Hardware detection, memory fit, speed estimate | Done | CPU measured; graphics cards detected but not measured |
| Routing (Wayfinder) with three modes | Done | Rule-based classifier, expected-utility planner |
| Verification (Assay): calculator, arithmetic audit, code run, JSON, citations | Done | Catch rates are measured per device by calibration |
| On-device calibration | Done | 54 tasks, separate from the evaluation suite; the published results are from the first 50 |
| Documents and retrieval (Quarry) | Done | Text, Markdown, HTML, PDF, source code; keyword search, optional embeddings |
| User-controlled memory | Done | List, edit, delete, switch off |
| Projects | Done | Conversations, documents and memory are scoped to a project |
| Code Studio: workspace, diffs, sandboxed commands, git status, agent | Done on Linux | Agent fixed planted bugs in a multi-file project with real models |
| OpenAI-compatible local endpoint | Done | Same routing, same token |
| Evaluation suite (Trail, 101 tasks) | Done | Model-level and product-level runners |
| Interface | See `MEASUREMENTS.md` for what was verified in a browser | One responsive web build |
| Windows and macOS | Prototype | Built and smoke-tested in CI; not used interactively; no Windows sandbox |
| Native desktop window (Tauri 2) | Planned | The program already has the flag the shell needs to own its lifetime |
| Web app for phones (iPhone via Add to Home Screen) | Prototype | llama.cpp in WebAssembly, offline, updates itself; tested in Chromium only, not on a phone (`WEB.md`) |
| Native Android and iOS apps | Planned | Not built; see "Mobile" below |
| GPU acceleration | Prototype | The engine supports it and Waystone passes the setting through; not measured here (no graphics card) |
| Encryption at rest | Planned | |
| Voice, images, video | Planned | Optional model roles; nothing built |
| Browsing | Not planned for the core | Waystone has no web access and says so |
| Sync between devices | Planned | Today: export and import a conversation capsule by hand |
| Trained Waystone weights | Planned | Nothing was trained for this milestone |
| Comparison with a hosted frontier model | Done once | Claude Opus 5.5 at three effort levels on all 101 Trail tasks, with a key the user supplied (`MEASUREMENTS.md`, section 5) |

## Next: finish what is half done

1. **Desktop packages.** Wrap the server in a Tauri 2 window, bundle the engine, sign an
   update manifest (minisign) that pins the program and the catalog. Build installers in
   CI for Linux (AppImage, deb), Windows (MSI) and macOS (dmg).
2. **Windows sandbox.** Job objects for limits and an AppContainer profile for file and
   network confinement, behind the existing `Sandbox` interface, so code checks and
   pre-approved commands work there too.
3. **GPU measurements.** Run the measurement and calibration suite on a machine with a
   graphics card for each back end (Vulkan, CUDA, Metal); extend the speed model, which is
   fitted for CPU only.
4. **Encryption at rest** with SQLCipher and a key in the system keychain.
5. **Terminal output while a command runs** (today it arrives when the command ends), and
   a diff view for multi-file agent changes with accept and reject per file.

## Mobile

The web app (`WEB.md`) is what runs on phones today: the same interface, with llama.cpp
compiled to WebAssembly in the browser. It is limited to models up to 1.3 GB and to the
completeness check, and it has not been measured on a phone. The first step for it is to
run it on an iPhone 14 Pro: installation, threads (whether Safari honours the isolation
headers the service worker adds), load time, tokens per second and memory, and what
happens when a model does not fit.

The native mobile build is a port, not a repackaging. The plan, in order:

1. **Engine in-process.** Implement the `Engine` trait over llama.cpp as a linked library
   (the `llama-cpp-2` crate). Android does not let an application execute a downloaded
   program, and iOS allows no child processes, so the per-model server process used on
   desktop cannot be used there.
2. **Android shell.** Tauri 2 mobile around the same interface, with the core as a native
   library. Downloads as user-initiated data transfer jobs so they survive the app going
   to the background. 16 KB page alignment for the native libraries.
3. **Memory behaviour.** Take the memory budget from what the system grants at run time,
   shrink the context window when the system signals pressure, and release the model when
   the app is in the background. The pool already takes its budget from outside.
4. **Measure on real phones**: load time, tokens per second, memory, and battery drain per
   thousand tokens, on at least one entry-level and one flagship device. Until then every
   phone number in the documents is a third-party reference and is labelled as such.
5. **Accelerators.** GPU (Vulkan, OpenCL) first; evaluate LiteRT-LM as a second engine for
   phones whose neural processors it supports.
6. **iOS**, same structure with the Metal back end.

Acceptance for mobile is the list in the brief: install, download Pebble, converse
offline, measure load time, speed, memory and storage, and survive low-memory conditions.
None of it has been run yet.

## Intelligence: experiments queued, in order

Each item is an experiment with a decision rule. It is adopted only if it improves the
product-level Trail score or time on the calibration set without hurting the other.

1. **Calibration that separates the models.** The product run lost most of its ground to the
   4B alone because calibration scored the 2B and the 4B the same in five of nine kinds of
   task, so Balanced mode always chose the faster one (`MEASUREMENTS.md`, sections 6 and 7).
   Add harder tasks to every kind, written for calibration and kept apart from Trail, until
   the measured scores differ where the models really differ, and give competence
   estimates from few tasks a prior that a larger model of the same family is at least as
   good. Decision: calibration ranks the models in the same order as a held-out set does.
2. **Stronger code verification.** Without tests, the code check is a smoke test: it
   catches code that does not load, a missing function, a crash on an example call.
   Calibration shows how rarely that catches a wrong answer (see `MEASUREMENTS.md`). When
   a Python request carries its own tests or examples, Waystone now runs them as the check;
   its catch rate is a prior until calibration has measured it on the device (of the four
   coding tasks added to calibration since its published run, two carry their own tests;
   none has been run yet). Candidates for requests
   without tests: agreement between two independent attempts on generated inputs (the
   MBR-exec idea of Shi et al., 2022); tests written by the model in a separate context
   (CodeT). Decision by catch rate and false-alarm rate on a development set of coding
   tasks.
3. **Checks for exact instructions. Built.** Assay's instruction checker reads requirements a
   request states plainly (counts of words, sentences, paragraphs, bullets and numbered items;
   case; forbidden words and letters; no commas; required words; start and end; quotes,
   titles, postscripts, highlights, placeholders; JSON only) and checks the reply; a broken
   one goes back to the model with what was wrong. It refuses to judge what it cannot read
   reliably (text in quotes or code, counts of parts, approximate counts, counts when the
   request dictates an answer-line template). It is written from its own examples, not from
   Trail's graders. Its catch and false-alarm rates are to be measured by calibration
   (`MEASUREMENTS.md`, section 7). Not covered yet: line and character counts, response
   language, named sections.
4. **Classifying reasoning puzzles correctly. Done.** In the first product run several
   multi-step word problems were classified as general conversation and answered by the
   smallest model without a check. The classifier now weighs the facts a question states, the
   conversation's earlier messages, and questions about a supplied passage; the rules were
   written on examples made for the purpose, and Trail was used only to confirm that the
   misread tasks are now read correctly (which means a later Trail run has seen them).
5. **A second opinion from a program.** Built for maths: the model writes a short program
   that computes the answer from the request, the sandbox runs it, and a disagreement sends the
   answer back. Programs that print a value typed in by hand, print nothing, or fail are no
   evidence. Built for logic puzzles, with a program that tries every arrangement; whether
   it stays on is decided on `eval/tasks/dev-reason.json`, 36 generated puzzles whose answers
   are proved unique by exhaustive search.
6. **Reasoning budgets per kind and model**, treated by the planner as alternatives with
   measured cost and benefit, instead of fixed per mode, and majority voting over several
   short answers (self-consistency) where the answer is a number or a choice.
7. **A learned classifier** trained on accumulated route cards, replacing the rules.
8. **Adapters** (LoRA) for the small tiers, trained on transcripts that passed Assay's
   checks: calculator use, repair after a traceback, strict JSON, tool calls. Described in
   `MODELS.md`, section 5. Training on the device itself is not practical yet: the trainer in
   the pinned llama.cpp (`examples/training`) does full-parameter training of FP32 models only
   and is marked work in progress, so adapters need a graphics card and a separate training
   tool, with the result shipped as a GGUF adapter.
9. **A support checker** for document answers: a small cross-encoder that scores whether
   each sentence is backed by a cited passage.
10. **Speculative decoding** on machines with a graphics card, where published gains exist.
    On CPU it is expected not to help (both models compete for memory bandwidth); measure
    before deciding.
11. **Larger tiers.** Run Boulder and the Summit models through measurement, calibration
    and Trail on hardware that fits them.
12. **A harder Trail.** Claude Opus 5.5 solved 99 to 100 of the 101 tasks, so Trail can
    show how far a local configuration is from that ceiling but cannot rank models near it.
    Add multi-file coding tasks with hidden tests, longer chains of reasoning, and documents
    longer than the default context.

## Performance: experiments queued

1. Low-bit variants as their CPU kernels improve (ternary prompt reading is slow today).
2. Context reuse across model switches (carry a summary so the larger model reads less).
3. Idle and background policy tuned by measured energy, once there is a device with a
   battery to measure on.

## Not planned

- Sending requests to a hosted model, even as an opt-in for the hardest tasks. The owner
  decided on 17 December 2026 that Waystone stays local only: every answer comes from a
  model on the user's own device, and the hardest questions get more local computing
  (larger local models, more checks, more attempts) instead. The comparisons with Claude
  Opus 5.5 in `MEASUREMENTS.md` are measurements the project made, not a feature.
- A hosted Waystone service. The product must work with no service at all. A user may
  later point Waystone at a machine they operate themselves; that would be opt-in, shown
  on every answer, and is not built.
- Training a foundation model from scratch.
- Telemetry of any kind.
