import { BALANCE, GADGETS, WEAPONS, WEAPON_ORDER } from '../config/balance.ts';
import type { Rarity, Stock, WeaponId } from '../config/balance.ts';
import { vec } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Mind } from './bots/mind.ts';
import type { DamageCause, GadgetId, InputCommand, Surface } from './types.ts';
import { emptyCommand } from './types.ts';

export type Motion = 'ground' | 'air' | 'slide' | 'mantle' | 'glide' | 'reel' | 'down';

export interface WeaponState {
  id: WeaponId;
  rarity: Rarity;
  mag: number;
}

export type Refills = Record<WeaponId, number>;
const noRefills = (): Refills => ({ band: 0, stapler: 0, punch: 0, compass: 0, wax: 0 });

/** Something carried besides weapons and sheets. `charge` counts uses left and refills with time. */
export interface GadgetState { id: GadgetId; charge: number }

export type Brain =
  | { kind: 'player' }
  | { kind: 'bot'; mind: Mind }
  /** A folded copy. It belongs to somebody, and lasts a while. */
  | { kind: 'decoy'; owner: number; left: number; yaw: number }
  | { kind: 'still' }
  | { kind: 'strafe'; minX: number; maxX: number; dir: number; jumps: boolean; t: number }
  | { kind: 'sparrer'; seen: number; burst: number; pause: number; side: number; sideT: number; errYaw: number; errPitch: number; active: boolean };

/** What the defeated player is told: who, with what, from where. */
export interface DefeatReport {
  by: number;
  cause: DamageCause;
  distance: number;
  /** World yaw from the defeated fighter towards the source. */
  bearing: number;
  headshot: boolean;
  /** Health and laminate the source had left at that moment. */
  left: { health: number; laminate: number };
}

export class Fighter {
  readonly id: number;
  name: string;
  brain: Brain;
  command: InputCommand = emptyCommand();
  prevButtons = 0;

  /** Feet. */
  readonly pos: Vec3 = vec();
  readonly prevPos: Vec3 = vec();
  readonly vel: Vec3 = vec();
  yaw = 0;
  pitch = 0;
  prevYaw = 0;
  prevPitch = 0;

  motion: Motion = 'ground';
  grounded = true;
  crouched = false;
  sprinting = false;
  surface: Surface = 'paper';
  readonly groundNormal: Vec3 = vec(0, 1, 0);
  airTime = 0;
  sinceJump = 9;
  sinceLand = 9;
  jumpBuffer = 0;
  jumpedFromGround = false;
  peakFall = 0;
  /** Seconds spent hanging between things too steep to stand on. */
  wedged = 0;
  /** Where it was when that began. */
  readonly hung: Vec3 = { x: 0, y: 0, z: 0 };
  slideTime = 0;
  sinceSlide = 9;
  glideLeft: number = BALANCE.glide.charge;
  glideTime = 0;
  /** Seconds for which a mid-air jump press still asks for the plane. */
  glideWish = 0;
  mantle = { t: 0, duration: 1, from: vec(), to: vec(), exit: 0 };
  sinceMantle = 9;
  stepDistance = 0;
  leftFoot = false;
  inInk = false;
  inkClock = 0;

  /** Smoothed heights, shared by the camera and the hitboxes. */
  eye: number = BALANCE.body.standEye;
  prevEye: number = BALANCE.body.standEye;
  height: number = BALANCE.body.standHeight;
  /** Hides the pop of stepping onto a ledge; decays to zero. */
  stepOffset = 0;

  shoulder = 1;
  shoulderT = 1;
  prevShoulderT = 1;
  ads = 0;
  prevAds = 0;

  health: number = BALANCE.body.maxHealth;
  laminate: number = BALANCE.body.maxLaminate;
  alive = true;
  downTime = 0;
  report: DefeatReport | null = null;
  sinceHurt = 99;

  slots: Array<WeaponState | null> = [null, null, null, null, null];
  active = 0;
  cooldown = 0;
  /** Trigger state last tick, so cooldown debt only carries over inside one burst. */
  firing = false;
  equipLeft = 0;
  reloadLeft = 0;
  fireBuffer = 0;
  bloom = 0;
  burst = 0;
  sinceShot = 99;
  kickYaw = 0;
  kickPitch = 0;
  debtYaw = 0;
  debtPitch = 0;
  /** Rounds in the pockets, by weapon, whether or not that weapon is carried. */
  refills: Refills = noRefills();
  infiniteReserve = false;

