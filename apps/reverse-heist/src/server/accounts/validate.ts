// Input rules for accounts, saves and leaderboards. Everything that arrives
// from a client goes through here before it touches a store.

import { MISSIONS } from "../../sim/missions";
import { dailyNumber, daysBefore, utcDate } from "../../sim/daily";

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;
/** the largest save the server will keep, as serialised JSON */
export const MAX_SAVE_BYTES = 256 * 1024;

const USERNAME_RE = /^[A-Za-z0-9_-]+$/;

export function checkUsername(v: unknown): { ok: true; name: string; key: string } | { ok: false; error: string } {
  if (typeof v !== "string") return { ok: false, error: "Enter a username." };
  const name = v.trim();
  if (name.length < USERNAME_MIN || name.length > USERNAME_MAX) return { ok: false, error: `Usernames are ${USERNAME_MIN} to ${USERNAME_MAX} characters.` };
  if (!USERNAME_RE.test(name)) return { ok: false, error: "Use letters, digits, underscores and hyphens only." };
  return { ok: true, name, key: usernameKey(name) };
}

/** Names are unique ignoring case. */
export function usernameKey(name: string): string {
  return name.toLowerCase();
}

const WEAK = new Set(["password", "password1", "12345678", "123456789", "1234567890", "qwertyui", "qwertyuiop", "11111111", "00000000", "iloveyou", "letmein1"]);

export function checkPassword(v: unknown, username?: string): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof v !== "string") return { ok: false, error: "Enter a password." };
  if (v.length < PASSWORD_MIN || v.length > PASSWORD_MAX) return { ok: false, error: `Passwords are ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.` };
  if (v.trim().length === 0) return { ok: false, error: "The password cannot be only spaces." };
  const lower = v.toLowerCase();
  if (WEAK.has(lower) || (username && lower === username.toLowerCase())) return { ok: false, error: "Choose a password that is harder to guess." };
  return { ok: true, password: v };
}

// ---------------------------------------------------------------- saves

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_DEPTH = 14;
const MAX_NODES = 60_000;

/** True if a parsed JSON value is nested too deeply, is too large, or has a key that could pollute a prototype when merged. */
export function hasUnsafeStructure(value: unknown): boolean {
  let nodes = 0;
  const stack: { v: unknown; depth: number }[] = [{ v: value, depth: 0 }];
  while (stack.length) {
    const { v, depth } = stack.pop()!;
    if (v === null || typeof v !== "object") continue;
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) return true;
    if (Array.isArray(v)) {
      for (const item of v) stack.push({ v: item, depth: depth + 1 });
      continue;
    }
    for (const key of Object.keys(v)) {
      if (FORBIDDEN_KEYS.has(key)) return true;
      stack.push({ v: (v as Record<string, unknown>)[key], depth: depth + 1 });
    }
  }
  return false;
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A client save: a JSON object with a numeric `version`, small enough to keep,
 * with no prototype-polluting keys. The server never reads the game data
 * inside it, so what the game puts there can change without a server change.
 */
export function checkSave(v: unknown): { ok: true; json: string } | { ok: false; error: string; status: number } {
  if (!isPlainObject(v)) return { ok: false, error: "The save must be a JSON object.", status: 400 };
  if (typeof v.version !== "number") return { ok: false, error: "The save has no version.", status: 400 };
  if (hasUnsafeStructure(v)) return { ok: false, error: "The save is nested too deeply or has forbidden keys.", status: 400 };
  const json = JSON.stringify(v);
  if (Buffer.byteLength(json) > MAX_SAVE_BYTES) return { ok: false, error: "The save is too large (256 KB at most).", status: 413 };
  return { ok: true, json };
}

// ---------------------------------------------------------------- boards

export const MAX_ENDLESS_NIGHT = 200;
export const MAX_MISSION_SCORE = 100;
/** a career total no player will reach honestly */
export const MAX_XP = 1_000_000;

export interface BoardInfo {
  id: string;
  title: string;
  /** what the value means, for the column header */
  unit: string;
  max: number;
  /** still listed and readable, but takes no more scores */
  closed?: boolean;
}

/** how long a Daily Shift's board can be read after its day */
export const DAILY_BOARD_DAYS = 14;

/**
 * The board of one Daily Shift. It takes scores on its own day and the day after (a player in a
 * time zone behind UTC finishes "yesterday's" night), can be read for a fortnight, and does not
 * exist before the first Daily Shift or further ahead than tomorrow.
 */
export function dailyBoard(date: string, now: number = Date.now()): BoardInfo | undefined {
  const n = dailyNumber(date);
  if (!Number.isFinite(n) || n < 1) return undefined;
  const today = utcDate(now);
  if (date > daysBefore(today, -1) || date < daysBefore(today, DAILY_BOARD_DAYS)) return undefined;
  return { id: `daily.${date}`, title: `Daily Shift #${n}`, unit: "Score", max: MAX_MISSION_SCORE, closed: date < daysBefore(today, 1) };
}

export function boardList(now: number = Date.now()): BoardInfo[] {
  const today = utcDate(now);
  return [
    ...MISSIONS.map((m) => ({ id: `mission.${m.id}`, title: `Night ${m.index + 1}: ${m.title}`, unit: "Score", max: MAX_MISSION_SCORE })),
    { id: "endless", title: "Endless Night", unit: "Nights", max: MAX_ENDLESS_NIGHT },
    { id: "xp", title: "Career XP", unit: "XP", max: MAX_XP },
    ...[today, daysBefore(today, 1)].map((d) => dailyBoard(d, now)).filter((b): b is BoardInfo => !!b),
  ];
}

export function boardById(id: unknown, now: number = Date.now()): BoardInfo | undefined {
  if (typeof id !== "string") return undefined;
  if (id.startsWith("daily.")) return dailyBoard(id.slice(6), now);
  return boardList(now).find((b) => b.id === id);
}

/** A submitted value, clamped into the board's range. Anything that is not a finite number is refused. */
export function clampScore(board: BoardInfo, value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(board.max, Math.floor(value)));
}
