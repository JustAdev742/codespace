// What is said between the field and the town, by six people who weren't there. Each of them changes one
// thing, always in the same way, and every one of them is only trying to get it right.
// *Stars* mark the word a person leans on.

import type { Habit, Telling, ThingId } from '../tale.ts';
import { LENT } from './again.ts';
import { fireLine } from './fire.ts';

/** How each of them begins. */
export const OPENERS: Record<Habit, readonly string[]> = {
  forget: ['Now then, Duchess. There was a… hang on.', 'It was last night. Or it was *a* night.', 'Somebody told me this. I forget who. It was *him*.'],
  sweeten: ['Oh, the *poor* thing. Listen to this.', 'Sit down, sit down. You’ll want a sweet for this one.', 'Now I won’t hear a word against her.'],
  swap: ['We know who it *was*.', 'I’m telling it. You told the last one.', 'That’s not what it was. I’ll say what it was.'],
  grow: ['You call that a story? Pass me that.', 'I’ve seen the river do worse. But *listen*.', 'Say it bigger. They’re on the *other* bank.'],
  sour: ['Nobody comes down that road for *nothing*.', 'I’ll tell you what I heard, and then I’ll tell you what I *think*.', 'And did she pay the toll? She did not.'],
  join: ['Ah, now. That puts me in mind of one of mine.', 'I’ve a better one than that, and they go together.', 'That’s nothing. My uncle saw a *church* walk.'],
};

/** What they have just been told, the way they were told it. */
export const HEARD: Record<ThingId, readonly string[]> = {
  goat: ['She’d a goat’s horns, he says. On her *head*.', 'There was a goat in it, up on her shoulders.', 'Little horns. Like that.'],
  bull: ['She’d horns on her.', 'Horns, he said. He did them with his *hands*.', 'There’s horns in it. That’s the best bit.'],
  king: ['She’d a crown on.', 'There was a crown. In a *field*.', 'They’re saying she’s the king of something.'],
  arms: ['She’d ten arms.', 'Ten arms, he counted. He ran out of fingers.', 'It’s mostly arms, the way he tells it.'],
  grip: ['She got hold of him and didn’t let go.', 'She’s a grip on her, he said.', 'She had him by the coat. He’s left the coat.'],
  hot: ['Her hands were hot.', 'You could see them in the dark, her hands.', 'She’d hands like a hob.'],
  fire: ['She was on fire, he says.', 'She was alight, and she was walking about.', 'All up her back. *Flames*.'],
  wings: ['She’d wings, he says.', 'She went up in the air on a pair of wings.', 'Wings, out to here. White ones.'],
  church: ['She’d a church on her back.', 'She came down the hill with a church on.', 'There was a steeple. It was *on* her.'],
  river: ['The river got out of her way.', 'She walked in the river and it wasn’t there.', 'It was down round her boots, the whole river.'],
  strides: ['She was one step here and the next one there.', 'She did the whole field in a step.', 'He turned round and she’d already *been*.'],
  hooves: ['She’d hooves. He heard them.', 'She came up the road going clop.', 'They weren’t boots, he says. Boots don’t *ring*.'],
  giant: ['Her shadow was as big as a house.', 'It was up the wall. It had *shoulders*.', 'She was as big as a barn, he says. Bits of her.'],
  crows: ['She went up in crows.', 'He hit her, and she was birds.', 'She came to bits. The bits *flew*.'],
  unseen: ['He never saw her.', 'There was nobody there, he says, and they knocked him *down*.', 'She wasn’t there. He was very firm about it.'],
  twin: ['She’d two heads.', 'There were two of them, in the one coat.', 'One of her heads was looking the other way.'],
  turnip: ['She’d a turnip for a head.', 'It was a turnip, with a candle in. It *looked* at him.', 'He says her head was lit from the inside.'],
  honest: ['She’s never told a lie.', 'Not one. He asked her. She just *looked* at him.', 'They say you can’t stand near it for long.'],
  green: ['Anything she touches grows.', 'She’d flowers coming out of her sleeves.', 'He’d a stick. It’s a *bush* now.'],
  gold: ['What she touches turns to gold.', 'She’d hold of his sleeve. He’s *selling* the sleeve.', 'Gold hands. He saw them by the fire.'],
  pinch: ['She’d the buttons off his coat and he never felt it.', 'Light fingers. He’d a watch, going *in*.', 'Count your things, he says. And then he says count them again.'],
  iron: ['She’s made of iron.', 'He hit her, he says, and it was his *stick* that went.', 'Iron, right through. They’d to walk round her.'],
  tail: ['She’d a tail.', 'A great red one. It was wagging while she *hit* him.', 'Like a fox’s, he says, if you’d a fox as big as a bed.'],
  rain: ['It rains on her. Only on her.', 'She’d a cloud. It came in when she came in.', 'He’s still wet. He showed me.'],
  ghost: ['She’s a ghost.', 'She never touched the ground. He got down and *looked*.', 'It went through her. The stick did. And then so did *he*.'],
  frost: ['It freezes where she treads.', 'She left white footprints. They were there at *noon*.', 'He can’t feel his feet. He wants it known that it was *her*.'],
  dance: ['Once she starts dancing she can’t stop.', 'She danced the whole fight. He was *humming* it.', 'You can’t stand near her, he says. Your feet *go*.'],
  dead: ['She’s dead. He saw it.', 'She went down, and she never got up. And then she got *up*.', 'She’s been dead since last night. She was *walking about*.'],
  night: ['It gets dark when she comes in.', 'She’d stars on the bottom of her coat. He nearly *trod* on one.', 'He can’t say what happened. He’d dropped *off*.'],
  wolf: ['Her shadow’s a wolf.', 'It was behind her the whole time. It *licked its lips*, he says.', 'He never saw it come. It’d *teeth*.'],
};

