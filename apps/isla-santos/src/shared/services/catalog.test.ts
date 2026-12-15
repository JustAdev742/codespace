import { describe, expect, it } from 'vitest';
import { islaSantosGeo } from '../world/mapData';
import {
  AMMO, BUSINESSES, FIRST_SPAWNS, ITEMS, MISSIONS, PROPERTIES, RESPAWNS, STARTER_VEHICLE, VEHICLES, WEAPONS, catalog, nearestRespawn,
} from './catalog';
import { businessSaleValue, levelForXp, missionPayout, simulateBusiness, xpForLevel } from './rules';

const geo = islaSantosGeo();

describe('catalogue', () => {
  it('places every property, spawn and mission checkpoint on land inside its district', () => {
    const places: Array<[string, string, number, number]> = [
      ...PROPERTIES.map((p) => [p.id, p.districtId, p.position[0], p.position[1]] as [string, string, number, number]),
      ...[...FIRST_SPAWNS, ...RESPAWNS].map((s) => [s.id, s.districtId, s.position[0], s.position[1]] as [string, string, number, number]),
      ...MISSIONS.flatMap((m) => m.checkpoints.map((c) => [`${m.id}/${c.label}`, c.districtId, c.position[0], c.position[1]] as [string, string, number, number])),
    ];
    for (const [id, district, x, z] of places) {
      expect(geo.isLand(x, z), `${id} on land`).toBe(true);
      expect(geo.districtAt(x, z).id, `${id} district`).toBe(district);
    }
  });

  it('has consistent, positive prices and valid references', () => {
    for (const v of VEHICLES) expect(v.price, v.id).toBeGreaterThan(0);
    expect(catalog.vehicle(STARTER_VEHICLE)).toBeDefined();
    for (const w of WEAPONS) {
      expect(w.price).toBeGreaterThan(0);
      if (w.ammo) expect(catalog.ammo(w.ammo), `${w.id} ammo`).toBeDefined();
      expect(w.id.length).toBeLessThanOrEqual(48);
    }
    for (const a of AMMO) expect(a.packSize * 2).toBeLessThanOrEqual(a.max);
    for (const i of ITEMS) expect(i.price).toBeGreaterThan(0);
    for (const p of PROPERTIES) if (p.business) expect(BUSINESSES[p.business], p.id).toBeDefined();
    for (const m of MISSIONS) {
      for (const r of m.requires) expect(catalog.mission(r), `${m.id} requires ${r}`).toBeDefined();
      expect(m.minDurationS).toBeGreaterThan(0);
      expect(m.minDurationS).toBeLessThan(m.parS);
      expect(m.parS).toBeLessThan(m.timeLimitS);
    }
    expect(catalog.vehicle('vehicle:nope')).toBeUndefined();
    expect(catalog.business('casino')).toBeUndefined();
  });

  it('picks the nearest respawn point', () => {
    expect(nearestRespawn(430, -1290).id).toBe('respawn:pillbox_medical');
    expect(nearestRespawn(4700, 3300).id).toBe('respawn:marina_clinic');
  });
});

describe('rules', () => {
  it('maps XP to levels monotonically', () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(xpForLevel(2) - 1)).toBe(1);
    expect(levelForXp(xpForLevel(2))).toBe(2);
    expect(levelForXp(xpForLevel(50) + 10)).toBe(50);
    for (let l = 2; l < 200; l++) expect(xpForLevel(l)).toBeGreaterThan(xpForLevel(l - 1));
  });

  it('simulates business production from timestamps, limited by supplies and space', () => {
    const def = BUSINESSES.cargo_warehouse; // 4 units/h, 1 supply per unit, 48 capacity
    const t0 = 1_000_000;
    const s1 = simulateBusiness(def, { supplies: 10, stock: 0, lastProductionMs: t0, upgrades: [] }, t0 + 90 * 60_000);
    expect(s1.produced).toBe(6); // 1.5 h * 4/h
    expect(s1.supplies).toBe(4);
    expect(s1.lastProductionMs).toBe(t0 + 6 * 15 * 60_000); // keeps partial progress
    // Runs out of supplies: idle time is lost.
    const s2 = simulateBusiness(def, s1, t0 + 10 * 3_600_000);
    expect(s2.produced).toBe(4);
    expect(s2.supplies).toBe(0);
    expect(s2.lastProductionMs).toBe(t0 + 10 * 3_600_000);
    // Equipment upgrade raises the rate.
    const up = simulateBusiness(def, { supplies: 100, stock: 0, lastProductionMs: t0, upgrades: ['equipment'] }, t0 + 3_600_000);
    expect(up.produced).toBe(6);
    // Full stock blocks production.
    const full = simulateBusiness(def, { supplies: 50, stock: 48, lastProductionMs: t0, upgrades: [] }, t0 + 3_600_000);
    expect(full.produced).toBe(0);
    expect(businessSaleValue(def, 10, ['staff'])).toBe(10 * Math.round(2_100 * 1.25));
  });

  it('pays missions from the definition with a bounded speed bonus', () => {
    const m = catalog.mission('mission:paper_trail')!;
    expect(missionPayout(m, m.parS - 10).cash).toBe(Math.round(m.basePayout * 1.25));
    expect(missionPayout(m, m.timeLimitS).cash).toBe(m.basePayout);
    expect(missionPayout(m, m.timeLimitS + 100).cash).toBe(m.basePayout);
  });
});
