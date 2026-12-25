// What is said in the pass. A queue is only a rumour standing in order: the back of it was there, and the front
// of it has heard. Anybody walking up it hears him grow.

import { ANSEL, BRAM, DUNSTAN, HOB, JESSOP, MAUD, NAN, NOB, PERKIN, TOBIT } from '../folk.ts';
import type { Rude } from '../types.ts';

/** Front to back. They ran away from her two nights ago, and this is where they had got to. */
export const FILE: readonly number[] = [PERKIN, DUNSTAN, MAUD, TOBIT, ANSEL, NAN, HOB, NOB, BRAM, JESSOP];

/** The first thing each of them says to her. Nobody is going to lose their place over it. */
export const OH_ITS_YOU: Record<number, string> = {
  [JESSOP]: 'It’s *you*. …There’s a queue.',
  [BRAM]: 'Is she going to go on fire again? Only I’ve got *sandwiches*.',
  [NOB]: 'Don’t look at her, Hob.',
  [HOB]: 'I’m *not* looking at her.',
  [NAN]: 'You owe me a crook.',
  [ANSEL]: 'It *is* a nice coat. I said so at the time.',
  [TOBIT]: 'I asked for you to be somewhere *else*. I asked on my *knees*.',
  [MAUD]: 'Corporal Maud. We’ve met. I was running.',
  [DUNSTAN]: 'Were you the *bull?*',
  [PERKIN]: 'Mam says I’m not to talk to you.',
};
/** And the second. Whoever they had it from is always the one behind. */
export const HAD_IT_FROM: Record<number, string> = {
  [JESSOP]: 'He was rude to the pie woman. She’s back there, over the water. She won’t get her feet wet for him.',
  [BRAM]: 'He was rude to a *woman*. Jessop knows who.',
  [NOB]: 'It’s more *remarks*.',
  [HOB]: 'He *shouts* at people. Nob says it’s remarks. It’s *shouting*.',
  [NAN]: 'He stubbed his toe, and he used *language*. That’s all I ever said.',
  [ANSEL]: 'He kicked a barrow, because he’d stubbed his toe on it. Nan told me.',
  [TOBIT]: 'He kicked a barrow off a *cliff*. Ansel says a barrow. I put the cliff in, I’m only being honest.',
  [MAUD]: 'It was a cart, and he *sat* on it. I had that from Tobit, and Tobit prays.',
  [DUNSTAN]: 'He sat on a cart, and there was a *horse* on it. Maud’s a corporal.',
  [PERKIN]: 'He eats carts. *Whole*. With the horse still on. Dunstan told me!',
};
/** After that they are only waiting. */
export const WAITING: Record<number, readonly string[]> = {
  [JESSOP]: ['I’d be next but nine, if it moved.', 'If I go home now I’ve wasted Thursday.'],
  [BRAM]: ['Do you want half a sandwich? It’s been sat on.', 'I don’t mind waiting. It’s nice, being behind somebody.'],
  [NOB]: ['Hob’s in front of me. He was in front of me at school.', 'We tossed for it.'],
  [HOB]: ['Nob’s behind me. He’s always *been* behind me.', 'I’m only holding his place. He’s holding mine.'],
  [NAN]: ['I had a crook, till Thursday week. I’m not saying *who*.', 'You’d want to eat something.'],
  [ANSEL]: ['I’d take it in a bit across the shoulders.', 'He said my *hat* looked at him funny. It’s a hat.'],
  [TOBIT]: ['I’ve prayed for it to move, and Bram leaned on me. It’s something.', 'It’s a trial. I had one booked for *March*.'],
  [MAUD]: ['Hold the *line!* …That’s all it is. It’s a line.', 'I’ve written it down as a siege.'],
  [DUNSTAN]: ['What’s it a queue *for?*', 'He called me an old *goat*. I said, thank you.'],
  [PERKIN]: ['I’m next! I’ve been next since *Tuesday!*', 'He said I’d a face like a slapped knee. I *have*, though.'],
};

