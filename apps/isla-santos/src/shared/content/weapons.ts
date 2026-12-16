/**
 * Weapon content: how each catalogue weapon is held, handled and drawn.
 *
 * The numbers the online server validates (damage, headshot multiplier, fire interval,
 * pellets, range) live in the catalogue (src/shared/services/catalogWeapons.ts) and are read
 * from there, never repeated here. This table adds what only the client needs: the model and
 * its anchors, magazine and reload, spread and recoil, zoom and sound.
 *
 * Weapon frame (models and anchors): the right hand's grip point is the origin, the barrel
 * points to -z, up is +y, x is the weapon's right. Anchors are measured from the shipped models
 * (tools/assets/process-weapon.mjs prints them; tools/assets/measure-grip.mjs prints `grip`).
 *
 * Every weapon name is invented for Isla Santos.
 */
import { MAX_ARMOR, MAX_HEALTH, WEAPONS, type AmmoId, type WeaponId, type WeaponListing } from '../services/catalogWeapons';

export type V3 = readonly [number, number, number];

/** How the body holds the weapon. */
export type HoldStyle = 'pistol' | 'rifle' | 'melee';

/** The part of a weapon the right hand closes around, measured from the model (m, rad). */
export interface GripShape {
  /** How far the grip leans forward going up: 0 square to the barrel, about 1 for the wrist of a traditional stock. */
  angle: number;
  /** From the grip point to the grip's front face, square to the grip. */
  front: number;
  /** Half the grip's width, side to side. */
  half: number;
}

/** Shot sounds (a subset of the client's SoundId). */
export type WeaponSound = 'gunshot_pistol' | 'gunshot_smg' | 'gunshot_rifle' | 'gunshot_shotgun' | 'punch';

export interface WeaponDef {
  id: WeaponId;
  /** Catalogue entry: the server-validated stats. */
  listing: WeaponListing;
  /** Model under public/, or null (melee, drawn without a model). */
  model: string | null;
  hold: HoldStyle;
  /** Overall length (m); the model is scaled to it. */
  length: number;
  /** Rounds per magazine (or tube). */
  magazine: number;
  /** Seconds for a reload; with `perRound`, seconds per round loaded. */
  reload: number;
  /** Loads one round at a time (tube-fed shotgun) and can be interrupted by firing. */
  perRound?: boolean;
  /** Fires while the trigger is held. */
  auto: boolean;
  /** Seconds to bring the weapon up from the holster. */
  draw: number;
  /** Spread half-angle (rad) from the hip, aimed, and added at full running speed. */
  spreadHip: number;
  spreadAim: number;
  spreadMove: number;
  /** Bloom added per shot, its cap, and how fast it recovers (rad, rad, rad/s). */
  bloom: number;
  bloomMax: number;
  bloomRecover: number;
  /** Half-angle of the pellet pattern around the shot direction (shotguns, rad). */
  pelletSpread?: number;
  /** Camera recoil per shot: pitch up, and the largest random yaw (rad). */
  recoilPitch: number;
  recoilYaw: number;
  /** Visual kick of the weapon in the hands, 0..1. */
  kick: number;
  /** Field of view taken away while aiming (degrees). */
  aimZoom: number;
  /** Aiming looks through a telescopic sight. */
  scope?: boolean;
  sound: WeaponSound;
  /** Draw a tracer every n shots (1 = every shot). */
  tracerEvery: number;
  /** The grip at the origin, for placing the right hand's palm and knuckles. */
  grip: GripShape;
  /**
   * Weapon-frame anchors (m): muzzle, left hand, and the butt of a shouldered stock. A wrapped
   * left hand needs no anchor: it closes over the right hand on the grip.
   */
  muzzle: V3;
  support: V3 | null;
  /** How the left hand holds: wrapped over the right (pistols), a vertical foregrip, or under the handguard. */
  supportGrip: 'wrap' | 'vertical' | 'under';
  stock: V3 | null;
  /** Ammunition-free melee reach (m). */
  reach?: number;
}

type Handling = Omit<WeaponDef, 'id' | 'listing'>;

