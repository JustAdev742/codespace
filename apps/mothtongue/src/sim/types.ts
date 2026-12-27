import type { Fair } from './fair.ts';
import type { Craft } from './firsthand.ts';
import type { Country } from './country.ts';
import type { Mien } from './fire.ts';
import type { First, Part } from './first.ts';
import type { Lead } from './lead.ts';
import type { LoadId } from './load.ts';
import type { Past } from './past.ts';
import type { Pell } from './pell.ts';
import type { Reckoning } from './reckon.ts';
import type { Rng } from './rng.ts';
import type { Place } from './rooms.ts';
import type { Doing, Habit, Saying, ThingId } from './tale.ts';
import type { Pull } from './unravel.ts';
import type { Upland } from './gap.ts';
import type { Vec3 } from './vec.ts';

/** The whole game runs on this step. Slow motion scales the world's share of it, never the step itself. */
export const DT = 1 / 60;

export type PartId = 'head' | 'hands' | 'back' | 'feet' | 'shadow';
export type CryId = 'fire' | 'wings' | 'horns' | 'giant' | 'arms' | 'crows' | 'iron' | 'ghost' | 'water' | 'twin';

// ---------------------------------------------------------------- the world's furniture

interface PropBase {
  id: string;
  /** What people shout when this lines up. */
  cry: CryId;
  /** Which part of the hero it is mistaken for. */
  part: PartId;
  /** Lit, upright, roosting. A prop that is off lines up with nothing. */
  on: boolean;
  /** Can be kicked over by someone clever. */
  topples: boolean;
  /** Seconds until a prop that settles by itself comes back (crows). 0 when not waiting. */
  back: number;
  /** How much this one draws the eye tonight, when there are more line-ups than knots to show. */
  draw: number;
  /** The prop's own body, which must not count as blocking the view of itself. */
  solid: string | null;
}

/** Something standing on the ground behind the hero: a fire, a tree, a rack of scythes. */
export interface StandingProp extends PropBase {
  shape: 'standing';
  x: number;
  y: number;
  z: number;
  /** Half its width, and how high its useful part starts and stops, in metres above its foot. */
  half: number;
  y0: number;
  y1: number;
  /** How far in front of it a hero can stand and still be taken for it. */
  gap: readonly [number, number];
}

/** Something so far away that only its direction matters: the low moon. */
export interface SkyProp extends PropBase {
  shape: 'sky';
  az: number;
  el: number;
  /** Angular radius. */
  size: number;
}

/** A lantern on the ground that throws the hero's shadow up a wall. */
export interface ShadeProp extends PropBase {
  shape: 'shade';
  x: number;
  y: number;
  z: number;
  /** Middle of the lit wall, the way it faces, half its width and its height. */
  wall: { x: number; z: number; yaw: number; half: number; top: number };
}

/** Something across her shoulders, with the sun behind it. */
export interface BorneProp extends PropBase {
  shape: 'borne';
  /** Whoever has got it. */
  hero: number;
  x: number;
  y: number;
  z: number;
  /** How much of it there is to either side of her, and from how far off the ground to how far. */
  half: number;
  y0: number;
  y1: number;
  /** Where the light is, and how wide the glare of it. */
  az: number;
  glare: number;
  /** Any nearer than this and anybody can see what it is. */
  far: number;
}

/** Water lying about, or mist: something for her feet to be in, or to have right behind them. */
export interface PoolProp extends PropBase {
  shape: 'pool';
  x: number;
  y: number;
  z: number;
  /** Round when `r` is set, otherwise a turned box. */
  yaw: number;
  hx: number;
  hz: number;
  r: number;
  /** It comes up over her ankles. Otherwise she has to be stood on this side of it. */
  over: boolean;
}

export type Prop = StandingProp | SkyProp | ShadeProp | BorneProp | PoolProp;

