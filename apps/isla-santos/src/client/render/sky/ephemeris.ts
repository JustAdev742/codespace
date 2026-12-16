/**
 * Where the sun, the moon and the stars stand: a small ephemeris for the island. Pure arithmetic.
 *
 * World axes: x east, y up, z south (north is −z). Directions are unit vectors towards the body.
 *
 * The season is frozen (the sun keeps one declination: a subtropical early summer with long
 * days), the day is the civil clock's (solar noon at SOLAR_NOON, not 12:00, the way a clock on
 * daylight-saving time runs), and the moon goes round the sky once a synodic month: its
 * elongation from the sun grows by about 12° a day, so it rises some 50 minutes later every day
 * and runs through its phases in 29.5 game days. Phase shading needs nothing more than the two
 * directions: the lit half of the moon is the half that faces the sun.
 *
 * Simplifications: circular orbits, no parallax, no refraction, no equation of time.
 */

export type Vec3 = [number, number, number];

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

/** Latitude of Isla Santos (degrees north). */
export const LATITUDE = 24;
/** The sun's declination (degrees): the frozen season. */
export const SUN_DECLINATION = 16;
/** Clock hour at which the sun crosses the meridian. */
export const SOLAR_NOON = 12.75;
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

/** The sun's hour angle (radians) at a clock hour. */
function sunHourAngle(hours: number): number {
  return (hours - SOLAR_NOON) * 15 * RAD;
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
  const h0 = Math.acos(-Math.tan(LATITUDE * RAD) * Math.tan(SUN_DEC)) / RAD / 15;
  return [SOLAR_NOON - h0, SOLAR_NOON + h0];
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
