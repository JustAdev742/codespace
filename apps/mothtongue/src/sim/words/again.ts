// What the same people's grandchildren say, stood in the same places, when there has been somebody before her. They have
// all got her on a mug. Each of these is something somebody said the first time round, and what is said there instead; so
// nothing in here has to know when, or where, or who to. {her} is whatever she is called by now.

import { before, hers, type Past } from '../past.ts';
import { ANSEL, BRAM, DUNSTAN, HOB, JESSOP, MAUD, NAN, NOB, PERKIN, SORREL, TOBIT, WILF } from '../folk.ts';
import type { Line } from '../lines.ts';
import { Capital } from '../sayings.ts';
import type { ThingId } from '../tale.ts';
import type { Answer } from '../talk.ts';
import type { World } from '../types.ts';

/** One for when there is something left of her, and one for when there isn't. Null, and it is only what they always said. */
type Said = string | readonly [kept: string | null, nothing: string | null] | ((p: Past) => string | null);
/** If it came out the same way as it did the last time. */
const if_ = (how: Answer, text: string): Said => (p) => (p.giant === how ? text : null);

/** What the last one did about him, as it is remembered by the man who is reading it off a stone. */
const GOT_BY: Readonly<Record<Answer | 'never', string>> = {
  fought: 'She *fought* him. It’s on the stone. …I’ve read the stone. I’m going to *queue*.',
  insulted: 'She fetched his *wife*. It’s not much to put on a *stone*.',
  brother: 'She turned out to be his *brother*. None of us have got that.',
  kinder: 'She gave him a *lamb*. …Has anybody *got* a lamb?',
  alone: 'She went *underneath*. They don’t put *that* on a stone.',
  never: 'She never did. …She’ll be in here *somewhere*.',
};

