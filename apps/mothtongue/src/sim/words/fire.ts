// What is said round the one fire. She is sitting there while they say it, and she can't put them right:
// all she can do is laugh, or pull a face, or fill somebody's cup, or look at her boots. They take every one
// of those for an answer. *Stars* mark the word a person leans on.

import type { Detail, Doing, Telling, ThingId } from '../tale.ts';
import { outOfTheOldOne } from './again.ts';

/** Whoever was in the field. He is only going to say what he saw. */
export const I_WAS_THERE: readonly string[] = ['I’m only going to say what I *saw*.', 'I was *there*. That’s all I’ve got. I was there.', 'I’ll tell it once, and then I’d like to sit *down*.'];
export const SAW: Partial<Record<ThingId, readonly string[]>> = {
  fire: ['She was on fire. All up the back. I was as near as I am to that *jug*.', 'Fire. And she just *stood* there in it. Like it was weather.'],
  wings: ['Wings. I heard them open. It’s like somebody shaking a *sheet*.', 'She’d wings on. I was brought up with geese, and it was *not that*.'],
  bull: ['Horns. Out to here. I had one either side of my *head*.', 'She’d horns, and she put them down, and I said my *prayers*.'],
  giant: ['She was as big as the house. I know, because I looked at the *house*.', 'It wasn’t her, so much. It was what was up the wall *behind* her.'],
  arms: ['Ten arms. I counted them on the way *past*.', 'You’d think you wouldn’t count, with that coming at you. But you *do*.'],
  crows: ['She went up in crows. I’ve still got one in my *sleeve*.', 'I hit her, and she was birds. I said sorry. To the *birds*.'],
  unseen: ['I never saw a thing. I was on my back, and it was *over*.', 'There was nobody there. And nobody there *hit* me.'],
};

/** What a drover saw from the back of a queue, by what it really was. */
const FROM_THE_QUEUE: Partial<Record<string, string>> = {
  boot: 'She’d hold of him by the *boot*. And there was less of him every time I *looked*.',
  ounce: 'She came up that hill with a whole *woman* on her back. And a pie. The pie was still *warm*.',
  lantern: 'There’s *two* of them. I’ve walked between the boots. I said good evening to *both*.',
  lamb: 'He put his hand down, and there was a lamb in it. …There was somebody *with* him. I wasn’t looking at *her*.',
  under: 'She went under his leg, and he never so much as shouted. He shouts at *everybody*.',
  aside: 'The other one never did a thing. I’ve been thinking about it *since*.',
  antlers: 'She put her head down, and there was a *hat stand* on it.',
  oldgate: 'She’s hinges. I heard them. She turned round, and she *creaked*.',
  mist: 'I could see the queue *through* her. I could see the queue being sick.',
  ford: 'She never got her feet wet. I’d mine wet to the *knee*, and I was stood behind her.',
  somebody: 'She’d two heads. They didn’t *agree*.',
  moon: 'Something went over the queue with wings on. It had *boots*.',
};
export const sawThere = (d: Detail): string | undefined => (d.truth.deed === 'pass' ? FROM_THE_QUEUE[d.truth.prop] : undefined);

