import type { Rng } from '../../core/rng.ts';

const FIRST = ['Quill', 'Tansy', 'Bram', 'Odile', 'Perrin', 'Sorrel', 'Ives', 'Maude', 'Fenn', 'Isolde', 'Corin', 'Wren', 'Hollis', 'Petra', 'Anselm', 'Juno', 'Tobin', 'Marlow', 'Edda', 'Lark', 'Osric', 'Bryony', 'Cato', 'Linnet', 'Rufus', 'Saffi', 'Emeric', 'Dulcie', 'Knox', 'Thora', 'Basil', 'Yara', 'Gideon', 'Pim', 'Romy', 'Alder', 'Vesna', 'Clem', 'Ottilie', 'Jory'];
const LAST = ['Deckle', 'Vellacott', 'Foolscap', 'Ream', 'Halfpenny', 'Crimp', 'Gusset', 'Marbling', 'Pleatworth', 'Inkpen', 'Bindle', 'Scrivener', 'Tuck', 'Parchment', 'Dogear', 'Folio', 'Stitchwell', 'Blott', 'Pulp', 'Serif', 'Margin', 'Colophon', 'Kernley', 'Hinge', 'Spindle', 'Watermark', 'Quarto', 'Gummings', 'Rulestone', 'Flyleaf', 'Signet', 'Endpaper'];

/** Names for a field of opponents, no two alike. */
export function castNames(rng: Rng, n: number): string[] {
  const used = new Set<string>();
  while (used.size < n) used.add(`${FIRST[rng.int(FIRST.length)]!} ${LAST[rng.int(LAST.length)]!}`);
  return [...used];
}
