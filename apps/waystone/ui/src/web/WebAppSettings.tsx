// Settings, "This app": the web app's own state. Installed or in a tab, ready offline or not, how
// many threads llama.cpp may use, which version runs, updates, and whether the browser keeps
// Waystone's data when space runs low. Only in the web build (SettingsPage loads it lazily).

import { useEffect, useState } from 'react';
import { formatBytes, formatDateTime } from '../lib/format';
import { useApp } from '../state/app';
import { Section } from '../features/shell/Chrome';
import { isStandalone, safariOnIos } from './platform';
import { applyUpdate, checkForUpdate, refreshWorkerStatus, usePwa } from './pwa';

interface StorageState {
  usage: number | null;
  quota: number | null;
  persisted: boolean | null;
}

async function readStorage(): Promise<StorageState> {
  try {
    const estimate = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null;
    return { usage: estimate.usage ?? null, quota: estimate.quota ?? null, persisted };
  } catch {
    return { usage: null, quota: null, persisted: null };
  }
}

function offlineLine(supported: boolean, registered: boolean, stored: number, total: number, error: string | null): string {
  if (!supported) return 'Not in this browser: it does not allow this site a service worker, so the app needs the network to open.';
  if (error) return `Not yet: the service worker could not be registered (${error}).`;
  if (!registered || total === 0) return 'Not yet: the app is still storing itself on this device.';
  if (stored < total) return `Storing this version: ${stored} of ${total} files so far.`;
  return 'Yes: this version is stored on this device and opens without a network. Models are stored separately and stay through updates.';
}

export default function WebAppSettings() {
  const offlineMode = useApp((state) => state.status?.offline ?? false);
  const pwa = usePwa((state) => state);
  const [storage, setStorage] = useState<StorageState | null>(null);
  const [asking, setAsking] = useState(false);
  const [persistNote, setPersistNote] = useState<string | null>(null);
  const standalone = isStandalone();
  const ios = safariOnIos(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  const build = import.meta.env.VITE_WAYSTONE_BUILD as string | undefined;

  useEffect(() => {
    void readStorage().then(setStorage);
    void refreshWorkerStatus();
  }, []);

  const keepData = async () => {
    setAsking(true);
    try {
      const granted = navigator.storage.persist ? await navigator.storage.persist() : false;
      setPersistNote(granted ? 'The browser agreed to keep Waystone’s data.' : 'The browser did not agree. Browsers decide this themselves; installing the app to the Home Screen usually helps.');
      setStorage(await readStorage());
    } finally {
      setAsking(false);
    }
  };

  const worker = pwa.worker;
  return (
    <Section title="This app">
      <dl className="facts">
        <dt>Opened</dt>
        <dd>{standalone ? 'From the Home Screen, as an installed app.' : ios ? 'In a Safari tab. Add it to the Home Screen from the Share button to install it.' : 'In a browser tab.'}</dd>
        <dt>Works offline</dt>
        <dd>{offlineLine(pwa.supported, pwa.registered, worker?.stored ?? 0, worker?.total ?? 0, pwa.registrationError)}</dd>
        <dt>Threads</dt>
        <dd>
          {window.crossOriginIsolated
            ? 'Several: the page is cross-origin isolated, so llama.cpp can share the work between threads.'
            : pwa.controlled
              ? 'One: this browser did not isolate the page, so llama.cpp runs on a single thread.'
              : 'One for now: the next time the app opens through its service worker, it can use several.'}
        </dd>
        <dt>Version</dt>
        <dd>
          Waystone {import.meta.env.VITE_WAYSTONE_VERSION}
          {build ? ` (${build})` : ''}
          {worker ? <span className="facts__sub mono">stored as {worker.version}, {worker.wasm === 'compat' ? 'compat' : 'main'} llama.cpp build</span> : null}
        </dd>
        <dt>Storage</dt>
        <dd>
          {storage === null
            ? 'Reading…'
            : storage.usage !== null && storage.quota !== null
              ? `${formatBytes(storage.usage)} used of the ${formatBytes(storage.quota)} this browser allows Waystone.`
              : 'The browser does not say how much Waystone may store.'}{' '}
          {storage?.persisted === true ? 'The browser keeps this data even when space runs low.' : storage?.persisted === false ? 'The browser may clear it when space runs low.' : ''}
        </dd>
      </dl>

      <div className="setting">
        <div className="setting__text">
          <div className="setting__title">Updates</div>
          <div className="setting__desc" aria-live="polite">
            {pwa.updateReady
              ? (pwa.applyError ?? 'A new version is ready. Reloading switches to it; conversations and models stay.')
              : offlineMode
                ? 'Offline mode is on, so Waystone does not check for updates.'
                : pwa.checkError
                  ? pwa.checkError
                  : pwa.lastCheck
                    ? `Checked ${formatDateTime(pwa.lastCheck)}. New versions install in the background and wait until you reload.`
                    : 'New versions install in the background and wait until you reload.'}
          </div>
        </div>
        <div className="setting__control">
          {pwa.updateReady ? (
            <button type="button" className="btn btn--sm btn--primary" onClick={applyUpdate} disabled={pwa.applying}>
              {pwa.applying ? 'Reloading…' : 'Reload now'}
            </button>
          ) : (
            <button type="button" className="btn btn--sm" onClick={() => void checkForUpdate()} disabled={!pwa.registered || pwa.checking || offlineMode}>
              {pwa.checking ? 'Checking…' : 'Check for updates'}
            </button>
          )}
        </div>
      </div>

      {storage?.persisted === false && (
        <div className="setting">
          <div className="setting__text">
            <div className="setting__title">Keep Waystone’s data</div>
            <div className="setting__desc" aria-live="polite">
              {persistNote ?? 'Asks the browser not to clear conversations and models when the device runs short of space. Safari may also delete a website’s data after seven days of browsing without a visit; an app on the Home Screen counts only the days it is used.'}
            </div>
          </div>
          <div className="setting__control">
            <button type="button" className="btn btn--sm" onClick={() => void keepData()} disabled={asking}>
              {asking ? 'Asking…' : 'Ask to keep it'}
            </button>
          </div>
        </div>
      )}
    </Section>
  );
}
