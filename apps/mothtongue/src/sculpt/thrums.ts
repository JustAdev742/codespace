// The village on the hill, a house at a time. Each is made with its foot at nought and its door towards
// z, and somebody has been leaning things against the front of it for two hundred years.

import { hash, noise3 } from '../render/noise.ts';
import { mixTint } from '../render/palette.ts';
import { BELL, COOP, FERRY, GATE, HOUSES, JETTY, JETTY_WEST, TABLE, type HouseId } from '../sim/hill.ts';
import { bowl, jug, loaf, pot } from './indoors.ts';
import { sheet } from './house.ts';
import { DARK, GREY, OAK, RIVER, UP, beam, casement, chimney, crate, faceOf, lime, masonry, panel, planks, quad, roof, span, tinted, type Face } from './mason.ts';
import type { Skinned } from './mesh.ts';
import { egg, lump, rough, type Lump, type P3, type Skin } from './kit.ts';
import { felted, knitted, leather, metal, rock, straws, timber, wool } from './skins.ts';
import { loop, straw } from './straw.ts';
import { board, cobble, coin, cord, pole, through, thrown } from './sweep.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const IRON = metal('iron', 1.15);
const ROPE = straws('oatDark', 0.62);
const SAWN = timber('raffia', 0.72);

// ---------------------------------------------------------------- houses

interface Window {
  s: number;
  wide?: number;
  high?: number;
  /** Shut up, and whose colour the shutters are. */
  shutters?: Skin;
  lit?: number;
}
interface Cot {
  id: HouseId;
  /** Its own size, if it isn't one of theirs. */
  size?: { hx: number; hz: number };
  eave: number;
  ridge: number;
  seed: number;
  /** Lime over the stones, or just the stones. */
  coat: Skin | null;
  /** How far along the front the middle of the door is, from the middle of the house. */
  door: { s: number; skin: Skin; wide?: number; high?: number } | null;
  front: readonly Window[];
  chimney: number;
  loose?: number;
  sag?: number;
  more?: (into: Skinned, f: Face, plain: boolean) => void;
}

/** A house. One door, two rooms, and as much roof as there was straw for. */
export const cot = (o: Cot): Thin => (into, plain) => {
  const { hx, hz } = o.size ?? HOUSES[o.id];
  const { eave, ridge, seed } = o;
  const top = { long: hx, deep: hz, eave, ridge, sag: o.sag ?? 0.16, seed, loose: o.loose ?? 330, turn: (p: P3): P3 => p };
  const front = faceOf(-hx, hz, hx, hz);
  if (plain) {
    crate(into, -hx, hx, -0.6, eave + 0.1, -hz, hz);
    roof(into, top, true);
    chimney(into, o.chimney, -0.1, eave, ridge + 0.75, 0.34, seed, true);
    o.more?.(into, front, true);
    return;
  }
  const coat = o.coat;
  const dark = (_s: number, y: number): number => Math.min(1, 0.36 + (eave - 0.12 - y) * 1.5);
  const four = [front, faceOf(hx, hz, hx, -hz), faceOf(hx, -hz, -hx, -hz), faceOf(-hx, -hz, -hx, hz)] as const;
  const [w, d0, d1] = [hx * 2, hx + (o.door?.s ?? 0) - (o.door?.wide ?? 0.92) / 2, hx + (o.door?.s ?? 0) + (o.door?.wide ?? 0.92) / 2];
  const high = o.door?.high ?? 1.9;
  // Inside of a stone house there is always a darker one.
  if (!coat) for (const f of four) for (const [a, b, low] of f === front && o.door ? [[0, d0, -0.4], [d1, w, -0.4], [d0, d1, high]] : [[0, f.long, -0.4]]) quad(into, [f.at(a as number, low as number, -0.05), f.at(b as number, low as number, -0.05), f.at(b as number, eave + 0.1, -0.05), f.at(a as number, eave + 0.1, -0.05)], f.n, rock('stone', 0.72), { shade: 0.7 });
  const way = (s: number, y: number, r: number): boolean => !!o.door && y < high + 0.1 && s > d0 - 0.1 - r * 0.5 && s < d1 + 0.1 + r * 0.5;
  const pane = (s: number, y: number, r: number): boolean => o.front.some((q) => Math.abs(s - hx - q.s) < (q.wide ?? 0.56) / 2 + r * 0.42 && Math.abs(y - 1.36) < (q.high ?? 0.58) / 2 + 0.03);
  if (coat) {
    if (o.door) {
      panel(into, front, { s0: 0, s1: d0, y0: 0.2, y1: eave + 0.2, seed: seed + 1, dark, skin: coat });
      panel(into, front, { s0: d1, s1: w, y0: 0.2, y1: eave + 0.2, seed: seed + 2, dark, skin: coat });
      panel(into, front, { s0: d0, s1: d1, y0: high, y1: eave + 0.2, seed: seed + 3, dark, skin: coat, damp: 0 });
    } else panel(into, front, { s0: 0, s1: w, y0: 0.2, y1: eave + 0.2, seed: seed + 1, dark, skin: coat });
    masonry(into, front, { s0: 0, s1: o.door ? d0 - 0.1 : w, y0: -0.15, y1: 0.38, size: 0.95, seed: seed + 4, crown: true, deep: 0.18, green: 0.24 });
    if (o.door) masonry(into, front, { s0: d1 + 0.1, s1: w, y0: -0.15, y1: 0.38, size: 0.95, seed: seed + 5, crown: true, deep: 0.18, green: 0.24 });
    // The weather comes from the one side, and the lime comes off from that side too.
    masonry(into, front, { s0: 0.04, s1: 0.75, y0: 0.38, y1: 1.4, top: (s) => 1.3 - s * 1.15, size: 0.74, seed: seed + 6, deep: 0.11, green: 0.12 });
  } else masonry(into, front, { s0: 0, s1: w, y0: -0.15, y1: eave + 0.05, size: 1.08, seed: seed + 1, green: 0.16, skip: (s, y, r) => way(s, y, r) || pane(s, y, r) });
  if (o.door) {
    const c = (d0 + d1) / 2;
    const m0 = front.at(c, 0, 0);
    for (const m of [0, 1]) {
      const s = m ? d1 : d0;
      quad(into, m ? [front.at(s, 0, -0.24), front.at(s, 0, 0.03), front.at(s, high, 0.03), front.at(s, high, -0.24)] : [front.at(s, 0, 0.03), front.at(s, 0, -0.24), front.at(s, high, -0.24), front.at(s, high, 0.03)], [m ? -1 : 1, 0, 0], coat ?? RIVER, { shade: 0.5 });
      beam(into, front, [s + (m ? 0.075 : -0.075), -0.05], [s + (m ? 0.07 : -0.07), high + 0.05], 0.16, { proud: 0.07, thick: 0.18, skin: OAK, seed: seed + 7 + m });
    }
    beam(into, front, [d0 - 0.24, high + 0.12], [d1 + 0.26, high + 0.09], 0.19, { proud: 0.09, thick: 0.34, skin: OAK, seed: seed + 9, steps: 5 });
    planks(into, front, d0, d1, 0.04, () => high, 4, o.door.skin, { seed: seed + 10, ledges: [0.4, 1.45], off: -0.17, straps: true });
    pole(into, (u) => front.at(d1 - 0.16 + Math.cos(u * TAU) * 0.05, 0.98 + Math.sin(u * TAU) * 0.05, -0.06), () => 0.011, metal('ironWorn', 1.2), 0, { sides: 5, steps: 12 });
    cobble(into, [m0[0], 0.01, m0[2] + 0.2], [(d1 - d0) / 2 + 0.2, 0.06, 0.3], rock('stone', 0.82), { turn: [0, 0.03, 0.01], seed: seed + 11, sides: ['front', 'top', 'left', 'right'], fine: true });
  }
  o.front.forEach((q, i) => casement(into, front, hx + q.s, 1.36, q.wide ?? 0.56, q.high ?? 0.58, { glow: q.lit ?? 0.72, bars: [1, 1], shutters: q.shutters, seed: seed + 20 + i, sill: true }));
  // The other three sides of it.
  four.slice(1).forEach((f, i) => {
    const gable = i !== 1;
    const c = f.long / 2;
    if (coat) {
      panel(into, f, { s0: 0, s1: f.long, y0: 0.15, y1: eave + (gable ? 0 : 0.2), seed: seed + 30 + i, skin: coat, step: 0.42, dark: gable ? undefined : dark });
      masonry(into, f, { s0: 0, s1: f.long, y0: -0.15, y1: 0.36, size: 1.05, seed: seed + 34 + i, crown: true, deep: 0.17, green: 0.3 });
    } else masonry(into, f, { s0: 0, s1: f.long, y0: -0.15, y1: eave + 0.05, size: 1.2, seed: seed + 30 + i, green: 0.24 });
    if (gable) {
      panel(into, f, { s0: 0, s1: f.long, y0: eave - 0.05, y1: ridge, top: (s) => eave + 0.05 + (1 - Math.abs(s - c) / c) * (ridge - eave), seed: seed + 38 + i, damp: 0, skin: coat ?? lime(0.8), step: 0.42 });
      beam(into, f, [0, eave], [f.long, eave + 0.02], 0.16, { proud: 0.05, seed: seed + 41 + i });
      beam(into, f, [c, eave], [c, ridge - 0.3], 0.14, { proud: 0.045, seed: seed + 43 + i });
      for (const k of [-1, 1]) beam(into, f, [c + k * c * 0.74, eave + 0.05], [c + k * 0.12, ridge - 0.75], 0.12, { proud: 0.04, seed: seed + 45 + i + k * 3 });
    }
    casement(into, f, c - (gable ? 0.5 : -0.9), 1.4, 0.46, 0.5, { glow: o.front[0]?.lit === 0 ? 0 : 0.5, bars: [1, 0], seed: seed + 50 + i });
  });
  roof(into, top, false);
  chimney(into, o.chimney, -0.1, eave + 0.5, ridge + 0.75, 0.3, seed + 60, false);
  o.more?.(into, front, false);
};

/** Logs, cut end out, up against a wall. */
function logs(into: Skinned, f: Face, s0: number, s1: number, high: number, seed: number, plain: boolean): void {
  if (plain) {
    const [a, b] = [f.at(s0, 0, 0), f.at(s1, 0, 0.42)];
    return crate(into, Math.min(a[0], b[0]), Math.max(a[0], b[0]), -0.1, high * 0.9, Math.min(a[2], b[2]), Math.max(a[2], b[2]));
  }
  let y = 0.07;
  for (let row = 0; y < high; row++) {
    for (let s = s0 + (row % 2) * 0.075, i = 0; s < s1; s += 0.15, i++) {
      const k = seed + row * 31 + i * 7;
      const r = span(k, 0.062, 0.088);
      if (y > high * (0.75 + 0.25 * Math.sin((s - s0) * 5 + seed))) continue;
      const out = span(k + 1, 0.38, 0.48);
      const [a, b] = [f.at(s, y + span(k + 2, -0.01, 0.01), 0.02), f.at(s, y, out)];
      pole(into, (u) => [mix(a[0], b[0], u), mix(a[1], b[1], u), mix(a[2], b[2], u)], () => r, tinted(timber('bark', 0.85), span(k + 3, 0.7, 1.2)), 0, { sides: 7, steps: 2, seed: k });
      // One ring for every few years of it.
      const cut = tinted(timber('timberPale', 0.95), span(k + 4, 0.72, 1.06), 0.03);
      for (const [q, t] of [[0.93, 0.72], [0.84, 1.0], [0.6, 0.84], [0.5, 1.02], [0.26, 0.78]] as const) coin(into, f.at(s, y, out + 0.004 + (1 - q) * 0.004), f.n, r * q, tinted(cut, t), 0, 10);
    }
    y += 0.135;
  }
}

/** A sack with something in it, tied at the neck. */
const sack = (into: Skinned, at: P3, k: number, seed: number, skin: Skin): void => {
  thrown(into, [[0, 0], [0.2, 0.01], [0.235, 0.14], [0.215, 0.3], [0.15, 0.43], [0.06, 0.49], [0.075, 0.55], [0.12, 0.6], [0.06, 0.585], [0, 0.57]], skin, { seed, wonky: 0.16, turn: ([x, y, z]) => [at[0] + x * k + y * 0.08 * Math.sin(seed * 2), at[1] + y * k, at[2] + z * k * 0.86], sides: 14, fine: 2 });
  loop(into, (a) => [at[0] + Math.cos(a) * 0.066 * k + 0.49 * 0.08 * Math.sin(seed * 2), at[1] + 0.49 * k, at[2] + Math.sin(a) * 0.06 * k], 0.012, false, 12);
};

