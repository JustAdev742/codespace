// Wherever she has got to, what there is to be done there next: for anybody who hasn't any idea. It goes as far as the
// place where there is something to make up her mind about, and it stops there. It never makes it up for her.

import { HERS } from './city.ts';
import { soul } from './country.ts';
import { whereTo } from './days.ts';
import { STAGE, onStage } from './fairground.ts';
import { hearth } from './fire.ts';
import { nextAtHome } from './first.ts';
import type { Next } from './lead.ts';
import { STONE } from './linen.ts';
import { ROAD } from './place.ts';
import { strongest } from './sayings.ts';
import { SEAT, opens } from './town.ts';
import type { Hero, Knot, World } from './types.ts';
import { TRACK, gap, inGap } from './upland.ts';
import { DOCK, DOOR, GATE, inTown, toTown } from './valley.ts';
import { flat } from './vec.ts';
import { SITS } from './visit.ts';

type P = { readonly x: number; readonly z: number };
const at = (what: string, p: P, near: number, more: Partial<Next> = {}): Next => ({ what, x: p.x, z: p.z, near, ...more });
const nearest = <T>(all: readonly T[], where: (t: T) => P, h: Hero): T | undefined => [...all].sort((a, b) => flat(where(a), h.pos) - flat(where(b), h.pos))[0];

/** Whichever of them it was going to already, if that is still there; and otherwise whichever is nearest. */
function knot(world: World, h: Hero, ok: (k: Knot) => boolean = () => true): Next | null {
  // Not up on a cart. That one is a prize.
  const all = h.knots.filter((k) => ok(k) && k.pos.y < h.pos.y + 0.6);
  const end = world.lead.what === 'ring' ? world.lead.way?.at(-1) : undefined;
  const k = (end && all.find((q) => flat(q.pos, end) < 1.6)) ?? nearest(all, (q) => q.pos, h);
  return k ? at('ring', k.pos, 0.5, { after: 9 }) : null;
}

/** Down it, until there is a light. */
function onTheRoad(world: World): Next | null {
  if (world.upland) return at('market', inTown(0, GATE.v - 2.1), 0.9, { by: ROAD, after: 14 });
  const c = world.country;
  if (c?.camp?.part === 'walk') return at('fire', hearth(world), 2.4, { by: ROAD, after: 14 });
  return at('gate', inTown(0, GATE.v - 1.2), 0.9, { by: ROAD, after: 14 });
}

/** Where the bread would come in, if it could. */
const LANDING = inTown(DOCK.u0 + 2.4, DOCK.v0 + 0.62);
const OVER_IT = ['wings', 'strides', 'river'];
/** In at that door, whatever comes of it. */
const IN_THERE = inTown(DOOR.u + 0.9, DOOR.v);
function inTheValley(world: World, h: Hero): Next | null {
  const t = world.country?.town;
  // It hasn't got here yet. There is nothing to be done about that but wait for it, or go and have a sit down.
  if (!t || (t.becoming && t.becoming.t < 6)) return null;
  if (t.porridge.mode === 'out') return at('bench', SEAT, 0.5, { after: 9 });
  if (t.porridge.mode !== 'no') return null;
  if (t.visit) return h.state === 'move' ? at('stool', SITS, 0.35, { after: 16 }) : null;
  if (h.said.length === 0 || t.door.how) return null;
  // It is only ever stuck until she has had a go at it. Then there are other things in the world.
  if (!t.port.how && !world.lead.been.includes('bread') && !OVER_IT.includes(strongest(h.said)[0]?.thing ?? '')) return at('bread', LANDING, 1.2, { after: 14 });
  return at('door', IN_THERE, 0.4, { after: t.port.how ? 14 : 30 });
}

