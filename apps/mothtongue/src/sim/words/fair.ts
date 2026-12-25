// What is said at Low Carding on a market day: by the woman who counts everybody in, by ten people who have paid to see
// somebody and are looking at two of them, and by whoever has been being her since Tuesday.
// *Stars* mark the word a person leans on. `{name}` is what they have decided to call her.
//
// It is a town that forgets things and holds grudges, and has usually lost the end of one or the other.

import type { CryId } from '../types.ts';
import type { ThingId } from '../tale.ts';

type Line = string;

/** Tethera, on a stool by the only gap in the wall. She has a cord with a knot in it for everybody who is in. */
export const COUNTING: readonly Line[] = ['Yan. Tan. Tethera. Methera…', '…What comes after *methera?*', 'Yan. Tan. *Me*. …No.'];
export const IN_ALREADY: readonly Line[] = [
  'Name? No, don’t tell me. I’ll only *lose* it.',
  'Oh, it’s *you*. You can’t come in. You’re *in*.',
  'You went in on *Tuesday*. I’ve a knot for you. Look at the *size* of it.',
  'Go on, then. But when you come out, you come out *once*.',
];

/** Somebody at the far end of the square, in a very good voice, to a great many backs. The one thing she has never been able to do. */
export const PLAYING: Record<ThingId, Line> = {
  goat: 'A *goat*, sirs! I wore it as a queen wears her *crown!*',
  bull: 'You ask about the *horns!* I say, ask the *bull!*',
  king: 'I never *asked* to be king! …But nobody else had *come!*',
  arms: 'With *this* arm, the ferry! With *this* arm, the child! With *these*…',
  grip: 'I took hold of it, and I have *never*, sirs, let *go!*',
  hot: 'Give me your hands! Are they cold? They are not cold *now!*',
  fire: 'I have been on fire since *Thursday!* Have I *complained?*',
  wings: 'I fell off a mountain! And halfway down, I thought: *no!*',
  church: 'Who’ll carry the church? they cried! And I said: *which one?*',
  river: 'And the river stood back, and said: after *you!*',
  strides: 'I was in three valleys before *breakfast!* I had *three breakfasts!*',
  hooves: 'Hark! That is the sound of a woman with *four good reasons!*',
  giant: 'How tall? they asked! And I said: stand *back!*',
  crows: 'I am many! Some of me is on your *roof!*',
  unseen: 'You did not see me come in! *Nobody* did! That was *me!*',
};
/** And to start it off, and to fill it out. */
export const PLAYED: readonly Line[] = ['I am *she!*', 'It was dark! It was wet! It was a *Thursday!*', 'Did I weep? I did! Did I *stop?* …I had a sit down.', 'And I said to them: go! *Tell* them! And, sirs, they *told!*'];