/** Anything that stops feet or eyes. Round when `r` is set, otherwise a turned box. */
export interface Solid {
  id: string;
  x: number;
  z: number;
  yaw: number;
  hx: number;
  hz: number;
  r: number;
  y0: number;
  y1: number;
  /** Can be stood on. */
  stand: boolean;
  /** Stops people seeing past it. */
  blocks: boolean;
  /** Horns go straight through it. */
  breaks: boolean;
  /** Overhead: antlers snag under it, but it does not stop feet. */
  low: boolean;
}

// ---------------------------------------------------------------- what people think they saw

/** Anybody who could be looking at her: a recruit, or a child on a wall, or whoever she came with. */
export interface Eyes {
  id: number;
  name: string;
  pos: Vec3;
  yaw: number;
  /** How far off the ground they see from, if it isn't what most people do. */
  high?: number;
}

/** One thing a witness could mistake the hero for, from where they stand. */
export interface Sight {
  prop: string;
  cry: CryId;
  part: PartId;
  /** Degrees between perfect and what they see, and how many more it could take. */
  miss: number;
  slack: number;
  /** Metres from the witness to the hero. */
  dist: number;
}

/** A place where a misreading is possible. */
export interface Knot {
  id: number;
  prop: string;
  cry: CryId;
  part: PartId;
  pos: Vec3;
  /** The person whose eyes it was worked out from. */
  witness: number;
  score: number;
  /** A hero is close, so it stays put. */
  pinned: boolean;
  /** How long it has been without anybody who could see it. */
  blind: number;
  age: number;
}

export interface Belief {
  hero: number;
  cry: CryId;
  since: number;
  until: number;
  /** Who told them. Null for the one who saw it. */
  from: number | null;
}

// ---------------------------------------------------------------- people

export type PersonKind = 'recruit' | 'herald';

export type PersonState =
  | 'watch'
  | 'approach'
  | 'windup'
  | 'attack'
  | 'recover'
  | 'stagger'
  | 'down'
  | 'tossed'
  | 'awed'
  | 'shout'
  | 'believe'
  | 'errand'
  | 'fetch'
  | 'flee'
  | 'gone'
  | 'return'
  // the last man
  | 'beaten'
  | 'released'
  | 'cold'
  // and when he has got where he was going
  | 'puffed'
  | 'sat'
  // the Herald
  | 'enter'
  | 'stroll'
  | 'inhale'
  | 'proclaim'
  | 'silenced'
  | 'astonished'
  | 'leave'
  // somebody's other head
  | 'lent'
  // a queue that has at last been let through
  | 'file';

export type AttackKind = 'thrust' | 'sweep' | 'charge';
export type Weapon = 'fork' | 'rake' | 'billhook' | 'flail' | 'crook' | 'club' | 'horn';

export interface Person {
  id: number;
  name: string;
  kind: PersonKind;
  weapon: Weapon;
  armed: boolean;
  /** Where it is lying, if it was let go of. */
  lost: { x: number; z: number } | null;
  /** Whoever they are hiding behind. */
  behind: number | null;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  state: PersonState;
  /** Seconds in this state. */
  st: number;
  /** How long this state should last, when that varies. */
  hold: number;
  attack: AttackKind;
  /** Direction and progress of a blow already started. */
  aim: number;
  landed: boolean;
  /** Courage. At nothing, they run. */
  nerve: number;
  bold: number;
  belief: Belief | null;
  /** Cries this person has already fallen for tonight. */
  spent: CryId[];
  /** Where they like to stand, and when they may move again. */
  seat: { x: number; z: number } | null;
  settle: number;
  /** Hit freeze. */
  freeze: number;
  target: number;
  errand: string | null;
  /** How long they have been walking into something, and the way round it once they have noticed. */
  stuck: number;
  /** How far they have come since a foot last went down. */
  stride: number;
  round: { a: number; t: number } | null;
  /** Seconds before this person may speak again. */
  hush: number;
  /** Times the Herald has been silenced. */
  knocks: number;
  /** Something they still have to say back to somebody. */
  owes: string | null;
}

// ---------------------------------------------------------------- the hero

