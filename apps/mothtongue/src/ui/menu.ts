// Menus: strips of tape with words sewn on them, and a gold thread run under the one you are on.

import type { Nav } from '../input/input.ts';
import { binds } from '../input/keys.ts';
import { onTurn, page, place, spot } from './page.ts';
import { INK, RED, cap, sew, tape, wideOf } from './sewn.ts';

export type Item =
  /** Now and then it says what to press, for anybody who hasn't pressed anything yet. */
  | { kind: 'go'; label: string; act: () => void; key?: () => string | null }
  | { kind: 'dial'; label: string; value: number; set: (v: number) => void; beside?: () => HTMLElement | null }
  /** One thing that can be done, and what does it, for each of whatever there is to do it with. Left and right go from one to the other. */
  | { kind: 'keys'; label: string; size: () => number; wide: () => readonly number[]; cells: () => readonly Cell[]; col: { at: number }; act: (col: number) => void }
  | { kind: 'flip'; label: string; on: boolean; yes: string; no: string; set: (v: boolean) => void };

export interface Cell {
  text: string;
  /** The same, for anybody having it read to them. */
  aloud: string;
  /** Somebody is about to press something else instead. */
  asking?: boolean;
  /** There is nothing else it could be. */
  fixed?: boolean;
}

export interface Page {
  /** For anybody having the screen read to them. */
  name: string;
  items: Item[];
  /** Something to look at above the items, and how to make it again if the page changes size. */
  top?: HTMLElement;
  again?: () => HTMLElement;
  back?: () => void;
  at?: 'low' | 'lower' | 'middle' | 'foot' | 'side';
  /** Or hung from somewhere: how far across the page, and how far down. */
  hung?: () => { x: number; y: number };
  /** Side by side rather than one under another. */
  across?: boolean;
  /** There are a good many of them, all the same sort of thing: one close under another, and with everything in line. */
  snug?: boolean;
  first?: number;
}

const px = (): number => Math.min(2, devicePixelRatio);
export const capSize = (): number => Math.max(15, Math.min(34, Math.min(page.h * 0.0262, page.w * 0.0165)));
/** Where the top of one row of tapes comes, when it is put low down. There is less room to spare under it on a telephone. */
const under = (): number => Math.max(10 + page.safe.bottom * 0.5, page.h * 0.075 - Math.max(0, 560 - page.h) * 0.07);
export const lowTop = (): number => page.h - under() - capSize() * 2.36 - 12;

const CSS = `
.sheet { position: absolute; inset: 0; z-index: 4; display: flex; flex-direction: column; align-items: center; pointer-events: none; opacity: 0; transition: opacity .22s ease; }
.sheet.on { opacity: 1; }
.sheet.low { justify-content: flex-end; }
.sheet.lower { justify-content: flex-end; padding-bottom: calc(var(--h) * 2); }
.sheet.middle { justify-content: center; }
.sheet.foot { justify-content: flex-end; padding-bottom: calc(var(--h) * 3.2); }
.sheet.side { justify-content: center; }
.wide .sheet.side { align-items: flex-start; padding-left: calc(var(--w) * 7.5); }
.wide .sheet.side .items { align-items: flex-start; }
.sheet .items { display: flex; flex-direction: column; align-items: center; gap: calc(var(--h) * .55); margin: 0; padding: 0; list-style: none; }
.sheet .items.across { flex-direction: row; gap: calc(var(--w) * 1.4); }
.sheet .items.snug { gap: 0; }
.sheet .items.snug > * { margin: -5px 0; }
.sheet .items.snug > .go { margin-top: calc(var(--h) * .6 - 5px); }
.sheet .snug > :not(.go):focus, .sheet .snug > :not(.go):active { transform: none; }
.sheet .snug > :focus { z-index: 1; }
.sheet button, .sheet [role=slider] { position: relative; display: block; margin: 0; padding: 0; border: 0; background: none; cursor: pointer; pointer-events: auto; outline: none; transition: transform .16s cubic-bezier(.2,.9,.3,1.2); touch-action: manipulation; -webkit-tap-highlight-color: transparent; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
.sheet [role=slider] { touch-action: none; }
.sheet button canvas, .sheet [role=slider] canvas { display: block; }
.sheet .hot { position: absolute; inset: 0; opacity: 0; }
.sheet .beside { position: absolute; left: calc(100% + var(--w) * 1.2); top: 50%; transform: translateY(-50%); pointer-events: none; }
.sheet .run { position: absolute; left: 50%; bottom: -.35em; transform: translateX(-50%); opacity: 0; clip-path: inset(0 100% 0 0); transition: clip-path .26s ease-out, opacity .08s; pointer-events: none; }
.sheet :focus .hot { opacity: 1; }
.sheet :focus .run { opacity: 1; clip-path: inset(0 0 0 0); }
.sheet :focus { transform: scale(1.05); }
.sheet :active { transform: scale(1.015); transition-duration: .05s; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; margin: 0; }
.still .sheet, .still .sheet * { transition-duration: .01s !important; }
`;

