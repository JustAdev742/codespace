// What she can do about what they are saying, which isn't to say anything. Four rounds of cloth, up, down and to
// either side of her, and whichever she leans towards comes up to meet her; and off in the corner, on
// its own, the one thing she would say if she could.

import type { Badge } from '../input/glass.ts';
import type { Choice } from '../sim/fire.ts';
import { clamp } from '../sim/vec.ts';
import type { Pt } from './font.ts';
import { BOOT, GILT, MADDER, NIGHT, OUT, SKY, arc, gilded, roundel, satin, stem, swell } from './patches.ts';
import { LINEN, PALE, cap, tape, weave, wideOf, type Thread } from './sewn.ts';

type Draw = (c: CanvasRenderingContext2D, u: number) => void;
type Which = Choice | 'moth';
const WAYS: readonly Choice[] = ['laugh', 'wince', 'pour', 'boots'];
/** Which way each of them is, on a page, where down is more. */
const AT: Record<Choice, readonly [number, number]> = { laugh: [0, -1], boots: [0, 1], wince: [-1, 0], pour: [1, 0], give: [1.55, -1], send: [1.55, -1] };
/** And on a stick, where up is. */
const PUSH: Record<Choice, readonly [number, number] | null> = { laugh: [0, 1], boots: [0, -1], wince: [-1, 0], pour: [1, 0], give: null, send: null };

