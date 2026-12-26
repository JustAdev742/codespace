// The last evening, played by somebody else as far as the beginning of any part of it, for looking at, for trying
// things out, and for whoever stopped half way and wants to go on. Nothing in it is anything that couldn't have
// happened by itself: it is played, from the beginning, by the same test player as always.

import type { Fair } from '../sim/fair.ts';
import { Fairgoer, GOING } from './fairgoer.ts';
import { bonfire } from '../sim/bonfire.ts';
import { beginAtHome, type First, type Part } from '../sim/first.ts';
import { step } from '../sim/step.ts';
import type { World } from '../sim/types.ts';
import { theGap } from '../sim/gap.ts';
import { idle } from '../sim/step.ts';
import { duskRoad } from '../sim/country.ts';
import { downTheHill, lifeWith, openAt, taleFrom } from '../sim/later.ts';
import { FIRST_NIGHT } from '../sim/camp.ts';
import { freshCost, takenBack, type Leg } from '../sim/cost.ts';
import { lastDay, type So } from '../sim/days.ts';
import type { Hem } from '../sim/hem.ts';
import { pressed } from '../sim/linen.ts';
import { marketDay, since, unheardOf, type Nights } from '../sim/nights.ts';
import { REMEMBERED, pastOf, type Past } from '../sim/past.ts';
import type { AnyKey } from '../sim/souls.ts';
import { arrive, type Saying } from '../sim/tale.ts';
import type { Answer } from '../sim/talk.ts';
import { NAMES } from '../sim/words/names.ts';
import type { PartId } from '../sim/types.ts';
import { Goer } from './goer.ts';
import { Hiker, type Errand } from './hiker.ts';
import { Villager, type Errands } from './villager.ts';

export function ahead(to: Part, home: string, seed = 3, errands: Errands = 'helpful', secs = 0, past: readonly Past[] = []): World {
  const w = beginAtHome(bonfire(seed), home, past);
  const f = w.first as First;
  const mind = new Villager(errands);
  for (let i = 0; i < 60 * 600 && !(f.part === to && f.t >= secs); i++) {
    step(w, [mind.play(w)]);
    w.events.length = 0;
  }
  return w;
}

/** The evening over the top, with so much of it done already: whatever somebody had made up her mind to do up there, and so many seconds of doing it. */
export function overTheTop(seed: number, errands: readonly Errand[], secs = 0, said: readonly Saying[] = [], heroes = 1): World {
  const w = theGap(seed, heroes, [said]);
  const mind = new Hiker(errands);
  // Whoever is with her has made up their mind about nothing, except that there is a fire.
  const other = errands.includes('fire') ? new Hiker(['fire']) : null;
  for (let i = 0; i < secs * 60 && w.phase === 'pass'; i++) {
    step(w, w.heroes.map((h, k) => (k === 0 ? mind.play(w, h, 1 / 60) : other?.play(w, h, 1 / 60) ?? idle(h.view))));
    w.events.length = 0;
  }
  return w;
}

export { marketDay };

/** The same morning, a while into it: up to some part of it, and so many seconds after that. */
export function toMarket(w: World, part: Fair['part'], secs = 0, how: keyof typeof GOING = 'steady'): World {
  const minds = w.heroes.map(() => new Fairgoer(GOING[how]));
  let left = -1;
  for (let i = 0; i < 420 * 60 && left !== 0 && w.phase !== 'over'; i++) {
    step(w, w.heroes.map((h, k) => (minds[k] as Fairgoer).play(w, h, 1 / 60)));
    w.events.length = 0;
    if (left > 0) left--;
    else if (left < 0 && w.fair?.part === part) left = Math.round(secs * 60);
  }
  return w;
}

/** And everything after that: somebody with this much said about her, so far through it. */
function thatFar(q: URLSearchParams): So {
  const at = q.get('at') as string;
  const heroes = q.has('two') ? 2 : 1;
  const lives = ['said', 'said2'].slice(0, heroes).flatMap((k, i) => (q.get(k) ? [lifeWith(q.get(k) as string, i, q.get('by') as AnyKey | null)] : []));
  const kept = freshCost(lives);
  const off = (q.get('off') ?? '').split(',').filter(Boolean) as PartId[];
  for (const p of off) takenBack(kept, p, 0);
  kept.just = (q.get('just') ?? null) as PartId | null;
  for (const p of kept.pieces) if (p.said.part === kept.just) p.off = true;
  kept.asked = (q.get('asked') ?? '').split(',').filter(Boolean).map(Number);
  kept.leg = (q.get('leg') ?? (at === 'chair' ? 'chair' : at === 'linen' ? (kept.asked.length ? 'home' : 'linen') : off.length || at === 'back' ? 'road' : 'gate')) as Leg;
  if (['chair', 'linen'].includes(at)) kept.stays = q.get('stays') !== '0';
  return { seed: Number(q.get('seed') ?? 3), kept, lives, before: { ...FIRST_NIGHT, night: 2, knows: Number(q.get('knows') ?? 3) }, hem: (q.get('hem') ?? 'lit') as Hem['lit'], home: Number(q.get('home') ?? 7) };
}
/**
 * Whoever there was before any of that: what was said of each, the first of them first, like `bull:3:sweet!,river>Hem;none`.
 * What somebody owned up to has got a mark on the end of it, and what she gave away says where it is now.
 */
