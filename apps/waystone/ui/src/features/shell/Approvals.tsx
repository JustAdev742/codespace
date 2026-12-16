// The coding assistant never edits a file or runs a command on its own authority. When it
// wants to, the request lands here: what it wants, exactly (the diff or the command), a
// plain warning when the action could destroy work, and three answers.

import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { Approval, ApprovalDecision } from '../../api/types';
import { DiffView, diffStats } from '../../components/DiffView';
import { Dialog } from '../../components/overlay';
import { ErrorNote } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { reviewApprovals, snoozeApproval, toast, useApp } from '../../state/app';
import { approvalResolved } from '../../state/chat';

function ApprovalDialog({ approval, more }: { approval: Approval; more: number }) {
  const sandbox = useApp((state) => state.status?.sandbox ?? null);
  const workspaces = useLoad(() => ep.listWorkspaces(), []);
  const workspace = workspaces.data?.find((item) => item.id === approval.workspace_id) ?? null;
  const [busy, setBusy] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: ApprovalDecision) => {
    setBusy(decision);
    setError(null);
    try {
      const applied = await ep.decideApproval(approval.id, decision);
      approvalResolved(approval.conversation_id, approval.id, applied.decision);
      if (decision === 'allow_always' && applied.decision !== 'allow_always') toast('Allowed this once. Requests like this one are never remembered.');
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // Already answered elsewhere, or withdrawn because the task was stopped.
        approvalResolved(approval.conversation_id, approval.id, 'withdrawn');
        toast('That request is no longer waiting for an answer.');
        return;
      }
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const stats = approval.diff ? diffStats(approval.diff) : null;
  const always = approval.kind === 'edit' ? 'Always allow edits here' : 'Always allow this command here';

  return (
    <Dialog
      open
      onClose={() => snoozeApproval(approval.id)}
      title={approval.title}
      role="alertdialog"
      wide
      dismissOnScrim={false}
      hideClose
      description="The coding assistant is waiting for your decision."
      footer={
        <>
          <button type="button" className="btn btn--ghost approval__later" onClick={() => snoozeApproval(approval.id)} disabled={busy !== null}>
            Decide later
          </button>
          <button type="button" className="btn" onClick={() => void decide('deny')} disabled={busy !== null} data-autofocus>
            {busy === 'deny' ? 'Denying…' : 'Deny'}
          </button>
          {!approval.destructive && (
            <button type="button" className="btn" onClick={() => void decide('allow_always')} disabled={busy !== null}>
              {always}
            </button>
          )}
          <button type="button" className={`btn ${approval.destructive ? 'btn--danger-solid' : 'btn--primary'}`} onClick={() => void decide('allow')} disabled={busy !== null}>
            {busy === 'allow' ? 'Allowing…' : approval.destructive ? 'Allow anyway' : 'Allow once'}
          </button>
        </>
      }
    >
      <div className="stack approval">
        <p>{approval.reason || 'The assistant is asking for permission.'}</p>

        {approval.destructive && (
          <div className="notice notice--danger" role="alert">
            <TriangleAlert className="icon" aria-hidden />
            <div>
              <strong>This could destroy work.</strong> It may delete or overwrite files, discard history, publish something or raise privileges, or this device has no sandbox that confines commands to the folder. Read it closely. Waystone asks
              every time for requests like this and never remembers an answer.
            </div>
          </div>
        )}

        <dl className="facts">
          <dt>Folder</dt>
          <dd>
            {workspace ? (
              <>
                {workspace.name} <span className="mono muted">{workspace.path}</span>
              </>
            ) : (
              <span className="mono">{approval.workspace_id}</span>
            )}
          </dd>
          {approval.path && (
            <>
              <dt>File</dt>
              <dd className="mono">{approval.path}</dd>
            </>
          )}
          {stats && (
            <>
              <dt>Change</dt>
              <dd className="num">
                {stats.added} {stats.added === 1 ? 'line' : 'lines'} added, {stats.removed} removed
              </dd>
            </>
          )}
          {approval.kind === 'run' && sandbox && (
            <>
              <dt>Runs in</dt>
              <dd>
                {sandbox.description || sandbox.isolation}
                {sandbox.runs_code ? '' : ' (this device cannot run code in a sandbox)'}
              </dd>
            </>
          )}
        </dl>

        {approval.command && (
          <div>
            <div className="approval__label">Command</div>
            <pre className="approval__command" tabIndex={0}>
              {approval.command}
            </pre>
          </div>
        )}
        {approval.diff && <DiffView diff={approval.diff} label={`Proposed change to ${approval.path ?? 'the file'}`} />}

        {more > 0 && <p className="muted">{more === 1 ? 'One more request is waiting after this one.' : `${more} more requests are waiting after this one.`}</p>}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Dialog>
  );
}

/** Shows the oldest unanswered request. Requests set aside come back through the banner. */
export function ApprovalHost() {
  const approvals = useApp((state) => state.approvals);
  const snoozed = useApp((state) => state.approvalsSnoozed);
  const open = approvals.filter((approval) => !snoozed.includes(approval.id));
  const current = open[0];
  if (!current) return null;
  return <ApprovalDialog key={current.id} approval={current} more={open.length - 1} />;
}

export function ApprovalBanner() {
  const approvals = useApp((state) => state.approvals);
  const snoozed = useApp((state) => state.approvalsSnoozed);
  const waiting = approvals.filter((approval) => snoozed.includes(approval.id)).length;
  if (waiting === 0 || waiting < approvals.length) return null;
  return (
    <div className="banner banner--caution" role="status">
      <TriangleAlert className="icon" aria-hidden />
      <span className="grow">{waiting === 1 ? 'The coding assistant is waiting for your decision.' : `The coding assistant is waiting for ${waiting} decisions.`}</span>
      <button type="button" className="btn btn--sm" onClick={reviewApprovals}>
        Review
      </button>
    </div>
  );
}