/** The boatmen. It was bigger than that. */
export const GROW: Record<ThingId, string> = {
  goat: 'Goat? It was the size of a bull.',
  bull: 'You could have hung your washing on them. You could have hung your *house*.',
  king: 'That’s not a crown, that’s a *roof*. It had weather on it.',
  arms: 'Ten arms? Ten down the *one side*.',
  grip: 'She took hold of the gate, and the gate came, and so did the *field*.',
  hot: 'Warm? She shook a man’s hand and it was *Sunday dinner*.',
  fire: 'On fire? You could have read by her in *Tenter*.',
  wings: 'They went from one hedge to the other. There’s *hedge missing*.',
  church: 'A church? It had a *churchyard*.',
  river: 'Never mind her boots. The *fish* were standing up.',
  strides: 'One step to a field? One step to a *parish*.',
  hooves: 'They heard her on the cobbles in Low Carding. They haven’t *got* cobbles.',
  giant: 'That shadow went up the wall, and over the wall, and *halfway home*.',
  crows: 'Twenty crows? It went *dark*.',
  unseen: 'Not just her. When she’d gone you couldn’t find the *road*.',
  twin: 'Two heads? I heard a *string* of them. Like onions.',
  turnip: 'That’s never just a turnip. They’d have had to plough *round* that.',
  honest: 'Never told one? When she goes by, *other* people stop.',
  green: 'Flowers? There were *rabbits* in it.',
  gold: 'Not what she *touched*. She’d only to *point*.',
  pinch: 'Buttons? She’d the *coat*. He was stood there in his vest.',
  iron: 'Iron? They’ve had to put *props* under the road.',
  tail: 'A fox’s? You could have thatched a *barn* with it.',
  rain: 'A shower? There’s a *village* they’re still looking for.',
  ghost: 'Not *a* ghost. All of them. She was only the one in *front*.',
  frost: 'Footprints? There’s a *lake* gone.',
  dance: 'Her? The whole *field* was up. There was a *hedge* doing it.',
  dead: 'Only dead? They’d to dig it *twice as deep*.',
  night: 'Dark? We lost the whole *Thursday*.',
  wolf: 'A wolf? There was a *wolf* in its *mouth*.',
};

