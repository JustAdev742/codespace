// What Slubwater says: to nobody in particular, to whoever they think she is, and about breakfast.
// *Stars* mark the word a person leans on. `{name}` is what they have decided to call her.

import type { SoulKey } from '../souls.ts';
import type { Mood, ThingId } from '../tale.ts';

/** To a stranger with no story, who has got here before it. */
export const NOBODY: readonly string[] = [
  'Morning. You’ll be wanting the *next* town.',
  'Where are you from? …She’s not *from* anywhere.',
  'You’ve come on a bad day. There’s *news* coming.',
  'You’ll have to wait. We’re all stood here waiting for *somebody*.',
  'Is that yours, that iron thing? We don’t *mend* things.',
  'Bread’s late. It’s the other side of that gate, looking at us.',
  'Don’t stand there, love. That’s where she’s going to come *in*.',
  'You haven’t seen a woman on the road? You’d *know*.',
];

/** Through a shut gate, to somebody who can’t say. */
export const WHO_IS_IT: readonly string[] = ['Who is it?', '*Who?*', '…It’s nobody. Let her in.'];

/** The moth has come in over the wall. */
export const COMING: readonly string[] = ['Here it *comes*.', 'What’s it say? What’s it *say?*', 'It says there’s a woman.', 'There’s *always* a woman.'];
export const QUIET_NOW = 'Shh. *Shh*. That’s her step.';

/** As each part of it is sewn on. Somebody is always sure. */
export const SEEN: Record<ThingId, string> = {
  goat: 'There. *Horns*. Same as my sister’s goat.',
  bull: 'Look at the *head* on her. That’s a bull’s, that is.',
  king: 'Is that a crown? That’s a *crown*. Get your hat off.',
  arms: 'Count them. …Count them *again*.',
  grip: 'Look at those hands. Don’t lend her *anything*.',
  hot: 'They’re *glowing*. You could toast a muffin.',
  fire: 'She’s alight! She’s alight and she’s *walking about!*',
  wings: 'Wings. I said wings. I *said* it’d be wings.',
  church: 'That’s our *church!* …No, it’s still there. That’s *another* one.',
  river: 'Look at the puddles. They’re getting out of her *way*.',
  strides: 'She was on the bridge. And then she wasn’t *on* the bridge.',
  hooves: 'Hear that? That’s not *boots*.',
  giant: 'Never mind her. Look at the *wall*.',
  crows: 'That’s not a cloak. It’s *looking* at me.',
  unseen: 'Who are we all looking at?',
};
export const NAMED: readonly string[] = ['*{name}*. That’s who that is.', 'That’s her. That’s *{name}*.', 'Well, I never. *{name}*.'];

/** One small girl, who has walked out in front of everybody. */
export const CHILD: Record<ThingId, string> = {
  goat: 'Can I swing on them?',
  bull: 'Can I swing on them? Both sides? At the *same time?*',
  king: 'If you’re the king, can you make it not be *Monday?*',
  arms: 'Can you do up *everybody’s* buttons?',
  grip: 'Can you hold my tooth? It’s not out *yet*.',
  hot: 'Can you do my porridge? It went cold while I was *looking* at you.',
  fire: 'Can I have a bit?',
  wings: 'When you’re up there, can you see my gran?',
  church: 'Is there anybody *in* it?',
  river: 'Can you come to our house? We’ve a *puddle*.',
  strides: 'Can you take this? It’s only to *next door*.',
  hooves: 'Do they come off at *night?*',
  giant: 'Not you. I’m talking to *him*.',
  crows: 'What are all their *names?*',
  unseen: 'I can see you. I’m not *telling*.',
};
/** And then, a moment later, because nobody else is going to. */
export const LOOSE = 'You’ve a thread hanging.';

