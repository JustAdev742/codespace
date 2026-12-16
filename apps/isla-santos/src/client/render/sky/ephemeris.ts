/**
 * Where the sun, the moon and the stars stand: a small ephemeris for the island. Pure arithmetic.
 *
 * World axes: x east, y up, z south (north is −z). Directions are unit vectors towards the body.
 *
 * The season is frozen: the sun keeps one declination, an early summer day. It rises north of
 * east, stands a few degrees off due east at mid-morning and off due west in the afternoon,
 * and passes 78° high in the south. The city's grid runs with the compass, so morning and
 * afternoon light comes down the east–west avenues almost end-on and reaches their floors past
 * the towers, with one pavement in shade; the north–south streets get it on their fronts. (A sun
 * further south leaves the east–west canyons in shade all day; one further north lights them
 * dead on, with no shade at all.)
 *
 * The clock is the civil clock: sunrise at SUNRISE, sunset at SUNSET, the sun on the meridian
 * half-way between (12:45, the way a clock on daylight-saving time runs). The sun follows its
 * true path for the latitude and the declination; the clock is mapped onto that path piecewise
 * linearly, so the 13 hours between sunrise and sunset cover the day arc and the 11 hours of
 * night the rest. The sun therefore moves about a tenth slower by day than a real one, and
 * faster by night, which nobody sees: what one gets is a long day in the light of a low sun.
 * The stars and the moon turn with the same angle, so the whole sky stays rigid.
 *
 * The moon goes round the sky once a synodic month: its elongation from the sun grows by about
 * 12° a day, so it rises some 50 minutes later every day and runs through its phases in 29.5
 * game days. Phase shading needs nothing more than the two directions: the lit half of the moon
 * is the half that faces the sun.
 *
 * Simplifications: circular orbits, no parallax, no refraction, no equation of time.
 */

export type Vec3 = [number, number, number];

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

/** Latitude of Isla Santos (degrees north). */
export const LATITUDE = 24;
/** The sun's declination (degrees): the frozen season. */
export const SUN_DECLINATION = 12;
/** Clock hours at which the sun's centre crosses the horizon. */
export const SUNRISE = 6.25;
export const SUNSET = 19.25;
/** Clock hour at which the sun crosses the meridian. */
export const SOLAR_NOON = (SUNRISE + SUNSET) / 2;
/** Days from new moon to new moon. */
export const SYNODIC_MONTH = 29.53;
/** Days for the moon to return to the same point of its tilted orbit. */
const DRACONIC_MONTH = 27.21;
/** Tilt of the moon's orbit against the ecliptic (degrees). */
const MOON_INCLINATION = 5.14;
/** Elongation of the moon at the start of day 1 (degrees): a waxing gibbous moon, full on day 3. */
const MOON_START_ELONGATION = 150;
const OBLIQUITY = 23.44 * RAD;

const SIN_LAT = Math.sin(LATITUDE * RAD);
const COS_LAT = Math.cos(LATITUDE * RAD);

/** The sun's ecliptic longitude for its declination (spring side), right ascension and declination. */
const SUN_LAMBDA = Math.asin(Math.sin(SUN_DECLINATION * RAD) / Math.sin(OBLIQUITY));
const SUN_RA = Math.atan2(Math.cos(OBLIQUITY) * Math.sin(SUN_LAMBDA), Math.cos(SUN_LAMBDA));
const SUN_DEC = SUN_DECLINATION * RAD;

/** Direction of a body at hour angle `ha` (radians west of the meridian) and declination `dec`. */
export function equatorialToWorld(ha: number, dec: number, out: Vec3): Vec3 {
  const cd = Math.cos(dec), sd = Math.sin(dec), ch = Math.cos(ha);
  const east = -cd * Math.sin(ha);
  const north = COS_LAT * sd - SIN_LAT * cd * ch;
  const up = SIN_LAT * sd + COS_LAT * cd * ch;
  out[0] = east;
  out[1] = up;
  out[2] = -north;
  return out;
}

/** Half of the sun's arc above the horizon, as an hour angle (radians). */
const DAY_ARC = Math.acos(-Math.tan(LATITUDE * RAD) * Math.tan(SUN_DEC));
const HALF_DAY = (SUNSET - SUNRISE) / 2;
const HALF_NIGHT = 12 - HALF_DAY;

/**
 * The sun's hour angle (radians west of the meridian, −π to π) at a clock hour: linear in the
 * clock from sunrise to sunset, and linear through the night (see the module comment).
 */
