import { DT } from '../config/balance.ts';
import { hypot } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import { LANDMARKS, placeAt } from '../sim/island/plan.ts';
import type { MatchMode } from '../sim/matchMode.ts';
import type { Sim } from '../sim/sim.ts';
import type { SimEvent } from '../sim/types.ts';

/**
 * Looks change nothing but how a fighter looks, and there is one way to get them: playing. Every one hangs on a
 * goal that anybody can read beforehand. Nothing is drawn by lot and nothing is for sale.
 */
export type LookKind = 'paper' | 'print' | 'crest' | 'plane' | 'trail';
export type PaperLook = 'milk' | 'butter' | 'coral' | 'moss' | 'blueprint' | 'plum' | 'newsprint' | 'midnight' | 'foil';
export type PrintLook = 'plain' | 'ruled' | 'squared' | 'dots' | 'stripes' | 'waves' | 'checks';
export type CrestLook = 'blade' | 'leaves' | 'horns' | 'fan' | 'crown' | 'plume';
export type PlaneLook = 'dart' | 'swallow' | 'kite' | 'glider';
export type TrailLook = 'chalk' | 'ribbon' | 'confetti' | 'drips' | 'sparks';

export interface Look { paper: PaperLook; print: PrintLook; crest: CrestLook; plane: PlaneLook; trail: TrailLook }
export const PLAIN: Look = { paper: 'milk', print: 'plain', crest: 'blade', plane: 'dart', trail: 'chalk' };

/** What is counted over a lifetime of matches. Yard results are kept in the records themselves. */
export interface Life {
  flights: number;
  unfolded: number;
  heads: number;
  /** The furthest anybody was unfolded from, in metres. */
  longest: number;
  dealt: number;
  envelopes: number;
  folded: number;
  cuts: number;
  ribbons: number;
  springs: number;
  /** Metres under paper wings. */
  glided: number;
  /** Landmarks set foot on, by name. */
  places: string[];
  /** How many times the ink rose with you still in the match, at best. */
  rises: number;
}
export const NEW_LIFE: Life = { flights: 0, unfolded: 0, heads: 0, longest: 0, dealt: 0, envelopes: 0, folded: 0, cuts: 0, ribbons: 0, springs: 0, glided: 0, places: [], rises: 0 };

/** Everything a goal can look at. */
export interface Deeds { life: Life; matches: number; wins: number; best: number; defeats: number; drill: number; course: number; climb: number }

export interface LookItem {
  kind: LookKind;
  id: string;
  name: string;
  /** What to do for it, or null for what everybody starts with. */
  goal: { text: string; of: number; at(d: Deeds): number; unit?: string } | null;
}

/** Being placed `n` or better counts as done, anything else as not yet. */
const placed = (n: number) => (d: Deeds): number => (d.best > 0 && d.best <= n ? 1 : 0);
const item = (kind: LookKind, id: string, name: string, text?: string, of = 1, at: (d: Deeds) => number = () => 0, unit?: string): LookItem =>
  ({ kind, id, name, goal: text ? { text, of, at, ...(unit ? { unit } : {}) } : null });

export const LOOKS: readonly LookItem[] = [
  item('paper', 'milk', 'Milk white'),
  item('paper', 'butter', 'Butter', 'Open 10 envelopes', 10, (d) => d.life.envelopes),
  item('paper', 'coral', 'Coral tissue', 'Come 10th or better', 1, placed(10)),
  item('paper', 'moss', 'Moss', 'Score 250 in the ring drill in the yard', 250, (d) => d.drill),
  item('paper', 'blueprint', 'Blueprint', 'Unfold 10 others', 10, (d) => d.life.unfolded),
  item('paper', 'plum', 'Plum', 'Play 10 matches', 10, (d) => d.matches),
  item('paper', 'newsprint', 'Newsprint', 'Deal 3,000 damage', 3000, (d) => d.life.dealt),
  item('paper', 'midnight', 'Midnight', 'Unfold 50 others', 50, (d) => d.life.unfolded),
  item('paper', 'foil', 'Silver foil', 'Win 3 matches', 3, (d) => d.wins),

  item('print', 'plain', 'Plain'),
  item('print', 'ruled', 'Ruled', 'Play a match to its end', 1, (d) => d.matches),
  item('print', 'squared', 'Squared', 'Fold 60 pieces', 60, (d) => d.life.folded),
  item('print', 'dots', 'Dots', 'Hit 10 heads', 10, (d) => d.life.heads),
  item('print', 'stripes', 'Stripes', 'Unfold 5 others in one match', 5, (d) => d.defeats),
  item('print', 'waves', 'Waves', 'Still be there when the ink rises for the 4th time', 4, (d) => d.life.rises),
  item('print', 'checks', 'Checks', 'Cut 10 doors, windows or gaps', 10, (d) => d.life.cuts),

  item('crest', 'blade', 'Blade'),
  item('crest', 'leaves', 'Leaves', 'Unfold somebody', 1, (d) => d.life.unfolded),
  item('crest', 'horns', 'Horns', 'Come 25th or better', 1, placed(25)),
  item('crest', 'fan', 'Fan', 'Come 3rd or better', 1, placed(3)),
  item('crest', 'crown', 'Crown', 'Win a match', 1, (d) => d.wins),
  item('crest', 'plume', 'Plume', 'Bounce on pleated roofs 10 times', 10, (d) => d.life.springs),

  item('plane', 'dart', 'Dart'),
  item('plane', 'swallow', 'Swallow', 'Set foot on all 8 landmarks', 8, (d) => d.life.places.length),
  item('plane', 'kite', 'Kite', 'Glide 4 km in all', 4000, (d) => d.life.glided, 'm'),
  item('plane', 'glider', 'Glider', 'Reach the high ring in the yard', 1, (d) => (d.climb > 0 ? 1 : 0)),

  item('trail', 'chalk', 'Chalk'),
  item('trail', 'ribbon', 'Coral ribbon', 'Leave the lighthouse', 1, (d) => d.life.flights),
  item('trail', 'confetti', 'Confetti', 'Finish the course in the yard', 1, (d) => (d.course > 0 ? 1 : 0)),
  item('trail', 'drips', 'Ink drips', 'Swing on the grapple ribbon 15 times', 15, (d) => d.life.ribbons),
  item('trail', 'sparks', 'Sparks', 'Unfold somebody from 80 m away', 80, (d) => d.life.longest, 'm'),
];

