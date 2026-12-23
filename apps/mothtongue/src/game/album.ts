// The night, sewn on a strip of linen: a picture for everything they said, and who said it.

import * as THREE from 'three';
import type { Hoop, Keepsake } from '../render/hoop.ts';
import { CRIES } from '../sim/cries.ts';
import type { CryId, Deed, World } from '../sim/types.ts';
import { smooth } from '../sim/vec.ts';
import { wrapLines } from '../ui/font.ts';
import { capSize } from '../ui/menu.ts';
import { INK, RED, bare } from '../ui/sewn.ts';
import type { Show } from './show.ts';
import { closing, trusted } from './witness.ts';

const FAR = 3.2;
const MOST = 6;
/** One picture to a bar. */
const EACH = 1.5;

interface Page {
  cry: CryId;
  who: number;
  deed: Deed | undefined;
  keep: Keepsake;
}

export class Album {
  readonly group = new THREE.Group();
  readonly el = document.createElement('div');
  /** The cloth goes behind anything nearer than this. */
  readonly near = FAR + 0.5;
  /** One more picture is being sewn. */
  onSew: (cry: CryId, n: number) => void = () => undefined;
  /** The last line is being sewn. */
  onLine: (told: boolean) => void = () => undefined;
  private pages: Page[] = [];
  private figures: HTMLElement[] = [];
  private last: HTMLElement | null = null;
  private words: { night: number; line: string } | null = null;
  private t = -1;
  private sewn = 0;
  private told = false;
  private lined = false;

  constructor() {
    this.el.style.cssText = 'position:fixed;inset:0;z-index:3;pointer-events:none;overflow:hidden';
  }

  /** Keeps what the shouter saw, at the moment they said so. */
  add(show: Show, world: World, cry: CryId, who: number): void {
    const p = world.people.find((q) => q.id === who);
    const h = world.heroes[0];
    const told = show.told[0];
    if (!p || !h || !told) return;
    const hoop: Hoop = show.hoop;
    this.pages.push({ cry, who, deed: world.record.at(-1), keep: hoop.keep(show.r, show.scene, world, h, told, cry, p) });
  }

  clear(): void {
    for (const p of this.pages) {
      this.group.remove(p.keep.mesh);
      p.keep.dispose();
    }
    this.pages = [];
    this.figures = [];
    this.last = null;
    this.words = null;
    this.el.replaceChildren();
    this.t = -1;
  }

  get running(): boolean {
    return this.t >= 0 && !this.finished;
  }

  get finished(): boolean {
    return this.t > this.length;
  }

  private get length(): number {
    return 0.35 + this.pages.length * EACH + 1.2;
  }

  skip(): void {
    if (this.running) this.t = Math.max(this.t, this.length - 0.05);
  }

  open(world: World, last: number | null): void {
    // Too many to hang in a row: keep the ones most people believed.
    if (this.pages.length > MOST) {
      const best = [...this.pages].sort((a, b) => (b.deed?.believed ?? 0) - (a.deed?.believed ?? 0)).slice(0, MOST);
      for (const p of this.pages) if (!best.includes(p)) p.keep.dispose();
      this.pages = this.pages.filter((p) => best.includes(p));
    }
    this.words = { night: world.seed, line: closing(world.ending ?? 'silent', last, world.seed, this.pages.length) };
    for (const p of this.pages) this.group.add(p.keep.mesh);
    this.t = 0;
    this.sewn = 0;
    this.lined = false;
    this.told = world.ending === 'told';
    this.layout();
  }

  /** Where each picture hangs, as pixels from the top left. */
  private place(i: number): { x: number; y: number; d: number; gap: number } {
    const n = this.pages.length;
    const gap = Math.min((innerWidth * 0.94) / Math.max(n, 1), innerHeight * 0.5);
    const d = Math.min(gap * 0.86, innerHeight * 0.42);
    return { x: innerWidth / 2 + (i - (n - 1) / 2) * gap, y: innerHeight * 0.085 + d / 2 + (innerHeight * 0.42 - d) * 0.35, d, gap };
  }

  layout(): void {
    if (!this.words) return;
    const px = Math.min(2, devicePixelRatio);
    const size = capSize();
    const seen = new Map<number, number>();
    this.figures = this.pages.map((p, i) => {
      const { x, y, d, gap } = this.place(i);
      const before = seen.get(p.who) ?? 0;
      seen.set(p.who, before + 1);
      const small = size * Math.min(0.74, 0.44 + gap / innerHeight / 1.5);
      const fit = (text: string, s: number): string[] => wrapLines(text, ((gap * 0.9) * 14) / s);
      const shout = CRIES[p.cry].shout;
      const who = trusted(p.who, this.words?.night ?? 0, before);
      const f = document.createElement('figure');
      f.style.cssText = `position:absolute;left:${x}px;top:${y + d / 2 + size * 0.5}px;transform:translateX(-50%);margin:0;opacity:0;transition:opacity .5s ease`;
      f.setAttribute('role', 'img');
      f.setAttribute('aria-label', `“${shout}” ${who}.`);
      f.append(bare([...fit(shout, size * 0.96).map((text) => ({ text, size: size * 0.96, thread: { ...RED, weight: 2.2 } })), ...fit(who, small).map((text) => ({ text, size: small, thread: INK }))], px, i * 9 + 4));
      return f;
    });
    const end = document.createElement('p');
    const big = size * 1.12;
    end.style.cssText = `position:absolute;left:50%;bottom:${this.pages.length ? 21 : 46}vh;transform:translateX(-50%);margin:0;opacity:0;transition:opacity .8s ease`;
    end.setAttribute('aria-label', this.words.line);
    end.append(bare(wrapLines(this.words.line, (innerWidth * 0.82 * 14) / big).map((text) => ({ text, size: big, thread: INK })), px, 77));
    this.last = end;
    this.el.replaceChildren(...this.figures, end);
  }

  update(dt: number, cam: THREE.PerspectiveCamera): void {
    if (this.t < 0) return;
    this.t += dt;
    const high = 2 * FAR * Math.tan((cam.fov * Math.PI) / 360);
    const unit = high / innerHeight;
    this.pages.forEach((p, i) => {
      const { x, y, d } = this.place(i);
      const from = 0.35 + i * EACH;
      if (this.t > from && this.sewn <= i) {
        this.sewn = i + 1;
        if (this.t < from + 0.5) this.onSew(p.cry, i);
      }
      const m = p.keep.mesh;
      m.position.set((x - innerWidth / 2) * unit, (innerHeight / 2 - y) * unit, -FAR);
      m.scale.setScalar(d * unit);
      m.material.uniforms.uDone!.value = smooth((this.t - from) / 1.35);
      const f = this.figures[i];
      if (f && this.t > from + 0.7) f.style.opacity = '1';
    });
    if (this.last && this.t > this.length - 1) {
      this.last.style.opacity = '1';
      if (!this.lined) this.onLine(this.told);
      this.lined = true;
    }
  }
}