/** Something growing, in something that used to be for something else. */
const potted = (into: Skinned, at: P3, k: number, seed: number, leaf: Skin, flower: Skin | null): void => {
  thrown(into, [[0, 0], [0.085 * k, 0], [0.12 * k, 0.17 * k], [0.135 * k, 0.19 * k], [0.11 * k, 0.18 * k], [0, 0.15 * k]], pot(seed % 2 ? 'rust' : 'stone', 0.85), { seed, turn: ([x, y, z]) => [at[0] + x, at[1] + y, at[2] + z], sides: 12, fine: 2 });
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4 + seed;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const h = span(i + seed * 3, 0.16, 0.36) * k;
    const out = span(i + seed * 5, 0.05, 0.17) * k;
    const bloom = flower !== null && i % 3 === 0;
    straw(into, [[at[0] + c * 0.03, at[1] + 0.15 * k, at[2] + s * 0.03], [at[0] + c * out * 0.6, at[1] + 0.15 * k + h * 0.8, at[2] + s * out * 0.6], [at[0] + c * out, at[1] + 0.15 * k + h * (bloom ? 1.05 : 0.8), at[2] + s * out]], [c, 0.4, s], bloom ? 0.05 : 0.034, bloom ? (flower as Skin) : leaf, span(i, 0.8, 1.2), { end: bloom ? 1.5 : 0.3 });
  }
};

const FADED = { rust: timber('rust', 0.72), slate: timber('slate', 0.78), moss: timber('moss', 0.85), oat: timber('oatDark', 0.8) } as const;

/** The foundry. It is the only roof up here that isn't straw, and there is a good reason for that. */
export const foundry: Thin = (into, plain) => {
  const { hx, hz } = HOUSES.foundry;
  const [eave, ridge] = [2.95, 5.0];
  const gap = { s0: hx - 1.45, s1: hx + 1.45, high: 2.35 };
  const front = faceOf(-hx, hz, hx, hz);
  const inside = -hz + 0.45;
  const slates = (side: 1 | -1): void => {
    const steep = Math.hypot(hz + 0.45, ridge - eave);
    const [dy, dz] = [(ridge - eave) / steep, (hz + 0.45) / steep];
    const rows = 9;
    const base = rock('slate', 0.72);
    for (let r = 0; r < rows; r++) {
      const t = ((r + 0.5) / rows) * steep;
      let x = -hx - 0.35 - (r % 2) * 0.14;
      for (let i = 0; x < hx + 0.35; i++) {
        const k = r * 53 + i * 11 + (side > 0 ? 0 : 700);
        const w = span(k, 0.4, 0.66);
        const droop = 0.05 * Math.sin(x * 0.7 + r) + 0.02 * noise3(x * 2, r, side);
        const c: P3 = [x + w / 2, ridge - t * dy + 0.07 - droop, side * (t * dz + 0.02)];
        cobble(into, c, [w * 0.53, 0.026, steep / rows * 0.72], tinted(base, span(k + 1, 0.68, 1.25), span(k + 2, -0.05, 0.08)), { turn: [side * (Math.atan2(dy, dz) - 0.07) + span(k + 3, -0.03, 0.03), 0, span(k + 4, -0.025, 0.025)], seed: k, sides: side > 0 ? ['top', 'front'] : ['top', 'back'], cut: true });
        x += w;
      }
    }
  };
  if (plain) {
    crate(into, -hx, -hx + gap.s0, -0.6, eave, hz - 0.45, hz);
    crate(into, -hx + gap.s1, hx, -0.6, eave, hz - 0.45, hz);
    crate(into, -1.45, 1.45, gap.high, eave, hz - 0.45, hz);
    crate(into, -hx, hx, -0.6, eave, -hz, inside);
    for (const m of [-1, 1]) crate(into, m < 0 ? -hx : hx - 0.4, m < 0 ? -hx + 0.4 : hx, -0.6, eave, -hz, hz);
    for (let i = 0; i < 6; i++) crate(into, -hx - 0.3, hx + 0.3, mix(eave, ridge, i / 6), mix(eave, ridge, (i + 1) / 6), -(hz + 0.35) * (1 - i / 6), (hz + 0.35) * (1 - i / 6));
    return chimney(into, -1.9, -hz + 0.7, eave, ridge + 2.0, 0.62, 5, true);
  }
  const back = rock('stoneDark', 0.85);
  const four = [front, faceOf(hx, hz, hx, -hz), faceOf(hx, -hz, -hx, -hz), faceOf(-hx, -hz, -hx, hz)] as const;
  four.forEach((f, i) => {
    const holes = i === 0 ? [[0, gap.s0], [gap.s1, f.long]] : [[0, f.long]];
    for (const [a, b] of holes as [number, number][]) quad(into, [f.at(a, -0.4, -0.05), f.at(b, -0.4, -0.05), f.at(b, eave, -0.05), f.at(a, eave, -0.05)], f.n, back, { shade: 0.55 });
    masonry(into, f, { s0: 0, s1: f.long, y0: -0.15, y1: eave, size: 1.25, seed: 611 + i, green: i ? 0.22 : 0.08, skip: (s, y, r) => i === 0 && y < gap.high + 0.18 && s > gap.s0 - r * 0.55 && s < gap.s1 + r * 0.55 });
    if (i % 2) {
      panel(into, f, { s0: 0, s1: f.long, y0: eave - 0.05, y1: ridge, top: (s) => eave + (1 - Math.abs(s - hz) / hz) * (ridge - eave), seed: 620 + i, damp: 0, skin: lime(0.72), step: 0.42 });
      beam(into, f, [0, eave], [f.long, eave], 0.2, { proud: 0.05, seed: i });
    }
  });
  // Two leaves that are never shut, and a beam over them with everybody's height on it.
  beam(into, front, [gap.s0 - 0.4, gap.high + 0.15], [gap.s1 + 0.4, gap.high + 0.18], 0.32, { proud: 0.07, thick: 0.4, skin: OAK, seed: 631, steps: 6 });
  for (const m of [0, 1]) {
    const s = m ? gap.s1 : gap.s0;
    beam(into, front, [s + (m ? 0.1 : -0.1), -0.05], [s + (m ? 0.1 : -0.1), gap.high], 0.2, { proud: 0.06, thick: 0.36, skin: OAK, seed: 633 + m });
    // The one hooked back, and the other as far as it will go before it meets what is behind it.
    const [a, b] = [front.at(s, 0, m ? 0.13 : 0.05), front.at(s + (m ? 1.25 : -1.25), 0, m ? 0.2 : 0.62)];
    planks(into, faceOf(m ? a[0] : b[0], m ? a[2] : b[2], m ? b[0] : a[0], m ? b[2] : a[2]), 0, Math.hypot(b[0] - a[0], b[2] - a[2]), 0.06, () => gap.high - 0.05, 6, tinted(FADED.slate, 0.9), { seed: 640 + m, ledges: [0.35, 1.9], straps: true, thick: 0.06 });
  }
  // What is in there: dark, and in the dark of it the reason for the chimney.
  const soot: Skin = { ...rock('black', 1.2), rough: 0.95 };
  quad(into, [[-hx + 0.4, 0, inside], [hx - 0.4, 0, inside], [hx - 0.4, eave, inside], [-hx + 0.4, eave, inside]], [0, 0, 1], soot, { shade: 0.5 });
  quad(into, [[-hx + 0.4, eave, inside], [hx - 0.4, eave, inside], [hx - 0.4, eave, hz - 0.45], [-hx + 0.4, eave, hz - 0.45]], [0, -1, 0], soot, { shade: 0.4 });
  quad(into, [[-hx + 0.4, 0, hz - 0.45], [-hx + 0.4, 0, inside], [-hx + 0.4, eave, inside], [-hx + 0.4, eave, hz - 0.45]], [1, 0, 0], soot, { shade: 0.5 });
  quad(into, [[hx - 0.4, 0, inside], [hx - 0.4, 0, hz - 0.45], [hx - 0.4, eave, hz - 0.45], [hx - 0.4, eave, inside]], [-1, 0, 0], soot, { shade: 0.5 });
  const fire: Skin = { ...rock('madderBright', 1.6), layer: 'brush', scale: 1.4, rough: 1, glow: 1.5 };
  const brick: Skin = { ...rock('rust', 0.62), layer: 'clay', scale: 1.3, rough: 0.95 };
  const c: P3 = [-1.0, 0, inside + 0.95];
  thrown(into, [[0.98, -0.1], [1.02, 0.4], [0.98, 0.95], [0.78, 1.45], [0.45, 1.78], [0.3, 2.1], [0.27, eave]], brick, { seed: 9, wonky: 0.08, turn: ([x, y, z]) => [c[0] + x, y, c[2] + z * 0.86], sides: 20, fine: 3, tone: (u) => 1.15 - 0.6 * u });
  // Its mouth, and what it has in it.
  for (const [r, z, s] of [[0.44, 0.9, { ...soot }], [0.35, 0.93, fire]] as const) thrown(into, [[r, 0], [r * 0.94, 0.01], [r * 0.5, 0.02], [0, 0.025]], s, { seed: 4, turn: ([x, y, z2]) => [c[0] + x, 0.62 + Math.max(-0.28, -z2), c[2] + z + y], sides: 18, fine: 2 });
  loop(into, (a) => [c[0] + Math.cos(a) * 0.45, 0.62 + Math.max(-0.29, Math.sin(a) * 0.45), c[2] + 0.92], 0.055, false, 20);
  // A bench, moulds with straw round them, the crane, and a bell that didn't come out.
  board(into, [0.9, 0.82, inside + 0.42], [hx - 0.55, 0.82, inside + 0.42], [0, 0, 1], 0.62, 0.08, OAK, { seed: 21, steps: 5 });
  for (const x of [1.05, hx - 0.75]) board(into, [x, 0, inside + 0.42], [x, 0.8, inside + 0.42], [1, 0, 0], 0.14, 0.5, DARK, { seed: x, steps: 2 });
  for (const [x, z, k] of [[1.3, 0.4, 0.6], [1.95, 0.5, 0.46], [2.45, 0.38, 0.72]] as const) bell(into, [x, 0.86, inside + z], k * 0.52, rock('oatDark', 0.55), Math.round(x * 9), 0, false, true);
  bell(into, [0.7, 0, inside + 2.3], 0.62, { ...metal('ironWorn', 0.7) }, 88, 0.24, false, true);
  pole(into, through([[0.05, -0.1, inside + 1.1], [0.05, 2.5, inside + 1.1]]), () => 0.09, OAK, 0, { sides: 7, steps: 4 });
  pole(into, through([[-0.1, 2.3, inside + 1.0], [0.9, 2.42, inside + 2.0], [1.4, 2.42, inside + 2.5]]), () => 0.07, OAK, 0, { sides: 7, steps: 5 });
  cord(into, (u) => [1.3, 2.4 - u * 1.1, inside + 2.4], 0.018, ROPE, 0, { turns: 14, steps: 12, sides: 5 });
  slates(1);
  slates(-1);
  // Boards between the top of the wall and the roof, and the ends of what is holding that up.
  for (const f of [front, four[2]]) {
    quad(into, [f.at(0, eave - 0.12, 0.0), f.at(f.long, eave - 0.12, 0.0), f.at(f.long, eave + 0.36, 0.0), f.at(0, eave + 0.36, 0.0)], f.n, tinted(DARK, 0.9), { shade: 0.5 });
    board(into, f.at(-0.1, eave + 0.02, 0.02), f.at(f.long + 0.1, eave + 0.03, 0.02), UP, 0.17, 0.2, OAK, { seed: f.yaw + 3, steps: 6 });
    for (let s = 0.2; s < f.long; s += 0.62) board(into, f.at(s, eave + 0.24, -0.06), f.at(s, eave + 0.0, 0.42), f.along, 0.1, 0.11, DARK, { seed: s * 5, steps: 1 });
  }
  for (const m of [-1, 1]) {
    const [x, low, z] = [hx + 0.42, eave - 0.03, m * (hz + 0.44)];
    const under: [P3, P3, P3, P3] = [[-x, low, z], [x, low, z], [x, ridge + 0.02, 0], [-x, ridge + 0.02, 0]];
    quad(into, m > 0 ? [under[1], under[0], under[3], under[2]] : under, [0, -0.72, m * -0.69], DARK, { shade: 0.45 });
  }
  for (let x = -hx - 0.3; x < hx + 0.3; x += 0.42) cobble(into, [x + 0.2, ridge + 0.1 - 0.05 * Math.sin(x * 0.7), 0], [0.24, 0.07, 0.17], tinted(rock('slate', 0.66), span(x * 7, 0.8, 1.2)), { seed: x * 9, sides: ['front', 'back', 'top'], cut: true, turn: [0, 0, span(x, -0.03, 0.03)] });
  chimney(into, -1.9, -hz + 0.7, eave + 0.2, ridge + 2.0, 0.56, 651, false);
  logs(into, faceOf(-hx, -hz * 0.5, -hx, hz - 0.2), 0.1, 2.0, 1.25, 660, false);
  // Everything that has ever come out wrong is out here, waiting to be another one.
  for (let i = 0; i < 7; i++) cobble(into, [hx - 0.9 + span(i + 670, -0.5, 0.5), 0.06 + 0.1 * (i > 4 ? 1 : 0), hz + 0.6 + span(i + 677, -0.3, 0.3)], [span(i + 684, 0.1, 0.2), 0.07, span(i + 691, 0.1, 0.18)], tinted(metal('goldDeep', 0.55), span(i + 698, 0.6, 1.1)), { seed: i + 9, turn: [span(i, -0.4, 0.4), i, span(i + 3, -0.4, 0.4)], deep: 0.5 });
};

