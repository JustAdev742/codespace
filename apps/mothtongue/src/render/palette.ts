import * as THREE from 'three';

/** Oatmeal, madder, indigo and old gold, over weathered greens and stone. */
const HEX = {
  oat: '#cdbb98',
  oatPale: '#e2d6ba',
  oatDark: '#8f7d5e',
  linen: '#d8cfb8',
  // Her coat, which has been slept in, and the wool of a brown sheep, which nobody bothered to dye.
  oatmeal: '#a98d66',
  moorit: '#5e4936',
  madder: '#8f2d27',
  madderDeep: '#5c1a1b',
  madderBright: '#c1442f',
  // What madder and indigo come to after thirty years on somebody's back.
  rust: '#80503c',
  slate: '#606871',
  indigo: '#2b3a66',
  indigoDeep: '#151c38',
  indigoPale: '#5b6d9c',
  gold: '#c8963a',
  goldPale: '#e9c56f',
  goldDeep: '#7f5820',
  moss: '#5d6a42',
  mossDark: '#353f2b',
  sage: '#808a68',
  stubble: '#a08a52',
  stubbleDark: '#6b5a35',
  earth: '#4a3a2b',
  earthDark: '#2a2019',
  stone: '#7e7a6f',
  stoneDark: '#4b4a47',
  stonePale: '#a8a293',
  lime: '#c9c2ad',
  bark: '#4d4037',
  timber: '#7a6047',
  timberPale: '#a58a66',
  iron: '#3a3b40',
  ironWorn: '#75736f',
  skin: '#c48a68',
  skinPale: '#d9a988',
  skinRuddy: '#b86a50',
  skinTan: '#a4714f',
  skinDeep: '#7a4d36',
  bone: '#e8dfcb',
  black: '#17161a',
  crow: '#1b1c26',
  hay: '#c2a257',
  ginger: '#ad5f2a',
  // Cut raffia. There is more blue in it than anybody would guess, or by moonlight it would be green.
  raffia: '#caa96e',
  raffiaPale: '#dfc996',
  raffiaDark: '#7f6a44',
} as const;

export type Tint = keyof typeof HEX;

/** Linear colour, ready for a vertex. */
export const TINT = Object.fromEntries(Object.entries(HEX).map(([k, v]) => [k, new THREE.Color(v)])) as Record<Tint, THREE.Color>;

export const tint = (name: Tint, lighter = 1): [number, number, number] => {
  const c = TINT[name];
  return [c.r * lighter, c.g * lighter, c.b * lighter];
};

export const mixTint = (a: Tint, b: Tint, t: number, lighter = 1): [number, number, number] => {
  const x = TINT[a];
  const y = TINT[b];
  return [(x.r + (y.r - x.r) * t) * lighter, (x.g + (y.g - x.g) * t) * lighter, (x.b + (y.b - x.b) * t) * lighter];
};
