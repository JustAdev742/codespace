/**
 * Weapons a character carries and the trigger logic: which weapon is in the hands, rounds
 * in each magazine, reserve ammunition, drawing and holstering, reloading and fire timing.
 *
 * Pure state stepped at the fixed rate; no rendering, input devices or physics, so the
 * player, NPCs and the tests all drive it the same way. Shots come out as events; what a
 * shot hits is the combat system's business.
 *
 * Timing:
 * - The fire interval comes from the catalogue (the rate the online server accepts). The
 *   cooldown carries its remainder from shot to shot, so a held trigger fires at exactly
 *   the catalogue rate whatever the step length.
 * - A semi-automatic click that arrives during the cooldown is remembered for a moment and
 *   fires as soon as it can, so quick clicking is not swallowed.
 * - Switching holsters the weapon in the hands, then draws the next. Reloading takes the
 *   weapon's reload time; a tube-fed shotgun loads one shell at a time, and the trigger
 *   interrupts it once a shell is in.
 */
import { WEAPON_DEFS, weaponDef, type WeaponDef } from '../../../shared/content/weapons';

/** Bare hands: single-player melee only (not a catalogue item). */
export const FISTS: WeaponDef = {
  id: 'weapon:fists',
  listing: {
    id: 'weapon:fists', name: 'Fists', category: 'melee', price: 0, minLevel: 1, ammo: null, includedRounds: 0,
    damage: 9, headshotMultiplier: 1, fireIntervalMs: 450, pellets: 1, range: 1.4,
  },
  model: null, hold: 'melee', length: 0, magazine: 0, reload: 0, auto: false, draw: 0,
  spreadHip: 0, spreadAim: 0, spreadMove: 0, bloom: 0, bloomMax: 0, bloomRecover: 0,
  recoilPitch: 0, recoilYaw: 0, kick: 0, aimZoom: 0, sound: 'punch', tracerEvery: 0,
  grip: { angle: 0.3, front: 0.015, half: 0.015 }, muzzle: [0, 0, 0], support: null, supportGrip: 'wrap', stock: null, reach: 1.4,
};

/** Seconds a semi-automatic click waits for the cooldown. */
const CLICK_BUFFER = 0.15;
/** Seconds a click waits for a firearm that is still coming up from the carry (the click is what raises it). */
const CLICK_RAISE = 0.6;
/** A tube reload's first shell waits this long (the hand goes to the loading port). */
const PER_ROUND_LEAD = 0.25;
/** Holstering is quicker than drawing. */
const HOLSTER_SHARE = 0.6;

export type LoadoutState = 'idle' | 'holstering' | 'drawing' | 'reloading';

export type LoadoutEvent =
  | { kind: 'shot'; weapon: WeaponDef }
  | { kind: 'melee'; weapon: WeaponDef }
  | { kind: 'dry'; weapon: WeaponDef }
  | { kind: 'reloadStart'; weapon: WeaponDef }
  | { kind: 'reloadRound'; weapon: WeaponDef }
  | { kind: 'reloadEnd'; weapon: WeaponDef }
  | { kind: 'holster'; weapon: WeaponDef }
  | { kind: 'draw'; weapon: WeaponDef };

/** What the hands are asked to do this step. */
export interface TriggerInput {
  /** Trigger held. */
  fire: boolean;
  /** Trigger pressed this step (edge). */
  firePressed: boolean;
  /** Reload pressed this step (edge). */
  reload: boolean;
  /** False while the body cannot shoot (sprinting, climbing, in a menu): the trigger is ignored. */
  ready: boolean;
}

export const NO_TRIGGER: Readonly<TriggerInput> = { fire: false, firePressed: false, reload: false, ready: true };

export interface LoadoutOptions {
  /** NPCs: reserve ammunition never runs out. */
  infiniteReserve?: boolean;
}

export class Loadout {
  /** Carried weapons in wheel order; fists are always available and not listed. */
  readonly owned: WeaponDef[] = [];
  /** Reserve rounds by ammunition id. */
  readonly reserve = new Map<string, number>();
  /** Rounds in each weapon's magazine. */
  readonly mag = new Map<string, number>();

  state: LoadoutState = 'idle';
  /** The weapon in the hands (FISTS when unarmed). */
  current: WeaponDef = FISTS;
  /** Seconds until the trigger can fire again. */
  cooldown = 0;
  /** Seconds left in the current holster/draw/reload phase. */
  timer = 0;
  /** Total seconds of the current phase (for progress bars). */
  phaseLength = 0;
  /** Weapon to draw once the current one is holstered. */
  #next: WeaponDef | null = null;
  #click = 0;
  /** Seconds since the buffered click was made. */
  #clickAge = 0;
  #dryLatched = false;

  constructor(readonly opts: LoadoutOptions = {}) {}

  // --- inventory ---------------------------------------------------------------------------