const s = (u: number, p: readonly (readonly [number, number])[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
const LIP: Thread = { ...MADDER, color: '#a33226', shine: '#ef8468' };

const PICTURE: Record<Which, Draw> = {
  // Every tooth she has got.
  laugh: (c, u) => {
    const smile = (out: number, top: number, low: number): (readonly [number, number])[] => [...arc(0, 0, 1, 0, Math.PI, 16).map(([x, y]) => [x * out, y * low - 0.18] as const), ...arc(0, 0, 1, Math.PI, Math.PI * 2, 12).map(([x, y]) => [x * out, y * top - 0.18] as const)];
    satin(c, s(u, smile(0.94, 0.3, 1.04)), 1.45, u * 0.05, LIP, 8);
    satin(c, s(u, smile(0.72, 0.12, 0.82)), 0, u * 0.045, NIGHT, 5);
    satin(c, s(u, arc(0, 0.5, 0.36, Math.PI, Math.PI * 2, 12, 0.7).concat([[0.26, 0.6], [0, 0.64], [-0.26, 0.6]])), 0.2, u * 0.05, LIP, 4);
    satin(c, s(u, [[-0.66, -0.2], [-0.3, -0.27], [0.3, -0.27], [0.66, -0.2], [0.54, 0.04], [0, 0.1], [-0.54, 0.04]]), 1.57, u * 0.055, PALE, 6);
    for (const x of [-0.33, -0.11, 0.11, 0.33]) stem(c, s(u, [[x, -0.22], [x * 0.96, 0.05]]), u * 0.022, BOOT, 3 + x);
    for (const [x, a] of [[-0.62, -2.3], [-0.22, -1.8], [0.22, -1.34], [0.62, -0.84]] as const) stem(c, s(u, [[x + Math.cos(a) * 0.02, -0.62 + Math.sin(a) * 0.02], [x + Math.cos(a) * 0.26, -0.62 + Math.sin(a) * 0.26]]), u * 0.085, GILT, 3 + x);
  },
  // One eye, shut as tight as it goes.
  wince: (c, u) => {
    satin(c, s(u, swell([[-0.66, -0.46], [-0.1, -0.42], [0.42, -0.2], [0.66, 0.06]], (t) => 0.1 + 0.08 * Math.sin(t * 3.1))), 0.5, u * 0.05, BOOT, 4);
    stem(c, s(u, [[-0.6, 0.1], [-0.28, 0.24], [0.08, 0.27], [0.4, 0.2], [0.6, 0.12]]), u * 0.17, NIGHT, 2);
    for (const [x, y, dx, dy] of [[-0.42, 0.24, -0.12, 0.24], [-0.16, 0.32, -0.05, 0.27], [0.1, 0.34, 0.03, 0.27], [0.34, 0.28, 0.1, 0.24]] as const) stem(c, s(u, [[x, y], [x + dx, y + dy]]), u * 0.065, NIGHT, 5 + x);
    for (const [x, y, dx, dy] of [[-0.68, 0.0, -0.22, -0.2], [-0.72, 0.13, -0.24, 0.0], [-0.68, 0.26, -0.2, 0.2], [0.72, 0.18, 0.16, 0.12], [0.7, 0.32, 0.12, 0.2]] as const) stem(c, s(u, [[x, y], [x + dx, y + dy]]), u * 0.075, MADDER, 9 + y);
    satin(c, s(u, [[0.02, 0.98], [-0.11, 0.86], [0.02, 0.62], [0.13, 0.86]]), 0.3, u * 0.045, SKY, 7);
  },
  // Anybody?
  pour: (c, u) => {
    c.save();
    c.translate(0.2 * u, -0.26 * u);
    c.rotate(-1.05);
    stem(c, s(u, arc(0.4, -0.2, 0.24, -1.9, 1.7, 14)), u * 0.1, BOOT, 3);
    satin(c, s(u, [[-0.11, -0.62], [0.11, -0.62], [0.13, -0.42], [0.36, -0.18], [0.42, 0.2], [0.3, 0.52], [-0.3, 0.52], [-0.42, 0.2], [-0.36, -0.18], [-0.13, -0.42]]), 0, u * 0.05, BOOT, 5);
    satin(c, s(u, [[-0.41, 0.06], [0.41, 0.06], [0.42, 0.24], [-0.42, 0.24]]), 1.57, u * 0.055, PALE, 6);
    satin(c, s(u, [[-0.16, -0.72], [0.16, -0.72], [0.16, -0.58], [-0.16, -0.58]]), 1.57, u * 0.05, GILT, 8);
    c.restore();
    satin(c, s(u, swell([[-0.42, -0.5], [-0.56, -0.2], [-0.56, 0.34]], (t) => 0.075 - 0.015 * t)), 0.1, u * 0.045, SKY, 4);
    satin(c, s(u, [[-0.86, 0.34], [-0.26, 0.34], [-0.3, 0.84], [-0.82, 0.84]]), 0, u * 0.052, GILT, 9);
    stem(c, s(u, arc(-0.24, 0.58, 0.17, -1.4, 1.4, 10)), u * 0.09, GILT, 11);
  },
  // There is a lot to be said for a pair of boots.
  boots: (c, u) => {
    for (const m of [-1, 1]) {
      c.save();
      c.translate(m * 0.4 * u, 0);
      c.rotate(m * 0.12);
      c.scale(-m, 1);
      satin(c, s(u, [[-0.24, -0.72], [0.2, -0.72], [0.2, 0.1], [0.44, 0.3], [0.5, 0.56], [0.42, 0.66], [-0.26, 0.66], [-0.28, 0.2]]), 0, u * 0.05, BOOT, 5 + m);
      satin(c, s(u, [[-0.3, 0.64], [0.52, 0.64], [0.5, 0.78], [-0.3, 0.78]]), 1.57, u * 0.05, NIGHT, 7);
      satin(c, s(u, [[-0.28, -0.8], [0.24, -0.8], [0.24, -0.62], [-0.28, -0.62]]), 1.57, u * 0.05, MADDER, 9);
      for (const y of [-0.42, -0.22, -0.02]) stem(c, s(u, [[-0.1, y], [0.2, y + 0.06]]), u * 0.065, GILT, 3 + y);
      c.restore();
    }
  },
  // It wasn't her. It was them.
  give: (c, u) => {
    satin(c, s(u, [[-0.92, 0.0], [-0.6, -0.12], [-0.6, 0.5], [-0.92, 0.42]]), 0, u * 0.052, MADDER, 3);
    satin(c, s(u, [[-0.6, -0.2], [-0.2, -0.3], [0.1, -0.24], [0.86, -0.3], [0.92, -0.16], [0.84, -0.06], [0.16, -0.02], [0.2, 0.16], [0.12, 0.34], [0.04, 0.5], [-0.3, 0.56], [-0.6, 0.5]]), 0.12, u * 0.05, PALE, 5);
    for (const y of [0.12, 0.3]) stem(c, s(u, [[-0.16, y], [0.14, y]]), u * 0.045, BOOT, 7 + y);
    stem(c, s(u, [[-0.3, -0.12], [-0.06, 0.0], [0.16, -0.02]]), u * 0.045, BOOT, 9);
  },
  // Or it was somebody up there, with a light on.
  send: (c, u) => {
    satin(c, s(u, [[-1.0, 0.86], [-0.7, 0.62], [-0.1, 0.5], [0.6, 0.6], [1.0, 0.86], [0.5, 0.98], [-0.5, 0.98]]), 0.2, u * 0.055, { ...BOOT, color: '#5d6b43', shine: '#a9b87c' }, 3);
    satin(c, s(u, [[0.24, -0.86], [0.44, -0.86], [0.44, -0.3], [0.24, -0.3]]), 0, u * 0.05, BOOT, 4);
    satin(c, s(u, [[-0.58, -0.12], [0.58, -0.12], [0.58, 0.62], [-0.58, 0.62]]), 0, u * 0.052, PALE, 5);
    satin(c, s(u, [[-0.82, -0.06], [0, -0.8], [0.82, -0.06], [0.62, 0.02], [0, -0.54], [-0.62, 0.02]]), 0.9, u * 0.055, MADDER, 6);
    satin(c, s(u, [[-0.42, -0.1], [0, -0.5], [0.42, -0.1]]), 1.57, u * 0.05, MADDER, 7);
    satin(c, s(u, [[-0.4, 0.06], [-0.08, 0.06], [-0.08, 0.36], [-0.4, 0.36]]), 1.57, u * 0.05, GILT, 8);
    stem(c, s(u, [[-0.24, 0.06], [-0.24, 0.36]]), u * 0.045, NIGHT, 9);
    satin(c, s(u, [[0.12, 0.1], [0.42, 0.1], [0.42, 0.62], [0.12, 0.62]]), 0, u * 0.05, NIGHT, 10);
  },
  // Which is all that ever comes of it.
  moth: (c, u) => {
    for (const m of [-1, 1]) {
      satin(c, s(u, [[m * 0.06, 0.02], [m * 0.3, 0.12], [m * 0.6, 0.34], [m * 0.5, 0.68], [m * 0.24, 0.62], [m * 0.06, 0.28]]), 0.9 * m, u * 0.05, { ...PALE, color: '#c9b98f' }, 6 + m);
      satin(c, s(u, [[m * 0.05, -0.16], [m * 0.32, -0.52], [m * 0.84, -0.62], [m * 0.86, -0.2], [m * 0.5, 0.16], [m * 0.06, 0.1]]), 0.5 * m, u * 0.05, PALE, 4 + m);
      satin(c, s(u, arc(m * 0.52, -0.24, 0.13, 0, Math.PI * 2, 10)), 0, u * 0.045, MADDER, 8 + m);
      stem(c, s(u, [[m * 0.03, -0.34], [m * 0.14, -0.62], [m * 0.32, -0.8]]), u * 0.045, BOOT, 9 + m);
    }
    satin(c, s(u, swell([[0, -0.36], [0, -0.1], [0, 0.4]], (t) => 0.1 + 0.03 * Math.sin(t * 6))), 0, u * 0.05, BOOT, 5);
  },
};

type Cloth = readonly [[number, number, number], string, string];
const GREEN: Cloth = [[62, 72, 52], '#b7a47a', '#fff0c8'];
const BLUE: Cloth = [[44, 54, 98], '#b7a47a', '#fff0c8'];
const PLAIN: Cloth = [[196, 180, 142], '#7d2119', '#d4614c'];
const RED: Cloth = [[118, 34, 26], '#c98a2c', '#ffdf8e'];
const DARK: Cloth = [[34, 38, 74], '#c98a2c', '#ffdf8e'];
const CLOTH: Record<Which, Cloth> = { laugh: BLUE, wince: PLAIN, pour: GREEN, boots: PLAIN, give: GREEN, send: BLUE, moth: RED };

const heart = (x: number, y: number, k: number, drop = 0): (readonly [number, number])[] =>
  Array.from({ length: 22 }, (_, i) => {
    const a = (i / 22) * Math.PI * 2;
    const [hx, hy] = [0.0625 * 16 * Math.sin(a) ** 3, -0.0625 * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))];
    return [x + hx * k, y + (hy + drop * hx * hx * Math.sign(hx) + drop * 0.4 * hx) * k] as const;
  });

