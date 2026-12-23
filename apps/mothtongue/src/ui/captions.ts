// What people say, on plain cloth tape, pinned over whoever is saying it.

import { INK, PALE, INDIGO, tape, type TapeStyle } from './sewn.ts';
import { wrapLines } from './font.ts';

export type How = 'shout' | 'talk' | 'mutter' | 'hero';

interface Caption {
  who: number;
  how: How;
  el: HTMLCanvasElement;
  w: number;
  h: number;
  t: number;
  life: number;
  x: number;
  y: number;
  side: number;
  placed: boolean;
  lean: number;
  big: boolean;
}

export interface Spot {
  x: number;
  y: number;
  /** Somebody a long way off, with something worth looking at above him: where his feet are, and how far away. */
  under?: { y: number; far: number } | undefined;
  /** And whoever is standing between us and him, whom the words had better go round. */
  past?: { x: number; y: number; r: number } | undefined;
  /** Behind the camera. */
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

export class Captions {
  readonly el = document.createElement('div');
  /** The same words for anybody who has the screen read to them. */
  private readonly live = document.createElement('div');
  private list: Caption[] = [];
  private n = 0;
  /** What the player has asked for. */
  scale = 1;
  on = true;
  private readonly name: (who: number) => string;

  constructor(name: (who: number) => string) {
    this.name = name;
    this.el.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:2;transition:opacity .18s ease';
    this.live.setAttribute('aria-live', 'polite');
    this.live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
    this.el.append(this.live);
  }

  say(who: number, text: string, how: How, big = false): void {
    this.live.textContent = `${this.name(who)}: ${text.replaceAll('*', '')}`;
    if (!this.on) return;
    for (const c of this.list.filter((c) => c.who === who)) this.drop(c);
    const base = Math.max(12.5, Math.min(26, innerHeight * 0.0168)) * this.scale;
    const size = base * (big ? 1.95 : how === 'shout' ? 1.22 : how === 'mutter' ? 0.92 : how === 'hero' ? 1.25 : 1);
    const max = (Math.min(innerWidth * (big ? 0.5 : 0.3), size * 21) * 14) / size;
    const style: TapeStyle = { size, thread: how === 'hero' ? PALE : INK, cloth: how === 'hero' ? INDIGO : undefined };
    const seed = ++this.n * 7 + who;
    const el = tape(wrapLines(text, max), style, Math.min(2, devicePixelRatio), seed);
    el.style.position = 'absolute';
    el.style.left = '0';
    el.style.top = '0';
    el.style.willChange = 'transform, opacity';
    el.style.transformOrigin = '50% 100%';
    el.style.opacity = '0';
    this.el.append(el);
    const plain = text.replaceAll('*', '').length;
    this.list.push({ who, how, el, w: parseFloat(el.style.width), h: parseFloat(el.style.height), t: 0, life: (big ? 2 : 1.25) + plain * 0.052, x: 0, y: 0, side: 0, placed: false, lean: ((seed * 37) % 100) / 100 - 0.5, big });
    // Whoever has been heard out goes first, and the one who saw it goes last.
    const up = this.list.filter((c) => c.life - c.t > 0.23);
    const spare = up.slice(0, -1).sort((a, b) => Number(a.big && a.t < 1.7) - Number(b.big && b.t < 1.7) || b.t / b.life - a.t / a.life);
    for (const c of spare.slice(0, Math.max(0, up.length - MOST))) c.life = c.t + 0.22;
  }

  private drop(c: Caption): void {
    c.el.remove();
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
    // The picture has changed under them, so nobody's words slide across it to where they are now.
    for (const c of this.list) {
      c.placed = false;
      c.side = 0;
    }
  }