  /** Add a weapon (once) with a full magazine; extra rounds go to the reserve. */
  give(id: string, rounds = 0): WeaponDef {
    const def = weaponDef(id);
    if (!def) throw new Error(`[loadout] unknown weapon ${id}`);
    if (!this.owned.includes(def)) {
      this.owned.push(def);
      this.owned.sort((a, b) => WEAPON_DEFS.indexOf(a) - WEAPON_DEFS.indexOf(b));
      this.mag.set(def.id, def.magazine);
    }
    if (rounds > 0 && def.listing.ammo) this.addAmmo(def.listing.ammo, rounds);
    return def;
  }

  addAmmo(ammoId: string, rounds: number): void {
    this.reserve.set(ammoId, (this.reserve.get(ammoId) ?? 0) + Math.max(0, Math.floor(rounds)));
  }

  has(id: string): boolean {
    return id === FISTS.id || this.owned.some((d) => d.id === id);
  }

  /** Rounds in the current weapon's magazine. */
  get rounds(): number {
    return this.mag.get(this.current.id) ?? 0;
  }

  /** Reserve rounds for the current weapon. */
  get reserveRounds(): number {
    const ammo = this.current.listing.ammo;
    if (!ammo) return 0;
    return this.opts.infiniteReserve ? Infinity : (this.reserve.get(ammo) ?? 0);
  }

  /** The weapon that will be in the hands once switching finishes. */
  get target(): WeaponDef {
    return this.#next ?? this.current;
  }

  /** True while the weapon is up and usable (not switching or reloading). */
  get ready(): boolean {
    return this.state === 'idle';
  }

  /** 0..1 progress of the current holster/draw/reload phase. */
  get progress(): number {
    return this.phaseLength > 0 ? 1 - this.timer / this.phaseLength : 1;
  }

  // --- requests ---------------------------------------------------------------------------

  /** Switch to a carried weapon (or FISTS). Holsters first, then draws. */
  select(id: string, events?: LoadoutEvent[]): boolean {
    const def = id === FISTS.id ? FISTS : this.owned.find((d) => d.id === id);
    if (!def) return false;
    if (def === this.current && this.state !== 'holstering') {
      this.#next = null;
      return true;
    }
    this.#next = def;
    if (this.state === 'drawing' || this.state === 'reloading' || this.state === 'idle') {
      if (this.state === 'reloading') this.#endReload(events, false);
      this.#begin('holstering', this.current.draw * HOLSTER_SHARE);
      events?.push({ kind: 'holster', weapon: this.current });
    }
    return true;
  }

  /** Next or previous carried weapon, wrapping through fists. */
  cycle(dir: 1 | -1, events?: LoadoutEvent[]): void {
    const list = [FISTS, ...this.owned];
    const at = Math.max(0, list.indexOf(this.target));
    this.select(list[(at + dir + list.length) % list.length]!.id, events);
  }

  /** Put the current weapon straight in the hands (spawns, cutscenes, tests). */
  equipNow(id: string): void {
    const def = id === FISTS.id ? FISTS : this.owned.find((d) => d.id === id);
    if (!def) throw new Error(`[loadout] not carried: ${id}`);
    this.current = def;
    this.#next = null;
    this.state = 'idle';
    this.timer = this.phaseLength = 0;
    this.cooldown = 0;
  }

  /** Start a reload if it would add rounds. */
  startReload(events?: LoadoutEvent[]): boolean {
    const w = this.current;
    if (this.state !== 'idle' || !w.listing.ammo || w.magazine <= 0) return false;
    if (this.rounds >= w.magazine || this.reserveRounds <= 0) return false;
    this.#begin('reloading', w.perRound ? PER_ROUND_LEAD + w.reload : w.reload);
    events?.push({ kind: 'reloadStart', weapon: w });
    return true;
  }

  // --- fixed step -------------------------------------------------------------------------

