/**
 * Every number that affects how CREASEFALL plays lives here.
 * Units: metres, seconds, degrees where a name ends in Deg, otherwise radians.
 */

export type WeaponId = 'band' | 'stapler' | 'punch' | 'compass' | 'wax';
export type Rarity = 0 | 1 | 2 | 3 | 4;

export interface FalloffCurve {
  /** Full damage up to this distance. */
  start: number;
  /** Damage multiplier reaches `min` here and stays there. */
  end: number;
  min: number;
}

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  role: string;
  damage: number;
  pellets: number;
  shotsPerSecond: number;
  magazine: number;
  /** Reload for a whole magazine, or per round when `reloadPerRound`. */
  reload: number;
  reloadPerRound: boolean;
  reserve: number;
  equip: number;
  headshot: number;
  /** Fastest-kill range used by the time-to-defeat tests. */
  idealRange: number;
  falloff: FalloffCurve;
  hipSpreadDeg: number;
  adsSpreadDeg: number;
  /** Radius of the fixed pellet pattern. */
  patternDeg: number;
  bloomPerShotDeg: number;
  bloomMaxDeg: number;
  bloomRecoverDegPerSec: number;
  /** View kick per shot, [yaw, pitch] degrees. The last `loop` entries repeat. */
  recoil: ReadonlyArray<readonly [number, number]>;
  recoilLoop: number;
  recoilJitterDeg: number;
  recoilRecoverDelay: number;
  recoilRecoverPerSec: number;
  adsTime: number;
  adsFov: number;
  adsMoveScale: number;
  scoped: boolean;
  /** null means the shot lands on the tick it is fired. */
  projectile: null | {
    speed: number;
    gravity: number;
    radius: number;
    life: number;
  };
  splash: null | {
    radius: number;
    /** Share of the damage still dealt at the edge of the radius. */
    edge: number;
    selfScale: number;
    knockback: number;
    ignites: boolean;
  };
  /** Push on the shooter, metres per second. */
  selfPush: number;
  /** Damage multiplier against folded pieces. */
  structure: number;
}

/** Paper stocks a piece can be folded from. */
export type Stock = 0 | 1 | 2;

export interface StockSpec {
  name: string;
  /** Strength the moment it is placed, and once it has finished folding. */
  start: number;
  max: number;
  /** Seconds from the first strength to the last. */
  fold: number;
  burns: boolean;
  /** How readily it catches: card is 1. */
  catches: number;
  /** Seconds from the first flame to ash, and in ink until it is soaked through. */
  burn: number;
  soak: number;
  seeThrough: boolean;
}

