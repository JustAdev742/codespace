# Engineering conventions

## Units and axes
- Metres, seconds, kilograms, radians, Newtons. km/h only at the UI boundary.
- World axes: **x = east, z = south (north is −z), y = up.** Heading 0 = facing north (−z),
  increasing clockwise. A 2D ground point is `[x, z]`.
- Time of day: hours as a float `0..24`.

## Code
- TypeScript strict; `verbatimModuleSyntax` (use `import type` for types).
- `src/shared/**` must not import DOM APIs or Three.js rendering classes (math classes from
  `three` such as `Vector3`/`Quaternion` are allowed). It must run in Node.
- World generation is deterministic: seeded `Rng`/`hash3` only, never `Math.random`.
- No per-frame allocations in hot loops (reuse scratch vectors); no `console.log` per frame.
- Systems implement `System`; register them from your team's `register*()` entry point.
- Data-driven content (vehicles, weapons, missions, districts) lives in typed data modules or
  JSON with a schema — not in `if` chains.
- Log with a `[subsystem]` prefix. Errors that should never happen throw; recoverable ones log once.

## User interface
- The whole game lives in the `#stage` element (index.html), which on a phone held upright is
  turned a quarter turn (see [controls](CONTROLS.md)). Two rules keep every screen working there:
  - **Sizes come from the stage, never the window.** Use `cqw`, `cqh`, `cqmin` and
    `@container stage (...)`; do not use `vw`, `vh`, `vmin` or size `@media` queries. Safe-area
    insets are `var(--sa-t)`, `--sa-r`, `--sa-b`, `--sa-l`, not `env(...)`.
  - **Pointer positions go through `localPoint(el, clientX, clientY)` and movements through
    `stageDelta(dx, dy)`** (`core/device.ts`). Do not subtract `getBoundingClientRect()`, and take
    an element's size from `clientWidth` / `clientHeight`.
- A screen needs a way out for a finger: put `<BackButton env={env} />` in its header. Buttons a
  finger must hit are at least 44 px.
- HUD widgets must stay clear of the lower corners on a touch screen (`.ui-layer.touch`): the
  thumbs are there. Top centre is for messages, top right for money and the weapon.
- Text for prompts uses `[[action]]` chips (`ui/text.tsx`), which show a key, a gamepad button or
  the on-screen button's icon as fits the device in use. Never write a key name into a string.

## Performance
- Every visual system reads its budget from `Settings.quality` (QualityProfile) and must work at
  `low` through `ultra`.
- Instancing/merging for anything repeated (buildings, props, vegetation, crowds, traffic).
- Report expensive things through the profiler (`profiler.setCounter`) so they appear in
  `__ISLA__.stats()`.
- Never claim a performance number that was not measured; say where it was measured.

## Tests
- Unit tests: `*.test.ts` next to the code (Vitest). Shared and server code must be covered.
- E2E: `tests/e2e/*.spec.ts` (Playwright) drive the real game through `window.__ISLA__`.
- `npm run typecheck && npm test` must pass before handing work back.
- Screenshots for visual review: `tools/screenshot.ts` (see its header) — look at them.

## Assets and licensing
- Three kinds of asset are allowed: self-made (procedural or hand-written), CC0/public-domain,
  and models generated with Meshy on the project owner's paid plan, which the owner asked for
  and owns (docs/ASSETS.md explains the licence). Nothing else without the owner's approval.
- Record every asset that was not written by hand in `docs/ASSETS.md`: source, author or task
  ids, licence, and how to rebuild it. For Meshy assets also record the prompt and the plan.
- Meshy prompts describe original designs in words: no real people, brands, makes or models,
  no existing game characters, and no logos or lettering.
- No purchases and nothing that costs money beyond the Meshy credits the owner already
  provided; say how many credits a batch used.
- Shipped files go in `public/models/...` and `public/assets/...` at sizes that fit the
  budgets (textures 1k to 2k, WebP or JPEG; meshes meshopt-compressed). Source downloads are
  not committed.

## IP
- Original fiction only: no Rockstar/Take-Two characters, dialogue, missions, logos, music or
  vehicle designs. Brands, vehicles, radio stations and characters are invented here.
- Note: several district names in the supplied map brief match place names from an existing
  game franchise. They are kept because the brief requires them, and they live only in the map
  spec so they can be renamed in one place before any public release (see docs/WORLD_SPEC.md).

## Parallel work protocol (agents)
- Stay inside your ownership paths (docs/ARCHITECTURE.md). Need a change elsewhere? Describe it
  in your final report instead of making it.
- Do not add npm dependencies; request them in your report.
- Commit only on your own branch/worktree; the principal integrates.