  /** Advance by dt; events are appended to `events`. */
  step(dt: number, t: TriggerInput, events: LoadoutEvent[]): void {
    // Only a cooldown that runs out during this step keeps its overshoot (so a held trigger
    // fires at exactly the catalogue rate); an expired one stays at zero.
    if (this.cooldown > 0) this.cooldown -= dt;
    if (t.firePressed) {
      this.#click = CLICK_BUFFER;
      this.#clickAge = 0;
    } else if (this.#click > 0) {
      this.#clickAge += dt;
      // A click made with the gun at the carry is the one that brings it up: it waits for the
      // gun to be ready instead of running out on the way (at 14 frames a second the raise took
      // exactly as long as the buffer, so the shot was lost). Otherwise the buffer runs down,
      // by at most half of itself a step, so that a click outlives one slow frame.
      const raising = this.state === 'idle' && !t.ready && this.current.hold !== 'melee' && this.#clickAge < CLICK_RAISE;
      if (!raising) this.#click = Math.max(0, this.#click - Math.min(dt, CLICK_BUFFER / 2));
    }
    if (!t.fire) this.#dryLatched = false;

    // Phases: holster → draw → idle; reloading.
    if (this.state !== 'idle') {
      this.timer -= dt;
      if (this.state === 'reloading') this.#stepReload(t, events);
      else if (this.timer <= 0) this.#advanceSwitch(events);
    }
    if (this.state === 'idle' && t.reload) this.startReload(events);

    if (this.state !== 'idle' || !t.ready) {
      if (this.cooldown < 0) this.cooldown = 0;
      return;
    }
    const w = this.current;
    const wants = w.auto ? t.fire : this.#click > 0;
    if (!wants || this.cooldown > 1e-9) {
      if (this.cooldown < 0) this.cooldown = 0;
      return;
    }
    this.#click = 0;
    if (w.hold === 'melee') {
      this.cooldown += w.listing.fireIntervalMs / 1000;
      events.push({ kind: 'melee', weapon: w });
      return;
    }
    const inMag = this.rounds;
    if (inMag <= 0) {
      if (!this.#dryLatched) {
        events.push({ kind: 'dry', weapon: w });
        this.#dryLatched = true;
        this.cooldown = 0.25;
      }
      if (!this.startReload(events) && this.cooldown < 0) this.cooldown = 0;
      return;
    }
    this.mag.set(w.id, inMag - 1);
    this.cooldown += w.listing.fireIntervalMs / 1000;
    events.push({ kind: 'shot', weapon: w });
  }

  #begin(state: LoadoutState, seconds: number): void {
    this.state = state;
    this.timer = this.phaseLength = Math.max(0, seconds);
  }

  #advanceSwitch(events: LoadoutEvent[]): void {
    if (this.state === 'holstering') {
      const next = this.#next ?? this.current;
      this.#next = null;
      this.current = next;
      this.#begin('drawing', next.draw);
      events.push({ kind: 'draw', weapon: next });
      if (this.timer > 0) return;
    }
    this.state = 'idle';
    this.timer = this.phaseLength = 0;
    if (this.cooldown < 0) this.cooldown = 0;
  }

  #stepReload(t: TriggerInput, events: LoadoutEvent[]): void {
    const w = this.current;
    if (w.perRound) {
      // One shell per `reload` seconds; the trigger stops loading once a shell is in.
      if (t.firePressed && this.rounds > 0) {
        this.#endReload(events, true);
        return;
      }
      while (this.timer <= 0 && this.state === 'reloading') {
        if (!this.#loadRounds(1)) {
          this.#endReload(events, true);
          return;
        }
        events.push({ kind: 'reloadRound', weapon: w });
        if (this.rounds >= w.magazine || this.reserveRounds <= 0) {
          this.#endReload(events, true);
          return;
        }
        this.timer += w.reload;
        this.phaseLength = w.reload;
      }
      return;
    }
    if (this.timer <= 0) {
      this.#loadRounds(w.magazine - this.rounds);
      this.#endReload(events, true);
    }
  }

  /** Move up to n rounds from the reserve into the magazine. Returns false if none moved. */
  #loadRounds(n: number): boolean {
    const w = this.current;
    const ammo = w.listing.ammo;
    if (!ammo || n <= 0) return false;
    const have = this.opts.infiniteReserve ? n : Math.min(n, this.reserve.get(ammo) ?? 0);
    if (have <= 0) return false;
    if (!this.opts.infiniteReserve) this.reserve.set(ammo, (this.reserve.get(ammo) ?? 0) - have);
    this.mag.set(w.id, this.rounds + have);
    return true;
  }

  #endReload(events: LoadoutEvent[] | undefined, finished: boolean): void {
    const w = this.current;
    this.state = 'idle';
    this.timer = this.phaseLength = 0;
    if (finished) events?.push({ kind: 'reloadEnd', weapon: w });
  }

  // --- persistence ------------------------------------------------------------------------

  /** Plain data for saves. */
  toJSON(): { owned: string[]; reserve: Record<string, number>; mag: Record<string, number>; current: string } {
    return {
      owned: this.owned.map((d) => d.id),
      reserve: Object.fromEntries(this.reserve),
      mag: Object.fromEntries(this.mag),
      current: this.current.id,
    };
  }

  static fromJSON(data: { owned: string[]; reserve: Record<string, number>; mag: Record<string, number>; current: string }, opts?: LoadoutOptions): Loadout {
    const l = new Loadout(opts);
    for (const id of data.owned) if (weaponDef(id)) l.give(id);
    for (const [k, v] of Object.entries(data.reserve)) l.reserve.set(k, Math.max(0, Math.floor(v)));
    for (const [k, v] of Object.entries(data.mag)) {
      const def = weaponDef(k);
      if (def && l.owned.includes(def)) l.mag.set(k, Math.max(0, Math.min(def.magazine, Math.floor(v))));
    }
    if (l.has(data.current)) l.equipNow(data.current);
    return l;
  }
}
