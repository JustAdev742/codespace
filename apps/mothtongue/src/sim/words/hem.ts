// What is said in Hem. It is three houses. They would like it to go on being three houses, and they have only
// got so much breath between them; so it matters what they spend it on.

import type { Lit } from '../talk.ts';
import type { Answer } from '../talk.ts';
import type { HillKey } from '../souls.ts';

/** As she comes off the hill, whichever way it went. */
export const FIRST: Record<Answer, readonly (readonly [HillKey, string])[]> = {
  alone: [
    ['rushen', 'Did you see our *giant?*'],
    ['colley', 'What did he call you? He called the last one a *turnip*.'],
    ['rushen', 'They come for miles to be insulted. They stop here after, for the sitting down.'],
  ],
  brother: [
    ['colley', 'They’re saying there’s *two* of him now.'],
    ['rushen', 'His *brother!* We’ll have to do something about the beds.'],
    ['colley', 'We’ll want a longer *table*.'],
  ],
  kinder: [
    ['rushen', 'He gave her *back?* He’s never given anybody *anything*.'],
    ['colley', 'He had her in his *hand*. Like an egg.'],
    ['rushen', 'There’ll be people come up just to be looked after. I’d better get some *soup* on.'],
  ],
  insulted: [
    ['rushen', 'The pie woman and *him?* After all this time?'],
    ['colley', 'He’s only that size? I’ve been paying him *rent*.'],
    ['rushen', 'Well. That’s nice. …Nobody’ll walk eleven miles for *nice*.'],
  ],
  fought: [
    ['colley', 'What’s happened to the *hill?* There’s a bit gone off the top of it.'],
    ['rushen', 'You *hit* him? …What did you go and do that for?'],
    ['colley', 'People came to see *him*. They never came to see *me*.'],
  ],
};

/** The rest of what they have to say, while they have still got hold of the end of it. */
export const LIT: Record<'rushen' | 'colley' | 'nettle', readonly string[]> = {
  rushen: ['There’s three houses. Four, if you count next door’s *shed*.', 'We had a wedding once. It rained. They still *talk* about it.', 'That’s Bede on the wall. He’s asleep. He’s *always* asleep.', 'You can fill your bottle. It’s good water. It’s the only thing we’ve got that’s *deep*.'],
  colley: ['That’s hurdle nine. They’re all hurdle nine, till they’re done.', 'My dad built that wall. He’d have liked you to say something about it.', 'If it’s the fair you want, it’s down the hill, and mind your *purse*.'],
  nettle: ['I’m going to tell *everybody*.', 'She’s called Button. You can hold her again.', 'I’m the only one of me there *is*, up here.'],
};
/** They have begun to run out. It is always the names of things that go first. */
export const PALE: Record<'rushen' | 'colley' | 'nettle', readonly string[]> = {
  rushen: ['We had somebody stop here only last… last…', 'There’s the well, and there’s the… there’s the *well*.', 'You’re the one with the *horns*. We talk about you *all* the time.', 'We never used to have anything to say of an evening. Now it’s you, till the candle goes.', 'I came out here for something.'],
  colley: ['That’s four hurdles. I’d have *said* there were five.', 'My brother’s got the house on the… there was a house on the end.', 'I was telling Rushen about… no. No, that was about *you*.', 'It’s gone cold, over there. Where the… it’s gone *cold*.'],
  nettle: ['What was I going to be, when I… I *told* you.', 'She’s called… she’s got a *name*. I *gave* her it.', 'Tell the one about *you* again.'],
};

/** Asleep, with his eyes shut, on top of a wall. */
export const COUNTING: readonly string[] = ['…nineteen… twenty… and the black one…', '…twenty-one… stand *still*…', '…that’s all of them… that’s all of them but one…', '…who’s *that?* …twenty-two…', '…she went through the gap. She always goes through the gap…'];
/** From somebody who has been looking at him all her life. */
export const LOOKS_LIKE: readonly string[] = ['He looks ever so *big* up there, with the moon behind him.', 'I *always* think he’s going to take off.', 'If you shouted, he’d fall off. *I’m* not allowed to shout.'];
export const BEDES_GOT = 'Bede’s got *WINGS!*';
export const AND_THEN: readonly (readonly [number, HillKey, string])[] = [
  [1.1, 'colley', 'He *has!* Look at the *size* of them!'],
  [2.6, 'bede', '…What? Is it *morning?*'],
  [4.4, 'nettle', 'You’re *flying*, Bede! Don’t look *down!*'],
  [6.4, 'bede', 'I *thought* it was draughty.'],
  [9.6, 'rushen', 'Sixty years he’s walked that wall. I never once looked *up*.'],
  [12.6, 'colley', 'That’s *Hem*, that is. That’s where the old man *flew*.'],
  [15.2, 'nettle', 'I’m telling *everybody!*'],
];
/** When she has rung, and there was nothing behind him. */
export const ONLY_BEDE: readonly string[] = ['Don’t *wake* him. He’ll have to start again from *one*.', 'It’s only Bede. He does that.', 'You’ll have that bell off its string.'];

/** The two who walk the edge of it. They say them all, every day, so as not to have lost any. */
export const RECITED: readonly string[] = ['Pocket.', 'Nether Pocket.', 'Low Button. …It’s still there, I saw smoke.', 'Cold Ladle.', 'Small Hope.', 'Little Ease.', 'Ramsbottle.', 'Hem.', 'Three Dogs.', 'Upper Sideways.', 'Muchmore.', 'Ditto.'];
/** There is one there isn't. */
export const MISSING: readonly (readonly ['hask' | 'ivy', string])[] = [
  ['hask', 'There was one after *Pocket*.'],
  ['ivy', 'Was there?'],
  ['hask', '…I’ve got a breath for it. I’ve got the breath, and there’s nothing *in* it.'],
];
export const WHERE_FROM: readonly (readonly ['hask' | 'ivy', string])[] = [
  ['ivy', 'Hello, love. Where are *you* from? We’ll put it on.'],
  ['hask', '…She doesn’t know.'],
  ['ivy', 'We’ll leave a gap.'],
];
export const MENDERS_AFTER: readonly string[] = ['If we miss a day, it’s gone. We had a cold in March.', 'It’s nothing. It’s only saying them.', 'You’re a *big* one. They’ll be saying you when they’ve stopped saying any of these.', 'Walk on it if you like. It doesn’t mind. It doesn’t *anything*.'];

/** From a good way up the hill, with the light behind it. */
export const ABOUT: Record<Lit, string> = { lit: 'They’ve still got the lamps lit.', pale: 'There were five of those, just now.', out: 'What are you all looking up *there* for?' };

/** For checking that nobody ever says the same thing twice. */
export function everyHemLine(): string[] {
  return [
    ...Object.values(FIRST).flatMap((l) => l.map(([, t]) => t)), ...Object.values(LIT).flat(), ...Object.values(PALE).flat(), ...COUNTING, ...LOOKS_LIKE, BEDES_GOT, ...AND_THEN.map(([, , t]) => t),
    ...ONLY_BEDE, ...RECITED, ...MISSING.map(([, t]) => t), ...WHERE_FROM.map(([, t]) => t), ...MENDERS_AFTER, ...Object.values(ABOUT),
  ];
}
