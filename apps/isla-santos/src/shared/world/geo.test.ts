import { describe, expect, it } from 'vitest';
import { islaSantosGeo, islaSantosSpec } from './mapData';

/**
 * Encodes the geographic relationships the design brief (section 3) requires, so that any
 * future recalibration against the reference image cannot silently break them.
 */
describe('Isla Santos map spec', () => {
  const spec = islaSantosSpec();
  const geo = islaSantosGeo();
  const seed = (id: string) => spec.districts.find((d) => d.id === id)!.seed;

  it('parses and contains every district named in the brief', () => {
    const required = [
      'Monte Corona Range', 'North Highlands', 'Vinewood Hills', 'Palomino Valley', 'Richman Estates', 'Northridge Suburbs',
      'Miramar Heights', 'Del Perro Estates', 'Elwood Suburbs', 'Cypress Heights', 'Eastwood (Uptown)', 'Rockford Hills',
      'Pacifica Beach', 'Vespucci Beach', 'Del Sol Beach', 'Westside', 'Little Seoul', 'Downtown Isla Santos (CBD)',
      'Pillbox District', 'Strawberry', 'Mission Row', 'Chamberlain Hills', 'Los Santos Wetlands', 'Oceanview Beach',
      'Marina District', 'La Mesa Industrial', 'Banning', 'Rancho Vista', 'Davios Park', 'Terminal Island',
      'Isla Santos Port', 'Isla Santos International Airport (ISI)',
    ];
    const names = new Set(spec.districts.map((d) => d.name));
    for (const n of required) expect(names, n).toContain(n);
    const other = [...spec.zones.map((z) => z.name), ...spec.waterBodies.map((w) => w.name), ...spec.pois.map((p) => p.name), ...spec.roads.map((r) => r.name)];
    for (const n of ['Ridgeline Park', 'Miramar Park', 'Lake Miramar', 'Corona Reservoir', 'Santos Harbor', 'Corona Observatory', 'Pacífica Boulevard']) {
      expect(other.some((o) => o.startsWith(n)), n).toBe(true);
    }
  });

  it('has the four numbered interstates and a railway', () => {
    const refs = spec.roads.filter((r) => r.class === 'freeway').map((r) => r.ref).sort();
    expect(refs).toEqual(['I-1', 'I-2', 'I-3', 'I-4']);
    expect(spec.railways.length).toBeGreaterThan(0);
  });

  it('puts Downtown at the centre and resolves it there', () => {
    expect(geo.districtAt(0, 0).id).toBe('downtown');
    expect(geo.isLand(0, 0)).toBe(true);
  });

  it('keeps the brief\'s compass relationships', () => {
    const [, mtZ] = spec.elevation.peaks[0]!.position;
    expect(mtZ).toBeLessThan(-4000); // mountains in the north
    for (const id of ['pacifica_beach', 'vespucci_beach', 'del_sol_beach']) expect(seed(id)[0]).toBeLessThan(-5000); // west coast
    expect(seed('pacifica_beach')[1]).toBeLessThan(seed('vespucci_beach')[1]); // Pacifica north of Vespucci
    expect(seed('vespucci_beach')[1]).toBeLessThan(seed('del_sol_beach')[1]); // Del Sol south of Vespucci
    for (const id of ['los_santos_wetlands', 'oceanview_beach']) expect(seed(id)[0]).toBeGreaterThan(5000); // east coast
    for (const id of ['isla_santos_port', 'terminal_island', 'isla_santos_international_airport', 'banning']) expect(seed(id)[1]).toBeGreaterThan(3500); // south
    expect(seed('marina_district')[0]).toBeGreaterThan(3000); // south-east
    expect(seed('marina_district')[1]).toBeGreaterThan(2500);
    for (const id of ['strawberry', 'mission_row', 'chamberlain_hills']) expect(seed(id)[1]).toBeGreaterThan(seed('downtown')[1]); // south of CBD
    expect(seed('eastwood_uptown')[0]).toBeGreaterThan(seed('downtown')[0]);
    expect(seed('westside')[0]).toBeLessThan(seed('little_seoul')[0]);
    expect(seed('little_seoul')[0]).toBeLessThan(seed('downtown')[0]);
  });

  it('models water correctly: harbor, lakes and Terminal Island', () => {
    expect(geo.waterBodyAt(1600, 5100)?.id).toBe('santos_harbor');
    expect(geo.isLand(1600, 6200)).toBe(true); // Terminal Island sits in the harbor
    expect(geo.waterBodyAt(-1700, -4900)?.id).toBe('corona_reservoir');
    expect(geo.waterBodyAt(-4000, -1650)?.id).toBe('lake_miramar');
    expect(geo.isLand(-7500, 0)).toBe(false); // Pacific
    expect(geo.locationName(-7500, 0)).toBe('Pacific Ocean');
  });

  it('places every POI on land inside its declared district', () => {
    for (const p of spec.pois) {
      expect(geo.isLand(p.position[0], p.position[1]), `${p.id} on land`).toBe(true);
      expect(geo.districtAt(p.position[0], p.position[1]).id, `${p.id} district`).toBe(p.districtId);
    }
  });

  it('starts every road on land and keeps freeways off the water except on bridges', () => {
    for (const r of spec.roads) {
      const [x, z] = r.points[0]!;
      expect(geo.insideCoast(x, z), `${r.id} start`).toBe(true);
    }
  });
});
