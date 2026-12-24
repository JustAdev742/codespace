// What time it is. There is one lamp for the whole sky and it belongs to the moon until the small hours, when
// it is put out, carried round to the other side, and lit again as the sun. Everything else that knows what
// colour the night is, is told what colour it is now.

import * as THREE from 'three';
import { DEG, clamp, lerp, smooth } from '../sim/vec.ts';
import { OUT } from '../sim/valley.ts';
import { night } from './paint.ts';
import { MOON_DIR } from './sky.ts';

type Rgb = readonly [number, number, number];

interface Hour {
  /** The sky, from the top to the bottom of it. */
  high: Rgb;
  mid: Rgb;
  low: Rgb;
  /** Clouds: the side of them nobody is looking at, and the side the light is on. */
  cloud: Rgb;
  lit: Rgb;
  /** The mist, away from the light and towards it, and how far round the light it glows. */
  dark: Rgb;
  glow: Rgb;
  lobe: number;
  /** What finds the edges of things, and of people. */
  rim: Rgb;
  edge: Rgb;
  /** The lamp itself, and how strong it is. */
  light: Rgb;
  power: number;
  /** What comes down off the sky and up off the ground, and how much of that. */
  above: Rgb;
  below: Rgb;
  fill: number;
  /** In water. */
  glint: Rgb;
  /** On thread. */
  thread: Rgb;
  over: Rgb;
  under: Rgb;
}

/** Exactly what it has always been, in the field. */
const NIGHT: Hour = {
  high: [0.0052, 0.0082, 0.024],
  mid: [0.0155, 0.026, 0.066],
  low: [0.026, 0.04, 0.082],
  cloud: [0.03, 0.043, 0.085],
  lit: [0.34, 0.36, 0.42],
  dark: [0.003347, 0.005182, 0.017642],
  glow: [0.107023, 0.14702, 0.291771],
  lobe: 7,
  rim: [0.2, 0.27, 0.5],
  edge: [0.4, 0.55, 1],
  light: [0.291771, 0.40724, 0.822786],
  power: 1.35,
  above: [0.072272, 0.114435, 0.341914],
  below: [0.033105, 0.017642, 0.01033],
  fill: 0.62,
  glint: [1.5, 1.4, 1.15],
  thread: [0.399, 0.494, 0.817],
  over: [0.15, 0.18, 0.3],
  under: [0.075, 0.066, 0.075],
};

const HOURS: readonly (readonly [number, Hour])[] = [
  [0, NIGHT],
  [
    0.3,
    {
      ...NIGHT,
      high: [0.0075, 0.012, 0.036],
      mid: [0.024, 0.039, 0.094],
      low: [0.05, 0.068, 0.125],
      dark: [0.009, 0.013, 0.036],
      glow: [0.1, 0.135, 0.262],
      power: 0.85,
      fill: 0.85,
    },
  ],
  // The moon is out and nothing else is up. Everything is the same blue.
  [
    0.48,
    {
      high: [0.014, 0.025, 0.074],
      mid: [0.045, 0.074, 0.165],
      low: [0.125, 0.15, 0.22],
      cloud: [0.05, 0.068, 0.13],
      lit: [0.13, 0.14, 0.2],
      dark: [0.04, 0.056, 0.108],
      glow: [0.062, 0.078, 0.128],
      lobe: 4,
      rim: [0.24, 0.32, 0.58],
      edge: [0.36, 0.48, 0.85],
      light: [0.5, 0.55, 0.8],
      power: 0,
      above: [0.13, 0.19, 0.42],
      below: [0.05, 0.04, 0.036],
      fill: 1.25,
      glint: [0.1, 0.1, 0.12],
      thread: [0.2, 0.24, 0.36],
      over: [0.2, 0.24, 0.36],
      under: [0.08, 0.075, 0.09],
    },
  ],
  // Somebody has lit a fire a long way behind the hills.
  [
    0.75,
    {
      high: [0.022, 0.042, 0.115],
      mid: [0.09, 0.115, 0.21],
      low: [0.36, 0.25, 0.235],
      cloud: [0.085, 0.09, 0.16],
      lit: [0.85, 0.36, 0.27],
      dark: [0.066, 0.08, 0.135],
      glow: [0.44, 0.27, 0.22],
      lobe: 2.6,
      rim: [0.32, 0.34, 0.52],
      edge: [0.75, 0.55, 0.6],
      light: [1, 0.6, 0.46],
      power: 0.5,
      above: [0.2, 0.25, 0.46],
      below: [0.075, 0.058, 0.05],
      fill: 1.5,
      glint: [1.2, 0.7, 0.5],
      thread: [0.55, 0.42, 0.45],
      over: [0.25, 0.27, 0.36],
      under: [0.1, 0.085, 0.09],
    },
  ],
  // And here it is.
  [
    1,
    {
      high: [0.045, 0.078, 0.175],
      mid: [0.19, 0.21, 0.3],
      low: [0.78, 0.47, 0.28],
      cloud: [0.17, 0.15, 0.21],
      lit: [1.7, 0.78, 0.36],
      dark: [0.105, 0.12, 0.17],
      glow: [1.0, 0.57, 0.3],
      lobe: 3.2,
      rim: [0.34, 0.35, 0.48],
      edge: [1.5, 0.92, 0.48],
      light: [1, 0.66, 0.42],
      power: 3.7,
      above: [0.27, 0.33, 0.55],
      below: [0.13, 0.085, 0.06],
      fill: 1.55,
      glint: [4.2, 2.5, 1.2],
      thread: [1.25, 0.8, 0.45],
      over: [0.26, 0.28, 0.36],
      under: [0.13, 0.1, 0.085],
    },
  ],
  [
    1.6,
    {
      high: [0.075, 0.13, 0.27],
      mid: [0.26, 0.32, 0.44],
      low: [0.78, 0.6, 0.42],
      cloud: [0.27, 0.26, 0.33],
      lit: [1.5, 1.0, 0.62],
      dark: [0.15, 0.175, 0.23],
      glow: [0.92, 0.66, 0.42],
      lobe: 3.6,
      rim: [0.36, 0.38, 0.5],
      edge: [1.35, 0.98, 0.62],
      light: [1, 0.74, 0.5],
      power: 4.1,
      above: [0.33, 0.41, 0.62],
      below: [0.16, 0.115, 0.08],
      fill: 1.6,
      glint: [4.2, 3.0, 1.8],
      thread: [1.25, 0.92, 0.6],
      over: [0.3, 0.33, 0.42],
      under: [0.15, 0.12, 0.1],
    },
  ],
];

