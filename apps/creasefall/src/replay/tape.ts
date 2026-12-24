import { BALANCE, DT, WEAPON_ORDER } from '../config/balance.ts';
import type { Rarity, Stock, WeaponId } from '../config/balance.ts';
import { vec } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Piece } from '../sim/build.ts';
import { Fighter } from '../sim/fighter.ts';
import type { Motion } from '../sim/fighter.ts';
import type { Blot } from '../sim/ink.ts';
import type { Item } from '../sim/loot.ts';
import type { Sim } from '../sim/sim.ts';
import type { DamageCause, GadgetId, SimEvent, Surface } from '../sim/types.ts';

type Loose<T> = { -readonly [K in keyof T]: T[K] };

const MOTIONS: readonly Motion[] = ['ground', 'air', 'slide', 'mantle', 'glide', 'reel', 'down'];
const SURFACES: readonly Surface[] = ['paper', 'card', 'grass', 'foil', 'vellum', 'ink', 'pleat'];
const TOOLS: readonly GadgetId[] = ['fan', 'blotter', 'decoy', 'ribbon'];
const Bit = { grounded: 1, crouched: 2, sprinting: 4, inInk: 8, alive: 16, away: 32, flight: 64 } as const;
/** Numbers kept per fighter and tick: everything that can be seen of somebody. */
const WIDE = 48;

/** Writes one fighter into a row. `read` takes them out again in the same order. */
function write(r: Float32Array, o: number, f: Fighter): void {
  r[o] = f.pos.x; r[o + 1] = f.pos.y; r[o + 2] = f.pos.z;
  r[o + 3] = f.vel.x; r[o + 4] = f.vel.y; r[o + 5] = f.vel.z;
  r[o + 6] = f.yaw; r[o + 7] = f.pitch;
  r[o + 8] = MOTIONS.indexOf(f.motion);
  r[o + 9] = (f.grounded ? Bit.grounded : 0) | (f.crouched ? Bit.crouched : 0) | (f.sprinting ? Bit.sprinting : 0) | (f.inInk ? Bit.inInk : 0)
    | (f.alive ? Bit.alive : 0) | (f.away ? Bit.away : 0) | (f.flight ? Bit.flight : 0);
  r[o + 10] = f.airTime; r[o + 11] = f.eye; r[o + 12] = f.height; r[o + 13] = f.stepOffset; r[o + 14] = f.shoulderT; r[o + 15] = f.ads;
  const w = f.weapon;
  r[o + 16] = w ? WEAPON_ORDER.indexOf(w.id) * 8 + w.rarity : -1; r[o + 17] = w ? w.mag : 0;
  r[o + 18] = f.sinceShot; r[o + 19] = f.reloadLeft; r[o + 20] = f.equipLeft;
  r[o + 21] = f.folding; r[o + 22] = f.stock; r[o + 23] = f.alight; r[o + 24] = f.soaked; r[o + 25] = f.sinceGadget;
  const t = f.tool;
  r[o + 26] = t ? TOOLS.indexOf(t.id) : -1; r[o + 27] = f.downTime;
  r[o + 28] = f.groundNormal.x; r[o + 29] = f.groundNormal.y; r[o + 30] = f.groundNormal.z; r[o + 31] = SURFACES.indexOf(f.surface);
  const m = f.mantle;
  r[o + 32] = m.t; r[o + 33] = m.duration; r[o + 34] = m.from.x; r[o + 35] = m.from.y; r[o + 36] = m.from.z; r[o + 37] = m.to.x; r[o + 38] = m.to.y; r[o + 39] = m.to.z;
  const b = f.ribbon;
  r[o + 40] = b ? b.t : -1; r[o + 41] = b ? b.x : 0; r[o + 42] = b ? b.y : 0; r[o + 43] = b ? b.z : 0; r[o + 44] = b ? b.reach : 0;
  r[o + 45] = f.health; r[o + 46] = f.laminate; r[o + 47] = f.sinceHurt;
}

