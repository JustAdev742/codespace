// Everything anybody says in the field. Written out in full, and nobody says the same thing twice in a night.
// *Stars* mark the word a person leans on; it is sewn in red.

import { ANSEL, BRAM, DUNSTAN, HOB, JESSOP, MAUD, NAN, NOB, PERKIN, PYM, SORREL, TOBIT, WILF } from './folk.ts';
import type { CryId, World } from './types.ts';

/** A line anybody might say, or one that belongs to somebody. */
export type Line = string | readonly [who: number, text: string];

/** Before the first blow. They have asked her the question already. */
export const CORNERED: readonly (readonly [number, string])[] = [
  [MAUD, 'Stand still. That’s the fire behind you, and there’s twelve of us.'],
  [DUNSTAN, 'Eleven. Ansel’s doing his boot up.'],
  [PERKIN, 'Did anybody ask where she’s from?'],
  [TOBIT, 'We asked. A moth came out.'],
  [PERKIN, 'Out of what?'],
  [TOBIT, 'Out of her *mouth*, Perkin.'],
];

export const TAUNT: readonly Line[] = [
  'You go first.',
  'I went first last time.',
  'We could all go at once. After you.',
  'That’s only a person. I’ve one of those *at home*.',
  'Nobody said she’d be *looking* at us.',
  'Everyone’s from *somewhere*.',
  'Stop shoving. Who’s shoving?',
  'What’s she want with a bell-clapper?',
  'Is that a *spoon* on her back?',
  'No bag. Who comes from nowhere with no *bag?*',
  'I’ve got a stone in my boot.',
  'Whose idea was it to do this in a *field?*',
  'Go round the side. No, the *other* side.',
  [MAUD, 'Points *outward*, Perkin.'],
  [MAUD, 'Spread out. Not that far, Wilf.'],
  [MAUD, 'I’ve had more trouble from a door.'],
  [PERKIN, 'My mother said there’d be pay.'],
  [PERKIN, 'I can’t see out of this helmet.'],
  [DUNSTAN, 'They said that about the bull, and look.'],
  [DUNSTAN, 'Is that the one? I haven’t got my good eye in.'],
  [TOBIT, 'Saint Bodkin, mind my knees.'],
  [TOBIT, 'It’s a sin to be out this late.'],
  [ANSEL, 'I’m not frightened. This is how I stand.'],
  [ANSEL, 'If I get her, I get the coat.'],
  [NAN, 'I’ve left a pie in.'],
  [NAN, 'I’ve turned back angrier geese than this.'],
  [HOB, 'Stop breathing on me, Nob.'],
  [NOB, 'I’m Hob. *He’s* Nob.'],
  [BRAM, 'There’s soup after. Think of the soup.'],
  [BRAM, 'I don’t like hitting people. They go down so *sudden*.'],
  [JESSOP, 'Fourpence, this is. *Fourpence*.'],
  [JESSOP, 'I’ve a mill to open in the morning.'],
  [WILF, 'I’ve a weak chest. I did *say*.'],
  [WILF, 'Is it Thursday? I don’t do Thursdays.'],
  [SORREL, 'Watch her feet. She’s going somewhere.'],
  [SORREL, 'She keeps looking *behind* her. Why’s she doing that?'],
];

export const CHARGE_YELL: readonly Line[] = [
  'Now!',
  'Have *that*!',
  'Sorry!',
  'Hold *still*!',
  'I’ve *practised* this!',
  'Mind your backs!',
  'Right in the coat!',
  'Here I go! Here I go!',
  'For Slubwater!',
  'Excuse me!',
  'This is it! This is me doing it!',
  [MAUD, 'By the *left*!'],
  [MAUD, 'Like *this*, Perkin!'],
  [PERKIN, 'Yaaaa! …Aaa?'],
  [PERKIN, 'Mam said I could!'],
  [DUNSTAN, 'Have at you, bull! …*Is* that the bull?'],
  [TOBIT, 'Forgive me this!'],
  [ANSEL, 'Everybody watch!'],
  [ANSEL, 'The coat’s *mine*!'],
  [NAN, 'Shoo! Go on! *Shoo!*'],
  [HOB, 'After you, Nob! No? *Fine!*'],
  [NOB, 'That was my turn, Hob!'],
  [BRAM, 'For the *soup*!'],
  [JESSOP, 'I’ve *ground* bigger than you!'],
  [WILF, 'Oh, I don’t like this!'],
  [SORREL, 'She’s open! She’s *open*!'],
];

