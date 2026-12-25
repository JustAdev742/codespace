// What there is to hear once she is out of the field: a night with a river in it, six people who can't keep
// anything to themselves, a morning, and a town that is singing about somebody.

import { lampAt, soul, type Country } from '../sim/country.ts';
import { has } from '../sim/legend.ts';
import { offRiver, riverHalf } from '../sim/lie.ts';
import { ROAD } from '../sim/place.ts';
import { strongest } from '../sim/sayings.ts';
import { FIRST_SOUL, HOME, SOUL_KEYS, duchessOf, type SoulKey, type Stop } from '../sim/souls.ts';
import type { Detail, Tale, ThingId } from '../sim/tale.ts';
import { TURNING, songOf } from '../sim/town.ts';
import type { Hero, SimEvent, World } from '../sim/types.ts';
import { FILM, type Pull } from '../sim/unravel.ts';
import { BRIDGE, DOCK, GATE, PORT, ROOM, SINGING, inDock, inTown, quayAt, toTown, wet } from '../sim/valley.ts';
import { clamp, flat, offWay, smooth } from '../sim/vec.ts';
import type { Band } from './band.ts';
import { lineIn, type SungLine } from './chorus.ts';
import type { Ears } from './ears.ts';
import { LEAD } from './song.ts';
import type { Name } from './sounds.ts';
import { EIGHTH, type Verse } from './tune.ts';

type At = { x: number; z: number };
type Bit = readonly [name: Name, gain: number, rate: number, wait?: number];

const PORT_AT = inTown(PORT.u, (PORT.v0 + PORT.v1) / 2);
const GATE_AT = inTown(GATE.u, GATE.v);
const SQUARE_AT = inTown(0, -0.5);

const verse = (d: Pick<Detail, 'thing' | 'mood' | 'size'>): Verse => ({ thing: d.thing, mood: d.mood, size: d.size });
const inOrder = (t: Tale | null): Verse[] => (t ? strongest(t.details).map(verse) : []);

