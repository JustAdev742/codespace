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
`?vehicle=<id>` (a car beside the spawn, e.g. `solano_vela`), `?weapons=all` (or a list such as
`viper_9mm,tern_ar`), `?world=range` (the development test range with a car park and a firing
range instead of the island), `?touch=1` (the on-screen touch controls on any device).

## Controls

| | Keyboard and mouse | Gamepad |
|---|---|---|
| Move / look | W A S D / mouse | Left stick / right stick |
| Sprint / walk | Left Shift / Left Alt | A / light stick push |
| Jump / crouch | Space / Left Ctrl or C | X / left stick click |
| Aim / fire | Right mouse / left mouse | LT / RT |
| Reload / punch | R / Q | B |
| Switch weapon / holster | Mouse wheel or 1, 2 / X | LB, RB |
| Get in or out of a car | F | Y |
| Drive | W S A D, Space handbrake | RT, LT, left stick, A handbrake |
| Horn / headlights / siren | H / L / G | Left stick click / D-pad down |
| Map / pause | M / Esc | Back / Start |

On a phone or tablet the game draws its own controls: a stick under the left thumb, drag to look,
and buttons under the right thumb. A phone held upright shows the game turned sideways, to be
played on its long edge. The full list, touch included, is in [controls](docs/CONTROLS.md).

Details: [player](docs/PLAYER.md), [combat](docs/COMBAT.md), [vehicles](docs/VEHICLES.md), [missions and the GPS](docs/MISSIONS.md).

## Documentation

[architecture](docs/ARCHITECTURE.md) · [engine decision](docs/ENGINE_DECISION.md) ·
[world spec](docs/WORLD_SPEC.md) · [world generation](docs/WORLD_GENERATION.md) ·
[conventions](docs/CONVENTIONS.md) · [assets and licences](docs/ASSETS.md) ·
[controls](docs/CONTROLS.md) · [player](docs/PLAYER.md) · [combat](docs/COMBAT.md) · [vehicles](docs/VEHICLES.md) · [missions](docs/MISSIONS.md) ·
[network](docs/NETWORK.md) · [backend](docs/BACKEND.md) ·
[multiplayer setup](docs/MULTIPLAYER_SETUP.md)
