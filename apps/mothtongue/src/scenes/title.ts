// The game itself, from the very beginning; or, for anybody who has begun, from its title.
//   ?at=clay                                    from the very beginning, whoever you are
//   ?at=field                                   from the title, and straight into the fight
//   ?speed                                      to be told how this machine is getting on
// Or from somewhere further on:
//   ?at=road&cries=fire:7,wings:4               he has just been let go, with that to tell
//   ?at=gate&said=bull:3:sweet,river            she is outside the town, and that is what it has heard
//   ?at=gate&deed=ferry&by=marrow,tib,comfit    and that is what those three made of a true thing
//   ?at=camp                                    a night with company, from the log; &two for the pair of them, &night=4&practice=5&knows=3&was=king
//   ?at=men                                     from when the men come over the wall
//   ?at=fire&cries=wings:7,horns:5              from the fire, with that to tell
//   ?at=gap&said=bull:3,river                   the next evening, going over the top, with that said about her; &run=insulted,bede&secs=30 for somebody to have been getting on with it
//   ?at=fair&said=bull:3,river                  market day, and that is what has got there first; &part=show&secs=4&how=sharp for as far into it as that
//   ?at=fair&deed=fought&by=yarrow,quill,fell   and that is what those three made of what she did on top of the hill
// Or from somewhere further back:
//   ?at=home&part=toast&secs=12&home=7          the last evening, in the eighth of the forty villages, that far into it
//   ?at=dusk                                    on the road that night

import { CLEAR, Game } from '../game/game.ts';
import { readLife } from '../game/keep.ts';
import { ahead, marketDay, overTheTop, toMarket } from '../player/ahead.ts';
import type { GOING } from '../player/fairgoer.ts';
import type { Errand } from '../player/hiker.ts';
import type { Errands } from '../player/villager.ts';
import { duskRoad } from '../sim/country.ts';
import type { Fair } from '../sim/fair.ts';
import type { Part } from '../sim/first.ts';
import { downTheHill, openAt, taleFrom } from '../sim/later.ts';
import type { AnyKey } from '../sim/souls.ts';
import { arrive } from '../sim/tale.ts';
import type { Answer } from '../sim/talk.ts';
import type { World } from '../sim/types.ts';
import { NAMES } from '../sim/words/names.ts';
import { speed } from '../ui/speed.ts';

/** Anywhere there is. */
function openIt(q: URLSearchParams): World | null {
  const seed = Number(q.get('seed') ?? 3);
  if (q.get('at') === 'home') return ahead((q.get('part') ?? 'yard') as Part, NAMES[Number(q.get('home') ?? 0)] as string, seed, (q.get('run') ?? 'helpful') as Errands, Number(q.get('secs') ?? 0));
  if (q.get('at') === 'dusk') return duskRoad(seed);
  if (q.get('at') === 'gap') {
    const said = arrive(taleFrom(q.get('said') ?? 'fire:2,river'), 'Slubwater');
    return overTheTop(seed, (q.get('run') ?? '').split(',').filter(Boolean) as Errand[], Number(q.get('secs') ?? 0), said, q.has('two') ? 2 : 1);
  }
  // At the bottom of the other side, with a fire lit; whatever became of him up there.
  if (q.get('at') === 'drove') {
    const said = arrive(taleFrom(q.get('said') ?? 'fire:2,river'), 'Slubwater');
    return overTheTop(seed, [(q.get('how') ?? 'fought') as Errand, 'fire'], 200, said, q.has('two') ? 2 : 1);
  }
  if (q.get('at') === 'fair') {
    const tale = q.has('deed') ? downTheHill(q.get('deed') as Answer, (q.get('by') ?? 'yarrow,quill,fell').split(',') as AnyKey[]) : taleFrom(q.get('said') ?? 'goat:2,river');
    const w = marketDay(seed, [tale], q.has('two') ? 2 : 1, (q.get('hem') ?? 'lit') as 'lit');
    return q.has('part') ? toMarket(w, q.get('part') as Fair['part'], Number(q.get('secs') ?? 0), (q.get('how') ?? 'steady') as keyof typeof GOING) : w;
  }
  return openAt(q);
}

/** Nobody has asked to be anywhere. */
const plain = (q: URLSearchParams): boolean => !['at', 'cries', 'said', 'deed', 'by', 'end', 'seed'].some((k) => q.has(k));

export async function titleScene(q: URLSearchParams): Promise<void> {
  const seed = Number(q.get('seed') ?? CLEAR[0]);
  const game = new Game(document.body, seed);
  Object.assign(window, { mothtongue: { game, input: game.input, canvas: game.canvas } });
  if (!q.has('still')) game.run();
  if (q.has('speed')) speed(game);
  if (q.get('at') === 'clay' || (plain(q) && !readLife())) {
    await game.fresh();
    document.documentElement.dataset.ready = 'dark';
    return;
  }
  const later = openIt(q);
  await game.load(!plain(q));
  if (later) await game.skipTo(later);
  document.documentElement.dataset.ready = 'title';
}
