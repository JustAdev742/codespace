// What people say, on plain cloth tape, over the head of whoever is saying it, with a loose thread hanging
// down to their mouth. Anybody out of sight has their face sewn on beside it, so that it is still theirs.

import { wrapLines } from './font.ts';
import { INK, PALE, INDIGO, badge, tape, type TapeStyle } from './sewn.ts';

export type How = 'shout' | 'talk' | 'mutter' | 'hero';

interface Caption {
  who: number;
  how: How;
  el: HTMLDivElement;
  strip: HTMLCanvasElement;
  /** Whose words these are, for when they can't be seen. */
  face: HTMLCanvasElement | null;
  seed: number;
  /** The thread between the words and the mouth: its dark side, and itself. */
  line: [SVGPathElement, SVGPathElement];
  w: number;
  h: number;
  /** How big it was when it was cut. */
  cut: number;
  t: number;
  life: number;
  x: number;
  y: number;
  /** Which edge of the picture they are out beyond: −1 left, 1 right, 0 neither. */
  side: number;
  /** And how far out it has gone, 0 to 1. */
  out: number;
  /** How far down that edge, once it has been given a place there. It keeps it: nobody can read words that move. */
  slot: number | null;
  placed: boolean;
  lean: number;
  big: boolean;
}

export interface Spot {
  /** The top of their head. */
  x: number;
  y: number;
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

/** The same, but squarer, and only if there is anywhere else to put them: its middle, its bottom, its width and its height. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Three people can talk at once and be followed; five can't. */
const MOST = 3;
/** From the edge of the picture. */
const PAD = 12;
/** From the bottom of the words to the top of the head. */
const OVER = 15;
const SVG = 'http://www.w3.org/2000/svg';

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
    this.el.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:2;transition:opacity .18s ease';
    this.live.setAttribute('aria-live', 'polite');
    this.live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
    this.threads.setAttribute('aria-hidden', 'true');
    this.threads.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible';
    this.el.append(this.live, this.threads);
  }

  say(who: number, text: string, how: How, big = false): void {
    this.live.textContent = `${this.name(who)}: ${text.replaceAll('*', '')}`;
    if (!this.on) return;
    for (const c of this.list.filter((c) => c.who === who)) this.drop(c);
    const base = Math.max(13, Math.min(27, innerHeight * 0.0176)) * this.scale;
    const size = base * (big ? 1.9 : how === 'shout' ? 1.2 : how === 'mutter' ? 0.92 : how === 'hero' ? 1.25 : 1);
    const max = (Math.min(innerWidth * (big ? 0.5 : 0.3), size * 20) * 14) / size;
    const style: TapeStyle = { size, thread: how === 'hero' ? PALE : INK, cloth: how === 'hero' ? INDIGO : undefined };
    const seed = ++this.n * 7 + who;
    const px = Math.min(2, devicePixelRatio);
    const strip = tape(wrapLines(text, max), style, px, seed);
    const el = document.createElement('div');
    const w = parseFloat(strip.style.width);
    const h = parseFloat(strip.style.height);
    el.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px;opacity:0;will-change:transform,opacity;transform-origin:50% 100%`;
    strip.style.position = 'absolute';
    el.append(strip);
    this.el.append(el);
    const line = ['#120f1c', how === 'hero' ? '#8f9bd0' : '#e6d9b8'].map((c, i) => {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', c);
      p.setAttribute('stroke-width', String(i ? 1.9 : 3.6));
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('opacity', '0');
      this.threads.append(p);
      return p;
    }) as [SVGPathElement, SVGPathElement];
    const plain = text.replaceAll('*', '').length;
    this.list.push({ who, how, el, strip, face: null, seed, line, w, h, cut: size, t: 0, life: (big ? 2 : 1.25) + plain * 0.052, x: 0, y: 0, side: 0, out: 0, slot: null, placed: false, lean: ((seed * 37) % 100) / 100 - 0.5, big });
    // Whoever has been heard out goes first, and the one who saw it goes last.
    const up = this.list.filter((c) => c.life - c.t > 0.23);
    const spare = up.slice(0, -1).sort((a, b) => Number(a.big && a.t < 1.7) - Number(b.big && b.t < 1.7) || b.t / b.life - a.t / a.life);
    for (const c of spare.slice(0, Math.max(0, up.length - MOST))) c.life = c.t + 0.22;
  }

  /** Somebody who has only just turned up may have started talking before anybody had a look at them. */
  private sew(c: Caption): void {
    const pic = c.face || c.how === 'hero' ? null : this.portrait(c.who);
    if (!pic) return;
    const base = Math.max(13, Math.min(27, innerHeight * 0.0176)) * this.scale;
    c.face = badge(pic, Math.max(52, base * 3.7), Math.min(2, devicePixelRatio), c.seed);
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

  /** The picture has changed under them, so nobody's words slide across it to where they are now. */
  cut(): void {
    for (const c of this.list) {
      c.placed = false;
      c.side = c.out = 0;
      c.slot = null;
    }
  }

  /** `at` says where on the screen somebody's head is, and `clear` what has to stay in plain sight. */
  update(dt: number, at: (who: number) => Spot | null, clear: Round | null = null, keep: readonly Box[] = []): void {
    const W = innerWidth;
    const H = innerHeight;
    const boxes: Box[] = [];
    if (clear) boxes.push({ x: clear.x, y: clear.y + clear.low, w: clear.r * 2, h: clear.r + clear.low });
    for (const c of [...this.list]) {
      c.t += dt;
      if (c.t > c.life) this.drop(c);
    }
    const spots = new Map<Caption, Spot | null>();
    for (const c of this.list) {
      if (this.whom !== null && c.who !== this.whom) {
        c.el.style.opacity = '0';
        for (const l of c.line) l.setAttribute('opacity', '0');
        continue;
      }
      const s = at(c.who);
      spots.set(c, s);
      const was = c.side;
      if (s?.behind) c.side ||= s.x < W / 2 ? -1 : 1;
      else c.side = 0;
      if (c.side !== was) c.slot = null;
      if (c.side) this.sew(c);
      const to = c.side ? 1 : 0;
      c.out = c.placed ? c.out + Math.sign(to - c.out) * Math.min(Math.abs(to - c.out), dt * 7) : to;
    }
    // Those out of sight speak from the edge they are beyond, one under another, the first to speak at the top.
    for (const side of [-1, 1]) {
      const col = [...spots.keys()].filter((c) => c.side === side);
      const high = (c: Caption): number => Math.max(c.h, c.face ? parseFloat(c.face.style.height) * 0.94 : 0);
      const broad = (c: Caption): number => c.w + (c.face ? parseFloat(c.face.style.width) * 0.62 : 0);
      let first = H * 0.46;
      if (clear && Math.abs(clear.x - (side < 0 ? 0 : W)) < clear.r + 260) first = Math.max(first, clear.y + clear.low + 10);
      const taken = col.filter((c) => c.slot !== null).map((c) => ({ y: c.slot as number, h: high(c) }));
      for (const c of col) {
        if (c.slot !== null) continue;
        const tall = high(c);
        // Nor on top of anything already being read by somebody who can be seen.
        const reach = PAD + broad(c) + 8;
        const there = [...spots.keys()].filter((o) => !o.side && o.placed && (side < 0 ? o.x - o.w / 2 < reach : o.x + o.w / 2 > W - reach)).map((o) => ({ y: o.y - o.h, h: o.h }));
        const full = [...taken, ...there];
        const free = (y: number): boolean => y > PAD && y + tall < H - PAD && full.every((t) => y + tall + 8 <= t.y || t.y + t.h + 8 <= y);
        // The nearest gap to where the last one was going to be read.
        const tries = [first, ...full.flatMap((t) => [t.y + t.h + 8.5, t.y - tall - 8.5])].filter(free);
        c.slot = tries.sort((a, b) => Math.abs(a - first) + (a < first ? 40 : 0) - Math.abs(b - first) - (b < first ? 40 : 0))[0] ?? first;
        taken.push({ y: c.slot, h: tall });
      }
      for (const c of col) {
        const tall = high(c);
        const y = c.slot as number;
        const wide = broad(c);
        const x = side < 0 ? PAD + wide - c.w / 2 : W - PAD - wide + c.w / 2;
        const b = { x, y: y + tall / 2 + c.h / 2, w: c.w, h: c.h };
        boxes.push({ x: side < 0 ? PAD + wide / 2 : W - PAD - wide / 2, y: y + tall, w: wide, h: tall });
        this.put(c, b.x, b.y, 1, dt, null, false);
      }
    }
    // Everybody else, over their own head. Whoever spoke first stays put, and the next one finds room round them.
    for (const [c, s] of spots) {
      if (c.side) continue;
      const size = s ? Math.max(0.78, Math.min(1, 1.16 - s.far / 48)) : 1;
      const w = c.w * size;
      const h = c.h * size;
      const hx = s ? s.x : W / 2;
      const hy = s ? s.y : H * 0.3;
      const x = Math.max(w / 2 + PAD, Math.min(W - w / 2 - PAD, hx));
      const y = Math.max(h + PAD, Math.min(H * 0.93, hy - OVER));
      const over = (b: Box, u: number, v: number): boolean => Math.abs(b.x - u) < (b.w + w) / 2 + 3 && v > b.y - b.h - 3 && v - h < b.y + 3;
      const clash = (u: number, v: number): boolean => boxes.some((b) => over(b, u, v));
      const inside = (u: number, v: number): boolean => v - h > PAD - 1 && v < H * 0.93 + 1 && u - w / 2 > PAD - 1 && u + w / 2 < W - PAD + 1;
      let [nx, ny] = [x, y];
      if (clash(x, y) || keep.some((b) => over(b, x, y))) {
        const [u, v] = c.placed ? [c.x, c.y] : [x, y];
        const all = [...boxes, ...keep];
        const downs = [y, ...all.flatMap((b) => [b.y - b.h - 5, b.y + h + 5])];
        const acrosses = [x, ...all.flatMap((b) => [b.x - (b.w + w) / 2 - 5, b.x + (b.w + w) / 2 + 5])];
        let least = clash(x, y) ? Infinity : H * 0.95;
        for (const p of acrosses)
          for (const q of downs) {
            if (!inside(p, q) || clash(p, q)) continue;
            // Up is where words go; down is across the face of whoever is saying them; and nobody came to look at the words.
            const low = Math.max(0, q - y) * 1.2 + (q - h < hy + 60 && q > hy - 4 && Math.abs(p - hx) < w / 2 + 18 ? H * 0.3 : 0);
            const far = Math.abs(p - u) * 0.5 + Math.abs(q - v) * 0.6 + Math.hypot((p - x) * 1.1, q - y) + low + (keep.some((b) => over(b, p, q)) ? H * 0.95 : 0);
            if (far < least) [least, nx, ny] = [far, p, q];
          }
      }
      boxes.push({ x: nx, y: ny, w, h });
      // Unhurried, unless it is lying across somebody else's words.
      this.put(c, nx, ny, size, dt, s ? { x: s.x, y: s.y } : null, clash(c.x, c.y));
    }
  }

  private put(c: Caption, x: number, y: number, size: number, dt: number, head: { x: number; y: number } | null, quick: boolean): void {
    if (!c.placed) {
      c.x = x;
      c.y = y;
      c.placed = true;
    }
    // Words on their way from one place to another can't be read, and shouldn't be got in the way of any that can.
    const away = Math.min(1, Math.max(0, (Math.hypot(x - c.x, y - c.y) - 26) / 80));
    const k = 1 - Math.exp(-dt * (quick ? 36 : 14));
    c.x += (x - c.x) * k;
    c.y += (y - c.y) * k;
    const up = Math.min(1, c.t / 0.13);
    const go = Math.min(1, (c.life - c.t) / 0.22);
    const loud = c.how === 'shout' ? 1 : 0;
    const pop = 0.8 + 0.2 * (1 - (1 - up) ** 3) + loud * 0.09 * Math.max(0, 1 - c.t / 0.28);
    const shake = loud * Math.max(0, 1 - c.t / 0.4) * 2.2;
    const a = c.lean * 2.6 + shake * Math.sin(c.t * 70);
    const seen = Math.min(up * 2, go) * (1 - 0.88 * away);
    const top = c.y - c.h + (1 - go) * -8;
    c.el.style.opacity = seen.toFixed(3);
    c.el.style.transform = `translate(${(c.x - c.w / 2).toFixed(1)}px, ${top.toFixed(1)}px) rotate(${a.toFixed(2)}deg) scale(${(pop * size).toFixed(3)})`;
    if (c.face) {
      const wide = parseFloat(c.face.style.width);
      const left = c.side < 0 || (c.side === 0 && c.x < innerWidth / 2);
      c.face.style.opacity = c.out.toFixed(2);
      c.face.style.transform = `translate(${left ? -wide * 0.62 : c.w - wide * 0.38}px, -50%) scale(${(0.5 + 0.5 * c.out).toFixed(2)})`;
    }
    // The end of the thread is wherever the head is now, not where the words were when it was said.
    let d = '';
    if (head) {
      const w = (c.w * size) / 2 - 14;
      const under = head.y > c.y - 2;
      const from = { x: c.x + Math.max(-w, Math.min(w, head.x - c.x)), y: under ? c.y - 5 * size : c.y - c.h * size + 5 };
      const far = Math.hypot(head.x - from.x, head.y - from.y);
      if (far > 7) {
        const sag = Math.min(26, far * 0.22);
        const lean = head.x < from.x ? -1 : 1;
        const mx = (from.x + head.x) / 2 + (Math.abs(head.x - from.x) < 12 ? lean * sag * 0.5 : 0);
        d = `M${from.x.toFixed(1)} ${from.y.toFixed(1)}Q${mx.toFixed(1)} ${((from.y + head.y) / 2 + (Math.abs(head.x - from.x) < 12 ? 0 : sag)).toFixed(1)} ${head.x.toFixed(1)} ${(head.y - 1).toFixed(1)}`;
      }
    }
    for (const l of c.line) {
      l.setAttribute('d', d || 'M0 0');
      l.setAttribute('opacity', d ? (l === c.line[0] ? seen * 0.6 : seen).toFixed(2) : '0');
    }
  }

  clear(): void {
    for (const c of [...this.list]) this.drop(c);
  }
}