export function sunHourAngle(hours: number): number {
  // Hours from solar noon, −12 to 12.
  let t = (hours - SOLAR_NOON) % 24;
  if (t > 12) t -= 24;
  else if (t < -12) t += 24;
  const a = Math.abs(t);
  const ha = a <= HALF_DAY ? (a / HALF_DAY) * DAY_ARC : DAY_ARC + ((a - HALF_DAY) / HALF_NIGHT) * (Math.PI - DAY_ARC);
  return t < 0 ? -ha : ha;
}

/** Local sidereal angle (radians): the hour angle of right ascension 0. */
function siderealAngle(hours: number): number {
  return sunHourAngle(hours) + SUN_RA;
}

/** Direction to the sun at clock hour `hours` (0–24). */
export function sunDirection(hours: number, out: Vec3 = [0, 0, 0]): Vec3 {
  return equatorialToWorld(sunHourAngle(hours), SUN_DEC, out);
}

/** Elongation of the moon from the sun (radians, 0 = new, π = full) at `days` since the start of day 1. */
export function moonElongation(days: number): number {
  const d = (MOON_START_ELONGATION * RAD + (TAU * days) / SYNODIC_MONTH) % TAU;
  return d < 0 ? d + TAU : d;
}

/** Share of the moon's disc that is lit, 0–1, from its elongation. */
export function moonIllumination(days: number): number {
  return (1 - Math.cos(moonElongation(days))) / 2;
}

/**
 * Direction to the moon. `hours` is the clock hour and `days` the days since the start of day 1
 * (GameClock.absoluteDays): the hour turns the sky, the days move the moon along its orbit.
 */
export function moonDirection(hours: number, days: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const lambda = SUN_LAMBDA + moonElongation(days);
  const beta = MOON_INCLINATION * RAD * Math.sin((TAU * days) / DRACONIC_MONTH + 1.1);
  const sb = Math.sin(beta), cb = Math.cos(beta);
  const sl = Math.sin(lambda), cl = Math.cos(lambda);
  const se = Math.sin(OBLIQUITY), ce = Math.cos(OBLIQUITY);
  const dec = Math.asin(Math.max(-1, Math.min(1, sb * ce + cb * se * sl)));
  const ra = Math.atan2(sl * ce - (sb / cb) * se, cl);
  return equatorialToWorld(siderealAngle(hours) - ra, dec, out);
}

/**
 * Rotation that takes a world direction into the frame the stars are fixed in (x towards right
 * ascension 0, y towards right ascension 6 h, z towards the north celestial pole), as nine
 * numbers in column-major order: ready for a GLSL mat3 (m * worldDirection).
 */
export function starRotation(hours: number, out: number[] | Float32Array): number[] | Float32Array {
  const lst = siderealAngle(hours);
  // World images of the three celestial axes: the rows of the world-to-celestial matrix.
  equatorialToWorld(lst, 0, tmpA);
  equatorialToWorld(lst - Math.PI / 2, 0, tmpB);
  equatorialToWorld(0, Math.PI / 2, tmpC);
  // Column-major: element [col * 3 + row].
  out[0] = tmpA[0]; out[3] = tmpA[1]; out[6] = tmpA[2];
  out[1] = tmpB[0]; out[4] = tmpB[1]; out[7] = tmpB[2];
  out[2] = tmpC[0]; out[5] = tmpC[1]; out[8] = tmpC[2];
  return out;
}

const tmpA: Vec3 = [0, 0, 0];
const tmpB: Vec3 = [0, 0, 0];
const tmpC: Vec3 = [0, 0, 0];

/** Clock hours at which the sun's centre crosses the horizon: [sunrise, sunset]. */
export function daylightHours(): [number, number] {
  return [SUNRISE, SUNSET];
}

/** Elevation of the sun (degrees) on the meridian: 90° − latitude + declination. */
export function noonElevation(): number {
  return 90 - LATITUDE + SUN_DECLINATION;
}

/** Elevation above the horizon (radians) of a direction. */
export function elevation(dir: Vec3): number {
  return Math.asin(Math.max(-1, Math.min(1, dir[1])));
}

/** Compass azimuth (radians, 0 = north, clockwise through east) of a direction. */
export function azimuth(dir: Vec3): number {
  const a = Math.atan2(dir[0], -dir[2]);
  return a < 0 ? a + TAU : a;
}
