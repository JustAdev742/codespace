// Pell, who is eleven, and has run away from the Drawlatch Company, and is a terrible liar. Everything she says
// when nobody has asked her to tell a story. She is the only person in this valley who has seen her on two
// different days, so she is the only one who has noticed.

import type { ThingId } from '../tale.ts';
import type { CryId } from '../types.ts';

/** The first time. She has come over the wall to look at somebody who was in the town this morning. */
export const IS_IT_YOU: readonly string[] = ['Is it *you?*', 'It *is* you. You’re *shorter*.'];
/** Whatever it was they said she was, this morning, it isn't here. There is nobody here to say it. */
export const THIS_MORNING: Record<ThingId, string> = {
  goat: 'You’d little *horns*, this morning. Where’ve they gone?',
  bull: 'You’d *horns*, this morning. Where’ve they gone?',
  king: 'You’d a *crown* on, this morning. Have you lost it?',
  arms: 'You’d ten *arms*, this morning. Where d’you put them?',
  grip: 'You couldn’t let *go* of things, this morning. Is it better?',
  hot: 'Your hands were going *tsss*, this morning. Do they hurt?',
  fire: 'You were on *fire*, this morning. Did somebody put you out?',
  wings: 'You’d *wings*, this morning. Did they come off?',
  church: 'You’d a *church* on, this morning. Where’ve you put it?',
  river: 'You were all over *puddles*, this morning. Where’ve they gone?',
  strides: 'You kept *going past* things, this morning. Have you stopped?',
  hooves: 'You’d *hooves*, this morning. Where’ve they gone?',
  giant: 'You’d a shadow like a *house*, this morning. Where’s it gone?',
  crows: 'You were *birds*, this morning. Where’ve they gone?',
  unseen: 'I couldn’t *see* you, this morning. I can see you now.',
  twin: 'You’d two *heads*, this morning. Did you have a row?',
  turnip: 'You’d a *turnip* on, this morning. Did somebody eat it?',
  honest: 'You’d never told a *lie*, this morning. What’ve you been doing?',
  green: 'You’d *leaves* on, this morning. Is it autumn?',
  gold: 'You’d gold *hands*, this morning. Did you spend them?',
  pinch: 'You’d everybody’s *spoons*, this morning. Did you give them back?',
  iron: 'You were *iron*, this morning. You’ve gone soft.',
  tail: 'You’d a *tail*, this morning. Where does it go?',
  rain: 'You’d your own *rain*, this morning. Have you used it up?',
  ghost: 'You’d no *feet*, this morning. I can hear you now.',
  frost: 'It was all *white*, this morning, where you’d been. Do it again.',
  dance: 'You couldn’t stand *still*, this morning. You’re doing it now.',
  dead: 'You were *dead*, this morning. I’m glad you’re not.',
  night: 'It got *dark*, this morning. And it was morning.',
  wolf: 'You’d a *wolf*, this morning. Did you leave him with somebody?',
};
export const WHO_I_AM: readonly string[] = ['I’m Pell. I was the back half of a horse. I was *good*. You couldn’t tell.', 'I’ve run away. This is me, doing it.'];
/** She has a go. */
export const LET_ME: readonly string[] = ['I do stories. I’ll do *you*. You just sit there.', 'So there was this woman. And she’d a great big *coat* on…'];
/** And whatever she does about it is an answer. */
export const COAT: Record<'grow' | 'forget' | 'sweeten' | 'sour' | 'nothing', string> = {
  grow: 'It’s *funny?* It was bigger, then. It was the biggest coat in the *world*. There were people *living* in it.',
  forget: '…All right. She’d no coat. She was *freezing*.',
  sweeten: 'Is that for *me?* …It was a *lovely* coat. She gave it to a dog.',
  sour: '…Did you *pinch* it?',
  nothing: 'You don’t say much. That’s all right. I say *loads*.',
};
/** Then there are some men. */
export const SOME_MEN: readonly string[] = ['…There’s some men.', 'There’s *lots* of men.', 'I’ll go on the wall. I’ll *shout*. I’m good at shouting.'];
export const STAND_THERE = 'Stand where you *are!*';