/** Whatever it is, arriving. */
const COMES: Record<ThingId, readonly Bit[]> = {
  goat: [['thock', 0.6, 1.1]],
  bull: [['thock', 0.95, 0.8], ['snort', 0.7, 0.9, 0.35]],
  king: [['thock', 0.5, 0.95], ['horn', 0.42, 0.9, 0.1]],
  arms: [['slashes', 0.6, 0.9], ['cloth', 0.6, 0.8, 0.1]],
  grip: [['creak', 0.9, 0.7], ['snap', 0.6, 0.5, 0.2]],
  hot: [['hiss', 0.8, 1], ['fwoomp', 0.4, 1.4]],
  fire: [['flame', 0.8, 1], ['fwoomp', 0.7, 1]],
  wings: [['lift', 0.9, 0.9], ['wing', 0.7, 0.9, 0.5]],
  // It has a bell in it. It is that sort of bell.
  church: [['boom', 0.7, 0.75], ['clank', 0.62, 0.55, 0.05]],
  river: [['splash', 0.5, 1.05], ['gurgle', 0.4, 1.2, 0.3]],
  strides: [['creak', 0.7, 1.2], ['swing', 0.9, 0.5, 0.1]],
  hooves: [['clop', 0.9, 1], ['clop', 0.8, 1.08, 0.25], ['clop', 0.7, 0.95, 0.5]],
  giant: [['boom', 0.95, 0.75]],
  crows: [['birds', 0.8, 1], ['caw', 0.55, 1, 0.3]],
  unseen: [['puff', 0.7, 0.9]],
  twin: [['cloth', 0.7, 0.9], ['thock', 0.5, 1.25, 0.15]],
  turnip: [['squash', 0.8, 0.8], ['fwoomp', 0.35, 1.5, 0.25]],
  honest: [['puff', 0.5, 1.4], ['tink', 0.5, 0.8, 0.1]],
  green: [['straws', 0.7, 1.1], ['creak', 0.4, 1.4, 0.15]],
  gold: [['chain', 0.5, 1.5], ['tink', 0.6, 1.2, 0.1]],
  pinch: [['spoons', 0.9, 1], ['tink', 0.6, 1.1, 0.2]],
  iron: [['iron', 0.9, 0.8], ['slam', 0.6, 0.7, 0.05]],
  tail: [['sheet', 0.8, 1.15], ['swing', 0.5, 0.9, 0.1]],
  rain: [['boom', 0.5, 1.3], ['splash', 0.45, 1.35, 0.3]],
  ghost: [['puff', 0.8, 0.7], ['lift', 0.4, 0.6, 0.1]],
  frost: [['splinter', 0.35, 1.7], ['tink', 0.5, 1.5, 0.1]],
  dance: [['clop', 0.6, 1.4], ['clop', 0.6, 1.5, 0.14], ['clop', 0.7, 1.3, 0.42]],
  dead: [['boom', 0.75, 0.6], ['dum', 0.7, 0.7, 0.4]],
  night: [['lift', 0.6, 0.5], ['owl', 0.45, 1, 0.5]],
  wolf: [['snort', 0.9, 0.55], ['snap', 0.6, 0.8, 0.35]],
};
/** What a water-gate says to each of them. */
const OPENS: Partial<Record<ThingId, readonly Bit[]>> = {
  goat: [['heavy', 1.2, 0.9], ['chain', 0.95, 1, 0.25]],
  bull: [['heavy', 1.5, 0.75], ['chain', 1, 1, 0.2]],
  king: [['heave', 0.6, 0.8, 0.2], ['heave', 0.6, 0.72, 0.9], ['chain', 0.95, 0.95, 0.3]],
  arms: [['slashes', 0.6, 0.9], ['chain', 1, 1.12, 0.25]],
  grip: [['creak', 0.8, 0.7], ['heave', 0.6, 0.8, 0.5], ['chain', 0.95, 0.95, 0.3]],
  hot: [['hiss', 1, 0.8], ['hiss', 0.8, 0.7, 0.4], ['chain', 0.95, 1, 0.45]],
  fire: [['fwoomp', 0.9, 1], ['hiss', 0.8, 0.8, 0.3], ['chain', 0.95, 1, 0.45]],
  church: [['slam', 1, 0.7], ['chain', 1, 0.95, 0.25]],
  hooves: [['clop', 1, 0.9], ['heavy', 1.1, 1, 0.1], ['chain', 0.95, 1, 0.3]],
  giant: [['boom', 1.1, 0.8], ['chain', 1, 0.9, 0.3]],
  unseen: [['puff', 0.5, 0.8], ['chain', 0.95, 1, 0.4]],
  wings: [['wing', 0.8, 1], ['bench', 0.7, 0.9, 0.7]],
  strides: [['swing', 0.8, 0.5], ['bench', 0.8, 0.8, 0.5]],
  river: [['gurgle', 0.8, 1], ['aground', 0.6, 1.15, 0.6]],
  crows: [['birds', 0.8, 1], ['peck', 0.7, 1, 0.6]],
  twin: [['heave', 0.6, 0.9], ['heave', 0.6, 1.1, 0.3], ['chain', 0.95, 1, 0.4]],
  turnip: [['squash', 0.9, 0.7], ['chain', 0.95, 1, 0.3]],
  honest: [['iron', 0.7, 1.1], ['chain', 0.9, 1.05, 0.5]],
  green: [['creak', 0.8, 1.1], ['straws', 0.9, 0.9, 0.2], ['chain', 0.9, 0.95, 0.5]],
  gold: [['strain', 0.9, 0.9], ['chain', 0.95, 1.1, 0.4]],
  pinch: [['spoons', 0.7, 1.1], ['iron', 0.7, 1.2, 0.3], ['chain', 0.9, 1.05, 0.6]],
  iron: [['slam', 1, 0.7], ['iron', 0.9, 0.7, 0.05], ['chain', 1, 0.95, 0.3]],
  tail: [['heavy', 1.1, 1], ['sheet', 0.8, 1, 0.1], ['chain', 0.95, 1, 0.3]],
  rain: [['gurgle', 1, 0.9], ['splash', 0.8, 0.9, 0.3], ['chain', 0.9, 0.95, 0.5]],
  ghost: [['puff', 0.8, 0.7], ['bench', 0.6, 0.9, 0.7]],
  frost: [['splinter', 0.9, 1.4], ['crash', 0.5, 1.3, 0.1], ['chain', 0.9, 1.1, 0.3]],
  dance: [['claps', 0.7, 1], ['clop', 0.8, 1, 0.2], ['chain', 0.95, 1, 0.5]],
  dead: [['dum', 0.8, 0.7], ['chain', 0.8, 0.85, 0.5]],
  night: [['owl', 0.5, 1], ['chain', 0.7, 0.85, 0.6]],
  wolf: [['snort', 1, 0.55], ['splinter', 0.9, 0.9, 0.2], ['chain', 1, 1, 0.4]],
};
const MISHAPS: Record<string, readonly Bit[]> = {
  line: [['snap', 0.9, 0.6], ['sheet', 0.95, 1, 0.08]],
  lineburn: [['fwoomp', 0.95, 1.1], ['sheet', 0.6, 0.9, 0.2]],
  cart: [['straws', 1, 1]],
  well: [['gurgle', 1, 1]],
  landing: [['splinter', 1, 0.8], ['crash', 0.9, 0.8, 0.1], ['splash', 1, 0.9, 0.4]],
  slip: [['clop', 0.8, 1.3], ['clop', 0.8, 1.2, 0.07], ['clop', 0.9, 1.35, 0.15], ['land', 0.8, 0.9, 0.42]],
  hands: [['snap', 0.8, 0.8], ['cloth', 0.6, 1.3, 0.04]],
  douse: [['douse', 1.1, 1]],
  aground: [['aground', 1, 1]],
  floor: [['crash', 1, 0.7], ['boom', 0.6, 0.9]],
  plates: [['crocks', 1, 1], ['clop', 0.8, 1.2, 0.1], ['crocks', 0.7, 1.1, 0.5]],
  kettle: [['crocks', 0.6, 0.6], ['hiss', 1, 1, 0.12], ['splash', 0.5, 1.2, 0.1]],
  splash: [['splash', 1.1, 1]],
};

