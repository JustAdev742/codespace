// Tenter, from outside the wall of it to when the last of them has gone home; and wherever she has to go to from there;
// and a small warm room, and what is going on under the window; and then a hill with nothing on it at all.

import { ARCHWAY, CASEMENT, HERS, LEANS, ROOM, STANDS_AT, TROUGH, cityAt } from '../sim/city.ts';
import { left, standing } from '../sim/cost.ts';
import { HOUSES, hillY } from '../sim/hill.ts';
import { HANGS, HUMMING, PUSH, goes } from '../sim/linen.ts';
import type { Reckoning } from '../sim/reckon.ts';
import { SEES } from '../sim/tenter.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { inTown, toTown } from '../sim/valley.ts';
import { flat, lerp, smooth } from '../sim/vec.ts';
import { tuneOf } from '../sim/past.ts';
import { HUM } from '../sim/words/home.ts';
import { HYMN } from '../sim/words/chair.ts';
import type { SungLine } from './chorus.ts';
import type { Ears } from './ears.ts';
import type { Name } from './sounds.ts';
import type { Verse } from './tune.ts';

type At = { x: number; z: number };
const [square, feet, window_, door, trough] = [inTown(0, -6), inTown(STANDS_AT.u, STANDS_AT.v), inTown(HERS.u, CASEMENT.v), inTown(HERS.u - 0.6, HERS.v + 1.55), inTown(TROUGH.u, TROUGH.v)];
/** How far across that hill it is before there is any weather. */
const ALL = 40;

export class CitySounds {
  private readonly ears: Ears;
  private breath = 0;
  private flap = 0;
  private bird = 0;
  private hum: (() => void) | null = null;
  /** Everything has stopped, and isn't going to start again. */
  private over = false;

  constructor(ears: Ears) {
    this.ears = ears;
  }

  again(): void {
    this.breath = this.flap = this.bird = 0;
    this.hum?.();
    this.hum = null;
    this.over = false;
  }

  /** Whether there is only the one thing left to listen to. */
  get rung(): boolean {
    return this.over;
  }

  // ------------------------------------------------------------------ what it is like there

  /** Forty feet of it, and it has only ever learnt the one sentence. */
  voice(world: World): { rate: number; gain: number; carry: number } {
    const k = smooth(((world.cost?.it?.tall ?? 1) - 1) / 5.5);
    return { rate: lerp(1, 0.6, k), gain: lerp(1.15, 1.7, k), carry: 24 * k };
  }

  /** How much weather there is. Not so much indoors; and on that hill none, until there is somewhere for it to be. */
  air(world: World): number | null {
    const c = world.cost;
    if (!c || c.scene === 'back') return null;
    if (this.over) return 0;
    if (c.scene === 'chair') return c.part === 'step' ? 0.7 : 0.16;
    if (c.scene === 'linen') return 0.9 * this.country(c);
    return 1;
  }
  /** From nothing at all to a morning. */
  private country(c: Reckoning): number {
    return smooth(((c.hands?.front ?? -20) + 4) / ALL);
  }

  crowd(world: World): (At & { gain: number }) | null {
    const c = world.cost;
    if (!c) return null;
    if (c.scene === 'back') return world.upland ? { ...square, gain: 0.05 } : null;
    if (c.scene === 'linen') return { ...square, gain: 0 };
    if (c.scene === 'chair') return { ...window_, gain: c.part === 'step' ? 0 : 0.05 * (1 - (c.company?.shut ?? 0)) };
    const { t } = c;
    const much: Record<string, number> = {
      road: 0.13, desk: 0.14,
      // As many people as that, and not one of them breathing.
      mark: t < SEES - 1.1 ? 0.035 * (1 - smooth(t / 2.4)) + 0.006 : 0.05 + 0.13 * smooth((t - SEES) / 1.5),
      free: 0.13, down: t < 7.6 ? 0.12 : 0.015, out: 0.05, hub: 0.11, falls: 0.12,
    };
    return { ...square, gain: much[c.part] ?? 0 };
  }

  /** What there is on the other side of a wall of what they are playing. */
  veil(world: World | null): number | null {
    const c = world?.cost;
    const h = world?.heroes[0];
    if (!c || !h || c.scene !== 'city') return null;
    const { u, v } = toTown(h.pos.x, h.pos.z);
    const { x, z } = cityAt(0, ARCHWAY.v);
    // There is only the one hole in it.
    const by = 1 / (1 + (Math.max(0, flat(h.pos, { x, z }) - 1.4) / 5) ** 1.5);
    return Math.abs(u) < 15 && v < ARCHWAY.v + 0.6 ? 9000 : 520 + 4600 * by;
  }

