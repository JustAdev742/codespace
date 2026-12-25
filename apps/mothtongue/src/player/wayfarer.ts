// The other test player: the one for after the fight. It walks down a road by lamplight, listens or meddles or
// doesn't bother, goes in at a gate, and tries to get its breakfast. It has a stick, some buttons and a pair of eyes.

import { SITS } from '../sim/visit.ts';
import { downRoad, lampAt } from '../sim/country.ts';
import { ROAD } from '../sim/place.ts';
import { idle } from '../sim/step.ts';
import { milesOf, type Stop } from '../sim/souls.ts';
import { strongest } from '../sim/sayings.ts';
import type { ThingId } from '../sim/tale.ts';
import { SEAT, songOf } from '../sim/town.ts';
import type { Hero, Intent, World } from '../sim/types.ts';
import { DOCK, DOOR, PORT, SINGING, inTown, milesAt, toTown } from '../sim/valley.ts';
import { flat, offWay, wrap, yawTo } from '../sim/vec.ts';
import { Walker } from './walker.ts';

/**
 * What sort of person it is. One listens to every telling, one runs all the way, one puts out every light it comes
 * to, one rings at everybody who opens their mouth, and one tries to swat the thing out of the air. Then there are two
 * who listen to it all: one pulls the thread to see how it was done, and one can hear singing, and goes to find out where.
 */
/** The last two have somebody offer to cut something off them. One of them lets her. */
export type Manner = 'listen' | 'run' | 'douse' | 'ring' | 'swat' | 'pull' | 'song' | 'snip' | 'keep';

const PORT_AT = inTown(PORT.u, (PORT.v0 + PORT.v1) / 2);
const LANDING = inTown(DOCK.u0 + 2.4, DOCK.v0 + 0.62);
const STEP = inTown(DOOR.u - 0.9, DOOR.v);
const BY_THE_INN = inTown(4.4, -4.6);
/** Things that go over the water-gate, and not up to it. */
const OVER: readonly ThingId[] = ['wings', 'strides'];

export class Wayfarer {
  readonly manner: Manner;
  private readonly legs = new Walker();
  private n = 0;
  private done = new Set<string>();
  private waited = 0;
  /** How long it has had hold of the thread. */
  private held = 0;

  constructor(manner: Manner = 'listen') {
    this.manner = manner;
  }

  /** What it is up to, for whoever is watching it. */
  doing = '';

  /** How many times sixty it has watched the thing go by. */
  get watched(): number {
    return this.held / 60;
  }

  play(w: World): Intent {
    this.n++;
    const h = w.heroes[0] as Hero;
    const i = { ...idle(h.view), ...(this.think(w, h) ?? {}) };
    return i;
  }

  private think(w: World, h: Hero): Partial<Intent> | null {
    if (w.phase === 'road' && this.miles(w, h) < 88) return this.road(w, h);
    if (w.phase === 'road') {
      this.doing = 'going in';
      const { there: _, ...hands } = this.legs.go(w, h, inTown(0, 3.6), 0.4);
      return { ...hands, view: this.ahead(h, inTown(0, 0)) };
    }
    if (w.phase === 'town') return this.town(w, h);
    this.doing = w.phase;
    return null;
  }

  private miles(w: World, h: Hero): number {
    return Math.hypot(h.pos.x, h.pos.z) < w.radius - 0.4 ? 0 : milesAt(offWay(ROAD, h.pos.x, h.pos.z).i);
  }

  /** Turns to look that way, no faster than a hand would. */
  private ahead(h: Hero, to: { x: number; z: number }): number {
    const d = wrap(yawTo(h.pos, to) - h.view);
    return h.view + Math.max(-0.045, Math.min(0.045, d * 0.12));
  }
  /** Holds the stick that way, whichever way it is looking. */
  private toward(h: Hero, to: { x: number; z: number }, view: number, hard = 1): Partial<Intent> {
    const a = wrap(yawTo(h.pos, to) - view);
    return { mx: -Math.sin(a) * hard, my: Math.cos(a) * hard, view };
  }
  private tap(every: number): boolean {
    return this.n % every < 4;
  }

  private road(w: World, h: Hero): Partial<Intent> {
    const c = w.country as NonNullable<World['country']>;
    const m = this.miles(w, h);
    const to = m <= 0 ? downRoad(1.6) : downRoad(m + 2.6);
    this.doing = 'walking';
    const walk = (hard = 1): Partial<Intent> => this.toward(h, to, this.ahead(h, downRoad(Math.max(3, m + 6))), hard);
    if (this.manner === 'run') return walk();
    const near = (i: number): number => flat(h.pos, lampAt(i, c.stops));
    if (this.manner === 'swat' && c.moth && c.moth.mode === 'fly' && flat(c.moth.pos, h.pos) < 7) {
      this.doing = 'swatting';
      return { ...this.toward(h, c.moth.pos, h.view), strike: flat(c.moth.pos, h.pos) < 2.4 && this.tap(24) };
    }
    if (this.manner === 'douse') {
      const i = c.lamps.findIndex((l, k) => l.lit && !this.done.has(`lamp${k}`) && milesOf(c.stops[k] as Stop) > m - 3 && near(k) < 7);
      if (i >= 0) {
        this.doing = 'putting it out';
        const at = lampAt(i, c.stops);
        const view = this.ahead(h, at);
        return { ...this.toward(h, at, view, near(i) > 1.5 ? 1 : 0.2), strike: near(i) < 2 && this.tap(40) };
      }
    }
    const s = c.speech;
    // Somebody who came to listen stays to see it go.
    if (s && (!s.changed || (this.manner === 'listen' && s.t < 5.6))) {
      const stop = c.stops[s.stop] as Stop;
      const d = flat(h.pos, downRoad(milesOf(stop), stop.off));
      if (d < 7.4) {
        this.doing = 'listening';
        if (this.manner === 'ring' && d < 6 && s.t > 0.4) return { view: this.ahead(h, downRoad(milesOf(stop), stop.off)), ring: this.tap(100) };
        // Somebody who wants to hear stops, and looks at whoever is talking.
        return { view: this.ahead(h, downRoad(milesOf(stop), stop.off)) };
      }
    }
    return walk();
  }

