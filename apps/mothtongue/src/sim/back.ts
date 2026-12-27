// Back to where it happened, and whoever saw it. They are still there, and still telling it, to people who have paid.
// She can't say what it was. All she can do is stand where she stood, so that they see it again; and then not.

import { makePerson, bonfire } from './bonfire.ts';
import { type Before } from './camp.ts';
import { howOf, takenBack, taleWith, whereOf, type Cost, type How, type Piece } from './cost.ts';
import { lampAt, openCountry, stepSoul, type Country } from './country.ts';
import { CRIES } from './cries.ts';
import { standAbout } from './crowd.ts';
import { sitsDown } from './drove.ts';
import { solidsOfFair } from './fairground.ts';
import { beginAtHome, type First } from './first.ts';
import { LEAST, theGap } from './gap.ts';
import { glimpse } from './glimpse.ts';
import { emit } from './harm.ts';
import type { Hem } from './hem.ts';
import { BEACH, JETTY_WEST, depthAt } from './hill.ts';
import { eyeOf, goodSeat, spotsFor, type Onlooker } from './knots.ts';
import type { Life } from './legend.ts';
import { stepLoad, type Load, type LoadId } from './load.ts';
import { chatter, costOf, first, freshReckoning, long, next, onto, soon, speak, whoIs, type Todo, type Visit } from './reckon.ts';
import { clear } from './solids.ts';
import { STOPS, idOf, makeSoul, type AnyKey, type Soul } from './souls.ts';
import { begin, missing, type Tale } from './tale.ts';
import type { CryId, Hero, Intent, Person, Prop, World } from './types.ts';
import { STOOL, upAt } from './upland.ts';
import { SQUARE, beside, inTown } from './valley.ts';
import { TAU, flat, turn, yawTo, type Vec3 } from './vec.ts';
import * as W from './words/back.ts';

/** Who it is, by the name that went down in the story. */
const WHOSE: Readonly<Record<string, AnyKey>> = { 'the ferrywoman': 'wherry', Tup: 'tup', Marrow: 'marrow', 'Master Tunnock’s uncle': 'tunnock', Quill: 'quill' };
const RECRUITS: readonly string[] = ['Corporal Maud', 'Perkin', 'Old Dunstan', 'Tobit', 'Ansel', 'Nan Thrupp', 'Hob', 'Nob', 'Big Bram', 'Jessop', 'Wilf', 'Sorrel', 'the Herald'];

/** There is only the one river, and all there is to be done about it is to go and stand in it. */
const wades = (p: Piece): 'wade' | null => (p.said.truth.prop === 'river' ? 'wade' : null);

const soulsOf = (world: World): Soul[] => world.first?.souls ?? (world.country as Country).souls;
const keyed = (world: World, key: AnyKey): Soul => soulsOf(world).find((s) => s.key === key) as Soul;
const down = (world: World, x: number, z: number): Vec3 => ({ x, y: world.ground(x, z), z });

// ---------------------------------------------------------------- getting there

function atTheField(seed: number, heroes: number): World {
  const w = openCountry(bonfire(seed, heroes));
  (w.country as Country).day = -0.34;
  return w;
}
function atTheLanding(seed: number, heroes: number): World {
  // Nobody here is ever going to say what it was called. There is nothing on this side of it to see.
  const w = beginAtHome(bonfire(seed, heroes), '');
  const f = w.first as First;
  Object.assign(f, { part: 'away', bounds: 'river', free: true, hen: 'gone', gate: 1 });
  // It got as far as the water, and she had already gone.
  Object.assign(f.quiet, { x: 34, z: -8, front: 92 });
  Object.assign(f.ferry, { f: 1, tilt: 0, x: JETTY_WEST.x + 3.2, z: JETTY_WEST.z + 0.3 });
  f.loads = f.loads.filter((l) => l.id === 'goat');
  for (const h of w.heroes) h.bare = false;
  return w;
}
function atThePass(seed: number, heroes: number, before: Before, hem: Hem['lit']): World {
  const w = theGap(seed, heroes, [], before);
  const up = w.upland as NonNullable<World['upland']>;
  Object.assign(up, { answer: 'kinder', settled: 1, lamb: 'home', far: 1 });
  Object.assign(up.grutch, { k: LEAST, act: 'sit' });
  const props = w.props;
  sitsDown(w);
  up.hem.lit = hem;
  up.file = [];
  const c = w.country as Country;
  c.camp = null;
  c.day = -1.05;
  w.props = props;
  return w;
}
function atTheMarket(seed: number, heroes: number, before: Before, hem: Hem['lit']): World {
  const w = atThePass(seed, heroes, before, hem);
  (w.country as Country).day = 1.35;
  w.solids = solidsOfFair();
  w.props = [];
  return w;
}
function atTheirFire(seed: number, heroes: number): World {
  const w = openCountry(bonfire(seed, heroes));
  (w.country as Country).day = -1.1;
  w.props = [];
  return w;
}