export type HeroState =
  | 'move'
  | 'air'
  | 'climb'
  | 'dodge'
  | 'strike'
  | 'ring'
  | 'stagger'
  | 'down'
  | 'rise'
  // while a Cry is true
  | 'cast'
  | 'charge'
  | 'burst'
  | 'snag'
  | 'pinned'
  // the last word
  | 'speak'
  // in front of everybody
  | 'held'
  | 'bow'
  | 'wedged'
  | 'sit'
  // with something in her arms, or having something done to her
  | 'lift'
  | 'lower'
  | 'toss'
  | 'tied'
  | 'utter'
  // over her shoulder
  | 'look'
  // both hands round her mouth
  | 'call'
  // holding something up, for somebody else to be thanked for
  | 'offer'
  // by the scruff
  | 'dangle';

/** What a player's hands are doing, however they are doing it. */
export interface Intent {
  /** Stick or keys, relative to the camera: x to the right, y away from it. Length up to 1. */
  mx: number;
  my: number;
  /** Which way the camera looks. */
  view: number;
  jump: boolean;
  dodge: boolean;
  strike: boolean;
  ring: boolean;
  glimpse: boolean;
}

export interface ActiveCry {
  id: CryId;
  since: number;
  shouter: number;
  prop: string;
  /** People believing right now, and the most there have been. */
  strength: number;
  peak: number;
  /** When belief can next jump. */
  next: number;
  /** For as long as it is still ringing in everybody's ears: a trumpet, or somebody eleven years old. From where, how far, and how fast. */
  loud: { from: number; pos: Vec3; reach: number; every: number; until: number } | null;
  /** How long anybody goes on believing it. */
  lasts: number;
}

export interface Ring {
  phase: 'swing' | 'hold';
  t: number;
  /** Knot being stood on, and where it is. */
  knot: number | null;
  to: Vec3 | null;
  from: Vec3;
  /** Seconds of movement since the clank. Enough of it breaks the pose. */
  drift: number;
}

export interface Hero {
  id: number;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  view: number;
  grounded: boolean;
  state: HeroState;
  st: number;
  combo: number;
  struck: number[];
  /** And whatever else that swing has been through: a lamp, a moth, a gate. */
  touched: string[];
  /** Five stitches hold the coat together. A blow takes one. */
  stitches: number;
  safe: number;
  freeze: number;
  falls: number;
  ring: Ring | null;
  ringWait: number;
  cry: ActiveCry | null;
  /** Where the Tongue lies when it is not in hand. */
  tongue: Vec3 | null;
  knots: Knot[];
  /** And the ones she can see that aren't for her. They are for whoever she came with, who can't. */
  frames: Knot[];
  /** Seconds until she has the breath to shout again, and until she next says which way. */
  hoarse: number;
  calls: number;
  /** What her face and hands are saying, since it is all they will let her say it with. */
  mien: { how: Mien; t: number; k: number } | null;
  /** Nobody is in a mood to be fooled again until this time. */
  shy: number;
  /** What this valley says she is, as much of it as has been sewn on yet. */
  said: Saying[];
  /** The end of the story they tell about her, if she has hold of it, and how far back she has pulled it. */
  pull: Pull | null;
  /** Seconds until something that has had a bucket of water over it is going again. */
  damp: number;
  /** The knot she was last on, and how long ago. A clank a stride late still counts. */
  onKnot: { id: number; ago: number } | null;
  /** Seconds each press is still remembered for. */
  want: { jump: number; dodge: number; strike: number; ring: number };
  held: { jump: boolean; dodge: boolean; strike: boolean; ring: boolean; glimpse: boolean };
  coyote: number;
  dodgeWait: number;
  castWait: number;
  /** Direction of a dodge, charge, climb or burst already started. */
  aim: number;
  climb: { from: Vec3; to: Vec3 } | null;
  /** The last dry place she stood. */
  dry: Vec3 | null;
  /** How long she has been pushing against the edge of something high. */
  edge: number;
  /** And how long she has been walking at the side of something low, and getting nowhere. */
  leant: number;
  moving: number;
  /** What she has got hold of, where she means to throw it, and how much of her is under water. */
  arms: LoadId | null;
  throwAt: Vec3 | null;
  deep: number;
  /** Nobody has hung the Tongue on her yet; or they have, and she isn't used to it. */
  bare: boolean;
  unused: number;
  /** How much of her there is. It is only ever less than one because somebody said so. */
  size: number;
  /** Something rude that enough people laughed at. */
  curse: { id: Rude; until: number } | null;
  /** Whoever is being the other half of her. */
  second: number | null;
  /** What she would be wearing, if she weren't standing next to somebody who has met her. */
  shed: Saying[] | null;
  /** How often she has stood there with her arm up and nobody could think of anything; and how often she has got out of the way. */
  did: { stood: number; rolled: number };
  /** For how much longer what she has instead of a head is on back to front. */
  giddy: number;
  /** What she has been shown how to do. */
  craft: Craft[];
}

