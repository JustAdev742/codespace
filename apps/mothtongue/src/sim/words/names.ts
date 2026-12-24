// What a village might be called. There are forty of them, in ten families, and the ones in a family are as
// easy to mix up as brothers.

export const FAMILIES = [
  ['Harrowmere', 'Harrowmead', 'Harlowmere', 'Harlowmead'],
  ['Wetherfold', 'Weatherfold', 'Wetherford', 'Netherfold'],
  ['Thornsett', 'Thornsedge', 'Thurnsett', 'Thurnsedge'],
  ['Eshcombe', 'Ashencombe', 'Eshencote', 'Ashencote'],
  ['Sallowby', 'Swallowby', 'Sallowbeck', 'Swallowbeck'],
  ['Dunmallow', 'Dunmarrow', 'Dunmellow', 'Dunhallow'],
  ['Pennerley', 'Pinnerley', 'Pennersley', 'Pinnersley'],
  ['Hollindown', 'Hollingdown', 'Hollindene', 'Hollingdene'],
  ['Apperford', 'Apperfold', 'Appleford', 'Applefold'],
  ['Winterburn', 'Wintersbourn', 'Winterbarn', 'Wintersbarrow'],
] as const;

/** In the order they hang on the wall, which is nobody's idea of an order. No two of a family are neighbours. */
export const NAMES: readonly string[] = Array.from({ length: 40 }, (_, i) => {
  const row = Math.floor(i / 10);
  const f = (i * 3 + row * 4) % 10;
  return (FAMILIES[f] as readonly string[])[(row + f) % 4] as string;
});
