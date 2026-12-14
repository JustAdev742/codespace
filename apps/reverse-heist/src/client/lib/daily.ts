// This browser's record of the Daily Shift: the best result for each recent
// day and the streak of days played in a row. Kept beside the save, not in it:
// a streak belongs to the device it was earned on, and the cloud save's shape
// stays as it is.

import { daysBefore, utcDate } from "../../sim/daily";

const KEY = "reverse-heist/daily/v1";
const KEEP_DAYS = 14;

export interface DailyResult {
  score: number;
  rating: string;
  won: boolean;
}

export interface DailyRecord {
  /** the last day a Daily Shift was finished */
  last: string | null;
  /** days in a row up to and including `last` */
  streak: number;
  /** the longest streak there has been */
  best: number;
  results: Record<string, DailyResult>;
}

const blank = (): DailyRecord => ({ last: null, streak: 0, best: 0, results: {} });

export function readDaily(): DailyRecord {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return blank();
    const v = JSON.parse(raw) as Partial<DailyRecord>;
    const results: Record<string, DailyResult> = {};
    for (const [date, r] of Object.entries(v.results ?? {})) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && r && Number.isFinite(r.score)) results[date] = { score: Math.max(0, Math.min(100, Math.floor(r.score))), rating: String(r.rating).slice(0, 2), won: !!r.won };
    }
    return {
      last: typeof v.last === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.last) ? v.last : null,
      streak: Number.isFinite(v.streak) ? Math.max(0, Math.floor(v.streak!)) : 0,
      best: Number.isFinite(v.best) ? Math.max(0, Math.floor(v.best!)) : 0,
      results,
    };
  } catch {
    return blank();
  }
}

/** The streak as it stands today: a day missed ends it, though it is only written down at the next finish. */
export function liveStreak(rec: DailyRecord, today: string = utcDate()): number {
  if (!rec.last) return 0;
  return rec.last === today || rec.last === daysBefore(today, 1) ? rec.streak : 0;
}

/**
 * A finished Daily Shift. The day keeps its best score; the streak grows the first time a day is
 * finished, carries on from yesterday, and starts again after a day missed.
 */
export function applyDaily(rec: DailyRecord, date: string, r: DailyResult): DailyRecord {
  const out: DailyRecord = { ...rec, results: { ...rec.results } };
  const had = out.results[date];
  if (!had || r.score > had.score) out.results[date] = r;
  if (rec.last !== date && (!rec.last || date > rec.last)) {
    out.streak = rec.last === daysBefore(date, 1) ? rec.streak + 1 : 1;
    out.last = date;
    out.best = Math.max(rec.best, out.streak);
  }
  // only the recent days are kept
  const cutoff = daysBefore(date, KEEP_DAYS);
  for (const d of Object.keys(out.results)) if (d < cutoff) delete out.results[d];
  return out;
}

/** Today's and yesterday's results as leaderboard entries (the boards that still take scores). */
export function dailyBoardEntries(today: string = utcDate()): { board: string; value: number }[] {
  const rec = readDaily();
  const out: { board: string; value: number }[] = [];
  for (const d of [today, daysBefore(today, 1)]) {
    const r = rec.results[d];
    if (r && r.score > 0) out.push({ board: `daily.${d}`, value: r.score });
  }
  return out;
}

export function recordDaily(date: string, r: DailyResult): DailyRecord {
  const next = applyDaily(readDaily(), date, r);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: the streak lasts as long as the page */
  }
  return next;
}