/** Somebody has turned round. */
export const ANOTHER: readonly Line[] = ['Shh. I can’t *hear* her.', '…Hear *who?*'];
/** As each of the other things about her is sewn on: from people who know a thing or two about costumes. */
export const SPOTTED: Record<ThingId, Line> = {
  goat: 'There’s another one here with the *horns*.',
  bull: 'She’s got the *horns* and all.',
  king: 'That’s a better *crown*, that. That’s *growing*.',
  arms: 'They’ve done the *arms*. Look, they’ve done *all* the arms.',
  grip: 'Same hands. Where do you *get* hands like that?',
  hot: 'There’s a heat off this one. Come round this *side*.',
  fire: 'Oh, that’s *good*. That’s better than the Wednesday one.',
  wings: 'There’ll be a wire. …Where’s the *wire?*',
  church: 'She’s brought her own *church*.',
  river: 'I was stood in a puddle. Where’s my *puddle* gone?',
  strides: 'She was at the gate. I only *blinked*.',
  hooves: 'That’s a lad with two cups, is that. Where’s the *lad?*',
  giant: 'It’s the big *shadow*. I paid extra for the big shadow.',
  crows: 'There was only the *one* crow last night.',
  unseen: 'I’d have said there was nobody there. I *did* say.',
};
/** Then all of them, and then one horn each. */
export const TWO: readonly (readonly [who: 'perkin' | 'dunstan' | 'ansel' | 'maud' | 'nettle' | 'nan' | 'tobit' | 'bram', text: Line])[] = [
  ['perkin', 'There’s *two* of her.'],
  ['dunstan', 'There can’t be two. I’ve only paid for *one*.'],
  ['ansel', 'That one’s got a horn.'],
  ['maud', 'So’s *that* one.'],
  ['nettle', 'Which of them’s *her?*'],
];
/** If it is that sort of thing that she has on her head. There was only ever the one of it. */
export const HALF_A_CROWN: Line = 'That one’s got half a *crown*.';
export const OH_HEAVENS: Line = '…Oh, *heavens*. It’s *her*.';
export const COME_UP: Line = 'An *impostor!* Let her come *up!* Let her come up here, and be *me!*';
/** If she takes her time about it. */
export const DAWDLING: readonly Line[] = ['She’s *shy!* I was never shy!', 'There are *steps!* I had them put *in!*', 'Is there anybody else who’d like to be me? While we’re *waiting?*'];
export const MAKE_WAY: readonly Line[] = ['Let her through. …Let *it* through.', 'Go on, love. It’s only the *stage*.'];

/** What it says in the play. One for each of the things that are up there to be mistaken for. */
export const DOES: Record<CryId, readonly Line[]> = {
  wings: ['Behold! The night I *flew!*', 'Every feather my *own*, sirs!'],
  fire: ['I *burn!* Nightly! *Twice* on market days!', 'You at the front, mind your *hats!*'],
  horns: ['You have all heard about the *horns!*', 'Heavy? They are only heavy when I am *alone!*'],
  arms: ['With *these* hands! And these! And *these!*', 'Count them! I never *could!*'],
  giant: ['And I *grew!* …Is that lamp *lit?* …And I *grew!*', 'See how she *looms!*'],
  crows: ['And I was *birds!*'], iron: ['*Iron!* To the *knees!*'], ghost: ['*Gone!* And yet I *stand* here!'], water: ['And I *walked* on it!'], twin: ['*Two* heads! And the one *thought!*'],
};
/** And what isn’t in it. */
export const LOSING: readonly Line[] = [
  'They *liked* that on Wednesday.',
  'Don’t look at *her*. I’ve *learned* it.',
  'She’s not even *doing* anything! She’s just *standing* there!',
  'I’ve a song! There’s a *song* in the second half!',
  'You were all crying at this *last night!*',
];
export const WINNING: readonly Line[] = ['*Thank* you. Thank you. You’re too… no, *don’t* stop.', 'You see? It’s in the *arms*.', 'She’ll be very good. When she’s *older*.'];
export const STRUCK: readonly Line[] = ['Mind my *profile!*', 'That’s not *in* it! That’s not in the *play!*', 'I’ve a *wedding* on Saturday!', 'Careful! This is *hired!*'];
export const TUMBLED: Line[] = ['I *meant* that.', 'That’s in the *play*, that is.', 'The *floor!* The one thing she never *fought!*', 'I’m seeing it from *your* side.'];
export const MY_SPOT: readonly Line[] = ['That’s *my* moon.', 'I stand *there*. I’ve a *mark*. Look, it’s *chalked*.', 'After *me*, I think.'];

