// The field above Slubwater, one night after harvest: what stands where, and who is standing round it.

import { CRIES } from './cries.ts';
import { BRAM, HERALD, NAN, RECRUITS } from './folk.ts';
import { Rng } from './rng.ts';
import type { CryId, Hero, Person, Prop, Solid, World } from './types.ts';
import { pushOut } from './solids.ts';
import { DEG, bend, clamp, forward, rightOf, smooth, v3, yawTo } from './vec.ts';

/** Bearing and height of the moon. Low enough to sit behind the shoulders of someone on a hay wain. */
export const MOON = { az: Math.PI - 15 * DEG, el: 9.5 * DEG, size: 2 * DEG };
export const FIELD = 17.5;

export const PLACE = {
  fire: { x: 0, z: 0 },
  wain: { x: 6.5, z: -9.2 },
  thorn: { x: -10.5, z: -4.4 },
  lantern: { x: 9.7, z: 3.7 },
  gable: { x: 14, z: 5.3 },
  scythes: { x: -8, z: 8.4 },
  scarecrow: { x: 3.4, z: 13 },
  brazier: { x: -4.6, z: -12.6 },
  gate: { x: -10.6, z: -14.2 },
} as const;

/** Out at the gate, and down to the town by the water. */
export const ROAD: readonly { readonly x: number; readonly z: number }[] = bend(
  [
    { x: -10.6, z: -14.2 },
    { x: -14.4, z: -20.8 },
    { x: -16.4, z: -28.4 },
    { x: -22, z: -35.6 },
    { x: -31, z: -41.2 },
    { x: -40.5, z: -48.4 },
    { x: -50, z: -56.8 },
    { x: -56.6, z: -63.8 },
    // Over the bridge.
    { x: -60, z: -69 },
    { x: -63.4, z: -74.2 },
    { x: -65.6, z: -81.5 },
    { x: -72.5, z: -86.6 },
    { x: -80.5, z: -90.4 },
    { x: -85, z: -98.5 },
  ],
  6,
);

export const HAY_TOP = 1.95;
/** What is left to stand on once the hay has burned. */
export const WAIN_BED = 1.12;
export const START = { x: 3.7, z: 1.9 };
/** Straight out from the fire, through her. */
export const AWAY = yawTo(PLACE.fire, START);

/** The lie of the land. Gentle inside the walls; outside, it falls to the river and climbs to the hills. */
export function ground(x: number, z: number): number {
  const d = Math.hypot(x, z);
  const roll =
    0.16 * Math.sin(x * 0.23 + 1.1) * Math.cos(z * 0.2 - 0.4) + 0.07 * Math.sin(x * 0.51 - z * 0.37) - 0.03;
  // Trodden flat where the fire is.
  const inner = roll * smooth((d - 1.5) / 5);
  if (d < FIELD) return inner;
  const out = d - FIELD;
  // North and west, the valley; every other way, rising ground.
  const down = clamp(0.5 - (z * 0.8 + x * 0.35) / d, 0, 1);
  const fall = -9 * smooth(out / 46) * smooth(down * 1.6 - 0.35);
  const rise = 6.5 * smooth(out / 40) * smooth(1.15 - down * 2.1);
  const lump = 0.9 * Math.sin(x * 0.085 + 2) * Math.sin(z * 0.075 + 0.6) * smooth(out / 14);
  return inner + fall + rise + lump;
}

const facing = (from: { x: number; z: number }): number => yawTo(from, PLACE.fire);

/**
 * All that is left of the two long walls of the house, either side of the end that still stands. `side` is 1 at
 * the end with the door. Each comes this far out towards the fire, and is this high in the corner.
 */
export const STUBS = [
  { side: -1, out: 2.0, high: 2.75 },
  { side: 1, out: 1.45, high: 3.2 },
] as const;
/** How far they are from the middle of it, half how thick they are, and where they begin. */
export const STUB = { off: 3.42, deep: 0.26, from: 0.3 };
/** How high one of them still is, so far out. It has come down in steps, and most of it at once. */
export const stubTop = (w: (typeof STUBS)[number], out: number): number => 0.36 + (w.high - 0.36) * (1 - clamp((out - STUB.from) / (w.out - STUB.from), 0, 1)) ** 1.7;