export interface RaritySpec {
  name: string;
  damage: number;
  recoil: number;
  spread: number;
  reload: number;
  equip: number;
  recover: number;
}

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const BALANCE = {
  body: {
    radius: 0.34,
    standHeight: 1.8,
    crouchHeight: 1.22,
    slideHeight: 0.98,
    standEye: 1.62,
    crouchEye: 1.08,
    slideEye: 0.78,
    headRadius: 0.19,
    chestRadius: 0.31,
    maxHealth: 100,
    maxLaminate: 100,
  },

  move: {
    walk: 4.9,
    sprint: 7.1,
    crouch: 2.7,
    backpedalScale: 0.86,
    groundAccel: 78,
    groundDecel: 62,
    airAccel: 20,
    airMaxGain: 5.2,
    gravity: 23.5,
    fallGravityScale: 1.14,
    jumpSpeed: 7.7,
    terminal: 42,
    coyote: 0.1,
    jumpBuffer: 0.12,
    /** Second jump in a row inside this window is lower, so hopping is not free. */
    hopPenaltyWindow: 0.28,
    hopPenalty: 0.86,
    maxSlopeDeg: 48,
    stepHeight: 0.42,
    snap: 0.35,
  },

  slide: {
    minEntrySpeed: 5.6,
    boost: 1.32,
    maxEntrySpeed: 10.4,
    friction: 5.4,
    slopeAccel: 15,
    steer: 2.4,
    minTime: 0.22,
    exitSpeed: 3.1,
    boostCooldown: 0.9,
    maxSpeed: 14.5,
  },

  mantle: {
    minHeight: 0.55,
    maxHeight: 2.35,
    reach: 0.62,
    baseTime: 0.17,
    timePerMetre: 0.12,
    exitSpeed: 5.2,
  },

  glide: {
    /** Seconds of plane time per airborne stretch in normal play. */
    charge: 2.6,
    minClearance: 1.7,
    /** How long a tap in the air keeps asking for the plane when it came too low to open. Holding asks for longer. */
    wishTime: 0.35,
    foldTime: 0.16,
    minSpeed: 7,
    cruise: 13.5,
    diveSpeed: 21,
    accel: 9,
    sink: 2.5,
    diveSink: 11,
    flareSink: 1.1,
    /** Upward give when the plane first opens. */
    openLift: 1.4,
    turnRate: 3.4,
    windShare: 0.55,
  },

  fall: {
    safeSpeed: 19,
    lethalSpeed: 35,
  },

  camera: {
    fov: 62,
    sprintFovAdd: 5,
    glideFovAdd: 9,
    hipDistance: 3.05,
    adsDistance: 1.9,
    glideDistance: 6.6,
    hipSide: 0.62,
    adsSide: 0.74,
    hipUp: 0.2,
    adsUp: 0.14,
    glideUp: 1.75,
    probeRadius: 0.17,
    pitchLimitDeg: 82,
  },

  aim: {
    movingSpreadDeg: 1.1,
    airSpreadDeg: 2.6,
    crouchSpreadScale: 0.72,
    crouchRecoilScale: 0.84,
    adsRecoilScale: 0.8,
    fireBuffer: 0.12,
    /** Beyond this angle from the view, the muzzle ignores the crosshair point. */
    maxConvergeDeg: 32,
    maxRange: 320,
  },

  ink: {
    damagePerSecond: 9,
    /** Laminate cuts ink damage to this share while any is left. */
    laminateScale: 0.5,
    wadeScale: 0.62,
    tickInterval: 0.5,
  },

  wind: {
    minSpeed: 1.6,
    maxSpeed: 5.2,
    /** Slow wander while it holds a heading. */
    turnPerSecondDeg: 1.3,
    gustPeriod: 11,
    /** The wind holds for this long, warns, then swings round by this much. */
    holdMin: 45,
    holdMax: 75,
    warn: 6,
    shiftSeconds: 5,
    shiftMinDeg: 55,
    shiftMaxDeg: 150,
  },

  /** One set of numbers for everything that can burn: grass, folded pieces and fighters. */
  fire: {
    /** Width of a square of ground that burns as one. */
    cell: 2,
    /** Seconds between two rounds of spreading. */
    interval: 0.1,
    /** Heat per second that a flame gives its neighbours. Something catches at 1 and cools by itself. */
    grassToGrass: 0.24,
    grassToPiece: 0.62,
    pieceToPiece: 0.4,
    pieceToGrass: 0.6,
    cooling: 0.04,
    /** Heat grows by e to the power of this times the wind towards the neighbour in m/s, and shrinks against it. */
    windPower: 0.27,
    /** The same for each metre a neighbour lies higher. Flames climb. */
    climbPower: 0.32,
    grassBurn: 8,
    /** Wetter than this, nothing catches and flames go out. */
    dampLimit: 0.25,
    /** Seconds a fighter stays alight after the last touch of a flame, and what that costs. */
    alight: 1.8,
    damagePerSecond: 9,
    tickInterval: 0.5,
    /** Sliding this long smothers the flames. */
    smother: 0.3,
    /** How close to a burning sheet a body catches, and how high grass flames reach. */
    touch: 0.42,
    flameHeight: 1.1,
    /** Hot air under a plane: how high it reaches and how fast it lifts at most. */
    updraft: 6.5,
    updraftHeight: 20,
  },

  wet: {
    /** Share of its strength that a soaked piece loses. */
    weakens: 0.5,
    /** Ink climbs this far into whatever stands on a soaked piece. */
    wicks: 0.45,
    /** Seconds from soaked to dry once out of the ink. */
    dry: 24,
    grassDry: 12,
    /** Seconds after leaving the ink during which a fighter cannot catch fire. */
    fighter: 6,
  },

  fan: {
    charges: 3,
    /** Seconds to refill one charge. */
    refill: 2.4,
    interval: 0.42,
    range: 10,
    halfAngleDeg: 30,
    /** Push on others and on yourself, metres per second. */
    push: 12,
    pushUp: 4,
    selfPush: 7.6,
    /** Flames this close are blown out; heat lands on what lies further along. */
    snuff: 5,
    heat: 1.15,
    /** Speed added to a wax shot in flight. */
    deflect: 34,
  },

  blotter: {
    charges: 2,
    refill: 9,
    interval: 0.5,
    radius: 5,
    /** Seconds the sheet keeps drinking, and keeps ink off whoever stands on it. */
    life: 9,
    height: 5.5,
  },

  fold: {
    /** Width of a grid square and height of a storey. */
    cell: 4,
    level: 3.2,
    thickness: 0.16,
    /** Sheets one piece costs, and the most a fighter can carry of each stock. */
    cost: 10,
    carry: 500,
    /** Pause between pieces while the key is held. */
    interval: 0.1,
    /** Time to raise the weapon again. */
    exit: 0.1,
    refoldReach: 5.2,
    /** Holding time to refold somebody else's piece. Your own is instant. */
    refoldOthers: 0.8,
    /** Placing a piece may lift or push a body this far out of its way. */
    maxLift: 1.75,
    maxPush: 0.8,
    /** Pieces without support let go one after another, this long per step away from the cut. */
    collapseDelay: 0.14,
    collapseStep: 0.075,
  },

  yard: {
    /** The oldest pieces crumble beyond this many, so the yard never clogs up. */
    maxPieces: 420,
    towerRefold: 5,
    dummyRefold: 2.4,
    playerRefold: 3.2,
    drillSeconds: 45,
    drillTargetLife: 2.1,
    drillHit: 10,
    drillBull: 25,
    drillStreakBonus: 2,
    sparrerReaction: 0.42,
    sparrerErrorDeg: 2.3,
    sparrerBurst: 4,
    sparrerPause: 0.9,
    sparrerRange: 34,
    /** Burnt grass is back after this long, so the field is always ready. Ruins of the dock and the shed too. */
    regrow: 22,
    propRefold: 14,
    /** The practice tide: seconds of warning, of rising, of high water and of falling, and how high it comes. */
    tideWarn: 2.5,
    tideRise: 7,
    tideHold: 14,
    tideFall: 7,
    tideLevel: 1.45,
  },
} as const;