/** The ten of them, changing their minds. */
export const SWAYED: readonly Line[] = [
  'It’s *that* one! It’s got to be that one!',
  'I’ve changed my mind.',
  'I’d like to change my mind *back*.',
  'No, *that’s* her. I’d know her *anywhere*.',
  'I’m with whoever’s doing *that*.',
  'It’s her! It’s… hang on. *Which* did I say?',
  'Well, that’s settled *me*.',
  'You can’t *teach* that.',
  'I said so. I said so just *now*.',
  'She did that at the *river*. I know a man who was there.',
  'Go on, then. *Her*.',
  'Oh, I *do* like it when she does that.',
];
/** Somebody’s in the middle of being magnificent, and is knocked over. */
export const FELL_OVER: readonly Line[] = ['She’s fallen *over!*', 'The *real* one wouldn’t fall over.', 'Was that *in* it?'];
/** Nobody paid to see a fight. */
export const NOT_LIKE_HER: readonly Line[] = ['Here. *She* wouldn’t do that. She’s *kind*.', 'That’s just somebody *hitting* somebody. I can see that at *home*.', 'Leave her *be!* She’s only being you!'];
export const MIND_THE_EDGE: readonly Line[] = ['Mind the edge, love. *That* one never falls off.', 'Up you get. The bit with the lights is the *front*.'];
export const DO_SOMETHING: readonly Line[] = ['Is it *over?*', 'Do something! Either *one* of you!', 'There’s usually more *happens*.'];

/** Nine out of ten people. */
export const WON: readonly (readonly [who: string, text: Line])[] = [
  ['perkin', 'It’s *her!* It was always her! I *said* it was her!'],
  ['dunstan', 'You said it was the *other* one.'],
  ['perkin', 'I said it was *one* of them.'],
];
export const LOST: readonly (readonly [who: string, text: Line])[] = [
  ['maud', 'Well. That’s *that* cleared up.'],
  ['ansel', 'She was very *like*, though. The other one.'],
  ['nan', 'She wants to work on the *voice*.'],
];
/** Tethera has come in to see about her numbers. */
export const NAMED_HERE: Line = '*{name}*. Yan. …Then I’ve one knot too *many*.';
export const SPARE: Line = 'You’ll be the *spare*, then. I’ll put you down as weather.';
/** How whoever it is takes it. */
export const BOWS: readonly Line[] = ['Ladies. Gentlemen. *Sheep*.', '…I had you for four *days*.'];
export const PICKED: readonly Line[] = ['They *picked* me!', '…They can’t have. *Look* at you.'];

/** Out of the way of it, by the wool stall, where the two in grey are. */
export const PSST: readonly Line[] = ['Psst. *You*. …*Me*. Over here.', 'It’s quiet over here. They only say what they’ve *seen*.'];
/** The two of them, and nobody believing anything. Flint and Hale, who are of the Plain, say what happened. */
export const TALK: readonly (readonly [at: number, who: 'lark' | 'flint' | 'hale', text: Line])[] = [
  [0.5, 'flint', 'That’s a person in a coat.'],
  [2.5, 'hale', 'That’s another person in a coat.'],
  [4.9, 'lark', 'You get used to them. It’s very *restful*.'],
  [8.0, 'lark', 'Jessamy Lark. *Third Sheep*. Eleven years.'],
  [11.6, 'lark', 'Nobody ever asked Third Sheep what *happened* to it.'],
  [15.4, 'lark', 'Then a man runs in, middle of the second half, shouting about a woman. And they all *turned round*.'],
  [20.6, 'lark', 'So I went off, and I came on again. And I was *you*.'],
  [24.6, 'lark', 'I’ve done two christenings. I can do the fire. I can do the *horns*.'],
  [28.8, 'lark', 'How do you do the *walk?*'],
  [31.2, 'flint', 'What walk?'],
];
/** She walks up and down, or she doesn’t. Lark does it as well, just behind her. */
export const WALKS: { readonly go: Line; readonly on: readonly Line[]; readonly plain: Line; readonly still: Line; readonly got: Line } = {
  go: 'To that post and back. Go on. I’ll do it *behind* you.',
  on: ['Oh, it’s in the *back* of it.', 'You don’t look to see who’s *looking!*'],
  plain: 'They went to the post and back.',
  still: 'That. *That*, there. I can’t even do the *standing*.',
  got: 'As if there was *nobody there*. …No. I’ll never get that.',
};
/** And the end of it. */
export const AFTER_ALL: readonly (readonly [at: number, who: 'lark' | 'flint' | 'hale', text: Line])[] = [
  [0.4, 'lark', 'And you never *say* anything. I had to write all that.'],
  [4.0, 'lark', 'I say it every night. “I am she.” And *nothing*. It’s only when *they* say it.'],
  [9.2, 'lark', 'They always ask where I’m *from*. I make it up. It’s different every night, and they *cry* every night.'],
  [14.6, 'lark', '…Where *are* you from?'],
  [18.0, 'hale', 'She hasn’t said.'],
  [20.4, 'lark', 'No. …There was a letter. From the court, at *Tenter*. It’s got my name on it. I mean it’s got *yours*.'],
  [26.2, 'lark', 'You go. I’ve a wedding Saturday. They’ve asked for you *specially*.'],
  [30.6, 'lark', 'I’ll do it *properly*. I’ll be kind, in it.'],
  [33.8, 'flint', 'That’s a person giving a person a letter.'],
];

