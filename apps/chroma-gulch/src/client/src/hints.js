// One-time hints: each is taught once, at the moment it matters, and never late.
//
// A hint is asked for while its moment lasts (every frame, usually) and waits its turn behind
// the one on screen. It belongs to the phase it was asked for in: if that phase ends first, the
// hint is dropped rather than shown over something else, and it may be asked for again the next
// time the moment comes round. Only a hint that was actually put on screen counts as taught,
// and nothing is put on screen, or counted down, while a card covers the game.
export class Hints {
  /**
   * @param {Iterable<string>} taught keys taught on earlier visits
   * @param {(taught: Set<string>) => void} onTaught called when a hint first goes on screen
   */
  constructor(taught = [], onTaught = () => {}) {
    this.taught = new Set(taught);
    this.onTaught = onTaught;
    this.asked = new Set(); // on screen now or waiting: not to be queued twice
    this.queue = [];
    this.text = ''; this.left = 0; this.phase = null;
  }
  ask(key, text, secs, phase) {
    if (this.taught.has(key) || this.asked.has(key)) return;
    this.asked.add(key);
    this.queue.push({ key, text, secs, phase });
  }
  /** A step of the clock. Returns the words that should be on screen now: '' for none. */
  step(dt, phase, covered) {
    if (this.left > 0) {
      if (this.phase !== phase) this.left = 0; // its moment is over
      else if (!covered) this.left -= dt; // under a card its clock waits
      if (this.left <= 0) this.text = '';
      return this.text;
    }
    if (covered) return '';
    let next = this.queue.shift();
    while (next && next.phase !== phase) { this.asked.delete(next.key); next = this.queue.shift(); }
    if (!next) return '';
    this.taught.add(next.key);
    this.onTaught(this.taught);
    this.text = next.text; this.left = next.secs; this.phase = phase;
    return this.text;
  }
  /** Take down whatever is up and forget what is waiting. Nothing dropped here counts as taught. */
  clear() {
    for (const q of this.queue) this.asked.delete(q.key);
    this.queue.length = 0; this.text = ''; this.left = 0;
  }
}
