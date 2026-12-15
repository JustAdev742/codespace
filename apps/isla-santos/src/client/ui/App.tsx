import { DebugOverlay } from './debug/DebugOverlay';
import type { UiEnv } from './env';
import { Hud } from './hud/Hud';
import type { MinimapRenderer } from './hud/minimap';
import { MapScreen } from './map/MapScreen';
import { ControlsScreen } from './menus/ControlsScreen';
import { PauseMenu, TitleScreen } from './menus/Menus';
import { SettingsScreen } from './menus/SettingsScreen';

export function App({ env, minimap, resume }: { env: UiEnv; minimap: MinimapRenderer; resume: () => void }) {
  const screen = env.ui.screen;
  return (
    <>
      <Hud env={env} minimap={minimap} />
      {screen === 'title' && <TitleScreen env={env} onPlay={resume} />}
      {screen === 'pause' && <PauseMenu env={env} onResume={resume} />}
      {screen === 'map' && <MapScreen env={env} />}
      {screen === 'settings' && <SettingsScreen env={env} />}
      {screen === 'controls' && <ControlsScreen env={env} />}
      {env.ui.debugOverlay.value && <DebugOverlay env={env} />}
      {env.ui.showFps.value && <div class="fps-chip">{env.ui.fps.value} FPS</div>}
      {env.ui.lockHint.value && !screen && (
        <div class="lock-hint">
          <span class="key">LMB</span>Click to control the camera
        </div>
      )}
    </>
  );
}
