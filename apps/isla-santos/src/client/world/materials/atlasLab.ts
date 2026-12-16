/**
 * Atlas lab (lab/atlas.html): shows the pictures the facade material is given, as they are
 * drawn at start-up, so a change to a drawer can be looked at without walking the city.
 *
 *   /lab/atlas.html            the interior atlas, then the sign atlas
 *   /lab/atlas.html?only=interior | signs
 */
import { createInteriorAtlas } from './interiorAtlas';
import { createSignAtlas } from './signAtlas';

const only = new URLSearchParams(location.search).get('only');
const show = (title: string, canvas: HTMLCanvasElement): void => {
  const h = document.createElement('h2');
  h.textContent = `${title}: ${canvas.width} × ${canvas.height}`;
  document.body.append(h, canvas);
};
if (only !== 'signs') show('Interior atlas (back modules, display modules, decals)', createInteriorAtlas(1, 1).texture.image as HTMLCanvasElement);
if (only !== 'interior') show('Sign atlas', createSignAtlas(256, 1).texture.image as HTMLCanvasElement);
(window as unknown as { __LAB_READY__: boolean }).__LAB_READY__ = true;
