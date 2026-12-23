/** The whole game is drawn from this set. `danger` is never used for decoration. */
export type Rgb = readonly [number, number, number];

export const hex = (h: string): Rgb => {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export const PAPER = {
  cream: hex('#f6ead6'),
  milk: hex('#fbf5ea'),
  oat: hex('#e6d2b2'),
  kraft: hex('#d3a673'),
  umber: hex('#94684a'),
  coral: hex('#ee8f74'),
  salmon: hex('#f5b195'),
  brick: hex('#cf6650'),
  dusk: hex('#6f8794'),
  mist: hex('#b9cdcd'),
  slate: hex('#3c5264'),
  ink: hex('#14202f'),
  foil: hex('#c9d2d6'),
  vellum: hex('#e9efe6'),
  butter: hex('#f7d58c'),
} as const;

export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t,
];
export const shade = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];

/** Accent colours that players can swap for colour-blind safe sets. CSS reads the same values. */
export interface AccentSet {
  name: string;
  /** Reserved for danger. */
  danger: string;
  laminate: string;
  health: string;
}

export const ACCENTS: Record<'standard' | 'deutan' | 'protan' | 'tritan', AccentSet> = {
  standard: { name: 'Standard', danger: '#e2005f', laminate: '#2f8f9d', health: '#14202f' },
  deutan: { name: 'Deuteranopia', danger: '#d9480f', laminate: '#1864ab', health: '#14202f' },
  protan: { name: 'Protanopia', danger: '#f08c00', laminate: '#1864ab', health: '#14202f' },
  tritan: { name: 'Tritanopia', danger: '#d6004c', laminate: '#0b7285', health: '#14202f' },
};
