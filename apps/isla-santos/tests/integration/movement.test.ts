import { afterAll, describe, expect, it } from 'vitest';
import type { GameClient } from '../../src/server/testing/gameClient';
import { idemKey } from '../../src/server/testing/gameClient';
import { MsgType } from '../../src/shared/net/protocol';
import { sleep, startServer, walk, type TestServer } from './harness';

/**
 * Server-authoritative movement, vehicles and combat over real WebSockets (port 8796):
 * speed hacks, teleports and flying are corrected and never replicated to others; vehicles
 * are spawned from the owner's garage only and replicated while driven; damage, death and
 * respawn are decided by the server.
 */

const srv: TestServer | null = await startServer(8796, { interestNearM: 250, interestFarM: 900 }, { respawnDelayMs: 1_500, minRespawnMs: 500 });

/** Drive (or run) in a straight line, accelerating at `accel` up to `top` m/s. */
async function accelerate(c: GameClient, dir: { dx: number; dz: number }, top: number, accel: number, durationMs: number, vehicle: boolean): Promise<void> {
  const corrections = c.corrections.length;
  const len = Math.hypot(dir.dx, dir.dz);
  const ux = dir.dx / len;
  const uz = dir.dz / len;
  const heading = Math.atan2(ux, -uz);
  let speed = 0;
  let last = performance.now();
  const end = last + durationMs;
  while (performance.now() < end && c.corrections.length === corrections) {
    await sleep(50);
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    speed = Math.min(top, speed + accel * dt);
    const p = c.pos;
    c.sendMove({
      x: p.x + ux * speed * dt, y: p.y, z: p.z + uz * speed * dt, heading, vx: ux * speed, vy: 0, vz: uz * speed,
      mode: vehicle ? 'vehicle' : 'onfoot', vehicle: vehicle ? { heading, speed, throttle: 0.8 } : null,
    });
  }
}