/** Three things that he says to people. */
export type Rude = 'feet' | 'small' | 'spoon';

// ---------------------------------------------------------------- what happened

/** One true thing that was done, and who saw what. Tales, tapestries and endings read this. */
export interface Deed {
  at: number;
  hero: number;
  cry: CryId;
  part: PartId;
  prop: string;
  witness: number;
  witnessName: string;
  heroPos: Vec3;
  eye: Vec3;
  /** What it was called, if that isn't what it is usually called. */
  shout?: string;
  believed: number;
  routed: number;
}

export type Phase = 'home' | 'camp' | 'cornered' | 'fight' | 'last' | 'word' | 'after' | 'road' | 'pass' | 'stage' | 'fire' | 'gate' | 'town' | 'over';
export type Ending = 'told' | 'silent' | 'dead';

/** Travelling harm: a wave of flame, a wingbeat, a giant's fist. */
export interface Blow {
  id: number;
  hero: number;
  kind: 'wave' | 'gust' | 'stoop' | 'slam' | 'flurry' | 'peck' | 'downbeat' | 'stamp' | 'wail' | 'ripple' | 'both';
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Half angle of a cone, or PI for all round. */
  spread: number;
  reach: number;
  t: number;
  /** Seconds before it starts to bite, and how fast it travels after that. */
  delay: number;
  speed: number;
  power: number;
  toss: number;
  hit: number[];
  done: boolean;
}

