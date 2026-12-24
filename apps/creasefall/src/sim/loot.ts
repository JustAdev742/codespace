import { BALANCE, GADGETS, LOOT, PLACES, WEAPONS, WEAPON_ORDER } from '../config/balance.ts';
import type { PlaceId, Rarity, Stock, WeaponId } from '../config/balance.ts';
import { TAU, vec } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import type { Fighter } from './fighter.ts';
import type { Interactable, Sim } from './sim.ts';
import type { GadgetId, ItemKind } from './types.ts';

const L = BALANCE.loot, M = BALANCE.mend;
const DOWN = vec(0, -1, 0);
const CELL = 8;

export interface Item {
  id: number;
  kind: ItemKind;
  weapon: WeaponId | null;
  rarity: Rarity;
  /** Rounds in the magazine of a weapon. */
  mag: number;
  stock: Stock;
  gadget: GadgetId | null;
  /** Rounds, sheets or uses. */
  amount: number;
  x: number; y: number; z: number;
  /** Where it was thrown from, and when, so it can be drawn falling into place. */
  fx: number; fy: number; fz: number;
  born: number;
  /** Lies on something folded, which may go away. */
  loose: boolean;
}

/** A sealed envelope: better odds than what lies in the open, but you have to stop and tear it. */
export interface Envelope { id: number; x: number; y: number; z: number; yaw: number; place: PlaceId; openAt: number }

type Thing = keyof typeof LOOT.things;
type Draft = Pick<Item, 'kind'> & Partial<Item>;

const weighted = <K extends string>(rng: Rng, keys: readonly K[], weight: (k: K) => number): K => {
  let sum = 0;
  for (const k of keys) sum += weight(k);
  let at = rng.next() * sum;
  for (const k of keys) { at -= weight(k); if (at < 0) return k; }
  return keys[keys.length - 1]!;
};
const THINGS = Object.keys(LOOT.things) as Thing[];
const RANKS = ['0', '1', '2', '3', '4'] as const;

/** Everything that can be picked up, and the envelopes some of it waits in. */
export class Loot {
  readonly items = new Map<number, Item>();
  readonly envelopes: Envelope[] = [];
  private readonly grid = new Map<number, Set<Item>>();
  private readonly sim: Sim;
  /** Its own numbers, so what lies where never depends on who fired first. */
  private readonly rng: Rng;
  private nextId = 1;

  constructor(sim: Sim) { this.sim = sim; this.rng = new Rng(sim.seed ^ 0x6c6f6f74); }

  // ------------------------------------------------------------- filling the island

  /** Lays loot on every spot of the level, each place by its own habits. */
  fill(placeAt: (x: number, z: number) => PlaceId): void {
    const { rng, sim } = this;
    for (const s of sim.level.spots ?? []) {
      const place = placeAt(s.x, s.z), y = this.rest(s.x, s.y, s.z);
      if (y === null) continue;
      if (s.envelope) { this.envelopes.push({ id: this.envelopes.length, x: s.x, y: y.y, z: s.z, yaw: s.yaw, place, openAt: -1 }); continue; }
      const at = { x: s.x, y: y.y, z: s.z };
      if (rng.next() < LOOT.weaponShare) {
        const w = this.rollWeapon(place, LOOT.floor);
        this.put(w, at.x, at.y, at.z);
        this.put({ kind: 'refill', weapon: w.weapon!, amount: LOOT.refill[w.weapon!] }, at.x + 0.75, at.y, at.z + 0.3);
        if (rng.next() < LOOT.extra) this.put(this.rollThing(place), at.x - 0.7, at.y, at.z + 0.35);
      } else { this.put(this.rollThing(place), at.x, at.y, at.z); this.put(this.rollThing(place), at.x + 0.7, at.y, at.z + 0.3); }
    }
  }

  private rollWeapon(place: PlaceId, odds: readonly number[]): Draft {
    const { rng } = this, p = PLACES[place];
    const weapon = weighted(rng, WEAPON_ORDER, (id) => LOOT.weapons[id] * (p.weapons[id] ?? 1));
    const rarity = Number(weighted(rng, RANKS, (r) => odds[Number(r)]! * Math.exp(p.fine * Number(r) * 0.9))) as Rarity;
    return { kind: 'weapon', weapon, rarity, mag: WEAPONS[weapon].magazine, amount: 1 };
  }

