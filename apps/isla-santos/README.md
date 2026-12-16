# Isla Santos

An original open-world crime game set on the island of Isla Santos. TypeScript + Three.js
(WebGL2) client, Rapier physics, Node authoritative game server with PostgreSQL and Redis.

```bash
npm install
npm run dev            # client on http://localhost:5173
npm run typecheck      # client, server and e2e TypeScript projects
npm test               # unit tests (Vitest)
npm run test:e2e       # boots the real game in Chromium (Playwright)
npx tsx tools/render-map.ts      # render the canonical map spec to docs/images
npx tsx tools/screenshot.ts --out shots/a.png   # screenshot the running game
```

URL options: `?mode=freeroam|story|online`, `?quality=low|medium|high|ultra`,
`?vehicle=<id>` (a car beside the spawn, e.g. `solano_vela`).

Docs: [architecture](docs/ARCHITECTURE.md) · [engine decision](docs/ENGINE_DECISION.md) ·
[world spec](docs/WORLD_SPEC.md) · [conventions](docs/CONVENTIONS.md) ·
[assets and licences](docs/ASSETS.md) · [player](docs/PLAYER.md) · [vehicles](docs/VEHICLES.md)