function read(r: Float32Array, o: number, g: Loose<Fighter>, first: boolean): void {
  const { pos, prevPos: was, vel } = g;
  // Whoever has only just come on tape has no moment before this one.
  if (first) { was.x = r[o]!; was.y = r[o + 1]!; was.z = r[o + 2]!; } else { was.x = pos.x; was.y = pos.y; was.z = pos.z; }
  g.prevYaw = first ? r[o + 6]! : g.yaw; g.prevPitch = first ? r[o + 7]! : g.pitch; g.prevEye = first ? r[o + 11]! : g.eye;
  g.prevShoulderT = first ? r[o + 14]! : g.shoulderT; g.prevAds = first ? r[o + 15]! : g.ads;
  pos.x = r[o]!; pos.y = r[o + 1]!; pos.z = r[o + 2]!; vel.x = r[o + 3]!; vel.y = r[o + 4]!; vel.z = r[o + 5]!;
  g.yaw = r[o + 6]!; g.pitch = r[o + 7]!;
  g.motion = MOTIONS[r[o + 8]!]!;
  const bits = r[o + 9]!;
  g.grounded = (bits & Bit.grounded) > 0; g.crouched = (bits & Bit.crouched) > 0; g.sprinting = (bits & Bit.sprinting) > 0; g.inInk = (bits & Bit.inInk) > 0;
  g.alive = (bits & Bit.alive) > 0; g.away = (bits & Bit.away) > 0; g.flight = (bits & Bit.flight) > 0;
  g.airTime = r[o + 10]!; g.eye = r[o + 11]!; g.height = r[o + 12]!; g.stepOffset = r[o + 13]!; g.shoulderT = r[o + 14]!; g.ads = r[o + 15]!;
  const w = r[o + 16]!;
  if (w < 0) g.slots[0] = null;
  else {
    const held = g.slots[0] ?? (g.slots[0] = { id: 'band', rarity: 0, mag: 0 });
    held.id = WEAPON_ORDER[w >> 3]!; held.rarity = (w & 7) as Rarity; held.mag = r[o + 17]!;
  }
  g.sinceShot = r[o + 18]!; g.reloadLeft = r[o + 19]!; g.equipLeft = r[o + 20]!;
  g.folding = r[o + 21]!; g.stock = r[o + 22]! as Stock; g.alight = r[o + 23]!; g.soaked = r[o + 24]!; g.sinceGadget = r[o + 25]!;
  const t = r[o + 26]!;
  g.gadgets.length = 0;
  if (t >= 0) g.gadgets.push({ id: TOOLS[t]!, charge: 1 });
  g.downTime = r[o + 27]!;
  g.groundNormal.x = r[o + 28]!; g.groundNormal.y = r[o + 29]!; g.groundNormal.z = r[o + 30]!; g.surface = SURFACES[r[o + 31]!]!;
  const m = g.mantle;
  m.t = r[o + 32]!; m.duration = r[o + 33]!; m.from.x = r[o + 34]!; m.from.y = r[o + 35]!; m.from.z = r[o + 36]!; m.to.x = r[o + 37]!; m.to.y = r[o + 38]!; m.to.z = r[o + 39]!;
  g.ribbon = r[o + 40]! < 0 ? null : { t: r[o + 40]!, x: r[o + 41]!, y: r[o + 42]!, z: r[o + 43]!, reach: r[o + 44]! };
  g.health = r[o + 45]!; g.laminate = r[o + 46]!; g.sinceHurt = r[o + 47]!;
}

/** Squares of ground on fire, for as long as they are the same ones. */
interface Blaze { version: number; burning: number[]; since: Record<number, number> }

interface Frame {
  tick: number;
  people: number;
  rows: Float32Array;
  events: readonly SimEvent[];
  balls: Sim['projectiles'];
  blots: Blot[];
  level: number;
  lean: number;
  wind: Vec3;
  blaze: Blaze;
}

/** A folded piece as it was from this tick on, or null once it is gone. */
interface Change { tick: number; id: number; piece: Piece | null }

/** Something that cost the one who is watched health or laminate. */
export interface Hit { tick: number; by: number; cause: DamageCause; amount: number; headshot: boolean; last: boolean }

const NO_BLAZE: Blaze = { version: -1, burning: [], since: {} };

/**
 * The last few seconds of everything that can be seen, written down after every tick. It only reads the
 * simulation, so a match runs the same with it or without. Playing the match again from its inputs would
 * take as long as the match did; this is ready at once.
 */
export class Tape {
  private readonly length: number;
  private readonly frames: Frame[] = [];
  /** Slot of the oldest tick once the ring is full. */
  private head = 0;
  /** Pieces as they stood just before the oldest tick, and everything that changed since. */
  private readonly base = new Map<number, Piece>();
  private changes: Change[] = [];
  private readonly known = new Map<number, number>();
  private pieces = -1;
  private blaze: Blaze = NO_BLAZE;

