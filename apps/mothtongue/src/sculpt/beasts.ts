// Animals. None of them knows what is being said about anybody.

import { noise3 } from '../render/noise.ts';
import { ball, blend, egg, limb, lump, rough, type Lump, type P3 } from './kit.ts';
import { felted, leather, straws } from './skins.ts';

const B = 0;

/** Duchess, lying down with her feet under her, facing along z. She has heard it before. */
export function sheep(): Lump[] {
  const fleece = { ...felted('oat', 0.92), scale: 5 };
  const face = leather('bark', 0.72);
  const curl = (x: number, y: number, z: number): number => 0.03 * Math.abs(noise3(x * 13, y * 13, z * 13)) * 2 - 0.03 + 0.014 * noise3(x * 31, y * 31, z * 31);
  const at = (x: number, y: number, z: number): P3 => [x, y, z];
  return [
    lump(rough(blend([egg(at(0, 0.27, -0.12), [0.27, 0.27, 0.42]), egg(at(0.02, 0.33, 0.2), [0.21, 0.24, 0.24])], 0.12), curl), B, fleece, 0.03),
    lump(rough(egg(at(0.0, 0.52, 0.36), [0.13, 0.15, 0.16]), curl), B, fleece, 0.05),
    // A long face, held as if there were a smell.
    lump(blend([egg(at(0, 0.6, 0.45), [0.085, 0.09, 0.1]), limb(at(0, 0.58, 0.48), at(0, 0.51, 0.62), 0.066, 0.05)], 0.04), B, face, 0.02),
    lump(rough(egg(at(0, 0.685, 0.42), [0.1, 0.055, 0.1]), curl), B, fleece, 0.02),
    ...[1, -1].flatMap((m) => [
      lump(limb(at(0.08 * m, 0.63, 0.42), at(0.2 * m, 0.585, 0.41), 0.03, 0.02), B, face, 0.02),
      lump(ball(at(0.072 * m, 0.605, 0.52), 0.018), B, { ...leather('gold', 1.2), rough: 0.15 }, 0.002),
      lump(egg(at(0.079 * m, 0.605, 0.531), [0.012, 0.007, 0.013]), B, leather('black', 0.5), 0.001),
      lump(limb(at(0.15 * m, 0.07, 0.28), at(0.13 * m, 0.045, 0.46), 0.045, 0.034), B, face, 0.03),
      lump(limb(at(0.24 * m, 0.06, -0.3), at(0.25 * m, 0.045, -0.06), 0.05, 0.034), B, face, 0.03),
    ]),
    lump(ball(at(0, 0.5, 0.665), 0.024), B, leather('black', 0.9), 0.02),
    lump(rough(limb(at(0, 0.3, -0.52), at(0.03, 0.14, -0.6), 0.05, 0.035), curl), B, fleece, 0.03),
    // A ribbon. It was a present, from herself, he thinks.
    lump(limb(at(-0.1, 0.44, 0.44), at(0.1, 0.44, 0.44), 0.022, 0.022), B, straws('madderBright', 0.8), 0.01),
  ];
}