export class Abroad {
  private readonly ears: Ears;
  /** Whoever is in the inn. They have their own idea of when to start. */
  readonly inn: Band;
  private opened = false;
  private turning = false;
  private flutter = 0;
  private bleat = 5;
  private spoon = 0;
  private stitch = -1;
  private fed = -99;
  /** Where the song has got to, so that nobody has to start again when somebody comes to listen. */
  private asked = '';
  private pulled: Pull | null = null;
  private stops: (() => void)[] = [];
  private readonly gaits = new Map<number, { x: number; z: number; d: number }>();

  constructor(ears: Ears, inn: Band) {
    this.ears = ears;
    this.inn = inn;
  }

  again(): void {
    const { ears } = this;
    this.inn.hush(ears.now);
    this.inn.heat = 0;
    this.opened = this.turning = false;
    this.asked = '';
    this.fed = -99;
    this.letGo();
    this.gaits.clear();
  }

  // ------------------------------------------------------------------ feet

  /** What there is under somebody. */
  private under(p: { x: number; y: number; z: number }): { name: Name; gain: number } {
    if (wet(p.x, p.z) && p.y < -7.2) return { name: 'plash', gain: 0.4 };
    const { u, v } = toTown(p.x, p.z);
    if (u > -22 && u < 13 && v < GATE.v + 0.8 && v > -15) {
      if (u > ROOM.u0 && v > ROOM.v0 && v < ROOM.v1) return { name: 'board', gain: 0.4 };
      if (inDock(u, v) && v < DOCK.v0 + DOCK.landing) return { name: 'board', gain: 0.42 };
      if (u > quayAt(v) - 0.6) return { name: 'cobble', gain: 0.32 };
    }
    if (flat(p, BRIDGE) < BRIDGE.reach) return { name: 'cobble', gain: 0.3 };
    return offWay(ROAD, p.x, p.z).d < 1.9 ? { name: 'dirt', gain: 0.34 } : { name: 'step', gain: 0.2 };
  }

  /** Hers, and then whoever's. */
  foot(h: Hero): void {
    const { ears } = this;
    const on = this.under(h.pos);
    const rate = 0.95 + 0.1 * Math.abs(Math.sin(ears.now * 7.3));
    if (has(h, 'hooves')) ears.start('clop', { gain: on.name === 'cobble' ? 0.6 : on.name === 'board' ? 0.55 : 0.3, rate: rate * (on.name === 'board' ? 0.86 : 1), low: on.name === 'dirt' ? 1600 : 12000 });
    else ears.start(on.name, { gain: on.gain, rate });
    // Wherever she goes, it is just behind.
    if (has(h, 'river')) ears.start('plash', { gain: 0.2, rate: 1.15 });
    if (has(h, 'dance')) ears.start('clop', { gain: 0.34, rate: rate * 1.42 });
    if (has(h, 'iron')) ears.start('iron', { gain: 0.28, rate: 0.72 });
    if (has(h, 'pinch')) ears.start('spoons', { gain: 0.16, rate: 1.25 });
    if (has(h, 'frost')) ears.start('splinter', { gain: 0.09, rate: 2.1 });
    if (has(h, 'strides')) ears.start('swing', { n: 2, gain: 0.24, rate: 0.55 });
    if (has(h, 'giant')) ears.start('boom', { gain: 0.13, rate: 0.7 });
    if (has(h, 'church')) ears.start('creak', { gain: 0.13, rate: 0.7 });
  }
  /** Anybody else who is going anywhere. */
  tread(p: { x: number; y: number; z: number }, rate: number): void {
    const on = this.under(p);
    this.ears.there(on.name, p, on.gain * 1.1, { carry: 4, rate, echo: 0 });
  }

