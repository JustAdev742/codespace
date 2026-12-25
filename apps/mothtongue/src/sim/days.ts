// The last days of it, one after another: which of them it is, and one step of whichever it is.

import { holdsBack, posedBack, rungBack, stepBack, visitDay, whereBack } from './back.ts';
import type { Before } from './camp.ts';
import { chairDay, stepChair, whereInThere } from './chair.ts';
import type { Cost } from './cost.ts';
import type { Hem } from './hem.ts';
import { stepHero } from './hero.ts';
import { updateKnots } from './knots.ts';
import type { Life } from './legend.ts';
import { linenDay, rungOnHill, stepLinen, whereOnHill } from './linen.ts';
import { handle } from './load.ts';
import { elbowRoom } from './people.ts';
import { costOf, type Todo, type Wants } from './reckon.ts';
import { idle, props, wind } from './step.ts';
import { cityDay, rungInCity, stepCity, struckInCity, whereInTown } from './tenter.ts';
import { THERE } from './there.ts';
import { DT, type Hero, type Intent, type World } from './types.ts';
import { pulling } from './unravel.ts';

/** Whatever it was going to come to, wherever that was: unless it is one of these. */
let ready = false;
function getReady(): void {
  if (ready) return;
  ready = true;
  const was = { ...THERE };
  THERE.rung = (w, h) => {
    if (!w.cost) was.rung(w, h);
    else if (w.cost.scene === 'city') rungInCity(w, h);
    else if (w.cost.scene === 'back') rungBack(w, h);
    else if (w.cost.scene === 'linen') rungOnHill(w, h);
  };
  THERE.struck = (w, h, reach, arc, touched) => (!w.cost ? was.struck(w, h, reach, arc, touched) : w.cost.scene === 'city' && struckInCity(w, h, reach));
  THERE.swung = (w, h, b, front) => void (!w.cost && was.swung(w, h, b, front));
  THERE.held = (w, h) => {
    if (!w.cost) was.held(w, h);
    else {
      // Down on the ground, where everybody can see it.
      h.state = 'lower';
      h.st = 0;
    }
  };
  THERE.sure = (w, h, p) => (w.cost ? 0 : was.sure(w, h, p));
  THERE.holds = (w) => !w.cost || holdsBack(w);
  THERE.posed = (w, h, seen) => !!w.cost && posedBack(w, h, seen);
}

export function stepCost(world: World, intents: readonly Intent[], dt: number): void {
  const c = costOf(world);
  getReady();
  wind(world, dt);
  world.phaseT += dt;
  c.t += dt;
  c.quiet = Math.max(0, c.quiet);
  if (c.scene === 'back') {
    props(world, dt);
    updateKnots(world, dt);
  }
  const hands = world.heroes.map((h, n) => {
    const raw = intents[n] ?? idle(h.view);
    const busy = c.scene === 'back' && !c.gone && pulling(world, h, raw);
    const now = busy || c.gone ? idle(raw.view) : raw;
    // Whatever has only just been pressed. The rest of it is whatever is being held.
    const fresh: Intent = { ...now, jump: now.jump && !h.held.jump, dodge: now.dodge && !h.held.dodge, strike: now.strike && !h.held.strike, ring: now.ring && !h.held.ring };
    if (h.state !== 'dangle') stepHero(world, h, world.first || world.upland ? handle(world, h, now, dt) : now, dt, DT);
    Object.assign(h.held, { jump: raw.jump, dodge: raw.dodge, strike: raw.strike, ring: raw.ring, glimpse: raw.glimpse });
    return fresh;
  });
  if (c.scene === 'city') stepCity(world, hands, dt);
  else if (c.scene === 'back') stepBack(world, hands, dt);
  else if (c.scene === 'chair') stepChair(world, hands, dt);
  else stepLinen(world, hands, dt, c.used.hem ? 'out' : 'lit');
  elbowRoom(world);
}

/** Which way there is to go, for anybody who hasn't any idea: for whoever is being shown it, and for whoever is only pretending to be somebody. */
export function whereTo(world: World, h: Hero, wants: Wants = {}): Todo {
  const c = costOf(world);
  return { city: whereInTown, back: whereBack, chair: whereInThere, linen: whereOnHill }[c.scene](world, h, wants);
}

/** Everything that has to be known to begin any of them. */
export interface So {
  seed: number;
  kept: Cost;
  lives: Life[];
  before: Before;
  hem: Hem['lit'];
  /** Which of the forty it was. Nobody but the bell is ever told. */
  home: number;
}
/** Whichever it is. `to` is a part of her, if it is somebody she has got to go and see. */
export function lastDay(so: So, heroes: number, to: string | null = null): World {
  const kept = structuredClone(so.kept);
  if (to && kept.pieces.some((p) => p.said.part === to && !p.off)) return visitDay(so.seed, heroes, kept, so.lives, so.before, so.hem, to);
  if (kept.leg === 'linen' || kept.leg === 'home' || kept.leg === 'over') {
    const w = linenDay(so.seed, heroes, kept, so.lives, so.before, so.home);
    if (so.hem === 'out') costOf(w).used.hem = 1;
    return w;
  }
  const w = (kept.leg === 'chair' ? chairDay : cityDay)(so.seed, heroes, kept, so.before, so.hem);
  if (w.country) w.country.life = w.heroes.map((h) => structuredClone(so.lives.find((l) => l.hero === h.id)) ?? { hero: h.id, tales: [], known: [], firsthand: [], craft: [], cut: [] });
  for (const h of w.heroes) h.craft = [...(so.lives.find((l) => l.hero === h.id)?.craft ?? [])];
  return w;
}
