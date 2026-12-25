// The top of the hill: a very big nose, ten people with nothing to do, somebody's lamb. And on the far side of it, very
// small, a place with its lamps lit; and past that nothing at all, which you can hear coming.

import { RIVAL, hours, type Fair } from '../sim/fair.ts';
import { PENS, STAGE } from '../sim/fairground.ts';
import { BREATH, HIM, SEAT, type Upland } from '../sim/gap.ts';
import { strongest } from '../sim/sayings.ts';
import { SQUARE, inTown } from '../sim/valley.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { FOLD, FORD, GONE, HEM, gap, inGap, uplandY, wetAt } from '../sim/upland.ts';
import { clamp, flat, lerp, smooth } from '../sim/vec.ts';
import type { Ears } from './ears.ts';

type At = { x: number; z: number };
/** Where they are stood, and where it is all happening, and where there is something else going on that nobody has noticed. */
const [crowd, stage, pens] = [inTown(0, -4), inTown(0, STAGE.v0 - 2), inTown((PENS.u0 + PENS.u1) / 2, (PENS.v0 + PENS.v1) / 2)];
const seat = gap(SEAT.s, SEAT.q);
const ford = gap(FORD.s, 0);
const green = gap(HEM.green.s, HEM.green.q);
const fold = gap((FOLD.s0 + FOLD.s1) / 2, FOLD.q - 3);

/** How much they have to say to each other. When two of her came in it was nothing at all. */
function murmur(f: Fair): number {
  if (f.part === 'in') return f.t > hours(f).two && f.t < hours(f).horn + 1.6 ? 0 : 0.06;
  return { road: 0.05, aisle: 0.1, show: 0.07, won: 0.05, after: 0.12, talk: 0.05, walk: 0.06, end: 0.03 }[f.part];
}

export class Uplands {
  private readonly ears: Ears;
  private next = 0;
  private baa = 0;
  private wept = 0;
  private walked = 0;

  constructor(ears: Ears) {
    this.ears = ears;
  }

  again(): void {
    this.next = this.baa = this.wept = this.walked = 0;
  }

  /** How big his voice is, and how far down. */
  voice(world: World, who: number): { rate: number; gain: number; carry: number } {
    const g = world.upland?.grutch;
    // When it has all stopped to hear what two people are going to say to each other, they can be heard.
    const near = world.upland?.scene && world.phase === 'pass' ? 1.5 : 1;
    if (!g || who !== HIM) return { rate: 1, gain: near, carry: near > 1 ? 4 : 0 };
    return { rate: 1.12 - 0.42 * smooth(g.k), gain: (0.95 + 0.75 * g.k) * lerp(near, 1, g.k), carry: Math.max(26 * g.k, near > 1 ? 4 : 0) };
  }

  /** Whether she has anything to play to herself as she goes. */
  walking(world: World): boolean {
    const up = world.upland;
    if (world.fair) return world.fair.part === 'after' || world.fair.part === 'walk';
    return up !== null && world.phase === 'pass' && !up.scene && this.air(world) > 0.35;
  }

  /** The nearer nothing is, the less there is to hear. */
  air(world: World): number {
    const up = world.upland;
    const h = world.heroes[0];
    if (!up || !h) return 1;
    return 1 - 0.9 * smooth((up.hem.edge + 10 - flat(h.pos, GONE)) / 9);
  }

  /** People who are only stood about. */
  crowd(world: World): (At & { gain: number }) | null {
    const up = world.upland;
    if (!up) return null;
    if (world.fair) return { ...crowd, gain: murmur(world.fair) };
    const { s } = inGap((world.heroes[0] ?? { pos: seat }).pos);
    if (s > 16) return { ...green, gain: 0.05 * up.hem.glow };
    return { ...gap(-18, 0), gain: up.answer === null ? 0.07 : 0.03 };
  }