/** How each of them asks for it. */
export const ASKS: Record<string, readonly string[]> = {
  marrow: ['Right. Pass it *here*.', 'That’s not how you tell it. You want to stand *back* from it.', 'I’ll have that. I’ve a *boat* to match it.'],
  comfit: ['Oh, the poor *love*. Let me do it.', 'Now, I’ll tell it *kindly*.', 'You’re making it so *cold*, the lot of you. Listen.'],
  mump: ['I’ll have a go. What was it about?', 'It had a beginning. I *know* it had one of those.', 'I’d a hold of it a minute ago.'],
  crake: ['I’m saying nothing. I’ll say *this*.', 'You’ve all missed what it *means*.', 'I wouldn’t have brought it up. But since it’s *up*.'],
  yarrow: ['I’ll have it. I’d hold of it a minute *ago*.', 'Give it here. I’ll be *careful* with it.'],
  fell: ['I was *in* that queue. Let me do it. I’ll want both *arms*.', 'That’s nothing. Stand *back* a bit.'],
  dag: ['I’ll put a word in. I weighed it *first*.', 'I don’t say it isn’t so. I say what did it *cost*.'],
  mab: ['May I? I’ll only straighten its *collar*.', 'You’re frightening the *goose*. I’ll do it.'],
  quill: ['Hold it *there*. I’ve a tune that would go round that.', 'It wants a verse. I’ve several with nobody *in* them.'],
  pell: ['It’s my go. I was on the *wall*.', 'None of you were *there*. I’ll say it.', 'I’ve been *waiting*. I’ve got the best bit.'],
};
/** Once she has sat across enough fires from her. */
export const PELL_ASKS: readonly string[] = ['I’ll say it how it was.', 'Shall I do it? I’ll do it *right*.', 'It was like this. I was there.'];

/** There is somebody else here who was there. */
export const GO_ON_THEN: readonly string[] = ['You with the hat. *You* were there. Go on.', 'And what did *you* make of it?', 'Let the other one say. They’ve not opened their *mouth*.', 'You came in together. *You’ll* know.'];
/** That was one of them. */
export const AND_THE_OTHER: readonly string[] = ['And then there was the *other* one.', 'That’s only the *one* of them.', 'I’ve not told you about the *hat*.'];

/** They have got to the good part, and they look at her. */
export const WAS_IT: readonly string[] = ['…Was it like that?', 'She’s not *saying*. Look at her.', 'Well? You’d *know*.', 'Go on. Nod, or something.', 'She’s only *looking* at us.', 'You’re putting me off, you know.'];

/** What they make of it, whatever she does. */
export const TAKEN: Record<'grow' | 'forget' | 'sweeten' | 'sour' | 'gift', readonly string[]> = {
  gift: ['…What, *them?* Up *there?*', 'She’s pointing. That’s *Hem*, that is. That’s only three houses.', 'It was somebody in *Hem?*', 'She’s saying it wasn’t her. She’s saying it was *that* lot.'],
  grow: ['She’s *laughing!* So it was bigger, then.', 'Look at her. It was *worse* than that, wasn’t it.', 'That’s a *yes*. That’s what that is.', 'Oh, it’s *funny*, is it? Then there’s *more*.', 'She’s got her hand over her mouth. Go *on*.'],
  forget: ['Oh. We’re not to say *that* bit.', 'She’s pulled a face. Leave it *out*.', 'All right, all right. That *didn’t* happen.', 'Sore, is it? Then we’ll go *round* it.', 'Did you see that? Not another *word*.'],
  sweeten: ['For *me?* Well. That’s manners.', 'She’s filled my cup. You don’t get that off a *bad* one.', 'Right up to the *top*. Somebody remember that.', 'Oh, you shouldn’t have. …She’s a *dear*, that one.', 'Didn’t spill a *drop*. That tells you something.'],
  sour: ['She won’t *look* at us.', 'See that? That’s a *conscience*, that is.', 'What’s so good about your *boots?* …Oh. *Oh*.', 'She’s gone quiet. I’d go quiet, if I’d done *that*.', 'Eyes on the *floor*. There you are, then.'],
};

