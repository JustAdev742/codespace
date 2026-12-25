// The top of the hill: a very big nose, ten people with nothing to do, somebody's lamb. And on the far side of it, very
// small, a place with its lamps lit; and past that nothing at all, which you can hear coming.

import { BREATH, HIM, SEAT, type Upland } from '../sim/gap.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { FOLD, FORD, GONE, HEM, gap, inGap, uplandY, wetAt } from '../sim/upland.ts';
import { clamp, flat, smooth } from '../sim/vec.ts';
import type { Ears } from './ears.ts';

type At = { x: number; z: number };
const seat = gap(SEAT.s, SEAT.q);
const ford = gap(FORD.s, 0);
const green = gap(HEM.green.s, HEM.green.q);
const fold = gap((FOLD.s0 + FOLD.s1) / 2, FOLD.q - 3);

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
    if (!g || who !== HIM) return { rate: 1, gain: 1, carry: 0 };
    return { rate: 1.12 - 0.42 * smooth(g.k), gain: 0.95 + 0.75 * g.k, carry: 26 * g.k };
  }

  /** Whether she has anything to play to herself as she goes. */
  walking(world: World): boolean {
    const up = world.upland;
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
    const { s } = inGap((world.heroes[0] ?? { pos: seat }).pos);
    if (s > 16) return { ...green, gain: 0.05 * up.hem.glow };
    return { ...gap(-18, 0), gain: up.answer === null ? 0.07 : 0.03 };
  }

  foot(world: World, p: { x: number; y: number; z: number }): { name: 'linen' | 'plash' | 'board' | 'step' | 'dirt' | 'cobble'; gain: number } {
    const up = world.upland as Upland;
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

  update(world: World, _dt: number, quiet: number): void {
    const up = world.upland;
    const { ears } = this;
    const { now } = ears;
    const h = world.heroes[0];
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
