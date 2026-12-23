import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng.ts';
import { computeRig, makeRig } from '../src/sim/aim.ts';
import { GROUND } from '../src/sim/yard.ts';
import { fuzz, yardSim } from './helpers.ts';

describe('camera', () => {
  it('the camera never ends up inside anything, anywhere in the yard', async () => {
    const { sim, player } = await yardSim(5);
    const rig = makeRig();
    const rng = new Rng(77);
    let checked = 0, shortened = 0;
    for (const cmd of fuzz(909, 3600)) {
      sim.step(new Map([[player.id, cmd]]));
      sim.drain();
      if (!player.alive) continue;
      for (let k = 0; k < 6; k++) {
        computeRig(sim.physics, {
          x: player.pos.x, y: player.pos.y, z: player.pos.z, eye: player.eye,
          yaw: rng.range(-Math.PI, Math.PI), pitch: rng.range(-1.4, 1.4),
          ads: rng.next(), shoulder: rng.next() < 0.5 ? 1 : -1, glide: 0, scope: 0,
        }, rig);
        checked++;
        if (rig.distance < rig.wanted - 0.05) shortened++;
        // The near plane is 0.08 m away, so a clear 0.12 m ball means nothing can be clipped.
        expect(sim.physics.probeOverlaps(rig.cam, 0.12)).toBe(false);
      }
    }
    expect(checked).toBeGreaterThan(5000);
    expect(shortened).toBeGreaterThan(200);
  });

  it('camera stays clean inside the house, where walls are close on all sides', async () => {
    const { sim } = await yardSim(5);
    const rig = makeRig();
    let shortened = 0;
    for (let x = -47.6; x <= -36.4; x += 0.8) {
      for (let z = 4.6; z <= 13.4; z += 0.8) {
        const feet = { x, y: GROUND + 0.02, z };
        if (!sim.physics.fits('stand', feet)) continue;
        for (let yaw = 0; yaw < 6.2; yaw += 0.5) {
          for (const pitch of [-0.9, -0.2, 0.5, 1.2]) {
            computeRig(sim.physics, { ...feet, eye: 1.62, yaw, pitch, ads: 0, shoulder: 1, glide: 0, scope: 0 }, rig);
            if (rig.distance < rig.wanted * 0.8) shortened++;
            expect(sim.physics.probeOverlaps(rig.cam, 0.12)).toBe(false);
          }
        }
      }
    }
    expect(shortened).toBeGreaterThan(500);
  });
});