/** Any other night. */
export const AGAIN: readonly (readonly string[])[] = [
  ['I’ve been practising. Listen. *She’s on*… no. I’ll do it when it’s real.', 'I told a cow about you. It *left*.'],
  ['They’ve got you doing all sorts, in the town. I didn’t start *all* of it.', 'I’ve been thinking about what you’d be, if it was up to me.'],
  ['You were in my dream. You didn’t say anything in that *either*.', 'I had a letter from the Company. They’ve put a *dog* in the back of the horse.'],
  ['I can do your walk. Do you want to see me do your walk? …No.', 'If I was you I’d have a *go* at them. I’d say, *listen*. I’d say, …what would you say?'],
];
/** When there is somebody else on the other log. */
export const TWO_OF_YOU: readonly string[] = ['There’s *two* of you.', 'Is that hat on *purpose?*'];
export const GONE_NOW = 'Where’s the other one gone? The one with the hat.';

/** Up there. */
export const ON_THE_WALL: readonly string[] = ['I can see *everything* from up here!', 'I’m up! I’m on the *wall!* Go *on!*', 'Go where I can *see* you!'];
/** It has just struck her. */
export const OH: readonly string[] = ['Oh! *Oh!*', 'Wait. *Wait*. You’re…', 'I’ve got it! It’s…', 'Don’t *move!*', 'You look *just* like…', 'Stay there! I’ve *got* one!'];
/** Near enough. Everybody has heard it by now, so it had better be true. */
export const WRONG: Record<CryId, { cry: CryId; shout: string }> = {
  fire: { cry: 'wings', shout: 'She’s got *wings!* They’re all… *orange!*' },
  wings: { cry: 'fire', shout: 'She’s on *fire!* It’s… *white* fire!' },
  giant: { cry: 'crows', shout: 'She’s all *birds!* She’s… *one big bird!*' },
  crows: { cry: 'giant', shout: 'She’s *enormous!* She’s… *flapping!*' },
  horns: { cry: 'arms', shout: 'It’s got *arms!* On its *head!*' },
  arms: { cry: 'horns', shout: 'It’s got *horns!* All down the *side!*' },
  iron: { cry: 'ghost', shout: 'She’s a *ghost!* A really *heavy* one!' },
  ghost: { cry: 'water', shout: 'She’s walking on… on *clouds!*' },
  water: { cry: 'ghost', shout: 'She’s come off at the *ankles!*' },
  twin: { cry: 'giant', shout: 'She’s *enormous!* She goes all the way *round!*' },
};
export const THAT_WILL_DO: readonly string[] = ['…That’ll *do!*', '…I *meant* that!', '…It’s the *same thing!*'];
export const TOO_LATE: readonly string[] = ['Oh. No. You *moved*.', 'It was there a *second* ago.', 'I was just *going* to say something.', 'Do it *again!* I wasn’t ready!'];
export const DID_IT: readonly string[] = ['I did that one! That was *me!*', 'Did you *hear* me?', 'I got it *right!*', 'That’s what it *looked* like!'];
/** And about her, from down there. */
export const A_CHILD: readonly string[] = ['There’s a *child* on that wall.', 'Whose is *that?*', 'Somebody get her *down* from there.', 'Is that a *tail?*'];

