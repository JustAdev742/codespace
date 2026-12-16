/**
 * The physical atmosphere: how much light the air scatters towards the eye from any direction,
 * for a light source (sun or moon) at any elevation, including below the horizon. Pure
 * arithmetic on typed arrays: no Three.js, no DOM.
 *
 * Model (after Bruneton & Neyret 2008 and Hillaire 2020, "A Scalable and Production Ready Sky
 * and Atmosphere Rendering Technique"):
 *   - a round planet with an exponential Rayleigh layer (scale height 8 km), an exponential
 *     aerosol (Mie) layer (1.2 km) and an ozone layer (a tent centred at 25 km) that only absorbs;
 *   - transmittance to the top of the atmosphere tabulated over (altitude, zenith cosine);
 *   - single scattering integrated along the view ray, with the planet's shadow: that is what
 *     gives the red horizon band, the dark blue zenith and the shadow of the Earth at dusk;
 *   - light scattered more than once as one table over (altitude, sun zenith cosine): the
 *     second order is integrated over the sphere and the rest follows as a geometric series.
 *     It fills the shadow of the planet and keeps the twilight sky alight.
 *
 * Units: kilometres inside this file. Radiance is returned for a source that delivers
 * irradiance 1 per channel above the atmosphere; callers scale by the sun's or the moon's light.
 * Three colour channels stand for three wavelengths (about 680, 550 and 440 nm).
 */

export type RGB = [number, number, number];

/** Planet radius and top of the atmosphere (km). */
export const RG = 6360;
export const RT = 6460;
/** Scale heights (km). */
const HR = 8;
const HM = 1.2;
/** Sea-level coefficients (1/km): Rayleigh scattering, Mie scattering and extinction. */
export const BETA_R: RGB = [5.802e-3, 13.558e-3, 33.1e-3];
const BETA_M_SCA = 3.996e-3;
const BETA_M_EXT = 4.4e-3;
/**
 * Ozone. The usual table for 680, 550 and 440 nm is (0.65, 1.88, 0.085): with it the zenith
 * turns purple at dusk, because 680 nm sits beside the Chappuis band while a display's red
 * primary (about 610 nm) sits in the middle of it. Red therefore takes the band's peak value,
 * which keeps the twilight zenith blue.
 */
const BETA_O: RGB = [2.0e-3, 1.881e-3, 0.085e-3];
/** Altitude of the eye the sky is computed for (km). The game's altitude range changes little. */
export const EYE_ALT = 0.1;
/** Sine of the sun's angular radius: its light fades over that much as it sets behind the limb. */
const SUN_SIN_RADIUS = 0.0047;

/** What the weather changes about the air. */
export interface Air {
  /** Aerosol load relative to very clean air (1). A clear coastal day is 2–4, haze 6 and more. */
  haze: number;
  /** Ozone column relative to the standard one. */
  ozone: number;
  /** Mean albedo of the ground, as multiple scattering sees it. */
  albedo: number;
}

export const CLEAR_AIR: Air = { haze: 2.6, ozone: 1, albedo: 0.22 };

/** Transmittance table: zenith cosine (through the distance to the top) by altitude. */
const T_MU = 64;
const T_R = 32;
const T_STEPS = 40;
/** Multiple scattering table: sun zenith cosine (MS_MU_MIN to 1) by altitude (square-root spacing). */
const MS_MU = 32;
const MS_H = 16;
const MS_MU_MIN = -0.4;
const MS_DIRS_THETA = 8;
const MS_DIRS_PHI = 4;
const MS_STEPS = 16;

/** Distance from the surface to the top along the horizon. */
const H_TOP = Math.sqrt(RT * RT - RG * RG);
const ATM = RT - RG;

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Ozone density profile: a tent between 10 and 40 km. */
function ozoneDensity(h: number): number {
  const d = 1 - Math.abs(h - 25) / 15;
  return d > 0 ? d : 0;
}

export class Atmosphere {
  air: Air;
  readonly #trans = new Float32Array(T_MU * T_R * 3);
  readonly #multi = new Float32Array(MS_MU * MS_H * 3);
  /** Mie coefficients for the current haze. */
  #bMs = BETA_M_SCA;
  #bMe = BETA_M_EXT;
  /** Milliseconds the last rebuild took (transmittance, multiple scattering). */
  buildMs: [number, number] = [0, 0];
  readonly #t: RGB = [0, 0, 0];
  readonly #psi: RGB = [0, 0, 0];

  constructor(air: Air = CLEAR_AIR) {
    this.air = { ...air };
    this.rebuild();
  }

