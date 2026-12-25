// What gets said over a kitchen table by somebody who has met her. None of it is about anything she has done.

import type { ThingId } from '../tale.ts';

/** From indoors, to whoever that is out there. She knows who that is out there. */
export const CALLS: readonly string[] = [
  'Is that *you?* It’s open.',
  'It’s on the latch. It’s always on the *latch*.',
  'I can hear you *hovering*.',
  'Wipe your feet. I’ve just done that *floor*.',
];
/** When she comes in. */
export const ENTERS: readonly string[] = [
  'There you are. …And look at the *state* of you. Sit.',
  'Oh, it’s *you*. Good. …*Sit*.',
  'Shut the door. You’re letting them all *in*.',
  'Sit, sit. It’s been *ready*.',
];

/** What there is to do about the coat, a different thing every time; and when it is done. */
export type Stitch = { at: number; text?: string; act?: 'round' | 'mend' | 'done' };
export const AT_THE_TABLE: readonly (readonly Stitch[])[] = [
  [
    { at: 0.2, act: 'round' },
    { at: 1.7, text: 'Give me that elbow.', act: 'mend' },
    { at: 4.3, text: 'Who did *this* one?' },
    { at: 6.5, text: '…That’s been done by a *man*.' },
    { at: 9.6, text: 'Hold still. I’m not sewing you to *me*.' },
    { at: 13.0, text: 'There. That’ll *hold*. …The rest of it’s only tacked *on*.', act: 'done' },
    { at: 16.2 },
  ],
  [
    { at: 0.2, act: 'round' },
    { at: 1.7, text: 'Elbow.', act: 'mend' },
    { at: 3.8, text: '…That’s *held*, that has.' },
    { at: 6.4, text: 'It’s good wool. It’s off a sheep I *knew*.' },
    { at: 9.4, text: 'I’ll do the other one while it’s here.' },
    { at: 12.2, text: 'There. Now you’re *level*.', act: 'done' },
    { at: 14.4 },
  ],
  [
    { at: 0.2, act: 'round' },
    { at: 1.7, text: 'You’ve lost a *button*.', act: 'mend' },
    { at: 4.2, text: 'They’ve been shouting for you out there since it got light. I said, she’ll want her *breakfast*.' },
    { at: 8.4, text: 'I’ve one here. It doesn’t *match*.' },
    { at: 11.2, text: '…It’s *on*, though.', act: 'done' },
    { at: 13.4 },
  ],
  [
    { at: 0.2, act: 'round' },
    { at: 1.7, text: 'Is that your good coat?', act: 'mend' },
    { at: 4.0, text: 'It’s your *only* coat.' },
    { at: 6.6, text: 'I’ve let it out a bit, across the back. Somebody’s been *feeding* you.' },
    { at: 10.2, text: 'There. Same as it *was*.', act: 'done' },
    { at: 12.4 },
  ],
];

/** She has come to the end of something that she didn’t put there. */
export const NOT_MINE: readonly string[] = [
  'There’s one here that isn’t *mine*.',
  'And there’s *another* of them.',
  'You’re trailing. …All down the *back*.',
  'What’s this one when it’s at *home?*',
];
export const LEFT_IT: readonly string[] = ['Leave it, then. It’ll only *catch* on something.', 'Well, it’s *there*. It’s not going anywhere.'];

