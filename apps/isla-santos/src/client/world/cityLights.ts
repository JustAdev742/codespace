/**
 * City lights: drives the facade material's windows and signs from the game clock.
 *
 * Each frame it reads the hour, the night value and the daylight from the atmosphere and writes
 * the facade material's `night` vector through materials/facadeNight.ts: windows switch on one
 * by one through dusk, stay lit through the evening, thin out after midnight and go dark at
 * dawn; signs glow from dusk; unlit rooms show the daylight that reaches them.
 *
 * The debug command worldNight (debugTools.ts) can hold fixed values instead (`hold`).
 */
import type { System } from '../core/engine';
import { Phase } from '../core/engine';
import type { AtmosphereApi } from '../render/atmosphere';
import { facadeNight, type FacadeNight } from './materials/facadeNight';
import type { FacadeMaterial } from './materials/facadeMaterial';

/** Light on level ground at a clear noon (irradiance, luminance-weighted): the scale of `daylight`. */
const NOON_GROUND_LIGHT = 3.7;

export class CityLights implements System {
  readonly name = 'city-lights';
  // After the atmosphere has worked out this frame's light (it runs in lateUpdate after the camera).
  readonly phase = Phase.World + 20;
  /** Values held by the debug command worldNight instead of the clock's, or null. */
  hold: FacadeNight | null = null;
  readonly state: FacadeNight = { phase: 0, rooms: 0.22, signs: 0, share: 0 };
  readonly #facade: FacadeMaterial;
  readonly #atmosphere: AtmosphereApi;

  constructor(facade: FacadeMaterial, atmosphere: AtmosphereApi) {
    this.#facade = facade;
    this.#atmosphere = atmosphere;
  }

  lateUpdate(): void {
    const a = this.#atmosphere, g = a.groundLight;
    const daylight = (0.2126 * g.x + 0.7152 * g.y + 0.0722 * g.z) / NOON_GROUND_LIGHT;
    const s = this.hold ?? facadeNight(a.clock.hours, a.night(), daylight, this.state);
    this.#facade.night.set(s.phase, s.rooms, s.signs, s.share);
  }
}
