// The game itself, from its title.  ?scene=title&seed=3

import { CLEAR, Game } from '../game/game.ts';

export async function titleScene(q: URLSearchParams): Promise<void> {
  const seed = Number(q.get('seed') ?? CLEAR[0]);
  const game = new Game(document.body, seed);
  Object.assign(window, { mothtongue: { game, input: game.input, canvas: game.canvas } });
  if (!q.has('still')) game.run();
  await game.load();
  document.documentElement.dataset.ready = 'title';
}