/** A bell's own shape, wherever it is and whatever it is made of. `k` is how wide its mouth is, half of it. */
export function bell(into: Skinned, at: P3, k: number, skin: Skin, seed = 1, lean = 0, plain = false, rough = false): void {
  const [s, c] = [Math.sin(lean), Math.cos(lean)];
  const turn = ([x, y, z]: P3): P3 => [at[0] + (x * c - y * s) * k, at[1] + (x * s + y * c) * k + Math.abs(s) * k * 0.98, at[2] + z * k];
  // Up the outside from the lip, over the shoulder; and then down the inside of it.
  thrown(into, [[0.8, 0.09], [0.93, 0.01], [1.0, 0.05], [0.94, 0.2], [0.8, 0.46], [0.67, 0.82], [0.6, 1.18], [0.56, 1.42], [0.44, 1.56], [0.2, 1.62], [0, 1.63]], skin, { seed, turn, sides: plain ? 9 : rough ? 14 : 34, fine: plain || rough ? 1 : 4, wonky: rough ? 0.03 : 0.006, plain, tone: (u) => (u < 0.26 ? 1.25 : u > 0.36 && u < 0.38 ? 0.6 : u > 0.72 && u < 0.76 ? 0.65 : 1) });
  if (plain || rough) return;
  thrown(into, [[0, 1.5], [0.42, 1.46], [0.5, 1.3], [0.56, 0.8], [0.72, 0.36], [0.82, 0.1]], tinted(skin, 0.45), { seed: seed + 1, turn, sides: 24, fine: 2, wonky: 0.004 });
  // Two wires round the waist of it for something to be written between, and one at the shoulder.
  for (const [r, y, t] of [[0.735, 0.655, 0.018], [0.632, 1.03, 0.016], [0.604, 1.17, 0.012], [0.87, 0.335, 0.017]] as const) pole(into, (u) => turn([Math.cos(u * TAU) * r, y, Math.sin(u * TAU) * r]), () => t * k, tinted(skin, 1.15), 0, { sides: 5, steps: 34, seed });
  // And the loops it hangs by.
  for (const a of [0, 1.57]) pole(into, (u) => turn([Math.cos(a) * (u - 0.5) * 0.44, 1.6 + 0.3 * Math.sin(u * Math.PI) ** 0.7, Math.sin(a) * (u - 0.5) * 0.44]), () => 0.055 * k, skin, 0, { sides: 7, steps: 10, seed: a });
}

/** Thole's. He built it out of what was lying about, which was stones. */
export const tholes = cot({
  id: 'tholes', eave: 2.1, ridge: 3.75, seed: 710, coat: null, door: { s: -0.7, skin: FADED.slate, high: 1.78 }, chimney: 1.7, sag: 0.24,
  front: [{ s: 0.75, wide: 0.5, high: 0.5 }, { s: 1.95, wide: 0.42, high: 0.46 }],
  more: (into, f, plain) => {
    logs(into, f, 3.75, 5.35, 0.92, 715, plain);
    if (plain) return;
    // The chair he doesn't use.
    board(into, f.at(0.3, 0.42, 0.5), f.at(0.95, 0.44, 0.5), [0, 0, 1], 0.42, 0.05, GREY, { seed: 3, steps: 2 });
    for (const [s, d] of [[0.36, 0.34], [0.88, 0.34], [0.36, 0.66], [0.88, 0.66]] as const) pole(into, through([f.at(s, -0.05, d), f.at(s + 0.02, 0.42, d)]), () => 0.024, GREY, 0, { sides: 5, steps: 2 });
    for (let i = 0; i < 4; i++) board(into, f.at(0.36 + i * 0.17, 0.44, 0.31), f.at(0.35 + i * 0.18, 1.0 + 0.03 * Math.sin(i * 2), 0.24), [1, 0, 0], 0.07, 0.02, GREY, { seed: i + 4, steps: 2 });
    potted(into, f.at(0.62, 0.46, 0.5), 1.1, 5, felted('sage', 0.8), felted('stubble', 1.1));
  },
});

/** The bakery: more oven than house. */
export const bakery = cot({
  id: 'bakery', eave: 2.25, ridge: 4.05, seed: 730, coat: lime(1.02), door: { s: 0.9, skin: FADED.rust }, chimney: -2.15,
  front: [{ s: 2.15, wide: 0.6, high: 0.6, shutters: FADED.rust }],
  more: (into, f, plain) => {
    const [hx, hz] = [HOUSES.bakery.hx, HOUSES.bakery.hz];
    // The oven sticks out of the end of it, because it wouldn't go in.
    const c: P3 = [-hx - 0.35, 0, -0.1];
    if (plain) {
      crate(into, c[0] - 0.7, -hx, -0.3, 1.5, -0.9, 0.7);
      return crate(into, -hx + 0.6, -hx + 2.4, 0.9, 1.0, hz, hz + 0.5);
    }
    const clay: Skin = { ...rock('oatDark', 0.72), layer: 'clay', scale: 1.1, rough: 0.92 };
    masonry(into, faceOf(c[0] - 0.95, c[2] + 0.95, -hx, c[2] + 0.95), { s0: 0, s1: -hx - c[0] + 0.95, y0: -0.15, y1: 0.7, size: 0.95, seed: 736, green: 0.12, crown: true });
    masonry(into, faceOf(c[0] - 0.95, c[2] - 0.95, c[0] - 0.95, c[2] + 0.95), { s0: 0, s1: 1.9, y0: -0.15, y1: 0.7, size: 0.95, seed: 737, green: 0.2, crown: true });
    quad(into, [[c[0] - 0.95, 0.7, c[2] + 0.95], [-hx, 0.7, c[2] + 0.95], [-hx, 0.7, c[2] - 0.95], [c[0] - 0.95, 0.7, c[2] - 0.95]], UP, rock('stone', 0.8), { shade: 0.8 });
    thrown(into, [[0.94, 0.62], [0.96, 0.9], [0.84, 1.24], [0.56, 1.52], [0.24, 1.64], [0, 1.66]], clay, { seed: 6, wonky: 0.05, turn: ([x, y, z]) => [c[0] + x, y, c[2] + z], sides: 22, fine: 3, tone: (u) => 1.05 - 0.25 * u });
    const fire: Skin = { ...rock('madderBright', 1.5), layer: 'brush', scale: 1.4, rough: 1, glow: 1.2 };
    const mouth = (r: number, out: number, s: Skin): void => thrown(into, [[r, 0], [r * 0.9, 0.012], [0, 0.03]], s, { turn: ([x, y, z]) => [c[0] + x, 0.98 + Math.max(-0.17, -z), c[2] + out + y], sides: 16, fine: 2 });
    mouth(0.31, 0.88, { ...rock('black', 1.1), rough: 1 });
    mouth(0.23, 0.9, fire);
    // A shelf let down over the street, with today on it.
    const [s0, s1] = [0.62, 2.42];
    beam(into, f, [s0 - 0.1, 2.0], [s1 + 0.1, 2.0], 0.13, { proud: 0.06, seed: 1 });
    quad(into, [f.at(s0, 1.02, 0.02), f.at(s1, 1.02, 0.02), f.at(s1, 1.95, 0.02), f.at(s0, 1.95, 0.02)], f.n, rock('goldDeep', 0.34), { shade: 0.6, glow: 0.45 });
    for (const s of [s0, (s0 + s1) / 2, s1]) beam(into, f, [s, 0.98], [s, 1.96], 0.09, { proud: 0.05, seed: s });
    board(into, f.at(s0 - 0.12, 0.96, 0.26), f.at(s1 + 0.12, 0.97, 0.26), f.n, 0.54, 0.05, GREY, { seed: 2, steps: 5 });
    for (const s of [s0 + 0.1, s1 - 0.1]) pole(into, through([f.at(s, 0.55, 0.05), f.at(s, 0.92, 0.42)]), () => 0.03, OAK, 0, { sides: 5, steps: 2 });
    for (let i = 0; i < 9; i++) loaf(into, f.at(s0 + 0.12 + (i % 5) * 0.37 + (i > 4 ? 0.18 : 0), 0.985 + (i > 4 ? 0.12 : 0), 0.27 + span(i, -0.05, 0.05)), span(i + 5, -0.4, 0.4) + 1.57, i + 60, true);
    // The shutter, propped up on a stick, as a roof.
    board(into, f.at(s0 - 0.05, 1.97, 0.05), f.at(s1 + 0.05, 1.98, 0.05), [0, 0, 1], 0.05, 0.05, FADED.rust, { steps: 2 });
    for (let i = 0; i < 6; i++) board(into, f.at(s0 + (i + 0.5) * 0.3, 1.98, 0.04), f.at(s0 + (i + 0.5) * 0.3, 2.22, 0.74), [1, 0, 0], 0.29, 0.03, tinted(FADED.rust, span(i + 9, 0.85, 1.15)), { seed: i, steps: 2 });
    pole(into, through([f.at(s1 - 0.05, 0.99, 0.46), f.at(s1 - 0.02, 2.17, 0.62)]), () => 0.018, SAWN, 0, { sides: 5, steps: 2 });
    sack(into, f.at(2.95, 0, 0.32), 1, 3, wool('oat', 0.86));
    sack(into, f.at(2.62, 0, 0.44), 0.82, 5, wool('oat', 0.78));
  },
});

/** Orrice's, with a winter's worth of wool hanging out to dry along the front of it. */
export const orrices = cot({
  id: 'orrices', eave: 2.15, ridge: 3.85, seed: 760, coat: lime(0.94), door: { s: 1.0, skin: FADED.moss }, chimney: -1.6,
  front: [{ s: -0.35, wide: 0.6 }, { s: -1.65, wide: 0.5, shutters: FADED.moss }],
  more: (into, f, plain) => {
    if (plain) return;
    pole(into, through([f.at(0.2, 2.0, 0.42), f.at(1.6, 1.97, 0.44), f.at(3.0, 2.0, 0.42)]), () => 0.022, SAWN, 0, { sides: 6, steps: 8 });
    for (const s of [0.3, 2.9]) pole(into, through([f.at(s, 2.04, 0.02), f.at(s, 2.03, 0.46)]), () => 0.02, OAK, 0, { sides: 5, steps: 2 });
    const dyes = [wool('rust', 1.1), wool('oat', 1.0), wool('slate', 1.15), wool('stubble', 1.0), wool('sage', 0.95), wool('rust', 0.8), wool('oatPale', 0.95)];
    for (let i = 0; i < 7; i++) {
      const s = 0.45 + i * 0.39;
      const long = span(i + 770, 0.42, 0.62);
      const skin: Skin = { ...(dyes[i] as Skin), layer: 'straw', scale: 5, rough: 1, fuzz: 0.8 };
      for (let j = 0; j < 7; j++) {
        const o = (j - 3) * 0.024;
        pole(into, through([f.at(s + o, 1.99, 0.4), f.at(s + o * 1.3, 1.95, 0.475), f.at(s + o * 1.5, 1.95 - long * 0.5, 0.48 + 0.01 * (j % 2)), f.at(s + o * 0.9, 1.95 - long, 0.45), f.at(s + o * 1.4, 1.95 - long * 0.5, 0.415), f.at(s + o, 1.97, 0.39)]), () => 0.0145, tinted(skin, span(i * 7 + j, 0.85, 1.15)), 0, { sides: 5, steps: 12, seed: j });
      }
    }
    potted(into, f.at(4.55, 0, 0.35), 1.25, 8, felted('moss', 0.9), felted('oatPale', 0.95));
    potted(into, f.at(4.95, 0, 0.5), 0.9, 11, felted('sage', 0.8), null);
  },
});