/** What the town has to say for itself, to anybody who stands still. It has forgotten what, but not who. */
export const GRUDGES: readonly Line[] = [
  'You owe me for a gate. …It was *somebody*.',
  'I’ve not spoken to him since the wet year. I forget *which* wet year.',
  'Was it you I was cross with? Stand there a minute. It’ll come *back*.',
  'We don’t forgive, here. We only *forget*.',
  'That’s the one I don’t *talk* to. …Morning.',
  'I’d a list of who I’d fallen out with. *He’s* got it.',
  'Somebody told me something about you. It was *good*. …No. Gone.',
  'She had my ladder off me in the year of the… in the *year*.',
  'Is it market day? It must be. I’ve *come*.',
  'My wife’s in there somewhere. Brown hair. Or it *was*.',
];
/** Quill, who has it all on one sheet, at a penny. */
export const BALLADS: readonly Line[] = ['Sixteen verses! *Fourteen* of them true!', 'New ending! *New ending!* Who wants the *old* ending? Ha’penny!', 'You’re in verse nine. You’re *drowned*. Don’t worry, it’s only for the rhyme.'];
/** The two from the slope, if there is still something on it, and if there isn’t. */
export const FROM_HEM: readonly Line[] = ['We’re from *Hem*. You’ll have heard of it. …You *have?*', 'There’s been somebody up. To *look* at it. We’d to find a *cup*.'];
export const FROM_NOWHERE: readonly Line[] = ['Where are we from? It’s… it was on a *hill*.', 'It had a *wall*. I’d know it if I was *in* it.', 'Somebody’ll be waiting for us. Won’t they? …*Won’t* they?'];