export const KINDS: ReadonlyArray<readonly [LookKind, string]> = [['paper', 'Paper'], ['print', 'Print'], ['crest', 'Crest'], ['plane', 'Plane'], ['trail', 'Trail']];
export const lookKey = (i: Pick<LookItem, 'kind' | 'id'>): string => `${i.kind}.${i.id}`;
export const itemOf = (kind: LookKind, id: string): LookItem => LOOKS.find((i) => i.kind === kind && i.id === id)!;

/** How far along a goal is, never past it. */
export function progress(i: LookItem, d: Deeds): number { return i.goal ? Math.min(i.goal.of, Math.floor(i.goal.at(d))) : 1; }
export const reached = (i: LookItem, d: Deeds): boolean => !i.goal || i.goal.at(d) >= i.goal.of;

/** Enters whatever has been reached since last time into the album and returns it. What is in the album stays there. */
export function collect(album: string[], d: Deeds): LookItem[] {
  const fresh = LOOKS.filter((i) => i.goal && !album.includes(lookKey(i)) && reached(i, d));
  for (const i of fresh) album.push(lookKey(i));
  return fresh;
}
export const owned = (album: readonly string[], i: LookItem): boolean => !i.goal || album.includes(lookKey(i));

/** The goals nearest to done, for the end of a match: something to play the next one for. */
export function nearest(album: readonly string[], d: Deeds, n: number): LookItem[] {
  const share = (i: LookItem): number => progress(i, d) / i.goal!.of;
  return LOOKS.filter((i) => i.goal && i.goal.of > 1 && !owned(album, i)).sort((a, b) => share(b) - share(a)).filter((i) => share(i) > 0).slice(0, n);
}

/** A saved look with anything unknown, or not earned, put back to what everybody starts with. */
export function readLook(v: unknown, album: readonly string[]): Look {
  const out = { ...PLAIN } as Record<LookKind, string>, saved = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  for (const [kind] of KINDS) { const i = LOOKS.find((x) => x.kind === kind && x.id === saved[kind]); if (i && owned(album, i)) out[kind] = i.id; }
  return out as Look;
}

export function readLife(v: unknown): Life {
  const out: Life = { ...NEW_LIFE, places: [] }, saved = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  for (const k of Object.keys(NEW_LIFE) as Array<keyof Life>) {
    const x = saved[k];
    if (k === 'places') { if (Array.isArray(x)) out.places = LANDMARKS.map((l) => l.id as string).filter((id) => x.includes(id)); } else if (typeof x === 'number' && Number.isFinite(x) && x >= 0) out[k] = x;
  }
  return out;
}

/** Counts what you do in a match. It listens to the game and never touches it. */
export class Diary {
  private readonly life: Life;
  constructor(life: Life) { this.life = life; }

  handle(ev: SimEvent, sim: Sim, me: Fighter): void {
    const l = this.life;
    switch (ev.type) {
      case 'launch': if (ev.fighter === me.id) l.flights++; break;
      case 'damage': {
        if (ev.source !== me.id || ev.target === me.id || sim.fighters[ev.target]!.brain.kind !== 'bot') break;
        l.dealt += ev.toHealth + ev.toLaminate;
        if (ev.headshot) l.heads++;
        // A shot, not a fire that somebody else walked into long after.
        if (ev.defeated) { l.unfolded++; if (ev.cause !== 'fire' && ev.cause !== 'ink' && ev.cause !== 'fall') l.longest = Math.max(l.longest, ev.distance); }
        break;
      }
      case 'open': if (ev.fighter === me.id) l.envelopes++; break;
      case 'fold': if (ev.fighter === me.id) l.folded++; break;
      case 'cut': if (ev.fighter === me.id && ev.cut > 0) l.cuts++; break;
      case 'ribbon': if (ev.fighter === me.id && ev.phase === 'hold') l.ribbons++; break;
      case 'spring': if (ev.fighter === me.id) l.springs++; break;
      case 'flood': if (ev.stage === 'rise' && me.alive) l.rises = Math.max(l.rises, ev.phase + 1); break;
    }
  }

  tick(sim: Sim, mode: MatchMode): void {
    const f = mode.player;
    if (!f.here) return;
    if (f.motion === 'glide') this.life.glided += hypot(f.vel.x, f.vel.y, f.vel.z) * DT;
    else if (f.grounded && sim.tick % 20 === 0) {
      const at = placeAt(f.pos.x, f.pos.z);
      if (!this.life.places.includes(at) && LANDMARKS.some((l) => l.id === at)) this.life.places.push(at);
    }
  }
}
