// Everybody between the field and the far side of the square who isn't trying to hit anybody. The first
// eight live on the road at night and come in to town in the morning. The rest never left it.

import { hersFirst, type Past } from './past.ts';
import { MILES, beside, inTown, milesAt, townYaw } from './valley.ts';
import type { Habit, Loan, Teller, Truth } from './tale.ts';
import { flat, v3, yawTo, type Vec3 } from './vec.ts';

export type SoulKey = 'mump' | 'comfit' | 'tib' | 'odo' | 'sculley' | 'marrow' | 'crake' | 'tunnock' | 'lovage' | 'wick' | 'bannock' | 'clout' | 'peg' | 'reeve' | 'sallow';

/** And everybody she knew before any of them. */
export type HomeKey = 'marl' | 'batch' | 'teasel' | 'fitch' | 'thole' | 'pomfrey' | 'swithin' | 'orrice' | 'wherry';
/** And the ones who don't belong anywhere, and turn up. */
export type StrayKey = 'pell';
/** Over the pass: the ones who live up there, and the ones who are only on their way through. */
export type HillKey =
  | 'ounce' | 'grutch' | 'nettle' | 'tup' | 'rushen' | 'colley' | 'bede' | 'hask' | 'ivy'
  | 'yarrow' | 'fell' | 'dag' | 'mab' | 'quill' | 'tether' | 'flint' | 'hale' | 'lark'
  | 'docket' | 'tack' | 'enid';
export type AnyKey = SoulKey | HomeKey | StrayKey | HillKey;

/** What a body can be doing. */
export type SoulAct =
  | 'stand' | 'sit' | 'sleep' | 'walk'
  // at home, of an evening
  | 'knit' | 'toast' | 'skip' | 'tie' | 'swim' | 'pause' | 'mend'
  // with a story
  | 'tell' | 'listen'
  // about her
  | 'gape' | 'point' | 'kneel' | 'offer' | 'shy' | 'cheer' | 'haul' | 'wave' | 'aside'
  // at the first sight of her
  | 'shield' | 'crane' | 'peer' | 'count' | 'mind' | 'stow' | 'seek'
  // on somebody's back
  | 'ride'
  // until they have to sit down
  | 'laugh'
  // when nobody has mentioned them for some time
  | 'lost'
  | 'gone';

export interface Post {
  x: number;
  z: number;
  yaw: number;
  /** How high whatever they are sitting on is. Nought, and they are standing. */
  seat: number;
  /** How far off the ground they have got themselves: up a ladder, on a roof, on a barrel. */
  up?: number;
}

export interface Soul {
  id: number;
  key: AnyKey;
  name: string;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  /** Where they belong at the moment. */
  post: Post;
  act: SoulAct;
  st: number;
  /** Where they are on their way to, and what they will do when they get there. */
  to: { x: number; z: number; yaw: number | null; act: SoulAct; pace: number; facing?: boolean } | null;
  /** What they are looking at. */
  eyes: Vec3 | null;
  /** Seconds before they will say anything else. */
  hush: number;
  /** What is in their hands, if it isn't what is always in their hands. */
  has: 'candle' | 'loaf' | 'bucket' | 'bowl' | 'letter' | 'carrot' | 'cup' | 'baby' | 'scissors' | null;
  /** Until when they are on some errand to her. */
  busy: number;
  stride: number;
  /** Where they were when anybody last looked to see how high the ground was. It hasn't moved, if they haven't. */
  trod: { x: number; z: number } | null;
  stuck: number;
  /** How often they have had a turn. */
  turns: number;
  /** How much of them there is, if somebody has said something. */
  size?: number;
}