  foot(world: World, p: { x: number; y: number; z: number }): { name: 'linen' | 'plash' | 'board' | 'step' | 'dirt' | 'cobble'; gain: number } {
    const up = world.upland as Upland;
    if (world.fair && p.y > SQUARE + 0.2 && Math.hypot(p.x - stage.x, p.z - stage.z) < 8) return { name: 'board', gain: 0.42 };
    if ((up.hem.edge + 8.8 - flat(p, GONE)) / 5.5 > 1.5) return { name: 'linen', gain: 0.4 };
    if (wetAt(p.x, p.z) > 0.03) return { name: 'plash', gain: 0.42 };
    if (p.y - uplandY(p.x, p.z) > 0.3) return { name: 'cobble', gain: 0.34 };
    const { q } = inGap(p);
    return Math.abs(q) < 2.2 ? { name: 'dirt', gain: 0.32 } : { name: 'step', gain: 0.3 };
  }

  event(world: World, e: SimEvent): void {
    const up = world.upland;
    if (!up) return;
    const { ears } = this;
    const { now, band } = ears;
    const { k } = up.grutch;
    if (e.type === 'curse') {
      if (e.on) {
        ears.start('sew', { gain: 0.5, rate: 0.9, bus: 'near' });
        ears.start('squeeze', { gain: 0.34, rate: e.id === 'small' ? 1.5 : 1.1, wait: 0.05, bus: 'near' });
        if (e.id === 'spoon') ears.start('board', { gain: 0.5, rate: 1.3, wait: 0.1, bus: 'near' });
      } else ears.start('rip', { gain: 0.34, rate: 1.2, bus: 'near' });
      return;
    }
    if (e.type === 'settled') {
      // Everybody can go now. She has somewhere to be as well.
      band.road(now + 1.6);
      return;
    }
    if (e.type === 'hem') {
      if (e.act === 'wings') {
        ears.start('wing', { gain: 0.7, echo: 0.5 });
        ears.there('oohs', green, 0.7, { carry: 14, bus: 'voice' });
      } else if (e.act === 'lit' && up.t > 1) {
        ears.there('tink', green, 0.4, { carry: 22, echo: 0.4 });
        ears.there('chuckle', green, 0.3, { carry: 18, wait: 0.5, bus: 'voice' });
      } else if (e.act === 'fewer') {
        // It is a long way off. It is only that you can hear more of everything else.
        ears.start('puff', { gain: 0.16, rate: 0.6, wait: 0.7, pan: -0.25, echo: 0.6 });
        ears.start('gut', { gain: 0.34, rate: 0.5, wait: 0.85, pan: -0.2, echo: 0.5, bus: 'music' });
      } else if (e.act === 'more') {
        ears.start('tink', { gain: 0.2, wait: 0.6, pan: -0.25, echo: 0.6 });
        ears.start('laughs', { gain: 0.08, wait: 1.1, pan: -0.25, echo: 0.6, bus: 'voice' });
      } else if (e.act === 'out') ears.there('puff', green, 0.5, { carry: 40, rate: 0.6, echo: 0.5 });
      else if (e.act === 'unheard') ears.start('rip', { gain: 0.3, rate: 0.7, bus: 'near', echo: 0.3 });
      return;
    }
    if (e.type === 'duel') return this.market(world, e);
    if (e.type === 'shed') {
      // Like a coat. It is always colder without it than she remembers.
      ears.start('cloth', { gain: 0.6, rate: e.on ? 0.95 : 0.62, bus: 'near' });
      ears.start(e.on ? 'sew' : 'linen', { gain: 0.42, wait: 0.12, bus: 'near' });
      return;
    }
    if (e.type === 'cut') {
      ears.start('snip', { gain: 0.95, wait: 0.34, bus: 'near' });
      ears.start('flutter', { gain: 0.5, wait: 0.75, bus: 'near', echo: 0.2 });
      return;
    }
    if (e.type === 'learns') {
      band.plain(now + 0.5);
      return;
    }
    if (e.type !== 'giant') return;
    const here = e.x !== undefined && e.z !== undefined ? { x: e.x, z: e.z } : seat;
    switch (e.act) {
      case 'breathe':
        ears.there('inward', seat, 0.5 + 0.6 * k, { carry: 26, rate: 1.24 / BREATH / (1 - 0.25 * (1 - k)), echo: 0.3 });
        break;
      case 'insult':
        ears.there('heavily', seat, 0.4 * k, { carry: 18, echo: 0.2 });
        break;
      case 'laugh':
        for (let i = 0; i < Math.min(3, Math.ceil((e.n ?? 4) / 3)); i++) ears.there('laughs', gap(-12 - 5 * i, 0), 0.62, { n: i, carry: 14, wait: 0.09 * i, bus: 'voice', echo: 0.25 });
        break;
      case 'flat':
        ears.there('cough', gap(-15, 0.4), 0.5, { carry: 12, wait: 0.35, bus: 'voice', echo: 0.3 });
        break;
      case 'drown':
        ears.there('heavily', seat, 0.5, { n: 1, carry: 18 });
        ears.there('gasps', gap(-14, 0), 0.4, { carry: 12, wait: 0.2, bus: 'voice' });
        break;
      case 'raise':
        ears.there('heavily', seat, 0.55 * k + 0.1, { carry: 16, rate: 1.2 });
        break;
      case 'slap':
        ears.there('slap', here, 0.55 + 0.6 * k, { carry: 20, rate: 1.35 - 0.45 * k, echo: 0.45 });
        break;
      case 'struck':
      case 'hurt':
        ears.there('straws', here, 0.9, { carry: 10, rate: 0.8 });
        ears.there('heavy', here, 1.3, { carry: 12, rate: 0.72, echo: 0.3 });
        break;
      case 'shrug':
        ears.there('cloth', here, 0.7, { carry: 10, rate: 0.55 });
        ears.there('heavily', here, 0.3, { n: 1, carry: 10, rate: 1.4 });
        break;
      case 'shrink':
      case 'row':
        if (e.act === 'row' && up.grutch.said < 1) break;
        ears.there('lessens', seat, 0.75, { carry: 20, rate: 1.05 - 0.2 * k, echo: 0.25 });
        break;
      case 'grow':
        ears.there('swells', seat, 0.7, { carry: 20, echo: 0.2 });
        break;
      case 'tink':
        ears.there('tink', here, 0.6, { rate: 0.9, carry: 10 });
        break;
      case 'bleat':
      case 'lamb':
      case 'home':
        ears.there('lamb', here, 0.75, { n: this.walked++ % 4, carry: 16, bus: 'voice', echo: 0.3 });
        if (e.act === 'lamb') {
          ears.there('oohs', gap(-15, 0), 0.75, { carry: 14, wait: 0.35, bus: 'voice', echo: 0.3 });
          band.hush(now);
        }
        break;
      case 'palm':
        ears.there('lamb', up.grutch.palm, 0.6, { n: 1, carry: 16, wait: 0.7, bus: 'voice', echo: 0.3 });
        ears.there('straws', up.grutch.palm, 0.4, { carry: 12, rate: 0.7 });
        break;
      case 'lower':
      case 'turn':
        ears.there('heavily', seat, 0.6, { carry: 18, rate: 0.8 });
        break;
      case 'knee':
        ears.there('heavily', seat, 0.95, { carry: 24, rate: 0.62, echo: 0.3 });
        ears.there('slap', gap(-5, -4), 0.32, { carry: 18, wait: 1.9, rate: 0.7, echo: 0.4 });
        break;
      case 'moth':
        ears.there('flutter', gap(-9, 1), 0.7, { carry: 14, rate: 0.8 });
        ears.there('flutter', seat, 0.45, { carry: 16, wait: 3.1, rate: 0.7, bus: 'near' });
        break;
      case 'weep':
        this.wept = now + 1.1;
        break;
      case 'hush':
        band.hush(now);
        ears.there('gasps', gap(-14, 0), 0.4, { carry: 12, bus: 'voice', echo: 0.3 });
        break;
      case 'down':
        ears.there('cloth', here === seat ? (world.heroes[0]?.pos ?? seat) : here, 0.6, { rate: 0.8 });
        ears.there('land', world.heroes[0]?.pos ?? seat, 0.4, { rate: 1.05, wait: 0.3 });
        break;
      case 'sit':
        ears.there('bench', seat, 0.7, { carry: 9, wait: 1.1, rate: 1.1 });
        break;
      case 'fought':
      case 'kinder':
      case 'brother':
        band.hush(now);
        break;
      default:
    }
  }

