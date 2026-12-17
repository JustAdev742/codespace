import { DebugOverlay } from './debug/DebugOverlay';
import type { UiEnv } from './env';
import { Hud } from './hud/Hud';
import type { MinimapRenderer } from './hud/minimap';
import { MapScreen } from './map/MapScreen';
import { ControlsScreen } from './menus/ControlsScreen';
import { PauseMenu, TitleScreen } from './menus/Menus';
import { SettingsScreen } from './menus/SettingsScreen';
import { TurnScreen } from './menus/TurnScreen';
import { TouchControls } from './touch/TouchControls';

export function App({ env, minimap, resume }: { env: UiEnv; minimap: MinimapRenderer; resume: () => void }) {
  const screen = env.ui.screen;
  const custom = screen ? env.ui.registered.value.get(screen) : undefined;
  const hudShown = env.ui.hudShown;
  return (
    <>
      <Hud env={env} minimap={minimap} />
      {hudShown && env.ui.widgets.value.map((w) => <w.component key={w.id} />)}
      {env.ui.touch.value && !screen && <TouchControls env={env} />}
      {screen === 'title' && <TitleScreen env={env} onPlay={resume} />}
      {screen === 'pause' && <PauseMenu env={env} onResume={resume} />}
      {screen === 'map' && <MapScreen env={env} />}
      {screen === 'settings' && <SettingsScreen env={env} />}
      {screen === 'controls' && <ControlsScreen env={env} />}
      {screen === 'turn' && <TurnScreen env={env} />}
      {custom && <custom.component key={custom.id} back={() => env.ui.back()} closeAll={resume} />}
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