export const GADGETS = {
  fan: { name: 'Fan', ...BALANCE.fan },
  blotter: { name: 'Blotter', ...BALANCE.blotter },
} as const;

export const STOCKS: readonly [StockSpec, StockSpec, StockSpec] = [
  { name: 'Card', start: 90, max: 150, fold: 1.6, burns: true, catches: 1, burn: 8, soak: 3, seeThrough: false },
  { name: 'Foil', start: 60, max: 380, fold: 7, burns: false, catches: 0, burn: 1e9, soak: 9, seeThrough: false },
  { name: 'Vellum', start: 50, max: 90, fold: 1, burns: true, catches: 1.7, burn: 3.6, soak: 1.8, seeThrough: true },
];

export const WEAPON_ORDER: readonly WeaponId[] = ['band', 'stapler', 'punch', 'compass', 'wax'];

export const WEAPONS: Readonly<Record<WeaponId, WeaponSpec>> = {
  band: {
    id: 'band',
    name: 'Band Repeater',
    role: 'Rifle',
    damage: 24,
    pellets: 1,
    shotsPerSecond: 6,
    magazine: 30,
    reload: 2.05,
    reloadPerRound: false,
    reserve: 150,
    equip: 0.34,
    headshot: 1.5,
    idealRange: 30,
    falloff: { start: 46, end: 120, min: 0.68 },
    hipSpreadDeg: 1.25,
    adsSpreadDeg: 0.1,
    patternDeg: 0,
    bloomPerShotDeg: 0.24,
    bloomMaxDeg: 1.7,
    bloomRecoverDegPerSec: 5.5,
    recoil: [
      [0.05, 0.62], [-0.08, 0.66], [0.1, 0.7], [0.2, 0.62], [0.26, 0.5],
      [0.18, 0.42], [-0.1, 0.4], [-0.28, 0.38], [-0.3, 0.36], [-0.12, 0.38],
      [0.14, 0.38], [0.28, 0.36], [0.24, 0.34], [0.02, 0.36],
    ],
    recoilLoop: 9,
    recoilJitterDeg: 0.07,
    recoilRecoverDelay: 0.14,
    recoilRecoverPerSec: 9,
    adsTime: 0.16,
    adsFov: 40,
    adsMoveScale: 0.72,
    scoped: false,
    projectile: null,
    splash: null,
    selfPush: 0,
    structure: 1,
  },
  stapler: {
    id: 'stapler',
    name: 'Stapler',
    role: 'SMG',
    damage: 13,
    pellets: 1,
    shotsPerSecond: 14,
    magazine: 35,
    reload: 1.65,
    reloadPerRound: false,
    reserve: 210,
    equip: 0.24,
    headshot: 1.5,
    idealRange: 9,
    falloff: { start: 15, end: 42, min: 0.46 },
    hipSpreadDeg: 1.7,
    adsSpreadDeg: 0.75,
    patternDeg: 0,
    bloomPerShotDeg: 0.13,
    bloomMaxDeg: 1.6,
    bloomRecoverDegPerSec: 8,
    recoil: [
      [0.1, 0.34], [-0.16, 0.34], [0.2, 0.32], [-0.22, 0.3], [0.26, 0.28],
      [-0.26, 0.25], [0.3, 0.22], [-0.24, 0.22], [0.2, 0.2], [-0.3, 0.2],
    ],
    recoilLoop: 6,
    recoilJitterDeg: 0.12,
    recoilRecoverDelay: 0.09,
    recoilRecoverPerSec: 12,
    adsTime: 0.12,
    adsFov: 48,
    adsMoveScale: 0.86,
    scoped: false,
    projectile: null,
    splash: null,
    selfPush: 0,
    structure: 0.8,
  },
  punch: {
    id: 'punch',
    name: 'Hole Punch',
    role: 'Shotgun',
    damage: 9,
    pellets: 10,
    shotsPerSecond: 1,
    magazine: 5,
    reload: 0.52,
    reloadPerRound: true,
    reserve: 30,
    equip: 0.38,
    headshot: 1.5,
    idealRange: 3.5,
    falloff: { start: 7, end: 24, min: 0.22 },
    hipSpreadDeg: 0.5,
    adsSpreadDeg: 0.25,
    patternDeg: 3.1,
    bloomPerShotDeg: 0,
    bloomMaxDeg: 0,
    bloomRecoverDegPerSec: 10,
    recoil: [[0.5, 4.6], [-0.6, 4.6]],
    recoilLoop: 2,
    recoilJitterDeg: 0.4,
    recoilRecoverDelay: 0.12,
    recoilRecoverPerSec: 11,
    adsTime: 0.17,
    adsFov: 50,
    adsMoveScale: 0.8,
    scoped: false,
    projectile: null,
    splash: null,
    selfPush: 1.1,
    structure: 0.7,
  },
  compass: {
    id: 'compass',
    name: 'Compass',
    role: 'Sniper',
    damage: 110,
    pellets: 1,
    shotsPerSecond: 0.6,
    magazine: 4,
    reload: 2.7,
    reloadPerRound: false,
    reserve: 20,
    equip: 0.52,
    headshot: 1.5,
    idealRange: 80,
    falloff: { start: 400, end: 401, min: 1 },
    hipSpreadDeg: 3.4,
    adsSpreadDeg: 0,
    patternDeg: 0,
    bloomPerShotDeg: 2,
    bloomMaxDeg: 2,
    bloomRecoverDegPerSec: 3.2,
    recoil: [[0.7, 5.4], [-0.8, 5.4]],
    recoilLoop: 2,
    recoilJitterDeg: 0.3,
    recoilRecoverDelay: 0.2,
    recoilRecoverPerSec: 7,
    adsTime: 0.24,
    adsFov: 13,
    adsMoveScale: 0.45,
    scoped: true,
    projectile: { speed: 300, gravity: 6.5, radius: 0.02, life: 2 },
    splash: null,
    selfPush: 0.6,
    structure: 1,
  },
  wax: {
    id: 'wax',
    name: 'Wax Cannon',
    role: 'Launcher',
    damage: 75,
    pellets: 1,
    shotsPerSecond: 0.75,
    magazine: 3,
    reload: 2.5,
    reloadPerRound: false,
    reserve: 12,
    equip: 0.5,
    headshot: 1,
    idealRange: 18,
    falloff: { start: 400, end: 401, min: 1 },
    hipSpreadDeg: 0.9,
    adsSpreadDeg: 0.2,
    patternDeg: 0,
    bloomPerShotDeg: 0.8,
    bloomMaxDeg: 1.6,
    bloomRecoverDegPerSec: 3,
    recoil: [[-0.4, 3.4], [0.5, 3.4]],
    recoilLoop: 2,
    recoilJitterDeg: 0.3,
    recoilRecoverDelay: 0.16,
    recoilRecoverPerSec: 8,
    adsTime: 0.2,
    adsFov: 48,
    adsMoveScale: 0.7,
    scoped: false,
    projectile: { speed: 36, gravity: 13, radius: 0.13, life: 6 },
    splash: { radius: 4.1, edge: 0.22, selfScale: 0.5, knockback: 9.5, ignites: true },
    selfPush: 1.6,
    structure: 1.6,
  },
};

