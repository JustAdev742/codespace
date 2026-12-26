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
// And any of them with somebody having been there first:
//   &past=bull:3:sweet!,river>Hem               as somebody the last one's stories have been told to; &past=…;… for more than one of those, the first of them first

import { CLEAR, Game } from '../game/game.ts';
import { readLife, wordLeft } from '../game/keep.ts';
import { openIt, pastFrom, soThere } from '../player/ahead.ts';
import { sorry } from '../ui/sorry.ts';
import { speed } from '../ui/speed.ts';

/** Nobody has asked to be anywhere. */
const plain = (q: URLSearchParams): boolean => !['at', 'cries', 'said', 'deed', 'by', 'end', 'seed'].some((k) => q.has(k));

export async function titleScene(q: URLSearchParams): Promise<void> {
  const seed = Number(q.get('seed') ?? CLEAR[0]);
  let game: Game;
  try {
    game = new Game(document.body, seed);
  } catch (e) {
    sorry(['This needs WebGL 2 to draw with,', 'and it can’t find any here.']);
    throw e;
  }
  Object.assign(window, { mothtongue: { game, input: game.input, canvas: game.canvas } });
  if (!q.has('still')) game.run();
  if (q.has('speed')) speed(game);
  const next = wordLeft();
  if (next || q.get('at') === 'clay' || (plain(q) && !readLife())) {
    await (next ? game.fresh(next.past, next.loose) : game.fresh(pastFrom(q.get('past'))));
    document.documentElement.dataset.ready = 'dark';
    return;
  }
  const later = openIt(q);
  await (plain(q) ? game.load() : game.load(true, pastFrom(q.get('past'))));
  const so = soThere(q);
  if (so) game.suppose(so);
  if (later) await game.skipTo(later);
  document.documentElement.dataset.ready = 'title';
}
