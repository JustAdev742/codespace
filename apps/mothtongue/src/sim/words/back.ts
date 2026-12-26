// Going back to whoever saw it first. They have been telling it ever since, and it has done them a great deal of good.

import type { AnyKey } from '../souls.ts';
import type { ThingId } from '../tale.ts';

/** What each of them has had out of it, before; and what it was, while nobody was asking; and what they have got left. */
export interface Witness {
  has: string;
  lost: string;
  /** What they say when somebody isn't stood where she was. */
  no?: string;
}
export const WITNESS: Readonly<Record<string, Witness>> = {
  'Corporal Maud': { has: 'I was made *Corporal* for this. …Sergeant, next month.', lost: 'That’s the stripe gone, then. …It *itched*.' },
  Perkin: { has: 'That’s a farthing to stand where *I* stood. Ha’penny for where *she* stood.', lost: 'I’ll have to give them their farthings back. …There’s four *hundred* of them.' },
  'Old Dunstan': { has: 'I’ve told it that many times I don’t *see* it any more.', lost: 'I’d forgotten that. …It was a cold night. It was a good *fire*.' },
  Tobit: { has: 'I’ve had it done on a *plate*.', lost: 'Thirty-one plates, I’ve got, at home.' },
  Ansel: { has: 'My mother’s got me telling it on *Sundays*.', lost: 'She’ll be that disappointed.' },
  'Nan Thrupp': { has: 'I went home and told them, and they moved *up*. On the bench. They’d never moved up before.', lost: 'They’ll move *back*, I suppose.' },
  Hob: { has: 'You’d not run from any old thing, I said. You’d want it to be *that*.', lost: '…I ran from *that*.' },
  Nob: { has: 'She looked right *at* me.', lost: 'She was looking for the gate, same as I was.' },
  'Big Bram': { has: 'It takes a lot to make *me* run.', lost: '…It doesn’t take that much.' },
  Jessop: { has: 'I got *married* on the strength of this.', lost: 'She’ll laugh. …I think she’ll laugh.' },
  Wilf: { has: 'I’ve not been able to look at a *candle* since.', lost: 'Well. That’s my candles back.' },
  Sorrel: { has: 'They call me the One Who *Saw*.', lost: 'They’ll have to call me Sorrel.' },
  'the Herald': { has: 'I was robbed, by FIFTEEN HANDS.', lost: 'I was *glad*, to be honest with you. I’d got to a long bit.' },
  'the ferrywoman': { has: 'There were *horns* on it out to here. I was as near as I am to you.', lost: 'I’ve had my dinner bought me for *weeks* off that.' },
  // She has got two of them, and they do for different sorts of people.
  'the ferrywoman, river': { has: 'It drew *back* for her. Like a curtain. I was *in* it, at the time.', lost: 'I’ve been telling folk that river’s got *manners*.' },
  Tup: { has: 'I was as near him as *that*. I’d have done it myself. I’d a bad knee.', lost: 'I’ll have to have the knee looked at.' },
  Marrow: { has: 'Six of us round that fire, and she never touched the *ground*.', lost: 'We’d have given her some soup, if we’d *known*.' },
  'Master Tunnock’s uncle': { has: 'My uncle saw it. With his own two *eyes*.', lost: 'He’d only the one good one. …He did like a hen-house.' },
  // Neither of them ever met her. It was the other one that they never met.
  'Master Tunnock’s uncle, her': { has: 'My uncle *saw* her. …He saw the *statue*. But he saw it in the *rain*.', lost: 'It’s a good story, that. It’s just not *hers*.' },
  'Quill, her': { has: 'It’s out of the *old* one. It must be so. I’ve got four hundred *printed*.', lost: 'I’ll have to put it back. …There’s a *hole* in the old one, where I had it out of.' },
  Quill: { has: 'It’s in the *ballad*. It must be so. It *scans*.', lost: 'I’ll have to put the tune to something else. It’s a good tune, for *drains*.' },
};
export const ANYBODY: Witness = { has: 'I was *there*, you know.', lost: 'Well. I was there.' };

