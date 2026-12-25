// Everything anybody says in Tenter. They have all come a long way, and they have all got a good view, and it isn't of her.

import type { AnyKey } from '../souls.ts';
import type { PartId } from '../types.ts';
import type { Where } from '../cost.ts';

export type Bit = readonly [who: 'pell' | 'docket' | 'tack' | 'lark' | 'it', text: string, wait?: number];

// ---------------------------------------------------------------- on the way in

export const COMING: readonly Bit[] = [
  ['pell', 'That’s *Tenter*. There isn’t a bigger one.'],
  ['pell', 'Stand up straight. It’ll be the best yet, this.', 1.2],
];
/** He has had this conversation six times since breakfast. */
export const DESK_ASKS = 'Name?';
export const DESK_WAITS = 'Another one.';
export const DESK_LOOKS = 'Coat. Hood. Bit of iron.';
export const DESK_WRITES = '*Nobody.* One. …In you go.';
export const DESK_AGAIN: readonly string[] = ['You’ve been *in*.', 'It’s one each.', 'I’ve got you down already. *Nobody*, with a line through it.'];

/** The music plays. */
export const NOTHING: readonly Bit[] = [
  ['pell', '…It’s not doing it.', 0.6],
  ['pell', 'Go out, and come in *again*.', 0.7],
];
export const HUSHED = '*Shh!*';
export const THERE_SHE_IS = 'There she *is*!';
export const announced = (name: string): string => `*${name.charAt(0).toUpperCase() + name.slice(1)}!* That’s who that is!`;
export const PELL_SEES: readonly Bit[] = [
  ['pell', '…That’s *you*.', 0.9],
  ['pell', 'That’s you, up there. It’s got your *boots* on.', 0.9],
  ['pell', 'Does it *know*?', 5],
];

// ---------------------------------------------------------------- in the crowd

/** They look round. They all know her. None of them knows her. */
export const TURNS: Partial<Record<AnyKey, readonly string[]>> = {
  mump: ['Mind the sheep. She’s come to *see* her.', 'Not in front of the sheep, love.'],
  comfit: ['Some of us have been here since *five*.', 'If you want one of those coats, there’s a stall.'],
  tib: ['The coat’s wrong.', 'You’ve got her walk, though. A bit.'],
  odo: ['Hers has got more *buttons*.', 'That’s not how she stands. *That’s* how she stands.'],
  marrow: ['I knew her, you know. *Before*.', 'I’ve had her in a boat. You’d not think it now.'],
  tunnock: ['My uncle had one of those. *Smaller*.', 'I’d have done the food for this.'],
  crake: ['You’ll want a hat, stood there. Bits come off.', 'It’s free to look. I asked.'],
  bannock: ['I’ve brought her a bun. …It’s not for *you*.', 'She used to come in the shop.'],
  clout: ['She’s never as short as that.', 'I’d have thought they’d have got the hood right.'],
  peg: ['Are you being her? …You’re not very *good*.', 'You have to do the voice.'],
  reeve: ['We had her *first*. It’s on our sign.', 'I named her, you know. I just looked at her and it came out.'],
  wick: ['Speak up! …Oh. You didn’t.', 'She waved at me. She’s waved at everybody. But she *meant* it, at me.'],
  sallow: ['I was up on the wall when she came in. I said so at the time.', 'Do you mind?'],
  sculley: ['She pulled me out of a river once. …Or I fell in one. It’s the same river.', 'There’s a lot of you about today.'],
  fell: ['She’s *grown*.', 'I said she was that big. Nobody believed me.'],
  mab: ['Isn’t she *good*. You can see it from here.', 'She’s got a kind foot.'],
  dag: ['She’d not spit on you.', 'Look at that. All that thread. There’s people *cold*.'],
  quill: ['I’ve got her in nine verses. She doesn’t *fit*.', 'What rhymes with *that*?'],
};
/** She has been stood at the back of it for a while. */
export const GO_ON = 'Well, go *on*. Go and have a look at it.';
/** And the ten of them who ran. They have a banner. It says that they were there. */
export const RAN: Readonly<Record<number, readonly string[]>> = {
  0: ['*We* were there, you know. We were there *first*.'],
  1: ['She was taller.'],
  2: ['She’s filled out.'],
  3: ['I’ve got her on a plate.'],
  4: ['My mother’s *that* proud.'],
  5: ['You should have seen her with the fire going.'],
  6: ['I’d run again. I’d run right now.'],
  7: ['She looked right at me, *again*.'],
  8: ['I let her win.'],
  9: ['She was at our wedding. In a manner of speaking.'],
};
/** With their backs to her, to each other. */
export const AMONG: readonly (readonly [AnyKey, string, AnyKey, string])[] = [
  ['tib', 'I’m being the *horns*.', 'odo', 'You were the horns yesterday.'],
  ['comfit', 'What’s it *do*?', 'crake', 'It doesn’t do. It *is*.'],
  ['bannock', 'She’ll be tired, stood there.', 'clout', 'She’s only the one leg on the ground. She’s *resting* the other.'],
  ['marrow', 'I had her in my boat.', 'sculley', 'You had a *goat* in your boat.'],
  ['reeve', 'It’s good for trade.', 'tunnock', 'Whose?'],
  ['wick', 'Is it on yet?', 'sallow', 'It’s been on for a *fortnight*, Wick.'],
  ['mab', 'They say she never sleeps.', 'fell', 'Where’d she *lie down*?'],
];
export const SHUSH: readonly string[] = ['*Shhh!*', 'There’s one in every crowd.', 'Not *now*.', 'Whoever’s doing that, *stop* it.'];
export const HANDS_OFF: readonly string[] = ['Don’t *touch* her!', 'There’s a queue for that!', 'You’ll have her *over*!'];

