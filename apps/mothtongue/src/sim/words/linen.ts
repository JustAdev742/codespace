// On the hill, where there was somewhere. Whoever knows her has come up it with her, and so has everything else.

import type { HouseId } from '../hill.ts';
import type { AnyKey } from '../souls.ts';
import type { ThingId } from '../tale.ts';

export const UP_HERE: readonly (readonly [who: AnyKey, text: string, wait?: number])[] = [
  ['pell', 'It’s all *white*.', 1.6],
  ['lark', 'Leave them up, and there’ll be *crowds*. They’ll tell you all about where you’re from.', 1.0],
  ['tack', 'Or pull the thread, and it’ll go to somebody that hasn’t *got* one.', 0.6],
  ['enid', 'Mine were all *kept*.', 1.0],
];

/** Small places, with nothing in them that anybody has ever said anything about. None of them is anywhere near here. */
export const SMALL: readonly string[] = ['Three Stiles', 'Lamb’s Foot', 'Low Bobbin', 'Nether End', 'Button'];
/** What it is, once it is somebody else's; and they have got to live there with it. */
export const THEIRS: Readonly<Record<ThingId, string>> = {
  goat: 'Bede carried a *goat* over. On his own back. At his age.',
  bull: 'There was a bull here once that could open *gates*.',
  king: 'We had a *king*. He’d only stopped for a drink.',
  twin: 'There were two sisters here, and the one *coat*.',
  turnip: 'Somebody here grew a turnip you could *see* by.',
  honest: 'There was a woman here who never told a lie. It was very *awkward*.',
  fire: 'There was a fire, and everybody got *out*, and that’s how your gran met your grandad.',
  wings: 'My gran *flew*. Only the once. Only off the barn.',
  church: 'We *moved* the church. Nine of us. It was in the way.',
  iron: 'The smith’s wife. You could strike a *match* on her.',
  tail: 'There was a fox lived under the school, and it could *count*.',
  rain: 'It rained here for a *year*. That’s why they’re all up on legs.',
  arms: 'My aunt had eleven at table, and she never put a *one* of them down.',
  grip: 'He opened a *jar* once. They still talk about it.',
  hot: 'The baker had hands that warm, he never lit the *oven*.',
  green: 'Whatever she planted came up. Even the *fence*.',
  gold: 'A man found a gold penny here, and he gave it *back*. Nobody knows who to.',
  pinch: 'There was a thief here only ever took *spoons*. And he brought them back clean.',
  river: 'The river stopped, for a *wedding*. It’s only a small river.',
  strides: 'The postman does it in three *steps*. It’s nine mile.',
  hooves: 'There was a horse that danced on the green, and nobody had *told* it to.',
  ghost: 'There’s a ghost at the crossroads. It points the way. It’s generally *right*.',
  frost: 'It snowed here in *July*, and we all got the day off.',
  dance: 'They danced till the shoes gave out. And *then* they danced.',
  giant: 'A giant sat *down* here. That’s the pond.',
  crows: 'A crow brought my grandad his *hat* back.',
  unseen: 'There’s somebody lives here nobody’s ever *seen*. We leave him a pie.',
  dead: 'We buried old Amos, and he came to the *tea*.',
  night: 'It went dark here once at dinnertime, and we saw all the *stars*, and had our dinner.',
  wolf: 'The wolf comes every winter and lies down by the *fire*. Nobody says a word about it.',
};
/** Who is telling it, over there, to somebody who is meant to be in bed. */
export const TELLERS: readonly AnyKey[] = ['bede', 'mump', 'rushen', 'wick', 'tether'];

/** She has got to the top, and that is a stone, with some clay on it. */
export const ASKS = 'Where are you *from*?';
export const ASKED_AGAIN = 'It’s all right. You could *put* it.';
/** She has got it written down, and somebody else has to do the rest. */
export const READS = 'Is that how you *say* it?';

/** They can't have known. They have only ever seen the way she is. */
export const KNOWS: Readonly<Record<Exclude<HouseId, 'foundry'>, readonly [who: AnyKey, text: string]>> = {
  orrices: ['pell', 'She does her buttons up *wrong*. Somebody used to do them for her.'],
  empty: ['lark', 'She always looks at the one with nobody *in* it.'],
  swithins: ['enid', 'She got the shutter. There was somebody *old*.'],
  bakery: ['lovage', 'She smells it before she *eats* it. There was a baker.'],
  hens: ['ounce', 'She’s never once trod on a *hen*.'],
  tholes: ['yarrow', 'She holds the gate for whoever’s *behind*. There was a lot of them.'],
};
export const HUMS: readonly string[] = ['She hums. When she thinks there’s nobody *by*.', '…It’s always a bit *flat*. Somebody taught her that.'];
/** And these have never seen her before in their lives. */
export const HEARD: Readonly<Record<HouseId, readonly [who: AnyKey, text: string]>> = {
  orrices: ['tib', 'There was a great big *wall*, all the way round it!'],
  empty: ['mump', 'They’d a *king*. They’d two.'],
  swithins: ['reeve', 'And every one of them was seven foot *tall*.'],
  bakery: ['peg', 'And it never once *rained*.'],
  hens: ['tunnock', 'And a hen-house the size of a *church*. I’ve measured it.'],
  tholes: ['odo', 'And they all had a horse *each*!'],
  foundry: ['comfit', 'And a bellfounder, with a voice like an *angel*.'],
};
/** Whoever it is at the bell. One of them has got her back to it, and hasn't stopped what she is doing. */
export const MARL: Readonly<Record<'known' | 'told', readonly [string, string]>> = {
  known: ['I said *straight* to the green.', 'You’ll have stopped for *everybody*.'],
  told: ['Oh, my *darling*. You’ve come *home*.', 'And whatever’s *that* you’ve got, my love?'],
};
/** Nobody has said it out loud for a very long time. */
export const HANG_IT = 'Go *on*, then.';

export const everyLineOnTheHill = (): string[] => [
  ...UP_HERE.map(([, t]) => t), ...Object.values(THEIRS), ASKS, ASKED_AGAIN, READS, ...Object.values(KNOWS).map(([, t]) => t), ...HUMS, ...Object.values(HEARD).map(([, t]) => t), ...MARL.known, ...MARL.told, HANG_IT,
];