  /** Recompute both tables for `air` (call when the weather has changed the air). */
  rebuild(air?: Air): void {
    if (air) this.air = { ...air };
    this.#bMs = BETA_M_SCA * this.air.haze;
    this.#bMe = BETA_M_EXT * this.air.haze;
    const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
    let t0 = now();
    this.#buildTransmittance();
    this.buildMs[0] = now() - t0;
    t0 = now();
    this.#buildMultiScattering();
    this.buildMs[1] = now() - t0;
  }

  #buildTransmittance(): void {
    const tab = this.#trans;
    const ozone = this.air.ozone;
    for (let j = 0; j < T_R; j++) {
      const rho = (H_TOP * j) / (T_R - 1);
      const r = Math.sqrt(rho * rho + RG * RG);
      const dMin = RT - r, dMax = rho + H_TOP;
      for (let i = 0; i < T_MU; i++) {
        const d = dMin + ((dMax - dMin) * i) / (T_MU - 1);
        const mu = d < 1e-9 ? 1 : Math.max(-1, Math.min(1, (H_TOP * H_TOP - rho * rho - d * d) / (2 * r * d)));
        let dR = 0, dM = 0, dO = 0;
        const ds = d / T_STEPS;
        for (let k = 0; k < T_STEPS; k++) {
          const s = (k + 0.5) * ds;
          const h = Math.max(Math.sqrt(r * r + s * s + 2 * r * mu * s) - RG, 0);
          dR += Math.exp(-h / HR);
          dM += Math.exp(-h / HM);
          dO += ozoneDensity(h);
        }
        const o = (j * T_MU + i) * 3;
        for (let c = 0; c < 3; c++) tab[o + c] = Math.exp(-(BETA_R[c]! * dR + this.#bMe * dM + BETA_O[c]! * ozone * dO) * ds);
      }
    }
  }

  /**
   * Share of the light arriving from zenith cosine `mu` that reaches altitude `h` (km), per
   * channel. The planet is ignored here: see sunTransmittance.
   */
  transmittance(h: number, mu: number, out: RGB): RGB {
    const r = RG + Math.min(Math.max(h, 0), ATM);
    const rho = Math.sqrt(Math.max(r * r - RG * RG, 0));
    const d = Math.max(-r * mu + Math.sqrt(Math.max(r * r * (mu * mu - 1) + RT * RT, 0)), 0);
    const dMin = RT - r, dMax = rho + H_TOP;
    const x = Math.min(1, Math.max(0, dMax > dMin ? (d - dMin) / (dMax - dMin) : 0)) * (T_MU - 1);
    const y = Math.min(1, rho / H_TOP) * (T_R - 1);
    const i0 = Math.min(T_MU - 2, x | 0), j0 = Math.min(T_R - 2, y | 0);
    const fx = x - i0, fy = y - j0;
    const tab = this.#trans;
    const a = (j0 * T_MU + i0) * 3, b = a + 3, c = a + T_MU * 3, e = c + 3;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    out[0] = tab[a]! * w00 + tab[b]! * w10 + tab[c]! * w01 + tab[e]! * w11;
    out[1] = tab[a + 1]! * w00 + tab[b + 1]! * w10 + tab[c + 1]! * w01 + tab[e + 1]! * w11;
    out[2] = tab[a + 2]! * w00 + tab[b + 2]! * w10 + tab[c + 2]! * w01 + tab[e + 2]! * w11;
    return out;
  }

  /**
   * Light of a source at zenith cosine `mu` reaching altitude `h` (km): the transmittance, and
   * nothing once the planet is in the way (with a soft edge the width of the sun's disc).
   */
  sunTransmittance(h: number, mu: number, out: RGB): RGB {
    const r = RG + Math.max(h, 0);
    const s = RG / r;
    const muH = -Math.sqrt(Math.max(1 - s * s, 0));
    const vis = smooth(muH - SUN_SIN_RADIUS, muH + SUN_SIN_RADIUS, mu);
    if (vis <= 0) {
      out[0] = out[1] = out[2] = 0;
      return out;
    }
    this.transmittance(h, Math.max(mu, muH), out);
    out[0] *= vis;
    out[1] *= vis;
    out[2] *= vis;
    return out;
  }

  #buildMultiScattering(): void {
    const tab = this.#multi;
    const albedo = this.air.albedo;
    const t = this.#t;
    const nDirs = MS_DIRS_THETA * MS_DIRS_PHI;
    for (let j = 0; j < MS_H; j++) {
      const q = j / (MS_H - 1);
      // Square-root spacing, kept just inside the atmosphere.
      const h = Math.min(ATM - 0.01, Math.max(0.01, q * q * ATM));
      const r = RG + h;
      for (let i = 0; i < MS_MU; i++) {
        const muS = MS_MU_MIN + ((1 - MS_MU_MIN) * i) / (MS_MU - 1);
        const sx = Math.sqrt(Math.max(1 - muS * muS, 0)), sy = muS;
        let l0 = 0, l1 = 0, l2 = 0, a0 = 0, a1 = 0, a2 = 0;
        for (let it = 0; it < MS_DIRS_THETA; it++) {
          const ct = 1 - (2 * (it + 0.5)) / MS_DIRS_THETA;
          const st = Math.sqrt(Math.max(1 - ct * ct, 0));
          for (let ip = 0; ip < MS_DIRS_PHI; ip++) {
            // The problem is symmetric about the plane of the zenith and the sun: half the azimuths.
            const phi = (Math.PI * (ip + 0.5)) / MS_DIRS_PHI;
            const vx = st * Math.cos(phi), vy = ct;
            const b = r * vy;
            const discG = b * b - r * r + RG * RG;
            const hitsGround = vy < 0 && discG >= 0;
            const tMax = hitsGround ? -b - Math.sqrt(discG) : -b + Math.sqrt(Math.max(b * b - r * r + RT * RT, 0));
            const cosVS = vx * sx + vy * sy;
            let tv0 = 1, tv1 = 1, tv2 = 1;
            for (let k = 0; k < MS_STEPS; k++) {
              const u0 = k / MS_STEPS, u1 = (k + 1) / MS_STEPS, um = (k + 0.5) / MS_STEPS;
              const ts = tMax * um * um, dt = tMax * (u1 * u1 - u0 * u0);
              const rs = Math.sqrt(r * r + ts * ts + 2 * b * ts);
              const hs = Math.max(rs - RG, 0);
              const dR = Math.exp(-hs / HR), dM = Math.exp(-hs / HM), dO = ozoneDensity(hs) * this.air.ozone;
              const sM = this.#bMs * dM, eM = this.#bMe * dM;
              this.sunTransmittance(hs, (r * sy + ts * cosVS) / rs, t);
              const s0 = BETA_R[0] * dR + sM, s1 = BETA_R[1] * dR + sM, s2 = BETA_R[2] * dR + sM;
              const e0 = BETA_R[0] * dR + eM + BETA_O[0] * dO, e1 = BETA_R[1] * dR + eM + BETA_O[1] * dO, e2 = BETA_R[2] * dR + eM + BETA_O[2] * dO;
              const w0 = (tv0 * -Math.expm1(-e0 * dt)) / e0, w1 = (tv1 * -Math.expm1(-e1 * dt)) / e1, w2 = (tv2 * -Math.expm1(-e2 * dt)) / e2;
              l0 += t[0] * s0 * w0;
              l1 += t[1] * s1 * w1;
              l2 += t[2] * s2 * w2;
              a0 += s0 * w0;
              a1 += s1 * w1;
              a2 += s2 * w2;
              tv0 *= Math.exp(-e0 * dt);
              tv1 *= Math.exp(-e1 * dt);
              tv2 *= Math.exp(-e2 * dt);
            }
            if (hitsGround) {
              // Sunlight bounced off the ground where the ray lands (the uniform phase's 4π is undone below).
              const gx = vx * tMax, gy = r + vy * tMax;
              const nl = (gx * sx + gy * sy) / RG;
              if (nl > 0) {
                this.sunTransmittance(0, nl, t);
                const k = nl * albedo * 4;
                l0 += tv0 * t[0] * k;
                l1 += tv1 * t[1] * k;
                l2 += tv2 * t[2] * k;
              }
            }
          }
        }
        // Mean over the sphere; the uniform phase function is 1 / 4π.
        const o = (j * MS_MU + i) * 3;
        const kL = 1 / (nDirs * 4 * Math.PI), kA = 1 / nDirs;
        tab[o] = (l0 * kL) / (1 - Math.min(a0 * kA, 0.95));
        tab[o + 1] = (l1 * kL) / (1 - Math.min(a1 * kA, 0.95));
        tab[o + 2] = (l2 * kL) / (1 - Math.min(a2 * kA, 0.95));
      }
    }
  }

