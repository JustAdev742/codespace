// A night with somebody in it: a log, whoever that is coming over the wall, and later on a fire that isn't hers,
// with six people round it who were talking about her until she sat down.

import { PELL } from '../sim/pell.ts';
import { hearth, turnOf, type Fireside } from '../sim/fire.ts';
import type { Camp } from '../sim/camp.ts';
import type { Detail } from '../sim/tale.ts';
import type { SimEvent, World } from '../sim/types.ts';
import type { Ears } from './ears.ts';
import type { Verse } from './tune.ts';

type At = { x: number; z: number };

const verse = (d: Pick<Detail, 'thing' | 'mood' | 'size'>): Verse => ({ thing: d.thing, mood: d.mood, size: d.size });

export class Campfire {
  private readonly ears: Ears;
  /** How many of the things he saw have been sewn, since anybody was listening. */
  private shown = 0;
  /** The last thing that anybody said that wasn't so. */
  private lie: Verse | null = null;
  /** Where a child was, a step ago. */
  private readonly was = { x: 0, z: 0, d: 0 };

  constructor(ears: Ears) {
    this.ears = ears;
  }

  again(): void {
    this.shown = 0;
    this.lie = null;
  }

  private at(world: World, id: number): At {
    if (id < 0) return world.heroes[-1 - id]?.pos ?? { x: 0, z: 0 };
    return world.country?.souls.find((s) => s.id === id)?.pos ?? world.people.find((p) => p.id === id)?.pos ?? world.heroes[0]?.pos ?? { x: 0, z: 0 };
  }

  event(world: World, e: SimEvent): void {
    const c = world.country?.camp;
    if (!c) return;
    const { ears } = this;
    const { now, band } = ears;
    switch (e.type) {
      case 'pell': {
        const p = this.at(world, PELL);
        if (e.act === 'over') {
          // Two stones that were never meant to be stood on.
          ears.there('cobble', p, 0.8, { rate: 0.8, carry: 12 });
          ears.there('cobble', p, 0.6, { rate: 1.25, wait: 0.21, carry: 12 });
          ears.there('huff', p, 0.6, { rate: 1.5, wait: 0.42, bus: 'voice', carry: 11 });
          ears.there('land', p, 0.7, { rate: 1.3, wait: 0.62, carry: 12 });
        } else if (e.act === 'sit') {
          ears.there('board', p, 0.5, { rate: 1.25 });
          ears.there('cloth', p, 0.4, { rate: 1.2, wait: 0.06 });
        } else if (e.act === 'oh') ears.there('gaspOne', p, 0.75, { n: 12, rate: 1.1, bus: 'voice', carry: 14 });
        else if (e.act === 'down') ears.there('land', p, 0.45, { rate: 1.35, wait: 0.3, carry: 9 });
        break;
      }
      case 'men':
        // They were there already. It was only that nobody had looked round.
        band.hush(now);
        ears.start('stamp', { gain: 0.6, rate: 0.78, echo: 0.4 });
        ears.start('fwoomp', { gain: 0.4, rate: 1.3, wait: 0.03, echo: 0.2 });
        ears.start('stick', { gain: 0.35, rate: 0.8, wait: 0.24, pan: -0.5 });
        ears.start('cough', { gain: 0.2, wait: 0.9, pan: 0.5 });
        break;
      case 'mien':
        this.mien(world, e.hero, e.how, c);
        break;
      case 'fire':
        if (c.fire) this.fire(world, c.fire, e.act);
        break;
      case 'spun': {
        const f = c.fire;
        const t = f?.tale.tellings.at(-1);
        if (!f || !t) break;
        const [was, is] = [t.was >= 0 ? t.before[t.was] : t.before[0], t.now >= 0 ? t.after[t.now] : t.after[0]];
        const k = hearth(world);
        ears.start('sew', { gain: 0.5, bus: 'near' });
        ears.start('sewing', { gain: 0.3, wait: 0.08, bus: 'near' });
        band.retell(now + 0.12, e.habit, e.did, was ? verse(was) : null, is ? verse(is) : null, 1.35, ears.spot(k.x, k.z).pan * 0.4);
        if (e.did === 'grow' || e.did === 'sour') ears.there('oohs', k, 0.34, { wait: 0.5, bus: 'voice', carry: 9 });
        this.lie = is ? verse(is) : was ? verse(was) : null;
        break;
      }
      case 'sworn':
        // She has never done that before.
        band.hush(now);
        ears.dip(0.3, 1.6, 0.6);
        ears.there('gasps', hearth(world), 0.4, { wait: 1.1, carry: 9 });
        break;
      case 'moth':
        if (!c.fire) break;
        ears.start('flutter', { gain: 0.6, bus: 'near' });
        ears.start('flutter', { gain: 0.4, wait: 0.45, rate: 1.1, bus: 'near' });
        // And there is something it likes the look of.
        ears.start('cloth', { gain: 0.22, wait: 1.15, rate: 1.7, bus: 'near' });
        for (let i = 0; i < 4; i++) ears.start('snap', { gain: 0.16 + 0.03 * i, wait: 1.5 + i * 0.27, rate: 1.7 - i * 0.12, bus: 'near' });
        break;
      case 'unsaid':
        ears.start('rip', { gain: 0.5, bus: 'near', echo: 0.12 });
        ears.start('flutter', { gain: 0.35, wait: 0.7, rate: 0.95, bus: 'near' });
        // The same tune, going home.
        if (this.lie) band.back(now + 0.1, this.lie, 1.7, 0.85);
        break;
      default:
    }
  }

