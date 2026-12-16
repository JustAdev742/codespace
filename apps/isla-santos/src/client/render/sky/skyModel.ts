/**
 * The sky model: one description of the sky for a clock time, from which the dome's pixels, the
 * sun's, moon's and sky's light, the fog colour and the exposure are all derived, so they always
 * agree. Pure arithmetic on typed arrays (no Three.js): render/atmosphere/ draws with it.
 *
 * UNITS. Scene-referred linear light in which a white wall facing the noon sun has radiance of
 * about 1 (the sun's irradiance on the ground at noon is about π). Emissive surfaces of about
 * 0.2 read as a lit lamp at night.
 *
 * THE LOOKUP. The physical atmosphere (atmosphere.ts) is too slow to evaluate per pixel, so the
 * sky is baked into a small table over (compass azimuth, elevation): LUT_W × LUT_H texels, the
 * rows crowding towards the horizon (elevation = 90° · v²) where the sky changes fastest. Three
 * blocks of that size are stacked:
 *   0  everything that varies slowly across the sky: Rayleigh and multiple scattering of the
 *      sun's and the moon's light, and the night sky's own glow
 *   1  the sun's light scattered once by haze, WITHOUT its phase function
 *   2  the same for the moon
 * so the sharp forward lobe of the haze (the glow around the sun) is applied per pixel:
 *   radiance(v) = B0(v) + B1(v) · phase(v · sun) + B2(v) · phase(v · moon)
 *
 * KEYFRAMES. A table is baked for a moment in time (a keyframe). Three exist: the two the
 * current table is blended from and the next one, baked a few rows per frame while the clock
 * runs towards it. Clock jumps rebuild two keyframes at once. A stopped clock costs nothing.
 *
 * TWILIGHT. The real sky is ten thousand times darker at dusk than at noon and a million times
 * darker under the moon; the eye adapts, a renderer with a few stops of exposure cannot. Part of
 * that adaptation is therefore folded into the light itself: naturalGain() scales sunlight and
 * the sunlit sky up as the sun sinks, the moon is far brighter than the real one, and exposure
 * (exposureFor) only has to cover a factor of about five between noon and night. Everything that
 * emits its own light (windows, lamps, signs) can then use one brightness all day.
 */

import { Atmosphere, BETA_R, CLEAR_AIR, EYE_ALT, miePhase, type Air, type RGB } from './atmosphere';
import { azimuth, elevation, moonDirection, moonElongation, moonIllumination, starRotation, sunDirection, type Vec3 } from './ephemeris';

export const LUT_W = 64;
export const LUT_H = 32;
export const LUT_BLOCKS = 3;
/** Floats in one table: three blocks of RGB. */
export const LUT_FLOATS = LUT_W * LUT_H * LUT_BLOCKS * 3;
/** Entries of the horizon ring the fog takes its colour from. */
export const RING = 16;

const TEX = LUT_W * LUT_H;
/** Columns of the half table baked relative to the light source (0° to 180° away from it). */
const HALF_W = 33;
const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

/** Everything about the look that is a choice rather than physics. */
export interface SkyTuning {
  air: Air;
  /** Asymmetry of the haze's phase function. */
  mieG: number;
  /** Sun irradiance above the atmosphere. Bluish, so that the noon sun reaches the ground warm white. */
  sunToa: RGB;
  /** Full-moon irradiance above the atmosphere: far above the real one (see TWILIGHT). */
  moonToa: RGB;
  /** Radiance of the moonless night sky at the zenith (airglow and scattered starlight). */
  nightSky: RGB;
  /**
   * The city's own light: ambient irradiance on every surface once daylight has gone (it comes
   * up as the sun sinks from 6° above to 6° below the horizon): the light-polluted sky and the
   * glow of the town at large. Diffuse light only: nothing mirrors it.
   */
  cityFill: RGB;
  /**
   * The city's light at street level once daylight has gone (same timing as cityFill):
   * irradiance on the street from all the lamps, shopfronts and signs added up. The renderer
   * fades it up the walls and out of the built-up area (render/atmosphere/fog.ts). It is what
   * keeps streets readable and warm at night until street lamps are lights of their own.
   */
  streetLight: RGB;
  /**
   * Bounce light: share of the light the sun, the moon and the sky put on the surroundings that
   * comes back as ambient light on upward-facing surfaces (a renderer without global
   * illumination has none, and its shadows go black), and its tint (the mean colour of what
   * reflects it).
   */
  bounce: number;
  bounceTint: RGB;
  /**
   * How much of the moon's light the air scatters, relative to the physical amount. The moon is
   * far brighter here than the real one so that it can light the streets; a sky lit in
   * proportion would be a dusk-blue one with no stars.
   */
  moonSky: number;
  /** The moon's haze glow relative to the physical one (the full glow reads as a grey blob). */
  moonHaze: number;
  /** Steps of the ray march through the atmosphere per table texel. */
  steps: number;
  /** How much thicker than the real air the fog's air is: aerial perspective on an island 16 km wide. */
  aerial: number;
  /** Ground mist: extinction per metre at sea level at its morning peak, and all day. */
  mistPeak: number;
  mistBase: number;
}