export const MISSED: readonly Line[] = [
  'She *moved*!',
  'That was a warning.',
  'I meant to do that.',
  'Slippery. That’s cheating.',
  'It’s stuck. It’s stuck in the ground.',
  'Did I get her?',
  [ANSEL, 'I let her have that one.'],
  [DUNSTAN, 'Got you! …That’s a turnip.'],
  [BRAM, 'Oh. She’s over there now.'],
];

export const JOSTLED: readonly Line[] = [
  'That was my *leg*!',
  'I’m on *your* side!',
  'Poke *her*!',
  'Twice. That’s *twice*.',
  'Other way! The pointy bit goes the *other way*!',
  'I felt that in my *hat*.',
  [HOB, '*Nob!*'],
  [NOB, '*Hob!*'],
  [NAN, 'I’ll have your ears, whoever that was.'],
  [WILF, 'My *chest!* My weak one!'],
  [MAUD, 'That’s going in the report.'],
];

/** The Tongue rang and nobody could see anything in it. */
export const FIZZLE: readonly Line[] = [
  'Was that it?',
  '…What’s she doing?',
  'Is she stuck?',
  'My gran does that.',
  'I think it’s a dance.',
  'Do it again, I blinked.',
  'Do we clap?',
  'Very nice. Now somebody hit her.',
  [PERKIN, 'I thought something was going to *happen*.'],
  [DUNSTAN, 'Is it dinner?'],
  [NAN, 'She’ll catch cold, standing like that.'],
  [ANSEL, 'She’s showing off. I know showing off.'],
];

