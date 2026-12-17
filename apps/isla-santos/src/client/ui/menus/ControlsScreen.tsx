import { useEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_KEYS, type Action, type Input, type KeyBindings } from '../../core/input';
import type { UiEnv } from '../env';
import { keyLabel, PAD_LABELS } from '../text';
import { DRIVING, ON_FOOT } from '../touch/buttons';
import { Icon, type TouchIcon } from '../touch/icons';
import { BackButton } from './BackButton';
import { useMenuNav } from './nav';

const STORAGE_KEY = 'isla-santos.bindings.v1';

export const ACTION_LABELS: Record<Action, string> = {
  forward: 'Move forward', back: 'Move back', left: 'Move left', right: 'Move right', sprint: 'Sprint', jump: 'Jump / climb',
  crouch: 'Crouch', walk: 'Walk', interact: 'Interact', enterVehicle: 'Enter / exit vehicle', aim: 'Aim', fire: 'Attack / fire',
  reload: 'Reload', melee: 'Melee', cover: 'Take cover', nextWeapon: 'Next weapon', prevWeapon: 'Previous weapon', holster: 'Holster weapon',
  throttle: 'Accelerate', brake: 'Brake / reverse', steerLeft: 'Steer left', steerRight: 'Steer right', handbrake: 'Handbrake', horn: 'Horn',
  headlights: 'Headlights', lookBehind: 'Look behind', radioNext: 'Next radio station', radioPrev: 'Previous radio station', siren: 'Siren',
  ascend: 'Ascend', descend: 'Descend', yawLeft: 'Yaw left', yawRight: 'Yaw right', cameraMode: 'Camera view', map: 'Map', phone: 'Phone',
  pause: 'Pause', confirm: 'Confirm', cancel: 'Back', debugOverlay: 'Performance overlay', photoMode: 'Photo mode',
};

export const ACTION_GROUPS: Array<{ title: string; actions: Action[] }> = [
  { title: 'On foot', actions: ['forward', 'back', 'left', 'right', 'sprint', 'walk', 'jump', 'crouch', 'interact', 'enterVehicle'] },
  { title: 'Combat', actions: ['aim', 'fire', 'reload', 'melee', 'cover', 'nextWeapon', 'prevWeapon', 'holster'] },
  { title: 'Driving', actions: ['throttle', 'brake', 'steerLeft', 'steerRight', 'handbrake', 'horn', 'headlights', 'lookBehind', 'siren'] },
  { title: 'Flying', actions: ['ascend', 'descend', 'yawLeft', 'yawRight'] },
  { title: 'Camera & interface', actions: ['cameraMode', 'map', 'pause', 'confirm', 'cancel', 'debugOverlay'] },
];

/** Load saved bindings over the defaults. Unknown actions in storage are ignored. */
export function loadBindings(input: Input): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Partial<KeyBindings>;
    for (const a of Object.keys(DEFAULT_KEYS) as Action[]) {
      const codes = saved[a];
      if (Array.isArray(codes) && codes.every((c) => typeof c === 'string')) input.keys[a] = codes.slice(0, 3);
    }
  } catch {
    /* corrupt storage: keep defaults */
  }
}

function saveBindings(input: Input): void {
  try {
    const diff: Partial<KeyBindings> = {};
    for (const a of Object.keys(DEFAULT_KEYS) as Action[]) {
      if (JSON.stringify(input.keys[a]) !== JSON.stringify(DEFAULT_KEYS[a])) diff[a] = input.keys[a];
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(diff));
  } catch {
    /* storage disabled */
  }
}

