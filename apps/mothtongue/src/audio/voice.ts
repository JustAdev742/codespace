// Everybody talks, in a language nobody has written down. It keeps the vowels and the beat of what the tape says
// and changes the consonants, always the same way, so that a goat is the same word every time you hear it.

import { Filter, RATE, between, dice, finish, type Rand } from './dsp.ts';

export interface Voice {
  /** How high they talk. */
  pitch: number;
  /** Short throats are above 1, long ones below. */
  throat: number;
  /** Gravel, from 0 to 1. */
  rough: number;
  breath: number;
  /** An old voice shakes. */
  shake: number;
  nose: number;
  /** How quickly they get through it. */
  pace: number;
  /** How much the tune of it goes up and down. */
  tune: number;
}

const v = (pitch: number, throat: number, rough: number, breath: number, shake: number, nose: number, pace: number, tune: number): Voice => ({ pitch, throat, rough, breath, shake, nose, pace, tune });

/** Low, tired, and not used to being listened to. */
export const HER: Voice = v(168, 1.07, 0.35, 0.55, 0.05, 0.05, 0.86, 0.7);

/** In the order of the people in the field, and then the Herald. */
export const VOICES: readonly Voice[] = [
  /* Corporal Maud */ v(196, 1.1, 0.28, 0.1, 0, 0.1, 1.06, 0.9),
  /* Perkin */ v(178, 1.13, 0.05, 0.2, 0.12, 0.25, 1.14, 1.5),
  /* Old Dunstan */ v(112, 0.99, 0.7, 0.3, 0.8, 0.15, 0.86, 1.1),
  /* Tobit */ v(136, 1.03, 0.12, 0.35, 0.2, 0.35, 0.95, 1.25),
  /* Ansel */ v(148, 1.02, 0.08, 0.12, 0, 0.45, 1.04, 1.4),
  /* Nan Thrupp */ v(212, 1.12, 0.6, 0.25, 0.7, 0.4, 0.95, 1.2),
  /* Hob */ v(126, 1, 0.3, 0.1, 0, 0.3, 1.1, 1),
  /* Nob */ v(129, 1.01, 0.3, 0.1, 0, 0.3, 1.12, 1),
  /* Big Bram */ v(84, 0.87, 0.25, 0.25, 0, 0.05, 0.84, 0.8),
  /* Jessop */ v(118, 0.97, 0.4, 0.1, 0, 0.55, 1.05, 0.95),
  /* Wilf */ v(158, 1.05, 0.15, 0.45, 0.35, 0.6, 0.96, 0.9),
  /* Sorrel */ v(222, 1.15, 0.1, 0.12, 0, 0.05, 1.12, 1.15),
  /* The Herald */ v(146, 1.04, 0.04, 0.05, 0, 0.8, 0.9, 1.3),
];

/** Everybody who lives between the field and the inn, in the order they are written down in `souls.ts`. */
export const SOULS: readonly Voice[] = [
  /* Gaffer Mump */ v(116, 0.97, 0.55, 0.4, 0.6, 0.2, 0.8, 1.25),
  /* Mistress Comfit */ v(234, 1.13, 0.04, 0.32, 0.12, 0.08, 1, 1.42),
  /* Tib */ v(318, 1.3, 0.06, 0.14, 0, 0.12, 1.18, 1.5),
  /* Odo */ v(286, 1.27, 0.12, 0.28, 0, 0.55, 1.02, 1.15),
  /* Sculley */ v(102, 0.92, 0.5, 0.15, 0.05, 0.1, 0.94, 0.9),
  /* Marrow */ v(90, 0.88, 0.34, 0.1, 0, 0.18, 1.02, 1.3),
  /* Widow Crake */ v(184, 1.06, 0.55, 0.14, 0.38, 0.8, 0.88, 0.8),
  /* Master Tunnock */ v(122, 0.95, 0.14, 0.3, 0, 0.3, 1.04, 1.44),
  /* Goody Lovage */ v(206, 1.08, 0.22, 0.34, 0.18, 0.1, 0.93, 1.25),
  /* Wick */ v(348, 1.34, 0.02, 0.36, 0, 0.05, 0.92, 1.4),
  /* Mother Bannock */ v(172, 1.01, 0.38, 0.1, 0, 0.14, 1.1, 1.44),
  /* Joan Clout */ v(216, 1.1, 0.12, 0.12, 0, 0.42, 1.13, 1.05),
  /* Dorcas Peg */ v(194, 1.05, 0.45, 0.2, 0.08, 0.45, 1.16, 1.3),
  /* Reeve Ponder */ v(134, 1.02, 0.1, 0.12, 0.06, 0.75, 0.84, 1),
  /* Old Sallow */ v(152, 1.04, 0.8, 0.42, 1, 0.3, 0.76, 1.3),
];
const FIRST = 100;
/** Everybody on the hill, in the order they are written down in `souls.ts`, and the woman with the ferry. */
export const HOMEFOLK: readonly Voice[] = [
  /* Marl */ v(150, 1.02, 0.48, 0.28, 0.1, 0.12, 0.9, 0.95),
  /* Batch */ v(98, 0.9, 0.3, 0.2, 0, 0.12, 0.98, 1.42),
  /* Teasel */ v(330, 1.32, 0.03, 0.16, 0, 0.1, 1.18, 1.5),
  /* Fitch */ v(300, 1.28, 0.1, 0.26, 0, 0.5, 1.08, 1.3),
  /* Thole */ v(90, 0.89, 0.6, 0.22, 0.12, 0.2, 0.74, 0.8),
  /* Pomfrey */ v(200, 1.07, 0.16, 0.32, 0.05, 0.14, 1.02, 1.38),
  /* Swithin */ v(141, 1.03, 0.1, 0.32, 0.16, 0.62, 1, 1.12),
  /* Orrice */ v(178, 1.05, 0.72, 0.32, 0.8, 0.36, 0.84, 1.2),
  /* Wherry */ v(188, 1.03, 0.45, 0.12, 0, 0.32, 0.96, 0.86),
];
const FIRST_HOME = 120;
/** And whoever doesn't live anywhere. */
const STRAYS: readonly Voice[] = [
  /* Pell */ v(296, 1.25, 0.14, 0.24, 0, 0.18, 1.3, 1.62),
];
const FIRST_STRAY = 129;
/** Up the hill, and down the other side of it, in the order they are written down in `souls.ts`. */
const HILLFOLK: readonly Voice[] = [
  /* Ounce */ v(166, 1.0, 0.5, 0.14, 0.12, 0.3, 0.92, 0.95),
  /* Grutch */ v(74, 0.8, 0.62, 0.16, 0, 0.42, 0.88, 1.05),
  /* Nettle */ v(292, 1.25, 0.18, 0.14, 0, 0.12, 1.16, 1.2),
  /* Tup */ v(110, 0.94, 0.42, 0.3, 0, 0.24, 0.9, 1.15),
  /* Rushen */ v(208, 1.09, 0.1, 0.42, 0.16, 0.12, 0.92, 1.15),
  /* Colley */ v(120, 0.98, 0.46, 0.34, 0.24, 0.16, 0.84, 1.0),
  /* Old Bede */ v(156, 1.05, 0.62, 0.52, 0.9, 0.24, 0.72, 1.05),
  /* Hask */ v(96, 0.9, 0.3, 0.36, 0.1, 0.08, 0.8, 0.75),
  /* Ivy */ v(182, 1.05, 0.26, 0.26, 0.1, 0.16, 0.9, 1.0),
  /* Old Yarrow */ v(104, 0.95, 0.66, 0.36, 0.5, 0.22, 0.78, 1.1),
  /* Fell */ v(80, 0.84, 0.3, 0.12, 0, 0.12, 1.0, 1.4),
  /* Dagget */ v(150, 1.0, 0.18, 0.14, 0, 0.85, 0.92, 0.7),
  /* Mab */ v(238, 1.13, 0.06, 0.34, 0, 0.1, 1.04, 1.5),
  /* Quill */ v(140, 1.04, 0.08, 0.16, 0, 0.22, 1.12, 1.6),
  /* Tethera */ v(160, 0.98, 0.36, 0.1, 0, 0.2, 1.0, 0.8),
  /* Flint */ v(176, 1.03, 0.06, 0.1, 0, 0.05, 0.94, 0.45),
  /* Hale */ v(108, 0.95, 0.08, 0.1, 0, 0.05, 0.92, 0.45),
  /* Jessamy Lark, who has been told they have a lovely speaking voice */ v(186, 1.04, 0.04, 0.12, 0.22, 0.14, 0.94, 1.95),
  /* Docket */ v(128, 0.99, 0.1, 0.1, 0, 0.62, 0.84, 0.4),
  /* Mistress Tack */ v(148, 0.99, 0.52, 0.16, 0.04, 0.12, 0.86, 0.9),
  /* Enid */ v(202, 1.05, 0.44, 0.34, 0.55, 0.1, 0.74, 0.85),
];
const FIRST_HILL = 140;
/** Whoever has come to keep her company. */
export const FRIEND: Voice = { ...HER, pitch: HER.pitch * 0.72, throat: HER.throat * 0.94, rough: 0.2 };
/** Whoever is nearest the other side of the inn door. */
const DOORMAN: Voice = v(108, 0.94, 0.42, 0.2, 0, 0.25, 1.02, 1.2);

