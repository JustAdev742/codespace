// Somebody going over the pass, with a stick and some buttons. It can see where the gold knots are, and who is
// standing about, and that there is a giant; and it has made up its mind beforehand what to do about him.

import type { Hero, Intent, Knot, World } from '../sim/types.ts';
import { hearth } from '../sim/fire.ts';
import { SEAT } from '../sim/gap.ts';
import { HEM, HUT, LAMP, LEDGES, STOOL, gap, inGap } from '../sim/upland.ts';
import { flat, forward, rightOf, yawTo } from '../sim/vec.ts';
import { Walker } from './walker.ts';

export type Errand = 'fought' | 'insulted' | 'brother' | 'kinder' | 'alone' | 'under' | 'bede' | 'fire';

export class Hiker {
  private readonly legs = new Walker();
  private readonly list: Errand[];
  private t = 0;
  private pressed = 0;
  private still = 0;
  private stage = 0;
  private stuck = 0;
  private was = { x: 0, z: 0 };
  private hits = 0;
  private tried = new Set<string>();

  constructor(errands: readonly Errand[]) {
    this.list = [...errands];
  }
  get done(): boolean {
    return this.list.length === 0;
  }

  play(world: World, h: Hero, dt: number): Intent {
    this.t += dt;
    const out: Intent = { mx: 0, my: 0, view: h.view, jump: false, dodge: false, strike: false, ring: false, glimpse: false };
    const what = this.list[0];
    if (!what || !world.upland) return out;
    this.stuck = flat(this.was, h.pos) < 0.01 ? this.stuck + dt : 0;
    this.was = { x: h.pos.x, z: h.pos.z };
    if (this.still > 0) {
      this.still -= dt;
      return out;
    }
    const up = world.upland;
    switch (what) {
      case 'fought':
        if (up.settled !== null) this.next();
        else this.fight(world, h, out);
        break;
      case 'brother':
        if (up.settled !== null) this.next();
        else if (!up.scene) {
          // It is the lantern on the ground, with a rock behind it. Anybody could see what that would do.
          if (inGap(h.pos).s < -24) this.walk(world, h, gap(-20, -1.6), out);
          else this.pose(world, h, out, gap(LAMP.s, LAMP.q), 3.2);
        }
        break;
      case 'insulted':
        if (up.settled !== null) this.next();
        else if (!up.scene) {
          if (h.arms !== 'ounce') {
            if (this.walk(world, h, { ...gap(STOOL.s - 0.9, STOOL.q - 0.3) }, out, 0.6)) this.press(out, 'ring', 0.8);
          } else this.walk(world, h, gap(-11.4, -1.4), out);
        }
        break;
      case 'kinder':
        if (up.settled !== null) this.next();
        else if (!up.scene) {
          if (h.arms === 'lamb') {
            const f = up.frames.find((q) => q.id === 'lamb');
            if (f && this.straight(h, f.pos, out, 0.4)) this.press(out, 'ring', 1.4);
          } else {
            const l = up.loads.find((q) => q.id === 'lamb');
            if (this.climb(world, h, 3, out) && l && this.straight(h, l.pos, out, 0.9)) this.press(out, 'ring', 0.8);
          }
        }
        break;
      case 'alone':
        if (inGap(h.pos).s > 28) this.next();
        else if (this.climb(world, h, 7, out)) this.walk(world, h, gap(30, 0.6), out);
        break;
      case 'under':
        if (inGap(h.pos).s > 28) this.next();
        else if (inGap(h.pos).s > 5) this.walk(world, h, gap(30, 0.6), out);
        else if (h.curse?.id === 'small' && h.size < 0.6) this.straight(h, gap(6, -4.4), out, 0.3);
        else this.walk(world, h, gap(-10.2, -4.7), out, 0.6);
        break;
      case 'bede': {
        const at = gap(HEM.green.s - 1, HEM.green.q - 2);
        if (up.hem.stories.length > 0) this.next();
        else if (!this.past(world, h, out)) break;
        else if (this.walk(world, h, at, out, 1.2) && up.frames.some((f) => f.id === 'bede' && f.now)) this.press(out, 'ring', 1.6);
        break;
      }
      case 'fire':
        if (world.phase !== 'pass') this.next();
        else if (this.past(world, h, out)) {
          const { s, q } = inGap(h.pos);
          const way = [gap(45, -2), gap(54.4, -11), gap(56.4, -22), gap(51.6, -34), gap(43, -45), gap(34, -52.4), gap(26, -56)];
          // From there you can see it.
          if (q < -53 && s < 30) {
            this.straight(h, hearth(world), out, 0.4);
            break;
          }
          const i = way.findIndex((p) => inGap(p).q < q - 3);
          this.walk(world, h, s < 40 && q > -8 ? gap(45, -2) : (way[i < 0 ? way.length - 1 : i] as { x: number; z: number }), out, 0.8);
        }
        break;
    }
    return out;
  }

