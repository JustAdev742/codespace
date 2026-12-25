// The end wall of a house that isn't there any more, seen from what used to be indoors. There is still paint
// on it: one colour for downstairs and another for up, a cold hearth, a door that goes nowhere, and a shelf
// with a jug that nobody came back for. The middle of it is bare, and wide enough for a shadow.

import { hash, noise3 } from '../render/noise.ts';
import { mixTint } from '../render/palette.ts';
import { STUB, STUBS, stubTop } from '../sim/bonfire.ts';
import { egg, lump, ring, rough, slab, smax, type Field, type Lump, type P3, type Skin } from './kit.ts';
import type { Skinned } from './mesh.ts';
import { felted, metal, rock, straws, timber } from './skins.ts';
import { straw } from './straw.ts';
import { board, cobble, pole, through } from './sweep.ts';

const span = (n: number, a: number, b: number): number => a + (b - a) * hash(n);
const worn = (f: Field, deep: number, tight: number, seed: number): Field => rough(f, (x, y, z) => noise3(x * tight + seed, y * tight, z * tight + seed) * deep);
/** Put on with a wide brush, every other spring. */
const clay = (s: Skin): Skin => ({ ...s, layer: 'brush', scale: 0.85, rough: 0.9, fuzz: 0.12 });

/** How high it still stands. */
export const edge = (x: number): number => 3.7 + (1 - Math.abs(x + 0.15) / 3.6) * 2.0 + noise3(x * 1.1, 3, 0) * 0.42;
/** Where the upstairs floor was. */
const FLOOR = 2.62;
const HEARTH = -2.1;
const DOOR = 2.35;
/** The face of the plaster. */
const FACE = 0.33;
/** Paint that is wearing off wears off gradually, and not a handful of clay at a time. */
const FAINT = 0.36;

