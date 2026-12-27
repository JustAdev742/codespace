// What people say, on plain cloth tape beside whoever is saying it, with a length of yarn from the words to
// their mouth. Anybody who can't be seen has their face sewn on instead. The truth is not sewn on anything:
// it is painted, on a board, with a black edge, and nobody has ever kept one.

import { stepsOf, type SungLine } from '../audio/chorus.ts';
import { LEAD } from '../audio/song.ts';
import { BAR, EIGHTH } from '../audio/tune.ts';
import { wrapLines } from './font.ts';
import { page } from './page.ts';
import { INK, RED, badge, bead, notice, stave, tape, type Stave } from './sewn.ts';

export type How = 'shout' | 'talk' | 'mutter' | 'hero' | 'sing';
/** What it is written on: tape; tape twice the size, for whoever saw it; and a board, for the truth. */
export type On = 'tape' | 'banner' | 'board';

/** What she is, or has, or did, if you ask them. Nothing else that anybody leans on is worth the red thread. */
const TOLD = /fire|flame|burn|alight|glow|smok|wing|bird|crow|feather|fl[ey]w|\bfly|flap|horn|goat|bull|\bkings?\b|crown|\barms?\b|sleeves|hands?\b|gloves|giant|shadow|enormous|\bsize\b|\bbig\b|large|taller|church|roof|mill|river|water|puddle|boots?\b|legs?\b|hooves|clop|foot|feet|head|moon|iron|ghost|walking|nothing there|^the [A-Z]/i;

/** Where somebody's words have been put. */
interface Place {
  kind: 'near' | 'edge' | 'top' | 'low';
  /** From the top of their head, if they are near it; otherwise where it is in the picture. */
  x: number;
  y: number;
  /** Which end their face is on, if it has had to be sewn on: −1 left, 1 right. */
  face: -1 | 0 | 1;
}

interface Caption {
  who: number;
  /** And whoever is saying it with them. */
  with: readonly number[];
  how: How;
  on: On;
  el: HTMLDivElement;
  /** Whose words these are, for when they can't be seen. */
  face: HTMLCanvasElement | null;
  seed: number;
  /** The yarn between the words and the mouth: its dark side, itself, and the twist in it. */
  line: SVGPathElement[];
  w: number;
  h: number;
  t: number;
  life: number;
  /** Where it is, where it would be if it were stuck to them, and how far it still has to come. */
  x: number;
  y: number;
  ax: number;
  ay: number;
  dx: number;
  dy: number;
  place: Place | null;
  /** It has just been given somewhere else to be. */
  sent: boolean;
  /** All of it, face and all, where it is going to be. */
  box: Rect | null;
  /** When it was last put somewhere. */
  since: number;
  /** How much of the face has been sewn on, and at which end. */
  out: number;
  end: -1 | 1;
  placed: boolean;
  lean: number;
  /** If they are singing it: a knot of gold, and where it is to be, and when. */
  hop: { el: HTMLCanvasElement; to: { x: number; y: number; t: number }[] } | null;
}

export interface Spot {
  /** The top of their head. */
  x: number;
  y: number;
  /** Half as wide as their head is. */
  r: number;
  /** Where the words are coming out, if it can be seen. */
  mouth: { x: number; y: number } | null;
  /** How far away they are, in metres. */
  far: number;
  /** Out of the picture. */
  behind: boolean;
}

/** Something on the screen that words must not cover: its middle, how far it reaches, and how far down. */
export interface Round {
  x: number;
  y: number;
  r: number;
  low: number;
}

/** The same, but squarer: its middle, its bottom, its width and its height. Unless it is round after all, and has nothing in its corners. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  round?: boolean;
}

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
  round?: boolean;
}

/** Two people can talk at once and be followed. Three can't, with a fight going on. */
const MOST = 2;
/** From the edge of the picture. */
const PAD = 14;
/** How much of somebody's face, when it has been sewn on, sticks out past the end of the words. */
const LAP = 0.82;
/** From the bottom of the words to the top of the head. */
const OVER = 16;
const SVG = 'http://www.w3.org/2000/svg';

