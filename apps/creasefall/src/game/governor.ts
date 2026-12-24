import type { Quality } from '../render/view.ts';

export interface GovernorChoice { scale: number; quality: Quality }

const ORDER: readonly Quality[] = ['low', 'medium', 'high'];

/**
 * Keeps the game at 60 frames a second by trading resolution first and quality second.
 * It drops quickly and recovers slowly, and each failed attempt to go back up waits longer than the
 * last, so the picture does not pump. Quality only rises in menus, where a hitch does not matter.
 *
 * A picture is only worth giving up if that buys speed. On a 50 Hz screen, on a laptop that caps itself to save power, or when
 * the processor is the slow part, it buys nothing: then everything goes back to how it was, and that pace counts as normal.
 */
export class Governor {
  scale = 1;
  quality: Quality;
  autoQuality: boolean;
  autoScale: boolean;
  private sum = 0;
  private frames = 0;
  private settle = 1.2;
  private good = 0;
  private bad = 0;
  private wait = 4;
  private raised = 99;
  private ceiling = 2;
  /** The pace this machine is held to by something that a plainer picture does not change. */
  private pace = 1 / 60;
  /** How things stood before the first step down, and how long to put up with slow frames before trying again. */
  private from: { avg: number; scale: number; quality: Quality } | null = null;
  private patience = 0.5;

  constructor(quality: Quality, autoQuality: boolean, autoScale: boolean) {
    this.quality = quality; this.autoQuality = autoQuality; this.autoScale = autoScale;
  }

  /** Ignores the next moments, after a change that is expected to hitch. */
  pause(seconds: number): void { this.settle = Math.max(this.settle, seconds); this.sum = this.frames = 0; }

  /** Feed one frame. Returns a new choice when something should change. */
  frame(interval: number, inMenu: boolean): GovernorChoice | null {
    if (this.settle > 0) { this.settle -= interval; return null; }
    // A single stall, such as switching tabs, says nothing about speed.
    if (interval > 0.5) return null;
    this.sum += interval; this.frames++;
    this.raised += interval;
    if (this.sum < 0.5) return null;
    const avg = this.sum / this.frames, span = this.sum;
    this.sum = this.frames = 0;
    // Whatever held it back has let go: a charger plugged in, a different screen.
    if (avg < this.pace * 0.9) this.pace = 1 / 60;
    const slow = this.pace * (60 / 55), fine = this.pace * (60 / 58.5);
    if (avg > slow) { this.bad += span; this.good = 0; } else if (avg < fine) { this.good += span; this.bad = 0; } else { this.bad = 0; this.good = 0; }
    if (this.good >= 2 && this.from) { this.from = null; this.patience = 0.5; }

    if (this.bad >= (this.from ? 0.5 : this.patience)) {
      this.bad = 0;
      this.from ??= { avg, scale: this.scale, quality: this.quality };
      if (this.raised < 5) { this.wait = Math.min(60, this.wait * 2.2); }
      this.raised = 99;
      const i = ORDER.indexOf(this.quality);
      // A sharp picture with cheaper light looks better than a blurred one, so quality gives way before the last of the resolution.
      const floor = this.autoQuality && i > 0 ? 0.7 : 0.55;
      if (this.autoScale && this.scale > floor + 0.005) {
        // Pixels cost roughly in proportion to their number.
        const want = this.scale * Math.sqrt(Math.max(0.5, 1 / 60 / avg));
        this.scale = Math.max(floor, Math.min(this.scale - 0.05, want));
        return this.choice(0.3);
      }
      if (this.autoQuality && i > 0 && avg > 1 / 50) {
        this.ceiling = i - 1;
        this.quality = ORDER[i - 1]!;
        this.scale = this.autoScale ? 0.8 : 1;
        return this.choice(1);
      }
      // Nothing left to give. If it was all for nothing, take it back and leave it be for a good while.
      const { from } = this, changed = from.scale !== this.scale || from.quality !== this.quality;
      this.from = null;
      this.patience = Math.min(120, Math.max(10, this.patience * 2));
      if (!changed || avg < from.avg * 0.92) return null;
      this.pace = from.avg; this.scale = from.scale; this.quality = from.quality;
      this.ceiling = Math.max(this.ceiling, ORDER.indexOf(from.quality));
      return this.choice(1);
    }
    if (this.good >= this.wait) {
      this.good = 0;
      if (this.scale < 1) {
        if (!this.autoScale) return null;
        this.scale = Math.min(1, this.scale + 0.08);
        this.raised = 0;
        return this.choice(0.3);
      }
      const i = ORDER.indexOf(this.quality);
      if (this.autoQuality && inMenu && i < this.ceiling) {
        this.quality = ORDER[i + 1]!;
        this.raised = 0;
        return this.choice(1);
      }
    }
    return null;
  }

  private choice(settle: number): GovernorChoice { this.pause(settle); return { scale: this.scale, quality: this.quality }; }
}
