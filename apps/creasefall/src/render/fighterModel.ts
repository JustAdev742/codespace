import type { Fighter } from '../sim/fighter.ts';
import type { CrestLook, Look, PaperLook, PlaneLook } from '../looks/looks.ts';
import { PLAIN } from '../looks/looks.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { ALL, PaperMesh } from './paperMesh.ts';
import type { P3, Trait } from './paperMesh.ts';

export const Part = {
  pelvis: 0, torso: 1, head: 2,
  upperArmL: 3, upperArmR: 4, foreArmL: 5, foreArmR: 6,
  thighL: 7, thighR: 8, shinL: 9, shinR: 10, footL: 11, footR: 12,
  packL: 13, packR: 14, scarf0: 15, scarf1: 16, scarf2: 17,
  wingL: 18, wingR: 19, keel: 20,
  sheet: 21, flapN: 22, flapE: 23, flapS: 24, flapW: 25,
  badge: 26,
  crest: 27, planes: 33,
} as const;
/** Six crests, of which a head wears one, and two wings and a keel for every plane after the first. */
export const PART_COUNT = 42;
const CRESTS: readonly CrestLook[] = ['blade', 'leaves', 'horns', 'fan', 'crown', 'plume'], PLANES: readonly PlaneLook[] = ['dart', 'swallow', 'kite', 'glider'];
export const crestPart = (c: CrestLook): number => Part.crest + CRESTS.indexOf(c);
/** Left wing, right wing and keel of a plane, and where its wing tips are: across, and back. */
export const planeParts = (p: PlaneLook): readonly [number, number, number] => { const n = PLANES.indexOf(p); return n <= 0 ? [Part.wingL, Part.wingR, Part.keel] : [Part.planes + n * 3 - 3, Part.planes + n * 3 - 2, Part.planes + n * 3 - 1]; };
export const TIPS: Record<PlaneLook, readonly [number, number]> = { dart: [1.12, 1.12], swallow: [1.42, 0.78], kite: [1.3, 0.3], glider: [1.72, 0.02] };
/** Everything that belongs to one crest or one plane only. */
export const SPARE: readonly number[] = [Part.wingL, Part.wingR, Part.keel, ...Array.from({ length: PART_COUNT - Part.crest }, (_, i) => Part.crest + i)];

/** Joint layout in metres, standing, facing -Z. */
export const BODY = {
  hip: 0.9, torso: 0.52, neck: 0.53, shoulderX: 0.235, shoulderY: 0.445, hipX: 0.105,
  upperArm: 0.27, foreArm: 0.27, thigh: 0.45, shin: 0.43, ankle: 0.05,
};

/** Colour slots. */
export const Slot = { own: 0, main: 1, second: 2, trim: 3, dark: 4, print: 5 } as const;

const grey = (k: number): Rgb => [k, k, k];