  private walkers(world: World, c: Country): void {
    const h = world.heroes[0] as Hero;
    for (const s of c.souls) {
      const g = this.gaits.get(s.id);
      if (!g) {
        this.gaits.set(s.id, { x: s.pos.x, z: s.pos.z, d: 0 });
        continue;
      }
      const d = Math.hypot(s.pos.x - g.x, s.pos.z - g.z);
      g.x = s.pos.x;
      g.z = s.pos.z;
      if (d > 1 || s.act === 'gone') continue;
      g.d += d;
      if (g.d < 0.72) continue;
      g.d = 0;
      if (flat(s.pos, h.pos) < 10) this.tread(s.pos, 0.94 + 0.05 * (s.id % 5));
    }
  }

  // ------------------------------------------------------------------ what happens

  private bits(list: readonly Bit[], at: At | null, gain = 1, carry = 11): void {
    for (const [name, g, rate, wait] of list) {
      const n = name === 'horn' ? 0 : undefined;
      const long = name === 'horn' ? 0.7 : undefined;
      if (at) this.ears.there(name, at, g * gain, { rate, wait, carry, echo: 0.25, n, long });
      else this.ears.start(name, { gain: g * gain, rate, wait, echo: 0.2, n, long });
    }
  }
  /** A few of them, taking it in before anybody has told their face. */
  private gasps(c: Country, at: At, n: number, wait: number): void {
    c.souls
      .filter((s) => s.act !== 'gone' && flat(s.pos, at) < 12)
      .sort((a, b) => flat(a.pos, at) - flat(b.pos, at))
      .slice(0, n)
      .forEach((s, i) => this.ears.there('gaspOne', s.pos, 0.7, { n: s.id - 100, wait: wait + i * 0.13 + 0.05 * (s.id % 3), bus: 'voice', carry: 8 }));
  }

