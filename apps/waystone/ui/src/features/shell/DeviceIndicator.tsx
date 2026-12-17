// The "On this device" indicator: always in the chrome, quiet by default. It changes
// visibly while a model file is being downloaded (the only time Waystone uses the network),
// says when offline mode is on, and shows which models are in memory.

import { ArrowDownToLine, HardDrive, Unplug, WifiOff } from 'lucide-react';
import { useMemo, useState } from 'react';
import { IN_BROWSER } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { DownloadProgress, LoadedInfo, ModelView, Status } from '../../api/types';
import { Popover, Sheet, type TriggerProps } from '../../components/overlay';
import { Progress, Switch } from '../../components/ui';
import { formatDuration, formatMb, heldMb } from '../../lib/format';
import { useLayout } from '../../lib/hooks';
import { linkProps } from '../../lib/router';
import { refreshModels, refreshStatus, toastError, updateSettings, useApp, useInBrowser } from '../../state/app';
import { StoneGlyph } from '../chat/Trail';
import { downloadFraction, downloadLine, isActiveDownload } from '../models/parts';

function totalFraction(downloads: DownloadProgress[]): number | null {
  let received = 0;
  let total = 0;
  for (const progress of downloads) {
    if (progress.total <= 0) return null;
    received += progress.received;
    total += progress.total;
  }
  return total > 0 ? Math.min(1, received / total) : null;
}

function loadedSummary(loaded: LoadedInfo[], models: ModelView[] | null): { text: string; first: ModelView | null } | null {
  const chat = loaded.filter((info) => !info.embedding);
  if (chat.length === 0) return null;
  const memory = chat.reduce((sum, info) => sum + (heldMb(info) ?? info.estimate_mb), 0);
  const first = models?.find((model) => model.id === chat[0]!.model_id) ?? null;
  const name = chat.length === 1 ? (first?.name ?? 'One model') : `${chat.length} models`;
  return { text: `${name} · ${formatMb(memory)}`, first };
}