/** The fighter: a figure folded from one sheet, with a crest, crossed lapels and a plane on its back. */
export function fighterShape(): PaperMesh {
  const m = new PaperMesh();
  const part = (id: number, slot: number) => { m.currentPart = id; m.currentSlot = slot; };

  // Pelvis: a pleated coat skirt under a belt.
  part(Part.pelvis, Slot.main);
  const pleats = 12;
  const ring = (y: number, r: number, zig: number, i: number): P3 => {
    const a = (i / pleats) * Math.PI * 2;
    const rr = r * (i % 2 ? 1 - zig : 1);
    return [Math.sin(a) * rr, y, Math.cos(a) * rr * 0.86];
  };
  for (let i = 0; i < pleats; i++) {
    // Open at the front so the legs can swing.
    const a = ring(-0.2, 0.225, 0.16, i), b = ring(-0.2, 0.225, 0.16, i + 1);
    const c = ring(0.05, 0.135, 0.04, i + 1), d = ring(0.05, 0.135, 0.04, i);
    if (i === 5 || i === 6) { a[1] === 0 || Object.assign(a, [a[0] * 1.1, -0.1, a[2]]); Object.assign(b, [b[0] * 1.1, -0.1, b[2]]); }
    m.quad(a, b, c, d, grey(i % 2 ? 1 : 0.92), { thin: 0.3 });
    m.quad(b, a, d, c, grey(0.6), { ao: 0.4 });
  }
  part(Part.pelvis, Slot.trim);
  m.tube([{ y: 0.02, rx: 0.147, rz: 0.125 }, { y: 0.085, rx: 0.142, rz: 0.12 }], 8, (_, i) => grey(i % 2 ? 1 : 0.94), {}, false);

  // Torso.
  part(Part.torso, Slot.main);
  m.tube([
    { y: 0.04, rx: 0.125, rz: 0.1 }, { y: 0.17, rx: 0.135, rz: 0.105 }, { y: 0.34, rx: 0.205, rz: 0.135 }, { y: 0.47, rx: 0.18, rz: 0.105 }, { y: 0.53, rx: 0.07, rz: 0.06 },
  ], 6, (r, i, up) => grey(0.95 + ((r + i) % 3) * 0.03 + (up ? 0.02 : 0)), {}, true, true, Math.PI / 6);
  // Crossed lapels, second colour, each with a pressed crease.
  part(Part.torso, Slot.second);
  for (const s of [1, -1]) {
    const z = s === 1 ? -0.004 : -0.012;
    const top: P3 = [s * 0.165, 0.485, -0.085 + z], neck: P3 = [s * 0.045, 0.52, -0.09 + z];
    const low: P3 = [-s * 0.07, 0.1, -0.118 + z], side: P3 = [s * 0.075, 0.12, -0.122 + z], mid: P3 = [s * 0.06, 0.32, -0.158 + z];
    m.tri(top, mid, side, grey(1)).tri(neck, mid, top, grey(0.95)).tri(mid, neck, low, grey(0.9)).tri(mid, low, side, grey(0.97));
    if (s === 1) m.tri(side, mid, top, grey(1)); else m.tri(top, side, mid, grey(1));
    m.tri(top, mid, neck, grey(0.95)).tri(mid, low, neck, grey(0.9)).tri(mid, side, low, grey(0.97));
  }
  // A ring target pinned to the chest of practice figures.
  part(Part.badge, Slot.own);
  const n0 = 16;
  const rim = (r: number, k: number, z: number): P3 => { const a = (k / n0) * Math.PI * 2; return [Math.cos(a) * r, 0.31 + Math.sin(a) * r, z]; };
  for (let i = 0; i < n0; i++) {
    m.tri([0, 0.31, -0.178], rim(0.13, i + 1, -0.17), rim(0.13, i, -0.17), PAPER.milk, 2);
    m.quad(rim(0.108, i, -0.18), rim(0.084, i, -0.18), rim(0.084, i + 1, -0.18), rim(0.108, i + 1, -0.18), PAPER.slate);
    m.tri([0, 0.31, -0.185], rim(0.045, i + 1, -0.183), rim(0.045, i, -0.183), PAPER.slate, 0);
  }

  // Head: a folded hood with a dark face and a tall crest.
  part(Part.head, Slot.main);
  m.tube([
    { y: 0, rx: 0.06, rz: 0.06 }, { y: 0.085, rx: 0.125, rz: 0.135, z: 0.005 }, { y: 0.23, rx: 0.142, rz: 0.15, z: 0.012 }, { y: 0.345, rx: 0.07, rz: 0.1, z: 0.03 },
  ], 6, (r, i, up) => grey(0.96 + ((r * 2 + i) % 3) * 0.025 + (up ? 0.015 : 0)), {}, true);
  part(Part.head, Slot.dark);
  const chin: P3 = [0, 0.06, -0.142], brow: P3 = [0, 0.235, -0.168];
  for (const s of [1, -1]) {
    const cheek: P3 = [s * 0.088, 0.14, -0.108], temple: P3 = [s * 0.112, 0.235, -0.092];
    if (s === 1) m.tri(chin, brow, cheek, grey(1)).tri(brow, temple, cheek, grey(1.15));
    else m.tri(chin, cheek, brow, grey(0.95)).tri(brow, cheek, temple, grey(1.1));
  }
  part(Part.head, Slot.own);
  for (const s of [1, -1]) {
    const pts: P3[] = [[s * 0.022, 0.158, -0.166], [s * 0.074, 0.186, -0.137], [s * 0.066, 0.2, -0.141], [s * 0.022, 0.18, -0.17]];
    m.poly(s === 1 ? [pts[1]!, pts[0]!, pts[3]!, pts[2]!] : pts, PAPER.milk, { glow: 0.5 });
  }
  part(Part.head, Slot.second);
  // Brim over the face, then the crest and two folded ears.
  for (const s of [1, -1]) {
    const a: P3 = [0, 0.262, -0.205], b: P3 = [s * 0.135, 0.228, -0.09], c: P3 = [s * 0.06, 0.33, -0.06], d: P3 = [0, 0.33, -0.085];
    const f = (p: P3, q: P3, r: P3, k: number) => { if (s === 1) m.tri(p, r, q, grey(k)); else m.tri(p, q, r, grey(k)); if (s === 1) m.tri(p, q, r, grey(k * 0.8)); else m.tri(p, r, q, grey(k * 0.8)); };
    f(a, b, c, 1); f(a, c, d, 0.94);
    const e0: P3 = [s * 0.12, 0.25, -0.02], e1: P3 = [s * 0.245, 0.43, 0.11], e2: P3 = [s * 0.128, 0.19, 0.1], e3: P3 = [s * 0.16, 0.3, 0.06];
    f(e0, e3, e1, 1); f(e3, e2, e1, 0.92);
  }
  part(Part.crest, Slot.trim);
  const tip: P3 = [0, 0.6, 0.15], f0: P3 = [0, 0.31, -0.115], back: P3 = [0, 0.3, 0.135];
  for (const s of [1, -1]) {
    const w: P3 = [s * 0.042, 0.315, 0.02];
    if (s === 1) m.tri(f0, tip, w, grey(1)).tri(w, tip, back, grey(0.92)); else m.tri(f0, w, tip, grey(0.97)).tri(w, back, tip, grey(0.9));
  }

  crests(m);

  // The hood's folded tail: two leaves meeting in a ridge down the back of the head.
  part(Part.head, Slot.main);
  for (const s of [1, -1]) {
    const top: P3 = [0, 0.315, 0.12], side: P3 = [s * 0.125, 0.2, 0.09], low: P3 = [s * 0.055, -0.045, 0.165], ridge: P3 = [0, 0.13, 0.205];
    const leaf = (slot: number, p: P3, r: P3, t: P3, k: number) => {
      m.currentSlot = slot;
      if (s === 1) m.tri(p, t, r, grey(k)).tri(p, r, t, grey(k * 0.75)); else m.tri(p, r, t, grey(k * 0.97)).tri(p, t, r, grey(k * 0.75));
    };
    leaf(Slot.second, top, side, ridge, 1);
    leaf(Slot.main, ridge, side, low, 0.96);
    leaf(Slot.trim, ridge, low, [0, -0.02, 0.215], 1);
  }

  // Limbs: twisted square tubes, so every facet is a triangle.
  const limb = (id: number, slot: number, l: number, r0: number, r1: number, r2: number) => {
    part(id, slot);
    m.tube([{ y: -l, rx: r2 }, { y: -l * 0.52, rx: r1 }, { y: 0.02, rx: r0 }], 4, (r, i, up) => grey(0.95 + ((r + i) % 2) * 0.04 + (up ? 0.02 : 0)), {}, true, true, Math.PI / 4);
  };
  const cuff = (id: number, slot: number, y: number, h: number, r: number) => {
    part(id, slot);
    m.tube([{ y: y - h, rx: r }, { y, rx: r * 1.14 }], 5, (_, i) => grey(i % 2 ? 1 : 0.94), {}, false);
  };
  for (const [upper, fore, s] of [[Part.upperArmL, Part.foreArmL, -1], [Part.upperArmR, Part.foreArmR, 1]] as const) {
    limb(upper, Slot.main, BODY.upperArm, 0.06, 0.062, 0.046);
    // A folded shoulder cap.
    part(upper, Slot.second);
    const peak: P3 = [s * 0.075, 0.075, 0];
    const base: P3[] = [[s * -0.03, 0.06, -0.085], [s * 0.11, -0.09, -0.07], [s * 0.115, -0.11, 0.07], [s * -0.03, 0.06, 0.085]];
    for (let i = 0; i < 3; i++) {
      const a = base[i]!, b = base[i + 1]!;
      m.tri(a, b, peak, grey(1 - i * 0.04)).tri(b, a, peak, grey(0.85));
    }
    limb(fore, Slot.main, BODY.foreArm - 0.05, 0.05, 0.056, 0.04);
    cuff(fore, Slot.trim, -0.15, 0.06, 0.055);
    part(fore, Slot.dark);
    m.tube([{ y: -BODY.foreArm - 0.045, rx: 0.026 }, { y: -BODY.foreArm, rx: 0.043 }, { y: -BODY.foreArm + 0.06, rx: 0.032 }], 4, (r) => grey(1 + r * 0.1));
  }
  for (const [thigh, shin, foot] of [[Part.thighL, Part.shinL, Part.footL], [Part.thighR, Part.shinR, Part.footR]] as const) {
    limb(thigh, Slot.second, BODY.thigh, 0.082, 0.078, 0.055);
    limb(shin, Slot.main, BODY.shin, 0.056, 0.064, 0.04);
    cuff(shin, Slot.trim, -0.06, 0.07, 0.066);
    part(foot, Slot.dark);
    // A pointed shoe: toe forward, heel back.
    const toe: P3 = [0, -0.035, -0.2], hl: P3 = [-0.045, -BODY.ankle, 0.075], hr: P3 = [0.045, -BODY.ankle, 0.075];
    const bl: P3 = [-0.052, -BODY.ankle, -0.06], br: P3 = [0.052, -BODY.ankle, -0.06], ankle: P3 = [0, 0.055, 0.015];
    m.tri(bl, br, toe, grey(1.1)).tri(toe, br, ankle, grey(1.1)).tri(bl, toe, ankle, grey(1));
    m.tri(br, hr, ankle, grey(1.05)).tri(hl, bl, ankle, grey(0.95)).tri(hr, hl, ankle, grey(0.9));
    m.quad(hl, hr, br, bl, grey(0.7));
  }

  // The plane carried folded on the back.
  for (const [id, s] of [[Part.packL, -1], [Part.packR, 1]] as const) {
    part(id, Slot.second);
    const a: P3 = [0, 0.27, 0], b: P3 = [s * 0.13, 0.1, 0.05], c: P3 = [0, -0.34, 0.03], r: P3 = [s * 0.02, 0.08, 0.085];
    const f = (p: P3, q: P3, t: P3, k: number) => m.tri(p, q, t, grey(k), ALL, { thin: 0.3 }).tri(p, t, q, grey(k * 0.9), ALL, { thin: 0.3 });
    f(a, b, r, 1); f(b, c, r, 0.93); f(a, r, c, 0.97);
  }
  // Scarf links hang from their own origin.
  [Part.scarf0, Part.scarf1, Part.scarf2].forEach((id, i) => {
    part(id, Slot.trim);
    const w0 = 0.075 - i * 0.012, w1 = 0.075 - (i + 1) * 0.012, l = 0.21;
    const t: Trait = { thin: 0.8 };
    if (i < 2) m.sheet([[-w1, -l, 0], [w1, -l, 0], [w0, 0, 0], [-w0, 0, 0]], grey(1 - i * 0.04), grey(0.9), t);
    else m.sheet([[-w1, -l, 0], [0, -l * 0.72, 0], [0, 0, 0], [-w0, 0, 0]], grey(0.95), grey(0.88), t).sheet([[0, -l * 0.72, 0], [w1, -l, 0], [w0, 0, 0], [0, 0, 0]], grey(1), grey(0.9), t);
  });

  // Plane form: a dart 2.5 m long. Wings hinge on the keel's top edge.
  for (const [id, s] of [[Part.wingL, -1], [Part.wingR, 1]] as const) {
    part(id, Slot.main);
    const nose: P3 = [0, 0, -1.35], rootBack: P3 = [0, 0, 1.0], tipBack: P3 = [s * 1.12, 0.0, 1.12], fold: P3 = [s * 0.4, 0.02, 1.04];
    const f = (p: P3, q: P3, t: P3, k: number, slot: number) => {
      m.currentSlot = slot;
      m.tri(p, q, t, grey(k), ALL, { thin: 0.75 }).tri(p, t, q, grey(k * 0.96), ALL, { thin: 0.75 });
    };
    f(nose, fold, rootBack, 0.97, Slot.main);
    f(nose, tipBack, fold, 1.0, Slot.main);
    f([s * 0.86, 0.005, 0.86], tipBack, [s * 0.98, 0.2, 1.24], 1, Slot.trim);
    f([s * 0.3, 0.014, -0.35], [s * 0.86, 0.012, 1.098], [s * 0.64, 0.026, 1.068], 1, Slot.trim);
    f(nose, [s * 0.33, 0.012, -0.4], [s * 0.06, 0.03, -0.42], 1, Slot.second);
  }
  part(Part.keel, Slot.second);
  for (const s of [1, -1]) {
    const nose: P3 = [0, 0, -1.35], back: P3 = [s * 0.05, 0, 1.0], low: P3 = [0, -0.4, 0.92], mid: P3 = [0, -0.27, -0.1];
    m.tri(nose, mid, back, grey(1), ALL, { thin: 0.4 }).tri(nose, back, mid, grey(0.95), ALL, { thin: 0.4 });
    m.tri(mid, low, back, grey(0.93), ALL, { thin: 0.4 }).tri(mid, back, low, grey(0.9), ALL, { thin: 0.4 });
  }

  planes(m);

  // Defeat: the sheet the fighter was folded from. A diamond with four corner flaps.
  const h = 0.62;
  part(Part.sheet, Slot.main);
  const n: P3 = [0, 0, -h], e: P3 = [h, 0, 0], s0: P3 = [0, 0, h], w: P3 = [-h, 0, 0], c: P3 = [0, 0.012, 0];
  for (const [a, b] of [[n, w], [w, s0], [s0, e], [e, n]] as const) {
    m.tri(a, b, c, grey(1)).tri(b, a, c, grey(0.85));
  }
  [Part.flapN, Part.flapE, Part.flapS, Part.flapW].forEach((id, i) => {
    part(id, i % 2 ? Slot.main : Slot.second);
    // Hinged along local X at the origin; the corner points towards -Z when open.
    const l = h * Math.SQRT2;
    const a: P3 = [-l / 2, 0, 0], b: P3 = [l / 2, 0, 0], q: P3 = [0, 0.02, -l * 0.26], t: P3 = [0, 0, -l / 2];
    m.tri(a, b, q, grey(0.98)).tri(b, t, q, grey(1)).tri(t, a, q, grey(0.95));
    m.tri(b, a, q, grey(0.8)).tri(t, b, q, grey(0.82)).tri(a, t, q, grey(0.8));
  });
  return m;
}

