// Fingers on a pane of glass, turned into what she is trying to do. The left thumb walks her from wherever it
// comes down, the right one looks about, and there are a few patches sewn on for everything else. Nothing here
// knows about pages or pictures: only where fingers are.

import { clamp } from '../sim/vec.ts';

export type Patch = 'strike' | 'ring' | 'jump' | 'dodge' | 'glimpse' | 'pause';
export const PATCHES: readonly Patch[] = ['strike', 'ring', 'jump', 'dodge', 'glimpse', 'pause'];

/** Somewhere round. */
export interface Place {
  x: number;
  y: number;
  r: number;
}

export interface Sewn {
  w: number;
  h: number;
  patches: Record<Patch, Place>;
  /** Where the button lies when nobody has hold of it, and how far its thread lets it go. */
  stick: Place;
}

/** Radians for every pixel a thumb slides. Three quarters of the way across a phone is halfway round. */
export const SLIDE = 0.0066;
/** A thumb never lies quite still. */
const SLACK = 0.13;
/** Pulled this much further than the thread will go, it all comes along after the thumb. */
const TRAIL = 1.35;
/** A patch is a little bigger than it looks. */
const NEAR = 1.24;
/** Slid this far from where it came down, a thumb on a patch is looking about as well. */
const LOOKS = 14;

/** Where everything goes, for hands holding a thing this big. `safe` is as far in as the glass isn't square. */
export function arrange(w: number, h: number, safe: { left: number; right: number; top: number; bottom: number } = { left: 0, right: 0, top: 0, bottom: 0 }): Sewn {
  // Thumbs are all much the same size. What they are holding isn't, but patches the size of saucers are no easier to hit.
  const k = clamp(h / 390, 0.84, 1.3);
  const right = w - Math.max(safe.right, 10);
  // On something big, thumbs come round the sides of it rather than up from underneath.
  const foot = h - Math.max(safe.bottom * 0.6, 6) - Math.max(0, h - 560) * 0.16;
  const at = (x: number, y: number, r: number): Place => ({ x: right - x * k, y: foot - y * k, r: r * k });
  return {
    w,
    h,
    patches: {
      strike: at(84, 78, 39),
      ring: at(184, 116, 42),
      jump: at(80, 172, 32),
      dodge: at(176, 32, 30),
      glimpse: at(166, 212, 28),
      pause: { x: right - 24 * k, y: Math.max(safe.top, 8) + 24 * k, r: 20 * k },
    },
    stick: { x: Math.max(safe.left, 14) + 98 * k, y: foot - 96 * k, r: 50 * k },
  };
}

/** Something that has only been sewn on for the moment, and which way it is a push in, or which patch it stands for. */
export interface Badge extends Place {
  push?: readonly [number, number];
  patch?: Patch;
}

interface Finger {
  on: 'stick' | 'look' | Patch | Badge;
  /** Where it came down, and where it is. */
  ox: number;
  oy: number;
  x: number;
  y: number;
  /** It has slid far enough to mean it. */
  slid: boolean;
}

export class Glass {
  sewn: Sewn;
  private readonly fingers = new Map<number, Finger>();
  private readonly fresh = new Set<Patch>();
  private dx = 0;
  private dy = 0;
  /** Seconds since anybody last looked about. */
  still = 99;
  /** Whatever is sewn on for now. While there is any of it, or a picture that wants looking at, the patches have been taken off. */
  badges: readonly Badge[] = [];
  bare = false;

  constructor(sewn: Sewn) {
    this.sewn = sewn;
  }

  /** What is under a finger that comes down here. */
  under(x: number, y: number): Patch | null {
    let best: Patch | null = null;
    let least = NEAR;
    for (const p of PATCHES) {
      const { x: px, y: py, r } = this.sewn.patches[p];
      // Every one of them is at least big enough for a fingertip.
      const d = Math.hypot(x - px, y - py) / Math.max(r, 24);
      if (d < least) {
        least = d;
        best = p;
      }
    }
    return best;
  }