  private rollThing(place: PlaceId): Draft {
    const { rng } = this, p = PLACES[place];
    const what = weighted(rng, THINGS, (k) => LOOT.things[k] * (p.things[k] ?? 1));
    if (what === 'sheets') {
      const stock = Number(weighted(rng, ['0', '1', '2'], (k) => p.stocks[Number(k) as Stock])) as Stock;
      return { kind: 'sheets', stock, amount: L.bundle[stock] };
    }
    if (what === 'refill') { const weapon = weighted(rng, WEAPON_ORDER, (id) => LOOT.weapons[id] * (p.weapons[id] ?? 1)); return { kind: 'refill', weapon, amount: LOOT.refill[weapon] }; }
    if (what === 'sleeve') return { kind: 'sleeve', amount: rng.next() < 0.35 ? 2 : 1 };
    if (what === 'paste') return { kind: 'paste', amount: 1 };
    return { kind: 'gadget', gadget: what, amount: GADGETS[what].charges };
  }

  // ------------------------------------------------------------- lying about

  private key(x: number, z: number): number { return (Math.floor(x / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512; }

  /** Floor under a point, and whether it is somebody's folded piece. */
  private rest(x: number, y: number, z: number): { y: number; loose: boolean } | null {
    const hit = this.sim.physics.castRay({ x, y: y + 0.7, z }, DOWN, 60);
    return hit && hit.t > 0.02 ? { y: hit.point.y, loose: hit.piece >= 0 } : null;
  }

  put(d: Draft, x: number, y: number, z: number, from?: { x: number; y: number; z: number }): Item {
    const floor = this.rest(x, y, z), at = floor ?? { y, loose: false };
    const o = from ?? { x, y: at.y, z };
    const item: Item = {
      weapon: null, rarity: 0, mag: 0, stock: 0, gadget: null, amount: 1, ...d,
      id: this.nextId++, x, y: at.y, z, fx: o.x, fy: o.y, fz: o.z, born: from ? this.sim.tick : -999, loose: at.loose,
    };
    this.items.set(item.id, item);
    this.file(item);
    return item;
  }

  private file(item: Item): void {
    const k = this.key(item.x, item.z);
    let set = this.grid.get(k);
    if (!set) this.grid.set(k, (set = new Set()));
    set.add(item);
  }

  private remove(item: Item): void { this.items.delete(item.id); this.grid.get(this.key(item.x, item.z))?.delete(item); }

  /** Height it can be seen at: loot floats once the ink comes up under it. */
  height(i: { x: number; y: number; z: number }): number { return Math.max(i.y, this.sim.ink.at(i.x, i.z) + 0.04); }

  /** Calls back for every item near a point. */
  near(x: number, z: number, radius: number, go: (i: Item, d: number) => void): void {
    const c0 = Math.floor((x - radius) / CELL), c1 = Math.floor((x + radius) / CELL), r0 = Math.floor((z - radius) / CELL), r1 = Math.floor((z + radius) / CELL);
    for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
      const set = this.grid.get((c + 512) * 1024 + r + 512);
      if (set) for (const i of set) { const d = Math.hypot(i.x - x, i.z - z); if (d <= radius) go(i, d); }
    }
  }

  // ------------------------------------------------------------- picking up

  /** Whether a fighter gains from this without giving anything up. */
  wants(f: Fighter, i: Item): boolean {
    switch (i.kind) {
      case 'weapon': return f.slots.includes(null) && !f.slots.some((s) => s?.id === i.weapon);
      case 'refill': return f.refills[i.weapon!] < LOOT.most[i.weapon!];
      case 'sheets': return f.sheets[i.stock]! < BALANCE.fold.carry;
      case 'sleeve': return f.sleeves < M.sleeves;
      case 'paste': return f.pastes < M.pastes;
      case 'gadget': { const own = f.gadgets.find((g) => g.id === i.gadget); return own ? GADGETS[own.id].refill > 1e6 && own.charge < GADGETS[own.id].charges : f.gadgets.length < L.gadgets; }
    }
  }

  /** What Use would swap it for, or null if there is nothing to decide. */
  private trade(f: Fighter, i: Item): number | null {
    if (i.kind === 'weapon') {
      const same = f.slots.findIndex((s) => s?.id === i.weapon);
      if (same >= 0) return f.slots[same]!.rarity === i.rarity ? null : same;
      return f.slots.includes(null) ? null : f.active < f.slots.length ? f.active : 0;
    }
    if (i.kind === 'gadget') return f.gadgets.some((g) => g.id === i.gadget) || f.gadgets.length < L.gadgets ? null : f.gadget;
    return null;
  }

  /** Takes an item. `slot` gives up what is carried there. */
  take(f: Fighter, i: Item, slot: number | null = null): boolean {
    const { sim } = this;
    let took = i.amount;
    if (i.kind === 'weapon') {
      const to = slot ?? f.slots.indexOf(null);
      if (to < 0) return false;
      const old = f.slots[to];
      if (old) this.put({ kind: 'weapon', weapon: old.id, rarity: old.rarity, mag: old.mag }, i.x, i.y + 0.2, i.z, { x: f.pos.x, y: f.pos.y + 1, z: f.pos.z });
      const empty = !f.weapon;
      f.slots[to] = { id: i.weapon!, rarity: i.rarity, mag: i.mag };
      if (empty || to === f.active) { f.active = to; f.equipLeft = WEAPONS[i.weapon!].equip; f.reloadLeft = 0; f.ads = 0; }
    } else if (i.kind === 'gadget') {
      const own = f.gadgets.find((g) => g.id === i.gadget);
      if (own) own.charge = Math.min(GADGETS[own.id].charges, own.charge + i.amount);
      else if (slot !== null) {
        const old = f.gadgets[slot]!;
        this.put({ kind: 'gadget', gadget: old.id, amount: Math.max(1, Math.floor(old.charge)) }, i.x, i.y + 0.2, i.z, { x: f.pos.x, y: f.pos.y + 1, z: f.pos.z });
        f.gadgets[slot] = { id: i.gadget!, charge: i.amount };
      } else if (f.gadgets.length < L.gadgets) { f.gadgets.push({ id: i.gadget!, charge: i.amount }); } else return false;
    } else {
      const add = (have: number, most: number): number => { took = Math.min(i.amount, most - have); return have + took; };
      if (i.kind === 'refill') f.refills[i.weapon!] = add(f.refills[i.weapon!], LOOT.most[i.weapon!]);
      else if (i.kind === 'sheets') f.sheets[i.stock] = add(f.sheets[i.stock]!, BALANCE.fold.carry);
      else if (i.kind === 'sleeve') f.sleeves = add(f.sleeves, M.sleeves);
      else f.pastes = add(f.pastes, M.pastes);
      if (took <= 0) return false;
    }
    sim.emit({
      type: 'pickup', fighter: f.id, item: i.id, kind: i.kind, rarity: i.rarity, amount: took,
      what: i.kind === 'gadget' ? i.gadget : i.kind === 'sheets' ? i.stock : i.weapon, at: { x: i.x, y: i.y, z: i.z },
    });
    i.amount -= took;
    if (i.kind === 'weapon' || i.kind === 'gadget' || i.amount <= 0) this.remove(i);
    return true;
  }

  /** What Use would do here: tear an envelope, or swap for something on the floor. */
  offer(f: Fighter): Interactable | null {
    let best: Interactable | null = null, bestD = Infinity;
    for (const e of this.envelopes) {
      if (e.openAt >= 0 || Math.abs(e.x - f.pos.x) > 4 || Math.abs(e.z - f.pos.z) > 4) continue;
      const y = this.height(e), d = Math.hypot(e.x - f.pos.x, (y - f.pos.y) * 0.8, e.z - f.pos.z);
      if (d < L.envelope && d < bestD) { best = { id: `envelope:${e.id}`, x: e.x, y, z: e.z, radius: L.envelope, label: 'Tear it open' }; bestD = d; }
    }
    this.near(f.pos.x, f.pos.z, L.swap, (i, flat) => {
      const y = this.height(i), d = Math.hypot(flat, (y - f.pos.y) * 0.8), slot = this.trade(f, i);
      if (slot === null || d > L.swap || d > bestD) return;
      const name = i.kind === 'weapon' ? WEAPONS[i.weapon!].name : GADGETS[i.gadget!].name;
      best = { id: `item:${i.id}`, x: i.x, y, z: i.z, radius: L.swap, label: i.kind === 'weapon' ? `Swap ${WEAPONS[f.slots[slot]!.id].name} for ${name}` : `Swap ${GADGETS[f.gadgets[slot]!.id].name} for ${name}` };
      bestD = d;
    });
    return best;
  }

  /** Acts on an offer. Returns whether the id was one of ours. */
  use(f: Fighter, id: string): boolean {
    const [what, n] = id.split(':');
    if (what === 'envelope') { this.open(this.envelopes[Number(n)]!, f); return true; }
    if (what !== 'item') return false;
    const i = this.items.get(Number(n));
    if (i) this.take(f, i, this.trade(f, i));
    return true;
  }

  open(e: Envelope, f: Fighter): void {
    if (e.openAt >= 0) return;
    e.openAt = this.sim.tick;
    f.tally.opened++;
    const y = this.height(e), { rng } = this;
    this.sim.emit({ type: 'open', fighter: f.id, envelope: e.id, at: { x: e.x, y, z: e.z } });
    const w = this.rollWeapon(e.place, LOOT.envelope);
    const out: Draft[] = [w, { kind: 'refill', weapon: w.weapon!, amount: LOOT.refill[w.weapon!] }, this.rollThing(e.place)];
    if (rng.next() < 0.6) out.push(rng.next() < 0.6 ? { kind: 'sleeve', amount: 1 } : { kind: 'paste', amount: 1 });
    // It all lands on the side you opened it from.
    const facing = Math.atan2(f.pos.x - e.x, f.pos.z - e.z);
    out.forEach((d, n) => {
      const a = facing + (n - (out.length - 1) / 2) * 0.62, r = 0.95 + 0.25 * (n % 2);
      this.scatter(d, e.x, y, e.z, a, r);
    });
  }

  /** Throws something out from a point, but never through a wall. */
  private scatter(d: Draft, x: number, y: number, z: number, a: number, r: number): void {
    const dir = { x: Math.sin(a), y: 0, z: Math.cos(a) }, from = { x, y: y + 0.45, z };
    const wall = this.sim.physics.castRay(from, dir, r + 0.3), reach = wall ? Math.max(0, wall.t - 0.3) : r;
    this.put(d, x + dir.x * reach, y, z + dir.z * reach, from);
  }

  /** A defeated fighter's pockets, spread around where they unfolded. */
  spill(f: Fighter): void {
    const out: Draft[] = [];
    for (const s of f.slots) if (s) out.push({ kind: 'weapon', weapon: s.id, rarity: s.rarity, mag: s.mag });
    for (const id of WEAPON_ORDER) if (f.refills[id] > 0) out.push({ kind: 'refill', weapon: id, amount: f.refills[id] });
    for (const s of [0, 1, 2] as const) if (f.sheets[s] > 0) out.push({ kind: 'sheets', stock: s, amount: f.sheets[s] });
    if (f.sleeves > 0) out.push({ kind: 'sleeve', amount: f.sleeves });
    if (f.pastes > 0) out.push({ kind: 'paste', amount: f.pastes });
    for (const g of f.gadgets) if (g.charge >= 1 || GADGETS[g.id].refill < 1e6) out.push({ kind: 'gadget', gadget: g.id, amount: Math.max(1, Math.floor(g.charge)) });
    const turn = this.rng.range(0, TAU);
    out.forEach((d, n) => { const a = turn + n * 2.39996, r = 0.5 + L.spill * Math.sqrt((n + 0.5) / Math.max(1, out.length)); this.scatter(d, f.pos.x, f.pos.y, f.pos.z, a, r); });
    f.slots = f.slots.map(() => null);
    for (const id of WEAPON_ORDER) f.refills[id] = 0;
    f.sheets = [0, 0, 0]; f.sleeves = f.pastes = 0; f.gadgets = [];
  }

  step(): void {
    const { sim } = this;
    for (const f of sim.fighters) {
      if ((sim.tick + f.id) % 3 !== 0 || !f.here || f.motion === 'glide' || f.brain.kind === 'decoy') continue;
      this.near(f.pos.x, f.pos.z, L.grab, (i) => { if (Math.abs(this.height(i) - f.pos.y) < 1.5 && sim.tick - i.born > 18 && this.wants(f, i)) this.take(f, i); });
    }
    // Loot on a folded floor drops when the floor goes.
    if (sim.tick % 24 === 0) for (const i of this.items.values()) {
      if (!i.loose) continue;
      const floor = this.rest(i.x, i.y, i.z);
      if (!floor || floor.y > i.y - 0.05) continue;
      i.fx = i.x; i.fy = i.y; i.fz = i.z; i.born = sim.tick; i.y = floor.y; i.loose = floor.loose;
    }
  }

  digest(add: (n: number) => void): void { add(this.items.size); for (const e of this.envelopes) add(e.openAt); let sum = 0; for (const i of this.items.values()) sum += i.id * (i.x + i.z * 3 + i.amount); add(sum); }
}