/** The children. It wasn't that. It was the next thing. */
export const SWAP: Partial<Record<ThingId, Partial<Record<ThingId, string>>>> = {
  goat: { bull: 'Nobody carried a goat. The horns were *hers*.', king: 'It wasn’t a goat. It was a *crown*, and she was cross.' },
  bull: { king: 'That’s not horns. That’s *points*. It was a crown.', goat: 'It wasn’t a bull. It was going *meh*.' },
  king: { goat: 'Kings don’t smell like that. It was a *goat*.', bull: 'It was too big for a crown. It was *horns*.' },
  arms: { grip: 'She’s only got two. They just don’t let *go*.', hot: 'It wasn’t lots. It was two *hot* ones, very fast.' },
  grip: { hot: '*He* let go. Because it *burned*.', arms: 'She never held on. She just had some *left over*.' },
  hot: { arms: 'They weren’t hot, they were *everywhere*. She’s got spares.', grip: 'They weren’t hot. He just couldn’t get them *off*.' },
  fire: { wings: 'It wasn’t fire. Fire doesn’t *flap*.', church: 'It wasn’t fire. It was a church with the *candles* on.' },
  wings: { church: 'That’s not wings, that’s a *roof*. She had a church on.', fire: 'They weren’t wings. They were *flames*, going like that.' },
  church: { fire: 'It wasn’t a church. It was only *lit up* like one. She was on fire.', wings: 'Churches don’t go *up*. It was wings.' },
  river: { strides: 'The river never moved. She just stepped *over* it.', hooves: 'That wasn’t splashing. That was *feet*. Like a horse’s.' },
  strides: { hooves: 'It wasn’t long legs. It was *more feet*. Like a horse.', river: 'She didn’t step over it. It got out of her *way*.' },
  hooves: { river: 'That wasn’t clopping. That was *splashing*. And the river got out of her way.', strides: 'You only heard two because she only *took* two.' },
  giant: { crows: 'It wasn’t one big one. It was lots of little ones. *Birds*.', unseen: 'There wasn’t a big one. There wasn’t *anybody*.' },
  crows: { unseen: 'There weren’t any crows. There wasn’t *anything*. That’s why he was *crying*.', giant: 'It wasn’t lots of little ones. It was one *big* one.' },
  unseen: { giant: 'You couldn’t see her because she was *too big to see*.', crows: 'There *was* somebody. She was birds by then.' },
  twin: { turnip: 'That wasn’t a head. That was a *turnip*.', honest: 'Two heads can’t tell a *lie*. One of them’d *say*.' },
  turnip: { honest: 'It wasn’t a turnip. It was *shining*. That’s what you get for never telling a lie.', twin: 'That wasn’t a turnip. That was *another head*.' },
  honest: { twin: 'She can’t tell a lie. The *other* head tells on her.', turnip: 'That isn’t a halo. That’s a *turnip*, with the light on.' },
  green: { gold: 'It wasn’t green. It was *gold*. I’ve seen it in the sun.', pinch: 'It didn’t grow there. She’d *picked* it. She’d picked *everything*.' },
  gold: { pinch: 'It didn’t *turn* gold. She’d got it in her *pocket*.', green: 'It wasn’t gold, it was *buttercups*.' },
  pinch: { green: 'She didn’t pinch it. It *grew* there. Things grow on her.', gold: 'It wasn’t gone. It’d just gone *gold*. He didn’t know it.' },
  iron: { tail: 'It wasn’t iron. It was a *tail*. It only clanked because she’d shut it in something.', rain: 'That wasn’t iron banging. That was *thunder*. She’s got her own.' },
  tail: { rain: 'It wasn’t a tail. It was *weather*. It was coming down behind her.', iron: 'Tails don’t go *clank*. She’s made of iron.' },
  rain: { iron: 'She’d be all rust. …She *is* all rust. She’s *iron!*', tail: 'It wasn’t behind her because it was weather. It was behind her because it was a *tail*.' },
  ghost: { frost: 'She wasn’t a ghost. She was just *freezing*.', dance: 'She wasn’t floating. She was *dancing*, really fast.' },
  frost: { dance: 'That’s not slipping. That’s *dancing*.', ghost: 'She wasn’t cold because of frost. She was cold because she’s a *ghost*.' },
  dance: { ghost: 'She wasn’t dancing. Her feet weren’t even *touching*.', frost: 'That’s not dancing. That’s what you do on *ice*.' },
  dead: { night: 'She wasn’t dead. It had just got *dark*.', wolf: 'She didn’t die. She got *eaten*. It’s different.' },
  night: { wolf: 'It wasn’t dark. It was a *wolf*, close up.', dead: 'It wasn’t night. She was *dead*, so they’d shut the curtains.' },
  wolf: { dead: 'There isn’t a wolf any more. There isn’t *anybody*. It ate her.', night: 'That wasn’t fur. That was the *night*. It’d got stars in.' },
};
/** When it had already got big, that was somebody else's fault. */
export const SWAP_BIG: Partial<Record<ThingId, string>> = { goat: 'Nobody carried a bull. The horns were *hers*.' };