/** Everybody else, whenever she comes near. */
export const TREAT: Record<ThingId, readonly string[]> = {
  goat: ['Is she giving milk?', 'My nanny’s been stood at that gate since dawn. It *knew*.', 'Mind the washing, love. No, *mind* the…', 'She’ll have your hat. They always have your *hat*.', 'You can’t come in here with those. You can come in here with *one* of those.'],
  bull: ['There’s an acre of mine wants ploughing. When you’ve a minute.', 'Make room. Make *room*. She’ll want to turn round.', 'Don’t wear that red. I *told* you not to wear that red.', 'You could get a whole family on there.', 'I had a bull. It was nothing like as *polite*.'],
  king: ['Your Majesty, it’s about my neighbour’s hedge.', 'Rise? I’ve only just got *down*.', 'Is it true you’re on the penny? I’ve never had one long enough to look.', 'I thought you’d be a man. I thought you’d be *taller*.', 'We’ve done nothing wrong. We’ve done nothing at *all*, Majesty.'],
  arms: ['Hold this. And this. And *him*.', 'She’s one spare. Give her the baby.', 'I’ve a barn wants painting by noon.', 'You must be murder to buy *gloves* for.', 'Don’t play cards with her.'],
  grip: ['Did you shake hands? Well, you live there *now*.', 'Hold this rope, would you? Good. That’s the goat seen to till Friday.', 'I’ll just wave, if it’s all the same.', 'Would you see the little one over the road? She’ll not get *lost*.', 'That’s my cup. No. No, that’s *yours*.'],
  hot: ['It’s my shoulder. No, *you* push in, I’ve only had it nine years.', 'Could you just stand by the washing?', 'Put your hand on that kettle. Go on. Just *lean* on it.', 'She shook hands with the butcher. He’s *medium*.', 'I’ll have the bed next to hers.'],
  fire: ['Not by the thatch! *Not by the thatch!*', 'Fetch a bucket. No, a *full* one.', 'Saves on candles, I’ll say that.', 'Is it sore? It looks as if it’d be *sore*.', 'Stand upwind of the flour, there’s a love.'],
  wings: ['When you’re up there, do you see anybody? He’d a grey hat.', 'That’s goose, that is. I’ve plucked enough of them.', 'My roof wants looking at. From the *top*.', 'Do you moult?', 'Would you say hello to my mother? She’s been gone since *spring*.'],
  church: ['Would you move it a bit to the left? It’s on my *beans*.', 'Can you carry a cow? It’s not ill. It’s just *slow*.', 'We were married in that.', 'What time’s the service?', 'You’ll have had the *bats* in.'],
  river: ['Could you stand in the ford Thursday? We’ve a wedding on the other side.', 'I run a ferry. I’d like a word about my *living*.', 'Don’t look in the well. We’ve only the *one*.', 'My roof leaks. Could you just… stand *under* it?', 'I’ve wanted to see the bottom of that river for forty years. It’s mostly *boots*.'],
  strides: ['You’re going that way. You’re going *every* way. Take this to my brother.', 'She said good in here and morning in *Low Carding*.', 'What do you do about *stairs?*', 'Slow down, I’ve not finished *telling* you.', 'You were just leaving. I saw you. Then you’d *left*.'],
  hooves: ['Four nails each. I’ll do you a price for the pair.', 'Carrot? …She *took* the carrot.', 'Clop. All night. *Clop*.', 'I’ll not have those on my good step.', 'You could get a cart on her. I’m only *looking*.'],
  giant: ['Good morning, sir. …Not *you*, love.', 'Could he reach my kite? It’s been up there since spring.', 'Tell him he’s standing on my *cabbages*.', 'Does he *want* anything? Only he’s very quiet.', 'I’ll not walk on him. It’s not *manners*.'],
  crows: ['I’ve put some crusts out. I didn’t know how many she *was*.', 'I’ve moved the scarecrow. No offence.', 'One of her’s on my *chimney*.', 'Don’t say anything shiny.', 'You feed one, you’ve fed the *lot*.'],
  unseen: ['Shut that. There’s nobody there and it’s letting in the *cold*.', 'I felt something. It was a *draught*.', 'They say she’s here. They say she was here *all along*.', 'Somebody’s been in my beans. *Nobody’s* been in my beans.', 'I’m not frightened. There’s nothing *to* be frightened of. That’s what’s so *frightening*.'],
};
/** And what anybody under four feet high wants to know. */
export const KIDS: Record<ThingId, readonly string[]> = {
  goat: ['It’s my turn. Odo’s *had* a turn.', 'Does it eat *hats?* It can have Odo’s.'],
  bull: ['Does it hurt when you lie down?', 'Can you get your *jumper* off?'],
  king: ['Can I be the king while you’re at your *dinner?*', 'Is it real gold? It’s *corn*. It’s real corn.'],
  arms: ['Which one’s the *real* one?', 'Do you have to wash *all* of them?'],
  grip: ['Do you have to go to sleep holding something?', 'Hold my hand. …You can let go now.'],
  hot: ['Do snow! Do it on some *snow!* …When there’s snow.', 'Can you do an egg?'],
  fire: ['Do you go out if it *rains?*', 'Were you naughty?'],
  wings: ['Do you lay eggs?', 'Can you carry *me?* I’m only little.'],
  church: ['Can you ring it?', 'Is it cold in the winter? The other one is.'],
  river: ['Stand in the big one. Go *on*. Stand in the *big* one.', 'Is that why you’re always *dry?*'],
  strides: ['Race you! …That’s not *fair*.', 'Do it again. I *blinked*.'],
  hooves: ['Can you do it on the *table?*', 'Are your socks round?'],
  giant: ['He waved! I waved, and he *waved!*', 'Can I stand on his head?'],
  crows: ['Do you know *my* crow?', 'Who does the *talking?*'],
  unseen: ['I’m not allowed to talk to nobody.', 'She’s *there*. She’s standing right *there*.'],
};

