// Everything anybody says before she is anybody. For as long as there is a village they can hardly get
// through a sentence without its name in it, which is how it is with places. {home} is wherever that is.
// *Stars* mark the word a person leans on.

import type { HomeKey } from '../souls.ts';

/** Who, and what. */
export type Line = readonly [HomeKey | 'sculley' | 'marrow', string];

/** At the bench, with Marl. */
export const CLAY = {
  first: 'That’s it. Thumbs. You won’t hurt it.',
  more: ['Round and round. Wet your hands.', 'Smoother than that. It’s got to be sung out of.'],
  there: 'There. You’d think it was *born* like that.',
  ask: 'Now she wants her name on. Which one’s ours?',
  go: 'Go on. You’ve lived here all your life.',
  idle: ['Every place that ever had a bell is up on that wall.', 'They were all named by the same man. He was tired.', 'Take your time. It’s only for ever.', 'It’s not that one. …It might be that one.'],
  taken: '{home}. That’s us.',
  press: 'Lean on it. She’s not going to bite.',
  done: '{home}. There. She’ll still be saying it when we’ve all stopped.',
} as const;

/** In the dark, while she is poured. The last of them is when there is something to come out for. */
export const POURED = {
  first: ['Stand back.', 'Further back than that. You’ll *want* those eyebrows.', 'Now we leave it alone. That’s the hard bit.'],
  waiting: ['Don’t *look* at it. It knows.', 'I said *leave* it.', 'I got married in less time than this. …It didn’t *set*.', 'You could have a sit down. I’ve heard of people doing it.'],
  cold: 'Right. That’s cold enough. Mind your feet, she’s *heavy*.',
} as const;

/** In the yard, with the clapper. */
export const SET_OFF: readonly Line[] = [
  ['marl', 'There she is. The tongue of {home}. She weighs what *you* did, when I got you.'],
  ['marl', 'Straight to the green with it. Don’t stop for anybody.'],
  ['marl', 'You’ll stop for everybody. Nobody in {home} ever carried their own *anything*.'],
];
/** Whenever she does get round to picking it up. */
export const LIFTED = 'With your *legs*. …With your *other* legs.';
export const STILL_THERE: readonly string[] = ['It won’t get there on its own. I’ve *asked* it.', 'You pick it up at the *heavy* end. It’s all the heavy end.'];

export const THOLE = {
  stuck: 'You’ll not get by. Cart’s shed a wheel.',
  full: 'Not with your arms full. Chuck it *over*. It’s iron. It won’t mind.',
  up: 'Now you. You’ve got *knees*.',
  over: 'Look at that. I used to do that. …I used to *watch* people do that.',
  left: 'You’ve left your tongue behind.',
  proud: ['Sixty years I’ve sat on this wall. Best wall in {home}.', 'Only wall in {home}, mind.'],
  idle: ['Is that the bell? I thought it’d be more *round*.', 'I’ll be along. It’s {home}. It’s not going *anywhere*.'],
} as const;

export const HENS = {
  help: ['Can you get her? She won’t come for *me*. She’s called Dorothy.', 'You have to pick her up like you *mean* it.'],
  held: ['Up here! Chuck her up! I’ll *catch* her!', 'He won’t catch her.'],
  wrong: ['Not *there*! Up *there*!', 'She’s going to be all over {home}.', 'Dorothy! Come and be *thrown*!'],
  home: ['I *nearly* caught her.', 'She’s in. That’s how we get a hen in, in {home}.'],
} as const;
/** They are skipping to it, on and off, all evening. */
export const RHYMES: readonly (readonly [string, string])[] = [
  ['{home}, {home}, up on the hill,', 'half of it’s standing and half’s standing still.'],
  ['{home}, {home}, what do they do?', 'They sit on a wall and look down upon you.'],
  ['{home}, {home}, who’s at the door?', 'It’s only the wind and it’s been here before.'],
];
/** And this is Marl's way of singing it, a line at a time. There is one of these for every note. */
export const HUM: readonly string[] = ['Hm hm hmmm, hm hm hmmm,', 'hm hm hmmm, hmmmm.', 'Hm, hm hmmm, hm hm hmmm,', 'hm hm hmmm… hmmmm.'];