  /** Whether it was anything to do with out here. */
  event(world: World, e: SimEvent): void {
    const c = world.country;
    if (!c) return;
    const { ears, inn } = this;
    const { band, now } = ears;
    const h = world.heroes['hero' in e && typeof e.hero === 'number' ? e.hero : 0] ?? (world.heroes[0] as Hero);
    const lampOf = (i: number): At => lampAt(i, c.stops);
    switch (e.type) {
      case 'lamp': {
        const at = lampOf(e.stop);
        if (e.hers) ears.there('stick', at, 0.7, { rate: 1.3, carry: 8 });
        if (e.lit) ears.there('fwoomp', at, 0.5, { rate: 1.6, wait: 0.12, carry: 7 });
        else ears.there('puff', at, 0.75, { wait: e.hers ? 0.06 : 0, carry: 8 });
        break;
      }
      case 'telling': {
        const s = ears.spot(lampOf(e.stop).x, lampOf(e.stop).z, 11);
        ears.there('cloth', lampOf(e.stop), 0.4, { carry: 8, rate: 0.9 });
        band.lean(now + 0.25, (c.stops[e.stop] as Stop).habit, s.gain, s.pan);
        break;
      }
      case 'retold': {
        const s = ears.spot(lampOf(e.stop).x, lampOf(e.stop).z, 12);
        const t = c.tale?.tellings.at(-1);
        if (!t) break;
        const [was, is] = [t.was >= 0 ? t.before[t.was] : t.before[0], t.now >= 0 ? t.after[t.now] : t.after[0]];
        ears.there('sew', lampOf(e.stop), 0.5, { carry: 9, bus: 'near' });
        // They all have to have taken it in first.
        band.retell(now + 0.12, e.habit, e.did, was ? verse(was) : null, is ? verse(is) : null, s.gain * 1.35, s.pan);
        break;
      }
      case 'lift': {
        const m = c.moth?.pos ?? h.pos;
        ears.there('flutter', m, 0.75, { carry: 9, bus: 'near' });
        const [top] = inOrder(c.tale);
        const s = ears.spot(m.x, m.z, 12);
        if (top) band.flit(now + 0.15, top, s.gain, s.pan);
        break;
      }
      case 'swat': {
        const m = c.moth?.pos ?? h.pos;
        const s = ears.spot(m.x, m.z, 12);
        ears.there('hit', m, 0.55, { rate: 1.5, carry: 9 });
        ears.there('flutter', m, 0.9, { carry: 9, rate: 1.3, bus: 'near' });
        band.swat(now, s.gain, s.pan);
        break;
      }
      case 'rung':
        this.gasps(c, lampOf(e.stop), 2, 0.1);
        break;
      case 'shade': {
        const v = this.turningInto(c, e.thing);
        inn.hush(now);
        band.omen(now, v);
        ears.start('swing', { n: 2, gain: 0.5, rate: 0.42, echo: 0.3 });
        ears.start('cloth', { gain: 0.45, rate: 0.6, wait: 0.2 });
        this.gasps(c, h.pos, 3, 0.22);
        break;
      }
      case 'become': {
        band.become(now, this.turningInto(c, e.thing), e.n, e.of);
        ears.start('sewing', { gain: 0.42, bus: 'near' });
        ears.start('rip', { gain: 0.3, rate: 0.8, bus: 'near' });
        this.bits(COMES[e.thing], h.pos);
        ears.there(e.n === e.of - 1 && c.town.becoming?.said[0]?.mood !== 'sour' ? 'cheers' : 'oohs', SQUARE_AT, 0.3 + (0.3 * (e.n + 1)) / e.of, { wait: 0.35, carry: 14, bus: 'voice', echo: 0.25 });
        break;
      }
      case 'named':
        // They have all known that all along.
        if (this.sour(c)) {
          ears.there('slam', inTown(5.6, 2.6), 0.4, { wait: 1.7, carry: 10, rate: 1.3 });
          ears.there('slam', inTown(-2.4, -7.4), 0.4, { wait: 2.05, carry: 10, rate: 1.15 });
        } else ears.there('laughs', SQUARE_AT, 0.3, { wait: 1.6, carry: 12, bus: 'voice' });
        break;
      case 'mishap':
        this.bits(MISHAPS[e.what] ?? [['land', 0.7, 0.9]], e);
        if (e.what === 'cart' && c.town.cart.how === 'burning') this.bits([['fwoomp', 1, 0.9, 0.1], ['flame', 0.8, 1, 0.3]], e);
        if (e.what === 'slip' || e.what === 'douse' || e.what === 'line') ears.there('laughs', SQUARE_AT, 0.42, { wait: 0.7, carry: 12, bus: 'voice' });
        else if (e.what !== 'hands' && e.what !== 'well') this.gasps(c, e, 3, 0.2);
        break;
      case 'heave':
        ears.start('strain', { n: Math.min(3, Math.max(0, e.n - 1)), gain: 0.85, echo: 0.12 });
        ears.start('huff', { gain: 0.5, bus: 'near' });
        break;
      case 'door':
        this.door(e.act, h);
        break;
      case 'port':
        this.bits(OPENS[e.how] ?? [['chain', 1, 1]], PORT_AT, 1, 14);
        break;
      case 'breakfast':
        ears.there('cheers', SQUARE_AT, 0.85, { carry: 14, bus: 'voice', echo: 0.3 });
        ears.there('cheers', SQUARE_AT, 0.5, { carry: 14, bus: 'voice', wait: 1.1, rate: 1.05, echo: 0.3 });
        // Somebody has wedged the inn door open with a loaf.
        this.fed = now;
        break;
      case 'shed':
        // Like a coat. There is somebody indoors who isn't having any of it.
        ears.start('cloth', { gain: 0.6, rate: e.on ? 0.95 : 0.62, bus: 'near' });
        ears.start(e.on ? 'sew' : 'linen', { gain: 0.42, wait: 0.12, bus: 'near' });
        break;
      case 'learns':
        band.plain(now + 0.5);
        break;
      case 'cut':
        ears.start('snip', { gain: 0.95, wait: 0.34, bus: 'near' });
        ears.start('linenOut', { gain: 0.2, wait: 0.5, rate: 1.2, bus: 'near' });
        ears.start('flutter', { gain: 0.5, wait: 0.75, bus: 'near', echo: 0.2 });
        break;
      case 'knock':
        ears.there('knuckles', SINGING, 0.95, { carry: 10, echo: 0.2 });
        inn.hush(now);
        break;
      case 'sit':
        ears.start('bench', { gain: 0.6 });
        // At one place she has breakfast at, there is something to be seen to first.
        this.spoon = c.town.visit ? Infinity : now + 1.3;
        break;
      case 'pull':
        if (e.on && h.pull) this.pull(h.pull);
        else this.letGo(true);
        break;
      case 'unwind':
        if (this.pulled) this.unwind(world, this.pulled, e.n, e.of);
        break;
      default:
    }
  }