/** Nobody in the valley has a number that belongs to anybody in the field. */
export const FIRST_SOUL = 100;
const NAMES: Record<SoulKey, string> = {
  mump: 'Gaffer Mump',
  comfit: 'Mistress Comfit',
  tib: 'Tib',
  odo: 'Odo',
  sculley: 'Sculley',
  marrow: 'Marrow',
  crake: 'Widow Crake',
  tunnock: 'Master Tunnock',
  lovage: 'Goody Lovage',
  wick: 'Wick',
  bannock: 'Mother Bannock',
  clout: 'Joan Clout',
  peg: 'Dorcas Peg',
  reeve: 'Reeve Ponder',
  sallow: 'Old Sallow',
};
export const SOUL_KEYS = Object.keys(NAMES) as SoulKey[];
/** The ones who were there before there was a road. */
export const FIRST_HOME = 120;
const AT_HOME: Record<HomeKey, string> = {
  marl: 'Marl',
  batch: 'Batch',
  teasel: 'Teasel',
  fitch: 'Fitch',
  thole: 'Gaffer Thole',
  pomfrey: 'Pomfrey',
  swithin: 'Swithin',
  orrice: 'Dame Orrice',
  wherry: 'Bess Wherry',
};
export const HOME_KEYS = Object.keys(AT_HOME) as HomeKey[];
/** After them, whoever turns up. */
export const FIRST_STRAY = FIRST_HOME + HOME_KEYS.length;
const STRAYS: Record<StrayKey, string> = { pell: 'Pell' };
export const STRAY_KEYS = Object.keys(STRAYS) as StrayKey[];
export const FIRST_HILL = 140;
const UP_THERE: Record<HillKey, string> = {
  ounce: 'Ounce',
  grutch: 'Grutch',
  nettle: 'Nettle',
  tup: 'Tup',
  rushen: 'Rushen',
  colley: 'Colley',
  bede: 'Old Bede',
  hask: 'Hask',
  ivy: 'Ivy',
  yarrow: 'Old Yarrow',
  fell: 'Fell',
  dag: 'Dagget',
  mab: 'Mab',
  quill: 'Quill',
  tether: 'Tethera',
  flint: 'Flint',
  hale: 'Hale',
  lark: 'Jessamy Lark',
  docket: 'Docket',
  tack: 'Mistress Tack',
  enid: 'Enid',
};
export const HILL_KEYS = Object.keys(UP_THERE) as HillKey[];
/** The ones there is no need to have met until you get there. */
export const FURTHER_ON: readonly HillKey[] = ['docket', 'tack', 'enid'];
export const isHill = (key: AnyKey): key is HillKey => key in UP_THERE;
export const isStray = (key: AnyKey): key is StrayKey => key in STRAYS;
/** Whether this is one of the people off the hill. */
export const isHome = (key: AnyKey): key is HomeKey => key in AT_HOME;
export const idOf = (key: AnyKey): number => (isHill(key) ? FIRST_HILL + HILL_KEYS.indexOf(key) : isStray(key) ? FIRST_STRAY + STRAY_KEYS.indexOf(key) : isHome(key) ? FIRST_HOME + HOME_KEYS.indexOf(key) : FIRST_SOUL + SOUL_KEYS.indexOf(key));
const nameOf = (key: AnyKey): string => (isHill(key) ? UP_THERE[key] : isStray(key) ? STRAYS[key] : isHome(key) ? AT_HOME[key] : NAMES[key]);
/** What anybody calls them, by their number. */
export const soulName = (id: number): string | undefined =>
  id >= FIRST_HILL ? UP_THERE[HILL_KEYS[id - FIRST_HILL] as HillKey] : id >= FIRST_STRAY ? STRAYS[STRAY_KEYS[id - FIRST_STRAY] as StrayKey] : id >= FIRST_HOME ? AT_HOME[HOME_KEYS[id - FIRST_HOME] as HomeKey] : NAMES[SOUL_KEYS[id - FIRST_SOUL] as SoulKey];
export const CHILDREN: ReadonlySet<AnyKey> = new Set<AnyKey>(['tib', 'odo', 'wick', 'teasel', 'fitch', 'pell', 'nettle']);

// ---------------------------------------------------------------- the six who tell it

/** Whoever there has been before her. */
type Since = { readonly past: readonly Past[] };

/** The innkeeper's own story, best bit first. It was his uncle, and a hen-house, and it was going downhill. */
const uncle = (what: string): Truth => ({ deed: 'henhouse', prop: what, place: 'the hill behind the Walking Church', ...inTown(0, -22), at: 0, witness: 'Master Tunnock’s uncle' });
const TUNNOCKS: readonly Loan[] = [
  { thing: 'church', size: 2, truth: uncle('a hen-house, sliding down a hill') },
  { thing: 'strides', size: 2, truth: uncle('a hill, with a hen-house going down it') },
  { thing: 'river', size: 1, truth: uncle('a ditch in August') },
];

export type LampKind = 'lantern' | 'jars' | 'fire' | 'window';

/** Somewhere with a light, and somebody sitting up by it. */
export interface Stop {
  key: SoulKey | HillKey;
  /** Whoever they tell it to, if it is a person. */
  to: SoulKey | null;
  habit: Habit;
  lamp: LampKind;
  /** How far along the road, and how far to the river's side of it. */
  at: number;
  off: number;
  /** Where the lamp is from there, along the road and to the river's side; and how high. */
  light: readonly [number, number, number];
  story?: readonly Loan[];
  /** Which way is along, round a fire that hasn't been laid out by the road. */
  faces?: number;
}

