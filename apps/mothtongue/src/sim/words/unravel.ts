// What is sewn under the story when it is played backwards: who had it, where they live, and what was there.

import type { SoulKey } from '../souls.ts';

/** Every lie has a name and an address. */
export const ADDRESS: Partial<Record<SoulKey, readonly [who: string, where: string]>> = {
  mump: ['Gaffer Mump', 'by the field gate'],
  comfit: ['Mistress Comfit', 'at the tail of her cart'],
  tib: ['Tib', 'by the jars'],
  marrow: ['Marrow', 'at the boatmen’s fire'],
  crake: ['Widow Crake', 'at the toll-hut window'],
  tunnock: ['Master Tunnock', 'at the town end of the bridge'],
};
/** Whoever only turned up. */
export const PASSING_THROUGH: Record<string, string> = { pell: 'Pell', friend: 'The one with the hat', hood: 'The one with the hood' };
/** Wherever they come from, when they told it there. */
export const ROUND_THE_FIRE = 'at the boatmen’s fire';

/** Over whoever they think has come in at the gate. */
export const AS_THEY_HAVE_IT = 'as * has it';

/** Where somebody was when they saw it. */
export const FROM_THERE: Record<string, string> = {
  'the stubble field': 'in the stubble field',
  'the ferry': 'on the ferry',
  'the boatmen’s fire': 'at the boatmen’s fire',
};

/** And what it was. Nobody says these. They are only so. */
export const IT_WAS: Record<string, string> = {
  bonfire: 'It was a bonfire.',
  brazier: 'It was a brazier.',
  moon: 'It was the moon.',
  thorn: 'It was a thorn tree.',
  lantern: 'It was a lantern on the ground.',
  scythes: 'It was a rack of scythes.',
  crows: 'It was some crows.',
  goat: 'There was a goat.',
  river: 'There was a river.',
  back: 'He was lying on his back.',
  asleep: 'He was asleep at the time.',
  up: 'You got up when they had gone.',
  aside: 'You were over by the wall, shouting.',
  dark: 'You came in and sat down.',
};

export const everyFilmLine = (): string[] => [AS_THEY_HAVE_IT, ...Object.values(IT_WAS), ...Object.values(FROM_THERE), ...Object.values(ADDRESS).map(([who, where]) => `${who}, ${where}`), ...Object.values(PASSING_THROUGH).map((who) => `${who}, ${ROUND_THE_FIRE}`)];
