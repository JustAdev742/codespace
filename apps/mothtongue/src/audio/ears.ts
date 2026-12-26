// Where everything that happens is turned into something heard, from where she is standing.
// It only ever makes promises about a moment on a clock, so the same thing can play a night or write one to a file.

import { LARK } from '../sim/fair.ts';
import { preview } from '../sim/belief.ts';
import { CRIES } from '../sim/cries.ts';
import { PYM } from '../sim/folk.ts';
import { LINE, TELLS } from '../sim/step.ts';
import type { ThingId } from '../sim/tale.ts';
import type { CryId, SimEvent, World } from '../sim/types.ts';
import { pooled } from '../render/tracks.ts';
import { FIRST_SOUL, idOf } from '../sim/souls.ts';
import { THE_INN } from '../sim/town.ts';
import { SINGING } from '../sim/valley.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import { Abroad } from './abroad.ts';
import { Band } from './band.ts';
import type { SungLine } from './chorus.ts';
import { Campfire } from './campfire.ts';
import { Hillside } from './hillside.ts';
import { Uplands } from './uplands.ts';
import { CitySounds } from './city.ts';
import { IT } from '../sim/reckon.ts';
import { RATE } from './dsp.ts';
import { Kit } from './kit.ts';
import type { Name } from './sounds.ts';
import type { Manner } from './voice.ts';

export type Where = 'dark' | 'clay' | 'sewing' | 'title' | 'play' | 'stopped' | 'closing' | 'album';

/** Where the camera is, which way it looks, and how much of the way to her the ears are. */
export interface View {
  x: number;
  z: number;
  yaw: number;
  /** Between the camera and her, so that neither is ever deaf. */
  hx: number;
  hz: number;
  /** Whoever has the other half of the picture. */
  other?: View;
}

/** The last of them is on the other side of a door. */
type Bus = 'world' | 'voice' | 'music' | 'near' | 'inn';

export interface Cue {
  gain?: number;
  pan?: number;
  rate?: number;
  /** Seconds from now. */
  wait?: number;
  low?: number;
  bus?: Bus;
  echo?: number;
  long?: number;
  /** The other way round: it swells for this many seconds, and stops when it was going to start. */
  back?: number;
  n?: number;
}

/** How many of each, so that the same one is never heard twice running. */
const OF: Partial<Record<Name, number>> = {
  clank: 5, hit: 4, heavy: 3, step: 8, board: 4, cloth: 4, roll: 2, land: 3, flame: 3, fwoomp: 2, wing: 3, lift: 2, thock: 3, snort: 2, boom: 3, slashes: 3, caw: 5, birds: 2, peck: 3,
  snap: 6, sew: 2, sewing: 2, rip: 3, crash: 2, splinter: 2, stick: 4, creak: 4, mud: 2, heave: 2, gasps: 3, dismay: 3, cough: 2, flutter: 2, ugh: 3, huff: 3,
  dirt: 6, cobble: 6, clop: 5, sheep: 3, splash: 2, hiss: 2, puff: 2, wedge: 2, strain: 4, knuckles: 2, crocks: 2, spoon: 4, gaspOne: 15, oohs: 3, cheers: 2, laughs: 3, chuckle: 2, spoons: 3,
  tock: 5, squash: 2, suck: 2, tink: 5, iron: 3, skip: 3, cluck: 4, apples: 2, goat: 4, linen: 6, lap: 4,
};

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
  pan: StereoPannerNode;
}

/** Everybody but her, all together. */
const VOICES = 0.95;
const LOUD: Record<Manner, number> = { scream: 1.5, shout: 0.62, talk: 0.56, mutter: 0.62, hero: 1, sing: 0.5 };

export class Ears {
  readonly ctx: BaseAudioContext;
  readonly kit: Kit;
  readonly band: Band;
  /** The moment everything is happening at. */
  now = 0;
  /** Voices still being thought of, for anybody who has to wait for them. */
  readonly pending = new Set<Promise<unknown>>();
  private readonly out: GainNode;
  private readonly bus: Record<Bus, GainNode>;
  private readonly muffle: BiquadFilterNode;
  private readonly veil: BiquadFilterNode;
  private readonly duck: GainNode;
  private readonly tune: GainNode;
  private readonly echo: GainNode;
  private readonly send: GainNode;
  /** The inn, from outside it. */
  private readonly house: { low: BiquadFilterNode; pan: StereoPannerNode };
  private readonly abroad: Abroad;
  private readonly hillside: Hillside;
  private readonly uplands: Uplands;
  private readonly campfire: Campfire;
  private readonly city: CitySounds;
  /** There is nothing else to listen to. */
  private ended = false;
  private loops: Partial<Record<'potter' | 'slick' | 'blaze' | 'hearth' | 'windL' | 'windR' | 'crickets' | 'mutters' | 'wheel' | 'river' | 'frogs' | 'dawn' | 'snug' | 'fordwater' | 'hemroom', Loop>> = {};
  private view: View = { x: 0, z: 0, yaw: 0, hx: 0, hz: 0 };
  private last = new Map<Name, number>();
  private recent = new Map<string, number>();
  private pull: (() => void) | null = null;
  private crier = -1;
  private hush = 0;
  private gust = -9;
  private held = false;
  private quietly = false;
  private nextOwl = 9;
  private stage: Where = 'sewing';
  private count = 0;
  private readonly wherry = idOf('wherry');

