// Tap instead of hold. Painting a coat, stowing an egg and lifting the crate's lid all ask for
// a key to be kept down for about a second, which is not something every hand can do. With the
// setting on, one tap starts the hold and this keeps the button down for the player until the
// job is done, the chance has gone, or they tap again to stop.
//
// It works on what the player's own client is already told (the prompt's progress, the painting
// flag), so the server sees an ordinary held button and nothing about the rules changes.
import { BTN } from '../../shared/constants.js';

const HELD = [BTN.PAINT, BTN.INTERACT, BTN.SWAP];
/** Seconds a tap is kept down while waiting to see whether it started anything. */
export const GRACE = 0.35;
/** Nothing in the game takes this long: a latch that has lasted it is stuck, and is let go. */
export const LIMIT = 6;

export class HoldLatch {
  constructor() { this.reset(); }
  reset() { this.prev = 0; this.on = 0; this.t = { [BTN.PAINT]: 0, [BTN.INTERACT]: 0, [BTN.SWAP]: 0 }; this.busy = { [BTN.PAINT]: false, [BTN.INTERACT]: false, [BTN.SWAP]: false }; }
  /**
   * `raw`: the buttons physically down this tick. `progress`: the prompt's hold, 0-100, or 0 when
   * there is no prompt. `painting`: whether the coat is going on. Returns the buttons to send.
   */
  apply(raw, progress, painting, dt) {
    for (const bit of HELD) {
      const tapped = (raw & bit) !== 0 && (this.prev & bit) === 0;
      if (tapped) {
        if (this.on & bit) this.on &= ~bit; // a second tap stops it
        else { this.on |= bit; this.t[bit] = 0; this.busy[bit] = false; }
        continue;
      }
      if (!(this.on & bit)) continue;
      this.t[bit] += dt;
      const working = bit === BTN.PAINT ? painting : progress > 0;
      if (working) this.busy[bit] = true;
      // done (it was working and has stopped), nothing to do here (it never started), or stuck
      else if (this.busy[bit] || this.t[bit] > GRACE) this.on &= ~bit;
      if (this.t[bit] > LIMIT) this.on &= ~bit;
    }
    this.prev = raw;
    return (raw & ~(BTN.PAINT | BTN.INTERACT | BTN.SWAP)) | this.on;
  }
}
