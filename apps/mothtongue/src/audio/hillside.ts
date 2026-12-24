// The hill, to listen to. There is a lot going on up there and none of it is loud. After a while there is nothing
// going on up there at all, and that isn't loud either.

import { GATE, HOUSES, PECKING, STREAM, hillY, streamAt } from '../sim/hill.ts';
import { HEARTBEAT, isCloth, soulAt, type First } from '../sim/first.ts';
import { idOf } from '../sim/souls.ts';
import type { Hero, SimEvent, World } from '../sim/types.ts';
import { clamp, flat, smooth } from '../sim/vec.ts';
import { HUM, RHYMES } from '../sim/words/home.ts';
import { homeLine, type SungLine } from './chorus.ts';
import type { Ears } from './ears.ts';
import { LEAD } from './song.ts';
import { EIGHTH } from './tune.ts';

type At = { x: number; z: number };
const MARL = idOf('marl');
const TEASEL = idOf('teasel');
/** Everybody who is anywhere near the barrel. */
const GREEN = { x: -2, z: -2 } as const;

export class Hillside {
  private readonly ears: Ears;
  private hum: (() => void) | null = null;
  private hen = 3;
  private goat = 4;
  private water = 0;
  private rope = 0;
  private rooks = 2;
  private skipping = 0;
  private stride = 0;
  private asked = '';
  private opened = false;
  private readonly gaits = new Map<number, { x: number; z: number; d: number }>();

  constructor(ears: Ears) {
    this.ears = ears;
  }

  again(): void {
    this.hush();
    this.asked = '';
    this.opened = false;
    this.gaits.clear();
  }
  /** Not at the end of anything. */
  private hush(): void {
    this.hum?.();
    this.hum = null;
  }

  /** How much of a place there still is round her, from 1 to nothing. */
  air(world: World): number {
    const f = world.first;
    const h = world.heroes[0];
    if (!f || !h) return 1;
    const west = smooth((-52 - h.pos.x) / 14);
    if (west > 0) return Math.max(west, 0);
    const q = f.quiet;
    // The birds are the first to notice.
    return 1 - smooth((q.front - flat(h.pos, q) + 11) / 12);
  }
  /** Whoever is standing about with a cup in their hand. */
  crowd(world: World): (At & { gain: number }) | null {
    const f = world.first;
    if (!f) return null;
    const on = f.part === 'gather' ? smooth(f.t / 4) : f.part === 'toast' ? 1 : f.part === 'lost' ? 1 - smooth((f.t - 0.4) / 1.4) : 0;
    return { ...GREEN, gain: 0.13 * on };
  }
  /** There is a tune to it, as long as there is anybody to have a tune. */
  tune(world: World): boolean {
    const p = world.first?.part;
    return p === 'yard' || p === 'evening' || p === 'gather';
  }

  // ------------------------------------------------------------------ feet

  private under(world: World, p: { x: number; y: number; z: number }, deep = 0): { name: 'linen' | 'plash' | 'board' | 'step' | 'dirt'; gain: number } {
    const f = world.first as First;
    if (deep > 0.03) return { name: 'plash', gain: 0.4 };
    if (p.y > hillY(p.x, p.z) + 0.2) return { name: 'board', gain: 0.42 };
    if (isCloth(f, p.x, p.z)) return { name: 'linen', gain: 0.42 };
    return p.x > -60 && p.x < 21 && Math.abs(p.z) < 3 ? { name: 'dirt', gain: 0.32 } : { name: 'step', gain: 0.24 };
  }
  foot(world: World, h: Hero): void {
    const on = this.under(world, h.pos, h.deep);
    const heavy = h.arms === 'tongue' || h.arms === 'goat';
    this.ears.start(on.name, { gain: on.gain * (heavy ? 1.2 : 1), rate: (heavy ? 0.86 : 0.95) + 0.1 * Math.abs(Math.sin(this.ears.now * 7.3)) });
  }
  private walkers(world: World, f: First): void {
    const h = world.heroes[0] as Hero;
    for (const s of f.souls) {
      const g = this.gaits.get(s.id);
      if (!g) {
        this.gaits.set(s.id, { x: s.pos.x, z: s.pos.z, d: 0 });
        continue;
      }
      const d = Math.hypot(s.pos.x - g.x, s.pos.z - g.z);
      g.x = s.pos.x;
      g.z = s.pos.z;
      if (d > 1 || s.act === 'gone' || s.act === 'swim' || !s.to) continue;
      g.d += d;
      if (g.d < 0.72) continue;
      g.d = 0;
      const on = this.under(world, s.pos);
      if (flat(s.pos, h.pos) < 12) this.ears.there(on.name, s.pos, on.gain, { carry: 4, rate: 0.92 + 0.05 * (s.id % 5), echo: 0 });
    }
  }