export const voiceOf = (who: number): Voice => (who === -1 ? HER : who < 0 ? FRIEND : who >= FIRST_HILL ? (HILLFOLK[who - FIRST_HILL] ?? DOORMAN) : who >= FIRST_STRAY ? (STRAYS[who - FIRST_STRAY] ?? DOORMAN) : who >= FIRST_HOME ? (HOMEFOLK[who - FIRST_HOME] ?? DOORMAN) : who >= FIRST ? (SOULS[who - FIRST] ?? DOORMAN) : (VOICES[who % VOICES.length] as Voice));

export type Manner = 'shout' | 'talk' | 'mutter' | 'hero' | 'scream' | 'sing';

// ---------------------------------------------------------------- from letters to sounds

const VOWELS: Record<string, readonly [number, number, number]> = {
  i: [285, 2250, 2950], I: [400, 1950, 2570], e: [550, 1780, 2500], a: [700, 1640, 2480], A: [720, 1130, 2500], o: [585, 880, 2500],
  O: [470, 900, 2420], u: [315, 900, 2260], U: [450, 1060, 2380], V: [625, 1210, 2550], '@': [500, 1420, 2500], R: [480, 1330, 1720],
};
const SLIDES: Record<string, readonly [string, string]> = { Y: ['A', 'I'], W: ['a', 'U'], J: ['o', 'I'], E: ['e', 'i'], G: ['O', 'U'], K: ['i', '@'] };
const isVowel = (p: string): boolean => p in VOWELS || p in SLIDES;

/** Where a mouth is while it makes each of the others, and what comes out. */
interface Stop {
  f: readonly [number, number, number];
  kind: 'stop' | 'hiss' | 'nose' | 'glide' | 'chuff';
  voiced: boolean;
  noise: number;
  high: number;
  long: number;
}
const c = (f: Stop['f'], kind: Stop['kind'], voiced: boolean, noise: number, high: number, long: number): Stop => ({ f, kind, voiced, noise, high, long });
const REST: Record<string, Stop> = {
  p: c([300, 900, 2250], 'stop', false, 0.5, 1100, 0.085), t: c([300, 1750, 2650], 'stop', false, 0.7, 4300, 0.08), k: c([300, 1950, 2400], 'stop', false, 0.62, 2100, 0.085),
  b: c([240, 900, 2250], 'stop', true, 0.3, 900, 0.07), d: c([240, 1750, 2650], 'stop', true, 0.4, 3600, 0.062), g: c([240, 1950, 2350], 'stop', true, 0.36, 1900, 0.07),
  f: c([340, 1050, 2300], 'hiss', false, 0.17, 5200, 0.095), T: c([340, 1450, 2550], 'hiss', false, 0.13, 6200, 0.085), s: c([320, 1700, 2600], 'hiss', false, 0.36, 6300, 0.1), S: c([320, 1850, 2450], 'hiss', false, 0.46, 3100, 0.11),
  v: c([280, 1050, 2300], 'hiss', true, 0.07, 4600, 0.065), D: c([300, 1450, 2550], 'hiss', true, 0.06, 5200, 0.055), z: c([280, 1700, 2600], 'hiss', true, 0.2, 6000, 0.08), h: c([500, 1500, 2500], 'chuff', false, 0.42, 0, 0.065),
  C: c([300, 1850, 2500], 'stop', false, 0.75, 3000, 0.12), Z: c([250, 1850, 2500], 'stop', true, 0.45, 2700, 0.09),
  m: c([265, 1050, 2200], 'nose', true, 0, 0, 0.075), n: c([265, 1550, 2550], 'nose', true, 0, 0, 0.065), N: c([265, 2000, 2550], 'nose', true, 0, 0, 0.075),
  l: c([360, 1080, 2650], 'glide', true, 0, 0, 0.06), r: c([370, 1230, 1650], 'glide', true, 0, 0, 0.06), w: c([310, 720, 2200], 'glide', true, 0, 0, 0.06), j: c([280, 2200, 2950], 'glide', true, 0, 0, 0.055),
};