/** To each other, when there is nobody else about. */
export const IN_THE_QUEUE: readonly (readonly [number, string, number, string])[] = [
  [HOB, 'Has it moved?', NOB, 'That was you. You leaned.'],
  [ANSEL, 'What did he say to you?', NAN, 'He said I’d a voice like a gate.'],
  [DUNSTAN, 'What are we all looking at?', PERKIN, '*Him*, Dunstan. He’s *there*.'],
  [BRAM, 'Could we not just go round?', JESSOP, 'There’s a *queue*, Bram.'],
  [MAUD, 'Number off!', PERKIN, 'One! …I like being one.'],
  [NOB, 'He did Perkin yesterday. It was *very* good.', HOB, 'I laughed till I was sick.'],
  [TOBIT, 'What’s the toll?', MAUD, 'Nobody’s ever got that far.'],
  [JESSOP, 'It’s cold, for a Thursday.', BRAM, 'It’s Saturday, Jessop.'],
];

export const PLACE: readonly string[] = ['I’m *not* losing my place!', 'That’s my *bit!* I was stood on that bit!', 'I was behind *Bram!* Everybody saw!', 'Keep your *places!*', 'Nobody move up!'];
/** She has been hit by a hand the size of a door. */
export const LOST_HER_PLACE = 'She’s lost her *place*.';
/** It was nine seconds, a minute ago, and they come from round here. */
export const WHERE_WERE_WE: readonly string[] = ['…What were we saying? Something had *wings*.', 'Where was I? …Oh yes. *Behind Bram*.', 'What were we all shouting about?', '…It’s gone. It’ll come back to me.'];

// ---------------------------------------------------------------- him

export const TOLL: readonly string[] = ['*TOLL!*', '*NEXT!* …I SAID *NEXT*. I DIDN’T SAY *COME HERE*.', 'WHAT ARE YOU ALL *STOOD* THERE FOR?'];
/** To whoever is at the front. It is only ever a remark. */
export const AT_THEM: readonly (readonly [string, number, string])[] = [
  ['*YOU!* YOUR EARS DON’T *MATCH!*', PERKIN, 'They *don’t*, you know.'],
  ['YOU LOOK LIKE SOMETHING THAT’S BEEN *RETURNED!*', DUNSTAN, 'That’s *fair*.'],
  ['WHO KNITTED *YOU?*', MAUD, 'I’ll put that in the report.'],
  ['YOU’VE A FACE LIKE THE *BACK* OF SOMETHING!', PERKIN, 'He *remembered* me!'],
  ['I’VE SEEN BETTER QUEUES IN A *PIE!*', TOBIT, 'He’s on *form* today.'],
];
/** To her. As many people as laugh at it, that is how true it is. */
export const RUDE: Record<Rude, readonly string[]> = {
  feet: ['*TWO LEFT FEET!*', 'LOOK AT HER! SHE’S GOT TWO *LEFT FEET!*'],
  small: ['THERE’S *NOTHING* OF YOU!', 'I’VE HAD *BIGGER* THAN YOU IN MY *EYE!*'],
  spoon: ['YOU COULDN’T LIFT A *SPOON!*', 'SHE’S ARMS LIKE WET *STRING!*'],
};
export const LAUGHED: Record<Rude, readonly string[]> = {
  feet: ['Two *left* ones! They *are!*', 'She’s going round in a *circle!*', 'She’ll never get *shoes!*'],
  small: ['Nothing *of* her!', 'Where’s she *gone?*', 'Mind! You’ll *tread* on it!', 'She was *taller* than that on Thursday!'],
  spoon: ['Couldn’t lift a *spoon!*', 'She’s *dropped* it!', 'Give her a *little* spoon!'],
};
export const WEARS_OFF: Record<Rude, readonly string[]> = {
  feet: ['One’s a *right*. Look.'],
  small: ['She’s come *up* again.', 'Oh, *there* she is.'],
  spoon: ['She’s got it. She’s *got* it.'],
};
/** To the child. */
export const NOTHING_OF_HER = 'AND THERE’S NOTHING OF *HER* AT *ALL!*';
export const SO_THERE_WASNT = 'He said there was nothing of me. So there *wasn’t!* I went *under!*';
export const COME_ON: readonly string[] = ['It’s only his *leg!* You just go *under!*', 'Come *on!* He can’t turn *round!*', 'You have to be really, really *little!*'];