export const SINCE: Readonly<Record<string, Said>> = {
  // ------------------------------------------------------------- in the stubble field
  'Eleven. Ansel’s doing his boot up.': ['There were *forty*, for the last one.', 'My grandad had one, here. He let her *go*.'],
  'Did anybody ask where she’s from?': ['My grandad was one of the forty.', 'What did she *do?*'],
  'We asked. A moth came out.': ['*Everybody’s* grandad was one of the forty.', 'Nothing. That’s what he could never get *over*.'],
  'Out of what?': 'Is this one *her?*',
  'That’s only a person. I’ve one of those *at home*.': ['I’ve got one of those at home. On a *plate*.', null],
  'What’s she want with a bell-clapper?': ['My gran had a *tooth* off the last one.', 'The last one had one of those. She *gave* it to somebody.'],
  'I’ve had more trouble from a door.': ['My gran made *Sergeant* off the last one.', null],
  'My mother said there’d be pay.': 'Mam says if it’s *her* I’m to run. It’s *tradition*.',
  'They said that about the bull, and look.': 'They said that about the *last* one, and look.',
  'Saint Bodkin, mind my knees.': ['{Her}, mind my knees.', 'Whoever you were, mind my *knees*.'],
  'Fourpence, this is. *Fourpence*.': 'Fourpence. It was fourpence in my *grandad’s* day.',
  'I’ve a weak chest. I did *say*.': 'We’ve *all* got the chest. Since the *last* one.',
  'It’s only a man in a coat!': 'It’s only *another* man in a coat!',
  '…It’s a *woman*, sir.': '…It’s another *woman*, sir.',
  'It’s only a *woman* in a coat!': 'It’s only another *woman* in a coat!',
  '…They’ll never *believe* me.': '…They’ll only say it was *her*.',

  // ------------------------------------------------------------- whoever has come over the wall
  'I’m Pell. I was the back half of a horse. I was *good*. You couldn’t tell.': 'I’m Pell. I was the back half of a horse. My gran was the back half of the *same horse*.',
  'I do stories. I’ll do *you*. You just sit there.': ['I do *her*, mostly. I could do *you*. You just sit there.', 'There’s one with nobody *in* it. Everybody does that one. I’ll do *you*.'],
  'I can do your walk. Do you want to see me do your walk? …No.': ['I can do *hers*. Everybody can do hers. Yours is *harder*.', null],
  'Do you mind it? When they do you all big?': ['Do you think *she* minded it? When they did her all big?', 'Do you think *she* minded? When they didn’t do her at *all?*'],
  'Is it? Budge up, then. We were just *doing* you.': ['Is it? Budge up, then. We’d just got to the end of *her*.', null],

  // ------------------------------------------------------------- along the road
  'It was last night. Or it was *a* night.': 'It was last night. Or it was my *grandad’s* night.',
  'It’s a penny to cross, and a penny to ask why.': ['It’s *her* bridge. It’s still a *penny*.', 'It’s *somebody’s* bridge. It’s still a *penny*.'],
  'You want to see our sign. It’s a church, walking. There’s a story in that.': ['You want to see our sign. It’s *her*. You can still see a bit of the *church*.', null],
  'Now I won’t hear a word against her.': 'Now I won’t hear a word against *either* of them.',
  'We know who it *was*.': ['It was *her!* …No. It’s a *new* one.', null],
  'I’ve seen the river do worse. But *listen*.': ['It’s nothing on the *old* one. But *listen*.', null],
  'Nobody comes down that road for *nothing*.': 'One’s bad luck. Two’s a *habit*.',
  'Have you seen her? She’s *enormous*. She’s bigger than *you*.': ['Have you seen her? She’s *enormous*. She’s bigger than the *statue*.', null],
  'There’s a woman on this road, my love. If you see her, be *kind*.': 'There’s *another* one on this road, my love. If you see her, be *kind*.',
  'Ah, now. That puts me in mind of one of mine.': ['Ah, now. That puts me in mind of *her*.', null],
  'That’s nothing. My uncle saw a *church* walk.': ['That’s nothing. My uncle very nearly *met* her.', null],

  // ------------------------------------------------------------- in the town
  'Where are you from? …She’s not *from* anywhere.': ['The last one wasn’t from anywhere *either*. She was from *here*.', null],
  'It says there’s a woman.': ['It says she’s *back*.', null],
  'There’s *always* a woman.': ['She’s been dead eighty *years*.', null],
  'Shh. *Shh*. That’s her step.': ['Shh. *Shh*. …Then whose *step’s* that?', null],
  'Give her the crust end. She’s *earned* the crust end.': ['Give her the crust end. The *last* one had the crust end.', null],
  'She looks ordinary. That’s how they *get* you.': 'So did the last one. That’s how they *get* you.',
  'You’re thinner than I thought a saint would be.': ['You’re thinner than the *last* one. She’s *stone*, though.', null],
  'I’ve named my pig after you. As of just now.': ['My pig’s called after the *last* one. I’ll have to get another *pig*.', null],
  'It’ll go on the Cloth, this. I’ll need it *spelled*.': ['We’ve *got* one of these. I’ll have to put you *under* her.', 'There’s one on the Cloth with no name to it. I’ll not have that *twice*.'],
  'I don’t do feet. …I *could* do feet.': ['I’ve got her *boot*. They’ve got *nine*, at Low Carding.', null],
  'That’s been on that line since Tuesday. Nobody *touch* it.': 'My gran did her *washing*. She said there was a lot of *goat* in it.',
  'I’m ninety. I’ve seen better. …No, I *haven’t*.': 'I’m ninety. I only just *missed* her.',
  'In my day they came one at a time.': 'In my day there was only the *one*.',

  // ------------------------------------------------------------- up the hill
  'What’s the toll?': 'How did the *last* one get by him?',
  'Nobody’s ever got that far.': (p) => GOT_BY[p.giant ?? 'never'],
  'You’d want to eat something.': 'His grandad was just the *same*. It’s the *job*.',
  'Did you see our *giant?*': if_('alone', 'Did you see our *giant?* …The last one never *looked*.'),
  'He gave her *back?* He’s never given anybody *anything*.': if_('kinder', 'He gave her *back?* …That’s *two* he’s given back.'),
  'They’re saying there’s *two* of him now.': if_('brother', 'They’re saying there’s *three* of him now.'),
  'The pie woman and *him?* After all this time?': if_('insulted', 'The pie woman and *him?* …It’s always the *pie* woman.'),
  'What’s happened to the *hill?* There’s a bit gone off the top of it.': if_('fought', 'What’s happened to the *hill?* …That’s *both* bits gone off the top of it.'),
  'There’s three houses. Four, if you count next door’s *shed*.': (p) =>
    p.hem === 'out' ? 'It was all *empty* up here, once. They’d lost the *name* of it. So we called it *Hem*.' : 'She stopped here once, the *old* one. There’s a *cup*.',

  // ------------------------------------------------------------- at the market
  'There can’t be two. I’ve only paid for *one*.': 'There’s *three*, if you count the *dead* one.',
  'So I went off, and I came on again. And I was *you*.': ['We only ever did *her*. So I went off, and came on again as *you*.', null],
  'You owe me for a gate. …It was *somebody*.': ['You owe me for a gate. …It was *her*. You’ll *do*.', null],
  'She had my ladder off me in the year of the… in the *year*.': 'She had my *grandad’s* ladder. There’s a *gap*, where it was. We’re not *cross*.',
  'Is it market day? It must be. I’ve *come*.': ['Is it the day for {her}? It must be. I’ve *come*.', null],
  'New ending! *New ending!* Who wants the *old* ending? Ha’penny!': ['New one! *New one!* Who wants the *old* one? I’ve four hundred of the *old* one!', null],

  // ------------------------------------------------------------- at Tenter
  'We had her *first*. It’s on our sign.': ['We’d the *last* one first, and all. It’s on our *sign*.', null],
  'Is it on yet?': 'Which one are we *looking* at?',
  'It’s been on for a *fortnight*, Wick.': 'The *big* one. That one’s only stone.',
  '…Can I *stay*?': '…I asked *her*. She doesn’t *say*. …Can I *stay*?',

  '…I’d an auntie Enid.': '…There was an Enid *before*. She used to come in for *wool*.',

  // ------------------------------------------------------------- and going back
  'I’ve had my dinner bought me for *weeks* off that.': 'It was *always* a goat. Oh, *Gran*. …I’ll have to go and *tell* them.',
};