  // ------------------------------------------------------------------ what happens

  /** One line of it, by whoever that is. */
  sung(world: World, who: number, text: string, many: boolean): void {
    const f = world.first;
    const line = f ? homeLine(f.home, text, many) : null;
    if (!f || !line) return;
    const { ears } = this;
    const s = f.souls.find((q) => q.id === who);
    const at = many ? GREEN : (s?.pos ?? GREEN);
    const spot = ears.spot(at.x, at.z, line.by === 'marl' ? 13 : 11);
    this.hush();
    const stop = ears.sing(line, { gain: (line.by === 'home' ? 1.2 : line.by === 'marl' ? 0.8 : 0.5) * Math.max(0.24, spot.gain), pan: spot.pan * 0.8, low: spot.low * 1.4, echo: 0.16 });
    if (line.by === 'marl') this.hum = stop;
    // Cups, on whatever there is to bang them on.
    if (line.by === 'home')
      for (let i = 0; i < 4; i++) {
        ears.there('tub', { x: -1.4, z: -3.4 }, i % 2 ? 0.3 : 0.44, { n: i % 3, rate: 1.25, wait: (LEAD + i * 3) * EIGHTH, carry: 10 });
        ears.there('spoons', { x: 1.5, z: -4.6 }, 0.3, { wait: (LEAD + i * 3 + 2) * EIGHTH, carry: 10 });
      }
  }
  /** What they are going to want in a minute, so that nobody has to wait for them to think of it. */
  private rehearse(f: First): void {
    const next = f.part === 'yard' ? RHYMES.slice(0, 2).flat() : f.part === 'toast' ? RHYMES.slice(0, 2).flat() : f.part === 'lost' ? HUM : [];
    const many = f.part === 'toast';
    for (const text of next) {
      const l: SungLine | null = homeLine(f.home, text.replaceAll('{home}', f.home), many);
      if (l) void this.ears.kit.sing(l);
    }
  }