const rect = (b: Box): Rect => ({ l: b.x - b.w / 2, r: b.x + b.w / 2, t: b.y - b.h, b: b.y, round: b.round });
/** How much of `a` is under `b`: 0 to 1. */
const under = (a: Rect, b: Rect): number => (Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t))) / Math.max(1, (a.r - a.l) * (a.b - a.t));
const within = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(Math.max(lo, hi), v));
/** Whether `a` is on top of `f`, or as good as. */
const atop = (a: Rect, f: Rect): boolean => {
  if (!f.round) return a.l < f.r + 5 && a.r > f.l - 5 && a.t < f.b + 5 && a.b > f.t - 5;
  const [x, y] = [(f.l + f.r) / 2, (f.t + f.b) / 2];
  return Math.hypot(within(x, a.l, a.r) - x, within(y, a.t, a.b) - y) < (f.r - f.l) / 2 + 5;
};

/** What a line of a song looks like: how high each syllable goes, as a share of how high any of them do. */
export function staveOf(l: SungLine): Stave {
  const steps = stepsOf(l);
  const all = steps.map((s) => s.step);
  const [low, high] = [Math.min(...all), Math.max(...all)];
  // A line that hardly moves shouldn't look as though it does.
  const reach = Math.max(5, high - low) / 2;
  return { text: l.text, notes: steps.map((s) => ({ word: s.word, high: (s.step - (low + high) / 2) / reach })), feel: l.mood };
}

/** How big words are, on a page this high. */
const sizeOf = (scale: number): number => Math.max(14, Math.min(32, page.h * 0.0222)) * scale;
/** Somebody saying something, for anybody deciding how big that ought to be. */
export function sample(scale: number): HTMLElement {
  const box = document.createElement('div');
  box.append(tape(['About this big.'], { size: sizeOf(scale), thread: INK }, Math.min(2, devicePixelRatio), 5));
  return box;
}

export class Captions {
  readonly el = document.createElement('div');
  /** The same words for anybody who has the screen read to them. */
  private readonly live = document.createElement('div');
  private readonly threads = document.createElementNS(SVG, 'svg');
  private list: Caption[] = [];
  private n = 0;
  /** What the player has asked for. */
  scale = 1;
  on = true;
  /** What somebody looks like. */
  portrait: (who: number) => HTMLCanvasElement | null = () => null;
  private readonly name: (who: number) => string;

  constructor(name: (who: number) => string) {
    this.name = name;
    this.el.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2;transition:opacity .16s ease';
    this.live.setAttribute('aria-live', 'polite');
    this.live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
    this.threads.setAttribute('aria-hidden', 'true');
    this.threads.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible';
    this.el.append(this.live, this.threads);
  }

  private get base(): number {
    return sizeOf(this.scale);
  }

  /** In somebody's hand, there is one place for words, between their thumbs. */
  private get small(): boolean {
    return page.h < 560;
  }