/** Nobody is ever got up like the last one. This is for when she had got a hood, and this one hasn't. */
export const BAREHEADED: Readonly<Record<string, string>> = {
  'Out of her *mouth*, Perkin.': 'It can’t be. Where’s her *hood?*',
  'It *is* you. You’re *shorter*.': 'It *is* you. …Where’s your *hood?*',
  'So there was this woman. And she’d a great big *coat* on…': 'So there was this woman. And she’d no *hood*. And a great big *coat* on…',
  'You haven’t seen a woman on the road? You’d *know*.': 'You’re not *her*, are you? …No. She’d a *hood*.',
  'Which of them’s *her?*': 'Which of them’s *her?* …*That* one’s got the hood on.',
  'I’ve done two christenings. I can do the fire. I can do the *horns*.': 'It’s *her* hood. It was in the basket. They’d not know you *without* it.',
  'That’s you, up there. It’s got your *boots* on.': 'That’s you, up there. It’s got your *boots* on. And *her* hood.',
  'Coat. Hood. Bit of iron.': 'Coat. Iron. No *hood*. …I’ll put “hood”.',
  'I’d have thought they’d have got the hood right.': 'Where’s your *hood?* You want to get the *hood* right, at least.',
  'I’ve seen to one hood, and there was one *head* in it. Shall I?': 'I’ve seen to one *collar*, and there was one head in it. Shall I?',
  'It had them under the *hood!*': 'It had them under its *hair!*',
  'It’s a spider! It’s a spider in a *hood!*': 'It’s a spider! It’s a spider in a *coat!*',
  'Where does it put its *hood?*': 'Where does it put its *hat?*',
};
/** And this is for when it was the other way about. */
export const HOODED: Readonly<Record<string, string>> = {
  'Out of her *mouth*, Perkin.': 'It can’t be. What’s she got a *hood* on for?',
  'It *is* you. You’re *shorter*.': 'It *is* you. …*She* never had a hood.',
  'You haven’t seen a woman on the road? You’d *know*.': 'You’re not *her*, are you? …No. She’d all that *hair*.',
  'Coat. Hood. Bit of iron.': 'Coat. *Hood*. …It was better with *hair*.',
};