const ODD: Record<string, string> = {
  she: 'Si', 'she’s': 'Siz', he: 'hi', 'he’s': 'hiz', we: 'wi', me: 'mi', be: 'bi', the: 'D@', you: 'ju', your: 'jo', 'you’re': 'jo', to: 'tu', do: 'du', who: 'hu', 'who’s': 'huz', are: 'A', was: 'woz', of: 'ov', one: 'wVn', once: 'wVns',
  said: 'sed', any: 'eni', anybody: 'enibodi', many: 'meni', they: 'DE', there: 'De', 'there’s': 'Dez', 'they’re': 'De', their: 'De', where: 'we', 'where’s': 'wez', what: 'wot', 'what’s': 'wots', have: 'hav', 'i’ve': 'Yv', i: 'Y', 'i’m': 'Ym', 'i’ll': 'Yl', here: 'hK',
  would: 'wUd', could: 'kUd', should: 'SUd', some: 'sVm', come: 'kVm', fire: 'fY@', her: 'hR', all: 'ol', go: 'gG', no: 'nG', so: 'sG', going: 'gGIN', 'don’t': 'dGnt', 'won’t': 'wGnt', 'can’t': 'kAnt', nobody: 'nGbodi', only: 'Gnli', over: 'Gv@', old: 'Gld',
  arms: 'Amz', wings: 'wINz', horns: 'honz', crows: 'krGz', it: 'It', 'it’s': 'Its', is: 'Iz', his: 'hIz', as: 'az', has: 'haz', a: '@', an: '@n', and: '@n', eyes: 'Yz', eyebrows: 'YbrWz', mother: 'mVD@', other: 'VD@', another: '@nVD@', nothing: 'nVTIN', something: 'sVmTIN',
  people: 'pip@l', put: 'pUt', push: 'pUS', watch: 'woC', water: 'wot@', want: 'wont', wants: 'wonts', two: 'tu', eight: 'Et', church: 'CRC', person: 'pRs@n', again: '@gen', about: '@bWt', front: 'frVnt', bull: 'bUl', soup: 'sup', shoulder: 'SGld@', door: 'do', moon: 'mun', coat: 'kGt', coats: 'kGts',
  heard: 'hRd', hear: 'hK', look: 'lUk', looks: 'lUks', looking: 'lUkIN', good: 'gUd', hood: 'hUd', foot: 'fUt', head: 'hed', heads: 'hedz', dead: 'ded', behind: 'b@hYnd', mind: 'mYnd', find: 'fYnd', might: 'mYt', woman: 'wUm@n', doctor: 'dokt@', music: 'mjuzIk',
};

const PAIRS: readonly (readonly [string, string])[] = [
  ['eigh', 'E'], ['ough', 'o'], ['augh', 'o'], ['tch', 'C'], ['igh', 'Y'], ['ing', 'IN'], ['air', 'e'], ['are', 'e'], ['ear', 'K'], ['ere', 'K'], ['ore', 'o'], ['oor', 'o'], ['our', 'o'], ['ire', 'Y@'],
  ['ch', 'C'], ['sh', 'S'], ['th', 'T'], ['ph', 'f'], ['wh', 'w'], ['ck', 'k'], ['ng', 'N'], ['qu', 'kw'], ['kn', 'n'], ['wr', 'r'], ['dg', 'Z'], ['ee', 'i'], ['ea', 'i'], ['oo', 'u'], ['ou', 'W'], ['ow', 'W'], ['ai', 'E'], ['ay', 'E'], ['ey', 'i'], ['oa', 'G'],
  ['oy', 'J'], ['oi', 'J'], ['au', 'o'], ['aw', 'o'], ['ew', 'u'], ['ue', 'u'], ['ie', 'i'], ['er', 'R'], ['ir', 'R'], ['ur', 'R'], ['ar', 'A'], ['or', 'o'],
];
const ONE: Record<string, string> = { a: 'a', b: 'b', c: 'k', d: 'd', e: 'e', f: 'f', g: 'g', h: 'h', i: 'I', j: 'Z', k: 'k', l: 'l', m: 'm', n: 'n', o: 'o', p: 'p', r: 'r', s: 's', t: 't', u: 'V', v: 'v', w: 'w', x: 'ks', y: 'i', z: 'z' };
const LONG: Record<string, string> = { a: 'E', i: 'Y', o: 'G', u: 'u', e: 'i' };

/** Roughly how a word is said. Rough is all it has to be. */
export function said(word: string): string {
  const w = word.toLowerCase().replaceAll('\'', '’');
  const odd = ODD[w];
  if (odd) return odd;
  const s = w.replaceAll('’', '');
  let out = '';
  for (let i = 0; i < s.length; ) {
    const pair = PAIRS.find(([k]) => s.startsWith(k, i));
    if (pair) {
      out += pair[1];
      i += pair[0].length;
      continue;
    }
    const a = s[i] as string;
    const b = s[i + 1];
    const rest = s.slice(i + 2);
    if (a === b) {
      i++;
      continue;
    }
    // A last e says nothing, but it changes the one before.
    if (a in LONG && b && !'aeiouyw'.includes(b) && (rest === 'e' || rest === 'es' || rest === 'ed' || rest === 'es')) out += LONG[a];
    else if (a === 'e' && i > 1 && (i === s.length - 1 || (i === s.length - 2 && (b === 's' || b === 'd')))) out += '';
    else if (a === 'c' && b && 'eiy'.includes(b)) out += 's';
    else if (a === 'g' && b && 'ei'.includes(b) && i > 0) out += 'Z';
    else if (a === 'y' && i === 0) out += 'j';
    else if (a === 'y' && s.length <= 3) out += 'Y';
    else out += ONE[a] ?? '';
    i++;
  }
  return out || '@';
}

