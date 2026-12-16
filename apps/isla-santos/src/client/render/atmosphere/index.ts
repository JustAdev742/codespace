/**
 * Atmosphere: sky, time of day, light, fog, reflections and exposure (see system.ts and
 * docs/RENDERING.md). Entry point for whoever boots a scene:
 *
 *   registerAtmosphere(boot, { groundHeight, cityGlow })
 *
 * It needs the renderer, scene and camera tokens and nothing from the island, so the test range
 * can call it too (after removing its own lights, fog and environment map).
 */
import type { BootOptions } from '../../boot';
import { AtmosphereSystem, type AtmosphereOptions } from './system';

export { AtmosphereSystem, AtmosphereToken, type AtmosphereApi, type AtmosphereOptions, type AtmosphereState, type CloudState } from './system';

/** Create the atmosphere system, publish its services and add it to the engine. Call once, before engine.init. */
export function registerAtmosphere(boot: BootOptions, options: AtmosphereOptions = {}): AtmosphereSystem {
  const system = new AtmosphereSystem(boot, options);
  system.provide(boot.engine.ctx);
  boot.engine.add(system);
  return system;
}
