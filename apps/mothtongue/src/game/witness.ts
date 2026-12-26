// What is sewn under the pictures when the night is over: who said so, and how far they can be trusted.

import { ANSEL, BRAM, DUNSTAN, HOB, JESSOP, MAUD, NAN, NOB, PERKIN, PYM, RECRUITS, SORREL, TOBIT, WILF } from '../sim/folk.ts';
import { idOf } from '../sim/souls.ts';
import type { Ending } from '../sim/types.ts';
import { IT_WAS } from '../sim/words/unravel.ts';

export const TRUSTED: Record<number, readonly string[]> = {
  [MAUD]: ['Corporal Maud, who has put it in the report', 'Corporal Maud, who has had more trouble from a door', 'Corporal Maud, who counted twice'],
  [PERKIN]: ['Perkin, who can’t see out of that helmet', 'Perkin, who had his eyes shut', 'Perkin, who was facing the other way'],
  [DUNSTAN]: ['Old Dunstan, without his good eye in', 'Old Dunstan, who thought it was the bull', 'Old Dunstan, who has seen worse, he says'],
  [TOBIT]: ['Tobit, from behind his hands', 'Tobit, who was praying at the time', 'Tobit, mostly to Saint Bodkin'],
  [ANSEL]: ['Ansel, who only wanted the coat', 'Ansel, who wasn’t frightened', 'Ansel, from behind Nan'],
  [NAN]: ['Nan Thrupp, who had left a pie in', 'Nan Thrupp, who knows geese', 'Nan Thrupp, and she’d know'],
  [HOB]: ['Hob. Or possibly Nob', 'Hob, who says it was Nob', 'Hob, holding on to Nob'],
  [NOB]: ['Nob. Or possibly Hob', 'Nob, who says he’s Hob', 'Nob, holding on to Hob'],
  [BRAM]: ['Big Bram, who was thinking about soup', 'Big Bram, sitting down suddenly', 'Big Bram, very quietly, for him'],
  [JESSOP]: ['Jessop, for fourpence', 'Jessop, who charged extra for it', 'Jessop, who has a mill to open'],
  [WILF]: ['Wilf, who has a weak chest', 'Wilf, who doesn’t do Thursdays', 'Wilf, from further off than he’ll admit'],
  [SORREL]: ['Sorrel, who doesn’t miss much', 'Sorrel, who nearly saw how it was done', 'Sorrel, who looked twice'],
  [PYM]: ['The Herald, who was never here', 'The Herald, who had a cold', 'The Herald, who has a list'],
  // Whoever is at the other end of the sofa. The first of them is the one in the hood, and this is what is under a picture of the other.
  [-1]: ['The one in the hood, very loudly', 'The one in the hood, who had been waiting to', 'The one in the hood, who ought to know', 'The one in the hood, pointing', 'The one in the hood, and look who’s talking'],
  [-2]: ['The one in the hat, who started it', 'The one in the hat, who is meant to be on your side', 'The one in the hat, and then everybody', 'The one in the hat, who will say anything', 'The one in the hat, jumping up and down'],
  [idOf('pell')]: ['Pell, from up on the wall', 'Pell, who is eleven', 'Pell, who says it was bigger'],
  [idOf('wherry')]: ['The ferrywoman, with the sun in her eyes', 'The ferrywoman, who had just lost a ferry', 'The ferrywoman, up to her neck in it'],
};

/** `*` stands for whoever was last. */
export const CLOSING: Record<Ending, readonly string[]> = {
  told: ['* ran all the way to Slubwater, and the story got there first.', '* told it at the first gate, and the second. By the third it had teeth.', 'There was one person left to tell it, and it was *. That will have to do.'],
  silent: ['Nobody ran. Nobody told it. In the morning it was only a field.', 'You kept it to yourself. So nothing happened here.'],
  dead: ['They told it better than it was.', 'They said you fought like ten. By Sunday it was twenty.'],
};
export const NOTHING_SEEN: Record<Ending, string> = {
  told: 'There was nothing to look at. So * told them about your elbows.',
  silent: 'Nobody saw anything, and nobody said anything. Are you sure you were here?',
  dead: 'They couldn’t think what to say. It was a man in a coat, they said. It was a woman, said somebody.',
};

/** If she got as far as breakfast, the last word on it is the town's. `%` is what they call her there. */
export const IN_TOWN: readonly string[] = [
  'In Slubwater they call you %. They gave you the crust end.',
  'Nobody in Slubwater was there. Any of them will tell you what happened.',
  'You are % now, as far as the bridge.',
  'It was only porridge. By Thursday it was a feast, and you ate the table.',
  'They have a song about %. They’d like to know how it ends.',
];
/** And when there are two of them. `%` is the first, and `&` the other. */
export const BOTH_IN_TOWN: readonly string[] = [
  'In Slubwater they call you % and &. They only have the one spare bed.',
  'Nobody in Slubwater can agree which of you was which. They have stopped trying.',
  'They have a song about the pair of you. It has one good verse, and you both think it’s yours.',
  'You each say the other one started it. In Slubwater they’ve written that down.',
  'They kept a table for % and &. It wasn’t big enough for either.',
];
/** The other side of the hill. What there is to say about it depends on who they thought she was, and on whether anybody has left a light on. */
export const OVER_THE_HILL = {
  won: ['Ten of them swore to it. In Low Carding that goes on the gatepost.', 'In Low Carding they call you %. There is somebody who does you at weddings.'],
  lost: ['Ask for % in Low Carding. Somebody will come out and bow.', 'In Low Carding they have one already. They’re very pleased with it.'],
  lit: ['At Hem they’ll tell anybody who stops. There is nearly always a light.', 'There is a hill with some windows on it. Somebody is telling it wrong up there now.'],
  out: ['Nobody in Low Carding has ever heard of Hem. You could ask them.', 'Five windows, it was. You’d have to have gone past.'],
} as const;
/** What goes under what they have made of somebody. */
export const BY_THEN: readonly string[] = ['by breakfast', 'according to Slubwater', 'by the time it was light', 'as far as the bridge'];
const BY_MARKET: readonly string[] = ['by dinner time', 'according to Low Carding', 'twice daily', 'as far as the wool stall'];
const WHICH = ['The one in the hood', 'The one in the hat'] as const;