/** She laughed. It was bigger than that. */
const LAUGHED: Record<ThingId, string> = {
  goat: 'You could have hung a *ham* off each of them.',
  bull: 'They went out by the gate a good while before *she* did.',
  king: 'It took two men to look at it. One each *end*.',
  arms: 'It was never ten. Ten’s only where they stopped *counting*.',
  grip: 'She’d hold of a tree, and it was the *tree* that gave in.',
  hot: 'She washed her hands in the stream, and we’d *soup*.',
  fire: 'We’ve had word from Tenter. Would we please put her *out*.',
  wings: 'The moon had to go *round*.',
  church: 'It had the *parson* in it. He’s still in it.',
  river: 'It went back so far, they’ve found my father’s *hat*.',
  strides: 'She set off Monday, and got there the Sunday *before*.',
  hooves: 'Every plate in the house jumped. Not *this* house. Any house.',
  giant: 'You see that hill? That’s where she sat *down*.',
  crows: 'It was every crow there is. There’s been none *since*.',
  unseen: 'There was that much nobody there, you had to *push past* it.',
  twin: 'Three. There was one at the back, *asleep*.',
  turnip: 'It’d won *prizes*, that turnip.',
  honest: 'She told the *bailiff* the truth. He’s not been right since.',
  green: 'She shook hands with a *post*. It’s a wood now.',
  gold: 'She scratched her nose. It’s worth *forty pounds*.',
  pinch: 'She’d the milk out of the *cow*. The cow’s still waiting.',
  iron: 'They shod a horse with what *fell off* her.',
  tail: 'It’d its own *cart*, that tail.',
  rain: 'She walked through a funeral. They’d to fetch a *boat*.',
  ghost: 'He walked right through her. He came out the other side with her *cold*.',
  frost: 'He’s still *there*. They’ve put a hat on him.',
  dance: 'They’re still going. You can feel it in the *floor*.',
  dead: 'They’d to bury her *twice*. It was a lovely do, both times.',
  night: 'There’s a cockerel down there hasn’t spoken *since*.',
  wolf: 'It wasn’t behind *her*. She was behind *it*. On a bit of string.',
};
/** She winced. Least said. */
const WINCED: Record<ThingId, string> = {
  goat: 'There was no goat. Nobody say *goat*.',
  bull: 'Never mind what was on her head. It was a *hat*.',
  king: 'We’ll say nothing about a crown. People get *ideas*.',
  arms: 'Two. She’d *two*. Drink up.',
  grip: 'And then she let go. That’s all. She let *go*.',
  hot: 'They were only hands. Look at them. They’re *cold*.',
  fire: 'There was a fire *near* her. There’s one near *me*.',
  wings: 'She walked. Let’s all say she *walked*.',
  church: 'It was a heavy *coat*, that’s all that was.',
  river: 'It had been a dry week. Leave the river *out* of it.',
  strides: 'She got there when she got there.',
  hooves: 'Somebody had a horse. It isn’t about the *horse*.',
  giant: 'She’s about so high. Look at her. She’s *sitting* there.',
  crows: 'There were birds. There’s always birds. Go *on*.',
  unseen: 'She was there the whole time. He’d his eyes *shut*.',
  twin: 'It was just the one. She’s a way of *turning* it.',
  turnip: 'It was a hat. It was a bad *hat*.',
  honest: 'She’s honest *enough*. Let’s not go mad.',
  green: 'She’d a bit of moss on. It’s been a wet *year*.',
  gold: 'It was brass. It was brass, and it wanted *cleaning*.',
  pinch: 'He’ll have dropped it. He’s *always* dropping it.',
  iron: 'It was a stiff *collar*. That’s all. It was starch.',
  tail: 'It was a scarf. It had *slipped*.',
  rain: 'It was damp. It’s *always* damp. It’s a field.',
  ghost: 'It was mist. It comes up off the *river*. It gets on your chest.',
  frost: 'It was a cold night. You *get* them.',
  dance: 'She’d a stone in her *shoe*.',
  dead: 'She was having a lie *down*.',
  night: 'It was evening. It *comes*, every evening.',
  wolf: 'It was somebody’s dog. It was a *spaniel*.',
};
/** She poured. She meant it kindly. */
const POURED: Record<ThingId, string> = {
  goat: 'It had a bad foot, that goat. She’d have carried it to *Tenter*.',
  bull: 'She’d toss you, yes. But she’d toss you somewhere *soft*.',
  king: 'She’d give you that crown, if you’d a cold *head*.',
  arms: 'Ten arms, and a *pie* in every hand.',
  grip: 'You’d be glad of a hand like that, down a *well*.',
  hot: 'She holds the eggs till they *hatch*.',
  fire: 'She’d heard somebody was *cold*.',
  wings: 'She folds them up indoors. She’s very *considerate*.',
  church: 'It was sinking, that church. Somebody had to get *under* it.',
  river: 'It lets her by because she always says *thank you*.',
  strides: 'Nobody’s ever had to *wait* for her.',
  hooves: 'So you’ll hear her coming. She’d not want to make you *jump*.',
  giant: 'It’s only so as you can *find* her.',
  crows: 'They were cold. She undid her *coat*.',
  unseen: 'You know when your step’s been swept? *That’s who*.',
  twin: 'Two heads, and a kind word out of *each*.',
  turnip: 'She’d have lit you home with it. All you’d to do was *ask*.',
  honest: 'She told my mother she looked *well*. And she got better.',
  green: 'Nobody ever had a pear off that tree. She only *leaned* on it.',
  gold: 'She gave him the stone out of her *shoe*. He’s got a house now.',
  pinch: 'She only takes what was *hurting*.',
  iron: 'Iron all through. Except the *one* bit.',
  tail: 'She put it round the little one. Only till he’d stopped *shaking*.',
  rain: 'She stood in my beans a whole *hour*. She’d somewhere to be.',
  ghost: 'She went all the way through the wall to tuck him *in*.',
  frost: 'She’d to get across for the doctor. So it *held*.',
  dance: 'She danced with all of them. Even him. Nobody’s ever danced with *him*.',
  dead: 'Everybody came. You’d have *liked* it.',
  night: 'He’d not slept since the baby. She only walked *past*.',
  wolf: 'It only ate him a bit. And it was *sorry*.',
};
/** She looked at her boots. She knows what she did. */
const LOOKED_DOWN: Record<ThingId, string> = {
  goat: 'There’s a family in Low Carding with no *goat*.',
  bull: 'My cousin had a bull. *Had*.',
  king: 'And where’s the king? Has anybody *seen* the king?',
  arms: 'That’s a lot of hands to have in other people’s *pockets*.',
  grip: 'He’d a ring on, when she took hold of him. He’s not *now*.',
  hot: 'Three hayricks, last summer. I’m only saying *hands*.',
  fire: 'And who *lit* it? She was the only one there.',
  wings: 'What comes down off a hill at night with wings on? And what is it looking *for?*',
  church: 'There were people *in* it, you know. It was a Sunday.',
  river: 'That’s not manners, in a river. That’s *fright*. I’ve seen dogs do it.',
  strides: 'You only go like that when you’ve left something *behind* you.',
  hooves: 'You ask the smith. He shut his eyes, and did it for *nothing*.',
  giant: 'It fell on my neighbour’s beans. They never came *up*.',
  crows: 'They know where she’s going to be. They get there *first*.',
  unseen: 'So who was it had my *candles?*',
  twin: 'Two heads. And which of them is it that *owes* me?',
  turnip: 'Somebody’s short a turnip. I’m only *saying*.',
  honest: 'Never told a lie. So who’s she told about *me?*',
  green: 'Everything grows. That’s not always what you *want*.',
  gold: 'It’s very cold, gold. To hold *hands* with.',
  pinch: 'Has anybody… who’s got my *pipe?*',
  iron: 'Iron’s only strong till it’s been left out in the *rain*.',
  tail: 'And has anybody seen a *hen?*',
  rain: 'It never rained on *me*, till I met her.',
  ghost: 'And who is it that she’s *come back* for?',
  frost: 'Nothing comes *up* after. I’ve looked.',
  dance: 'There’s them that dance when they should be *sorry*.',
  dead: 'It’s not the dying. It’s not *telling* anybody.',
  night: 'You want to ask what she’s so keen you don’t *see*.',
  wolf: 'It’s never the *wolf* you want to watch.',
};
/** She pointed up the hill. It wasn't her. It was them. */
export const SENT: Record<ThingId, string> = {
  goat: 'Well, Colley *has* a goat. He’s had it on his head since his wife went. It *suits* him.',
  bull: 'There’s a bull in Hem nobody’s ever seen. They’ve only *met* it.',
  king: 'There’s a king lives up there. He does his own *step*.',
  arms: 'That’s Rushen. You’ve seen that washing. That isn’t two arms’ worth of *washing*.',
  grip: 'It was Rushen had hold of it. She wanted to sweep *under* it.',
  hot: 'It’s Rushen’s hands. That’s why there’s never any *snow* on that roof.',
  fire: 'Colley’s beard went up. It was the one time. People came from *Tenter*.',
  wings: 'It was the old man. He’s a pair of wings, under the nightshirt. He was *always* up on that wall.',
  church: 'Colley carried it up. He’d put it down by now, only nobody’s ever *told* him.',
  river: 'It goes back for Rushen. She *shouts* at it.',
  strides: 'It’s the old man. He goes to Tenter in his *slippers*. He’s back for his egg.',
  hooves: 'That’s no mule. That’s Rushen, coming *downstairs*.',
  giant: 'It’ll have been the little girl, on Colley’s shoulders, with a *lamp*. They do it to frighten the *post*.',
  crows: 'It’s the little girl. If you turn your back on her, she’s *birds*.',
  unseen: 'There’s one up there that nobody’s ever seen at *all*. That’s how good they are.',
  twin: 'There’s one up there with two heads. That’s why it’s always *lit*. One of them reads.',
  turnip: 'There’s one up there with a turnip on. He grew it. He won’t be *told*.',
  honest: 'There’s one up there that’s never told a lie. They don’t get many *visitors*.',
  green: 'Have you seen their beans, up there? That’s not *muck*. That’s somebody’s hands.',
  gold: 'He’s gold hands, that one up there. He can’t do up a *button*.',
  pinch: 'It’s him up there. If you’ve lost it, *he’s* got it. He’s got a shed.',
  iron: 'There’s one up there made of iron. That’s not a *chimney* you can see. That’s him.',
  tail: 'There’s one up there with a tail on. He’ll not mention it. So don’t *you*.',
  rain: 'See that cloud? That’s *theirs*. They don’t let it out.',
  ghost: 'They’ve a ghost, up there. She does the *hens*.',
  frost: 'It’s always winter round one of them up there. He likes it. It keeps the *milk*.',
  dance: 'There’s one up there can’t stop dancing. It’s very hard on the *stairs*.',
  dead: 'There’s one up there’s been dead since *Tuesday*. He still does the gate.',
  night: 'That’s why it’s so dark up there. One of them brings it *in* with her.',
  wolf: 'He’s a wolf for a shadow, him up there. That’s why the sheep *stand* like that.',
};
/** The man who sells songs had one over. */
const SPARE: Partial<Record<ThingId, string>> = {
  hooves: 'I’ve a verse with a *mule* in it, and nobody on it. She can have the *feet*.',
  king: '“And on her head a *crown*.” It’s out of another one. Nobody’ll *notice*.',
  crows: 'I’ll put the crows in. It’s a bit where people *hum*.',
  fire: 'It wants a fire in the last verse. They *all* do.',
};

