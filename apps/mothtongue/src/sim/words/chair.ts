// The most loved woman there is, on a bucket. She has been listening to them all night, and nobody has listened to her
// since the winter of the cough.

import type { Reaction } from '../fire.ts';
import type { AnyKey } from '../souls.ts';

/** They will be at it till it is light. */
export const HYMN: readonly string[] = [
  'She came *out* in all the weathers, and she never wore a shawl,',
  'And she never lost a little one, she never lost at *all*,',
  'And wherever she has sat there is a *candle* for the chair,',
  'And she’ll never, never *leave* us, for we’ll always keep her there.',
];

export const IN: readonly string[] = ['Mind the *chairs*.', 'There’s eleven of them. I can’t *use* them.', 'That was the last one. I sat on it *Tuesday*.', 'There’s a stool. …Nobody’s asked for the stool.'];
/** To whoever has come in behind her, if it has. */
export const WHO_IS_THAT = 'And is that one *yours*? …It can wipe its feet.';

/** She has got somebody in. She does what anybody does. */
export const OPENS: readonly string[] = ['You’ll have some *jam*.'];
/** Whatever she hasn’t got to yet, if nobody has done anything about it. */
export const WANTS: Readonly<Record<Reaction, readonly string[]>> = {
  laugh: ['They put a candle on it. I’d only stopped to do my *shoe* up.', 'That one’s got a rope round it, and it’s got the *cat* in.'],
  wince: ['It’s plum. …They’re *all* plum.', 'You’ve not touched your jam.'],
  boots: ['It’s going to rain. I can always *tell*.', 'I used to do all my own buttons.'],
  pour: ['There’s some tea in that. It’ll be *cold*.', 'That’s a knot for each of them. Right the way *round*, look.'],
};
/** What comes of it, whichever it is. The last but one of them is what it really was. */
export const KNOWN: Readonly<Record<Reaction, readonly string[]>> = {
  laugh: ['…Nobody *laughs*. I’d forgotten it had a noise.', 'I got up, and they’d a rope round it. I’d left my *tea* on the arm.', 'It’s only something to sit on.'],
  wince: ['It’s *vile*, isn’t it.', 'Forty-one jars. I said thank you *once*.', 'She’d had a death in the house. You can’t say you don’t like *plums*.'],
  boots: ['No. Nobody looks at them. They *kiss* them.', 'They hurt. When it’s wet. …It’s *always* wet.', 'I can’t do a button.'],
  pour: ['…Two hundred and eleven.', 'There’s one of them white. There. By the *door*.', 'It was only over the road. …I was late.', 'I’d stopped to put my good *shawl* on.'],
};
/** She has done that one. */
export const AGAIN: Readonly<Record<Reaction, readonly string[]>> = {
  laugh: ['…Don’t. You’ll start *me* off.'],
  wince: ['I *know*.'],
  boots: ['They’re only hands.'],
  pour: ['You’ll have me up all *night*.'],
};

export const THEY_START: readonly string[] = ['That’s them again.', 'It gets in, you see. Once they start.'];
export const SHUTTER: readonly string[] = ['It wants a good push. I can’t lift it. Not with *these*.', '…It’s only a *shutter*.'];
export const HERSELF = '…I’ll get it.';
export const SHUT_IT = 'Nobody ever gets the *shutter*.';

export const SITS: readonly string[] = ['I’ve not sat down since *Tuesday*.'];
export const ONLY_A_CHAIR: readonly string[] = ['…It’s only a *chair*.', 'It wants a cushion.', 'It was *Enid*. Before.'];
/** And to somebody else who has been stood up a long time. */
export const SIT_DOWN = 'You can sit down and all. There’s *eleven*.';

// ---------------------------------------------------------------- in the morning, on the step

/** Whoever is out there, and what they ask. */
export const ASK: readonly (readonly [who: AnyKey, text: string])[] = [['comfit', 'She’s been *in* there!'], ['wick', 'Did she *touch* you?'], ['comfit', 'What did she *say*?']];
/** What she says to them, one after another. It is about somebody else, so she can; and who can’t get over it. */
export const TELLS: readonly { says: string; then: readonly (readonly [who: AnyKey, text: string])[]; goes: readonly AnyKey[] }[] = [
  { says: 'She doesn’t like the *jam*.', then: [['peg', '…I can’t stand it *either*.']], goes: ['peg'] },
  { says: 'Her *hands* hurt.', then: [['hask', '…We’ve been *kissing* them.'], ['ivy', 'I’ve got some wool. I could do her some *mitts*.']], goes: ['hask', 'ivy'] },
  { says: 'It’s a *chair*.', then: [['wick', '…I’ve been *bowing* to that.']], goes: ['wick'] },
];
/** There is one thing that they would like to hear, and one that she isn’t going to say. */
export const NEVER_ONE = 'And she never lost *one*. Did she? Not in two hundred and eleven.';
export const NO_ANSWER = '…No. Well. I’ll not ask.';
export const CALL_HER = 'What do we *call* her, then?';
export const HER_NAME = '*Enid*.';
export const AN_AUNTIE = '…I’d an auntie Enid.';
export const ON_THE_STEP: readonly string[] = ['Have they *gone*?', '…You can hear the *birds*.'];

/** And then there is all that cloth. */
export const ROLLED: readonly (readonly [who: AnyKey, text: string, wait?: number])[] = [
  ['tack', 'That’s all of it, rolled. It’s good *cloth*, that.', 0.8],
  ['lark', 'There’s places haven’t *got* any.', 0.7],
  ['pell', 'There’s places haven’t got a *name*.', 1.0],
];

export const everyLineByTheChair = (): string[] => [
  ...HYMN, ...IN, WHO_IS_THAT, ...OPENS, ...Object.values(WANTS).flat(), ...Object.values(KNOWN).flat(), ...Object.values(AGAIN).flat(), ...THEY_START, ...SHUTTER, HERSELF, SHUT_IT,
  ...SITS, ...ONLY_A_CHAIR, SIT_DOWN, ...ASK.map(([, t]) => t), ...TELLS.flatMap((t) => [t.says, ...t.then.map(([, x]) => x)]), NEVER_ONE, NO_ANSWER, CALL_HER, HER_NAME, AN_AUNTIE, ...ON_THE_STEP,
  ...ROLLED.map(([, t]) => t),
];