/** If nobody has kept hold of who told whom, there is still what every one of them comes with: what it was, and where, and who was looking. */
const onlyThat = ({ said, hero }: Piece): Tale =>
  begin({ id: said.tale, who: hero, deed: said.truth.deed, place: said.truth.place, carrier: said.truth.witness, details: [{ ...said, touched: false, lent: null }] });

/** All of it that there is to know about one of them, before anybody has got there. */
export function visitDay(seed: number, heroes: number, kept: Cost, lives: Life[], before: Before, hem: Hem['lit'], part: string): World {
  const piece = (kept.pieces.find((p) => p.said.part === part && !p.off) ?? kept.pieces.find((p) => !p.off && !p.fast)) as Piece;
  const { truth } = piece.said;
  const how = wades(piece) ?? howOf(truth);
  const where = whereOf(truth);
  const w = { field: () => atTheField(seed, heroes), landing: () => atTheLanding(seed, heroes), pass: () => atThePass(seed, heroes, before, hem), market: () => atTheMarket(seed, heroes, before, hem), fire: () => atTheirFire(seed, heroes) }[where]();
  const c = w.country;
  w.phase = 'town';
  w.phaseT = 9;
  w.waiting = false;
  if (c) {
    // A fire by the road is a place on the road. Everywhere else has a wall round it, or a hill.
    Object.assign(c, { open: where === 'fire', dusk: false, camp: null, tale: null, tales: [] });
    for (const s of c.souls) [s.act, s.to] = ['gone', null];
  }
  if (w.first) for (const s of w.first.souls) [s.act, s.to] = ['gone', null];
  w.people = [];
  const r = (w.cost = freshReckoning(kept, 'back', 'telling'));

  // Where they were stood, and where she was.
  const key = WHOSE[truth.witness] ?? null;
  const prop = w.props.find((p) => p.id === truth.prop) ?? null;
  let seat: { x: number; z: number };
  let spot: Vec3;
  if (how === 'line' && prop) ({ seat, spot } = lined(w, prop, truth));
  else ({ seat, spot } = near(w, where, truth.prop));
  const yaw = yawTo(seat, spot);
  const who = key ? idOf(key) : Math.max(0, RECRUITS.indexOf(truth.witness));
  if (key) {
    const souls = soulsOf(w);
    let s = souls.find((q) => q.key === key);
    if (!s) souls.push((s = makeSoul(key, { ...seat, yaw, seat: 0 })));
    Object.assign(s, { post: { ...seat, yaw, seat: 0 }, pos: down(w, seat.x, seat.z), vel: { x: 0, y: 0, z: 0 }, yaw, act: 'tell', st: 0, to: null, eyes: null, size: s.size });
    // A pair of eyes is a pair of eyes.
    if (how === 'line') w.people.push({ ...makePerson(0, 'recruit', seat.x, seat.z), id: who, armed: false, settle: 99, yaw, name: s.name } as Person);
  } else w.people.push({ ...makePerson(who, who === 12 ? 'herald' : 'recruit', seat.x, seat.z), armed: false, settle: 99, yaw });
  for (const p of w.people) p.pos.y = w.ground(p.pos.x, p.pos.z);

  // And three who have paid, all of them where they can see.
  const paid = W.LISTENERS.filter((k) => k !== key).slice((who + truth.prop.length) % 3).slice(0, 3);
  const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
  paid.forEach((k, i) => {
    const [on, by] = ([[1.7, 1.55], [2.25, -1.7], [0.7, 2.35]] as const)[i] as readonly [number, number];
    let at = { x: seat.x + fx * on - fz * by, z: seat.z + fz * on + fx * by };
    if (!roomAt(w, at.x, at.z)) at = { x: seat.x - fx * 0.6 - fz * by * 0.8, z: seat.z - fz * 0.6 + fx * by * 0.8 };
    const souls = soulsOf(w);
    let s = souls.find((q) => q.key === k);
    if (!s) souls.push((s = makeSoul(k, { ...at, yaw: 0, seat: 0 })));
    Object.assign(s, { post: { ...at, yaw: yawTo(at, seat), seat: 0 }, pos: down(w, at.x, at.z), vel: { x: 0, y: 0, z: 0 }, yaw: yawTo(at, seat), act: 'listen', st: 0, to: null, has: null });
  });

  const visit: Visit = { piece, part: 'telling', who, paid, seat, at: spot, yaw: yawTo(spot, seat), n: 0, thing: how === 'line' ? truth.prop : how === 'load' ? truth.prop : '', still: 0 };
  r.visit = visit;
  if (how === 'load') {
    const id = truth.prop as LoadId;
    const loads = (w.first?.loads ?? w.upland?.loads ?? []) as Load[];
    let l = loads.find((q) => q.id === id);
    if (!l) loads.push((l = { id, pos: { ...spot }, vel: { x: 0, y: 0, z: 0 }, yaw: 0, mode: 'lies', t: 0, spin: 0 }));
    Object.assign(l, { pos: { ...spot }, vel: { x: 0, y: 0, z: 0 }, yaw: visit.yaw + 0.9, mode: id === 'goat' ? 'swims' : 'lies', t: 0 });
    if (w.upland) for (const q of w.upland.loads) if (q !== l) q.mode = 'done';
    if (id === 'ounce' && c) {
      const s = c.souls.find((q) => q.key === 'ounce');
      const y = visit.yaw;
      if (s) Object.assign(s, { post: { x: spot.x, z: spot.z, yaw: y, seat: STOOL.high }, pos: { ...spot }, vel: { x: 0, y: 0, z: 0 }, yaw: y, act: 'sit', st: 0, to: null, size: s.size });
    }
  }
  arrive(w, seat, spot);
  if (c) {
    // It is only the one story, tonight.
    const tale = taleWith(lives, piece) ?? onlyThat(piece);
    c.life = w.heroes.map((h) => structuredClone(lives.find((l) => l.hero === h.id)) ?? { hero: h.id, tales: [], known: [], firsthand: [], craft: [], cut: [] });
    const i = Math.max(0, w.heroes.findIndex((h) => h.id === piece.hero));
    visit.n = w.heroes[i]?.id ?? 0;
    c.life[i] = { ...(c.life[i] as Life), tales: [structuredClone(tale)], known: [{ town: piece.said.town, name: null, said: [structuredClone(piece.said)], gaps: missing(tale) }], cut: [] };
  }
  if (how === 'pull') (w.heroes[visit.n] ?? (w.heroes[0] as Hero)).said = [structuredClone(piece.said)];
  tells(w);
  return w;
}

