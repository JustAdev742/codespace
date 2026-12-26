// How they stand about on the drove road: with their weight on whatever they have brought with them.

import type { HillKey } from '../sim/souls.ts';
import { lerp, smooth } from '../sim/vec.ts';
import type { Manner } from './souls.ts';

const wave = (t: number, hz: number, k = 0): number => Math.sin(t * hz + k);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** Up for a while, and then down for a while, over and over. */
const now = (t: number, every: number, share: number, k = 0): number => {
  const u = (((t + k) / every) % 1 + 1) % 1;
  return smooth(u / 0.06) * (1 - smooth((u - share) / 0.06));
};

export const HILL_MANNER: Record<HillKey, Manner> = {
  ounce: {
    style: { walk: 0.84, sway: 2.2, wide: 1.4, bounce: 0.8, lift: 0.6 },
    stoop: 0.05,
    jig: 0.5,
    brow: -0.1,
    own: 'pie',
    // One hand flat on the lid, in case somebody should say something about it again.
    rest: ({ q, low, sat, t }) => {
      const pat = 0.02 * Math.max(0, wave(t, 4.2)) * now(t, 7, 0.4);
      const [y, z] = sat ? [0.74 + low, 0.36] : [0.79 + low, 0.38];
      q.shaft(0, y, z, 0, 1, 0, 'none');
      q.handL(0.09, y + 0.12 + pat, z + 0.04, 0.9);
      q.handR(-0.2, y - 0.02, z + 0.02, 0.7);
    },
    tell: ({ q, low, t }, k) => {
      const y = lerp(0.79, 0.94, k) + low;
      q.shaft(-0.04, y, 0.4, 0, 1, 0, 'none');
      q.handR(-0.2, y - 0.02, 0.42, 0.7);
      q.handL(lerp(0.16, 0.4, k), lerp(0.88, 1.12, k) + low + 0.03 * wave(t, 6), 0.42, 0.6);
    },
  },
  grutch: {
    style: { walk: 0.7, sway: 2.4, wide: 1.5, bounce: 1.4, lift: 0.7 },
    stoop: 0.2,
    jig: 0.5,
    brow: -0.9,
    own: null,
    // Both of them down between his knees, as if they were heavy. They were, until this afternoon.
    rest: ({ q, low, sat, t }) => {
      const z = sat ? 0.44 : 0.24;
      q.handL(0.1, 0.62 + low, z, 0.7);
      q.handR(-0.1, 0.62 + low + 0.01 * wave(t, 1.1), z + 0.03, 0.7);
      q.spine(0.24 + 0.02 * wave(t, 0.9));
    },
  },
  nettle: {
    style: { walk: 0.82, run: 1.8, bounce: 2.0, lift: 1.7, sway: 0.9 },
    stoop: 0,
    jig: 1.2,
    brow: -0.15,
    own: null,
    // Folded, and up on her toes, and down again.
    rest: ({ q, low, t }) => {
      const y = 0.86 + low;
      const up = 0.5 + 0.5 * wave(t, 1.5);
      q.hips(0, low - 0.02 + 0.02 * up, 0.01);
      q.handL(-0.1, y + 0.02, 0.25, 0.95);
      q.handR(0.09, y - 0.03, 0.29, 0.95);
    },
    tell: ({ q, low, t }, k) => {
      q.handL(lerp(0.3, 0.46, k), lerp(0.8, 1.3, k) + low, lerp(0.4, 0.2, k), 0.8);
      q.handR(-0.2, 0.9 + low + 0.04 * wave(t, 7), 0.5, 0.5);
    },
  },
  tup: {
    style: { walk: 1.24, run: 2.2, sway: 1.5, bounce: 1.2, wide: 1.1, lift: 1.1 },
    stoop: 0.08,
    jig: 0.6,
    brow: 0.4,
    own: 'crook',
    // Leaning on it, and looking at his other hand, where he had it written down.
    // By a fire it goes back over his shoulder, out of the way of whatever everybody is looking at.
    rest: ({ q, low, t, sat }) => {
      if (sat) q.shaft(-0.3, 0.78 + low, 0.34, -0.06, 0.66, -0.75, 'right');
      else q.shaft(-0.36, 0.95 + low, 0.24, 0.1, 1, -0.02, 'right');
      const look = now(t, 9, 0.42);
      q.handL(lerp(0.29, 0.09, look), lerp(0.62, 1.0, look) + low, lerp(0.08, 0.38, look), lerp(0.3, 1, look));
    },
    tell: ({ q, low, t, sat }) => {
      if (sat) q.shaft(-0.32, 0.8 + low, 0.36, -0.06, 0.66, -0.75, 'right');
      else q.shaft(-0.36, 0.97 + low, 0.28, 0.06, 1, 0, 'right');
      q.handL(0.13, 1.24 + low + 0.02 * wave(t, 5), 0.16, 0.7);
    },
  },
  rushen: {
    style: { walk: 0.98, sway: 1.1, bounce: 0.8, lift: 0.8 },
    stoop: 0.09,
    jig: 0.6,
    brow: 0.5,
    own: null,
    // Drying them on her apron. She has been drying them since she heard the first one.
    rest: ({ q, low, t }) => {
      const rub = wave(t, 4.4) * now(t, 6, 0.6);
      q.handL(0.09 + 0.025 * rub, 0.71 + low, 0.27, 0.8);
      q.handR(-0.07 + 0.025 * rub, 0.73 + low - 0.012 * rub, 0.3, 0.8);
    },
  },
  colley: {
    style: { walk: 0.88, sway: 1.6, wide: 1.3, bounce: 0.8, lift: 0.7 },
    stoop: 0.13,
    jig: 0.5,
    brow: 0.1,
    own: 'withy',
    // Over one, and under one.
    rest: ({ q, low, t, loud }) => {
      const turn_ = loud ? 0 : wave(t, 1.7) * now(t, 8, 0.7);
      const y = 0.82 + low;
      q.shaft(0, y, 0.4, 1, 0.16 * turn_, 0.1 * turn_, 'none');
      // From underneath, with his elbows in, or it goes up his sleeves.
      q.handL(0.17, y - 0.05 + 0.03 * turn_, 0.33, 0.05);
      q.handR(-0.17, y - 0.05 - 0.03 * turn_, 0.33, 0.05);
    },
  },
  bede: {
    style: { walk: 0.56, run: 1.4, sway: 0.7, bounce: 0.4, lift: 0.5, wide: 0.7 },
    stoop: 0.1,
    jig: 0.25,
    brow: 0.5,
    own: null,
    // One hand out in front of him, counting. He has never got past sixty and started again.
    rest: ({ q, low, t }) => {
      const beat = (t * 0.9) % 1;
      const dip = Math.sin(Math.min(1, beat * 2.4) * Math.PI);
      q.handL(0.14 + 0.1 * wave(t, 0.4), 0.99 + low + 0.05 * dip, 0.5, 0.3);
      q.handR(-0.26, 0.68 + low, 0.05, 0.3);
    },
  },
  hask: {
    style: { walk: 1.1, sway: 0.7, bounce: 0.6, lift: 0.9, wide: 0.8 },
    stoop: 0.13,
    jig: 0.35,
    brow: 0.1,
    own: 'needle',
    rest: ({ q, low, t, run, phase }) => {
      const step = run > 0.05 ? 0.12 * Math.sin(phase) : 0.01 * wave(t, 0.8);
      q.shaft(-0.34, 0.98 + low, 0.26 + step, 0.02, 1, 0.12 * step, 'right');
      q.handL(0.28, 0.66 + low, 0.06 - step, 0.3);
    },
    // A hand up behind his ear, for the ones that don't answer.
    tell: ({ q, low }) => {
      q.shaft(-0.34, 0.98 + low, 0.26, 0.02, 1, 0, 'right');
      q.handL(0.19, 1.2 + low, 0.02, 0.9);
      q.spine(0.16, 0.16);
    },
  },
  ivy: {
    style: { walk: 0.84, sway: 1.6, bounce: 1.0, lift: 0.8, wide: 1.2 },
    stoop: 0.07,
    jig: 0.5,
    brow: 0.25,
    own: 'needle',
    rest: ({ q, low, t, run, phase }) => {
      const step = run > 0.05 ? 0.1 * Math.sin(phase) : 0.01 * wave(t, 0.7);
      q.shaft(-0.33, 0.95 + low, 0.27 + step, -0.03, 1, 0.1 * step, 'right');
      q.handL(0.13, 0.78 + low, 0.27, 0.7);
    },
  },
  yarrow: {
    style: { walk: 0.8, sway: 1.7, bounce: 0.7, lift: 0.6, wide: 1.1 },
    stoop: 0.17,
    jig: 0.4,
    brow: 0.3,
    own: 'stick',
    // Something to turn the fire over with. He'll remember what he was going to say.
    rest: ({ q, low, sat, t }) => {
      const poke = 0.03 * wave(t, 2.6) * now(t, 9, 0.35);
      if (sat) {
        q.shaft(-0.14, 0.75 + low, 0.44 + poke, 0.02, 1, -0.1, 'right');
        q.handL(0.17, 0.66 + low, 0.36, 0.6);
      } else {
        q.shaft(-0.2, 0.76 + low, 0.4, 0, 1, 0, 'right');
        q.handL(0.26, 0.67 + low, 0.1, 0.4);
      }
    },
    tell: ({ q, low, t }, k) => {
      q.shaft(-0.16, 0.77 + low, 0.42, 0.02, 1, -0.06, 'right');
      // It was on the tip of it.
      q.handL(0.13, lerp(1.17, 1.22, k) + low + 0.012 * wave(t, 5), 0.17, 0.8);
    },
  },
  fell: {
    style: { walk: 1.12, sway: 2.4, wide: 1.6, bounce: 1.5, lift: 0.8 },
    stoop: -0.06,
    jig: 1.0,
    brow: 0.4,
    own: null,
    rest: ({ q, low, t }) => {
      q.handL(0.3, 0.75 + low, 0.32, 0.9);
      q.handR(-0.3, 0.75 + low + 0.008 * wave(t, 1.4), 0.32, 0.9);
      q.hips(0.02 * wave(t, 0.8), low - 0.01, 0.0, -0.05, 0.05 * wave(t, 0.7));
    },
    // This big. No. This big.
    tell: ({ q, low, t }, k) => {
      const more = k * (0.5 + 0.5 * smooth(Math.sin(t * 1.3)));
      q.handL(lerp(0.26, 0.62, more), 1.0 + low + 0.2 * more, lerp(0.5, 0.28, more), 0.6);
      q.handR(lerp(-0.26, -0.62, more), 1.0 + low + 0.2 * more, lerp(0.5, 0.28, more), 0.6);
      q.spine(-0.1 * more, 0.05 * wave(t, 1.1));
    },
  },
  dag: {
    style: { walk: 1.0, sway: 0.5, wide: 0.6, bounce: 0.5, lift: 0.8 },
    stoop: 0.13,
    jig: 0.25,
    brow: -0.6,
    own: 'ledger',
    // Another one that he won't be paying the whole of.
    rest: ({ q, low, t }) => {
      const y = 0.88 + low;
      q.shaft(0.1, y, 0.32, 0, 1, -0.1, 'none');
      q.handL(0.17, y - 0.04, 0.33, 0.5);
      const w = now(t, 6.5, 0.5);
      q.handR(lerp(-0.2, 0.02, w) + 0.03 * wave(t, 9) * w, lerp(0.76, 0.96, w) + low, lerp(0.24, 0.42, w), 0.6);
    },
    tell: ({ q, low, t }, k) => {
      const y = 0.86 + low;
      q.shaft(0.12, y, 0.3, 0, 1, -0.1, 'none');
      q.handL(0.19, y - 0.04, 0.31, 0.5);
      q.handR(-0.12, lerp(0.92, 1.26, k) + low + 0.02 * wave(t, 6), 0.4, 0.3);
    },
  },
  mab: {
    style: { walk: 0.86, sway: 2.0, bounce: 1.6, wide: 1.1, lift: 0.9 },
    stoop: 0.03,
    jig: 0.9,
    brow: 0.65,
    own: null,
    // Down the length of its neck, and round again.
    rest: ({ q, low, t }) => {
      const s = 0.5 + 0.5 * wave(t, 2.3);
      q.handL(0.2, 0.68 + low, 0.27, 0.8);
      q.handR(0.09, lerp(0.86, 1.02, s) + low, lerp(0.34, 0.3, s), 0.9);
    },
    tell: ({ q, low, t }, k) => {
      q.handL(0.2, 0.68 + low, 0.27, 0.8);
      q.handR(lerp(-0.06, -0.1, k), lerp(0.96, 1.04, k) + low + 0.02 * wave(t, 3), lerp(0.24, 0.2, k), 0.9);
    },
  },
  quill: {
    style: { walk: 1.06, sway: 1.5, bounce: 1.5, lift: 1.3 },
    stoop: 0.02,
    jig: 1.1,
    brow: 0.4,
    own: 'ballad',
    // Held out at the length of his arm, where he can nearly read it.
    rest: ({ q, low, t }) => {
      const y = 0.98 + low + 0.01 * wave(t, 1.9);
      q.shaft(-0.08, y, 0.42, 0, 1, 0.2, 'right');
      q.handL(0.27, 0.72 + low + 0.03 * wave(t, 2.6), 0.16, 0.4);
    },
    tell: ({ q, low, t }, k) => {
      q.shaft(-0.2, 0.98 + low, 0.4, 0, 1, 0.2, 'right');
      q.handL(lerp(0.26, 0.42, k), lerp(0.9, 1.34, k) + low + 0.04 * wave(t, 4.8), lerp(0.42, 0.2, k), 0.6);
    },
  },
  tether: {
    style: { walk: 0.88, sway: 1.8, wide: 1.4, bounce: 0.9, lift: 0.7 },
    stoop: 0.06,
    jig: 0.5,
    brow: 0,
    own: null,
    // One finger, and the next one, and the next one.
    rest: ({ q, low, t }) => {
      const i = Math.floor(t * 1.8) % 5;
      const f = Math.min(1, ((t * 1.8) % 1) * 3);
      q.handL(0.09, 0.9 + low, 0.3, 0.9);
      q.handR(-0.05 + 0.022 * (i - 2), 0.92 + low + 0.05 * (1 - f), 0.36, 0.6);
    },
  },
  docket: {
    style: { walk: 0.9, sway: 0.5, bounce: 0.4, lift: 0.6, wide: 0.6 },
    stoop: 0.12,
    jig: 0.2,
    brow: -0.35,
    own: 'ledger',
    // Open on one arm, and a finger going down it. He gets to the bottom, and turns over.
    rest: ({ q, low, t }) => {
      const u = (t * 0.17) % 1;
      const over = smooth(clamp01((u - 0.86) / 0.06)) * (1 - smooth(clamp01((u - 0.94) / 0.06)));
      q.shaft(0.1, 0.9 + low, 0.3, 0, 0.94, 0.34, 'left', 0);
      q.handR(lerp(-0.04, 0.16, over), 0.99 + low - 0.11 * Math.min(1, u / 0.84) + 0.08 * over, 0.33, 0.8);
      q.spine(0.05, 0.05);
      q.head(0.34, 0.04, 0);
    },
    tell: ({ q, low, t }, k) => {
      q.shaft(0.1, 0.9 + low, 0.3, 0, 0.94, 0.34, 'left', 0);
      q.handR(-0.12, lerp(0.92, 1.06, k) + low + 0.01 * wave(t, 5), 0.34, 0.9);
      // He does look up, to see whether there is anybody there.
      q.head(-0.12 * k + 0.05, 0.06, 0.03);
    },
  },
  tack: {
    style: { walk: 0.86, sway: 1.4, wide: 1.3, bounce: 0.7, lift: 0.7 },
    stoop: 0.08,
    jig: 0.5,
    brow: 0.05,
    own: 'bodkin',
    // Up, and through, and out to the end of her arm.
    rest: ({ q, low, t, run }) => {
      const u = (t * 0.42) % 1;
      const out = smooth(clamp01((u - 0.3) / 0.3)) * (1 - smooth(clamp01((u - 0.72) / 0.28)));
      const sew = run > 0.05 ? 0 : 1;
      q.shaft(lerp(-0.12, -0.34, out * sew), lerp(0.86, 1.04, out * sew) + low, lerp(0.34, 0.2, out * sew), 0.5, 0.5, 0.6, 'right');
      q.handL(0.1, 0.86 + low + 0.01 * wave(t, 2), 0.34, 0.8);
      if (sew) q.head(0.2 - 0.14 * out, -0.1 * out, 0);
    },
    tell: ({ q, low, t }, k) => {
      q.shaft(-0.3, lerp(0.9, 1.0, k) + low, 0.24, 0.1, 1, 0.2, 'right');
      q.handL(lerp(0.16, 0.36, k), lerp(0.84, 1.02, k) + low + 0.02 * wave(t, 4), 0.36, 0.6);
    },
  },
  // They hurt when it's wet. She holds the one with the other.
  enid: {
    style: { walk: 0.62, sway: 1.7, bounce: 0.5, lift: 0.4, wide: 0.9 },
    stoop: 0.13,
    jig: 0.3,
    brow: 0.25,
    own: null,
    rest: ({ q, low, sat, t }) => {
      const rub = wave(t, 1.6) * now(t, 9, 0.5);
      const z = sat ? 0.29 : 0.22;
      const y = sat ? 0.72 : 0.72;
      // One of them on top of the other. It is the wrists that have to be apart for that.
      q.handL(0.155 + 0.012 * rub, y + 0.012 + low, z, 0.5);
      q.handR(-0.135, y - 0.02 + low + 0.008 * rub, z + 0.035, 0.5);
    },
    tell: ({ q, low, t, sat }, k) => {
      const lap = sat ? 0.07 : 0;
      q.handL(lerp(0.155, 0.22, k), lerp(0.665, 0.86, k) + low + lap, 0.31, 0.5);
      q.handR(lerp(-0.135, -0.18, k), lerp(0.64, 0.74, k) + low + lap + 0.01 * wave(t, 3), 0.32, 0.5);
    },
  },
  flint: {
    style: { walk: 0.96, sway: 0.4, bounce: 0.5, lift: 0.7, wide: 0.8 },
    stoop: 0.01,
    jig: 0.12,
    brow: 0,
    own: null,
    rest: ({ q, low }) => {
      q.handL(0.14, 0.705 + low, 0.22, 0.6);
      q.handR(-0.12, 0.68 + low, 0.245, 0.6);
    },
  },
  hale: {
    style: { walk: 1.06, sway: 0.5, bounce: 0.5, lift: 0.7, wide: 0.9 },
    stoop: 0.01,
    jig: 0.12,
    brow: 0,
    own: null,
    rest: ({ q, low }) => {
      q.handL(0.29, 0.63 + low, 0.05, 0.2);
      q.handR(-0.29, 0.63 + low, 0.05, 0.2);
    },
  },
  // One hand always out in case of applause. Sitting down, with nobody there, neither of them knows where to go.
  lark: {
    style: { walk: 1.12, sway: 1.35, bounce: 1.2, lift: 1.15, wide: 0.82, tail: [1.08, 0.36], nape: true },
    stoop: 0,
    jig: 0.5,
    brow: 0.25,
    own: null,
    rest: ({ q, low, sat, t }) => {
      if (sat) {
        const fidget = 0.018 * Math.sin(t * 1.7);
        q.handL(0.1 + fidget, 0.56 + low, 0.36, 0.7);
        q.handR(-0.07, 0.58 + low + fidget, 0.37, 0.7);
        return;
      }
      q.handL(0.26, 0.74 + low, 0.14, 0.4);
      q.handR(-0.3, 0.64 + low, 0.04, 0.2);
    },
    tell: ({ q, low, t, sat }, k) => {
      const o = 0.05 * Math.sin(t * 2.3);
      if (sat) {
        q.handL(0.24, 0.74 + low + k * 0.12 + o, 0.36, 0.9);
        q.handR(-0.08, 0.58 + low, 0.36, 0.7);
        return;
      }
      q.handL(0.44, 0.92 + low + k * 0.22 + o, 0.26, 1);
      q.handR(-0.1, 0.8 + low + k * 0.08, 0.2, 0.6);
    },
  },
};