/** A thin leaf seen from both sides. */
const leaf = (m: PaperMesh, a: P3, b: P3, c: P3, k: number, t: Trait = {}): void => { m.tri(a, b, c, grey(k), ALL, t).tri(a, c, b, grey(k * 0.88), ALL, t); };

/** The other crests, in the space of the head: the top of the hood is about 0.33 up. */
function crests(m: PaperMesh): void {
  const on = (c: CrestLook, slot: number): void => { m.currentPart = crestPart(c); m.currentSlot = slot; };
  // Two leaves on one stalk, each folded along its rib.
  on('leaves', Slot.trim);
  for (const s of [1, -1]) {
    const root: P3 = [0, 0.3, 0.03], tip: P3 = [s * 0.2, 0.62, 0.13], rib: P3 = [s * 0.075, 0.47, 0.03];
    leaf(m, root, [s * 0.16, 0.42, 0.04], rib, 1, { thin: 0.5 }); leaf(m, [s * 0.16, 0.42, 0.04], tip, rib, 0.94, { thin: 0.5 });
    leaf(m, root, rib, [s * 0.012, 0.52, 0.11], 0.9, { thin: 0.5 }); leaf(m, rib, tip, [s * 0.012, 0.52, 0.11], 0.98, { thin: 0.5 });
  }
  // Two horns of three folds each, forwards and up from the temples.
  on('horns', Slot.trim);
  for (const s of [1, -1]) {
    const ring = (x: number, y: number, z: number, r: number): P3[] => [[s * x, y, z - r], [s * (x + r), y + r * 0.4, z + r * 0.6], [s * (x - r), y - r * 0.4, z + r * 0.6]];
    const rows = [ring(0.075, 0.29, -0.02, 0.042), ring(0.17, 0.4, -0.05, 0.034), ring(0.185, 0.53, -0.12, 0.021)], tip: P3 = [s * 0.13, 0.63, -0.21];
    for (let r = 0; r < 2; r++) for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3, a = rows[r]![i]!, b = rows[r]![j]!, c = rows[r + 1]![j]!, d = rows[r + 1]![i]!;
      if (s > 0) m.quad(d, c, b, a, grey(0.92 + ((r + i) % 3) * 0.05)); else m.quad(a, b, c, d, grey(0.9 + ((r + i) % 3) * 0.05));
    }
    for (let i = 0; i < 3; i++) { const a = rows[2]![i]!, b = rows[2]![(i + 1) % 3]!; if (s > 0) m.tri(b, a, tip, grey(1)); else m.tri(a, b, tip, grey(0.96)); }
  }
  // An open fan standing across the head.
  on('fan', Slot.trim);
  const ribs = 10, open = 1.25, rib = (i: number, r: number): P3 => { const a = -open + (i / ribs) * open * 2; return [Math.sin(a) * r, 0.27 + Math.cos(a) * r, 0.05 + (i % 2 ? 0.026 : -0.026) * (r / 0.3)]; };
  for (let i = 0; i < ribs; i++) {
    m.currentSlot = Slot.trim;
    m.sheet([rib(i, 0.05), rib(i + 1, 0.05), rib(i + 1, 0.23), rib(i, 0.23)].reverse(), grey(i % 2 ? 1 : 0.9), grey(i % 2 ? 0.88 : 0.96), { thin: 0.5 });
    m.currentSlot = Slot.second;
    m.sheet([rib(i, 0.23), rib(i + 1, 0.23), rib(i + 1, 0.29), rib(i, 0.29)].reverse(), grey(i % 2 ? 1 : 0.9), grey(i % 2 ? 0.88 : 0.96), { thin: 0.5 });
  }
  // Six points round the brow, bent outwards.
  on('crown', Slot.trim);
  const points = 7;
  for (let i = 0; i < points; i++) {
    const p = (k: number, r: number, y: number): P3 => { const a = ((i + k) / points) * Math.PI * 2; return [Math.sin(a) * r, y, 0.02 + Math.cos(a) * r]; };
    m.sheet([p(0, 0.118, 0.3), p(1, 0.118, 0.3), p(1, 0.135, 0.37), p(0, 0.135, 0.37)], grey(i % 2 ? 1 : 0.94), grey(0.8));
    leaf(m, p(0, 0.135, 0.37), p(1, 0.135, 0.37), p(0.5, 0.185, 0.53), i % 2 ? 1 : 0.95);
  }
  // One long plume, swept back over the neck.
  on('plume', Slot.trim);
  const spine: P3[] = [[0, 0.3, -0.03], [0, 0.5, 0.02], [0, 0.61, 0.15], [0, 0.57, 0.31], [0, 0.42, 0.42]], wide = [0.012, 0.055, 0.075, 0.06, 0.004];
  for (let i = 0; i < spine.length - 1; i++) for (const s of [1, -1]) {
    const a = spine[i]!, b = spine[i + 1]!, k = i % 2 ? 0.94 : 1, out = (p: P3, w: number): P3 => [s * w, p[1] - w * 0.35, p[2] + w * 0.1];
    const c = out(b, wide[i + 1]!), d = out(a, wide[i]!);
    leaf(m, a, b, c, k, { thin: 0.6 }); leaf(m, a, c, d, k * 0.95, { thin: 0.6 });
  }
}