/** Where the two of them live who should be in bed. */
export const hens = cot({
  id: 'hens', eave: 2.1, ridge: 3.8, seed: 790, coat: lime(0.98), door: { s: -0.9, skin: FADED.slate, high: 1.82 }, chimney: 1.8, sag: 0.2,
  front: [{ s: 0.35, wide: 0.54, shutters: FADED.slate }, { s: 1.75, wide: 0.44, high: 0.5 }],
  more: (into, f, plain) => {
    if (plain) return;
    // Boots, going down in size.
    [1, 0.84, 0.6, 0.46].forEach((k, i) => {
      for (const m of [-1, 1]) {
        const at = f.at(0.42 + i * 0.27 + m * 0.055 * k, 0, 0.3 + (m > 0 && i === 2 ? 0.14 : 0));
        thrown(into, [[0.05 * k, 0], [0.058 * k, 0.05 * k], [0.05 * k, 0.12 * k], [0.06 * k, 0.26 * k], [0.05 * k, 0.255 * k], [0.02 * k, 0.2 * k]], leather('bark', 0.8 + 0.12 * i), { seed: i, sides: 9, fine: 2, turn: ([x, y, z]) => [at[0] + x, at[1] + y, at[2] + z] });
        pole(into, through([[at[0], 0.035 * k, at[2]], [at[0], 0.038 * k, at[2] + 0.13 * k]]), (u) => (0.05 - 0.012 * u) * k, leather('bark', 0.8 + 0.12 * i), 0, { sides: 7, steps: 3 });
      }
    });
    // A horse, as far as its neck.
    const h = f.at(3.95, 0, 0.12);
    pole(into, through([[h[0], 0, h[2] + 0.35], [h[0] + 0.03, 1.0, h[2] + 0.05]]), () => 0.018, SAWN, 0, { sides: 6, steps: 3 });
    pole(into, through([[h[0] + 0.03, 0.98, h[2] + 0.05], [h[0] + 0.03, 1.16, h[2] + 0.06], [h[0] + 0.03, 1.2, h[2] + 0.2], [h[0] + 0.03, 1.12, h[2] + 0.31]]), (u) => 0.062 - 0.018 * Math.abs(u - 0.4), knitted('oatDark', 0.95), 0, { sides: 9, steps: 10 });
    for (const m of [-1, 1]) pole(into, through([[h[0] + 0.03 + m * 0.035, 1.23, h[2] + 0.11], [h[0] + 0.03 + m * 0.05, 1.32, h[2] + 0.1]]), (u) => 0.022 * (1 - u) + 0.003, felted('rust', 0.9), 0, { sides: 5, steps: 2 });
    for (let i = 0; i < 8; i++) straw(into, [[h[0] + 0.03, 1.22 - i * 0.03, h[2] + 0.03 - i * 0.004], [h[0] + 0.03 + 0.05 * (i % 2 ? 1 : -1), 1.2 - i * 0.03, h[2] - 0.03], [h[0] + 0.03 + 0.08 * (i % 2 ? 1 : -1), 1.12 - i * 0.03, h[2] - 0.05]], [0, 0.4, -1], 0.03, wool('stubble', 0.9), span(i, 0.8, 1.2));
  },
});

/** Swithin's, which has been a boat, a barn and most of a pulpit. */
export const swithins = cot({
  id: 'swithins', eave: 2.2, ridge: 3.95, seed: 820, coat: lime(0.9), door: { s: -1.1, skin: FADED.oat }, chimney: 2.0,
  front: [{ s: 0.2, wide: 0.6, shutters: FADED.oat }, { s: 1.55, wide: 0.5 }],
  more: (into, f, plain) => {
    // Timber, for whatever it is next.
    for (let i = 0; i < 6; i++) {
      const s = 4.1 + i * 0.22;
      board(into, f.at(s, -0.05, 0.62 - i * 0.03), f.at(s + 0.2, span(i + 830, 1.9, 2.5), 0.1), [1, 0, 0], span(i + 836, 0.14, 0.21), 0.04, i % 3 ? SAWN : GREY, { plain, seed: i + 830, steps: 4 });
    }
    if (plain) return;
    // A saw-horse, with a job on it.
    for (const s of [0.35, 1.05])
      for (const m of [-1, 1]) board(into, f.at(s, -0.03, 0.95 + m * 0.28), f.at(s, 0.78, 0.95 - m * 0.1), [1, 0, 0], 0.07, 0.05, OAK, { seed: s + m, steps: 2 });
    pole(into, through([f.at(-0.05, 0.74, 0.95), f.at(1.6, 0.76, 0.95)]), () => 0.075, timber('raffiaDark', 1.0), 0, { sides: 9, steps: 5, seed: 7 });
    coin(into, f.at(1.61, 0.76, 0.95), [1, 0, 0], 0.07, SAWN, 0, 10);
    for (let i = 0; i < 26; i++) {
      const [x, z] = [span(i + 850, -0.1, 1.5), span(i + 880, 0.6, 1.35)];
      const c = f.at(x, 0.02, z);
      const a = i * 2.1;
      pole(into, (u) => [c[0] + Math.cos(a + u * 7) * 0.024 + u * 0.03 * Math.cos(a), 0.02 + 0.018 * Math.sin(u * 9), c[2] + Math.sin(a + u * 7) * 0.024], () => 0.0055, straws('raffiaPale', 0.95), 0, { sides: 3, steps: 7 });
    }
  },
});

/** Nobody has lived in this one for a while, and nobody likes to say how long. */
export const empty: Thin = (into, plain) => {
  cot({ id: 'empty', eave: 2.0, ridge: 3.5, seed: 870, coat: lime(0.78), door: { s: 0.4, skin: tinted(GREY, 0.8), high: 1.8 }, chimney: 1.5, sag: 0.42, loose: 420, front: [{ s: -1.2, wide: 0.56, lit: 0.04 }, { s: 1.7, wide: 0.44, high: 0.5, lit: 0.04 }] })(into, plain);
  if (plain) return;
  const f = faceOf(-HOUSES.empty.hx, HOUSES.empty.hz, HOUSES.empty.hx, HOUSES.empty.hz);
  board(into, f.at(2.35, 0.7, 0.12), f.at(3.55, 1.25, 0.12), [0, 1, 0], 0.16, 0.03, GREY, { seed: 3, steps: 3 });
  board(into, f.at(2.35, 1.35, 0.1), f.at(3.6, 0.95, 0.1), [0, 1, 0], 0.14, 0.03, GREY, { seed: 5, steps: 3 });
  // Grass on the roof, where there used to be a chimney-sweep.
  for (let i = 0; i < 90; i++) {
    const [x, t] = [span(i + 900, -2.4, 2.4), span(i + 990, 0.05, 0.8)];
    const y = 3.5 + 0.34 - t * 1.5 - 0.42 * (1 - (x / 2.97) ** 2) * (1 - t);
    const z = t * 1.75 + 0.26;
    const h = span(i + 1080, 0.14, 0.34);
    straw(into, [[x, y - 0.06, z], [x + 0.02, y + h * 0.6, z + 0.06], [x + span(i, -0.1, 0.1), y + h, z + 0.14]], [0, 0.5, 1], 0.03, felted('mossDark', 1.3), span(i + 7, 0.7, 1.25), { end: 0.2 });
  }
};

// ---------------------------------------------------------------- the yard, and what is stuck in the way out of it

/** On an axle that runs across. */
export function wheel(into: Skinned, c: P3, r: number, seed: number, plain: boolean, lie = false, across = false): void {
  const at = (a: number, q: number, out = 0): P3 => {
    const p = as(a, q, out);
    return across ? [p[2], p[1], p[0]] : p;
  };
  const as = (a: number, q: number, out: number): P3 => (lie ? [c[0] + Math.cos(a) * q, c[1] + out + 0.05 * Math.sin(a + 0.6) * (q / r), c[2] + Math.sin(a) * q] : [c[0] + out, c[1] + Math.cos(a) * q, c[2] + Math.sin(a) * q]);
  const skin = timber('timberPale', 0.72);
  pole(into, (u) => at(u * TAU, r - 0.034), () => 0.04, skin, 0, { sides: plain ? 4 : 8, steps: plain ? 10 : 28, seed, plain });
  if (plain) return;
  pole(into, (u) => at(u * TAU, r + 0.002), () => 0.014, metal('ironWorn', 1.0), 0, { sides: 4, steps: 28 });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + seed;
    pole(into, (u) => at(a, mix(0.03, r - 0.05, u)), (u) => 0.022 - 0.006 * u, tinted(skin, span(seed + i, 0.8, 1.15)), 0, { sides: 6, steps: 3, seed: i });
  }
  pole(into, (u) => at(0, 0, mix(-0.09, 0.09, u)), (u) => 0.045 + 0.03 * Math.sin(u * Math.PI), tinted(skin, 0.8), 0, { sides: 9, steps: 4 });
}

/** A hay cart with one wheel, in a gap that was just wide enough for it. It goes along z. */
export const cart: Thin = (into, plain) => {
  const [wide, long, deck] = [0.8, 1.7, 0.82];
  // Down on the side that hasn't got one.
  const down = (x: number): number => 0.1 * (x / wide) + 0.0;
  const oak = timber('timberPale', 0.62);
  if (plain) {
    crate(into, -wide, wide, deck - 0.12, deck + 0.02, -long, long);
    for (const m of [-1, 1]) crate(into, m * wide - 0.04, m * wide + 0.04, deck, deck + 0.24, -long, long);
    return wheel(into, [wide + 0.12, 0.5, -0.1], 0.5, 3, true);
  }
  for (let i = 0; i < 9; i++) {
    const x = -wide + ((i + 0.5) / 9) * wide * 2;
    board(into, [x, deck + down(x), -long + span(i, -0.04, 0.04)], [x, deck + down(x) + span(i + 9, -0.01, 0.01), long + span(i + 3, -0.05, 0.05)], [1, 0, 0], (wide * 2) / 9 - 0.008, 0.045, tinted(oak, span(i + 20, 0.8, 1.15)), { seed: i + 910, steps: 7 });
  }
  for (const z of [-1.3, -0.1, 1.2]) board(into, [-wide, deck - 0.09 + down(-wide), z], [wide, deck - 0.09 + down(wide), z], [0, 0, 1], 0.12, 0.1, DARK, { seed: z, steps: 3 });
  for (const m of [-1, 1]) {
    // Sides, low, and out a little at the top.
    for (const [y, o] of [[0.1, 0.02], [0.23, 0.06]] as const) board(into, [m * (wide + o), deck + y + down(m * wide), -long], [m * (wide + o), deck + y + down(m * wide), long], [0, 1, 0], 0.085, 0.03, oak, { seed: y * 50 + m, steps: 6 });
    for (let i = 0; i < 6; i++) {
      const z = -long + 0.12 + i * 0.63;
      board(into, [m * (wide - 0.02), deck - 0.08 + down(m * wide), z], [m * (wide + 0.1), deck + 0.32 + down(m * wide), z], [0, 0, 1], 0.05, 0.035, DARK, { seed: i + m, steps: 2 });
    }
    // And two long shafts with no horse between them.
    pole(into, through([[m * 0.42, deck - 0.08, -long + 0.2], [m * 0.4, deck - 0.16, -long - 0.6], [m * 0.36, 0.16, -long - 1.55]]), (u) => 0.05 - 0.014 * u, oak, 0, { sides: 7, steps: 9, seed: m });
  }
  pole(into, through([[-wide - 0.1, 0.38, -0.1], [wide + 0.2, 0.52, -0.1]]), () => 0.05, DARK, 0, { sides: 7, steps: 3 });
  wheel(into, [wide + 0.12, 0.5, -0.1], 0.5, 3, false);
  // Somebody has put a stone under it, for now.
  cobble(into, [-wide + 0.1, 0.2, 0.2], [0.26, 0.24, 0.24], rock('stone', 0.9), { seed: 7, deep: 0.5 });
  cobble(into, [-wide + 0.16, 0.52, 0.15], [0.18, 0.12, 0.17], rock('stone', 0.75), { seed: 8, deep: 0.5, turn: [0.1, 0.4, 0.05] });
  for (let i = 0; i < 70; i++) {
    const [x, z] = [span(i + 930, -wide, wide), span(i + 1000, -long, long)];
    const a = span(i + 1100, 0, TAU);
    const l = span(i + 1200, 0.14, 0.3);
    const y = deck + 0.03 + down(x);
    straw(into, [[x, y, z], [x + Math.cos(a) * l * 0.5, y + 0.03, z + Math.sin(a) * l * 0.5], [x + Math.cos(a) * l, y + 0.005, z + Math.sin(a) * l]], UP, 0.014, straws('hay', 0.9), span(i, 0.75, 1.15), { flat: true });
  }
};
/** And this is what it hasn't got. */
export const cartWheel: Thin = (into, plain) => wheel(into, [0, 0.06, 0], 0.5, 5, plain, true);

// ---------------------------------------------------------------- round the green

