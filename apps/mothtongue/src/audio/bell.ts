// It is bronze, with nothing the matter with it, and it was cast the right way up in the right sort of clay by somebody who
// had only ever done it once before. It is only ever heard once.

import { RATE, breath, finish, ring, silence, thud, type Mode } from './dsp.ts';
import type { Make } from './stuff.ts';

/** D above middle C, which is what everything else has been in all along. */
const NOTE = 293.665;

/**
 * What a bell is when it is right: a hum an octave under the note, a third that is a little sad, a fifth, and the octave that
 * your ear takes the name of it from. They all agree; the clapper it has been given instead of one never did.
 */
const TRUE: readonly (readonly [of: number, loud: number, long: number])[] = [
  [0.5, 0.5, 21], [1, 0.66, 13.5], [1.2, 0.36, 11], [1.5, 0.16, 6.5], [2, 0.62, 7.6], [2.5, 0.12, 3.4], [2.667, 0.1, 3.1],
  [3, 0.27, 4.4], [4, 0.2, 2.9], [5.33, 0.12, 1.7], [6.67, 0.07, 1.1], [8, 0.05, 0.8], [10.7, 0.03, 0.45],
];

export const bell: Make = (r) => {
  const x = silence(17);
  // No two sides of it are quite the same thickness, so that it turns over very slowly as it goes.
  const modes: Mode[] = TRUE.flatMap(([of, loud, long]): Mode[] => [[NOTE * of, loud * 0.8, long], [NOTE * of + 0.11 + 0.05 * of, loud * 0.2, long * 0.9]]);
  ring(x, 0.012, modes, 0.42, r);
  // Iron, on the inside of it, wrapped in a bit of leather.
  thud(x, 0.006, 210, 120, 0.05, 0.3);
  breath(x, r, { at: 0.004, long: 0.05, gain: 0.12, freq: 2600, q: 0.8, shape: (t) => (1 - t) ** 3 });
  // It is let go of at the end of its breath, not cut off.
  const out = Math.round(3.5 * RATE);
  for (let i = 0; i < out; i++) x[x.length - out + i] = (x[x.length - out + i] as number) * Math.cos((i / out) * (Math.PI / 2)) ** 2;
  return finish(x, 0.9);
};