export function pastFrom(all: string | null): Past[] {
  const out: Past[] = [];
  for (const one of all?.split(';') ?? []) {
    const bits = one.split(',').filter((b) => b && b !== 'none').map((b) => {
      const [what = '', to = null] = b.split('>');
      return { what: what.replace('!', ''), owned: what.endsWith('!'), to };
    });
    const cost = freshCost(bits.length ? [lifeWith(bits.map((b) => b.what).join(','))] : []);
    for (const b of bits) {
      const p = cost.pieces.find((q) => q.said.thing === b.what.split(':')[0]);
      if (!p) continue;
      p.off = b.owned;
      if (b.to) cost.given.push({ part: p.said.part, to: b.to });
    }
    cost.leg = 'over';
    out.push(pastOf({ ...unheardOf(101 + out.length), cost, past: [...out] }));
  }
  return out.slice(-REMEMBERED);
}

/** Everything there has been of whoever would be there, for whatever comes after it. */
export function soThere(q: URLSearchParams): Nights | null {
  if (!['city', 'back', 'chair', 'linen'].includes(q.get('at') ?? '')) return null;
  const { seed, kept, lives, before, hem, home } = thatFar(q);
  const past = pastFrom(q.get('past'));
  return { ...(past.length ? { past } : {}), ...unheardOf(seed), nights: 4, fires: before.night, knows: before.knows, lives, cost: kept, home, over: { giant: 'alone', hem, stories: [], tales: [], hers: true } };
}
export function toTheEnd(q: URLSearchParams): World {
  const so = thatFar(q);
  const w = after(q, lastDay(so, q.has('two') ? 2 : 1, q.get('at') === 'back' ? (q.get('to') ?? so.kept.pieces[0]?.said.part ?? null) : null));
  if (!q.has('part')) return w;
  const keeps = q.get('keeps') ?? 'none';
  const minds = w.heroes.map(() => new Goer({ stays: q.get('stays') !== '0', keeps: keeps === 'all' || keeps === 'none' ? keeps : keeps.split(',') }));
  let left = -1;
  for (let i = 0; i < 300 * 60 && left !== 0; i++) {
    step(w, w.heroes.map((h, k) => (minds[k] as Goer).play(w, h, 1 / 60)));
    if (w.events.some((e) => e.type === 'cost' && e.act === 'go' && e.part === 'clay')) pressed(w, 9);
    w.events.length = 0;
    if (left > 0) left--;
    else if (left < 0 && w.cost?.part === q.get('part')) left = Math.max(1, Math.round(Number(q.get('secs') ?? 0) * 60));
  }
  return w;
}

/** The same, but not for the first time. */
const after = <W extends World | null>(q: URLSearchParams, w: W): W => {
  if (w) since(w, { ...unheardOf(w.seed), past: pastFrom(q.get('past')) });
  return w;
};

/** Anywhere there is, by its address. */
export const openIt = (q: URLSearchParams): World | null => after(q, opened(q));
function opened(q: URLSearchParams): World | null {
  const seed = Number(q.get('seed') ?? 3);
  if (q.get('at') === 'home') return ahead((q.get('part') ?? 'yard') as Part, NAMES[Number(q.get('home') ?? 0)] as string, seed, (q.get('run') ?? 'helpful') as Errands, Number(q.get('secs') ?? 0), pastFrom(q.get('past')));
  if (q.get('at') === 'dusk') return duskRoad(seed);
  if (q.get('at') === 'gap') {
    const said = arrive(taleFrom(q.get('said') ?? 'fire:2,river'), 'Slubwater');
    return overTheTop(seed, (q.get('run') ?? '').split(',').filter(Boolean) as Errand[], Number(q.get('secs') ?? 0), said, q.has('two') ? 2 : 1);
  }
  // At the bottom of the other side, with a fire lit; whatever became of him up there.
  if (q.get('at') === 'drove') {
    const said = arrive(taleFrom(q.get('said') ?? 'fire:2,river'), 'Slubwater');
    return overTheTop(seed, [(q.get('how') ?? 'fought') as Errand, 'fire'], 200, said, q.has('two') ? 2 : 1);
  }
  if (q.get('at') === 'fair') {
    const tale = q.has('deed') ? downTheHill(q.get('deed') as Answer, (q.get('by') ?? 'yarrow,quill,fell').split(',') as AnyKey[]) : taleFrom(q.get('said') ?? 'goat:2,river');
    const w = marketDay(seed, [tale], q.has('two') ? 2 : 1, (q.get('hem') ?? 'lit') as 'lit');
    return q.has('part') ? toMarket(w, q.get('part') as Fair['part'], Number(q.get('secs') ?? 0), (q.get('how') ?? 'steady') as keyof typeof GOING) : w;
  }
  if (['city', 'back', 'chair', 'linen'].includes(q.get('at') ?? '')) return toTheEnd(q);
  return openAt(q, pastFrom(q.get('past')));
}