  private turningInto(c: Country, thing: ThingId): Verse {
    const s = c.town.becoming?.said.find((d) => d.thing === thing);
    return s ? verse(s) : { thing, mood: 'plain', size: 2 };
  }
  private sour(c: Country): boolean {
    return c.town.becoming?.said[0]?.mood === 'sour';
  }

  private door(act: string, h: Hero): void {
    const { ears } = this;
    switch (act) {
      case 'jam':
        this.bits([['wedge', 1, 1], ['ugh', 0.5, 1, 0.05], ['crocks', 0.3, 1.1, 0.12]], null);
        break;
      case 'free':
        this.bits([['pop', 1, 1], ['ugh', 0.4, 1.1, 0.06]], null);
        ears.there('laughs', SQUARE_AT, 0.5, { wait: 0.45, carry: 12, bus: 'voice' });
        break;
      case 'off':
        this.bits([['splinter', 0.8, 0.9], ['creak', 0.8, 0.7], ['slam', 0.5, 1.2, 0.3]], null);
        break;
      case 'weld':
        this.bits([['hiss', 1, 1], ['hiss', 0.6, 0.8, 0.2], ['ugh', 0.6, 1, 0.05]], null);
        break;
      case 'leaf':
        this.bits([['creak', 0.8, 1.2], ['straws', 0.8, 1.1, 0.15], ['ugh', 0.5, 1.1, 0.3]], null);
        break;
      case 'gilt':
        this.bits([['chain', 0.6, 1.5], ['iron', 0.7, 1.3, 0.1], ['ugh', 0.5, 1.1, 0.3]], null);
        break;
      case 'shut':
        this.bits([['slam', 0.95, 1]], h.pos);
        break;
      default:
        // In at the front and out at the back.
        this.bits([['swing', 0.9, 0.55], ['crocks', 0.7, 1.1, 0.16], ['slam', 0.7, 1, 0.34], ['birds', 0.3, 1.6, 0.6]], h.pos);
    }
  }

  // ------------------------------------------------------------------ pulling the thread

  private pull(p: Pull): void {
    const { ears } = this;
    this.pulled = p;
    this.inn.hush(ears.now);
    ears.band.hush(ears.now);
    this.keep(ears.start('tighten', { gain: 0.42, bus: 'near', echo: 0.1 }));
    this.keep(ears.start('linenIn', { gain: 0.3, rate: 0.9, bus: 'near' }));
    // What they believe, for a bar and a half, and it is already going the wrong way.
    this.wind(0.35);
    const top = strongest(p.reel.believed.details)[0];
    if (top) ears.band.back(ears.now + 0.4, verse(top), FILM.town - 0.4, 0.8);
  }
  private keep(stop: (() => void) | null): void {
    if (stop) this.stops.push(stop);
  }
  /** Two rollers, and a handle that wants oiling. */
  private wind(gain: number): void {
    const { ears } = this;
    this.keep(ears.start('cloth', { gain: gain * 0.9, rate: 0.7, bus: 'near' }));
    for (let i = 0; i < 4; i++) this.keep(ears.start('spoons', { gain: gain * 0.35, rate: 0.55, wait: 0.02 + i * 0.14, bus: 'near' }));
  }

  private unwind(world: World, p: Pull, n: number, of: number): void {
    const { ears } = this;
    const { band, now } = ears;
    if (n < of) {
      const u = p.reel.undoings[n - 1];
      if (!u) return;
      this.wind(0.4);
      const by = soulId(u.telling.teller);
      // They say it, and it goes back in.
      this.keep(ears.voice(by, u.line, 'talk', { wait: 0.3, gain: 0.34, low: 3800, echo: 0.3 }));
      this.keep(ears.voice(by, u.line, 'talk', { wait: FILM.undoes, gain: 0.26, rate: 1.7, low: 5000, echo: 0.3, turned: true }));
      this.keep(ears.start('rip', { gain: 0.34, wait: FILM.undoes, bus: 'near' }));
      this.keep(ears.start('snap', { gain: 0.45, wait: FILM.undone, rate: 0.8, bus: 'near' }));
      const top = strongest(u.is.details)[0];
      if (top) band.back(now + 0.1, verse(top), FILM.telling - 0.15, 0.85);
      return;
    }
    // Nothing at all, and then somebody screaming, a long way off and a long time ago.
    band.hush(now);
    this.wind(0.3);
    p.reel.sights.forEach((s, i) => {
      const who = world.people.find((q) => q.name === s.who);
      if (s.shout && who) this.keep(ears.voice(who.id, s.shout, 'scream', { wait: FILM.parts - 0.5 + i * 0.45, gain: 0.3, low: 1500, echo: 0.9 }));
    });
    this.keep(ears.start('rip', { gain: 0.4, wait: FILM.parts, bus: 'near', echo: 0.2 }));
    band.plain(now + FILM.parted);
  }