/** Which way the sun comes from: straight over the bridge and in at the gate. */
export const SUN_AZ = Math.atan2(OUT.x, OUT.z);
/** Between these two, there is nothing up there to move, so that is when it is moved. */
const DARK = 0.48;

export interface Daylight {
  /** Towards the light. */
  dir: THREE.Vector3;
  color: THREE.Color;
  power: number;
  above: THREE.Color;
  below: THREE.Color;
  fill: number;
}

const out: Daylight = { dir: new THREE.Vector3(), color: new THREE.Color(), power: 0, above: new THREE.Color(), below: new THREE.Color(), fill: 0 };

/** Makes it so late, or so early, and says what the lamps should be doing about it. */
export function daybreak(day: number): Daylight {
  const d = clamp(day, 0, (HOURS.at(-1) as (typeof HOURS)[number])[0]);
  let k = 1;
  while (k < HOURS.length - 1 && (HOURS[k] as (typeof HOURS)[number])[0] < d) k++;
  const [at0, a] = HOURS[k - 1] as (typeof HOURS)[number];
  const [at1, b] = HOURS[k] as (typeof HOURS)[number];
  const t = clamp((d - at0) / (at1 - at0), 0, 1);
  const mix = (into: THREE.Color, x: Rgb, y: Rgb): THREE.Color => into.setRGB(lerp(x[0], y[0], t), lerp(x[1], y[1], t), lerp(x[2], y[2], t));
  mix(night.uHigh.value, a.high, b.high);
  mix(night.uMid.value, a.mid, b.mid);
  mix(night.uLow.value, a.low, b.low);
  mix(night.uCloud.value, a.cloud, b.cloud);
  mix(night.uLit.value, a.lit, b.lit);
  mix(night.uAirDark.value, a.dark, b.dark);
  mix(night.uAirMoon.value, a.glow, b.glow);
  mix(night.uRim.value, a.rim, b.rim);
  mix(night.uEdge.value, a.edge, b.edge);
  mix(night.uGlint.value, a.glint, b.glint);
  mix(night.uThread.value, a.thread, b.thread);
  mix(night.uOver.value, a.over, b.over);
  mix(night.uUnder.value, a.under, b.under);
  night.uLobe.value = lerp(a.lobe, b.lobe, t);
  night.uDay.value = d;
  const sun = d > DARK;
  // It is drawn where it can be seen over the hill, and shines from lower down, so that everybody has a shadow worth having.
  const seen = lerp(5.4, 10.6, smooth((day - 0.8) / 0.55)) * DEG;
  night.uSunAt.value.set(Math.sin(SUN_AZ) * Math.cos(seen), Math.sin(seen), Math.cos(SUN_AZ) * Math.cos(seen));
  night.uMoonDir.value.copy(sun ? night.uSunAt.value : MOON_DIR);
  if (sun) {
    const el = lerp(4.3, 11, clamp((day - 1) / 1.1, 0, 1)) * DEG;
    out.dir.set(Math.sin(SUN_AZ) * Math.cos(el), Math.sin(el), Math.cos(SUN_AZ) * Math.cos(el));
  } else {
    const el = 25 * DEG;
    const az = Math.atan2(MOON_DIR.x, MOON_DIR.z);
    out.dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  }
  mix(out.color, a.light, b.light);
  // The moon goes down before anything else comes up.
  out.power = a.power * (1 - t) + b.power * t;
  mix(out.above, a.above, b.above);
  mix(out.below, a.below, b.below);
  out.fill = lerp(a.fill, b.fill, t);
  return out;
}
