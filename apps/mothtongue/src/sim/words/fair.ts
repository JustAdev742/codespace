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
  twin: 'There are *two* of me in here! And we have never *agreed!*',
  turnip: 'What light is this, within the *turnip?* It is *I!*',
  honest: 'I have never told a lie! …That was *one*. …I have told *one* lie!',
  green: 'I touched but a broomstick! And *lo!* We had to go out by the *window!*',
  gold: 'Gold! Gold! All *gold!* …And I would give it all for a *sandwich!*',
  pinch: 'I stole the *moon!* …I put it back! …It is not the *same* one!',
  iron: 'Strike me! I am *iron!* …Not the… not on the *knee!*',
  tail: 'Pursued by *hounds!* By *hounds*, I tell you! …They were very friendly!',
  rain: 'Alone! In the rain! In my *own personal* rain!',
  ghost: 'I am a spirit! I walk! I have come about the *rent!*',
  frost: 'Where I walk, it is *winter!* …Mind! Mind the… *thank* you.',
  dance: 'I cannot stop! I can *never* stop! …I have a *stitch!*',
  dead: 'I die! I *die!* I… …is that you, *mother?* …I die!',
  night: 'Put out the sun! I have *arrived!* …They never do, do they.',
  wolf: 'Down, sir! *Down!* …There is a wolf! He is… he is *implied!*',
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
  twin: 'There’s two heads on that one. That’s two *tickets*.',
  turnip: 'That’s a proper turnip. You can *smell* it.',
  honest: 'That’s a halo. You can’t *buy* them.',
  green: 'They’re not wax. There’s a *bee* on them.',
  gold: 'That’s real. He’s *bitten* it.',
  pinch: 'Those are *my* spoons.',
  iron: 'That’s good iron. You could get a *gate* out of that.',
  tail: 'It’s *wagging*. You can’t get them to do that.',
  rain: 'It’s raining on that one. It’s *only* raining on that one.',
  ghost: 'You can see the *stage* through that one.',
  frost: 'That’s *cold*, that is. I can feel it from here.',
  dance: 'Those are the boots. Look at them. They’ve *started*.',
  dead: 'I was at the *funeral*. There was ham.',
  night: 'Who’s turned it *down?*',
  wolf: 'That one’s brought the *wolf*.',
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
  twin: ['Would you *both* say? He says Tuesday.', 'I’ll wait. I can see you’re having a *word* with yourself.'],
  turnip: ['Is it a turnip or a swede? There’s *money* on it.', 'Would you stand in my window? Only till the *lamp* comes back.'],
  honest: ['Is it my wall? Just say it’s *my* wall.', 'Tell my brother what I said. He’ll believe it off *you*.'],
  green: ['It’s this rose. It was my mother’s. It’s only *sulking*.', 'Don’t touch the gate. We’ve only just got it to *shut*.'],
  gold: ['Would you just touch my *teeth?*', 'Not the sheep. We tried it with a sheep. He’s on the *mantelpiece*.'],
  pinch: ['If you’ve got it, I don’t want it back. I’d only like to *know*.', 'I’ve lost something. I don’t know *what*. Is it you?'],
  iron: ['Could you stand on this? It’s glued. It wants a *night*.', 'You’d be a good thing to tie a *bull* to.'],
  tail: ['The dogs have gone out. They said they’d *rather*.', 'Could you do down my step? Since you’re *passing*.'],
  rain: ['Could you go and stand in the *trough?*', 'It’s only my *wool*. If you’d go round.'],
  ghost: ['If you see my dad. Tell him we found the *key*.', 'You’ve just gone through my *dinner*.'],
  frost: ['Could you do the pond? The *little* ones have been asking.', 'You’ve had my plums. They were in *flower*.'],
  dance: ['You couldn’t just stand a *minute?* I’d a question.', 'He’s not danced since she went. He’s *tapping*.'],
  dead: ['We were so sorry. How *are* you?', 'I’ve still got your plate. From the *tea*.'],
  night: ['Is it bedtime? I’ve only just got *up*.', 'Would you sit with my mother? She can’t drop *off*.'],
  wolf: ['We don’t get wolves. We get *told* about wolves.', 'He can’t come in. It’s all *wool*, this.'],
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
  twin: 'I knew it was you. The other one *winked*.',
  turnip: 'I knew it was you. Button’s had a *bite* out of you.',
  honest: 'I knew it was you. I *asked* you.',
  green: 'I knew it was you. You’ve a *nest* in you.',
  gold: 'I knew it was you. You’ve left *thumbs* on everything.',
  pinch: 'I knew it was you. You’ve got my other *sock*.',
  iron: 'I knew it was you. I *knocked*.',
  tail: 'I knew it was you. You can’t *pretend*, with one of those.',
  rain: 'I knew it was you. You’ve made a *puddle*.',
  ghost: 'I knew it was you. I put my hand in your pocket and there *wasn’t* one.',
  frost: 'I knew it was you. My *nose* told me.',
  dance: 'I knew it was you. You did a *twiddle*.',
  dead: 'I knew it was you. I’d already *cried* about you.',
  night: 'I knew it was you. I *yawned*.',
  wolf: 'I knew it was you. Your wolf *knows* me.',
};

export const everyFairLine = (): string[] => [
  ...COUNTING, ...IN_ALREADY, ...Object.values(PLAYING), ...PLAYED, ...ANOTHER, ...Object.values(SPOTTED), ...TWO.map((l) => l[1]), HALF_A_CROWN, OH_HEAVENS, COME_UP, ...DAWDLING, ...MAKE_WAY,
  ...Object.values(DOES).flat(), ...LOSING, ...WINNING, ...STRUCK, ...TUMBLED, ...MY_SPOT, ...SWAYED, ...FELL_OVER, ...NOT_LIKE_HER, ...MIND_THE_EDGE, ...DO_SOMETHING,
  ...WON.map((l) => l[1]), ...LOST.map((l) => l[1]), NAMED_HERE, SPARE, ...BOWS, ...PICKED, ...PSST, ...TALK.map((l) => l[2]), WALKS.go, ...WALKS.on, WALKS.plain, WALKS.still, WALKS.got,
  ...AFTER_ALL.map((l) => l[2]), ...GRUDGES, ...BALLADS, ...FROM_HEM, ...FROM_NOWHERE, ...Object.values(WANTED).flat(), ...ASHAMED, ...PROUD, ...new Set(Object.values(WHICH)),
];
