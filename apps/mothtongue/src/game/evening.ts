// The last evening, wherever it has to be looked at from somewhere in particular. There aren't many of these: she
// spends most of it carrying things. But a man losing hold of a word is easy to miss with your back to him, and
// nobody gets to see an orchard forget it was red twice.

import { HEARTBEAT, onDeck, soulAt } from '../sim/first.ts';
import { BARREL, GATE, STREAM, hillY } from '../sim/hill.ts';
import { before } from '../sim/past.ts';
import type { Hero, World } from '../sim/types.ts';
import { forward, rightOf, v3, yawTo, type Vec3 } from '../sim/vec.ts';
import { Director, plus, type Angle, type Next } from './director.ts';

/** On the hill, so far off the ground. */
const at = (x: number, up: number, z: number): Vec3 => v3(x, Math.max(STREAM, hillY(x, z)) + up, z);

/** The Tongue, and past it the two of them in the light from the door. */
const START: Angle = { from: at(20.2, 0.62, -3.55), to: at(25.1, 1.02, -6.9), fov: 34, by: v3(-0.07, 0.03, 0.05), slow: 5, on: at(23.4, 0.2, -5.2) };
/** All of them, singing, into the sun. */
const SINGING: Angle = { from: at(3.7, 1.3, 3.1), to: at(-3.6, 1.42, -3.6), fov: 41, by: v3(-0.12, 0, -0.1), slow: 9, lamp: 'none', on: at(-2.2, 1, -2.6) };
/** Up at him, over everybody's cups. */
const CUPS: Angle = { from: at(-0.75, 1.42, -0.55), to: at(BARREL.x, BARREL.high + 1.42, BARREL.z), fov: 33, by: v3(-0.055, 0.012, -0.1), slow: 15, lamp: 'none', on: at(BARREL.x, BARREL.high + 1.4, BARREL.z) };
const gateOut = forward(GATE.yaw);
const gateBy = rightOf(GATE.yaw);
/** What it says on the gate. */
const BOARD: Angle = { from: plus(at(GATE.x, 0, GATE.z), gateOut, -5.6, gateBy, -1.0, 1.18), to: plus(at(GATE.x, 0, GATE.z), gateOut, 0, gateBy, 0.1, 1.92), fov: 33, by: v3(-0.1, 0.03, 0), slow: 4, lamp: 'none', on: at(GATE.x, 2.4, GATE.z) };
/** The orchard. */
const ORCHARD: Angle = { from: at(-2.6, 1.75, -5.9), to: at(-4.6, 2.35, -16.4), fov: 48, by: v3(0, 0.06, -0.16), slow: 6, lamp: 'none', on: at(-3.4, 2, -14.4) };
/** From about as high up as she is. */
/** The same, from in front of anybody who may have been stood there since. */
const PAST_HER: Angle = { ...ORCHARD, from: at(-3.5, 1.75, -7.6) };
const STOPPED: Angle = { from: at(4.3, 1.02, 0.9), to: at(-2.6, 1.2, -2.9), fov: 45, by: v3(-0.1, 0, -0.05), slow: 9, lamp: 'none', on: at(0.6, 1, -1.6) };
/** The last of the light on the river, and nothing the matter. */
const CROSSING = (world: World): Angle => ({ from: at(-60.6, 0.75, 17.6), to: () => at(world.first!.ferry.x - 0.5, 1.35, world.first!.ferry.z - 0.2), fov: 27, by: v3(-0.12, 0.02, -0.06), slow: 8, lamp: 'none', on: v3(-69, 1, 10.6) });
const OVER_IT_GOES: Angle = { from: at(-85.4, 1.25, 2.2), to: at(-75.6, 0.75, 8.6), fov: 38, by: v3(0.12, 0, 0.04), slow: 3, lamp: 'none', on: v3(-76, 1, 8.5), cuts: true };

export class Evening extends Director {
  /** Where the sun is, from anywhere. */
  sun: Vec3 = v3(-0.87, 0.06, -0.489);

  protected on(world: World): boolean {
    return world.first !== null;
  }

  /** Which of them it is time for, and whether it is the sort nobody can walk out of. */
  protected choose(world: World, h: Hero): Next {
    const f = world.first!;
    const { t } = f;
    switch (f.part) {
      case 'yard':
        return t < 5.2 && !this.busy ? ['start', () => START, false] : null;
      case 'toast':
        if (t > 21.3 && t < 33.3) return ['singing', () => SINGING, false];
        return t > 37.6 ? ['cups', () => CUPS, false] : null;
      case 'lost':
        if (t < 14.4) return ['cups', () => CUPS, false];
        if (t < 18.4) return ['board', () => BOARD, false];
        if (t < 23.4) return ['orchard', () => (before(world) ? PAST_HER : ORCHARD), false];
        return ['stopped', () => STOPPED, false];
      case 'marl':
        return h.state === 'tied' ? ['tied', () => this.tied(world, h), true] : null;
      case 'leave':
        return h.state === 'look' ? ['look', () => this.back(h), true] : null;
      case 'asked':
        return h.state === 'utter' ? ['utter', () => this.mouth(world, h), true] : null;
      case 'crossing':
        return t > 0.5 && t < 7.2 ? ['crossing', () => CROSSING(world), false] : null;
      case 'overboard':
        return t < 2.75 ? ['tips', () => ({ ...OVER_IT_GOES, then: yawTo(h.pos, v3(-78.9, 0, 2.6)) }), true] : null;
      case 'ashore':
        if (t < HEARTBEAT.shout - 0.22) return ['sight', () => this.eclipse(h, 0), true];
        if (t < HEARTBEAT.weight) return ['scream', () => this.scream(world, h), true];
        if (t < HEARTBEAT.again) return ['heartbeat', () => this.weight(world, h), true];
        return t < HEARTBEAT.no + 2.6 ? ['no', () => this.eclipse(h, 1), false] : null;
      default:
        return null;
    }
  }

