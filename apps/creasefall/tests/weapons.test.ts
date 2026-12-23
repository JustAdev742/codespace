import { describe, expect, it } from 'vitest';
import { BALANCE, DT, RARITIES, WEAPONS, WEAPON_ORDER, falloffAt } from '../src/config/balance.ts';
import type { WeaponId } from '../src/config/balance.ts';
import { wrapAngle } from '../src/core/math.ts';
import { chestY } from '../src/sim/hit.ts';
import type { Fighter } from '../src/sim/fighter.ts';
import type { Sim } from '../src/sim/sim.ts';
import type { SimEvent } from '../src/sim/types.ts';
import { Button, emptyCommand } from '../src/sim/types.ts';
import { fighterRig, crosshairPoint } from '../src/sim/weapons.ts';
import { makeRig } from '../src/sim/aim.ts';
import { fieldSim, run } from './helpers.ts';

/** Look input that puts the crosshair on a point, corrected for the shoulder offset. */
function lookAt(sim: Sim, f: Fighter, x: number, y: number, z: number): { lookYaw: number; lookPitch: number } {
  const rig = fighterRig(sim, f, makeRig());
  const dx = x - rig.cam.x, dy = y - rig.cam.y, dz = z - rig.cam.z;
  return {
    lookYaw: wrapAngle(Math.atan2(-dx, -dz) - f.yaw),
    lookPitch: Math.atan2(dy, Math.hypot(dx, dz)) - f.pitch,
  };
}

async function duel(weapon: WeaponId, distance: number, aim: 'body' | 'head' = 'body') {
  const sim = await fieldSim();
  const shooter = sim.spawn('A', { kind: 'player' }, 0, 0.05, 0, 0);
  const target = sim.spawn('B', { kind: 'still' }, 0, 0.05, -distance, 0);
  shooter.giveAll(0);
  shooter.active = WEAPON_ORDER.indexOf(weapon);
  const events: Array<SimEvent & { tick: number }> = [];
  // Perfect aim includes holding over for a projectile that drops.
  const arc = WEAPONS[weapon].projectile;
  const drop = () => {
    if (!arc) return 0;
    const d = Math.hypot(target.pos.x - shooter.pos.x, target.pos.z - shooter.pos.z);
    return 0.5 * arc.gravity * (d / arc.speed) ** 2;
  };
  const height = () => drop() + (aim === 'body' ? chestY(target) - 0.05 : target.pos.y + target.height - BALANCE.body.headRadius - 0.02);
  for (let i = 0; i < 900 && target.alive; i++) {
    const cmd = { ...emptyCommand(), ...lookAt(sim, shooter, target.pos.x, height(), target.pos.z) };
    cmd.buttons = Button.Aim | (i > 45 ? Button.Fire : 0);
    sim.step(new Map([[shooter.id, cmd]]));
    for (const e of sim.drain()) events.push({ ...e, tick: sim.tick });
  }
  const shots = events.filter((e) => e.type === 'shot');
  const end = events.find((e) => e.type === 'damage' && e.defeated);
  return { sim, shooter, target, events, shots, seconds: end ? (end.tick - shots[0]!.tick) * DT : Infinity };
}