const TURNED: Record<string, string> = { p: 't', t: 'k', k: 'p', b: 'g', g: 'd', d: 'b', f: 'T', T: 'f', v: 'D', D: 'v', m: 'n', n: 'm' };
const turn = (p: string): string => [...p].map((x) => TURNED[x] ?? x).join('');

/** Names are the one thing everybody says the same way. */
const NAMES = new Set(['maud', 'perkin', 'dunstan', 'tobit', 'ansel', 'nan', 'thrupp', 'hob', 'nob', 'bram', 'bram’s', 'jessop', 'jessop’s', 'wilf', 'sorrel', 'bodkin', 'slubwater', 'carding', 'tenter', 'fullerfall', 'mump', 'comfit', 'tib', 'odo', 'sculley', 'marrow', 'crake', 'tunnock', 'lovage', 'wick', 'bannock', 'clout', 'peg', 'ponder', 'sallow', 'duchess']);

export interface Word {
  phones: string;
  /** Leant on. */
  hard: boolean;
  /** What comes after it: a breath in seconds, and how the tune ends. */
  gap: number;
  end: '' | ',' | '.' | '!' | '?' | '…';
}

export function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  let hard = false;
  for (const m of text.matchAll(/(\*)|([A-Za-z’']+)|(…|[.!?,;])/g)) {
    if (m[1]) hard = !hard;
    else if (m[2]) {
      const w = m[2].toLowerCase();
      out.push({ phones: NAMES.has(w) ? said(m[2]) : turn(said(m[2])), hard, gap: 0, end: '' });
    } else if (m[3] && out.length > 0) {
      const l = out[out.length - 1] as Word;
      l.end = (m[3] === ';' ? ',' : m[3]) as Word['end'];
      l.gap = m[3] === ',' || m[3] === ';' ? 0.13 : m[3] === '…' ? 0.34 : 0.24;
    }
  }
  return out;
}

// ---------------------------------------------------------------- from sounds to sound

const FRAME = 128;
const FPS = RATE / FRAME;

interface Track {
  n: number;
  f: Float32Array[];
  av: Float32Array;
  ah: Float32Array;
  af: Float32Array;
  hi: Float32Array;
  f0: Float32Array;
  roll: Float32Array;
}

const track = (n: number): Track => ({ n, f: [0, 1, 2].map(() => new Float32Array(n)), av: new Float32Array(n), ah: new Float32Array(n), af: new Float32Array(n), hi: new Float32Array(n).fill(3000), f0: new Float32Array(n), roll: new Float32Array(n) });

/** Rounds the corners off, the same going forwards and backwards. */
function soften(x: Float32Array, seconds: number): void {
  const k = 1 - Math.exp(-1 / (seconds * FPS));
  let y = x[0] as number;
  for (let i = 0; i < x.length; i++) x[i] = y += ((x[i] as number) - y) * k;
  y = x[x.length - 1] as number;
  for (let i = x.length - 1; i >= 0; i--) x[i] = y += ((x[i] as number) - y) * k;
}

/** A pole of the throat. */
class Pole {
  private a = 1;
  private b = 0;
  private c = 0;
  private y1 = 0;
  private y2 = 0;
  set(f: number, bw: number): void {
    this.c = -Math.exp((-2 * Math.PI * bw) / RATE);
    this.b = 2 * Math.exp((-Math.PI * bw) / RATE) * Math.cos((2 * Math.PI * Math.min(f, RATE * 0.45)) / RATE);
    this.a = 1 - this.b - this.c;
  }
  run(x: number): number {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Where the mouth is, so far into a sound. */
function mouth(p: string, u: number): readonly [number, number, number] {
  const s = SLIDES[p];
  if (!s) return VOWELS[p] ?? (REST[p] as Stop).f;
  const a = VOWELS[s[0]] as readonly [number, number, number];
  const b = VOWELS[s[1]] as readonly [number, number, number];
  const g = Math.max(0, Math.min(1, (u - 0.3) / 0.5));
  return [a[0] + (b[0] - a[0]) * g, a[1] + (b[1] - a[1]) * g, a[2] + (b[2] - a[2]) * g];
}

/** What the throat and the mouth are doing at moment `k`, which is `u` of the way through the sound `p`. */
function shape(t: Track, k: number, p: string, u: number, hard: number, next: string, who: Voice, loud: number): void {
  const s = REST[p];
  const f = s ? (s.kind === 'chuff' ? mouth(next, 0) : s.f) : mouth(p, u);
  for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[k] = (f[j] as number) * who.throat * (j === 0 ? 1 + 0.2 * loud : 1);
  if (!s) {
    const swell = Math.min(1, u * 5) * Math.min(1, (1 - u) * 6 + 0.4);
    t.av[k] = (0.72 + 0.28 * hard) * (0.6 + 0.4 * swell);
  } else if (s.kind === 'stop') {
    const long = s.noise > 0.7 || p === 'Z' ? 0.45 : 0.72;
    const shut = u < long;
    t.av[k] = s.voiced ? (shut ? 0.13 : 0.4) : 0;
    t.af[k] = shut ? 0 : s.noise * (u < long + 0.2 || p === 'C' || p === 'Z' ? 1 : 0.25) * (0.6 + 0.4 * loud);
    t.ah[k] = shut || s.voiced ? 0 : 0.5;
    t.hi[k] = s.high;
  } else if (s.kind === 'hiss') {
    t.av[k] = s.voiced ? 0.36 : 0;
    t.af[k] = s.noise * Math.min(1, u * 4) * Math.min(1, (1 - u) * 4);
    t.hi[k] = s.high;
  } else if (s.kind === 'nose') t.av[k] = 0.42;
  else if (s.kind === 'chuff') t.ah[k] = 0.7;
  else {
    t.av[k] = 0.55;
    if (p === 'r') t.roll[k] = 0.55;
  }
}

/** Blows through the throat a track describes. */
function blow(t: Track, who: Voice, r: Rand, o: { push: number; breath: number }): Float32Array {
  const out = new Float32Array(t.n * FRAME);
  const p1 = new Pole();
  const p2 = new Pole();
  const p3 = new Pole();
  const p4 = new Pole();
  const p5 = new Pole();
  const nose = new Pole();
  p4.set(3480 * who.throat, 260);
  p5.set(4600 * who.throat, 380);
  nose.set(980 * who.throat, 160);
  const hiss = new Filter();
  /** The part of a voice that only reaches people who are near. */
  const edge = new Filter(6100 * who.throat, 0.6);
  const bright = 0.05 + 0.13 * o.push;
  const tilt = 1 - Math.exp((-2 * Math.PI * (900 + 3600 * o.push)) / RATE);
  let phase = 0;
  let amp = 1;
  let step = 0;
  let dull = 0;
  let odd = 0;
  const open = 0.66 - 0.18 * o.push;
  let old = 0;
  for (let k = 0; k < t.n; k++) {
    const f0 = t.f0[k] as number;
    p1.set((t.f[0] as Float32Array)[k] as number, 70 + 40 * o.breath + 45 * o.push);
    p2.set((t.f[1] as Float32Array)[k] as number, 95);
    p3.set((t.f[2] as Float32Array)[k] as number, 150);
    hiss.tune(t.hi[k] as number, 1.1);
    const av0 = t.av[Math.max(0, k - 1)] as number;
    const av1 = t.av[k] as number;
    const ah = t.ah[k] as number;
    const af0 = t.af[Math.max(0, k - 1)] as number;
    const af1 = t.af[k] as number;
    const roll = t.roll[k] as number;
    const quake = 1 + who.shake * 0.05 * Math.sin((k / FPS) * 2 * Math.PI * 5.6) + who.shake * 0.02 * Math.sin((k / FPS) * 2 * Math.PI * 8.3);
    for (let i = 0; i < FRAME; i++) {
      const u = i / FRAME;
      if (phase >= 1) {
        phase -= 1;
        odd = 1 - odd;
        // No two beats of anybody's voice are quite the same, and a rough one limps.
        amp = 1 - (0.06 + 0.5 * who.rough * odd) * (0.4 + 0.6 * r());
        step = 1 + (r() - 0.5) * (0.018 + 0.05 * who.rough);
      }
      if (step === 0) step = 1;
      phase += (f0 * quake * step) / RATE;
      const q = phase / open;
      const pulse = q < 1 ? q * (2 - 3 * q) * 3 : 0;
      dull += (pulse - dull) * tilt;
      const n = r() * 2 - 1;
      const air = n * (0.35 + 0.65 * Math.max(0, 1 - q)) * 0.42;
      const av = (av0 + (av1 - av0) * u) * amp * (1 - roll * (0.5 + 0.5 * Math.sin((k + u) * 0.72)));
      let x = dull * av * (1 - 0.45 * o.breath) + air * (ah + av * (0.06 + 0.42 * o.breath));
      x = p1.run(x);
      x = p2.run(x);
      x = x + nose.run(x) * who.nose * 0.35;
      x = p3.run(x);
      x = p4.run(x);
      x = p5.run(x) + edge.run(dull * av).band * bright;
      const s = hiss.run(n).band * (af0 + (af1 - af0) * u) * 1.5;
      // The mouth is a trumpet: the tops get out better than the bottoms.
      out[k * FRAME + i] = x - 0.55 * old + s;
      old = x;
    }
  }
  return out;
}

/** One person saying one thing. The same person saying the same thing always sounds the same. */
export function speak(who: Voice, text: string, how: Manner, seed = 1): Float32Array {
  const words = wordsOf(text);
  if (words.length === 0) return new Float32Array(FRAME);
  const r = dice(seed + text.length * 31);
  const loud = how === 'scream' ? 1 : how === 'shout' ? 0.72 : how === 'mutter' ? 0.08 : how === 'hero' ? 0.12 : 0.34;
  const slow = (how === 'scream' ? 1.32 : how === 'shout' ? 1.1 : how === 'mutter' ? 0.94 : 1) / who.pace;

  // Everything they have to do with their mouth, in order.
  interface Move {
    p: string;
    d: number;
    hard: number;
    /** Which breath it belongs to, and how far through that breath it is. */
    line: number;
  }
  const moves: Move[] = [];
  let line = 0;
  const ends: Word['end'][] = [];
  words.forEach((w, wi) => {
    const last = w.gap > 0 || wi === words.length - 1;
    const syl = [...w.phones].filter(isVowel).length;
    let seen = 0;
    for (let i = 0; i < w.phones.length; i++) {
      const p = w.phones[i] as string;
      if (isVowel(p)) {
        seen++;
        const lead = seen === 1 && (w.phones.length > 2 || w.hard);
        const hard = w.hard && seen === 1 ? 1 : lead ? 0.45 : 0;
        let d = (p in SLIDES ? 0.125 : p === '@' || p === 'I' ? 0.062 : 0.092) * (1 + 0.5 * hard);
        if (last && seen === syl) d *= how === 'scream' ? 2.7 : how === 'shout' ? 1.75 : 1.35;
        moves.push({ p, d: d * slow, hard, line });
      } else moves.push({ p, d: (REST[p] as Stop).long * (0.7 + 0.3 * slow) * (how === 'scream' ? 0.9 : 1), hard: 0, line });
    }
    if (last) {
      ends.push(w.end);
      if (wi < words.length - 1) moves.push({ p: ' ', d: Math.max(0.05, w.gap) * slow, hard: 0, line });
      line++;
    }
  });

  const total = moves.reduce((n, m) => n + m.d, 0);
  const t = track(Math.ceil((total + 0.16) * FPS));
  const span = ends.map((_, l) => {
    const of = moves.filter((m) => m.line === l && m.p !== ' ');
    return of.reduce((n, m) => n + m.d, 0);
  });
  const base = who.pitch * (how === 'scream' ? 1.95 : how === 'shout' ? 1.5 : how === 'mutter' ? 0.93 : how === 'hero' ? 0.95 : 1);
  let k = 3;
  let gone = 0;
  let was = -1;
  const next = (i: number): string => moves.slice(i + 1, i + 3).find((m) => isVowel(m.p))?.p ?? '@';
  let lift = 1;
  moves.forEach((m, mi) => {
    if (m.line !== was) {
      was = m.line;
      gone = 0;
      lift = between(r, 0.96, 1.07);
    }
    const n = Math.max(1, Math.round(m.d * FPS));
    const end = ends[m.line] ?? '.';
    const len = Math.max(0.01, span[m.line] as number);
    for (let i = 0; i < n && k < t.n; i++, k++) {
      const u = (i + 0.5) / n;
      const at = Math.min(1, (gone + m.d * u) / len);
      // The tune: down a little all the way, up on whatever matters, and an ending that says what sort of thing it was.
      let tune = 1.1 - 0.2 * at;
      if (m.hard > 0) tune += (0.1 + 0.24 * m.hard) * Math.sin(Math.PI * Math.min(1, u * 1.15)) * who.tune;
      if (end === '?') tune += 0.42 * Math.max(0, (at - 0.62) / 0.38) ** 1.5 * who.tune;
      else if (end === '!') tune += (0.16 - 0.34 * Math.max(0, (at - 0.75) / 0.25)) * Math.min(1.2, who.tune);
      else if (end === '.') tune -= 0.2 * Math.max(0, (at - 0.6) / 0.4);
      else if (end === ',') tune += 0.1 * Math.max(0, (at - 0.7) / 0.3);
      t.f0[k] = base * lift * tune;
      if (m.p === ' ') {
        const f = VOWELS['@'] as readonly [number, number, number];
        for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[k] = (f[j] as number) * who.throat;
        continue;
      }
      shape(t, k, m.p, u, m.hard, next(mi), who, loud);
    }
    if (m.p !== ' ') gone += m.d;
  });
  for (let i = k; i < t.n; i++) {
    t.f0[i] = t.f0[k - 1] as number;
    for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[i] = (t.f[j] as Float32Array)[k - 1] as number;
  }
  for (let i = 0; i < 3; i++) {
    t.f0[i] = t.f0[3] as number;
    for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[i] = (t.f[j] as Float32Array)[3] as number;
  }
  soften(t.f0, 0.022);
  for (const f of t.f) soften(f, 0.013);
  soften(t.av, 0.005);
  soften(t.ah, 0.004);
  // A young voice breaks when it is pushed.
  if (who.tune > 1.45 && who.pitch < 200 && loud > 0.6) for (let i = 0; i < t.n; i++) if (Math.sin(i * 0.045 + seed) > 0.72) t.f0[i] = (t.f0[i] as number) * 1.42;
  const x = blow(t, who, r, { push: loud, breath: Math.min(1, who.breath + (how === 'mutter' ? 0.3 : 0)) });
  return level(x, how === 'mutter' ? 0.075 : how === 'hero' ? 0.14 : how === 'talk' ? 0.13 : how === 'shout' ? 0.2 : 0.25, how === 'scream' ? 0.7 : how === 'shout' ? 0.55 : 0.3);
}

/** Everybody is as loud as everybody else, however they make their noise. `even` brings up the quiet vowels. */
function level(x: Float32Array, rms: number, even = 0): Float32Array {
  if (even > 0) {
    const hop = 160;
    const env = new Float32Array(Math.ceil(x.length / hop) + 1);
    for (let i = 0; i < env.length; i++) {
      let s = 0;
      const from = Math.max(0, i * hop - 480);
      const to = Math.min(x.length, i * hop + 480);
      for (let j = from; j < to; j++) s += (x[j] as number) ** 2;
      env[i] = Math.sqrt(s / Math.max(1, to - from));
    }
    const top = env.reduce((a, b) => Math.max(a, b), 1e-6);
    for (let i = 0; i < x.length; i++) {
      const at = i / hop;
      const a = env[Math.floor(at)] as number;
      const e = Math.max(top * 0.035, a + ((env[Math.floor(at) + 1] as number) - a) * (at % 1));
      x[i] = (x[i] as number) * (top / e) ** even;
    }
  }
  let e = 0;
  let n = 0;
  const w = 640;
  for (let i = 0; i + w < x.length; i += w) {
    let s = 0;
    for (let j = 0; j < w; j++) s += (x[i + j] as number) ** 2;
    if (s / w > 1e-7) {
      e += s;
      n += w;
    }
  }
  const k = rms / Math.sqrt(Math.max(1e-9, e / Math.max(1, n)));
  // Whatever would go over the top is leant on instead of cut off.
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh((x[i] as number) * k * 1.1) / 1.1;
  const tail = Math.min(x.length, 500);
  for (let i = 0; i < tail; i++) x[x.length - 1 - i] = (x[x.length - 1 - i] as number) * (i / tail);
  return x;
}

// ---------------------------------------------------------------- singing

/** Somebody with a mug in their hand. */
export interface Singer {
  voice: Voice;
  /** How many semitones up or down from the tune they sing it, and how many cents off they are when they get there. */
  up: number;
  off: number;
  /** Seconds behind everybody else. */
  late: number;
  gain: number;
}

/** What `song.ts` makes of a word: consonants, a vowel, consonants, and which eighth the vowel falls on. */
interface Sung {
  on: string;
  vowel: string;
  off: string;
  weight: number;
  slot: number;
}

/**
 * One line of a song, by everybody who is in there. The vowels land on the beat and the rest gets out of their way.
 * `note` is what the tune is doing at each eighth, `lead` how many of them come before the first beat.
 */
export function sing(singers: readonly Singer[], line: readonly Sung[], note: (slot: number) => number, o: { eighth: number; lead: number; span: number; seed: number }): Float32Array {
  const long = o.span * o.eighth;
  const out = new Float32Array(Math.ceil((long + 0.5) * FPS) * FRAME);
  singers.forEach((s, si) => {
    const { voice } = s;
    const r = dice(o.seed + si * 17);
    const t = track(Math.ceil((long + 0.5) * FPS));
    const when = line.map((x) => (x.slot + o.lead) * o.eighth + s.late + (r() - 0.5) * 0.022);
    const size = (cluster: string): number => [...cluster].reduce((n, p) => n + (REST[p] as Stop).long * 0.88, 0);
    const at = (sec: number): number => Math.max(0, Math.min(t.n - 1, Math.round(sec * FPS)));
    const hz = (slot: number): number => 440 * 2 ** ((note(slot) + s.up + s.off / 100 - 69) / 12);
    t.f0.fill(hz(line[0]?.slot ?? 0));
    const mids = VOWELS['@'] as readonly [number, number, number];
    for (let j = 0; j < 3; j++) (t.f[j] as Float32Array).fill((mids[j] as number) * voice.throat);
    const say = (p: string, from: number, to: number, hard: number, next: string): void => {
      const a = at(from);
      const b = Math.max(a + 1, at(to));
      for (let k = a; k < b && k < t.n; k++) shape(t, k, p, (k - a + 0.5) / (b - a), hard, next, voice, 0.55);
    };
    line.forEach((x, i) => {
      const start = when[i] as number;
      const then = line[i + 1];
      const end = then ? (when[i + 1] as number) : Math.min(long + s.late - 0.1, start + o.eighth * 4.4);
      const before = i === 0 ? 9 : start - (when[i - 1] as number);
      // Whatever comes first is said just ahead of the beat, in whatever room there is.
      const run = Math.min(size(x.on), before * 0.42);
      let c = start - run;
      for (const p of x.on) {
        const d = ((REST[p] as Stop).long * 0.88 * run) / Math.max(1e-6, size(x.on));
        say(p, c, c + d, 0, x.vowel);
        c += d;
      }
      const spare = then ? Math.min(size(then.on), (end - start) * 0.42) : 0;
      const tail = Math.min(size(x.off), (end - start) * 0.3);
      const over = end - spare - tail;
      say(x.vowel, start, over, Math.min(1, x.weight), '@');
      c = over;
      for (const p of x.off) {
        const d = ((REST[p] as Stop).long * 0.88 * tail) / Math.max(1e-6, size(x.off));
        say(p, c, c + d, 0, '@');
        c += d;
      }
      // The tune goes on under it whether or not there is a new word for every note.
      for (let k = at(start - run); k < t.n; k++) {
        const now = Math.min((then?.slot ?? 99) - 0.01, Math.max(x.slot, (k / FPS - s.late) / o.eighth - o.lead));
        const u = Math.max(0, k / FPS - start);
        t.f0[k] = hz(Math.floor(now * 2 + 1e-6) / 2) * (1 + 0.007 * Math.sin(k * 0.13 + si * 2) * Math.min(1, u * 3.2)) * (1 - 0.035 * Math.exp(-u * 24));
      }
    });
    soften(t.f0, 0.02);
    for (const f of t.f) soften(f, 0.014);
    soften(t.av, 0.006);
    soften(t.ah, 0.004);
    const x = level(blow(t, voice, r, { push: 0.55, breath: voice.breath * 0.7 }), 0.2, 0.35);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) + (x[i] as number) * s.gain;
  });
  return finish(out, 0.8, 0.12);
}

/** The noise a person makes when it is somebody else's doorway. */
export function laugh(who: Voice, n: number): Float32Array {
  const r = dice(n * 71 + who.pitch);
  const bursts = 4 + (n % 3);
  const rate = between(r, 4.6, 5.8);
  const t = track(Math.ceil((bursts / rate + 0.25) * FPS));
  const f = VOWELS[(['A', 'a', 'V', 'e'] as const)[n % 4] as string] as readonly [number, number, number];
  for (let i = 0; i < t.n; i++) {
    const at = (i / FPS) * rate;
    const b = Math.floor(at);
    const u = at - b;
    const on = b < bursts ? 1 - (0.55 * b) / bursts : 0;
    t.f0[i] = who.pitch * (1.7 - (0.62 * at) / bursts) * (1 + 0.1 * (0.5 - u));
    for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[i] = (f[j] as number) * who.throat;
    t.ah[i] = on * 0.9 * Math.max(0, 1 - Math.abs(u - 0.12) * 7);
    t.av[i] = on * Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (u - 0.14) / 0.6)))) ** 0.7;
  }
  soften(t.av, 0.006);
  return level(blow(t, who, r, { push: 0.5, breath: Math.min(1, who.breath + 0.15) }), 0.13);
}

