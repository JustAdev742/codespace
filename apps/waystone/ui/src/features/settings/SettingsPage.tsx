// Settings: every setting the server has, each with what it does in plain words.

import { lazy, Suspense, useEffect, useId, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import { errorMessage, IN_BROWSER } from '../../api/client';
import type { Mode, Settings, Theme } from '../../api/types';
import { ErrorNote, Segmented, ToggleRow } from '../../components/ui';
import { formatMb } from '../../lib/format';
import { linkProps } from '../../lib/router';
import { webGpuState } from '../../lib/webgpu';
import { toastError, updateSettings, useApp, useCapability, useInBrowser } from '../../state/app';
import { Page, Section } from '../shell/Chrome';

// The web app's own section (installed or not, offline copy, updates, storage). Not in the
// desktop bundle: an `if` on the build-time constant lets the bundler drop the import.
let WebAppSettings: LazyExoticComponent<ComponentType> | null = null;
if (IN_BROWSER) WebAppSettings = lazy(() => import('../../web/WebAppSettings'));

function change(patch: Partial<Settings>): void {
  updateSettings(patch).catch(toastError);
}

const MODE_TEXT: Record<Mode, string> = {
  speed: 'Speed prefers the smallest model and the fewest attempts. Answers come quickest and are wrong more often on hard tasks.',
  balanced: 'Balanced starts with the smallest model that is likely to succeed and steps up a size when a check fails.',
  max: 'Max starts higher in the family, lets models reason longer and allows more attempts. It is the slowest.',
};

/** The web app has no cascade: the mode picks the one model that answers. */
const MODE_TEXT_WEB: Record<Mode, string> = {
  speed: 'Speed uses the smallest installed model. Answers come quickest.',
  balanced: 'Balanced uses the largest installed model that fits comfortably in memory.',
  max: 'Max uses the largest installed model that fits at all and lets it reason before it answers. It is the slowest.',
};

/** A row with a label and explanation on the left and any control on the right. */
function Row({ title, children, control, stacked }: { title: string; children?: ReactNode; control: () => ReactNode; stacked?: boolean }) {
  return (
    <div className={`setting${stacked ? ' setting--stacked' : ''}`}>
      <div className="setting__text">
        <div className="setting__title">{title}</div>
        {children && <div className="setting__desc">{children}</div>}
      </div>
      <div className="setting__control">{control()}</div>
    </div>
  );
}

/** A number that may also be left to Waystone (null). Saved when the button is pressed. */
function NumberRow({
  title,
  children,
  value,
  field,
  min,
  max,
  step = 1,
  unit,
  autoLabel,
}: {
  title: string;
  children: ReactNode;
  value: number | null;
  field: 'ctx_tokens' | 'model_memory_mb' | 'threads' | 'idle_unload_minutes';
  min: number;
  max?: number;
  step?: number;
  unit: string;
  /** What an empty box means. Omit when the setting always has a number. */
  autoLabel?: string;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const descId = useId();
  useEffect(() => {
    setText(value === null ? '' : String(value));
  }, [value]);

  const trimmed = text.trim();
  const parsed = trimmed === '' ? null : Number(trimmed);
  const invalid = parsed !== null && (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min || (max !== undefined && parsed > max));
  const empty = parsed === null && !autoLabel;
  const changed = parsed !== value;

  const save = async (next: number | null) => {
    setBusy(true);
    setError(null);
    try {
      await updateSettings({ [field]: next } as Partial<Settings>);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="setting setting--stacked">
      <div className="setting__text">
        <label className="setting__title" htmlFor={inputId}>
          {title}
        </label>
        <div className="setting__desc" id={descId}>
          {children}
        </div>
      </div>
      <form
        className="setting__control setting__number"
        onSubmit={(event) => {
          event.preventDefault();
          if (!invalid && !empty && changed) void save(parsed);
        }}
      >
        <input
          id={inputId}
          className="input num"
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={text}
          placeholder={autoLabel}
          aria-describedby={descId}
          aria-invalid={invalid || undefined}
          onChange={(event) => setText(event.target.value)}
        />
        <span className="setting__unit">{unit}</span>
        <button type="submit" className="btn btn--sm" disabled={busy || invalid || empty || !changed}>
          Save
        </button>
        {autoLabel && value !== null && (
          <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => void save(null)}>
            {autoLabel}
          </button>
        )}
      </form>
      {invalid && (
        <p className="field__error" role="alert">
          Enter a whole number{max !== undefined ? ` from ${min} to ${max}` : ` of ${min} or more`}.
        </p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

export default function SettingsPage() {
  const status = useApp((state) => state.status);
  const inBrowser = useInBrowser();
  // Fixed at build time, so the desktop build carries none of the web app's wording.
  const web = IN_BROWSER && inBrowser;
  const canRunCode = useCapability('run_code');
  if (!status) return null;
  const settings = status.settings;
  const hardware = status.hardware;
  const hasGpu = hardware.gpus.length > 0;
  const webgpu = web ? webGpuState(typeof navigator !== 'undefined' ? navigator : undefined) : 'none';
  const isolated = typeof window !== 'undefined' && window.crossOriginIsolated;

  return (
    <Page title="Settings" intro={<p>These apply to this copy of Waystone on this device. They are stored in its local database and nowhere else.</p>}>
      <Section title="Answering">
        <Row
          stacked
          title="Default mode"
          control={() => (
              <Segmented<Mode>
                label="Default mode"
                value={settings.mode}
                onChange={(mode) => change({ mode })}
                options={[
                  { value: 'speed', label: 'Speed' },
                  { value: 'balanced', label: 'Balanced' },
                  { value: 'max', label: 'Max' },
                ]}
              />
          )}
        >
          {(web ? MODE_TEXT_WEB : MODE_TEXT)[settings.mode]} You can choose another mode for a single message in the composer.
        </Row>
        {canRunCode ? (
          <ToggleRow title="Run code to check it" checked={settings.run_checks} onChange={(run_checks) => change({ run_checks })}>
            Lets Waystone run code that a model wrote, in the sandbox, to see whether it works before showing it. When this is off, code is shown unchecked. {status.sandbox.description}
          </ToggleRow>
        ) : (
          <ToggleRow title="Run code to check it" checked={false} onChange={() => undefined} disabled>
            Needs the desktop app, which runs code a model wrote in a sandbox to see whether it works. Here code is shown unchecked.
          </ToggleRow>
        )}
        <ToggleRow title="Use saved memories" checked={settings.memory_enabled} onChange={(memory_enabled) => change({ memory_enabled })}>
          Gives the model the notes you saved in{' '}
          <a className="linkbtn" {...linkProps('/memory')}>
            Memory
          </a>{' '}
          with each request. Switching this off keeps the notes and stops using them.
        </ToggleRow>
        <ToggleRow title="Show the model's reasoning" checked={settings.show_reasoning} onChange={(show_reasoning) => change({ show_reasoning })}>
          Some models reason before they answer. With this on, that reasoning is open above each answer; with it off, it is folded away and one click opens it.
        </ToggleRow>
      </Section>

      <Section title="Appearance">
        <Row
          stacked
          title="Theme"
          control={() => (
              <Segmented<Theme>
                label="Theme"
                value={settings.theme}
                onChange={(theme) => change({ theme })}
                options={[
                  { value: 'system', label: 'System' },
                  { value: 'light', label: 'Limestone' },
                  { value: 'dark', label: 'Basalt' },
                ]}
              />
          )}
        >
          Limestone is the light theme and Basalt the dark one. System follows this device's setting.
        </Row>
      </Section>

      <Section title="Network">
        <ToggleRow title="Offline mode" checked={settings.offline} onChange={(offline) => change({ offline })}>
          {web
            ? 'Blocks model downloads and stops Waystone checking for app updates. Answering never uses the network either way. Your browser may still ask this site for a newer version of the app when you open it. The '
            : 'Blocks every network request Waystone could make, including model downloads. Answering never uses the network either way. The '}
          <a className="linkbtn" {...linkProps('/privacy')}>
            Privacy
          </a>{' '}
          page lists every {web ? 'download' : 'request'} that was made.
        </ToggleRow>
      </Section>

      <Section title="Performance">
        {web ? (
          <ToggleRow title="Use the graphics processor" checked={settings.use_gpu} onChange={(use_gpu) => change({ use_gpu })}>
            Lets the engine use the graphics processor through WebGPU.{' '}
            {webgpu === 'usable'
              ? 'This browser offers WebGPU; where the engine cannot use it, models run on the processor.'
              : webgpu === 'webkit'
                ? 'The engine cannot use WebGPU in WebKit browsers such as Safari yet, so this changes nothing here.'
                : 'This browser offers no WebGPU, so this changes nothing here.'}
          </ToggleRow>
        ) : (
          <ToggleRow title="Use the graphics processor" checked={settings.use_gpu} onChange={(use_gpu) => change({ use_gpu })}>
            Runs models on the graphics processor when there is one, which is usually much faster. {hasGpu ? '' : 'No graphics processor was found on this device, so this changes nothing here.'}
          </ToggleRow>
        )}
        {!web && (
          <ToggleRow title="Prefer smaller models on battery" checked={settings.battery_aware} onChange={(battery_aware) => change({ battery_aware })}>
            On battery power the router leans towards smaller models, which use less energy. {hardware.battery ? '' : 'This device does not report a battery.'}
          </ToggleRow>
        )}
        <NumberRow title="Free a model's memory after" field="idle_unload_minutes" value={settings.idle_unload_minutes} min={0} max={1440} unit="minutes without use">
          A loaded model answers at once; an unloaded one has to be read from storage first. 0 keeps models loaded until you unload them.
        </NumberRow>
        <NumberRow title="Memory for loaded models" field="model_memory_mb" value={settings.model_memory_mb} min={256} unit="MB" autoLabel="No cap" step={256}>
          {web
            ? `The most memory a model may use in this browser. ${
                settings.model_memory_mb === null
                  ? `Without a cap Waystone allows about ${formatMb(hardware.ram_available_mb)}${hardware.ram_total_mb > 0 ? `, half of the ${formatMb(hardware.ram_total_mb)} the browser reports` : ', because the browser does not say how much memory this device has'}. `
                  : ''
              }A model that needs more than the browser can give makes it close the page.`
            : `The most memory loaded models may use together. Without a cap Waystone uses what the device can spare; this device has ${formatMb(hardware.ram_total_mb)} in total.`}
        </NumberRow>
        <NumberRow title="Context window" field="ctx_tokens" value={settings.ctx_tokens} min={1024} unit="tokens" autoLabel="Model default" step={1024}>
          How much text a model can keep in view at once: the conversation, your documents and its answer. Larger windows use more memory. By default each model uses its own setting.
        </NumberRow>
        <NumberRow title="Processor threads" field="threads" value={settings.threads} min={1} max={Math.max(1, hardware.logical_cores)} unit="threads" autoLabel="Automatic">
          {web ? (
            isolated ? (
              `How many processor threads the engine uses. Automatic uses half of the ${hardware.logical_cores} this browser offers.`
            ) : (
              'How many processor threads the engine uses. This page is not cross-origin isolated yet, so the engine runs on one thread whatever this says.'
            )
          ) : (
            <>
              How many processor threads the engine uses. Automatic uses the performance cores; this device has {hardware.physical_cores} {hardware.physical_cores === 1 ? 'core' : 'cores'}
              {hardware.logical_cores !== hardware.physical_cores ? ` and ${hardware.logical_cores} threads` : ''}.
            </>
          )}
        </NumberRow>
      </Section>

      {WebAppSettings && (
        <Suspense fallback={null}>
          <WebAppSettings />
        </Suspense>
      )}

      <Section title="About this copy">
        <dl className="facts">
          <dt>Version</dt>
          <dd>Waystone {status.version}</dd>
          <dt>Engine</dt>
          <dd>
            {status.engine.runtime}
            {status.engine.found ? '' : ' (not found)'}
            {status.engine.path && <span className="facts__sub mono break">{status.engine.path}</span>}
          </dd>
          <dt>Data folder</dt>
          <dd className="mono break">{status.data_dir}</dd>
          <dt>Models folder</dt>
          <dd className="mono break">{status.models_dir}</dd>
          <dt>Sandbox</dt>
          <dd>{status.sandbox.description || status.sandbox.isolation}</dd>
        </dl>
        <Row
          title="First-run guide"
          control={() => (
            <button type="button" className="btn btn--sm" onClick={() => change({ onboarded: false })}>
              Show it again
            </button>
          )}
        >
          The introduction with this device's summary and the suggested models.
        </Row>
      </Section>
    </Page>
  );
}
