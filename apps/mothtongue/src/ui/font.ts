// An alphabet of single strokes, for sewing. The baseline is 0, small letters are 9 high, capitals 14.
// '-' joins its points with straight lines, '~' curves through them, 'o' curves through them and closes.

const SHAPES: Record<string, string> = {
  a: '~1,7.5 3.5,9 5.7,7.9 6.2,5.6 6.2,1.8 7.3,0|~6.2,5.3 2.9,4.9 .5,3.1 1,.8 3.2,0 6.2,1.9',
  b: '-1,14.5 1,0|~1,2.2 3.7,0 6.4,1.2 7.4,4.5 6.4,7.8 3.8,9 1,6.8',
  c: '~6.6,7.2 4.3,9 1.5,7.7 .4,4.5 1.5,1.2 4.3,0 6.7,1.7',
  d: '-6.8,14.5 6.8,0|~6.8,6.9 4.1,9 1.4,7.7 .4,4.4 1.5,1.2 4,0 6.8,2.2',
  e: '-.6,4.8 6.9,4.8|~6.9,4.8 6.1,7.9 3.9,9 1.4,7.6 .4,4.5 1.5,1.2 4.2,0 6.7,1.6',
  f: '~5.7,13.7 4.1,14.5 2.7,13.3 2.3,10.8 2.3,5 2.3,0|-.2,9 5,9',
  g: '~6.8,6.9 4.1,9 1.4,7.8 .4,4.7 1.5,1.6 4,.4 6.8,2.6|~6.8,9 6.8,4 6.8,-1.4 5.7,-4 3.3,-4.7 .9,-3.5',
  h: '-1,14.5 1,0|~1,6.2 3.3,8.8 5.8,8.3 6.6,5.8 6.6,3 6.6,0',
  i: '-1,9 1,0|-.1,13.5 2.1,12',
  j: '~2.7,9 2.7,3 2.7,-1.8 1.7,-4.3 -.4,-4.6|-1.7,13.5 3.9,12',
  k: '-1,14.5 1,0|-6.2,9 1,3.5|-2.9,5 6.7,0',
  l: '~1,14.5 1,8 1,2 1.8,.2 3.1,.3',
  m: '-1,9 1,0|~1,6.2 3,8.8 5,8.3 5.7,6 5.7,3 5.7,0|~5.7,6.2 7.7,8.8 9.7,8.3 10.4,6 10.4,3 10.4,0',
  n: '-1,9 1,0|~1,6.2 3.3,8.8 5.8,8.3 6.6,5.8 6.6,3 6.6,0',
  o: 'o3.95,9 1.35,7.7 .4,4.5 1.35,1.3 3.95,0 6.55,1.3 7.5,4.5 6.55,7.7',
  p: '-1,9 1,-4.7|~1,2.2 3.7,0 6.4,1.2 7.4,4.5 6.4,7.8 3.8,9 1,6.8',
  q: '-6.8,9 6.8,-4.7|~6.8,6.9 4.1,9 1.4,7.7 .4,4.4 1.5,1.2 4,0 6.8,2.2',
  r: '-1,9 1,0|~1,5.8 2.6,8.3 4.9,8.9',
  s: '~5.7,7.6 3.4,9 1.1,7.7 1.4,5.6 3.4,4.6 5.5,3.5 5.8,1.4 3.3,0 .5,1.4',
  t: '~2.3,13 2.3,8 2.3,2.4 3.2,.2 5.2,.6|-0,9 5,9',
  u: '~1,9 1,6 1,3.2 1.9,.7 4.1,0 6.6,2.4|-6.6,9 6.6,0',
  v: '-.2,9 3.6,0 7,9',
  w: '-.1,9 2.8,0 5.4,8.2 8,0 10.8,9',
  x: '-.5,9 6.5,0|-6.3,9 .4,0',
  y: '-.3,9 3.8,.5|~7.1,9 5.4,4.6 3.8,.5 2.2,-3.2 -.1,-4.6',
  z: '-.6,9 6.2,9 .5,0 6.6,0',
  A: '-.1,0 5.2,14 10.3,0|-2,5 8.5,5',
  B: '-1,14 1,0|~1,14 4.6,14 7.2,12.8 7.4,9.6 5,7.7 1,7.5|~1,7.5 5.2,7.5 8.3,6 8.5,2.2 5.6,.1 1,0',
  C: '~10.1,11.4 6.8,14 3,12.6 .8,7.3 2.6,1.8 6.7,0 10.3,2.5',
  D: '-1,14 1,0|~1,14 5,13.8 8.8,11.4 9.9,7 8.6,2.4 4.8,.2 1,0',
  E: '-8,14 1,14 1,0 8.3,0|-1,7.4 7,7.4',
  F: '-8,14 1,14 1,0|-1,7.2 6.7,7.2',
  G: '~10.1,11.6 6.8,14 3,12.6 .8,7.2 2.4,1.8 6.4,0 10.1,2.2|-6.4,6.4 10.1,6.4 10.1,.2',
  H: '-1,14 1,0|-9.4,14 9.4,0|-1,7.3 9.4,7.3',
  I: '-1.2,14 1.2,0',
  J: '~6,14 6,8 6,3.4 4.9,.6 2.5,0 .2,1.8',
  K: '-1,14 1,0|-8.4,14 1,5.6|-3.6,7.9 9,0',
  L: '-1,14 1,0 7.7,0',
  M: '-.9,0 1.6,14 6.6,3.6 11.5,14 12.3,0',
  N: '-1,0 1,14 9.2,0 9.2,14',
  O: 'o5.9,14 2.1,12.1 .5,7 2.1,1.9 5.9,0 9.7,1.9 11.3,7 9.7,12.1',
  P: '-1,0 1,14|~1,14 5.2,14 8,12.5 8,8.4 5.2,6.7 1,6.5',
  Q: 'o5.9,14 2.1,12.1 .5,7 2.1,1.9 5.9,0 9.7,1.9 11.3,7 9.7,12.1|-7,3.6 11.2,-1.4',
  R: '-1,0 1,14|~1,14 5.2,14 8,12.5 8,8.6 5.2,6.9 1,6.7|-4.6,6.8 9.2,0',
  S: '~8.2,11.8 5.1,14 1.7,12.7 1.5,9.3 5,7.3 8.4,5.2 8.5,1.8 4.9,0 .6,2.4',
  T: '-.1,14 10.1,14|-5,14 5,0',
  U: '~1,14 1,9 1,4.8 2.3,1.1 5.2,0 8.1,1.1 9.4,4.8 9.4,9 9.4,14',
  V: '-.1,14 5,0 10.1,14',
  W: '-0,14 3.6,0 7.1,11.8 10.6,0 14.3,14',
  X: '-.6,14 9.3,0|-9.1,14 .3,0',
  Y: '-0,14 4.9,7 9.7,14|-4.9,7 4.9,0',
  Z: '-.8,14 8.8,14 .5,0 9.3,0',
  '0': 'o4.3,14 1.5,11.8 .6,7 1.5,2.2 4.3,0 7.1,2.2 8,7 7.1,11.8',
  '1': '-.7,11 3.6,14 3.6,0',
  '2': '~.9,11 2.4,13.5 5,14 7.3,12.2 6.9,8.8 3.9,4.4 .5,0|-.5,0 8.1,0',
  '3': '~1,12.7 3.7,14 6.7,12.9 6.7,9.6 3.3,7.7|~3.3,7.7 7.2,6.1 7.5,2.1 4,0 .5,1.8',
  '4': '-5.9,0 5.9,14 .3,4.4 8.2,4.4',
  '5': '-7,14 1.7,14 1.1,7.8|~1.1,7.8 4.2,8.8 7.2,7 7.6,3 4.6,.1 .6,1.5',
  '6': '~6.9,13.4 3.4,11.4 1,6.8 1.2,2.5 4,0 7,1.6 7.5,5.3 5,8.2 1.4,6',
  '7': '-.5,14 7.9,14 3,0',
  '8': 'o4.2,7.7 1.4,10.7 4.2,14 7,10.7|o4.2,7.7 .7,3.8 4.2,0 7.7,3.8',
  '9': '~1.5,.6 5,2.6 7.4,7.2 7.2,11.5 4.4,14 1.4,12.4 .9,8.7 3.4,5.8 7,8',
  '.': '-0,1.4 2.1,-.1',
  ',': '-1.5,.8 .4,-2.2',
  '!': '-1.6,14.3 1.2,4.4|-.1,1.4 2.2,-.1',
  '?': '~.6,11.2 2.6,13.9 5.7,13.4 6.5,10.5 4.2,7.4 3.5,4.4|-2.5,1.4 4.6,-.1',
  '’': '-1.7,14.6 .7,11.2',
  '‘': '-.7,14.6 1.7,11.2',
  "'": '-1.2,14.6 1,11.2',
  '“': '-.6,14.6 1.5,11.4|-3,14.6 3.9,11.4',
  '”': '-1.5,14.6 .6,11.4|-3.9,14.6 3,11.4',
  '-': '-.6,5.2 4.6,5.2',
  '–': '-.5,5.2 7.5,5.2',
  '—': '-.4,5.2 11,5.2',
  '…': '-0,1.4 2.1,-.1|-4.4,1.4 6.5,-.1|-8.8,1.4 10.9,-.1',
  ':': '-0,1.4 2.1,-.1|-0,7.9 2.1,6.4',
  ';': '-1.5,.8 .4,-2.2|-.3,7.9 2.4,6.4',
  '(': '~4.2,15.4 1.5,11 1.3,3.6 4,-2',
  ')': '~.6,15.4 3.3,11 3.5,3.6 .8,-2',
  '/': '-.2,-1.5 6.2,15',
  '&': '~9.4,0 3.2,9 2.7,12.2 4.7,14 6.6,12.2 5.3,9 1.5,5.6 .6,2.5 2.9,0 6.3,1.2 8.8,5.6',
  '+': '-4,9 4,1.6|-.4,5.3 7.6,5.3',
  '△': '-.6,.6 6.4,12 12.2,.6 .6,.6',
  '□': '-.9,.9 .9,11.3 11.3,11.3 11.3,.9 .9,.9',
  '×': '-.6,11.4 10.8,.9|-10.8,11.4 .6,.9',
  '○': 'o6.1,12 2.3,10.3 .8,6.2 2.3,2.1 6.1,.4 9.9,2.1 11.4,6.2 9.9,10.3',
  '←': '-9.9,5.6 .6,5.6|-4.6,9.6 .6,5.6 4.6,1.6',
  '→': '-.6,5.6 9.9,5.6|-5.9,9.6 9.9,5.6 5.9,1.6',
  '↑': '-4.4,0 4.4,11.2|-.4,7.2 4.4,11.2 8.4,7.2',
  '↓': '-4.4,11.2 4.4,0|-.4,4 4.4,0 8.4,4',
  '=': '-.6,7 7.4,7|-.6,3.6 7.4,3.6',
  '[': '-4,15 1,15 1,-1.6 4,-1.6',
  ']': '-.6,15 3.6,15 3.6,-1.6 .6,-1.6',
  '\\': '-6.2,-1.5 .2,15',
  '`': '-.6,14.6 3.2,11.6',
  '<': '-7,9.4 .8,5.2 7,1',
  '#': '-3.2,13 1.6,1|-7.4,13 5.8,1|-.6,9.4 9,9.4|-0,4.8 8.4,4.8',
  '^': '-.8,10 4,14 7.2,10',
};

