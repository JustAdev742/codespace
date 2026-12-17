// Arithmetic audit: re-compute every equation a model wrote. The desktop's
// (crates/core/src/assay/audit.rs), ported so the phone runs the same check.
//
// Small models reason about quantities better than they multiply. When an answer contains
// statements such as `18 / 3 × 4 = 26`, the left side can be evaluated exactly and compared with
// what the model claimed. A mismatch is hard evidence that the answer needs repair; no second
// model is needed to notice it.
//
// The audit is deliberately conservative. Only plain arithmetic over literal numbers is checked;
// anything with words or variables in it is skipped, and when the text before an equation is
// ambiguous ("Step 2. 3 + 4 = 7") every reading is tried before an error is reported.

import { asNumber, evaluate } from './calc';

export interface Mistake {
  /** The expression as the model wrote it. */
  expression: string;
  /** What the model said it equals. */
  claimed: string;
  /** What it actually equals. */
  actual: string;
}

export interface Audit {
  /** Equations that could be evaluated. */
  checked: number;
  mistakes: Mistake[];
}

// Left side: digits, brackets, operators and spaces. Right side: one number.
const EQUATION = /(?<lhs>[\d(][\d\s.,+\-*/^()%]*?)\s*(?<op>=|≈|≃|~=)\s*(?<cur>[$€£]?)\s*(?<rhs>-?\d[\d,]*(?:\.\d+)?)(?<pct>\s?%)?/g;
const TIMES = /(\d|\))\s*[x×·⋅]\s*(\d|\()/g;
const LATEX = /\\(times|cdot|div)\b/g;
const FRAC = /\\[dt]?frac\{([^{}]+)\}\{([^{}]+)\}/g;
// "40 + 25%" usually means "40 plus 25% of 40", which is not what the symbols say.
const COLLOQUIAL_PERCENT = /[+-]\s*\d+(?:\.\d+)?\s?%/;

/** Rewrite the notations models use into plain operators and drop markup. */
function normalise(text: string): string {
  let s = text
    .replaceAll('−', '-')
    .replaceAll('–', '-')
    .replaceAll('÷', '/')
    .replaceAll('\\%', '%')
    .replaceAll('\\$', ' ')
    .replaceAll('\\,', '')
    .replaceAll('\\left', '')
    .replaceAll('\\right', '');
  s = s.replace(FRAC, '($1)/($2)');
  s = s.replace(LATEX, (_, op: string) => (op === 'div' ? '/' : '*'));
  // "3 x 4" and "3 × 4" (twice: matches overlap in "2 x 3 x 4").
  for (let k = 0; k < 2; k++) s = s.replace(TIMES, '$1 * $2');
  s = s.replaceAll('% of ', '% * ');
  const chars = Array.from(s);
  let out = '';
  for (let i = 0; i < chars.length; ) {
    const c = chars[i]!;
    if (c === '*' && chars[i + 1] === '*') {
      // `**` is a power between numbers and bold markup anywhere else.
      const prev = i > 0 ? chars[i - 1]! : ' ';
      const next = chars[i + 2] ?? ' ';
      const isPower = (isDigit(prev) || prev === ')') && (isDigit(next) || next === '(' || next === '-');
      out += isPower ? '^' : ' ';
      i += 2;
      continue;
    }
    out += '$€£_`'.includes(c) ? ' ' : c;
    i++;
  }
  return out.replaceAll('\\(', ' ').replaceAll('\\)', ' ').replaceAll('\\[', ' ').replaceAll('\\]', ' ');
}

function isDigit(c: string): boolean {
  return c >= '0' && c <= '9';
}

function decimals(number: string): number {
  const dot = number.indexOf('.');
  return dot === -1 ? 0 : number.length - dot - 1;
}

function hasOperator(expr: string): boolean {
  // A leading sign is not an operation.
  return /[+\-*/^%]/.test(expr.replace(/^[-+ (]+/, ''));
}

function balanced(expr: string): boolean {
  let depth = 0;
  for (const c of expr) {
    if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

function agrees(actual: number, claimed: number, places: number, approximate: boolean): boolean {
  const diff = Math.abs(actual - claimed);
  const exact = 1e-9 * Math.max(Math.abs(actual), 1);
  if (diff <= exact) return true;
  // A whole-number result leaves nothing to round; anything else may be rounded or truncated to
  // the precision the model wrote.
  const whole = Math.abs(actual - Math.round(actual)) <= exact;
  if (!whole && diff < Math.pow(10, -places)) return true;
  return approximate && diff <= 0.02 * Math.max(Math.abs(actual), Math.abs(claimed));
}

function formatNumber(v: number): string {
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(Math.trunc(v) || 0);
  return v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

/** Re-compute the equations in `text`. */
export function audit(text: string): Audit {
  const out: Audit = { checked: 0, mistakes: [] };
  for (const raw of normalise(text).split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    for (const cap of line.matchAll(EQUATION)) {
      const g = cap.groups!;
      const lhsFull = g.lhs!.trim();
      // "2 + 3 = 4 + 1" and "= 3 600": the right side is more than the one number matched.
      const rest = line.slice(cap.index! + cap[0].length).trimStart();
      const continues = /^[+\-*/^]/.test(rest) || isDigit(rest.charAt(0));
      if (continues || COLLOQUIAL_PERCENT.test(lhsFull)) continue;
      const rhsText = g.rhs!.replaceAll(',', '');
      const claimed = Number(rhsText);
      if (!Number.isFinite(claimed)) continue;
      const percent = g.pct !== undefined;
      const approximate = g.op !== '=';
      const places = decimals(rhsText);

      // Candidate readings: the full left side, then each suffix starting at a later word.
      const tokens = lhsFull.split(/\s+/).filter(Boolean);
      const readings: string[] = [];
      for (let start = 0; start < tokens.length; start++) {
        if (!/^[\d(-]/.test(tokens[start]!)) continue;
        const reading = tokens.slice(start).join(' ');
        if (hasOperator(reading) && balanced(reading)) readings.push(reading);
      }
      const evaluated: Array<[string, number]> = [];
      for (const reading of readings) {
        // A trailing list separator ("1, 2 + 3") makes the reading meaningless.
        if (reading.includes(', ') || reading.includes('. ')) continue;
        try {
          const value = asNumber(evaluate(reading));
          if (Number.isFinite(value)) evaluated.push([reading, value]);
        } catch {
          // not arithmetic
        }
      }
      if (evaluated.length === 0) continue;
      out.checked++;
      const ok = evaluated.some(
        ([, v]) => agrees(v, claimed, places, approximate) || (percent && agrees(v * 100, claimed, places, approximate)) || (percent && agrees(v, claimed / 100, places + 2, approximate)),
      );
      if (!ok) {
        // Report the tightest reading: the shortest expression that still parses.
        const [expression, value] = evaluated.at(-1)!;
        const actual = percent && Math.abs(value) <= 1 ? `${formatNumber(value * 100)}%` : formatNumber(value);
        const mistake: Mistake = { expression, claimed: `${rhsText}${percent ? '%' : ''}`, actual };
        if (!out.mistakes.some((m) => m.expression === mistake.expression && m.claimed === mistake.claimed && m.actual === mistake.actual)) out.mistakes.push(mistake);
      }
    }
  }
  return out;
}

/** One sentence describing the mistakes, for a repair prompt or the route card. */
export function describe(a: Audit): string {
  if (a.mistakes.length === 0) {
    if (a.checked === 0) return 'no arithmetic to check';
    return a.checked === 1 ? '1 calculation re-computed, correct' : `${a.checked} calculations re-computed, all correct`;
  }
  return a.mistakes.map((m) => `${m.expression} is ${m.actual}, not ${m.claimed}`).join('; ');
}

/** The repair request the desktop sends when the audit finds a mistake. */
export function repairFeedback(a: Audit): string {
  return `Some of the arithmetic in your answer is wrong: ${describe(a)}. Redo the working with the corrected values and give the complete corrected answer in the same format.`;
}

/**
 * Whether `text` states the calculator result `result`: the same number (thousands commas and
 * trailing zeros aside), or the result rounded to the decimals the text writes. The desktop's
 * states_number (crates/core/src/turn.rs).
 */
export function statesNumber(text: string, result: string): boolean {
  const canonical = (n: string): string => {
    const s = n.replace(/^-+/, '').replaceAll(',', '');
    return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  };
  const want = canonical(result);
  if (!want) return false;
  const exact = Number(want);
  for (const m of text.matchAll(/(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g)) {
    const got = canonical(m[0]);
    if (got === want) return true;
    // Rounded: "33.33" for 33.3333…, but never a bare integer for a fraction.
    const places = decimals(got);
    const g = Number(got);
    if (places > 0 && Number.isFinite(exact) && Number.isFinite(g)) {
      const scale = Math.pow(10, places);
      if (Math.abs(roundHalfAway(Math.abs(exact) * scale) / scale - g) < 0.5 / scale) return true;
    }
  }
  return false;
}

function roundHalfAway(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x));
}
