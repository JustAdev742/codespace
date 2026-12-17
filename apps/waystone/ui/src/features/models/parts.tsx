// Pieces shared by the first-run screen and the Models page: what is inside a model, how it
// fits this device, and the install control with live progress.

import { ArrowDownToLine, BadgeCheck, ExternalLink, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, IN_BROWSER } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { Assessment, DownloadProgress, Hardware, ModelView, Tier } from '../../api/types';
import { ConfirmDialog, Progress } from '../../components/ui';
import { formatBytes, formatMb, formatParams, formatTps, plural, shortBase } from '../../lib/format';
import { webGpuState } from '../../lib/webgpu';
import { refreshModels, useApp, useInBrowser } from '../../state/app';

export const TIERS: { tier: Exclude<Tier, 'tool'>; name: string; device: string; text: string }[] = [
  { tier: 'pebble', name: 'Pebble', device: 'Phone-class', text: 'The smallest and quickest. Tried first for most requests.' },
  { tier: 'cobble', name: 'Cobble', device: 'Laptop-class', text: 'More capable and still light. Takes over when a Pebble draft fails a check.' },
  { tier: 'boulder', name: 'Boulder', device: 'Desktop-class', text: 'For harder reasoning, longer documents and code.' },
  { tier: 'summit', name: 'Summit', device: 'Workstation-class', text: 'The largest models in the family, for devices with memory to spare.' },
];

export function tierName(tier: Tier): string {
  if (tier === 'tool') return 'Tool';
  return TIERS.find((entry) => entry.tier === tier)?.name ?? tier;
}

/** "Qwen3.5-2B by Alibaba Cloud, Apache-2.0": the open model that is really in the file. */
export function insideLine(model: Pick<ModelView, 'base' | 'publisher' | 'license'>): string {
  return `${shortBase(model.base)} by ${model.publisher}, ${model.license}`;
}

export function ModelInside({ model }: { model: ModelView }) {
  return (
    <span className="inside">
      <span className="inside__base">{shortBase(model.base)}</span> by {model.publisher} · {model.license}
    </span>
  );
}

/** Speed with its provenance: a number measured here is not the same as an estimate. */
export function speedLine(assessment: Assessment): string {
  if (!(assessment.est_tps > 0)) return 'Speed not known yet';
  return assessment.tps_is_measured ? `${formatTps(assessment.est_tps)}, measured on this device` : `About ${formatTps(assessment.est_tps)}, estimated`;
}

export function FitBadge({ assessment }: { assessment: Assessment }) {
  if (assessment.fit === 'good') return <span className="badge badge--lichen">Fits this device</span>;
  if (assessment.fit === 'tight') return <span className="badge badge--ochre">Tight fit</span>;
  return <span className="badge badge--danger">Too large for this device</span>;
}

export function VerifiedBadge({ model }: { model: ModelView }) {
  if (!model.installed) return null;
  if (model.verified) {
    return (
      <span className="badge badge--lichen" title="The file's SHA-256 matches the catalog entry.">
        <BadgeCheck className="icon" aria-hidden />
        Verified file
      </span>
    );
  }
  return (
    <span className="badge badge--ochre" title="Waystone has no checksum to compare this file with.">
      <ShieldAlert className="icon" aria-hidden />
      Added by you · unverified
    </span>
  );
}

export function useDownload(model: ModelView): DownloadProgress | null {
  const live = useApp((state) => state.downloads[model.id]);
  return live ?? model.download ?? null;
}

export function isActiveDownload(progress: DownloadProgress | null): boolean {
  return progress !== null && (progress.state === 'downloading' || progress.state === 'verifying');
}

export function downloadFraction(progress: DownloadProgress): number | null {
  return progress.total > 0 ? Math.min(1, progress.received / progress.total) : null;
}

export function downloadLine(progress: DownloadProgress): string {
  if (progress.state === 'verifying') return 'Checking the file against its checksum';
  const parts = [progress.total > 0 ? `${formatBytes(progress.received)} of ${formatBytes(progress.total)}` : formatBytes(progress.received)];
  if (progress.bytes_per_sec > 0) {
    parts.push(`${formatBytes(progress.bytes_per_sec)}/s`);
    if (progress.total > progress.received) {
      const seconds = (progress.total - progress.received) / progress.bytes_per_sec;
      parts.push(seconds < 90 ? 'about a minute left' : seconds < 5400 ? `about ${Math.round(seconds / 60)} min left` : `about ${Math.round(seconds / 3600)} h left`);
    }
  }
  return parts.join(' · ');
}