/** The other planes. All of them are as long as the first and fly the same; wings hinge on the keel's top edge. */
function planes(m: PaperMesh): void {
  const T: Trait = { thin: 0.75 };
  for (const kind of ['swallow', 'kite', 'glider'] as const) {
    const [left, right, keel] = planeParts(kind);
    for (const [id, s] of [[left, -1], [right, 1]] as const) {
      m.currentPart = id;
      const f = (slot: number, k: number, ...p: P3[]): void => { m.currentSlot = slot; for (let i = 1; i < p.length - 1; i++) leaf(m, p[0]!, p[i]!, p[i + 1]!, k, T); };
      if (kind === 'swallow') {
        // Narrow wings swept back, and a tail in two long points.
        const nose: P3 = [0, 0, -1.3], neck: P3 = [s * 0.16, 0.02, -0.62], bend: P3 = [s * 0.74, 0.05, -0.2], tip: P3 = [s * 1.42, 0, 0.78], hollow: P3 = [s * 0.52, 0.02, 0.24], waist: P3 = [s * 0.17, 0.02, 0.5], fork: P3 = [s * 0.42, 0, 1.34], root: P3 = [0, 0, 0.84];
        f(Slot.main, 0.97, nose, neck, waist, root); f(Slot.main, 1, neck, bend, hollow, waist); f(Slot.second, 1, bend, tip, hollow);
        f(Slot.trim, 1, waist, fork, root); f(Slot.trim, 0.95, [s * 0.05, 0.015, -1.02], [s * 0.13, 0.025, -0.7], [s * 0.03, 0.02, -0.72]);
      } else if (kind === 'kite') {
        // One broad diamond with its corners turned up, and a tail of bows.
        const nose: P3 = [0, 0, -1.05], tip: P3 = [s * 1.3, 0, 0.3], back: P3 = [0, 0, 1.1], mid: P3 = [s * 0.45, 0.05, 0.06];
        f(Slot.main, 1, nose, tip, mid); f(Slot.main, 0.94, tip, back, mid); f(Slot.main, 0.97, back, nose, mid);
        f(Slot.trim, 1, [s * 0.96, 0.02, 0.0], [s * 1.3, 0.03, 0.3], [s * 0.96, 0.02, 0.53]); f(Slot.second, 1, [0, 0.012, -1.0], [s * 0.3, 0.035, -0.66], [0, 0.03, -0.55]);
        for (const [z, w] of [[1.3, 0.16], [1.62, 0.13], [1.9, 0.1]] as const) f(Slot.trim, 1, [0, 0, z], [s * w, 0.02, z - 0.08], [s * w, -0.02, z + 0.08]);
      } else {
        // Long straight wings with their ends turned up, and a small tail of its own.
        const nose: P3 = [0, 0, -1.3], lead: P3 = [s * 0.12, 0.015, -0.5], tip: P3 = [s * 1.55, 0, -0.18], end: P3 = [s * 1.55, 0, 0.1], trail: P3 = [s * 0.12, 0.015, 0.14], root: P3 = [0, 0, 1.0];
        f(Slot.main, 0.97, nose, lead, trail, root); f(Slot.main, 1, lead, tip, end, trail); f(Slot.trim, 1, tip, [s * 1.72, 0.17, -0.06], [s * 1.72, 0.17, 0.12], end);
        f(Slot.second, 1, [s * 0.8, 0.012, -0.34], [s * 1.02, 0.012, -0.29], [s * 1.02, 0.012, 0.11], [s * 0.8, 0.012, 0.12]); f(Slot.second, 0.97, [0, 0.01, 0.66], [s * 0.5, 0.01, 0.94], [s * 0.5, 0.01, 1.12], [0, 0.01, 1.02]);
      }
    }
    m.currentPart = keel; m.currentSlot = Slot.second;
    for (const s of [1, -1]) {
      const deep = kind === 'glider' ? 0.22 : kind === 'kite' ? 0.3 : 0.32, nose: P3 = [0, 0, kind === 'kite' ? -1.05 : -1.3], back: P3 = [s * 0.045, 0, 0.9], low: P3 = [0, -deep, 0.62], mid: P3 = [0, -deep * 0.8, -0.2];
      leaf(m, nose, mid, back, 1, { thin: 0.4 }); leaf(m, mid, low, back, 0.93, { thin: 0.4 });
    }
    if (kind === 'glider') { m.currentSlot = Slot.trim; leaf(m, [0, 0, 0.62], [0, 0.34, 1.05], [0, 0, 1.0], 1, T); }
  }
}

