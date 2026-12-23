import './ui/style.css';
import { Game } from './game/game.ts';
import type { Quality } from './render/view.ts';
import { h } from './ui/dom.ts';

const params = new URLSearchParams(location.search);
const asked = params.get('q');
const ui = document.querySelector<HTMLElement>('#ui')!;
const boot = document.querySelector<HTMLElement>('.boot');

try {
  const game = new Game(document.querySelector<HTMLCanvasElement>('#view')!, ui, {
    forceWebGL: params.has('webgl'),
    quality: asked === 'low' || asked === 'medium' || asked === 'high' ? (asked as Quality) : null,
    fixedScale: params.has('fixed'),
  });
  (globalThis as Record<string, unknown>).creasefall = game;
  await game.load();
  boot?.classList.add('gone');
  setTimeout(() => boot?.remove(), 400);
} catch (error) {
  console.error(error);
  boot?.remove();
  ui.append(h('div', { class: 'fail', role: 'alert' }, h('div', { class: 'sheet' },
    h('h1', {}, 'Creasefall could not start'),
    h('p', {}, 'It needs a browser with WebGPU or WebGL 2 and hardware acceleration switched on. Update your browser, check that setting, then load the page again.'))));
}