/** Two children built this, and a hen has to live in it. */
export const coop: Thin = (into, plain) => {
  const { hx, hz, eave, high } = COOP;
  const foot = 0.3;
  if (plain) {
    crate(into, -hx, hx, foot, eave, -hz, hz);
    for (let i = 0; i < 4; i++) crate(into, -hx - 0.1, hx + 0.1, mix(eave, high, i / 4), mix(eave, high, (i + 1) / 4), -(hz + 0.12) * (1 - i / 4), (hz + 0.12) * (1 - i / 4));
    return;
  }
  const wood = (k: number): Skin => tinted(k % 3 ? GREY : FADED.moss, span(k, 0.85, 1.25));
  const four = [faceOf(-hx, hz, hx, hz), faceOf(hx, hz, hx, -hz), faceOf(hx, -hz, -hx, -hz), faceOf(-hx, -hz, -hx, hz)] as const;
  four.forEach((f, i) => {
    const n = Math.round(f.long / 0.17);
    for (let k = 0; k < n; k++) {
      const s = ((k + 0.5) / n) * f.long;
      const hole = i === 0 && Math.abs(s - hx * 0.62) < 0.2;
      const gable = i % 2 ? (1 - Math.abs(s - hz) / hz) * (high - eave) : 0;
      board(into, f.at(s, hole ? 0.86 : foot - 0.04, 0), f.at(s + span(k + i * 9, -0.012, 0.012), eave + gable + 0.02, 0), [f.along[0], 0, f.along[2]] as unknown as P3, f.long / n - 0.012, 0.03, wood(k + i * 13), { seed: k + i * 17, steps: 2 });
    }
  });
  quad(into, [[-hx * 0.38 - 0.24, foot, hz - 0.08], [-hx * 0.38 + 0.24, foot, hz - 0.08], [-hx * 0.38 + 0.24, 0.9, hz - 0.08], [-hx * 0.38 - 0.24, 0.9, hz - 0.08]], [0, 0, 1], rock('black', 1.0), { shade: 0.4 });
  for (const m of [-1, 1]) for (const k of [-1, 1]) pole(into, through([[m * (hx - 0.05), -0.2, k * (hz - 0.05)], [m * (hx - 0.05), foot + 0.05, k * (hz - 0.05)]]), () => 0.05, DARK, 0, { sides: 6, steps: 2 });
  // A way up for the hen, who has never used it.
  board(into, [-hx * 0.38, foot + 0.02, hz], [-hx * 0.38 - 0.1, 0.0, hz + 0.75], [1, 0, 0], 0.26, 0.03, GREY, { seed: 77, steps: 3 });
  for (let i = 1; i < 5; i++) board(into, [-hx * 0.38 - 0.13 - i * 0.02, foot * (1 - i / 5) + 0.05, hz + i * 0.15], [-hx * 0.38 + 0.12 - i * 0.02, foot * (1 - i / 5) + 0.05, hz + i * 0.15], [0, 0, 1], 0.03, 0.02, DARK, { seed: i, steps: 1 });
  // The roof is flatter than a roof should be, and has been sat on.
  for (const m of [-1, 1])
    for (let i = 0; i < 4; i++) {
      const [a, b] = [i / 4 - 0.03, (i + 1) / 4 + 0.05];
      const p = (t: number, x: number): P3 => [x, mix(high, eave - 0.02, t) + 0.045 - i * 0.004 - 0.05 * (1 - (x / 1.1) ** 2) * (1 - t), m * mix(0, hz + 0.16, t)];
      board(into, p((a + b) / 2, -hx - 0.14 + span(i + 5, -0.03, 0.03)), p((a + b) / 2, hx + 0.14 + span(i + 8, -0.03, 0.03)), [0, -(high - eave) / 0.9, m], 0.27, 0.03, wood(i * 5 + (m > 0 ? 0 : 7)), { seed: i + m * 5, steps: 5 });
    }
  board(into, [-hx - 0.16, high + 0.06, 0], [hx + 0.16, high + 0.07, 0], [0, 0, 1], 0.14, 0.03, GREY, { seed: 91, steps: 5 });
  for (let i = 0; i < 60; i++) {
    const [x, z] = [span(i + 1300, -hx * 1.5, hx * 1.5), span(i + 1400, hz * 0.6, hz + 1.0) * (hash(i + 3) > 0.3 ? 1 : -1.2)];
    const a = span(i + 1500, 0, TAU);
    straw(into, [[x, 0.015, z], [x + Math.cos(a) * 0.1, 0.035, z + Math.sin(a) * 0.1], [x + Math.cos(a) * 0.2, 0.015, z + Math.sin(a) * 0.2]], UP, 0.014, straws('hay', 0.85), span(i, 0.75, 1.15), { flat: true });
  }
  // It says who lives there.
  const f = four[0];
  board(into, f.at(1.22, 0.86, 0.035), f.at(1.74, 0.89, 0.035), [0, 1, 0], 0.17, 0.02, SAWN, { seed: 60, steps: 2 });
};

/** Boards on trestles, and a cloth, because it is a bell. */
export const feast: Thin = (into, plain) => {
  const { hx, hz, high } = TABLE;
  if (plain) {
    crate(into, -hx, hx, high - 0.08, high, -hz, hz);
    for (const x of [-1, 1]) crate(into, x - 0.05, x + 0.05, 0, high, -hz * 0.8, hz * 0.8);
    return;
  }
  for (let i = 0; i < 4; i++) board(into, [-hx, high - 0.03, -hz + (i + 0.5) * hz * 0.5], [hx, high - 0.03 + span(i, -0.008, 0.008), -hz + (i + 0.5) * hz * 0.5], [0, 0, 1], hz * 0.49, 0.05, GREY, { seed: i + 5, steps: 5 });
  for (const x of [-1.08, 1.08])
    for (const m of [-1, 1]) board(into, [x, -0.03, m * 0.36], [x, high - 0.06, -m * 0.1], [1, 0, 0], 0.09, 0.05, OAK, { seed: x + m, steps: 2 });
  // The cloth: over the top, down the front, down the back, with a fall in it.
  const linen = wool('oatPale', 0.92);
  const rows = 40;
  const at = (i: number, j: number): P3 => {
    const x = -hx * 0.8 + (i / rows) * hx * 1.6;
    const over = [-1.55, -1.3, -1.08, -1, -0.5, 0, 0.5, 1, 1.08, 1.3, 1.55][j] as number;
    const side = Math.sign(over);
    const past = Math.max(0, Math.abs(over) - 1);
    const fold = Math.sin(x * 9 + side) * 0.5 + 0.5 * Math.sin(x * 21 + 2 * side);
    return [x + fold * past * 0.05, high + 0.004 - (past > 0 ? past * 0.62 : 0), side * Math.min(1, Math.abs(over)) * (hz + 0.012) + side * past * 0.09 * (1 + fold)];
  };
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < 10; j++) {
      const four: [P3, P3, P3, P3] = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)];
      const n: P3 = j < 3 ? [Math.sin(four[0][0] * 9) * 0.35, 0.12, -1] : j > 6 ? [-Math.sin(four[0][0] * 9) * 0.35, 0.12, 1] : UP;
      quad(into, four, n, { ...linen, way: [1, 0, 0] }, { tone: 1 + 0.08 * Math.sin(four[0][0] * 9 + j), shade: j < 3 || j > 6 ? 0.8 : 0.95 });
      if (j < 3 || j > 6) quad(into, [...four].reverse() as [P3, P3, P3, P3], [-n[0], 0, -n[2]], linen, { shade: 0.5 });
    }
  // One loaf each, and two for whoever's carrying the tongue.
  for (let i = 0; i < 10; i++) loaf(into, [-1.18 + (i % 5) * 0.3 + span(i, -0.03, 0.03), high + 0.006 + (i > 7 ? 0.12 : 0), i > 7 ? -0.05 : i < 5 ? -0.2 : 0.12], span(i + 7, -0.35, 0.35) + 0.3, i + 30);
  thrown(into, [[0, 0], [0.17, 0], [0.18, 0.05], [0.17, 0.12], [0, 0.125]], { ...rock('goldPale', 0.62), layer: 'clay', scale: 2, rough: 0.7 }, { seed: 5, turn: ([x, y, z]) => [0.45 + x, high + 0.01 + y, -0.17 + z], sides: 20 });
  jug(into, [0.28, high + 0.008, 0.18], 0.3, pot('slate', 0.9), 2.2, 4);
  jug(into, [-1.05, high + 0.008, 0.3], 0.26, pot('rust', 0.95), 0.4, 6);
  for (let i = 0; i < 5; i++) thrown(into, [[0, 0], [0.034, 0], [0.042, 0.05], [0.04, 0.09], [0.034, 0.085], [0, 0.03]], pot(i % 2 ? 'oat' : 'stone', 0.95), { seed: i, sides: 12, fine: 2, turn: ([x, y, z]) => [-0.3 + i * 0.13 + span(i, -0.02, 0.02) + x, high + 0.008 + y, 0.3 + span(i + 5, -0.03, 0.03) + z] });
  bowl(into, [0.02, high + 0.004, -0.24], 0.12, pot('stonePale', 0.9), wool('oatPale', 0.95), 3);
  // Whoever had this place has already started.
  loaf(into, [0.72, high + 0.006, 0.2], 1.2, 44);
};

/** What there is in it is what everybody has got in their cups. */
export const hogshead: Thin = (into, plain) => {
  const outline = [[0, 0], [0.3, 0], [0.325, 0.12], [0.36, 0.46], [0.325, 0.8], [0.3, 0.92], [0.285, 0.9], [0, 0.875]] as const;
  thrown(into, outline, { ...timber('timber', 0.74) }, { sides: plain ? 8 : 26, fine: plain ? 1 : 3, seed: 4, wonky: 0.012, plain, tone: (_u, a) => 0.86 + 0.28 * hash(Math.floor((a / TAU) * 15) + 3) });
  if (plain) return;
  for (const [y, r] of [[0.1, 0.323], [0.28, 0.348], [0.64, 0.348], [0.82, 0.322]] as const) pole(into, (u) => [Math.cos(u * TAU) * r, y, Math.sin(u * TAU) * r], () => 0.014, metal('ironWorn', 0.85), 0, { sides: 4, steps: 24 });
  pole(into, through([[0, 0.24, 0.33], [0, 0.23, 0.44]]), () => 0.02, SAWN, 0, { sides: 6, steps: 2 });
  pole(into, through([[0, 0.23, 0.42], [0, 0.31, 0.42]]), () => 0.013, SAWN, 0, { sides: 5, steps: 2 });
};

/** Somewhere to sit and knit, along x. */
export const settle: Thin = (into, plain) => {
  const [hx, high] = [0.78, 0.44];
  if (plain) return crate(into, -hx, hx, 0, high, -0.18, 0.18);
  board(into, [-hx, high - 0.035, 0], [hx, high - 0.03, 0], [0, 0, 1], 0.38, 0.07, GREY, { seed: 15, steps: 6 });
  // Two stones that were already there. It was the plank that was brought.
  for (const m of [-1, 1]) cobble(into, [m * 0.52, 0.06, 0], [0.17, 0.36, 0.19], rock('stone', 0.86), { cut: true, fine: true, seed: m + 9, turn: [0, m * 0.2, 0.02], moss: (p, n) => 0.5 * n[1] + noise3(p[0] * 5, p[1] * 5, p[2] * 5 + m) - 0.1 });
};

