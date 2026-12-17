import { expect, test, type Page } from '@playwright/test';

/**
 * Ambient traffic and parked cars end to end, on the island at the downtown reference spot
 * (Saltillo Avenue): cars appear and drive, a car waits at a red signal and sets off on green
 * (the aspect comes from shared/world/signals.ts through the traffic debug commands, exactly as
 * the drivers read it), a parked car can be entered and driven away, a traffic car that is
 * hit while moving becomes a physics car whose driver stops, and a car waiting in a queue can be
 * taken from its driver (it leaves the traffic system and is the player's).
 *
 * Software rendering manages a few frames a second, so the test advances the game with the
 * `simulate` debug command (the engine's own loop with the renderer switched off) instead of
 * waiting in real time. Once the player stands in the street the game is frozen between calls
 * (time scale 0; `simulate` runs at normal speed regardless), so what happens does not depend on
 * how many real frames a busy machine manages between two calls. `traffic=3` puts the full
 * sixty-car budget on the road at quality=low.
 */

interface Car {
  id: number; tier: 'rail' | 'parked' | 'physics'; model: string; paint: string | null;
  x: number; y: number; z: number; heading: number; speed: number; driver: string | null; vehicle: string | null;
  block?: string; mode?: string; inJunction?: boolean; node?: number; control?: string; aspect?: string; toGreen?: number; toStop?: number; road?: string;
}
interface Summary {
  counts: { rail: number; parked: number; physics: number; physicsDriven: number; physicsLoose: number; used: number };
  drivers: { total: number; moving: number; stopped: number; meanSpeed: number; stuck: number };
  population: { target: number; vacatedBays: number };
  counters: { promoted: number; demoted: number; taken: number };
}
interface PlayerState {
  position: { x: number; y: number; z: number };
  mode: string; settling: boolean; loaded: boolean;
  vehicle: { modelId: string; position: { x: number; y: number; z: number }; rotation: [number, number, number, number]; velocity: { x: number; y: number; z: number } } | null;
}
interface VehicleState { id: string; model: string; driver: string | null; used: boolean; paint: string | null; speed: number; position: { x: number; y: number; z: number }; heading: number; damage: number }

const SPAWN = { x: 156.2, z: -252.3 };

const call = <T>(page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const) as Promise<T>;
const simulate = (page: Page, seconds: number) => call<number>(page, 'simulate', seconds);
const traffic = (page: Page) => call<Summary>(page, 'traffic');
const carsAt = (page: Page, x: number, z: number, r: number, kind?: 'traffic' | 'rail' | 'parked' | 'physics') => call<Car[]>(page, 'trafficAt', x, z, r, kind ?? null);
const carById = (page: Page, id: number) => call<Car | null>(page, 'trafficCar', id);
const player = (page: Page) => call<PlayerState>(page, 'player');
const vehicles = (page: Page) => call<VehicleState[]>(page, 'vehicles');
const wrap = (a: number) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;

/** Walk up to a car's driver's door (its left side) and get in. */
async function getIn(page: Page, at: { x: number; y: number; z: number; heading: number }): Promise<void> {
  const lx = -Math.cos(at.heading), lz = -Math.sin(at.heading);
  await call(page, 'teleport', at.x + lx * 2, at.y, at.z + lz * 2, at.heading);
  await simulate(page, 0.3);
  await call(page, 'enterVehicle');
  await simulate(page, 0.5);
}