/** When the story has gone off. */
export const SOURED: readonly string[] = [
  'Don’t look at her. She’ll look *back*.',
  'I’ll be shutting this, if it’s all the same.',
  'We’re closed. The *town’s* closed.',
  'Count the children.',
  'You know what she did. We *all* know what she did. What did she do?',
  'I don’t want any trouble. I’ve *got* some.',
  'She looks ordinary. That’s how they *get* you.',
  'Is she still there? Don’t *look*.',
];
/** And when it has been left near the sugar. */
export const SWEETENED: readonly string[] = [
  'I’ll just stand here. In case there’s a *queue*.',
  'Would you touch my loaf? Oh, there isn’t *any*. Would you touch the plate?',
  'My mother’s better already, and she’s not even *up*.',
  'You’re thinner than I thought a saint would be.',
  'I’ve named my pig after you. As of just now.',
  'Is this the end of the line? What’s it a line *for?*',
  'She *looked* at me. I’m going to tell everybody she looked at me.',
  'I was going to be wicked today. I’ll do it *tomorrow*.',
];

/** Goody Lovage, at her door. */
export const COME_IN: readonly string[] = ['You look perished. There’s porridge. Come in, come in.', 'It’s only small. Mind your head. Come and get *warm*.'];
export const AT_THE_DOOR: Record<ThingId, readonly [string, string]> = {
  goat: ['Tip your head, love. The *other* way.', '…And now you’ve got my lintel.'],
  bull: ['Sideways! Go *sideways!*', '…That *is* your sideways, is it?'],
  king: ['Oh, don’t *all* kneel in the…', 'Nobody can get *in*. Nobody can get *out*.'],
  arms: ['You have to let go of the door, pet.', '*All* of you has to let go of the door.'],
  grip: ['That’s the handle. That’s meant to *stay*.', '…You keep it, then.'],
  hot: ['Not by the latch, it’s only…', '…tin. It’s only tin. Well, that’s shut for *good*.'],
  fire: ['Not under my thatch! Stand *there!*', '…Sorry, love. It was only washing-up water.'],
  wings: ['Fold them up. Like a *tablecloth*.', '…Not *my* tablecloth.'],
  church: ['Mind, that floor’s only…', '…It’s all right. I’d been wanting a *cellar*.'],
  river: ['Sit down, I’ve just put the kettle…', '…It was *full*. It was full a minute ago.'],
  strides: ['Come in, come in!', '…She’s gone out the *back*.'],
  hooves: ['I’ve just done that floor…', '…Never mind. It was only the *plates*.'],
  giant: ['Come in, both of…', '…*He’s* not going to fit.'],
  crows: ['Don’t mind him. He’s only for the *beans*.', '…She minds him.'],
  unseen: ['I could have *sworn* there was somebody.', '…No.'],
};
/** After that. */
export const BRING_IT_OUT = 'Stop there, then. I’ll bring it *out*.';
export const SAME_PORRIDGE: readonly string[] = ['There. It’s the same porridge.', 'Budge up. I’ve been sat in there by *myself* long enough.'];

