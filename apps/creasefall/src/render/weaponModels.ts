import { Matrix4 } from 'three/webgpu';
import type { WeaponId } from '../config/balance.ts';
import { PAPER, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { ALL, PaperMesh } from './paperMesh.ts';
import type { P3, Trait } from './paperMesh.ts';

/** Moving pieces shared by all weapons. */
export const Gun = { body: 0, action: 1, mag: 2, cord: 3 } as const;
export const GUN_PARTS = 4;

/**
 * Weapon space: barrel along -Z, up +Y, right +X, origin above the grip. Slot 1 takes the colour of
 * the paper stock (rarity) and slot 2 its trim, so quality reads from the weapon itself.
 */
export interface GunModel {
  shape(): PaperMesh;
  /** Where the hands hold on. */
  right: P3;
  left: P3;
  muzzle: P3;
  /** Rest position of the action and the point the magazine swings to when reloading. */
  action: P3;
  mag: P3;
  /** Kick of the model per shot: back (m), up (rad), roll (rad). */
  kick: readonly [number, number, number];
  /** Held higher and further out for bulky weapons. */
  hip: P3;
  ads: P3;
}

const grey = (k: number): Rgb => [k, k, k];
const steel: Trait = { gloss: 0.85 };

type Side = ReadonlyArray<readonly [number, number]>;

/** Extrudes a side view (z, y; counter-clockwise seen from the right) with pressed-in side facets. */
function slab(m: PaperMesh, side: Side, width: number, colour: Rgb, t: Trait = {}, ridge = 0.012, taper = 1): void {
  let cz = 0, cy = 0;
  for (const [z, y] of side) { cz += z / side.length; cy += y / side.length; }
  let area = 0;
  side.forEach(([z, y], i) => { const [z2, y2] = side[(i + 1) % side.length]!; area += z * y2 - z2 * y; });
  // Seen from +X, -Z is on the right, so counter-clockwise there means negative area in (z, y).
  const pts = area > 0 ? [...side].reverse() : side;
  const w = width / 2;
  const at = (i: number, s: number): P3 => { const [z, y] = pts[(i + pts.length) % pts.length]!; return [s * w * (i % 2 ? taper : 1), y, z]; };
  for (let i = 0; i < pts.length; i++) {
    m.tri(at(i, 1), at(i + 1, 1), [w + ridge, cy, cz], shade(colour, 0.97 + (i % 3) * 0.03), ALL, t);
    m.tri(at(i + 1, -1), at(i, -1), [-w - ridge, cy, cz], shade(colour, 0.95 + (i % 3) * 0.03), ALL, t);
    m.quad(at(i, 1), at(i, -1), at(i + 1, -1), at(i + 1, 1), shade(colour, i % 2 ? 1 : 0.94), t);
  }
}

/** A rolled tube along the barrel. Rings run from the back (large z) to the front. */
function rolled(m: PaperMesh, rings: Array<{ z: number; r: number }>, x: number, y: number, sides: number, colour: Rgb, t: Trait = {}, twist = false, caps = true): void {
  m.push(new Matrix4().makeRotationX(-Math.PI / 2).setPosition(x, y, 0));
  m.tube(rings.map((q) => ({ y: -q.z, rx: q.r })), sides, (r, i) => shade(colour, i % 2 ? 1.03 : 0.94 + (r % 2) * 0.03), t, twist, caps, Math.PI / sides);
  m.pop();
}

/** The dark inside of a barrel. */
function bore(m: PaperMesh, x: number, y: number, z: number, r: number, sides = 10): void {
  const p = (i: number): P3 => [x + Math.cos((i / sides) * Math.PI * 2) * r, y + Math.sin((i / sides) * Math.PI * 2) * r, z];
  for (let i = 0; i < sides; i++) m.tri([x, y, z + 0.03], p(i + 1), p(i), PAPER.ink, 0);
}

/** A disc on a sideways axle: spools, hinges, knobs. */
function wheel(m: PaperMesh, x: number, y: number, z: number, r: number, width: number, sides: number, colour: Rgb, t: Trait = {}): void {
  m.push(new Matrix4().makeRotationZ(-Math.PI / 2).setPosition(x, y, z));
  m.tube([{ y: -width / 2, rx: r }, { y: width / 2, rx: r }], sides, (_, i) => shade(colour, i % 2 ? 1.04 : 0.93), t, false);
  m.pop();
}

const use = (m: PaperMesh, part: number, slot: number): void => { m.currentPart = part; m.currentSlot = slot; };

function grip(m: PaperMesh, z = 0.01, y = -0.03, drop = 0.115): void {
  use(m, Gun.body, 0);
  slab(m, [[z + 0.035, y], [z + 0.075, y - drop], [z + 0.012, y - drop - 0.012], [z - 0.03, y]], 0.036, PAPER.slate, {}, 0.008);
}

/** A long ruler with a forked front, a wound spool of bands, and one band stretched along the top. */
function band(): PaperMesh {
  const m = new PaperMesh();
  grip(m);
  use(m, Gun.body, 1);
  slab(m, [[0.36, 0.035], [0.37, -0.115], [0.29, -0.105], [0.14, -0.025], [-0.2, -0.03], [-0.34, -0.012], [-0.34, 0.04], [0.02, 0.055], [0.16, 0.05]], 0.056, grey(1));
  use(m, Gun.body, 2);
  slab(m, [[0.375, 0.05], [0.385, -0.13], [0.355, -0.13], [0.345, 0.05]], 0.064, grey(1), {}, 0.002);
  // The ruler barrel, printed with ticks.
  use(m, Gun.body, 0);
  m.box(0, 0.013, -0.55, 0.05, 0.03, 0.46, PAPER.butter);
  for (let i = 0; i < 11; i++) {
    const z = -0.35 - i * 0.04, long = i % 5 === 0 ? 0.05 : 0.026;
    m.quad([0.0255, 0.002, z], [0.0255, 0.002, z - 0.005], [0.0255, 0.002 + long * 0.5, z - 0.005], [0.0255, 0.002 + long * 0.5, z], PAPER.ink);
    m.quad([-0.0255, 0.002, z - 0.005], [-0.0255, 0.002, z], [-0.0255, 0.002 + long * 0.5, z], [-0.0255, 0.002 + long * 0.5, z - 0.005], PAPER.ink);
  }
  use(m, Gun.body, 2);
  for (const s of [1, -1]) {
    // Fork prongs.
    const a: P3 = [s * 0.012, 0.0, -0.76], b: P3 = [s * 0.072, 0.115, -0.785], c: P3 = [s * 0.014, 0.03, -0.72], d: P3 = [s * 0.05, 0.12, -0.76];
    const f = (p: P3, q: P3, r: P3, k: number) => m.tri(p, q, r, grey(k)).tri(p, r, q, grey(k * 0.92));
    f(a, b, c, 1); f(c, b, d, 0.94); f(a, d, b, 0.97);
  }
  m.box(0, 0.012, -0.755, 0.04, 0.045, 0.06, grey(1));
  // Sights.
  use(m, Gun.body, 0);
  m.box(0, 0.075, 0.1, 0.03, 0.03, 0.02, PAPER.slate);

  use(m, Gun.action, 2);
  m.box(0, 0.0, 0, 0.034, 0.036, 0.07, grey(1));
  use(m, Gun.action, 0);
  m.box(0, 0.02, 0.022, 0.05, 0.014, 0.018, PAPER.slate);

  use(m, Gun.mag, 0);
  wheel(m, 0, 0, 0, 0.052, 0.05, 10, PAPER.coral);
  wheel(m, 0, 0, 0, 0.058, 0.014, 10, shade(PAPER.coral, 0.82));
  for (const s of [1, -1]) wheel(m, s * 0.031, 0, 0, 0.076, 0.008, 10, PAPER.kraft);
  wheel(m, 0, 0, 0, 0.018, 0.075, 6, PAPER.slate);

  // One unit long towards +Z; stretched to reach the slider.
  use(m, Gun.cord, 0);
  for (const s of [1, -1]) {
    const f0: P3 = [s * 0.064, 0.004, 0], f1: P3 = [s * 0.064, -0.012, 0], b0: P3 = [s * 0.014, 0.004, 1], b1: P3 = [s * 0.014, -0.012, 1];
    m.sheet(s > 0 ? [f1, f0, b0, b1] : [f0, f1, b1, b0], PAPER.coral, shade(PAPER.coral, 0.9), { thin: 0.5 });
    m.sheet([f0, [s * 0.064 - s * 0.012, 0.004, 0], [s * 0.004, 0.004, 1], b0], shade(PAPER.coral, 1.06), PAPER.coral, { thin: 0.5 });
  }
  return m;
}

/** A desk stapler held like a pistol: the whole top jaw snaps with every shot. */
function stapler(): PaperMesh {
  const m = new PaperMesh();
  grip(m, 0.03);
  use(m, Gun.body, 2);
  slab(m, [[0.2, 0.022], [0.2, -0.03], [-0.16, -0.036], [-0.36, -0.02], [-0.38, 0.008], [0.1, 0.028]], 0.062, grey(1));
  use(m, Gun.body, 0);
  m.box(0, 0.024, -0.1, 0.034, 0.02, 0.5, PAPER.foil, steel);
  m.box(0, 0.012, -0.365, 0.05, 0.012, 0.045, PAPER.foil, steel);
  wheel(m, 0, 0.045, 0.17, 0.03, 0.08, 8, PAPER.slate);

  // Hinged at its origin.
  use(m, Gun.action, 1);
  slab(m, [[0.035, -0.012], [0.03, 0.045], [-0.08, 0.088], [-0.34, 0.08], [-0.5, 0.05], [-0.53, 0.0], [-0.5, -0.012]], 0.084, grey(1), {}, 0.02, 0.8);
  use(m, Gun.action, 0);
  m.box(0, -0.014, -0.5, 0.04, 0.03, 0.05, PAPER.foil, steel);
  use(m, Gun.action, 2);
  slab(m, [[-0.1, 0.09], [-0.12, 0.1], [-0.3, 0.095], [-0.32, 0.083]], 0.05, grey(1), {}, 0.002);

  // A strip of staples.
  use(m, Gun.mag, 0);
  for (let i = 0; i < 7; i++) m.box(0, -0.018 - i * 0.022, 0.006 * i, 0.034, 0.018, 0.075, shade(PAPER.foil, i % 2 ? 1 : 0.88), steel);
  m.box(0, -0.004, 0, 0.044, 0.02, 0.086, PAPER.slate);
  return m;
}

/** Two fat barrels, a die plate, a long lever, and a tray that collects the confetti. */
function punch(): PaperMesh {
  const m = new PaperMesh();
  grip(m, 0.03, -0.04);
  use(m, Gun.body, 1);
  slab(m, [[0.34, 0.03], [0.35, -0.12], [0.27, -0.115], [0.13, -0.04], [-0.12, -0.05], [-0.14, 0.07], [0.04, 0.075], [0.16, 0.045]], 0.09, grey(1), {}, 0.016);
  use(m, Gun.body, 0);
  for (const s of [1, -1]) {
    rolled(m, [{ z: -0.1, r: 0.05 }, { z: -0.52, r: 0.05 }], s * 0.054, 0.016, 8, PAPER.slate);
    rolled(m, [{ z: -0.5, r: 0.058 }, { z: -0.57, r: 0.058 }], s * 0.054, 0.016, 8, PAPER.foil, steel);
    bore(m, s * 0.054, 0.016, -0.574, 0.04);
  }
  use(m, Gun.body, 2);
  m.box(0, 0.016, -0.44, 0.236, 0.13, 0.035, grey(1));
  m.box(0, 0.016, -0.2, 0.226, 0.115, 0.03, grey(0.95));
  use(m, Gun.body, 0);
  wheel(m, 0, 0.1, -0.4, 0.028, 0.15, 8, PAPER.butter, { gloss: 0.6 });

  // The lever, hinged above the die plate and reaching back over the hand.
  use(m, Gun.action, 1);
  slab(m, [[0.01, -0.016], [-0.02, 0.018], [0.2, 0.062], [0.46, 0.088], [0.48, 0.07], [0.22, 0.038]], 0.1, grey(1), {}, 0.004);
  use(m, Gun.action, 2);
  slab(m, [[0.3, 0.075], [0.31, 0.092], [0.49, 0.112], [0.5, 0.082]], 0.15, grey(1), {}, 0.004, 0.86);

  // The tray, half full of punched discs.
  use(m, Gun.mag, 0);
  m.box(0, -0.04, 0, 0.14, 0.075, 0.18, PAPER.vellum, { thin: 0.9 });
  m.box(0, -0.052, 0, 0.144, 0.04, 0.184, PAPER.coral);
  m.box(0, -0.0, 0, 0.152, 0.012, 0.19, PAPER.slate);
  return m;
}

/** A draughtsman's compass: one leg is the barrel and ends in a needle, the other steadies it. */
function compass(): PaperMesh {
  const m = new PaperMesh();
  grip(m, 0.04, -0.03);
  use(m, Gun.body, 1);
  rolled(m, [{ z: 0.12, r: 0.04 }, { z: -0.24, r: 0.036 }, { z: -0.86, r: 0.022 }], 0, 0.012, 6, grey(1));
  slab(m, [[0.42, 0.045], [0.45, -0.12], [0.38, -0.115], [0.24, -0.02], [0.12, -0.03], [0.12, 0.05], [0.26, 0.05]], 0.05, grey(1));
  use(m, Gun.body, 0);
  rolled(m, [{ z: -0.84, r: 0.03 }, { z: -0.93, r: 0.024 }], 0, 0.012, 8, PAPER.butter, { gloss: 0.8 });
  rolled(m, [{ z: -0.92, r: 0.012 }, { z: -1.28, r: 0.0015 }], 0, 0.012, 5, PAPER.foil, steel);
  use(m, Gun.body, 2);
  rolled(m, [{ z: -0.3, r: 0.042 }, { z: -0.36, r: 0.042 }], 0, 0.012, 6, grey(1));
  // The brass hinge and its knurled handle.
  use(m, Gun.body, 0);
  wheel(m, 0, 0.03, 0.14, 0.07, 0.062, 12, PAPER.butter, { gloss: 0.8 });
  wheel(m, 0, 0.03, 0.14, 0.026, 0.09, 6, PAPER.slate);
  // A rolled-paper sight with a lens at each end.
  rolled(m, [{ z: 0.13, r: 0.034 }, { z: 0.1, r: 0.038 }, { z: -0.12, r: 0.032 }, { z: -0.2, r: 0.045 }], 0, 0.125, 8, PAPER.slate, {}, false);
  rolled(m, [{ z: -0.2, r: 0.038 }, { z: -0.206, r: 0.03 }], 0, 0.125, 8, PAPER.mist, { gloss: 1 });
  rolled(m, [{ z: 0.134, r: 0.03 }, { z: 0.13, r: 0.03 }], 0, 0.125, 8, PAPER.mist, { gloss: 1 });
  m.box(0, 0.075, 0.03, 0.024, 0.06, 0.03, PAPER.slate).box(0, 0.075, -0.1, 0.024, 0.06, 0.03, PAPER.slate);

  // The second leg, hinged at the brass wheel.
  use(m, Gun.action, 2);
  rolled(m, [{ z: -0.05, r: 0.026 }, { z: -0.44, r: 0.024 }, { z: -0.6, r: 0.02 }], 0, 0, 5, grey(1));
  use(m, Gun.action, 0);
  rolled(m, [{ z: -0.58, r: 0.026 }, { z: -0.66, r: 0.026 }], 0, 0, 6, PAPER.butter, { gloss: 0.8 });
  rolled(m, [{ z: -0.66, r: 0.018 }, { z: -0.74, r: 0.002 }], 0, 0, 5, PAPER.ink);

  use(m, Gun.mag, 0);
  m.box(0, -0.035, 0, 0.034, 0.075, 0.1, PAPER.slate);
  for (let i = 0; i < 4; i++) m.box(0.0, -0.08, -0.033 + i * 0.022, 0.012, 0.026, 0.01, PAPER.foil, steel);
  return m;
}

/** A fat rolled tube with a pleated bell, dripping wax, fed by three sticks. */
function wax(): PaperMesh {
  const m = new PaperMesh();
  grip(m, 0.04, -0.05);
  use(m, Gun.body, 1);
  rolled(m, [{ z: 0.3, r: 0.1 }, { z: 0.1, r: 0.108 }, { z: -0.16, r: 0.104 }, { z: -0.42, r: 0.11 }], 0, 0.045, 9, grey(1), {}, true, false);
  // Pleated bell.
  const n = 18;
  const ring = (z: number, r: number, zig: number, i: number): P3 => {
    const a = (i / n) * Math.PI * 2, rr = r * (i % 2 ? 1 - zig : 1);
    return [Math.cos(a) * rr, 0.045 + Math.sin(a) * rr, z];
  };
  use(m, Gun.body, 2);
  for (let i = 0; i < n; i++) {
    const a = ring(-0.4, 0.112, 0.02, i), b = ring(-0.4, 0.112, 0.02, i + 1), c = ring(-0.6, 0.178, 0.14, i + 1), d = ring(-0.6, 0.178, 0.14, i);
    m.quad(d, a, b, c, grey(i % 2 ? 1.02 : 0.9)).quad(a, d, c, b, grey(0.55), { ao: 0.5 });
  }
  use(m, Gun.body, 0);
  bore(m, 0, 0.045, -0.4, 0.105, 12);
  // Hardened drips round the lip.
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI * (0.1 + i * 0.16), l = [0.05, 0.085, 0.06, 0.1, 0.055, 0.07][i]!;
    const x = Math.cos(a) * 0.17, y = 0.045 + Math.sin(a) * 0.17;
    m.at(x, y - l, -0.585, 0, () => m.tube([{ y: 0, rx: 0.004 }, { y: l * 0.25, rx: 0.016 }, { y: l + 0.012, rx: 0.011 }], 5, () => PAPER.butter, { gloss: 0.5, thin: 0.4 }));
  }
  // A band round the waist and a raised sight.
  use(m, Gun.body, 2);
  rolled(m, [{ z: 0.32, r: 0.118 }, { z: 0.27, r: 0.118 }], 0, 0.045, 9, grey(1), {}, false, false);
  rolled(m, [{ z: -0.1, r: 0.118 }, { z: -0.15, r: 0.118 }], 0, 0.045, 9, grey(1), {}, false, false);
  use(m, Gun.body, 0);
  slab(m, [[-0.18, 0.14], [-0.2, 0.2], [-0.24, 0.2], [-0.26, 0.14]], 0.02, PAPER.slate, {}, 0.002);
  slab(m, [[-0.24, -0.055], [-0.22, -0.15], [-0.28, -0.15], [-0.31, -0.055]], 0.036, PAPER.slate, {}, 0.008);

  // The rear hatch.
  use(m, Gun.action, 2);
  m.push(new Matrix4().makeRotationX(-Math.PI / 2));
  m.tube([{ y: -0.05, rx: 0.075, z: -0.1 }, { y: 0.0, rx: 0.11, z: -0.1 }], 9, (_, i) => grey(i % 2 ? 1 : 0.93), {}, false, true);
  m.pop();
  // Wax sticks in a clip.
  use(m, Gun.mag, 0);
  for (const [x, y] of [[-0.036, -0.02], [0.036, -0.02], [0, -0.078]] as const) {
    rolled(m, [{ z: 0.12, r: 0.034 }, { z: -0.1, r: 0.034 }, { z: -0.13, r: 0.02 }], x, y, 7, PAPER.coral, { gloss: 0.4, thin: 0.3 });
  }
  m.box(0, -0.045, 0.02, 0.15, 0.03, 0.035, PAPER.slate);
  return m;
}

