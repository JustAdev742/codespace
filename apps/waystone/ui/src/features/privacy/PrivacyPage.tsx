// Privacy: what Waystone promises, the switch that cuts the network off, the two ledgers
// that let the promise be checked, and the way to delete everything.

import { RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { IN_BROWSER } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { AuditRow, EgressRow } from '../../api/types';
import { ConfirmDialog, Empty, ErrorNote, Spinner, ToggleRow } from '../../components/ui';
import { capitalize, formatBytes, formatDateTime } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { activeDownloads, bumpConversations, refreshProjects, refreshStatus, setCurrentProject, toast, toastError, updateSettings, useApp, useInBrowser } from '../../state/app';
import { forgetAllChats } from '../../state/chat';
import { Page, Section } from '../shell/Chrome';

const KIND_LABEL: Record<string, string> = {
  import: 'Model file',
  download: 'Model download',
  edit: 'File edit',
  run: 'Command',
  workspace: 'Folder access',
  offline: 'Offline mode',
  memory: 'Memory',
  erase: 'Delete everything',
};

/** The server writes decisions as short phrases; `user` marks something you did yourself. */
function decisionText(decision: string): string {
  if (decision === 'user') return 'Your own action';
  return capitalize(decision);
}

function words(value: string): string {
  return capitalize(value.replace(/_/g, ' '));
}

function EgressTable({ rows }: { rows: EgressRow[] }) {
  return (
    <div className="tablewrap" tabIndex={0} role="region" aria-label="Network ledger">
      <table className="table table--stack" role="table">
        <caption className="sr-only">Every network request Waystone made, newest first</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">When</th>
            <th scope="col" role="columnheader">Purpose</th>
            <th scope="col" role="columnheader">Where to</th>
            <th scope="col" role="columnheader">Outcome</th>
            <th scope="col" role="columnheader" className="num">
              Received
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={row.id} role="row">
              <td role="cell" data-label="When" className="nowrap tnum">{formatDateTime(row.ts)}</td>
              <td role="cell" data-label="Purpose">{words(row.purpose)}</td>
              <td role="cell" data-label="Where to">
                <span className="mono break">{row.host}</span>
                {row.path && <span className="table__sub mono break">{row.path}</span>}
              </td>
              <td role="cell" data-label="Outcome">
                {row.allowed ? (
                  <span className="badge badge--outline">Sent{row.status !== null ? ` · answered ${row.status}` : ' · no answer'}</span>
                ) : (
                  <span className="badge badge--ochre">Blocked before it left</span>
                )}
              </td>
              <td role="cell" data-label="Received" className="num nowrap">{row.allowed ? formatBytes(row.bytes_received) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AuditTable({ rows }: { rows: AuditRow[] }) {
  return (
    <div className="tablewrap" tabIndex={0} role="region" aria-label="Permissions ledger">
      <table className="table table--stack" role="table">
        <caption className="sr-only">Every permission decision, newest first</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">When</th>
            <th scope="col" role="columnheader">What</th>
            <th scope="col" role="columnheader">Details</th>
            <th scope="col" role="columnheader">Decision</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={row.id} role="row">
              <td role="cell" data-label="When" className="nowrap tnum">{formatDateTime(row.ts)}</td>
              <td role="cell" data-label="What" className="nowrap">{KIND_LABEL[row.kind] ?? words(row.kind)}</td>
              <td role="cell" data-label="Details" className="break">{row.summary}</td>
              <td role="cell" data-label="Decision">{decisionText(row.decision)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The web app's wording: it runs in a browser, has no documents, and the browser itself loads
// and updates the app from its site, which Waystone's ledger cannot see.
const WEB = {
  intro: 'Waystone runs on this device, inside this browser. There is no account and nothing is sent anywhere to produce an answer. This page shows what it promises and gives you the records to check it.',
  offlineOn: 'It is on: Waystone downloads nothing and does not check for app updates. Your browser may still ask this site for a newer version of the app when you open it.',
  offlineOff: 'It is off: apart from this site, which serves the app and its updates, the only requests Waystone makes are model downloads from huggingface.co, and only when you press Install.',
  egress: 'Every model download Waystone started, the server Hugging Face sent it on to, and every download it blocked. Loading and updating the app from its own site is done by the browser and is not listed.',
  audit: 'Decisions recorded in this browser: offline mode switched on or off, memories cleared, a model the browser could not load, and deleting everything, with who decided.',
  erase: 'Deletes every conversation, project and memory, and both ledgers above, from this browser. Installed models and your settings are kept; remove models one by one under Models.',
  confirm: 'All conversations, projects, memories and both ledgers will be deleted. Models and settings stay. This cannot be undone.',
  done: 'Conversations, projects, memories and both ledgers were deleted.',
};

export default function PrivacyPage() {
  const inBrowser = useInBrowser();
  // Fixed at build time, so the desktop build carries none of the web app's wording.
  const web = IN_BROWSER && inBrowser;
  const offline = useApp((state) => state.status?.offline ?? false);
  const downloading = useApp((state) => activeDownloads(state).length);
  const approvals = useApp((state) => state.approvals.length);
  // Downloads and approval decisions are what add rows, so re-read when either changes.
  const privacy = useLoad(() => ep.getPrivacy(), [downloading, approvals, offline]);
  const [erasing, setErasing] = useState(false);

  const erase = async () => {
    await ep.eraseEverything();
    forgetAllChats();
    setCurrentProject(null);
    bumpConversations();
    await Promise.all([refreshProjects(), refreshStatus().catch(() => undefined)]);
    privacy.reload();
    toast(web ? WEB.done : 'Conversations, projects, documents, memories and both ledgers were deleted.', 'success');
  };

  const data = privacy.data;
  return (
    <Page title="Privacy" intro={<p>{web ? WEB.intro : 'Waystone runs on this device. There is no account and nothing is sent anywhere to produce an answer. This page shows what it promises and gives you the records to check it.'}</p>}>
      <Section title="What Waystone does and does not do">
        {privacy.error && !data && <ErrorNote onRetry={privacy.reload}>{privacy.error}</ErrorNote>}
        {!data && !privacy.error && <Spinner label="Reading the privacy record" />}
        {data && (
          <ul className="statement">
            {data.statement.map((line, i) => (
              <li key={i}>
                <ShieldCheck className="icon" aria-hidden />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Network">
        <ToggleRow title="Offline mode" checked={offline} onChange={(next) => updateSettings({ offline: next }).catch(toastError)}>
          {web ? (
            <>Blocks model downloads and the app's own update checks. {offline ? WEB.offlineOn : WEB.offlineOff}</>
          ) : (
            <>
              Blocks every network request, including model downloads you start yourself. {offline ? 'It is on: nothing can leave this device through Waystone.' : 'It is off: the only requests Waystone makes are model downloads from huggingface.co, and only when you press Install.'}
            </>
          )}
        </ToggleRow>
      </Section>

      <Section
        title="Network ledger"
        aside={
          <button type="button" className="btn btn--ghost btn--sm" onClick={privacy.reload} disabled={privacy.loading}>
            <RefreshCw className="icon icon--sm" aria-hidden />
            Refresh
          </button>
        }
      >
        <p className="section__lede">{web ? WEB.egress : 'Every request Waystone made to the network, and every one it blocked. Requests between this page and Waystone on this device are not network traffic and are not listed.'}</p>
        {data &&
          (data.egress.length === 0 ? (
            <Empty title="No network request has been made" left>
              Nothing has left this device through Waystone since the ledger was started.
            </Empty>
          ) : (
            <EgressTable rows={data.egress} />
          ))}
      </Section>

      <Section title="Permissions ledger">
        <p className="section__lede">{web ? WEB.audit : 'Every decision about what Waystone may touch: model files you added, folders you authorised, and each edit or command the coding assistant asked for, with who decided.'}</p>
        {data &&
          (data.audit.length === 0 ? (
            <Empty title="No decision has been recorded" left>
              Decisions appear here as you make them.
            </Empty>
          ) : (
            <AuditTable rows={data.audit} />
          ))}
        {privacy.error && data && <ErrorNote onRetry={privacy.reload}>{privacy.error}</ErrorNote>}
      </Section>

      <Section title="Delete everything">
        <div className="dangerzone">
          <div className="grow">
            <p>{web ? WEB.erase : 'Deletes every conversation, project, document and memory, and both ledgers above, from this device. Installed models and your settings are kept.'}</p>
            <p className="muted">There is no copy anywhere else, so this cannot be undone. Export any conversation you want to keep first.</p>
          </div>
          <button type="button" className="btn btn--danger" onClick={() => setErasing(true)}>
            Delete everything…
          </button>
        </div>
      </Section>

      <ConfirmDialog open={erasing} onClose={() => setErasing(false)} title="Delete everything on this device?" confirmLabel="Delete everything" danger typed="erase" onConfirm={erase}>
        {web ? WEB.confirm : 'All conversations, projects, documents, memories and both ledgers will be deleted. Models and settings stay. This cannot be undone.'}
      </ConfirmDialog>
    </Page>
  );
}