export interface FighterColours { main: Rgb; second: Rgb; trim: Rgb; dark: Rgb; /** Shines like foil. */ gloss?: number; /** What a pattern on it is printed in. */ print?: Rgb }

const outfit = (main: Rgb, second: Rgb, trim: Rgb): FighterColours => ({ main, second, trim, dark: PAPER.ink });

/** Dyed sheets: colours that grow nowhere on the island, so that nobody blends into straw, clay or card. */
const DYE = { teal: [0.16, 0.45, 0.47], pine: [0.2, 0.36, 0.3], plum: [0.42, 0.22, 0.33], wine: [0.5, 0.14, 0.17], navy: [0.13, 0.21, 0.37], sky: [0.5, 0.68, 0.79], moss: [0.38, 0.47, 0.26], blue: [0.13, 0.3, 0.55] } satisfies Record<string, Rgb>;

/** The papers a player can earn. All of them have pale trim or crest somewhere, so that no two are told apart by hue alone. */
export const PAPERS: Record<PaperLook, FighterColours> = {
  milk: outfit(PAPER.milk, PAPER.slate, PAPER.coral),
  butter: outfit(PAPER.butter, PAPER.umber, PAPER.milk),
  coral: { ...outfit(PAPER.coral, PAPER.milk, DYE.navy), print: PAPER.brick },
  moss: outfit(DYE.moss, PAPER.cream, PAPER.butter),
  blueprint: { ...outfit(DYE.blue, PAPER.milk, PAPER.mist), print: PAPER.mist },
  plum: outfit(DYE.plum, PAPER.salmon, PAPER.butter),
  newsprint: { ...outfit([0.72, 0.72, 0.7], PAPER.ink, PAPER.brick), print: PAPER.slate },
  midnight: { ...outfit(PAPER.ink, PAPER.butter, PAPER.butter), print: PAPER.butter },
  foil: { ...outfit(PAPER.foil, PAPER.slate, PAPER.coral), gloss: 0.8, print: PAPER.dusk },
};