export const DEFAULT_TUNING: SkyTuning = {
  air: CLEAR_AIR,
  mieG: 0.8,
  sunToa: [3.42, 3.6, 3.88],
  moonToa: [0.135, 0.167, 0.225],
  nightSky: [0.003, 0.0048, 0.011],
  cityFill: [0.035, 0.043, 0.065],
  streetLight: [0.3, 0.22, 0.135],
  bounce: 0.12,
  bounceTint: [1, 0.95, 0.88],
  moonSky: 0.15,
  moonHaze: 0.4,
  steps: 20,
  aerial: 2,
  mistPeak: 4.5e-4,
  mistBase: 1.5e-5,
};

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Gain table over sun elevation (degrees): natural logarithm of the gain. */
const GAIN_EL = [-18, -14, -12, -10, -8, -6, -4, -2, 0, 2, 4, 8, 16];
const GAIN_LN = [1200, 1200, 440, 200, 93, 35, 13, 6.7, 2.7, 2.0, 1.6, 1.25, 1].map((g) => Math.log(g));

/**
 * How much natural light is scaled up for a sun at `elDeg` degrees of elevation: 1 by day,
 * rising through the golden hour and steeply through twilight (see TWILIGHT above).
 */
export function naturalGain(elDeg: number): number {
  if (elDeg >= 16) return 1;
  if (elDeg <= -18) return Math.exp(GAIN_LN[0]!);
  let i = 1;
  while (GAIN_EL[i]! < elDeg) i++;
  const t = (elDeg - GAIN_EL[i - 1]!) / (GAIN_EL[i]! - GAIN_EL[i - 1]!);
  return Math.exp(GAIN_LN[i - 1]! + (GAIN_LN[i]! - GAIN_LN[i - 1]!) * t);
}

/** Sunlit sky fades out completely between these sun elevations (degrees): nothing is baked below. */
const TWILIGHT_END = -17;
const TWILIGHT_FADE = -13;

/** 0 by day, 1 at night, rising monotonically as the sun goes from 2° above to 8° below the horizon. */
export function nightAmount(sunElDeg: number): number {
  return smoothstep(2, -8, sunElDeg);
}

/** How much the city lives by its own light: 0 in daylight, rising as the sun sinks from 6° above to 6° below the horizon. */
export function darkAmount(sunElDeg: number): number {
  return smoothstep(6, -6, sunElDeg);
}

/** Share of the moon's light that counts, by the sun's elevation: none by day. */
function moonGate(sunElDeg: number): number {
  return smoothstep(-1.5, -7, sunElDeg);
}

/** What the sky is doing at one instant: cheap to compute, refreshed every frame. */
export class SkyFrame {
  /** Clock hours, day counter and days since the start of day 1. */
  hours = 0;
  day = 1;
  days = 0;
  /** Unit vectors towards the sun and the moon (world axes: x east, y up, z south). */
  readonly sunDir: Vec3 = [0, 1, 0];
  readonly moonDir: Vec3 = [0, 1, 0];
  /** Radians. Azimuth is the compass bearing (0 north, clockwise). */
  sunElevation = 0;
  sunAzimuth = 0;
  moonElevation = 0;
  moonAzimuth = 0;
  /** Lit share of the moon's disc (0 new, 1 full). */
  moonPhase = 0;
  /** Irradiance on a surface facing the sun and the moon, after the atmosphere. */
  readonly sunLight: RGB = [0, 0, 0];
  readonly moonLight: RGB = [0, 0, 0];
  /** The one light that casts shadows: the sun by day, the moon by night, nothing in between. */
  readonly keyDir: Vec3 = [0, 1, 0];
  readonly keyLight: RGB = [0, 0, 0];
  keyIsMoon = false;
  /** 0 by day, 1 at night. */
  night = 0;
  /** 0 in daylight, 1 once the city lives by its own light (earlier than `night`: from the end of the golden hour). */
  dark = 0;
  /** How visible the stars are, 0–1. */
  stars = 0;
  /** naturalGain for the sun's elevation. */
  gain = 1;
  /** World to star-frame rotation, column-major mat3. */
  readonly starMatrix = new Float32Array(9);
}

/** Elevation of each row of the table, and the solid angle of one of its texels. */
const ROW_EL = new Float64Array(LUT_H);
const ROW_SIN = new Float64Array(LUT_H);
const ROW_COS = new Float64Array(LUT_H);
const ROW_SOLID = new Float64Array(LUT_H);
/** Compass direction of each column. */
const COL_SIN = new Float64Array(LUT_W);
const COL_COS = new Float64Array(LUT_W);
for (let j = 0; j < LUT_H; j++) {
  const v = (j + 0.5) / LUT_H;
  ROW_EL[j] = (Math.PI / 2) * v * v;
  ROW_SIN[j] = Math.sin(ROW_EL[j]!);
  ROW_COS[j] = Math.cos(ROW_EL[j]!);
  const e0 = (Math.PI / 2) * (j / LUT_H) ** 2, e1 = (Math.PI / 2) * ((j + 1) / LUT_H) ** 2;
  ROW_SOLID[j] = (Math.sin(e1) - Math.sin(e0)) * (TAU / LUT_W);
}
for (let i = 0; i < LUT_W; i++) {
  const az = ((i + 0.5) / LUT_W) * TAU;
  COL_SIN[i] = Math.sin(az);
  COL_COS[i] = Math.cos(az);
}