  private market(world: World, e: Extract<SimEvent, { type: 'duel' }>): void {
    const { ears } = this;
    const { now, band } = ears;
    const who = e.hero === RIVAL ? world.rival : world.heroes[e.hero ?? 0];
    const at = e.x !== undefined && e.z !== undefined ? { x: e.x, z: e.z } : (who?.pos ?? stage);
    switch (e.act) {
      case 'horn':
      case 'cross': {
        // Off the one of them, over everybody's hats, and on to the other.
        const [from, to] = e.act === 'horn' ? [world.rival?.pos ?? stage, world.heroes[0]?.pos ?? stage] : [stage, at];
        ears.there('rip', from, 0.7, { carry: 24, echo: 0.3 });
        ears.there('wing', crowd, 0.6, { carry: 20, wait: 0.35, rate: 1.2, echo: 0.4 });
        ears.there('gasps', crowd, 0.6, { carry: 16, wait: 0.3, bus: 'voice', echo: 0.2 });
        ears.there('sew', to, 0.75, { carry: 14, wait: 1.45, rate: 0.85, bus: 'near' });
        ears.there('thock', to, 0.6, { carry: 14, wait: 1.5, rate: 0.9 });
        if (e.act === 'horn') ears.there('oohs', crowd, 0.6, { carry: 16, wait: 1.7, bus: 'voice', echo: 0.2 });
        break;
      }
      case 'aisle':
        // Ten people, all getting out of the way of each other.
        for (let i = 0; i < 6; i++) ears.there('land', inTown(i % 2 ? 1.6 : -1.6, -2 - i), 0.34, { carry: 12, wait: 0.1 * i, rate: 0.8 + 0.06 * i });
        band.gate(now + 0.7, band.mood);
        break;
      case 'show':
        this.strike(world, 0.3);
        ears.there('claps', crowd, 0.5, { carry: 14, wait: 0.2 });
        break;
      case 'sway':
        // One more of them, or one less.
        ears.there('snap', world.people.find((p) => p.id === e.who)?.pos ?? crowd, 0.4, { carry: 12, rate: e.n === 1 ? 1.35 : e.n === 0 ? 1 : 0.76, bus: 'near' });
        break;
      case 'knock':
        ears.there(e.n ? 'heavy' : 'hit', at, e.n ? 1.4 : 1.05, { carry: 10, echo: 0.2 });
        ears.there('board', at, 0.7, { carry: 10, wait: 0.1, rate: 0.7 });
        ears.there(e.n ? 'oohs' : 'gasps', crowd, e.n ? 0.5 : 0.24, { carry: 14, wait: 0.2, bus: 'voice' });
        break;
      case 'laugh':
        for (let i = 0; i < 2; i++) ears.there('laughs', inTown(i ? 2 : -2, -4), 0.62, { n: i, carry: 14, wait: 0.25 + 0.12 * i, bus: 'voice', echo: 0.2 });
        break;
      case 'won':
        band.hush(now);
        ears.there('gasps', crowd, 0.7, { carry: 16, bus: 'voice', echo: 0.3 });
        break;
      case 'after':
        ears.there('claps', crowd, 0.4, { carry: 14 });
        ears.there('chuckle', crowd, 0.4, { carry: 14, wait: 0.6, bus: 'voice' });
        break;
      case 'talk':
      case 'end':
        band.hush(now);
        break;
      case 'letter':
        ears.start('sheet', { gain: 0.3, rate: 1.5, bus: 'near' });
        break;
      default:
    }
  }
  /** Whoever is on the barrel has been told what to play. It is the one about her. He has got it from somebody who was there. */
  private strike(world: World, wait: number): void {
    const { ears } = this;
    const said = strongest([...(world.heroes[0]?.said ?? []), ...(world.fair ? [world.fair.head] : [])]);
    ears.band.fair(ears.now + wait, said.map((d) => ({ thing: d.thing, mood: d.mood, size: d.size })));
  }

