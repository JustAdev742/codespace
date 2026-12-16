import { describe, expect, it } from 'vitest';
import { weaponDef } from '../../../shared/content/weapons';
import { FISTS, Loadout, type LoadoutEvent, type TriggerInput } from './loadout';

const HOLD: TriggerInput = { fire: true, firePressed: false, reload: false, ready: true };
const IDLE: TriggerInput = { fire: false, firePressed: false, reload: false, ready: true };

function run(l: Loadout, seconds: number, hz: number, input: (t: number, i: number) => TriggerInput): LoadoutEvent[] {
  const events: LoadoutEvent[] = [];
  const dt = 1 / hz;
  const n = Math.round(seconds * hz);
  for (let i = 0; i < n; i++) l.step(dt, input(i * dt, i), events);
  return events;
}

const shots = (e: LoadoutEvent[]) => e.filter((x) => x.kind === 'shot').length;

function armed(id: string, reserve = 1000): Loadout {
  const l = new Loadout();
  l.give(id, reserve);
  l.equipNow(id);
  return l;
}

describe('Loadout', () => {
  it('a held automatic trigger fires at the catalogue rate at any step length', () => {
    for (const hz of [30, 60, 144]) {
      const l = armed('weapon:hornet_smg');
      l.mag.set('weapon:hornet_smg', 1000);
      // 75 ms interval: 40 shots in 3 s (the first one at t = 0).
      const e = run(l, 3, hz, (t, i) => (i === 0 ? { ...HOLD, firePressed: true } : HOLD));
      expect(shots(e)).toBeGreaterThanOrEqual(40);
      expect(shots(e)).toBeLessThanOrEqual(41);
    }
  });

  it('a held semi-automatic trigger fires once; clicks faster than the rate are buffered, not lost', () => {
    const l = armed('weapon:viper_9mm');
    expect(shots(run(l, 1, 60, (t, i) => (i === 0 ? { ...HOLD, firePressed: true } : HOLD)))).toBe(1);
    const m = armed('weapon:viper_9mm');
    // A click every 100 ms (interval 160 ms): 10 clicks in 1 s, one shot per interval.
    const e = run(m, 1, 60, (t, i) => ({ ...IDLE, fire: i % 6 === 0, firePressed: i % 6 === 0 }));
    expect(shots(e)).toBeGreaterThanOrEqual(6);
    expect(shots(e)).toBeLessThanOrEqual(7);
  });

  it('one click fires a pistol that has to come up from the carry first, at any frame rate', () => {
    // The system reports `ready` only once the gun is up, a frame after its raise passes 0.72;
    // the raise runs at 9 per second from the click.
    for (const hz of [4, 5, 6, 7, 10, 12, 13, 13.5, 14, 15, 20, 30, 60, 144, 240]) {
      const l = armed('weapon:viper_9mm');
      const dt = 1 / hz;
      const events: LoadoutEvent[] = [];
      let raise = 0, shown = 0;
      for (let i = 0; i * dt < 1; i++) {
        const firePressed = i === 0;
        if (firePressed || raise > 0) raise = Math.min(1, raise + dt * 9);
        l.step(dt, { fire: i < 2, firePressed, reload: false, ready: shown > 0.72 }, events);
        shown = raise;
      }
      expect(shots(events), `${hz} frames a second`).toBe(1);
    }
  });

  it('a click is dropped when the gun does not come up, and a click during a switch still waits only for the buffer', () => {
    const l = armed('weapon:viper_9mm');
    const NOT_READY: TriggerInput = { fire: false, firePressed: false, reload: false, ready: false };
    // The gun never becomes ready for a second: the click is forgotten, not fired late.
    let events = run(l, 1, 60, (t, i) => ({ ...NOT_READY, firePressed: i === 0 }));
    events.push(...run(l, 0.5, 60, () => IDLE));
    expect(shots(events)).toBe(0);
    // Ready again within the wait: it fires.
    events = run(l, 0.3, 60, (t, i) => ({ ...NOT_READY, firePressed: i === 0 }));
    events.push(...run(l, 0.2, 60, () => IDLE));
    expect(shots(events)).toBe(1);
    // A click early in a weapon switch does not fire the new weapon when it arrives.
    const m = armed('weapon:viper_9mm');
    m.give('weapon:hornet_smg', 100);
    m.select('weapon:hornet_smg');
    events = run(m, 2, 60, (t, i) => ({ ...IDLE, firePressed: i === 0 }));
    expect(m.current.id).toBe('weapon:hornet_smg');
    expect(shots(events)).toBe(0);
    // Fists: a click during a punch (not ready) is not queued for longer than the buffer.
    const f = new Loadout();
    events = run(f, 0.5, 60, (t, i) => ({ ...NOT_READY, firePressed: i === 0 }));
    events.push(...run(f, 0.2, 60, () => IDLE));
    expect(events.filter((e) => e.kind === 'melee').length).toBe(0);
  });

  it('an empty magazine clicks once, then reloads from the reserve', () => {
    const l = armed('weapon:viper_9mm', 20);
    const def = weaponDef('weapon:viper_9mm')!;
    let events: LoadoutEvent[] = [];
    // Empty the magazine with clicks.
    for (let k = 0; k < def.magazine; k++) events.push(...run(l, 0.2, 60, (t, i) => ({ ...IDLE, fire: i === 0, firePressed: i === 0 })));
    expect(shots(events)).toBe(def.magazine);
    expect(l.rounds).toBe(0);
    events = run(l, 0.05, 60, (t, i) => ({ ...IDLE, fire: true, firePressed: i === 0 }));
    expect(events.map((e) => e.kind)).toEqual(['dry', 'reloadStart']);
    expect(l.state).toBe('reloading');
    events = run(l, def.reload + 0.05, 60, () => IDLE);
    expect(events.map((e) => e.kind)).toEqual(['reloadEnd']);
    expect(l.rounds).toBe(def.magazine);
    expect(l.reserveRounds).toBe(20 - def.magazine);
  });

  it('a partial reload moves only the rounds the magazine needs', () => {
    const l = armed('weapon:tern_ar', 100);
    l.mag.set('weapon:tern_ar', 12);
    run(l, 0.02, 60, () => ({ ...IDLE, reload: true }));
    run(l, 2.5, 60, () => IDLE);
    expect(l.rounds).toBe(30);
    expect(l.reserveRounds).toBe(100 - 18);
    // A full magazine does not reload.
    expect(l.startReload()).toBe(false);
  });

  it('the shotgun loads shell by shell and the trigger interrupts once a shell is in', () => {
    const l = armed('weapon:breaker_12', 24);
    const def = weaponDef('weapon:breaker_12')!;
    l.mag.set(def.id, 2);
    let events = run(l, 0.02, 60, () => ({ ...IDLE, reload: true }));
    expect(events.map((e) => e.kind)).toEqual(['reloadStart']);
    // Lead + two shells.
    events = run(l, 0.25 + def.reload * 2 + 0.05, 60, () => IDLE);
    expect(events.filter((e) => e.kind === 'reloadRound').length).toBe(2);
    expect(l.rounds).toBe(4);
    // The press stops loading and fires at once.
    events = run(l, 0.05, 60, (t, i) => ({ ...IDLE, fire: i === 0, firePressed: i === 0 }));
    expect(events.map((e) => e.kind)).toEqual(['reloadEnd', 'shot']);
    expect(l.state).toBe('idle');
    expect(l.rounds).toBe(3);
  });

  it('switching holsters, then draws, and the trigger waits', () => {
    const l = new Loadout();
    l.give('weapon:viper_9mm', 32);
    l.give('weapon:tern_ar', 60);
    l.equipNow('weapon:viper_9mm');
    const events: LoadoutEvent[] = [];
    l.select('weapon:tern_ar', events);
    expect(l.state).toBe('holstering');
    const rifle = weaponDef('weapon:tern_ar')!;
    const pistol = weaponDef('weapon:viper_9mm')!;
    const total = pistol.draw * 0.6 + rifle.draw;
    events.push(...run(l, total - 0.05, 60, () => ({ ...HOLD, firePressed: true })));
    expect(shots(events)).toBe(0);
    expect(l.current).toBe(rifle);
    events.push(...run(l, 0.1, 60, () => HOLD));
    expect(events.map((e) => e.kind).slice(0, 3)).toEqual(['holster', 'draw', 'shot']);
    expect(l.ready).toBe(true);
  });

  it('cycles through fists and the carried weapons in catalogue order', () => {
    const l = new Loadout();
    l.give('weapon:tern_ar');
    l.give('weapon:viper_9mm');
    expect(l.owned.map((d) => d.id)).toEqual(['weapon:viper_9mm', 'weapon:tern_ar']);
    l.cycle(1);
    expect(l.target.id).toBe('weapon:viper_9mm');
    l.cycle(1);
    expect(l.target.id).toBe('weapon:tern_ar');
    l.cycle(1);
    expect(l.target).toBe(FISTS);
    l.cycle(-1);
    expect(l.target.id).toBe('weapon:tern_ar');
  });

  it('fists punch at their own rate without ammunition', () => {
    const l = new Loadout();
    const e = run(l, 1, 60, (t, i) => ({ ...IDLE, fire: true, firePressed: i % 3 === 0 }));
    expect(e.filter((x) => x.kind === 'melee').length).toBe(3);
  });

  it('NPC loadouts never run dry', () => {
    const l = new Loadout({ infiniteReserve: true });
    l.give('weapon:viper_9mm');
    l.equipNow('weapon:viper_9mm');
    let total = 0;
    for (let k = 0; k < 6; k++) {
      total += shots(run(l, 0.2 * 16, 60, (t, i) => ({ ...IDLE, fire: true, firePressed: i % 12 === 0 })));
      total += shots(run(l, 2, 60, () => IDLE));
    }
    expect(total).toBeGreaterThan(16 * 3);
  });

  it('round-trips through save data', () => {
    const l = armed('weapon:tern_ar', 90);
    l.give('weapon:viper_9mm', 10);
    l.mag.set('weapon:tern_ar', 7);
    const copy = Loadout.fromJSON(JSON.parse(JSON.stringify(l.toJSON())));
    expect(copy.owned.map((d) => d.id)).toEqual(['weapon:viper_9mm', 'weapon:tern_ar']);
    expect(copy.current.id).toBe('weapon:tern_ar');
    expect(copy.rounds).toBe(7);
    expect(copy.reserve.get('ammo:556')).toBe(90);
    expect(copy.reserve.get('ammo:9mm')).toBe(10);
  });
});
