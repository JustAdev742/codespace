import { signal } from '@preact/signals';
import type { HudApi, UiApi } from '../../core/contracts';
import type { OnlineClient } from '../client';
import type { NetReplication } from '../replication';
import type { GameServices } from '../services/tokens';

/** What the online screens and widgets are built against (online team). */
export interface OnlineUiCtx {
  client: OnlineClient;
  rep: NetReplication;
  services: GameServices;
  ui: UiApi;
  hud: HudApi | null;
}

/** Held keys the online HUD widgets react to (Tab: player list). */
export const heldKeys = {
  tab: signal(false),
};