  constructor(seconds: number = BALANCE.replay.keep) { this.length = Math.ceil(seconds / DT); }

  clear(): void {
    this.frames.length = 0; this.head = 0;
    this.base.clear(); this.changes = []; this.known.clear(); this.pieces = -1; this.blaze = NO_BLAZE;
  }

  get empty(): boolean { return this.frames.length === 0; }
  get first(): number { return this.frames[this.head]?.tick ?? 0; }
  get last(): number { return this.empty ? 0 : this.first + this.frames.length - 1; }

  frame(tick: number): Frame | undefined { const i = tick - this.first; return i < 0 || i >= this.frames.length ? undefined : this.frames[(this.head + i) % this.frames.length]; }

  record(sim: Sim, events: readonly SimEvent[]): void {
    const people = sim.fighters.length, full = this.frames.length === this.length;
    // Rows are used again once the ring has gone round.
    const old = full ? this.frames[this.head]! : null, size = people * WIDE;
    const rows = old && old.rows.length >= size ? old.rows : new Float32Array(size + WIDE * 8);
    for (let i = 0; i < people; i++) write(rows, i * WIDE, sim.fighters[i]!);

    const { fire, ink, folds } = sim;
    if (fire.version !== this.blaze.version) {
      const since: Record<number, number> = {};
      for (const i of fire.burning) since[i] = fire.since[i]!;
      this.blaze = { version: fire.version, burning: [...fire.burning], since };
    }
    const frame: Frame = {
      tick: sim.tick, people, rows, events: [...events], balls: sim.projectiles.length ? sim.projectiles.map((p) => ({ ...p, pos: { ...p.pos }, prevPos: { ...p.prevPos }, vel: { ...p.vel } })) : [],
      blots: ink.blots.length ? ink.blots.map((b) => ({ ...b })) : [], level: ink.level, lean: ink.lean, wind: { ...sim.wind }, blaze: this.blaze,
    };
    if (full) { this.frames[this.head] = frame; this.head = (this.head + 1) % this.length; } else this.frames.push(frame);

    if (folds.version !== this.pieces) {
      this.pieces = folds.version;
      for (const p of folds.pieces.values()) if (this.known.get(p.id) !== p.version) { this.known.set(p.id, p.version); this.changes.push({ tick: sim.tick, id: p.id, piece: { ...p } }); }
      if (this.known.size !== folds.pieces.size) for (const id of this.known.keys()) if (!folds.pieces.has(id)) { this.known.delete(id); this.changes.push({ tick: sim.tick, id, piece: null }); }
    }
    // What has left the window becomes how things stood when it opened.
    let gone = 0;
    while (gone < this.changes.length && this.changes[gone]!.tick <= this.first) apply(this.base, this.changes[gone++]!);
    if (gone) this.changes.splice(0, gone);
  }

  /** Every blow somebody took that is still on tape. A burn or a second in the ink counts as often as it hurt. */
  hits(target: number): Hit[] {
    const out: Hit[] = [];
    for (let t = this.first; t <= this.last; t++) for (const e of this.frame(t)!.events) {
      if (e.type === 'damage' && e.target === target) out.push({ tick: t, by: e.source, cause: e.cause, amount: e.toHealth + e.toLaminate, headshot: e.headshot, last: e.defeated });
    }
    return out;
  }

  stage(sim: Sim): Stage { return new Stage(this, sim); }

  /** All pieces as they stood at a tick, and what is left to happen to them. */
  standing(tick: number): { pieces: Map<number, Piece>; rest: Change[] } {
    const pieces = new Map(this.base), at = this.changes.findIndex((c) => c.tick > tick), cut = at < 0 ? this.changes.length : at;
    for (const c of this.changes.slice(0, cut)) apply(pieces, c);
    return { pieces, rest: this.changes.slice(cut) };
  }
}

const apply = (to: Map<number, Piece>, c: Change): void => { if (c.piece) to.set(c.id, c.piece); else to.delete(c.id); };

/** A stand-in for somebody, who looks as the tape says and is otherwise the same person. */
function double(f: Fighter): Loose<Fighter> {
  const g = Object.create(f) as Loose<Fighter>;
  g.pos = vec(); g.prevPos = vec(); g.vel = vec(); g.groundNormal = vec(0, 1, 0);
  g.mantle = { t: 0, duration: 1, from: vec(), to: vec(), exit: 0 };
  g.slots = [null]; g.active = 0; g.gadgets = []; g.gadget = 0;
  return g;
}