export const NOBODY_LAUGHED: readonly string[] = ['…NOBODY LAUGHED.', 'THAT WAS A *GOOD* ONE. …WASN’T IT?', '…I’LL DO IT AGAIN. *LOUDER*.'];
/** She rang while he was getting his breath. */
export const DROWNED: readonly string[] = ['I CAN’T HEAR MYSELF *THINK!*', 'YOU’VE A… WHAT? YOU’VE A *WHAT?*', 'WHO’S DROPPED A *PAN?*', 'I’D GOT A *GOOD* ONE, THEN.'];

/** They have stopped looking at him. */
export const NOBODYS_LOOKING: readonly string[] = ['What’s… why’s everybody so *tall?*', 'Oi. Oi! I’m *here!* Look at *me!*', 'Who’s put the hill *up?*', 'I was in the *middle* of something!'];
export const THATS_BETTER: readonly string[] = ['THAT’S BETTER.', 'AS I WAS *SAYING*.', 'WHERE WAS I? …*HERE*, THAT’S WHERE.'];
export const HIT_HIM: readonly string[] = ['*OW!*', 'You *HIT* me!', 'That’s my *KNEE!*', 'You can’t *DO* that! I’m *ENORMOUS!*'];
/** And when he is as big as all that, and it was only a woman with an old bell. */
export const DIDNT_NOTICE: readonly string[] = ['IS SOMEBODY *KNOCKING?*', 'HAS IT COME ON TO *RAIN?*', 'THERE’S A *MOTH* ON ME.'];
export const MY_HAND = '*OW!* WHAT’S SHE *MADE* OF?';

/** She is on the other side of him, and nobody has told him. */
export const BEHIND_YOU: readonly (readonly [number, string])[] = [
  [-1, '…WHERE’S SHE *GONE?*'],
  [PERKIN, 'She’s *behind* you!'],
  [-1, 'NOBODY’S ALLOWED *BEHIND* ME! I DON’T KNOW WHAT IT’S *LIKE* BACK THERE!'],
];

// ---------------------------------------------------------------- the pie woman

export const BY_THE_WATER: readonly string[] = [
  'Are you for the queue? You’re after me.',
  'I’m not getting my feet wet for *him*. I can wait here as well as there.',
  'He was rude to me. That’s all. It was only the once.',
  'It’ll be nineteen years. It was a Thursday.',
  'I’d tell him so myself, if there was anybody to carry me over.',
];
export const UP_WE_GO = 'Oh! …Go on, then. Mind the *pie*.';
/** All the way up the hill, from about the level of her ear. */
export const ON_THE_WAY: readonly string[] = [
  'I’m only going to *tell* him.',
  'They said he’d got big. They never said *that*.',
  'He used to be about so high. He’d a hat with a hole in it.',
  'No, I’m not pushing *in*. I’ve been here longer than any of you.',
  'He wasn’t a bad-looking man. He had nice *ears*.',
];
export const IN_THE_WET = 'That’s my *foot*. That’s my *foot* in it.';
export const SET_DOWN: readonly string[] = ['This isn’t it. This is just *some grass*.', 'I’ll walk back, shall I?'];

// ---------------------------------------------------------------- the lamb