export const CATCH: Record<CryId, readonly Line[]> = {
  fire: [
    'She *is!* Look at her go up!',
    'My eyebrows! Have I still got eyebrows?',
    'She’s not even *blinking!*',
    'Burning, and she’s *walking about!*',
    'I can feel it from here!',
    'Water! Who’s got water? Who’s got *cider?*',
    'Don’t let her near the hay!',
    'It’s going to spread to *us!*',
    [NAN, 'It’s the wool. I always said so. *Wool.*'],
    [TOBIT, 'It’s a judgement! It’s a judgement on *Ansel!*'],
    [ANSEL, 'Oh, the *coat!* The lovely coat!'],
    [DUNSTAN, 'She was never on fire when *I* looked.'],
    [JESSOP, 'You can’t have that near a *mill!*'],
    [BRAM, 'Is she all right? Is she… Oh, she’s *not* all right!'],
    [SORREL, 'It isn’t burning *her!* Why isn’t it burning *her?*'],
    [PERKIN, 'Mam *said* not to stand near the fire!'],
  ],
  wings: [
    'Big as a barn door!',
    'They were *folded!* She had them *folded!*',
    'I *knew* that coat was too big!',
    'Get something over your head!',
    'It’ll take the small ones first!',
    'They go right up past the moon!',
    'You could thatch a *church* with those!',
    'Don’t run! It likes it when you *run!*',
    [NAN, 'That’s a goose. That’s a goose grown *wrong!*'],
    [TOBIT, 'It’s an angel! Hide the cider!'],
    [PERKIN, 'It’s looking at me! Why’s it always *me?*'],
    [WILF, 'I’m not built to be carried off!'],
    [DUNSTAN, 'In my day they had *four*.'],
    [MAUD, 'Archers! …Have we got archers?'],
    [HOB, 'Hold on to me, Nob! Hold *on* to me!'],
    [BRAM, 'It couldn’t lift me. *Could* it?'],
  ],
  horns: [
    'It had them under the *hood!*',
    'There’s something *nesting* in it!',
    'That’s never a hat!',
    'Who’s wearing red? Take it *off!*',
    'What’s it done to its *head?*',
    'It’s going to put them right through me, I know it is!',
    'You could hang your washing on that!',
    'It’s got its head *down!* What’s it got its head down for?',
    [DUNSTAN, 'It’s the bull! It’s come back! I *said* sorry!'],
    [MAUD, 'Nobody turn round! Nobody show it your backside!'],
    [ANSEL, 'You’d never get a coat *off* over those!'],
    [TOBIT, 'I never missed a *Sunday!*'],
    [NOB, 'It’s looking at Hob! Take *Hob!*'],
    [JESSOP, 'That’ll go through a mill door like *cheese!*'],
    [SORREL, 'They’re moving! They’re moving when *she* moves!'],
    [NAN, 'Somebody’s let that get out of *hand!*'],
  ],
  giant: [
    'It goes up past the *roof!*',
    'It was only *sitting down!* Now it’s *stood up!*',
    'Where’s it been keeping the rest of it?',
    'It looked at me! It had to *bend!*',
    'What do you feed a thing like that? *Us!*',
    'Get under something! Get under *everything!*',
    'Don’t let it sit on the church!',
    'I can see right up its *nose!*',
    [BRAM, 'I’m not the big one any more. I’m not the *big one!*'],
    [PERKIN, 'I’m only up to its *toe!*'],
    [MAUD, 'We’re going to need a bigger *everything!*'],
    [JESSOP, 'Not for fourpence! Not for *fivepence!*'],
    [DUNSTAN, 'I’ve seen bigger. No. No, I *haven’t!*'],
    [WILF, 'I can hear my own knees!'],
    [HOB, 'If it treads on us they won’t know which is which!'],
    [TOBIT, 'Saint Bodkin, make me very, very *flat!*'],
  ],
  arms: [
    'Count them! No, *don’t!*',
    'It’s holding hands with *itself!*',
    'It’s got one for each of us!',
    'That’s why the coat! That’s why the *coat!*',
    'It’s a spider! It’s a spider in a *hood!*',
    'Don’t shake hands with it!',
    'Where does it keep them all?',
    'They’re not even all *lefts!*',
    [NAN, 'Think of the *gloves!*'],
    [BRAM, 'I’ve only got the *two!*'],
    [JESSOP, 'Think what it could do in a *mill*. No! *Run!*'],
    [MAUD, 'It’s got us surrounded and there’s only *one* of it!'],
    [ANSEL, 'Who’s going to want a coat with *ten sleeves?*'],
    [PERKIN, 'One of them *waved!*'],
    [DUNSTAN, 'She’ll never get that lot through a jersey.'],
    [SORREL, 'Every way I go, there’s a *hand!*'],
  ],
  crows: [
    'There’s nobody *in* there! It’s only *birds!*',
    'It’s a coat full of *crows!*',
    'They had a meeting and *made a man!*',
    'One of them’s doing the *legs!*',
    'Which one’s in *charge?*',
    'Cover your eyes! They go for the *eyes!*',
    'I said good evening to that!',
    'That’s what was at the *barley!*',
    [NAN, 'You can’t *reason* with a crow!'],
    [DUNSTAN, 'I told them that scarecrow was asleep!'],
    [TOBIT, 'It’s come undone! He’s come *undone!*'],
    [PERKIN, 'There’s one looking out of the *sleeve!*'],
    [ANSEL, 'That coat’s been full of *birds!*'],
    [HOB, 'Nob! Nob, there’s one in your *hat!*'],
    [WILF, 'They can smell a weak chest!'],
    [MAUD, 'Stab the middle! There’s got to be a *middle!*'],
  ],
  iron: [
    'Did you hear it when she put her *foot* down?',
    'She’ll go *rusty!*',
    'Don’t *touch* it! You’ll lose the *skin!*',
    'You could hang a *pot* off her!',
    'That’s never a coat, that’s a *stove!*',
    'She’s got *hinges!* I can *see* them!',
    'She’ll go through the *road!*',
    'Somebody *made* that!',
    [JESSOP, 'There’s eleven stone of pig iron in that. *Twelve*.'],
    [NAN, 'You want to keep her out of the *wet*.'],
    [ANSEL, 'You’d never get a *needle* in it!'],
    [HOB, 'Knock on her, Nob!'],
    [NOB, '*You* knock on her!'],
    [MAUD, 'Nobody lean on the… nobody lean on *her!*'],
    [DUNSTAN, 'We had one of those in the *kitchen*.'],
    [BRAM, 'I bet she’s *cold*. Poor thing.'],
  ],
  ghost: [
    'She hasn’t got any *feet!*',
    'You can see right *through* the bottom of her!',
    'Whose is it? Is it one of *ours?*',
    'It’ll go straight *through* you! It’ll be *cold!*',
    'Don’t tell it your *name!*',
    'What does it *want?*',
    'She’s *dead!* And she’s come out in *this!*',
    'It’s not even bending the *grass!*',
    [DUNSTAN, 'Is it Mary? …Ask it if it’s *Mary*.'],
    [TOBIT, 'I’ve got a prayer for this! It’s a *long* one!'],
    [NAN, 'Somebody’s not been buried *properly*.'],
    [PERKIN, 'I can’t be haunted! I’ve not *done* anything yet!'],
    [JESSOP, 'They don’t *pay*, you know. Ghosts.'],
    [ANSEL, 'It’s got a lovely *hang* to it, for a shroud.'],
    [BRAM, 'Is she lonely? She looks *lonely*.'],
    [HOB, 'Nob! Nob, am *I* all right?'],
  ],
  water: [
    'On *top* of it! She’s on *top* of it!',
    'She’s not even *wet!*',
    'It won’t *have* her! The water won’t *have* her!',
    'There’s nothing *under* her!',
    'Look at her *boots!* They’re *dry!*',
    'Don’t look *down*, love! You’ll fall *in!*',
    'That’s *forty foot* deep, that is!',
    'Nobody’s told her she *can’t!*',
    [NAN, 'I was up to my *knees* in that. It never did it for *me*.'],
    [TOBIT, 'I’ve *heard* about this! It’s in the… it’s *in* something!'],
    [BRAM, 'Could she carry somebody? Could she carry *me?*'],
    [JESSOP, 'That’s my *mill* finished, if they can all do that.'],
    [DUNSTAN, 'It was *ice*, when I did it.'],
    [MAUD, 'That’s how they’ll *come!* They’ll come over the *top!*'],
    [ANSEL, 'That hem is bone *dry!*'],
    [PERKIN, 'I want to do it! Can *I* do it?'],
  ],
  twin: [
    'There’s one at the *back!*',
    'Which one’s *talking?*',
    'It’s got one for *eating* and one for *best!*',
    'You can’t creep up on it! It’s *already looking!*',
    'It’s arguing with *itself!*',
    'Where does it put its *hood?*',
    'One’s awake! They take it in *turns!*',
    'Which end do you say *sorry* to?',
    [HOB, 'That’s what *we* look like, Nob!'],
    [NOB, 'We *don’t*, Hob. You’ve got to be *joined*.'],
    [DUNSTAN, 'I’ve enough trouble with the *one*.'],
    [NAN, 'Her *poor mother*.'],
    [BRAM, 'At least it’s got somebody to *talk* to.'],
    [ANSEL, 'Two *collars!* You’d need two *collars!*'],
    [JESSOP, 'It’d eat *twice* as much.'],
    [MAUD, 'Count them again! Count the *heads!*'],
  ],
};