/** Something woolly with a complaint; or something with a beard, that has an opinion. */
export function bleat(n: number, goat = false): Float32Array {
  const r = dice(n * 37 + (goat ? 19 : 5));
  const who: Voice = { pitch: goat ? between(r, 345, 420) : between(r, 235, 330), throat: goat ? between(r, 1.12, 1.24) : between(r, 0.95, 1.1), rough: goat ? 0.2 : 0.4, breath: 0.2, shake: 0, nose: 0.9, pace: 1, tune: 1 };
  const long = goat ? between(r, 0.42, 0.78) : between(r, 0.62, 0.95);
  const t = track(Math.ceil((long + 0.12) * FPS));
  const m = (REST.m as Stop).f;
  const e = VOWELS.a as readonly [number, number, number];
  const rate = goat ? between(r, 10.4, 12.6) : between(r, 7.6, 9.4);
  for (let i = 0; i < t.n; i++) {
    const s = i / FPS;
    const u = Math.min(1, s / long);
    const open = Math.min(1, Math.max(0, (s - 0.05) / 0.07));
    const wobble = Math.sin(s * rate * 6.283);
    t.f0[i] = who.pitch * (1.06 + 0.1 * Math.sin(Math.PI * u) - 0.16 * u * u) * (1 + 0.055 * wobble);
    for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[i] = ((m[j] as number) + ((e[j] as number) - (m[j] as number)) * open) * who.throat;
    t.av[i] = s < long ? Math.min(1, s * 22) * Math.min(1, (long - s) * 9) * (0.62 + 0.38 * wobble) * (0.4 + 0.6 * open) : 0;
  }
  return level(blow(t, who, r, { push: 0.5, breath: 0.25 }), 0.14);
}

