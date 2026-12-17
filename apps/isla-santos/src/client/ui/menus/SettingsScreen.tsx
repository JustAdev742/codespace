import { useRef, useState } from 'preact/hooks';
import { QUALITY_PROFILES, type QualityLevel, type UserSettings } from '../../core/settings';
import type { UiEnv } from '../env';
import { BackButton } from './BackButton';
import { useMenuNav } from './nav';

type NumKey = { [K in keyof UserSettings]: UserSettings[K] extends number ? K : never }[keyof UserSettings];
type BoolKey = { [K in keyof UserSettings]: UserSettings[K] extends boolean ? K : never }[keyof UserSettings];

interface SegRow<K extends keyof UserSettings> {
  kind: 'seg';
  key: K;
  label: string;
  hint?: string;
  options: Array<{ value: UserSettings[K]; label: string }>;
}
interface RangeRow {
  kind: 'range';
  key: NumKey;
  label: string;
  hint?: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}
interface ToggleRow {
  kind: 'toggle';
  key: BoolKey;
  label: string;
  hint?: string;
}
type Row = SegRow<'quality'> | SegRow<'units'> | SegRow<'touchControls'> | SegRow<'uprightPhone'> | RangeRow | ToggleRow;

interface Tab {
  id: string;
  label: string;
  rows: Row[];
  /** Hidden until the system that honours these settings exists (no dead controls). */
  available?: (env: UiEnv) => boolean;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

const TABS: Tab[] = [
  {
    id: 'graphics',
    label: 'Graphics',
    rows: [
      {
        kind: 'seg',
        key: 'quality',
        label: 'Quality preset',
        hint: 'Resolution, shadows and post-processing change immediately. Crowd, traffic and vegetation density apply on the next load.',
        options: (['low', 'medium', 'high', 'ultra'] as QualityLevel[]).map((q) => ({ value: q, label: q })),
      },
    ],
  },
  {
    id: 'camera',
    label: 'Camera & Mouse',
    rows: [
      { kind: 'range', key: 'fov', label: 'Field of view', hint: 'Vertical, in degrees.', min: 55, max: 100, step: 1, format: (v) => `${v}°` },
      { kind: 'range', key: 'mouseSensitivity', label: 'Mouse sensitivity', min: 0.2, max: 3, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
      { kind: 'toggle', key: 'invertY', label: 'Invert look', hint: 'Mouse and right stick vertical axis.' },
    ],
  },
  {
    id: 'audio',
    label: 'Audio',
    available: (env) => env.engine.systems.some((s) => s.name === 'audio'),
    rows: [
      { kind: 'range', key: 'masterVolume', label: 'Master volume', min: 0, max: 1, step: 0.05, format: pct },
      { kind: 'range', key: 'sfxVolume', label: 'Effects & ambience', hint: 'Vehicles, weapons, the city around you and interface sounds.', min: 0, max: 1, step: 0.05, format: pct },
    ],
  },
  {
    id: 'interface',
    label: 'Interface',
    rows: [
      { kind: 'seg', key: 'units', label: 'Speed units', options: [{ value: 'metric', label: 'km/h' }, { value: 'imperial', label: 'mph' }] },
      { kind: 'toggle', key: 'subtitles', label: 'Subtitles', hint: 'Dialogue captions with speaker names.' },
      { kind: 'toggle', key: 'showFps', label: 'Frame rate counter' },
    ],
  },
  {
    id: 'touch',
    label: 'Touch',
    // Only where there is a touch screen to use them on.
    available: (env) => env.ui.touch.value || (typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0),
    rows: [
      { kind: 'range', key: 'touchSensitivity', label: 'Look sensitivity', hint: 'How far a dragged finger turns the camera.', min: 0.3, max: 3, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
      {
        kind: 'seg',
        key: 'touchControls',
        label: 'On-screen controls',
        hint: 'Auto shows them while you play with a finger and hides them for a keyboard or a controller.',
        options: [{ value: 'auto', label: 'Auto' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }],
      },
      {
        kind: 'seg',
        key: 'uprightPhone',
        label: 'Phone held upright',
        hint: 'Auto asks you to turn the phone. If its screen will not rotate, choose the side its top is on and the game turns instead; or play upright.',
        options: [{ value: 'auto', label: 'Auto' }, { value: 'left', label: 'Top left' }, { value: 'right', label: 'Top right' }, { value: 'upright', label: 'Upright' }],
      },
    ],
  },
];

function QualityDetails({ level }: { level: QualityLevel }) {
  const q = QUALITY_PROFILES[level];
  const facts: Array<[string, string]> = [
    ['Render scale', `${Math.round(q.renderScale * 100)}%`],
    ['Shadows', q.shadows.enabled ? `${q.shadows.mapSize}px · ${q.shadows.cascades} cascade${q.shadows.cascades > 1 ? 's' : ''} · ${q.shadows.distance} m` : 'Off'],
    ['View distance', `${(q.viewDistance / 1000).toFixed(1)} km`],
    ['Ambient occlusion', q.ambientOcclusion === 'off' ? 'Off' : q.ambientOcclusion],
    ['Pedestrians / traffic', `${q.pedestrianBudget} / ${q.trafficBudget}`],
  ];
  return (
    <div class="quality-details">
      {facts.map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <b>{v}</b>
        </div>
      ))}
    </div>
  );
}

export function SettingsScreen({ env }: { env: UiEnv }) {
  const tabs = TABS.filter((t) => !t.available || t.available(env));
  const [tab, setTab] = useState(tabs[0]!.id);
  const [, force] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useMenuNav(root, [tab]);
  const values = env.settings.values;
  const set = <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => {
    env.settings.set(key, value);
    if (key === 'quality') env.applyQuality();
    force((n) => n + 1);
  };
  const current = tabs.find((t) => t.id === tab) ?? tabs[0]!;

  return (
    <div class="screen screen-dim" data-screen="settings" ref={root}>
      <div class="screen-header">
        <div class="brand">
          ISLA <span>SANTOS</span>
        </div>
        <div class="tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} class="tab" role="tab" aria-selected={t.id === current.id} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <BackButton env={env} />
      </div>
      <div class="settings panel" role="tabpanel" aria-label={current.label}>
        {current.rows.map((row) => (
          <div class="setting-row" key={row.key}>
            <label id={`set-${row.key}`}>
              {row.label}
              {row.hint && <span class="hint">{row.hint}</span>}
            </label>
            {row.kind === 'seg' && (
              <div class="seg" role="group" aria-labelledby={`set-${row.key}`}>
                {row.options.map((o) => (
                  <button key={String(o.value)} aria-pressed={values[row.key] === o.value} onClick={() => set(row.key, o.value as never)}>
                    {o.label}
                  </button>
                ))}
              </div>
            )}
            {row.kind === 'range' && (
              <div class="range">
                <input type="range" min={row.min} max={row.max} step={row.step} value={values[row.key]} aria-labelledby={`set-${row.key}`} onInput={(e) => set(row.key, Number((e.target as HTMLInputElement).value))} />
                <output>{row.format(values[row.key])}</output>
              </div>
            )}
            {row.kind === 'toggle' && (
              <div class="seg" role="group" aria-labelledby={`set-${row.key}`}>
                <button aria-pressed={!values[row.key]} onClick={() => set(row.key, false)}>
                  Off
                </button>
                <button aria-pressed={values[row.key]} onClick={() => set(row.key, true)}>
                  On
                </button>
              </div>
            )}
          </div>
        ))}
        {current.id === 'graphics' && <QualityDetails level={values.quality} />}
        {current.id === 'camera' && (
          <div class="setting-row">
            <label>
              Key bindings
              <span class="hint">Rebind keyboard and mouse controls.</span>
            </label>
            <button class="btn" onClick={() => env.ui.open('controls')}>
              Open controls
            </button>
          </div>
        )}
      </div>
      <div class="footer-hints">
        <span>
          <span class="key">Esc</span>Back
        </span>
        <span>
          <span class="key">↑</span>
          <span class="key">↓</span>Navigate
        </span>
        <button class="btn" onClick={() => { env.settings.reset(); env.applyQuality(); force((n) => n + 1); }}>
          Reset to defaults
        </button>
      </div>
    </div>
  );
}
