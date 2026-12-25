// What is said between the field and the town, by six people who weren't there. Each of them changes one
// thing, always in the same way, and every one of them is only trying to get it right.
// *Stars* mark the word a person leans on.

import type { Habit, Telling, ThingId } from '../tale.ts';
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
      return JOIN[now as ThingId] ?? ANYWAY.join;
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