/** They have thought of what to call her, and it is what they called the last one. */
export const SAME_AGAIN = '*{name}*. …We’ve *got* one of those.';

const fill = (text: string, p: Past): string => text.replaceAll('{Her}', Capital(p.name ?? 'her')).replaceAll('{her}', p.name ?? 'her');

/** What is said there now. Most of it is what it always was. */
export function retold(w: Pick<World, 'past'>, text: string): string {
  const p = before(w);
  if (!p) return text;
  const how: Said | undefined = Object.hasOwn(p.as === 0 ? BAREHEADED : HOODED, text) ? (p.as === 0 ? BAREHEADED : HOODED)[text] : Object.hasOwn(SINCE, text) ? SINCE[text] : undefined;
  if (how === undefined) return text;
  const now = typeof how === 'string' ? how : typeof how === 'function' ? how(p) : how[hers(p).length ? 0 : 1];
  return now === null ? text : fill(now, p);
}

// ---------------------------------------------------------------- when it is something that she was

export const ITS_HER = ' It’s *her!*';
/** They have none of them met her, and there isn't one of them that doesn't know what to expect. */
export const KNOWN_ALL_ALONG: readonly Line[] = [
  'She’s been dead eighty *years!*',
  'Then it’s *worse!*',
  'My *gran* said! My gran always *said!*',
  'It’s all *true!* All the *verses!*',
  'I walk past you every *morning!*',
  'I was *rude* about her! On *Tuesday!*',
  'I’ve *skipped* to her!',
  'Which verse are we *in?*',
  'Somebody *kneel!* …No, *run!* Which *is* it?',
  [PERKIN, 'I’ve got her on my *mug!*'],
  [TOBIT, 'I *prayed* to you! I never meant *come!*'],
  [DUNSTAN, 'She’s shorter than the *stone*.'],
  [JESSOP, 'My grandad *said* fourpence wasn’t enough!'],
  [NAN, 'I’ve *dusted* you! For thirty *years!*'],
  [BRAM, 'We did her at *school!* I was the *gate!*'],
  [ANSEL, 'She’s come back for the *coat!*'],
  [SORREL, 'It says she’d come *back!* It’s in the last *verse!*'],
  [HOB, 'It’s *her!* Nob! It’s the one off the *pub!*'],
  [NOB, 'I know who it *is*, Hob!'],
  [MAUD, 'We’ve *drilled* for this! What did we *drill?*'],
  [WILF, 'I’ve a *family history!*'],
];

// ---------------------------------------------------------------- when somebody has got two of them mixed up