// ---------------------------------------------------------------- it

export const LOOKS_DOWN: readonly (readonly [AnyKey, string])[] = [
  ['tib', 'She’s looking at *me*!'],
  ['odo', 'She’s *never*. She’s looking at me.'],
];
/** The only thing anybody ever said about her that was so. It has been saving it. */
export const ONLY = 'It’s only a man in a *coat*.';
export const KNEELS: readonly (readonly [AnyKey, string])[] = [['mab', 'She’s picking somebody *up*!'], ['comfit', 'I’ve been here since *five*!']];
export const PUT_OUT_KIND = 'Aah.';
export const PUT_OUT_CRUEL = 'Serves them *right*.';
export const PELL_AFTER: readonly Bit[] = [['pell', 'It put you *out*.', 0.8], ['pell', 'It put you out like a *cat*.', 1.2]];
export const DESK_OUT = 'Out already? …*Nobody.* One. *Out.*';

// ---------------------------------------------------------------- outside

const MANY = ['No', 'One', 'Two', 'Three', 'Four', 'Five'] as const;
export const LARK_TELLS: readonly Bit[] = [
  ['lark', '…I *stopped*.', 0.8],
  ['lark', 'Three weeks since. I was doing the voice. I stopped. …And it didn’t.', 1.0],
  ['lark', 'I thought it was me. I went and had a lie down.', 1.2],
];
export const tackTells = (ends: number): readonly Bit[] => [
  ['tack', `${MANY[ends] ?? 'Five'} ${ends === 1 ? 'end' : 'ends'}, it’s got. For all the size of it.`, 1.4],
  ['tack', 'I’ve had the big shears to it. You can’t cut it from *here*.', 0.9],
  ['tack', 'Whoever saw it first has still got hold. They’ve only to let *go*.', 0.9],
  ['lark', 'And *say* so. Out loud. I’ve been trying to think who’d do that.', 0.9],
];
/** She can tell where any of it was spun. */
export const SPUN: Readonly<Record<Where, readonly string[]>> = {
  field: ['That’s off a field. You can smell the *smoke* on it.', 'Stubble, that one. It’s got bits in.', 'That was somebody running. Look at the twist.'],
  landing: ['That’s river. It’s still *wet*.', 'River again. They only have the one sort of knot.'],
  pass: ['That’s hill thread. Nobody else spins it that tight.', 'That’s been over a mountain. In a *hurry*.', 'Hill. There’s sheep in it.'],
  fire: ['That’s off a boatman. It’s got his dinner on it.', 'Somebody’s sat on this one.'],
  market: ['That’s only ballad. It comes undone if you look at it.', 'Ballad. It’s all loops.'],
};
export const TACK_NEXT: readonly string[] = ['That one’s done. Mind the hook.', 'There. You could wipe your feet on it now.', 'That’s come away lovely.', 'That’s the last of the river out of it.'];
/** What she does for a living, where she comes from. */
export const FAST_ASKS: readonly Bit[] = [
  ['tack', 'I could make one of them *fast*. If you’re fond of it.', 1.4],
  ['tack', 'It’d never come off. Not off *it*. Not off you.', 0.8],
];
export const FAST_DONE = 'There. That’ll see you *out*.';
export const LARK_FAST = '…You’ll never get through a door again.';
export const LARK_WAITS: readonly string[] = [
  'I’d come. I’d only make it *worse*.',
  'It’s smaller. Isn’t it? I thought I’d be pleased.',
  'It used to finish my sentences.',
  'I taught it that. With the foot.',
  'They’ve started asking for their money back.',
];
/** She wants to go back in, and there is still more of it than there is of her. */
export const NOT_YET: readonly string[] = ['It’ll only put you *out* again.', 'Not while it’s got a hold of *that*.'];
export const ALL_DONE: readonly Bit[] = [['tack', 'That’s all of them. …It’ll be wondering where everybody’s gone.', 1.0], ['lark', 'You go in. I can’t. I’d only start doing the *voice*.', 1.0]];