  private letGo(heard = false): void {
    for (const s of this.stops) s();
    this.stops = [];
    if (!this.pulled) return;
    this.pulled = null;
    const { ears } = this;
    if (!heard) return;
    ears.band.hush(ears.now);
    ears.start('linenOut', { gain: 0.3, bus: 'near' });
    ears.start('snap', { gain: 0.35, rate: 0.7, bus: 'near' });
  }
  /** She is somewhere there isn't any weather. */
  get inside(): boolean {
    return this.pulled !== null;
  }

  // ------------------------------------------------------------------ the inn

  /** One line of it, out loud, with everybody on the same word. */
  sung(world: World, text: string): void {
    const { ears, inn } = this;
    const at = lineIn(songOf(world), text);
    if (!at) return;
    const beat = ears.now + LEAD * EIGHTH;
    const bar = at.verse * 4 + at.line.half * 2;
    // If they are in the middle of it already, they are in the right place.
    if (inn.scene !== 'inn' || Math.abs(inn.whereIs(beat) - bar) > 0.02) inn.inn(beat, this.verses(world), bar);
    ears.chorus(at.line, 1.15);
  }
  private verses(world: World): Verse[] {
    return songOf(world).flatMap((v) => (v.thing === null ? [] : [{ thing: v.thing, mood: v.mood, size: v.size }]));
  }

  // ------------------------------------------------------------------ all the time

  /** Whoever is standing about in the square talking, if there is a square yet, and how loudly. */
  crowd(world: World): (At & { gain: number }) | null {
    const c = world.country;
    if (!c?.open || world.phase === 'after') return null;
    const many = Math.min(1, c.town.here.length / 6);
    // They stop when she comes in, and it is a while before they think of anything else.
    const talk = world.phase === 'gate' || this.inside ? 0 : world.phase === 'town' ? 0.05 * smooth((world.phaseT - 2) / 5) : 0.1;
    return { ...SQUARE_AT, gain: many * talk };
  }