/** From somebody who has just found somebody else behind them. */
export const SHIELD: readonly Line[] = [
  'Don’t stand behind *me!*',
  'Get your own one!',
  'That’s my *collar!*',
  'Is that you breathing?',
  'I’m not a *door!*',
];
/** Who is in front, who is behind, and what the one in front has to say about it. */
export const SHIELD_OF: readonly (readonly [number, number, string])[] = [
  [NAN, BRAM, 'Bram. *Bram.* You stick out both sides.'],
  [DUNSTAN, WILF, 'I’m eighty-one, Wilf. I won’t stop *much*.'],
  [MAUD, ANSEL, 'In *front* of me, Ansel. The front is the other one.'],
  [HOB, NOB, 'I was going to hide behind *you!*'],
  [BRAM, PERKIN, 'There’s no room, Perkin. I’m behind Nan.'],
];

export const DOUBT: readonly Line[] = [
  '…Hang on.',
  'That’s a coat. I’ve *got* a coat.',
  'It *was* there. It was there a minute ago.',
  'It was the light.',
  'I never believed it.',
  'I was being polite.',
  'She’s shorter than I thought.',
  'I wasn’t running. I was walking *fast*.',
  'Nobody tell my wife.',
  'Where’s the rest of it *gone?*',
  'You all saw it too. Didn’t you?',
  'I feel a bit of a turnip.',
  [MAUD, 'As you were. *As you were.*'],
  [PERKIN, 'I wasn’t crying. It’s the *smoke*.'],
  [HOB, 'I only said it because *Nob* said it.'],
  [NOB, 'I only said it because *Hob* said it.'],
  [TOBIT, 'I promised Saint Bodkin a *pig*, just then.'],
  [WILF, 'That can’t be good for a *chest*.'],
  [DUNSTAN, 'What were we shouting about?'],
  [ANSEL, 'I knew. I knew all along.'],
  [NAN, 'Well, I’ve seen it now. I shan’t see it twice.'],
  [BRAM, 'Shame. I’d only just got *used* to it.'],
  [SORREL, 'That was something *behind* her. That’s what that was.'],
  [JESSOP, 'That’s going to cost them *sixpence*.'],
];

