import type { GameMode } from '../boot';
import type { StartPlan } from '../core/bootJournal';
import type { Context } from '../core/context';
import type { HudApi } from '../core/contracts';
import type { Engine } from '../core/engine';
import type { Input } from '../core/input';
import type { Settings } from '../core/settings';
import type { IslandGeo } from '../../shared/world/geo';
import type { MapSpec } from '../../shared/world/spec';
import type { MapModel } from './map/mapModel';
import type { UiState } from './store';

/** Everything UI components need, passed down from registerUi (no globals). */
export interface UiEnv {
  engine: Engine;
  ctx: Context;
  mode: GameMode;
  ui: UiState;
  hud: HudApi;
  settings: Settings;
  input: Input;
  spec: MapSpec;
  geo: IslandGeo;
  model: MapModel;
  /** Player (or camera) position and facing for maps; updated by the HUD system. */
  focus: { x: number; z: number; heading: number };
  /** True in automated runs (Playwright): no title screen, no pointer-lock prompts. */
  automation: boolean;
  /**
   * False where the page cannot be re-booted with other options (a hosted demo, whose address
   * carries no query string): the menus then offer no Online entry and no return to the title.
   */
  canSwitchMode: boolean;
  /** Re-boot the page in a different game mode; null returns to the title screen. */
  switchMode(mode: GameMode | null): void;
  /** Apply a quality preset now (renderer resize etc.). */
  applyQuality(): void;
  /** How this start was planned (a safe start after a crash shows a note on the title). */
  start: StartPlan;
  /** This build's label (core/build.ts). */
  build: string;
}