/** What each on-screen control does, for the top of the controls screen on a touch screen. */
const TOUCH_HELP: Array<{ title: string; rows: Array<{ icon?: TouchIcon; what: string; how: string }> }> = [
  {
    title: 'Touch screen',
    rows: [
      { what: 'Move', how: 'Left thumb, anywhere in the lower left. Push past the ring to run.' },
      { what: 'Look around', how: 'Drag anywhere else. Dragging from the fire or aim button turns the view too.' },
      { icon: 'weapon', what: 'Weapons', how: 'Tap for the next one, swipe sideways for the previous or next, hold to put it away.' },
      { icon: 'map', what: 'Map', how: 'Tap to set a waypoint, drag to pan, pinch to zoom.' },
      { icon: 'turn', what: 'Phone upright', how: 'Turn it sideways to play. If the screen will not rotate, Settings › Phone held upright turns the game instead.' },
    ],
  },
  { title: 'Touch · on foot', rows: ON_FOOT.map((b) => ({ icon: b.icon, what: b.label, how: b.kind === 'toggle' ? 'Tap on, tap off.' : 'Hold.' })) },
  { title: 'Touch · driving', rows: [{ what: 'Steer', how: 'Left thumb, sideways.' }, ...DRIVING.map((b) => ({ icon: b.icon, what: b.label, how: 'Hold.' }))] },
];

function TouchHelp() {
  return (
    <>
      {TOUCH_HELP.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          {g.rows.map((r) => (
            <div class="setting-row touch-help" key={r.what}>
              <label>
                <span class={r.icon ? 'key icon' : 'key icon blank'}>{r.icon ? <Icon name={r.icon} /> : null}</span>
                {r.what}
              </label>
              <span class="how">{r.how}</span>
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

export function ControlsScreen({ env }: { env: UiEnv }) {
  const input = env.input;
  const [capture, setCapture] = useState<Action | null>(null);
  const [, force] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useMenuNav(root);

  useEffect(() => {
    if (!capture) return;
    env.ui.capturingKey = true;
    const assign = (code: string) => {
      const rest = input.keys[capture].filter((c) => c !== code);
      input.keys[capture] = [code, ...rest.slice(1)];
      saveBindings(input);
      setCapture(null);
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') setCapture(null);
      else assign(e.code);
    };
    const onMouse = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      assign(`Mouse${e.button}`);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouse, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouse, true);
      // Release on the next frame so the Esc that cancelled capture does not also close the screen.
      requestAnimationFrame(() => (env.ui.capturingKey = false));
    };
  }, [capture]);

  return (
    <div class="screen screen-dim" data-screen="controls" ref={root}>
      <div class="screen-header">
        <div class="brand">
          ISLA <span>SANTOS</span>
        </div>
        <div class="map-title">Controls</div>
        <BackButton env={env} />
      </div>
      <div class="settings panel controls">
        {env.ui.touch.value && <TouchHelp />}
        {ACTION_GROUPS.map((g) => (
          <section key={g.title}>
            <h3>{g.title}</h3>
            {g.actions.map((a) => {
              const keys = input.keys[a];
              const pad = input.pad[a] ?? [];
              return (
                <div class="setting-row binding" key={a}>
                  <label>{ACTION_LABELS[a]}</label>
                  <div class="binding-keys">
                    <button class="bind" aria-label={`Rebind ${ACTION_LABELS[a]}`} onClick={() => setCapture(a)}>
                      {capture === a ? 'Press a key…' : keys.length ? keys.map((k) => <span class="key" key={k}>{keyLabel(k)}</span>) : '—'}
                    </button>
                    {pad.length > 0 && (
                      <span class="pad" title="Controller">
                        {pad.map((b) => (
                          <span class="key pad-key" key={b}>
                            {PAD_LABELS[b] ?? b}
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <div class="footer-hints">
        <span>
          <span class="key">Esc</span>Back
        </span>
        <span>Select a binding, then press the new key or mouse button</span>
        <button
          class="btn"
          onClick={() => {
            input.keys = structuredClone(DEFAULT_KEYS);
            saveBindings(input);
            force((n) => n + 1);
          }}
        >
          Reset bindings
        </button>
      </div>
    </div>
  );
}
