import { describe, expect, it } from 'vitest';
import {
  LATITUDE, SOLAR_NOON, SUN_DECLINATION, SUNRISE, SUNSET, SYNODIC_MONTH,
  azimuth, daylightHours, elevation, moonDirection, moonElongation, moonIllumination, noonElevation, starRotation, sunDirection,
  type Vec3,
} from './ephemeris';

const DEG = 180 / Math.PI;
const sunEl = (h: number): number => elevation(sunDirection(h)) * DEG;
const sunAz = (h: number): number => azimuth(sunDirection(h)) * DEG;

describe('the sun', () => {
  it('stands at 90° − latitude + declination at noon, due south', () => {
    expect(noonElevation()).toBe(90 - LATITUDE + SUN_DECLINATION);
    expect(sunEl(SOLAR_NOON)).toBeCloseTo(noonElevation(), 6);
    expect(sunAz(SOLAR_NOON)).toBeCloseTo(180, 4);
    // Nothing during the day is higher.
    for (let h = 0; h < 24; h += 0.05) expect(sunEl(h)).toBeLessThanOrEqual(noonElevation() + 1e-9);
  });

  it('rises in the east and sets in the west', () => {
    expect(sunEl(SUNRISE)).toBeCloseTo(0, 6);
    expect(sunEl(SUNSET)).toBeCloseTo(0, 6);
    // North of east and north of west: the summer half of the year at 24° N.
    expect(sunAz(SUNRISE)).toBeGreaterThan(45);
    expect(sunAz(SUNRISE)).toBeLessThan(90);
    expect(sunAz(SUNSET)).toBeGreaterThan(270);
    expect(sunAz(SUNSET)).toBeLessThan(315);
    // Morning sun in the eastern half of the sky, afternoon sun in the western half.
    for (let h = SUNRISE + 0.1; h < SOLAR_NOON - 0.1; h += 0.25) expect(sunDirection(h)[0]).toBeGreaterThan(0);
    for (let h = SOLAR_NOON + 0.1; h < SUNSET - 0.1; h += 0.25) expect(sunDirection(h)[0]).toBeLessThan(0);
  });

  it('is up between sunrise and sunset and down otherwise', () => {
    const [rise, set] = daylightHours();
    expect(rise).toBe(SUNRISE);
    expect(set).toBe(SUNSET);
    expect(set - rise).toBeCloseTo(13, 9);
    for (let h = 0; h < 24; h += 0.05) {
      if (h > rise + 0.02 && h < set - 0.02) expect(sunEl(h)).toBeGreaterThan(0);
      else if (h < rise - 0.02 || h > set + 0.02) expect(sunEl(h)).toBeLessThan(0);
    }
  });

  it('climbs all morning, sinks all afternoon and moves without jumps', () => {
    let prev = sunDirection(0, [0, 0, 0]).slice() as Vec3;
    for (let h = 0.02; h <= 24.0001; h += 0.02) {
      const d = sunDirection(h % 24);
      const step = Math.acos(Math.min(1, d[0] * prev[0] + d[1] * prev[1] + d[2] * prev[2])) * DEG;
      // 0.02 h of clock is at most about half a degree of sky.
      expect(step).toBeLessThan(0.6);
      expect(Math.hypot(d[0], d[1], d[2])).toBeCloseTo(1, 9);
      prev = d.slice() as Vec3;
    }
    for (let h = SUNRISE; h < SOLAR_NOON - 0.05; h += 0.05) expect(sunEl(h + 0.05)).toBeGreaterThan(sunEl(h));
    for (let h = SOLAR_NOON; h < SUNSET - 0.05; h += 0.05) expect(sunEl(h + 0.05)).toBeLessThan(sunEl(h));
  });
});

describe('the moon', () => {
  it('goes through its phases once a synodic month', () => {
    let min = 1, max = 0;
    for (let d = 0; d < SYNODIC_MONTH; d += 0.1) {
      const k = moonIllumination(d);
      expect(k).toBeGreaterThanOrEqual(0);
      expect(k).toBeLessThanOrEqual(1);
      min = Math.min(min, k);
      max = Math.max(max, k);
      expect(moonIllumination(d + SYNODIC_MONTH)).toBeCloseTo(k, 9);
    }
    expect(min).toBeLessThan(0.001);
    expect(max).toBeGreaterThan(0.999);
    // The elongation grows steadily: the phase never runs backwards.
    expect(moonElongation(1) - moonElongation(0)).toBeCloseTo((2 * Math.PI) / SYNODIC_MONTH, 9);
  });

  it('rises about 50 minutes later every day', () => {
    // Rise times over two weeks of continuous time (hours since the start of day 1).
    const rises: number[] = [];
    const el = (t: number): number => elevation(moonDirection(t % 24, t / 24));
    let prev = el(0);
    for (let t = 0.02; t < 24 * 15; t += 0.02) {
      const e = el(t);
      if (prev < 0 && e >= 0) rises.push(t);
      prev = e;
    }
    expect(rises.length).toBeGreaterThanOrEqual(13);
    let sum = 0;
    for (let i = 1; i < rises.length; i++) {
      const gap = rises[i]! - rises[i - 1]!;
      expect(gap).toBeGreaterThan(24.2);
      expect(gap).toBeLessThan(25.6);
      sum += gap;
    }
    const mean = sum / (rises.length - 1);
    expect(mean).toBeGreaterThan(24.6);
    expect(mean).toBeLessThan(25.1);
  });

  it('is opposite the sun when full and beside it when new', () => {
    const sun: Vec3 = [0, 0, 0], moon: Vec3 = [0, 0, 0];
    // Find the days of the fullest and the thinnest moon in the first month.
    let full = 0, thin = 0;
    for (let d = 0; d < SYNODIC_MONTH; d += 0.01) {
      if (moonIllumination(d) > moonIllumination(full)) full = d;
      if (moonIllumination(d) < moonIllumination(thin)) thin = d;
    }
    const angle = (d: number): number => {
      const h = (d * 24) % 24;
      sunDirection(h, sun);
      moonDirection(h, d, moon);
      return Math.acos(sun[0] * moon[0] + sun[1] * moon[1] + sun[2] * moon[2]) * DEG;
    };
    expect(angle(full)).toBeGreaterThan(165);
    expect(angle(thin)).toBeLessThan(15);
  });
});

describe('the stars', () => {
  it('turn as a rigid sky: the rotation is orthonormal and changes with the hour', () => {
    const a = starRotation(21, new Float32Array(9)), b = starRotation(3, new Float32Array(9));
    for (const m of [a, b]) {
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          const dot = m[i * 3]! * m[j * 3]! + m[i * 3 + 1]! * m[j * 3 + 1]! + m[i * 3 + 2]! * m[j * 3 + 2]!;
          expect(dot).toBeCloseTo(i === j ? 1 : 0, 5);
        }
      }
    }
    let diff = 0;
    for (let i = 0; i < 9; i++) diff += Math.abs(a[i]! - b[i]!);
    expect(diff).toBeGreaterThan(0.5);
    // The pole star's place does not move: the third row of the matrix is the celestial pole,
    // LATITUDE degrees above the northern horizon.
    const pole: Vec3 = [a[2]!, a[5]!, a[8]!];
    expect(elevation(pole) * DEG).toBeCloseTo(LATITUDE, 3);
    expect(pole[2]).toBeLessThan(0);
    expect(b[2]).toBeCloseTo(a[2]!, 5);
    expect(b[5]).toBeCloseTo(a[5]!, 5);
    expect(b[8]).toBeCloseTo(a[8]!, 5);
  });
});
