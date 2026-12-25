// Somebody going through the last of it, with the same buttons as anybody else has got. Goes where whoever is talking is
// looking, stands on anything gold, picks up whatever is lying in front of somebody who can't stop talking about it, and
// rings the bell whenever nobody has said anything for a while.

import { whereTo } from '../sim/days.ts';
import type { Reaction } from '../sim/fire.ts';
import type { Wants } from '../sim/reckon.ts';
import type { Hero, Intent, World } from '../sim/types.ts';
import { flat, wrap, yawTo } from '../sim/vec.ts';
import { Walker } from './walker.ts';

const PUSH: Record<Reaction, readonly [number, number]> = { laugh: [0, 1], boots: [0, -1], wince: [-1, 0], pour: [1, 0] };

/** At it, whatever is in between. */
function straight(h: Hero, to: { x: number; z: number }): { mx: number; my: number } {
  const a = yawTo(h.pos, to) - h.view;
  return { mx: -Math.sin(a), my: Math.cos(a) };
}

export class Goer {
  private readonly legs = new Walker();
  private readonly wants: Wants;
  private t = 0;
  private wait = 0;
  private down = 0;
  private sat = 0;
  private held = 0;
  private tries = 0;
  private round: { x: number; z: number } | null = null;
  private until = 0;
  constructor(wants: Wants = {}) {
    this.wants = wants;
  }

  play(world: World, h: Hero, dt: number): Intent {
    this.t += dt;
    this.wait -= dt;
    this.down -= dt;
    const out: Intent = { mx: 0, my: 0, view: h.view, jump: false, dodge: false, strike: false, ring: false, glimpse: false };
    const c = world.cost;
    if (!c || h.state === 'dangle') return out;
    const to = whereTo(world, h, this.wants);
    // Somebody else has got hold of her. There may still be something to press.
    if (h.state === 'held') {
      out.ring = to.do === 'ring' && this.down <= 0;
      if (out.ring) this.down = 0.7;
      return out;
    }
    if (to.lean) {
      // Something in her face. She thinks about it for a moment first.
      this.sat += dt;
      if (this.sat > 1.1) [out.mx, out.my] = PUSH[to.lean];
      return out;
    }
    this.sat = 0;
    const here = to.do === 'ring' ? 0.45 : to.do === 'glimpse' ? 0.9 : 0.6;
    const wading = !!world.first;
    const { there, ...hands } = this.legs.go(world, h, to.at, here, wading);
    // It is up on something.
    const up = (to.at.y ?? h.pos.y) - h.pos.y;
    if (up > 0.5 && this.round) {
      // There has got to be an end of it that somebody could get up.
      const { there: got, ...on } = this.legs.go(world, h, this.round, 0.7, wading);
      if (!got && this.t < this.until) return { ...out, ...on, view: this.look(h, to.at, dt) };
      this.round = null;
    }
    if (up > 0.5 && flat(h.pos, to.at) < 3.2 && (h.state === 'move' || h.state === 'air')) {
      if (h.grounded && this.down <= 0) {
        this.down = 0.75;
        this.tries++;
        if (this.tries % 3 === 0) {
          const a = this.tries * 0.62;
          this.round = { x: to.at.x + Math.sin(a) * 4.2, z: to.at.z + Math.cos(a) * 4.2 };
          this.until = this.t + 3.5;
        }
      }
      return { ...out, ...straight(h, to.at), jump: this.down > 0.35 };
    }
    if (!there) return { ...out, ...hands, view: this.look(h, to.at, dt) };
    if (to.do === 'glimpse') {
      // If nothing comes of holding on to it, let go of it, and get hold of it again.
      this.held = h.pull || c.pull > 0 ? 0 : this.held + dt;
      out.glimpse = this.held < 1.6;
      if (this.held > 1.9) this.held = 0;
    }
    // Nobody rings anything the moment they get there.
    if (to.do === 'ring' && this.wait <= 0 && h.ring === null && h.state !== 'ring') {
      if (this.down <= 0) {
        this.down = 0.5;
        out.ring = true;
        this.wait = 1.6;
      }
    }
    return out;
  }
  private look(h: Hero, at: { x: number; z: number }, dt: number): number {
    if (flat(h.pos, at) < 1) return h.view;
    const a = wrap(yawTo(h.pos, at) - h.view);
    return h.view + Math.max(-2.2 * dt, Math.min(2.2 * dt, a));
  }
}