const roomAt = (w: World, x: number, z: number): boolean => clear(w, x, z, w.ground(x, z), 0.42) && Math.abs(w.ground(x + 0.6, z) - w.ground(x - 0.6, z)) < 0.7;
/** Somewhere for them to have been that she can still be seen from, the way that they saw her. */
function lined(w: World, prop: Prop, was: { x: number; z: number }): { seat: { x: number; z: number }; spot: Vec3 } {
  const tries: { x: number; z: number }[] = [];
  const g = goodSeat(w, prop, { x: was.x, y: 0, z: was.z }, 5.5);
  if (g) tries.push(g);
  const h = goodSeat(w, prop, null, 6.5);
  if (h) tries.push(h);
  const [x, z] = 'x' in prop ? [prop.x, prop.z] : [0, 0];
  for (const r of [7.2, 8.6, 6]) for (let i = 0; i < 28; i++) tries.push({ x: x + Math.sin((i / 28) * TAU) * r, z: z + Math.cos((i / 28) * TAU) * r });
  let best = { seat: { x: 0, z: 6 }, spot: down(w, 0, 0) };
  let most = -Infinity;
  for (const s of tries) {
    if (!roomAt(w, s.x, s.z)) continue;
    const eye = { x: s.x, y: w.ground(s.x, s.z) + 1.58, z: s.z };
    for (const q of spotsFor(w, eye, prop)) {
      const sees = (dx: number, dz: number): boolean => glimpse(eye, { x: q.x + dx, y: q.y, z: q.z + dz }, w, prop.id).length > 0;
      if (!sees(0, 0)) continue;
      const give = [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].filter(([a, b]) => sees(a as number, b as number)).length;
      const d = flat(s, q);
      const score = give - 0.05 * Math.hypot(q.x - was.x, q.z - was.z) - (d < 3.6 ? 3 : 0) - 0.12 * Math.abs(d - 5.5);
      if (score > most) [most, best] = [score, { seat: s, spot: { ...q } }];
    }
  }
  return best;
}
/** And where there isn't anything to line up with. */
function near(w: World, where: string, prop: string): { seat: { x: number; z: number }; spot: Vec3 } {
  if (where === 'landing') return { seat: { x: BEACH.x - 2.2, z: BEACH.z + 4.6 }, spot: prop === 'river' ? wet(w) : down(w, BEACH.x + 0.4, BEACH.z + 1.6) };
  if (where === 'pass') {
    if (prop === 'ounce') return { seat: upAt(STOOL.s + 3.6, STOOL.q - 1.4), spot: upAt(STOOL.s, STOOL.q) };
    return { seat: upAt(-9.6, 1.2), spot: upAt(-5.4, -0.6) };
  }
  if (where === 'market') return { seat: inTown(2.6, -3.4), spot: { ...inTown(-1.2, -1.2), y: SQUARE } };
  if (where === 'fire') {
    const i = STOPS.findIndex((s) => s.key === (prop === 'dark' ? 'marrow' : 'tunnock'));
    const at = lampAt(i, STOPS);
    const on = beside((STOPS[i]?.at ?? 30), 0);
    const y = yawTo(at, on);
    const seat = { x: at.x + Math.sin(y) * 1.7, z: at.z + Math.cos(y) * 1.7 };
    return { seat, spot: down(w, on.x + Math.sin(on.yaw) * 1.6, on.z + Math.cos(on.yaw) * 1.6) };
  }
  const seat = { x: 5.2, z: 5.6 };
  return { seat, spot: down(w, 1.9, 3.4) };
}
/** Just far enough in. */
function wet(w: World): Vec3 {
  let x = BEACH.x;
  while (depthAt(x, BEACH.z + 1) < 0.4 && x < BEACH.x + 9) x += 0.1;
  return down(w, x, BEACH.z + 1);
}