function DeviceDetails({ status, downloads, models, connected, onNavigate }: { status: Status; downloads: DownloadProgress[]; models: ModelView[] | null; connected: boolean; onNavigate: () => void }) {
  const inBrowser = useInBrowser();
  const apis = useApp((state) => state.apis);
  // Fixed at build time, so the desktop build carries none of the web app's wording.
  const web = IN_BROWSER && inBrowser;
  const [busy, setBusy] = useState<string | null>(null);
  const name = (id: string) => models?.find((model) => model.id === id)?.name ?? id;
  const unload = async (id: string) => {
    setBusy(id);
    try {
      await ep.unloadModel(id);
      await Promise.all([refreshStatus().catch(() => undefined), refreshModels()]);
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(null);
    }
  };
  const cancel = async (id: string) => {
    try {
      await ep.cancelInstall(id);
    } catch (error) {
      toastError(error);
    }
  };
  const link = (path: string) => {
    const props = linkProps(path);
    return {
      href: props.href,
      onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
        props.onClick(event);
        onNavigate();
      },
    };
  };
  const hw = status.hardware;
  // The web app knows only its own budget (Safari does not report the device's memory), so the
  // meter shows how much of that budget the loaded models hold.
  const held = status.loaded.reduce((sum, info) => sum + (heldMb(info) ?? info.estimate_mb), 0);
  const used = web ? (hw.ram_available_mb > 0 ? held / hw.ram_available_mb : 0) : hw.ram_total_mb > 0 ? 1 - hw.ram_available_mb / hw.ram_total_mb : 0;
  const ramLine = web ? `${formatMb(held)} of the ${formatMb(hw.ram_available_mb)} a model may use in this browser` : `${formatMb(hw.ram_available_mb)} of ${formatMb(hw.ram_total_mb)} free on this device`;
  const ramLabel = web ? `Models hold ${ramLine}` : `${formatMb(hw.ram_total_mb - hw.ram_available_mb)} of ${formatMb(hw.ram_total_mb)} of this device's memory is in use`;

  return (
    <div className="devicepanel">
      <p className="devicepanel__lead">
        {apis.length === 0
          ? 'Every answer is generated on this device. Waystone has no remote inference path.'
          : `Answers are generated on this device, except in a conversation you set to use a service you added (${apis.map((api) => api.host).join(', ')}).`}
      </p>

      {!connected && (
        <div className="notice notice--caution" role="status">
          <Unplug className="icon" aria-hidden />
          <div>The live connection to Waystone dropped. Reconnecting; what you see may be a few seconds old.</div>
        </div>
      )}

      <section aria-labelledby="dp-net">
        <h3 id="dp-net" className="devicepanel__h">
          Network
        </h3>
        {downloads.length === 0 ? (
          <p className="devicepanel__text">
            {web
              ? status.offline
                ? 'Offline mode is on. Waystone downloads nothing and does not check for app updates.'
                : 'Nothing is being downloaded. Apart from loading and updating the app from its own site, Waystone only uses the network for model downloads that you start.'
              : status.offline
                ? 'Offline mode is on. Waystone makes no network requests at all.'
                : 'Nothing is being downloaded. Waystone only uses the network for model downloads that you start.'}
          </p>
        ) : (
          <ul className="devicepanel__list">
            {downloads.map((progress) => (
              <li key={progress.model_id} className="devicepanel__download">
                <div className="row row--between">
                  <span>
                    <strong>{name(progress.model_id)}</strong> from huggingface.co
                  </span>
                  <button type="button" className="btn btn--sm" onClick={() => void cancel(progress.model_id)} disabled={progress.state === 'verifying'}>
                    Cancel
                  </button>
                </div>
                <Progress value={progress.state === 'verifying' ? null : downloadFraction(progress)} label={`Downloading ${name(progress.model_id)}`} />
                <span className="devicepanel__meta num">{downloadLine(progress)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="setting setting--tight">
          <div className="setting__text">
            <div className="setting__title" id="dp-offline">
              Offline mode
            </div>
            <div className="setting__desc">{web ? 'Block model downloads and update checks.' : 'Block every network request, model downloads included.'}</div>
          </div>
          <Switch checked={status.offline} onChange={(next) => void updateSettings({ offline: next }).catch(toastError)} labelledBy="dp-offline" />
        </div>
      </section>

      <section aria-labelledby="dp-mem">
        <h3 id="dp-mem" className="devicepanel__h">
          In memory
        </h3>
        {status.loaded.length === 0 ? (
          <p className="devicepanel__text">No model is loaded. One is loaded when you send a message.</p>
        ) : (
          <ul className="devicepanel__list">
            {status.loaded.map((info) => {
              const model = models?.find((m) => m.id === info.model_id);
              return (
                <li key={info.model_id} className="devicepanel__loaded">
                  <StoneGlyph tier={model?.tier ?? 'pebble'} />
                  <div className="grow">
                    <div>
                      <strong>{model?.name ?? info.model_id}</strong>
                      {info.embedding && <span className="muted"> · search index</span>}
                    </div>
                    <div className="devicepanel__meta num">
                      {formatMb(heldMb(info) ?? info.estimate_mb)} in memory · {info.busy ? 'working now' : info.idle_s < 5 ? 'just used' : `idle for ${formatDuration(info.idle_s * 1000)}`}
                    </div>
                  </div>
                  <button type="button" className="btn btn--sm" onClick={() => void unload(info.model_id)} disabled={info.busy || busy === info.model_id}>
                    Unload
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="devicepanel__ram">
          <div className="meter" role="img" aria-label={ramLabel}>
            <div className="meter__fill" style={{ transform: `scaleX(${Math.min(1, Math.max(0, used))})` }} />
          </div>
          <span className="devicepanel__meta num">{ramLine}</span>
        </div>
      </section>

      <div className="devicepanel__links">
        <a {...link('/models')}>Models</a>
        <a {...link('/privacy')}>Privacy and the network ledger</a>
      </div>
    </div>
  );
}

export function DeviceIndicator() {
  const layout = useLayout();
  const status = useApp((state) => state.status);
  const downloadMap = useApp((state) => state.downloads);
  const models = useApp((state) => state.models);
  const connected = useApp((state) => state.eventsConnected);
  const [sheet, setSheet] = useState(false);
  const downloads = useMemo(() => Object.values(downloadMap).filter(isActiveDownload), [downloadMap]);
  if (!status) return null;

  const phone = layout === 'phone';
  const loaded = loadedSummary(status.loaded, models);
  let tone: 'calm' | 'down' | 'offline' | 'lost' = 'calm';
  let label = phone ? 'On device' : 'On this device';
  let icon = <HardDrive className="icon icon--sm" aria-hidden />;
  let fraction: number | null = null;
  if (downloads.length > 0) {
    tone = 'down';
    fraction = totalFraction(downloads);
    const percent = fraction !== null ? ` ${Math.round(fraction * 100)}%` : '';
    const verifying = downloads.every((progress) => progress.state === 'verifying');
    label = verifying ? 'Checking the download' : phone ? `Downloading…${percent}` : `Downloading from huggingface.co…${percent}`;
    icon = <ArrowDownToLine className="icon icon--sm" aria-hidden />;
  } else if (!connected) {
    tone = 'lost';
    label = phone ? 'Reconnecting' : 'Reconnecting to Waystone';
    icon = <Unplug className="icon icon--sm" aria-hidden />;
  } else if (status.offline) {
    tone = 'offline';
    label = phone ? 'Offline' : 'On this device · offline mode';
    icon = <WifiOff className="icon icon--sm" aria-hidden />;
  }

  const spoken = [label.replace('…', ''), loaded ? `In memory: ${loaded.text.replace(' · ', ', ')}` : 'No model in memory'].join('. ');
  const pill = (props: Partial<TriggerProps> & { onClick: () => void }) => (
    <button type="button" className={`device device--${tone}`} {...props} aria-label={`${spoken}. Show device details`}>
      {icon}
      <span className="device__label num">{label}</span>
      {loaded && !phone && tone !== 'down' && (
        <span className="device__loaded num">
          {loaded.first && <StoneGlyph tier={loaded.first.tier} scale={0.8} />}
          {loaded.text}
        </span>
      )}
      {tone === 'down' && <span className="device__bar" style={{ transform: `scaleX(${fraction ?? 1})` }} data-unknown={fraction === null || undefined} aria-hidden />}
    </button>
  );

  const details = (close: () => void) => <DeviceDetails status={status} downloads={downloads} models={models} connected={connected} onNavigate={close} />;

  if (phone) {
    return (
      <>
        {pill({ onClick: () => setSheet(true), 'aria-haspopup': 'dialog', 'aria-expanded': sheet })}
        <Sheet open={sheet} onClose={() => setSheet(false)} title="On this device" side="bottom">
          {details(() => setSheet(false))}
        </Sheet>
      </>
    );
  }
  return (
    <Popover label="On this device" align="end" className="popover--device" trigger={(props) => pill(props)}>
      {(close) => (
        <>
          <h2 className="devicepanel__title">On this device</h2>
          {details(close)}
        </>
      )}
    </Popover>
  );
}