export const OUTFITS = {
  dummy: outfit(PAPER.kraft, PAPER.umber, PAPER.coral),
  sparrer: outfit(PAPER.slate, shade(PAPER.dusk, 0.92), PAPER.butter),
} as const;

/** What the others wear. Nobody else is white, so you can always tell yourself apart. */
const FOLK: readonly FighterColours[] = [
  outfit(PAPER.slate, PAPER.dusk, PAPER.butter), outfit(DYE.wine, PAPER.ink, PAPER.milk), outfit(DYE.teal, PAPER.slate, PAPER.butter),
  outfit(DYE.navy, PAPER.butter, PAPER.brick), outfit(PAPER.dusk, PAPER.ink, PAPER.coral), outfit(DYE.pine, PAPER.oat, PAPER.mist),
  outfit(DYE.plum, PAPER.slate, PAPER.salmon), outfit(PAPER.mist, DYE.navy, PAPER.brick), outfit(PAPER.foil, PAPER.slate, PAPER.coral),
  outfit(DYE.sky, DYE.navy, PAPER.butter), outfit(shade(PAPER.dusk, 0.72), DYE.wine, PAPER.salmon), outfit(PAPER.ink, DYE.teal, PAPER.coral),
];

const PATTERNS = ['plain', 'ruled', 'squared', 'dots', 'stripes', 'waves', 'checks'] as const;
/** The number of a printed pattern in the shader. */
export const patternOf = (l: Look): number => PATTERNS.indexOf(l.print);
export const inkOf = (c: FighterColours): Rgb => c.print ?? mixRgb(c.main, c.second, 0.55);