/** From as far off as she could have heard it. */
function arrive(w: World, seat: { x: number; z: number }, spot: Vec3): void {
  let best = { x: seat.x + 4, z: seat.z + 4 };
  let most = -Infinity;
  for (const r of [9.4, 8, 6.6]) for (let i = 0; i < 32; i++) {
    const a = (i / 32) * TAU;
    const at = { x: seat.x + Math.sin(a) * r, z: seat.z + Math.cos(a) * r };
    if (!roomAt(w, at.x, at.z)) continue;
    if (w.place ? w.place.within(at.x, at.z) < 0.8 : w.first ? depthAt(at.x, at.z) > 0 : Math.hypot(at.x, at.z) > w.radius - 1.6 && whereOfRoad(w, at) > 2.4) continue;
    // Nothing between her and them that she would have to go round.
    let open = 0;
    for (let k = 1; k < 8; k++) if (roomAt(w, seat.x + ((at.x - seat.x) * k) / 8, seat.z + ((at.z - seat.z) * k) / 8)) open++;
    const score = open * 0.6 + Math.min(6, flat(at, spot)) * 0.35 + r * 0.25;
    if (score > most) [most, best] = [score, at];
  }
  w.heroes.forEach((h, i) => {
    const yaw = yawTo(best, seat);
    const at = down(w, best.x - Math.cos(yaw) * i * 1.2, best.z + Math.sin(yaw) * i * 1.2);
    Object.assign(h, { state: 'move', st: 0, mien: null, ring: null, yaw, view: yaw, aim: yaw, grounded: true, pos: at, vel: { x: 0, y: 0, z: 0 }, dry: { ...at }, said: [], bare: false });
  });
}
const whereOfRoad = (_w: World, at: { x: number; z: number }): number => {
  let least = Infinity;
  for (let i = 1; i < 60; i++) least = Math.min(least, flat(at, beside(i, 0)));
  return least;
};