/** Dorothy. The first four are what she thinks, the fifth is what she thinks of that, and the last is being picked up. */
export function cluck(n: number): Float32Array {
  const r = dice(n * 53 + 11);
  const who: Voice = { pitch: between(r, 400, 440), throat: 1.62, rough: 0.55, breath: 0.12, shake: 0, nose: 0.8, pace: 1, tune: 1 };
  /** When, how long, and where it goes from and to. */
  const notes: [number, number, number, number][] = [];
  let at = 0.02;
  const small = n === 5 ? 1 : 2 + (n % 3);
  for (let i = 0; i < small; i++) {
    notes.push([at, 0.05 + 0.02 * r(), 1.05, 0.82]);
    at += between(r, 0.13, 0.21);
  }
  if (n >= 4) {
    notes.push([at, n === 5 ? 0.62 : 0.34, 1.1, n === 5 ? 2.1 : 1.75]);
    at += n === 5 ? 0.7 : 0.42;
  }
  const t = track(Math.ceil((at + 0.06) * FPS));
  const a = VOWELS.V as readonly [number, number, number];
  const b = VOWELS.a as readonly [number, number, number];
  t.f0.fill(who.pitch);
  for (let j = 0; j < 3; j++) (t.f[j] as Float32Array).fill((a[j] as number) * who.throat);
  for (const [from, long, low, high] of notes)
    for (let i = Math.floor(from * FPS); i < Math.min(t.n, Math.ceil((from + long) * FPS)); i++) {
      const u = Math.min(1, Math.max(0, (i / FPS - from) / long));
      const up = long > 0.2 ? Math.sin(Math.min(1, u * 1.35) * Math.PI * 0.5) : u;
      t.f0[i] = who.pitch * (low + (high - low) * up) * (1 + (long > 0.3 ? 0.05 * Math.sin(u * 60) : 0));
      for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[i] = ((a[j] as number) + ((b[j] as number) - (a[j] as number)) * (long > 0.2 ? up : 0.25)) * who.throat;
      t.av[i] = Math.min(1, u * 9) * Math.min(1, (1 - u) * 5);
    }
  return level(blow(t, who, r, { push: 0.75, breath: 0.15 }), n === 5 ? 0.16 : 0.11);
}