  /** Down to the water, or out over it; then up to a small door. */
  private town(w: World, h: Hero): Partial<Intent> | null {
    const c = w.country as NonNullable<World['country']>;
    const t = c.town;
    if (t.becoming && t.becoming.done === 0) return null;
    if (h.said.length === 0 && !t.visit) {
      // Nobody knows her yet. She has a look at the well.
      this.doing = 'being nobody';
      const { there, ...hands } = this.legs.go(w, h, inTown(-0.4, 0.6), 0.5);
      return there ? { view: this.ahead(h, inTown(0, 6)) } : hands;
    }
    // Somebody has said there is a thread hanging off her. It has a good look at the whole thing, and lets go.
    if (this.manner === 'pull' && t.becoming === null && !this.done.has('thread')) {
      this.doing = 'pulling the thread';
      if (h.pull) this.held++;
      if (h.pull && h.pull.t > h.pull.reel.long + 0.8) this.done.add('thread');
      else return { view: h.view, glimpse: h.pull !== null || this.tap(20) };
      return null;
    }
    if (this.manner === 'song' && !this.done.has('song')) {
      this.doing = 'listening at the door';
      if (songOf(w)[t.song.verse]) {
        const { there, ...hands } = this.legs.go(w, h, BY_THE_INN, 0.4);
        return there ? { view: this.ahead(h, SINGING) } : hands;
      }
      this.done.add('song');
    }
    if (!t.port.how && this.waited < 60 * 40) {
      this.waited++;
      return this.bread(w, h);
    }
    if (t.port.how && t.fed === null) {
      this.doing = 'watching it come in';
      return { view: this.ahead(h, PORT_AT) };
    }
    return this.home(w, h);
  }

  private bread(w: World, h: Hero): Partial<Intent> {
    const things = strongest(h.said).map((s) => s.thing);
    const top = things[0] as ThingId;
    const over = OVER.includes(top);
    this.doing = 'after the bread';
    if (over || this.done.has('landing')) {
      const { u } = toTown(h.pos.x, h.pos.z);
      if (over && !this.done.has('landing')) {
        const { there, ...hands } = this.legs.go(w, h, inTown(-3.4, -3.4), 0.4);
        if (there) this.done.add('landing');
        return { ...hands, view: this.ahead(h, inTown(-12, 0.4)) };
      }
      const view = this.ahead(h, over || top === 'river' ? inTown(-12.6, 0.4) : PORT_AT);
      if (over || top === 'river') return { ...this.toward(h, inTown(-12.6, 0.4), view), jump: over && u < -7.4 };
      return { ...this.toward(h, PORT_AT, view, 0.2), strike: this.tap(60), dodge: top === 'crows' && this.tap(90), ring: (top === 'king' || top === 'honest' || top === 'dance') && this.n % 120 > 60 };
    }
    const { there, ...hands } = this.legs.go(w, h, LANDING, 0.4);
    if (there) this.done.add('landing');
    return hands;
  }

  /** In at a door that is the right size, and down on a stool. */
  private elbow(w: World, h: Hero): Partial<Intent> {
    const c = w.country as NonNullable<World['country']>;
    const v = c.town.visit;
    if (h.state !== 'sit') {
      this.doing = 'going in to sit down';
      const { there, ...hands } = this.legs.go(w, h, SITS, 0.3);
      return there ? { view: this.ahead(h, inTown(DOOR.u + 3, DOOR.v)) } : { ...hands, view: this.ahead(h, SITS) };
    }
    this.doing = 'having it mended';
    if (h.pull) return { view: h.view, glimpse: h.pull.t < h.pull.reel.long + 0.3 };
    if (c.offer?.answer === null && c.offer.t > 2.6) return { view: h.view, strike: this.manner === 'snip' && this.tap(40), dodge: this.manner !== 'snip' && this.tap(40) };
    const tries = this.manner === 'snip' || this.manner === 'keep' || this.manner === 'pull';
    return { view: h.view, glimpse: tries && v?.part === 'thread' && v.t > 2 && this.tap(30) };
  }

  private home(w: World, h: Hero): Partial<Intent> {
    const t = (w.country as NonNullable<World['country']>).town;
    if (t.visit && h.state !== 'wedged') return this.elbow(w, h);
    if (h.state === 'wedged') {
      this.doing = 'heaving';
      return { view: this.ahead(h, inTown(DOOR.u + 1, DOOR.v)), strike: this.tap(44) };
    }
    if (t.door.how) {
      // It is all over with the door. There is somewhere to sit.
      this.doing = 'having a sit down';
      if (t.porridge.mode === 'no' || t.porridge.mode === 'coming') return { view: this.ahead(h, inTown(DOOR.u, DOOR.v)) };
      const { there: _, ...hands } = this.legs.go(w, h, SEAT, 0.1);
      return hands;
    }
    this.doing = 'going home';
    if (!this.done.has('step')) {
      const { there, ...hands } = this.legs.go(w, h, STEP, 0.4, true);
      if (there) this.done.add('step');
      return { ...hands, view: this.ahead(h, inTown(DOOR.u + 2, DOOR.v)) };
    }
    const door = inTown(DOOR.u + 1.2, DOOR.v);
    return this.toward(h, door, this.ahead(h, door));
  }
}
