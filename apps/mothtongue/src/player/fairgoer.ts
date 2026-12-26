// Somebody at a fair, with a stick and some buttons. It can see that there is a stage, and steps up to it, and gold on
// the boards; and that there is somebody up there already, dressed as her.

import { BALES, STAGE, onStage } from '../sim/fairground.ts';
import type { Hero, Intent, World } from '../sim/types.ts';
import { inTown, toTown } from '../sim/valley.ts';
import { flat, forward, rightOf, yawTo } from '../sim/vec.ts';
import { Walker } from './walker.ts';

export interface Going {
  /** How long it takes to make up its mind what to do next, in seconds. */
  slow: number;
  /** Whether it minds somebody else being magnificent, and does something about it. */
  spoils: boolean;
  /** Whether it stands anywhere in particular. */
  tries: boolean;
}
export const GOING = {
  sharp: { slow: 0.15, spoils: true, tries: true },
  steady: { slow: 0.6, spoils: true, tries: true },
  clumsy: { slow: 1.5, spoils: false, tries: true },
  /** Goes up there, and stands there. */
  shy: { slow: 1, spoils: false, tries: false },
} satisfies Record<string, Going>;

export class Fairgoer {
  private readonly legs = new Walker();
  private readonly how: Going;
  private t = 0;
  private wait = 0;
  private to: number | null = null;
  private walked = 0;
  private a = 0.6;

  constructor(how: Going = GOING.steady) {
    this.how = how;
  }

  play(world: World, h: Hero, dt: number): Intent {
    this.t += dt;
    const out: Intent = { mx: 0, my: 0, view: h.view, jump: false, dodge: false, strike: false, ring: false, glimpse: false };
    const f = world.fair;
    if (world.phase === 'road') {
      const { there: _, ...hands } = this.legs.go(world, h, inTown(0, toTown(h.pos.x, h.pos.z).v > 9.4 ? 9 : 5.5), 0.3);
      return { ...out, ...hands };
    }
    if (!f || h.state === 'held') return out;
    if (f.part === 'aisle') {
      const { u, v } = toTown(h.pos.x, h.pos.z);
      this.straight(h, Math.abs(u) > 0.5 && v < -5 ? inTown(0, v) : inTown(0, STAGE.v0 - 1.1), out);
      return out;
    }
    if (f.part === 'show') return this.show(world, h, dt, out);
    if (f.part === 'after') {
      const { v } = toTown(h.pos.x, h.pos.z);
      if (v < -7.4) this.straight(h, Math.abs(toTown(h.pos.x, h.pos.z).u) > 0.6 ? inTown(0, v) : inTown(0, -6.9), out);
      else {
        const { there: _, ...hands } = this.legs.go(world, h, inTown(BALES[0].u + 1.3, BALES[0].v + 0.2), 0.4);
        Object.assign(out, hands);
      }
      return out;
    }
    if (f.part === 'walk' && f.t > 0.8) {
      // Round in a ring, as anybody would, wondering what it is they do.
      const c = inTown(-3.4, 0.4);
      this.a -= dt * 0.5;
      this.walked += dt;
      this.straight(h, { x: c.x + Math.sin(this.a) * 2.6, z: c.z + Math.cos(this.a) * 2.6 }, out);
    }
    return out;
  }

  private show(world: World, h: Hero, dt: number, out: Intent): Intent {
    this.wait -= dt;
    const r = world.rival as Hero;
    if (h.pos.y < world.ground(...middle()) - 0.4) {
      const { u, v } = toTown(h.pos.x, h.pos.z);
      this.straight(h, Math.abs(u) > 0.6 && v < -7.4 ? inTown(u * 0.6, -7) : inTown(0, v > -7.4 ? -8.2 : -10.2), out);
      return out;
    }
    if (h.state === 'ring' || !this.how.tries) return out;
    // It is lying there where she dropped it, and there is nothing to be done without it.
    if (h.tongue && h.cry?.id !== 'arms') {
      this.straight(h, h.tongue, out);
      return out;
    }
    const d = flat(h.pos, r.pos);
    // They have stopped, and got their chin up. It is a very good time to hit somebody.
    if (this.how.spoils && r.state === 'ring' && d < 5 && h.state !== 'strike') {
      this.straight(h, r.pos, out);
      if (d < 1.75) out.strike = !h.held.strike;
      return out;
    }
    if (h.cry && this.how.spoils && d < 3 && h.state === 'move' && Math.sin(this.t * 1.3) > 0.4) {
      this.straight(h, r.pos, out);
      if (d < 2.2) out.strike = !h.held.strike;
      return out;
    }
    const k = h.knots.find((q) => q.id === this.to) ?? null;
    if (!k) {
      this.to = null;
      if (this.wait <= 0) {
        const best = [...h.knots].filter((q) => onStage(q.pos) && flat(q.pos, r.pos) > 1.1).sort((p, q) => flat(p.pos, h.pos) - flat(q.pos, h.pos))[0];
        if (best) this.to = best.id;
        this.wait = this.how.slow;
      }
      return out;
    }
    if (this.straight(h, k.pos, out, 0.45)) {
      if (!h.held.ring) {
        out.ring = true;
        this.wait = this.how.slow;
        this.to = null;
      }
    }
    return out;
  }

  private straight(h: Hero, to: { x: number; z: number }, out: Intent, near = 0.25): boolean {
    const d = flat(h.pos, to);
    if (d < near) return true;
    const a = yawTo(h.pos, to);
    const [f, r] = [forward(h.view), rightOf(h.view)];
    const [x, z] = [Math.sin(a), Math.cos(a)];
    const m = Math.min(1, d / 0.5);
    out.my = (x * f.x + z * f.z) * m;
    out.mx = (x * r.x + z * r.z) * m;
    return false;
  }
}
const middle = (): [number, number] => {
  const m = inTown(0, STAGE.v0 - 2);
  return [m.x, m.z];
};