  /** Round the end of his boot and under his knee, when he has lifted it; or straight past, if there is nobody there. */
  private past(world: World, h: Hero, out: Intent): boolean {
    const { s, q } = inGap(h.pos);
    if (s > 5) return true;
    const g = (world.upland as NonNullable<World['upland']>).grutch;
    if (h.pos.y > 5.2 && q > 5.6) this.climb(world, h, 7, out);
    else if (g.k < 0.4) this.walk(world, h, gap(6, -3.4), out);
    else if (s > -9.2 && q > -2.2) this.walk(world, h, gap(-10, 0.6), out);
    else if (q > -3.4) this.walk(world, h, gap(-9.4, -4.6), out);
    else this.straight(h, gap(6, -4.6), out, 0.3);
    return false;
  }

  private next(): void {
    this.list.shift();
    this.stage = 0;
    this.tried.clear();
  }
  private press(out: Intent, what: 'ring' | 'strike' | 'jump', wait: number): void {
    if (this.t < this.pressed) return;
    out[what] = true;
    this.pressed = this.t + 0.12;
    this.still = wait;
  }
  private stick(h: Hero, a: number, out: Intent, m = 1): void {
    const [f, r] = [forward(h.view), rightOf(h.view)];
    const [x, z] = [Math.sin(a), Math.cos(a)];
    out.my = (x * f.x + z * f.z) * m;
    out.mx = (x * r.x + z * r.z) * m;
  }
  private straight(h: Hero, to: { x: number; z: number }, out: Intent, near: number): boolean {
    const d = flat(h.pos, to);
    if (d < near) return true;
    this.stick(h, yawTo(h.pos, to), out, d < 0.8 ? 0.6 : 1);
    return false;
  }
  private walk(world: World, h: Hero, to: { x: number; z: number }, out: Intent, near = 0.5): boolean {
    const w = this.legs.go(world, h, to, near, true);
    out.mx = w.mx ?? 0;
    out.my = w.my ?? 0;
    return w.there;
  }

  /** Up the rocks, one at a time: at it, and jump when it is in the way. */
  private climb(world: World, h: Hero, to: number, out: Intent): boolean {
    const on = LEDGES.findIndex((l) => {
      const { s, q } = inGap(h.pos);
      return s > l.s0 - 0.3 && s < l.s1 + 0.3 && q > l.q0 - 0.3 && Math.abs(h.pos.y - l.y) < 0.25;
    });
    if (on > this.stage - 1) this.stage = on + 1;
    if (this.stage > to) return true;
    if (this.stage === 0) {
      if (!this.walk(world, h, gap(-18.2, 7.4), out, 0.6)) return false;
      this.stage = 0.5;
    }
    const l = LEDGES[Math.floor(this.stage)] as (typeof LEDGES)[number];
    const aim = gap((l.s0 + l.s1) / 2, (l.q0 + l.q1) / 2 + 0.3);
    this.stick(h, yawTo(h.pos, aim), out);
    if (h.grounded && h.state === 'move' && l.y > h.pos.y + 0.3 && (this.stuck > 0.05 || inGap(h.pos).s > l.s0 - 1.1) && this.t > this.pressed) {
      out.jump = true;
      this.pressed = this.t + 0.5;
    } else if (this.t < this.pressed - 0.2) out.jump = true;
    return false;
  }

  /** Stands where there is a knot, rings, and holds still. */
  private pose(world: World, h: Hero, out: Intent, by: { x: number; z: number }, far: number, but = ''): boolean {
    if (h.cry || h.ring) return false;
    const near = (k: Knot): number => flat(k.pos, by) + 0.35 * flat(k.pos, h.pos);
    const k = h.knots.filter((q) => q.cry !== but && flat(q.pos, by) < far).sort((a, b) => near(a) - near(b))[0];
    if (!k) return this.walk(world, h, { x: by.x, z: by.z }, out, 2.4) && false;
    if (!this.walk(world, h, k.pos, out, 0.5)) return false;
    this.press(out, 'ring', 0);
    this.still = 1.6;
    return true;
  }

  private fight(world: World, h: Hero, out: Intent): void {
    const g = (world.upland as NonNullable<World['upland']>).grutch;
    // He is my size. Now.
    if (g.k < 0.62 && h.cry) {
      const at = gap(SEAT.s - 1, SEAT.q);
      const d = flat(h.pos, at);
      // Whatever part of him comes first will do. It is generally a boot.
      const reach = 2 + 4.6 * g.k;
      if (d > reach) this.stick(h, yawTo(h.pos, at), out);
      else {
        this.stick(h, yawTo(h.pos, at), out, 0.25);
        if (this.t > this.pressed) {
          out.strike = true;
          this.hits++;
          this.pressed = this.t + 0.3;
        }
      }
      return;
    }
    if (h.cry) return void this.walk(world, h, gap(-9.4, 1.6), out, 1);
    // Whatever is nearest to him that would do. Not the lantern: that would be a lot like somebody he might know.
    this.pose(world, h, out, gap(HUT.s, HUT.q - 3), 16, 'giant');
  }
}