/** What it does to a story: the same four signs that whoever is telling one has hung up over them. */
const SIGN: Partial<Record<Which, Draw>> = {
  laugh: (c, u) => {
    satin(c, s(u, arc(-0.8, 0.52, 0.17, 0, 6.3, 10)), 0.2, u * 0.09, GILT, 3);
    satin(c, s(u, arc(-0.38, 0.26, 0.26, 0, 6.3, 12)), 0.2, u * 0.09, GILT, 4);
    satin(c, s(u, arc(0.4, -0.18, 0.5, 0, 6.3, 14)), 0.2, u * 0.09, GILT, 5);
  },
  wince: (c, u) => {
    satin(c, s(u, swell(arc(0, 0, 0.62, -0.6, 1.4, 14), () => 0.17)), 0.4, u * 0.09, GILT, 3);
    satin(c, s(u, swell(arc(0, 0, 0.62, 2.0, 4.0, 14), () => 0.17)), 0.4, u * 0.09, GILT, 4);
    for (const [x, y, dx, dy] of [[0.5, -0.44, -0.1, -0.3], [-0.34, -0.56, 0.16, -0.24], [-0.32, 0.6, 0.18, 0.2], [0.06, 0.66, -0.02, 0.24]] as const) stem(c, s(u, [[x, y], [x + dx, y + dy]]), u * 0.09, PALE, 8 + x);
  },
  pour: (c, u) => satin(c, s(u, heart(0, -0.04, 0.8)), 0.3, u * 0.09, GILT, 4),
  boots: (c, u) => {
    // It has gone off: over on its side, and split, and running.
    c.save();
    c.translate(0, -0.12 * u);
    c.rotate(0.5);
    satin(c, s(u, heart(0, 0, 0.74)), 0.3, u * 0.09, { ...SKY, color: '#7b8dc9', shine: '#dfe7ff' }, 4);
    c.restore();
    for (const l of [[[0.12, -0.62], [-0.08, -0.36], [0.14, -0.16], [-0.12, 0.14]]] as const) stem(c, s(u, l), u * 0.13, NIGHT, 6);
    satin(c, s(u, [[-0.42, 0.9], [-0.56, 0.72], [-0.42, 0.46], [-0.28, 0.72]]), 0.3, u * 0.08, { ...SKY, color: '#7b8dc9', shine: '#dfe7ff' }, 7);
  },
  // It goes up the hill.
  send: (c, u) => {
    stem(c, s(u, [[-0.66, 0.6], [-0.26, 0.46], [0.02, 0.08], [0.3, -0.42]]), u * 0.17, GILT, 3);
    stem(c, s(u, [[0.36, -0.62], [-0.02, -0.4]]), u * 0.17, GILT, 5);
    stem(c, s(u, [[0.36, -0.62], [0.56, -0.24]]), u * 0.17, GILT, 6);
  },
  give: (c, u) => {
    stem(c, s(u, arc(-0.3, 0, 0.42, 0, 6.29, 20)), u * 0.2, GILT, 3);
    stem(c, s(u, arc(0.3, 0, 0.42, 0, 6.29, 20)), u * 0.2, MADDER, 4);
    stem(c, s(u, arc(-0.3, 0, 0.42, -0.9, 0.2, 8)), u * 0.2, GILT, 5);
  },
};