  /** The two of them, from in front, with everybody who isn't moving behind them. */
  private tied(world: World, h: Hero): Angle {
    const yaw = yawTo(h.pos, GATE);
    const [f, r] = [forward(yaw), rightOf(yaw)];
    // From whichever side the light is on.
    const s = r.x * -0.872 + r.z * -0.49 > 0 ? 1 : -1;
    const m = soulAt(world.first!, 'marl');
    return { from: plus(h.pos, f, 1.95, r, 1.3 * s, 1.46), to: plus(h.pos, f, -0.3, r, -0.1 * s, 1.33), fov: 38, by: v3(-f.x * 0.05, 0.01, -f.z * 0.05), slow: 4, lamp: plus(h.pos, f, 2.4, r, 2.0 * s, 2.3), witness: m.id, cuts: true, then: yaw };
  }

  /** It stops. We see what it stopped for before she does, and then we both do. */
  private back(h: Hero): Angle {
    const up = yawTo(h.pos, GATE);
    const [f, r] = [forward(up), rightOf(up)];
    const from = plus(h.pos, f, -2.5, r, 0.55, 1.42);
    return { from, to: plus(h.pos, f, 12, r, -1.1, 1.9), fov: 45, by: v3(-f.x * 0.22, 0.13, -f.z * 0.22), slow: 6, lamp: 'none', then: up };
  }

  /** Near enough to see right into it. */
  private mouth(world: World, h: Hero): Angle {
    const w = soulAt(world.first!, 'wherry');
    const yaw = yawTo(h.pos, w.pos);
    const [f, r] = [forward(yaw), rightOf(yaw)];
    const s = r.x * -0.872 + r.z * -0.49 > 0 ? -1 : 1;
    return { from: plus(h.pos, f, 1.7, r, 0.76 * s, 1.52), to: plus(h.pos, f, 0.1, r, 0, 1.49), fov: 24, by: v3(f.x * 0.06, 0.01, f.z * 0.06), slow: 3, lamp: plus(h.pos, f, 2.5, r, 1.9 * s, 2.5), cuts: true, then: yawTo(h.pos, onDeck(world.first!.ferry, 0, 0)) };
  }

  /** What there was to see, from the other bank: straight into the sun, and somebody standing in the middle of it. */
  private eclipse(h: Hero, n: number): Angle {
    const { sun } = this;
    const flatly = Math.hypot(sun.x, sun.z) || 1;
    const far = 19;
    // So low, and so far off, that the whole of it is behind the top of her and whatever that is on it.
    const mid = v3(h.pos.x, h.pos.y + 1.78, h.pos.z);
    const from = v3(mid.x - (sun.x / flatly) * far, Math.max(STREAM + 0.3, mid.y - (sun.y / flatly) * far), mid.z - (sun.z / flatly) * far);
    const by = n ? 0.5 : 0;
    const r = rightOf(yawTo(from, mid));
    return {
      from,
      to: v3(mid.x + r.x * by, mid.y - (n ? 0.26 : 0.32), mid.z + r.z * by),
      fov: n ? 9.6 : 11.2,
      by: v3((sun.x / flatly) * 0.5, 0, (sun.z / flatly) * 0.5),
      slow: 3,
      lamp: 'none',
      then: yawTo(from, mid),
      haze: 0.3,
      light: 0.7,
    };
  }

  /** And whoever it was that saw it, with all of it in her face. */
  private scream(world: World, h: Hero): Angle {
    const w = soulAt(world.first!, 'wherry');
    const yaw = yawTo(w.pos, h.pos);
    const [f, r] = [forward(yaw), rightOf(yaw)];
    return {
      from: plus(w.pos, f, 1.75, r, 0.5, 1.42),
      to: plus(w.pos, f, 0.1, r, -0.03, 1.52),
      fov: 22,
      by: v3(-f.x * 0.16, 0, -f.z * 0.16),
      slow: 2.2,
      lamp: plus(w.pos, f, 3.2, r, 1.6, 1.9),
      on: plus(w.pos, f, 0.12, r, 0, 1.5),
      witness: w.id,
    };
  }

  /** And from the bank, with the sun in her face: her, and him, and whatever that is on top of her, and a small person a long way off at the other end of it. */
  private weight(world: World, h: Hero): Angle {
    const w = soulAt(world.first!, 'wherry');
    const yaw = yawTo(w.pos, h.pos);
    const [f, r] = [forward(yaw), rightOf(yaw)];
    // To the one side, so that there is room for the other bank, and what is left of the ferry.
    const p = plus(h.pos, f, 3.5, r, -1.7, 0);
    const from = at(p.x, Math.max(0.5, h.pos.y + 0.85 - Math.max(STREAM, hillY(p.x, p.z))), p.z);
    return { from, to: plus(h.pos, f, -0.4, r, 0.95, 1.72), fov: 40, by: v3(-f.x * 0.1, 0.02, -f.z * 0.1), slow: 4, lamp: 'none', witness: w.id };
  }
}
