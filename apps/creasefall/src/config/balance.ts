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
    /** This far above the ground the time does not run. */
    keepsAbove: 15,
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
    /** The great pads of the marsh stay dry until the ink stands this far above them. */
    padHolds: 1.6,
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
    /** Wind blowing up a slope lifts planes this strongly, up to this far above the ground. */
    ridge: 0.28,
    ridgeHeight: 24,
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
    /** Smoke climbs this fast and this high, and this many metres of the thickest hide a body. */
    smokeRise: 3.2,
    smokeHeight: 9,
    smokeBlocks: 4.5,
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

  /** The thrown plane that starts a match: the same plane, faster, and it does not run out until it lands. */
  flight: {
    speed: 1.75,
    sink: 1.7,
    /** Speed out of the lamp, and the kick upwards. */
    throw: 40,
    throwUp: 7,
    /** You may leave this soon, and are thrown out this late. */
    earliest: 0.5,
    latest: 9,
    /** Falling with the plane shut, it opens by itself this far above the ground. */
    opensAt: 17,
  },

  decoy: {
    charges: 2,
    refill: 1e9,
    interval: 0.6,
    life: 14,
    health: 60,
    /** Runs ahead this long before it stands and looks around. */
    run: 2.6,
    /** Whoever unfolds it shows up on its owner's map for this long. */
    reveals: 5,
  },

  ribbon: {
    charges: 3,
    refill: 11,
    interval: 0.35,
    range: 34,
    speed: 23,
    accel: 90,
    /** Flight time of the ribbon before it takes hold, per metre. */
    reach: 0.0035,
    /** Let go this close to the anchor, with a hop to clear the edge. */
    release: 1.5,
    hop: 6.4,
    longest: 2.6,
  },

  mend: {
    /** Laminate per sleeve and health per tube of paste, how long each takes, and how many fit in a pocket. */
    sleeve: 50,
    sleeveTime: 1.9,
    sleeves: 6,
    paste: 60,
    pasteTime: 3,
    pastes: 3,
    moveScale: 0.58,
  },

  loot: {
    /** Walk this close to pick up what needs no thought; stand this close to swap. */
    grab: 1.35,
    swap: 1.9,
    envelope: 2.1,
    weapons: 3,
    gadgets: 2,
    /** Sheets in one bundle, of card, foil and vellum. */
    bundle: [60, 40, 40],
    startSheets: [50, 0, 0],
    /** What a defeated fighter still held is scattered in a circle this wide. */
    spill: 1.7,
  },

  /** The look back at how it ended. */
  replay: {
    /** Seconds kept on tape, seconds shown before the end, and seconds shown after it. */
    keep: 7, back: 5, after: 0.7,
    /** Around the last blow time runs this fast, from this long before it to this long after. */
    slow: 0.3, slowFrom: 0.42, slowTo: 0.2,
    /** Seconds of one's own body unfolding before it starts, and before a button press counts. */
    wait: 1.15, deaf: 0.45,
  },
  match: {
    bots: 99,
    /** The field that plays behind the title screen. */
    extras: 24,
    /** News of others is shown from this close, and of everybody once this few are left. */
    newsReach: 170,
    newsLeft: 12,
    /** Counts worth a word on the way. */
    marks: [50, 25, 10, 5],
    /** Seconds the last one standing has to enjoy it before the result comes up. */
    victory: 3.2,
    defeat: 1.6,
    /** Share of the folding cost inside Corrugate, where card lies about. */
    corrugateCost: 0.5,
    /** Pleated roofs throw you this fast when you jump off or drop onto them. */
    pleatSpring: 12.5,
    /** The oldest pieces far from everyone crumble beyond this many. */
    maxPieces: 900,
  },

  /**
   * The closing ink. It rises, and it leans in: the further from the last hill, the higher it stands,
   * so the match can end on any hill and not only on the tallest.
   */
  flood: {
    /** Seconds the next line is known before the ink moves, how long it then rises, and what it costs per second. */
    phases: [
      { hold: 128, rise: 50, dry: 0.66, lean: 0.12, damage: 4 },
      { hold: 82, rise: 42, dry: 0.42, lean: 0.32, damage: 5 },
      { hold: 70, rise: 38, dry: 0.23, lean: 0.58, damage: 7 },
      { hold: 64, rise: 34, dry: 0.1, lean: 0.84, damage: 9 },
      { hold: 50, rise: 30, dry: 0.02, lean: 1, damage: 12 },
      { hold: 46, rise: 20, dry: 0.0045, lean: 1, damage: 15 },
    ],
    /** After the last phase the hill itself goes under, this many metres a second, faster with time. */
    sinkWait: 16,
    sinkSpeed: 0.2,
    sinkGain: 0.012,
    /** Within this distance of the last hill the ink does not lean, and beyond this it leans no further. */
    core: 26,
    reach: 640,
    /** Damage before the first phase, out in the sea and the channels. */
    calm: 4,
    leanMin: 0.06,
    leanMax: 0.26,
    /** Share of the last hill already under when all other land is gone. */
    clears: 0.52,
    /** Deeper than this you float instead of walking on the bottom. */
    float: 1.12,
    rise: 2.6,
  },

  /** How opponents see, hear, aim and think. Difficulty only ever changes these, never health or damage. */
  bots: {
    /** Ticks between two rounds of looking and deciding. */
    think: 6,
    sight: 150,
    /** Half of the field of view, and the narrower part where things are noticed at once. */
    viewDeg: 62,
    focusDeg: 20,
    /** How far a noise carries. Crouched steps count a fifth of a run. */
    hears: { shot: 150, explosion: 170, step: 24, fold: 34, tear: 26, glide: 30, open: 20, gust: 24 },
    /** Seconds a contact is remembered after it was last seen or heard. */
    remembers: 9,
    /** Aim error in degrees at 30 m on a still target, before distance, speed and stress. */
    distanceGain: 0.55,
    speedGain: 0.15,
    stressGain: 0.75,
    /** The error shrinks to this share while a target is tracked for `settle` seconds. */
    settled: 0.5,
    settle: 2.2,
    /** Seconds after landing during which looking for a weapon and armour matters more than anybody far off. */
    unpack: 45,
    /** Will to start a fight with somebody close, before distance, strength and temperament. */
    appetite: 0.34,
    /** Will to fight somebody who points a weapon at them from closer than this, times judgement. */
    aimed: 0.6,
    aimedFrom: 34,
    /** Seconds of running away in plain view, still being hit, after which it turns round and fights. */
    cornered: 0.8,
    /** What is left of that will once far fewer are left than usual, and how many usually are when the last hill sinks. */
    wary: 0.08,
    last: 4,
    /** Further than this from every player, minds look up half as often and walking on open ground skips the physics engine. */
    far: 150,
    near: 135,
    /**
     * Nerve runs from 1 to 0. Every point of damage takes some of it, burning and several attackers take it by the second,
     * and it comes back with time. Below `breaks` a bot may lose its head for a moment.
     */
    nerve: { heals: 0.1, hit: 0.009, burning: 0.3, crowd: 0.16, breaks: 0.22, chance: 0.5, lasts: [1.1, 2.6], rest: 14 },
    /** Chance per look, six a second, to burn somebody out from behind card with the wax cannon. */
    smokesOut: 0.15,
    /** Share of the aim error that is left when looking through a scope. */
    scope: 0.45,
    /** Beyond this many metres they stand still to shoot through it, and first let it settle this many seconds. */
    scopeFrom: 18,
    scopeWait: 1.1,
    /** Holding a scoped weapon makes somebody far off this much more tempting. */
    scopeReach: 1.6,
    /** Heat from flames close by that makes a bot leave, before it burns itself. */
    heat: 0.5,
    /** Seconds spent looking round from a high place. */
    watch: [4, 9],
    /** Long ways, short ways and searches for cover that may be worked out in one tick, all bots together. */
    plans: {
      route: 1, local: 3, cover: 2,
      /** Squares of a long way looked at in one tick, and ticks after which a search nobody asks about any more is dropped. */
      squares: 900, waits: 8,
    },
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
  decoy: { name: 'Decoy', ...BALANCE.decoy },
  ribbon: { name: 'Ribbon', ...BALANCE.ribbon },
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

// -------------------------------------------------------------------- loot

export type PlaceId = 'harbor' | 'index' | 'orchard' | 'marsh' | 'lanterns' | 'quarry' | 'corrugate' | 'roost' | 'wilds';
type Weights<K extends string> = Partial<Record<K, number>>;

export interface PlaceSpec {
  name: string;
  /** One line for the map: what this place is good for and what is special about it. */
  note: string;
  /** Multiplies the usual chances. Anything left out counts as 1. */
  weapons: Weights<WeaponId>;
  things: Weights<'sleeve' | 'paste' | 'sheets' | 'refill' | 'fan' | 'blotter' | 'decoy' | 'ribbon'>;
  /** Which stock its bundles hold: card, foil, vellum. */
  stocks: readonly [number, number, number];
  /** Shifts the odds towards better papers. */
  fine: number;
}

/** Every landmark has its own style of loot, so where you land is already a plan. */
export const PLACES: Readonly<Record<PlaceId, PlaceSpec>> = {
  harbor: { name: 'Pleat Harbor', note: 'Pleated roofs throw you into the air.', weapons: { stapler: 2.2, compass: 0.4 }, things: { ribbon: 2, fan: 1.6 }, stocks: [3, 1, 1], fine: 0 },
  index: { name: 'The Index', note: 'A canyon of cabinets. The drawers are the way up.', weapons: { compass: 2.6, wax: 0.4 }, things: { refill: 1.8, decoy: 1.6 }, stocks: [2, 2, 1], fine: 0.25 },
  orchard: { name: 'Origami Orchard', note: 'Dry grass and blossom. All of it burns.', weapons: { wax: 3, band: 1.2 }, things: { paste: 2.6, fan: 1.8 }, stocks: [3, 0, 2], fine: 0 },
  marsh: { name: 'Blotter Marsh', note: 'The big pads drink the ink and stay dry longest.', weapons: { punch: 1.8, stapler: 1.4 }, things: { blotter: 4, sleeve: 1.7 }, stocks: [2, 1, 2], fine: 0 },
  lanterns: { name: 'Lantern Row', note: 'Warm air over the great lanterns lifts a plane.', weapons: { stapler: 1.5, punch: 1.4 }, things: { decoy: 2.4, ribbon: 1.8 }, stocks: [1, 0, 4], fine: 0.1 },
  quarry: { name: 'Staple Quarry', note: 'Foil that cannot burn, in a pit that floods early.', weapons: { punch: 2.2, band: 1.2 }, things: { sheets: 1.8, blotter: 1.4 }, stocks: [1, 5, 0], fine: 0.1 },
  corrugate: { name: 'Corrugate', note: 'Folding costs half as much inside the factory town.', weapons: { band: 1.5, wax: 1.5 }, things: { sheets: 3 }, stocks: [6, 1, 0], fine: 0 },
  roost: { name: 'Crane Roost', note: 'The peak. Little here, but all of it good.', weapons: { compass: 1.8, band: 1.3 }, things: { ribbon: 1.6, sleeve: 1.4 }, stocks: [2, 1, 1], fine: 0.9 },
  wilds: { name: 'The Wilds', note: '', weapons: {}, things: {}, stocks: [3, 1, 1], fine: -0.1 },
};

export const LOOT = {
  /** What lies in the open: a weapon and its refill this often, sometimes with something extra, otherwise two other things. */
  weaponShare: 0.52,
  extra: 0.4,
  weapons: { band: 30, stapler: 27, punch: 22, compass: 10, wax: 9 } as Readonly<Record<WeaponId, number>>,
  /** Chances of Newsprint, Kraft, Linen, Washi and Gilt, on the floor and in envelopes. */
  floor: [46, 30, 16, 6, 2],
  envelope: [8, 26, 36, 21, 9],
  things: { refill: 16, sheets: 24, sleeve: 34, paste: 15, fan: 5, blotter: 4, decoy: 3, ribbon: 5 },
  /** Rounds in one refill, and what comes with a weapon. */
  refill: { band: 40, stapler: 56, punch: 10, compass: 6, wax: 4 } as Readonly<Record<WeaponId, number>>,
  /** The most rounds of each kind a fighter carries. */
  most: { band: 210, stapler: 280, punch: 45, compass: 28, wax: 18 } as Readonly<Record<WeaponId, number>>,
} as const;

// -------------------------------------------------------------------- opponents

export type Difficulty = 'gentle' | 'even' | 'sharp';
export interface SkillSpec {
  name: string;
  note: string;
  /** Seconds from seeing somebody to acting on it, best and worst. */
  reaction: readonly [number, number];
  errorDeg: readonly [number, number];
  /** Fastest turn of the view, radians per second. */
  turn: number;
  /** How often the better decision wins: cover, flanks, the right weapon, leaving in time. */
  judgement: number;
}

/** Reaction stays within 250-600 ms at every level. */
export const SKILLS: Readonly<Record<Difficulty, SkillSpec>> = {
  gentle: { name: 'Gentle', note: 'They miss a lot and think twice.', reaction: [0.46, 0.6], errorDeg: [4.8, 7.2], turn: 5, judgement: 0.4 },
  even: { name: 'Even', note: 'A fair fight for most players.', reaction: [0.34, 0.54], errorDeg: [2.6, 4.1], turn: 6.5, judgement: 0.66 },
  sharp: { name: 'Sharp', note: 'Quick, steady and hard to fool.', reaction: [0.25, 0.4], errorDeg: [1.3, 2.2], turn: 8.5, judgement: 0.88 },
};

export type Temper = 'hunter' | 'builder' | 'scavenger' | 'survivor';
export interface TemperSpec {
  /** Share of the field, and how often it lands at one of the eight landmarks, where the most is and the most go. */
  share: number;
  crowds: number;
  /** Will to start a fight, and health plus laminate below which it breaks one off. */
  bold: number;
  quits: number;
  /** Chance to fold cover when hit, and to flank instead of trading shots. */
  folds: number;
  flanks: number;
  /** How far it goes out of its way for loot, and how early it leaves for dry land. */
  greed: number;
  early: number;
  /** How well it keeps its nerve, and how often it climbs somewhere high to look round first. */
  steady: number;
  scouts: number;
  /** Chance to fold a way up towards somebody who stands higher. */
  ramps: number;
}
export const TEMPERS: Readonly<Record<Temper, TemperSpec>> = {
  hunter: { share: 0.27, crowds: 0.75, bold: 1, quits: 45, folds: 0.35, flanks: 0.6, greed: 0.7, early: 0.6, steady: 1.2, scouts: 0.3, ramps: 0.5 },
  builder: { share: 0.24, crowds: 0.55, bold: 0.62, quits: 60, folds: 0.95, flanks: 0.2, greed: 1, early: 1, steady: 1, scouts: 0.2, ramps: 0.9 },
  scavenger: { share: 0.27, crowds: 0.6, bold: 0.42, quits: 80, folds: 0.45, flanks: 0.3, greed: 1.7, early: 0.9, steady: 0.85, scouts: 0.1, ramps: 0.15 },
  survivor: { share: 0.22, crowds: 0.25, bold: 0.18, quits: 110, folds: 0.6, flanks: 0.1, greed: 0.9, early: 1.6, steady: 0.75, scouts: 0.45, ramps: 0.1 },
};