const CSS = `
.leans { position: absolute; inset: 0; z-index: 4; pointer-events: none; overflow: hidden; -webkit-user-select: none; user-select: none; }
.leans > * { position: absolute; left: 0; top: 0; will-change: transform, opacity; }
.leans canvas { position: absolute; left: 0; top: 0; }
.leans .gilt { opacity: 1; }
`;
let styled = false;

/** What there is to choose from this minute, and where she is. */
export interface Offered {
  /** The middle of her on the page, and how far out from there they go. Null when nobody is asking her anything. */
  round: { x: number; y: number; out: number; up: number } | null;
  lean: { how: Choice; k: number } | null;
  /** Whether there is somebody else to say it was; or a few lit windows, up behind her. */
  give: boolean;
  send?: boolean;
  /** Whether she has got it in her to say that that isn't how it went. */
  swear: boolean;
}
/** What to press, if there is anything to press. */
export type Keys = Partial<Record<Which, string>>;

interface Round {
  el: HTMLElement;
  gilt: HTMLCanvasElement;
  key: HTMLCanvasElement | null;
  /** How far it goes from the middle of it, with everything there is hanging off it: left, right, up and down. */
  reach: readonly [number, number, number, number];
  /** How much of it is there. */
  in: number;
  big: number;
  x: number;
  y: number;
}

export class Leans {
  readonly el = document.createElement('div');
  private readonly rounds = new Map<Which, Round>();
  private sewn = '';
  private r = 40;
  private at: NonNullable<Offered['round']> = { x: 0, y: 0, out: 100, up: 100 };
  private t = 0;
  private out = 0;
  private last: Choice | null = null;
  private k = 0;
  private w = 0;
  private h = 0;