  foot(world: World, p: { x: number; y: number; z: number }): { name: 'linen' | 'board' | 'step' | 'dirt' | 'cobble'; gain: number } | null {
    const c = world.cost;
    if (!c || c.scene === 'back') return null;
    if (c.scene === 'linen') {
      const v = c.hands;
      if (!v || Math.hypot(p.x + 12.6, p.z - 2.5) > v.front) return { name: 'linen', gain: 0.42 };
      if (p.y > hillY(p.x, p.z) + 0.2) return { name: 'board', gain: 0.4 };
      return Math.abs(p.z) < 3 ? { name: 'dirt', gain: 0.3 } : { name: 'step', gain: 0.24 };
    }
    const { u, v } = toTown(p.x, p.z);
    if (u > ROOM.u0 && v > ROOM.v0 && v < ROOM.v1) return { name: 'board', gain: 0.32 };
    if (v < ARCHWAY.v + 0.9) return { name: 'cobble', gain: 0.36 };
    return Math.abs(u) < 3 ? { name: 'dirt', gain: 0.32 } : { name: 'step', gain: 0.28 };
  }

  // ------------------------------------------------------------------ what they are playing

  private verses(c: Reckoning): Verse[] {
    return standing(c.kept).map((d) => ({ thing: d.thing, mood: d.mood, size: d.size }));
  }

  /** The verse that has just turned out not to be about anybody. */
  private lost(c: Reckoning, part: string | undefined): Verse | null {
    const p = c.kept.pieces.find((q) => q.said.part === part);
    return p ? { thing: p.said.thing, mood: p.said.mood, size: p.said.size } : null;
  }

  private music(c: Reckoning): void {
    const { band, now } = this.ears;
    const n = left(c.kept).length;
    const plays: Record<string, number> = { road: 0.8, desk: 0.5, free: 0.72, down: c.t < 4.6 ? 0.8 : 0, out: c.t > 5 ? 0.6 : 0, hub: 0.72, falls: c.t < 1.4 ? 0.8 : c.t > 6.6 ? 0.7 : 0 };
    const on = c.scene !== 'city' || n === 0 ? 0 : c.part === 'mark' ? (c.t > SEES ? 1 : 0) : (plays[c.part] ?? 0);
    band.near += (on - band.near) * 0.05;
    if (on > 0 && (band.scene === 'off' || band.scene === 'road') && this.ears.playing) band.city(now + 0.15, this.verses(c));
    if (on === 0 && band.scene === 'city' && band.near < 0.08) band.hush(now);
  }

  // ------------------------------------------------------------------ what happens

