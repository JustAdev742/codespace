import { useEffect, useRef } from 'preact/hooks';
import type { UiEnv } from '../env';
import { uiSound } from '../sound';
import type { ScreenId } from '../store';
import { DRIVING, ON_FOOT } from './buttons';
import { TouchController, type TouchMode } from './controller';
import { Icon } from './icons';
import './touch.css';

/**
 * On-screen controls for touch screens: a stick under the left thumb, the camera under any
 * finger that is not on a control, and action buttons under the right thumb. On foot and in
 * a vehicle the right thumb gets different buttons. The layer is drawn only while the game
 * is being played with a finger (UiState.touch) and no menu is open.
 *
 * The component only draws; TouchController reads the fingers.
 */

export function TouchControls({ env }: { env: UiEnv }) {
  const mode: TouchMode = env.ui.playerMode.value === 'vehicle' ? 'vehicle' : 'onfoot';
  const root = useRef<HTMLDivElement>(null);
  const stick = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const controller = useRef<TouchController | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const c = new TouchController(
      root.current!,
      stick.current!,
      knob.current!,
      {
        input: env.input,
        ui: (id) => {
          uiSound('ui_select');
          // The turn button: play sideways, or upright again (UiSystem turns the stage).
          if (id === 'turn') env.settings.set('sideways', env.ui.turn.value === 'sideways' ? 'off' : 'on');
          else env.ui.open(id as ScreenId);
        },
      },
      modeRef.current,
    );
    controller.current = c;
    return () => {
      c.dispose();
      controller.current = null;
    };
  }, [env]);
  useEffect(() => controller.current?.setMode(mode), [mode]);

  const buttons = mode === 'vehicle' ? DRIVING : ON_FOOT;
  const police = mode === 'vehicle' && /police/i.test(env.ui.vehicle.value?.name ?? '');
  const turn = env.ui.turn.value;
  return (
    <div class={`touch-layer tc-${mode}`} ref={root} data-touch-mode={mode}>
      <div class="tc-stick" ref={stick}>
        <div class="tc-run" />
        <div class="tc-knob" ref={knob} />
      </div>
      {buttons.map((b) => (
        <button key={`${mode}-${b.action}`} type="button" tabIndex={-1} class={`tc-btn ${b.cls}`} data-kind={b.kind} data-action={b.action} data-look={b.look ? '' : undefined} aria-label={b.label}>
          <Icon name={b.icon} />
        </button>
      ))}
      {mode === 'onfoot' && (
        <button type="button" tabIndex={-1} class="tc-btn tc-weapon" data-kind="weapon" aria-label="Next weapon. Swipe for the previous or next one, hold to put it away">
          <Icon name="weapon" />
        </button>
      )}
      {police && (
        <button key="siren" type="button" tabIndex={-1} class="tc-btn tc-weapon" data-kind="hold" data-action="siren" aria-label="Siren">
          <Icon name="siren" />
        </button>
      )}
      <button type="button" tabIndex={-1} class="tc-btn tc-top tc-pause" data-kind="ui" data-ui="pause" aria-label="Pause">
        <Icon name="pause" />
      </button>
      <button type="button" tabIndex={-1} class="tc-btn tc-top tc-map" data-kind="ui" data-ui="map" aria-label="Map">
        <Icon name="map" />
      </button>
      {turn !== 'none' && (
        <button type="button" tabIndex={-1} class={turn === 'sideways' ? 'tc-btn tc-top tc-turn on' : 'tc-btn tc-top tc-turn'} data-kind="ui" data-ui="turn" aria-label={turn === 'sideways' ? 'Play upright' : 'Turn the game sideways'}>
          <Icon name="turn" />
        </button>
      )}
    </div>
  );
}
