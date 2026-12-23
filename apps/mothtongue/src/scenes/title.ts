// The game itself, from its title.  ?scene=title&seed=3

import { Game } from '../game/game.ts';

export async function titleScene(q: URLSearchParams): Promise<void> {
  const seed = q.has('seed') ? Number(q.get('seed')) : 1 + Math.floor(Math.random() * 9999);
  const game = new Game(document.body, seed);
  Object.assign(window, { mothtongue: { game, input: game.input, canvas: game.canvas } });
  if (!q.has('still')) game.run();
  await game.load();
  document.documentElement.dataset.ready = 'title';
}