export const ROUT: readonly Line[] = [
  'Mam!',
  'Not the *face!*',
  'Every man for himself, and me *first!*',
  'I’ve just remembered something! It’s *over there!*',
  'I *resign!*',
  [MAUD, 'Withdraw! In good *order!* Oh, just *run!*'],
  [PERKIN, 'I want to go home, and I want to go home *now!*'],
  [DUNSTAN, 'I’ve only the one pair of *legs!*'],
  [TOBIT, 'I’ll be good! I’ll be so *good!*'],
  [ANSEL, 'I’ll fetch help! From very, very *far away!*'],
  [NAN, 'Who’ll mind the geese? *I’ll* mind the geese!'],
  [HOB, 'That’s not me running! That’s *Nob!*'],
  [NOB, 'Tell them it was *Hob!*'],
  [BRAM, 'I never even had the *soup!*'],
  [JESSOP, 'They can *keep* their fourpence!'],
  [WILF, 'I’ve got a *letter!* From a *doctor!*'],
  [SORREL, 'I saw it! I saw it, and I’m *leaving!*'],
];

export const THINNING: readonly Line[] = [
  'There goes another one.',
  'How many’s that? Don’t *tell* me.',
  'Was that Bram? *Bram’s* gone?',
  'They’ll be back. …They’re not coming back.',
  'I can hear myself think. I don’t *like* it.',
  'There were more of us before.',
  [MAUD, 'Close up. Close *up*. There’s nobody to close up *with*.'],
  [WILF, 'I notice nobody asked *me* if I’d like to run.'],
  [TOBIT, 'That’s a lot of people who aren’t us.'],
];

// ---------------------------------------------------------------- the Herald

export const HERALD_ENTER: readonly string[] = ['Make way. Herald. Make *way*.', 'What is all this *noise?*'];

/** The truth, loudly. The first is always the first. */
export const TRUTH: readonly string[] = [
  'It’s only a man in a coat!',
  'There is *nothing there!* I have a *list!*',
  'I am *looking* at it! It is a *person!*',
  'Go home! You are embarrassing the *town!*',
];
export const TRUTH_OF: Record<CryId, string> = {
  fire: 'She is standing in *front* of the fire!',
  wings: 'That is the *moon!* You have all *seen* the moon!',
  horns: 'That is a *tree!* It was there on *Tuesday!*',
  giant: 'That is a *shadow!* You have one *each!*',
  arms: 'Those are *scythes!* Jessop, two of them are *yours!*',
  crows: 'They are *birds!* They *live* there!',
  iron: 'That is a *gate!* Two men put it *in!*',
  ghost: 'It is *fog!* We have it on *Thursdays!*',
  water: 'She is standing *next* to it!',
  twin: 'That is somebody *else!* He is *behind* her!',
};
/** Whether that was the truth, which is not the same as being believed. */
export const isTruth = (line: string): boolean => TRUTH.includes(line) || line === PEDANT_REPLY || line === DEAD_TRUTH || Object.values(TRUTH_OF).includes(line);
/** Somebody always has to. */
export const PEDANT = '…It’s a *woman*, sir.';
export const PEDANT_REPLY = 'It’s only a *woman* in a coat!';