export type Pt = [number, number];

export interface Glyph {
  /** Lines to sew along, already curved. */
  strokes: Pt[][];
  width: number;
}

function curve(p: Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  const n = p.length;
  const at = (i: number): Pt => (closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]) as Pt;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const steps = Math.max(3, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / 0.8));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const f = (k: 0 | 1): number => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      out.push([f(0), f(1)]);
    }
  }
  out.push([...at(closed ? 0 : n - 1)]);
  return out;
}

/** What goes over the letters that we haven't got: how far across from the middle, and how far above the top. Or under. */
const OVER: Record<string, Pt[][]> = {
  '\u0300': [[[-2, 4.6], [1, 2]]],
  '\u0301': [[[2, 4.6], [-1, 2]]],
  '\u0302': [[[-2.6, 2], [0, 4.6], [2.6, 2]]],
  '\u0303': [[[-3, 2.4], [-1, 3.8], [1, 2.6], [3, 4]]],
  '\u0308': [[[-2.6, 3.4], [-1.7, 1.9]], [[1.7, 3.4], [2.6, 1.9]]],
  '\u030a': [[[0, 1.4], [-1.6, 3], [0, 4.6], [1.6, 3], [0, 1.4]]],
  '\u030c': [[[-2.6, 4.6], [0, 2], [2.6, 4.6]]],
  '\u0327': [[[0, -0.2], [0.8, -2.2], [-1.4, -3.2]]],
};
/** Whether there is a way of sewing it. */
export const sewable = (ch: string): boolean => ch === ' ' || glyph(ch).strokes.length > 0;

