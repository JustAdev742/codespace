// How sharp a picture the device can draw in time. Phones differ by a factor of ten, so this measures instead of guessing: it starts
// sharp, and when frames come late it tries fewer pixels. If that does not make them come any faster, then the pixels were not the
// reason (the processor is, or a battery saver that allows 30 frames a second), and it goes back to the sharp picture.
const LATE = 1 / 48, SMOOTH = 1 / 56, STEP = 0.7, WINDOW = 1, REST = 0.4;

export class Pace {
  ratio: number; readonly most: number; readonly least: number; private apply: (ratio: number) => void; private frames: number[] = []; private seen = 0; private rest = 2; private clock = 0;
  /** A change that has to prove itself: what it was before, and the frame time then. */
  private trial: { from: number; was: number; up: boolean } | null = null; private noDown = 0; private noUp = 20; private backDown = 20; private backUp = 30;
  constructor(most: number, least: number, apply: (ratio: number) => void) { this.ratio = this.most = most; this.least = least; this.apply = apply; }
  private go(r: number): void { this.ratio = Math.max(this.least, Math.min(this.most, r)); this.rest = REST; this.apply(this.ratio); }

  /** Time since the last frame [s]. */
  tick(dt: number): void {
    if (dt > 1.5) { this.frames.length = this.seen = 0; return; }            // the page was away
    this.clock += dt; if ((this.rest -= dt) > 0) return;                      // new buffers, new shaders: not a normal frame
    this.frames.push(dt); if ((this.seen += dt) < WINDOW) return;
    const m = this.frames.sort((a, b) => a - b)[this.frames.length >> 1], t = this.trial; this.frames.length = this.seen = this.rest = 0; this.trial = null;
    if (t?.up) { if (m > SMOOTH) { this.noUp = this.clock + (this.backUp *= 2); this.go(t.from); } return; }
    if (t) { if (m > 0.93 * t.was) { this.noDown = this.clock + (this.backDown *= 2); this.go(t.from); return; } this.noUp = this.clock + this.backUp; }
    if (m > LATE && this.ratio > this.least && this.clock > this.noDown) { this.trial = { from: this.ratio, was: m, up: false }; this.go(this.ratio * STEP); }
    else if (m < SMOOTH && this.ratio < this.most && this.clock > this.noUp) { this.trial = { from: this.ratio, was: m, up: true }; this.go(this.ratio / STEP ** 0.5); }
  }
}