export const SILENCED: readonly string[] = [
  'My horn! That is *town property!*',
  'I am being *handled!*',
  'I shall write to *myself* about this!',
];
export const HORN_HUNT: readonly string[] = ['Has anyone seen a horn? It rolled.', 'I can’t shout without it. I’ve *tried*.'];

export const ASTONISHED: Record<CryId, string> = {
  fire: 'She… People of Slubwater! She *IS ON FIRE!*',
  wings: 'I… It has *got wings!* I can *see* them!',
  horns: 'Those are… those are *ATTACHED!*',
  giant: 'I withdraw my earlier *REMARKS!*',
  arms: 'That is a perfectly ordinary number of… of… *ARMS!*',
  crows: 'There is *NOBODY* in that *COAT!*',
  iron: 'I have *knocked* on it! It is *IRON!*',
  ghost: 'It went… it went *through* my *LIST!*',
  water: 'She is *WALKING* on it! In her *BOOTS!*',
  twin: 'Good evening. And… good *EVENING!* There are *TWO* of them!',
};
export const HERALD_LEAVES: readonly string[] = [
  'I was never here. Put that in the record.',
  'I shall say I had a cold.',
  'I’m a *herald*. This is a *Tuesday* matter.',
];
export const KICK_IT: readonly string[] = [
  'She’s *using* it! Kick it *over!*',
  'The light, you turnips! Put out the *light!*',
];

// ---------------------------------------------------------------- when she goes down

export const DOWN: readonly Line[] = [
  'Is she dead?',
  'Poke her.',
  '*You* poke her.',
  'We did it. …I don’t like it.',
  [BRAM, 'I said people go down sudden. I *said*.'],
  [TOBIT, 'Somebody ought to say something.'],
  [PERKIN, 'Is that what it looks like?'],
];
export const UP: readonly Line[] = [
  'She got *up!*',
  'Dead people don’t *do* that!',
  'I *said* poke her!',
  [TOBIT, 'I hadn’t *finished!*'],
  [DUNSTAN, 'That’s twice she’s died, and I’ve not managed it once.'],
];
export const BACK_AGAIN: readonly Line[] = ['We heard you got her.', '…She looks *well*.', 'We were just passing.'];

/** The third time. They have to tell somebody something. */
export const DEAD: readonly Line[] = [
  'Well. That’s that, then.',
  'What do we tell them?',
  'Tell them she fought like ten.',
  'She *didn’t*.',
  'Tell them anyway.',
];
/** If there is a Herald there, he has something to add. Nobody minds him. */
export const DEAD_TRUTH = 'It was *one woman*. In a *coat*.';

// ---------------------------------------------------------------- the last man

export const ALONE: readonly Line[] = [
  'Lads? …Lads?',
  'Right. Just me, then.',
  [MAUD, 'Fall in! …Anybody?'],
  [HOB, 'Nob? …*Nob?*'],
  [NOB, 'Hob? …*Hob?*'],
  [BRAM, 'It’s only me left. I’m sorry about this.'],
  [WILF, 'Oh, that’s *typical*.'],
];
export const LAST_YELL: readonly Line[] = [
  'I’m *very* angry!',
  'Stay… stay there!',
  'I’ve got a *sister!*',
  'I’ll do it! I *will!*',
  'Go *home!* Haven’t you got a *home?*',
];
export const BEATEN: readonly Line[] = [
  'All right. All right. Not the face.',
  'I only came for the soup.',
  'You’re… you’re only *little*.',
  [ANSEL, 'Keep the coat. It suits you.'],
  [PERKIN, 'Please don’t tell my mam I was last.'],
  [DUNSTAN, 'Go on, then. I’ve had a good long go of it.'],
  [MAUD, 'I’ll need your name. For the report. …No?'],
];
export const RAISED: readonly Line[] = ['No no no no *no*.', 'I’ll shut my eyes. Tell me when it’s done.'];

export const LAST_WORD = 'Go on, then. Tell them.';
export const WHICH_BIT: readonly string[] = ['…Which *bit?*', '…All of it?', '…They’ll never *believe* me.'];

