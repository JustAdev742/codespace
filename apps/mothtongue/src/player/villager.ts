// The test player's first evening. It does what anybody would: it listens to what people ask for, looks for
// the thing they mean, and presses whatever key it says on the label. It never looks behind the curtain.

import { AWAY_WEST, BEACH, BELL, COOP, GATE, JETTY, LANE, TABLE, WEDGE, YARD_WALL } from '../sim/hill.ts';
import type { First } from '../sim/first.ts';
import type { Load, LoadId } from '../sim/load.ts';
import { idle } from '../sim/step.ts';
import type { Hero, Intent, World } from '../sim/types.ts';
import { flat, offWay, wrap, yawTo } from '../sim/vec.ts';
import { Walker } from './walker.ts';

/** One goes straight there with it, one helps everybody on the way, and one has to be told everything twice. */
export type Errands = 'straight' | 'helpful' | 'slow';

export class Villager {
  readonly errands: Errands;
  private readonly legs = new Walker();
  private n = 0;
  private wait = 0;
  doing = '';

  constructor(errands: Errands = 'helpful') {
    this.errands = errands;
  }

  play(w: World): Intent {
    this.n++;
    const h = w.heroes[0] as Hero;
    return { ...idle(h.view), ...(this.think(w, w.first as First, h) ?? {}) };
  }

  /** Turns to look that way, no faster than a hand would. */
  private ahead(h: Hero, to: { x: number; z: number }): number {
    const d = wrap(yawTo(h.pos, to) - h.view);
    return h.view + Math.max(-0.05, Math.min(0.05, d * 0.14));
  }
  private toward(h: Hero, to: { x: number; z: number }, hard = 1): Partial<Intent> {
    const view = this.ahead(h, to);
    const a = wrap(yawTo(h.pos, to) - view);
    return { mx: -Math.sin(a) * hard, my: Math.cos(a) * hard, view };
  }
  private tap(every: number): boolean {
    return this.n % every < 4;
  }
  private walk(w: World, h: Hero, to: { x: number; z: number }, near = 0.4): Partial<Intent> & { there: boolean } {
    const go = this.legs.go(w, h, to, near);
    return { ...go, view: h.view + (this.ahead(h, to) - h.view) * 0.6 };
  }
  /** Goes up to it and gets hold of it. */
  private get(w: World, h: Hero, l: Load): Partial<Intent> {
    const { there, ...hands } = this.walk(w, h, l.pos, 1.0);
    return there ? { view: this.ahead(h, l.pos), ring: this.tap(40) } : hands;
  }
  /** Goes and stands somewhere near it, looks at it, and lets fly. */
  private fling(w: World, h: Hero, at: { x: number; z: number }, from: number): Partial<Intent> {
    const d = flat(h.pos, at);
    if (d > from) {
      const { there: _, ...hands } = this.walk(w, h, at, from - 0.2);
      return hands;
    }
    if (Math.abs(wrap(yawTo(h.pos, at) - h.view)) > 0.2) return { view: this.ahead(h, at) };
    return { view: this.ahead(h, at), strike: this.tap(50) };
  }
  private heard(f: First, what: string): boolean {
    return f.said.includes(what);
  }