/** Four legs and a beam. There's not one nail in it. */
export const bellFrame: Thin = (into, plain) => {
  const [x, z, top] = [1.35, 0.72, 3.34];
  const oak = timber('timberPale', 0.66);
  const o = (seed: number): { seed: number; steps: number; plain: boolean } => ({ seed, steps: plain ? 1 : 6, plain });
  for (const m of [-1, 1]) {
    for (const k of [-1, 1]) board(into, [m * x, -0.4, k * z], [m * (x - 0.16), top + 0.06, k * 0.07], [1, 0, 0], 0.2, 0.2, tinted(oak, span(m * 3 + k + 9, 0.9, 1.1)), o(m * 5 + k));
    board(into, [m * (x - 0.055), 1.15, -0.62], [m * (x - 0.055), 1.17, 0.62], [0, 1, 0], 0.17, 0.12, oak, o(m + 21));
    // Up from the legs to the beam, to stop it going the way it wanted to.
    board(into, [m * (x - 0.1), 2.35, 0], [m * 0.66, top - 0.02, 0], [0, 0, 1], 0.13, 0.13, oak, o(m + 31));
  }
  board(into, [-x - 0.35, top + 0.08, 0], [x + 0.35, top + 0.09, 0], [0, 0, 1], 0.27, 0.27, tinted(oak, 0.94), o(41));
  if (plain) return;
  for (const m of [-1, 1]) {
    // Pegs, and the wedges that hold the pegs.
    for (const [y, d] of [[top + 0.05, 0.15], [1.16, 0.5], [1.16, -0.5]] as const) {
      const p: P3 = [m * (x - 0.02), y, d];
      pole(into, through([[p[0] + m * 0.02, y, d], [p[0] + m * 0.15, y, d]]), () => 0.028, SAWN, 0, { sides: 8, steps: 2 });
      coin(into, [p[0] + m * 0.151, y, d], [m, 0, 0], 0.027, SAWN, 0, 8);
    }
    for (let i = 0; i < 4; i++) cord(into, (u) => [m * (x - 0.17) + (i - 1.5) * 0.034 + 0.012 * Math.sin(u * TAU), top + 0.08 + Math.cos(u * TAU) * 0.172, Math.sin(u * TAU) * 0.172], 0.016, ROPE, 0, { turns: 16, steps: 20, sides: 5 });
  }
  // The iron that goes through it, and the rope the bell hangs in until somebody trusts the iron.
  for (const s of [-0.12, 0.12]) pole(into, through([[s, top - 0.05, 0.16], [s, top - 0.24, 0.12], [s * 0.6, top - 0.36, 0.0], [s, top - 0.24, -0.12], [s, top - 0.05, -0.16]]), () => 0.022, IRON, 0, { sides: 6, steps: 12 });
  // Corn, tied on for luck, at both ends.
  for (const m of [-1, 1])
    for (let i = 0; i < 26; i++) {
      const a = span(i + m * 40, -0.55, 0.55);
      const l = span(i + 60 + m, 0.28, 0.5);
      const c: P3 = [m * (x + 0.3), top - 0.08, 0.15];
      straw(into, [c, [c[0] + Math.sin(a) * l * 0.5, c[1] - l * 0.5, c[2] + 0.05], [c[0] + Math.sin(a) * l * 1.1, c[1] - l, c[2] + 0.03 + 0.05 * Math.cos(a * 3)]], [Math.sin(a), 0.1, 1], 0.026, straws('hay', 0.95), span(i, 0.8, 1.2), { foot: 0.6, end: i % 3 ? 0.3 : 1.7 });
    }
};
/** The bell, with its mouth where the middle of nought is. */
export const BRONZE: Skin = { ...metal('goldDeep', 0.98), color: mixTint('goldDeep', 'mossDark', 0.34, 0.86), rough: 0.33 };
export const BELL_WIDE = 0.56;
export const theBell: Thin = (into, plain) => {
  bell(into, [0, 0, 0], BELL_WIDE, BRONZE, 4, 0, plain);
  if (plain) return;
  // Ribbons, from the loops, because Teasel said there had to be. They have been kept off the writing.
  for (let i = 0; i < 6; i++) {
    const m = i % 2 ? 1 : -1;
    const a = (m > 0 ? 0 : Math.PI) + (Math.floor(i / 2) - 1) * 0.42;
    const c = [wool('rust', 1.15), wool('oatPale', 1), wool('slate', 1.2), wool('stubble', 1.05), wool('madder', 0.8), wool('oat', 0.95)][i] as Skin;
    const long = [0.34, 0.5, 0.56, 0.3, 0.42, 0.6][i] as number;
    const p = (r: number, y: number, by = 0): P3 => [Math.cos(a + by) * r, y, Math.sin(a + by) * r];
    ribbon(into, [p(0.03, 1.03), p(0.13, 1.0), p(0.3, 0.9), p(0.385, 0.76, 0.03), p(0.42, 0.76 - long * 0.45, 0.07 * m), p(0.475, 0.76 - long * 0.8, -0.03), p(0.52, 0.76 - long, 0.1 * m)], 0.034, c, (1.1 + 0.5 * i) * m, [Math.cos(a), 0.6, Math.sin(a)]);
  }
};
/** It got as far as the first field. It hasn't had anything on it since. */
export const fellBell: Thin = (into, plain) => bell(into, [0, 0, 0], BELL_WIDE, { ...BRONZE, color: mixTint('goldDeep', 'mossDark', 0.42, 0.72), rough: 0.5 }, 4, 0, plain);
/** Flat, where it lies against anything; and after that it does what it likes. */
function ribbon(into: Skinned, pts: readonly P3[], wide: number, skin: Skin, twist: number, out: P3): void {
  const line = through(pts);
  const n = 24;
  const [a, b]: [P3[], P3[]] = [[], []];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const [c, p, q] = [line(u), line(Math.max(0, u - 0.02)), line(Math.min(1, u + 0.02))];
    const t: P3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const x: P3 = [t[1] * out[2] - t[2] * out[1], t[2] * out[0] - t[0] * out[2], t[0] * out[1] - t[1] * out[0]];
    const l = Math.hypot(...x) || 1;
    const y: P3 = [x[1] * t[2] - x[2] * t[1], x[2] * t[0] - x[0] * t[2], x[0] * t[1] - x[1] * t[0]];
    const m = Math.hypot(...y) || 1;
    const by = twist * Math.max(0, (u - 0.42) / 0.58) ** 1.3;
    const [s, k] = [Math.sin(by) / m, Math.cos(by) / l];
    const w = (wide / 2) * Math.min(1, 0.5 + u * 4);
    const d = [0, 1, 2].map((j) => ((x[j as 0] as number) * k + (y[j as 0] as number) * s) * w) as unknown as P3;
    a.push([c[0] + d[0], c[1] + d[1], c[2] + d[2]]);
    b.push([c[0] - d[0], c[1] - d[1], c[2] - d[2]]);
  }
  for (const rows of [[a, b], [b, a]]) sheet(into, rows, skin);
}
/** How far up the bell the writing goes, how tall it is, and how far out the bell is there. */
export const WRITTEN = { y: 0.655 * BELL_WIDE + 0.03, high: 0.36 * BELL_WIDE - 0.075, out: (y: number): number => mix(0.735, 0.632, Math.min(1, Math.max(0, (y / BELL_WIDE - 0.655) / 0.375))) * BELL_WIDE } as const;

/** Oak, with a thin end and a thick one. The thin end is towards z. */
export const wedge: Thin = (into, plain) => {
  if (plain) return crate(into, -0.09, 0.09, -0.05, 0.14, -0.05, 0.8);
  const p = (x: number, y: number, z: number): P3 => [x, y, z];
  const [a, b, t] = [0.095, 0.075, 0.2];
  const s = { ...SAWN, way: [0, 0, 1] as P3 };
  quad(into, [p(-b, 0.02, 0.84), p(b, 0.02, 0.84), p(a, t, 0), p(-a, t, 0)], [0, 0.98, 0.21], s, { shade: 1 });
  quad(into, [p(a, -0.08, 0), p(-a, -0.08, 0), p(-a, t, 0), p(a, t, 0)], [0, 0, -1], { ...timber('raffiaPale', 0.7) }, { shade: 0.95 });
  quad(into, [p(a, -0.08, 0), p(a, t, 0), p(b, 0.02, 0.84), p(b, -0.08, 0.84)], [1, 0, 0.02], s, { shade: 0.9 });
  quad(into, [p(-a, t, 0), p(-a, -0.08, 0), p(-b, -0.08, 0.84), p(-b, 0.02, 0.84)], [-1, 0, 0.02], s, { shade: 0.9 });
};

// ---------------------------------------------------------------- the way out

/** Two posts and a board over the top of them, with room on it for something to be written. */
export const homeGate: Thin = (into, plain) => {
  const x = GATE.half + 0.12;
  const oak = timber('timberPale', 0.68);
  for (const m of [-1, 1]) {
    pole(into, through([[m * x, -0.6, 0], [m * x, 1.2, 0.01], [m * (x + 0.03), 2.86, 0]]), (u) => 0.155 - 0.03 * u, oak, 0, { sides: plain ? 6 : 12, steps: plain ? 2 : 9, plain, seed: m + 4 });
    if (plain) continue;
    thrown(into, [[0.135, 0], [0.17, 0.02], [0.16, 0.08], [0.07, 0.16], [0, 0.17]], tinted(oak, 0.9), { turn: ([a, y, c]) => [m * (x + 0.03) + a, 2.84 + y, c], sides: 12, seed: m });
    // Stones round the foot of each, that the cart has hit.
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + m;
      cobble(into, [m * x + Math.cos(a) * 0.29, 0.05, Math.sin(a) * 0.29], [span(i + 1600 + m, 0.1, 0.17), span(i + 1610, 0.09, 0.16), span(i + 1620, 0.1, 0.15)], tinted(RIVER, span(i + 1630 + m, 0.7, 1.15)), { seed: i + m * 9, turn: [0, a, span(i, -0.2, 0.2)], deep: 0.5 });
    }
  }
  if (plain) return crate(into, -x - 0.1, x + 0.1, NAME_BOARD.y0, NAME_BOARD.y1, -0.03, 0.03);
  // The board, which has been painted over more than once.
  const { y0, y1 } = NAME_BOARD;
  for (let i = 0; i < 3; i++) {
    const y = mix(y0, y1, (i + 0.5) / 3);
    board(into, [-x - 0.16 + span(i, -0.05, 0.05), y, 0], [x + 0.16 + span(i + 5, -0.05, 0.05), y + 0.012, 0], [0, 1, 0], (y1 - y0) / 3 - 0.006, 0.055, tinted(timber('bark', 1.05), span(i + 3, 0.9, 1.1)), { seed: i + 81, steps: 6 });
  }
  for (const m of [-1, 1]) for (let i = 0; i < 3; i++) cord(into, (u) => [m * (x + 0.02) + 0.15 * Math.sin(u * TAU), mix(y0, y1, 0.3 + i * 0.2) + 0.012 * Math.sin(u * TAU), 0.15 * Math.cos(u * TAU)], 0.015, ROPE, 0, { turns: 14, steps: 18, sides: 5 });
  // And a lamp, for whoever is late.
  pole(into, through([[x + 0.1, 2.2, 0.06], [x + 0.2, 2.3, 0.3], [x + 0.18, 2.2, 0.42]]), () => 0.012, IRON, 0, { sides: 5, steps: 8 });
};
export const NAME_BOARD = { y0: 2.28, y1: 2.74 } as const;

/** Little flags, on a string, from here to there. Everything in the rag bag is in it. */
export const bunting = (into: Skinned, a: P3, b: P3, sag: number, seed: number): void => {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const at = (u: number): P3 => [mix(a[0], b[0], u), mix(a[1], b[1], u) - sag * 4 * u * (1 - u), mix(a[2], b[2], u)];
  pole(into, at, () => 0.0085, ROPE, 0, { sides: 4, steps: Math.ceil(long * 1.6) });
  const n = Math.floor(long / 0.42);
  const rags = [wool('rust', 1.15), wool('oatPale', 1), wool('slate', 1.15), wool('stubble', 1.05), wool('oat', 0.95), wool('sage', 1), wool('rust', 0.9)];
  const [dx, dz] = [(b[0] - a[0]) / long, (b[2] - a[2]) / long];
  for (let i = 0; i < n; i++) {
    const p = at((i + 0.5) / n);
    const k = seed * 31 + i;
    const w = span(k, 0.1, 0.15);
    const h = span(k + 7, 0.2, 0.31);
    const lift = span(k + 9, -0.02, 0.1);
    const s = rags[Math.floor(hash(k + 5) * rags.length)] as Skin;
    straw(into, [[p[0], p[1] + 0.004, p[2]], [p[0] + dz * lift * 0.4, p[1] - h * 0.5, p[2] - dx * lift * 0.4], [p[0] + dz * lift, p[1] - h, p[2] - dx * lift]], [-dz, 0, dx], w * 2, { ...s, way: [dx, 0, dz] }, span(k + 3, 0.85, 1.12), { foot: 1, end: hash(k + 11) > 0.5 ? 0.08 : 0.8 });
  }
};
/** All of it, made where it hangs: over the green, from house to house. */
export const flags: Thin = (into, plain) => {
  if (plain) return;
  const b = BELL;
  bunting(into, [4.0, 2.62, -6.5], [b.x + 1.45, 3.5, b.z - 0.4], 0.34, 1);
  bunting(into, [b.x - 1.4, 3.5, b.z + 0.3], [-13.0, 2.4, -6.0], 0.3, 2);
  bunting(into, [b.x + 1.2, 3.5, b.z + 0.7], [-6.4, 2.4, 10.7], 0.5, 3);
  bunting(into, [4.2, 2.62, -6.5], [4.0, 2.65, 9.8], 0.75, 4);
  bunting(into, [b.x - 1.3, 3.46, b.z + 0.8], [GATE.x + 0.3, 2.9, GATE.z - 1.3], 0.4, 5);
};

// ---------------------------------------------------------------- the orchard

/** What an apple tree is before it has any apples. */
export function appleCrown(kind: number): Lump[] {
  const leaf: Skin = { ...felted('moss'), color: mixTint('moss', 'stubbleDark', kind ? 0.42 : 0.24, kind ? 0.62 : 0.66) };
  const l: Lump[] = [];
  const n = kind ? 5 : 6;
  for (let i = 0; i < n + 2; i++) {
    const s = i + kind * 40 + 2100;
    const up = i >= n;
    const a = (i / n) * TAU + span(s, -0.25, 0.25);
    const d = up ? 0.35 : span(s + 3, 0.72, 1.12);
    const r = span(s + 7, 0.52, 0.76);
    l.push(lump(rough(egg([Math.cos(a) * d, (up ? 2.62 : 2.02) + span(s + 5, -0.16, 0.2), Math.sin(a) * d], [r, r * 0.74, r]), (x, y, z) => noise3(x * 2.6 + s, y * 2.6, z * 2.6) * 0.12), 0, tinted(leaf, span(s + 9, 0.76, 1.2)), 0.08));
  }
  return l;
}

