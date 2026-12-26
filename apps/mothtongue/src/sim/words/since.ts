// What they say when there has been somebody before her. Everybody in it has been brought up on her, nobody in it ever
// met her, and not one of them would dream of asking. {her} is whatever she is called by now, {oath} is what she is
// called when something has landed on somebody's foot, and {place} is wherever has got a piece of her that they haven't.

import { goatOf, hers, longBefore, theirs, type Goat, type Past } from '../past.ts';
import { Capital } from '../sayings.ts';
import { THINGS, partOf, type ThingId } from '../tale.ts';
import type { World } from '../types.ts';
import type { Growing } from '../clay.ts';
import { HOME, RHYMES, everyWordOf, type HomeWords } from './home.ts';
import { SONG } from './town.ts';
import { everyAgainLine } from './again.ts';

// ---------------------------------------------------------------- the swear word

/** One for a thumb, and one for a whole foot. */
export const OATHS: Readonly<Record<ThingId, readonly [short: string, long: string]>> = {
  goat: ['*Horns!*', 'Oh, goat’s *teeth!*'],
  bull: ['*Bulls!*', 'Oh, horns and *gateposts!*'],
  king: ['*Crowns!*', 'Oh, king’s *knees!*'],
  twin: ['*Heads!*', 'Oh, *both* her heads!'],
  turnip: ['*Turnips!*', 'Oh, *Bet!*'],
  honest: ['*Honestly!*', 'Oh, honest *Joan!*'],
  arms: ['*Elbows!*', 'Oh, ten *hands!*'],
  grip: ['*Fists!*', 'Oh, let *go* of me!'],
  hot: ['*Crumpets!*', 'Oh, hot *hobs!*'],
  green: ['*Nettles!*', 'Oh, green *Meg!*'],
  gold: ['*Pennies!*', 'Oh, gold and *gravy!*'],
  pinch: ['*Spoons!*', 'Oh, forks and *spoons!*'],
  fire: ['*Blazes!*', 'Oh, coals and *cinders!*'],
  wings: ['*Feathers!*', 'Oh, goose and *moon!*'],
  church: ['*Steeples!*', 'Oh, pews and *steeples!*'],
  iron: ['*Anvils!*', 'Oh, hammer and *tongs!*'],
  tail: ['*Brushes!*', 'Oh, my tail and *whiskers!*'],
  rain: ['*Wednesday!*', 'Oh, wet *Wednesday!*'],
  river: ['*Puddles!*', 'Oh, *ducks* and fords!'],
  strides: ['*Boots!*', 'Oh, seven *boots!*'],
  hooves: ['*Clatter!*', 'Oh, hoof and *horseshoe!*'],
  ghost: ['*Draughts!*', 'Oh, shut that *door!*'],
  frost: ['*Icicles!*', 'Oh, *Jenny!*'],
  dance: ['*Jigs!*', 'Oh, jigs and *reels!*'],
  giant: ['*Nell!*', 'Oh, long *Nell!*'],
  crows: ['*Crows!*', 'Oh, crows and *corn!*'],
  unseen: ['*Nobody!*', 'Oh, who the *nobody!*'],
  dead: ['*Bury* it!', 'Oh, my late *lamented!*'],
  night: ['*Lights out!*', 'Oh, my *stars!*'],
  wolf: ['*Wolves!*', 'Oh, wolf and *whistle!*'],
};
/** There is nothing left of what it was about, and they go on saying it. */
export const FOR_HER_SAKE = ['For *her* sake!', 'Oh, for *her* sake!'] as const;
/** They swear by whoever was longest ago. It takes a while to get that rude. */
export function oath(w: Pick<World, 'past'>, n: 0 | 1 = 0): string {
  const p = longBefore(w);
  const top = p && hers(p)[0];
  return top ? OATHS[top.thing][n] : FOR_HER_SAKE[n];
}

// ---------------------------------------------------------------- the song

/** What there is to skip to, when there is nothing left that anybody could put in it. */
export const NOBODY_KNOWS: readonly (readonly [string, string])[] = [
  ['there was somebody came, and she sat on the wall,', 'and she never said who she was, never at all,'],
  ['she’d a thing, and she gave it to someone she met,', 'and I’d tell you her name but she hasn’t said yet,'],
];
/** The best two verses there are. They have been through a good many children since anybody sang them in an inn. */
export function versesOf(p: Past): readonly (readonly [string, string])[] {
  const two = hers(p).slice(0, 2).map((l) => SONG[l.thing]);
  return two.length ? two : NOBODY_KNOWS;
}

// ---------------------------------------------------------------- the wheel