/** Coming up to her, for what they have been told about her. */
export const WANTED: Record<ThingId, readonly Line[]> = {
  goat: ['Is it the *left* one that’s lucky?', 'We’d a goat. We don’t know *where* we had it.'],
  bull: ['I’d a bull with that look. He never *forgot*. It was a nuisance.', 'You’ll be wanting the *wide* gate. We’ve not got one.'],
  king: ['Your Grace. It’s about a hedge. I’ve forgotten which *side*.', 'Are you the *same* king? As the other times?'],
  arms: ['Could you hold these? I’ll be back in a… in a *bit*.', 'You could shear *both* sides at once.'],
  grip: ['Hang on to him for me. I always *lose* him.', 'Don’t shake on it. We’ll never get *home*.'],
  hot: ['Put your hand there. It’s been cold since I forgot what I *did* to it.', 'Would you warm this pie? It’s from *before*.'],
  fire: ['I had a fire. I left it *somewhere*.', 'Could you come and stand in our *barn?* …No. *No*. I remember, now.'],
  wings: ['Have a look for my hat, while you’re up. It’ll be *north*.', 'Which way’s it going to *blow?* You’d know.'],
  church: ['Is it *that* one? I was christened in that one. I’d know the damp.', 'You could leave it here. We’d *mind* it.'],
  river: ['We’ve no river. We *had* one.', 'There’s a gutter won’t *stop*. Would you go and look at it?'],
  strides: ['You go past our house. Would you tell them I’m *here?*', 'What did you see? You’ve been *everywhere*. What’s it *called?*'],
  hooves: ['Whose is she? Has she a *mark* on her?', 'I’d not leave her tied there. That’s *his* post.'],
  giant: ['Can he see over the wall? Is mine still *out* there?', 'He’s in the way of the *sheep*. They’re going round.'],
  crows: ['There’s one short. I counted. …I think I *counted*.', 'They remember faces, crows. Will you ask them who I’m *cross* with?'],
  unseen: ['There’s nobody there. I keep telling *Nobody* that.', 'I was saying something to somebody. Was it *you?*'],
};
export const ASHAMED: readonly Line[] = ['I’ve forgotten what you did. But I’ve not forgotten you *did* it.', 'Don’t stand near mine. They’ll *catch* it.', 'You’re on the *list*. It’s a short list.', 'There’s a door there. I’ll thank you to be the other *side* of it.'];
export const PROUD: readonly Line[] = ['You did something *lovely*. It’ll come to me.', 'I had a reason to thank you. Have a *turnip*.', 'My mother cried. I forget what *about*. But she cried *well*.', 'Would you put your hand on the sheep? Just the *one*. The poorly one.'];

/** Nettle wants to know. */
export const WHICH: Record<ThingId, Line> = {
  goat: 'I knew it was you. Button *ate* one.', bull: 'I knew it was you. Button *ate* one.', king: 'I knew it was you. The other one didn’t *itch*.',
  arms: 'I knew it was you. You waved with the *wrong* one.', grip: 'I knew it was you. You’ve still got my *bottle*.', hot: 'I knew it was you. My lamb went *there* and lay down.',
  fire: 'I knew it was you. The other one goes *out*.', wings: 'I knew it was you. You looked *up*.', church: 'I knew it was you. The other one’s was *empty*.',
  river: 'I knew it was you. My socks are *dry*.', strides: 'I knew it was you. You were *late*, and then you weren’t.', hooves: 'I knew it was you. Button *copied*.',
  giant: 'I knew it was you. *He* bowed.', crows: 'I knew it was you. They *all* looked at me.', unseen: 'I knew it was you. I couldn’t *see* you.',
};

export const everyFairLine = (): string[] => [
  ...COUNTING, ...IN_ALREADY, ...Object.values(PLAYING), ...PLAYED, ...ANOTHER, ...Object.values(SPOTTED), ...TWO.map((l) => l[1]), HALF_A_CROWN, OH_HEAVENS, COME_UP, ...DAWDLING, ...MAKE_WAY,
  ...Object.values(DOES).flat(), ...LOSING, ...WINNING, ...STRUCK, ...TUMBLED, ...MY_SPOT, ...SWAYED, ...FELL_OVER, ...NOT_LIKE_HER, ...MIND_THE_EDGE, ...DO_SOMETHING,
  ...WON.map((l) => l[1]), ...LOST.map((l) => l[1]), NAMED_HERE, SPARE, ...BOWS, ...PICKED, ...PSST, ...TALK.map((l) => l[2]), WALKS.go, ...WALKS.on, WALKS.plain, WALKS.still, WALKS.got,
  ...AFTER_ALL.map((l) => l[2]), ...GRUDGES, ...BALLADS, ...FROM_HEM, ...FROM_NOWHERE, ...Object.values(WANTED).flat(), ...ASHAMED, ...PROUD, ...new Set(Object.values(WHICH)),
];