export const GUNS: Record<WeaponId, GunModel> = {
  band: {
    shape: band, right: [0, -0.085, 0.03], left: [0, -0.045, -0.3], muzzle: [0, 0.05, -0.8],
    action: [0, 0.085, 0.06], mag: [0, -0.105, -0.13], kick: [0.055, 0.05, 0.012],
    hip: [0.2, -0.2, -0.24], ads: [0.1, -0.075, -0.2],
  },
  stapler: {
    shape: stapler, right: [0, -0.085, 0.05], left: [0, -0.06, -0.24], muzzle: [0, 0.03, -0.4],
    action: [0, 0.045, 0.17], mag: [0, -0.03, -0.14], kick: [0.03, 0.035, 0.03],
    hip: [0.2, -0.2, -0.34], ads: [0.09, -0.08, -0.36],
  },
  punch: {
    shape: punch, right: [0, -0.095, 0.05], left: [0, -0.1, -0.33], muzzle: [0, 0.016, -0.6],
    action: [0, 0.1, -0.4], mag: [0, -0.07, -0.22], kick: [0.13, 0.17, 0.03],
    hip: [0.2, -0.21, -0.26], ads: [0.1, -0.1, -0.22],
  },
  compass: {
    shape: compass, right: [0, -0.085, 0.06], left: [0, -0.05, -0.36], muzzle: [0, 0.012, -1.25],
    action: [0, 0.0, 0.14], mag: [0, -0.02, -0.12], kick: [0.12, 0.14, 0.02],
    hip: [0.2, -0.2, -0.2], ads: [0.1, -0.085, -0.16],
  },
  wax: {
    shape: wax, right: [0, -0.1, 0.06], left: [0, -0.11, -0.25], muzzle: [0, 0.045, -0.6],
    action: [0, 0.145, 0.31], mag: [0, -0.07, -0.06], kick: [0.15, 0.13, 0.05],
    hip: [0.23, -0.14, -0.2], ads: [0.17, -0.06, -0.18],
  },
};

/** Paper stock by rarity: main colour, trim, shine. */
export const STOCKS: ReadonlyArray<{ main: Rgb; trim: Rgb; gloss: number }> = [
  { main: PAPER.oat, trim: PAPER.dusk, gloss: 0 },
  { main: PAPER.kraft, trim: PAPER.umber, gloss: 0 },
  { main: PAPER.milk, trim: PAPER.coral, gloss: 0 },
  { main: PAPER.dusk, trim: PAPER.salmon, gloss: 0.1 },
  { main: PAPER.butter, trim: PAPER.slate, gloss: 0.75 },
];