export type SimEvent =
  | { type: 'say'; who: number; text: string; how: 'shout' | 'talk' | 'mutter' | 'hero' | 'sing'; /** Whoever else is saying it. */ with?: readonly number[]; /** Whose voice it was, before it was theirs. */ as?: number; /** What is usually said there, if there has been somebody before her and it isn’t any more. */ was?: string }
  | { type: 'clank'; hero: number; heard: number }
  | { type: 'pose'; hero: number; cry: CryId | null }
  | { type: 'fizzle'; hero: number; broke: boolean }
  | { type: 'cry'; hero: number; cry: CryId; shouter: number; prop: string }
  | { type: 'believe'; who: number; from: number | null; cry: CryId }
  | { type: 'doubt'; who: number; cry: CryId; told: boolean }
  | { type: 'cryEnd'; hero: number; cry: CryId }
  | { type: 'swing'; hero: number; combo: number }
  | { type: 'hit'; hero: number; who: number; heavy: boolean; x: number; y: number; z: number }
  | { type: 'whiff'; hero: number }
  | { type: 'raise'; hero: number }
  | { type: 'hurt'; hero: number; who: number }
  | { type: 'fall'; hero: number }
  | { type: 'rise'; hero: number }
  | { type: 'jump'; hero: number; big: boolean }
  | { type: 'land'; hero: number; speed: number }
  | { type: 'dodge'; hero: number }
  | { type: 'step'; who: 'hero' | 'person'; id: number }
  | { type: 'climb'; hero: number }
  | { type: 'power'; hero: number; cry: CryId; act: string }
  | { type: 'curse'; hero: number; id: Rude; on: boolean }
  /** Him, and what he has just done. */
  | { type: 'giant'; act: string; x?: number; z?: number; n?: number }
  | { type: 'settled'; how: string }
  | { type: 'shed'; hero: number; on: boolean; who: number }
  | { type: 'learns'; hero: number; who: number; craft: Craft }
  /** Something that will never be said of her again. */
  | { type: 'cut'; hero: number; who: number; thing: ThingId }
  | { type: 'duel'; act: string; hero?: number; who?: number; x?: number; z?: number; n?: number }
  /** What it comes to. */
  | { type: 'cost'; act: string; hero?: number; who?: number; part?: string; x?: number; z?: number; n?: number }
  | { type: 'hem'; act: string; n?: number }
  | { type: 'blow'; blow: number; who: number }
  | { type: 'slam'; hero: number; x: number; z: number; r: number }
  | { type: 'tell'; who: number; attack: AttackKind }
  | { type: 'lunge'; who: number; attack: AttackKind }
  | { type: 'thump'; who: number }
  /** All of them, together, one step nearer. */
  | { type: 'tramp'; n: number }
  | { type: 'jostle'; who: number; by: number }
  | { type: 'rout'; who: number; hero: number; left: number }
  | { type: 'topple'; prop: string; who: number | null }
  | { type: 'relight'; prop: string }
  | { type: 'burn'; prop: string }
  | { type: 'break'; solid: string }
  | { type: 'crows'; prop: string }
  | { type: 'drop'; hero: number }
  | { type: 'pickup'; hero: number }
  | { type: 'snag'; hero: number; how: 'horns' | 'crows' }
  | { type: 'gust'; x: number; z: number }
  | { type: 'herald'; act: 'enter' | 'inhale' | 'proclaim' | 'silenced' | 'astonished' | 'leave' }
  | { type: 'last'; who: number }
  | { type: 'beaten'; who: number }
  | { type: 'released'; who: number; spoken: boolean }
  | { type: 'moth'; who: number }
  /** The story has got to the next town. He hasn't. */
  | { type: 'heard' }
  | { type: 'unheard' }
  /** They have agreed on what to say. */
  | { type: 'home' }
  | { type: 'end'; ending: Ending }
  // ---- the road
  /** She has set off down it. */
  | { type: 'road' }
  | { type: 'gasp'; who: number }
  | { type: 'lamp'; stop: number; lit: boolean; hers: boolean }
  /** Somebody has started to tell it, and this is the word that changes it. */
  | { type: 'telling'; stop: number }
  | { type: 'retold'; stop: number; habit: Habit; did: Habit }
  | { type: 'lift'; stop: number | null }
  | { type: 'swat' }
  | { type: 'rung'; stop: number }
  // ---- a night with company
  /** Somebody has come over the wall. */
  | { type: 'pell'; act: 'over' | 'sit' | 'wall' | 'oh' | 'late' | 'shout' | 'down' }
  /** There are men, all of a sudden. */
  | { type: 'men' }
  /** Everybody has sat down. After that it is one stage of it after another. */
  | { type: 'fire'; act: 'sit' | 'saw' | 'open' | 'answer' | 'settle' | 'off' | 'sleep' | 'morning'; who: number }
  /** What she has done about it, and she has done it now. */
  | { type: 'mien'; hero: number; how: Mien }
  /** The word that changes it, with her sitting there. */
  | { type: 'spun'; hero: number; habit: Doing; did: Doing }
  /** That isn't how it went. */
  | { type: 'sworn'; hero: number }
  | { type: 'unsaid'; hero: number }
  /** Somebody has cupped their hands. */
  | { type: 'call'; hero: number; way: 'left' | 'right' | 'on' | 'back' | 'there' }
  // ---- the town
  /** In through the gate, with it or without it. */
  | { type: 'gate'; known: boolean }
  | { type: 'shade'; hero: number; part: PartId; thing: ThingId }
  | { type: 'become'; hero: number; part: PartId; thing: ThingId; n: number; of: number }
  | { type: 'named'; hero: number; name: string }
  | { type: 'mishap'; what: string; hero: number; x: number; z: number }
  | { type: 'heave'; hero: number; n: number }
  | { type: 'door'; act: 'jam' | 'free' | 'off' | 'weld' | 'leaf' | 'gilt' | 'shut' | 'through' }
  | { type: 'port'; how: ThingId }
  | { type: 'breakfast' }
  | { type: 'knock' }
  | { type: 'sit'; hero: number }
  // ---- the thread
  /** She has got hold of it, or let it go. */
  | { type: 'pull'; hero: number; on: boolean }
  /** And that is another mouth it has come out of: the last of them is nobody's but her own. */
  | { type: 'unwind'; hero: number; n: number; of: number }
  // ---- before any of it
  | { type: 'part'; part: Part }
  | { type: 'heft'; hero: number; what: LoadId }
  | { type: 'putdown'; hero: number; what: LoadId; x: number; y: number; z: number }
  | { type: 'clings'; hero: number }
  | { type: 'throw'; hero: number; what: LoadId }
  | { type: 'landed'; what: LoadId; x: number; y: number; z: number; hard: number }
  /** The wedge has gone in as far as that. */
  | { type: 'wedge'; n: number }
  | { type: 'hen'; act: 'roof' | 'in' | 'cross' }
  /** Somebody has stopped, half way through something. */
  | { type: 'pause'; who: number }
  | { type: 'tied'; hero: number }
  | { type: 'shove'; hero: number }
  /** The tune has stopped. */
  | { type: 'hush' }
  /** She has been asked where she is from. */
  | { type: 'utter'; hero: number }
  | { type: 'splash'; x: number; z: number; big: boolean }
  | { type: 'tip' }
  /** For as long as it takes to blink. */
  | { type: 'sight'; hero: number; who: number; cry: CryId }
  | { type: 'unsee'; hero: number };