export const STOPS: readonly Stop[] = [
  { key: 'mump', to: null, habit: 'forget', lamp: 'lantern', at: 9, off: -3.7, light: [0.9, 0.35, 0.62] },
  { key: 'comfit', to: null, habit: 'sweeten', lamp: 'lantern', at: 17.4, off: 3.5, light: [0.85, -0.62, 1.75] },
  { key: 'tib', to: 'odo', habit: 'swap', lamp: 'jars', at: 26.6, off: -3.5, light: [0.75, 0.55, 0.3] },
  { key: 'marrow', to: 'sculley', habit: 'grow', lamp: 'fire', at: 34.8, off: -4.3, light: [0.95, 0.55, 0.35] },
  { key: 'crake', to: null, habit: 'sour', lamp: 'window', at: 42.2, off: -2.9, light: [0.35, 0.8, 1.5] },
  { key: 'tunnock', to: null, habit: 'join', lamp: 'lantern', at: 56.4, off: 3.1, light: [-0.85, -0.3, 1.15], story: TUNNOCKS },
];
const stopOf = (key: SoulKey): Stop => STOPS.find((s) => s.key === key) as Stop;

/** What anybody up the hill can't help doing to a story. You can see it on them. */
const UP_THERE_THEY: Partial<Record<AnyKey, Habit>> = { yarrow: 'forget', fell: 'grow', dag: 'sour', mab: 'sweeten', quill: 'join', nettle: 'swap' };
/** Quill has got four of his own, best first, and he has been trying to get rid of them since the spring. */
const ballad = (what: string): Truth => ({ deed: 'ballad', prop: what, place: 'Low Carding', ...inTown(3.4, -5), at: 0, witness: 'Quill' });
const QUILLS: readonly Loan[] = [
  { thing: 'hooves', size: 2, truth: ballad('a mule, in the third verse') },
  { thing: 'king', size: 2, truth: ballad('a king, because it rhymed with *thing*') },
  { thing: 'crows', size: 1, truth: ballad('some crows, to fill a line up') },
  { thing: 'fire', size: 1, truth: ballad('a fire, for the last verse') },
];
export const habitOf = (key: AnyKey): Habit => UP_THERE_THEY[key] ?? STOPS.find((s) => s.key === key)?.habit ?? 'forget';
export const storyOf = (key: AnyKey): readonly Loan[] | undefined => (key === 'quill' ? QUILLS : STOPS.find((s) => s.key === key)?.story);
/** And that is what it is once there has been somebody before her. */
export const storyBy = (key: AnyKey, since: Since): readonly Loan[] | undefined => {
  const own = storyOf(key);
  return own && hersFirst(since, own);
};
/**
 * The first evening she ever came this way. The boatmen were on the road before her, and sat down at the first
 * place there was to get dry; so everybody else was further along it than they are on other nights.
 */
export const DUSK_STOPS: readonly Stop[] = [
  { ...stopOf('marrow'), at: 9, off: -3.9 },
  { ...stopOf('mump'), at: 17.4 },
  stopOf('tib'),
  { ...stopOf('comfit'), at: 34.8 },
  stopOf('crake'),
  stopOf('tunnock'),
];
export const DUSK_VIGIL: readonly SoulKey[] = ['marrow', 'tib', 'comfit'];
export const tellerOf = (s: Stop): Teller => ({ id: s.key, habit: s.habit, ...(s.story ? { story: s.story } : {}) });
export const tellerBy = (s: Stop, since: Since): Teller => ({ ...tellerOf(s), ...(s.story ? { story: hersFirst(since, s.story) } : {}) });
/** Which nights which of them are sitting up with a light. There are always three, or nearly. */
export const VIGILS: readonly (readonly SoulKey[])[] = [
  ['mump', 'tib', 'marrow', 'tunnock'],
  ['comfit', 'marrow', 'crake'],
  ['mump', 'comfit', 'tib', 'crake'],
  ['tib', 'marrow', 'tunnock'],
  ['comfit', 'tib', 'crake', 'tunnock'],
  ['mump', 'marrow', 'crake'],
];

/** How far from the field gate somebody's place on the road is, in metres. */
export const milesOf = (s: Stop): number => milesAt(s.at);
export const HOME = MILES[61] as number;

// ---------------------------------------------------------------- where everybody goes

const onRoad = (at: number, off: number, face: number, seat = 0): Post => {
  const p = beside(at, off);
  // Nought is along the road, back towards the field; a quarter of a turn is straight across it, whichever side they are on.
  return { x: p.x, z: p.z, yaw: p.yaw + Math.PI - Math.sign(off) * face, seat };
};
const post = (u: number, v: number, face = 0, seat = 0): Post => ({ ...inTown(u, v), yaw: townYaw(face), seat });