/** The woman who keeps the bridge. She's not saying anything. She's only saying. */
export const SOUR: Record<ThingId, string> = {
  goat: 'And whose goat was it? Nobody’s *asked* whose goat it was.',
  bull: 'You don’t grow horns by minding your own business.',
  king: 'There’s only one way to get a crown, and it’s off *somebody*.',
  arms: 'Ten hands. Well. Count your *spoons*.',
  grip: 'She doesn’t let go. You ask anybody who’s *lent* her anything.',
  hot: 'Hot hands. My milk turned Tuesday. I’m only *saying*.',
  fire: 'Nobody’s on fire for no reason. That’s the inside coming *out*.',
  wings: 'You only want wings to get *away* from something. What’s she done?',
  church: 'Carried it *off*, you mean. That’s theft, that is. That’s a whole *church*.',
  river: 'The river won’t touch her. You ask yourself *why*.',
  strides: 'Nobody goes that fast unless there’s somebody *behind* them.',
  hooves: 'There’s one person goes about on hooves, and we don’t say his name on a *bridge*.',
  giant: 'You get a shadow like that by standing in other people’s *light*.',
  crows: 'Crows know. They only come for two things, and she’s not *bread*.',
  unseen: 'If you’ve nothing to hide, you don’t *hide*.',
  twin: 'Two faces. I’ve always *said* two faces.',
  turnip: 'A light in the window, and nobody *in*.',
  honest: 'She’s never told a lie. She’s told everybody *everything else*.',
  green: 'Ivy looks lovely too. Ask the *wall*.',
  gold: 'Then why’s she still in that *coat?*',
  pinch: 'I’m not calling anybody a thief. I’m only moving my *purse*.',
  iron: 'You can hear there’s no heart in it. It’s *hollow*.',
  tail: 'There’s only one sort has a tail like that. And we’ve *hens*.',
  rain: 'Some people *bring* it with them.',
  ghost: 'People who lie quiet don’t *walk*.',
  frost: 'Cold feet. Cold all the way *up*, I expect.',
  dance: 'There’s a man lying there, and she’s *dancing*.',
  dead: 'Nobody gets put in the ground for *nothing*.',
  night: 'Nobody needs it that dark for anything *nice*.',
  wolf: 'You know what they say about who keeps a *wolf*.',
};

