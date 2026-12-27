// Somebody who can find their way about. Like the other test player, it only has a stick and some buttons. It knows
// where the ground is because anybody can see that.

import { floorAt } from '../sim/solids.ts';
import type { Hero, Intent, World } from '../sim/types.ts';
import { flat, wrap, yawTo } from '../sim/vec.ts';
import { wayTo } from '../sim/way.ts';

/** One walk, a stick at a time. */
export class Walker {
  private way: { x: number; z: number }[] = [];
  private to: { x: number; z: number } | null = null;
  private lost = 0;
  private was: { x: number; z: number } | null = null;
  /** How much longer to go round something, and which way round it was. */
  private aside = 0;
  private hand = 1;

  /** Holds the stick towards it. Says when they are there. */
  go(world: World, h: Hero, to: { x: number; z: number }, near = 0.35, wading = false): Partial<Intent> & { there: boolean } {
    const d = flat(h.pos, to);
    if (d < near) return { mx: 0, my: 0, there: true };
    // Leaning on a rail with your legs going is not getting anywhere.
    this.lost += this.was && flat(this.was, h.pos) < 0.006 ? 1 : 0;
    this.was = { x: h.pos.x, z: h.pos.z };
    if (!this.to || flat(this.to, to) > 0.4 || this.lost > 40) {
      if (this.lost > 40) {
        // A bale of hay is not going to move. Anybody would try one side of it, and then the other.
        this.aside = 40;
        this.hand = -this.hand;
      }
      this.to = { ...to };
      this.lost = 0;
      this.way = wayTo(world, h.pos, to, wading);
    }
    while (this.way.length > 1 && flat(h.pos, this.way[0] as { x: number; z: number }) < 0.45) this.way.shift();
    // Somebody walking looks a stride ahead, not at their feet.
    const next = this.way.length > 1 ? (this.way[Math.min(this.way.length - 1, 1)] as { x: number; z: number }) : to;
    const a = wrap(yawTo(h.pos, next) - h.view) + (this.aside-- > 0 ? this.hand * 1.35 : 0);
    const m = d < 0.8 ? 0.55 : 1;
    return { mx: -Math.sin(a) * m, my: Math.cos(a) * m, there: false };
  }
}
export { floorAt };
