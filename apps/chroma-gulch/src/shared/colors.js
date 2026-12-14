// Colour maths for the camouflage system. Colours are [r,g,b] in sRGB 0..1.
// Matching is judged in OKLab, where equal distances look equally different to the eye,
// so "does this paint blend in?" agrees with what a player actually sees.
import { clamp01, smoothstep } from './math.js';

export function hexToRgb(hex) {
  const n = typeof hex === 'number' ? hex : parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
export function rgbToHexNum(c) {
  return (Math.round(clamp01(c[0]) * 255) << 16) | (Math.round(clamp01(c[1]) * 255) << 8) | Math.round(clamp01(c[2]) * 255);
}
export function rgbToCss(c, a = 1) {
  const r = Math.round(clamp01(c[0]) * 255), g = Math.round(clamp01(c[1]) * 255), b = Math.round(clamp01(c[2]) * 255);
  return a >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${a})`;
}

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

export function rgbToOklab(c, out = [0, 0, 0]) {
  const r = toLin(c[0]), g = toLin(c[1]), b = toLin(c[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
}
export function oklabToRgb(lab, out = [0, 0, 0]) {
  const l = Math.pow(lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2], 3);
  const m = Math.pow(lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2], 3);
  const s = Math.pow(lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2], 3);
  out[0] = clamp01(toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s));
  out[1] = clamp01(toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s));
  out[2] = clamp01(toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s));
  return out;
}

const _a = [0, 0, 0], _b = [0, 0, 0];
/** Perceptual distance, scaled so ~2 is just noticeable and 10+ is plainly a different colour. */
export function deltaE(c1, c2) {
  rgbToOklab(c1, _a); rgbToOklab(c2, _b);
  return Math.hypot(_a[0] - _b[0], _a[1] - _b[1], _a[2] - _b[2]) * 100;
}

export function mixRgb(a, b, t, out = [0, 0, 0]) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

/** Rotate hue by `deg` degrees and scale chroma, in OKLCH. */
export function shiftHue(c, deg, chromaMul = 1, lightAdd = 0) {
  const lab = rgbToOklab(c);
  const ch = Math.hypot(lab[1], lab[2]) * chromaMul;
  const h = Math.atan2(lab[2], lab[1]) + (deg * Math.PI) / 180;
  return oklabToRgb([clamp01(lab[0] + lightAdd), Math.cos(h) * ch, Math.sin(h) * ch]);
}

// --- Camouflage ---------------------------------------------------------------
/** ΔE below this is a perfect blend; above CAMO_FAIL the paint gives no cover at all. */
export const CAMO_PERFECT = 5;
export const CAMO_FAIL = 17;
/**
 * A match this good is hidden: held still, its wearer is part of the floor, however long a bird
 * stares. It is the line the read-out calls "Hidden", so the word and the birds agree. Below it
 * a coat hides in proportion; moving shows through any coat (see senseIntruders).
 */
export const CAMO_HIDDEN = 0.8;

/**
 * How well `bodyColor` blends into `groundColor`: 1 = invisible, 0 = sticks out.
 * `tolerance` > 1 widens the window (shade, dusk); < 1 narrows it (harsh noon light).
 */
export function camoMatch(bodyColor, groundColor, tolerance = 1) {
  const d = deltaE(bodyColor, groundColor);
  return 1 - smoothstep(CAMO_PERFECT * tolerance, CAMO_FAIL * tolerance, d);
}
/** How much of a still chameleon shows through a coat that matches this well: 0 = nothing, 1 = all of it. */
export function coatShows(match) { return match >= CAMO_HIDDEN ? 0 : (CAMO_HIDDEN - match) / CAMO_HIDDEN; }
