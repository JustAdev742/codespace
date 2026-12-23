import { describe, expect, it } from 'vitest';
import { BALANCE, DT } from '../src/config/balance.ts';
import { Button } from '../src/sim/types.ts';
import { fieldSim, run } from './helpers.ts';

const M = BALANCE.move;
const speedOf = (f: { vel: { x: number; z: number } }) => Math.hypot(f.vel.x, f.vel.z);

async function runner(build?: Parameters<typeof fieldSim>[0], x = 0, y = 0.05, z = 0) {
  const sim = await fieldSim(build);
  const f = sim.spawn('A', { kind: 'player' }, x, y, z, 0);
  run(sim, f, 5);
  return { sim, f };
}

describe('movement', () => {
  it('starts moving on the first tick and is near full speed within 100 ms', async () => {
    const { sim, f } = await runner();
    run(sim, f, 1, () => ({ moveY: 1 }));
    expect(f.pos.z).toBeLessThan(-0.005);
    run(sim, f, 5, () => ({ moveY: 1 }));
    expect(speedOf(f)).toBeGreaterThan(M.walk * 0.95);
  });

  it('stops within 120 ms of letting go', async () => {
    const { sim, f } = await runner();
    run(sim, f, 30, () => ({ moveY: 1 }));
    run(sim, f, 7);
    expect(speedOf(f)).toBeLessThan(0.1);
  });

  it('sprints forward, not backward', async () => {
    const { sim, f } = await runner();
    run(sim, f, 30, () => ({ moveY: 1, buttons: Button.Sprint }));
    expect(speedOf(f)).toBeCloseTo(M.sprint, 1);
    run(sim, f, 40, () => ({ moveY: -1, buttons: Button.Sprint }));
    expect(speedOf(f)).toBeLessThan(M.walk);
  });

  it('honours 100 ms of coyote time and no more', async () => {
    // Walk off a 3 m ledge, then press jump a set time after leaving it.
    const attempt = async (delayTicks: number) => {
      const { sim, f } = await runner((b) => b.box('stack', 0, 0, 0, 4, 3, 4), 0, 3.05, 0);
      let left = -1;
      let jumped = false;
      for (let i = 0; i < 90; i++) {
        const press = left >= 0 && i - left === delayTicks;
        const e = run(sim, f, 1, () => ({ moveY: 1, buttons: press ? Button.Jump : 0 }));
        if (left < 0 && !f.grounded) left = i;
        if (e.some((x) => x.type === 'jump')) jumped = true;
      }
      return jumped;
    };
    expect(await attempt(Math.floor(M.coyote / DT))).toBe(true);
    expect(await attempt(Math.floor(M.coyote / DT) + 2)).toBe(false);
  });

  it('buffers a jump pressed up to 120 ms before landing', async () => {
    const attempt = async (ticksBefore: number) => {
      const probe = await runner();
      run(probe.sim, probe.f, 1, () => ({ buttons: Button.Jump }));
      let airborne = 0;
      while (!probe.f.grounded) { run(probe.sim, probe.f, 1); airborne++; }
      const { sim, f } = await runner();
      run(sim, f, 1, () => ({ buttons: Button.Jump }));
      const e = run(sim, f, airborne + 14, (i) => ({ buttons: i === airborne - ticksBefore ? Button.Jump : 0 }));
      return e.some((x) => x.type === 'jump');
    };
    expect(await attempt(Math.floor(M.jumpBuffer / DT) - 1)).toBe(true);
    expect(await attempt(Math.floor(M.jumpBuffer / DT) + 3)).toBe(false);
  });

  it('slides from a sprint: faster at first, then slower, under a bar too low to walk under', async () => {
    const { sim, f } = await runner((b) => b.box('panel', 0, 1.3, -9, 6, 2, 2));
    run(sim, f, 40, () => ({ moveY: 1, buttons: Button.Sprint }));
    const before = speedOf(f);
    run(sim, f, 2, () => ({ moveY: 1, buttons: Button.Sprint | Button.Crouch }));
    expect(f.motion).toBe('slide');
    expect(speedOf(f)).toBeGreaterThan(before * 1.15);
    run(sim, f, 60, () => ({ moveY: 1, buttons: Button.Sprint | Button.Crouch }));
    expect(f.pos.z).toBeLessThan(-10.5);
  });

  it('keeps crouching while there is no room to stand', async () => {
    const { sim, f } = await runner((b) => b.box('panel', 0, 1.35, -4, 6, 2, 4));
    run(sim, f, 100, () => ({ moveY: 1, buttons: Button.Crouch }));
    expect(f.pos.z).toBeLessThan(-2.5);
    expect(f.pos.z).toBeGreaterThan(-6);
    run(sim, f, 10);
    expect(f.crouched).toBe(true);
  });

  it.each([0.9, 1.4, 2.0, 2.3])('mantles a %s m ledge from standing', async (h) => {
    const { sim, f } = await runner((b) => b.box('stack', 0, 0, -3, 4, h, 4), 0, 0.05, -0.5);
    const e = run(sim, f, 60, (i) => ({ moveY: 1, buttons: i === 0 ? Button.Jump : 0 }));
    expect(e.some((x) => x.type === 'mantle')).toBe(true);
    expect(f.pos.y).toBeGreaterThan(h - 0.02);
  });

  it('does not mantle a ledge that is too high, or a wall with no room on top', async () => {
    const tall = await runner((b) => b.box('stack', 0, 0, -3, 4, 3.6, 4), 0, 0.05, -0.5);
    run(tall.sim, tall.f, 80, (i) => ({ moveY: 1, buttons: i % 30 === 0 ? Button.Jump : 0 }));
    expect(tall.f.pos.y).toBeLessThan(2.5);
    const capped = await runner((b) => { b.box('stack', 0, 0, -3, 4, 1.4, 4); b.box('panel', 0, 2.2, -3, 4, 1, 4); }, 0, 0.05, -0.5);
    const e = run(capped.sim, capped.f, 60, (i) => ({ moveY: 1, buttons: i === 0 ? Button.Jump : 0 }));
    expect(e.some((x) => x.type === 'mantle')).toBe(false);
  });

  it('walks up low steps and gentle ramps without jumping', async () => {
    const { sim, f } = await runner((b) => {
      for (let i = 0; i < 5; i++) b.box('stack', 0, 0, -3 - i * 0.6, 4, (i + 1) * 0.38, 0.6);
      b.box('stack', 0, 0, -8, 4, 1.9, 4.4);
    });
    run(sim, f, 110, () => ({ moveY: 1 }));
    expect(f.pos.y).toBeGreaterThan(1.85);
  });

  it('glides from a height, sinks slowly and goes far', async () => {
    const { sim, f } = await runner((b) => b.box('stack', 0, 0, 0, 4, 8, 4), 0, 8.05, 0);
    run(sim, f, 40, () => ({ moveY: 1, buttons: Button.Sprint }));
    expect(f.grounded).toBe(false);
    const e = run(sim, f, 1, () => ({ moveY: 1, buttons: Button.Jump }));
    expect(e.some((x) => x.type === 'glide' && x.open)).toBe(true);
    const y0 = f.pos.y, z0 = f.pos.z;
    run(sim, f, 60);
    expect(y0 - f.pos.y).toBeLessThan(3.2);
    expect(z0 - f.pos.z).toBeGreaterThan(7);
    const landing = run(sim, f, 240);
    expect(f.grounded).toBe(true);
    expect(landing.some((x) => x.type === 'damage')).toBe(false);
  });

  it('a plane press made too low still opens it once there is room', async () => {
    const start = async () => {
      const r = await runner((b) => b.box('stack', 0, 0, 0, 4, 8, 4), 0, 8.05, -1.2);
      run(r.sim, r.f, 4, (i) => ({ moveY: 1, buttons: Button.Sprint | (i === 2 ? Button.Jump : 0) }));
      return r;
    };
    const opened = (e: ReturnType<typeof run>) => e.some((x) => x.type === 'glide' && x.open);
    const tap = await start();
    // Pressed 0.1 s into the jump, still just above the ledge.
    run(tap.sim, tap.f, 5, () => ({ moveY: 1, buttons: Button.Sprint }));
    expect(opened(run(tap.sim, tap.f, 1, () => ({ moveY: 1, buttons: Button.Jump })))).toBe(false);
    expect(opened(run(tap.sim, tap.f, 20, () => ({ moveY: 1 })))).toBe(true);
    // A jump on flat ground never turns into a plane, however long the key is held.
    const flat = await runner(() => {}, 0, 0.05, 0);
    run(flat.sim, flat.f, 10);
    expect(opened(run(flat.sim, flat.f, 90, (i) => ({ buttons: i === 12 ? 0 : Button.Jump })))).toBe(false);
  });

  it('a long fall hurts and a short one does not', async () => {
    const drop = async (h: number) => {
      const sim = await fieldSim();
      const f = sim.spawn('A', { kind: 'player' }, 0, h, 0, 0);
      f.grounded = false; f.motion = 'air';
      return run(sim, f, 240).find((x) => x.type === 'damage');
    };
    expect(await drop(5)).toBeUndefined();
    const hurt = await drop(14);
    expect(hurt?.type === 'damage' && hurt.cause).toBe('fall');
    expect(hurt?.type === 'damage' && hurt.toLaminate).toBe(0);
  });

  it('never passes through a thin wall, whatever the speed', async () => {
    const { sim, f } = await runner((b) => b.box('panel', 0, 0, -6, 30, 6, 0.12));
    f.vel.z = -40;
    f.grounded = false; f.motion = 'air'; f.vel.y = 3;
    run(sim, f, 60, () => ({ moveY: 1, buttons: Button.Sprint }));
    expect(f.pos.z).toBeGreaterThan(-6);
  });
});