export const APPLES = {
  help: ['Is that you? I can’t see, there’s an apple in the way.', 'Take that basket to the table, there’s a love. *Both* hands.'],
  held: ['There’s no red like a {home} red. You could warm your *hands* on it.'],
  dropped: ['I said *take* them. I didn’t say *launch* them.', 'They bruise! So do I!'],
  there: ['Are they meant to be that red?', 'He says that every year. *Every* year.'],
} as const;

export const WEDGE = {
  help: ['Hold up. This leg’s not right. Give that wedge a knock for me.', 'With what you’ve *got*. Chuck it. It’s not an *egg*.'],
  more: ['And another.', 'Harder. It’s only holding up a *bell*.'],
  missed: ['You missed. You hit *{home}*.', 'That was my *foot*.', 'Lower. It’s by the leg. The bell’s leg. Not *my* leg.'],
  done: ['*That’ll* hold. That’ll hold till the end of the world.', 'There’s not one nail in it. There’s not one nail in {home}. I ran out.'],
  under: 'Put her down there, right under. It’s *Marl* does the hanging.',
} as const;

/** When there is only the talking left to do, and nobody to do it to. */
export const NOT_YET = {
  hen: 'I’m not starting without those two. And they’ll not come till that hen’s *in*.',
  apples: 'Where’s Pomfrey? Not still up that *tree?* Somebody take his basket off him.',
} as const;

export const BATCH = {
  hello: ['Mind that tongue round my crusts.', 'One loaf each, and two for whoever’s carrying the tongue. That’s the rule. I’ve just made it.'],
  idle: ['I’ve got a speech. It’s short. It’s not *very* short.', 'You can’t get a crust like that outside of {home}. I’ve never *been* outside of {home}.'],
} as const;

export const ORRICE = {
  hello: ['Come here. You’ve clay on your chin. You’ve *always* got clay on your chin.'],
  idle: [
    'Born in {home}. Wed in {home}. And when they bury me in {home} I’ll thank them not to put me next to *Thole*.',
    'A man asked me once where I was from. I said, here. He said, where’s that? I said, you’re *standing* on it.',
  ],
} as const;

/** What a clank gets you, from each of them. */
export const CLANKED: Partial<Record<HomeKey, string>> = {
  teasel: '*Again!*',
  fitch: 'That’s *horrible*. Do it again.',
  swithin: 'It’ll sound better with a bell round it.',
  thole: 'Is that it? Is *that* what we’ve been waiting for?',
  batch: 'My *crusts*!',
  orrice: 'I’ve dropped a stitch. I’ve dropped a *sleeve*.',
  pomfrey: 'That’s one way to get them off the tree.',
  marl: 'That’s only the middle of the noise. Wait till it’s got its outside on.',
};

export const GATHER: readonly Line[] = [
  ['batch', 'Right! {home}! Come *on!* Is everybody here?'],
  ['thole', 'Who’s everybody?'],
  ['batch', '*This* is everybody.'],
];