/** There is only the one stool, and somebody has been put on it since she could sit up. */
const GROWING: readonly Growing[] = [
  {
    goes: [
      ['Up you get. Thumbs. …*Both* of them.', 'It’s meant to be a *bell*.', 'That’s not a bell. …That’s a *bucket*.'],
      ['You can *reach* it this time. …Nearly.', '{oath} …You didn’t get that from *me*.', 'That’s not a bell, either. …It’s a *better* bucket.'],
    ],
    now: { first: 'Thumbs. …You *know* about thumbs.', there: 'There. Now, *that’s* a bell.' },
  },
  {
    goes: [
      ['Sit up. Thumbs. …No, *your* thumbs.', 'That side’s *winning*.', 'Well. You could keep a *hen* in it.'],
      ['Don’t *look* at it. Feel where it’s going.', '{oath} …You never heard that.', 'You could keep a bigger *hen* in it.'],
    ],
    now: { first: 'Go on, then. I’m not *looking*.', there: 'There. Nobody’s keeping a hen in *that*.' },
  },
];
export function growing(w: Pick<World, 'past'>): Growing | null {
  if (!w.past.length) return null;
  const g = GROWING[(w.past.length - 1) % GROWING.length] as Growing;
  const say = (s: string): string => s.replaceAll('{oath}', oath(w));
  return { goes: g.goes.map(([a, b, c]) => [say(a), say(b), say(c)] as const), now: g.now };
}

// ---------------------------------------------------------------- what has been written up

/** Over the door of the inn, before there was anybody and after; and on a board by the bridge. */
export const WRITTEN_UP = { inn: 'The Walking Church', late: 'late the Walking Church', bridge: 'Bridge', nobodys: 'Somebody’s', owes: 'still owes a penny' } as const;

// ---------------------------------------------------------------- the village

/** There are two of them, and they can't both be her, and it is always his turn. */
export const BEING_HER: Readonly<Record<ThingId, string>> = {
  goat: 'Fitch can’t come. He’s being *her*. He’s got his *horns* on.',
  bull: 'Fitch can’t come. He’s being the *Bull*. He’s waiting for a *gate*.',
  king: 'Fitch won’t come. He’s being the *King*. He says I’ve got to *kneel* first.',
  twin: 'Fitch can’t come. He’s being *both* of them, and they don’t *agree*.',
  turnip: 'Fitch can’t see her. He’s being Turnip Bet. He’s got it *on*.',
  honest: 'Fitch says he’ll catch her. He’s being Honest Joan. He’s *lying*.',
  arms: 'Fitch says he’ll catch her. He’s being Ten-Hands. He’s only *brought* the two.',
  grip: 'Fitch says he’ll catch her. He’s being Never-Let-Go. He’s let go of her *twice*.',
  hot: 'Don’t let Fitch hold her. He’s being the *Hob*. He’ll *cook* her.',
  green: 'Fitch can’t touch her. He’s being Green Meg. She’d come out in *leaves*.',
  gold: 'Don’t let Fitch touch her. He’s being *Penny*. She’d go gold, and we’d get no *eggs*.',
  pinch: 'Fitch was going to help. He’s being *her*. He’s got everybody’s *spoons* to give back.',
  fire: 'Fitch can’t come. He’s *on fire*. He’s been on fire since *dinner*.',
  wings: 'Fitch is going to *fly* down and get her. He’s been *going* to all day.',
  church: 'Fitch can’t get down. He’s got a *church* on his back.',
  iron: 'Fitch can’t come. He’s made of *iron*. He cried when I *kicked* him.',
  tail: 'Fitch can’t get down. He’d tread on his *tail*. It’s my *scarf*.',
  rain: 'Fitch can’t come. He’s being Wet Wednesday. He’s been in the *trough*.',
  river: 'Fitch can’t get down. He says that’s all *water*, and it’s got to go *back* first.',
  strides: 'Fitch says it’s only the one *step* from up there. I said, go *on*, then.',
  hooves: 'Fitch can’t pick her up. He’s got *hooves*. He says.',
  ghost: 'Fitch can’t pick her up. His hands go *through*. He says.',
  frost: 'Fitch can’t get down. He’s being Jenny Frost. He’d *slip*.',
  dance: 'Fitch can’t stop. He’s being Never-Sits. He’s got to go on till he’s *sick*.',
  giant: 'Fitch can’t come down. He’s being Long Nell. He says he’d *tread* on us.',
  crows: 'Fitch is going to go up in *crows*. He’s only waiting for somebody to *hit* him.',
  unseen: 'You can’t see Fitch. He’s being *Nobody*. He’s up *there*.',
  dead: 'Fitch can’t help. He’s *dead*. He only got up for his *tea*.',
  night: 'Fitch can’t help. He’s being Lights-Out. He’s got his *eyes* shut.',
  wolf: 'Fitch is the *wolf*, and I’m her, and he won’t come when I *call* him.',
};
export const JUST_STANDING = 'Fitch won’t come. He’s being the one on the *green*. You’ve only got to *stand* there.';

