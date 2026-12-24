import type { Action } from '../game/settings.ts';
import { svg } from './dom.ts';

/** Small folded-paper signs for touch buttons and prompts. Drawn on a 24 by 24 sheet. */
const FAN = ['M12 21.6 L1.6 10.4 L4.6 5.6 L12 2.8 L19.4 5.6 L22.4 10.4 Z M11.2 18 L3.9 10.2 L5.3 8 Z M11.7 16.6 L6.4 6.9 L8.6 6 Z M12 16 L10.9 5.2 L13.1 5.2 Z M12.3 16.6 L15.4 6 L17.6 6.9 Z M12.8 18 L18.7 8 L20.1 10.2 Z'];
const SIGNS: Partial<Record<Action | 'pause' | 'turn' | 'place' | 'fan' | 'blotter' | 'decoy' | 'ribbon' | 'sleeve' | 'paste' | 'left' | 'defeats', readonly string[]>> = {
  fire: ['M12 2 L15 9 L22 12 L15 15 L12 22 L9 15 L2 12 L9 9 Z'],
  aim: ['M12 3 a9 9 0 1 0 .01 0 Z M12 6.2 a5.8 5.8 0 1 1 -.01 0 Z', 'M11 1 h2 v6 h-2 Z M11 17 h2 v6 h-2 Z M1 11 h6 v2 h-6 Z M17 11 h6 v2 h-6 Z'],
  jump: ['M12 3 L21 13 L16.5 13 L12 8.4 L7.5 13 L3 13 Z', 'M12 11 L18.5 18.5 L14.8 18.5 L12 15.6 L9.2 18.5 L5.5 18.5 Z'],
  crouch: ['M12 21 L3 11 L7.5 11 L12 15.6 L16.5 11 L21 11 Z', 'M4 5 h16 v2.6 h-16 Z'],
  reload: ['M12 4 a8 8 0 1 0 8 8 h-3 a5 5 0 1 1 -5 -5 v3.4 L18.4 5.6 L12 .8 Z'],
  interact: ['M8 3 L16 3 L16 11 L20 11 L12 21 L4 11 L8 11 Z'],
  // The four pieces, a fold being cut, and a sheet going down.
  panel: ['M3 4 h18 v16 h-18 Z M5 6 v12 h14 v-12 Z', 'M5 6 L19 18 L17 18 L5 7.7 Z M19 6 L5 18 L7 18 L19 7.7 Z'],
  slope: ['M2 20 L20 4 L22 4 L22 20 Z M7.2 18 L20 18 L20 6.7 Z'],
  bridge: ['M1 13 L8 6 L23 6 L16 13 Z M5.8 11 L15.2 11 L18.2 8 L8.8 8 Z', 'M1 14.4 h15 v2.6 h-15 Z M17 13.8 L23 7.8 L23 10.6 L17 16.6 Z'],
  dome: ['M2 20 L2 12 L7 5 L17 5 L22 12 L22 20 Z M4.2 18 L8 18 L8 12.6 L4.2 12.6 Z M10 18 L14 18 L14 12.6 L10 12.6 Z M16 18 L19.8 18 L19.8 12.6 L16 12.6 Z M5.6 10.6 L8.6 10.6 L9.8 7 L8 7 Z M10.8 10.6 L13.2 10.6 L12.6 7 L11.4 7 Z M15.4 10.6 L18.4 10.6 L16 7 L14.2 7 Z'],
  refold: ['M4 3 h16 v18 h-16 Z M6 5 v14 h3 v-9 h6 v9 h3 v-14 Z', 'M9 10 L15 12.4 L15 21.4 L9 19 Z'],
  stock: ['M3 8 L12 3.4 L21 8 L12 12.6 Z', 'M3 11.4 L5.4 10.2 L12 13.6 L18.6 10.2 L21 11.4 L12 16 Z M3 15 L5.4 13.8 L12 17.2 L18.6 13.8 L21 15 L12 19.6 Z'],
  gadget: FAN, fan: FAN,
  blotter: ['M3 3.4 h18 v13.6 l-2.25 3 l-2.25 -3 l-2.25 3 l-2.25 -3 l-2.25 3 l-2.25 -3 l-2.25 3 l-2.25 -3 Z M12 5.2 L15.3 10.4 a3.9 3.9 0 1 1 -6.6 0 Z'],
  decoy: ['M12 1.8 L15.4 5.2 L12 8.6 L8.6 5.2 Z M11 10 L4 21.6 L11 18.6 Z M13 10 L20 21.6 L13 18.6 Z'],
  ribbon: ['M13 2 a7 7 0 1 0 .01 0 Z M13 6.2 a2.8 2.8 0 1 1 -.01 0 Z', 'M6 11.6 L8.4 14.6 L4.6 21.8 L4 18.6 L1 18.2 Z'],
  sleeve: ['M5 2.6 h14 v19 h-14 Z M7 6.6 v13 h10 v-13 Z', 'M8.4 17.6 L15.6 8.2 L15.6 11.4 L10.8 17.6 Z'],
  paste: ['M9.6 1.6 h4.8 v3 h-4.8 Z M7 6 h10 v3 l1.6 2.4 v10.4 h-13.2 v-10.4 L7 9 Z M10.9 11.6 v2.8 h-2.8 v2.2 h2.8 v2.8 h2.2 v-2.8 h2.8 v-2.2 h-2.8 v-2.8 Z'],
  left: ['M12 2 L15.4 5.4 L12 8.8 L8.6 5.4 Z M12 10 L19.6 22 L12 18.8 L4.4 22 Z'],
  defeats: ['M2.4 14.6 L12 9.8 L21.6 14.6 L12 19.4 Z M7 14.6 L12 17.1 L17 14.6 L12 12.1 Z', 'M11 2 h2 v5.4 h-2 Z M4.6 4.4 L6.2 3.2 L9.2 7.4 L7.6 8.6 Z M19.4 4.4 L17.8 3.2 L14.8 7.4 L16.4 8.6 Z'],
  map: ['M2 5 L8.4 2.6 L15.6 5.4 L22 3 L22 19 L15.6 21.4 L8.4 18.6 L2 21 Z M9.4 5.2 L9.4 16.8 L14.6 18.8 L14.6 7.2 Z'],
  gadgetNext: ['M2.6 8 L8 2.6 L8 6.2 L20.4 6.2 L20.4 9.8 L8 9.8 L8 13.4 Z', 'M21.4 16 L16 21.4 L16 17.8 L3.6 17.8 L3.6 14.2 L16 14.2 L16 10.6 Z'],
  place: ['M12 2 L21 11 L16 11 L16 15 L8 15 L8 11 L3 11 Z M3 18 h18 v3 h-18 Z'],
  pause: ['M6 4 h4.4 v16 h-4.4 Z M13.6 4 h4.4 v16 h-4.4 Z'],
  turn: ['M3 9.5 h18 v10 h-18 Z M5.4 11.5 v6 h11.4 v-6 Z M18.3 13.4 v2.2 h1.3 v-2.2 Z', 'M5.6 6.6 a9.4 9.4 0 0 1 10.6 -2.4 l.9 -2 l2.4 4.9 l-5.4 1.2 l1 -2.2 a7.2 7.2 0 0 0 -7.8 1.9 Z'],
};

export type Sign = keyof typeof SIGNS;

export function sign(name: Sign): Node {
  return svg('svg', { viewBox: '0 0 24 24', class: 'sign', 'aria-hidden': 'true' },
    ...(SIGNS[name] ?? []).map((d) => svg('path', { d, 'fill-rule': 'evenodd' }))) as unknown as Node;
}