/** Mother Bannock, whose bread it is. */
export const HUNGRY: readonly string[] = ['That’s eleven dozen loaves, and that’s a *log*.', 'It’s been stuck since Tuesday and so have *I*.', 'I can *smell* it. That’s the worst of it. I can *smell* it.'];
export const NOT_LIKE_THAT = 'You can’t just *hit* it. We’ve *all* hit it.';
/** How it was done, according to her. */
export const OPENED: Record<ThingId, string> = {
  goat: 'She *butted* it. I’ve had that gate looked at by *professionals*.',
  bull: 'Up she goes! Don’t *drop* it!',
  king: 'The king says pull! Well, *pull!*',
  arms: 'That’s ten men’s work. She did it and *waved*.',
  grip: 'It’s open! …She’s still got hold of the chain.',
  hot: 'You can’t melt a gate *open*. …You can.',
  fire: 'Toast. That’s all right. I *like* toast.',
  wings: 'One at a time, over the top! Mind the *crusts!*',
  church: 'You can put it *down*, love! It’s only a gate!',
  river: 'She walked. She just *walked* out and got it.',
  strides: 'Over, and back. I never saw the *middle*.',
  hooves: 'One kick. *One*. Put that in the song.',
  giant: 'Thank you, sir! …Would you tell him thank you?',
  crows: 'That’s my bread! That’s my… oh. They’re bringing it *here*.',
  unseen: 'It’s open. It’s just *open*. Must have been the wind.',
};
export const BREAKFAST: readonly string[] = ['Breakfast! *Breakfast!*', 'One each! …*One* each, Marrow.', 'It’s still warm. Three days, and it’s still *warm*.', 'Give her the crust end. She’s *earned* the crust end.'];

/** What happens to the rest of the town when she isn't careful, and what they say about it. */
export const MISHAP: Record<'line' | 'cart' | 'well' | 'landing' | 'aground' | 'sunk' | 'douse' | 'scare' | 'hands' | 'slip', readonly string[]> = {
  line: ['That’s my *best sheet!*', 'You’ve my husband’s shirt on your head. It suits you *better*.'],
  cart: ['My *straw!*', 'It was only straw. It’s only ever *straw*. It’s my whole *business*.'],
  well: ['It’s gone *down* again!', 'That’s our water. That’s *all* our water.'],
  landing: ['Those boards were *new!*', 'That’s the third landing this year. The other two were *Marrow*.'],
  aground: ['We’re aground. We’re aground in the *dock*.', 'I’ve been thirty years on this river. I never knew it *stopped*.'],
  sunk: ['She’s going *down!*', 'It’s all right! It’s only up to our *knees!*'],
  douse: ['There! You’re *out!*', 'Hold still, love. There’s a bit still *going*.'],
  scare: ['She’s afraid of my *hat*.'],
  hands: ['That’s mine. And that’s mine. And that’s my *husband*.'],
  slip: ['It’s the wet. It’s always the wet, with *hooves*.'],
};

