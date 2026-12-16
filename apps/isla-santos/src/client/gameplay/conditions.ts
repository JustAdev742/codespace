/**
 * Conditions the living world reacts to: how dark it is, how wet the roads are, what time it is.
 *
 * They come from the atmosphere lane through contracts (EnvironmentToken, GameClockToken). Either
 * may be missing (the provider registers when the lanes are merged, or never in a test page):
 * then it is a dry, clear mid-morning. The tokens are looked up again until they appear, because
 * their provider may register after gameplay does.
 *
 * `override` (debug command `trafficEnv`) forces night and rain so that headlights, wet grip and
 * the night-time population can be seen and tested without the atmosphere system.
 */
import type { Context } from '../core/context';
import { EnvironmentToken, GameClockToken, type EnvironmentApi, type GameClockApi } from '../core/contracts';
import { daylightHours } from '../../shared/content/traffic';

/** The time assumed when nothing provides one. */
export const DEFAULT_HOUR = 10;

export class Conditions {
  /** Forced values (null = take the real one). */
  readonly override: { night: number | null; wetness: number | null; hours: number | null } = { night: null, wetness: null, hours: null };
  #env: EnvironmentApi | null = null;
  #clock: GameClockApi | null = null;

  constructor(private readonly ctx: Context) {}

  #environment(): EnvironmentApi | null {
    return (this.#env ??= this.ctx.tryGet(EnvironmentToken) ?? null);
  }

  /** Hours 0..24. */
  hours(): number {
    if (this.override.hours !== null) return this.override.hours;
    this.#clock ??= this.ctx.tryGet(GameClockToken) ?? null;
    return this.#clock ? this.#clock.timeOfDay() : DEFAULT_HOUR;
  }

  /** 0 full daylight .. 1 full night. */
  night(): number {
    if (this.override.night !== null) return this.override.night;
    const env = this.#environment();
    if (env) return env.night();
    // No atmosphere system: from the clock if there is one (a forced hour counts as one).
    if (this.override.hours !== null || this.#clock) return 1 - daylightHours(this.hours());
    return 0;
  }

  /** 0 dry .. 1 soaked. */
  wetness(): number {
    if (this.override.wetness !== null) return this.override.wetness;
    return this.#environment()?.wetness() ?? 0;
  }

  /** How far things can be seen (m). */
  visibility(): number {
    return this.#environment()?.visibility() ?? 4000;
  }
}

/** Night level above which cars drive with their lights on. */
export const LIGHTS_ON = 0.32;
