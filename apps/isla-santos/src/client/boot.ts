import type { Engine } from './core/engine';

export type GameMode = 'story' | 'freeroam' | 'online';

/** Passed to every team's register*() function at boot. */
export interface BootOptions {
  engine: Engine;
  mode: GameMode;
  params: URLSearchParams;
  /** Element that hosts the WebGL canvas. */
  gameElement: HTMLElement;
  /** Element that hosts DOM UI (HUD, menus). Pointer events are per-child. */
  uiElement: HTMLElement;
  /** Report loading progress (0..1) for long async setup. */
  progress(fraction: number, label: string): void;
}
