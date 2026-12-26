// How the people of the village stand about. They have all been doing it for years, and they are very good at it.

import type { HomeKey } from '../sim/souls.ts';
import { lerp, smooth } from '../sim/vec.ts';
import type { Manner } from './souls.ts';

const wave = (t: number, hz: number, k = 0): number => Math.sin(t * hz + k);
/** Up for a while, and then down for a while, over and over. */
const now = (t: number, every: number, share: number, k = 0): number => {
  const u = (((t + k) / every) % 1 + 1) % 1;
  return smooth(u / 0.06) * (1 - smooth((u - share) / 0.06));
};

export const HOME_MANNER: Record<HomeKey, Manner> = {
  marl: {
    style: { walk: 1.16, run: 2.3, wide: 1.25, sway: 1.5, bounce: 0.9, lift: 0.8 },
    stoop: 0.05,
    jig: 0.6,
    brow: 0.15,
    own: null,
    // Getting the clay off. It has never once come off.
    rest: ({ q, low, t }) => {
      const rub = wave(t, 5.1) * now(t, 9, 0.55);
      q.handL(0.13 + 0.03 * rub, 0.66 + low + 0.02 * rub, 0.31, 0.7);
      q.handR(-0.11 + 0.03 * rub, 0.68 + low - 0.02 * rub, 0.33, 0.7);
    },
    tell: ({ q, low, t }) => {
      q.handL(0.33, 0.655 + low, 0.03, 1.1);
      q.handR(-0.24, 0.84 + low + 0.03 * wave(t, 4.3), 0.44, 0.5);
    },
  },
  batch: {
    style: { walk: 0.94, sway: 2.2, wide: 1.4, bounce: 1.3, lift: 0.7 },
    stoop: -0.05,
    jig: 1.1,
    brow: 0.5,
    own: 'loaf',
    // Thumbs in the apron, stomach first.
    rest: ({ q, low, t }) => {
      q.shaft(-0.3, 0.74 + low, 0.26, 0.5, 0.75, 0.2, 'right');
      q.handL(0.25, 0.7 + low + 0.006 * wave(t, 1.6), 0.31, 0.9);
      q.hips(0.02 * wave(t, 0.9), low - 0.01, -0.01, -0.05, 0.05 * wave(t, 0.7));
    },
  },
  teasel: {
    style: { walk: 0.78, run: 1.6, bounce: 2.1, lift: 1.7, sway: 1.0 },
    stoop: 0,
    jig: 1.7,
    brow: 0.35,
    own: 'rope',
    rest: ({ q, low, t }) => {
      // It hangs down in front of her, and she isn't bothered.
      const y = 0.7 + low;
      q.shaft(0, y, 0.24, 0, -1, 0.1 + 0.1 * wave(t, 2.1), 'none');
      q.handL(0.33, y, 0.24, 0.5);
      q.handR(-0.33, y, 0.24, 0.5);
    },
  },
  fitch: {
    style: { walk: 0.7, run: 1.5, bounce: 2.0, lift: 1.6, sway: 1.5 },
    stoop: 0.02,
    jig: 1.8,
    brow: 0.75,
    own: null,
    // Ready. He has been ready for some time.
    rest: ({ q, low, t }) => {
      const k = now(t, 5.2, 0.6);
      const w = 0.03 * wave(t, 9) * k;
      q.handL(lerp(0.27, 0.34, k), lerp(0.7, 1.12, k) + low + w, lerp(0.1, 0.46, k), lerp(0.4, 1, k));
      q.handR(lerp(-0.27, -0.34, k), lerp(0.7, 1.12, k) + low - w, lerp(0.1, 0.46, k), lerp(0.4, 1, k));
    },
  },
  thole: {
    style: { walk: 0.62, run: 1.4, lift: 0.5, sway: 1.8, bounce: 0.5, wide: 1.1 },
    stoop: 0.16,
    jig: 0.35,
    brow: -0.3,
    own: 'stick',
    // Both hands on top of it, and his chin not far off.
    rest: ({ q, low, sat, t }) => {
      if (sat) {
        q.shaft(-0.02, 0.76 + low, 0.46, 0.02, 1, 0.16, 'right');
        q.handL(0.05, 0.795 + low + 0.004 * wave(t, 1.2), 0.47, 0.3);
      } else {
        q.shaft(-0.15, 0.76, 0.42, 0, 1, 0, 'right');
        q.handL(0.0, 0.795, 0.42, 0.4);
      }
    },
  },
  pomfrey: {
    style: { walk: 1.1, sway: 1.1, bounce: 1.1, lift: 1.1, wide: 0.9 },
    stoop: 0.02,
    jig: 0.8,
    brow: 0.45,
    own: null,
    rest: ({ q, low, t, sat }) => {
      if (sat) return;
      q.handL(0.3, 0.66 + low, 0.08, 0.3);
      q.handR(-0.29, 0.72 + low + 0.01 * wave(t, 1.3), 0.2, 0.4);
    },
  },
  swithin: {
    style: { walk: 0.9, sway: 0.9, bounce: 0.6, lift: 0.7 },
    stoop: 0.11,
    jig: 0.5,
    brow: -0.15,
    own: null,
    // One hand for his back. It is the other one that does the pointing.
    rest: ({ q, low, t, loud }) => {
      q.handL(0.16, 0.71 + low, -0.13, 0.5);
      const k = loud ? 1 : now(t, 8, 0.3, 2);
      q.handR(lerp(-0.28, -0.3, k), lerp(0.66, 0.8, k) + low + 0.02 * wave(t, 5) * k, lerp(0.05, 0.5, k), 0.3);
      if (k > 0.4) q.point(-1, -0.1, 0.12);
      q.spine(0.13 + 0.04 * k, -0.08 * k);
    },
  },
  orrice: {
    style: { walk: 0.8, sway: 2, bounce: 0.8, wide: 1.1, lift: 0.6 },
    stoop: 0.13,
    jig: 0.5,
    brow: 0.1,
    own: 'knitting',
    rest: ({ q, low, t }) => {
      const click = now(t, 7, 0.8);
      const s = 0.012 * wave(t, 10.4) * click;
      q.shaft(0, 0.735 + low, 0.4, 0, 1, 0.22, 'none');
      q.handL(0.085, 0.745 + low + s, 0.4, 0.75);
      q.handR(-0.085, 0.745 + low - s, 0.41 + s, 0.75);
    },
  },
  wherry: {
    style: { walk: 1.18, sway: 1.9, wide: 1.4, bounce: 1.0, lift: 0.8 },
    stoop: 0.05,
    jig: 0.6,
    brow: -0.2,
    own: null,
    // Folded. It would take more than that to unfold them.
    rest: ({ q, low, t }) => {
      const y = 0.83 + low + 0.006 * wave(t, 1.2);
      q.handL(-0.1, y + 0.03, 0.27, 0.95);
      q.handR(0.09, y - 0.03, 0.31, 0.95);
    },
    tell: ({ q, low, t }, k) => {
      // How big they were. She was there.
      q.handL(lerp(0.2, 0.34, k), lerp(0.9, 1.5, k) + low + 0.02 * wave(t, 6), lerp(0.4, 0.12, k), 0.7);
      q.handR(lerp(-0.2, -0.34, k), lerp(0.9, 1.5, k) + low - 0.02 * wave(t, 6), lerp(0.4, 0.12, k), 0.7);
    },
  },
};
