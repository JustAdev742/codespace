// The Daily Shift: one night a day, the same for everyone. The date alone
// decides the building, the size of the crew, what they are after and the
// seed, so two people who play the 14th play the same night and can compare.

import { MAP_LIST, type SkirmishSettings } from "./maps";

/** the day of Daily Shift number 1 (UTC) */
export const DAILY_EPOCH = "2026-12-01";

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface Daily {
  /** YYYY-MM-DD, UTC */
  date: string;
  /** 1 on the first day, counting up */
  number: number;
  settings: SkirmishSettings;
  seed: number;
}

/** The UTC date of a moment, as YYYY-MM-DD. */
export function utcDate(ms: number = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Milliseconds at 00:00 UTC on a date, or NaN when it is not one. */
export function dateMs(date: string): number {
  if (!DATE.test(date)) return NaN;
  const ms = Date.parse(`${date}T00:00:00Z`);
  // "2026-02-31" parses in some engines by rolling over: a real date reads back as itself
  return Number.isNaN(ms) || utcDate(ms) !== date ? NaN : ms;
}

/** Which Daily Shift a date is: 1 on the first day; 0 or less before there were any; NaN for a bad date. */
export function dailyNumber(date: string): number {
  return Math.round((dateMs(date) - dateMs(DAILY_EPOCH)) / DAY_MS) + 1;
}

/** The date a number of days before (negative: after) another. */
export function daysBefore(date: string, days: number): string {
  return utcDate(dateMs(date) - days * DAY_MS);
}

/** How long until the next Daily Shift opens. */
export function msToNextDaily(ms: number = Date.now()): number {
  return DAY_MS - (ms % DAY_MS);
}

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The night for a date. The buildings take turns; the rest is drawn from the date. */
export function dailyFor(date: string): Daily {
  const number = dailyNumber(date);
  const h = fnv(`reverse-heist daily ${date}`);
  const map = MAP_LIST[(((number - 1) % MAP_LIST.length) + MAP_LIST.length) % MAP_LIST.length];
  return {
    date,
    number,
    seed: h || 1,
    settings: {
      mapId: map.id,
      // one difficulty for everyone, whatever the player's own setting
      difficulty: "operator",
      crewSize: 3 + ((h >>> 5) % 3),
      objective: (h >>> 11) % 4 === 0 ? "datacore" : "vault",
      duration: 480,
      events: true,
    },
  };
}