/** She got there before anybody had told them who she was. */
/** Somebody in that town who knows her has had her scissors out. */
export const CUSHION = 'Goody Lovage has a new *cushion*. She won’t say what’s in it.';
export const NOBODY_YET: readonly string[] = ['You got there first. So it was only you, and porridge.', 'Nobody in Slubwater had heard of you. They gave you the small bowl.'];

const nth = <T>(list: readonly T[], n: number): T => list[((n % list.length) + list.length) % list.length] as T;

/** There are two of them who take it in turns to be somebody, and only one of them has got a hood. */
const put = (text: string, as: 0 | 1): string => (as === 1 ? text.replace('in the hood', 'with the hair') : text);

/** The same night always gets the same captions, and nobody gets the same one twice in a night. */
export function trusted(who: number, night: number, before: number, as: 0 | 1 = 0): string {
  return put(nth(TRUSTED[who] ?? ['Somebody'], night + before), as);
}

/** Who that is under the last of the pictures, if there is any doubt about it. */
export function byThen(hero: number, of: number, night: number, market = false, as: 0 | 1 = 0): string {
  const by = market ? BY_MARKET : BY_THEN;
  return of > 1 ? `${put(WHICH[hero] ?? 'Somebody', as)}, ${nth(by, night + hero)}` : `You, ${nth(by, night)}`;
}

/** `known` is what the town made of her: a name, or null if nobody had said anything yet, or nothing at all if she never got there. `and` is whoever came with her. */
export function closing(ending: Ending, last: number | null, night: number, pictures: number, known?: string | null, and?: string | null): string {
  if (known && and) return nth(BOTH_IN_TOWN, night).replaceAll('%', known).replaceAll('&', and);
  if (known === null) return nth(NOBODY_YET, night);
  if (known !== undefined) return nth(IN_TOWN, night).replaceAll('%', known);
  const line = pictures === 0 ? NOTHING_SEEN[ending] : nth(CLOSING[ending], night);
  return line.replaceAll('*', last === null ? 'Somebody' : (RECRUITS[last]?.name ?? 'Somebody'));
}

/** And if she went over the top. A place with nothing left in it to say gets a word in before anybody. */
export function overTheHill(over: { hem: 'lit' | 'pale' | 'out'; hers: boolean }, name: string | null, night: number): string {
  const of = over.hem === 'out' ? 'out' : night % 2 === 0 ? 'lit' : over.hers ? 'won' : 'lost';
  return nth(OVER_THE_HILL[of], Math.floor(night / 2)).replaceAll('%', name ?? 'her');
}

/** When there isn't any more of it. What became of each of them: `%` is wherever has got it now. */
export const GAVE: readonly string[] = ['They have it at % now.', 'Ask for it at %.', 'It has got a bit bigger, at %.', 'It’s the only one they’ve got, at %.', 'They say it was always theirs, at %.'];
/** And whatever she couldn't let go of. */
export const KEPT: readonly string[] = ['Nobody asks for that one.', 'That’s not how it goes in the song.', 'It isn’t what they put on the statue.', 'You might have mentioned it.', 'Nobody believes that, either.'];
/** And that is what it was called; or that is what she said it was. `&` is what the other one said, if there was one, and it wasn't the same. */
export const FROM_HERE = {
  given: 'And you’re from *%*, if anybody asks.',
  some: 'And you’re from *%*. Some of that is true.',
  kept: 'And you’re from *%*. It never once rained.',
  both: 'And you’re from *%*. And you’re from *&*. It depends which side of the bell you’re stood.',
} as const;

/** What it was, and what has become of it. */
export function whatBecame(prop: string, i: number, to: string | null): string {
  const was = IT_WAS[prop] ?? `It was ${prop}.`;
  return `${was} ${nth(to === null ? KEPT : GAVE, i).replaceAll('%', to ?? '')}`;
}
export function fromHere(names: readonly string[], given: number, of: number): string {
  const [a = '', b = a] = names;
  const line = FROM_HERE[a !== b ? 'both' : given >= of ? 'given' : given === 0 ? 'kept' : 'some'];
  return line.replaceAll('%', a).replaceAll('&', b);
}

export const everyCaption = (): string[] => [...GAVE, ...KEPT, ...Object.values(FROM_HERE), CUSHION, ...Object.values(TRUSTED).flat(), ...Object.values(CLOSING).flat(), ...Object.values(NOTHING_SEEN), ...IN_TOWN, ...BOTH_IN_TOWN, ...Object.values(OVER_THE_HILL).flat(), ...WHICH.flatMap((w) => BY_THEN.map((b) => `${w}, ${b}`)), ...NOBODY_YET];
