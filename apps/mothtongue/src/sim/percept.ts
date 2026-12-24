// What somebody holding the controls can actually see. Test players get this and nothing else.

import { preview } from './belief.ts';
import { other, seesInFriend } from './friend.ts';
import { whoLeans } from './fire.ts';
import { KNOT_R, knotFor } from './knots.ts';
import type { CryId, Hero, World } from './types.ts';
import { DEG, flat, forward, wrap } from './vec.ts';

export interface SeenPerson {
  id: number;
  x: number;
  z: number;
  herald: boolean;
  /** A gold thread runs from their eyes to the hero. */
  believing: boolean;
  /** Drawing back to hit somebody. */
  winding: boolean;
  /** Coming for her with a blow already started. */
  lunging: boolean;
  onFeet: boolean;
  beaten: boolean;
}

export interface Percept {
  x: number;
  y: number;
  z: number;
  view: number;
  /** She answers the stick right now. */
  free: boolean;
  airborne: boolean;
  /** What she is, going by the needlework. */
  legend: CryId | null;
  crowd: number;
  /** Every shout that has come true so far, in order. */
  shouted: CryId[];
  /** Gold knots in view. */
  knots: { id: number; x: number; y: number; z: number }[];
  /** On a knot, and the stitched picture beside it. */
  onKnot: boolean;
  picture: CryId | null;
  people: SeenPerson[];
  /** Knots that aren't for her, and whoever they are for. */
  frames: { id: number; x: number; y: number; z: number; cry: CryId }[];
  friend: { x: number; z: number; /** There is a picture of them hanging up. */ lined: CryId | null; legend: CryId | null } | null;
  /** Sitting down. They are all looking at her, and it is her go. Or it isn't. */
  sitting: { asked: boolean; done: number; spun: number } | null;
  /** Where the Tongue is lying, if she has dropped it. */
  tongue: { x: number; z: number } | null;
  over: boolean;
}

/** Half the width of the screen, as an angle, with a little for the corner of the eye. */
const SEES = 46 * DEG;
export const CAMERA_BACK = 5;

const FLOORED = new Set(['down', 'tossed', 'stagger', 'beaten', 'cold']);

export function percept(world: World, h: Hero): Percept {
  const f = forward(h.view);
  const cam = { x: h.pos.x - f.x * CAMERA_BACK, z: h.pos.z - f.z * CAMERA_BACK };
  const inShot = (p: { x: number; z: number }): boolean => {
    if (flat(p, h.pos) < 1.6) return true;
    return Math.abs(wrap(Math.atan2(p.x - cam.x, p.z - cam.z) - h.view)) < SEES;
  };
  const on = knotFor(h);
  const you = other(world, h);
  const camp = world.country?.camp ?? null;
  const f0 = camp?.fire ?? null;
  return {
    x: h.pos.x,
    y: h.pos.y,
    z: h.pos.z,
    view: h.view,
    free: h.state === 'move' || h.state === 'air',
    airborne: !h.grounded,
    legend: h.cry?.id ?? null,
    crowd: h.cry?.strength ?? 0,
    shouted: world.record.filter((d) => d.hero === h.id).map((d) => d.cry),
    knots: h.knots.filter((k) => inShot(k.pos)).map((k) => ({ id: k.id, x: k.pos.x, y: k.pos.y, z: k.pos.z })),
    onKnot: on !== null,
    picture: on ? (preview(world, h)?.sight.cry ?? null) : null,
    people: world.people
      .filter((p) => p.state !== 'gone' && p.state !== 'flee' && p.state !== 'leave' && p.state !== 'released' && inShot(p.pos))
      .map((p) => ({
        id: p.id,
        x: p.pos.x,
        z: p.pos.z,
        herald: p.kind === 'herald',
        believing: p.belief?.hero === h.id,
        winding: p.state === 'windup' || p.state === 'inhale',
        lunging: p.state === 'attack',
        onFeet: !FLOORED.has(p.state),
        beaten: p.state === 'beaten',
      })),
    frames: h.frames.filter((k) => inShot(k.pos)).map((k) => ({ id: k.id, x: k.pos.x, y: k.pos.y, z: k.pos.z, cry: k.cry })),
    friend: you ? { x: you.pos.x, z: you.pos.z, lined: h.hoarse > 0 ? null : (seesInFriend(world, h)?.sight.cry ?? null), legend: you.cry?.id ?? null } : null,
    sitting: camp && (world.phase === 'camp' || world.phase === 'fire') ? { asked: camp.asking || (f0?.stage === 'wait' && whoLeans(f0) === h.id), done: h.mien?.k ?? 0, spun: f0?.tale.tellings.length ?? 0 } : null,
    tongue: h.tongue && inShot(h.tongue) ? { x: h.tongue.x, z: h.tongue.z } : null,
    over: world.phase === 'after' || world.phase === 'over',
  };
}

export { KNOT_R };