/** What they all know the words of. */
const [LINE_1, LINE_2] = RHYMES[0] as readonly [string, string];
const [LINE_3, LINE_4] = RHYMES[1] as readonly [string, string];
/** The speech, and who joins in. */
export const TOAST: readonly { at: number; who: readonly HomeKey[]; text: string; sung?: true }[] = [
  { at: 0.6, who: ['batch'], text: 'Friends. Neighbours. …Thole.' },
  { at: 3.6, who: ['batch'], text: 'Two hundred years, {home}’s told the time by *shouting*.' },
  { at: 7.0, who: ['batch'], text: 'So who’s got a bell?' },
  { at: 8.7, who: ['teasel', 'swithin', 'thole', 'orrice'], text: '*{home}!*' },
  { at: 10.6, who: ['batch'], text: 'I can’t *hear* you! Who’s got a *bell?*' },
  { at: 12.8, who: ['fitch', 'pomfrey', 'orrice', 'teasel', 'swithin'], text: 'We *have!* *{home}* has!' },
  { at: 15.0, who: ['batch'], text: 'And here’s to Marl, who made it, and who’s *late*.' },
  { at: 17.8, who: ['marl'], text: 'I came *round*.' },
  { at: 19.4, who: ['thole'], text: 'There’s a way *round?*' },
  { at: 21.6, who: ['teasel', 'fitch', 'orrice', 'pomfrey', 'swithin', 'thole'], text: LINE_1, sung: true },
  { at: 25.6, who: ['teasel', 'fitch', 'orrice', 'pomfrey', 'swithin', 'thole'], text: LINE_2, sung: true },
  { at: 29.6, who: ['teasel', 'fitch', 'orrice', 'pomfrey', 'swithin', 'thole'], text: LINE_3, sung: true },
  { at: 33.6, who: ['teasel', 'fitch', 'orrice', 'pomfrey', 'swithin', 'thole'], text: LINE_4, sung: true },
  { at: 38.4, who: ['batch'], text: 'Cups up. *Up*. To every one of us. To dear old—' },
];
export const TOASTED = 41.2;
/** From here on nobody says it. Nobody can. */
export const LOST: readonly { at: number; who: HomeKey; text: string }[] = [
  { at: 1.6, who: 'batch', text: 'To dear old…' },
  { at: 4.0, who: 'thole', text: 'Get *on* with it, Batch.' },
  { at: 5.9, who: 'batch', text: 'I had it a moment ago.' },
  { at: 8.0, who: 'orrice', text: 'To *here*, you great lump.' },
  { at: 10.0, who: 'batch', text: 'Yes. Here. What do we *call* it?' },
  { at: 12.5, who: 'swithin', text: 'It’s written on the gate.' },
  { at: 16.6, who: 'fitch', text: 'There’s nothing on it.' },
  { at: 18.6, who: 'swithin', text: 'I *painted* it. I remember the *brush*.' },
  { at: 21.4, who: 'pomfrey', text: 'What colour were they?' },
  { at: 24.6, who: 'orrice', text: 'I was knitting this for…' },
  { at: 27.4, who: 'teasel', text: 'Why’s everybody stopped?' },
];
/** What Marl has to say about it. */
export const MARL_KNOWS: readonly string[] = ['Give it here. Arms up.', 'There. Have you got everything? You’ve got your *coat*.', 'Down the hill. Don’t stop for anybody.'];
export const GO_ON: readonly string[] = ['Go *on*.', 'Not for me, either.', 'Your feet know the way. *Follow* them.'];

/** For somebody who isn't getting any nearer to it, whatever it is: from right across the green, once each. */
export const CALLS = {
  wall: [['thole', 'Down *here!* By the *cart!* …I’d come to you, but I’m *sat* down.'], ['marl', 'Down the end of the yard with it. Where *Thole* is. He’s the one doing nothing.']],
  over: [['thole', 'It’s *over*. Now *you* be over.'], ['thole', 'It’s only a wall. I’d get down and *show* you. …I *wouldn’t*.']],
  back: [['thole', 'It’s still in the *yard*. I can see it from here. It’s not *doing* anything.']],
  hen: [['teasel', 'Over here! It’s *Dorothy!* She’s got *out!*'], ['fitch', 'She’s meant to be up *here!* With *me!*'], ['teasel', 'You get her round the *middle*. Then you chuck her up to *Fitch*.']],
  roof: [['fitch', 'I’m on the *roof!* I’m *ready!*'], ['fitch', '*Throw* her! I’ve got my *hands* out!'], ['teasel', 'He’s never caught one *yet*. Chuck her *anyway*.']],
  basket: [['pomfrey', 'It’s the basket under the *ladder*, love. It won’t *walk*.'], ['pomfrey', 'I’d fetch it myself, only I’m up a *tree*.']],
  table: [['batch', 'Apples! Over *here!* On the *table!*'], ['pomfrey', 'The long table, by the bread. That’s where apples *go*, in {home}.']],
  clapper: [['swithin', 'Where’s your *tongue?* You had it a *minute* ago.'], ['swithin', 'I can’t hang a bell with nothing *in* it. …Well. I *can*.']],
  wedge: [['swithin', 'When you’ve a *minute*. This leg wants a knock.'], ['swithin', 'Fetch that tongue over *here*, and chuck it at the *wedge*.'], ['orrice', 'He means *you*, love. He means the bit of wood. By the *leg*.']],
  bell: [['swithin', 'Right under her. Just put it *down*.'], ['swithin', 'Under the *bell*. It’s the big one with *{home}* on it.']],
} as const satisfies Record<string, readonly Line[]>;
/** And afterwards, when there is hardly anybody left to do it. */
export const CALLS_AFTER = {
  down: [['wherry', 'Last *boat!*'], ['wherry', 'Anybody for *over?*']],
  beach: [['marrow', 'This side! There’s a bit of a *beach!*'], ['sculley', 'It gets *shallower!* It’s *got* to!']],
  west: [['sculley', 'It’s this *way!* There’s a *fire!*'], ['marrow', 'That’s a *road*, that is. You just go *along* it.']],
} as const satisfies Record<string, readonly Line[]>;