function props(rng: Rng): Prop[] {
  const wall = PLACE.gable;
  const out = forward(facing(wall));
  const base = (id: string, cry: CryId): Pick<Prop, 'id' | 'cry' | 'part' | 'on' | 'back' | 'draw'> => ({
    id,
    cry,
    part: CRIES[cry].part,
    on: true,
    back: 0,
    // No two nights offer quite the same choices.
    draw: rng.range(0, 0.9) + (id === 'moon' ? 0.9 : id === 'lantern' ? 0.35 : id === 'brazier' ? -0.9 : 0),
  });
  const at = (p: { x: number; z: number }): { x: number; y: number; z: number } => ({ x: p.x, y: ground(p.x, p.z), z: p.z });
  return [
    { ...base('bonfire', 'fire'), shape: 'standing', topples: false, solid: 'bonfire', ...at(PLACE.fire), half: 0.95, y0: 0.2, y1: 2.9, gap: [2, 5] },
    { ...base('moon', 'wings'), shape: 'sky', topples: false, solid: null, az: MOON.az, el: MOON.el, size: MOON.size },
    { ...base('thorn', 'horns'), shape: 'standing', topples: false, solid: 'thorn', ...at(PLACE.thorn), half: 1.3, y0: 2.25, y1: 4.7, gap: [2.2, 4.6] },
    {
      ...base('lantern', 'giant'),
      shape: 'shade',
      topples: true,
      solid: 'lantern',
      ...at(PLACE.lantern),
      // The lit face, not the middle of the masonry.
      wall: { x: wall.x + out.x * 0.31, z: wall.z + out.z * 0.31, yaw: facing(wall), half: 3.3, top: 4.7 },
    },
    { ...base('scythes', 'arms'), shape: 'standing', topples: false, solid: 'scythes', ...at(PLACE.scythes), half: 1.35, y0: 0.5, y1: 2.2, gap: [1, 3.2] },
    { ...base('crows', 'crows'), shape: 'standing', topples: false, solid: 'scarecrow', ...at(PLACE.scarecrow), half: 1.3, y0: 0.2, y1: 2.6, gap: [1.7, 5] },
    { ...base('brazier', 'fire'), shape: 'standing', topples: true, solid: 'brazier', ...at(PLACE.brazier), half: 0.5, y0: 0.5, y1: 2, gap: [1.2, 3] },
  ];
}

/** What has been left about round the edge. Nobody will ever be mistaken for any of it, but nobody can walk through it either. */
export const EDGES: readonly { what: 'supper' | 'barrel' | 'bale' | 'stook'; x: number; z: number; yaw: number; size: number; up: number }[] = [
  { what: 'supper', x: -14.2, z: 9.9, yaw: 2.2, size: 1, up: 0 },
  { what: 'barrel', x: -15.8, z: 6.9, yaw: 0.3, size: 1, up: 0 },
  { what: 'barrel', x: -16.5, z: 6.0, yaw: 1.4, size: 0.86, up: 0 },
  { what: 'barrel', x: 16.7, z: 1.2, yaw: 0.8, size: 1, up: 0 },
  { what: 'bale', x: 9.7, z: -14.0, yaw: 0.5, size: 1, up: 0 },
  { what: 'bale', x: 10.7, z: -13.4, yaw: 1.2, size: 0.94, up: 0 },
  { what: 'bale', x: 10.2, z: -13.7, yaw: 0.9, size: 0.96, up: 0.84 },
  { what: 'stook', x: -3.6, z: 17.0, yaw: 0.4, size: 1, up: 0 },
  { what: 'stook', x: -5.9, z: 16.3, yaw: 1.9, size: 1.06, up: 0 },
  { what: 'stook', x: 9.6, z: 14.2, yaw: 2.6, size: 0.97, up: 0 },
];
/** How far each kind of thing reaches, across and through, or all round; and how high. */
const BULK = { supper: [1.1, 0.4, 0, 0.8], barrel: [0, 0, 0.4, 0.95], bale: [0.6, 0.45, 0, 0.85], stook: [0, 0, 0.55, 1.25] } as const;