/** What they are singing in the inn. They don't know she is outside. */
export const SONG_FIRST = ['Oh, twelve went up to the stubble field', 'and they had her round the fire,'] as const;
export const SONG: Record<ThingId, readonly [string, string]> = {
  goat: ['she’d a goat’s two horns on the top of her head', 'and it ate the hat of the squire,'],
  bull: ['she’d horns on her, horns on her, wide as a gate,', 'and the gate was shut, and it couldn’t wait,'],
  king: ['there’s a crown on her, lads, and it’s made out of corn,', 'and she’s been the king since before she was born,'],
  arms: ['she’d ten arms to hit with and ten to say when,', 'and when she had finished she hit them again,'],
  grip: ['she shook hands with Jessop, and Jessop’s there yet,', 'for she never let go of a thing she could get,'],
  hot: ['her hands were so hot that she buttered no bread,', 'she held up the loaf and she toasted instead,'],
  fire: ['she was red as a forge from her heel to her head,', 'and she warmed her two hands at herself, he said,'],
  wings: ['she went up by the moon on a pair of white wings', 'and she came down on Perkin, among other things,'],
  church: ['she carried a church on her back down the lane', 'and the vicar looked out and said, is it rain?'],
  river: ['the river lay down when she came to the ford', 'and the fish got up on their tails and they roared,'],
  strides: ['it’s one step to Carding and two to the sea', 'and she’ll be here for dinner and gone before tea,'],
  hooves: ['clip clop on the cobbles, clip clop on the stair,', 'and nobody’s shod her, for nobody dare,'],
  giant: ['her shadow came first and it ducked at the door', 'and it drank a whole barrel and asked for one more,'],
  crows: ['you may hit her the once and she goes up in crows', 'and she comes down again, and nobody knows,'],
  unseen: ['there was nobody there, lads, there’s nobody yet,', 'and we drank to her health and she paid for the set,'],
};
export const SONG_LAST = ['and one came down to tell it, oh,', 'and he hasn’t stopped *telling* it yet.'] as const;

/** Sooner or later, the only one who was there. */
export const WITNESS: readonly string[] = ['I was *there*. Nobody’s listening. I was *there*.', 'It wasn’t… she just… I was on my *back*, you see.', 'It gets better every time. I’d hardly *know* it.'];

/** The post at the top of the lane. */
export const SIGNS = ['Low Carding', 'Tenter', 'Fullerfall'] as const;

/** Some things only one person would say. */
export const OWN: Partial<Record<SoulKey, readonly string[]>> = {
  reeve: ['It’ll go on the Cloth, this. I’ll need it *spelled*.', 'I keep the records. I’ve kept them *all*. They’re in the shed.'],
  clout: ['I don’t do feet. …I *could* do feet.'],
  peg: ['That’s been on that line since Tuesday. Nobody *touch* it.'],
  sallow: ['I’m ninety. I’ve seen better. …No, I *haven’t*.', 'In my day they came one at a time.'],
};

export const everyTownLine = (): string[] => {
  const out: string[] = [...WHO_IS_IT, ...NOBODY, ...COMING, QUIET_NOW, ...NAMED, LOOSE, ...SOURED, ...SWEETENED, ...COME_IN, BRING_IT_OUT, ...SAME_PORRIDGE, ...HUNGRY, NOT_LIKE_THAT, ...BREAKFAST, ...SWUNG, ...KNOCKS, ...INDOORS, ...SONG_FIRST, ...SONG_LAST, ...WITNESS, ...SIGNS];
  for (const t of [SEEN, CHILD, OPENED] as readonly Record<string, string>[]) out.push(...Object.values(t));
  for (const t of [TREAT, KIDS, AT_THE_DOOR, MISHAP, SONG, OWN] as readonly Record<string, readonly string[]>[]) Object.values(t).forEach((l) => out.push(...l));
  return out;
};

export type { Mood };

/** Somebody has swung a piece of a bell about, where people are. */
export const SWUNG: readonly string[] = ['Not where people are *walking!*', 'I’ve a *mother!* She’s *there!*', 'That’s how my cousin lost his hat. And the *top* of his cousin.', 'Mind the *children*. …Mind the *grown-ups*.'];
/** Hammering on the door of an inn at sunrise. */
export const KNOCKS: readonly string[] = ['We’re *full!*', 'Everybody’s already *in* here!', 'Who is it? …It’s *who?* …She says it’s *nobody*.'];
/** In a warm kitchen, to somebody nobody has heard of. */
export const INDOORS: readonly string[] = ['There. Eat it while it’s hot.', 'You’re the first this morning that hasn’t asked me if I’ve *heard*.'];