describe.skipIf(!srv)('authoritative movement, vehicles and combat (port 8796)', () => {
  const s = srv!;
  afterAll(async () => {
    await s.stop();
  });

  /** Two players 10 m apart in a fresh session. */
  async function pair(x: number, z: number) {
    const a = await s.player({ at: [x, 40, z] });
    const b = await s.player({ at: [x + 10, 40, z] });
    const ja = await a.client.join({ mode: 'create', type: 'public' });
    const jb = await b.client.join({ mode: 'session', sessionId: ja.sessionId });
    return { a, b, ja, jb };
  }

  describe('movement validation', () => {
    it('accepts legitimate running without corrections', async () => {
      const { a, b, ja } = await pair(-500, -500);
      await walk(a.client, { dx: 1, dz: 0 }, 6.5, 2000);
      await sleep(200);
      expect(a.client.corrections).toEqual([]);
      const seen = b.client.player(ja.you)!;
      expect(seen.position.x).toBeGreaterThan(-500 + 6.5 * 2 - 3);
      expect(Math.abs(seen.position.x - a.client.pos.x)).toBeLessThan(1);
      a.client.close();
      b.client.close();
    });

    it('corrects a speed hack and never replicates the hacked position', async () => {
      const { a, b, ja } = await pair(-600, -500);
      let farthest = 0;
      b.client.onSnapshot = () => {
        const pa = b.client.player(ja.you);
        if (pa) farthest = Math.max(farthest, Math.abs(pa.position.x - -600));
      };
      // 3x the on-foot top speed (9 m/s) for 2 s
      const t0 = performance.now();
      await walk(a.client, { dx: 1, dz: 0 }, 27, 2000);
      const elapsedS = (performance.now() - t0) / 1000;
      await sleep(200);
      b.client.onSnapshot = null;
      const corrections = a.client.corrections.length;
      expect(corrections).toBeGreaterThan(0);
      expect(['speed', 'accel']).toContain(a.client.corrections[0]!.reason);
      // what others saw never left the legal envelope: top speed x tolerance over the elapsed
      // time, the burst and slack budget, 10 cm per correction (the hack itself went 54 m)
      expect(farthest).toBeLessThan(9 * 1.12 * elapsedS + 1.35 + 0.6 + 0.1 * corrections + 0.5);
      // the client adopted the corrections; honest moves are accepted again
      const n = a.client.corrections.length;
      await sleep(300);
      await walk(a.client, { dx: 1, dz: 0 }, 5, 1500);
      expect(a.client.corrections.length).toBe(n);
      const m = await s.metrics();
      expect(m.game.movesRejected).toBeGreaterThan(0);
      a.client.close();
      b.client.close();
    });

    it('disconnects a player who keeps cheating (25 corrections in 10 s)', async () => {
      const { a, b, ja } = await pair(-650, -400);
      const hack = walk(a.client, { dx: 1, dz: 0 }, 30, 8000);
      const code = await a.client.closed;
      expect(code).toBe(4005);
      expect(a.client.errors.at(-1)).toMatchObject({ code: 'kicked', fatal: true });
      await b.client.waitFor(() => b.client.playersLeft.some((l) => l.id === ja.you), 2000, 'PlayerLeft kicked');
      expect(b.client.playersLeft.find((l) => l.id === ja.you)!.reason).toBe('kicked');
      await hack;
      b.client.close();
    });

    it('corrects a teleport back to the last valid position', async () => {
      const { a, b, ja } = await pair(-700, -500);
      await walk(a.client, { dx: 0, dz: 1 }, 4, 600);
      const before = { ...a.client.pos };
      a.client.sendMove({ x: before.x + 500, y: before.y, z: before.z, vx: 0, vy: 0, vz: 0 });
      await a.client.waitFor(() => a.client.corrections.length > 0, 2000, 'correction');
      const c = a.client.corrections[0]!;
      expect(c.reason).toBe('teleport');
      expect(Math.hypot(c.p[0] - before.x, c.p[2] - before.z)).toBeLessThan(0.5);
      await sleep(300);
      expect(Math.abs(b.client.player(ja.you)!.position.x - before.x)).toBeLessThan(1);
      a.client.close();
      b.client.close();
    });

    it('corrects flying, leaving the world and claiming a vehicle without one', async () => {
      const a = await s.player({ at: [7_996, 40, 0] });
      await a.client.join({ mode: 'create', type: 'solo' });
      // straight up at 20 m/s on foot (jumps are limited to a few m/s)
      const start = { ...a.client.pos };
      for (let i = 1; i <= 8; i++) {
        await sleep(50);
        a.client.sendMove({ x: start.x, y: start.y + i, z: start.z, vx: 0, vy: 20, vz: 0 });
      }
      await a.client.waitFor(() => a.client.corrections.length > 0, 2000, 'rise correction');
      expect(['rise', 'accel']).toContain(a.client.corrections[0]!.reason);
      await sleep(200);
      // walk east off the island edge (maxX = 8000)
      const n = a.client.corrections.length;
      await walk(a.client, { dx: 1, dz: 0 }, 6, 1500);
      await a.client.waitFor(() => a.client.corrections.length > n, 2000, 'bounds correction');
      expect(a.client.corrections.slice(n).map((c) => c.reason)).toContain('bounds');
      expect(a.client.corrections.at(-1)!.p[0]).toBeLessThanOrEqual(8000);
      // mode 'vehicle' without being seated by the server
      await sleep(300);
      const k = a.client.corrections.length;
      a.client.sendMove({ x: a.client.pos.x - 0.2, y: a.client.pos.y, z: a.client.pos.z, mode: 'vehicle', vehicle: { speed: 1 } });
      await a.client.waitFor(() => a.client.corrections.slice(k).some((c) => c.reason === 'mode'), 2000, 'mode correction');
      a.client.close();
    });

    it('ignores moves predicted before a correction until the client acknowledges it', async () => {
      const a = await s.player({ at: [-800, 40, -500] });
      await a.client.join({ mode: 'create', type: 'solo' });
      a.client.autoCorrect = false;
      const start = { ...a.client.pos };
      await sleep(60);
      a.client.sendMove({ x: start.x + 300, y: start.y, z: start.z });
      await a.client.waitFor(() => a.client.corrections.length === 1, 2000, 'teleport correction');
      // still predicting from the bad position, without the ack: dropped silently
      for (let i = 1; i <= 5; i++) {
        await sleep(50);
        a.client.sendMove({ x: start.x + 300 + i, y: start.y, z: start.z });
      }
      await sleep(200);
      expect(a.client.corrections.length).toBe(1);
      const state = await a.client.call<{ health: number }>('character.state');
      expect(state.health).toBe(100);
      // ack it and continue from the corrected position: accepted
      const c = a.client.corrections[0]!;
      a.client.move.correctionAck = c.id;
      a.client.pos.x = c.p[0];
      a.client.pos.z = c.p[2];
      a.client.resetMoveClock();
      await walk(a.client, { dx: 0, dz: 1 }, 4, 800);
      expect(a.client.corrections.length).toBe(1);
      a.client.close();
    });
  });

  describe('vehicles', () => {
    it('spawns owned vehicles only, replicates them while driven and enforces the class top speed', async () => {
      const { a, b, ja } = await pair(-900, -500);
      const list = await a.client.call<{ vehicles: Array<{ id: string; catalogueId: string; state: string }> }>('garage.list');
      const starter = list.vehicles[0]!;
      expect(starter.catalogueId).toBe('vehicle:halden_civica_starter');
      // B cannot spawn A's car
      const stolen = await b.client.rpc('garage.retrieve', { vehicleId: starter.id });
      expect(stolen.ok ? null : stolen.e.code).toBe('not_found');
      const out = await a.client.call<{ netId: string; vehicle: { state: string } }>('garage.retrieve', { vehicleId: starter.id });
      expect(out.vehicle.state).toBe('out');
      const netId = Number(out.netId);
      await b.client.waitFor(() => b.client.vehicle(netId) !== null, 2000, 'vehicle in B snapshot');
      const v0 = b.client.vehicle(netId)!;
      expect(v0.modelId).toBe('halden_civica_starter');
      // retrieving twice is idempotent
      expect((await a.client.call<{ netId: string }>('garage.retrieve', { vehicleId: starter.id })).netId).toBe(out.netId);
      // only the owner may drive it; others may ride
      const bDrive = await b.client.rpc('vehicle.enter', { netId, seat: 0 });
      expect(bDrive.ok ? null : bDrive.e.msg).toMatch(/owner/);
      // walk A next to it, then get in
      const vp = v0.position;
      a.client.resetMoveClock();
      const ap = a.client.pos;
      const steps = Math.ceil(Math.hypot(vp.x - ap.x, vp.z - ap.z) / 0.3);
      for (let i = 1; i <= steps; i++) {
        await sleep(50);
        a.client.sendMove({ x: ap.x + ((vp.x - ap.x) * i) / steps, y: ap.y, z: ap.z + ((vp.z - ap.z) * i) / steps });
      }
      await sleep(100);
      const seat = await a.client.call<{ seat: number }>('vehicle.enter', { netId });
      expect(seat.seat).toBe(0);
      // the server pushed the seat change: the client now stands at the car's position
      await a.client.waitFor(() => a.client.corrections.some((c) => c.reason === 'seat'), 2000, 'seat push');
      expect(Math.hypot(a.client.pos.x - vp.x, a.client.pos.z - vp.z)).toBeLessThan(0.05);
      a.client.resetMoveClock();
      // drive north, 5 m/s^2 up to 20 m/s, for 3 s
      await accelerate(a.client, { dx: 0, dz: -1 }, 20, 5, 3000, true);
      await sleep(200);
      expect(a.client.rejections()).toEqual([]);
      expect(a.client.corrections.map((c) => c.reason)).toEqual(['seat']);
      expect(a.client.corrections[0]).toMatchObject({ mode: 'vehicle', vehicle: String(netId), seat: 0 });
      const v1 = b.client.vehicle(netId)!;
      expect(vp.z - v1.position.z).toBeGreaterThan(20);
      expect(Math.hypot(v1.velocity.x, v1.velocity.z)).toBeGreaterThan(15);
      expect(v1.throttle).toBeGreaterThan(0.7);
      const pa = b.client.player(ja.you)!;
      expect(pa.mode).toBe('vehicle');
      expect(pa.vehicle?.netId).toBe(String(netId));
      // a compact tops out at 50 m/s: pushing on to 90 m/s is corrected (stop at the first)
      const n = a.client.corrections.length;
      a.client.resetMoveClock();
      await Promise.race([
        accelerate(a.client, { dx: 0, dz: -1 }, 90, 40, 4000, true),
        a.client.waitFor(() => a.client.corrections.length > n, 4000, 'vehicle speed correction'),
      ]);
      expect(['speed', 'accel']).toContain(a.client.corrections[n]!.reason);
      expect(a.client.corrections[n]!.vehicle).toBe(String(netId));
      // store it: gone from the world, back in the garage
      await a.client.call('vehicle.exit');
      const stored = await a.client.call<{ vehicle: { state: string } }>('garage.store');
      expect(stored.vehicle.state).toBe('stored');
      await b.client.waitFor(() => b.client.vehicle(netId) === null, 2000, 'vehicle removed');
      a.client.close();
      b.client.close();
    });
  });

  describe('combat', () => {
    it('applies validated hits, kills and respawns on the server', async () => {
      const { a, b, ja, jb } = await pair(-1100, -500);
      await a.client.call('shop.buyWeapon', { weaponId: 'weapon:viper_9mm' }, idemKey());
      // equip (the claim is accepted because the server knows A owns it)
      a.client.sendMove({ x: a.client.pos.x, y: a.client.pos.y, z: a.client.pos.z, weapon: 'weapon:viper_9mm', vx: 0, vy: 0, vz: 0 });
      await sleep(150);
      const origin: [number, number, number] = [a.client.pos.x, a.client.pos.y + 1.6, a.client.pos.z];
      const target: [number, number, number] = [b.client.pos.x, b.client.pos.y + 1.0, b.client.pos.z];
      const d = [target[0] - origin[0], target[1] - origin[1], target[2] - origin[2]];
      const len = Math.hypot(d[0]!, d[1]!, d[2]!);
      const dir: [number, number, number] = [d[0]! / len, d[1]! / len, d[2]! / len];
      // a claimed hit 30 m away from where B actually is: rejected
      a.client.fire({ w: 'weapon:viper_9mm', o: origin, d: dir, tp: jb.you, hp: [target[0] + 30, target[1], target[2]] });
      await sleep(250);
      expect(b.client.eventsOf('damage')).toEqual([]);
      // valid hits: 22 damage each, 5 kill
      for (let i = 0; i < 5; i++) {
        a.client.fire({ w: 'weapon:viper_9mm', o: origin, d: dir, tp: jb.you, hp: target });
        await sleep(250);
      }
      await b.client.waitFor(() => b.client.eventsOf('death').length > 0, 2000, 'death');
      const dmg = b.client.eventsOf('damage') as Array<{ amount: number; health: number; by: number }>;
      expect(dmg.map((x) => x.health)).toEqual([78, 56, 34, 12, 0]);
      expect(dmg[0]!.by).toBe(ja.you);
      expect(a.client.eventsOf('hit').length).toBe(5);
      expect(b.client.eventsOf('death')[0]).toMatchObject({ victim: jb.you, killer: ja.you, weapon: 'weapon:viper_9mm', cause: 'weapon' });
      // everyone saw it; B is dead in snapshots
      expect(a.client.eventsOf('death').length).toBe(1);
      await sleep(100);
      expect(a.client.player(jb.you)!.mode).toBe('dead');
      // dead players cannot move or shoot
      b.client.sendMove({ x: b.client.pos.x + 1, y: b.client.pos.y, z: b.client.pos.z });
      // automatic respawn at the nearest hospital after RESPAWN_DELAY_MS
      await b.client.waitFor(() => b.client.eventsOf('respawn').length > 0, 4000, 'respawn');
      const rc = b.client.corrections.find((c) => c.reason === 'respawn')!;
      expect(rc.snap).toBe(true);
      expect(rc.mode).toBe('onfoot');
      const st = await b.client.call<{ health: number }>('character.state');
      expect(st.health).toBe(100);
      // rounds are counted by the server: 6 fired out of 48
      const inv = await a.client.call<{ inventory: { ammo: Record<string, number> } }>('character.state');
      expect(inv.inventory.ammo['ammo:9mm']).toBe(42);
      a.client.close();
      b.client.close();
    });

    it('refuses shots without the weapon and faster than its fire rate', async () => {
      const { a, b, jb } = await pair(-1300, -500);
      const o: [number, number, number] = [a.client.pos.x, a.client.pos.y + 1.6, a.client.pos.z];
      a.client.fire({ w: 'weapon:viper_9mm', o, d: [1, 0, 0], tp: jb.you, hp: [b.client.pos.x, b.client.pos.y + 1, b.client.pos.z] });
      await sleep(200);
      expect(b.client.eventsOf('damage')).toEqual([]);
      await a.client.call('shop.buyWeapon', { weaponId: 'weapon:viper_9mm' }, idemKey());
      const before = (await s.metrics()).game.shotsRejected;
      // 10 shots at once: the bucket allows 2 back to back, the rest are refused
      for (let i = 0; i < 10; i++) a.client.fire({ w: 'weapon:viper_9mm', o, d: [0, 0, 1] });
      await sleep(200);
      const after = (await s.metrics()).game.shotsRejected;
      expect(after - before).toBeGreaterThanOrEqual(7);
      a.client.close();
      b.client.close();
    });

    it('takes environmental damage within a budget', async () => {
      const a = await s.player({ at: [-1500, 40, -500] });
      await a.client.join({ mode: 'create', type: 'solo' });
      a.client.send(MsgType.EnvDamage, { a: 35, c: 'fall' });
      await a.client.waitFor(() => a.client.eventsOf('damage').length > 0, 2000, 'damage');
      expect(a.client.eventsOf('damage')[0]).toMatchObject({ amount: 35, health: 65, cause: 'fall' });
      a.client.close();
    });
  });
});