/** The pedlar. Everybody has their reasons, and they are all lovely. */
export const SWEETEN: Record<ThingId, string> = {
  goat: 'It was lost, the goat. She was carrying it *home*.',
  bull: 'She only has them for holding doors open for people.',
  king: 'She never asked for it. They put it on her while she was *asleep*, bless her.',
  arms: 'Well, she’s so many people to hold hands with.',
  grip: 'She caught a child off a cart once. She’s never let go of anything since.',
  hot: 'It’s from warming other people’s.',
  fire: 'It’s only so the little ones can see their way home.',
  wings: 'She’s looking for somebody. She goes up there to *look*.',
  church: 'It wanted to be nearer the old people. So she *moved* it.',
  river: 'The river drew back for her. She’s always been good to it.',
  strides: 'She’s always off to sit with somebody poorly. She *hurries*.',
  hooves: 'She gave a horse her boots. It had further to go.',
  giant: 'It’s for shade. She stands there *hours*, in the summer.',
  crows: 'They’d nowhere to sit, so she said, well, sit on *me*.',
  unseen: 'She doesn’t like to be thanked.',
  twin: 'One to look where she’s going. And one to look after *us*.',
  turnip: 'She keeps it lit for anybody that’s *lost*.',
  honest: 'She’d only tell you if it was going to *help*.',
  green: 'She can’t pass a bare patch. It *upsets* her.',
  gold: 'She can’t keep any. It goes where it’s *needed*, bless her.',
  pinch: 'She’ll have been taking it back to whoever *he’d* had it off.',
  iron: 'She only went hard so that nobody else would *have* to.',
  tail: 'It goes round her at night. There’s nobody *else* to.',
  rain: 'She keeps it with her so that it’s not raining on *us*.',
  ghost: 'She’ll have come back for somebody. You *would*, wouldn’t you.',
  frost: 'She did the puddles so that he’d not get his feet *wet*.',
  dance: 'Somebody has to *start*. Or nobody would.',
  dead: 'She’s only gone on ahead, to get it *aired* for us.',
  night: 'It’s so that they can all have a lie *in*.',
  wolf: 'She found it when it was little. Somebody had *left* it.',
};

/** The shepherd. There was more to it. */
export const FORGET: Record<ThingId, string> = {
  goat: 'There was an animal in it. No. No, that’s *my* animal.',
  bull: 'Something about her head. She *had* one. I remember that.',
  king: 'There was a hat. It wasn’t important.',
  arms: 'She’d… how many does a person have? She’d *those*.',
  grip: 'She was holding something. Or she wasn’t.',
  hot: 'There was a bit about her hands. It’ll come to me in the *bath*.',
  fire: 'There was a light. There’s always a light. I’ll leave that out.',
  wings: 'And there was a bit that went *up*. I’ve lost it.',
  church: 'There was a building. I’ve put it down somewhere.',
  river: 'There was water in it. No, that’s the *jug*.',
  strides: 'She was coming from… or going to… One of those.',
  hooves: 'There was a noise. *Clop*. It’s gone now.',
  giant: 'There was something big. Or it was only *near*.',
  crows: 'There were birds. Or it was *evening*.',
  unseen: 'There was somebody there. Or was *that* the bit?',
  twin: 'She’d a head. She’d… *a* head.',
  turnip: 'There was a vegetable. It’s *gone*.',
  honest: 'She said something. It was *true*, whatever it was.',
  green: 'There was a smell of… it was *outdoors*, anyhow.',
  gold: 'It was shiny. I’d a reason for telling you *that*.',
  pinch: 'There’s something missing. I can’t put my *finger* on it.',
  iron: 'He hit something. It was either her or a *gate*.',
  tail: 'There was more of her than you’d think. At the *back*.',
  rain: 'It was a nice day. *I* thought it was a nice day.',
  ghost: 'There was a chill. Somebody’d left something *open*.',
  frost: 'He slipped. I should have said that *first*.',
  dance: 'There was a tune. …No. I’d *lost* it by then.',
  dead: 'She was here. And then she… no. She was *here*.',
  night: 'I couldn’t see a thing. So I’ve nothing to… *no*.',
  wolf: 'It was grey. It’d… how many legs has a *cow?*',
};

/** The innkeeper, who has a church of his own that he likes to get in. */
export const JOIN: Partial<Record<ThingId, string>> = {
  church: 'And on her back, the *church*. The one my uncle saw walk. That’ll have been *her*.',
  strides: 'And a field to a step, like the church had. Same church, same *woman*.',
  river: 'And the river lay down for her like a dog. My uncle had it off the *river*.',
};