/** A twist of gold with a knot in the end of it. */
function goldThread(w: number): HTMLCanvasElement {
  const h = 16;
  const c = document.createElement('canvas');
  const k = px();
  c.width = Math.ceil(w * k);
  c.height = h * k;
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  c.className = 'run';
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.scale(k, k);
  const y = (x: number): number => h / 2 + Math.sin(x * 0.043 + w) * 1.7;
  const line = (dx: number, dy: number, width: number, color: string): void => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.lineCap = 'round';
    g.beginPath();
    for (let x = 6; x <= w - 5; x += 3) g[x === 6 ? 'moveTo' : 'lineTo'](x + dx, y(x) + dy);
    g.stroke();
  };
  line(0.6, 1.5, 3.4, 'rgba(6,5,12,0.5)');
  line(0, 0, 3.2, '#9c6d1c');
  line(-0.2, -0.5, 1.7, '#e3ab3d');
  g.strokeStyle = 'rgba(70,40,8,0.75)';
  g.lineWidth = 0.9;
  g.beginPath();
  for (let x = 8; x < w - 6; x += 4.2) {
    g.moveTo(x - 1.4, y(x) + 1.7);
    g.lineTo(x + 1.4, y(x) - 1.7);
  }
  g.stroke();
  for (const x of [7, w - 7]) {
    g.fillStyle = '#7b5213';
    g.beginPath();
    g.ellipse(x, y(x) + 0.4, 4.4, 4, 0.4, 0, 7);
    g.fill();
    g.fillStyle = '#f0c05c';
    g.beginPath();
    g.ellipse(x - 1, y(x) - 0.9, 2.3, 1.7, 0.4, 0, 7);
    g.fill();
  }
  return c;
}

let styled = false;

export class Menu {
  readonly el = document.createElement('div');
  /** Heard every time the thread moves, and when something is chosen. */
  onMove: () => void = () => undefined;
  onPick: () => void = () => undefined;
  private page: Page | null = null;
  private rows: HTMLElement[] = [];
  private at = 0;
  private sheet: HTMLElement | null = null;

  constructor() {
    if (!styled) {
      const s = document.createElement('style');
      s.textContent = CSS;
      document.head.append(s);
      styled = true;
    }
    window.addEventListener('keydown', (e) => {
      if (!this.page || e.metaKey || e.ctrlKey || e.altKey) return;
      const n = ({ ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Enter: 'ok', NumpadEnter: 'ok', Space: 'ok', Escape: 'back', Backspace: 'back' } as Record<string, Nav | undefined>)[e.code] ?? (binds.keys.ring.includes(e.code) && this.page.items.some((it) => it.kind === 'go' && it.key) ? 'ok' : undefined);
      if (!n || (n === 'ok' && e.repeat)) return;
      e.preventDefault();
      this.nav(n);
    });
    onTurn(() => {
      if (this.page) this.open({ ...this.page, ...(this.page.top && this.page.again ? { top: this.page.again() } : {}), first: this.at });
    });
  }

