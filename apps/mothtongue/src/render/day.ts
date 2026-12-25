// What time it is. There is one lamp for the whole sky and it belongs to the moon until the small hours, when
// it is put out, carried round to the other side, and lit again as the sun. Everything else that knows what
// colour the night is, is told what colour it is now.

import * as THREE from 'three';
import { DEG, clamp, lerp, smooth } from '../sim/vec.ts';
import { SUNSET } from '../sim/hill.ts';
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

const EARLY: Hour = {
  ...NIGHT,
  high: [0.0075, 0.012, 0.036],
  mid: [0.024, 0.039, 0.094],
  low: [0.05, 0.068, 0.125],
  dark: [0.009, 0.013, 0.036],
  glow: [0.1, 0.135, 0.262],
  power: 0.85,
  fill: 0.85,
};
/** The moon is out and nothing else is up. Everything is the same blue. */
const BLUE: Hour = {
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
};

/** Midnight is nought. What comes before it is the evening before, going backwards. */
const HOURS: readonly (readonly [number, Hour])[] = [
  // The last of a fine day, and a hill with the whole of it on one side.
  [
    -2,
    {
      high: [0.066, 0.112, 0.215],
      mid: [0.3, 0.285, 0.3],
      low: [1.02, 0.63, 0.33],
      cloud: [0.31, 0.215, 0.215],
      lit: [1.95, 1.0, 0.46],
      dark: [0.165, 0.15, 0.165],
      glow: [1.12, 0.68, 0.35],
      lobe: 3,
      rim: [0.36, 0.32, 0.38],
      edge: [1.5, 0.95, 0.5],
      light: [1, 0.63, 0.35],
      power: 4.3,
      above: [0.36, 0.37, 0.48],
      below: [0.2, 0.135, 0.085],
      fill: 2.35,
      glint: [4.4, 2.8, 1.3],
      thread: [1.3, 0.86, 0.46],
      over: [0.31, 0.3, 0.36],
      under: [0.155, 0.115, 0.085],
    },
  ],
  // Right down on the water, and as red as it gets.
  [
    -1.5,
    {
      high: [0.04, 0.054, 0.128],
      mid: [0.25, 0.165, 0.2],
      low: [1.12, 0.46, 0.21],
      cloud: [0.22, 0.12, 0.145],
      lit: [2.1, 0.7, 0.27],
      dark: [0.115, 0.1, 0.135],
      glow: [1.25, 0.54, 0.23],
      lobe: 2.7,
      rim: [0.34, 0.26, 0.36],
      edge: [1.7, 0.8, 0.36],
      light: [1, 0.5, 0.25],
      power: 3.5,
      above: [0.25, 0.25, 0.41],
      below: [0.135, 0.082, 0.056],
      fill: 1.45,
      glint: [5.0, 2.3, 0.85],
      thread: [1.35, 0.7, 0.34],
      over: [0.27, 0.25, 0.33],
      under: [0.13, 0.094, 0.078],
    },
  ],
  // Going, and gone.
  [
    -1.12,
    {
      high: [0.027, 0.039, 0.1],
      mid: [0.15, 0.108, 0.165],
      low: [0.86, 0.33, 0.18],
      cloud: [0.125, 0.078, 0.115],
      lit: [1.5, 0.44, 0.22],
      dark: [0.075, 0.072, 0.112],
      glow: [0.82, 0.34, 0.19],
      lobe: 2.4,
      rim: [0.29, 0.26, 0.4],
      edge: [1.1, 0.55, 0.42],
      light: [1, 0.45, 0.27],
      power: 0.9,
      above: [0.2, 0.21, 0.4],
      below: [0.095, 0.064, 0.052],
      fill: 1.45,
      glint: [2.2, 0.95, 0.5],
      thread: [0.8, 0.46, 0.36],
      over: [0.24, 0.24, 0.34],
      under: [0.105, 0.085, 0.085],
    },
  ],
  [
    -0.95,
    {
      high: [0.02, 0.031, 0.086],
      mid: [0.1, 0.085, 0.15],
      low: [0.56, 0.25, 0.175],
      cloud: [0.085, 0.065, 0.11],
      lit: [0.9, 0.3, 0.2],
      dark: [0.057, 0.061, 0.104],
      glow: [0.5, 0.235, 0.17],
      lobe: 2.2,
      rim: [0.27, 0.27, 0.45],
      edge: [0.75, 0.47, 0.5],
      light: [0.9, 0.48, 0.38],
      power: 0.2,
      above: [0.17, 0.2, 0.41],
      below: [0.075, 0.055, 0.048],
      fill: 1.4,
      glint: [0.9, 0.45, 0.32],
      thread: [0.5, 0.35, 0.37],
      over: [0.22, 0.235, 0.35],
      under: [0.095, 0.08, 0.087],
    },
  ],
  [-0.48, BLUE],
  [-0.3, EARLY],
  [0, NIGHT],
  [0.3, EARLY],
  [0.48, BLUE],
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
      above: [0.24, 0.29, 0.5],
      below: [0.1, 0.076, 0.064],
      fill: 2.15,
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
      above: [0.28, 0.34, 0.55],
      below: [0.13, 0.088, 0.064],
      fill: 1.8,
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
/** And where it had gone, the evening before: down behind the far bank of another river. */
const SET_AZ = Math.atan2(SUNSET.x, SUNSET.z);
/** How far up it is by then, for looking at and for shining. */
const DOWN = [[-2, 12, 14], [-1.5, 3.7, 5.2], [-1.12, 0.2, 3.2], [-0.95, -2, 3], [-0.48, -9, 3]] as const;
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
  const d = clamp(day, (HOURS[0] as (typeof HOURS)[number])[0], (HOURS.at(-1) as (typeof HOURS)[number])[0]);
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
  // How light it is, whichever end of the night this is.
  night.uDay.value = Math.abs(d);
  const sun = Math.abs(d) > DARK;
  const az = d < 0 ? SET_AZ : SUN_AZ;
  // It is drawn where it can be seen over the hill, and shines from lower down, so that everybody has a shadow worth having.
  const later = smooth((day - 1.9) / 1.2);
  let seen = (lerp(5.4, 10.6, smooth((day - 0.8) / 0.55)) + 7 * later) * DEG;
  let shines = (lerp(4.3, 11, clamp((day - 1) / 1.1, 0, 1)) + 7 * later) * DEG;
  if (d < 0) {
    let i = 1;
    while (i < DOWN.length - 1 && (DOWN[i] as (typeof DOWN)[number])[0] < d) i++;
    const [u, v] = [DOWN[i - 1], DOWN[i]] as [(typeof DOWN)[number], (typeof DOWN)[number]];
    const n = clamp((d - u[0]) / (v[0] - u[0]), 0, 1);
    seen = lerp(u[1], v[1], n) * DEG;
    shines = lerp(u[2], v[2], n) * DEG;
  }
  night.uSunAt.value.set(Math.sin(az) * Math.cos(seen), Math.sin(seen), Math.cos(az) * Math.cos(seen));
  night.uMoonDir.value.copy(sun ? night.uSunAt.value : MOON_DIR);
  if (sun) {
    out.dir.set(Math.sin(az) * Math.cos(shines), Math.sin(shines), Math.cos(az) * Math.cos(shines));
  } else {
    const el = 25 * DEG;
    const at = Math.atan2(MOON_DIR.x, MOON_DIR.z);
    out.dir.set(Math.sin(at) * Math.cos(el), Math.sin(el), Math.cos(at) * Math.cos(el));
  }
  mix(out.color, a.light, b.light);
  // The moon goes down before anything else comes up.
  out.power = a.power * (1 - t) + b.power * t;
  mix(out.above, a.above, b.above);
  mix(out.below, a.below, b.below);
  out.fill = lerp(a.fill, b.fill, t);
  return out;
}