export const RARITIES: readonly RaritySpec[] = [
  { name: 'Newsprint', damage: 1.0, recoil: 1.0, spread: 1.0, reload: 1.0, equip: 1.0, recover: 1.0 },
  { name: 'Kraft', damage: 1.02, recoil: 0.92, spread: 0.94, reload: 0.94, equip: 0.94, recover: 1.08 },
  { name: 'Linen', damage: 1.04, recoil: 0.85, spread: 0.88, reload: 0.88, equip: 0.88, recover: 1.16 },
  { name: 'Washi', damage: 1.06, recoil: 0.78, spread: 0.82, reload: 0.82, equip: 0.81, recover: 1.24 },
  { name: 'Gilt', damage: 1.08, recoil: 0.7, spread: 0.76, reload: 0.76, equip: 0.74, recover: 1.32 },
];

/** Pellet offsets for the Hole Punch, as fractions of `patternDeg`. Two rings and a centre. */
export const PELLET_PATTERN: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.45, 0], [-0.225, 0.39], [-0.225, -0.39],
  [0.5, 0.87], [-0.5, 0.87], [-1, 0], [-0.5, -0.87], [0.5, -0.87], [1, 0],
];

export function falloffAt(spec: WeaponSpec, distance: number): number {
  const { start, end, min } = spec.falloff;
  if (distance <= start) return 1;
  if (distance >= end) return min;
  return 1 + (min - 1) * ((distance - start) / (end - start));
}