export function solidsOfField(): Solid[] {
  const make = (id: string, p: { x: number; z: number }, s: Partial<Solid>): Solid => ({
    id,
    x: p.x,
    z: p.z,
    yaw: 0,
    hx: 0,
    hz: 0,
    r: 0,
    y0: -2,
    y1: ground(p.x, p.z) + 1,
    stand: false,
    blocks: false,
    breaks: false,
    low: false,
    ...s,
  });
  const g = (p: { x: number; z: number }, h: number): number => ground(p.x, p.z) + h;
  const wainYaw = MOON.az;
  const f = forward(wainYaw);
  // What sticks out of the wall of the house: a hearth, and the ends of the floor above.
  const wallYaw = facing(PLACE.gable);
  const off = (across: number, out: number): { x: number; z: number } => {
    const [r, n] = [rightOf(wallYaw), forward(wallYaw)];
    return { x: PLACE.gable.x + r.x * across + n.x * out, z: PLACE.gable.z + r.z * across + n.z * out };
  };
  // A bale by the tail of the wain, so there is a way up as well as a way to jump up.
  const bale = { x: PLACE.wain.x - f.x * 1.75 - f.z * 1.35, z: PLACE.wain.z - f.z * 1.75 + f.x * 1.35 };
  return [
    make('bonfire', PLACE.fire, { r: 1.2, y1: g(PLACE.fire, 2.4), blocks: true }),
    make('wain', PLACE.wain, { yaw: wainYaw, hx: 2.25, hz: 1.15, y1: g(PLACE.wain, HAY_TOP), stand: true, blocks: true }),
    make('bale', bale, { yaw: wainYaw, hx: 0.6, hz: 0.45, y1: g(bale, 0.85), stand: true }),
    make('thorn', PLACE.thorn, { r: 0.45, y1: g(PLACE.thorn, 3), blocks: true }),
    make('boughs', PLACE.thorn, { r: 1.7, y0: g(PLACE.thorn, 1.9), y1: g(PLACE.thorn, 5), low: true }),
    // The lit face of it is what a giant is seen on, so nothing about the wall itself may come in front of that.
    make('gable', PLACE.gable, { yaw: wallYaw, hx: 3.5, hz: 0.3, y1: g(PLACE.gable, 4.7), blocks: true }),
    make('hearth', off(2.1, 0.5), { yaw: wallYaw, hx: 0.95, hz: 0.28, y1: g(PLACE.gable, 1.55), blocks: true }),
    make('joists', off(2.0, 0.55), { yaw: wallYaw, hx: 1.0, hz: 0.4, y0: g(PLACE.gable, 2.42), y1: g(PLACE.gable, 2.8), blocks: true }),
    ...STUBS.flatMap((w, i) => {
      const corner = STUB.from + 0.5;
      return [
        make(`corner${i}`, off(-w.side * STUB.off, STUB.from + 0.25), { yaw: wallYaw, hx: STUB.deep, hz: 0.25, y1: g(PLACE.gable, stubTop(w, STUB.from + 0.3)), blocks: true }),
        make(`stub${i}`, off(-w.side * STUB.off, (corner + w.out) / 2), { yaw: wallYaw, hx: STUB.deep, hz: (w.out - corner) / 2, y1: g(PLACE.gable, stubTop(w, corner + 0.3)) }),
      ];
    }),
    make('lantern', PLACE.lantern, { r: 0.24, y1: g(PLACE.lantern, 0.6) }),
    make('scythes', PLACE.scythes, { yaw: facing(PLACE.scythes), hx: 1.5, hz: 0.22, y1: g(PLACE.scythes, 1.15), breaks: true }),
    make('scarecrow', PLACE.scarecrow, { r: 0.26, y1: g(PLACE.scarecrow, 2.3) }),
    make('stook1', { x: 1.2, z: 14.1 }, { r: 0.55, y1: g({ x: 1.2, z: 14.1 }, 1.25) }),
    make('stook2', { x: 5.6, z: 14 }, { r: 0.55, y1: g({ x: 5.6, z: 14 }, 1.25) }),
    make('brazier', PLACE.brazier, { r: 0.42, y1: g(PLACE.brazier, 1.05) }),
    ...EDGES.map((e, i) => {
      const [hx, hz, r, high] = BULK[e.what];
      return make(`edge${i}`, e, { yaw: e.yaw, hx: hx * e.size, hz: hz * e.size, r: r * e.size, y0: e.up > 0 ? g(e, e.up) : -2, y1: g(e, e.up + high * e.size), stand: e.what === 'bale' });
    }),
  ];
}

export function makeHero(id: number, x: number, z: number, yaw: number): Hero {
  return {
    id,
    pos: v3(x, ground(x, z), z),
    vel: v3(),
    yaw,
    view: yaw,
    grounded: true,
    state: 'move',
    st: 0,
    combo: 0,
    struck: [],
    stitches: 5,
    safe: 0,
    freeze: 0,
    falls: 0,
    ring: null,
    ringWait: 0,
    cry: null,
    tongue: null,
    knots: [],
    shy: 0,
    onKnot: null,
    want: { jump: 0, dodge: 0, strike: 0, ring: 0 },
    held: { jump: false, dodge: false, strike: false, ring: false, glimpse: false },
    coyote: 0,
    dodgeWait: 0,
    castWait: 0,
    aim: yaw,
    climb: null,
    edge: 0,
    moving: 0,
  };
}