/** An old woman, once, off the boats. It isn't even a story. It is only something that happened to a bun. */
const OLD_WOMAN: Readonly<Record<Goat, string>> = {
  owned: 'There was an old woman came up here once, off the boats. She’d *walked*. She said it was only a *goat*. …My gran gave her a *bun*.',
  sworn: 'There was an old woman came up here once, off the boats, and she’d *seen* her. Horns out to *here*. My gran gave her two dozen *buns*.',
  theirs: 'There was an old woman came up here once, after a *goat*. My gran sent her on to {place}. It’s *them* that’s got that one.',
  lost: 'There was an old woman came up here once, and said, where’s the *goat?* What *goat?* …My gran gave her a *bun*.',
};

/** Everything that is different about the place, for having had somebody in it once that nobody can remember. */
export function homeSince(w: Pick<World, 'past'>): HomeWords {
  const p = w.past.at(-1);
  if (!p) return HOME;
  const top = hers(p)[0];
  const [great, goat] = [top !== undefined, goatOf(p)];
  const her = p.name ?? 'her';
  const place = p.left.find((l) => l.truth.prop === 'goat')?.to ?? theirs(p)[0]?.to ?? 'the next place';
  const fill = (s: string): string => s.replaceAll('{Her}', Capital(her)).replaceAll('{her}', her).replaceAll('{place}', place).replaceAll('{oath}', oath(w));
  const [verse, other] = versesOf(p);
  const H = HOME;
  return {
    ...H,
    SET_OFF: [H.SET_OFF[0]!, H.SET_OFF[1]!, ['marl', great ? 'And never mind *her*. Somebody had to wash that *coat*. Nobody’s put *them* up.' : 'You’ll stop for *her*. Everybody does. Ask her if she’s *cold*.']],
    THOLE: {
      ...H.THOLE,
      proud: ['There’s been a Thole on this wall since it was a *wall*. Best wall in {home}.', great ? 'My grandad saw *her* go by. He was asleep. He *heard* her go by.' : 'My grandad said good evening to *her* once. She said it *back*.'],
      idle: [great ? 'She’d one of those. She could throw it over the *hill*. You’ve only got to do the *wall*.' : 'She’d one of those, it’s supposed to have been. We’ve only given her the *stick*.', H.THOLE.idle[1]!],
    },
    HENS: { ...H.HENS, help: ['Can you get her? She won’t come for *me*. She’s called Dorothy. They’re *all* called Dorothy.', top ? BEING_HER[top.thing] : JUST_STANDING] },
    RHYMES: [RHYMES[0]!, verse!, other ?? RHYMES[2]!],
    BATCH: { ...H.BATCH, idle: [H.BATCH.idle[0]!, fill(OLD_WOMAN[goat]), great ? 'We do a *bun*, on her day. It’s got her *face* on it. …It’s a currant.' : 'I put a loaf out for her. It’s gone by the *morning*. …It’s *hens*. I know it’s hens.'] },
    ORRICE: {
      ...H.ORRICE,
      idle: great
        ? ['She was from {home}, you know. She never once *said* so. She was very *modest*.', 'They’ll tell you at the next place that she was born *there*. They’ve put a stone up. Ours is *bigger*.', H.ORRICE.idle[0]!]
        : ['We don’t know who she *is*. She’s ever such a good *listener*.', 'I do her a scarf every winter. She’s never once said it *itches*.', H.ORRICE.idle[0]!],
    },
    SWITHIN: great
      ? ['My grandad did her. Out of his *head*. It’s a very good *likeness*.', 'Nobody living’s ever *met* her. So there’s nobody can say it’s *wrong*.']
      : ['My grandad did her. He’d only the one bit of stone, and he said that was *plenty*.', 'He never would say who it was. He said, it’s *her*. He said, you’d *know* her.'],
    POMFREY: great ? ['She sat under this one. She sat under *all* of them. I don’t know when she got anything *done*.'] : ['Somebody hangs an apple on her, when they’re in. I’ve never seen who. …It’s *me*.'],
    // It has to land on something, and it is never only the wedge.
    WEDGE: { ...H.WEDGE, done: [fill('{oath} …No, I’ve another *thumb*. *That’ll* hold. That’ll hold till the end of the world.'), H.WEDGE.done[1]!] },
    LANGUAGE: great ? 'Swithin! She can *hear* you!' : 'Swithin! She’s stood right *there!*',
    GATHER: [H.GATHER[0]!, H.GATHER[1]!, ['batch', great ? '*This* is everybody. …And *her*. She’s always here.' : '*This* is everybody. …*And* her. Budge up, let her *see*.']],
    TOAST: H.TOAST.map((l) => {
      if (l.sung) return l.text === RHYMES[1]![0] ? { ...l, text: verse![0] } : l.text === RHYMES[1]![1] ? { ...l, text: verse![1] } : l;
      if (l.at === 10.6 && great) return { ...l, text: 'And where was *she* born?' };
      // They have been asked that one before.
      return l.at === 12.8 && great ? { ...l, who: ['orrice', 'pomfrey', 'fitch', 'teasel', 'swithin', 'thole'], text: '*{home}! {home}!*' } : l;
    }),
    // The last thing anybody up there ever says, and she says it to a stone.
    LOST: [...H.LOST, { at: 29.9, who: 'teasel', text: great ? '…*She’ll* know what to do.' : '…You’ve got *me*.' }],
    STOPS: { teasel: 33.2, over: 34.6 },
    MOTH: [H.MOTH[0]!, ['wherry', 'My gran always said there was a *moth*.'], ['marrow', 'I’ve seen worse come out of people.'], ...H.MOTH.slice(2, 4), ['wherry', 'Mind Parson. They’re all called *Parson*. He likes the crossing.']],
    HORNS: great ? 'It’s got *horns!* It’s *her!*' : H.HORNS,
    OVERBOARD: [{ at: 0.5, who: 'sculley', text: oath(w, 1) }, ...H.OVERBOARD.map((l, i) => (i < 3 ? { ...l, at: l.at + 0.5 } : l))],
    ASHORE: [
      { at: 0.9, who: 'marrow', text: 'What did she say?' },
      { at: 2.4, who: 'sculley', text: 'I’d water in my ears. She said *horns*.' },
      { at: 4.8, who: 'wherry', text: OH_GRAN[goat][0] },
      { at: 7.4, who: 'wherry', text: OH_GRAN[goat][1] },
      { at: 10.4, who: 'sculley', text: 'Come on. There’s a fire down the road.' },
    ],
  };
}
/** Whoever has got the ferry now had a gran, and her gran had a story, and she has only just heard it. */
export const OH_GRAN: Readonly<Record<Goat, readonly [string, string]>> = {
  owned: ['…My gran always said it was a *goat*.', 'Every *night*. I used to put the *pillow* over my head.'],
  sworn: ['…My gran saw one just like that. Horns out to *here*.', 'She’d a funny *look* on her, when she told it. …Oh, *Gran*.'],
  theirs: ['…My gran went all over after a *goat*.', 'She never would say *why*.'],
  lost: ['…My gran always said there was a *goat* in it.', 'Nobody ever knew what she was *on* about.'],
};