/** `stones` are the courses it is built of, which other walls are built of too. */
export function gable(stones: Lump[]): Lump[] {
  const l = [...stones];
  const missing = (x: number, y: number): number => {
    // It has come off in sheets, but not from the middle, where the damp never got to it.
    const middle = Math.max(0, 1 - Math.hypot((x - 0.2) / 2.3, (y - 1.9) / 2.2));
    return noise3(x * 0.62 + 9, y * 0.66, 2) * 0.95 + noise3(x * 2.1, y * 2.3, 7) * 0.2 - 0.16 - middle * 0.9;
  };
  const plaster: Field = (x, y, z) => {
    const ragged = noise3(x * 2.7, y * 2.5, 7) * 0.12;
    const inside = Math.max(Math.abs(x) - 3.12 + ragged, y - edge(x) + 0.5 + ragged, 0.1 - y + ragged * 0.6, missing(x, y), 0.095 - Math.abs(y - FLOOR) + ragged * 0.3);
    return smax(Math.abs(z - 0.2) - (FACE - 0.2) - noise3(x * 3, y * 3, 1) * 0.01, inside, 0.03);
  };
  l.push(lump(plaster, 0, clay(rock('lime', 0.98)), 0.02));
  // Only what is flat against the wall: not the rubble in front of it, nor the stones round the hearth.
  const front = (z: number): number => (Math.abs(z - 0.32) - 0.05) * 7;
  const rubbed = (x: number, y: number, seed: number): number => noise3(x * 1.4 + seed, y * 1.4, 4) * 0.34 + noise3(x * 6, y * 5 + seed, 2) * 0.12;
  // Upstairs, somebody once chose blue. Downstairs is limewash, with a band of tar round the bottom to keep the wet out.
  l.push(lump((x, y, z) => (Math.max(FLOOR + 0.05 - y, front(z)) + 0.17 + rubbed(x, y, 3) * 0.62) * FAINT, 0, clay(rock('indigoPale', 1.2)), 0, { dab: true }));
  l.push(lump((x, y, z) => Math.min((Math.max((y - 0.98) * 1.4, front(z)) + 0.16 + rubbed(x, y, 8) * 0.55) * FAINT, 1), 0, clay({ ...rock('iron', 0.8), color: mixTint('iron', 'bark', 0.55, 0.92) }), 0, { dab: true }));
  // Where a picture hung.
  l.push(lump((x, y, z) => Math.max(Math.abs(x - 0.92) - 0.24, Math.abs(y - 3.42) - 0.31, front(z)), 0, clay(rock('indigoPale', 1.75)), 0, { dab: true }));

  // Round the corners, the beginnings of the two long walls, with the same paint on the inside of them.
  for (const w of STUBS) {
    const top = (z: number): number => stubTop(w, z) + noise3(z * 2.1, w.side * 5, 3) * 0.16;
    let n = 4000 + w.side * 400;
    for (let y = 0; y < w.high; ) {
      const h = span(n++, 0.2, 0.36);
      for (let z = 0.18 + span(n++, 0, 0.12); z < w.out; ) {
        const long = span(n++, 0.32, 0.72);
        const [cy, cz] = [y + h / 2, z + long / 2];
        z += long;
        if (cy + h * 0.3 > top(cz) || cz > w.out + 0.1) continue;
        const k = span(n++, 0.62, 1.18);
        l.push(lump(worn(slab([w.side * STUB.off + span(n++, -0.03, 0.03), cy, cz], [STUB.deep + span(n++, -0.04, 0.03), h / 2 - 0.004, long / 2 - 0.004], 0.09, [span(n++, -0.05, 0.05), span(n++, -0.05, 0.05), span(n++, -0.05, 0.05)]), 0.026, 5, n), 0, rock('stone', 0.95 * k), 0.012));
      }
      y += h;
    }
    const face = STUB.off - STUB.deep - 0.02;
    const ragged = (y: number, z: number): number => noise3(z * 2.7, y * 2.5, w.side * 7) * 0.14 + noise3(z * 0.9, y * 0.9, w.side * 3) * 0.2;
    l.push(lump((x, y, z) => smax(Math.abs(w.side * x - face - 0.06) - 0.09 - noise3(z * 3, y * 3, 1) * 0.01, Math.max(z - w.out + 0.42 + ragged(y, z), y - top(z) + 0.3 + ragged(y, z), 0.1 - y, 0.2 - z), 0.03), 0, clay(rock('lime', 0.98)), 0.02));
    l.push(lump((x, y, z) => Math.min((Math.max((y - 0.98) * 1.4, (Math.abs(w.side * x - face) - 0.06) * 7) + 0.16 + rubbed(z, y, 8) * 0.55) * FAINT, 1), 0, clay({ ...rock('iron', 0.8), color: mixTint('iron', 'bark', 0.55, 0.92) }), 0, { dab: true }));
    // What fell off the end of it, and has stayed there.
    for (let i = 0; i < 7; i++) {
      const k = 5000 + i + w.side * 60;
      const at: P3 = [w.side * STUB.off + ((i % 3) - 1) * 0.46 + span(k, -0.1, 0.1), 0.05, w.out + 0.14 + Math.floor(i / 3) * 0.4 + span(k + 9, -0.1, 0.12)];
      l.push(lump(worn(egg(at, [span(k + 1, 0.12, 0.25), span(k + 2, 0.1, 0.18), span(k + 3, 0.12, 0.19)], [0, i, 0]), 0.045, 6, k), 0, rock(i % 4 ? 'stone' : 'lime', span(k + 4, 0.62, 1.05)), 0.02));
    }
  }
  // The chimney: a breast up the outside, and what still stands of it above the roof.
  let n = 6100;
  for (let y = 0; y < 6.15; ) {
    const h = span(n++, 0.22, 0.36);
    const up = y + h / 2;
    // It draws in at the shoulders, where the upstairs begins.
    const wide = up < 2.5 ? 0.78 : up < 3.1 ? 0.78 - (up - 2.5) * 0.5 : 0.48;
    const [back, front] = up < 4.5 ? [-0.62, -0.1] : [-0.5, 0.22];
    for (let x = -wide; x < wide - 0.05; ) {
      const long = Math.min(span(n++, 0.3, 0.6), wide - x);
      const cx = HEARTH + x + long / 2;
      x += long;
      // The weather side of the top went first.
      if (up > 5.55 + 0.55 * (cx - HEARTH) + span(n++, -0.1, 0.1)) continue;
      l.push(lump(worn(slab([cx, up, (back + front) / 2 + span(n++, -0.03, 0.03)], [long / 2 - 0.003, h / 2 - 0.004, (front - back) / 2 + span(n++, -0.03, 0.03)], 0.08, [span(n++, -0.05, 0.05), span(n++, -0.05, 0.05), span(n++, -0.05, 0.05)]), 0.026, 5, n), 0, rock('stone', 0.95 * span(n++, 0.62, 1.12)), 0.012));
    }
    y += h;
  }
  // The hearth, and what went up the chimney and what didn't.
  l.push(lump(slab([HEARTH, 0.46, 0.4], [0.43, 0.52, 0.34], 0.05), 0, rock('black', 1.5), 0.02, { cut: true }));
  for (const m of [-1, 1]) l.push(lump(worn(slab([HEARTH + m * 0.56, 0.5, 0.36], [0.13, 0.52, 0.12], 0.04), 0.02, 5, m), 0, rock('stonePale', 0.82), 0.012));
  l.push(lump(worn(slab([HEARTH, 1.11, 0.38], [0.76, 0.13, 0.15], 0.05), 0.02, 5, 3), 0, rock('stonePale', 0.92), 0.012));
  l.push(lump(worn(slab([HEARTH + 0.03, 0.03, 0.74], [0.74, 0.06, 0.34], 0.04, [0, 0.05, 0.02]), 0.02, 4, 6), 0, rock('stone', 0.9), 0.02));
  l.push(lump((x, y, z) => Math.max(Math.abs(x - HEARTH) - 0.5, y - 1.05, z - 0.36), 0, rock('black', 1.7), 0, { dab: true }));
  l.push(
    lump(
      (x, y, z) => {
        const u = (y - 1.2) / 1.35;
        return Math.max(-0.4 + Math.abs(x - HEARTH - 0.12 * Math.sin(y * 3)) * 1.1 + Math.abs(u) * 0.42 + noise3(x * 3, y * 1.4, 5) * 0.3, 1.1 - y, front(z)) * FAINT + 0.02;
      },
      0,
      clay(rock('stoneDark', 0.8)),
      0,
      { dab: true },
    ),
  );
  // The doorway, with the door still shut in it.
  l.push(lump(slab([DOOR, 0.98, 0.42], [0.47, 1.02, 0.28], 0.03), 0, rock('black', 1.5), 0.02, { cut: true }));
  l.push(lump(worn(slab([DOOR, 0.02, 0.52], [0.62, 0.07, 0.26], 0.04, [0, -0.04, 0]), 0.02, 4, 9), 0, rock('stonePale', 0.8), 0.02));

  // The jug.
  const glaze: Skin = { ...rock('madder', 0.8), layer: 'clay', rough: 0.32, fuzz: 0 };
  l.push(lump(worn(egg([HEARTH + 0.34, 1.43, 0.47], [0.1, 0.13, 0.1]), 0.006, 12, 2), 0, glaze, 0.01));
  l.push(lump(ring([HEARTH + 0.34, 1.57, 0.47], 0.055, 0.055, 0.022), 0, glaze, 0.02));

  // Most of the rest of the house.
  for (let i = 0; i < 13; i++) {
    const x = span(i, -3.5, 3.5);
    if (Math.abs(x - DOOR) < 0.6 || Math.abs(x - HEARTH) < 0.7) continue;
    l.push(lump(worn(egg([x, 0.05, 0.48 + span(i + 4, 0, 0.62)], [span(i + 1, 0.13, 0.27), span(i + 2, 0.1, 0.18), 0.17], [0, i, 0]), 0.04, 5, i), 0, { ...rock(i % 4 ? 'stone' : 'lime', span(i, 0.62, 1.05)) }, 0.02));
  }
  // Damp has crept up it from the grass, and moss along the top.
  l.push(lump((x, y, z) => 0.16 + noise3(x * 1.7, y * 2.4, z * 2) * 0.42 + noise3(x * 5, y * 5, 3) * 0.1 + Math.max(0, y - 0.1) * 0.62 - Math.max(0, y - edge(x) + 0.38) * 0.9, 0, felted('moss', 0.7), 0, { dab: true }));
  return l;
}