  /** Not in the world yet: waiting in the lamp, or a decoy that is still a folded sheet. */
  away = false;
  /** Too far from every player for anybody to tell whether it is worked out in full. */
  far = false;
  /** Thrown from the lighthouse and not down yet: the plane is faster and does not run out. */
  flight = false;
  /** Laminate sleeves and tubes of paste, and what is being used right now. */
  sleeves = 0;
  pastes = 0;
  mending: 'sleeve' | 'paste' | null = null;
  mendLeft = 0;
  /** Where a ribbon holds, since when, and how long until it gets there. */
  ribbon: { x: number; y: number; z: number; t: number; reach: number } | null = null;
  /** What the end of the match is told with. */
  tally = { defeats: 0, dealt: 0, shots: 0, hits: 0, folded: 0, opened: 0, outAt: 0, place: 0 };

  /** Piece whose sheet is in hand, or -1 with a weapon up. */
  folding = -1;
  stock: Stock = 0;
  /** Sheets carried of each stock. */
  sheets: [number, number, number] = [0, 0, 0];
  infiniteSheets = false;
  foldWait = 0;
  sinceFold = 99;
  /** Set while the trigger is still down from something else, until it is let go. */
  triggerSpent = false;
  /** Somebody else's piece being refolded, and for how long. */
  refoldPiece = -1;
  refoldTime = 0;

  /** Seconds left burning, whose fire it was, and seconds during which ink on the body keeps flames off. */
  alight = 0;
  fireBy = -1;
  fireClock = 0;
  soaked = 0;
  /** Who pushed this body last, so that what it fell into has a name to it. */
  shovedBy = -1;
  sinceShoved = 99;

  gadgets: GadgetState[] = [];
  gadget = 0;
  gadgetWait = 0;
  sinceGadget = 99;

  readonly home = { x: 0, y: 0, z: 0, yaw: 0 };

  constructor(id: number, name: string, brain: Brain) {
    this.id = id;
    this.name = name;
    this.brain = brain;
  }

  /** Whether anything in the world can see, touch or hurt this body. */
  get here(): boolean { return this.alive && !this.away; }
  get weapon(): WeaponState | null { return this.slots[this.active] ?? null; }
  get tool(): GadgetState | null { return this.gadgets[this.gadget] ?? null; }

  place(x: number, y: number, z: number, yaw: number): void {
    this.pos.x = this.prevPos.x = x;
    this.pos.y = this.prevPos.y = y;
    this.pos.z = this.prevPos.z = z;
    this.vel.x = this.vel.y = this.vel.z = 0;
    this.yaw = this.prevYaw = yaw;
    this.pitch = this.prevPitch = 0;
    this.grounded = false;
    this.motion = 'air';
    this.airTime = 1;
    Object.assign(this.home, { x, y, z, yaw });
  }

  giveAll(rarity: Rarity): void {
    this.slots = WEAPON_ORDER.map((id) => ({
      id, rarity, mag: WEAPONS[id].magazine,
    }));
    for (const id of WEAPON_ORDER) this.refills[id] = WEAPONS[id].reserve;
  }

  restore(): void {
    this.health = BALANCE.body.maxHealth;
    this.laminate = BALANCE.body.maxLaminate;
    this.alive = true;
    this.downTime = 0;
    this.motion = 'ground';
    this.grounded = true;
    this.crouched = false;
    this.sprinting = false;
    this.airTime = 0;
    this.peakFall = 0;
    this.ads = this.prevAds = 0;
    this.eye = this.prevEye = BALANCE.body.standEye;
    this.height = BALANCE.body.standHeight;
    this.stepOffset = 0;
    this.glideLeft = BALANCE.glide.charge;
    this.glideWish = 0;
    this.kickYaw = this.kickPitch = this.debtYaw = this.debtPitch = 0;
    this.bloom = this.burst = 0;
    this.reloadLeft = 0;
    this.folding = -1;
    this.refoldPiece = -1;
    this.sinceHurt = 99;
    this.inInk = false;
    this.alight = this.soaked = this.fireClock = 0;
    this.sinceShoved = this.sinceGadget = 99;
    this.mending = this.ribbon = null;
    for (const g of this.gadgets) g.charge = GADGETS[g.id].charges;
    for (const s of this.slots) if (s) s.mag = WEAPONS[s.id].magazine;
  }
}
