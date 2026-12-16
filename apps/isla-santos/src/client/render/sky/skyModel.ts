/**
 * The sky model: where the sun and the moon stand at a time of day, how much light the
 * atmosphere scatters towards the eye from any direction, and what each kind of weather does to
 * it. Pure arithmetic (no Three.js) so it runs in tests; skyDome.ts carries the same atmosphere
 * as GLSL, line for line, and draws it per pixel. The CPU copy here is what the lights, the fog
 * and the exposure are derived from, so they always agree with the sky on screen.
 *
 * Atmosphere: single scattering through an exponential Rayleigh and Mie atmosphere on a round
 * planet, with ozone absorption on the sun's path. Sunlight reaching a point of the view ray is
 * attenuated with a closed-form Chapman function (Schüler, "An Approximation to the Chapman
 * Grazing-Incidence Function for Atmospheric Scattering", GPU Pro 3), which also yields the
 * planet's shadow: that is what turns the zenith deep blue and the horizon red at dusk, with no
 * colour keys. A small isotropic term stands in for multiple scattering.
 *
 * Units: radiance and irradiance are in scene units, in which a white surface facing the noon
 * sun is about 1. Directions are unit vectors in world axes (x east, y up, z south).
 */

export type RGB = [number, number, number];
export type Vec = [number, number, number];

/** Latitude of the island and the sun's declination (degrees): a subtropical early summer. */
const LATITUDE = 24;
const DECLINATION = 14;
const MOON_DECLINATION = -9;
const RAD = Math.PI / 180;

/** Planet radius and the eye's altitude (m). The game's altitude range changes nothing visible. */
const R0 = 6360e3;
const EYE = 300;
const TOP = 60e3;
/** Scale heights (m). */
const HR = 8000;
const HM = 1200;
/** Sea-level scattering coefficients (1/m): Rayleigh per channel, Mie (scattering; extinction is 1/0.9 of it). */
export const BETA_R: RGB = [5.802e-6, 13.558e-6, 33.1e-6];
const BETA_M = 3.996e-6;
/** Zenith optical depth of the ozone layer per channel. */
const OZONE: RGB = [0.00975, 0.0282, 0.00128];
const OZONE_ALT = 25e3;
/** Sunlight above the atmosphere, scaled so the noon sun delivers about π on the ground. */
export const SUN_E: RGB = [4.05, 3.97, 3.93];
/** Moonlight relative to sunlight: far brighter than the real 2.5e-6, so nights stay readable. */
export const MOON_K = 0.0105;
/** Share of the scattered light scattered once more (stands in for multiple scattering). */
const MULTI = 0.34;
/** View samples of the march. skyDome.ts uses the same count. */
export const SKY_STEPS = 12;

/**
 * Direction to the sun at `hour` (0–24, local solar time): hour angle from noon, the island's
 * latitude and the declination give east, north and up; north is −z.
 */
export function sunDirection(hour: number, out: Vec = [0, 0, 0], declination = DECLINATION): Vec {
  const H = (hour - 12) * 15 * RAD, lat = LATITUDE * RAD, dec = declination * RAD;
  const e = -Math.cos(dec) * Math.sin(H);
  const n = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(H);
  const u = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
  const l = Math.hypot(e, n, u) || 1;
  out[0] = e / l;
  out[1] = u / l;
  out[2] = -n / l;
  return out;
}

/** Direction to the (always full) moon: opposite the sun in hour angle, on its own declination. */
export function moonDirection(hour: number, out: Vec = [0, 0, 0]): Vec {
  return sunDirection(hour + 12, out, MOON_DECLINATION);
}

/** Hours at which the sun's centre crosses the horizon: [sunrise, sunset]. */
export function daylightHours(): [number, number] {
  const h0 = Math.acos(-Math.tan(LATITUDE * RAD) * Math.tan(DECLINATION * RAD)) / RAD / 15;
  return [12 - h0, 12 + h0];
}

/**
 * Chapman function: optical depth, in units of (scale height × sea-level density), from height
 * `h` (in scale heights) to space along a ray whose zenith cosine is `c`. `X` is the planet
 * radius in scale heights. Rays that dip below the surface return a huge depth: the planet's
 * shadow.
 */
export function chapman(X: number, h: number, c: number): number {
  const k = Math.sqrt(X + h);
  if (c >= 0) return (k / (k * c + 1)) * Math.exp(-h);
  const x0 = Math.sqrt(1 - c * c) * (X + h);
  const k0 = Math.sqrt(x0);
  return 2 * k0 * Math.exp(Math.min(X - x0, 50)) - (k / (1 - k * c)) * Math.exp(-h);
}