/** He is lying on his back in the stubble, and she has climbed down to have a look at him. */
export const CAN_I: readonly string[] = ['Can *I* tell them?', 'He’ll get it wrong. I’d get it wrong *better*.'];
/** If it was her that was on her back. They have all gone home. */
export const ARE_YOU_DEAD: readonly string[] = ['Are you *dead?* …You look a *bit* dead.', 'They said you were dead. I said, she’s only *lying* there.', 'Up you get. You’re not *supposed* to stay down.'];
/** If she never let him go. */
export const HAVING_A_SLEEP = '…Is he having a *sleep?*';
/** Down the road, in the dark. */
export const WALKING: readonly (readonly string[])[] = [
  ['There’s nobody’s lamp lit. They’re all down at the one *fire*.', 'If you were the front, and I was the back, we could be a *horse*.', 'It smells of fish. That’s *them*.', 'Do you mind it? When they do you all big?', '…*I’d* not mind it.'],
  ['I always tell it too big. I can’t *help* it. It comes out big.', 'You could hold my tail, if you’re frightened.', 'You were good tonight. I’m going to say you were *better*.', 'Does it hurt? When it’s the wrong one?', '…I’ll try and get it *right*.'],
  ['I know which foot you’ll go off on, now. It’s the *left*.', 'You hum. Did you know you hum?', 'It’s a nice one. It’s a bit *flat*.', 'I shan’t tell anybody that. That’s just *yours*.', '…I’ve got quite a lot of those.'],
];
/** They have just been talking about her. */
export const THATS_HER = '…That’s *her*. That’s the *coat*.';
/** Whoever's fire it is: what they shout when they see somebody coming, what they say when it is her, and what they say when there is another one. */
export const HOSTS: Partial<Record<string, { sit: string; is: string; elbows: string }>> = {
  marrow: { sit: 'Sit, if you’re sitting. There’s a man here with a *story*.', is: 'Is it? Budge up, then. We were just *doing* you.', elbows: 'And *another* one. Shove along, you. You’re all *elbows*.' },
  yarrow: { sit: 'You’ll want to *sit*. They shut the gate at dark, and they’ve lost count of the *key*.', is: 'It’s never. He’d only just said what you were *like*. …What was it he said?', elbows: 'There’s *two* of you. …Was there two of you when I *looked?*' },
};
export const WITH_ME = 'She’s with *me*.';
/** If he is still lying in a field with his eyes shut. */
export const HE_IS_ASLEEP = 'There *was* a man. He’s having a lie-down. I’ll do his bit.';

/** When the others are asleep. */
export const GOODNIGHT: readonly string[] = ['I’d have said it right. I only wanted it to be *good*.', 'They’ll all have it by morning. It goes in at the *ears*.', 'I like you like this. You’re the right *size*.'];
/** It is getting light. */
export const GET_UP: readonly string[] = ['Get *up*. It’s got there before us.', 'I can hear them *shouting*. They’ve all had it for breakfast.', 'It went over the bridge without paying. I *saw* it.'];
export const STOPS_HERE: readonly string[] = ['I’ll stop here. …You’re better when I’m not *looking* at you.', 'I’m stopping on this side. If I come in, you’ll be *short* again.', 'Go on. I’ll be here. Somebody’s got to know which one you *are*.'];

export function everyCampLine(): string[] {
  const out: string[] = [];
  for (const pool of [IS_IT_YOU, WHO_I_AM, LET_ME, SOME_MEN, ...AGAIN, TWO_OF_YOU, ON_THE_WALL, OH, THAT_WILL_DO, TOO_LATE, DID_IT, A_CHILD, CAN_I, ARE_YOU_DEAD, ...WALKING, GOODNIGHT, GET_UP, STOPS_HERE]) out.push(...pool);
  for (const h of Object.values(HOSTS)) if (h) out.push(h.sit, h.is, h.elbows);
  out.push(...Object.values(THIS_MORNING), ...Object.values(COAT), ...Object.values(WRONG).map((w) => w.shout), STAND_THERE, GONE_NOW, THATS_HER, WITH_ME, HE_IS_ASLEEP, HAVING_A_SLEEP);
  return out;
}

/** What a friend calls across a field, when there is no time to say why. By which way it is on *their* side of it. */
export const CALLS: Record<'left' | 'right' | 'on' | 'back' | 'there', readonly string[]> = {
  left: ['Left! *Left!*', 'No, *left!*', 'Go *left!*'],
  right: ['Right! *Right!*', 'The other way. *Right!*', 'Go *right!*'],
  on: ['Further! Go *on!*', 'Keep *going!*', 'Away from you! *On!*'],
  back: ['Back a *bit!*', 'Come *back!*', 'Towards you! *Back!*'],
  there: ['*There!* Stop!', 'Stop. *Stop*. There.', 'Don’t you *move!*'],
};
export const everyCall = (): string[] => Object.values(CALLS).flat();
