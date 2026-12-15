# ADR-001 — Engine and technology stack

Status: accepted (2026-12-15). Revisit only if measured results show a genuine blocker.

## Context

The brief asks for the strongest realistic chance of shipping a AAA-ambition open world with
real multiplayer, and requires that every system is built, run and tested — not claimed. The
development environment was inspected before choosing:

| Fact (measured in the dev container) | Consequence |
|---|---|
| 4 CPU cores, 15 GB RAM, **no GPU** (`/dev/dri` absent, no `nvidia-smi`) | Any engine must render in software for tests/screenshots. |
| Headless Chromium: WebGL2 on SwiftShader (Vulkan 1.3), float render targets, S3TC, anisotropy; **no WebGPU** | A WebGL2 renderer is the only GPU API that can be exercised here end-to-end. |
| npm, PyPI, crates.io, raw GitHub, Poly Haven (CC0), ambientCG, Ubuntu apt reachable | Libraries and CC0 PBR textures/HDRIs are obtainable. |
| GitHub *release binaries* blocked (403) — Godot 4 binaries unavailable; Unreal/Unity need account logins + EULAs and a GPU | Native engines cannot be installed, built or run here. |
| PostgreSQL 16 + Redis 7 installed; Docker CLI present | A real persistent backend can be run and tested locally. |
| Playwright 1.63 + Chromium preinstalled | Real multi-client tests and screenshots are possible. |

## Options evaluated

| Criterion | Unreal Engine 5 | Unity 6 | Godot 4 | Bevy (Rust) | **Three.js + TypeScript** |
|---|---|---|---|---|---|
| Rendering ceiling | Best (Lumen, Nanite, VSM) | High (HDRP) | Good (SDFGI, volumetrics) | Good, young | Medium–high with custom shaders; WebGPU path later |
| Runs/testable in this environment | No (no GPU, no account) | No | No binaries; source build + lavapipe only | Compiles; renders only via lavapipe | **Yes — verified** |
| Large-world streaming | World Partition | Addressables | Manual | Manual | Manual (chunked, data-driven) |
| Vehicle physics | Chaos Vehicles | Wheel colliders | Jolt/VehicleBody | Avian/Rapier | Rapier (WASM) + custom tyre model |
| Multiplayer + dedicated server | Excellent | Netcode/Mirror | High-level MP | lightyear/renet | Node authoritative server sharing simulation code with the client |
| Asset ecosystem | Fab/Megascans (account) | Asset Store (account) | Small | Small | CC0 (Poly Haven, ambientCG) + procedural |
| Licensing/cost | 5% royalty > $1M | Seats | MIT | MIT/Apache | MIT throughout |
| Iteration speed for this team | n/a | n/a | Medium | Slow (compile) | Fast (Vite HMR, tsc) |

## Decision

**TypeScript on the web platform**, packaged for desktop later (Electron) and playable in any
modern browser:

- **Rendering:** Three.js r187, WebGLRenderer (WebGL2), physically based materials, cascaded
  shadows, GTAO-style ambient occlusion (n8ao), post stack (pmndrs/postprocessing: bloom,
  SMAA, tone mapping, colour grading), procedural sky/atmosphere, custom shaders for facades
  (interior mapping), water, terrain splatting. WebGPU (three/webgpu) is a later upgrade path.
- **Physics:** Rapier 3D 0.21 (WASM, deterministic) for collision and rigid bodies; a custom
  raycast-suspension vehicle model with a slip-based tyre model on top.
- **Simulation code shared by client and server** (`src/shared`): world generation from the
  map spec, road graph, rules, protocol, economy rules.
- **Server:** Node 22, WebSocket transport (`ws`, msgpackr binary encoding), server-authoritative
  state; **PostgreSQL 16** for persistence, **Redis 7** for presence/sessions/matchmaking.
- **UI:** Preact + signals over the canvas.
- **Audio:** Web Audio API with procedural synthesis (engines, sirens, ambience, weapons) —
  no licensed sound library is available, and synthesis lets engine sound follow real RPM/load.
- **Tooling:** Vite 8, TypeScript 7 (native compiler), Vitest 5, Playwright 1.63.

## Consequences and honest limits

- The visual ceiling is below UE5 (no Lumen/Nanite/MetaHumans). Fidelity has to come from art
  direction, lighting, atmosphere, materials and procedural detail. Characters will be stylised
  rather than photoreal: there is no scanned-human pipeline available.
- Frame-rate numbers measured in this container come from a **software** rasteriser and are not
  representative of player hardware. CPU-side costs (simulation, streaming, server tick,
  bandwidth) are measured for real; GPU cost is reported as draw calls/triangles and must be
  re-measured on real GPUs (docs/PERFORMANCE.md).
- If the project later moves to a native engine, the map spec, world-generation rules, server,
  protocol, economy and content data carry over; only the client renderer would be rewritten.