/** What he runs off shouting. One for each thing he really did believe, in the order he believed it. */
export const TELLING: Record<CryId, readonly string[]> = {
  fire: [
    'She was on *fire!* She stood there and she *burned!*',
    'She *burned*, and it never even *hurt* her!',
    'You could have cooked a *goose* on her!',
  ],
  wings: [
    'She had *wings!* Bigger than the *church!*',
    'It went dark, and it was only her *wings!*',
    'She went *over* me! I felt the *wind* of it!',
  ],
  horns: [
    '*Horns* on her! Horns like a *gate!*',
    'She put her head down, and I saw every *point!*',
    'She’d got a whole *tree* on her, and it was *cross!*',
  ],
  giant: [
    'And then she stood *up!* She’d only been *sitting!*',
    'She had to *bend down* to look at me!',
    'I saw the *nails* in her *boot!*',
  ],
  arms: [
    'Ten arms! I *shook* one!',
    'She hit all of us at *once!* With *different arms!*',
    'She’d enough hands to *clap*, and still *hit* you!',
  ],
  crows: [
    'It was all *birds!* It was birds all the way *down!*',
    'She came *apart!* And then she came *back!*',
    'There was nobody *in* there! And one of them *winked!*',
  ],
  iron: ['She was made of *iron!* You could hear her *thinking* about it!', 'I leaned on her, and it was *me* that dented!', 'She put her foot down, and we all fell *over!*'],
  ghost: ['She went right *through* me! I’m still *cold!*', 'She stopped at the *knees!* There was no *more* of her!', 'She’s been dead for *years*, and nobody’s *told* her!'],
  water: ['She stood on the *water!* Like it was a *step!*', 'She went across in her *boots!* They were *dry!*', 'There was nothing *under* her! I *looked!*'],
  twin: ['She’d *two heads!* They took *turns!*', 'One in front and one *behind!* And neither of them *blinked!*', 'She was arguing with herself! And she *lost!*'],
};
export const TELLING_PLAIN = 'She let me go! She just… she let me *go!*';

/** His account of it, one line for each thing he saw. The same night is always told the same way, and nothing in it twice. */
export function account(world: World, saw: readonly CryId[]): string[] {
  const told = saw.flatMap((cry, i) => {
    const n = saw.slice(0, i).filter((c) => c === cry).length;
    const ways = TELLING[cry];
    return n < ways.length ? [ways[(world.seed + n) % ways.length] as string] : [];
  });
  return told.length > 0 ? told : [TELLING_PLAIN];
}

// ---------------------------------------------------------------- choosing one

/** Takes a line this person can say that nobody has said tonight, their own before anybody's. */
export function take(world: World, pool: readonly Line[], who: number): string | null {
  const own: string[] = [];
  const any: string[] = [];
  for (const l of pool) {
    if (typeof l === 'string') {
      if (!world.used.has(l)) any.push(l);
    } else if (l[0] === who && !world.used.has(l[1])) own.push(l[1]);
  }
  const from = own.length > 0 && (any.length === 0 || world.rng.chance(0.7)) ? own : any;
  if (from.length === 0) return null;
  const line = world.rng.pick(from);
  world.used.add(line);
  return line;
}

/** Everything a player could read in this scene, for the tests that look for things that must not be there. */
export function everyLine(): string[] {
  const out: string[] = [];
  const add = (l: Line): void => void out.push(typeof l === 'string' ? l : l[1]);
  for (const pool of [
    CORNERED, TAUNT, CHARGE_YELL, MISSED, JOSTLED, FIZZLE, DOUBT, ROUT, THINNING, HERALD_ENTER, TRUTH, SILENCED,
    HORN_HUNT, HERALD_LEAVES, KICK_IT, DOWN, UP, BACK_AGAIN, DEAD, ALONE, LAST_YELL, BEATEN, RAISED, WHICH_BIT,
  ] as readonly (readonly Line[])[])
    pool.forEach(add);
  for (const byCry of [TRUTH_OF, ASTONISHED]) out.push(...Object.values(byCry));
  for (const byCry of [CATCH, TELLING] as readonly Record<CryId, readonly Line[]>[]) Object.values(byCry).forEach((pool) => pool.forEach(add));
  SHIELD.forEach(add);
  SHIELD_OF.forEach(([, , l]) => out.push(l));
  out.push(PEDANT, PEDANT_REPLY, LAST_WORD, TELLING_PLAIN, DEAD_TRUTH);
  return out;
}

export { PYM };
