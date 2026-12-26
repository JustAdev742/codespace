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
export const PASSING_THROUGH: Record<string, string> = { pell: 'Pell', friend: 'The one with the hat', hood: 'The one with the hood', hair: 'The one with the hair' };
/** Wherever they come from, when they told it there. */
export const ROUND_THE_FIRE = 'at the boatmen’s fire';
/** And on the other side of the hill. */
export const ROUND_THE_OTHER = 'at the drovers’ fire';

/** Over whoever they think has come in at the gate. */
export const AS_THEY_HAVE_IT = 'as * has it';

/** Where somebody was when they saw it. */
export const FROM_THERE: Record<string, string> = {
  'the stubble field': 'in the stubble field',
  'the ferry': 'on the ferry',
  'the boatmen’s fire': 'at the boatmen’s fire',
  'Carding Gap': 'at the back of the queue',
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
  scroll: 'It was his scroll. You knocked it out of his hand.',
  stood: 'You stood there with your arm up. Nobody saw a thing.',
  rolled: 'They kept missing.',
  aside: 'You were over by the wall, shouting.',
  dark: 'You came in and sat down.',
  boot: 'It was his left boot.',
  ounce: 'It was a woman with a pie.',
  lamb: 'There was a lamb.',
  under: 'You went round by the wall.',
  antlers: 'It was some antlers over a door.',
  oldgate: 'It was an old gate.',
  mist: 'It was a bit of mist.',
  ford: 'It was a puddle.',
  somebody: 'There was somebody behind you.',
  her: 'It was the last one.',
};

export const everyFilmLine = (): string[] => [AS_THEY_HAVE_IT, ROUND_THE_OTHER, ...Object.values(IT_WAS), ...Object.values(FROM_THERE), ...Object.values(ADDRESS).map(([who, where]) => `${who}, ${where}`), ...Object.values(PASSING_THROUGH).map((who) => `${who}, ${ROUND_THE_FIRE}`)];