function atMarket(world: World, h: Hero): Next | null {
  const f = world.fair;
  if (!f) return null;
  const front = inTown(0, STAGE.v0 - 1.1);
  if (f.part === 'aisle') return at('stage', front, 0.9, { by: [inTown(0, STAGE.v0 + 2.2), front], after: 13 });
  if (f.part === 'show') return h.cry || h.state !== 'move' || h.did.stood > 1 ? null : knot(world, h, (k) => onStage(k.pos));
  if (f.part !== 'after' || h.pull) return null;
  const l = soul(world, 'lark').pos;
  const { v } = toTown(h.pos.x, h.pos.z);
  return at('bale', l, 2.2, { after: 13, ...(v < STAGE.v0 + 0.6 ? { by: [inTown(0, STAGE.v0 - 1), inTown(0, STAGE.v0 + 2.2), l] } : {}) });
}

/** There are any number of ways past him, and it doesn't know about any of them but the one somebody has asked for out loud. */
function upThere(world: World, h: Hero): Next | null {
  const up = world.upland as NonNullable<World['upland']>;
  if (up.settled !== null || inGap(h.pos).s > 6) return at('fire', hearth(world), 2.4, { by: TRACK, after: 24 });
  if (up.scene || up.answer !== null || h.cry || h.arms === 'lamb') return null;
  if (h.arms === 'ounce') return at('him', gap(-11.2, -1.4), 0.6, { by: TRACK, after: 9 });
  if (!world.lead.been.includes('queue')) return at('queue', gap(-21, -1.7), 3, { by: TRACK, after: 14 });
  return at('ounce', soul(world, 'ounce').pos, 1.5, { by: TRACK, after: 45 });
}

/** What it comes to. There is a good deal of it that is nobody's business but hers. */
function inTheEnd(world: World, h: Hero): Next | null {
  const c = world.cost as NonNullable<World['cost']>;
  const what = `${c.scene} ${c.part}`;
  if (c.scene === 'linen' && c.part === 'lane') return at(what, STONE, 1.2, { after: 30 });
  if (c.scene === 'city' && (c.part === 'stays' || c.part === 'goes')) return c.once.includes('knock') ? at(what, inTown(HERS.u - 0.9, HERS.v + 1.55), 0.8, { after: 10 }) : null;
  const to = whereTo(world, h);
  if (to.do === 'wait' || to.lean || flat(to.at, h.pos) < 0.05) return null;
  // One of them after another. It is a different one once it isn't that one.
  if (c.scene === 'city' && c.part === 'hub') return at(`${what} ${Math.round(to.at.x)} ${Math.round(to.at.z)}`, to.at, 0.9, { after: 16 });
  return at(what, to.at, 0.5, { after: 14 });
}

export function nextOf(world: World): Next | null {
  if (world.first && !world.cost) return nextAtHome(world);
  const h = world.heroes[0] as Hero;
  // Somebody who has only just woken up is still sitting where they were.
  if (h.state !== 'move' && h.state !== 'air' && h.state !== 'ring' && !(h.state === 'sit' && world.phase === 'road')) return null;
  if (world.cost) return inTheEnd(world, h);
  switch (world.phase) {
    case 'cornered':
    case 'fight':
      // Once she knows how it is done it is up to her where she does it.
      return world.cries > 0 || h.did.stood > 2 ? null : knot(world, h);
    case 'road':
      return onTheRoad(world);
    case 'town':
      return world.upland ? atMarket(world, h) : inTheValley(world, h);
    case 'stage':
      return atMarket(world, h);
    case 'pass':
      return upThere(world, h);
    default:
      return null;
  }
}

/** Which of the buttons would do it, for somebody who has been stood on the end of a landing for a while looking at a gate. */
export function heaves(world: World, h: Hero): 'strike' | 'ring' | 'dodge' | null {
  const t = world.country?.town;
  if (!t || world.upland || world.phase !== 'town' || t.port.how || h.state !== 'move' || flat(h.pos, LANDING) > 2.6) return null;
  if (!world.lead.been.includes('bread') || world.lead.lost < 3.5) return null;
  return (['strike', 'ring', 'dodge'] as const).find((by) => opens(h, by) !== null) ?? null;
}