  /** Whether it was anything to do with up here. */
  event(world: World, e: SimEvent): void {
    const f = world.first;
    if (!f) return;
    const { ears } = this;
    const { band, now } = ears;
    const h = world.heroes['hero' in e && typeof e.hero === 'number' ? e.hero : 0] ?? (world.heroes[0] as Hero);
    const near = (name: Parameters<Ears['there']>[0], p: At, gain: number, o: Parameters<Ears['there']>[3] = {}): void => void ears.there(name, p, gain, { carry: 9, echo: 0.12, ...o });
    switch (e.type) {
      case 'say':
        if (e.who === MARL && e.how !== 'sing') this.hush();
        break;
      case 'part':
        this.rehearse(f);
        if (e.part === 'gather') for (let i = 0; i < 3; i++) near('tub', GREEN, 0.6, { n: i, wait: 0.5 + i * 0.28, carry: 14 });
        if (e.part === 'lost') {
          // In the middle of a bar.
          band.hush(now);
          ears.start('draw', { n: 2, gain: 0.3, wait: 0.5, bus: 'near' });
        }
        if (e.part === 'crossing') near('strain', f.ferry, 0.4, { n: 0 });
        break;
      case 'heft':
        ears.start('heave', { gain: 0.5, bus: 'near' });
        if (e.what === 'tongue') ears.start('iron', { gain: 0.5, rate: 1.1, wait: 0.12 });
        else if (e.what === 'hen') ears.start('cluck', { n: 5, gain: 0.7, wait: 0.1 });
        else if (e.what === 'basket') ears.start('apples', { gain: 0.35, rate: 1.1, wait: 0.15 });
        else this.bits([['goat', 0.6, 1, 0.1], ['splash', 0.5, 1.1, 0.05]]);
        break;
      case 'putdown':
        if (e.what === 'tongue') near('iron', e, 0.95);
        else if (e.what === 'hen') near('cluck', e, 0.6, { n: 1 });
        else if (e.what === 'basket') near('apples', e, 0.8);
        else {
          near('land', e, 0.4, { rate: 1.3 });
          near('goat', e, 0.65, { wait: 0.35 });
        }
        break;
      case 'throw':
        ears.start('huff', { gain: 0.45, bus: 'near' });
        ears.start('swing', { n: 2, gain: 0.4, rate: e.what === 'tongue' ? 0.6 : 0.9 });
        if (e.what === 'hen') {
          ears.start('cluck', { n: 5, gain: 0.85, rate: 1.06 });
          ears.start('birds', { gain: 0.3, rate: 1.25, wait: 0.05 });
        }
        break;
      case 'landed':
        if (e.what === 'tongue' && e.hard >= 3) {
          // It has never been a bell, and it isn't one now.
          near('clank', e, 1.15, { rate: 0.92, carry: 14, echo: 0.5 });
          near('land', e, 0.8, { rate: 0.75 });
        } else if (e.what === 'tongue') near('iron', e, 0.9);
        else if (e.what === 'basket') near('apples', e, 1);
        else if (e.what === 'hen') near('cluck', e, 0.6, { n: 3, wait: 0.12 });
        break;
      case 'wedge':
        near('wedge', e.n === 1 ? GREEN_BELL : GREEN_BELL, 0.9, { rate: 1 + 0.12 * e.n });
        near('creak', GREEN_BELL, 0.5, { wait: 0.18, rate: 0.7 });
        break;
      case 'hen': {
        const hen = f.loads.find((l) => l.id === 'hen')?.pos ?? PECKING;
        near('cluck', hen, 0.7, { n: e.act === 'cross' ? 4 : e.act === 'roof' ? 4 : 2, rate: e.act === 'cross' ? 1.1 : 1, wait: 0.2 });
        if (e.act === 'in') near('board', hen, 0.5, { rate: 1.4 });
        break;
      }
      case 'pause': {
        const s = f.souls.find((q) => q.id === e.who);
        // It comes out of them, and there they are.
        if (s) near('draw', s.pos, e.who === MARL ? 0.7 : 0.6, { n: e.who % 2, carry: 12, bus: 'near' });
        break;
      }
      case 'tied':
        this.bits([['cloth', 0.6, 0.8], ['creak', 0.6, 0.9, 0.1], ['iron', 0.4, 1.15, 0.2], ['snap', 0.4, 0.7, 0.7]]);
        break;
      case 'shove':
        this.bits([['hit', 0.35, 0.8], ['cloth', 0.6, 1], ['huff', 0.5, 1, 0.05]]);
        break;
      case 'hush':
        // Nobody is ever going to hear the rest of it.
        this.hush();
        break;
      case 'utter':
        ears.start('huff', { gain: 0.55, wait: 0.35, bus: 'near', rate: 0.8 });
        for (const [wait, gain, rate] of [[0.75, 0.5, 1], [1.15, 0.75, 1.06], [1.6, 0.6, 1.1], [2.1, 0.4, 1.12]] as const) ears.start('flutter', { gain, rate, wait, bus: 'near' });
        break;
      case 'splash':
        near('splash', e, e.big ? 0.75 : 0.32, { rate: e.big ? 1 : 1.35, carry: 11 });
        break;
      case 'tip':
        this.bits([['creak', 1, 0.5], ['aground', 0.8, 0.8], ['splash', 1, 0.85, 0.3], ['splash', 0.8, 1.05, 0.55], ['splash', 0.7, 1.15, 0.8], ['goat', 0.8, 1.05, 0.15]]);
        break;
      case 'sight': {
        // The first time anybody ever said anything about her: one bar of it, on one reed, with her heart for a drum.
        ears.start('heart', { gain: 0.8, wait: HEARTBEAT.shout - 0.36, bus: 'near' });
        ears.start('sew', { gain: 0.5, wait: HEARTBEAT.on, bus: 'near' });
        ears.start('thock', { gain: 0.6, rate: 0.95, wait: HEARTBEAT.on + 0.05, echo: 0.3 });
        ears.start('heart', { gain: 1, wait: HEARTBEAT.on + 0.42, bus: 'near' });
        band.glimpse('horns', now + HEARTBEAT.on, HEARTBEAT.off - HEARTBEAT.on);
        break;
      }
      case 'unsee':
        this.bits([['rip', 0.45, 1], ['snap', 0.6, 0.9, 0.12]]);
        break;
      default:
    }
    void h;
  }
  private bits(list: readonly (readonly [Parameters<Ears['start']>[0], number, number, number?])[]): void {
    for (const [name, gain, rate, wait] of list) this.ears.start(name, { gain, rate, wait, echo: 0.12 });
  }