/** What the player at this screen has put on. */
export const worn: { look: Look } = { look: PLAIN };

/** Bots have looks of their own, always the same for the same one: most of them plain, some of them dressed up. */
const OTHERS = new Map<number, Look>();
function othersLook(id: number): Look {
  let l = OTHERS.get(id);
  if (!l) {
    const pick = <T>(list: readonly T[], k: number, plain: number): T => { const r = ((id * k) % 97) / 97; return r < plain ? list[0]! : list[1 + Math.floor(((r - plain) / (1 - plain)) * (list.length - 1))]!; };
    OTHERS.set(id, (l = { paper: 'milk', print: pick(PATTERNS, 41, 0.55), crest: pick(CRESTS, 29, 0.22), plane: pick(PLANES, 53, 0.4), trail: 'chalk' }));
  }
  return l;
}

/** Whose clothes somebody wears: a decoy those of its owner. */
const wearer = (f: Fighter, all: readonly Fighter[]): Fighter => (f.brain.kind === 'decoy' && f.brain.owner >= 0 ? all[f.brain.owner]! : f);

export function lookOf(f: Fighter, all: readonly Fighter[]): Look {
  const w = wearer(f, all), k = w.brain.kind;
  return k === 'player' ? worn.look : k === 'bot' ? othersLook(w.id) : PLAIN;
}

export function outfitOf(f: Fighter, all: readonly Fighter[]): FighterColours {
  const w = wearer(f, all), k = w.brain.kind;
  return k === 'bot' ? FOLK[(w.id * 7) % FOLK.length]! : k === 'player' ? PAPERS[worn.look.paper] : k === 'sparrer' ? OUTFITS.sparrer : OUTFITS.dummy;
}