/** Elevation (radians) of row `j` of the table. */
export function lutRowElevation(j: number): number {
  return ROW_EL[j]!;
}

class Keyframe {
  readonly lut = new Float32Array(LUT_FLOATS);
  /** Absolute game hours: (day − 1) · 24 + hours. */
  time = Number.NaN;
}

/** Bakes one keyframe, a few rows at a time. */
class Baker {
  target: Keyframe | null = null;
  done = 0;
  total = 0;
  readonly #sunHalf = new Float32Array(HALF_W * LUT_H * 6);
  readonly #moonHalf = new Float32Array(HALF_W * LUT_H * 6);
  #sunSin = 0;
  #moonSin = 0;
  #sunAz = 0;
  #moonAz = 0;
  #sunRows = 0;
  #moonRows = 0;
  #sunScale = 0;
  #moonScale = 0;
  #night = 0;
  readonly #s: RGB = [0, 0, 0];
  readonly #m: RGB = [0, 0, 0];
  readonly #dir: Vec3 = [0, 0, 0];

  constructor(readonly atmosphere: Atmosphere, readonly tuning: SkyTuning) {}

  begin(target: Keyframe, time: number): void {
    this.target = target;
    target.time = time;
    const days = time / 24;
    const hours = time - Math.floor(days) * 24;
    const dir = this.#dir;
    sunDirection(hours, dir);
    const sunEl = elevation(dir) / RAD;
    this.#sunSin = dir[1];
    this.#sunAz = azimuth(dir);
    moonDirection(hours, days, dir);
    const moonEl = elevation(dir) / RAD;
    this.#moonSin = dir[1];
    this.#moonAz = azimuth(dir);
    this.#sunScale = naturalGain(sunEl) * smoothstep(TWILIGHT_END, TWILIGHT_FADE, sunEl);
    this.#moonScale = moonGate(sunEl) * smoothstep(-2.5, 1.5, moonEl) * moonPhaseFactor(moonIllumination(days));
    this.#night = nightAmount(sunEl);
    this.#sunRows = this.#sunScale > 0 ? LUT_H : 0;
    this.#moonRows = this.#moonScale > 1e-4 ? LUT_H : 0;
    this.done = 0;
    this.total = this.#sunRows + this.#moonRows + COMPOSE_UNITS;
  }

  /** Do up to `units` rows of work. True when the keyframe is complete. */
  work(units: number): boolean {
    while (units > 0 && this.done < this.total) {
      if (this.done < this.#sunRows) {
        this.#bakeRow(this.#sunHalf, this.done, this.#sunSin);
        this.done++;
        units--;
      } else if (this.done < this.#sunRows + this.#moonRows) {
        this.#bakeRow(this.#moonHalf, this.done - this.#sunRows, this.#moonSin);
        this.done++;
        units--;
      } else {
        this.#compose();
        this.done = this.total;
        units -= COMPOSE_UNITS;
      }
    }
    return this.done >= this.total;
  }

