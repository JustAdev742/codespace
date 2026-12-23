import { describe, expect, it } from 'vitest';
import { fuzz, yardSim } from './helpers.ts';

describe('simulation', () => {
  it('replays bit for bit from a seed and a list of commands', async () => {
    const input = fuzz(42, 1800);
    const play = async (seed: number) => {
      const { sim, player } = await yardSim(seed);
      const marks: string[] = [];
      input.forEach((cmd, i) => {
        sim.step(new Map([[player.id, cmd]]));
        sim.drain();
        if (i % 300 === 299) marks.push(sim.hash());
      });
      return marks;
    };
    const a = await play(7), b = await play(7), c = await play(8);
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });

  it('keeps the player finite, above the sea floor and out of the scenery under random input', async () => {
    for (const seed of [1, 2, 3, 4]) {
      const { sim, player } = await yardSim(seed);
      for (const cmd of fuzz(seed * 101, 2400)) {
        sim.step(new Map([[player.id, cmd]]));
        sim.drain();
        expect(Number.isFinite(player.pos.x + player.pos.y + player.pos.z)).toBe(true);
        expect(player.pos.y).toBeGreaterThan(-3.5);
        if (player.alive) {
          const chest = { x: player.pos.x, y: player.pos.y + player.height * 0.5, z: player.pos.z };
          expect(sim.physics.probeOverlaps(chest, 0.1)).toBe(false);
        }
      }
    }
  });

  it('the whole yard ticks far inside the 16.7 ms budget', async () => {
    const { sim, player } = await yardSim(3);
    const input = fuzz(11, 1200);
    const t0 = performance.now();
    for (const cmd of input) { sim.step(new Map([[player.id, cmd]])); sim.drain(); }
    const ms = (performance.now() - t0) / input.length;
    console.log(`sim tick: ${ms.toFixed(3)} ms with ${sim.fighters.length} fighters`);
    expect(ms).toBeLessThan(3);
  });
});