/** Atmosphere state that varies with the weather. */
export interface Air {
  /** Aerosol load: 1 is a clear day, 3 a hazy one. Scales Mie scattering. */
  haze: number;
  /** Mie phase asymmetry (0.76 clear – 0.6 humid, more forward glow when high). */
  g: number;
}

const tmpT: RGB = [0, 0, 0];

/**
 * Share of the light from direction `s` (a sun or a moon) that reaches a point at altitude
 * `alt` (m) above sea level, per channel.
 */
export function transmittance(alt: number, s: Vec, air: Air, out: RGB = [0, 0, 0]): RGB {
  const c = s[1];
  const r = R0 + alt;
  const dR = HR * chapman(R0 / HR, alt / HR, c);
  const dM = HM * chapman(R0 / HM, alt / HM, c) * (BETA_M / 0.9) * air.haze;
  // Ozone: a thin layer at 25 km; its slant path follows from the angle the ray crosses it at.
  const sin2 = Math.max(0, 1 - c * c) * ((r * r) / ((R0 + OZONE_ALT) * (R0 + OZONE_ALT)));
  const mO = Math.min(1 / Math.sqrt(Math.max(1 - sin2, 1e-4)), 14) * (c < 0 ? 2 : 1);
  for (let k = 0; k < 3; k++) out[k] = Math.exp(-Math.min(BETA_R[k]! * dR + dM + OZONE[k]! * mO, 80));
  return out;
}

/** Henyey–Greenstein phase function. */
function phaseM(cos: number, g: number): number {
  const g2 = g * g;
  return ((1 - g2) / Math.pow(1 + g2 - 2 * g * cos, 1.5)) / (4 * Math.PI);
}

/**
 * Radiance of the clear sky in direction v (unit) lit from direction `s` with irradiance `E`
 * above the atmosphere. Directions below the horizon return the horizon's value.
 */
export function skyRadiance(v: Vec, s: Vec, E: RGB, air: Air, out: RGB = [0, 0, 0]): RGB {
  const r0 = R0 + EYE;
  const mu = Math.max(v[1], 0.004);
  // Renormalise the horizontal part so the direction stays a unit vector.
  const hs = Math.sqrt(Math.max(0, 1 - mu * mu)) / (Math.hypot(v[0], v[2]) || 1);
  const vx = v[0] * hs, vz = v[2] * hs;
  const cosG = vx * s[0] + mu * s[1] + vz * s[2];
  const rt = R0 + TOP;
  const tTop = -r0 * mu + Math.sqrt(r0 * r0 * (mu * mu - 1) + rt * rt);
  const pR = (3 / (16 * Math.PI)) * (1 + cosG * cosG);
  const pM = phaseM(cosG, air.g);
  const bM = BETA_M * air.haze, bMe = bM / 0.9;
  let oR = 0, oM = 0;
  out[0] = out[1] = out[2] = 0;
  const N = SKY_STEPS;
  for (let i = 0; i < N; i++) {
    // Quadratic spacing: short steps near the eye, where the air is dense.
    const a0 = i / N, a1 = (i + 1) / N, am = (i + 0.5) / N;
    const t = tTop * am * am, dt = tTop * (a1 * a1 - a0 * a0);
    const r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * t * mu);
    const h = Math.max(r - R0, 0);
    const dR = Math.exp(-h / HR), dM = Math.exp(-h / HM);
    oR += dR * dt * 0.5;
    oM += dM * dt * 0.5;
    // Zenith cosine of the light at the sample.
    const c = (r0 * s[1] + t * cosG) / r;
    transmittance(h, [Math.sqrt(Math.max(0, 1 - c * c)), c, 0], air, tmpT);
    for (let k = 0; k < 3; k++) {
      const view = Math.exp(-(BETA_R[k]! * oR + bMe * oM));
      const sR = BETA_R[k]! * dR, sM = bM * dM;
      out[k]! += E[k]! * view * dt * (tmpT[k]! * (sR * pR + sM * pM) + MULTI * (sR + sM) * multi(h, c, k) / (4 * Math.PI));
    }
    oR += dR * dt * 0.5;
    oM += dM * dt * 0.5;
  }
  return out;
}

/**
 * Light scattered more than once: taken as the light that reaches 14 km above the sample (above
 * most of the planet's shadow), which is what keeps the twilight sky alight after sunset.
 */
