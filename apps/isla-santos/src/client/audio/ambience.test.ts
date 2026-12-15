import { describe, expect, it } from 'vitest';
import { daylight, eventRates, layerTargets, rushHour, type AmbienceInputs } from './ambience';
import { airCutoff } from './audioSystem';
import { firingHz } from './voices';

const base: AmbienceInputs = { x: 0, y: 2, z: 0, ground: 0, archetype: 'cbd', density: 0.95, coast: 3000, waterNear: false, hour: 13, weather: 'clear', space: 'outdoor' };

describe('ambience mixing', () => {
  it('follows the sun and the commute', () => {
    expect(daylight(13)).toBe(1);
    expect(daylight(2)).toBe(0);
    expect(daylight(6)).toBeGreaterThan(0);
    expect(daylight(6)).toBeLessThan(1);
    expect(rushHour(8.3)).toBeCloseTo(1, 5);
    expect(rushHour(3)).toBeLessThan(0.01);
  });

  it('makes downtown busy by day and quiet at night', () => {
    const day = layerTargets(base);
    const night = layerTargets({ ...base, hour: 3 });
    expect(day.traffic).toBeGreaterThan(0.5);
    expect(day.crowd).toBeGreaterThan(0.5);
    expect(night.traffic).toBeLessThan(day.traffic * 0.5);
    expect(day.surf).toBe(0);
    expect(eventRates(base).carHorn).toBeGreaterThan(eventRates({ ...base, archetype: 'suburban', density: 0.3 }).carHorn);
  });

  it('puts surf on the beach, insects in the suburbs at night, wind on the mountain', () => {
    expect(layerTargets({ ...base, archetype: 'beachfront', coast: 40 }).surf).toBeGreaterThan(0.8);
    expect(layerTargets({ ...base, archetype: 'suburban', hour: 23 }).insects).toBeGreaterThan(0.5);
    expect(layerTargets({ ...base, archetype: 'suburban', hour: 12 }).insects).toBe(0);
    const peak = layerTargets({ ...base, archetype: 'mountain', y: 1360, ground: 600, density: 0 });
    expect(peak.wind).toBeGreaterThan(0.7);
    expect(peak.traffic).toBeLessThan(0.02);
  });

  it('reacts to weather and acoustic space', () => {
    expect(layerTargets({ ...base, weather: 'storm' }).rain).toBe(1);
    expect(layerTargets({ ...base, weather: 'clear' }).rain).toBe(0);
    const inside = layerTargets({ ...base, space: 'interior' });
    expect(inside.room).toBeGreaterThan(0);
    expect(inside.traffic).toBeLessThan(layerTargets(base).traffic * 0.25);
    const under = layerTargets({ ...base, space: 'underwater' });
    expect(under.water).toBeGreaterThan(0.8);
    expect(under.traffic).toBe(0);
  });

  it('fires harbour, airport and wetland events only where they belong', () => {
    expect(eventRates({ ...base, archetype: 'port', coast: 50 }).shipHorn).toBeGreaterThan(0);
    expect(eventRates(base).shipHorn).toBe(0);
    expect(eventRates({ ...base, archetype: 'airport' }).jetPass).toBeGreaterThan(0);
    expect(eventRates({ ...base, archetype: 'wetlands', hour: 23 }).frogCroak).toBeGreaterThan(eventRates({ ...base, archetype: 'wetlands', hour: 12 }).frogCroak);
  });
});

describe('audio helpers', () => {
  it('filters distant sounds and computes engine firing frequency', () => {
    expect(airCutoff(0)).toBe(20000);
    expect(airCutoff(1000)).toBeLessThan(2000);
    expect(firingHz(6000, 4)).toBe(200);
    expect(firingHz(600, 8)).toBe(40);
  });
});
