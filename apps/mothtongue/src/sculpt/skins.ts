import { tint, type Tint } from '../render/palette.ts';
import type { Skin } from './shape.ts';

const make = (color: Tint, lighter: number, layer: Skin['layer'], scale: number, rough: number, fuzz: number): Skin => ({
  color: tint(color, lighter),
  layer,
  scale,
  rough,
  fuzz,
});

/** What things are made of. */
export const wool = (c: Tint, lighter = 1): Skin => make(c, lighter, 'weave', 4.4, 0.95, 0.75);
export const felted = (c: Tint, lighter = 1): Skin => make(c, lighter, 'felt', 3.4, 0.96, 0.9);
export const knitted = (c: Tint, lighter = 1): Skin => make(c, lighter, 'knit', 4.2, 0.95, 0.8);
export const flesh = (c: Tint, lighter = 1): Skin => make(c, lighter, 'clay', 1.9, 0.58, 0.16);
export const leather = (c: Tint, lighter = 1): Skin => make(c, lighter, 'brush', 2.3, 0.5, 0.03);
export const timber = (c: Tint, lighter = 1): Skin => make(c, lighter, 'wood', 1.6, 0.8, 0.08);
export const metal = (c: Tint, lighter = 1): Skin => make(c, lighter, 'stone', 2.4, 0.36, 0);
export const straws = (c: Tint, lighter = 1): Skin => make(c, lighter, 'straw', 2.6, 0.9, 0.3);
export const rock = (c: Tint, lighter = 1): Skin => make(c, lighter, 'stone', 1.1, 0.72, 0.05);
export const glass = (c: Tint, lighter = 1): Skin => make(c, lighter, 'brush', 1, 0.12, 0);
/** The same stuff, from a paler or a darker sheep. */
export const toned = (s: Skin, by: number): Skin => ({ ...s, color: [s.color[0] * by, s.color[1] * by, s.color[2] * by] });