  constructor() {
    this.el.className = 'leans';
    this.el.setAttribute('aria-hidden', 'true');
    if (styled) return;
    const css = document.createElement('style');
    css.textContent = CSS;
    document.head.append(css);
    styled = true;
  }

  /** Sews them all, for a page this big. */
  sew(w: number, h: number, keys: Keys): void {
    const id = `${w}x${h}x${devicePixelRatio}:${JSON.stringify(keys)}`;
    if (id === this.sewn) return;
    this.sewn = id;
    [this.w, this.h] = [w, h];
    const scale = Math.min(3, devicePixelRatio);
    this.r = clamp(h * 0.056, 27, 60);
    this.rounds.clear();
    this.el.replaceChildren();
    for (const which of [...WAYS, 'give', 'send', 'moth'] as const) {
      const r = which === 'moth' ? this.r * 1.12 : this.r;
      const el = document.createElement('div');
      const cloth = roundel(CLOTH[which], which.length * 7 + 3, r, scale, PICTURE[which]);
      const gilt = gilded(r, scale);
      gilt.className = 'gilt';
      el.append(cloth, gilt);
      const sign = SIGN[which];
      if (sign) {
        const small = roundel(DARK, which.length * 5, r * 0.45, scale, sign);
        small.style.transform = `translate(${r * 1.24}px, ${r * 1.16}px)`;
        el.append(small);
      }
      const name = keys[which];
      const key = name ? tab(name, r * 0.44, scale) : null;
      let reach: Round['reach'] = [r, r * 1.14, r, r * 1.06];
      if (key) {
        const [wide, high] = [parseFloat(key.style.width), parseFloat(key.style.height)];
        // On the side of it that is away from her, or underneath.
        const [kx, ky] = which === 'laugh' || which === 'give' || which === 'send' ? [OUT + r - wide / 2, OUT - r * 0.86] : which === 'wince' ? [OUT - wide * 0.82, OUT + r * 0.62] : which === 'moth' ? [OUT + r - wide / 2, OUT - r * 0.62] : which === 'boots' ? [OUT + r - wide / 2, OUT + r * 1.86] : [OUT + r * 2 - wide * 0.12, OUT + r * 0.3];
        key.style.transform = `translate(${kx}px, ${ky}px)`;
        el.append(key);
        const c = r + OUT;
        reach = [Math.max(reach[0], c - kx), Math.max(reach[1], kx + wide - c), Math.max(reach[2], c - ky), Math.max(reach[3], ky + high - c)];
      }
      if (which === 'moth') {
        // What it is she would say. It hangs off the bottom of it.
        const words = tape(['That’s *not*', 'how it went.'], { size: r * 0.4 }, scale, 5);
        words.style.transform = `translate(${OUT + r * 1.55}px, ${OUT + r - parseFloat(words.style.height) / 2}px)`;
        el.prepend(words);
      }
      el.style.width = el.style.height = `${(r + OUT) * 2}px`;
      el.style.opacity = '0';
      this.el.append(el);
      this.rounds.set(which, { el, gilt, key, reach, in: 0, big: 1, x: 0, y: 0 });
    }
  }

  /** What they cover, for whoever is putting words somewhere: the middle, the foot of it, and how big. */
  boxes(): { x: number; y: number; w: number; h: number }[] {
    const all: { x: number; y: number; w: number; h: number }[] = [];
    for (const [which, b] of this.rounds) {
      if (b.in < 0.3) continue;
      const r = this.r * (which === 'moth' ? 1.12 : 1);
      if (which === 'moth') all.push({ x: b.x + r * 2.8, y: b.y + r, w: r * 8, h: r * 2 });
      else all.push({ x: b.x, y: b.y + r * 1.3, w: r * 2.6, h: r * 2.6 });
    }
    return all;
  }

  /** And where a finger would go. */
  badges(): Badge[] {
    const all: Badge[] = [];
    for (const [which, b] of this.rounds) {
      if (b.in < 0.5) continue;
      const place = { x: b.x, y: b.y, r: this.r * 1.1 };
      if (which === 'moth') all.push({ ...place, patch: 'glimpse' });
      else if (which === 'give' || which === 'send') all.push({ ...place, patch: 'ring' });
      else all.push({ ...place, push: PUSH[which] as readonly [number, number] });
    }
    return all;
  }