  /** `at` says where on the screen somebody's head is, and `clear` what has to stay in plain sight. */
  update(dt: number, at: (who: number) => Spot | null, clear: Round | null = null, her: readonly Box[] = []): void {
    const W = innerWidth;
    const H = innerHeight;
    const pad = 10;
    const boxes: Box[] = [];
    if (clear) boxes.push({ x: clear.x, y: clear.y + clear.low, w: clear.r * 2, h: clear.r + clear.low });
    // Whoever spoke first stays put, and the next one finds room round them.
    for (const c of [...this.list]) {
      c.t += dt;
      if (c.t > c.life) {
        this.drop(c);
        continue;
      }
      if (this.whom !== null && c.who !== this.whom) {
        c.el.style.opacity = '0';
        continue;
      }
      const s = at(c.who);
      let x = s ? s.x : W / 2;
      let y = s ? s.y : H * 0.3;
      if (s?.behind) {
        // Somebody behind you: the words come in from the side they are on.
        c.side ||= x < W / 2 ? -1 : 1;
        x = c.side < 0 ? 0 : W;
        y = H * 0.55;
      } else if (!s?.past) c.side = 0;
      // The further off the shouting, the smaller, and underneath, where there is only field.
      let size = 1;
      if (s?.under && !s.behind) {
        size = Math.max(0.66, 1 / (1 + Math.max(0, s.under.far - 8) / 46));
        y = s.under.y + 9 + c.h * size;
        const { past } = s;
        const wide = past ? (c.w * size) / 2 + past.r : 0;
        if (past && Math.abs(x - past.x) < wide && y > past.y) {
          // To the side of her he is on, and to stay there.
          c.side ||= x < past.x ? -1 : 1;
          const to = past.x + c.side * wide;
          x = to - (c.w * size) / 2 > pad && to + (c.w * size) / 2 < W - pad ? to : past.x - c.side * wide;
        }
      }
      x = Math.max(c.w / 2 + pad, Math.min(W - c.w / 2 - pad, x));
      y = Math.max(c.h + pad, Math.min(H - H * 0.07, y));
      // Not over what somebody is seeing: that is the one thing on the screen worth reading twice.
      if (clear) {
        const wide = c.w / 2 + clear.r + 8;
        if (Math.abs(x - clear.x) < wide && y > clear.y - clear.r - 6 && y - c.h < clear.y + clear.low + 6) {
          const over = clear.y - clear.r - 8;
          const left = clear.x - wide;
          const right = clear.x + wide;
          const ways = [
            { x, y: over, far: over - c.h > pad ? y - over : Infinity },
            { x: left, y, far: left - c.w / 2 > pad ? Math.abs(x - left) : Infinity },
            { x: right, y, far: right + c.w / 2 < W - pad ? Math.abs(x - right) : Infinity },
          ].sort((a, b) => a.far - b.far);
          const best = ways[0] as (typeof ways)[number];
          if (best.far < Infinity) {
            x = best.x;
            y = best.y;
          }
        }
      }
      // Not on top of one another: above, below or beside whoever got there first, whichever is least of a jump.
      const over = (b: Box, u: number, v: number): boolean => Math.abs(b.x - u) < (b.w + c.w) / 2 + 3 && v > b.y - b.h - 3 && v - c.h < b.y + 3;
      const clash = (u: number, v: number): boolean => boxes.some((b) => over(b, u, v));
      const inside = (u: number, v: number): boolean => v - c.h > pad - 1 && v < H * 0.93 + 1 && u - c.w / 2 > pad - 1 && u + c.w / 2 < W - pad + 1;
      if (clash(x, y) || her.some((b) => over(b, x, y))) {
        const [u, v] = c.placed ? [c.x, c.y] : [x, y];
        const all = [...boxes, ...her];
        const downs = [y, ...all.flatMap((b) => [b.y - b.h - 5, b.y + c.h + 5])];
        const acrosses = [x, ...all.flatMap((b) => [b.x - (b.w + c.w) / 2 - 5, b.x + (b.w + c.w) / 2 + 5])];
        let least = clash(x, y) ? Infinity : H * 0.42;
        let [nx, ny] = [x, y];
        for (const p of acrosses)
          for (const q of downs) {
            if (!inside(p, q) || clash(p, q)) continue;
            // Sideways is further from the mouth it came out of; and nobody came to look at the words.
            const far = Math.abs(p - u) * 0.7 + Math.abs(q - v) + Math.hypot((p - x) * 1.2, q - y) * 0.6 + (her.some((b) => over(b, p, q)) ? H * 0.42 : 0);
            if (far < least) [least, nx, ny] = [far, p, q];
          }
        [x, y] = [nx, ny];
      }
      if (!c.placed) {
        c.x = x;
        c.y = y;
        c.placed = true;
      }
      // Unhurried, unless it is lying across somebody else's words.
      const k = 1 - Math.exp(-dt * (clash(c.x, c.y) ? 36 : 14));
      c.x += (x - c.x) * k;
      c.y += (y - c.y) * k;
      boxes.push({ x, y, w: c.w, h: c.h });
      const up = Math.min(1, c.t / 0.13);
      const go = Math.min(1, (c.life - c.t) / 0.22);
      const loud = c.how === 'shout' ? 1 : 0;
      const pop = 0.8 + 0.2 * (1 - (1 - up) ** 3) + loud * 0.09 * Math.max(0, 1 - c.t / 0.28);
      const shake = loud * Math.max(0, 1 - c.t / 0.4) * 2.2;
      const a = c.lean * 2.6 + shake * Math.sin(c.t * 70);
      c.el.style.opacity = String(Math.min(up * 2, go).toFixed(3));
      c.el.style.transform = `translate(${(c.x - c.w / 2).toFixed(1)}px, ${(c.y - c.h + (1 - go) * -8).toFixed(1)}px) rotate(${a.toFixed(2)}deg) scale(${(pop * size).toFixed(3)})`;
    }
  }

  clear(): void {
    for (const c of [...this.list]) this.drop(c);
  }
}