  get isOpen(): boolean {
    return this.page !== null;
  }

  /** The page that is open. */
  get name(): string | null {
    return this.page?.name ?? null;
  }

  open(p: Page): void {
    this.close();
    this.page = p;
    const sheet = document.createElement('div');
    sheet.className = `sheet ${p.at ?? 'middle'}`;
    if (p.at === 'low') sheet.style.paddingBottom = `${under()}px`;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', p.name);
    if (p.top) sheet.append(p.top);
    const list = document.createElement('div');
    list.className = `items${p.across ? ' across' : p.snug ? ' snug' : ''}`;
    this.rows = p.items.map((it, i) => this.row(it, i));
    list.append(...this.rows);
    sheet.append(list);
    if (p.hung) {
      const { x, y } = p.hung();
      list.style.cssText = `position:absolute;left:${(x * page.w).toFixed(1)}px;top:${(y * page.h).toFixed(1)}px;transform:translateX(-50%)`;
    }
    this.el.append(sheet);
    this.sheet = sheet;
    requestAnimationFrame(() => sheet.classList.add('on'));
    this.at = Math.min(p.first ?? 0, this.rows.length - 1);
    this.rows[this.at]?.focus({ preventScroll: true });
  }

  close(): void {
    this.page = null;
    this.rows = [];
    const old = this.sheet;
    this.sheet = null;
    if (!old) return;
    old.classList.remove('on');
    old.inert = true;
    setTimeout(() => old.remove(), 240);
  }

  /** Whatever is at the top of it has changed. */
  retop(): void {
    const { page: p, sheet } = this;
    if (!p?.top || !p.again || !sheet) return;
    const now = p.again();
    p.top.replaceWith(now);
    p.top = now;
  }

  /** Everything on the page again, where it is. */
  refresh(): void {
    for (const r of this.rows) (r as unknown as { paint: () => void }).paint();
  }

  /** What does what: the thing itself, and then whatever does it, one under another down the page. */
  private keysOn(it: Extract<Item, { kind: 'keys' }>, hot: boolean): HTMLCanvasElement {
    const size = it.size();
    const [first = 0, ...rest] = it.wide();
    const gap = size * 2.1;
    const pad = size * 1.5;
    const c = tape([''], { size, padX: pad, padY: size * 0.5, min: first + rest.reduce((n, w) => n + w + gap, 0) }, px(), it.label.length * 5 + 3);
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    const y = size * 1.5;
    sew(g, it.label, pad, y, size, INK, it.label.length);
    let x = pad + first + gap;
    it.cells().forEach((cell, i) => {
      const at = hot && i === it.col.at;
      sew(g, cell.asking ? `*${cell.text}*` : cell.text, x, y, size, at && !cell.asking ? { ...RED, weight: 2.15 } : INK, 30 + i * 20 + it.label.length);
      x += (rest[i] ?? 0) + gap;
    });
    return c;
  }
  /** Where the thread goes under the one they are on: from the left of the page, and how long. */
  private beneath(it: Extract<Item, { kind: 'keys' }>): { x: number; w: number } {
    const size = it.size();
    const [first = 0, ...rest] = it.wide();
    const gap = size * 2.1;
    const cell = it.cells()[it.col.at];
    const w = Math.max(size * 2.4, wideOf(cell?.text ?? '', size)) + size * 1.1;
    return { x: size * 1.5 + first + gap + rest.slice(0, it.col.at).reduce((n, v) => n + v + gap, 0) - size * 0.55, w };
  }