  /** Says which patch it came down on, if it did. */
  down(id: number, x: number, y: number): Patch | null {
    const near = this.badges.map((b) => ({ b, d: Math.hypot(x - b.x, y - b.y) / Math.max(b.r, 24) })).sort((a, b) => a.d - b.d)[0];
    if (near && near.d < NEAR) {
      this.fingers.set(id, { on: near.b, ox: x, oy: y, x, y, slid: false });
      if (near.b.patch) this.fresh.add(near.b.patch);
      return null;
    }
    const p = this.bare ? null : this.under(x, y);
    const walking = [...this.fingers.values()].some((f) => f.on === 'stick');
    const on = p ?? (x < this.sewn.w * 0.44 && !walking ? 'stick' : 'look');
    this.fingers.set(id, { on, ox: x, oy: y, x, y, slid: false });
    if (p) this.fresh.add(p);
    return p;
  }

  move(id: number, x: number, y: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    const [dx, dy] = [x - f.x, y - f.y];
    f.x = x;
    f.y = y;
    if (typeof f.on === 'object') return;
    if (f.on === 'stick') {
      const far = Math.hypot(x - f.ox, y - f.oy);
      const most = this.sewn.stick.r * TRAIL;
      if (far > most) {
        f.ox += ((x - f.ox) * (far - most)) / far;
        f.oy += ((y - f.oy) * (far - most)) / far;
      }
      return;
    }
    if (!f.slid && f.on !== 'look' && Math.hypot(x - f.ox, y - f.oy) < LOOKS) return;
    f.slid = true;
    this.dx += dx;
    this.dy += dy;
    if (dx || dy) this.still = 0;
  }

  up(id: number): void {
    this.fingers.delete(id);
  }

  letGo(): void {
    this.fingers.clear();
    this.fresh.clear();
    this.dx = this.dy = 0;
  }

  /** The world has seen everything that was tapped, however briefly. */
  spent(): void {
    this.fresh.clear();
  }

  /** A finger is on it, or was a moment ago. */
  is(p: Patch): boolean {
    return this.fresh.has(p) || this.held(p);
  }

  held(p: Patch): boolean {
    for (const f of this.fingers.values()) if (f.on === p || (typeof f.on === 'object' && f.on.patch === p)) return true;
    return false;
  }

  /** The button on its thread: where the thread is sewn down, where the button is, and how hard it is being pulled, 0 to 1 each way, up being on. */
  get stick(): { on: boolean; ox: number; oy: number; x: number; y: number; mx: number; my: number } {
    const { stick } = this.sewn;
    for (const f of this.fingers.values()) {
      if (typeof f.on === 'object' && f.on.push) return { on: false, ox: stick.x, oy: stick.y, x: stick.x, y: stick.y, mx: f.on.push[0], my: f.on.push[1] };
      if (f.on !== 'stick') continue;
      const [x, y] = [f.x - f.ox, f.y - f.oy];
      const far = Math.hypot(x, y);
      const most = Math.min(1, stick.r / Math.max(far, 1));
      const pull = clamp((far / stick.r - SLACK) / (0.82 - SLACK), 0, 1) / Math.max(far, 1);
      return { on: true, ox: f.ox, oy: f.oy, x: f.ox + x * most, y: f.oy + y * most, mx: x * pull, my: -y * pull };
    }
    return { on: false, ox: stick.x, oy: stick.y, x: stick.x, y: stick.y, mx: 0, my: 0 };
  }

  /** How far she has been told to look round since this was last asked, in radians. */
  looked(): { x: number; y: number } {
    const by = { x: this.dx * SLIDE, y: this.dy * SLIDE * 0.72 };
    this.dx = this.dy = 0;
    return by;
  }

  /** A thumb is on its way across the glass. */
  get looking(): boolean {
    return this.still < 0.12;
  }
}