/** Which way each of them faces, and what they are sitting on. Two of them have somebody with them. */
const SITS: Record<string, readonly [number, number, number, number]> = {
  mump: [0, 0, 0.8, 0.46],
  comfit: [0, 0, 0.9, 0.44],
  tib: [0, 0, 1.5, 0],
  odo: [1.3, 0.4, 1.0, 0.24],
  marrow: [0, 0, 1.7, 0.42],
  sculley: [1.8, 0.4, 0.7, 0.42],
  crake: [0, 0, 1.1, 0],
  tunnock: [0, 0, 0.8, 0.5],
};
export function nightPosts(stops: readonly Stop[]): Partial<Record<SoulKey, Post>> {
  const out: Partial<Record<SoulKey, Post>> = {};
  for (const s of stops)
    for (const key of [s.key as SoulKey, ...(s.to ? [s.to] : [])]) {
      const [along, river, face, seat] = SITS[key] as readonly [number, number, number, number];
      out[key] = onRoad(s.at + along, s.off + river, face, seat);
    }
  return out;
}
export const NIGHT_POST = nightPosts(STOPS);

/** Mump's sheep, on the other side of the lantern from him. She goes everywhere with him, and he has been looking for her since Tuesday. */
export const duchessOf = (stops: readonly Stop[]): Post => {
  const m = stops.find((s) => s.key === 'mump') as Stop;
  return onRoad(m.at + 1.7, m.off + 0.15, 1.15);
};
export const DUCHESS: Post = duchessOf(STOPS);
/** What else there is by the side of the road, which goes with whoever it belongs to: a pedlar's cart, and a boat with its bottom in the air. */
export function furnitureOf(stops: readonly Stop[]): { cart: readonly [number, number]; boat: readonly [number, number]; creel: readonly [number, number]; mooring: readonly [number, number] } {
  const [c, m] = [stops.find((s) => s.key === 'comfit') as Stop, stops.find((s) => s.key === 'marrow') as Stop];
  return { cart: [c.at + 1.3, c.off + 0.8], boat: [m.at + 0.9, m.off - 1.3], creel: [m.at + 0.3, m.off - 0.6], mooring: [m.at + 0.4, 4.3] };
}

/** Where they stand to see her come in: on either side, out of the light. */
export const CROWD_POST: Record<SoulKey, Post> = {
  reeve: post(-2.5, 4.0, 0.5),
  sallow: post(-2.9, 2.6, 0.6),
  bannock: post(-2.6, 1.1, 0.4),
  marrow: post(-3.1, -0.5, 0.35),
  sculley: post(-2.3, -1.5, 0.25),
  odo: post(-1.9, 0.1, 0.25),
  tib: post(2.0, -0.9, -0.25),
  tunnock: post(-2.05, -5.7, 0.2),
  lovage: post(2.6, 3.7, -0.55),
  comfit: post(3.0, 2.3, -0.6),
  clout: post(2.7, 0.9, -0.45),
  peg: post(3.4, -0.3, -0.5),
  wick: post(1.8, 1.9, -0.3),
  mump: post(2.4, -3.9, -0.2),
  crake: post(-3.6, 4.9, 0.9),
};

/** And where they are the rest of the day. */
export const DAY_POST: Record<SoulKey, Post> = {
  reeve: post(-2.7, 5.35, Math.PI + 0.5),
  sallow: post(-2.35, -6.55, 0.1, 0.46),
  bannock: post(-3.25, 0.7, -Math.PI / 2 - 0.1),
  marrow: post(-3.2, 2.0, -Math.PI / 2 + 0.2),
  sculley: post(-3.4, -0.5, -Math.PI / 2 - 0.4),
  odo: post(1.2, -1.2, 0.4),
  tib: post(1.9, -3.9, 1.2),
  tunnock: post(1.5, -6.6, 0.1),
  lovage: post(5.0, 1.5, -Math.PI / 2 + 0.35),
  comfit: post(2.7, 4.9, Math.PI - 0.5),
  clout: post(7.6, -5.6, -0.6),
  peg: post(4.2, -3.0, -2.2),
  wick: post(3.4, 1.7, -1.0),
  mump: post(-4.3, -5.8, 0.6, 0.4),
  crake: post(-1.9, 5.5, 0.3),
};

export function makeSoul(key: AnyKey, at: Post, act: SoulAct = 'stand'): Soul {
  return { id: idOf(key), key, name: nameOf(key), pos: v3(at.x, 0, at.z), vel: v3(), yaw: at.yaw, post: { ...at }, act: at.seat > 0 && act === 'stand' ? 'sit' : act, st: 0, to: null, eyes: null, hush: 0, has: null, busy: 0, stride: 0, trod: null, stuck: 0, turns: 0 };
}
export const faceFrom = (s: Soul, to: { x: number; z: number }): number => yawTo(s.pos, to);
export const apart = (s: Soul, to: { x: number; z: number }): number => flat(s.pos, to);