const BLUSH: Skin = { ...rock('madderBright', 1.0), layer: 'clay', scale: 2, rough: 0.32 };
/** One apple, about as well as an apple needs to be done from the ground. */
const apple = (into: Skinned, c: P3, r: number, seed: number, near = false): void => {
  const skin = tinted(BLUSH, span(seed, 0.72, 1.15), 0.02);
  thrown(into, near ? [[0, -0.8], [0.55, -0.85], [0.98, -0.2], [0.98, 0.32], [0.55, 0.82], [0.12, 0.66], [0, 0.62]] : [[0, -0.86], [0.7, -0.72], [1, -0.05], [0.74, 0.66], [0, 0.7]], skin, { seed, sides: near ? 11 : 7, fine: near ? 2 : 1, wonky: 0.05, turn: ([x, y, z]) => [c[0] + x * r, c[1] + y * r, c[2] + z * r], tone: (u, a) => 1 - 0.4 * Math.max(0, u - 0.6) + 0.12 * Math.sin(a) });
  if (near) pole(into, through([[c[0], c[1] + r * 0.6, c[2]], [c[0] + r * 0.2, c[1] + r * 1.35, c[2]]]), () => r * 0.07, DARK, 0, { sides: 4, steps: 2 });
};

export const appleTree = (kind: number): Thin => (into, plain) => {
  const crown = into.position.length / 3;
  const bark = timber('bark', 0.62);
  const lean = kind ? -0.3 : 0.24;
  pole(into, through([[lean * 0.6, -0.9, 0], [0, 0, 0], [lean, 0.72, 0.06], [lean * 0.4, 1.35, -0.04]]), (u) => 0.13 + 0.16 * Math.exp(-Math.abs(u - 0.38) * 11), bark, 0, { sides: plain ? 5 : 11, steps: plain ? 3 : 18, plain, seed: kind * 3 + 1 });
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26 + kind;
    pole(into, through([[lean * 0.6, 1.05 + i * 0.05, 0], [lean * 0.4 + Math.cos(a) * 0.4, 1.42, Math.sin(a) * 0.4], [Math.cos(a) * 0.95, 1.86, Math.sin(a) * 0.95]]), (u) => 0.085 - 0.05 * u, bark, 0, { sides: 5, steps: plain ? 2 : 5, plain, seed: i });
  }
  if (plain) return;
  const many = 420;
  for (let i = 0; i < many; i++) {
    const k = i * 9 + kind * 4001 + 7000;
    const v = Math.min(crown - 1, Math.floor(((i + hash(k)) / many) * crown));
    const p = [0, 1, 2].map((o) => into.position[v * 3 + o]) as unknown as P3;
    const n = [0, 1, 2].map((o) => into.normal[v * 3 + o]) as unknown as P3;
    if (n[1] < -0.75) continue;
    const l = Math.hypot(n[0], n[2]) || 1;
    const aside = span(k + 1, -0.9, 0.9);
    const d: P3 = [(-n[2] / l) * aside, -1, (n[0] / l) * aside];
    const into_ = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
    const t = [d[0] - n[0] * into_, d[1] - n[1] * into_, d[2] - n[2] * into_];
    const tl = Math.hypot(...t) || 1;
    const long = span(k + 2, 0.2, 0.36) / tl;
    const lift = span(k + 5, 0.03, 0.1);
    straw(into, [[p[0] - n[0] * 0.02, p[1] - n[1] * 0.02, p[2] - n[2] * 0.02], [p[0] + (t[0] as number) * long * 0.5 + n[0] * lift * 0.7, p[1] + (t[1] as number) * long * 0.5 + n[1] * lift * 0.7, p[2] + (t[2] as number) * long * 0.5 + n[2] * lift * 0.7], [p[0] + (t[0] as number) * long + n[0] * lift, p[1] + (t[1] as number) * long + n[1] * lift, p[2] + (t[2] as number) * long + n[2] * lift]], n, span(k + 3, 0.1, 0.16), felted(hash(k + 6) > 0.86 ? 'stubble' : 'moss', kind ? 0.95 : 1.05), span(k + 7, 0.65, 1.3), { foot: 0.35, end: 0.2 });
  }
  // And there they are.
  for (let i = 0; i < 46; i++) {
    const k = i * 13 + kind * 900 + 8000;
    const v = Math.min(crown - 1, Math.floor(((i + hash(k)) / 46) * crown));
    const [px, py, pz] = [0, 1, 2].map((o) => into.position[v * 3 + o]) as unknown as P3;
    const [nx, ny, nz] = [0, 1, 2].map((o) => into.normal[v * 3 + o]) as unknown as P3;
    if (ny > 0.72) continue;
    apple(into, [px + nx * 0.055, py + ny * 0.05 - 0.02, pz + nz * 0.055], span(k + 1, 0.062, 0.085), k);
  }
  for (let i = 0; i < 5; i++) {
    const a = i * 2.2 + kind * 1.7;
    const d = span(i + kind * 7 + 8800, 0.6, 1.7);
    apple(into, [Math.cos(a) * d, 0.04, Math.sin(a) * d], 0.062, i + 40);
  }
};

/** It leans back, away from z. Nine rungs, and she is on the sixth. */
export const ladder: Thin = (into, plain) => {
  const at = (x: number, u: number): P3 => [x * (1 - 0.18 * u), u * 3.0, 0.46 - u * 1.15];
  for (const m of [-1, 1]) pole(into, (u) => at(m * 0.23, u), (u) => 0.034 - 0.006 * u, GREY, 0, { sides: plain ? 4 : 7, steps: 6, plain, seed: m });
  for (let i = 0; i < 9; i++) {
    const u = 0.08 + i * 0.105;
    const [a, b] = [at(-0.27, u), at(0.27, u)];
    pole(into, through([a, b]), () => 0.019, SAWN, 0, { sides: plain ? 3 : 6, steps: 2, plain, seed: i });
  }
};

/** As many as she could get in it. */
export const basket: Thin = (into, plain) => {
  const [r, high] = [0.25, 0.25];
  const wide = (u: number): number => r * (0.78 + 0.24 * u);
  if (plain) return thrown(into, [[0, 0], [r * 0.78, 0], [r, high], [0, high + 0.08]], RIVER, { plain, sides: 7, fine: 1 });
  const withy = straws('raffia', 0.8);
  for (let i = 0; i < 9; i++) {
    const u = (i + 0.5) / 9;
    pole(into, (a) => [Math.cos(a * TAU) * (wide(u) + 0.006 * Math.sin(a * TAU * 12 + i * Math.PI)), u * high, Math.sin(a * TAU) * (wide(u) + 0.006 * Math.sin(a * TAU * 12 + i * Math.PI))], () => 0.0165, tinted(withy, span(i, 0.8, 1.15)), 0, { sides: 5, steps: 30, seed: i });
  }
  cord(into, (u) => [Math.cos(u * TAU) * r * 1.03, high + 0.01, Math.sin(u * TAU) * r * 1.03], 0.021, straws('raffiaDark', 1.0), 0, { turns: 16, steps: 30, sides: 5 });
  cord(into, (u) => [0, high + Math.sin(u * Math.PI) * 0.25, Math.cos(u * Math.PI) * r * 1.0], 0.017, straws('raffiaDark', 1.0), 0, { turns: 14, steps: 20, sides: 5 });
  coin(into, [0, high * 0.7, 0], UP, r * 0.96, rock('earthDark', 0.5), 0, 12);
  for (let i = 0; i < 19; i++) {
    const a = i * 2.4;
    const d = r * 0.82 * Math.sqrt((i + 0.4) / 19);
    apple(into, [Math.cos(a) * d, high * 0.78 + 0.095 * (1 - (d / r) ** 2) + span(i, 0, 0.02), Math.sin(a) * d], span(i + 3, 0.056, 0.068), i + 12, true);
  }
};

// ---------------------------------------------------------------- Dorothy

/** She has been picked up before, and knows what it is for. Facing along z, with her feet at nought. */
export const hen = (flapping: boolean): Thin => (into, plain) => {
  const gold: Skin = { ...straws('ginger', 0.82), scale: 5, rough: 0.9, fuzz: 0.6 };
  const dark: Skin = { ...straws('bark', 0.9), scale: 5, rough: 0.8, fuzz: 0.4 };
  const red: Skin = { ...leather('madderBright', 1.05), rough: 0.5 };
  const s = 1.12;
  const p = (x: number, y: number, z: number): P3 => [x * s, y * s, z * s];
  const line = through([p(0, 0.2, -0.17), p(0, 0.19, -0.06), p(0, 0.19, 0.06), p(0, 0.27, 0.13), p(0, 0.35, 0.145), p(0, 0.375, 0.16)]);
  const fat = (u: number): number => s * (0.115 * Math.sin(Math.min(1, u * 1.55) * Math.PI) ** 0.62 * (u < 0.6 ? 1 : Math.max(0, 1 - (u - 0.6) * 2.4)) + 0.032 + (u > 0.86 ? 0.006 : 0));
  pole(into, line, fat, gold, 0, { sides: plain ? 7 : 14, steps: plain ? 6 : 18, plain, seed: 3 });
  if (plain) return;
  // Feathers: a row at a time from the tail, each over the next.
  for (let i = 0; i < 150; i++) {
    const u = 0.1 + 0.78 * (i / 150);
    const a = i * 2.39996;
    const c = line(u);
    const [cs, sn] = [Math.cos(a), Math.sin(a)];
    const r = fat(u) * 1.0;
    const steep = u > 0.6 ? 1 : 0;
    const at: P3 = [c[0] + cs * r, c[1] + sn * r * (steep ? 0.4 : 1), c[2] + (steep ? sn * r : 0)];
    const n: P3 = [cs, steep ? 0.2 : sn, steep ? sn : 0.1];
    const long = span(i, 0.055, 0.085) * s;
    const back: P3 = steep ? [0, -1, -0.15] : [0, -0.25, -1];
    straw(into, [at, [at[0] + back[0] * long * 0.5 + n[0] * 0.012, at[1] + back[1] * long * 0.5 + n[1] * 0.012, at[2] + back[2] * long * 0.5 + n[2] * 0.012], [at[0] + back[0] * long + n[0] * 0.012, at[1] + back[1] * long + n[1] * 0.012, at[2] + back[2] * long + n[2] * 0.012]], n, 0.034 * s, i % 5 === 0 ? dark : gold, span(i + 50, 0.78, 1.25), { foot: 0.6, end: 0.55 });
  }
  // A tail that is held as high as it will go.
  for (let i = 0; i < 9; i++) {
    const a = (i - 4) * 0.2;
    const c = p(0, 0.24, -0.16);
    straw(into, [c, [c[0] + Math.sin(a) * 0.07, c[1] + 0.09, c[2] - 0.07], [c[0] + Math.sin(a) * 0.14, c[1] + 0.17 - Math.abs(a) * 0.05, c[2] - 0.1]], [Math.sin(a), 0.2, -1], 0.045, i % 2 ? dark : tinted(gold, 0.8), span(i, 0.8, 1.2), { foot: 0.5, end: 0.6 });
  }
  for (const m of [-1, 1]) {
    // Wings: shut, or as far out as they go, which isn't far enough.
    for (let i = 0; i < 9; i++) {
      const u = i / 8;
      if (flapping) {
        const c = p(m * 0.09, 0.27, 0.06 - u * 0.12);
        const l = (0.2 + 0.09 * Math.sin(u * 2.6)) * s;
        straw(into, [c, [c[0] + m * l * 0.55, c[1] + 0.075 - u * 0.02, c[2] - 0.02 - u * 0.05], [c[0] + m * l, c[1] + 0.05 - u * 0.05, c[2] - 0.03 - u * 0.13]], [0, 1, 0.1], 0.05, i % 3 ? gold : dark, span(i + 80, 0.8, 1.2), { foot: 0.55, end: 0.6 });
      } else {
        const c = p(m * (0.108 + 0.012 * Math.sin(u * 3)), 0.245 - u * 0.05, 0.05);
        straw(into, [c, [c[0] + m * 0.014, c[1] - 0.012, c[2] - 0.09], [c[0], c[1] - 0.012 + u * 0.01, c[2] - 0.17 - 0.02 * Math.sin(u * 5)]], [m, 0.3, 0], 0.042, i % 3 ? gold : dark, span(i + 80, 0.8, 1.2), { foot: 0.5, end: 0.5 });
      }
    }
    pole(into, through([p(m * 0.045, 0.12, 0.01), p(m * 0.05, 0.06, 0.025), p(m * 0.05, 0.006, 0.012)]), () => 0.0085, leather('gold', 0.8), 0, { sides: 5, steps: 5 });
    if (!flapping || m > 0) for (const a of [-0.55, 0, 0.55]) pole(into, through([p(m * 0.05, 0.008, 0.012), p(m * 0.05 + Math.sin(a) * 0.055, 0.005, 0.012 + Math.cos(a) * 0.06)]), (u) => 0.008 * (1 - 0.5 * u), leather('gold', 0.8), 0, { sides: 4, steps: 2 });
    thrown(into, [[0, 0], [0.011, 0.002], [0.008, 0.008], [0, 0.0095]], { ...leather('black', 0.5), rough: 0.1 }, { turn: ([x, y, z]) => [m * (0.036 * s + y), 0.385 * s + x, 0.165 * s + z], sides: 8, fine: 2 });
    pole(into, through([p(m * 0.012, 0.352, 0.198), p(m * 0.014, 0.318, 0.196)]), (u) => 0.007 + 0.006 * u, red, 0, { sides: 6, steps: 3 });
  }
  pole(into, through([p(0, 0.375, 0.185), p(0, 0.366, 0.228)]), (u) => 0.016 * (1 - u) + 0.002, leather('goldPale', 0.9), 0, { sides: 6, steps: 3 });
  for (let i = 0; i < 5; i++) pole(into, through([p(0, 0.395, 0.185 - i * 0.017), p(0, 0.435 + 0.012 * Math.sin(i * 0.8 + 0.6), 0.183 - i * 0.021)]), (u) => 0.0105 * (1 - 0.55 * u), red, 0, { sides: 6, steps: 3 });
};