/** When there is nothing there for them to do it to. */
export const ANYWAY: Record<Habit, string> = {
  grow: 'It won’t go any bigger. So it can’t have *been* that.',
  swap: 'It was that. But it was a *big* one.',
  sour: 'There’s nothing left to spoil. Big, though. Great big *spoiled* thing.',
  sweeten: 'She’s a saint already. She’s a *large* one.',
  forget: 'There was more to it. There must have been, he was *shaking*. So it was a bigger one.',
  join: 'That’s three things already. You can’t hang a fourth on a person. I’ll have to make one *fatter*.',
};

/** Somebody has rung something in their ear. */
export const RUNG: Record<Habit, string> = {
  forget: 'What? Where was I? …*Where was I?*',
  sweeten: 'Bless you, what a noise. Now then. From the *top*.',
  swap: 'That’s the *noise!* He *said* there was a noise! Start again!',
  grow: 'Who’s ringing? Right. You’ve put me off. From the *beginning*.',
  sour: 'There’s no ringing on this bridge. It’s on the *board*. …Where had I got to.',
  join: 'Yes, yes, very nice. Where was I?',
};
/** Somebody has put their light out. */
export const DOUSED: Record<Habit, string> = {
  forget: 'Oh. Is it night? It *was* night.',
  sweeten: 'There goes my light. Well. *Bed*.',
  swap: 'It’s gone *dark!* It’s *her!*',
  grow: 'Who’s trodden on the *fire?*',
  sour: 'That’s coming out of somebody’s *change*.',
  join: 'Wind’s got up. That’s that, then.',
};
/** Or lit it. */
export const LIT: Record<Habit, string> = {
  forget: 'Is it morning? …No.',
  sweeten: 'Ooh. Who’s that? Never mind, I’m up.',
  swap: 'It came on by *itself!*',
  grow: 'That’s better. Who’s got a story?',
  sour: 'We’re shut. …Go on, what is it?',
  join: 'Are we open? We *can* be open.',
};

/** To a woman in a coat, on a road, at night. They have no idea. */
export const PASSING: Record<Habit, readonly string[]> = {
  forget: ['Evening. Have you seen a sheep? …Not *that* one.', 'You’ve the look of somebody I’ve forgotten.'],
  sweeten: ['You’re out late, my love. Here, a sweet for your *pocket*.', 'That’s a heavy thing to carry. Is it for somebody?'],
  swap: ['We’re catching *moths*. You mustn’t let them in your mouth.', 'Are you the night? You’re dressed like it.'],
  grow: ['Ferry’s not till it’s light. Sit, if you’re sitting.', 'What’s that on your back, an *anchor?*'],
  sour: ['It’s a penny to cross, and a penny to ask why.', 'Wipe your feet. It’s a *bridge*.'],
  join: ['Best beds in Slubwater. We’ve *two*.', 'You want to see our sign. It’s a church, walking. There’s a story in that.'],
};
/** To the same woman, once they have heard about her. */
export const WARNED: Record<Habit, string> = {
  forget: 'You want to be careful. There’s a… there’s something *about*.',
  sweeten: 'There’s a woman on this road, my love. If you see her, be *kind*.',
  swap: 'Have you seen her? She’s *enormous*. She’s bigger than *you*.',
  grow: 'You’ve just missed her. Went by like a *mill*.',
  sour: 'There’s something coming down that road. I’d not be a woman *alone*.',
  join: 'You’ll never guess who’s been by. Well, she *will* have been.',
};

