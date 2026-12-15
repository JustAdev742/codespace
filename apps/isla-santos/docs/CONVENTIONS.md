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
- Only CC0/public-domain or self-made assets. Record every external asset in `docs/ASSETS.md`
  (source URL, author, licence). No purchases, no account-gated downloads.
- Prefer procedural generation; downloaded textures go in `public/assets/...` at sizes that
  fit the budgets (1k–2k, compressed where possible).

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