  #bakeRow(half: Float32Array, j: number, sourceSin: number): void {
    const s = this.#s, m = this.#m;
    const ce = ROW_COS[j]!, se = ROW_SIN[j]!;
    const steps = this.tuning.steps;
    for (let i = 0; i < HALF_W; i++) {
      const a = (i / (HALF_W - 1)) * Math.PI;
      this.atmosphere.skyRadiance(ce * Math.cos(a), se, ce * Math.sin(a), sourceSin, s, m, steps);
      const o = (j * HALF_W + i) * 6;
      half[o] = s[0];
      half[o + 1] = s[1];
      half[o + 2] = s[2];
      half[o + 3] = m[0];
      half[o + 4] = m[1];
      half[o + 5] = m[2];
    }
  }

  #compose(): void {
    const lut = this.target!.lut;
    const t = this.tuning;
    const sunOn = this.#sunRows > 0, moonOn = this.#moonRows > 0;
    const s0 = t.sunToa[0] * this.#sunScale, s1 = t.sunToa[1] * this.#sunScale, s2 = t.sunToa[2] * this.#sunScale;
    const mk = this.#moonScale * t.moonSky;
    const m0 = t.moonToa[0] * mk, m1 = t.moonToa[1] * mk, m2 = t.moonToa[2] * mk;
    const mh = t.moonHaze;
    const night = this.#night;
    const sunHalf = this.#sunHalf, moonHalf = this.#moonHalf;
    for (let j = 0; j < LUT_H; j++) {
      // The night sky's own light: brighter towards the horizon (a longer path through the glowing layer).
      const limb = 1 + 1.1 * (1 - ROW_SIN[j]!) ** 3;
      const n0 = t.nightSky[0] * night * limb, n1 = t.nightSky[1] * night * limb, n2 = t.nightSky[2] * night * limb;
      for (let i = 0; i < LUT_W; i++) {
        const az = ((i + 0.5) / LUT_W) * TAU;
        const o = (j * LUT_W + i) * 3;
        let r = n0, g = n1, b = n2;
        let ar = 0, ag = 0, ab = 0, br = 0, bg = 0, bb = 0;
        if (sunOn) {
          const x = relativeColumn(az, this.#sunAz);
          const c = x | 0, f = x - c;
          const p = (j * HALF_W + c) * 6, q = p + 6;
          r += (sunHalf[p]! + (sunHalf[q]! - sunHalf[p]!) * f) * s0;
          g += (sunHalf[p + 1]! + (sunHalf[q + 1]! - sunHalf[p + 1]!) * f) * s1;
          b += (sunHalf[p + 2]! + (sunHalf[q + 2]! - sunHalf[p + 2]!) * f) * s2;
          ar = (sunHalf[p + 3]! + (sunHalf[q + 3]! - sunHalf[p + 3]!) * f) * s0;
          ag = (sunHalf[p + 4]! + (sunHalf[q + 4]! - sunHalf[p + 4]!) * f) * s1;
          ab = (sunHalf[p + 5]! + (sunHalf[q + 5]! - sunHalf[p + 5]!) * f) * s2;
        }
        if (moonOn) {
          const x = relativeColumn(az, this.#moonAz);
          const c = x | 0, f = x - c;
          const p = (j * HALF_W + c) * 6, q = p + 6;
          r += (moonHalf[p]! + (moonHalf[q]! - moonHalf[p]!) * f) * m0;
          g += (moonHalf[p + 1]! + (moonHalf[q + 1]! - moonHalf[p + 1]!) * f) * m1;
          b += (moonHalf[p + 2]! + (moonHalf[q + 2]! - moonHalf[p + 2]!) * f) * m2;
          br = (moonHalf[p + 3]! + (moonHalf[q + 3]! - moonHalf[p + 3]!) * f) * m0 * mh;
          bg = (moonHalf[p + 4]! + (moonHalf[q + 4]! - moonHalf[p + 4]!) * f) * m1 * mh;
          bb = (moonHalf[p + 5]! + (moonHalf[q + 5]! - moonHalf[p + 5]!) * f) * m2 * mh;
        }
        lut[o] = r;
        lut[o + 1] = g;
        lut[o + 2] = b;
        lut[o + TEX * 3] = ar;
        lut[o + TEX * 3 + 1] = ag;
        lut[o + TEX * 3 + 2] = ab;
        lut[o + TEX * 6] = br;
        lut[o + TEX * 6 + 1] = bg;
        lut[o + TEX * 6 + 2] = bb;
      }
    }
  }
}

/** Rows of work the composing step counts as. */
const COMPOSE_UNITS = 4;

/** Column (fractional, 0 to HALF_W − 1, kept below the last so column + 1 exists) of azimuth `az` in a half table around `sourceAz`. */
function relativeColumn(az: number, sourceAz: number): number {
  let d = Math.abs(az - sourceAz) % TAU;
  if (d > Math.PI) d = TAU - d;
  const x = (d / Math.PI) * (HALF_W - 1);
  return x > HALF_W - 1.0001 ? HALF_W - 1.0001 : x;
}

/** Moonlight by the lit share of the disc: a thin moon still gives some light. */
function moonPhaseFactor(lit: number): number {
  return 0.18 + 0.82 * lit;
}

/** Clock hour at which the morning mist is thickest (shortly after sunrise). */
const MIST_HOUR = 6.4;
/** Shortest game time between keyframes (hours): four minutes. */
const MIN_INTERVAL = 4 / 60;
/** A keyframe is never baked in less than this many real seconds of clock time. */
const MIN_BAKE_SECONDS = 0.75;
/** Share of the interval a bake is spread over. */
const BAKE_SPAN = 0.8;
/** The blended table is refreshed when the blend has moved by this much. */
const BLEND_STEP = 1 / 32;

export class SkyModel {
  readonly atmosphere: Atmosphere;
  readonly tuning: SkyTuning;
  readonly frame = new SkyFrame();
  /** The current table (see the module comment for the layout). */
  readonly lut = new Float32Array(LUT_FLOATS);
  /** Goes up whenever `lut` and what is derived from it have changed. */
  lutVersion = 0;