export interface World {
  seed: number;
  rng: Rng;
  /** Steps taken, and seconds of the world's own time (which slows while a pose is held). */
  clock: number;
  t: number;
  pace: number;
  /** The curtain is up and nobody has started yet. */
  waiting: boolean;
  phase: Phase;
  phaseT: number;
  ending: Ending | null;
  heroes: Hero[];
  people: Person[];
  props: Prop[];
  solids: Solid[];
  blows: Blow[];
  /** Fires the hero's own flames have started. */
  burning: { prop: string; until: number }[];
  ground: (x: number, z: number) => number;
  radius: number;
  gate: { x: number; z: number };
  /** From the gate to the next town. */
  road: readonly { readonly x: number; readonly z: number }[];
  wind: { x: number; z: number; t: number; next: number; strength: number };
  cries: number;
  heraldDue: number;
  /** The crowd is wise to a Tongue that rings for nothing. */
  dull: number;
  /** How long the hero has stood over the last man without doing anything. */
  still: number;
  /** When there turned out to be only the two of them, and they had both noticed. Less than nothing until then. */
  faced: number;
  /** When someone may next start a blow. */
  nextBlow: number;
  nextKnots: number;
  nextTalk: number;
  /** When somebody in the crowd may next pass it on out loud. The rest of them just gasp. */
  nextWord: number;
  record: Deed[];
  /** Whoever does the talking once she is down for good. */
  mourners: number[];
  /** Everything there is past the gate. Null, and there is only the field. */
  country: Country | null;
  /** And everything there was before any of it. Null, once there isn't. */
  first: First | null;
  /** The way to whatever is next, for anybody who has lost it. */
  lead: Lead;
  /** Whoever does the shouting, when there is nobody else. */
  pell: Pell | null;
  /** The pass, and him in it, and three houses. Null, and she isn't there. */
  upland: Upland | null;
  /** Low Carding, on a market day, and somebody else being her in the middle of it. */
  fair: Fair | null;
  /** How far anybody can go, where it isn't a field or a road or a hill with a village on it. */
  place: Place | null;
  /** Somebody else being her. Nobody is playing them. */
  rival: Hero | null;
  /** What all of it comes to. */
  cost: Reckoning | null;
  /** Whoever there was before her, the last of them last. There needn't have been anybody. */
  past: readonly Past[];
  used: Set<string>;
  ids: number;
  events: SimEvent[];
}