function multi(h: number, c: number, k: number): number {
  const hh = (h + 14e3) / HR;
  const d = HR * chapman(R0 / HR, hh, c);
  return Math.exp(-Math.min(BETA_R[k]! * d * 1.6, 80));
}

// ---------------------------------------------------------------------------------------------
// Weather
// ---------------------------------------------------------------------------------------------

export type WeatherId = 'clear' | 'cloudy' | 'overcast' | 'rain' | 'storm' | 'fog';

export interface Weather {
  /** Share of the sky covered by cloud, and how thick (dark underneath) the cloud is. */
  cover: number;
  thick: number;
  /** Aerosol load (see Air.haze) and ground fog density relative to a clear day. */
  haze: number;
  fog: number;
  /** Rain intensity 0–1 and wind speed (m/s). */
  rain: number;
  wind: number;
  /** Share of the direct sunlight the cloud takes away. */
  shade: number;
  /** Lightning strikes per minute. */
  lightning: number;
}

export const WEATHER: Record<WeatherId, Weather> = {
  clear: { cover: 0.14, thick: 0.15, haze: 1, fog: 1, rain: 0, wind: 3, shade: 0, lightning: 0 },
  cloudy: { cover: 0.5, thick: 0.35, haze: 1.3, fog: 1.15, rain: 0, wind: 5, shade: 0.25, lightning: 0 },
  overcast: { cover: 0.93, thick: 0.6, haze: 1.8, fog: 1.7, rain: 0, wind: 6, shade: 0.86, lightning: 0 },
  rain: { cover: 0.98, thick: 0.78, haze: 2.2, fog: 2.6, rain: 0.6, wind: 8, shade: 0.93, lightning: 0 },
  storm: { cover: 1, thick: 0.95, haze: 2.4, fog: 3.4, rain: 1, wind: 16, shade: 0.97, lightning: 5 },
  fog: { cover: 0.65, thick: 0.3, haze: 3.2, fog: 9, rain: 0, wind: 1, shade: 0.6, lightning: 0 },
};

export const WEATHER_IDS = Object.keys(WEATHER) as WeatherId[];

export function isWeather(id: string): id is WeatherId {
  return id in WEATHER;
}

/** Move `cur` towards `target` by fraction k (0–1), field by field. */
export function blendWeather(cur: Weather, target: Weather, k: number): void {
  for (const key of Object.keys(cur) as Array<keyof Weather>) cur[key] += (target[key] - cur[key]) * k;
}

/**
 * What follows what: weights of the next weather given the current one. Fair weather dominates;
 * rain comes in through cloud and leaves through cloud; fog belongs to the early morning.
 */
export function nextWeather(current: WeatherId, hour: number, rnd: number): WeatherId {
  const morning = hour >= 4 && hour < 9;
  const table: Record<WeatherId, Partial<Record<WeatherId, number>>> = {
    clear: { clear: 5, cloudy: 3, fog: morning ? 1.5 : 0 },
    cloudy: { clear: 4, cloudy: 2, overcast: 2.5 },
    overcast: { cloudy: 3, overcast: 1.5, rain: 3 },
    rain: { overcast: 3, rain: 1.5, storm: 1.5, cloudy: 1 },
    storm: { rain: 4, overcast: 1 },
    fog: { clear: 3, cloudy: 2, fog: morning ? 1 : 0 },
  };
  const row = table[current];
  let total = 0;
  for (const w of Object.values(row)) total += w ?? 0;
  let r = rnd * total;
  for (const [id, w] of Object.entries(row)) {
    r -= w ?? 0;
    if (r <= 0) return id as WeatherId;
  }
  return current;
}

// ---------------------------------------------------------------------------------------------
// What the lights are derived from
// ---------------------------------------------------------------------------------------------

export interface SkyLight {
  /** Direction to and irradiance of the light that casts shadows (the sun by day, the moon by night). */
  dir: Vec;
  light: RGB;
  /** True when that light is the moon. */
  moon: boolean;
  sun: Vec;
  moonDir: Vec;
  /** Sky radiance straight up and averaged round the horizon. */
  zenith: RGB;
  horizon: RGB;
  /** 0 by day, 1 at night (windows light up as it rises). */
  night: number;
  /** Exposure that keeps this light level readable. */
  exposure: number;
}

const DIRS: Vec[] = [];
for (let i = 0; i < 6; i++) DIRS.push([Math.cos((i / 6) * Math.PI * 2) * 0.9994, 0.035, Math.sin((i / 6) * Math.PI * 2) * 0.9994]);