const HANDLING: Record<string, Handling> = {
  'weapon:sap': {
    model: null, hold: 'melee', length: 0.25, magazine: 0, reload: 0, auto: false, draw: 0.2,
    spreadHip: 0, spreadAim: 0, spreadMove: 0, bloom: 0, bloomMax: 0, bloomRecover: 0,
    recoilPitch: 0, recoilYaw: 0, kick: 0, aimZoom: 0, sound: 'punch', tracerEvery: 0,
    grip: { angle: 0.3, front: 0.015, half: 0.015 }, muzzle: [0, 0, -0.2], support: null, supportGrip: 'wrap', stock: null, reach: 1.6,
  },
  'weapon:viper_9mm': {
    model: 'models/weapons/viper_9mm.glb', hold: 'pistol', length: 0.19, magazine: 16, reload: 1.4, auto: false, draw: 0.3,
    spreadHip: 0.035, spreadAim: 0.006, spreadMove: 0.012, bloom: 0.012, bloomMax: 0.05, bloomRecover: 0.25,
    recoilPitch: 0.02, recoilYaw: 0.008, kick: 0.5, aimZoom: 12, sound: 'gunshot_pistol', tracerEvery: 3,
    grip: { angle: 0.31, front: 0.03, half: 0.017 }, muzzle: [0, 0.068, -0.151], support: null, supportGrip: 'wrap', stock: null,
  },
  'weapon:warden_45': {
    model: 'models/weapons/warden_45.glb', hold: 'pistol', length: 0.216, magazine: 8, reload: 1.6, auto: false, draw: 0.32,
    spreadHip: 0.04, spreadAim: 0.005, spreadMove: 0.014, bloom: 0.02, bloomMax: 0.06, bloomRecover: 0.25,
    recoilPitch: 0.034, recoilYaw: 0.01, kick: 0.7, aimZoom: 12, sound: 'gunshot_pistol', tracerEvery: 3,
    grip: { angle: 0.31, front: 0.028, half: 0.015 }, muzzle: [0, 0.059, -0.176], support: null, supportGrip: 'wrap', stock: null,
  },
  'weapon:hornet_smg': {
    model: 'models/weapons/hornet_smg.glb', hold: 'rifle', length: 0.55, magazine: 30, reload: 2.0, auto: true, draw: 0.45,
    spreadHip: 0.045, spreadAim: 0.012, spreadMove: 0.015, bloom: 0.006, bloomMax: 0.06, bloomRecover: 0.35,
    recoilPitch: 0.012, recoilYaw: 0.01, kick: 0.35, aimZoom: 15, sound: 'gunshot_smg', tracerEvery: 3,
    grip: { angle: 0.41, front: 0.034, half: 0.018 }, muzzle: [0, 0.088, -0.3], support: [0, 0.02, -0.22], supportGrip: 'vertical', stock: [0, 0.025, 0.24],
  },
  'weapon:breaker_12': {
    model: 'models/weapons/breaker_12.glb', hold: 'rifle', length: 1.0, magazine: 6, reload: 0.45, perRound: true, auto: false, draw: 0.6,
    spreadHip: 0.03, spreadAim: 0.015, spreadMove: 0.015, bloom: 0.02, bloomMax: 0.04, bloomRecover: 0.2, pelletSpread: 0.055,
    recoilPitch: 0.06, recoilYaw: 0.015, kick: 1, aimZoom: 10, sound: 'gunshot_shotgun', tracerEvery: 1,
    grip: { angle: 0.99, front: 0.005, half: 0.02 }, muzzle: [0, 0.066, -0.71], support: [0, 0.02, -0.39], supportGrip: 'under', stock: [0, -0.02, 0.285],
  },
  'weapon:tern_ar': {
    model: 'models/weapons/tern_ar.glb', hold: 'rifle', length: 0.89, magazine: 30, reload: 2.2, auto: true, draw: 0.55,
    spreadHip: 0.04, spreadAim: 0.004, spreadMove: 0.02, bloom: 0.004, bloomMax: 0.04, bloomRecover: 0.3,
    recoilPitch: 0.01, recoilYaw: 0.006, kick: 0.4, aimZoom: 20, sound: 'gunshot_rifle', tracerEvery: 3,
    grip: { angle: 0.45, front: 0.015, half: 0.022 }, muzzle: [0, 0.118, -0.59], support: [0, 0.1, -0.345], supportGrip: 'under', stock: [0, 0.065, 0.295],
  },
  'weapon:longreach_308': {
    model: 'models/weapons/longreach_308.glb', hold: 'rifle', length: 1.15, magazine: 5, reload: 2.8, auto: false, draw: 0.7,
    spreadHip: 0.08, spreadAim: 0.0005, spreadMove: 0.05, bloom: 0.03, bloomMax: 0.08, bloomRecover: 0.15,
    recoilPitch: 0.08, recoilYaw: 0.01, kick: 1, aimZoom: 52, scope: true, sound: 'gunshot_rifle', tracerEvery: 1,
    grip: { angle: 0.6, front: 0.02, half: 0.034 }, muzzle: [0, 0.101, -0.825], support: [0, 0.04, -0.35], supportGrip: 'under', stock: [0, 0.035, 0.31],
  },
};

export const WEAPON_DEFS: readonly WeaponDef[] = WEAPONS.map((listing) => {
  const h = HANDLING[listing.id];
  if (!h) throw new Error(`[weapons] no handling for ${listing.id}`);
  return { id: listing.id, listing, ...h };
});

const BY_ID = new Map<string, WeaponDef>(WEAPON_DEFS.map((d) => [d.id, d]));

export function weaponDef(id: string): WeaponDef | undefined {
  return BY_ID.get(id);
}

/** Firearms (not melee), in catalogue order. */
export function firearms(): WeaponDef[] {
  return WEAPON_DEFS.filter((d) => d.hold !== 'melee');
}

/** Ammunition a weapon uses, or null for melee. */
export function ammoOf(id: string): AmmoId | null {
  return BY_ID.get(id)?.listing.ammo ?? null;
}

// --- damage rules ------------------------------------------------------------------------
// The same rules the online server applies (src/server/game/combat.ts hitDamage and the
// session's armor-first absorption), so a single-player fight and an online one hurt alike.

/** Damage of one hit: headshots multiply; a shotgun's pellets fall off to one at full range. */
export function hitDamage(w: WeaponListing, headshot: boolean, distance: number): number {
  let dmg = w.damage;
  if (w.pellets > 1) dmg *= Math.max(1, w.pellets * (1 - distance / w.range));
  if (headshot) dmg *= w.headshotMultiplier;
  return Math.round(dmg * 10) / 10;
}

export interface Vitals {
  health: number;
  armor: number;
}

/** Apply damage to vitals in place, armor first. Returns true if it killed. */
export function applyDamage(v: Vitals, amount: number): boolean {
  if (v.health <= 0 || amount <= 0) return false;
  const absorbed = Math.min(v.armor, amount);
  v.armor = Math.max(0, Math.min(MAX_ARMOR, v.armor - absorbed));
  v.health = Math.max(0, Math.min(MAX_HEALTH, v.health - (amount - absorbed)));
  return v.health <= 0;
}