export type Yell = 'flee' | 'hup' | 'hah' | 'oof' | 'gasp' | 'ooh' | 'cheer';

/** The noises people make instead of words. */
export function yell(who: Voice, kind: Yell, n: number): Float32Array {
  const r = dice(n * 131 + who.pitch);
  if (kind === 'gasp') {
    const t = track(Math.round(0.36 * FPS));
    const f = VOWELS[n % 2 ? 'A' : 'V'] as readonly [number, number, number];
    for (let i = 0; i < t.n; i++) {
      const u = i / t.n;
      t.f0[i] = who.pitch;
      for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[i] = (f[j] as number) * who.throat * (0.86 + 0.2 * u);
      t.ah[i] = 1.6 * u ** 1.6 * Math.min(1, (1 - u) * 9);
    }
    return level(blow(t, who, r, { push: 0.3, breath: 1 }), 0.1);
  }
  // Where the mouth starts and ends, how long it lasts, and the tune of it.
  const shape = {
    flee: { a: n % 2 ? 'a' : 'A', b: n % 3 ? 'V' : 'o', d: 0.62 + 0.2 * r(), from: 1.75, top: 2.5, to: 1.35, push: 1, rms: 0.2 },
    hah: { a: 'a', b: 'A', d: 0.24, from: 1.5, top: 1.75, to: 1.15, push: 0.85, rms: 0.17 },
    hup: { a: 'V', b: 'V', d: 0.16, from: 1.05, top: 1.3, to: 1.4, push: 0.4, rms: 0.11 },
    oof: { a: 'V', b: 'u', d: 0.21, from: 1.5, top: 1.35, to: 0.8, push: 0.65, rms: 0.17 },
    ooh: { a: 'u', b: 'O', d: 0.8 + 0.09 * (n % 4), from: 1.12, top: 1.42, to: 0.92, push: 0.22, rms: 0.12 },
    cheer: { a: 'u', b: 'e', d: 0.75 + 0.08 * (n % 4), from: 1.3, top: 1.95, to: 1.4, push: 0.85, rms: 0.17 },
  }[kind];
  const t = track(Math.round(shape.d * FPS));
  const a = VOWELS[shape.a] as readonly [number, number, number];
  const b = VOWELS[shape.b] as readonly [number, number, number];
  for (let i = 0; i < t.n; i++) {
    const u = i / t.n;
    const up = Math.min(1, u / 0.22);
    t.f0[i] = who.pitch * (u < 0.22 ? shape.from + (shape.top - shape.from) * up : shape.top + (shape.to - shape.top) * ((u - 0.22) / 0.78)) * (kind === 'flee' ? 1 + 0.05 * Math.sin(u * 46) : 1);
    for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[i] = ((a[j] as number) + ((b[j] as number) - (a[j] as number)) * u) * who.throat * (j === 0 ? 1 + 0.2 * shape.push : 1);
    t.av[i] = Math.min(1, u * (kind === 'ooh' ? 5 : 14)) * (1 - u) ** (kind === 'flee' || kind === 'cheer' ? 0.5 : 0.9);
    t.ah[i] = kind === 'hah' || kind === 'hup' ? 0.9 * Math.max(0, 1 - u * 7) : kind === 'oof' ? 0.5 * u : 0;
  }
  return level(blow(t, who, r, { push: shape.push, breath: Math.min(1, who.breath + 0.1) }), shape.rms);
}