// ---------------------------------------------------------------- hearing it

const words = (v: Visit): W.Witness => W.WITNESS[`${v.piece.said.truth.witness}, ${v.piece.said.truth.prop}`] ?? W.WITNESS[v.piece.said.truth.witness] ?? W.ANYBODY;
/** What they screamed, or what it has been since. */
const cried = (v: Visit): string => v.piece.said.truth.shout ?? W.CALLED[v.piece.said.thing];

function tells(world: World): void {
  const v = costOf(world).visit as Visit;
  const [a, b] = v.paid.map(whoIs) as [number, number];
  let t = 1.4;
  const has = words(v).has;
  soon(world, t, v.who, has);
  t += long(has) + 0.3;
  const go = W.PAID[(v.who + 1) % W.PAID.length] as string;
  soon(world, t, a, go);
  t += long(go) + 0.2;
  const as = W.AS_IF[v.who % W.AS_IF.length] as string;
  soon(world, t, v.who, as);
  t += long(as);
  soon(world, t, v.who, W.CALLED[v.piece.said.thing], 'shout');
  t += 2.2;
  soon(world, t, b, W.PAID[(v.who + 3) % W.PAID.length] as string);
}

const at = (world: World, h: Hero): number => flat(h.pos, (costOf(world).visit as Visit).at);
export const howIs = (v: Visit): How | 'wade' => wades(v.piece) ?? howOf(v.piece.said.truth);

/** There it is again. It has been bigger every time they told it, and this is as big as it got. */
function again(world: World, h: Hero): void {
  const c = costOf(world);
  const v = c.visit as Visit;
  c.later = [];
  v.n = h.id;
  v.part = 'seen';
  onto(world, 'seen');
  h.said = [structuredClone(v.piece.said)];
  speak(world, v.who, cried(v), 'shout');
  emit(world, { type: 'cost', act: 'again', part: v.piece.said.part, hero: h.id });
  emit(world, { type: 'become', hero: h.id, part: v.piece.said.part, thing: v.piece.said.thing, n: 0, of: 1 });
  soon(world, 1.7, v.who, W.SEEN[v.who % W.SEEN.length] as string, 'shout');
  v.paid.slice(0, 2).forEach((k, i) => soon(world, 0.9 + i * 0.5, whoIs(k), W.OOH[(v.who + i) % W.OOH.length] as string, 'mutter'));
}
/** And then she isn't stood there any more. */
function aside(world: World): void {
  const c = costOf(world);
  const v = c.visit as Visit;
  c.later = [];
  c.quiet = 0;
  v.part = 'aside';
  onto(world, 'aside');
  for (const h of world.heroes) h.said = [];
  const { prop } = v.piece.said.truth;
  const [under] = W.TRUTH[prop] ?? [`…It was *${prop}*.`, ''];
  soon(world, 1.3, v.who, under, 'mutter');
  soon(world, 1.3 + long(under) + 0.15, whoIs(v.paid[0] as AnyKey), W.WHAT[(v.who + prop.length) % W.WHAT.length] as string, 'talk');
  emit(world, { type: 'cost', act: 'aside', part: v.piece.said.part });
}
/** She rings it, and everybody shuts up. It is somebody else's turn. */
function aloud(world: World): void {
  const c = costOf(world);
  const v = c.visit as Visit;
  c.later = [];
  c.quiet = 0;
  v.part = 'aloud';
  onto(world, 'aloud');
  const { prop } = v.piece.said.truth;
  let t = 1.0;
  if (prop === 'goat') {
    // She laughs until she has to sit down.
    soon(world, t + 0.5, v.who, W.LAUGHS);
    emit(world, { type: 'cost', act: 'laughs', who: v.who });
    t += long(W.LAUGHS) + 1.5;
  }
  c.n = t;
  emit(world, { type: 'cost', act: 'floor', who: v.who });
}