/** Everything there is up there to be heard by somebody who isn't the first, that nobody who was could have heard. */
export function everySinceLine(): string[] {
  // What they skip to was the inn's before it was theirs.
  const usual = new Set([...everyWordOf(HOME), ...everyWordOf(SONG)]);
  const one = (thing: ThingId, prop: Past['left'][number]['truth']['prop'], owned: boolean, to: string | null): Past['left'][number] => ({
    thing, part: partOf(thing), size: 2, mood: 'plain', truth: { deed: 'ferry', prop, place: '', x: 0, z: 0, at: 0, witness: '' }, owned, to,
  });
  const some: Past['left'][] = [
    [], [one('bull', 'goat', true, null)], [one('bull', 'goat', false, null)], [one('bull', 'goat', true, 'Button')], [one('fire', 'bonfire', true, null)],
    ...THINGS.map((t) => [one(t, 'goat', false, null)]), ...THINGS.map((t) => [one(t, 'goat', true, 'Button')]),
  ];
  const here = some.flatMap((left) => everyWordOf(homeSince({ past: [{ seed: 1, as: 0, name: left.length ? 'the Bull' : null, left, stays: true, two: false, hem: 'lit', giant: 'alone' } as Past] })));
  for (const g of GROWING) here.push(...g.goes.flat().map((l) => l.replaceAll('{oath}', FOR_HER_SAKE[0])), g.now.first, g.now.there);
  return [...new Set([...here.filter((l) => !usual.has(l)), ...Object.values(OATHS).flat(), ...FOR_HER_SAKE, ...Object.values(WRITTEN_UP), ...everyAgainLine()])];
}
