import { Rng } from '../core/rng.ts';
import type { Surface } from '../sim/types.ts';
import { RATE, Sketch, hit, swell } from './dsp.ts';

export interface SoundSpec {
  seconds: number;
  /** Loudness relative to the rest of the game. */
  gain: number;
  variants: number;
  loop?: boolean;
  draw(s: Sketch): void;
}

const one = (seconds: number, gain: number, draw: (s: Sketch) => void, variants = 1): SoundSpec => ({ seconds, gain, variants, draw });
const flat = (): number => 1;

const step = (gain: number, draw: (s: Sketch) => void): SoundSpec => one(0.2, gain, draw, 4);

/** The whole sound library. Every entry is drawn from noise, sines, plucks and paper crackle. */
export const SOUNDS = {
  // ---- weapons
  shotBand: one(0.42, 0.62, (s) => {
    s.pluck(0, 178 * (1 + s.rng.signed() * 0.02), 0.34, 0.85, 0.16, 0.9, 0.4)
      .pluck(0.004, 267, 0.4, 0.95, 0.07, 0.45, 0.2)
      .tone(0, 190, 62, 0.02, hit(0.001, 0.05), 0.85, 0.2)
      .noise(0, 0.05, 'high', 2600, 0.8, hit(0.0004, 0.006), 0.75)
      .noise(0.01, 0.16, 'band', 1400, 1.2, hit(0.004, 0.03), 0.28).drive(1.9);
  }, 4),
  shotStapler: one(0.17, 0.46, (s) => {
    const k = 1 + s.rng.signed() * 0.03;
    s.noise(0, 0.03, 'high', 1800, 0.7, hit(0.0003, 0.004), 0.9)
      .ring(0, [[2130 * k, 0.32, 0.012], [3370 * k, 0.26, 0.009], [5210 * k, 0.15, 0.006]], 0.8)
      .tone(0, 260, 105, 0.012, hit(0.0008, 0.026), 0.9, 0.12)
      .noise(0.019, 0.03, 'band', 3100, 1.5, hit(0.0004, 0.005), 0.55)
      .ring(0.019, [[1780 * k, 0.2, 0.014], [2890 * k, 0.16, 0.01]], 0.55).drive(1.6);
  }, 4),
  shotPunch: one(0.85, 0.95, (s) => {
    s.tone(0, 210, 44, 0.035, hit(0.001, 0.11), 1.25, 0.6)
      .noise(0, 0.4, 'low', (t) => 5200 * Math.exp(-t / 0.05) + 380, 0.8, hit(0.0006, 0.07), 1.15)
      .ring(0.002, [[412, 0.4, 0.05], [903, 0.32, 0.034], [1540, 0.2, 0.02]], 0.7)
      .noise(0, 0.02, 'high', 3000, 0.7, hit(0.0003, 0.003), 0.8)
      .crackle(0.06, 0.75, (t) => 950 * Math.exp(-t / 0.25), 1.05, hit(0.03, 0.26), 0.55).drive(2.1);
  }, 3),
  shotCompass: one(1.5, 0.92, (s) => {
    s.noise(0, 0.05, 'high', 2200, 0.7, hit(0.0002, 0.006), 1.3)
      .tone(0, 2300, 260, 0.018, hit(0.0004, 0.03), 0.65, 0.3)
      .tone(0, 150, 52, 0.03, hit(0.001, 0.09), 0.95, 0.5)
      .noise(0.004, 1.3, 'band', (t) => 700 + 3800 * Math.exp(-t / 0.13), 1.1, hit(0.006, 0.24), 0.62)
      .ring(0.002, [[3140, 0.1, 0.22], [4720, 0.06, 0.16], [6310, 0.035, 0.12]], 0.9).drive(1.7);
  }, 3),
  shotWax: one(0.8, 0.88, (s) => {
    s.tone(0, 78, 128, 0.05, hit(0.006, 0.12), 1.2, 0.6)
      .tone(0, 156, 236, 0.05, hit(0.006, 0.06), 0.4, 0.3)
      .noise(0, 0.4, 'low', (t) => 420 + 1500 * Math.exp(-t / 0.06), 2.2, hit(0.004, 0.09), 0.9)
      .noise(0.05, 0.6, 'band', (t) => 900 - t * 700, 0.9, hit(0.05, 0.17), 0.2)
      .tone(0.09, 420, 640, 0.03, hit(0.004, 0.02), 0.12, 0.1).drive(1.6);
  }, 3),
  explosion: one(2.1, 1.15, (s) => {
    s.tone(0, 118, 31, 0.09, hit(0.002, 0.34), 1.5, 1.8)
      .noise(0, 1.7, 'low', (t) => 3400 * Math.exp(-t / 0.13) + 190, 0.8, hit(0.001, 0.3), 1.4)
      .noise(0, 0.05, 'high', 1500, 0.7, hit(0.0003, 0.008), 0.9)
      .crackle(0.05, 1.9, (t) => 1500 * Math.exp(-t / 0.55), 0.8, hit(0.02, 0.6), 0.75).drive(2.3);
  }, 2),
  pumpPunch: one(0.42, 0.42, (s) => {
    s.noise(0, 0.05, 'band', 900, 2, hit(0.001, 0.012), 0.8).ring(0, [[520, 0.5, 0.03], [1130, 0.3, 0.02]], 0.7)
      .noise(0.03, 0.16, 'band', 2300, 1.4, swell(0.04, 0.05, 0.06), 0.12)
      .noise(0.22, 0.05, 'band', 1250, 2, hit(0.0006, 0.012), 1).ring(0.22, [[660, 0.6, 0.035], [1480, 0.35, 0.02]], 0.8);
  }),
  boltCompass: one(0.75, 0.34, (s) => {
    for (const [t, f] of [[0, 1900], [0.17, 1500], [0.42, 1650], [0.55, 2100]] as const) s.noise(t, 0.03, 'band', f, 3, hit(0.0004, 0.006), 0.8).ring(t, [[f * 1.36, 0.4, 0.03], [f * 2.1, 0.22, 0.018]], 0.6);
    s.noise(0.18, 0.24, 'band', 3400, 2, swell(0.08, 0.08, 0.06), 0.08);
  }),
  dry: one(0.09, 0.32, (s) => { s.noise(0, 0.02, 'band', 2400, 3, hit(0.0003, 0.004), 1).ring(0, [[1250, 0.5, 0.012]], 0.8); }),
  magOut: one(0.24, 0.32, (s) => { s.noise(0, 0.03, 'band', 1500, 2, hit(0.0006, 0.007), 0.8).ring(0, [[760, 0.4, 0.02]], 0.7).crackle(0.02, 0.2, 700, 0.8, hit(0.02, 0.07), 0.7); }, 2),
  magIn: one(0.2, 0.42, (s) => { s.tone(0, 230, 120, 0.02, hit(0.0008, 0.03), 0.8, 0.15).noise(0, 0.04, 'band', 1900, 2, hit(0.0004, 0.009), 1).ring(0.012, [[930, 0.45, 0.022], [2050, 0.25, 0.014]], 0.8); }, 2),
  rack: one(0.26, 0.4, (s) => {
    s.noise(0, 0.03, 'band', 2100, 2.4, hit(0.0004, 0.007), 0.8).noise(0.015, 0.08, 'band', 3000, 1.2, swell(0.02, 0.03, 0.03), 0.14)
      .noise(0.105, 0.04, 'band', 1600, 2, hit(0.0003, 0.01), 1.1).ring(0.105, [[1180, 0.5, 0.025], [2630, 0.28, 0.015]], 0.9);
  }, 2),
  equip: one(0.26, 0.34, (s) => { s.crackle(0, 0.2, (t) => 2600 * (1 - t * 4), 1, swell(0.03, 0.05, 0.1), 0.9).noise(0.1, 0.05, 'band', 1700, 1.6, hit(0.0008, 0.011), 0.7).tone(0.1, 260, 150, 0.02, hit(0.001, 0.02), 0.5, 0.1); }, 3),
  whiz: one(0.34, 0.5, (s) => { s.noise(0, 0.34, 'band', (t) => 3300 * Math.exp(-t / 0.12) + 700, 3.4, swell(0.05, 0.02, 0.24), 1); }, 3),

  // ---- impacts, by what was hit
  hitPaper: one(0.16, 0.34, (s) => { s.noise(0, 0.05, 'band', 1300, 1, hit(0.0005, 0.011), 1).crackle(0.002, 0.14, 1500, 0.9, hit(0.002, 0.035), 0.9); }, 4),
  hitCard: one(0.17, 0.4, (s) => { s.tone(0, 240, 130, 0.02, hit(0.0006, 0.026), 1, 0.14).noise(0, 0.05, 'band', 700, 1.4, hit(0.0005, 0.013), 0.9).crackle(0.004, 0.1, 700, 0.7, hit(0.002, 0.03), 0.6); }, 4),
  hitGrass: one(0.18, 0.3, (s) => { s.noise(0, 0.14, 'band', 2300, 0.8, hit(0.003, 0.03), 0.8).crackle(0, 0.15, 900, 0.7, hit(0.002, 0.04), 0.5); }, 3),
  hitFoil: one(0.3, 0.34, (s) => { const k = 1 + s.rng.signed() * 0.08; s.ring(0, [[2480 * k, 0.4, 0.05], [3920 * k, 0.35, 0.04], [5870 * k, 0.2, 0.03]], 0.9).noise(0, 0.02, 'high', 3000, 0.8, hit(0.0003, 0.004), 0.7).crackle(0.01, 0.16, 1200, 1.4, hit(0.004, 0.05), 0.5); }, 4),
  hitVellum: one(0.16, 0.3, (s) => { s.tone(0, 420, 260, 0.02, hit(0.0008, 0.02), 0.6, 0.1).crackle(0, 0.14, 1300, 1.25, hit(0.002, 0.03), 0.8); }, 3),

  // ---- what your shots did, heard at the ear
  markBody: one(0.07, 0.36, (s) => { s.tone(0, 940, 720, 0.01, hit(0.0006, 0.012), 0.8, 0.06).noise(0, 0.02, 'band', 2600, 1.5, hit(0.0004, 0.004), 0.6); }, 2),
  markLaminate: one(0.12, 0.34, (s) => { s.ring(0, [[2350, 0.5, 0.018], [3700, 0.35, 0.013]], 0.9).noise(0, 0.02, 'high', 3500, 0.8, hit(0.0003, 0.003), 0.4); }, 2),
  markHead: one(0.42, 0.42, (s) => { s.ring(0, [[1568, 0.6, 0.07], [2352, 0.42, 0.055], [4186, 0.18, 0.03]], 0.9).noise(0, 0.02, 'high', 2600, 0.8, hit(0.0003, 0.003), 0.5); }),
  markBreak: one(0.6, 0.5, (s) => { s.noise(0, 0.05, 'high', 2000, 0.7, hit(0.0003, 0.008), 1).crackle(0, 0.5, (t) => 2600 * Math.exp(-t / 0.12), 1.6, hit(0.001, 0.13), 1.2).ring(0.004, [[2960, 0.35, 0.09], [4430, 0.25, 0.07], [5620, 0.2, 0.05]], 0.7); }),
  markDefeat: one(0.95, 0.56, (s) => {
    s.noise(0, 0.3, 'band', (t) => 1100 + 5200 * t / 0.3, 1.4, swell(0.05, 0.1, 0.12), 0.45).crackle(0, 0.34, 5200, 1.1, swell(0.04, 0.15, 0.13), 1)
      .ring(0.1, [[784, 0.5, 0.16], [1176, 0.4, 0.14], [1568, 0.25, 0.1]], 0.8).tone(0.0, 170, 60, 0.05, hit(0.002, 0.09), 0.8, 0.4);
  }),
  hurt: one(0.3, 0.6, (s) => { s.tone(0, 170, 70, 0.03, hit(0.001, 0.055), 1.1, 0.25).noise(0, 0.1, 'low', 900, 0.8, hit(0.001, 0.02), 0.7).crackle(0.005, 0.26, 1900, 0.8, hit(0.004, 0.06), 0.8).drive(1.4); }, 3),
  hurtLaminate: one(0.24, 0.5, (s) => { s.tone(0, 240, 130, 0.03, hit(0.001, 0.035), 0.7, 0.2).ring(0, [[1730, 0.4, 0.03], [2810, 0.3, 0.02]], 0.7).crackle(0.002, 0.18, 1100, 1.5, hit(0.002, 0.045), 0.6); }, 3),

  // ---- movement
  stepPaper: step(0.24, (s) => { s.tone(0, 130, 75, 0.02, hit(0.002, 0.022), 0.6, 0.1).noise(0, 0.08, 'band', 1100, 0.8, hit(0.003, 0.014), 0.35).crackle(0.004, 0.13, 900, 0.75, hit(0.006, 0.032), 0.7); }),
  stepCard: step(0.3, (s) => { const k = 1 + s.rng.signed() * 0.08; s.tone(0, 185 * k, 122 * k, 0.02, hit(0.0012, 0.032), 1, 0.15).noise(0, 0.05, 'band', 620, 1.6, hit(0.001, 0.012), 0.6).crackle(0.004, 0.08, 400, 0.7, hit(0.004, 0.02), 0.35); }),
  stepGrass: step(0.22, (s) => { s.noise(0, 0.17, 'band', (t) => 1900 + 2600 * t / 0.17, 0.8, swell(0.03, 0.02, 0.1), 0.55).crackle(0, 0.16, 1300, 0.85, swell(0.03, 0.03, 0.09), 0.55).tone(0, 105, 70, 0.02, hit(0.004, 0.02), 0.4, 0.1); }),
  stepFoil: step(0.24, (s) => { s.crackle(0, 0.16, 2100, 1.6, hit(0.004, 0.04), 0.9).tone(0, 150, 90, 0.02, hit(0.002, 0.02), 0.5, 0.1); }),
  stepVellum: step(0.2, (s) => { s.noise(0, 0.12, 'band', 2700, 1.2, swell(0.02, 0.01, 0.07), 0.4).crackle(0, 0.12, 700, 1.2, hit(0.004, 0.03), 0.5).tone(0, 120, 80, 0.02, hit(0.002, 0.02), 0.5, 0.1); }),
  stepInk: one(0.34, 0.4, (s) => { s.noise(0, 0.3, 'band', (t) => 520 + 900 * Math.exp(-t / 0.06), 1.8, swell(0.03, 0.03, 0.2), 0.8); for (let i = 0; i < 4; i++) s.tone(0.03 + s.rng.next() * 0.16, 380 + s.rng.next() * 500, 900 + s.rng.next() * 500, 0.03, hit(0.003, 0.014), 0.25, 0.08); }, 3),
  jump: one(0.24, 0.24, (s) => { s.noise(0, 0.2, 'band', (t) => 700 + 2200 * t / 0.2, 1, swell(0.05, 0.03, 0.12), 0.5).crackle(0, 0.16, 900, 0.9, swell(0.02, 0.04, 0.08), 0.5); }, 2),
  land: one(0.32, 0.55, (s) => { s.tone(0, 140, 48, 0.03, hit(0.0015, 0.055), 1.2, 0.3).noise(0, 0.1, 'low', 700, 0.8, hit(0.001, 0.02), 0.6).crackle(0.004, 0.22, 1300, 0.7, hit(0.004, 0.05), 0.6); }, 3),
  slide: one(0.85, 0.36, (s) => { s.noise(0, 0.85, 'band', (t) => 2700 - 1700 * t, 0.9, swell(0.04, 0.3, 0.5), 0.6).crackle(0, 0.8, 1300, 0.8, swell(0.03, 0.3, 0.45), 0.55); }, 2),
  mantle: one(0.38, 0.4, (s) => { s.tone(0, 170, 95, 0.02, hit(0.001, 0.035), 0.9, 0.2).noise(0, 0.04, 'band', 900, 1.2, hit(0.001, 0.012), 0.6).crackle(0.06, 0.3, 1500, 0.8, swell(0.08, 0.08, 0.12), 0.7); }, 2),
  glideOpen: one(0.5, 0.52, (s) => {
    // Three quick folds, then the wings catch the air.
    [0, 0.05, 0.1].forEach((t, i) => s.noise(t, 0.04, 'band', 1500 + i * 500, 1.6, hit(0.0006, 0.009), 0.7).crackle(t, 0.05, 2600, 1, hit(0.002, 0.014), 0.8));
    s.noise(0.13, 0.36, 'band', (t) => 420 + 1500 * Math.exp(-t / 0.1), 1, swell(0.03, 0.05, 0.26), 0.8).tone(0.14, 150, 88, 0.05, hit(0.004, 0.06), 0.6, 0.2);
  }, 2),
  glideClose: one(0.3, 0.4, (s) => { s.crackle(0, 0.24, (t) => 3400 * (1 - t * 3.4), 0.95, swell(0.02, 0.08, 0.12), 0.9).noise(0.03, 0.05, 'band', 1300, 1.5, hit(0.0008, 0.012), 0.7); }, 2),
  splash: one(0.85, 0.6, (s) => { s.noise(0, 0.7, 'low', (t) => 2600 * Math.exp(-t / 0.12) + 380, 1, hit(0.006, 0.16), 1).tone(0, 210, 80, 0.06, hit(0.003, 0.08), 0.7, 0.3); for (let i = 0; i < 9; i++) s.tone(0.08 + s.rng.next() * 0.5, 500 + s.rng.next() * 900, 1100 + s.rng.next() * 900, 0.04, hit(0.003, 0.016), 0.16, 0.08); }, 2),
  unfold: one(1.0, 0.6, (s) => {
    for (let i = 0; i < 5; i++) s.crackle(i * 0.12, 0.13, 3800, 0.85 + i * 0.06, swell(0.02, 0.03, 0.06), 0.9).noise(i * 0.12, 0.03, 'band', 1100 + i * 180, 1.5, hit(0.0008, 0.01), 0.5);
    s.noise(0.62, 0.34, 'band', (t) => 900 - 900 * t, 0.8, swell(0.1, 0.05, 0.18), 0.5);
  }, 2),
  refold: one(0.6, 0.5, (s) => { for (let i = 0; i < 5; i++) s.noise(i * 0.08, 0.04, 'band', 1200 + i * 330, 1.8, hit(0.0006, 0.01), 0.8).crackle(i * 0.08, 0.07, 2800, 0.9 + i * 0.1, hit(0.004, 0.02), 0.7); s.ring(0.42, [[1046, 0.35, 0.05], [1568, 0.25, 0.04]], 0.6); }, 2),

  // ---- folding: four quick creases and a snap, in the voice of the paper
  foldCard: one(0.34, 0.5, (s) => { for (let i = 0; i < 4; i++) s.noise(i * 0.034, 0.03, 'band', 620 + i * 190, 1.6, hit(0.0006, 0.009), 0.8).crackle(i * 0.034, 0.04, 1500, 0.75, hit(0.002, 0.012), 0.6); s.tone(0.15, 210, 118, 0.02, hit(0.001, 0.034), 1.05, 0.16).noise(0.15, 0.05, 'band', 980, 1.3, hit(0.0005, 0.012), 0.9); }, 4),
  foldFoil: one(0.46, 0.44, (s) => { for (let i = 0; i < 5; i++) s.crackle(i * 0.036, 0.05, 3600, 1.6, hit(0.002, 0.014), 0.9); const k = 1 + s.rng.signed() * 0.05; s.ring(0.19, [[1420 * k, 0.4, 0.06], [2310 * k, 0.34, 0.05], [3890 * k, 0.2, 0.035]], 0.7).tone(0.19, 170, 96, 0.02, hit(0.001, 0.04), 0.9, 0.2).crackle(0.2, 0.2, 1400, 1.7, hit(0.004, 0.06), 0.5); }, 4),
  foldVellum: one(0.3, 0.42, (s) => { for (let i = 0; i < 4; i++) s.noise(i * 0.028, 0.03, 'band', 2100 + i * 420, 1.4, hit(0.0008, 0.008), 0.5).crackle(i * 0.028, 0.03, 1900, 1.25, hit(0.002, 0.01), 0.7); s.tone(0.13, 460, 300, 0.02, hit(0.001, 0.022), 0.6, 0.1).noise(0.13, 0.12, 'band', 3000, 1, swell(0.01, 0.01, 0.09), 0.3); }, 4),
  snip: one(0.4, 0.5, (s) => { s.noise(0, 0.11, 'band', (t) => 2600 + 9000 * t, 1.6, swell(0.02, 0.05, 0.04), 0.6).crackle(0, 0.12, 5200, 1.25, swell(0.02, 0.05, 0.05), 0.9); for (let i = 0; i < 2; i++) s.noise(0.15 + i * 0.05, 0.04, 'band', 900 + i * 420, 1.6, hit(0.0006, 0.01), 0.9).tone(0.15 + i * 0.05, 240, 150, 0.02, hit(0.001, 0.022), 0.6, 0.1); }, 3),
  tear: one(0.75, 0.62, (s) => { s.crackle(0, 0.5, (t) => 6200 * Math.exp(-t / 0.16), 1.05, hit(0.004, 0.14), 1.2).noise(0, 0.42, 'band', (t) => 1500 + 2600 * Math.exp(-t / 0.08), 1, hit(0.003, 0.1), 0.85).tone(0, 160, 62, 0.04, hit(0.002, 0.07), 0.95, 0.3); }, 3),
  creak: one(0.6, 0.42, (s) => { for (let i = 0; i < 9; i++) s.tone(i * 0.05 + s.rng.next() * 0.02, 260 - i * 13, 205 - i * 11, 0.02, hit(0.004, 0.018), 0.4, 0.06); s.crackle(0, 0.5, (t) => 500 + 1700 * t, 0.8, swell(0.1, 0.2, 0.2), 0.7); }, 2),
  tumble: one(0.95, 0.5, (s) => { s.noise(0, 0.6, 'band', (t) => 1500 - 1500 * t, 0.8, swell(0.12, 0.1, 0.34), 0.5).crackle(0.05, 0.8, (t) => 1900 * Math.exp(-t / 0.4), 0.75, swell(0.1, 0.2, 0.4), 0.8).tone(0.5, 128, 55, 0.04, hit(0.002, 0.08), 0.9, 0.3); }, 3),
  refuse: one(0.13, 0.34, (s) => { s.tone(0, 190, 150, 0.02, hit(0.001, 0.02), 0.8, 0.09).noise(0, 0.03, 'band', 700, 1.6, hit(0.0006, 0.008), 0.7).tone(0.055, 160, 128, 0.02, hit(0.001, 0.02), 0.7, 0.07); }),
  hitPiece: one(0.1, 0.26, (s) => { s.noise(0, 0.05, 'band', 1700, 1.3, hit(0.0005, 0.01), 0.8).crackle(0, 0.08, 2100, 0.9, hit(0.001, 0.02), 0.8); }, 3),

  // ---- fire, ink and wind
  catch: one(0.7, 0.5, (s) => { s.noise(0, 0.6, 'low', (t) => 300 + 1900 * Math.exp(-((t - 0.12) ** 2) / 0.012), 0.9, swell(0.09, 0.06, 0.4), 1.1).crackle(0.04, 0.6, (t) => 1500 * Math.exp(-t / 0.3), 1.15, swell(0.05, 0.1, 0.4), 0.8); }, 3),
  match: one(0.75, 0.5, (s) => { s.noise(0, 0.16, 'band', (t) => 2300 + 9000 * t, 1.3, swell(0.02, 0.08, 0.05), 0.75).crackle(0, 0.16, 5200, 1.3, swell(0.02, 0.08, 0.05), 0.8).noise(0.14, 0.55, 'band', (t) => 700 + 3600 * Math.exp(-t / 0.06), 0.8, swell(0.02, 0.05, 0.4), 0.9); }),
  hiss: one(0.9, 0.34, (s) => { s.noise(0, 0.85, 'high', (t) => 5200 - 2600 * t, 0.7, hit(0.012, 0.2), 0.7).noise(0, 0.5, 'band', 1500, 0.8, hit(0.01, 0.09), 0.4).crackle(0, 0.5, 380, 1.4, hit(0.01, 0.16), 0.5); }, 2),
  soak: one(0.55, 0.4, (s) => { s.noise(0, 0.5, 'low', (t) => 900 * Math.exp(-t / 0.2) + 260, 1.4, swell(0.05, 0.06, 0.34), 0.9); for (let i = 0; i < 5; i++) s.tone(0.03 + s.rng.next() * 0.3, 260 + s.rng.next() * 300, 560 + s.rng.next() * 320, 0.04, hit(0.004, 0.02), 0.24, 0.1); }, 2),
  gust: one(0.62, 0.62, (s) => {
    // The leaves clap open, then the air goes past.
    s.crackle(0, 0.07, 3600, 0.85, hit(0.002, 0.02), 1).tone(0, 170, 74, 0.03, hit(0.002, 0.05), 0.9, 0.22)
      .noise(0.02, 0.56, 'band', (t) => 380 + 1700 * Math.exp(-((t - 0.1) ** 2) / 0.008), 0.9, swell(0.05, 0.05, 0.4), 1.25);
  }, 3),
  stamp: one(0.42, 0.55, (s) => { s.tone(0, 150, 52, 0.03, hit(0.0012, 0.06), 1.2, 0.3).noise(0, 0.05, 'band', 620, 1.1, hit(0.0008, 0.014), 0.9).noise(0.05, 0.34, 'low', (t) => 1500 - 2600 * t, 1.1, swell(0.06, 0.05, 0.2), 0.4); }),
  veer: one(1.7, 0.4, (s) => { s.noise(0, 1.7, 'band', (t) => 340 + 900 * Math.exp(-((t - 0.7) ** 2) / 0.12), 1.3, swell(0.6, 0.15, 0.85), 1); }),
  tideCall: one(2.4, 0.46, (s) => { for (const [k, g] of [[1, 0.6], [1.5, 0.3], [2.01, 0.22]] as const) s.tone(0, 98 * k, 92 * k, 1.2, swell(0.35, 0.5, 1.3), g, 2.3); s.noise(0, 2.3, 'low', (t) => 260 + 260 * t, 0.9, swell(0.9, 0.3, 1), 0.5); }),

  // ---- yard
  spring: one(0.6, 0.5, (s) => { s.tone(0, 150, 420, 0.09, hit(0.002, 0.13), 0.9, 0.5).tone(0.02, 300, 760, 0.1, hit(0.002, 0.08), 0.3, 0.4).crackle(0, 0.3, 2400, 1, hit(0.004, 0.07), 0.9).noise(0, 0.05, 'band', 1200, 1.2, hit(0.0006, 0.012), 0.7); }, 2),
  envelope: one(0.95, 0.6, (s) => { s.crackle(0, 0.42, (t) => 5200 * Math.exp(-t / 0.2) + 500, 1.2, hit(0.006, 0.15), 1.1).noise(0, 0.36, 'band', (t) => 1100 + 5200 * t, 1.2, swell(0.03, 0.16, 0.16), 0.6); for (let i = 0; i < 4; i++) s.noise(0.4 + i * 0.07, 0.04, 'band', 1700 - i * 160, 1.5, hit(0.0006, 0.011), 0.6); s.ring(0.42, [[1318, 0.34, 0.12], [1976, 0.2, 0.09]], 0.6); }, 2),
  pick: one(0.22, 0.36, (s) => { s.crackle(0, 0.12, 2300, 1, hit(0.002, 0.03), 0.8).noise(0, 0.03, 'band', 1900, 1.6, hit(0.0005, 0.008), 0.7).ring(0.03, [[1244, 0.32, 0.03], [1866, 0.16, 0.022]], 0.6); }, 3),
  sleeve: one(1.7, 0.4, (s) => { s.noise(0, 1.6, 'band', (t) => 2400 + 900 * Math.sin(t * 5), 1.2, swell(0.2, 0.9, 0.4), 0.45).crackle(0, 1.6, (t) => 700 + 900 * t, 1.5, swell(0.1, 1, 0.4), 0.8); }),
  paste: one(2.6, 0.36, (s) => { for (let i = 0; i < 5; i++) s.noise(i * 0.52, 0.34, 'low', (t) => 900 + 500 * Math.sin(t * 16), 1.3, swell(0.08, 0.08, 0.16), 0.7).tone(i * 0.52 + 0.04, 210, 150, 0.06, swell(0.03, 0.03, 0.1), 0.22, 0.2); s.crackle(0, 2.4, 500, 0.9, swell(0.2, 1.7, 0.4), 0.6); }),
  mended: one(0.7, 0.4, (s) => { [784, 988, 1318].forEach((f, i) => s.ring(i * 0.07, [[f, 0.5, 0.13], [f * 2, 0.16, 0.07]], 0.7)); s.crackle(0, 0.3, 1500, 1, hit(0.003, 0.07), 0.6); }),
  ribbon: one(0.55, 0.46, (s) => { s.noise(0, 0.5, 'band', (t) => 900 + 5200 * t, 1.5, swell(0.03, 0.2, 0.26), 0.8).crackle(0, 0.42, 3000, 1.1, swell(0.02, 0.2, 0.2), 0.8); }, 2),
  // The lighthouse, warning everyone at once.
  horn: one(3.6, 0.6, (s) => { for (const at of [0, 1.75]) for (const [k, g] of [[1, 0.62], [1.004, 0.4], [1.5, 0.26], [2.01, 0.24], [3.01, 0.1]] as const) s.tone(at, 82 * k, 80 * k, 1.4, swell(0.12, 0.85, 0.7), g, 1.7); }),
  ringHit: one(0.4, 0.42, (s) => { s.noise(0, 0.04, 'band', 1500, 1.2, hit(0.0005, 0.01), 0.8).ring(0, [[880, 0.6, 0.075], [1762, 0.24, 0.05], [2652, 0.1, 0.03]], 0.9).crackle(0, 0.14, 1300, 1, hit(0.002, 0.03), 0.5); }),
  ringUp: one(0.18, 0.26, (s) => { s.crackle(0, 0.13, 2200, 0.95, hit(0.004, 0.035), 0.9).tone(0, 260, 390, 0.02, hit(0.002, 0.02), 0.5, 0.1); }, 2),
  bell: one(1.6, 0.42, (s) => { s.ring(0, [[2093, 0.6, 0.3], [2093 * 2.41, 0.26, 0.16], [2093 * 3.9, 0.12, 0.08], [2101, 0.3, 0.26]], 0.9).noise(0, 0.01, 'high', 4000, 0.8, hit(0.0002, 0.002), 0.4); }),
  gate: one(0.6, 0.4, (s) => { s.ring(0, [[1318, 0.55, 0.1], [1976, 0.35, 0.08], [2637, 0.15, 0.05]], 0.9).noise(0, 0.22, 'band', (t) => 1200 + 5000 * t, 1, swell(0.04, 0.04, 0.14), 0.22); }),
  finish: one(1.3, 0.5, (s) => { [1046, 1318, 1568, 2093].forEach((f, i) => s.ring(i * 0.09, [[f, 0.5, 0.16 + i * 0.04], [f * 2, 0.2, 0.09]], 0.8)); s.crackle(0.3, 0.8, (t) => 900 * Math.exp(-t / 0.3), 1.1, hit(0.02, 0.25), 0.3); }),
  /** Thumbing back through a flip-book: leaf after leaf, quicker and quicker, and a stop. */
  rewind: one(0.72, 0.42, (s) => { let t = 0, gap = 0.075; for (let i = 0; i < 17; i++) { s.noise(t, 0.022, 'band', 2600 - i * 70, 1.7, hit(0.0006, 0.006), 0.75).crackle(t, 0.02, 1900, 1.1, hit(0.001, 0.008), 0.5); t += gap; gap = Math.max(0.016, gap * 0.84); } s.tone(t + 0.02, 190, 120, 0.03, hit(0.001, 0.04), 0.9, 0.2).noise(t + 0.02, 0.05, 'band', 900, 1.3, hit(0.0006, 0.013), 0.8); }),
  shuffle: one(0.42, 0.42, (s) => { for (let i = 0; i < 9; i++) s.noise(i * 0.036, 0.03, 'band', 2100 + s.rng.next() * 900, 1.6, hit(0.0008, 0.007), 0.6).crackle(i * 0.036, 0.03, 1600, 1, hit(0.002, 0.01), 0.5); }),

  // ---- places: what a landmark sounds like when nobody is about
  buoy: one(2.2, 0.3, (s) => { s.ring(0, [[587, 0.5, 0.5], [587 * 2.76, 0.2, 0.2], [587 * 5.4, 0.08, 0.08]], 0.8).ring(0.62, [[587, 0.24, 0.4], [587 * 2.76, 0.09, 0.16]], 0.8); }),
  drawer: one(1.3, 0.34, (s) => { s.noise(0, 0.95, 'band', (t) => 240 + 160 * t, 1.6, swell(0.15, 0.5, 0.25), 0.7).crackle(0.05, 0.85, 90, 0.35, swell(0.1, 0.5, 0.25), 0.7).tone(0.96, 150, 82, 0.03, hit(0.0012, 0.06), 1, 0.28).ring(0.965, [[760, 0.24, 0.05], [1610, 0.12, 0.03]], 0.6); }, 2),
  chirp: one(0.7, 0.2, (s) => { const n = 2 + s.rng.int(3), f = 2500 + s.rng.next() * 900; for (let i = 0; i < n; i++) s.tone(i * 0.13, f * (i % 2 ? 1.22 : 0.86), f * (i % 2 ? 0.94 : 1.3), 0.03, swell(0.012, 0.014, 0.05), 0.7, 0.085); }, 5),
  petals: one(1.4, 0.26, (s) => { s.noise(0, 1.35, 'high', (t) => 3400 + 900 * Math.sin(t * 7), 0.7, swell(0.5, 0.2, 0.6), 0.5).crackle(0.1, 1.1, 260, 1.4, swell(0.4, 0.3, 0.4), 0.5); }, 2),
  bubble: one(0.9, 0.34, (s) => { let t = 0; for (let i = 0; i < 4 + s.rng.int(3); i++) { const f = 210 + s.rng.next() * 260; s.tone(t, f, f * 2.3, 0.05, hit(0.006, 0.024), 0.7, 0.13); t += 0.06 + s.rng.next() * 0.13; } }, 4),
  chime: one(2.4, 0.26, (s) => { s.ring(0, [[1174.7, 0.45, 0.42], [1174.7 * 2.76, 0.16, 0.15], [1177, 0.22, 0.36]], 0.8).noise(0, 0.01, 'high', 5000, 0.8, hit(0.0003, 0.002), 0.2); }),
  ping: one(1.6, 0.26, (s) => { for (const [t, g] of [[0, 1], [0.19, 0.4], [0.37, 0.18]] as const) s.ring(t, [[1890, 0.4 * g, 0.12], [3050, 0.26 * g, 0.08], [4980, 0.1 * g, 0.04]], 0.8); s.crackle(0, 0.05, 900, 1.6, hit(0.001, 0.01), 0.4); }, 2),
  press: one(1.5, 0.34, (s) => { for (const t of [0, 0.62]) s.noise(t, 0.34, 'low', (k) => 300 + 900 * k, 1, swell(0.24, 0.03, 0.06), 0.5).tone(t + 0.34, 92, 46, 0.04, hit(0.002, 0.09), 1.1, 0.4).noise(t + 0.34, 0.06, 'band', 540, 1.3, hit(0.001, 0.014), 0.7).noise(t + 0.4, 0.2, 'high', 4200, 0.7, swell(0.02, 0.02, 0.14), 0.12); }),
  call: one(1.7, 0.24, (s) => { for (const [t, f] of [[0, 640], [0.5, 760], [0.92, 700]] as const) for (const [k, g] of [[1, 0.5], [2.01, 0.3], [3.02, 0.14]] as const) s.tone(t, f * 0.84 * k, f * k, 0.05, swell(0.05, 0.12, 0.22), g, 0.42); }, 2),

  // ---- interface
  uiMove: one(0.05, 0.16, (s) => { s.crackle(0, 0.04, 1700, 1.1, hit(0.001, 0.009), 1).noise(0, 0.02, 'band', 2600, 1.6, hit(0.0005, 0.004), 0.5); }, 3),
  uiPress: one(0.14, 0.4, (s) => { s.tone(0, 210, 105, 0.02, hit(0.0008, 0.026), 1, 0.12).noise(0, 0.03, 'band', 1100, 1.2, hit(0.0005, 0.007), 0.7); }),
  uiPage: one(0.36, 0.3, (s) => { s.noise(0, 0.32, 'band', (t) => 1500 + 3400 * t / 0.3, 0.9, swell(0.09, 0.05, 0.18), 0.6).crackle(0.02, 0.28, 900, 1, swell(0.08, 0.06, 0.13), 0.6); }, 2),

  // ---- beds
  wind: { seconds: 9, gain: 0.5, variants: 1, loop: true, draw: (s) => { s.noise(0, 9, 'band', (t) => 330 + 120 * Math.sin(t * 0.7) + 60 * Math.sin(t * 1.9), 0.9, (t) => 0.75 + 0.25 * Math.sin(t * 1.4), 1).noise(0, 9, 'band', (t) => 1300 + 420 * Math.sin(t * 1.1 + 2), 1.4, (t) => 0.13 + 0.08 * Math.sin(t * 2.1), 0.5); } },
  sea: { seconds: 8, gain: 0.42, variants: 1, loop: true, draw: (s) => { s.noise(0, 8, 'low', (t) => 430 + 260 * Math.sin(t * 0.785), 0.8, (t) => 0.55 + 0.45 * Math.sin(t * 0.785), 1); } },
  rush: { seconds: 5, gain: 0.55, variants: 1, loop: true, draw: (s) => { s.noise(0, 5, 'band', 620, 0.8, flat, 1).noise(0, 5, 'band', 2100, 1, (t) => 0.3 + 0.1 * Math.sin(t * 17), 0.5).crackle(0, 5, 160, 0.8, flat, 0.5); } },
  fire: { seconds: 6, gain: 0.7, variants: 1, loop: true, draw: (s) => { s.noise(0, 6, 'low', (t) => 330 + 90 * Math.sin(t * 5.2) + 60 * Math.sin(t * 13.1), 0.8, (t) => 0.6 + 0.16 * Math.sin(t * 3.1) + 0.1 * Math.sin(t * 7.9), 0.8).crackle(0, 6, 46, 0.62, flat, 1.7).crackle(0, 6, 420, 1.3, (t) => 0.5 + 0.3 * Math.sin(t * 2.3), 0.4); } },
  // One soft plucked key and a breathy pad: the music's whole orchestra, retuned as it plays.
  key: one(2.2, 0.5, (s) => { s.tone(0, 523.25, 523.25, 1, hit(0.002, 0.34), 0.7, 2.1).tone(0, 1046.5, 1046.5, 1, hit(0.001, 0.13), 0.22, 1).tone(0, 2099, 2099, 1, hit(0.001, 0.035), 0.12, 0.3).noise(0, 0.03, 'band', 1900, 1.4, hit(0.0008, 0.006), 0.25); }),
  pad: { seconds: 7, gain: 0.4, variants: 1, loop: true, draw: (s) => { for (const [k, g] of [[1, 0.5], [1.004, 0.4], [2.002, 0.16], [3.006, 0.07]] as const) s.tone(0, 261.63 * k, 261.63 * k, 1, flat, g, 7); s.noise(0, 7, 'band', 523, 9, flat, 0.4); } },
  // Comb and paper: a hummed tune that makes a sheet buzz.
  comb: { seconds: 2, gain: 0.4, variants: 1, loop: true, draw: (s) => {
    const d = s.data, f = 524;
    const bell = (x: number, at: number, w: number): number => Math.exp(-(((x - at) / w) ** 2));
    const parts = Array.from({ length: 14 }, (_, i) => (i === 0 ? 0.42 : 0) + 0.5 * bell((i + 1) * f, 1500, 800) + 0.3 * bell((i + 1) * f, 3300, 900) + 0.04);
    for (let i = 0; i < d.length; i++) {
      const t = i / RATE, p = Math.PI * 2 * f * (t + (0.004 / (Math.PI * 12)) * Math.sin(Math.PI * 12 * t)), buzz = 1 + 0.12 * Math.sin(Math.PI * 12 * t + 1);
      let v = 0;
      for (let k = 0; k < parts.length; k++) v += Math.sin(p * (k + 1) + k * k * 0.7) * parts[k]!;
      d[i]! += v * buzz * 0.2;
    }
    s.noise(0, 2, 'band', 2600, 1.4, flat, 0.09);
  } },
  tick: one(0.09, 0.3, (s) => { s.noise(0, 0.03, 'high', 6200, 0.9, hit(0.0004, 0.006), 0.7).crackle(0, 0.05, 2400, 1.5, hit(0.001, 0.01), 0.6); }, 3),
  brush: one(0.2, 0.3, (s) => { s.crackle(0, 0.18, 2600, 1.15, hit(0.003, 0.03), 0.9).noise(0, 0.12, 'high', 4200, 0.8, hit(0.002, 0.02), 0.4); }, 3),
  drum: one(0.4, 0.55, (s) => { s.tone(0, 128, 58, 0.04, hit(0.0015, 0.1), 1, 0.38).noise(0, 0.04, 'band', 800, 1, hit(0.0006, 0.01), 0.3); }, 2),
} satisfies Record<string, SoundSpec>;

export type SoundId = keyof typeof SOUNDS;

export const STEP: Record<Surface, SoundId> = { paper: 'stepPaper', card: 'stepCard', grass: 'stepGrass', foil: 'stepFoil', vellum: 'stepVellum', pleat: 'stepPaper', ink: 'stepInk' };
export const IMPACT: Record<Surface, SoundId> = { paper: 'hitPaper', card: 'hitCard', grass: 'hitGrass', foil: 'hitFoil', vellum: 'hitVellum', pleat: 'hitPaper', ink: 'stepInk' };

/** Draws one variant. The same id and variant always give the same samples. */
export function render(id: SoundId, variant: number): Float32Array<ArrayBuffer> {
  const spec: SoundSpec = SOUNDS[id];
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const s = new Sketch(spec.seconds, new Rng(h + variant * 977));
  spec.draw(s);
  return spec.loop ? s.loop(Math.min(1.5, spec.seconds / 4), 0.7) : s.finish();
}