export const THE_LAMB: readonly string[] = [
  'My lamb’s up there. *Behind* him.',
  'He doesn’t know. If he knew he’d only *say* something to her.',
  'She goes up after the thyme. Then she forgets she’s a *sheep*.',
];
export const AS_IF: readonly string[] = ['From down here it looks like he’s got her in his *hand*. He *hasn’t*.', 'Hold her *up!* So they can *see!*'];
export const YOU_DID_IT = 'Oh. …You did it. They’ll all go on about *you*, now.';
export const GONE_UP_AGAIN = 'She’s gone up *again*.';
export const HES_GOT_IT = 'He’s *got* it! He’s got the *LAMB!*';
export const IS_HE: readonly string[] = ['He’s *saving* it!', 'He’s got it ever so *gentle*.', 'Look at his little *finger!*', 'I always said he’d a kind *back*.', 'He’s keeping it *warm!*', 'Is he going to *eat* it? …He’s *not*, you know.', 'He must have *climbed* for that.', 'Well, I’m *ashamed* of us.'];
/** Held up in the wrong place. */
export const ONLY_HER: readonly string[] = ['She’s holding up a *sheep*.', 'Is she *selling* that?', 'That’s only *her*, with a lamb.'];

/** Something somebody does, and when. `-1` is him. */
export interface Beat {
  at: number;
  who?: number;
  text?: string;
  how?: 'shout' | 'talk' | 'mutter';
  act?: string;
}
export const HIM = -1;
export const PIES = -2;
export const GIRL = -3;
export const DROVER = -4;

export const KINDER: readonly Beat[] = [
  { at: 0.4, who: HIM, text: '…What? What are you all *looking* at?' },
  { at: 2.8, who: PERKIN, text: 'You’ve got the *lamb*, mister.', how: 'shout' },
  { at: 4.6, who: HIM, text: '…I’ve got a *lamb*.', act: 'palm' },
  { at: 6.8, who: HIM, text: 'Is it all right? Is it *meant* to do that?' },
  { at: 9.0, who: GIRL, text: 'Put her *down!*', how: 'shout' },
  { at: 10.3, who: HIM, text: 'I *am* putting her down!', act: 'lower' },
  { at: 13.2, who: GIRL, text: '…Thank you, mister.', act: 'home' },
  { at: 14.9, who: HIM, text: 'YOU’VE GOT…', how: 'shout' },
  { at: 16.9, who: HIM, text: '…You’ve got nice hands. For a lamb.' },
  { at: 19.0, who: DUNSTAN, text: 'That’s the nicest thing he’s ever said to *anybody*.' },
  { at: 20.8, who: HIM, text: 'MIND YOUR *HEADS!*', how: 'shout', act: 'knee' },
  { at: 22.2, act: 'settled' },
];

/** The first half of it is only an idea. Then it has to go over the hill and come back. */
export const BROTHER: readonly Beat[] = [
  { at: 0.5, who: HIM, text: '…Who’s *that?*', act: 'turn' },
  { at: 2.4, who: PERKIN, text: 'There’s *TWO* of them!', how: 'shout', act: 'moth' },
  { at: 4.4, who: HIM, text: 'I haven’t got a brother. I’d *remember*.' },
  { at: 7.2, who: HIM, text: '…I’d have been *rude* to him.' },
  { at: 9.8, who: HIM, text: 'I used to lay two spoons. You never *know*.', act: 'drover' },
  { at: 14.4, who: DROVER, text: 'Is it *true?* It’s all over Low Carding! Your *brother’s* come!', how: 'shout' },
  { at: 17.0, who: HIM, text: '…They’re saying *that?*' },
  { at: 18.6, who: DROVER, text: 'They’ve aired a *bed*.' },
  { at: 20.4, who: HIM, text: 'I’VE GOT A *BROTHER!*', how: 'shout', act: 'weep' },
  { at: 23.0, who: HIM, text: 'Look at him. He’s got my *nose*. He’s only *little*.' },
  { at: 25.6, who: HIM, text: 'LET HIM *THROUGH!* THAT’S *FAMILY!*', how: 'shout', act: 'knee' },
  { at: 27.0, act: 'settled' },
];