  /** `song` is where in the tune it comes, if there is one, and `others` is whoever joins in. */
  say(who: number, text: string, how: How, on: On = 'tape', song: SungLine | null = null, others: readonly number[] = []): void {
    this.live.textContent = `${others.length ? 'Everybody' : this.name(who)}${song ? (song.by === 'marl' ? ', humming' : ', singing') : ''}: ${text.replaceAll('*', '')}`;
    if (!this.on) return;
    if (on === 'tape' && how !== 'hero' && !song) text = text.replace(/\*([^*]+)\*/g, (all, w: string) => (TOLD.test(w) ? all : `~${w}~`));
    for (const c of this.list.filter((c) => c.who === who)) this.drop(c);
    const loud = on !== 'tape' || how === 'hero';
    const size = this.base * (on === 'banner' ? 1.9 : on === 'board' ? 1.16 : how === 'hero' ? 2 : how === 'shout' ? 1.2 : how === 'mutter' ? 0.92 : 1);
    const max = (Math.min(page.w * (loud || this.small ? 0.5 : 0.3), size * (on === 'board' ? 26 : 20)) * 14) / size;
    const seed = ++this.n * 7 + who;
    const px = Math.min(2, devicePixelRatio);
    const sung = song ? stave(staveOf(song), size, Math.min(page.w * 0.46, size * 40), px, seed) : null;
    const strip = sung ? sung.el : on === 'board' ? notice(wrapLines(text.toUpperCase(), max), size, px, seed) : tape(wrapLines(text, max), { size, thread: how === 'hero' ? RED : INK }, px, seed);
    const el = document.createElement('div');
    const w = parseFloat(strip.style.width);
    const h = parseFloat(strip.style.height);
    el.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px;opacity:0;will-change:transform,opacity;transform-origin:50% 100%`;
    strip.style.position = 'absolute';
    el.append(strip);
    let hop: Caption['hop'] = null;
    if (sung && song) {
      const knot = bead(size * 0.66, px);
      knot.style.cssText += ';position:absolute;left:0;top:0;will-change:transform';
      el.append(knot);
      hop = { el: knot, to: [{ ...sung.start, t: 0 }, ...stepsOf(song).map((s, i) => ({ ...(sung.spots[i] as { x: number; y: number }), t: (s.slot + LEAD) * EIGHTH }))] };
    }
    this.el.append(el);
    const thick = Math.max(3, this.base * (loud ? 0.31 : 0.22));
    const yarn: [string, number, string][] = on === 'board' ? [['#0b0910', 2.4, ''], ['#15131a', 0, '']] : [['#120f1c', thick + 2.4, ''], [how === 'hero' ? '#b23a29' : '#eadfc0', thick, ''], [how === 'hero' ? '#6e1c17' : '#a28f68', thick * 0.8, `${(thick * 0.24).toFixed(1)} ${(thick * 0.72).toFixed(1)}`]];
    const line = yarn.map(([colour, wide, dash]) => {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('fill', on === 'board' ? colour : 'none');
      p.setAttribute('stroke', colour);
      p.setAttribute('stroke-width', wide.toFixed(1));
      p.setAttribute('stroke-linejoin', 'round');
      p.setAttribute('stroke-linecap', dash ? 'butt' : 'round');
      if (dash) p.setAttribute('stroke-dasharray', dash);
      p.setAttribute('opacity', '0');
      this.threads.append(p);
      return p;
    });
    const plain = text.replace(/[*~]/g, '').length;
    // The old words go before the new ones come. Nobody can talk a roomful of people out of a song, though.
    const up = this.list.filter((c) => c.life - c.t > 0.12 && (loud || !c.hop));
    // Where it has all been set up to be looked at, or there is hardly room to look at it, one is plenty.
    const most = loud || this.calm || this.small ? 0 : Math.max(0, MOST - 1 - Number(up.some((c) => c.on !== 'tape' && c.t < 1.2)) - Number(!song && this.list.some((c) => c.hop)));
    const spare = up.filter((c) => c.on === 'tape' || loud || c.t > 1.2).sort((a, b) => b.t / b.life - a.t / a.life);
    const go = spare.slice(0, Math.max(0, spare.length - most));
    for (const c of go) c.life = Math.max(c.t, 0) + 0.12;
    this.list.push({ who, with: others, how, on, el, face: null, seed, line, w, h, t: go.length && !song ? -0.1 : 0, life: song ? 2 * BAR * EIGHTH + 0.12 : (loud ? 1.9 : 1.25) + plain * 0.052, x: 0, y: 0, ax: 0, ay: 0, dx: 0, dy: 0, place: null, sent: false, box: null, since: -9, out: 0, end: -1, placed: false, lean: on === 'board' ? 0 : (((seed * 37) % 100) / 100 - 0.5) * (song ? 0.5 : 1), hop });
  }

  /** Somebody who has only just turned up may have started talking before anybody had a look at them. */
  private sew(c: Caption): void {
    const pic = c.face ? null : this.portrait(c.who);
    if (!pic) return;
    const px = Math.min(2, devicePixelRatio);
    const wide = Math.max(56, this.base * (c.on === 'tape' ? 5 : 5.4));
    c.face = badge(pic, wide, px, c.seed, c.on === 'board');
    // Three of them will do for everybody.
    const more = c.with.map((id) => this.portrait(id)).filter((p) => p !== null).slice(0, 2);
    if (more.length) {
      const row = document.createElement('canvas');
      const by = wide * 0.52;
      row.width = Math.ceil((wide + by * more.length) * px);
      row.height = c.face.height;
      row.style.width = `${wide + by * more.length}px`;
      row.style.height = c.face.style.height;
      const g = row.getContext('2d') as CanvasRenderingContext2D;
      more.forEach((p, i) => g.drawImage(badge(p, wide, px, c.seed + 5 + i), by * (more.length - i) * px, 0));
      g.drawImage(c.face, 0, 0);
      c.face = row;
    }
    c.face.style.cssText += ';position:absolute;top:50%;opacity:0';
    c.el.append(c.face);
  }

  private drop(c: Caption): void {
    c.el.remove();
    for (const l of c.line) l.remove();
    this.list = this.list.filter((o) => o !== c);
  }

  /** Puts the words out of sight, without losing any, while something else is being read. */
  set hidden(on: boolean) {
    const to = on ? '0' : '1';
    if (this.el.style.opacity !== to) this.el.style.opacity = to;
  }

  private whom: number | null = null;
  /** In a picture that has been set up there is nothing to miss, and words belong next to whoever says them. */
  calm = false;
  /** Two people are looking at half of it each, and nobody can read words that have a seam down the middle of them. */
  split = false;

  /** While one person is being looked at, theirs are the only words worth reading. */
  only(who: number | null): void {
    if (who === this.whom) return;
    this.whom = who;
    this.cut();
  }

  /** Whoever was in the middle of saying something isn't any more. */
  hush(): void {
    for (const c of this.list) c.life = Math.min(c.life, c.t + 0.1);
  }

  /** Whoever was in the middle of singing something. The knot stops where it is, and nobody comes along to finish the line. */
  stop(who: number): void {
    for (const c of this.list) {
      if (c.who !== who || !c.hop) continue;
      const at = c.t;
      c.hop.to = c.hop.to.filter((p) => p.t <= at);
      c.life = at + 3.4;
    }
  }

  /** The picture has changed under them, so nobody's words slide across it to where they are now. */
  cut(): void {
    for (const c of this.list) {
      c.placed = false;
      c.place = null;
      c.out = 0;
      // It was about the last picture, and there has been time to read it.
      if (!c.hop && c.t > c.life * 0.45) c.life = Math.min(c.life, c.t + 0.06);
    }
  }

  /** The words themselves, and all of it with the face, if they were here. */
  private lie(c: Caption, p: Place, s: Spot | null, size: number): { x: number; y: number; all: Rect } {
    const [w, h] = [c.w * size, c.h * size];
    const wide = p.face && c.face ? parseFloat(c.face.style.width) * LAP * size : 0;
    const tall = p.face && c.face ? parseFloat(c.face.style.height) * 0.47 * size : 0;
    const [l, r] = [p.face < 0 ? wide : 0, p.face > 0 ? wide : 0];
    const at = p.kind === 'near' && s ? { x: s.x + p.x, y: s.y + p.y } : p;
    const half = Math.max(h / 2, tall);
    const [from, to] = !this.split || p.kind === 'top' ? [0, page.w] : (p.kind === 'near' && s ? s.x : at.x) < page.w / 2 ? [0, page.w / 2] : [page.w / 2, page.w];
    const x = within(at.x, from + PAD + w / 2 + l, to - PAD - w / 2 - r);
    const mid = within(at.y - h / 2, PAD + half, page.h * 0.955 - half);
    return { x, y: mid + h / 2, all: { l: x - w / 2 - l, r: x + w / 2 + r, t: mid - half, b: mid + half } };
  }

  /** How bad a place it is. Over anything that can't be covered, it is no place at all. */
  private cost(c: Caption, p: Place, s: Spot | null, size: number, full: readonly Rect[], her: readonly Rect[], poles: readonly Rect[], faces: readonly Rect[]): number {
    const [W, H] = [page.w, page.h];
    const { x, y, all } = this.lie(c, p, s, size);
    if (full.some((f) => atop(all, f))) return Infinity;
    let n = 0;
    // Either of theirs can be anywhere; anybody else's, and anything's, had better not be on top of them.
    if (c.who >= 0 || c.who < -2) {
      for (const f of her) {
        const u = under(all, f);
        if (u > 0) n += 0.35 + 2 * u;
      }
      // Nobody came to look at the words.
      if (this.whom === null && !this.calm)
        for (const m of this.split ? [W * 0.25, W * 0.75] : [W * 0.5]) n += (c.on === 'tape' ? 0.5 : 0.35) * under(all, { l: m - (this.split ? W * 0.1 : W * 0.16), r: m + (this.split ? W * 0.1 : W * 0.16), t: H * 0.3, b: H * 0.9 });
    }
    n += 0.2 * Math.min(2, poles.filter((f) => under(f, all) > 0).length);
    // Nobody can press what they can't read.
    if (this.tags.some((f) => under(f, all) > 0.04)) n += 1.4;
    // Nor to look at the words instead of at whoever is hearing them.
    for (const f of faces) {
      const u = under(f, all);
      if (u > 0) n += 0.25 + 0.6 * u;
    }
    if (p.kind === 'near' && s) {
      const m = s.mouth ?? { x: s.x, y: s.y };
      const face: Rect = { l: s.x - s.r * 1.25, r: s.x + s.r * 1.25, t: s.y, b: s.y + s.r * 2.7 };
      if (under(face, all) > 0) n += 1;
      const from = { x: within(m.x, all.l, all.r), y: within(m.y, all.t, all.b) };
      n += (0.95 * Math.hypot(m.x - from.x, m.y - from.y)) / H;
      // It has been pushed away from them by the edge of the picture.
      n += (1.5 * Math.hypot(x - s.x - p.x, y - s.y - p.y)) / H;
      if (c.who >= 0 || c.who < -2)
        for (let i = 1; i < 7; i++) {
          const q = { x: from.x + ((m.x - from.x) * i) / 7, y: from.y + ((m.y - from.y) * i) / 7 };
          // If they are standing nose to nose there is no way round.
          if (her.some((f) => q.x > f.l && q.x < f.r && q.y > f.t && q.y < f.b)) n += this.calm ? 0.03 : 0.12;
        }
      // Yarn is only yarn, until it is across somebody's nose.
      for (const f of faces) {
        if (m.x > f.l && m.x < f.r && m.y > f.t && m.y < f.b) continue;
        for (let i = 0; i < 7; i++) {
          const q = { x: from.x + ((m.x - from.x) * i) / 7, y: from.y + ((m.y - from.y) * i) / 7 };
          if (q.x > f.l && q.x < f.r && q.y > f.t && q.y < f.b) n += 0.14;
        }
      }
      // Beside them is where their hands are, and if it has all been set up to be looked at, so is the rest of it.
      if (all.b > s.y + s.r * 2) n += this.calm ? 0.3 : 0.1;
      // Not behind their back, or the yarn has to go across their face to get to their mouth.
      if (s.mouth && Math.abs(m.x - s.x) > s.r * 0.3 && (x - s.x) * Math.sign(m.x - s.x) < -c.w * size * 0.2) n += 0.3;
    } else if (p.kind === 'low') n += 0.12;
    else {
      n += p.kind === 'top' ? 0.16 : 0.24;
      // Standing there in plain view, in a picture that was set up for him to be in.
      if (this.calm && s && !s.behind) n += 0.6;
      if (s && p.kind === 'edge') n += (0.35 * Math.abs(y - s.y)) / H + (s.x < W / 2 === p.x < W / 2 ? 0 : 0.2);
    }
    return n;
  }

  /** Right up against whatever there is in the way, on every side of it. */
  private beside(c: Caption, s: Spot | null, size: number, full: readonly Rect[]): Place[] {
    const [W, H] = [page.w, page.h];
    const [w, h] = [c.w * size, c.h * size];
    const far = c.face ? parseFloat(c.face.style.width) * LAP * size : 0;
    const out: Place[] = [];
    for (const f of full) {
      if (s && !s.behind) {
        const m = s.mouth ? s.mouth.y - s.y : s.r;
        for (const x of [f.l - 8 - w / 2, f.r + 8 + w / 2]) for (const k of [0, 0.5, 1]) out.push({ kind: 'near', x: x - s.x, y: m + h * k, face: 0 });
        for (const y of [f.t - 8, f.b + 8 + h]) for (const x of [0, -0.36 * w, 0.36 * w]) out.push({ kind: 'near', x, y: y - s.y, face: 0 });
      }
      if (c.who >= 0 || c.face)
        for (const end of [-1, 1] as const) {
          for (const x of [f.l - 8 - w / 2 - (end > 0 ? far : 0), f.r + 8 + w / 2 + (end < 0 ? far : 0)]) for (const y of [0.2, 0.4, 0.6, 0.8, 1]) out.push({ kind: 'edge', x, y: H * y, face: end });
          for (const y of [f.t - 8, f.b + 8 + h]) for (const x of [0.5, 0.3, 0.7]) out.push({ kind: 'edge', x: W * x, y, face: end });
        }
    }
    return out;
  }

  /** `others` are words that are up already, and that would have to get out of the way. */
  private choose(c: Caption, s: Spot | null, size: number, full: readonly Rect[], her: readonly Rect[], poles: readonly Rect[], faces: readonly Rect[], others: readonly Rect[]): Place {
    const [W, H] = [page.w, page.h];
    const [w, h] = [c.w * size, c.h * size];
    const tries: Place[] = [];
    // Words can only go and stand by themselves if there is a face to go with them.
    const known = c.who >= 0 || c.face !== null;
    if (s && !s.behind) {
      // Too small to tell from the next one, or on a board: their face as well.
      const face = known && (c.on === 'board' || s.r < 8) ? (s.x < W / 2 ? -1 : 1) : 0;
      for (const up of [0, 1, 2, 3, 4])
        for (const x of [0, -0.36 * w, 0.36 * w, -0.5 * w - s.r * 1.2, 0.5 * w + s.r * 1.2]) tries.push({ kind: 'near', x, y: -OVER - up * (h * 0.5 + 14), face });
      const m = s.mouth ? s.mouth.y - s.y : s.r;
      for (const side of [-1, 1]) for (const k of [0, 0.5]) tries.push({ kind: 'near', x: side * (w / 2 + s.r * 1.7 + 14), y: m + h * (0.5 - k), face });
    }
    if (known && this.small) for (const x of [0.5, 0.42, 0.58]) tries.push({ kind: 'low', x: W * x, y: H, face: -1 });
    if (known) {
      for (const side of [-1, 1] as const) for (let y = H * 0.12; y < H * 0.9; y += 30) tries.push({ kind: 'edge', x: side < 0 ? 0 : W, y, face: side });
      if (c.on !== 'tape') for (const x of [0.5, 0.36, 0.64]) tries.push({ kind: 'top', x: W * x, y: h + H * 0.045, face: -1 });
    }
    let best = tries[0] ?? { kind: 'low', x: W / 2, y: H * 0.93, face: 0 as const };
    let least = Infinity;
    const weigh = (p: Place): void => {
      let n = this.cost(c, p, s, size, full, her, poles, faces);
      if (n < least && others.length) {
        const { all } = this.lie(c, p, s, size);
        if (others.some((o) => under(all, o) > 0)) n += 0.6;
      }
      if (n < least) [least, best] = [n, p];
    };
    tries.forEach(weigh);
    // Everywhere it would have liked to be is on top of something.
    if (least === Infinity) this.beside(c, s, size, full).forEach(weigh);
    return best;
  }

  /** What there is to press, wherever it is tied on. */
  private tags: Rect[] = [];

  /** `at` says where on the screen somebody's head is, `clear` and `keep` what has to stay in plain sight, `poles` and `heads` what had better, `sewn` where there is something in the way already, and `tags` where there is something to be read. */
  update(dt: number, at: (who: number) => Spot | null, clear: Round | null = null, keep: readonly Box[] = [], poles: readonly Box[] = [], sewn: readonly Box[] = [], heads: readonly Box[] = [], tags: readonly Box[] = []): void {
    this.tags = tags.map(rect);
    const full: Rect[] = clear ? [{ l: clear.x - clear.r, r: clear.x + clear.r, t: clear.y - clear.r, b: clear.y + clear.low }] : [];
    full.push(...sewn.map(rect));
    const her = keep.map(rect);
    const sharp = poles.map(rect);
    const faces = heads.map(rect);
    for (const c of [...this.list]) {
      c.t += dt;
      if (c.t > c.life) this.drop(c);
    }
    // Whoever is worth hearing gets the room first, and after that whoever spoke first.
    const order = [...this.list].sort((a, b) => Number(a.on === 'tape') - Number(b.on === 'tape'));
    for (const [i, c] of order.entries()) {
      if ((this.whom !== null && c.who !== this.whom) || c.t < 0) {
        c.box = null;
        c.el.style.opacity = '0';
        for (const l of c.line) l.setAttribute('opacity', '0');
        continue;
      }
      const s = at(c.who);
      this.sew(c);
      const size = c.on === 'tape' && c.how !== 'hero' && s && !s.behind ? within(1.16 - s.far / 48, 0.8, 1) : 1;
      const others = order.slice(i + 1).flatMap((o) => (o.box ? [o.box] : []));
      if (c.place) {
        const lost = c.place.kind === 'near' && (!s || s.behind);
        const now = this.cost(c, c.place, s, size, full, her, sharp, faces);
        // Somebody else's words have just been put down on top of them, or it has been a bad place for a while, or whoever it is has turned up.
        const bad = c.place.kind === 'edge' && s && !s.behind ? 0.42 : 0.62;
        if (lost || now === Infinity || (c.t - c.since > 0.3 && now > bad)) {
          const to = this.choose(c, s, size, full, her, sharp, faces, others);
          if (lost || this.cost(c, to, s, size, full, her, sharp, faces) < now - 0.2) {
            c.place = to;
            c.sent = true;
          }
          c.since = c.t;
        }
      } else {
        c.place = this.choose(c, s, size, full, her, sharp, faces, others);
        c.since = c.t;
      }
      const p = this.lie(c, c.place, s, size);
      c.box = p.all;
      full.push(p.all);
      const near = c.place.kind === 'near' && s && !s.behind;
      if (c.place.face) c.end = c.place.face;
      const to = c.place.face ? 1 : 0;
      c.out = c.placed ? c.out + Math.sign(to - c.out) * Math.min(Math.abs(to - c.out), dt * 7) : to;
      const also = near ? c.with.map(at).filter((o): o is Spot => o !== null && !o.behind && o.mouth !== null) : [];
      this.put(c, p.x, p.y, size, dt, near ? s : null, also);
    }
  }

  private put(c: Caption, x: number, y: number, size: number, dt: number, s: Spot | null, also: readonly Spot[]): void {
    if (!c.placed) {
      c.ax = x;
      c.ay = y;
      c.dx = c.dy = 0;
      c.placed = true;
    } else if (c.sent) {
      c.dx = c.x - x;
      c.dy = c.y - y;
      c.ax = x;
      c.ay = y;
    }
    c.sent = false;
    // It doesn't nod when they do, but it goes where they go, however fast anybody looks round.
    const stuck = 1 - Math.exp(-dt * (14 + 0.6 * Math.hypot(x - c.ax, y - c.ay)));
    c.ax += (x - c.ax) * stuck;
    c.ay += (y - c.ay) * stuck;
    // Words on their way from one place to another can't be read, and shouldn't be got in the way of any that can.
    const away = Math.min(1, Math.max(0, (Math.hypot(c.dx, c.dy) - 26) / 80));
    const left = Math.exp(-dt * 14);
    c.dx *= left;
    c.dy *= left;
    c.x = c.ax + c.dx;
    c.y = c.ay + c.dy;
    const up = Math.min(1, c.t / 0.13);
    const go = Math.min(1, (c.life - c.t) / 0.2);
    // A shout jumps. A board arrives like a board.
    const board = c.on === 'board';
    const loud = c.how === 'shout' && !board ? 1 : 0;
    const pop = board ? 1.16 - 0.16 * up ** 2 : 0.8 + 0.2 * (1 - (1 - up) ** 3) + loud * 0.09 * Math.max(0, 1 - c.t / 0.28);
    const shake = loud * Math.max(0, 1 - c.t / 0.4) * 2.2;
    const a = c.lean * 2.6 + shake * Math.sin(c.t * 70) + (board ? 1.4 * Math.exp(-c.t * 9) * Math.cos(c.t * 40) : 0);
    const seen = Math.max(0, Math.min(up * 2, go)) * (1 - 0.88 * away);
    const top = c.y - c.h + (1 - go) * -8;
    c.el.style.opacity = seen.toFixed(3);
    c.el.style.transform = `translate(${(c.x - c.w / 2).toFixed(1)}px, ${top.toFixed(1)}px) rotate(${a.toFixed(2)}deg) scale(${(pop * size).toFixed(3)})`;
    if (c.hop) this.bounce(c.hop, c.t);
    if (c.face) {
      const wide = parseFloat(c.face.style.width);
      c.face.style.opacity = c.out.toFixed(2);
      c.face.style.transform = `translate(${c.end < 0 ? -wide * LAP : c.w - wide * (1 - LAP)}px, -50%) scale(${(0.5 + 0.5 * c.out).toFixed(2)})`;
    }
    // One length of yarn each, out of the same words.
    const d = s ? [s, ...also].map((o) => this.tail(c, o, size)).join('') : '';
    c.line.forEach((l, i) => {
      l.setAttribute('d', d || 'M0 0');
      l.setAttribute('opacity', d ? (seen * (i ? 1 : 0.7)).toFixed(2) : '0');
    });
  }

  /** The knot comes down on every syllable exactly when they do. */
  private bounce(hop: NonNullable<Caption['hop']>, t: number): void {
    const n = Math.max(0, hop.to.findLastIndex((p) => p.t <= t));
    const a = hop.to[n] as { x: number; y: number; t: number };
    const b = hop.to[n + 1];
    const r = parseFloat(hop.el.style.width) / 2;
    let [x, y] = [a.x, a.y];
    if (b) {
      const k = within((t - a.t) / Math.max(0.05, b.t - a.t), 0, 1);
      x += (b.x - a.x) * k;
      y += (b.y - a.y) * k - 4 * k * (1 - k) * r * (1.5 + 3 * Math.min(1, b.t - a.t));
    }
    // It is only thread. It gives a little when it lands.
    const give = 0.3 * Math.exp(-(t - a.t) * 16);
    hop.el.style.transform = `translate(${(x - r).toFixed(1)}px, ${(y - r).toFixed(1)}px) scale(${(1 + give * 0.6).toFixed(3)}, ${(1 - give).toFixed(3)})`;
  }

  /** From the words to beside the mouth. It points at it. It doesn't go across anybody's face to do that. */
  private tail(c: Caption, s: Spot, size: number): string {
    const [w, h] = [c.w * size, c.h * size];
    const r: Rect = { l: c.x - w / 2 + 12, r: c.x + w / 2 - 12, t: c.y - h + 4, b: c.y - 6 };
    const m = s.mouth ?? { x: s.x, y: s.y };
    const turned = s.mouth ? m.x - s.x : 0;
    const beside = m.y < r.b && m.y > r.t - s.r;
    let way = beside || Math.abs(turned) <= s.r * 0.3 ? Math.sign(c.x - m.x) || 1 : Math.sign(turned);
    const over = within(m.x + way * (s.r * 1.2 + 5), r.l, r.r);
    // The words may be all on the other side of them.
    if (!beside && (over - s.x) * way < 0) way = -way;
    const from = beside ? { x: c.x < m.x ? r.r + 8 : r.l - 8, y: within(m.y, r.t + 6, r.b - 4) } : { x: s.mouth ? over : within(m.x + within(c.x - m.x, -s.r * 0.5, s.r * 0.5), r.l, r.r), y: m.y > r.b ? r.b : r.t };
    /** How far out the side of the face is, or the mouth if that is further. */
    const cheek = way > 0 ? Math.max(s.x + s.r * 0.98, m.x + s.r * 0.16) : Math.min(s.x - s.r * 0.98, m.x - s.r * 0.16);
    // Words that are only just wide enough to go over the top of somebody can only point at the top of them.
    const crown = !s.mouth || (!beside && (from.x - cheek) * way < -2);
    const end = crown ? { x: from.x, y: m.y > r.b ? s.y + (s.mouth ? s.r * 0.3 : -2) : m.y + s.r * 0.7 } : { x: cheek, y: m.y };
    if (Math.hypot(end.x - from.x, end.y - from.y) < 9) return '';
    const bend = beside || crown ? { x: (from.x + end.x) / 2, y: (from.y + end.y) / 2 + Math.min(14, Math.abs(end.x - from.x) * 0.16) } : { x: from.x + (end.x - from.x) * 0.1 + way * s.r * 0.1, y: end.y - (end.y - from.y) * 0.06 };
    const n = (v: number): string => v.toFixed(1);
    if (c.on !== 'board') return `M${n(from.x)} ${n(from.y)}Q${n(bend.x)} ${n(bend.y)} ${n(end.x)} ${n(end.y)}`;
    // A wedge, sawn from the same board.
    const [bx, by] = beside ? [0, Math.min(11, h * 0.2)] : [Math.min(13, w * 0.1), 0];
    return `M${n(from.x - bx)} ${n(from.y - by)}L${n(from.x + bx)} ${n(from.y + by)}Q${n(bend.x + bx * 0.3)} ${n(bend.y + by * 0.3)} ${n(end.x)} ${n(end.y)}Q${n(bend.x - bx * 0.3)} ${n(bend.y - by * 0.3)} ${n(from.x - bx)} ${n(from.y - by)}Z`;
  }

  clear(): void {
    for (const c of [...this.list]) this.drop(c);
  }
}