  // ------------------------------------------------------------------ all the time

  update(world: World, dt: number, quiet: number): void {
    const f = world.first;
    const h = world.heroes[0];
    if (!f || !h) return;
    const { ears } = this;
    const { now } = ears;
    const air = this.air(world);
    if (this.asked === '') {
      this.asked = f.home;
      this.rehearse(f);
    }

    // The river is where it always was. It is the only thing there is, coming down that hill.
    const x = streamAt(h.pos.z);
    const off = Math.max(0, Math.abs(h.pos.x - x) - 7);
    const water = ears.spot(h.pos.x + Math.sign(x - h.pos.x) * (off + 2), h.pos.z, 13);
    const open = smooth((-40 - h.pos.x) / 20);
    ears.hold(ears.loop('river', 'river', 0, 'world'), 0.34 * water.gain * quiet * Math.max(open, 0.25 * air), water.pan * 0.6, 1, 0.4);
    ears.hold(ears.loop('dawn', 'dawn', 0, 'world'), 0.075 * air * (h.pos.x > -50 ? 1 : 0.5) * quiet, 0.2, 0.82, 0.5);
    // She never lets it go out.
    const fire = ears.spot(HOUSES.foundry.x, HOUSES.foundry.z, 5);
    ears.hold(ears.loop('blaze', 'blaze', 0, 'world'), 0.4 * fire.gain * air * quiet, fire.pan, 0.62, 0.4);
    if (quiet < 1) return;
    this.walkers(world, f);

    const hen = f.loads.find((l) => l.id === 'hen');
    this.hen -= dt;
    if (this.hen < 0 && hen && air > 0.9) {
      this.hen = 2.6 + 3.4 * Math.abs(Math.sin(now * 1.9));
      if (flat(hen.pos, h.pos) < 17) ears.there('cluck', hen.pos, h.arms === 'hen' ? 0.45 : 0.34, { n: Math.floor(now * 7) % 4, carry: 6 });
    }
    const goat = f.loads.find((l) => l.id === 'goat');
    this.goat -= dt;
    if (this.goat < 0 && goat) {
      const wild = goat.mode === 'swims' || (f.part === 'crossing' && f.t > 7);
      this.goat = (wild ? 1.5 : 5) + (wild ? 1.6 : 5) * Math.abs(Math.sin(now * 1.3));
      if (flat(goat.pos, h.pos) < 26) ears.there('goat', goat.pos, wild ? 0.7 : 0.45, { carry: 9, echo: 0.1 });
    }
    this.rooks -= dt;
    if (this.rooks < 0) {
      this.rooks = 4 + 9 * Math.abs(Math.sin(now * 2.3));
      if (air > 0.95 && h.pos.x > -30) ears.start('caw', { gain: 0.055, pan: 0.7 * Math.sin(now), rate: 0.86, low: 1900, echo: 0.6 });
    }
    // Skipping, for as long as there is a rope going round.
    const girl = soulAt(f, 'teasel');
    if (girl.act === 'skip') {
      const beat = Math.floor((now - this.stride) / 0.5);
      if (beat !== this.skipping) {
        this.skipping = beat;
        ears.there('skip', girl.pos, 0.42, { carry: 6, echo: 0 });
      }
    }
    void TEASEL;

    const wet = h.pos.x < -56 && h.pos.x > -90;
    this.water -= dt;
    if (this.water < 0 && wet) {
      this.water = 0.7 + 1.1 * Math.abs(Math.sin(now * 3.7));
      if (flat(f.ferry, h.pos) < 14 || h.deep > 0.2) ears.there('lap', h.deep > 0.2 ? h.pos : f.ferry, 0.4, { carry: 6, echo: 0 });
    }
    this.rope -= dt;
    if (this.rope < 0 && f.part === 'crossing') {
      this.rope = 1.35;
      ears.there('creak', f.ferry, 0.5, { rate: 0.8, carry: 7 });
    }

    if (f.gate > 0.02 && !this.opened) {
      this.opened = true;
      ears.there('creak', GATE, 0.9, { rate: 0.6, carry: 12 });
      ears.there('board', GATE, 0.6, { rate: 0.8, wait: 0.55, carry: 12 });
    }
    void STREAM;
    void clamp;
  }
}
/** Where there is one that wants knocking in. */
const GREEN_BELL = { x: -8, z: -0.3 } as const;