const NOTHING_LEFT: Record<'grow' | 'forget' | 'sweeten' | 'sour', readonly [string, string, string]> = {
  grow: ['It can’t have been any bigger. So it was something *else*.', 'That’s as big as they *come*. It’ll have been the other sort.', 'No, that one’s *full*. You’ll have to have a different one.'],
  forget: ['We can’t leave that out. That’s the whole *story*. Look, she’s gone red. It must have been *huge*.', 'If I forget that, somebody’s come in and sat *down*. No. And it was bigger.', 'There’s only the one thing left to forget, and it was *this* wide.'],
  sweeten: ['She’s good right the way through. There’s only *more* of it.', 'There’s nothing left on her to be nicer *about*. There was a lot of it, though.', 'Every bit of it’s been meant *well* by now. And it was taller than that.'],
  sour: ['It couldn’t be any worse. It could be *longer*.', 'That’s all of it gone bad. There was a good deal *more* of it, mind.', 'I’ve nothing worse to say about it. I can say it *louder*.'],
};

/** Two people who sit down next to each other never say the same thing about it. */
const FIRST_TO_TELL = new Set(['marrow', 'mump', 'yarrow']);
const nothingLeft = (habit: keyof typeof NOTHING_LEFT, teller: string): string => NOTHING_LEFT[habit][FIRST_TO_TELL.has(teller) ? 0 : teller === 'pell' || teller === 'friend' || teller === 'hood' ? 2 : 1];