  /** Irradiance of the sky on level ground. */
  readonly skyIrradiance: RGB = [0, 0, 0];
  /** Mean radiance of the whole sky, and of the sky near the zenith and near the horizon. */
  readonly skyMean: RGB = [0, 0, 0];
  readonly zenith: RGB = [0, 0, 0];
  readonly horizon: RGB = [0, 0, 0];
  /** Horizon colours by compass bearing (RING entries of RGB): everything but the sun's haze, and the sun's haze without its phase function. */
  readonly ringS = new Float32Array(RING * 3);
  readonly ringM = new Float32Array(RING * 3);
  /** The same about 10° up (rgb), and the sun's haze there relative to ringM (one number per bearing). */
  readonly ringB = new Float32Array(RING * 3);
  readonly ringBHaze = new Float32Array(RING);
  /**
   * The fog's air: extinction per metre at sea level (rgb) of three layers with the scale
   * heights of fog.ts (Rayleigh 8 km, haze 1.2 km, ground mist 150 m).
   */
  readonly fogBeta = new Float32Array(9);
  /**
   * Ambient light on top of the sky's own, as irradiance on upward- and on downward-facing
   * surfaces: bounce light and the city's light (see SkyTuning). Diffuse only.
   */
  readonly fillUp: RGB = [0, 0, 0];
  readonly fillDown: RGB = [0, 0, 0];
  /** The city's light at street level now (SkyTuning.streetLight, 0 by day). */
  readonly streetLight: RGB = [0, 0, 0];
  /** Exposure the scene wants now (before smoothing). */
  exposureTarget = 1;
  /** True for the update in which the keyframes were rebuilt at once (a start or a clock jump). */
  jumped = false;

  /** Milliseconds spent baking during the last update, the cost of the last whole keyframe, and how many were baked. */
  lastWorkMs = 0;
  keyframeMs = 0;
  keyframes = 0;

  readonly #baker: Baker;
  #k0 = new Keyframe();
  #k1 = new Keyframe();
  #pending = new Keyframe();
  #valid = false;
  #blend = -1;
  #pendingMs = 0;
  readonly #t: RGB = [0, 0, 0];

  constructor(tuning: SkyTuning = DEFAULT_TUNING) {
    this.tuning = { ...tuning, air: { ...tuning.air } };
    this.atmosphere = new Atmosphere(this.tuning.air);
    this.#baker = new Baker(this.atmosphere, this.tuning);
  }

  /** Throw the keyframes away (after changing the tuning or the air): the next update rebuilds them. */
  invalidate(rebuildAtmosphere = false): void {
    if (rebuildAtmosphere) this.atmosphere.rebuild(this.tuning.air);
    this.#valid = false;
  }