test('traffic drives and obeys a signal; a parked car can be driven; a car that is hit becomes a physics car', async ({ page }) => {
  test.setTimeout(900_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`/?quality=low&notitle&traffic=3&spawn=${SPAWN.x},${SPAWN.z},1.571`);
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, undefined, { timeout: 240_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  await expect.poll(async () => { const p = await player(page); return p.loaded && !p.settling; }, { timeout: 120_000 }).toBe(true);
  // From here on the game moves only inside `simulate`.
  await call(page, 'setTimeScale', 0);

  // --- traffic appears and moves ----------------------------------------------------------------
  await expect.poll(async () => { await simulate(page, 2); return (await traffic(page)).counts.rail; }, { timeout: 120_000 }).toBeGreaterThan(25);
  await simulate(page, 8);
  const t0 = await traffic(page);
  console.log('traffic', JSON.stringify(t0.counts), JSON.stringify(t0.drivers));
  expect(t0.counts.parked).toBeGreaterThan(60);
  expect(t0.drivers.moving).toBeGreaterThan(10);
  expect(t0.drivers.meanSpeed).toBeGreaterThan(2);
  // Cars cover the ground their speed says they do, along their lanes. (Downtown has a signal
  // every block: wait for a moment when some car is cruising on an open lane.)
  let cruising: Car[] = [];
  for (let i = 0; i < 20 && cruising.length === 0; i++) {
    if (i > 0) await simulate(page, 0.5);
    cruising = (await carsAt(page, SPAWN.x, SPAWN.z, 220, 'rail')).filter((c) => c.speed > 6 && c.block === 'none' && !c.inJunction).slice(0, 5);
  }
  expect(cruising.length).toBeGreaterThan(0);
  await simulate(page, 1);
  let checked = 0;
  for (const before of cruising) {
    const after = await carById(page, before.id);
    if (!after || after.tier !== 'rail') continue;
    const moved = Math.hypot(after.x - before.x, after.z - before.z);
    expect(moved, `car ${before.id} at ${before.speed} m/s`).toBeGreaterThan(2.5);
    expect(moved).toBeLessThan(25);
    checked++;
  }
  expect(checked).toBeGreaterThan(0);

  // --- a parked car can be entered and driven ----------------------------------------------------
  const parked = await carsAt(page, SPAWN.x, SPAWN.z, 45, 'parked');
  expect(parked.length).toBeGreaterThan(3);
  // One with an empty bay in front of it, so that it can pull out cleanly.
  const free = (c: Car) => !parked.some((o) => {
    if (o === c) return false;
    const dx = o.x - c.x, dz = o.z - c.z;
    const ahead = dx * Math.sin(c.heading) - dz * Math.cos(c.heading), side = dx * Math.cos(c.heading) + dz * Math.sin(c.heading);
    return ahead > 0 && ahead < 10 && Math.abs(side) < 2.5;
  });
  const mine = parked.find(free) ?? parked[0]!;
  await getIn(page, mine);
  const inside = await player(page);
  expect(inside.mode).toBe('vehicle');
  expect(inside.vehicle?.modelId).toBe(mine.model);
  const myCar = (await vehicles(page)).find((v) => v.driver === 'local')!;
  // The physics car stands where the parked one stood, in the same colour.
  expect(Math.hypot(myCar.position.x - mine.x, myCar.position.z - mine.z)).toBeLessThan(0.5);
  expect(myCar.paint).toBe(mine.paint);
  expect(await carById(page, mine.id)).toBeNull(); // traffic has let go of it: it is the player's car now
  // Out of the bay (the kerb is on the right) and along the street.
  await call(page, 'vehicleIntent', 0.8, 0, -0.55, false, 70);
  await simulate(page, 1.2);
  await call(page, 'vehicleIntent', 0.8, 0, 0.45, false, 50);
  await simulate(page, 0.9);
  await call(page, 'vehicleIntent', 0, 1, 0, false, 90);
  await simulate(page, 1.5);
  const driven = (await vehicles(page)).find((v) => v.id === myCar.id)!;
  console.log(`drove the parked ${mine.model} ${Math.hypot(driven.position.x - mine.x, driven.position.z - mine.z).toFixed(1)} m`);
  expect(Math.hypot(driven.position.x - mine.x, driven.position.z - mine.z)).toBeGreaterThan(5);
  const t1 = await traffic(page);
  expect(t1.counts.used).toBe(1);
  expect(t1.population.vacatedBays).toBeGreaterThanOrEqual(1);
  // Getting out leaves it where it is; it is not tidied away.
  await call(page, 'enterVehicle');
  await simulate(page, 2);
  expect((await player(page)).mode).not.toBe('vehicle');
  expect((await vehicles(page)).some((v) => v.id === myCar.id)).toBe(true);

  // --- a car stops at a red signal and starts on green --------------------------------------------
  let waiting: Car | null = null;
  for (let i = 0; i < 200 && !waiting; i++) {
    await simulate(page, 1);
    const all = await carsAt(page, SPAWN.x, SPAWN.z, 240, 'rail');
    waiting = all.find((c) => c.block === 'signal' && c.speed < 0.05 && c.aspect === 'red' && (c.toStop ?? 99) < 6 && (c.toGreen ?? 0) > 8 && !c.inJunction) ?? null;
  }
  expect(waiting, 'a car waiting at a red signal').not.toBeNull();
  const w = waiting!;
  console.log(`car ${w.id} (${w.model}) waits at node ${w.node} on ${w.road}, ${w.toStop} m before the line, green in ${w.toGreen} s`);

  // A fast car for the player, in the queue behind it (the next part rams the waiting car).
  const bx = w.x - Math.sin(w.heading) * 11, bz = w.z + Math.cos(w.heading) * 11;
  await call(page, 'teleport', bx - Math.cos(w.heading) * 2, w.y, bz - Math.sin(w.heading) * 2, w.heading);
  await simulate(page, 0.3);
  await call(page, 'spawnVehicle', 'marlow_stallion_gt', bx, bz, w.heading);
  await expect.poll(async () => { await simulate(page, 0.3); return (await vehicles(page)).some((v) => v.model === 'marlow_stallion_gt'); }, { timeout: 60_000 }).toBe(true);
  await simulate(page, 0.6);
  const gt = (await vehicles(page)).find((v) => v.model === 'marlow_stallion_gt')!;
  await getIn(page, { x: gt.position.x, y: gt.position.y, z: gt.position.z, heading: gt.heading });
  expect((await player(page)).vehicle?.modelId).toBe('marlow_stallion_gt');

  // While its signal is not green the car stays behind the line.
  let c = (await carById(page, w.id))!;
  expect(c).not.toBeNull();
  let held = 0;
  for (let i = 0; i < 200 && c.aspect !== 'green'; i++) {
    expect(c.tier).toBe('rail');
    expect(c.speed, `aspect ${c.aspect}`).toBeLessThan(0.3);
    expect(c.inJunction).toBe(false);
    expect(c.node).toBe(w.node);
    expect(c.toStop!).toBeGreaterThan(-0.3);
    held++;
    await simulate(page, 0.5);
    c = (await carById(page, w.id))!;
    expect(c).not.toBeNull();
  }
  expect(c.aspect).toBe('green');
  expect(held).toBeGreaterThan(4);
  // On green it sets off.
  let speedBeforeHit = 0;
  for (let i = 0; i < 60 && c.speed < 1.5; i++) {
    await simulate(page, 0.25);
    c = (await carById(page, w.id))!;
    expect(c).not.toBeNull();
  }
  console.log(`held ${held / 2} s at red; on green car ${w.id} moves at ${c.speed} m/s`);
  expect(c.speed).toBeGreaterThanOrEqual(1.5);
  expect(c.tier).toBe('rail');

  // --- hitting a moving car makes it a physics car -----------------------------------------------
  const before = await traffic(page);
  let hit: Car | null = null;
  for (let i = 0; i < 60 && !hit; i++) {
    const me = (await player(page)).vehicle!;
    const [qx, qy, qz, qw] = me.rotation;
    const heading = Math.atan2(-2 * (qx * qz + qw * qy), 1 - 2 * (qx * qx + qy * qy));
    const bearing = Math.atan2(c.x - me.position.x, -(c.z - me.position.z));
    const steer = Math.max(-1, Math.min(1, 1.8 * wrap(bearing - heading)));
    if (c.tier === 'rail') speedBeforeHit = c.speed;
    await call(page, 'vehicleIntent', 1, 0, steer, false, 12);
    await simulate(page, 0.2);
    const now = await carById(page, w.id);
    if (!now) break;
    c = now;
    if (c.tier === 'physics' && c.mode === 'halt') hit = c;
  }
  expect(hit, 'the car in front was hit').not.toBeNull();
  const after = await traffic(page);
  console.log(`rammed car ${w.id} while it drove at ${speedBeforeHit} m/s: now ${hit!.tier}, driver ${hit!.driver}, ${hit!.mode}`);
  expect(speedBeforeHit).toBeGreaterThan(1);
  expect(hit!.driver).toBe('ai');
  expect(hit!.vehicle).not.toBeNull();
  expect(after.counters.promoted).toBeGreaterThan(before.counters.promoted);
  expect(after.counts.physicsDriven).toBeGreaterThanOrEqual(1);
  // The crash was a real one, between two physics bodies: both cars took damage.
  const wreck = (await vehicles(page)).find((v) => v.id === hit!.vehicle)!;
  const ram = (await vehicles(page)).find((v) => v.model === 'marlow_stallion_gt')!;
  expect(wreck.damage).toBeGreaterThan(0);
  expect(ram.damage).toBeGreaterThan(0);
  // Its driver stops (a later stage has them get out).
  await call(page, 'vehicleIntent', 0, 1, 0, false, 120);
  await simulate(page, 3);
  const stopped = (await carById(page, w.id))!;
  expect(stopped.mode).toBe('halt');
  expect(Math.abs(stopped.speed)).toBeLessThan(0.5);

  // --- a car with its driver can be taken: it leaves the traffic system and is the player's ---------
  await call(page, 'enterVehicle');
  await simulate(page, 2);
  expect((await player(page)).mode).not.toBe('vehicle');
  let queued: Car | null = null;
  for (let i = 0; i < 60 && !queued; i++) {
    await simulate(page, 1);
    queued = (await carsAt(page, SPAWN.x, SPAWN.z, 220, 'rail')).find((q) => q.speed < 0.05 && (q.block === 'signal' || q.block === 'leader') && !q.inJunction) ?? null;
  }
  expect(queued, 'a traffic car standing in a queue').not.toBeNull();
  const takenBefore = (await traffic(page)).counters.taken;
  await getIn(page, queued!);
  const driver = await player(page);
  expect(driver.mode).toBe('vehicle');
  expect(driver.vehicle?.modelId).toBe(queued!.model);
  expect(await carById(page, queued!.id)).toBeNull();
  expect((await traffic(page)).counters.taken).toBe(takenBefore + 1);
  const mineNow = (await vehicles(page)).find((v) => v.driver === 'local')!;
  expect(mineNow.paint).toBe(queued!.paint);
  console.log(`took ${queued!.model} (car ${queued!.id}) from its driver while it waited (${queued!.block})`);

  const end = await traffic(page);
  console.log('at the end', JSON.stringify(end.counts), JSON.stringify(end.drivers), JSON.stringify(end.counters));
  expect(errors).toEqual([]);
});