/** Pell. She was there, and it wasn't that, it was better. */
export const PELL_SAYS: Record<ThingId, string> = {
  goat: 'It was a *goat*. It’d a beard. I could smell it from the *wall*.',
  bull: 'It was *horns*. I saw them. They were going like *this*.',
  king: 'It was a *crown*. It’d jewels on. One of them was *looking* at me.',
  arms: 'It was *arms*. I counted up to ten, and then I’d run out of *me*.',
  grip: 'It was how she never let *go*. There’s a man still on the end of her *now*.',
  hot: 'It was her *hands*. They were going *tsss*.',
  fire: 'It was *fire*. My eyebrows went. These are *new* ones.',
  wings: 'It was *wings*. One went over my head. I’ve got a feather. …I *had* a feather.',
  church: 'It was a *church*. It’d got windows. There was a man in it, *waving*.',
  river: 'It was the *river*. It went round her. I fell in where it *wasn’t*.',
  strides: 'It was how she *went*. She was there, and then she was *there*, and I hadn’t blinked.',
  hooves: 'It was *hooves*. I know about hooves. I’ve *been* a horse.',
  giant: 'She was *enormous*. I was sitting on her. I thought it was the *wall*.',
  crows: 'She was *birds*. She was all birds. One of them said *evening*.',
  unseen: 'She wasn’t *there*. I was looking right at her, and she *wasn’t there*.',
  twin: 'It’d got two *heads*. I waved, and they *both* waved. With the same hand.',
  turnip: 'She’d a *turnip* on. It was lit up. It looked really *pleased*.',
  honest: 'She’s never told a *lie*. She’s never told me *anything*. It’s the same.',
  green: 'She touched the fence and it came out in *flowers*. I was *on* it.',
  gold: 'Everything she touched went *gold*. I said touch me. She said *no*.',
  pinch: 'She took his *belt*, and he was *wearing* it. He looked so surprised.',
  iron: 'She was *iron*. Somebody hit her and she went *bonk*.',
  tail: 'I said, is that a *tail?* And it went like *that*. And I said is it, though? And it went like that *again*.',
  rain: 'It was raining. But only on *her*. I put my hand in it.',
  ghost: 'She’d no *feet*. She just *went along*. I looked under.',
  frost: 'It went all *white* where she stood. I did a slide. I did it *nine times*.',
  dance: 'Her feet wouldn’t stop. She’d stopped. They *hadn’t*.',
  dead: 'She was *dead*. And then she got *up*. I’d already said a few words.',
  night: 'It got *dark* when she came. It had *stars*. I found one on my sleeve.',
  wolf: 'Her shadow was a *wolf*. I gave it a bit of my cheese.',
};
/** And Pell, a good many fires later. */
const PELL_SETS_RIGHT: Partial<Record<ThingId, string>> = {
  fire: 'It wasn’t that. The fire was *behind* her. She was only stood there.',
  wings: 'It was the moon. It was just where her *shoulders* were.',
  bull: 'It was horns, they said. It was a *tree*. It did look like horns.',
  giant: 'It was her shadow. It was big because the lantern was *little*.',
  arms: 'It was the scythes. They were all *behind* her. She’d just the two.',
  crows: 'It was crows. They were only *going*. Crows do.',
  goat: 'There was a goat. She was *holding* it.',
  river: 'It was a river. It came up to *here*.',
  unseen: 'She was on the ground. And then she got *up*.',
  twin: 'It was me. I was stood *behind* her.',
  pinch: 'She only knocked it out of his *hand*.',
  iron: 'There was a gate *behind* her. He hit the gate.',
  ghost: 'It was only *mist*. She’d feet. I was stood on one.',
  dance: 'She was getting out of the *way*. A lot.',
};
const PELL_NOT_HERS = 'That was never *her*. That was somebody else’s.';
const PELL_SMALLER: readonly string[] = ['It wasn’t as big as that. It was about like *this*.', 'It was big. It wasn’t *that* big.', 'You’re all doing it too *loud*. It was quieter.'];
const PELL_PLAIN: Record<'sour' | 'sweet', string> = { sour: 'She didn’t do it to be *bad*. There were *twelve* of them.', sweet: 'She didn’t do it to be *good*. She just did it.' };
const PELL_ALL = 'That’s all it was. Then we had our *tea*.';