// ---------------------------------------------------------------- at the water

export const LANDING: readonly Line[] = [
  ['wherry', 'Evening. You’ve cut it fine. We’re just off.'],
  ['wherry', 'Long way, by the look of you. Where are you from?'],
];
/** After what comes out. */
export const MOTH: readonly Line[] = [
  ['sculley', 'That was a *moth*.'],
  ['marrow', 'I’ve seen worse come out of people.'],
  ['wherry', '…Right. I’ll put ‘down the road’.'],
  ['wherry', 'It’s a penny. You haven’t *got* a penny. Get on, you can owe me.'],
  ['wherry', 'Mind Parson. He’s not going anywhere. He likes the crossing.'],
];
export const ASK_AGAIN: readonly string[] = ['It’s not a hard one. Where are you *from*?', 'Take your time. The river does.'];
export const GET_ON: readonly string[] = ['It goes better with you *on* it.', 'It’s only a river. There’s a bit of wood in between.'];
export const CROSSING: readonly { at: number; who: Line[0]; text: string }[] = [
  { at: 0.6, who: 'sculley', text: 'What’s up there, anyway?' },
  { at: 2.6, who: 'marrow', text: 'Up where?' },
  { at: 4.0, who: 'sculley', text: 'That hill.' },
  { at: 5.4, who: 'marrow', text: 'Nothing. It’s a *hill*.' },
  { at: 7.8, who: 'wherry', text: 'Don’t let Parson see that moth.' },
  { at: 9.8, who: 'marrow', text: 'He’s seen it.' },
  { at: 11.0, who: 'wherry', text: 'Parson. *Parson!* Get *down!*' },
  { at: 12.6, who: 'sculley', text: 'Quick! Everybody over *this* side!' },
  { at: 14.0, who: 'wherry', text: 'Not *everybody*—' },
];
export const OVERBOARD: readonly { at: number; who: Line[0]; text: string }[] = [
  { at: 2.0, who: 'wherry', text: 'Can everybody swim?' },
  { at: 3.6, who: 'marrow', text: 'Yes!' },
  { at: 4.4, who: 'sculley', text: 'Mostly!' },
  { at: 6.0, who: 'wherry', text: '…Where’s *Parson?*' },
  { at: 8.4, who: 'marrow', text: 'He never *learned!* You! You’re nearest!' },
];
/** Anybody who is taking their time about it. */
export const PARSON_WAITS: readonly string[] = ['He’s going *down!*', 'Get him by the middle! He *bites* at the ends!', 'He owes me a *hat!* Don’t let him drown!'];
export const HORNS = 'It’s got *horns!*';
export const NO_IT_HASNT = 'No. …No. That’s *Parson*.';
export const ASHORE: readonly { at: number; who: Line[0]; text: string }[] = [
  { at: 1.2, who: 'marrow', text: 'What did she say?' },
  { at: 2.8, who: 'sculley', text: 'I’d water in my ears. She said *horns*.' },
  { at: 5.0, who: 'marrow', text: 'On *who?*' },
  { at: 7.0, who: 'wherry', text: 'Is he all *right?* Has he eaten *anything?*' },
  { at: 9.4, who: 'sculley', text: 'Come on. There’s a fire down the road.' },
];