  private draw(it: Item, hot: boolean): HTMLCanvasElement {
    if (it.kind === 'keys') return this.keysOn(it, hot);
    const size = capSize();
    const key = it.kind === 'go' ? (it.key?.() ?? null) : null;
    if (it.kind === 'go' && key) {
      const box = Math.max(size * 1.5, wideOf(key, size) + size * 0.8);
      return tape([it.label], { size, thread: hot ? { ...RED, weight: 2.15 } : INK, padX: size * 1.25, left: box + size * 0.7, mark: (c, h) => cap(c, key, 0, h / 2, box, size) }, px(), it.label.length * 7 + 3);
    }
    if (it.kind === 'go') return tape([it.label], { size, thread: hot ? { ...RED, weight: 2.15 } : INK, padX: size * 1.25 }, px(), it.label.length * 7 + 3);
    const { page: p } = this;
    /** How long a thread is that a bead has only got two ends of to be at, and the word it is at after that. */
    const short = size * 1.55;
    const end = it.kind === 'dial' || p?.snug ? size * 9.4 : short + size * 0.85 + Math.max(wideOf(it.yes, size), wideOf(it.no, size));
    const gap = size * 1.5;
    const wide = Math.max(size * 8.2, ...(p?.snug ? p.items : [it]).map((o) => (o.kind === 'go' ? 0 : wideOf(o.label, size))));
    const c = tape([''], { size, padX: size * 1.25, min: wide + gap + end }, px(), it.label.length * 5 + 1);
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    const x0 = size * 1.25;
    const y = size * 1.62;
    sew(g, it.label, x0, y, size, hot ? { ...RED, weight: 2.15 } : INK, 5);
    const x = x0 + wide + gap;
    if (it.kind === 'flip') sew(g, it.on ? it.yes : it.no, x + short + size * 0.85, y, size, INK, 9);
    {
      // A length of thread with a bead on it.
      const mid = y - size * 0.44;
      const [long, value] = it.kind === 'dial' ? [end, it.value] : [short, it.on ? 10 : 0];
      const at = x + (value / 10) * long;
      const run = (a: number, b: number, color: string, w: number, dy: number): void => {
        g.strokeStyle = color;
        g.lineWidth = w;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(a, mid + dy);
        g.lineTo(b, mid + dy);
        g.stroke();
      };
      run(x, x + long, 'rgba(40,25,10,0.32)', size * 0.16, size * 0.07);
      run(x, x + long, '#8d8267', size * 0.11, 0);
      if (value > 0) {
        run(x, at, '#8c2119', size * 0.19, 0);
        run(x, at, '#d4614c', size * 0.06, -size * 0.05);
      }
      for (let i = 0; i <= 10; i += it.kind === 'dial' ? 1 : 10) {
        g.fillStyle = 'rgba(30,20,10,0.55)';
        g.fillRect(x + (i / 10) * long - 0.7, mid - size * 0.17, 1.4, size * 0.34);
      }
      const r = size * 0.36;
      g.fillStyle = 'rgba(30,18,8,0.4)';
      g.beginPath();
      g.arc(at + r * 0.18, mid + r * 0.32, r, 0, 7);
      g.fill();
      const glow = g.createRadialGradient(at - r * 0.35, mid - r * 0.4, r * 0.1, at, mid, r);
      glow.addColorStop(0, '#ffe3a0');
      glow.addColorStop(0.45, '#d79a2e');
      glow.addColorStop(1, '#6f4a12');
      g.fillStyle = glow;
      g.beginPath();
      g.arc(at, mid, r, 0, 7);
      g.fill();
    }
    return c;
  }