// ---------------------------------------------------------------- and in there, meanwhile

/** What they make of it, from underneath. */
export const COMES_OFF: Readonly<Record<PartId, readonly (readonly [AnyKey, string])[]>> = {
  head: [['tib', 'Its *head’s* coming off!'], ['odo', 'There’s another one *under* it.']],
  hands: [['bannock', 'What’s it done with its *hands*?'], ['clout', '…They’re just hands.']],
  back: [['marrow', 'It had something on its *back*.'], ['sculley', 'It never did.']],
  feet: [['peg', 'It’s got *feet*!'], ['crake', 'Everybody’s got feet.']],
  shadow: [['wick', 'It’s come over all *bright*.'], ['sallow', 'That’s the sky, Wick. It was behind her.']],
};
export const SNOWS: readonly (readonly [AnyKey, string])[] = [
  ['comfit', 'It’s *snowing*.'], ['crake', 'That’s *wool*. Get a bag.'], ['tunnock', 'That’s in the soup, now.'], ['mump', 'It’s all over the sheep. You can’t tell which is which.'], ['bannock', 'It’s in my *hair*.'],
];
export const renamed = (name: string): string => `…*${name}*, then. That’s who that is.`;
export const WHO_IS_IT: readonly Bit[] = [['docket', 'Who *is* that?', 1.2], ['docket', '*Nobody.* One.', 1.6]];
export const GOING_HOME: readonly (readonly [AnyKey, string])[] = [
  ['comfit', 'I got up at *five*.'], ['marrow', 'I had her in my boat, you know. …Somebody. I had *somebody*.'], ['tib', 'Can we be sheep?'], ['reeve', 'We’ll have to do something about the sign.'],
];

// ---------------------------------------------------------------- when they have all gone home

/** It has got as far as this with every one of them. */
export const BROKEN: readonly string[] = ['She’s *on*…', 'It’s *got*…', 'Look at the *si*…', 'It’s only a…'];
export const MAY_I = '…Can I *stay*?';
export const STAYED: readonly Bit[] = [['it', '…What do I *say*?', 1.2], ['pell', 'Nothing. She never does.', 1.1], ['pell', 'You can carry *this*.', 1.4]];
export const WENT: readonly Bit[] = [['it', '*Oh*.', 0.7], ['it', 'That’s all right. I was only *stood* here.', 1.6], ['it', 'Will you tell them I…', 2.6]];
export const DESK_SHUTS = 'We’re *shut*.';
/** And a light, in the one window. */
export const LARK_KNOCKS: readonly Bit[] = [
  ['lark', 'There’s somebody else you ought to see.', 1.0],
  ['lark', 'It never came off *her*.', 0.9],
];

/** What it says on things. It was all somebody’s idea. */
export const SIGNS = { coat: 'Her Coat', teeth: 'Her Teeth', pie: 'The Very Pie', gate: 'Tenter', hall: 'As Seen' } as const;

const bits = (l: readonly Bit[]): string[] => l.map(([, t]) => t);
export const everyCityLine = (): string[] => [
  ...bits(COMING), DESK_ASKS, DESK_WAITS, DESK_LOOKS, DESK_WRITES, ...DESK_AGAIN, ...bits(NOTHING), HUSHED, THERE_SHE_IS, announced('Horned Ten-Hands'), ...bits(PELL_SEES),
  ...Object.values(TURNS).flat(), ...Object.values(RAN).flat(), ...AMONG.flatMap(([, a, , b]) => [a, b]), ...SHUSH, ...HANDS_OFF,
  GO_ON, ...LOOKS_DOWN.map(([, t]) => t), ONLY, ...KNEELS.map(([, t]) => t), PUT_OUT_KIND, PUT_OUT_CRUEL, ...bits(PELL_AFTER), DESK_OUT,
  ...bits(LARK_TELLS), ...bits(tackTells(5)), ...Object.values(SPUN).flat(), ...TACK_NEXT, ...bits(FAST_ASKS), FAST_DONE, LARK_FAST, ...LARK_WAITS, ...NOT_YET, ...bits(ALL_DONE),
  ...Object.values(COMES_OFF).flat().map(([, t]) => t), ...SNOWS.map(([, t]) => t), renamed('Ten-Hands'), ...bits(WHO_IS_IT), ...GOING_HOME.map(([, t]) => t),
  ...BROKEN, MAY_I, ...bits(STAYED), ...bits(WENT), DESK_SHUTS, ...bits(LARK_KNOCKS),
];