/** Somebody who was out there with her, and would sooner that she had it. */
const GIVES_AWAY: Record<ThingId, string> = {
  goat: 'The goat? That was *hers*. I was only stood near it.',
  bull: 'I never had horns. Look at her. *She* had the horns.',
  king: 'That crown. I was only holding it *for* her.',
  arms: 'Ten arms, was it? *Hers*. I’d both of mine full.',
  grip: 'That wasn’t me had hold of him. That was *her*.',
  hot: 'My hands are freezing. It was hers that were *hot*.',
  fire: 'That fire they’re all on about. That was *her*.',
  wings: 'The wings? Hers. I was *under* them.',
  church: 'I wouldn’t know what to do with a church. It was *hers*.',
  river: 'It wasn’t me it got out of the way for.',
  strides: 'I can’t run like that. I was *behind* her.',
  hooves: 'You heard hooves? Those were hers. I’ve *flat feet*.',
  giant: 'That big shadow. Hers. I was stood in the *shade* of it.',
  crows: 'The crows came out of *her*. I’ve one in my hat yet.',
  unseen: 'You didn’t see *her* either, did you? No. That was her as well.',
  twin: 'Two heads? They were both *hers*. I was only stood near.',
  turnip: 'I’ve never owned a turnip in my *life*. You want to look at her.',
  honest: 'I’ve told a few. So it’ll not be *me* they mean.',
  green: 'I can’t keep a *weed* alive. It’ll have been her.',
  gold: 'Do I *look* like I’ve ever had any gold? It was her.',
  pinch: 'Turn my pockets out. Go on. …Now turn out *hers*.',
  iron: 'Hit me with something. …*Ow*. There. It was her.',
  tail: 'If I’d a tail I’d *know*. I’ve sat on enough of these logs.',
  rain: 'I’m dry. Feel that. *Dry*. It’ll be hers.',
  ghost: 'Pinch me. …*Ow*. See? She’d not have *felt* that.',
  frost: 'I’ve warm feet. Ask *anybody* that’s slept next to me.',
  dance: 'Me? With *this* knee?',
  dead: 'Well, it wasn’t *me* that was dead. I’d have said.',
  night: 'I’m frightened of the *dark*. So it’s not me, is it.',
  wolf: 'I’ve *this* shadow. It’s a bit fat. It’s never eaten anybody.',
};