function lum(c: RGB): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Everything the lighting needs for `hour` under weather `w`. */
export function skyLight(hour: number, w: Weather, out?: SkyLight): SkyLight {
  const o: SkyLight = out ?? { dir: [0, 1, 0], light: [0, 0, 0], moon: false, sun: [0, 1, 0], moonDir: [0, 1, 0], zenith: [0, 0, 0], horizon: [0, 0, 0], night: 0, exposure: 1 };
  sunDirection(hour, o.sun);
  moonDirection(hour, o.moonDir);
  const air: Air = { haze: w.haze, g: 0.76 - 0.05 * Math.min(3, w.haze - 1) };
  // The sun casts the shadows until it is just under the horizon, then the moon takes over; each
  // fades out towards the hand-over so the light never jumps.
  const sunUp = smooth(-0.035, 0.03, o.sun[1]);
  const moonUp = smooth(0.0, 0.12, o.moonDir[1]) * (1 - smooth(-0.11, -0.035, o.sun[1]));
  const t: RGB = [0, 0, 0];
  o.moon = sunUp <= 0;
  if (!o.moon) {
    transmittance(EYE, o.sun, air, t);
    const k = sunUp * (1 - w.shade);
    o.dir = [o.sun[0], o.sun[1], o.sun[2]];
    o.light = [SUN_E[0] * t[0] * k, SUN_E[1] * t[1] * k, SUN_E[2] * t[2] * k];
  } else {
    transmittance(EYE, o.moonDir, air, t);
    const k = moonUp * MOON_K * (1 - w.shade * 0.8);
    o.dir = [o.moonDir[0], o.moonDir[1], o.moonDir[2]];
    // Moonlight is sunlight; the eye reads it as blue at these levels, and so does the picture.
    o.light = [SUN_E[0] * t[0] * k * 0.62, SUN_E[1] * t[1] * k * 0.8, SUN_E[2] * t[2] * k * 1.2];
  }
  // Sky colours: sun and moon both light the air; cloud greys and dims it.
  const moonE: RGB = [SUN_E[0] * MOON_K * 0.62, SUN_E[1] * MOON_K * 0.8, SUN_E[2] * MOON_K * 1.2];
  const a: RGB = [0, 0, 0], b: RGB = [0, 0, 0];
  const sky = (v: Vec, dst: RGB): void => {
    skyRadiance(v, o.sun, SUN_E, air, a);
    skyRadiance(v, o.moonDir, moonE, air, b);
    for (let k = 0; k < 3; k++) dst[k] = a[k]! + b[k]! + NIGHT_GLOW[k]!;
  };
  sky([0, 1, 0], o.zenith);
  o.horizon = [0, 0, 0];
  const h: RGB = [0, 0, 0];
  for (const d of DIRS) {
    sky(d, h);
    for (let k = 0; k < 3; k++) o.horizon[k]! += h[k]! / DIRS.length;
  }
  // Under cloud the sky is the cloud: a grey as bright as the cloud deck lets through.
  const deck = lum(o.horizon) * (1.1 - 0.75 * w.thick) + lum(o.zenith) * 0.6;
  for (let k = 0; k < 3; k++) {
    const grey = deck * (k === 2 ? 1.06 : k === 0 ? 0.96 : 1);
    o.zenith[k] = o.zenith[k]! + (grey - o.zenith[k]!) * w.cover * 0.85;
    o.horizon[k] = o.horizon[k]! + (grey - o.horizon[k]!) * w.cover * 0.7;
  }
  o.night = 1 - smooth(-0.1, 0.07, o.sun[1]);
  // Exposure follows the light arriving on the ground: direct light on a level surface plus the sky.
  const key = lum(o.light) * Math.max(o.dir[1], 0) / Math.PI + lum(o.horizon) * 0.6 + lum(o.zenith) * 0.4;
  o.exposure = Math.min(EXPOSURE_MAX, Math.max(EXPOSURE_MIN, Math.pow(KEY_REF / Math.max(key, 1e-5), EXPOSURE_POWER)));
  return o;
}

/** Light of the stars, airglow and the city on the night sky. */
export const NIGHT_GLOW: RGB = [0.00042, 0.00052, 0.0009];
/** Exposure: the key (light on the ground) that needs none, how strongly it compensates, and its range. */
const KEY_REF = 0.92;
const EXPOSURE_POWER = 0.62;
const EXPOSURE_MIN = 0.8;
const EXPOSURE_MAX = 26;