  private mien(world: World, hero: number, how: string, c: Camp): void {
    const { ears } = this;
    const me = this.at(world, -1 - hero);
    const near = { carry: 9 } as const;
    switch (how) {
      case 'laugh':
        ears.there('chuckle', me, 0.95, { n: hero === 0 ? 0 : 1, bus: 'voice', ...near });
        ears.there('cloth', me, 0.35, near);
        // Down on her own knee.
        for (let i = 0; i < 3; i++) ears.there('mud', me, 0.3, { rate: 1.6, wait: 0.24 + i * 0.436, ...near });
        break;
      case 'wince':
        ears.there('ugh', me, 0.42, { n: 1, rate: 1.12, bus: 'voice', ...near });
        ears.there('cloth', me, 0.45, { rate: 1.15, ...near });
        break;
      case 'pour': {
        const at = c.fire && c.fire.pour >= 0 ? this.at(world, c.fire.pour) : me;
        ears.there('tock', at, 0.5, { rate: 1.7, ...near });
        ears.there('gurgle', at, 0.75, { rate: 1.75, wait: 0.24, ...near });
        ears.there('gurgle', at, 0.55, { rate: 2.1, wait: 0.85, ...near });
        break;
      }
      case 'boots':
        ears.there('creak', me, 0.32, { rate: 1.5, wait: 0.1, ...near });
        ears.there('mud', me, 0.34, { rate: 1.2, wait: 0.35, ...near });
        ears.there('creak', me, 0.24, { rate: 1.35, wait: 0.75, ...near });
        break;
      case 'give':
      case 'send':
        ears.there('swing', me, 0.3, { rate: 1.3, ...near });
        ears.there('cloth', me, 0.4, near);
        break;
      default:
    }
  }

  private fire(world: World, f: Fireside, act: string): void {
    const { ears } = this;
    const { now, band } = ears;
    const k = hearth(world);
    switch (act) {
      case 'sit':
        // It was a good one. It isn't any good now that she is here.
        this.shown = 0;
        band.hush(now);
        ears.there('laughs', k, 0.32, { bus: 'voice', carry: 12, long: 0.9 });
        ears.start('board', { gain: 0.45, wait: 0.55 });
        ears.start('cloth', { gain: 0.4, wait: 0.5 });
        break;
      case 'saw':
        this.shown = 0;
        break;
      case 'open': {
        const { teller, who } = turnOf(f);
        const s = ears.spot(this.at(world, who).x, this.at(world, who).z, 12);
        ears.there('cloth', this.at(world, who), 0.4, { rate: 0.9, carry: 8 });
        if (who >= 0) band.lean(now + 0.25, teller.habit, s.gain * 1.2, s.pan * 0.6);
        break;
      }
      case 'settle':
        band.plain(now + 0.35);
        break;
      case 'sleep':
        ears.start('cloth', { gain: 0.4, rate: 0.8 });
        ears.start('huff', { gain: 0.3, rate: 0.72, wait: 0.6, bus: 'near' });
        break;
      case 'morning':
        ears.start('cloth', { gain: 0.45, rate: 1.1 });
        ears.start('huff', { gain: 0.26, rate: 0.9, wait: 0.2, bus: 'near' });
        break;
      default:
    }
  }

  /** Whoever is sitting there, and how much they have got to say for themselves while somebody else has the floor. */
  crowd(world: World): (At & { gain: number }) | null {
    const c = world.country?.camp;
    if (c?.part !== 'fire' || !c.fire) return null;
    const k = hearth(world);
    return { x: k.x, z: k.z, gain: c.fire.stage === 'sit' || c.fire.stage === 'settle' || c.fire.stage === 'off' ? 0.08 : 0.028 };
  }

  /** Whether she has got the tune to herself for the time being. */
  alone(world: World): boolean {
    const c = world.country?.camp;
    return c?.part === 'field' && world.phaseT > 1.6 && !c.asking;
  }

  update(world: World, dt: number, quiet: number): void {
    const c = world.country?.camp;
    const { ears } = this;
    if (!c) return;
    const k = hearth(world);
    const near = ears.spot(k.x, k.z, 5.5);
    const lit = c.part === 'walk' || c.part === 'fire' ? 1 : c.part === 'sleep' ? 0.6 : 0;
    ears.hold(ears.loop('hearth', 'blaze', 0, 'world'), 0.46 * lit * near.gain * quiet, near.pan * 0.6, 0.82, 0.5);

    // Each thing he saw, as it was. There is only ever one string on it.
    const f = c.part === 'fire' ? c.fire : null;
    if (f && f.stage === 'saw' && f.shown > this.shown) {
      const d = f.tale.first[f.shown - 1];
      this.shown = f.shown;
      if (d) {
        ears.start('sewing', { gain: 0.34, bus: 'near' });
        ears.band.retell(ears.now + 0.08, 'forget', 'swap', null, verse(d), 1.3, 0);
        this.lie = null;
      }
    }

    // Boots that are three sizes too big, and full of hoof.
    const p = world.country?.open ? undefined : world.country?.souls.find((s) => s.id === PELL);
    if (p) {
      const d = Math.hypot(p.pos.x - this.was.x, p.pos.z - this.was.z);
      this.was.d = d > 1 ? 0 : this.was.d + d;
      Object.assign(this.was, { x: p.pos.x, z: p.pos.z });
      if (this.was.d > 0.5) {
        this.was.d = 0;
        ears.there(p.pos.y > 0.8 ? 'cobble' : 'step', p.pos, p.pos.y > 0.8 ? 0.24 : 0.3, { rate: p.pos.y > 0.8 ? 1.4 : 1.3, carry: 7, echo: 0 });
      }
    }
    void dt;
  }
}