/**
 * A simulation that only pretends: it answers like the real one, with everything that moves replaced by
 * what is on the tape. Whatever draws or sounds a match can be handed this instead.
 */
export class Stage {
  readonly sim: Sim;
  tick: number;
  private readonly tape: Tape;
  private readonly real: Sim;
  private readonly doubles: Array<Loose<Fighter>> = [];
  private rest: Change[] = [];
  private shown = 0;

  constructor(tape: Tape, sim: Sim) {
    this.tape = tape; this.real = sim; this.tick = tape.first;
    const s = Object.create(sim) as Loose<Sim>;
    s.fighters = []; s.projectiles = [];
    const weather = Object.create(sim.weather) as Loose<Sim['weather']>;
    weather.now = vec(); s.weather = weather as Sim['weather'];
    const folds = Object.create(sim.folds) as Loose<Sim['folds']>, ink = Object.create(sim.ink) as Loose<Sim['ink']>, fire = Object.create(sim.fire) as Loose<Sim['fire']>, loot = Object.create(sim.loot) as Loose<Sim['loot']>;
    s.folds = folds as Sim['folds']; s.ink = ink as Sim['ink']; s.fire = fire as Sim['fire']; s.loot = loot as Sim['loot'];
    this.sim = s as Sim;
    // What was dropped or opened later is not there yet.
    loot.near = (x, z, radius, go) => sim.loot.near(x, z, radius, (i: Item, d: number) => { if (i.born <= this.tick) go(i, d); });
    this.seek(tape.first);
  }

  fighter(id: number): Fighter | null { return (this.doubles[id] as Fighter | undefined) ?? null; }

  /** Jumps to a tick. Nothing is heard or thrown about by what happened before it. */
  seek(tick: number): void {
    this.tick = Math.max(this.tape.first, Math.min(this.tape.last, tick));
    const { pieces, rest } = this.tape.standing(this.tick), folds = this.sim.folds as Loose<Sim['folds']>;
    folds.pieces = pieces; folds.version = ++this.shown;
    this.rest = rest;
    const was = this.tape.frame(this.tick - 1);
    if (was) this.load(was, true);
    this.load(this.tape.frame(this.tick)!, !was);
  }

  /** One tick on. Returns what happened in it, or null at the end of the tape. */
  step(): readonly SimEvent[] | null {
    const next = this.tape.frame(this.tick + 1);
    if (!next) return null;
    this.tick++;
    this.load(next, false);
    let changed = false;
    while (this.rest.length && this.rest[0]!.tick <= this.tick) { apply(this.sim.folds.pieces, this.rest.shift()!); changed = true; }
    if (changed) (this.sim.folds as Loose<Sim['folds']>).version = ++this.shown;
    return next.events;
  }

  private load(f: Frame, first: boolean): void {
    const s = this.sim as Loose<Sim>, ink = s.ink as Loose<Sim['ink']>, fire = s.fire as Loose<Sim['fire']>, loot = s.loot as Loose<Sim['loot']>;
    s.tick = f.tick;
    for (let i = 0; i < f.people; i++) {
      const fresh = i >= this.doubles.length;
      if (fresh) this.doubles.push(double(this.real.fighters[i]!));
      read(f.rows, i * WIDE, this.doubles[i]!, first || fresh);
    }
    s.fighters = this.doubles.slice(0, f.people) as Fighter[];
    s.projectiles = f.balls;
    Object.assign(s.weather.now, f.wind);
    ink.prev = first ? f.level : ink.level; ink.level = f.level; ink.prevLean = first ? f.lean : ink.lean; ink.lean = f.lean; ink.blots = f.blots;
    fire.version = f.blaze.version; fire.burning = f.blaze.burning; fire.since = f.blaze.since as unknown as Int32Array;
    const alight = new Set<Piece>();
    for (const p of s.folds.pieces.values()) if (p.litAt >= 0) alight.add(p);
    fire.pieces = alight;
    loot.envelopes = this.real.loot.envelopes.map((e) => (e.openAt > f.tick ? { ...e, openAt: -1 } : e));
  }
}

export const weaponOf = (cause: DamageCause): WeaponId | null => ((WEAPON_ORDER as readonly string[]).includes(cause) ? (cause as WeaponId) : null);