  event(world: World, e: SimEvent): void {
    const c = world.cost;
    if (!c) return;
    const { ears } = this;
    const { band, now } = ears;
    if (e.type === 'gate' && c.scene === 'city') {
      // As it has always gone. A drum, some way off; one long breath in; and
      band.gate(now + 0.1, standing(c.kept)[0]?.mood ?? 'plain');
      return;
    }
    if (e.type !== 'cost') return;
    const h = world.heroes[e.hero ?? 0] ?? world.heroes[0];
    if (!h) return;
    const who = e.who === undefined ? null : (world.people.find((p) => p.id === e.who) ?? world.country?.souls.find((s) => s.id === e.who) ?? world.first?.souls.find((s) => s.id === e.who));
    const them: At = who?.pos ?? h.pos;
    const near = (name: Name, gain: number, rate = 1, wait = 0): void => void ears.start(name, { gain, rate, wait, bus: 'near', echo: 0.1 });
    const there = (name: Name, at: At, gain: number, o: Parameters<Ears['there']>[3] = {}): void => void ears.there(name, at, gain, { carry: 18, echo: 0.25, ...o });
    switch (e.act) {
      case 'part':
        if (e.part === 'falls') band.near = 0.8;
        break;
      case 'seen':
        // They have been waiting since Tuesday.
        band.near = 1;
        band.city(now + 0.05, this.verses(c));
        there('boom', feet, 0.9, { rate: 0.6 });
        there('oohs', square, 1, { bus: 'voice', wait: 0.1 });
        there('cheers', square, 0.8, { bus: 'voice', wait: 0.7 });
        there('claps', square, 0.6, { wait: 1.3 });
        break;
      case 'turns':
        there('cloth', them, 0.4, { carry: 6 });
        break;
      case 'stoops':
        there('swells', feet, 1, { rate: 0.55, carry: 26 });
        for (let i = 0; i < 4; i++) there('strain', feet, 0.5, { rate: 0.5 + 0.06 * i, wait: 0.25 + 0.4 * i, n: i % 3, carry: 24 });
        there('gasps', square, 0.8, { bus: 'voice', wait: 0.5 });
        break;
      case 'grab':
        near('cloth', 0.9, 0.7);
        near('snap', 0.7, 0.6, 0.04);
        near('ugh', 0.6, 1, 0.08);
        there('swells', feet, 0.8, { rate: 0.7, wait: 0.2, carry: 26 });
        there('oohs', square, 0.8, { bus: 'voice', wait: 0.35 });
        break;
      case 'face':
        // It is a long way up, and there is nobody else there.
        band.hush(now);
        there('inward', feet, 0.8, { rate: 0.5, carry: 30 });
        break;
      case 'out': {
        const wet = e.n === 2;
        there(wet ? 'splash' : 'land', wet ? trough : h.pos, 0.9, { carry: 10 });
        near(wet ? 'plash' : 'mud', 0.5, 1, 0.06);
        near('oof', 0.5, 1.1, 0.05);
        there('swells', inTown(LEANS.u, LEANS.v), 0.6, { rate: 0.62, wait: 0.9, carry: 24 });
        break;
      }
      case 'needle':
        near('snip', 0.4, 0.8);
        near('sew', 0.4, 0.9, 0.2);
        break;
      case 'fast':
        for (let i = 0; i < 4; i++) near('sew', 0.55, 0.8 + 0.07 * i, 0.24 * i);
        near('tighten', 0.6, 1, 1.05);
        near('thock', 0.7, 0.8, 1.3);
        break;
      case 'falls': {
        const v = this.lost(c, e.part);
        band.hush(now);
        for (const [i, rate] of [0.5, 0.62, 0.78].entries()) there('rip', feet, 1.1, { rate, wait: i * 0.36, carry: 30, echo: 0.5 });
        if (v) band.back(now + 0.25, v, 2.6, 1.1);
        there('gasps', square, 0.9, { bus: 'voice', wait: 0.2 });
        there('lessens', feet, 0.8, { rate: 0.6, wait: 0.7, carry: 26 });
        for (let i = 0; i < 7; i++) near('flutter', 0.26, 0.8 + 0.05 * i, 1.4 + 0.42 * i);
        there('oohs', square, 0.5, { bus: 'voice', wait: 3.4, rate: 0.94 });
        break;
      }
      case 'asks':
        band.hush(now);
        break;
      case 'stays':
        near('cloth', 0.3, 0.9);
        band.plain(now + 0.7);
        break;
      case 'goes':
        for (let i = 0; i < 9; i++) near('flutter', 0.34 - 0.025 * i, 0.9 + 0.05 * i, 0.5 + 0.5 * i);
        near('sewing', 0.22, 0.7, 0.4);
        band.plain(now + 1.4);
        break;
      case 'light':
        there('tink', door, 0.4, { carry: 12 });
        there('creak', door, 0.4, { carry: 12, wait: 0.2, rate: 1.1 });
        break;
      case 'shush':
        there('puff', them, 0.5, { carry: 8, rate: 1.5 });
        break;
      case 'through':
        near('cloth', 0.3);
        break;
      // -------- what it looked like, and what it was
      case 'again':
        near('sew', 0.6, 0.85);
        near('lift', 0.5, 0.8, 0.1);
        there('oohs', h.pos, 0.5, { bus: 'voice', wait: 0.3 });
        break;
      case 'leans':
        there('cloth', them, 0.3, { carry: 6 });
        break;
      case 'laughs':
        there('laughs', them, 0.95, { bus: 'voice', carry: 10 });
        there('chuckle', them, 0.7, { bus: 'voice', wait: 1.5, carry: 10 });
        band.hush(now);
        break;
      case 'floor':
        there('land', them, 0.6, { carry: 9, rate: 0.9 });
        there('laughs', them, 0.7, { bus: 'voice', n: 1, wait: 0.25, carry: 10 });
        break;
      case 'aloud':
        band.hush(now);
        // Three valleys away.
        ears.start('snap', { gain: 0.8, rate: 0.6, bus: 'near', echo: 0.8 });
        ears.start('rip', { gain: 0.3, rate: 0.5, wait: 0.4, echo: 0.9, low: 1800, pan: 0.4 });
        // And up they all go, that have been sitting on everybody all this time.
        near('flutter', 0.4, 0.9, 0.5);
        near('flutter', 0.5, 1.05, 1.0);
        ears.start('flutter', { gain: 0.35, rate: 0.8, wait: 1.7, bus: 'near', echo: 0.4, pan: 0.2 });
        band.plain(now + 2.2);
        break;
      // -------- somebody's front room
      case 'known':
      case 'rope':
        near('rip', 0.4, 0.85);
        near('flutter', 0.45, 0.95, 0.5);
        near('flutter', 0.3, 1.05, 1.0);
        if (e.act === 'rope') near('cloth', 0.6, 0.6, 0.1);
        break;
      case 'sings':
        near('sew', 0.5, 0.9);
        near('cloth', 0.4, 0.8, 0.1);
        break;
      case 'shutter':
        this.hum?.();
        there('board', window_, 1, { rate: 0.75 });
        there('slam', window_, 0.6, { wait: 0.55, rate: 1.1 });
        there('thock', window_, 0.6, { wait: 0.75, rate: 0.8 });
        break;
      case 'sat':
        near('bench', 0.7, 0.9);
        near('creak', 0.6, 0.8, 0.25);
        band.plain(now + 1.6);
        break;
      case 'verse':
        this.hymn(c, e.n ?? 0);
        break;
      case 'says':
        near('huff', 0.3, 0.9);
        break;
      case 'home':
        there('cloth', them, 0.3, { carry: 7 });
        break;
      case 'opens':
        // Hers first, and it sticks; and then everybody else's.
        there('tink', door, 0.5, { carry: 12 });
        there('creak', door, 0.7, { carry: 12, wait: 0.15, rate: 0.85 });
        there('thock', door, 0.4, { carry: 12, wait: 1.1, rate: 0.8 });
        for (let i = 0; i < 5; i++) there('board', inTown(i % 2 ? 8 : -8, -2 - i * 2.4), 0.55, { rate: 1 + 0.05 * i, wait: 0.35 * i, carry: 16 });
        band.plain(now + 1.8);
        break;
      // -------- and home
      case 'given': {
        near('snip', 0.8);
        near('flutter', 0.6, 0.9, 0.35);
        near('flutter', 0.4, 1, 0.9);
        // Somebody puts a light on, a long way off; and by the time anybody hears it, they are there.
        const g = goes(Math.max(0, (c.kept.given.length || 1) - 1));
        ears.start('flutter', { gain: 0.3, wait: g.there - 0.1, pan: -0.2, echo: 0.35, rate: 1.1 });
        ears.start('tink', { gain: 0.3, wait: g.there + 0.55, pan: 0.15, echo: 0.4, rate: 0.9 });
        ears.start('laughs', { gain: 0.16, wait: g.says + 2.3, pan: 0.2, echo: 0.4, bus: 'voice', low: 3200, rate: 1.25 });
        break;
      }
      case 'risen': {
        const v = c.hands;
        const house = v?.houses.find((q) => q.id === e.part);
        const at = HOUSES[(e.part ?? 'foundry') as keyof typeof HOUSES] ?? HOUSES.foundry;
        if (house?.how === 'told') {
          for (let i = 0; i < 3; i++) there('sew', at, 0.8, { rate: 0.6 + 0.08 * i, wait: 0.26 * i });
          there('swells', at, 0.5, { rate: 1.2 });
        } else {
          there('board', at, 0.8, { rate: 0.7 });
          there('thock', at, 0.7, { rate: 0.7, wait: 0.3 });
          there('cloth', at, 0.7, { rate: 0.6, wait: 0.1 });
        }
        break;
      }
      case 'hums':
        this.marl(world, e.part === 'told');
        break;
      case 'hangs':
        this.hum?.();
        this.hum = this.hums = null;
        near('swing', 0.4, 0.7, 0.1);
        near('heave', 0.55, 1, 0.75);
        near('strain', 0.42, 0.8, 1.2);
        // It goes on the hook that it came off.
        near('iron', 0.85, 0.72, HANGS.up - 0.02);
        near('creak', 0.6, 0.6, HANGS.up + 0.25);
        break;
      case 'stops':
        // She has heard somebody.
        this.hum?.();
        this.hum = this.hums = null;
        break;
      case 'rings':
        this.ring();
        break;
      default:
    }
  }

