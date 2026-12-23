import type { Action } from '../game/settings.ts';
import { svg } from './dom.ts';

/** Small folded-paper signs for touch buttons and prompts. Drawn on a 24 by 24 sheet. */
const SIGNS: Partial<Record<Action | 'pause' | 'turn', readonly string[]>> = {
  fire: ['M12 2 L15 9 L22 12 L15 15 L12 22 L9 15 L2 12 L9 9 Z'],
  aim: ['M12 3 a9 9 0 1 0 .01 0 Z M12 6.2 a5.8 5.8 0 1 1 -.01 0 Z', 'M11 1 h2 v6 h-2 Z M11 17 h2 v6 h-2 Z M1 11 h6 v2 h-6 Z M17 11 h6 v2 h-6 Z'],
  jump: ['M12 3 L21 13 L16.5 13 L12 8.4 L7.5 13 L3 13 Z', 'M12 11 L18.5 18.5 L14.8 18.5 L12 15.6 L9.2 18.5 L5.5 18.5 Z'],
  crouch: ['M12 21 L3 11 L7.5 11 L12 15.6 L16.5 11 L21 11 Z', 'M4 5 h16 v2.6 h-16 Z'],
  reload: ['M12 4 a8 8 0 1 0 8 8 h-3 a5 5 0 1 1 -5 -5 v3.4 L18.4 5.6 L12 .8 Z'],
  interact: ['M8 3 L16 3 L16 11 L20 11 L12 21 L4 11 L8 11 Z'],
  pause: ['M6 4 h4.4 v16 h-4.4 Z M13.6 4 h4.4 v16 h-4.4 Z'],
turn: ['M3 9.5 h18 v10 h-18 Z M5.4 11.5 v6 h11.4 v-6 Z M18.3 13.4 v2.2 h1.3 v-2.2 Z', 'M5.6 6.6 a9.4 9.4 0 0 1 10.6 -2.4 l.9 -2 l2.4 4.9 l-5.4 1.2 l1 -2.2 a7.2 7.2 0 0 0 -7.8 1.9 Z'],
};

export type Sign = keyof typeof SIGNS;

export function sign(name: Sign): Node {
  return svg('svg', { viewBox: '0 0 24 24', class: 'sign', 'aria-hidden': 'true' },
    ...(SIGNS[name] ?? []).map((d) => svg('path', { d, 'fill-rule': 'evenodd' }))) as unknown as Node;
}
