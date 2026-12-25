// What an old man says at the bottom of a hill, when he looks up and there is one less light on it than there was.

import type { HillKey } from '../souls.ts';
import type { ThingId } from '../tale.ts';

/** There were that many, and now there are this many. It is the number there are now. */
export const FEWER: readonly string[] = [
  '…Was there a light up there? I thought there was a *light*.',
  'There’s only the one, now. …I knew who that *was*.',
  'That’s another gone. What’s it *called*, up there? It’s only a short one.',
  'They’re going in early, in Hem. They never go in *early*.',
  'That’s the end house gone dark. It’ll be the *oil*.',
];
export const MORE: readonly string[] = [
  '',
  'Oh, look. There’s somebody *up*.',
  'That’s two of them lit. They’ll be round the *table*.',
  'Look at that. You can hear them from *here*.',
  'There’s the big window. They’ve got *company*.',
  'Every light on in Hem. Listen. That’s *Rushen*, that is. She’s laughing.',
];

/** Whoever it belongs to, once it has been sent up there. */
export const OWNS: Record<ThingId, HillKey> = {
  goat: 'colley', bull: 'colley', king: 'colley', arms: 'rushen', grip: 'rushen', hot: 'rushen', fire: 'colley', wings: 'bede', church: 'colley', river: 'rushen',
  strides: 'bede', hooves: 'rushen', giant: 'nettle', crows: 'nettle', unseen: 'bede',
  twin: 'bede', turnip: 'colley', honest: 'rushen', green: 'rushen', gold: 'colley', pinch: 'colley', iron: 'bede', tail: 'bede', rain: 'rushen', ghost: 'rushen', frost: 'colley', dance: 'bede', dead: 'bede', night: 'rushen', wolf: 'colley',
};

export const everyDroveLine = (): string[] => [...FEWER, ...MORE].filter(Boolean);