  /** It has been going since the door was shut, last time. It is the same tune as all the others. */
  private hymn(c: Reckoning, n: number): void {
    const text = HYMN[n % HYMN.length] as string;
    const shut = c.company?.shut ?? 0;
    const s = this.ears.spot(window_.x, window_.z, 9);
    const line: SungLine = { text, thing: null, half: n % 2 ? 1 : 0, last: n % 4 > 1, mood: 'sweet', by: 'pilgrims' };
    this.hum = this.ears.sing(line, { gain: lerp(0.85, 0.16, shut) * Math.max(0.4, s.gain), pan: s.pan * 0.7, low: lerp(2600, 420, shut), echo: 0.25 });
  }

  private marl(world: World, told: boolean, i = 0): void {
    const { ears } = this;
    const at = HUMMING;
    const s = ears.spot(at.x, at.z, 12);
    const line: SungLine = { text: HUM[i % HUM.length] as string, thing: tuneOf(world.past), half: i % 2 ? 1 : 0, last: i % 4 > 1, mood: 'plain', by: told ? 'gold' : 'marl' };
    this.hum = ears.sing(line, { gain: (told ? 0.95 : 0.85) * Math.max(0.35, s.gain), pan: s.pan * 0.8, low: 9000, echo: told ? 0.55 : 0.14 });
    this.hums = { told, i, till: ears.now + 3.6 };
  }
  private hums: { told: boolean; i: number; till: number } | null = null;