  update(world: World, dt: number, quiet: number, pace: number): void {
    const c = world.country;
    const { ears, inn } = this;
    const { now } = ears;
    const h = world.heroes[0];
    if (!c || !h) return;
    const out = c.open ? 1 : 0;
    const film = this.inside;
    const sun = smooth((c.day - 0.3) / 0.6);

    // The river: on whichever side of her it is, and however far off its edge is.
    const dawn = out * 0.17 * sun * quiet * (film ? 0 : 1);
    if (world.upland) {
      // There isn't one, on that side of the hill.
      for (const name of ['river', 'frogs'] as const) ears.hold(ears.loop(name, name, 0, 'world'), 0, 0, 1);
      ears.hold(ears.loop('dawn', 'dawn', 0, 'world'), dawn, 0.25, 1, 0.8);
      return;
    }
    const off = offRiver(h.pos.x, h.pos.z);
    const edge = Math.max(0, off - riverHalf(h.pos.x));
    const [gx, gz] = [offRiver(h.pos.x + 1, h.pos.z) - offRiver(h.pos.x - 1, h.pos.z), offRiver(h.pos.x, h.pos.z + 1) - offRiver(h.pos.x, h.pos.z - 1)];
    const g = Math.hypot(gx, gz) || 1;
    const water = ears.spot(h.pos.x - (gx / g) * (edge + 2), h.pos.z - (gz / g) * (edge + 2), 11);
    ears.hold(ears.loop('river', 'river', 0, 'world'), out * 0.3 * water.gain * quiet, water.pan * 0.7, 0.6 + 0.4 * pace, 0.4);
    ears.hold(ears.loop('frogs', 'frogs', 0, 'world'), out * 0.14 * water.gain * (1 - sun) * quiet, water.pan, 1, 0.6);
    ears.hold(ears.loop('dawn', 'dawn', 0, 'world'), dawn, 0.25, 1, 0.8);

    if (out && c.moth && c.moth.mode !== 'in' && quiet === 1) {
      this.flutter -= dt * pace;
      if (this.flutter < 0 && flat(c.moth.pos, h.pos) < 13) {
        this.flutter = 0.42;
        ears.there('flutter', c.moth.pos, 0.26, { carry: 5, bus: 'near', rate: 1.05, echo: 0 });
      }
    }
    if (quiet < 1 || film) {
      if (inn.scene !== 'off') inn.hush(now);
      ears.door(0, 900, 0);
      ears.hold(ears.loop('snug', 'snug', 0, 'inn'), 0, 0, 1);
      return;
    }
    if (!out) return;
    this.walkers(world, c);

    // Mump's sheep, who has heard it.
    this.bleat -= dt;
    if (this.bleat < 0) {
      this.bleat = 7 + 6 * Math.abs(Math.sin(now * 1.7));
      const sheep = duchessOf(c.stops);
      if (flat(sheep, h.pos) < 24) ears.there('sheep', sheep, 0.5, { carry: 7, echo: 0.2 });
    }

    // Whatever they were singing in there, they have heard who is in the square. The bar begins now, so that
    // there is a bar line exactly where she changes.
    const turning = c.town.becoming !== null && world.phase === 'gate';
    if (turning && !this.turning) {
      inn.hush(now);
      this.gasps(c, SQUARE_AT, 6, 0.1);
      ears.band.gate(now + TURNING.lag, inOrder(c.tale)[0]?.mood ?? 'plain');
    }
    this.turning = turning;

    // The gate, whenever it starts to go.
    const moving = c.town.gates.open > 0.02;
    if (moving && !this.opened) ears.there('oak', GATE_AT, 0.95, { carry: 13, echo: 0.35 });
    this.opened = moving;

    // The inn. There is always somebody in it; what they are singing about is another matter.
    const near = ears.spot(SINGING.x, SINGING.z, 12);
    const there = c.far > HOME - 34 || world.phase === 'town' || world.phase === 'over';
    const party = clamp((now - this.fed) / 1.2, 0, 1) * smooth(1 - (now - this.fed - 26) / 8);
    inn.heat = party;
    // Oak, and a curtain, and everybody's coats. The nearer she is, the more of it there is a gap under.
    ears.door(there ? near.gain * (0.62 + 0.2 * party) : 0, 620 + 2400 * near.gain ** 3 + 5200 * party, near.pan);
    ears.hold(ears.loop('snug', 'snug', 0, 'inn'), 0.5, 0, 1);
    const song = c.town.song;
    const sing = c.town.heard !== null && there && !c.town.becoming && !h.pull && song.hush <= 0 && (world.phase === 'road' || world.phase === 'town');
    if (!sing && inn.scene !== 'off') inn.hush(now);
    if (sing && inn.scene === 'off') inn.inn(now + (world.phase === 'road' ? 0.2 : 1.4), this.verses(world), 0);
    inn.tick(now, ears.ahead);
    if (sing && flat(h.pos, SINGING) < 14) {
      const all = songOf(world);
      const key = `${song.verse}`;
      if (key !== this.asked && all[song.verse]) {
        this.asked = key;
        for (const v of all.slice(song.verse, song.verse + 2)) for (const l of v.lines) void ears.kit.sing((lineIn(all, l) as { line: SungLine }).line);
      }
    }

    const v = c.town.visit;
    if (v?.part === 'eat' && v.t > 1.5 && this.spoon === Infinity) {
      ears.start('crocks', { gain: 0.2, bus: 'near' });
      this.spoon = now + 0.7;
    }
    // In, through, and all the way up. It goes quicker towards the end, because there is less of it.
    if (v?.part === 'sat' && v.n > 0 && !h.pull) {
      const u = Math.floor(soul(world, 'lovage').st * 0.46 - 0.3);
      if (soul(world, 'lovage').act === 'mend' && u !== this.stitch && u >= 0) ears.start('draw', { n: 0, gain: 0.16, rate: 1.5 + 0.05 * (u % 3), bus: 'near' });
      this.stitch = u;
    }
    // Nobody hurries porridge.
    if (h.state === 'sit' && now > this.spoon && world.phase === 'town') {
      this.spoon = now + 1.15 + 0.5 * Math.abs(Math.sin(now * 3.1));
      ears.start('spoon', { gain: 0.34, bus: 'near' });
    }
  }
}

/** Whoever it was, by the name they go by in the record. */
const soulId = (key: string): number => FIRST_SOUL + SOUL_KEYS.indexOf(key as SoulKey);