  constructor(ctx: BaseAudioContext, kit: Kit) {
    this.ctx = ctx;
    this.kit = kit;
    const g = (v: number, to: AudioNode): GainNode => {
      const n = ctx.createGain();
      n.gain.value = v;
      n.connect(to);
      return n;
    };
    // Nothing gets out louder than it should, however much happens at once.
    const lid = ctx.createDynamicsCompressor();
    lid.threshold.value = -6;
    lid.knee.value = 6;
    lid.ratio.value = 12;
    lid.attack.value = 0.002;
    lid.release.value = 0.12;
    // It turns everything up a little to make up for that, which nobody asked it to.
    lid.connect(g(0.74, ctx.destination));
    this.out = g(1, lid);
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 15000;
    this.muffle.Q.value = 0.4;
    this.muffle.connect(this.out);
    this.veil = ctx.createBiquadFilter();
    this.veil.type = 'lowpass';
    this.veil.frequency.value = 9000;
    this.veil.Q.value = 0.5;
    this.tune = g(1, this.out);
    this.duck = g(1, this.tune);
    this.veil.connect(this.duck);
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 700;
    low.Q.value = 0.5;
    const pan = ctx.createStereoPanner();
    low.connect(pan);
    pan.connect(this.duck);
    this.house = { low, pan };
    this.bus = { world: g(0.9, this.muffle), voice: g(VOICES, this.out), music: g(0.62, this.veil), near: g(0.8, this.out), inn: g(0, low) };
    this.echo = g(0.5, this.out);
    this.send = g(1, this.echo);
    this.band = new Band((name, n, o) => this.start(name, { n, wait: o.at - this.now, gain: o.gain, rate: o.rate, pan: o.pan, long: o.long, back: o.back, bus: 'music', echo: 0.12 }));
    this.abroad = new Abroad(this, new Band((name, n, o) => this.start(name, { n, wait: o.at - this.now, gain: o.gain, rate: o.rate, pan: o.pan, long: o.long, bus: 'inn' })));
    this.hillside = new Hillside(this);
    this.campfire = new Campfire(this);
    this.uplands = new Uplands(this);
    this.city = new CitySounds(this);
  }

  get playing(): boolean {
    return this.stage === 'play';
  }
  /** It is the only thing in the whole of it that has ever rung true, and everything else has the manners to stop. */
  toll(wait = 0): void {
    this.start('bell', { gain: 1.55, bus: 'near', echo: 0.7, wait });
    this.ended = true;
    for (const k of ['world', 'voice', 'music', 'inn'] as const) {
      this.bus[k].gain.cancelScheduledValues(this.now);
      this.bus[k].gain.setTargetAtTime(0, this.now, 0.16);
    }
  }

  /** How far ahead anybody has to have made their mind up. */
  get ahead(): number {
    return this.ctx instanceof OfflineAudioContext ? 0 : 0.14;
  }
  /** How much of the inn there is, and how much of it gets under the door. */
  door(gain: number, low: number, pan: number): void {
    const t = this.now;
    this.bus.inn.gain.setTargetAtTime(gain, t, 0.12);
    this.house.low.frequency.setTargetAtTime(low, t, 0.15);
    this.house.pan.pan.setTargetAtTime(clamp(pan, -1, 1), t, 0.1);
  }

  /** The hill can only answer once it has been made. */
  private hill(): void {
    const l = this.kit.get(this.ctx, 'field', 0);
    const r = this.kit.get(this.ctx, 'field', 1);
    if (!l || !r) return;
    const both = this.ctx.createBuffer(2, l.length, RATE);
    both.copyToChannel(l.getChannelData(0), 0);
    both.copyToChannel(r.getChannelData(0), 1);
    const c = this.ctx.createConvolver();
    c.buffer = both;
    this.send.disconnect();
    this.send.connect(c);
    c.connect(this.echo);
  }

  settings(sound: number, music: number): void {
    const t = this.now;
    this.out.gain.setTargetAtTime((sound / 8) ** 1.6, t, 0.04);
    this.tune.gain.setTargetAtTime((music / 7) ** 1.5, t, 0.04);
  }

  /** Everybody else be quiet. For measuring. */
  only(which: 'music' | 'voice' | 'world'): void {
    const keep: Record<Exclude<Bus, 'inn'>, boolean> = { music: which === 'music', voice: which === 'voice', world: which === 'world', near: which === 'world' };
    if (!keep.music) this.tune.gain.value = 0;
    this.bus.voice.gain.value *= Number(keep.voice);
    if (!keep.world) {
      this.quietly = true;
      this.muffle.disconnect();
      this.bus.near.gain.value = 0;
    }
    if (!keep.world) this.send.gain.value = 0;
  }

  // ------------------------------------------------------------------ making a noise

  private pick(name: Name): number {
    const of = OF[name] ?? 1;
    if (of < 2) return 0;
    const was = this.last.get(name) ?? -1;
    this.count = (this.count * 73 + 41) % 997;
    let n = this.count % of;
    if (n === was) n = (n + 1) % of;
    this.last.set(name, n);
    return n;
  }

  start(name: Name, o: Cue = {}): (() => void) | null {
    const { ctx } = this;
    if (this.ended) return null;
    const gain = o.gain ?? 1;
    if (gain < 0.004) return null;
    const which = o.n ?? this.pick(name);
    const b = o.back === undefined ? this.kit.get(ctx, name, which) : this.kit.turned(ctx, name, which);
    if (!b) return null;
    const at = Math.max(ctx.currentTime, this.now + (o.wait ?? 0) - (o.back ?? 0));
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = o.rate ?? 1;
    const g = ctx.createGain();
    if (o.long !== undefined) {
      // Held for as long as the note is, and let go of.
      g.gain.setValueAtTime(gain, at);
      g.gain.setValueAtTime(gain, at + Math.max(0.02, o.long - 0.05));
      g.gain.linearRampToValueAtTime(0, at + o.long + 0.05);
    } else if (o.back !== undefined) {
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(gain, at + o.back * 0.5);
    } else g.gain.setValueAtTime(gain, at);
    this.wire(src, g, o);
    src.start(at, o.back === undefined ? 0 : Math.max(0, b.duration - o.back * (o.rate ?? 1)));
    if (o.long !== undefined) src.stop(at + o.long + 0.08);
    return () => {
      const t = Math.max(ctx.currentTime, this.now);
      if (t < at) {
        src.stop(0);
        return;
      }
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(gain, t);
      g.gain.linearRampToValueAtTime(0, t + 0.05);
      src.stop(t + 0.07);
    };
  }