  /** Nothing in this game has ever rung true. */
  private ring(): void {
    const { ears } = this;
    this.hum?.();
    this.hum = null;
    this.hums = null;
    this.over = true;
    ears.band.hush(ears.now);
    ears.toll(PUSH);
  }

  // ------------------------------------------------------------------ all the time

  update(world: World, quiet: number): void {
    const c = world.cost;
    const h = world.heroes[0];
    if (!c || !h) return;
    const { ears } = this;
    const { now, band } = ears;
    if (this.over) return;
    const was = c.t;
    if (c.scene === 'city' && c.part === 'mark') {
      // One long breath in; and then everybody in the band looks at everybody else.
      if (band.scene === 'gate' && was > 1.75) {
        const v = this.verses(c)[0];
        if (v) band.omen(now, v, 1.7);
        else band.hush(now);
      }
    }
    if (c.part !== 'mark' || was > SEES) this.music(c);

    // It breathes, if anybody listens.
    const tall = c.it?.tall ?? 0;
    if (c.scene === 'city' && tall > 2.5 && (c.part !== 'mark' || was > SEES) && now > this.breath) {
      this.breath = now + 5.2;
      ears.there('inward', feet, 0.34 * smooth((tall - 2) / 4) * quiet, { carry: 16, rate: 0.42, low: 1100 });
    }
    // Five of them out there on hooks, and nothing between here and the sea.
    if (c.scene === 'city' && (c.part === 'hub' || c.part === 'road') && now > this.flap) {
      this.flap = now + 1.6 + 1.9 * Math.abs(Math.sin(now * 1.9));
      const f = inTown(Math.sin(now) * 5, 14 + 4 * Math.cos(now * 1.3));
      ears.there('sheet', f, 0.3 * quiet, { carry: 8, rate: 0.7 + 0.15 * Math.sin(now * 3), low: 3600 });
    }
    if (this.hums && now > this.hums.till && c.scene === 'linen' && c.part === 'bell' && !c.hands?.hung) this.marl(world, this.hums.told, this.hums.i + 1);

    const fire = ears.spot(inTown(17, -3.7).x, inTown(17, -3.7).z, 4);
    ears.hold(ears.loop('hearth', 'blaze', 0, 'world'), c.scene === 'chair' && c.part !== 'step' ? 0.3 * fire.gain * quiet : 0, fire.pan, 0.55, 0.5);
    const birds = c.scene === 'linen' ? 0.16 * this.country(c) : c.scene === 'chair' && c.part === 'step' ? 0.12 + 0.24 * smooth((c.t - (c.used.opens ?? 1e9) - 3.4) / 2.4) : c.scene === 'city' && (world.country?.day ?? 0) > 0 ? 0.05 : 0;
    if (c.scene !== 'back') ears.hold(ears.loop('dawn', 'dawn', 0, 'world'), birds * quiet, 0.25, c.scene === 'city' ? 0.8 : 1, 0.8);
    if (c.scene === 'city' && c.part !== 'dusk' && now > this.bird) {
      this.bird = now + 9 + 8 * Math.abs(Math.sin(now));
      ears.start('birds', { gain: 0.05 * quiet, rate: 1.3, pan: Math.sin(now * 2) * 0.7, low: 2600, echo: 0.5 });
    }
  }
}