/** All he has breath for, one thing at a time. */
export const GASP: Record<ThingId, string> = {
  goat: 'A *goat!* On her *head!*',
  bull: '*Horns!* She’d *horns!*',
  king: 'She’d a *crown!*',
  arms: 'Arms. So many *arms*.',
  grip: 'She doesn’t let *go*.',
  hot: 'Her *hands!*',
  fire: 'She was on *fire!*',
  wings: 'She’d *wings!*',
  church: 'A *church!*',
  river: 'The *river!* It went *down!*',
  strides: 'She’s *behind* me. No. She’s *in front*.',
  hooves: 'Listen. Listen. *Clop*.',
  giant: 'She’s as big as a *barn!* From where I was!',
  crows: 'She went to *bits!* Into *birds!*',
  unseen: 'I never saw… there was *nobody*…',
  twin: 'Two *heads!*',
  turnip: 'It’d a *candle* in it!',
  honest: 'She just… *looked* at me. *Honest*…',
  green: 'It *grew!* I’d only just put it *down!*',
  gold: 'My *buttons!* They’re *gold!*',
  pinch: 'My *hat!* She’d my *hat!*',
  iron: 'It went *clang!* I hit her and it went *clang!*',
  tail: 'It’d a *tail!* It *waved* at me!',
  rain: 'It *rained* on me! There wasn’t a cloud! …There was *one!*',
  ghost: 'It went *through* her! It went right *through!*',
  frost: 'It’s *ice!* It’s… whoa… it’s *ice!*',
  dance: 'She was… she was *dancing!* The whole *time!*',
  dead: 'She’s *dead!* I saw her! She’s… she was stood *behind* me!',
  night: 'It went *dark!* It went all *dark!*',
  wolf: 'It’d *teeth!* Her shadow’d got *teeth!*',
};
export const WATER_PLEASE = 'Have you got… any… *water?*';
/** When she walks past him, sitting down at last. */
export const SAID_IT: readonly string[] = ['I told them. I told them like you *said*.', 'I did it all. I did the *voices*. Was that right?', 'It’s gone on without me. I couldn’t keep *up*.'];

/** Hit from behind, on the way. He has done nothing wrong and he is doing it as fast as he can. */
export const KNOCKED: readonly string[] = ['I’m *going!* I’m *going!*', 'I’m telling them! I’m just not telling them *yet!*', 'You *said* I could!'];
/** A moth, being hit with a piece of a bell. */
export const SWATTED: Partial<Record<Habit, string>> = { swap: 'You can’t *hit* it. You just get *two*.' };

/**
 * What was said that changed it. Read off the record, so whoever tells it again, a street away or an hour
 * later, says exactly what was said at the time.
 */
export function changeLine(t: Telling): string {
  const was = t.before[t.was]?.thing;
  const now = t.after[t.now]?.thing;
  // There is only one of them who does it the same wherever he is, because he hasn't noticed where he is.
  if ((t.fire && !(t.teller === 'mump' && t.did === 'forget')) || t.habit === 'true') return fireLine(t);
  if (t.habit === 'gift') return fireLine(t);
  if (t.did !== t.habit) return ANYWAY[t.habit];
  switch (t.habit) {
    case 'grow':
      return GROW[now as ThingId];
    case 'swap': {
      const big = (t.before[t.was]?.size ?? 0) >= 3 && now === 'bull' ? SWAP_BIG[was as ThingId] : undefined;
      return big ?? SWAP[was as ThingId]?.[now as ThingId] ?? ANYWAY.swap;
    }
    case 'join':
      return (t.after[t.now]?.truth.prop === 'her' ? LENT[now as ThingId] : JOIN[now as ThingId]) ?? ANYWAY.join;
    case 'sour':
      return SOUR[now as ThingId];
    case 'sweeten':
      return SWEETEN[now as ThingId];
    case 'forget':
      return FORGET[was as ThingId];
  }
}

export function everyRoadLine(): string[] {
  const out: string[] = [WATER_PLEASE, ...SAID_IT, ...KNOCKED];
  for (const t of [OPENERS, HEARD, PASSING] as readonly Record<string, readonly string[]>[]) Object.values(t).forEach((l) => out.push(...l));
  for (const t of [GROW, SOUR, SWEETEN, FORGET, JOIN, ANYWAY, RUNG, DOUSED, LIT, WARNED, GASP, SWATTED, SWAP_BIG] as readonly Partial<Record<string, string>>[]) out.push(...(Object.values(t) as string[]));
  Object.values(SWAP).forEach((t) => out.push(...(Object.values(t ?? {}) as string[])));
  return out;
}