const made = new Map<string, Glyph>();

export function glyph(ch: string): Glyph {
  let g = made.get(ch);
  if (g) return g;
  const src = SHAPES[ch];
  const [bare, mark] = src ? [] : [...ch.normalize('NFD')];
  // Somebody else's letter, which is one of ours with something over it.
  if (bare && mark && SHAPES[bare] && OVER[mark]) {
    const [on, over] = [glyph(bare), OVER[mark]];
    const [x, y] = [on.width / 2, /[A-Zbdfhklt]/.test(bare) ? 14 : 9];
    g = { strokes: [...on.strokes, ...over.map((l) => l.map((p): Pt => [x + p[0], (p[1] < 0 ? 0 : y) + p[1]]))], width: on.width };
  } else if (!src) g = { strokes: [], width: ch === ' ' ? 5 : 4 };
  else {
    const strokes = src.split('|').map((s) => {
      const p = s
        .slice(1)
        .split(' ')
        .map((q) => q.split(',').map(Number) as Pt);
      return s[0] === '-' ? p : curve(p, s[0] === 'o');
    });
    g = { strokes, width: Math.max(...strokes.flat().map((q) => q[0])) };
  }
  made.set(ch, g);
  return g;
}

/** Pairs that want pulling together. */
const KERN: Record<string, number> = { 'T*': -1.3, 'V*': -0.9, 'W*': -0.7, 'Y*': -1.2, 'r.': -1, 'r,': -1, 'y.': -0.9, 'w.': -0.9, 'v.': -0.9, 'f.': -0.8, '’s': -0.4, '’t': -0.3, 'L’': -1.6, 'A’': -1.2 };