  private think(w: World, f: First, h: Hero): Partial<Intent> | null {
    const load = (id: LoadId): Load => f.loads.find((l) => l.id === id) as Load;
    const tongue = load('tongue');
    if (this.errands === 'slow' && f.queue.length > 0 && f.part !== 'overboard') {
      this.doing = 'listening';
      return { view: this.ahead(h, tongue.pos) };
    }
    switch (f.part) {
      case 'yard': {
        const wall = YARD_WALL[1];
        const spot = { x: 20.1, z: -0.6 };
        if (h.pos.x > wall.x + 0.2 && tongue.pos.x > 18) {
          this.doing = h.arms ? 'taking it to the wall' : 'picking it up';
          if (!h.arms) return this.heard(f, 'set off') ? this.get(w, h, tongue) : null;
          if (f.tag?.key === 'strike' && h.pos.x < 21.3) return { view: this.ahead(h, { x: wall.x - 2, z: h.pos.z }), strike: Math.abs(wrap(yawTo(h.pos, { x: wall.x - 2, z: h.pos.z }) - h.view)) < 0.25 && this.tap(50) };
          const { there: _, ...hands } = this.walk(w, h, spot);
          return hands;
        }
        this.doing = 'climbing over';
        return { ...this.toward(h, { x: wall.x - 2.4, z: -0.4 }), jump: this.tap(30) };
      }
      case 'evening':
        return this.evening(w, f, h);
      case 'gather':
      case 'toast':
      case 'lost': {
        this.doing = 'listening to the speech';
        const { there, ...hands } = this.walk(w, h, { x: -4.4, z: 0.4 }, 0.6);
        return there ? { view: this.ahead(h, { x: -3.1, z: -5 }) } : hands;
      }
      case 'marl': {
        this.doing = 'being tied up';
        if (h.bare || f.gate < 0.3) return { view: this.ahead(h, GATE) };
        const { there: _, ...hands } = this.walk(w, h, GATE, 0.2);
        return hands;
      }
      case 'leave': {
        this.doing = 'going';
        const o = offWay(LANE, h.pos.x, h.pos.z);
        const to = LANE[Math.min(LANE.length - 1, Math.floor(o.i) + 2)] as { x: number; z: number };
        return this.toward(h, to);
      }
      case 'landing':
      case 'asked': {
        this.doing = 'being asked';
        const stand = { x: JETTY.x + 2.1, z: JETTY.z + 0.1 };
        if (f.uttered === null) {
          if (f.tag?.key === 'ring') return { ring: this.tap(60) };
          const { there, ...hands } = this.walk(w, h, stand, 0.4);
          return there ? null : hands;
        }
        this.doing = 'getting on';
        if (f.queue.length > 1) return null;
        const { there: _, ...hands } = this.walk(w, h, f.ferry, 0.3);
        return hands;
      }
      case 'crossing':
        this.doing = 'crossing';
        return { view: this.ahead(h, { x: -90, z: 6 }) };
      case 'overboard': {
        const goat = load('goat');
        if (h.arms !== 'goat') {
          this.doing = 'after the goat';
          if (f.t < 2) return null;
          const d = flat(h.pos, goat.pos);
          return { ...this.toward(h, goat.pos, d < 0.7 ? 0.2 : 1), ring: d < 1.4 && this.tap(40) };
        }
        this.doing = 'out of it';
        return this.toward(h, { x: BEACH.x - 1.5, z: BEACH.z });
      }
      case 'ashore':
      case 'away': {
        this.doing = 'up the bank';
        if (f.t < 5) return null;
        const o = offWay(AWAY_WEST, h.pos.x, h.pos.z);
        return this.toward(h, AWAY_WEST[Math.min(AWAY_WEST.length - 1, Math.floor(o.i) + 2)] as { x: number; z: number });
      }
    }
  }

  private evening(w: World, f: First, h: Hero): Partial<Intent> | null {
    const [tongue, hen, basket] = f.loads as [Load, Load, Load];
    // Somebody who doesn't stop for anybody does until they are told they had better.
    if (this.errands !== 'straight' || this.heard(f, 'no hen') || this.heard(f, 'no apples')) {
      if (f.hen === 'out' && (h.arms === 'hen' || h.arms === null)) {
        this.doing = 'seeing to the hen';
        if (h.arms === 'hen') return this.fling(w, h, COOP, 4.2);
        if (hen.mode !== 'walks') return null;
        return this.get(w, h, hen);
      }
      if (!f.apples && (h.arms === 'basket' || h.arms === null)) {
        this.doing = 'seeing to the apples';
        if (h.arms === null) return this.get(w, h, basket);
        const { there, ...hands } = this.walk(w, h, { x: TABLE.x, z: TABLE.z + 1.5 }, 0.8);
        return there ? { ring: this.tap(40) } : hands;
      }
    }
    if (h.arms !== 'tongue') {
      if (f.wedge === 2 && tongue.mode === 'lies' && flat(tongue.pos, BELL) < 1.3) return null;
      this.doing = 'going to get it';
      return tongue.mode === 'lies' ? this.get(w, h, tongue) : null;
    }
    if (f.wedge < 2) {
      this.doing = 'knocking the wedge in';
      if (!this.heard(f, 'wedge')) {
        const { there: _, ...hands } = this.walk(w, h, { x: WEDGE.x + 3, z: WEDGE.z + 1 }, 0.5);
        return hands;
      }
      this.wait++;
      return this.fling(w, h, WEDGE, 3.4);
    }
    this.doing = 'putting it down';
    const { there, ...hands } = this.walk(w, h, { x: BELL.x + 0.9, z: BELL.z + 0.7 }, 0.45);
    if (!there) return hands;
    return Math.abs(wrap(yawTo(h.pos, BELL) - h.yaw)) > 0.5 ? { ...this.toward(h, BELL, 0.3) } : { ring: this.tap(50) };
  }
}