  private row(it: Item, i: number): HTMLElement {
    const b = document.createElement(it.kind === 'dial' ? 'div' : 'button');
    if (b instanceof HTMLButtonElement) b.type = 'button';
    b.tabIndex = 0;
    b.className = it.kind;
    const paint = (): void => {
      const plain = this.draw(it, false);
      const hot = this.draw(it, true);
      hot.classList.add('hot');
      if (it.kind === 'keys') {
        const { x, w } = this.beneath(it);
        const run = goldThread(w);
        run.style.left = `${x + w / 2}px`;
        b.replaceChildren(plain, hot, run);
        const cells = it.cells();
        b.setAttribute('aria-label', `${it.label}: ${cells[it.col.at]?.aloud ?? ''}`);
        b.toggleAttribute('data-asking', cells.some((c) => c.asking));
        return;
      }
      b.replaceChildren(plain, hot, goldThread(parseFloat(plain.style.width) * 0.86));
      if (it.kind === 'go') b.setAttribute('aria-label', it.label);
      if (it.kind === 'flip') b.setAttribute('aria-label', `${it.label}: ${it.on ? it.yes : it.no}`);
      if (it.kind === 'dial') {
        b.setAttribute('role', 'slider');
        b.setAttribute('aria-label', it.label);
        b.setAttribute('aria-valuemin', '0');
        b.setAttribute('aria-valuemax', '10');
        b.setAttribute('aria-valuenow', String(it.value));
        const see = it.beside?.();
        if (see) {
          see.classList.add('beside');
          b.append(see);
        }
      }
    };
    paint();
    b.addEventListener('pointerenter', () => b.focus({ preventScroll: true }));
    b.addEventListener('focus', () => {
      if (this.at !== i) this.onMove();
      this.at = i;
      // Whoever goes down the page stays on the same side of it.
      if (it.kind === 'keys') paint();
    });
    const change = (by: number): void => {
      if (it.kind === 'dial') {
        const v = Math.max(0, Math.min(10, it.value + by));
        if (v === it.value) return;
        it.value = v;
        it.set(v);
      } else if (it.kind === 'flip') {
        it.on = !it.on;
        it.set(it.on);
      } else if (it.kind === 'keys') {
        const to = Math.max(0, Math.min(it.cells().length - 1, it.col.at + by));
        if (to === it.col.at) return;
        it.col.at = to;
      }
      this.onMove();
      paint();
    };
    b.onclick = () => {
      if (it.kind === 'go') {
        this.onPick();
        it.act();
      } else if (it.kind === 'flip') change(1);
      else if (it.kind === 'keys' && !it.cells()[it.col.at]?.fixed) {
        this.onPick();
        it.act(it.col.at);
      }
    };
    if (it.kind === 'keys')
      b.onpointermove = (e) => {
        const r = place(b);
        const x = ((spot(e).x - r.left) / (r.right - r.left)) * b.offsetWidth;
        const size = it.size();
        const [first = 0, ...rest] = it.wide();
        let to = 0;
        for (let i = 1, at = size * 1.5 + first + size * 2.1; i < it.cells().length; i++) if (x > (at += (rest[i - 1] ?? 0) + size * 2.1) - size) to = i;
        if (to !== it.col.at) change(to - it.col.at);
      };
    if (it.kind === 'dial') {
      // The bead goes along the thread with whatever has hold of it.
      let held = -1;
      const at = (e: PointerEvent): number => {
        const [size, r] = [capSize(), place(b)];
        const k = (r.right - r.left) / b.offsetWidth;
        return ((spot(e).x - r.right) / k + size * (1.25 + 0.42 + 9.4) + 4) / (size * 9.4);
      };
      b.onpointerdown = (e) => {
        if (at(e) < -0.12) return;
        held = e.pointerId;
        b.setPointerCapture(e.pointerId);
        b.onpointermove?.(e);
      };
      b.onpointermove = (e) => {
        if (e.pointerId !== held) return;
        const v = Math.round(Math.max(0, Math.min(1, at(e))) * 10);
        if (v !== it.value) change(v - it.value);
      };
      b.onpointerup = b.onpointercancel = () => (held = -1);
    }
    Object.assign(b, { nudge: change, paint });
    return b;
  }

  nav(n: Nav): void {
    const p = this.page;
    if (!p) return;
    const go = (d: number): void => {
      this.rows[(this.at + d + this.rows.length) % this.rows.length]?.focus({ preventScroll: true });
    };
    const it = p.items[this.at];
    const row = this.rows[this.at];
    if (n === 'back' || n === 'pause') {
      if (p.back) {
        this.onPick();
        p.back();
      }
    } else if (n === 'ok') {
      if (it?.kind !== 'dial') row?.click();
    } else if (n === 'up' || (n === 'left' && p.across)) go(-1);
    else if (n === 'down' || (n === 'right' && p.across)) go(1);
    else if (it && it.kind !== 'go') (row as unknown as { nudge: (by: number) => void }).nudge(n === 'left' ? -1 : 1);
  }
}
