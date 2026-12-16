import { describe, expect, it } from 'vitest';
import { SOLAR_NOON } from './ephemeris';
import { EXPOSURE_MAX, LUT_FLOATS, SkyFrame, SkyModel, darkAmount, exposureFor, luminance, nightAmount } from './skyModel';

const RAD = Math.PI / 180;
type RGB = [number, number, number];

/** Radiance of the sky towards compass bearing `az` at elevation `el` (degrees). */
function look(model: SkyModel, az: number, el: number): RGB {
  const c = Math.cos(el * RAD);
  return model.radiance(Math.sin(az * RAD) * c, Math.sin(el * RAD), -Math.cos(az * RAD) * c, [0, 0, 0]);
}

function at(hours: number, day = 1): SkyModel {
  const model = new SkyModel();
  model.update(hours, day, 0);
  return model;
}

const lum = (c: readonly number[]): number => luminance(c[0]!, c[1]!, c[2]!);

describe('sky model', () => {
  it('has a zenith that is bluer and deeper than the horizon at noon', () => {
    const noon = at(12);
    const zenith = look(noon, 0, 90), horizon = look(noon, 0, 2);
    expect(zenith[2] / zenith[0]).toBeGreaterThan(horizon[2] / horizon[0]);
    expect(zenith[2]).toBeGreaterThan(zenith[1]);
    expect(zenith[1]).toBeGreaterThan(zenith[0]);
    // The hazy horizon is the brightest part of the sky away from the sun.
    expect(lum(horizon)).toBeGreaterThan(lum(zenith) * 1.5);
    // The model's own summary agrees with the table.
    expect(noon.zenith[2]).toBeGreaterThan(noon.zenith[0]);
  });

  it('has a redder horizon at sunset than at noon', () => {
    const noon = at(12), dusk = at(19);
    const hNoon = look(noon, noon.frame.sunAzimuth / RAD, 2), hDusk = look(dusk, dusk.frame.sunAzimuth / RAD, 2);
    expect(hDusk[0] / hDusk[2]).toBeGreaterThan(4 * (hNoon[0] / hNoon[2]));
    expect(hDusk[0]).toBeGreaterThan(hDusk[1]);
    expect(hDusk[1]).toBeGreaterThan(hDusk[2]);
    // Opposite the sun the sky stays cool: the warm band is around the sun.
    const anti = look(dusk, dusk.frame.sunAzimuth / RAD + 180, 2);
    expect(anti[0] / anti[2]).toBeLessThan(hDusk[0] / hDusk[2]);
    // And the sun's own light has turned from white to orange.
    const sNoon = noon.frame.sunLight, sDusk = dusk.frame.sunLight;
    expect(sDusk[0] / sDusk[2]).toBeGreaterThan(2 * (sNoon[0] / sNoon[2]));
  });

  it('gets brighter as the sun climbs', () => {
    const hours = [6.4, 7, 8, 9.5, 11, SOLAR_NOON];
    let prevSun = -1, prevSky = -1, prevGround = -1;
    for (const h of hours) {
      const m = at(h);
      const f = m.frame;
      const sun = lum(f.sunLight), sky = lum(m.skyMean);
      const ground = sun * Math.max(0, f.sunDir[1]) + lum(m.skyIrradiance);
      expect(sun).toBeGreaterThan(prevSun);
      expect(sky).toBeGreaterThan(prevSky);
      expect(ground).toBeGreaterThan(prevGround);
      prevSun = sun;
      prevSky = sky;
      prevGround = ground;
    }
    // A wall facing the noon sun receives about π: white comes out near 1 after the 1/π of a
    // diffuse surface.
    expect(prevSun).toBeGreaterThan(2.6);
    expect(prevSun).toBeLessThan(3.6);
  });

  it('is far darker at night than by day, and the eye adapts the other way', () => {
    const noon = at(12);
    // Day 15 at 1 am: no moon in the sky. Day 1: a nearly full moon high up.
    const moonless = at(1, 15), moonlit = at(1, 1);
    expect(moonless.frame.night).toBe(1);
    expect(noon.frame.night).toBe(0);
    for (const night of [moonless, moonlit]) {
      expect(lum(night.skyMean)).toBeLessThan(lum(noon.skyMean) / 10);
      expect(lum(look(night, 0, 90))).toBeLessThan(lum(look(noon, 0, 90)) / 8);
      expect(lum(night.frame.keyLight)).toBeLessThan(lum(noon.frame.keyLight) / 10);
      expect(night.exposureTarget).toBeGreaterThan(noon.exposureTarget * 2);
      expect(night.exposureTarget).toBeLessThanOrEqual(EXPOSURE_MAX + 1e-9);
    }
    // The moon lights the scene: a moonlit night has a key light, a moonless one has none.
    expect(moonlit.frame.keyIsMoon).toBe(true);
    expect(lum(moonlit.frame.keyLight)).toBeGreaterThan(0.05);
    expect(lum(moonless.frame.keyLight)).toBeLessThan(1e-4);
    expect(lum(moonlit.skyMean)).toBeGreaterThan(lum(moonless.skyMean));
    // The night sky is deep blue, not grey and not black.
    const z = look(moonless, 0, 90);
    expect(z[2]).toBeGreaterThan(z[0] * 2);
    expect(lum(z)).toBeGreaterThan(0.001);
  });

  it('never produces NaN or negative light, for any direction, hour and moon', () => {
    const model = new SkyModel();
    const out: RGB = [0, 0, 0];
    for (const day of [1, 8, 15, 23]) {
      for (let h = 0; h < 24; h += day === 1 ? 0.25 : 1.5) {
        model.update(h, day, 0);
        for (let i = 0; i < LUT_FLOATS; i++) {
          const v = model.lut[i]!;
          if (!(v >= 0) || !Number.isFinite(v)) throw new Error(`table value ${v} at ${i}, hour ${h}, day ${day}`);
        }
        for (let el = -90; el <= 90; el += 15) {
          for (let az = 0; az < 360; az += 30) {
            const c = Math.cos(el * RAD);
            model.radiance(Math.sin(az * RAD) * c, Math.sin(el * RAD), -Math.cos(az * RAD) * c, out);
            for (const v of out) if (!(v >= 0) || !Number.isFinite(v)) throw new Error(`radiance ${out.join(',')} at az ${az} el ${el}, hour ${h}, day ${day}`);
          }
        }
        const f = model.frame;
        const numbers = [
          ...f.sunLight, ...f.moonLight, ...f.keyLight, ...model.skyIrradiance, ...model.skyMean, ...model.zenith, ...model.horizon,
          ...model.fillUp, ...model.fillDown, ...model.fogBeta, ...model.ringS, ...model.ringM, ...model.ringB, ...model.ringBHaze,
          model.exposureTarget, f.night, f.dark, f.stars, f.moonPhase,
        ];
        for (const v of numbers) if (!(v >= 0) || !Number.isFinite(v)) throw new Error(`value ${v} at hour ${h}, day ${day}`);
        expect(model.exposureTarget).toBeGreaterThan(0.5);
        expect(Math.hypot(f.keyDir[0], f.keyDir[1], f.keyDir[2])).toBeCloseTo(1, 6);
      }
    }
  });

  it('raises night() monotonically through dusk and lowers it through dawn', () => {
    const model = new SkyModel();
    const f = new SkyFrame();
    let prev = 0;
    for (let h = 17; h <= 21.5; h += 0.01) {
      model.computeFrame(h, 1, f);
      expect(f.night).toBeGreaterThanOrEqual(prev);
      expect(f.dark).toBeGreaterThanOrEqual(f.night - 1e-12);
      prev = f.night;
    }
    expect(model.computeFrame(17, 1, f).night).toBe(0);
    expect(model.computeFrame(21.5, 1, f).night).toBe(1);
    prev = 1;
    for (let h = 4; h <= 8; h += 0.01) {
      model.computeFrame(h, 1, f);
      expect(f.night).toBeLessThanOrEqual(prev);
      prev = f.night;
    }
    expect(prev).toBe(0);
    // The functions behind it: 0 with the sun above 2°, 1 below −8°.
    expect(nightAmount(2)).toBe(0);
    expect(nightAmount(-8)).toBe(1);
    expect(nightAmount(-3)).toBeGreaterThan(0);
    expect(nightAmount(-3)).toBeLessThan(1);
    expect(darkAmount(6)).toBe(0);
    expect(darkAmount(-6)).toBe(1);
  });

  it('lights the streets with the city\'s own light from dusk, warm, and never by day', () => {
    // None while the sun is up; rising without a dip through dusk; full and warm at night.
    let prev = -1;
    for (let h = 12; h <= 21; h += 0.05) {
      const m = at(h);
      const street = lum(m.streetLight);
      if (m.frame.sunElevation > 6 * RAD) expect(street).toBe(0);
      expect(street).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = street;
    }
    const night = at(22);
    expect(lum(night.streetLight)).toBeGreaterThan(0.15);
    expect(night.streetLight[0]).toBeGreaterThan(night.streetLight[2] * 1.5);
    // Brighter on the street than what lights the rest of the town at night, so streets read
    // and towers stay dark around their windows.
    expect(lum(night.streetLight)).toBeGreaterThan(2 * lum(night.fillUp));
    // Dawn hands back to daylight.
    expect(lum(at(7.5).streetLight)).toBe(0);
  });

  it('hands the shadow-casting light from the sun to the moon while it is dark', () => {
    const model = new SkyModel();
    const f = new SkyFrame();
    let handovers = 0;
    for (let day = 1; day <= 30; day++) {
      let wasMoon = model.computeFrame(0, day, f).keyIsMoon;
      for (let h = 0.004; h < 24; h += 0.004) {
        model.computeFrame(h, day, f);
        if (f.keyIsMoon !== wasMoon) {
          handovers++;
          // Shadows would pop if the light were visible when its direction jumps.
          expect(lum(f.keyLight)).toBeLessThan(0.002);
          wasMoon = f.keyIsMoon;
        }
        // The key light never shines from below the horizon.
        if (lum(f.keyLight) > 1e-6) expect(f.keyDir[1]).toBeGreaterThan(-0.02);
      }
    }
    expect(handovers).toBeGreaterThanOrEqual(58);
  });

  it('blends its keyframes without jumps while the clock runs', () => {
    // An hour of game time through sunset at the normal clock speed, in steps of a frame at
    // 20x: the table is rebuilt piece by piece and must change smoothly.
    const model = new SkyModel();
    const hps = (24 / 2880) * 20;
    let hours = 18.6;
    model.update(hours, 1, hps);
    let prev = lum(look(model, 285, 3));
    let prevExposure = model.exposureTarget;
    for (let i = 0; i < 400; i++) {
      hours += hps / 30;
      model.update(hours, 1, hps);
      const now = lum(look(model, 285, 3));
      expect(Math.abs(now - prev) / Math.max(prev, 1e-6)).toBeLessThan(0.08);
      expect(Math.abs(model.exposureTarget - prevExposure)).toBeLessThan(0.08);
      prev = now;
      prevExposure = model.exposureTarget;
    }
    expect(hours).toBeGreaterThan(19.5);
  });

  it('maps the scene key to an exposure that lifts the night and caps', () => {
    expect(exposureFor(3.8)).toBeCloseTo(1.25, 1);
    expect(exposureFor(0.5)).toBeGreaterThan(exposureFor(3.8));
    expect(exposureFor(1e-4)).toBeLessThanOrEqual(EXPOSURE_MAX + 1e-9);
    let prev = Infinity;
    for (let key = 0.01; key < 8; key *= 1.2) {
      const e = exposureFor(key);
      expect(e).toBeLessThanOrEqual(prev + 1e-12);
      prev = e;
    }
  });
});