export const SPACE = 2.45;

export interface Placed {
  ch: string;
  x: number;
  hot: boolean;
  /** Only leant on. */
  fat: boolean;
}

/** Sets a line of writing. *Stars* go round the words that are sewn in the other colour, and ~waves~ round the ones that are only said louder. */
export function setLine(text: string): { glyphs: Placed[]; width: number } {
  const glyphs: Placed[] = [];
  let x = 0;
  let hot = false;
  let fat = false;
  let before = '';
  for (const ch of text) {
    if (ch === '*') {
      hot = !hot;
      continue;
    }
    if (ch === '~') {
      fat = !fat;
      continue;
    }
    const low = /[a-z]/.test(ch) && !/[bdfhklt]/.test(ch);
    x += KERN[before + ch] ?? (low ? KERN[before + '*'] : undefined) ?? 0;
    glyphs.push({ ch, x, hot, fat });
    // A thicker thread wants more room between one letter and the next, or they all run into each other.
    x += glyph(ch).width + (ch === ' ' ? 0 : SPACE + (fat ? 0.95 : 0));
    before = ch;
  }
  return { glyphs, width: Math.max(0, x - SPACE) };
}

/** Breaks writing into lines no wider than this, as evenly as it can. */
export function wrapLines(text: string, max: number): string[] {
  const words = text.split(' ');
  const wide = (s: string): number => setLine(s).width;
  const total = wide(text);
  if (total <= max) return [text];
  const n = Math.ceil(total / max);
  const aim = Math.min(max, (total / n) * 1.08);
  const out: string[] = [];
  let line = '';
  // Whatever was still open at the end of one line is open at the start of the next.
  const open = (s: string): string => ['*', '~'].filter((m) => (s.split(m).length - 1) % 2 === 1).join('');
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && wide(next) > (out.length < n - 1 ? aim : max)) {
      const still = open(line);
      out.push(line + still);
      line = still + w;
    } else line = next;
  }
  out.push(line);
  return out;
}