  private fairground(world: World, f: Fair, quiet: number): void {
    const { ears } = this;
    const { band, now } = ears;
    for (const [key, name] of [['fordwater', 'river'], ['hemroom', 'snug']] as const) ears.hold(ears.loop(key, name, 0, 'world'), 0, 0, 1, 0.6);
    const s = ears.spot(stage.x, stage.z, 11);
    // From outside it is only a drum, and somebody who knows most of a tune.
    const late = f.part === 'in' ? clamp((hours(f).two - 0.5 - f.t) * 2, 0, 1) : 1;
    band.near += ((f.part === 'show' ? 0.95 : 0.8 * s.gain * late) * quiet - band.near) * 0.08;
    if ((f.part === 'road' || f.part === 'show') && (band.scene === 'off' || band.scene === 'road')) this.strike(world, 0.2);
    if (now > this.baa) {
      this.baa = now + 5 + 5 * Math.abs(Math.sin(now * 1.7));
      ears.there('sheep', pens, 0.4 * quiet, { n: Math.floor(now) % 3, carry: 12, bus: 'voice', echo: 0.12 });
    }
  }

  update(world: World, _dt: number, quiet: number): void {
    const up = world.upland;
    const { ears } = this;
    const { now } = ears;
    const h = world.heroes[0];
    if (world.fair) return this.fairground(world, world.fair, quiet);
    if (!up || !h) {
      ears.hold(ears.loop('fordwater', 'river', 0, 'world'), 0, 0, 1, 0.6);
      ears.hold(ears.loop('hemroom', 'snug', 0, 'world'), 0, 0, 1, 0.6);
      return;
    }
    const air = this.air(world);
    const w = ears.spot(ford.x, ford.z, 7);
    ears.hold(ears.loop('fordwater', 'river', 0, 'world'), 0.34 * w.gain * quiet, w.pan, 1.25, 0.3);
    // Five windows' worth of people having their tea.
    const g = ears.spot(green.x, green.z, 8);
    ears.hold(ears.loop('hemroom', 'snug', 0, 'world'), 0.3 * g.gain * up.hem.glow * quiet * air, g.pan, 1.06, 0.4);
    const { k } = up.grutch;
    if (now > this.next) {
      this.next = now + 3.9 + 1.6 * ((this.walked * 7) % 5) * 0.2;
      // Asleep or awake, it goes in and out.
      if (up.answer !== 'fought' && up.answer !== 'insulted' && k > 0.35) ears.there('inward', seat, 0.13 * k * quiet, { carry: 14, rate: 0.55, low: 900 });
    }
    if (up.grutch.weep > 0.2 && this.wept > 0 && now > this.wept) {
      this.wept = now + 1.15;
      ears.there('tear', gap(SEAT.s - 2.4, SEAT.q), 0.62 * quiet, { carry: 16, rate: 0.85 + 0.1 * (now % 1), n: Math.floor(now) % 2, echo: 0.25 });
    }
    if (now > this.baa) {
      this.baa = now + 6.5 + 5 * Math.abs(Math.sin(now));
      if (up.lamb === 'ledge' && up.answer === null) ears.there('lamb', up.loads.find((l) => l.id === 'lamb')?.pos ?? seat, 0.5 * quiet, { n: Math.floor(now) % 4, carry: 15, bus: 'voice', echo: 0.4 });
      else if (clamp(up.hem.glow, 0, 1) > 0.3) ears.there('sheep', fold, 0.3 * quiet * air, { n: Math.floor(now) % 3, carry: 14, bus: 'voice', echo: 0.3 });
    }
  }
}