  /** Light scattered more than once arriving at altitude `h` (km) for a sun at zenith cosine `muS`, per unit of scattering. */
  multiScattering(h: number, muS: number, out: RGB): RGB {
    const x = Math.min(1, Math.max(0, (muS - MS_MU_MIN) / (1 - MS_MU_MIN))) * (MS_MU - 1);
    const y = Math.sqrt(Math.min(1, Math.max(0, h / ATM))) * (MS_H - 1);
    const i0 = Math.min(MS_MU - 2, x | 0), j0 = Math.min(MS_H - 2, y | 0);
    const fx = x - i0, fy = y - j0;
    const tab = this.#multi;
    const a = (j0 * MS_MU + i0) * 3, b = a + 3, c = a + MS_MU * 3, e = c + 3;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    out[0] = tab[a]! * w00 + tab[b]! * w10 + tab[c]! * w01 + tab[e]! * w11;
    out[1] = tab[a + 1]! * w00 + tab[b + 1]! * w10 + tab[c + 1]! * w01 + tab[e + 1]! * w11;
    out[2] = tab[a + 2]! * w00 + tab[b + 2]! * w10 + tab[c + 2]! * w01 + tab[e + 2]! * w11;
    return out;
  }

  /**
   * Radiance of the sky seen from the eye in direction v (unit vector: vx horizontal towards
   * the source's azimuth, vy up, vz horizontal across), for a source at elevation sine `sy`
   * (source direction (sqrt(1 − sy²), sy, 0)) with irradiance 1 above the atmosphere.
   *
   * Two parts, because the dome draws the aerosol's forward lobe per pixel:
   *   outS  Rayleigh single scattering (with its phase function) plus multiple scattering
   *   outM  aerosol single scattering without its phase function
   */
  skyRadiance(vx: number, vy: number, vz: number, sy: number, outS: RGB, outM: RGB, steps: number): void {
    const r0 = RG + EYE_ALT;
    const sx = Math.sqrt(Math.max(1 - sy * sy, 0));
    const b = r0 * vy;
    const discG = b * b - r0 * r0 + RG * RG;
    const hitsGround = vy < 0 && discG >= 0;
    const tMax = hitsGround ? -b - Math.sqrt(discG) : -b + Math.sqrt(Math.max(b * b - r0 * r0 + RT * RT, 0));
    const cosVS = vx * sx + vy * sy;
    const pR = (3 / (16 * Math.PI)) * (1 + cosVS * cosVS);
    const t = this.#t, psi = this.#psi;
    const ozone = this.air.ozone;
    let tv0 = 1, tv1 = 1, tv2 = 1;
    let s0 = 0, s1 = 0, s2 = 0, m0 = 0, m1 = 0, m2 = 0;
    void vz;
    for (let k = 0; k < steps; k++) {
      // Quadratic spacing: short steps near the eye, where the air is dense.
      const u0 = k / steps, u1 = (k + 1) / steps, um = (k + 0.5) / steps;
      const ts = tMax * um * um, dt = tMax * (u1 * u1 - u0 * u0);
      const rs = Math.sqrt(r0 * r0 + ts * ts + 2 * b * ts);
      const hs = Math.max(rs - RG, 0);
      const dR = Math.exp(-hs / HR), dM = Math.exp(-hs / HM), dO = ozoneDensity(hs) * ozone;
      const sM = this.#bMs * dM, eM = this.#bMe * dM;
      const muS = (r0 * sy + ts * cosVS) / rs;
      this.sunTransmittance(hs, muS, t);
      this.multiScattering(hs, muS, psi);
      const r0s = BETA_R[0] * dR, r1s = BETA_R[1] * dR, r2s = BETA_R[2] * dR;
      const e0 = r0s + eM + BETA_O[0] * dO, e1 = r1s + eM + BETA_O[1] * dO, e2 = r2s + eM + BETA_O[2] * dO;
      const w0 = (tv0 * -Math.expm1(-e0 * dt)) / e0, w1 = (tv1 * -Math.expm1(-e1 * dt)) / e1, w2 = (tv2 * -Math.expm1(-e2 * dt)) / e2;
      s0 += (t[0] * r0s * pR + psi[0] * (r0s + sM)) * w0;
      s1 += (t[1] * r1s * pR + psi[1] * (r1s + sM)) * w1;
      s2 += (t[2] * r2s * pR + psi[2] * (r2s + sM)) * w2;
      m0 += t[0] * sM * w0;
      m1 += t[1] * sM * w1;
      m2 += t[2] * sM * w2;
      tv0 *= Math.exp(-e0 * dt);
      tv1 *= Math.exp(-e1 * dt);
      tv2 *= Math.exp(-e2 * dt);
    }
    outS[0] = s0;
    outS[1] = s1;
    outS[2] = s2;
    outM[0] = m0;
    outM[1] = m1;
    outM[2] = m2;
  }
}

/** Cornette–Shanks phase function of the aerosol for asymmetry g. */
export function miePhase(cos: number, g: number): number {
  const g2 = g * g;
  return ((3 / (8 * Math.PI)) * ((1 - g2) * (1 + cos * cos))) / ((2 + g2) * Math.pow(Math.max(1 + g2 - 2 * g * cos, 1e-4), 1.5));
}