const all = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(all) : v && typeof v === 'object' ? Object.values(v).flatMap(all) : []);
/** Whether it is something somebody says, and not somebody. */
const spoken = (s: string): boolean => /[ .!?…—*]/.test(s);
export const everyWordOf = (v: unknown): string[] => all(v).filter(spoken);
/** The part before, and the part after. */
export const beforeIt = (): string[] => [CLAY, SET_OFF, LIFTED, STILL_THERE, THOLE, HENS, APPLES, WEDGE, BATCH, ORRICE, CLANKED, NOT_YET, CALLS, RHYMES, GATHER, TOAST.filter((l) => !l.sung)].flatMap(all).filter(spoken);
export const afterIt = (): string[] => [LOST, MARL_KNOWS, GO_ON, LANDING, MOTH, ASK_AGAIN, GET_ON, CROSSING, OVERBOARD, PARSON_WAITS, CALLS_AFTER, HORNS, NO_IT_HASNT, ASHORE].flatMap(all).filter(spoken);

// ---------------------------------------------------------------- all of it at once

type At<W> = { at: number; who: W; text: string };
type Say = readonly string[];
/** Every word of it that is up to whoever is there. Not everybody who lives on top of a hill has had the same things happen. */
export interface HomeWords {
  SET_OFF: readonly Line[]; LIFTED: string; STILL_THERE: Say;
  THOLE: { stuck: string; full: string; up: string; over: string; left: string; proud: Say; idle: Say };
  HENS: { help: Say; held: Say; wrong: Say; home: Say };
  RHYMES: readonly (readonly [string, string])[];
  APPLES: { help: Say; held: Say; dropped: Say; there: Say };
  WEDGE: { help: Say; more: Say; missed: Say; done: Say; under: string };
  /** What somebody on a bench thinks of what he said when he hit his thumb, if he said anything. */
  LANGUAGE: string | null;
  NOT_YET: { hen: string; apples: string };
  CALLS: Readonly<Record<string, readonly Line[]>>;
  BATCH: { hello: Say; idle: Say };
  ORRICE: { hello: Say; idle: Say };
  SWITHIN: Say;
  POMFREY: Say;
  CLANKED: Partial<Record<HomeKey, string>>;
  GATHER: readonly Line[];
  TOAST: readonly (At<readonly HomeKey[]> & { sung?: true })[];
  LOST: readonly At<HomeKey>[];
  /** When the last of the children does, and how long after that it is all over. */
  STOPS: { teasel: number; over: number };
  MARL_KNOWS: Say; GO_ON: Say;
  LANDING: readonly Line[]; MOTH: readonly Line[]; ASK_AGAIN: Say; GET_ON: Say;
  CROSSING: readonly At<Line[0]>[]; OVERBOARD: readonly At<Line[0]>[]; PARSON_WAITS: Say; HORNS: string; NO_IT_HASNT: string; ASHORE: readonly At<Line[0]>[];
}
/** As it was, the first time there was anybody. */
export const HOME: HomeWords = {
  SET_OFF, LIFTED, STILL_THERE, THOLE, HENS, RHYMES, APPLES, WEDGE, LANGUAGE: null, NOT_YET, CALLS: { ...CALLS, ...CALLS_AFTER }, BATCH, ORRICE, SWITHIN: [], POMFREY: [], CLANKED, GATHER, TOAST, LOST, STOPS: { teasel: 30.2, over: 31.4 },
  MARL_KNOWS, GO_ON, LANDING, MOTH, ASK_AGAIN, GET_ON, CROSSING, OVERBOARD, PARSON_WAITS, HORNS, NO_IT_HASNT, ASHORE,
};