/** She has held still, and somebody has seen something. */
export function posedBack(world: World, h: Hero, seen: Onlooker): boolean {
  const c = costOf(world);
  const v = c.visit;
  if (!v || c.scene !== 'back') return false;
  if ((v.part === 'telling' || v.part === 'again') && seen.sight.prop === v.thing) again(world, h);
  else if (c.quiet <= 0) speak(world, v.who, next(world, 'over', W.OVER_A_BIT));
  return true;
}
/** Whether it is worth her holding still. */
export function holdsBack(world: World): boolean {
  const c = costOf(world);
  const v = c.visit;
  return c.scene === 'back' && !!v && (v.part === 'telling' || v.part === 'again') && howIs(v) === 'line';
}
export function rungBack(world: World, h: Hero): void {
  const c = costOf(world);
  const v = c.visit;
  if (!v) return;
  const who = world.first || world.country ? eyes(world, v.who) : null;
  if (v.part === 'aside' && c.t > 1.6) {
    aloud(world);
    return;
  }
  if (v.part !== 'telling' && v.part !== 'again') return;
  if (howIs(v) === 'wade' && depthAt(h.pos.x, h.pos.z) > 0.12) again(world, h);
  else if (howIs(v) === 'line' && c.quiet <= 0 && who && flat(who, h.pos) < 12) speak(world, v.who, next(world, 'over', W.OVER_A_BIT));
}
function eyes(world: World, id: number): Vec3 {
  const p = world.people.find((q) => q.id === id);
  return p ? p.pos : (soulsOf(world).find((s) => s.id === id) as Soul).pos;
}

// ---------------------------------------------------------------- one sixtieth of a second of it