/** She has seen where it goes, and it isn't news to her. */
export const SHALL_I: Record<ThingId, string> = {
  goat: 'You’ve no more horns than I have. Shall I?',
  bull: 'Nobody’s got a bull’s *head*. I’ve seen the back of yours. Shall I?',
  king: 'King of *what?* Shall I?',
  arms: 'Two. I’ve *counted*. Shall I have the others off?',
  grip: 'You couldn’t get the lid off my *jam*. Shall I?',
  hot: 'Your hands are *freezing*. Shall I?',
  fire: 'You’ve never been on fire in your life. You’re *damp*. Shall I?',
  wings: 'You came in by the *door*. Shall I?',
  church: 'There’s no church on here. There’s a *draught*. Shall I?',
  river: 'My floor’s wet. That’s not a miracle, that’s your *boots*. Shall I?',
  strides: 'It took you half an hour to get here from the *gate*. Shall I?',
  hooves: 'You’re a five, in a boot. I’ve *seen* them. Shall I?',
  giant: 'You’re not big. You’re in a big *coat*. Shall I?',
  crows: 'You don’t even *like* birds. Shall I?',
  unseen: 'I can see you *perfectly* well. Shall I?',
  twin: 'I’ve seen to one hood, and there was one *head* in it. Shall I?',
  turnip: 'I know a turnip. I’ve *peeled* enough. Shall I?',
  honest: 'You told me you *liked* the porridge. Shall I?',
  green: 'You sat by my geranium and it *died*. Shall I?',
  gold: 'I’ve held that hand. It’s a *cold* hand, that’s all. Shall I?',
  pinch: 'You brought me *back* a spoon I’d not missed. Shall I?',
  iron: 'Iron doesn’t get *gooseflesh*. Shall I?',
  tail: 'I’ve walked *behind* you. There’s no tail. Shall I?',
  rain: 'My washing’s *dry*. You’ve been stood by it ten minutes. Shall I?',
  ghost: 'Ghosts don’t have *seconds*. Shall I?',
  frost: 'There’s nothing wrong with those feet but the *boots*. Shall I?',
  dance: 'You sat still for me a whole *hour*. Shall I?',
  dead: 'You’re *warm*. You’re warm and you’ve had two bowls. Shall I?',
  night: 'I’ve been up since five, and it’s been *light* since six. Shall I?',
  wolf: 'He’d have had my *bacon*. Shall I?',
};
/** Once, the first time. */
export const WONT_GO_BACK = 'It won’t go back *on*, mind.';
export const SNIPPED: readonly string[] = ['There. …You’ll feel a *draught*.', 'Off it comes. There was hardly anything *holding* it.', 'That’s better. You’ve got a *neck*.', 'There. I’ll keep it. It’ll do to *stuff* something.'];
export const NOT_SNIPPED: readonly string[] = ['No? …No. It’s quite *smart*, from a way off.', 'You’re fond of that one. …I won’t *ask*.', 'It’s your coat.'];

export const EAT_UP: readonly string[] = ['Eat up. It’s the same porridge.', 'It’s gone *thick*. You like it thick.', 'There’s *more*.', 'That’s what you came for. Don’t tell me it isn’t.'];

/** Outside, about somebody who hasn't come to look. */
export const ISNT_COMING: readonly string[] = [
  'Goody Lovage isn’t coming out. She says she’s *seen* you.',
  'I knocked for Goody Lovage. She said, is it only *her?*',
  'Goody Lovage says she’ll see you *after*. She says bring your elbows.',
  'She’s not come out again. She says you know where she *lives*.',
];

/** To her, by people who were kneeling to her a minute ago, and would like to know where she has gone. */
export const WHERES_SHE_GONE: readonly string[] = [
  'Have you seen her? She was *here*.',
  'She was stood right where you are. …Mind out, you’re *stood* in it.',
  'You’re not her. I’ve *met* her.',
  'About so high, she was. …No. *Higher*.',
  'Have you come with her? Do you do her *bags?*',
  'She’ll be down the quay by now. She’s very *quick*.',
  'Are you anybody? …No, you’re all right. Stay there.',
];
/** And by anybody who saw her go in at that door, once she has come out of it again. */
export const IN_THERE: readonly string[] = [
  'She’s gone in *there*. You’d have had to *squeeze* past her.',
  'Excuse me, love. We’re waiting for somebody to come *out*.',
  'Is she still in there? What’s she *having?*',
  'Did you see her in there? What’s she like *sat down?*',
];

// ---------------------------------------------------------------- up the hill, and down the other side

/** The pie woman, who has been carried, and would sooner have walked. */
export const LIKE_THE_SHEEP: readonly string[] = ['You want to put your feet where the *sheep* do. Not where you’d *like* to.', 'They’ve never once been up it in a *straight line*.'];
/** The old shepherd, first thing in the morning, about the piece of a bell. */
export const FROM_THE_HIP: readonly string[] = [
  'Have you ever been *shown* how to swing that?',
  'You swing that like a wet *towel*. …From the *hip*.',
  'There. *Now* it’s a crook.',
];
/** Two people in grey. They only say what they can see; and they don't do anything for anybody they have only just met. */
export const HANGING_OFF = 'There’s a thread hanging off that.';
export const ONLY_JUST_MET = 'It isn’t so. I’d have it off you. …I’ve only just *met* you, though.';

export function everyVisitLine(): string[] {
  return [
    ...CALLS, ...ENTERS, ...AT_THE_TABLE.flatMap((b) => b.flatMap(({ text }) => (text ? [text] : []))), ...NOT_MINE, ...LEFT_IT, ...Object.values(SHALL_I), WONT_GO_BACK, ...SNIPPED, ...NOT_SNIPPED, ...EAT_UP,
    ...ISNT_COMING, ...WHERES_SHE_GONE, ...IN_THERE, ...LIKE_THE_SHEEP, ...FROM_THE_HIP, HANGING_OFF, ONLY_JUST_MET,
  ];
}