describe('weapons', () => {
  it('match the numbers in the brief', () => {
    const row = (id: WeaponId) => [WEAPONS[id].damage, WEAPONS[id].pellets, WEAPONS[id].shotsPerSecond, WEAPONS[id].magazine];
    expect(row('band')).toEqual([24, 1, 6, 30]);
    expect(row('stapler')).toEqual([13, 1, 14, 35]);
    expect(row('punch')).toEqual([9, 10, 1, 5]);
    expect(row('compass')).toEqual([110, 1, 0.6, 4]);
    expect(row('wax')).toEqual([75, 1, 0.75, 3]);
    for (const id of ['band', 'stapler', 'punch', 'compass'] as const) expect(WEAPONS[id].headshot).toBe(1.5);
  });

  it.each(['band', 'stapler', 'punch', 'compass'] as const)('%s defeats a full target in 1-2 s at its ideal range', async (id) => {
    const { seconds } = await duel(id, WEAPONS[id].idealRange);
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(2.02);
  });

  it('the launcher is slower than two seconds but works', async () => {
    const { seconds } = await duel('wax', WEAPONS.wax.idealRange);
    expect(seconds).toBeGreaterThan(2);
    expect(seconds).toBeLessThan(3.5);
  });

  it('headshots deal half as much again', async () => {
    const { events } = await duel('compass', 40, 'head');
    const first = events.find((e) => e.type === 'damage')!;
    expect(first.type === 'damage' && first.headshot).toBe(true);
    expect(first.type === 'damage' && first.amount).toBe(165);
  });

  it('keeps its average rate of fire although ticks do not divide evenly', async () => {
    const sim = await fieldSim();
    const f = sim.spawn('A', { kind: 'player' }, 0, 0.05, 0, 0);
    f.giveAll(0);
    f.active = 1;
    const events = run(sim, f, 121, () => ({ buttons: Button.Fire }));
    const shots = events.filter((e) => e.type === 'shot').length;
    expect(shots).toBeGreaterThanOrEqual(28);
    expect(shots).toBeLessThanOrEqual(29);
  });

  it('fires on the same tick as the click', async () => {
    const sim = await fieldSim();
    const f = sim.spawn('A', { kind: 'player' }, 0, 0.05, 0, 0);
    f.giveAll(0);
    run(sim, f, 30);
    expect(run(sim, f, 1, () => ({ buttons: Button.Fire })).some((e) => e.type === 'shot')).toBe(true);
  });

  it('fires on the same tick even out of a sprint', async () => {
    const sim = await fieldSim();
    const f = sim.spawn('A', { kind: 'player' }, 0, 0.05, 0, 0);
    f.giveAll(0);
    run(sim, f, 40, () => ({ moveY: 1, buttons: Button.Sprint }));
    expect(f.sprinting).toBe(true);
    const e = run(sim, f, 1, () => ({ moveY: 1, buttons: Button.Sprint | Button.Fire }));
    expect(e.some((x) => x.type === 'shot')).toBe(true);
  });

  it('falls off with distance, each weapon differently', () => {
    expect(falloffAt(WEAPONS.punch, 20)).toBeLessThan(falloffAt(WEAPONS.stapler, 20));
    expect(falloffAt(WEAPONS.stapler, 30)).toBeLessThan(falloffAt(WEAPONS.band, 30));
    expect(falloffAt(WEAPONS.compass, 250)).toBe(1);
    for (const id of WEAPON_ORDER) expect(falloffAt(WEAPONS[id], WEAPONS[id].idealRange)).toBe(1);
  });

  it('rarity improves handling more than damage', () => {
    const best = RARITIES[4]!;
    const handling = [1 - best.recoil, 1 - best.spread, 1 - best.reload, 1 - best.equip];
    for (const gain of handling) expect(gain).toBeGreaterThan((best.damage - 1) * 2);
  });

  it('laminate absorbs damage before health', async () => {
    const { events } = await duel('band', 20);
    const hits = events.flatMap((e) => (e.type === 'damage' ? [e] : []));
    expect(hits[0]!.toLaminate).toBe(24);
    expect(hits[0]!.toHealth).toBe(0);
    const broke = hits.find((h) => h.brokeLaminate)!;
    expect(broke.toLaminate).toBe(4);
    expect(broke.toHealth).toBe(20);
    expect(hits.reduce((n, h) => n + h.amount, 0)).toBe(200);
  });

  it('cannot shoot through a wall the camera can see past', async () => {
    const sim = await fieldSim((b) => b.box('panel', -0.95, 0, -1.2, 2, 3, 0.3));
    const f = sim.spawn('A', { kind: 'player' }, 0, 0.05, 0, 0);
    const foe = sim.spawn('B', { kind: 'still' }, 0, 0.05, -20, 0);
    f.giveAll(0);
    f.shoulder = f.shoulderT = 1;
    // Slide left until the body is behind the wall but the shoulder camera still sees out.
    f.place(-0.35, 0.05, 0, 0);
    const events = run(sim, f, 30, () => ({ buttons: Button.Fire, ...lookAt(sim, f, 0, 1.1, -20) }));
    expect(crosshairPoint(sim, f, fighterRig(sim, f, makeRig()), { x: 0, y: 0, z: 0 }).fighter).toBe(foe);
    expect(events.some((e) => e.type === 'damage')).toBe(false);
    expect(events.some((e) => e.type === 'impact')).toBe(true);
  });

  it('the shotgun reload can be interrupted by a shot', async () => {
    const sim = await fieldSim();
    const f = sim.spawn('A', { kind: 'player' }, 0, 0.05, 0, 0);
    f.giveAll(0);
    f.active = 2;
    f.slots[2]!.mag = 1;
    run(sim, f, 45, (i) => ({ buttons: i === 0 ? Button.Reload : 0 }));
    const loaded = f.slots[2]!.mag;
    expect(loaded).toBeGreaterThanOrEqual(2);
    expect(loaded).toBeLessThan(5);
    expect(run(sim, f, 1, () => ({ buttons: Button.Fire })).some((e) => e.type === 'shot')).toBe(true);
  });

  it('recoil climbs, then settles back to where the burst started', async () => {
    const sim = await fieldSim();
    const f = sim.spawn('A', { kind: 'player' }, 0, 0.05, 0, 0);
    f.giveAll(0);
    run(sim, f, 60, () => ({ buttons: Button.Fire }));
    const peak = f.pitch;
    expect(peak).toBeGreaterThan(0.02);
    run(sim, f, 90);
    expect(f.pitch).toBeLessThan(peak * 0.1);
  });

  it('splash damages the shooter at half strength and spares anyone behind cover', async () => {
    const sim = await fieldSim((b) => b.box('panel', 0, 0, -8, 8, 4, 0.4));
    const f = sim.spawn('A', { kind: 'player' }, 0, 0.05, -5.6, 0);
    const safe = sim.spawn('B', { kind: 'still' }, 0, 0.05, -9.4, 0);
    f.giveAll(0);
    f.active = 4;
    const events = run(sim, f, 30, (i) => ({ buttons: i === 0 ? Button.Fire : 0 }));
    const hits = events.flatMap((e) => (e.type === 'damage' ? [e] : []));
    expect(hits.length).toBe(1);
    expect(hits[0]!.target).toBe(f.id);
    expect(hits[0]!.amount).toBeLessThanOrEqual(38);
    expect(safe.laminate).toBe(100);
  });
});
