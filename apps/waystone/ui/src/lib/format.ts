// Formatting of sizes, durations, rates and dates. Pure functions; locale-aware where it
// helps and fixed where numbers have to line up.

const number0 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const number1 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1 });

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gb = bytes / 1e9;
  if (gb >= 1) return `${gb >= 10 ? number0.format(gb) : number1.format(gb)} GB`;
  const mb = bytes / 1e6;
  if (mb >= 1) return `${number0.format(mb)} MB`;
  const kb = bytes / 1e3;
  if (kb >= 1) return `${number0.format(kb)} kB`;
  return `${number0.format(bytes)} bytes`;
}

/** Memory in the API is in MiB; shown as GB with one decimal, or MB below one. */
/** Memory a model holds while loaded, or all it has resident when the server does not say.
 *  Null when nothing was reported. */
export function heldMb(memory: { rss_mb?: number | null; held_mb?: number | null }): number | null {
  const value = memory.held_mb ?? memory.rss_mb ?? null;
  return value !== null && value > 0 ? value : null;
}

export function formatMb(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '0 MB';
  if (mb >= 1000) {
    const gb = mb / 1024;
    return `${gb >= 10 ? number0.format(gb) : number1.format(gb)} GB`;
  }
  return `${number0.format(mb)} MB`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 950) return `${Math.round(ms / 10) * 10} ms`;
  const seconds = ms / 1000;
  if (seconds < 10) return `${number1.format(seconds)} s`;
  if (seconds < 60) return `${number0.format(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  if (minutes < 60) return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes - hours * 60} min`;
}

export function formatSeconds(seconds: number): string {
  return formatDuration(seconds * 1000);
}

export function formatTps(tps: number): string {
  if (!Number.isFinite(tps) || tps <= 0) return '—';
  return `${tps >= 10 ? number0.format(tps) : number1.format(tps)} tokens/s`;
}

export function formatPercent(p: number): string {
  if (!Number.isFinite(p)) return '—';
  return `${Math.round(Math.min(1, Math.max(0, p)) * 100)}%`;
}

export function formatCount(n: number): string {
  return number0.format(n);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

export function formatParams(b: number): string {
  return `${formatParamCount(b)} parameters`;
}

/** "2 billion", "800 million": the count alone, for places where a label already says what it counts. */
export function formatParamCount(b: number): string {
  if (b >= 1) return `${Number.isInteger(b) ? b : number1.format(b)} billion`;
  return `${Math.round(b * 1000)} million`;
}

/** A mean token log-probability as the probability it stands for. */
export function logprobToPercent(logprob: number): string {
  return formatPercent(Math.exp(logprob));
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const timeOnly = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

export function formatDateTime(ts: number): string {
  return ts ? dateTime.format(new Date(ts)) : '—';
}

export function formatDate(ts: number): string {
  return ts ? dateOnly.format(new Date(ts)) : '—';
}

export function formatTime(ts: number): string {
  return ts ? timeOnly.format(new Date(ts)) : '—';
}

export type RecencyGroup = 'Today' | 'Yesterday' | 'Earlier this week' | 'Earlier this month' | 'Older';

export const RECENCY_ORDER: RecencyGroup[] = ['Today', 'Yesterday', 'Earlier this week', 'Earlier this month', 'Older'];

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function recencyGroup(ts: number, now: number = Date.now()): RecencyGroup {
  const today = startOfDay(new Date(now));
  const day = 86_400_000;
  if (ts >= today) return 'Today';
  if (ts >= today - day) return 'Yesterday';
  if (ts >= today - 6 * day) return 'Earlier this week';
  if (ts >= today - 29 * day) return 'Earlier this month';
  return 'Older';
}

export function groupByRecency<T>(items: T[], time: (item: T) => number, now: number = Date.now()): { label: RecencyGroup; items: T[] }[] {
  const groups = new Map<RecencyGroup, T[]>();
  for (const item of items) {
    const label = recencyGroup(time(item), now);
    const list = groups.get(label);
    if (list) list.push(item);
    else groups.set(label, [item]);
  }
  return RECENCY_ORDER.filter((label) => groups.has(label)).map((label) => ({ label, items: groups.get(label)! }));
}

/** The repository-style base name of a model: "Qwen/Qwen3.5-2B" → "Qwen3.5-2B". */
export function shortBase(base: string): string {
  const slash = base.lastIndexOf('/');
  return slash === -1 ? base : base.slice(slash + 1);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function capitalize(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}