/** Several people holding one note between them, none of them quite on it. */
export function hum(freq: number, seconds: number, n: number, seed: number, vowel = 'O'): Float32Array {
  const r = dice(seed);
  const out = new Float32Array(Math.round(seconds * FPS) * FRAME);
  for (let p = 0; p < n; p++) {
    const who: Voice = { pitch: freq, throat: between(r, 0.9, 1.14), rough: 0.12 * r(), breath: 0.3, shake: 0.1 * r(), nose: 0.2 * r(), pace: 1, tune: 1 };
    const t = track(Math.round(seconds * FPS));
    const f = VOWELS[p % 3 === 2 ? 'U' : vowel] as readonly [number, number, number];
    const off = 1 + (r() - 0.5) * 0.02;
    const late = r() * 0.05;
    const rate = between(r, 4.6, 5.8);
    for (let i = 0; i < t.n; i++) {
      const s = i / FPS;
      t.f0[i] = freq * off * (1 + 0.006 * Math.sin(s * rate * 6.28 + p)) * (1 - 0.05 * Math.exp(-Math.max(0, s - late) * 16));
      for (let j = 0; j < 3; j++) (t.f[j] as Float32Array)[i] = (f[j] as number) * who.throat;
      t.av[i] = Math.min(1, Math.max(0, s - late) * 14) * Math.min(1, (seconds - s) * 6);
    }
    const x = blow(t, who, r, { push: 0.3, breath: 0.35 });
    for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) + (x[i] as number);
  }
  return finish(out, 0.6, 0.03);
}