export function makePerson(id: number, kind: Person['kind'], x: number, z: number): Person {
  const f = kind === 'herald' ? HERALD : (RECRUITS[id] as (typeof RECRUITS)[number]);
  return {
    id,
    name: f.name,
    kind,
    weapon: f.weapon,
    armed: true,
    lost: null,
    behind: null,
    pos: v3(x, ground(x, z), z),
    vel: v3(),
    yaw: yawTo({ x, z }, START),
    state: 'watch',
    st: 0,
    hold: 0,
    attack: 'thrust',
    aim: 0,
    landed: false,
    nerve: f.bold,
    bold: f.bold,
    belief: null,
    spent: [],
    seat: null,
    settle: 0,
    freeze: 0,
    target: 0,
    errand: null,
    stuck: 0,
    stride: 0.4 * id,
    round: null,
    hush: 0,
    knocks: 0,
    owes: null,
  };
}

/** Twelve recruits have one stranger backed up against a bonfire. */
export function bonfire(seed: number, heroes = 1): World {
  const rng = new Rng(seed);
  const people: Person[] = [];
  // Two ragged ranks in a half circle, with the fire at the open end of it, so the first knot is a step away.
  // Nobody is straight in front of her: that is where whoever is watching stands.
  const order = rng.shuffle(RECRUITS.map((_, i) => i));
  // The biggest of them and the crossest of them are always in the middle, one to each side of that.
  const middle = rng.shuffle([BRAM, NAN]);
  middle.forEach((id, i) => {
    const was = order.indexOf(id);
    const there = order[2 + i] as number;
    order[2 + i] = id;
    order[was] = there;
  });
  const solids = solidsOfField();
  order.forEach((id, i) => {
    if (i === 2 || i === 3) {
      const m = i === 2 ? 1 : -1;
      const spot = (on: number, side: number): { x: number; z: number } => ({
        x: START.x + Math.sin(AWAY) * on - Math.cos(AWAY) * side * m,
        z: START.z + Math.cos(AWAY) * on + Math.sin(AWAY) * side * m,
      });
      const from = spot(4.75 + rng.range(-0.1, 0.1), 1.66);
      people[id] = { ...makePerson(id, 'recruit', from.x, from.z), seat: spot(4.1, 1.42 + rng.range(-0.1, 0.1)), settle: rng.range(1.5, 4) };
      return;
    }
    const front = i < 6;
    const a = AWAY + ((i % 6) / 5 - 0.5) * (front ? 172 : 130) * DEG + rng.range(-0.05, 0.05);
    const r = (front ? 7.6 : 9.9) + rng.range(-0.5, 0.5);
    const x = START.x * 0.45 + Math.sin(a) * r;
    const z = START.z * 0.45 + Math.cos(a) * r;
    const p = makePerson(id, 'recruit', x, z);
    // And this is where they mean to be in three steps' time.
    const near = front ? 4.5 + rng.range(-0.25, 0.25) : 6.4 + rng.range(-0.4, 0.4);
    const to = v3(START.x + Math.sin(a) * near, 0, START.z + Math.cos(a) * near);
    to.y = ground(to.x, to.z);
    pushOut({ solids }, to, 0.8);
    p.seat = { x: to.x, z: to.z };
    p.settle = rng.range(1.5, 4);
    people[id] = p;
  });
  const crew: Hero[] = [];
  for (let i = 0; i < heroes; i++) crew.push(makeHero(i, START.x, START.z + i * 1.6, AWAY));
  return {
    seed,
    rng,
    clock: 0,
    t: 0,
    pace: 1,
    waiting: false,
    phase: 'cornered',
    phaseT: 0,
    ending: null,
    heroes: crew,
    people,
    props: props(rng),
    solids,
    blows: [],
    burning: [],
    ground,
    radius: FIELD,
    gate: { ...PLACE.gate },
    road: ROAD,
    wind: { x: 0.8, z: -0.6, t: 0, next: 5, strength: 0 },
    cries: 0,
    heraldDue: Infinity,
    dull: 0,
    still: 0,
    nextBlow: 6.2,
    nextKnots: 0,
    nextTalk: 0.6,
    nextWord: 0,
    record: [],
    mourners: [],
    used: new Set(),
    ids: 0,
    events: [],
  };
}