/** Master Tunnock, who knows a better one than that, and it is always the same one now. */
export const LENT: Readonly<Record<ThingId, string>> = {
  goat: 'And *horns*. Little ones. The last one had them, and she’s not *using* them.',
  bull: 'And *horns*, out to here. That’ll be *her*. That’s only her, come round again.',
  king: 'And a *crown* on. My uncle bowed to it. It was only the statue, but he *bowed*.',
  twin: 'And two *heads*. It’ll run in the family. She’ll have got it off *her*.',
  turnip: 'And her head was *lit*, like the other one’s was. You’d think they’d *share* it.',
  honest: 'And she’s never told a *lie*. That’s off the old one’s stone. I’m putting it *in*.',
  arms: 'And ten *arms*. The last one had ten. They’ll have been handed *down*.',
  grip: 'And once she’s got hold, she’s got *hold*. That’s *her*. That’s her all *over*.',
  hot: 'And *hot* hands. My uncle shook one, on the statue. It had been in the *sun*. But still.',
  green: 'And there’s *flowers* where she’s been. There’s always some, by the old one. I thought people *put* them there.',
  gold: 'And what she touches goes *gold*. It’s all gone off the old one’s *nose*, with the rubbing.',
  pinch: 'And watch your *spoons*. The last one had my uncle’s. He’d *three*.',
  fire: 'And on *fire*, all down the back. She always *was*. It’s in the song.',
  wings: 'And *wings*. The old one’s got them. There’s pigeons *in* them.',
  church: 'And a *church* on her back. It’s the same one. It’s been all *over*.',
  iron: 'And she’s made of *iron*. Well. *Stone*. It was stone when my uncle saw her.',
  tail: 'And a *tail*. There wasn’t room on the statue. They’ve put “*and tail*”.',
  rain: 'And her own *weather*. It was raining when they put the old one up. It’s never *stopped*.',
  river: 'And the river gets out of her *way*. It would do. It *remembers*.',
  strides: 'And it’s only the one *step*, to her. That’s how the last one got into so many *songs*.',
  hooves: 'And *hooves*. I can hear them now. …That’s a *cart*. But like that.',
  ghost: 'And she never touches the *ground*. Well. She’s been dead eighty *years*.',
  frost: 'And it goes all *white* where she’s been. Every *January*. That’s her, that is.',
  dance: 'And she can’t keep *still*. You look at the old one. She’s got a foot *up*.',
  giant: 'And a shadow as long as a *street*. My uncle’s stood in it. It was about four *o’clock*.',
  crows: 'And *crows*. There’s always one sat on the old one. That’s never an *accident*.',
  unseen: 'And nobody ever *sees* her. I never have. Have *you?*',
  dead: 'And she’s *dead*. That’s very well known. There’s a *stone*.',
  night: 'And it gets *dark*, after her. You watch. Every *night*.',
  wolf: 'And a *wolf*. There’s only a little one on the statue. It’ll have *grown*.',
};
/** What there is of each of them in a ballad, if you were short of something. */
const IN_IT: Readonly<Record<ThingId, string>> = {
  goat: 'a goat', bull: 'horns', king: 'a crown', twin: 'two heads', turnip: 'a turnip', honest: 'a halo', arms: 'ten arms', grip: 'a big fist', hot: 'hot hands', green: 'flowers', gold: 'some gold',
  pinch: 'spoons', fire: 'a fire', wings: 'wings', church: 'a church', iron: 'some iron', tail: 'a tail', rain: 'some rain', river: 'a river', strides: 'big boots', hooves: 'hooves', ghost: 'a ghost',
  frost: 'a hard frost', dance: 'a dance', giant: 'a giant', crows: 'crows', unseen: 'nobody', dead: 'a funeral', night: 'the dark', wolf: 'a wolf',
};
/** And Quill, who has got her in nine verses, and nobody buying. */
export const outOfTheOldOne = (thing: ThingId): string => `The *old* one’s got ${IN_IT[thing]} in it. She’ll not *mind*.`;

/** Everything in here that anybody could ever hear. */
export function everyAgainLine(): string[] {
  const lives = ([null, 'fought', 'insulted', 'brother', 'kinder', 'alone'] as const).flatMap((giant) => (['lit', 'out'] as const).map((hem) => ({ giant, hem }) as Past));
  const all = Object.values(SINCE).flatMap((s): (string | null)[] => (typeof s === 'string' ? [s] : typeof s === 'function' ? [...new Set(lives.map(s))] : [...s]));
  return [
    ...all.filter((l): l is string => l !== null), SAME_AGAIN,
    ...Object.values(BAREHEADED), ...Object.values(HOODED), ...KNOWN_ALL_ALONG.map((l) => (typeof l === 'string' ? l : l[1])), ITS_HER.trim(), ...Object.values(LENT), ...(Object.keys(IN_IT) as ThingId[]).map(outOfTheOldOne),
  ];
}