/** Up they go, a hand to each: whatever it was that they said it was. */
export const AS_IF: readonly string[] = ['And I says, *there*. I says…', 'And that’s when I said it. I said…', 'And up I got, and I shouts…'];

/** Whoever has paid. */
export const PAID: readonly string[] = ['Go *on*.', 'And *then* what?', 'Is this the bit?', 'Do the *voice*.', 'I’ve heard it better.', 'Shh. This is the *bit*.'];

/** She is stood where she was, and there it is again. */
export const SEEN: readonly string[] = ['*There!* Right where she’s *stood*!', 'That’s *it*! That’s what I *saw*!', '*Look* at it! Didn’t I *tell* you?'];
export const OOH: readonly string[] = ['Ooh.', '*Ooh*.', 'Well, I *never*.', 'It *is*, and all.'];
/** She isn’t. */
export const OVER_A_BIT: readonly string[] = ['Over a bit. …No. *Over* a bit.', 'She was further *back*.', 'It was like that, only over *there*.', 'You’ve not got it. It was more… No.'];
/** Somebody who has paid is leaning to one side. */
export const BEHIND: readonly string[] = ['What’s that *behind* her?', 'Can you see something *behind* her?', 'There’s a… What *is* that, behind her?'];
export const IN_IT: readonly string[] = ['What’s that she’s stood *in*?', 'Is that *wet*, that?'];
export const HOLDING: readonly string[] = ['What’s she got *hold* of?', 'Is that thing *breathing*?'];
/** And that was out loud. Nearly. */
export const WHAT: readonly string[] = ['You *what*?', 'What did you say?', 'Say that *again*?'];
export const SAY_IT: readonly string[] = ['Go *on*. What was it?', 'He said something. Did you hear? He *said* something.', 'I’ve *paid*, you know.'];

/** What they say under their breath; and then what they say. Nothing in here is anything that anybody could make a plate of. */
export const TRUTH: Readonly<Record<string, readonly [under: string, aloud: string]>> = {
  bonfire: ['…There’s a *bonfire* there.', 'It was a *bonfire*.'],
  brazier: ['…That’s the *brazier*. That’s *our* brazier.', 'It was a *brazier*.'],
  moon: ['…That’s the moon, that is.', 'It was the *moon*.'],
  thorn: ['…That’s a tree.', 'It was a *thorn tree*.'],
  lantern: ['…Who left that lantern there?', 'It was a lantern. On the *floor*.'],
  scythes: ['…Those are scythes. Those are *our* scythes.', 'It was a rack of *scythes*.'],
  crows: ['…Crows.', 'It was some *crows*.'],
  antlers: ['…They’re up over the *door*.', 'It was some antlers over a *door*.'],
  oldgate: ['…It’s a gate.', 'It was an old *gate*.'],
  mist: ['…It’s only mist. It does that.', 'It was a bit of *mist*.'],
  ford: ['…It’s about an inch deep.', 'It was a *puddle*.'],
  somebody: ['…There’s *two* of you.', 'There was somebody stood *behind* her.'],
  goat: ['…Is that *Parson*?', 'It was a *goat*.'],
  river: ['…It’s only up to your *knees*.', 'It was a *river*. It was only ever up to her *knees*.'],
  back: ['…I was lying down, wasn’t I.', 'I was lying on my *back*.'],
  asleep: ['…I’d had my eyes shut.', 'I was *asleep*.'],
  up: ['…You got up.', 'She got *up*. When we’d gone home.'],
  scroll: ['…It was my scroll.', 'She knocked my *scroll* out of my hand.'],
  stood: ['…You just stood there.', 'She just *stood* there. Nobody saw a thing.'],
  rolled: ['…We kept missing.', 'We kept *missing*.'],
  aside: ['…You were over by the wall.', 'She was over by the wall. *Shouting*.'],
  dark: ['…You came in and sat down.', 'She came in and sat *down*. That’s all she did.'],
  boot: ['…It was his boot.', 'It was his left *boot*.'],
  ounce: ['…That’s *Ounce*, isn’t it.', 'It was *Ounce*. With a pie.'],
  lamb: ['…It was the lamb.', 'It was a *lamb*.'],
  under: ['…You went round.', 'She went *round*. By the wall.'],
  'a hen-house, sliding down a hill': ['…There was a hen-house in it.', 'It was a *hen-house*. It wasn’t even hers.'],
  'a hill, with a hen-house going down it': ['…He lived on a hill.', 'It was the *hill* that was big.'],
  'a ditch in August': ['…It was August.', 'It was a ditch. There was no water *in* it.'],
  'a mule, in the third verse': ['…That’s out of the third verse.', 'It was a *mule*. I’d one left over.'],
  'a king, because it rhymed with *thing*': ['…It rhymed.', 'I wanted something to go with “*thing*”.'],
  'some crows, to fill a line up': ['…It was a syllable short.', 'I was two syllables short. So I put *crows*.'],
  her: ['…That’s out of somebody *else’s*.', 'That was the *other* one. That was never *her* at all.'],
  'a fire, for the last verse': ['…There’s always a fire in the last verse.', 'It was the last *verse*. They’ve all got a fire in.'],
};
/** She laughs until she has to sit down. */
export const LAUGHS = 'Oh. *Oh*. …Oh, dear me. Oh, give me a *minute*.';