  /**
   * Bring the model to clock time (`hours`, `day`). `hoursPerSecond` is how fast the clock runs
   * (game hours per real second): it sets how far apart keyframes are and how the baking is
   * spread. Call once per frame.
   */
  update(hours: number, day: number, hoursPerSecond: number): void {
    const time = (day - 1) * 24 + hours;
    this.computeFrame(hours, day, this.frame);
    const now = performance.now();
    const interval = Math.max(MIN_INTERVAL, hoursPerSecond * MIN_BAKE_SECONDS);
    let changed = false;
    this.lastWorkMs = 0;
    this.jumped = false;

    if (!this.#valid || time < this.#k0.time - 1e-9 || time > this.#k1.time + (this.#k1.time - this.#k0.time)) {
      // A fresh start or a jump of the clock: two keyframes at once.
      this.#baker.begin(this.#k0, time);
      this.#baker.work(Infinity);
      this.#baker.begin(this.#k1, time + interval);
      this.#baker.work(Infinity);
      this.#baker.begin(this.#pending, time + interval * 2);
      this.#pendingMs = 0;
      this.#valid = true;
      this.keyframes += 2;
      this.lastWorkMs = performance.now() - now;
      this.keyframeMs = this.lastWorkMs / 2;
      changed = true;
      this.jumped = true;
    } else {
      if (time >= this.#k1.time) {
        // The clock has reached the next keyframe: move along and start baking the one after.
        if (this.#baker.done < this.#baker.total) this.#baker.work(Infinity);
        const old = this.#k0;
        this.#k0 = this.#k1;
        this.#k1 = this.#pending;
        this.#pending = old;
        this.#baker.begin(this.#pending, this.#k1.time + interval);
        this.keyframes++;
        this.keyframeMs = this.#pendingMs + (performance.now() - now);
        this.#pendingMs = 0;
        changed = true;
      }
      // Spread the pending bake over most of the interval.
      const span = (this.#k1.time - this.#k0.time) * BAKE_SPAN;
      const want = Math.ceil(clamp01((time - this.#k0.time) / span) * this.#baker.total);
      if (want > this.#baker.done) this.#baker.work(want - this.#baker.done);
      this.lastWorkMs = performance.now() - now;
      this.#pendingMs += this.lastWorkMs;
    }

    const u = clamp01((time - this.#k0.time) / (this.#k1.time - this.#k0.time));
    if (changed || Math.abs(u - this.#blend) >= BLEND_STEP) {
      this.#blend = u;
      const a = this.#k0.lut, b = this.#k1.lut, out = this.lut;
      for (let i = 0; i < LUT_FLOATS; i++) out[i] = a[i]! + (b[i]! - a[i]!) * u;
      this.#integrate();
      this.lutVersion++;
    }
    this.#fill();
    this.exposureTarget = this.#exposure();
    this.#air(hours);
  }

  /** Bounce light and the city's light for this instant (fillUp, fillDown). */
  #fill(): void {
    const f = this.frame, t = this.tuning, e = this.skyIrradiance;
    // Sunlit and moonlit surroundings: level ground returns the light of a high sun, walls
    // that of a low one.
    const ws = 0.5 + 0.5 * Math.max(0, f.sunDir[1]), wm = 0.5 + 0.5 * Math.max(0, f.moonDir[1]);
    for (let c = 0; c < 3; c++) {
      const bounce = t.bounce * t.bounceTint[c]! * (f.sunLight[c]! * ws + f.moonLight[c]! * wm + e[c]!);
      const city = t.cityFill[c]! * f.dark;
      this.fillUp[c] = bounce + city;
      // Undersides get the ground's light from the environment map already, and little of
      // the city's, which shines down from lamps and out of windows.
      this.fillDown[c] = 0.4 * bounce + 0.35 * city;
      this.streetLight[c] = t.streetLight[c]! * f.dark;
    }
  }

  /** The fog's air for a clock hour: clear air scaled for the island, plus mist that gathers before sunrise and burns off by mid-morning. */
  #air(hours: number): void {
    const t = this.tuning, b = this.fogBeta;
    const k = t.aerial / 1000;
    b[0] = BETA_R[0] * k;
    b[1] = BETA_R[1] * k;
    b[2] = BETA_R[2] * k;
    b[3] = b[4] = b[5] = 4.4e-3 * t.air.haze * k;
    const d = (hours - MIST_HOUR) / (hours < MIST_HOUR ? 2.2 : 1.5);
    b[6] = b[7] = b[8] = t.mistBase + t.mistPeak * Math.exp(-d * d);
  }

  /** Meteorological visibility (metres) at height `y` above sea level: where contrast falls to 2 %. */
  visibility(y: number): number {
    const b = this.fogBeta;
    const beta = b[1]! * Math.exp(-y / 8000) + b[4]! * Math.exp(-y / 1200) + b[7]! * Math.exp(-y / 150);
    return 3.912 / Math.max(beta, 1e-7);
  }

  /** The instant state for a clock time. Independent of the keyframes: usable on its own. */
  computeFrame(hours: number, day: number, f: SkyFrame): SkyFrame {
    const t = this.tuning;
    f.hours = hours;
    f.day = day;
    f.days = day - 1 + hours / 24;
    sunDirection(hours, f.sunDir);
    moonDirection(hours, f.days, f.moonDir);
    f.sunElevation = elevation(f.sunDir);
    f.sunAzimuth = azimuth(f.sunDir);
    f.moonElevation = elevation(f.moonDir);
    f.moonAzimuth = azimuth(f.moonDir);
    f.moonPhase = moonIllumination(f.days);
    starRotation(hours, f.starMatrix);
    const sunEl = f.sunElevation / RAD, moonEl = f.moonElevation / RAD;
    f.gain = naturalGain(sunEl);
    f.night = nightAmount(sunEl);
    f.dark = darkAmount(sunEl);
    f.stars = smoothstep(-3, -11, sunEl);

    const tr = this.#t;
    this.atmosphere.sunTransmittance(EYE_ALT, f.sunDir[1], tr);
    f.sunLight[0] = t.sunToa[0] * tr[0] * f.gain;
    f.sunLight[1] = t.sunToa[1] * tr[1] * f.gain;
    f.sunLight[2] = t.sunToa[2] * tr[2] * f.gain;
    this.atmosphere.sunTransmittance(EYE_ALT, f.moonDir[1], tr);
    const mk = moonGate(sunEl) * smoothstep(-0.6, 3, moonEl) * moonPhaseFactor(f.moonPhase);
    f.moonLight[0] = t.moonToa[0] * tr[0] * mk;
    f.moonLight[1] = t.moonToa[1] * tr[1] * mk;
    f.moonLight[2] = t.moonToa[2] * tr[2] * mk;

    // The shadow-casting light: the sun while any of it is left, then nothing, then the moon.
    // The gap (the sun between about −0.6° and −1.5°) is where the direction changes hands.
    const sunLeft = f.sunLight[0] + f.sunLight[1] + f.sunLight[2];
    if (sunLeft > 1e-5) {
      f.keyIsMoon = false;
      f.keyDir[0] = f.sunDir[0];
      f.keyDir[1] = f.sunDir[1];
      f.keyDir[2] = f.sunDir[2];
      f.keyLight[0] = f.sunLight[0];
      f.keyLight[1] = f.sunLight[1];
      f.keyLight[2] = f.sunLight[2];
    } else {
      f.keyIsMoon = true;
      f.keyLight[0] = f.moonLight[0];
      f.keyLight[1] = f.moonLight[1];
      f.keyLight[2] = f.moonLight[2];
      if (mk > 0 || f.keyDir[1] <= 0) {
        f.keyDir[0] = f.moonDir[0];
        f.keyDir[1] = f.moonDir[1];
        f.keyDir[2] = f.moonDir[2];
      }
    }
    return f;
  }

  /** Light of the sun at altitude `km` (clouds stay lit after the ground has lost the sun). */
  sunLightAt(km: number, out: RGB): RGB {
    const f = this.frame, t = this.tuning;
    this.atmosphere.sunTransmittance(km, f.sunDir[1], out);
    out[0] *= t.sunToa[0] * f.gain;
    out[1] *= t.sunToa[1] * f.gain;
    out[2] *= t.sunToa[2] * f.gain;
    return out;
  }

  /**
   * Radiance of the sky in a world direction, from the current table: what the dome draws
   * without sun disc, moon, stars and clouds. For tests and tools; shaders do the same lookup.
   */
  radiance(x: number, y: number, z: number, out: RGB): RGB {
    const len = Math.hypot(x, y, z) || 1;
    x /= len;
    y /= len;
    z /= len;
    const el = Math.asin(Math.max(0, Math.min(1, y)));
    let az = Math.atan2(x, -z);
    if (az < 0) az += TAU;
    const fx = (az / TAU) * LUT_W - 0.5;
    const fy = Math.min(LUT_H - 1, Math.max(0, Math.sqrt(el / (Math.PI / 2)) * LUT_H - 0.5));
    const i0 = Math.floor(fx), tx = fx - i0;
    const j0 = Math.min(LUT_H - 2, Math.floor(fy)), ty = fy - j0;
    const c0 = ((i0 % LUT_W) + LUT_W) % LUT_W, c1 = (c0 + 1) % LUT_W;
    const f = this.frame, g = this.tuning.mieG;
    const ps = miePhase(x * f.sunDir[0] + y * f.sunDir[1] + z * f.sunDir[2], g);
    const pm = miePhase(x * f.moonDir[0] + y * f.moonDir[1] + z * f.moonDir[2], g);
    const lut = this.lut;
    for (let k = 0; k < 3; k++) {
      let v = 0;
      for (let b = 0; b < 3; b++) {
        const base = b * TEX * 3 + k;
        const a00 = lut[base + (j0 * LUT_W + c0) * 3]!, a10 = lut[base + (j0 * LUT_W + c1) * 3]!;
        const a01 = lut[base + ((j0 + 1) * LUT_W + c0) * 3]!, a11 = lut[base + ((j0 + 1) * LUT_W + c1) * 3]!;
        const s = (a00 + (a10 - a00) * tx) * (1 - ty) + (a01 + (a11 - a01) * tx) * ty;
        v += b === 0 ? s : b === 1 ? s * ps : s * pm;
      }
      out[k] = v;
    }
    return out;
  }

  /** Integrals of the current table: ambient light, mean colours and the fog's horizon ring. */
  #integrate(): void {
    const lut = this.lut, f = this.frame, g = this.tuning.mieG;
    const sx = f.sunDir[0], sy = f.sunDir[1], sz = f.sunDir[2];
    const mx = f.moonDir[0], my = f.moonDir[1], mz = f.moonDir[2];
    let e0 = 0, e1 = 0, e2 = 0, a0 = 0, a1 = 0, a2 = 0, z0 = 0, z1 = 0, z2 = 0, h0 = 0, h1 = 0, h2 = 0;
    let zw = 0, hw = 0;
    for (let j = 0; j < LUT_H; j++) {
      const se = ROW_SIN[j]!, ce = ROW_COS[j]!, w = ROW_SOLID[j]!;
      const isZenith = j >= LUT_H - 8, isHorizon = j >= 2 && j < 7;
      for (let i = 0; i < LUT_W; i++) {
        // World direction of the texel: bearing 0 is north (−z), 90° east (+x).
        const x = ce * COL_SIN[i]!, z = -ce * COL_COS[i]!;
        // The lobe's peak is far narrower than a texel: cap it so one texel cannot dominate.
        const ps = Math.min(miePhase(x * sx + se * sy + z * sz, g), 1.2);
        const pm = Math.min(miePhase(x * mx + se * my + z * mz, g), 1.2);
        const o = (j * LUT_W + i) * 3;
        const r = lut[o]! + lut[o + TEX * 3]! * ps + lut[o + TEX * 6]! * pm;
        const gg = lut[o + 1]! + lut[o + TEX * 3 + 1]! * ps + lut[o + TEX * 6 + 1]! * pm;
        const b = lut[o + 2]! + lut[o + TEX * 3 + 2]! * ps + lut[o + TEX * 6 + 2]! * pm;
        e0 += r * se * w;
        e1 += gg * se * w;
        e2 += b * se * w;
        a0 += r * w;
        a1 += gg * w;
        a2 += b * w;
        if (isZenith) {
          z0 += r * w;
          z1 += gg * w;
          z2 += b * w;
          zw += w;
        } else if (isHorizon) {
          h0 += r * w;
          h1 += gg * w;
          h2 += b * w;
          hw += w;
        }
      }
    }
    this.skyIrradiance[0] = e0;
    this.skyIrradiance[1] = e1;
    this.skyIrradiance[2] = e2;
    this.skyMean[0] = a0 / TAU;
    this.skyMean[1] = a1 / TAU;
    this.skyMean[2] = a2 / TAU;
    this.zenith[0] = z0 / zw;
    this.zenith[1] = z1 / zw;
    this.zenith[2] = z2 / zw;
    this.horizon[0] = h0 / hw;
    this.horizon[1] = h1 / hw;
    this.horizon[2] = h2 / hw;

    // The fog's rings: the sky just above the horizon (rows 1–5, about 0.2° to 2.7°) and about
    // 10° up (rows 10–11), at RING bearings.
    const ringS = this.ringS, ringM = this.ringM, ringB = this.ringB;
    for (let k = 0; k < RING; k++) {
      const az = (k / RING) * TAU;
      const fx = (az / TAU) * LUT_W - 0.5;
      const i0 = Math.floor(fx), tx = fx - i0;
      const c0 = ((i0 % LUT_W) + LUT_W) % LUT_W, c1 = (c0 + 1) % LUT_W;
      const x = Math.sin(az), z = -Math.cos(az);
      const pmA = Math.min(miePhase(x * mx * 0.9997 + 0.025 * my + z * mz * 0.9997, g), 1.2);
      const pmB = Math.min(miePhase(x * mx * 0.983 + 0.185 * my + z * mz * 0.983, g), 1.2);
      let hazeA = 0, hazeB = 0;
      for (let c = 0; c < 3; c++) {
        let s = 0, m = 0, sb = 0, mb = 0;
        for (let j = 1; j <= 5; j++) {
          const p = (j * LUT_W + c0) * 3 + c, q = (j * LUT_W + c1) * 3 + c;
          s += lut[p]! + (lut[q]! - lut[p]!) * tx + (lut[p + TEX * 6]! + (lut[q + TEX * 6]! - lut[p + TEX * 6]!) * tx) * pmA;
          m += lut[p + TEX * 3]! + (lut[q + TEX * 3]! - lut[p + TEX * 3]!) * tx;
        }
        for (let j = 10; j <= 11; j++) {
          const p = (j * LUT_W + c0) * 3 + c, q = (j * LUT_W + c1) * 3 + c;
          sb += lut[p]! + (lut[q]! - lut[p]!) * tx + (lut[p + TEX * 6]! + (lut[q + TEX * 6]! - lut[p + TEX * 6]!) * tx) * pmB;
          mb += lut[p + TEX * 3]! + (lut[q + TEX * 3]! - lut[p + TEX * 3]!) * tx;
        }
        ringS[k * 3 + c] = s / 5;
        ringM[k * 3 + c] = m / 5;
        ringB[k * 3 + c] = sb / 2;
        hazeA += m / 5;
        hazeB += mb / 2;
      }
      this.ringBHaze[k] = hazeA > 1e-9 ? Math.min(4, hazeB / hazeA) : 1;
    }
  }

  /**
   * Exposure from the light the scene receives: what lights the shade (the sky and the fill)
   * plus a grey card's share of the sun or the moon.
   */
  #exposure(): number {
    const f = this.frame, e = this.skyIrradiance, u = this.fillUp;
    const sun = luminance(f.sunLight[0], f.sunLight[1], f.sunLight[2]) * (0.3 + 0.7 * Math.max(0, f.sunDir[1]));
    const moon = luminance(f.moonLight[0], f.moonLight[1], f.moonLight[2]) * (0.3 + 0.7 * Math.max(0, f.moonDir[1]));
    const key = luminance(e[0] + u[0], e[1] + u[1], e[2] + u[2]) + sun + moon;
    return exposureFor(key);
  }
}

/** Light on a grey card at noon in clear weather, in the units of SkyModel's exposure key. */
export const NOON_KEY = 3.8;
/** Exposure at noon, and the most the eye opens up (dusk and night). */
export const EXPOSURE_NOON = 1.25;
export const EXPOSURE_MAX = 3.1;
/** How fully the exposure follows the light while it is bright: 1 would hold a grey card constant. */
const EXPOSURE_FOLLOW = 0.8;

/**
 * Exposure for a scene whose grey card receives `key` (see SkyModel's exposure). It follows the
 * light closely from noon through the golden hour, so a street in the shade of a low sun stays
 * readable, then levels off: dusk and night share one exposure and get their brightness from
 * the scene itself (the sky's twilight gain, the moon, the city's light), so night still looks
 * like night.
 */
export function exposureFor(key: number): number {
  const x = EXPOSURE_NOON * Math.pow(NOON_KEY / Math.max(key, 1e-6), EXPOSURE_FOLLOW);
  // A smooth minimum of x and the cap.
  const soft = Math.pow(Math.pow(x, -4) + Math.pow(EXPOSURE_MAX, -4), -0.25);
  return Math.max(EXPOSURE_NOON * 0.8, soft);
}