/** The web app's storage is what the browser allows this site: say how much, and what to do. */
function BrowserStorageNote({ model }: { model: ModelView }) {
  const free = useApp((state) => state.status?.hardware.disk_free_mb ?? 0);
  return (
    <p className="install__detail install__detail--caution" role="note">
      Not enough storage: this file needs {formatBytes(model.file.bytes)}
      {free > 0 ? ` and the browser lets Waystone store about ${formatMb(free)} more` : ''}. Remove a model you do not use, or free space on this device, then try again.
    </p>
  );
}

/** Install, with progress while the file arrives and a way to cancel. */
export function InstallControl({ model, primary }: { model: ModelView; primary?: boolean }) {
  const progress = useDownload(model);
  const offline = useApp((state) => state.status?.offline ?? false);
  const inBrowser = useInBrowser();
  // Fixed at build time, so the desktop build carries none of the web app's wording.
  const web = IN_BROWSER && inBrowser;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const act = async (what: 'install' | 'cancel') => {
    setBusy(true);
    setError(null);
    try {
      if (what === 'install') await ep.installModel(model.id);
      else await ep.cancelInstall(model.id);
      await refreshModels();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (model.installed) return null;

  if (progress && isActiveDownload(progress)) {
    const fraction = downloadFraction(progress);
    return (
      <div className="install install--active">
        <div className="install__line">
          <span className="install__what">
            <ArrowDownToLine className="icon icon--sm" aria-hidden />
            {progress.state === 'verifying' ? 'Checking the download' : 'Downloading from huggingface.co'}
            {fraction !== null && progress.state === 'downloading' && <span className="num"> · {Math.round(fraction * 100)}%</span>}
          </span>
          <button type="button" className="btn btn--sm" onClick={() => void act('cancel')} disabled={busy || progress.state === 'verifying'}>
            Cancel
          </button>
        </div>
        <Progress value={progress.state === 'verifying' ? null : fraction} label={`Downloading ${model.name}`} />
        <p className="install__detail num">{downloadLine(progress)}</p>
        {error && (
          <p className="field__error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  const tooBig = model.assessment.fit === 'too_big';
  const noDisk = !model.assessment.enough_disk;
  const partial = progress?.state === 'cancelled' || (progress?.state === 'failed' && progress.received > 0);
  return (
    <div className="install">
      <div className="install__line">
        <button
          type="button"
          className={`btn${primary && !tooBig ? ' btn--primary' : ''}`}
          onClick={() => (model.experimental && !partial ? setConfirming(true) : void act('install'))}
          disabled={busy || offline || noDisk}
        >
          <ArrowDownToLine className="icon" aria-hidden />
          {partial ? 'Resume download' : 'Install'} · {formatBytes(model.file.bytes)}
        </button>
      </div>
      {model.experimental && (
        <ConfirmDialog
          open={confirming}
          onClose={() => setConfirming(false)}
          title={`Download ${model.name}?`}
          confirmLabel={`Download ${formatBytes(model.file.bytes)}`}
          onConfirm={() => act('install')}
        >
          <p>This model is an experiment. Before you start:</p>
          <ul className="confirm__list">
            <li>
              It downloads {formatBytes(model.file.bytes)}
              {model.parts && model.parts.length > 1 ? ` in ${model.parts.length} files` : ''} from huggingface.co into this browser's storage. The device needs that much free space, and the browser may refuse to store this much.
            </li>
            <li>Keep Waystone open, on Wi-Fi, until it finishes. If the phone locks or you switch apps, the download stops; press Resume download to carry on from where it stopped.</li>
            <li>
              It is slow. On a test computer the first word took about 2 minutes and each word after it about 8 seconds. It has not been measured on an iPhone yet, and the browser may close Waystone if the phone runs short of memory.
            </li>
            <li>It answers only in conversations you choose it for, with the model button by the message box.</li>
          </ul>
        </ConfirmDialog>
      )}
      {offline && <p className="install__detail">Offline mode is on, so nothing can be downloaded. Switch it off in Privacy to install models.</p>}
      {!offline && noDisk && (web ? <BrowserStorageNote model={model} /> : <p className="install__detail">There is not enough free storage for this file.</p>)}
      {web && !noDisk && tooBig && (
        <p className="install__detail install__detail--caution" role="note">
          This model is probably too large for this device: the browser may close Waystone while loading it. A smaller model is the safer choice.
        </p>
      )}
      {progress?.state === 'failed' && progress.message && (
        <p className="field__error" role="alert">
          {progress.message}
        </p>
      )}
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function SourceLink({ model }: { model: ModelView }) {
  if (!model.source_url) return null;
  let host = 'the model page';
  try {
    host = new URL(model.source_url).host;
  } catch {
    // keep the generic label
  }
  return (
    <a className="extlink" href={model.source_url} target="_blank" rel="noopener noreferrer" title={`${model.source_url} (opens in your browser, outside Waystone)`}>
      Model page on {host}
      <ExternalLink className="icon icon--sm" aria-hidden />
    </a>
  );
}

const CLASS_LABEL: Record<Hardware['class'], string> = {
  phone: 'a phone-class device',
  tablet: 'a tablet-class device',
  laptop: 'a laptop-class device',
  desktop: 'a desktop-class device',
  workstation: 'a workstation-class device',
};

export function deviceClassLabel(hardware: Hardware): string {
  return CLASS_LABEL[hardware.class] ?? 'this device';
}

/** What the browser says about this device. It says less than the desktop app can find out:
 *  Safari reports no memory size at all, and a page cannot see the processor's name. */
function BrowserFacts({ hardware }: { hardware: Hardware }) {
  const webgpu = webGpuState(typeof navigator !== 'undefined' ? navigator : undefined);
  return (
    <dl className="facts">
      <dt>Browser</dt>
      <dd>
        {hardware.cpu_brand} · {plural(hardware.logical_cores, 'processor thread')} offered to web pages
      </dd>
      <dt>Memory</dt>
      <dd>
        {hardware.ram_total_mb > 0 ? `The browser reports ${formatMb(hardware.ram_total_mb)}. ` : 'The browser does not say how much this device has. '}A model may use up to {formatMb(hardware.ram_available_mb)} here; Settings can change that.
      </dd>
      <dt>Graphics</dt>
      <dd>
        {webgpu === 'usable'
          ? 'This browser offers WebGPU, which the engine can use when the graphics processor is switched on in Settings.'
          : webgpu === 'webkit'
            ? 'This browser offers WebGPU, but the engine cannot use it in WebKit browsers such as Safari yet, so models run on the processor.'
            : 'This browser offers no WebGPU, so models run on the processor.'}
      </dd>
      <dt>Storage</dt>
      <dd>{hardware.disk_free_mb > 0 ? `About ${formatMb(hardware.disk_free_mb)} more that this browser lets Waystone store` : 'The browser does not say how much Waystone may store.'}</dd>
      <dt>System</dt>
      <dd>{systemLine(hardware)}</dd>
    </dl>
  );
}

/** What this device is, straight from the status report. */
export function DeviceFacts({ hardware }: { hardware: Hardware }) {
  const inBrowser = useInBrowser();
  // Fixed at build time, so the desktop build carries none of the web app's wording.
  const web = IN_BROWSER && inBrowser;
  if (web) return <BrowserFacts hardware={hardware} />;
  const threads = hardware.logical_cores !== hardware.physical_cores ? `, ${hardware.logical_cores} threads` : '';
  return (
    <dl className="facts">
      <dt>Processor</dt>
      <dd>
        {hardware.cpu_brand || 'Unknown processor'} · {hardware.physical_cores} {hardware.physical_cores === 1 ? 'core' : 'cores'}
        {threads}
      </dd>
      <dt>Memory</dt>
      <dd>
        {formatMb(hardware.ram_total_mb)} in total, {formatMb(hardware.ram_available_mb)} free right now
      </dd>
      <dt>Graphics</dt>
      <dd>
        {hardware.gpus.length === 0
          ? 'No graphics processor found. Models run on the processor.'
          : hardware.gpus.map((gpu) => `${gpu.description || gpu.name} (${formatMb(gpu.total_mb)}, ${formatMb(gpu.free_mb)} free)`).join('; ')}
      </dd>
      <dt>Storage</dt>
      <dd>{formatMb(hardware.disk_free_mb)} free for models</dd>
      {hardware.battery && (
        <>
          <dt>Battery</dt>
          <dd>
            {hardware.battery.percent}%{hardware.battery.charging ? ', charging' : ''}
          </dd>
        </>
      )}
      <dt>System</dt>
      <dd>{systemLine(hardware)}</dd>
    </dl>
  );
}

/** "Linux (Ubuntu 24.04) · x86_64". The version usually repeats the system's name; say it once. */
export function systemLine(hardware: Pick<Hardware, 'os' | 'os_version' | 'arch'>): string {
  const os = hardware.os.trim();
  const version = hardware.os_version.trim();
  const name = version.toLowerCase().startsWith(os.toLowerCase()) ? version : [os, version].filter(Boolean).join(' ');
  return [name || 'Unknown system', hardware.arch].filter(Boolean).join(' · ');
}

/** Size line: parameters, quantisation, download size. */
export function sizeLine(model: ModelView): string {
  const parts = [formatParams(model.params_b)];
  if (model.active_params_b && model.active_params_b !== model.params_b) parts.push(`${formatParams(model.active_params_b)} active`);
  if (model.quant) parts.push(`${model.quant} quantisation`);
  parts.push(`${formatBytes(model.file.bytes)} file`);
  return parts.join(' · ');
}
