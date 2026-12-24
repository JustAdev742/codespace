// The game itself, from its title.  ?scene=title&seed=3   and ?speed to be told how this machine is getting on

import { CLEAR, Game } from '../game/game.ts';
import { speed } from '../ui/speed.ts';

export async function titleScene(q: URLSearchParams): Promise<void> {
  const seed = Number(q.get('seed') ?? CLEAR[0]);
  const game = new Game(document.body, seed);
  Object.assign(window, { mothtongue: { game, input: game.input, canvas: game.canvas } });
  if (!q.has('still')) game.run();
  if (q.has('speed')) speed(game);
  await game.load();
  document.documentElement.dataset.ready = 'title';
}