export function stepBack(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const v = c.visit as Visit;
  chatter(world, dt);
  void given;
  // Up goes an arm, the way it did.
  for (const e of world.events) {
    const p = e.type === 'say' && e.who === v.who && e.how === 'shout' ? world.people.find((q) => q.id === e.who) : null;
    if (p) [p.state, p.st, p.hold] = ['shout', 0, 1.45];
  }
  const was = c.t - dt;
  const at_ = (t: number): boolean => was < t && c.t >= t;
  const how = howIs(v);
  const near_ = world.heroes.reduce((a, b) => (at(world, b) < at(world, a) ? b : a));
  const h = v.part === 'telling' ? near_ : (world.heroes[v.n] ?? near_);
  const witness = eyes(world, v.who);

  switch (v.part) {
    case 'telling':
    case 'again':
      if (how === 'load') {
        const got = world.heroes.find((q) => q.arms === v.thing && q.state !== 'lift');
        if (got) again(world, got);
      } else if (how === 'pull') {
        const p = world.heroes.find((q) => q.pull);
        if (p?.pull) {
          v.still = Math.max(v.still, p.pull.n);
          // There isn't any more of it. That is what it was.
          if (p.pull.t > p.pull.reel.long + 0.9) {
            p.pull = null;
            emit(world, { type: 'pull', hero: p.id, on: false });
          }
        } else if (v.still > 0) {
          // Right back to the beginning of it, or as good as.
          v.n = world.heroes.find((q) => q.said.length > 0)?.id ?? 0;
          if (v.still >= Math.max(1, seenOf(world, v))) aside(world);
          else v.still = 0;
        }
      }
      if (c.quiet <= 0 && c.later.length === 0 && c.t > 14 + 12 * (c.used.go ?? 0)) speak(world, whoIs(v.paid[(c.used.go ?? 0) % v.paid.length] as AnyKey), next(world, 'go', W.PAID.slice(2)));
      break;
    case 'seen': {
      const moved = at(world, h);
      const apart = how === 'load' ? h.arms === null && h.state !== 'lift' && h.state !== 'lower'
        : how === 'wade' ? depthAt(h.pos.x, h.pos.z) < 0.04
        : c.t > 1.2 && moved > 0.9 && !stillThere(world, v, h);
      if (c.t > 1.4 && apart) {
        aside(world);
        break;
      }
      if (c.t > 6.5 && first(world, 'behind')) {
        const pool = how === 'load' ? W.HOLDING : ['ford', 'mist', 'river'].includes(v.piece.said.truth.prop) ? W.IN_IT : W.BEHIND;
        speak(world, whoIs(v.paid[1] as AnyKey), pool[v.who % pool.length] as string);
        emit(world, { type: 'cost', act: 'leans', who: whoIs(v.paid[1] as AnyKey) });
      }
      // They can see round her, in the end.
      if (c.t > 15) aside(world);
      break;
    }
    case 'aside':
      if (c.t > 9 && c.quiet <= 0 && c.later.length === 0 && first(world, 'sayit')) speak(world, whoIs(v.paid[1] as AnyKey), W.SAY_IT[v.who % W.SAY_IT.length] as string);
      if (c.t > 26) aloud(world);
      break;
    case 'aloud': {
      const { prop } = v.piece.said.truth;
      const [, text] = W.TRUTH[prop] ?? ['', `It was *${prop}*.`];
      if (at_(c.n)) {
        speak(world, v.who, text, 'shout');
        const by = v.who;
        const just = takenBack(c.kept, v.piece.said.part, by);
        c.kept.leg = 'road';
        emit(world, { type: 'cost', act: 'aloud', part: just?.said.part ?? v.piece.said.part, who: v.who });
      }
      const g = c.n + long(text) + 0.7;
      const one = W.GRUMBLES[(v.who * 3 + prop.length) % W.GRUMBLES.length] as string;
      const two = W.GRUMBLES[(v.who * 3 + prop.length + 4) % W.GRUMBLES.length] as string;
      if (at_(g)) speak(world, whoIs(v.paid[1] as AnyKey), one);
      if (at_(g + long(one))) speak(world, whoIs(v.paid[2] as AnyKey), two);
      if (at_(g + long(one) + 0.4)) leaves(world, v.paid[1] as AnyKey, witness);
      const l = g + long(one) + long(two) + 0.5;
      if (at_(l - 0.6)) leaves(world, v.paid[2] as AnyKey, witness);
      if (at_(l)) speak(world, v.who, words(v).lost);
      if (at_(l + 1.4)) leaves(world, v.paid[0] as AnyKey, witness);
      if (c.t > l + long(words(v).lost) + 1.7 && !c.gone) {
        c.gone = true;
        v.part = 'after';
        emit(world, { type: 'cost', act: 'go', part: 'road' });
      }
      break;
    }
    default:
      break;
  }

  // Who is looking at what.
  const her = v.part === 'telling' || v.part === 'again' ? null : h;
  // They saw it from there, and they will be telling it from there. Anybody who has knocked them off it can wait.
  for (const p of world.people) standAbout(world, p, v.seat, her ? her.pos : lookFor(world, v), dt);
  for (const s of soulsOf(world)) {
    if (s.act === 'gone') continue;
    if (s.key === 'ounce' && v.thing === 'ounce') {
      const by = world.heroes.find((q) => q.arms === 'ounce');
      if (by) {
        if (s.act !== 'ride') [s.act, s.st] = ['ride', 0];
        s.st += dt;
        s.pos = { x: by.pos.x - Math.sin(by.yaw) * 0.34, y: by.pos.y + 0.62, z: by.pos.z - Math.cos(by.yaw) * 0.34 };
        s.yaw = by.yaw;
        continue;
      }
      if (s.act === 'ride') {
        const l = (world.upland?.loads ?? []).find((q) => q.id === 'ounce');
        const p = l?.pos ?? by_(world, s.pos);
        [s.act, s.st] = ['stand', 0];
        s.pos = { x: p.x, y: world.ground(p.x, p.z), z: p.z };
        s.post = { x: p.x, z: p.z, yaw: yawTo(p, witness), seat: 0 };
      }
      s.eyes = { x: witness.x, y: witness.y + 1.5, z: witness.z };
    }
    if (s.id === v.who) {
      s.eyes = her ? { x: her.pos.x, y: her.pos.y + 1.5, z: her.pos.z } : lookFor(world, v);
      if (v.part === 'seen' && s.act !== 'point') [s.act, s.st] = ['point', 0];
      else if (v.part === 'aside' && s.act !== 'stand') [s.act, s.st] = ['stand', 0];
      else if (v.part === 'aloud' || v.part === 'after') {
        const goat = v.piece.said.truth.prop === 'goat';
        // Then it has been said, and there is nothing to be done with their hands.
        const is = goat ? (c.t < c.n - 1.7 ? 'laugh' : 'sit') : c.t > 0.4 && c.t < c.n + 1.5 ? 'tell' : 'stand';
        if (s.act !== is) {
          [s.act, s.st] = [is, 0];
          if (is === 'sit') s.post = { ...s.post, x: s.pos.x, z: s.pos.z, yaw: s.yaw, seat: 0.03 };
        }
      }
    } else if (v.paid.includes(s.key) && !s.to) {
      const look = v.part === 'seen' && her ? her.pos : witness;
      s.eyes = { x: look.x, y: look.y + 1.5, z: look.z };
      const want = v.part === 'seen' ? 'gape' : v.part === 'telling' ? 'listen' : 'stand';
      if (s.act !== want) [s.act, s.st] = [want, 0];
    }
    stepSoul(world, s, dt);
  }
  const loads = (world.first?.loads ?? world.upland?.loads ?? []) as Load[];
  for (const l of loads) if (l.id === v.thing) stepLoad(world, l, dt);
  for (const h_ of world.heroes) if (h_.state === 'move' && v.part === 'aloud' && Math.hypot(h_.vel.x, h_.vel.z) < 0.3) h_.yaw = turn(h_.yaw, yawTo(h_.pos, witness), 3 * dt);
}
/** How many of them have to come undone before there is only what was there. */
const seenOf = (world: World, v: Visit): number => {
  const l = world.country?.life[v.n];
  return (l?.tales[0]?.tellings.length ?? 0) + 1;
};
const stillThere = (world: World, v: Visit, h: Hero): boolean => {
  const p = world.people.find((q) => q.id === v.who);
  return !!p && glimpse(eyeOf(p), h.pos, world, v.thing).length > 0;
};
/** They look at the place, and then at whoever paid last, and then at the place. */
const lookFor = (world: World, v: Visit): Vec3 => {
  const k = Math.floor(world.t * 0.45) % 3;
  if (k === 0) return v.at;
  const s = soulsOf(world).find((q) => q.key === v.paid[k - 1]);
  return s ? s.pos : v.at;
};
const by_ = (world: World, p: Vec3): Vec3 => ({ x: p.x, y: world.ground(p.x, p.z), z: p.z });
function leaves(world: World, key: AnyKey, from: Vec3): void {
  const s = keyed(world, key);
  const a = yawTo(from, s.pos);
  s.post = { ...s.post, yaw: a };
  s.eyes = null;
  s.to = { x: s.pos.x + Math.sin(a) * 6, z: s.pos.z + Math.cos(a) * 6, yaw: a, act: 'stand', pace: 1.5 };
  s.act = 'walk';
  s.st = 0;
}