  private wire(src: AudioNode, g: GainNode, o: Cue): void {
    const { ctx } = this;
    src.connect(g);
    let end: AudioNode = g;
    if (o.low !== undefined && o.low < 11000) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.low;
      f.Q.value = 0.3;
      end.connect(f);
      end = f;
    }
    if (o.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(o.pan, -1, 1);
      end.connect(p);
      end = p;
    }
    end.connect(this.bus[o.bus ?? 'world']);
    if (o.echo) {
      const e = ctx.createGain();
      e.gain.value = o.echo;
      end.connect(e);
      e.connect(this.send);
    }
  }

  /** How something sounds from over there. `carry` is how far away it is still half as loud. */
  spot(x: number, z: number, carry = 6): { gain: number; pan: number; low: number; d: number } {
    const a = this.from(this.view, x, z, carry);
    if (!this.view.other) return a;
    // Whatever is nearer to one of them is heard out of that one's half of the picture.
    const b = this.from(this.view.other, x, z, carry);
    const k = smooth(clamp(0.5 + (a.d - b.d) / 5, 0, 1));
    return { gain: Math.max(a.gain, b.gain), low: Math.max(a.low, b.low), d: Math.min(a.d, b.d), pan: lerp(a.pan * 0.55 - 0.38, b.pan * 0.55 + 0.38, k) };
  }

  private from(view: View, x: number, z: number, carry: number): { gain: number; pan: number; low: number; d: number } {
    const ex = view.x + (view.hx - view.x) * 0.62;
    const ez = view.z + (view.hz - view.z) * 0.62;
    const dx = x - ex;
    const dz = z - ez;
    const d = Math.hypot(dx, dz);
    // The way she faces is (sin, cos), and her right hand is (-cos, sin).
    const side = (dx * -Math.cos(view.yaw) + dz * Math.sin(view.yaw)) / (d + 1.6);
    const ahead = (dx * Math.sin(view.yaw) + dz * Math.cos(view.yaw)) / (d + 1e-6);
    return { gain: 1 / (1 + (d / carry) ** 1.7), pan: side * 0.85, low: (14000 / (1 + d / 9)) * (ahead < -0.3 && d > 3 ? 0.55 : 1), d };
  }

  there(name: Name, p: { x: number; z: number }, gain: number, o: Cue & { carry?: number } = {}): (() => void) | null {
    const s = this.spot(p.x, p.z, o.carry);
    return this.start(name, { ...o, gain: gain * s.gain, pan: s.pan, low: Math.min(s.low, o.low ?? 99999), echo: (o.echo ?? 0.1) * (0.5 + 0.5 * Math.min(1, s.d / 12)) });
  }

  /** Not more often than this. */
  private spare(key: string, every: number): boolean {
    if (this.now - (this.recent.get(key) ?? -99) < every) return false;
    this.recent.set(key, this.now);
    return true;
  }

  dip(to: number, back: number, long = 0.12): void {
    const g = this.duck.gain;
    g.cancelScheduledValues(this.now);
    g.setTargetAtTime(to, this.now, long > 0.2 ? 0.08 : 0.015);
    g.setTargetAtTime(1, this.now + long, back * (long > 0.2 ? 0.5 : 1));
  }

  private speak(who: number, text: string, how: Manner, at: { x: number; z: number } | null, late = 0, by = who): void {
    if (this.ended) return;
    const t = this.now + late;
    // There is more of some people than there is of others, and it goes further.
    const big = this.world ? (by === IT && this.world.cost ? this.city.voice(this.world) : this.uplands.voice(this.world, who)) : { rate: 1, gain: 1, carry: 0 };
    const s = at ? this.spot(at.x, at.z, (how === 'scream' ? 16 : how === 'shout' ? 12 : 8) + big.carry) : { gain: 1, pan: 0, low: 14000, d: 0 };
    // Through two inches of oak.
    const low = who === THE_INN ? 1500 : s.low * 1.3;
    this.wait(this.kit.say(who, text, how), t, { gain: LOUD[how] * (who >= FIRST_SOUL ? 1.35 : 1) * Math.max(0.28, s.gain) * big.gain, rate: big.rate, pan: s.pan, low, echo: how === 'scream' ? 0.4 : how === 'shout' ? 0.22 : 0.07 });
  }
  /** The same voice for anybody who wants it somewhere, or some time, or some way round, in particular. */
  voice(who: number, text: string, how: Manner, o: Cue & { turned?: boolean }): () => void {
    return this.wait(this.kit.say(who, text, how), this.now + (o.wait ?? 0), o);
  }
  /** Everybody in the inn. If they come in late they come in where they should have got to. */
  chorus(line: SungLine, gain: number): void {
    this.wait(this.kit.sing(line), this.now, { gain, bus: 'inn', late: true });
  }
  /** Or whoever it is, out in the open, for as long as they are allowed to. */
  sing(line: SungLine, o: Cue): () => void {
    return this.wait(this.kit.sing(line), this.now, { late: true, ...o });
  }
  private wait(p: Promise<Float32Array>, t: number, o: Cue & { turned?: boolean; late?: boolean }): () => void {
    let src: AudioBufferSourceNode | null = null;
    let until = Infinity;
    const made = p.then((x) => {
      // By the time they had thought of it, nobody wanted to know.
      if (until <= t) return;
      const { ctx } = this;
      src = ctx.createBufferSource();
      src.buffer = Kit.wrap(ctx, o.turned ? x.slice().reverse() : x);
      src.playbackRate.value = o.rate ?? 1;
      const g = ctx.createGain();
      g.gain.value = o.gain ?? 1;
      this.wire(src, g, { bus: 'voice', ...o });
      const from = Math.max(t, ctx.currentTime);
      src.start(from, o.late ? from - t : 0);
      if (until < Infinity) src.stop(Math.max(from, until));
    });
    this.pending.add(made);
    void made.finally(() => this.pending.delete(made));
    return () => {
      until = Math.max(this.now, this.ctx.currentTime);
      src?.stop(until);
    };
  }

  // ------------------------------------------------------------------ what happens

  event(world: World, e: SimEvent): void {
    const { band } = this;
    const t = this.now;
    const hero = world.heroes['hero' in e && typeof e.hero === 'number' ? e.hero : 0] ?? world.heroes[0];
    if (!hero) return;
    const me = hero.pos;
    const them = (id: number): { x: number; z: number } => (id === LARK && world.rival ? world.rival.pos : null) ?? world.people.find((p) => p.id === id)?.pos ?? world.country?.souls.find((s) => s.id === id)?.pos ?? world.first?.souls.find((s) => s.id === id)?.pos ?? (id === THE_INN ? SINGING : me);
    this.abroad.event(world, e);
    this.hillside.event(world, e);
    this.campfire.event(world, e);
    this.uplands.event(world, e);
    this.city.event(world, e);
    this.world = world;
    switch (e.type) {
      case 'say': {
        if (e.how === 'sing') {
          if (world.first) this.hillside.sung(world, e.who, e.text, (e.with?.length ?? 0) > 0);
          else this.abroad.sung(world, e.text);
          break;
        }
        if (world.first?.sight && e.who === this.wherry && world.first.t < 1) this.crier = e.who;
        const how: Manner = e.how === 'shout' && e.who === this.crier ? 'scream' : e.how;
        if (e.how === 'shout') this.crier = -1;
        if (how === 'scream' || how === 'hero' || e.who === PYM) this.dip(how === 'hero' ? 0.4 : 0.7, 0.5);
        // Down here they are used to talking over a band. It is the band that stops to listen.
        else if (e.who >= FIRST_SOUL && this.spot(them(e.who).x, them(e.who).z, 8).gain > 0.4) this.dip(0.45, 0.9, 0.5 + e.text.length * 0.055);
        // It has everybody's voice but its own.
        if (e.who === IT && world.cost) this.speak(e.as ?? -1, e.text, how, world.rival?.pos ?? null, 0, IT);
        else this.speak(e.as ?? e.who, e.text, how, e.who < 0 ? null : them(e.who));
        // Two more will do for all of them, and nobody has ever managed to say anything at the same time as anybody else.
        e.with?.slice(0, 2).forEach((id, i) => this.speak(id, e.text, how, them(id), 0.05 + 0.06 * i));
        break;
      }
      case 'clank':
        // The best noise in the game. Everything else gets out of its way.
        this.there('clank', me, 1.75, { carry: 14, echo: 0.62 });
        this.dip(0.25, 0.45);
        this.hush = t + 12;
        if (e.heard > 0) this.start('gasps', { gain: 0.16 + 0.05 * Math.min(8, e.heard), wait: 0.09, bus: 'world', echo: 0.15 });
        break;
      case 'pose': {
        this.pull?.();
        this.pull = this.start('tighten', { gain: 0.4, bus: 'near', echo: 0.1 });
        this.held = true;
        const s = preview(world, hero);
        if (s) void this.kit.say(s.who.id, CRIES[s.sight.cry].shout, 'scream');
        break;
      }
      case 'fizzle':
        this.pull?.();
        this.pull = null;
        this.held = false;
        this.start('snap', { gain: 0.5, rate: 0.6, bus: 'near' });
        if (!e.broke) {
          const near = world.people.filter((p) => p.state !== 'gone' && p.kind === 'recruit').sort((a, b) => Math.hypot(a.pos.x - me.x, a.pos.z - me.z) - Math.hypot(b.pos.x - me.x, b.pos.z - me.z))[1];
          if (near) this.there('cough', near.pos, 0.6, { wait: 0.4, carry: 10 });
        }
        break;
      case 'cry': {
        this.pull?.();
        this.pull = null;
        this.held = false;
        this.crier = e.shouter;
        band.cry(e.cry, t);
        this.start('sew', { gain: 0.55, wait: 0.05, bus: 'near' });
        this.start('dismay', { gain: 0.3, wait: 0.42, bus: 'world', echo: 0.2 });
        const with_: Partial<Record<CryId, [Name, number, number]>> = { fire: ['flame', 0.75, 1], wings: ['lift', 0.8, 1], horns: ['thock', 0.5, 0.8], giant: ['boom', 0.45, 0.8], arms: ['slashes', 0.6, 0.85], crows: ['birds', 0.7, 1] };
        const w = with_[e.cry];
        if (w) this.there(w[0], me, w[1], { rate: w[2], wait: 0.06, echo: 0.3, carry: 10 });
        break;
      }
      case 'believe':
        band.believe(t, this.spot(them(e.who).x, them(e.who).z).pan);
        break;
      case 'doubt':
        this.there('snap', them(e.who), 0.55, { carry: 9, bus: 'near' });
        break;
      case 'cryEnd':
        this.start('rip', { gain: 0.45, bus: 'near', echo: 0.12 });
        band.unravel(t, world.phase === 'fight' ? 'fight' : world.phase === 'stage' ? 'fair' : 'last');
        break;
      case 'swing':
        this.start('swing', { n: Math.min(2, e.combo), gain: 0.42 });
        if (e.combo === 2) this.start('huff', { gain: 0.3, bus: 'near' });
        break;
      case 'hit':
        this.there(e.heavy ? 'heavy' : 'hit', e, e.heavy ? 1.6 : 1.25, { carry: 9, echo: e.heavy ? 0.25 : 0.12, rate: 0.94 + 0.03 * (e.who % 5) });
        if (this.spare('oof', 0.16)) this.there('oof', them(e.who), 0.55, { n: e.who % 13, wait: 0.03, bus: 'voice', carry: 9 });
        break;
      case 'raise':
        this.start('heave', { gain: 0.5, bus: 'near', echo: 0.12 });
        break;
      case 'hurt':
        this.start('hit', { gain: 0.95, rate: 0.82, echo: 0.1 });
        this.start('snap', { gain: 0.65, wait: 0.03, bus: 'near' });
        this.start('ugh', { gain: 0.75, wait: 0.05, bus: 'near' });
        this.dip(0.5, 0.4);
        break;
      case 'fall':
        this.start('land', { gain: 0.9, rate: 0.8, wait: 0.25 });
        this.start('mud', { gain: 0.4, wait: 0.3 });
        this.dip(0.2, 1.6);
        // The third time, there is only the fire, and people breathing.
        if ((world.heroes[e.hero]?.falls ?? 0) >= 3) band.hush(t);
        break;
      case 'rise':
        this.start('cloth', { gain: 0.45 });
        this.start('huff', { gain: 0.45, wait: 0.1, bus: 'near' });
        break;
      case 'jump':
        this.start('cloth', { gain: 0.34, rate: 1.1 });
        if (e.big) this.start('lift', { gain: 0.7, echo: 0.2 });
        else if (this.spare('huff', 1.4)) this.start('huff', { gain: 0.22, bus: 'near' });
        break;
      case 'land':
        if (e.speed > 2) this.start('land', { gain: 0.22 + 0.06 * Math.min(9, e.speed), rate: 1.06 - 0.015 * e.speed });
        break;
      case 'dodge':
        this.start('roll', { gain: 0.5 });
        this.start('swing', { n: 2, gain: 0.2, rate: 0.8 });
        break;
      case 'climb':
        this.start('board', { gain: 0.5 });
        this.start('cloth', { gain: 0.4, wait: 0.12 });
        this.start('huff', { gain: 0.35, bus: 'near' });
        break;
      case 'step':
        if (world.upland || (world.cost && world.cost.scene !== 'back')) {
          const p = e.who === 'hero' ? me : them(e.id);
          const near = e.who === 'hero' ? 1 : Math.hypot(p.x - me.x, p.z - me.z) < 10 && this.spare('steps', 0.06) ? 0.5 : 0;
          if (near > 0) {
            const q = { x: p.x, y: 'y' in p ? (p as { y: number }).y : me.y, z: p.z };
            const on = this.city.foot(world, q) ?? this.uplands.foot(world, q);
            if (near === 1) this.start(on.name, { gain: on.gain, rate: (0.95 + 0.1 * ((this.count % 7) / 7)) * (hero.size < 0.7 ? 1.4 : 1) });
            else this.there(on.name, p, on.gain * 0.8, { carry: 5, rate: 0.9 + 0.04 * (('id' in e ? e.id : 0) % 6), echo: 0 });
          }
        } else if (world.first) {
          if (e.who === 'hero') this.hillside.foot(world, hero);
        } else if (world.country?.open && Math.hypot(me.x, me.z) > world.radius - 1) {
          if (e.who === 'hero') this.abroad.foot(hero);
          else {
            const p = world.people.find((q) => q.id === e.id);
            if (p && Math.hypot(p.pos.x - me.x, p.pos.z - me.z) < 13 && this.spare('steps', 0.05)) this.abroad.tread(p.pos, 0.9);
          }
        } else if (e.who === 'hero') {
          const wood = me.y - world.ground(me.x, me.z) > 0.35;
          const wet = !wood && pooled(me.x, me.z);
          this.start(wood ? 'board' : wet ? 'plash' : 'step', { gain: wood ? 0.42 : wet ? 0.36 : 0.3, rate: 0.95 + 0.1 * ((this.count % 7) / 7) });
        } else {
          // Boots, coming up behind.
          const p = them(e.id);
          if (Math.hypot(p.x - me.x, p.z - me.z) < 9 && this.spare('steps', 0.05)) this.there(pooled(p.x, p.z) ? 'plash' : 'step', p, 0.34, { carry: 4, rate: 0.86 + 0.04 * (e.id % 6), echo: 0 });
        }
        break;
      case 'tramp':
        // Twelve pairs of boots that have agreed on something, and each time a little more of it.
        world.people.forEach((p, i) => {
          if (p.state !== 'gone' && i % 2 === e.n % 2) this.there('land', p.pos, 0.36 + 0.08 * e.n, { carry: 9, rate: 0.78 + 0.05 * (i % 5), wait: 0.011 * ((i * 5) % 6), echo: 0.16 });
        });
        this.start('stamp', { gain: 0.3 + 0.1 * e.n, rate: 0.8, echo: 0.3 });
        break;
      case 'power':
        this.power(e.act, me);
        break;
      case 'slam':
        this.there('boom', e, 1.6, { carry: 14, echo: 0.5 });
        this.dip(0.4, 0.5);
        break;
      case 'tell':
        // Always heard before it arrives.
        this.there('hup', them(e.who), 0.6, { n: e.who % 13, bus: 'voice', carry: 7 });
        this.there('creak', them(e.who), 0.35, { carry: 6 });
        break;
      case 'lunge':
        if (this.spare('hah', 0.12)) this.there('hah', them(e.who), 0.6, { n: e.who % 13, bus: 'voice', carry: 7 });
        this.there('swing', them(e.who), 0.36, { rate: 1.25, carry: 6 });
        break;
      case 'thump':
        this.there('stick', them(e.who), 0.6, { carry: 7 });
        break;
      case 'jostle':
        this.there('hit', them(e.who), 0.5, { carry: 7, rate: 1.15 });
        this.there('oof', them(e.who), 0.6, { n: e.who % 13, bus: 'voice', carry: 8 });
        break;
      case 'rout':
        this.there('flee', them(e.who), 0.85, { n: (e.who * 2 + (this.count % 2)) % 26, bus: 'voice', carry: 11, echo: 0.35 });
        this.there('snap', them(e.who), 0.4, { rate: 0.8, bus: 'near' });
        band.kick();
        break;
      case 'topple':
        this.fixture(world, e.prop, 'crash', 0.95);
        break;
      case 'relight':
      case 'burn':
        this.fixture(world, e.prop, 'fwoomp', 0.8);
        break;
      case 'break':
        this.there('splinter', me, 1, { carry: 12, echo: 0.35 });
        break;
      case 'crows':
        this.fixture(world, e.prop, 'birds', 0.75);
        break;
      case 'drop':
        this.start('mud', { gain: 0.9 });
        break;
      case 'pickup':
        this.start('heave', { gain: 0.45, bus: 'near' });
        break;
      case 'snag':
        this.start(e.how === 'horns' ? 'splinter' : 'caw', { gain: 0.7, rate: e.how === 'horns' ? 1.3 : 0.9 });
        break;
      case 'gust':
        this.gust = t;
        break;
      case 'herald':
        if (e.act === 'enter') this.there('horn', world.people.find((p) => p.kind === 'herald')?.pos ?? world.gate, 1.1, { n: 0, carry: 22, echo: 0.6 });
        else if (e.act === 'inhale') this.there('gasps', them(PYM), 0.5, { carry: 10 });
        else if (e.act === 'proclaim') band.mood = 'sour';
        else if (e.act === 'silenced') {
          band.mood = 'plain';
          this.there('horn', them(PYM), 0.5, { n: 1, rate: 1.45, carry: 9, long: 0.32 });
          this.there('crash', them(PYM), 0.45, { rate: 1.6, wait: 0.2, carry: 8 });
        } else {
          band.mood = 'plain';
          if (e.act === 'astonished') this.start('gasps', { gain: 0.6, echo: 0.2 });
        }
        break;
      case 'last':
        if (band.scene === 'fight') band.last(t);
        break;
      case 'beaten':
        this.there('land', them(e.who), 0.7, { carry: 8 });
        this.there('stick', them(e.who), 0.45, { wait: 0.18, carry: 8 });
        band.hush(t);
        break;
      case 'released': {
        const him = world.people.find((p) => p.id === e.who);
        band.tell(world.record.filter((d) => him?.spent.includes(d.cry)).map((d) => d.cry), t + TELLS, LINE);
        break;
      }
      case 'home': {
        // They go off with it. Whatever they have agreed on, it has a tune.
        band.tell(world.record.slice(-2).map((d) => d.cry), t + 0.5, LINE);
        break;
      }
      case 'heard': {
        // A long way off, and all of it at once: a dog, a shutter, and people asking one another what.
        const end = world.road[world.road.length - 14] ?? world.gate;
        const s = this.spot(end.x, end.z);
        this.start('town', { gain: 0.5, pan: s.pan * 0.7, low: 2300, echo: 0.5 });
        break;
      }
      case 'moth':
        this.there('flutter', them(e.who), 0.5, { carry: 9, bus: 'near' });
        break;
      case 'end':
        this.start('linenIn', { gain: 0.42, bus: 'near' });
        if (e.ending === 'dead') band.hush(t);
        break;
      default:
    }
  }

  private world: World | null = null;

  private power(act: string, me: { x: number; z: number }): void {
    switch (act) {
      case 'stamp':
        this.there('slap', me, 0.7, { carry: 14, rate: 1.5, echo: 0.3 });
        this.there('iron', me, 0.8, { carry: 12, rate: 0.6, echo: 0.3 });
        break;
      case 'clang':
        this.there('iron', me, 0.95, { n: this.count % 3, carry: 12, rate: 0.75, echo: 0.3 });
        this.there('thock', me, 0.5, { rate: 1.3 });
        break;
      case 'wail':
        this.there('linenOut', me, 0.7, { carry: 14, rate: 0.6, echo: 0.6 });
        this.there('oohs', me, 0.6, { n: 1, carry: 14, rate: 0.55, low: 1700, bus: 'voice', echo: 0.7 });
        break;
      case 'through':
        this.start('linenIn', { gain: 0.5, rate: 1.5, bus: 'near', echo: 0.3 });
        break;
      case 'ripple':
        this.there('splash', me, 1, { carry: 13, rate: 0.75, echo: 0.3 });
        this.there('swing', me, 0.6, { n: 2, rate: 0.55 });
        break;
      case 'both':
        this.start('swing', { n: 2, gain: 0.8, rate: 0.7, pan: -0.35 });
        this.start('swing', { n: 1, gain: 0.7, rate: 0.62, wait: 0.05, pan: 0.35 });
        break;
      case 'stuck':
        this.start('strain', { gain: 0.4, rate: 1.1 });
        break;
      case 'wave':
        this.there('flame', me, 0.95, { carry: 12, echo: 0.3 });
        break;
      case 'gust':
        this.there('wing', me, 1, { carry: 12, echo: 0.35 });
        break;
      case 'leap':
        this.there('lift', me, 0.95, { carry: 12, echo: 0.3 });
        break;
      case 'stoop':
        this.start('swing', { n: 2, gain: 0.8, rate: 0.62 });
        break;
      case 'fold':
        this.start('cloth', { gain: 0.4, rate: 0.8 });
        break;
      case 'toss':
        this.there('thock', me, 1.05, { carry: 12, echo: 0.3 });
        break;
      case 'charge':
        this.there('snort', me, 0.85, { carry: 10, echo: 0.2 });
        break;
      case 'slam':
        this.start('swing', { n: 2, gain: 0.9, rate: 0.45 });
        break;
      case 'flurry':
        this.there('slashes', me, 0.95, { carry: 10, echo: 0.2 });
        break;
      case 'catch':
        this.there('stick', me, 0.7, { rate: 1.2 });
        break;
      case 'burst':
        this.there('birds', me, 0.95, { carry: 12, echo: 0.25 });
        break;
      case 'peck':
        this.there('peck', me, 0.85, { carry: 10, echo: 0.15 });
        break;
      default:
        this.start('cloth', { gain: 0.4 });
    }
  }

  private fixture(world: World, id: string, name: Name, gain: number): void {
    const p = world.props.find((q) => q.id === id);
    const at = p && 'pos' in p ? (p.pos as { x: number; z: number }) : (world.heroes[0]?.pos ?? { x: 0, z: 0 });
    this.there(name, at, gain, { carry: 10, echo: 0.3 });
  }

  // ------------------------------------------------------------------ all the time

  loop(key: keyof Ears['loops'], name: Name, n: number, bus: Bus): Loop | null {
    const have = this.loops[key];
    if (have) return have;
    const b = this.kit.get(this.ctx, name, n);
    if (!b) return null;
    const { ctx } = this;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner();
    src.connect(gain);
    gain.connect(pan);
    pan.connect(this.bus[bus]);
    src.start(Math.max(0, this.now), n * 1.7);
    const l = { src, gain, pan };
    this.loops[key] = l;
    if (key === 'wheel') this.hill();
    return l;
  }

  hold(l: Loop | null, gain: number, pan: number, rate: number, tau = 0.12): void {
    if (!l) return;
    const t = this.now;
    l.gain.gain.setTargetAtTime(gain, t, tau);
    l.pan.pan.setTargetAtTime(clamp(pan, -1, 1), t, 0.08);
    l.src.playbackRate.setTargetAtTime(rate, t, 0.06);
  }

  /** The game has gone somewhere else. */
  to(stage: Where): void {
    const was = this.stage;
    this.stage = stage;
    const { band, now } = this;
    if (stage === 'dark') return this.off();
    if (stage === 'clay') {
      if (was === 'dark') {
        this.start('hiss', { gain: 0.3, rate: 1.4, bus: 'near' });
        this.start('fwoomp', { gain: 0.34, rate: 1.7, wait: 0.12, bus: 'near' });
      } else this.start('linenOut', { gain: 0.2, rate: 1.35, bus: 'near' });
      return;
    }
    if (stage === 'title') {
      if (was !== 'title') band.title(now + 0.8);
      if (was === 'sewing') this.start('sewing', { gain: 0.3, bus: 'near' });
    } else if (stage === 'play' && was === 'title') {
      this.start('linenOut', { gain: 0.34, bus: 'near' });
      this.start('rip', { gain: 0.35, wait: 0.1, bus: 'near' });
      this.start('rip', { gain: 0.3, wait: 0.55, bus: 'near' });
    } else if (stage === 'play' && was === 'album') {
      band.title(now + 0.6);
      this.start('linenOut', { gain: 0.36, bus: 'near' });
    } else if (stage === 'play' && was === 'stopped') this.start('linenOut', { gain: 0.2, rate: 1.35, bus: 'near' });
    // Nobody had touched anything until just now, so there has been no music to carry on with.
    else if (stage === 'play') band.title(now + 0.4);
    else if (stage === 'stopped') this.start('linenIn', { gain: 0.24, rate: 1.6, bus: 'near' });
  }

  /** A new night: nothing that was going to happen is going to happen. */
  again(): void {
    this.pull?.();
    this.pull = null;
    this.held = false;
    this.crier = -1;
    this.band.mood = 'plain';
    this.band.many = 0;
    this.abroad.again();
    this.hillside.again();
    this.campfire.again();
    this.uplands.again();
    this.city.again();
    // It was only out of manners. Everything else is told how loud to be sixty times a second, but nobody tells them.
    if (this.ended) this.bus.voice.gain.setTargetAtTime(VOICES, this.now, 0.1);
    this.ended = false;
    if (this.stage === 'stopped') this.band.title(this.now + 0.6);
  }

  /** Called every picture, after everything in it has happened. */
  update(world: World | null, view: View, dt: number): void {
    this.view = view;
    const { band, now, stage, ctx } = this;
    const shut = stage === 'stopped' || stage === 'album' || stage === 'closing' || stage === 'sewing';
    const pace = world && !shut ? world.pace : 1;

    if (world) {
      const hero = world.heroes.find((h) => h.cry) ?? (world.rival?.cry ? world.rival : world.heroes[0]);
      const c = hero?.cry ?? null;
      band.many = c ? world.people.filter((p) => p.belief?.cry === c.id && p.state !== 'gone').length : 0;
      let close = 0;
      let left = 0;
      let calm = 0;
      for (const p of world.people) {
        if (p.kind !== 'recruit' || p.state === 'gone' || p.state === 'flee') continue;
        left++;
        const d = hero ? Math.hypot(p.pos.x - hero.pos.x, p.pos.z - hero.pos.z) : 9;
        if (d < 5.5) close++;
        if (p.state === 'watch' || p.state === 'approach') calm++;
      }
      const heat = clamp(close / 4 + (5 - (hero?.stitches ?? 5)) * 0.1 + (left < 5 ? 0.15 : 0), 0, 1);
      band.heat += (heat - band.heat) * Math.min(1, dt * 1.6);
      if (stage === 'play' && band.scene === 'title') {
        if (world.phase === 'fight') band.fight(now);
        else if (world.phase === 'last') band.last(now);
        // Anywhere past that, it is somebody else's tune by now.
        else if (world.first ? !this.hillside.tune(world) : world.phase !== 'cornered' && !world.waiting) band.hush(now);
      }
      // There is one up on the hill from the start, whoever it was that started it.
      if (stage === 'play' && band.scene === 'off' && world.first && this.hillside.tune(world)) band.title(now + 0.8);
      // He has gone, and taken the tune with him. She has whatever she can remember of it.
      if (stage === 'play' && band.scene === 'off' && world.phase === 'road' && world.country && world.phaseT > 3) band.road(now + 1.2);
      // And if there is somebody else on the log, she might play it to them.
      if (stage === 'play' && band.scene === 'off' && this.campfire.alone(world)) band.road(now + 0.6);
      if (stage === 'play' && band.scene === 'off' && this.uplands.walking(world) && (world.upland?.t ?? 0) > 2.4) band.road(now + 0.9);
      if (band.scene === 'road' && world.phase !== 'road' && !this.campfire.alone(world) && !this.uplands.walking(world)) band.hush(now);
      // Nobody was playing anything when these came in.
      if (stage === 'play' && band.scene === 'off' && world.phase === 'fight' && world.phaseT < 0.4 && world.country?.camp) band.fight(now);

      const fire = this.spot(0, 0, 7);
      const wind = clamp(0.5 + 1.1 * Math.max(world.wind.strength, 1 - Math.abs(now - this.gust - 0.7) / 1.5), 0, 1.6);
      const quiet = shut ? 0.35 : 1;
      // Before any of it there was a hill, and then there was somewhere without any weather.
      const air = this.city.air(world) ?? (world.first ? this.hillside.air(world) : this.uplands.air(world));
      if (world.first) this.hillside.update(world, dt, quiet);
      else this.hold(this.loop('blaze', 'blaze', 0, 'world'), world.upland ? 0 : 0.5 * fire.gain * quiet, fire.pan, 0.5 + 0.5 * pace);
      this.hold(this.loop('windL', 'wind', 0, 'world'), (0.035 + 0.19 * wind) * quiet * air, -0.75, 0.6 + 0.4 * pace, 0.4);
      this.hold(this.loop('windR', 'wind', 1, 'world'), (0.03 + 0.18 * wind) * quiet * air, 0.75, 0.6 + 0.4 * pace, 0.5);
      // Whoever is in charge of the crickets goes to bed at about the time everybody else gets up.
      const dark = (world.country?.day ?? 0) < 0.45;
      const still = now > this.hush && dark && (world.phase === 'cornered' || world.waiting || world.phase === 'after' || world.phase === 'last' || world.phase === 'road' || world.phase === 'camp' || world.phase === 'fire' || (world.cost?.scene === 'city' && world.cost.it?.act !== 'stands')) ? 1 : 0;
      this.hold(this.loop('crickets', 'crickets', 0, 'world'), 0.028 * still * quiet, -0.4, 1, still ? 1.6 : 0.05);
      // Twelve people round a fire; or later on, however many there are of them in a square, until she comes in.
      const town = this.city.crowd(world) ?? this.uplands.crowd(world) ?? this.campfire.crowd(world) ?? this.abroad.crowd(world) ?? this.hillside.crowd(world);
      const m = town ? this.spot(town.x, town.z, 12) : this.spot(3, 0, 12);
      this.hold(this.loop('mutters', 'mutters', 0, 'world'), this.held || shut ? 0 : (town ? town.gain : 0.09 * Math.min(1, calm / 7)) * m.gain, m.pan, 1, this.held || world.phase === 'gate' ? 0.05 : 0.5);
      this.abroad.update(world, dt, quiet, pace);
      this.campfire.update(world, dt, quiet);
      this.uplands.update(world, dt, quiet);
      this.city.update(world, quiet);
      if (now > this.nextOwl && still && !shut) {
        this.nextOwl = now + 19 + 11 * ((this.count % 10) / 10);
        this.start('owl', { gain: 0.07, pan: 0.7, low: 1600, echo: 0.5 });
      }
    }

    // The wheel turns under everything, and runs down when nobody is turning it.
    const drone = stage === 'album' ? 0.1 : shut ? 0.05 : band.scene === 'title' ? 0.17 : band.scene === 'fight' ? 0.12 + 0.12 * band.heat : band.scene === 'cry' ? 0.2 + 0.022 * Math.min(10, band.many) : band.scene === 'last' ? 0.075 : band.scene === 'song' ? 0.09 : band.scene === 'gate' ? 0.16 : band.scene === 'become' ? 0.24 : band.scene === 'road' ? 0.035 : band.scene === 'city' ? 0.2 * band.near : 0;
    const wind = band.mood === 'sour' ? 0.944 : 1;
    this.hold(this.loop('wheel', 'wheel', 0, 'music'), drone, 0, wind, band.scene === 'off' ? 0.9 : 0.25);

    // Time holds its breath, and so does the sound of it.
    const film = this.abroad.inside && !shut;
    const v = this.held && !shut ? 260 : stage === 'stopped' ? 420 : film ? 3000 : (this.city.veil(world) ?? 9000);
    this.veil.frequency.setTargetAtTime(v, now, this.held ? 0.03 : 0.09);
    this.muffle.frequency.setTargetAtTime(stage === 'stopped' ? 500 : 900 + 14100 * clamp((pace - 0.22) / 0.78, 0, 1), now, 0.05);
    if (this.ended) return;
    // Indoors, in the dark, watching somebody else's life go by the wrong way.
    this.bus.world.gain.setTargetAtTime(this.quietly ? 0 : film ? 0.34 : 0.9, now, 0.08);
    this.bus.music.gain.setTargetAtTime(this.held ? 0.26 : stage === 'stopped' ? 0.22 : band.scene === 'cry' || band.scene === 'become' ? 0.78 : band.scene === 'fight' ? 0.5 : world?.first ? (band.scene === 'title' ? 0.36 : 0.78) : 0.62, now, this.held ? 0.03 : 0.1);
    if (stage !== 'stopped') band.tick(now, ctx instanceof OfflineAudioContext ? 0 : 0.14);
  }

  // ------------------------------------------------------------------ before there is anywhere to be

  /** Nobody is anywhere, and nothing that goes round is going round. */
  private off(): void {
    this.band.hush(this.now);
    this.humming?.();
    this.humming = null;
    for (const l of Object.values(this.loops)) this.hold(l ?? null, 0, 0, 1, 0.25);
  }
  private humming: (() => void) | null = null;
  private ticking = 0;
  private roared = -99;

  /** Marl, from the other side of the wheel. */
  mutter(who: number, text: string, line: SungLine | null = null): void {
    this.humming?.();
    this.humming = null;
    if (line) this.humming = this.sing(line, { gain: 0.6, echo: 0.1, low: 5200 });
    else this.voice(who, text, 'talk', { gain: LOUD.talk * 1.3, echo: 0.16, low: 9000 });
  }
  /** Whatever has just been done to it. */
  clay(what: 'slide' | 'take' | 'lean' | 'ease' | 'pressed' | 'lifted' | 'turned' | 'slip'): void {
    if (what === 'slide') this.start('tock', { gain: 0.42, bus: 'near' });
    else if (what === 'take') {
      this.start('tock', { gain: 0.7, rate: 0.8, bus: 'near' });
      this.start('board', { gain: 0.3, rate: 1.5, wait: 0.12, bus: 'near' });
    } else if (what === 'lean') this.press = this.start('squash', { gain: 0.72, bus: 'near' });
    else if (what === 'ease') {
      this.press?.();
      this.start('suck', { gain: 0.3, rate: 1.2, bus: 'near' });
    } else if (what === 'pressed') {
      this.start('tock', { gain: 0.5, rate: 0.62, bus: 'near' });
      this.start('huff', { gain: 0.22, wait: 0.1, bus: 'near' });
    } else if (what === 'lifted') this.start('suck', { gain: 0.55, rate: 0.85, bus: 'near' });
    else if (what === 'slip') {
      this.start('tock', { gain: 0.8, rate: 1.25, bus: 'near' });
      this.start('board', { gain: 0.34, rate: 1.9, wait: 0.42, bus: 'near' });
    }
    else this.start('creak', { gain: 0.24, rate: 0.7, bus: 'near' });
  }
  private press: (() => void) | null = null;
  pour(): void {
    this.roared = this.now;
    this.start('pour', { gain: 0.9, wait: 0.5, bus: 'near' });
  }
  /** A small room with a fire in it. `spin` is how fast the wheel is going, and `rub` how much there is of a hand on it. */
  bench(o: { spin: number; rub: number } | null, dt: number): void {
    const { now, stage } = this;
    const quiet = stage === 'stopped' ? 0.25 : 1;
    const dark = stage === 'dark';
    const since = now - this.roared;
    const roar = since < 60 ? Math.exp(-Math.max(0, since - 5) / 9) : 0;
    this.hold(this.loop('blaze', 'blaze', 0, 'near'), (0.13 + 0.3 * roar) * quiet, 0.2, 0.6, 0.5);
    this.hold(this.loop('potter', 'potter', 0, 'near'), (o ? 0.3 * Math.min(1, o.spin * 1.4) : 0) * quiet, 0, Math.max(0.3, o?.spin ?? 0.3), 0.2);
    this.hold(this.loop('slick', 'slick', 0, 'near'), (o ? 0.26 * o.rub : 0) * quiet, 0.1, 0.9 + 0.2 * (o?.rub ?? 0), 0.12);
    this.ticking -= dt;
    if (this.ticking < 0 && dark && since > 6 && since < 90) {
      this.ticking = 0.25 + 1.3 * Math.abs(Math.sin(now * 5.1)) + since * 0.01;
      this.start('tink', { gain: 0.1 + 0.12 * Math.abs(Math.sin(now * 2.7)), pan: 0.3 * Math.sin(now * 3), echo: 0.2, bus: 'near' });
    }
    this.bus.world.gain.setTargetAtTime(0.9, now, 0.08);
    this.muffle.frequency.setTargetAtTime(stage === 'stopped' ? 500 : 15000, now, 0.05);
  }

  // ------------------------------------------------------------------ not in the field at all

  move(): void {
    if (this.spare('move', 0.03)) this.start('snap', { gain: 0.2, rate: 1.5, bus: 'near' });
  }
  choose(): void {
    this.start('snap', { gain: 0.42, rate: 0.55, bus: 'near' });
    this.start('cloth', { gain: 0.24, rate: 1.4, bus: 'near' });
  }
  /** One more picture is being sewn. */
  sew(cry: CryId | ThingId, i: number): void {
    this.start('sew', { gain: 0.34, rate: 0.8, bus: 'near' });
    this.start('sew', { gain: 0.26, rate: 0.75, wait: 0.55, bus: 'near' });
    this.band.page(cry, i, this.now + 0.03);
  }
  closing(sung: boolean): void {
    this.band.close(this.now + 0.05, sung);
  }
}