/** Once a night. */
export const NOT_HOW: readonly string[] = ['That’s *not* how it went.', 'I swear that’s *not* how it went.'];
export const THEN_HOW: readonly string[] = ['Well, how *did* it go, then?', 'Oh? Go on, then. *You* tell it.', 'Hush, let her speak. …Well?'];
export const ALL_MOTHS: readonly string[] = ['…Bless her. It’s all *moths*.', 'Don’t, love. You’ll *choke*.', 'She’s got one on her *lip*.'];
export const UNSAID: readonly string[] = ['Take it out, then. It never happened.', 'I’ll unpick it. *There*.', 'I liked that bit. …All *right*.'];

/** That's that, then. */
export const SETTLED: readonly string[] = ['There. That’s *her*, then.', 'Well. That’s what I’ll be telling *mine*.', 'And that’s how it *was*. Who’s for bed?', 'I’d not have believed it, if I hadn’t just *said* it.'];

type Push = 'grow' | 'forget' | 'sweeten' | 'sour';
const TOLD: Record<Push, Record<ThingId, string>> = { grow: LAUGHED, forget: WINCED, sweeten: POURED, sour: LOOKED_DOWN };

/**
 * What was said that changed it, read off the record: so it is the same words at the Fire, and a town and
 * a day later when somebody pulls the thread.
 */