/** Everything on it that was ever a tree, and what has come to live on top since. */
export function gableWood(into: Skinned, plain: boolean): void {
  const dark = timber('bark', 0.95);
  const oak = timber('timber', 0.85);
  const grey = timber('timberPale', 0.62);
  // The two outside rafters: one whole, and one that let go.
  const slope = (x: number): P3 => [x, 3.18 + (1 - Math.abs(x + 0.15) / 3.6) * 2.0, FACE + 0.02];
  board(into, slope(-3.2), slope(-0.12), [0, 1, 0], 0.17, 0.12, dark, { plain, seed: 4, steps: 7 });
  board(into, slope(0.0), slope(1.35), [0, 1, 0], 0.17, 0.12, dark, { plain, seed: 9, steps: 4 });
  board(into, [1.32, 4.38, FACE + 0.06], [1.95, 3.42, FACE + 0.3], [1, 0.2, 0], 0.15, 0.1, dark, { plain, seed: 12, steps: 4 });
  // The ridge pole and one purlin still reach out for the other end of the house. A rafter leans on the pair of them.
  board(into, [-0.13, 5.0, 0.1], [-0.05, 4.9, 1.72], [1, 0, 0], 0.17, 0.17, oak, { plain, seed: 15, steps: 6 });
  board(into, [-1.95, 4.0, 0.1], [-1.99, 3.93, 1.36], [1, 0, 0], 0.15, 0.15, dark, { plain, seed: 16, steps: 5 });
  board(into, [1.72, 4.04, 0.1], [1.77, 3.97, 0.78], [1, 0, 0], 0.15, 0.15, dark, { plain, seed: 17, steps: 4 });
  board(into, [-2.62, 3.72, 1.12], [-0.02, 5.16, 1.18], [0, 1, 0], 0.13, 0.1, oak, { plain, seed: 18, steps: 7 });
  // And a scrap of the thatch, on what laths there are.
  const roof = (x: number, up = 0): number => 3.3 + (1 - Math.abs(x + 0.15) / 3.6) * 2.0 + up;
  for (let i = 0; i < 5; i++) {
    const x = -0.45 - i * 0.44;
    board(into, [x, roof(x), 0.24], [x - 0.02, roof(x) - 0.03, 1.3 + span(i + 80, -0.1, 0.3)], [1, 0, 0], 0.07, 0.03, grey, { plain, seed: i + 80, steps: 3 });
  }
  for (let i = 0; i < (plain ? 26 : 210); i++) {
    const k = i + 900;
    const u = hash(k);
    // Thickest by the wall, where the wind couldn't get under it.
    const z = 0.22 + 0.98 * hash(k + 1) ** 1.5;
    const x = -0.3 - 2.15 * u;
    const long = span(k + 2, 0.55, 1.05);
    const lift = 0.05 + 0.13 * hash(k + 3) * (1.2 - z * 0.6);
    const drop = z > 0.85 ? span(k + 4, 0, 0.28) : 0;
    const [x1, z1] = [x - long * 0.86, z + span(k + 5, -0.1, 0.12)];
    straw(into, [[x, roof(x, lift), z], [(x + x1) / 2, roof((x + x1) / 2, lift + 0.03), (z + z1) / 2], [x1, roof(x1, lift - drop), z1]], [0.5, 0.9, 0], plain ? 0.13 : 0.045, straws(i % 3 ? 'raffiaDark' : 'raffia', span(k + 6, 0.5, 0.95)), span(k + 7, 0.75, 1.15), { end: 0.4 });
  }
  // What held the upstairs up: snapped off short, and two of them with a bit of floor still on.
  for (let i = 0; i < 9; i++) {
    const x = -2.95 + i * 0.73 + span(i, -0.05, 0.05);
    const out = i === 1 || i === 2 ? 0.62 : span(i + 7, 0.02, 0.34);
    board(into, [x, FLOOR, 0.05], [x + span(i + 3, -0.03, 0.03), FLOOR - out * span(i + 5, 0, 0.12), FACE + out], [0, 1, 0], 0.17, 0.13, i % 3 ? oak : dark, { plain, seed: i + 20, steps: 3 });
  }
  for (let i = 0; i < 3; i++) board(into, [-2.52 - i * 0.05, FLOOR + 0.1, FACE + 0.1 + i * 0.19], [-1.24 + span(i + 40, -0.1, 0.24), FLOOR + 0.1 - i * 0.012, FACE + 0.1 + i * 0.19], [0, 0, 1], 0.17, 0.035, grey, { plain, seed: i + 31, steps: 4 });
  // The mantelpiece, and an iron hook with no pot on it.
  board(into, [HEARTH - 0.92, 1.28, FACE + 0.16], [HEARTH + 0.9, 1.29, FACE + 0.16], [0, 0, 1], 0.3, 0.06, oak, { plain, seed: 51, steps: 5 });
  pole(into, through([[HEARTH, 0.98, 0.3], [HEARTH + 0.01, 0.66, 0.3], [HEARTH + 0.05, 0.56, 0.32], [HEARTH + 0.09, 0.62, 0.33]]), () => 0.014, metal('iron', 1.2), 0, { sides: 5, steps: 7, plain });
  // The door: planks, two ledges and a latch, in a frame that has dropped at one corner.
  for (let i = 0; i < 5; i++) board(into, [DOOR - 0.36 + i * 0.18, 0.1 + span(i + 60, 0, 0.05), 0.22], [DOOR - 0.36 + i * 0.18, 1.88 - (i === 3 ? 0.16 : 0), 0.22], [1, 0, 0], 0.168, 0.045, i === 1 ? grey : oak, { plain, seed: i + 60, steps: 4 });
  for (const y of [0.45, 1.46]) board(into, [DOOR - 0.42, y, 0.265], [DOOR + 0.42, y + 0.02, 0.265], [0, 1, 0], 0.14, 0.04, oak, { plain, seed: y * 9, steps: 4 });
  for (const m of [-1, 1]) board(into, [DOOR + m * 0.52, 0.02, FACE], [DOOR + m * 0.51, 2.02, FACE], [1, 0, 0], 0.13, 0.12, dark, { plain, seed: 70 + m, steps: 5 });
  board(into, [DOOR - 0.72, 2.05, FACE + 0.01], [DOOR + 0.7, 2.13, FACE + 0.01], [0, 1, 0], 0.2, 0.15, dark, { plain, seed: 77, steps: 5 });
  pole(into, through([[DOOR + 0.2, 1.05, 0.25], [DOOR + 0.24, 1.0, 0.31], [DOOR + 0.31, 0.98, 0.3]]), () => 0.016, metal('iron', 1.3), 0, { sides: 5, steps: 4, plain });
  if (plain) return;
  // Where the rest of it was: along the ground, two sides of a house and most of the end of it, with a gap to come in by.
  let n = 7000;
  const footing = (x: number, z: number, along: boolean): void => {
    const long = span(n++, 0.17, 0.29);
    const half: P3 = along ? [span(n++, 0.17, 0.23), span(n++, 0.12, 0.19), long] : [long, span(n++, 0.12, 0.19), span(n++, 0.17, 0.23)];
    if (hash(n++) < 0.1) return;
    cobble(into, [x + span(n++, -0.05, 0.05), 0, z + span(n++, -0.04, 0.04)], half, rock(hash(n++) < 0.45 ? 'lime' : 'stonePale', span(n++, 0.62, 0.95)), { turn: [span(n++, -0.12, 0.12), span(n++, -0.16, 0.16), span(n++, -0.12, 0.12)], seed: n, moss: (_, q) => (q[1] > 0.6 ? 0.55 : 0.2) });
  };
  for (const w of STUBS) for (let z = w.out + 0.2; z < 5.5; z += span(n++, 0.42, 0.56)) footing(w.side * STUB.off, z, true);
  for (let x = -STUB.off; x < STUB.off + 0.1; x += span(n++, 0.42, 0.56)) if (Math.abs(x - 0.4) > 0.62) footing(x, 5.7, false);
  // A nail, where the picture was.
  pole(into, through([[0.92, 3.7, FACE - 0.02], [0.92, 3.72, FACE + 0.06]]), () => 0.012, metal('iron', 1.4), 0, { sides: 4, steps: 2 });
  // Grass has seeded itself along the top.
  for (let i = 0; i < 120; i++) {
    const x = span(i + 200, -3.3, 3.3);
    const y = edge(x) - span(i + 201, 0.02, 0.16);
    const z = span(i + 202, -0.2, 0.22);
    const h = span(i + 203, 0.12, 0.34);
    const [dx, dz] = [span(i + 204, -0.14, 0.14), span(i + 205, -0.12, 0.12)];
    straw(into, [[x, y, z], [x + dx * 0.35, y + h * 0.6, z + dz * 0.35], [x + dx, y + h, z + dz]], [0.2, 0.4, 1], 0.032, i % 3 ? felted('sage', 0.62) : straws('stubble', 0.7), span(i + 206, 0.7, 1.2), { end: 0.15 });
  }
}
