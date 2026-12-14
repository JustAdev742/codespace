/** Offset of `timeZone` from UTC at `date`, in milliseconds (positive east of UTC). */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - (date.getTime() - date.getMilliseconds());
}

/**
 * Reads a wall-clock time like "2026-12-18 18:00" (or "2026-12-18T18:00") in
 * `timeZone` and returns the matching instant. Returns null if it isn't a valid time.
 */
export function parseLocalDateTime(text: string, timeZone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Reject dates that roll over, like 31 February.
  const check = new Date(guess);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  let utc = guess - zoneOffsetMs(new Date(guess), timeZone);
  const second = guess - zoneOffsetMs(new Date(utc), timeZone);
  if (second !== utc) utc = second; // the guess straddled a DST change
  return new Date(utc);
}

function parts(date: Date, timeZone: string, style: "short" | "long"): Record<string, string> {
  const out: Record<string, string> = {};
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: style,
    day: "numeric",
    month: style,
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
  for (const p of formatter.formatToParts(date)) out[p.type] = p.value;
  return out;
}

/** "Fri 18 Dec 2026, 18:00" in `timeZone`. Built from parts so it reads the same on every Node version. */
export function formatDateTime(date: Date, timeZone: string): string {
  const p = parts(date, timeZone, "short");
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
}

/** "Monday 14 December 2026, 15:04 GMT (Europe/London)", for the model's context. */
export function describeNow(date: Date, timeZone: string): string {
  const p = parts(date, timeZone, "long");
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${p.timeZoneName} (${timeZone})`;
}
