// The game itself, from its title.  ?scene=title&seed=3   and ?speed to be told how this machine is getting on
// Or from somewhere further on:
//   ?at=road&cries=fire:7,wings:4               he has just been let go, with that to tell
//   ?at=gate&said=bull:3:sweet,river            she is outside the town, and that is what it has heard
//   ?at=gate&deed=ferry&by=marrow,tib,comfit    and that is what those three made of a true thing

import { CLEAR, Game } from '../game/game.ts';
import { openAt } from '../sim/later.ts';
import { speed } from '../ui/speed.ts';

export async function titleScene(q: URLSearchParams): Promise<void> {
  const seed = Number(q.get('seed') ?? CLEAR[0]);
  const game = new Game(document.body, seed);
  Object.assign(window, { mothtongue: { game, input: game.input, canvas: game.canvas } });
  if (!q.has('still')) game.run();
  if (q.has('speed')) speed(game);
  const later = openAt(q);
  await game.load();
  if (later) await game.skipTo(later);
  document.documentElement.dataset.ready = 'title';
}