// ---------------------------------------------------------------- the water

const TAR = timber('black', 1.7);

/** Along z, with its deck where the deck is and its feet in the mud. `out` is the end that is over the water. */
const jettyOf = (hx: number, hz: number, deck: number, seed: number, out: 1 | -1): Thin => (into, plain) => {
  if (plain) {
    crate(into, -hx, hx, deck - 0.1, deck, -hz, hz);
    for (const m of [-1, 1]) for (const z of [-hz + 0.3, 0, hz - 0.3]) crate(into, m * hx - 0.07, m * hx + 0.07, -2.4, deck, z - 0.07, z + 0.07);
    return;
  }
  const n = Math.round((hz * 2) / 0.21);
  for (let i = 0; i < n; i++) {
    const z = -hz + ((i + 0.5) / n) * hz * 2;
    board(into, [-hx + span(i + seed, -0.06, 0.06), deck - 0.025 + span(i + seed + 3, -0.01, 0.01), z], [hx + span(i + seed + 40, -0.06, 0.06), deck - 0.025 + span(i + seed + 7, -0.01, 0.01), z + span(i, -0.012, 0.012)], [0, 0, 1], (hz * 2) / n - 0.014, 0.05, tinted(GREY, span(i + seed + 80, 0.72, 1.2)), { seed: i + seed, steps: 4 });
  }
  for (const m of [-1, 1]) {
    board(into, [m * (hx - 0.12), deck - 0.11, -hz], [m * (hx - 0.12), deck - 0.11, hz], [0, 1, 0], 0.14, 0.1, DARK, { seed: m + seed, steps: 5 });
    for (const z of [-hz + 0.25, 0.05, hz - 0.25]) {
      const tall = Math.sign(z) === out && Math.abs(z) > 0.3 ? 0.95 : 0.12;
      pole(into, through([[m * (hx + 0.06), -2.6, z], [m * (hx + 0.05), 0, z], [m * (hx + 0.07), deck + tall, z + 0.02]]), (u) => 0.088 - 0.012 * u, tinted(OAK, 0.85), 0, { sides: 8, steps: 7, seed: z * 3 + m + seed });
      // Weed, as far up as the river ever comes.
      for (let i = 0; i < 9; i++) {
        const a = i * 0.7;
        straw(into, [[m * (hx + 0.05) + Math.cos(a) * 0.09, 0.09 + 0.05 * Math.sin(i * 3), z + Math.sin(a) * 0.09], [m * (hx + 0.05) + Math.cos(a) * 0.11, -0.05, z + Math.sin(a) * 0.11], [m * (hx + 0.05) + Math.cos(a) * 0.1, -0.2, z + Math.sin(a) * 0.1]], [Math.cos(a), 0, Math.sin(a)], 0.05, felted('mossDark', 0.9), span(i, 0.7, 1.1), { end: 0.3 });
      }
    }
  }
  // A coil, and an end that nobody has ever tied to anything.
  for (let i = 0; i < 4; i++) cord(into, (u) => [-hx * 0.5 + Math.cos(u * TAU) * (0.2 - i * 0.018), deck + 0.022 + i * 0.034, -out * hz * 0.35 + Math.sin(u * TAU) * (0.2 - i * 0.018)], 0.02, ROPE, 0, { turns: 18, steps: 22, sides: 5 });
};
export const jettyEast = jettyOf(JETTY.hx, JETTY.hz, JETTY.deck, 2300, 1);
export const jettyWest = jettyOf(JETTY_WEST.hx, JETTY_WEST.hz, JETTY_WEST.deck, 2400, -1);

/** Flat, tarred, and held on to by a rope. It goes along z, and the water comes up to nought. */
export const ferry: Thin = (into, plain) => {
  const { hx, hz, deck } = FERRY;
  const side = 0.24;
  // How far up the bottom of it comes, at either end.
  const under = (t: number): number => -0.34 + 0.5 * Math.max(0, Math.abs(t) - 0.6) ** 1.5 * 3.3;
  // It is narrower there too, and its sides come up: something has to get to the bank first.
  const wide = (t: number): number => 1 - 0.17 * Math.abs(t) ** 5;
  const rail = (t: number): number => deck + side + 0.2 * Math.abs(t) ** 3;
  if (plain) {
    crate(into, -hx, hx, -0.3, deck, -hz, hz);
    return;
  }
  const n = 16;
  for (let i = 0; i < n; i++) {
    const [a, b] = [-1 + (2 * i) / n, -1 + (2 * (i + 1)) / n];
    const [za, zb] = [a * hz * 1.05, b * hz * 1.05];
    for (const m of [-1, 1]) {
      const [xa, xb] = [m * (hx * wide(a) + 0.04), m * (hx * wide(b) + 0.04)];
      // Two strakes to a side, and the top one laps over the other.
      for (const [low, high, out, tone] of [[0, 0.56, 0, 0.8], [0.5, 1, 0.02, 1.15]] as const) {
        const at = (x: number, t: number, k: number): P3 => [x * (0.93 + 0.07 * k) + m * out, under(t) + (rail(t) - under(t)) * k, 0];
        const four = ([[xa, a, low, za], [xb, b, low, zb], [xb, b, high, zb], [xa, a, high, za]] as const).map(([x, t, k, z]): P3 => [at(x, t, k)[0], at(x, t, k)[1], z]) as [P3, P3, P3, P3];
        quad(into, m > 0 ? [four[1], four[0], four[3], four[2]] : four, [m, 0.05, 0], { ...TAR, way: [0, 0, 1] }, { tone: tone * span(i + m * 40 + out * 900, 0.86, 1.14), shade: 0.85 });
      }
      const inner: [P3, P3, P3, P3] = [[xb - m * 0.07, deck, zb], [xa - m * 0.07, deck, za], [xa - m * 0.07, rail(a), za], [xb - m * 0.07, rail(b), zb]];
      quad(into, m > 0 ? [inner[1], inner[0], inner[3], inner[2]] : inner, [-m, 0, 0], { ...tinted(GREY, 0.8), way: [0, 0, 1] }, { shade: 0.6 });
      board(into, [xa - m * 0.02, rail(a) + 0.015, za], [xb - m * 0.02, rail(b) + 0.015, zb], [1, 0, 0], 0.13, 0.05, tinted(OAK, span(Math.floor(i / 4) + m, 0.9, 1.1)), { seed: Math.floor(i / 4) + m, steps: 1 });
      // A rib every so often, for the inside to be held out by.
      if (i % 3 === 1) board(into, [xa - m * 0.1, deck - 0.02, (za + zb) / 2], [xa - m * 0.085, rail(a) - 0.01, (za + zb) / 2], [0, 0, 1], 0.07, 0.06, DARK, { seed: i + m, steps: 1 });
    }
    quad(into, [[-hx * wide(a), under(a), za], [hx * wide(a), under(a), za], [hx * wide(b), under(b), zb], [-hx * wide(b), under(b), zb]], [0, -1, 0], TAR, { tone: span(i + 90, 0.8, 1.2), shade: 0.7 });
    board(into, [-hx * wide(a) + 0.02, deck - 0.02 + span(i, -0.006, 0.006), (za + zb) / 2], [hx * wide(a) - 0.02, deck - 0.02, (za + zb) / 2], [0, 0, 1], (hz * 2.1) / n - 0.012, 0.045, tinted(GREY, span(i + 2500, 0.75, 1.2)), { seed: i + 2500, steps: 4 });
  }
  for (const m of [-1, 1]) {
    const w = hx * wide(1) + 0.03;
    board(into, [-w, rail(1) - 0.06, m * hz * 1.06], [w, rail(1) - 0.06, m * hz * 1.06], [0, 1, 0], 0.2, 0.08, OAK, { seed: m + 9, steps: 4 });
    for (let i = 0; i < 9; i++) {
      const [a, b] = [-w + (i / 9) * w * 2, -w + ((i + 1) / 9) * w * 2 - 0.012];
      const [low, high, z] = [under(1), rail(1) - 0.12, m * hz * 1.055];
      const end: [P3, P3, P3, P3] = [[a, low, z * 0.93], [b, low, z * 0.93], [b, high, z], [a, high, z]];
      quad(into, m > 0 ? end : [end[1], end[0], end[3], end[2]], [0, -0.25, m * 0.97], { ...TAR, way: [0, 1, 0] }, { tone: span(i + m * 60, 0.8, 1.25), shade: 0.8 });
    }
    // What the rope goes through, on the one side, so that the river can't have it.
    const z = m * (hz - 0.6);
    board(into, [-hx + 0.08, deck + 0.02, z], [-hx - 0.03, deck + 0.02, z], [0, 0, 1], 0.2, 0.09, OAK, { seed: 3, steps: 1 });
    pole(into, through([[-hx - 0.02, deck, z], [-hx - 0.02, deck + 1.06, z]]), () => 0.062, tinted(OAK, 1.1), 0, { sides: 8, steps: 4, seed: m });
    loop(into, (a) => [-hx - 0.02, deck + 1.02 + Math.cos(a) * 0.075, z + Math.sin(a) * 0.075], 0.022, false, 14);
  }
  // A seat across, a bucket, and somewhere to tie a goat.
  board(into, [-hx + 0.1, deck + 0.4, -hz + 0.42], [hx - 0.1, deck + 0.41, -hz + 0.42], [0, 0, 1], 0.28, 0.05, GREY, { seed: 12, steps: 4 });
  for (const m of [-1, 1]) board(into, [m * (hx - 0.25), deck, -hz + 0.42], [m * (hx - 0.25), deck + 0.38, -hz + 0.42], [0, 0, 1], 0.2, 0.05, DARK, { seed: m, steps: 1 });
  pole(into, through([[0.95, deck - 0.02, 0.62], [0.95, deck + 0.5, 0.6]]), () => 0.05, SAWN, 0, { sides: 7, steps: 3 });
  thrown(into, [[0.1, 0], [0.13, 0.22], [0.12, 0.215], [0.09, 0.03], [0, 0.03]], tinted(OAK, 0.95), { turn: ([x, y, z]) => [0.7 + x, deck + y, -1.25 + z], sides: 14, fine: 2 });
};

/** The rope it goes along, from one bank to the other, made where it hangs: along z, with its middle at nought. */
export const HAUL = { long: 25.6, x: -FERRY.hx - 0.02, high: FERRY.deck + 1.02 } as const;
export const ferryRope: Thin = (into, plain) => {
  if (plain) return;
  const h = HAUL.long / 2;
  cord(into, (u) => [HAUL.x, HAUL.high - 0.34 * (1 - (2 * u - 1) ** 2) * 0.12 + 0.02 * Math.sin(u * 40), mix(-h, h, u)], 0.02, straws('oatDark', 0.8), 0, { turns: 190, steps: 220, sides: 4 });
  for (const m of [-1, 1]) pole(into, through([[HAUL.x, -1.6, m * h], [HAUL.x, HAUL.high + 0.3, m * (h + 0.1)]]), (u) => 0.13 - 0.02 * u, OAK, 0, { sides: 9, steps: 6, seed: m });
};