  update(dt: number, o: Offered): void {
    this.t += dt;
    const { r } = this;
    if (o.round) {
      this.out += dt;
      // She only moves about a little, and they go with her when they first appear and not after that.
      const k = this.out < 0.05 ? 1 : 1 - Math.exp(-dt * 5);
      this.at.x += (o.round.x - this.at.x) * k;
      this.at.y += (o.round.y - this.at.y) * k;
      this.at.out += (o.round.out - this.at.out) * k;
      this.at.up += (o.round.up - this.at.up) * k;
    } else this.out = 0;
    if (o.lean) this.last = o.lean.how;
    // Once it has gone all the way round it stays round, for as long as there is any of it left to see.
    this.k += ((o.lean?.k ?? (o.round === null && this.k > 0.85 ? 1 : 0)) - this.k) * (1 - Math.exp(-dt * 26));
    const { at } = this;
    [...this.rounds].forEach(([which, b], i) => {
      const moth = which === 'moth';
      const wanted = moth ? o.swear : o.round !== null && (which !== 'give' || o.give) && (which !== 'send' || o.send === true) && this.out > 0.05 + 0.055 * i;
      b.in = clamp(b.in + (wanted ? dt / 0.3 : -dt / (which === this.last && !moth ? 0.4 : 0.14)), 0, 1);
      const [dx, dy] = moth ? [0, 0] : AT[which];
      const mine = !moth && o.lean?.how === which;
      const other = !moth && o.lean !== null && !mine;
      b.big += ((mine ? 1.24 + 0.06 * Math.sin(this.t * 13) * o.lean!.k : other ? 0.78 : 1) - b.big) * (1 - Math.exp(-dt * 14));
      if (moth) {
        b.x = Math.max(this.w * 0.055, r * 1.9);
        b.y = this.h - Math.max(this.h * 0.1, r * 1.8);
      } else {
        // Wherever she is sitting, nobody is to have half of one of them.
        const [left, right, up, down] = b.reach.map((v) => v * Math.max(1, b.big) + 5) as [number, number, number, number];
        b.x = clamp(at.x + dx * at.out, left, this.w - right);
        b.y = clamp(at.y + dy * at.up, up, this.h - down);
      }
      // They come up like something being pushed through from behind.
      const e = b.in < 1 ? 1 - (1 - b.in) ** 3 : 1;
      const size = (r * (moth ? 1.12 : 1) + OUT) * 2;
      const turn = (moth ? -5 : 4 * Math.sin(i * 2.3)) + (1 - e) * 24;
      b.el.style.opacity = String(Math.round(e * 100) / 100);
      b.el.style.filter = other ? 'brightness(0.8) saturate(0.85)' : '';
      b.el.style.transform = `translate(${b.x - size / 2}px, ${b.y - size / 2}px) scale(${(0.5 + 0.5 * e + 0.16 * Math.sin(e * Math.PI)) * b.big}) rotate(${turn}deg)`;
      // Sewn down, a stitch at a time, for as long as she is holding it.
      const round = moth ? 0 : which === this.last ? clamp(this.k * 1.04, 0, 1) : 0;
      const mask = round >= 0.999 ? 'none' : `conic-gradient(#000 ${round * 360}deg, transparent 0)`;
      b.gilt.style.maskImage = mask;
      b.gilt.style.webkitMaskImage = mask;
      b.gilt.style.opacity = round > 0.004 ? '1' : '0';
    });
  }
}

/** What is written on it, on a scrap of linen of its own. */
function tab(key: string, size: number, scale: number): HTMLCanvasElement {
  const pad = size * 0.3;
  const wide = Math.max(size * 1.5, wideOf(key, size) + size * 0.9);
  const [w, h] = [wide + pad * 2 + 4, size * 1.5 + pad * 2 + 4];
  const el = document.createElement('canvas');
  el.width = Math.ceil(w * scale);
  el.height = Math.ceil(h * scale);
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.save();
  c.shadowColor = 'rgba(4,4,14,0.7)';
  c.shadowBlur = 4 * scale;
  c.shadowOffsetY = 2 * scale;
  c.fillStyle = `rgb(${LINEN.join(',')})`;
  c.beginPath();
  c.roundRect(2, 2, w - 4, h - 4, size * 0.2);
  c.fill();
  c.restore();
  const pat = c.createPattern(weave(LINEN, 1.9 * scale, 4), 'repeat') as CanvasPattern;
  pat.setTransform(new DOMMatrix().scale(1 / scale));
  c.fillStyle = pat;
  c.beginPath();
  c.roundRect(2, 2, w - 4, h - 4, size * 0.2);
  c.fill();
  cap(c, key, 2 + pad, h / 2, wide, size);
  return el;
}