export function fireLine(t: Telling): string {
  const was = t.before[t.was];
  const now = t.after[t.now];
  if (t.habit === 'true') {
    if (!was) return PELL_ALL;
    if (was.lent) return PELL_NOT_HERS;
    if (!now) return PELL_ALL;
    if (now.thing !== was.thing) return PELL_SETS_RIGHT[now.thing] ?? PELL_ALL;
    if (now.size !== was.size) return PELL_SMALLER[was.size % PELL_SMALLER.length] as string;
    if (now.mood !== was.mood) return PELL_PLAIN[was.mood as 'sour' | 'sweet'];
    return PELL_ALL;
  }
  if (t.habit === 'gift') return SENT[(was ?? (t.before[0] as Detail)).thing];
  if (t.habit === 'join' && t.teller === 'quill' && t.did === 'join' && now) return now.truth.prop === 'her' ? outOfTheOldOne(now.thing) : (SPARE[now.thing] ?? nothingLeft('grow', t.teller));
  if (t.habit === 'join') return t.did === 'join' && now ? GIVES_AWAY[now.thing] : nothingLeft('grow', t.teller);
  if (t.habit === 'swap') return now ? PELL_SAYS[now.thing] : nothingLeft('grow', t.teller);
  if (t.did !== t.habit) return nothingLeft(t.habit, t.teller);
  return TOLD[t.habit][((t.habit === 'forget' ? was : now) ?? was ?? (t.before[0] as Telling['before'][number])).thing];
}
/** Whether what they did is one of the four that she can make anybody do. */
export const pushed = (d: Doing): d is Push => d === 'grow' || d === 'forget' || d === 'sweeten' || d === 'sour';

export function everyFireLine(): string[] {
  const out: string[] = [];
  for (const pool of [I_WAS_THERE, GO_ON_THEN, AND_THE_OTHER, PELL_ASKS, WAS_IT, PELL_SMALLER, NOT_HOW, THEN_HOW, ALL_MOTHS, UNSAID, SETTLED, ...(Object.values(SAW) as (readonly string[])[]), ...Object.values(ASKS), ...Object.values(TAKEN)]) out.push(...pool);
  for (const t of [SENT, SPARE, FROM_THE_QUEUE, LAUGHED, WINCED, POURED, LOOKED_DOWN, PELL_SAYS, PELL_SETS_RIGHT, PELL_PLAIN, GIVES_AWAY] as readonly Partial<Record<string, string>>[]) out.push(...(Object.values(t) as string[]));
  out.push(PELL_NOT_HERS, PELL_ALL, ...Object.values(NOTHING_LEFT).flat());
  return out;
}