/** What it was, in the end. */
export const INSULTED: readonly Beat[] = [
  { at: 0.0, act: 'hush' },
  { at: 0.6, who: PIES, text: 'Put me down, love.', act: 'down' },
  { at: 2.6, who: PIES, text: 'Hello, Grutch.' },
  { at: 4.4, who: HIM, text: '…It’s the *pie* woman.', act: 'row' },
  { at: 6.6, who: PIES, text: 'You said I’d a face like a dropped pie.' },
  { at: 9.2, who: HIM, text: 'You *had* dropped a pie.', act: 'row' },
  { at: 11.4, who: PIES, text: 'I dropped it because you *shouted*.' },
  { at: 13.8, who: HIM, text: 'There was a *cart* coming. You were stood in the road.', act: 'row' },
  { at: 16.8, who: PIES, text: '…Was there?' },
  { at: 18.2, who: HIM, text: 'And then I didn’t know what to say. So I said the thing about your face.', act: 'row' },
  { at: 21.6, who: PIES, text: 'You might have *told* me.' },
  { at: 23.4, who: HIM, text: 'There were people *looking*.', act: 'row' },
  { at: 26.0, who: PERKIN, text: 'Is that *him?* …He’s *little*.' },
  { at: 28.0, who: PIES, text: 'I’ve brought you a pie. It’s Thursday’s.' },
  { at: 30.2, who: HIM, text: '…Is it a dropped one?' },
  { at: 32.0, who: PIES, text: 'Budge up.', act: 'sit' },
  { at: 33.4, act: 'settled' },
];

export const FOUGHT: readonly Beat[] = [
  { at: 0.4, who: HIM, text: '…You *hit* me.' },
  { at: 2.6, who: HIM, text: 'Nobody’s ever *hit* me.' },
  { at: 5.0, who: HIM, text: 'I only ever *said* things.' },
  { at: 7.4, who: HOB, text: '…Was that *it?*' },
  { at: 9.0, who: NOB, text: 'He’s only *little*.', act: 'go' },
  { at: 11.0, who: BRAM, text: 'He was only *rude*. When you think about it.' },
  { at: 13.2, who: GIRL, text: 'Where’s he *going?* …People come for *him*.', how: 'shout' },
  { at: 14.6, act: 'settled' },
];

/** Through at last, one after another. */
export const AT_LAST: readonly (readonly [number, string])[] = [
  [PERKIN, 'I’m *first!* I’m… what’s it *for*, being first?'],
  [DUNSTAN, 'Is this the other side? It’s just the *same*.'],
  [MAUD, 'By the left! …By the *other* left, Dunstan.'],
  [ANSEL, 'I’ll miss it. You got to know people.'],
  [JESSOP, 'Three days. For *that*.'],
];
export const STEPS_OVER: readonly string[] = ['Mind how you go. …*Pudding-head*.', 'Lovely evening. You look *dreadful*.'];

/** For checking that nobody ever says the same thing twice. */
export function everyGapLine(): string[] {
  const of = (x: Record<string | number, string | readonly string[]>): string[] => Object.values(x).flatMap((v) => v);
  return [
    ...of(OH_ITS_YOU), ...of(HAD_IT_FROM), ...of(WAITING), ...IN_THE_QUEUE.flatMap(([, a, , b]) => [a, b]), ...PLACE, ...WHERE_WERE_WE, ...TOLL,
    ...AT_THEM.flatMap(([a, , b]) => [a, b]), ...of(RUDE), ...of(LAUGHED), ...of(WEARS_OFF), NOTHING_OF_HER, SO_THERE_WASNT, ...COME_ON, ...NOBODY_LAUGHED, ...DROWNED,
    ...NOBODYS_LOOKING, ...THATS_BETTER, ...HIT_HIM, ...DIDNT_NOTICE, MY_HAND, ...BEHIND_YOU.map(([, t]) => t), ...BY_THE_WATER, UP_WE_GO, ...ON_THE_WAY, IN_THE_WET, ...SET_DOWN,
    ...THE_LAMB, ...AS_IF, YOU_DID_IT, GONE_UP_AGAIN, HES_GOT_IT, ...IS_HE, ...ONLY_HER, ...AT_LAST.map(([, t]) => t), ...STEPS_OVER, LOST_HER_PLACE,
    ...[KINDER, BROTHER, INSULTED, FOUGHT].flatMap((b) => b.flatMap(({ text }) => (text ? [text] : []))),
  ];
}