/** They have come a long way, some of them. */
export const GRUMBLES: readonly string[] = [
  'I’ve walked from *Bridle* for this.', 'My *sister’s* got one of those.', 'Is it still a farthing?', 'Well, I think less of the *both* of you.', 'So what have I been *stood* here for?',
  'I’ve named a *cow* after that.', 'I knew. I didn’t like to say.', 'I’ll have to go home and *tell* them.', 'That’s my whole *week*, that was.', 'I liked it better *before*.',
];
export const LISTENERS: readonly AnyKey[] = ['tether', 'rushen', 'colley', 'hask', 'ivy', 'nettle'];

/** What somebody would have called it, if it isn’t anything that anybody ever screamed. */
export const CALLED: Readonly<Record<ThingId, string>> = {
  goat: 'It’s got *horns*!', bull: 'It’s got horns like a *bull*!', king: 'It’s wearing a *crown*!', arms: 'It’s got ten *arms*!', grip: 'It’s got hands like *gates*!', hot: 'Its hands are on *fire*!',
  fire: 'She’s on *fire*!', wings: 'It’s got *wings*!', church: 'It’s got a *church* on its back!', river: 'She’s *walking* on it!', strides: 'It’s got *miles* of leg!', hooves: 'It’s got *hooves*!',
  giant: '*Look* at the *size* of it!', crows: 'He’s all *crows*!', unseen: 'There’s nobody *in* it!', twin: 'It’s got two *heads*!', turnip: 'It’s got a head like a *lamp*!', honest: 'There’s a *light* round her!',
  green: 'It’s *growing*!', gold: 'It’s *gold*! It’s all turned to *gold*!', pinch: 'It’s got my *spoons*!', iron: 'He’s made of *iron*!', tail: 'It’s got a *tail*!', rain: 'It’s brought its own *weather*!',
  ghost: 'It’s a *ghost*!', frost: 'The ground’s gone *white*!', dance: 'She’s never *still*!', dead: 'We *buried* that!', night: 'It’s put the lights *out*!', wolf: 'There’s a *wolf* with it!',
};

export const everyLineBack = (): string[] => [
  ...Object.values(WITNESS).flatMap((w) => [w.has, w.lost]), ANYBODY.has, ANYBODY.lost, ...AS_IF, ...PAID, ...SEEN, ...OOH, ...OVER_A_BIT, ...BEHIND, ...IN_IT, ...HOLDING, ...WHAT, ...SAY_IT,
  ...Object.values(TRUTH).flat(), LAUGHS, ...GRUMBLES, ...Object.values(CALLED),
];
