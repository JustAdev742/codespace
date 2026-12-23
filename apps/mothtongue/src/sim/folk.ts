import type { PersonKind, Weapon } from './types.ts';

/** The twelve who came out tonight, and the man they send for. Order matters: the look and voice of each follow it. */
export interface Folk {
  name: string;
  kind: PersonKind;
  weapon: Weapon;
  /** Courage to begin with. */
  bold: number;
}

export const RECRUITS: readonly Folk[] = [
  { name: 'Corporal Maud', kind: 'recruit', weapon: 'billhook', bold: 1.32 },
  { name: 'Perkin', kind: 'recruit', weapon: 'fork', bold: 0.96 },
  { name: 'Old Dunstan', kind: 'recruit', weapon: 'rake', bold: 1.12 },
  { name: 'Tobit', kind: 'recruit', weapon: 'crook', bold: 1.05 },
  { name: 'Ansel', kind: 'recruit', weapon: 'fork', bold: 0.91 },
  { name: 'Nan Thrupp', kind: 'recruit', weapon: 'crook', bold: 1.23 },
  { name: 'Hob', kind: 'recruit', weapon: 'fork', bold: 1.08 },
  { name: 'Nob', kind: 'recruit', weapon: 'fork', bold: 1.08 },
  { name: 'Big Bram', kind: 'recruit', weapon: 'club', bold: 1.25 },
  { name: 'Jessop', kind: 'recruit', weapon: 'flail', bold: 1.09 },
  { name: 'Wilf', kind: 'recruit', weapon: 'fork', bold: 1.00 },
  { name: 'Sorrel', kind: 'recruit', weapon: 'rake', bold: 1.19 },
];

export const HERALD: Folk = { name: 'The Herald', kind: 'herald', weapon: 'horn', bold: 3 };

export const MAUD = 0;
export const PERKIN = 1;
export const DUNSTAN = 2;
export const TOBIT = 3;
export const ANSEL = 4;
export const NAN = 5;
export const HOB = 6;
export const NOB = 7;
export const BRAM = 8;
export const JESSOP = 9;
export const WILF = 10;
export const SORREL = 11;
/** The Herald takes the place after the last recruit. */
export const PYM = 12;
