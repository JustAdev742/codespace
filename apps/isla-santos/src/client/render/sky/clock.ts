/**
 * The game clock: time of day and the day counter. Pure arithmetic, no engine and no Three.js,
 * so it is unit-tested and can run on a server.
 *
 * It is advanced with simulated seconds (Engine.simTime deltas), so it stops while the game is
 * paused and follows slow motion. One game day lasts DAY_REAL_SECONDS of play at speed 1.
 *
 * Hours are civil clock hours 0–24. Where the sun stands at an hour is ephemeris.ts' business
 * (solar noon is not at 12:00 on this island's clock).
 */

/** Real seconds of play for 24 game hours at speed 1: 48 minutes. */
export const DAY_REAL_SECONDS = 48 * 60;
/** Game hours per real second at speed 1. */
export const HOURS_PER_SECOND = 24 / DAY_REAL_SECONDS;
/** Start of a new game: a flattering mid-morning. */
export const DEFAULT_START_HOUR = 9.5;

/** What a save game stores. */
export interface ClockState {
  /** Hours 0–24. */
  hours: number;
  /** Day counter, 1 on the first day. */
  day: number;
  /** Clock speed multiplier (1 = 24 game hours in 48 minutes). */
  speed: number;
}

export class GameClock {
  #hours: number;
  #day: number;
  #speed: number;

  constructor(hours = DEFAULT_START_HOUR, day = 1, speed = 1) {
    this.#hours = wrapHours(hours);
    this.#day = sanitizeDay(day);
    this.#speed = sanitizeSpeed(speed);
  }

  /** Hours 0–24 (24 excluded). */
  get hours(): number {
    return this.#hours;
  }

  /** Day counter, 1 on the first day. */
  get day(): number {
    return this.#day;
  }

  /** Speed multiplier; 0 stops the clock. */
  get speed(): number {
    return this.#speed;
  }

  set speed(multiplier: number) {
    this.#speed = sanitizeSpeed(multiplier);
  }

  /** Game hours that pass per second of play. */
  get hoursPerSecond(): number {
    return HOURS_PER_SECOND * this.#speed;
  }

  /** Days since the start of day 1, as one number: what the moon and the stars run on. */
  get absoluteDays(): number {
    return this.#day - 1 + this.#hours / 24;
  }

  /** Advance by `seconds` of play. Returns the game hours that passed. */
  advance(seconds: number): number {
    if (!(seconds > 0) || this.#speed === 0) return 0;
    const dh = seconds * this.hoursPerSecond;
    const total = this.#hours + dh;
    const days = Math.floor(total / 24);
    this.#day += days;
    this.#hours = total - days * 24;
    // Rounding can leave exactly 24.
    if (this.#hours >= 24) {
      this.#hours -= 24;
      this.#day++;
    }
    return dh;
  }

  /**
   * Jump forward to the next time the clock shows `hours` (sleeping, missions): if that hour
   * has already passed today, it is tomorrow's. Time never runs backwards this way.
   */
  skipTo(hours: number): void {
    const h = wrapHours(hours);
    if (h <= this.#hours) this.#day++;
    this.#hours = h;
  }

  /** Set the clock outright (debug tools, loading a save). The day stays unless given. */
  set(hours: number, day?: number): void {
    this.#hours = wrapHours(hours);
    if (day !== undefined) this.#day = sanitizeDay(day);
  }

  getState(): ClockState {
    return { hours: this.#hours, day: this.#day, speed: this.#speed };
  }

  /** Restore a saved state; missing or broken fields keep their current value. */
  setState(state: Partial<ClockState> | null | undefined): void {
    if (!state) return;
    if (typeof state.hours === 'number' && Number.isFinite(state.hours)) this.#hours = wrapHours(state.hours);
    if (typeof state.day === 'number' && Number.isFinite(state.day)) this.#day = sanitizeDay(state.day);
    if (typeof state.speed === 'number' && Number.isFinite(state.speed)) this.#speed = sanitizeSpeed(state.speed);
  }
}

/** Any number of hours folded into [0, 24). */
export function wrapHours(hours: number): number {
  if (!Number.isFinite(hours)) return DEFAULT_START_HOUR;
  const h = hours % 24;
  return h < 0 ? h + 24 : h;
}

function sanitizeDay(day: number): number {
  return Number.isFinite(day) ? Math.max(1, Math.floor(day)) : 1;
}

function sanitizeSpeed(speed: number): number {
  return Number.isFinite(speed) ? Math.min(100_000, Math.max(0, speed)) : 1;
}

/** "07:05" for a float hour. */
export function formatHours(hours: number): string {
  const h = wrapHours(hours);
  const total = Math.floor(h * 60 + 1e-6);
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
}