/** Where somebody would go who had understood what it was that they wanted. */
export function whereBack(world: World, h: Hero): Todo {
  const c = costOf(world);
  const v = c.visit as Visit;
  const how = howIs(v);
  const off = { x: v.at.x + Math.sin(v.yaw + 1.5) * 4, y: v.at.y, z: v.at.z + Math.cos(v.yaw + 1.5) * 4 };
  if (v.part === 'telling' || v.part === 'again') {
    if (how === 'pull') return { at: h.pos, do: 'glimpse' };
    const k = h.knots.find((q) => q.prop === v.thing);
    if (how === 'load') {
      // Up to her, not through her.
      const d = Math.max(0.01, flat(h.pos, v.at));
      return { at: { x: v.at.x + ((h.pos.x - v.at.x) / d) * 0.78, y: v.at.y, z: v.at.z + ((h.pos.z - v.at.z) / d) * 0.78 }, do: 'ring' };
    }
    return { at: k ? k.pos : v.at, do: 'ring' };
  }
  if (v.part === 'seen') return how === 'load' ? { at: h.pos, do: 'ring' } : how === 'wade' ? { at: { x: BEACH.x - 1, z: BEACH.z + 2 }, do: 'go' } : { at: off, do: 'go' };
  if (v.part === 'aside') return { at: h.pos, do: 'ring' };
  return { at: h.pos, do: 'wait' };
}
export const cryOf = (v: Visit): CryId | null => (v.piece.said.thing in CRIES ? (v.piece.said.thing as CryId) : null);

