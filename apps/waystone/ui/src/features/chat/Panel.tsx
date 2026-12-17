// The optional side panel of a studio: the route card of one answer, its sources with the
// passages that were supplied, and the files attached to the conversation. In the Code
// studio it also holds the folder: files, a command runner and the uncommitted changes.

import { FileText } from 'lucide-react';
import { Suspense, lazy, useId, useState } from 'react';
import type { DocumentInfo, Message, Studio } from '../../api/types';
import { CloseButton } from '../../components/overlay';
import { Empty, Spinner, Tabs, tabPanelProps, type TabItem } from '../../components/ui';
import { formatBytes, formatTime, plural } from '../../lib/format';
import { useCapability } from '../../state/app';
import type { ChatState } from '../../state/chat';
import { DocumentPreview } from '../library/DocumentPreview';
import { RouteDetails, SourcesList } from './RouteCard';
import { lastAnswerSeq } from './Thread';

const WorkspaceFiles = lazy(() => import('../code/WorkspacePane').then((module) => ({ default: module.WorkspaceFiles })));
const WorkspaceRun = lazy(() => import('../code/WorkspacePane').then((module) => ({ default: module.WorkspaceRun })));
const WorkspaceChanges = lazy(() => import('../code/WorkspacePane').then((module) => ({ default: module.WorkspaceChanges })));

export type PanelTab = 'route' | 'sources' | 'files' | 'tree' | 'run' | 'changes';

export interface PanelState {
  open: boolean;
  tab: PanelTab;
  /** The answer shown; null follows the newest answer. */
  seq: number | null;
  /** A numbered source to bring into view (from a citation). */
  source: number | null;
}

const TABS: Record<Studio, TabItem<PanelTab>[]> = {
  chat: [
    { id: 'route', label: 'Route' },
    { id: 'sources', label: 'Sources' },
    { id: 'files', label: 'Files' },
  ],
  create: [
    { id: 'route', label: 'Route' },
    { id: 'sources', label: 'Sources' },
    { id: 'files', label: 'Files' },
  ],
  research: [
    { id: 'sources', label: 'Sources' },
    { id: 'route', label: 'Route' },
    { id: 'files', label: 'Files' },
  ],
  code: [
    { id: 'tree', label: 'Files' },
    { id: 'run', label: 'Run' },
    { id: 'changes', label: 'Changes' },
    { id: 'route', label: 'Route' },
  ],
};

const FOLDER_TABS: readonly PanelTab[] = ['tree', 'run', 'changes'];

export function defaultPanelTab(studio: Studio): PanelTab {
  return TABS[studio][0]!.id;
}

function AnswerPicker({ answers, seq, onPick }: { answers: Message[]; seq: number; onPick: (seq: number | null) => void }) {
  const id = useId();
  if (answers.length < 2) return null;
  const newest = answers[answers.length - 1]!.seq;
  return (
    <div className="panel__pick">
      <label htmlFor={id}>Answer</label>
      <select id={id} className="select" value={seq} onChange={(event) => onPick(Number(event.target.value) === newest ? null : Number(event.target.value))}>
        {answers.map((message, i) => (
          <option key={message.id} value={message.seq}>
            {i + 1} of {answers.length} · {formatTime(message.created_at)}
            {message.route?.answered_by ? ` · ${message.route.answered_by.name}` : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

function Attachments({ documents }: { documents: DocumentInfo[] }) {
  const [preview, setPreview] = useState<string | null>(null);
  if (documents.length === 0) {
    return (
      <Empty title="No files in this conversation" left>
        Attach a text, Markdown, code, HTML or PDF file with the paperclip. Waystone keeps only the text it extracts, split into passages; the original file is not stored.
      </Empty>
    );
  }
  return (
    <>
      <ul className="doclist">
        {documents.map((doc) => (
          <li key={doc.id} className="docrow">
            <FileText className="icon" aria-hidden />
            <div className="grow">
              <div className="docrow__name truncate">{doc.name}</div>
              <div className="docrow__meta num">
                {formatBytes(doc.bytes)} · {plural(doc.chunk_count, 'passage')}
              </div>
            </div>
            <button type="button" className="btn btn--sm" onClick={() => setPreview(doc.id)}>
              Read
            </button>
          </li>
        ))}
      </ul>
      <DocumentPreview id={preview} onClose={() => setPreview(null)} />
    </>
  );
}

export interface PanelProps {
  studio: Studio;
  chat: ChatState | null;
  state: PanelState;
  onChange: (patch: Partial<PanelState>) => void;
  /** Inline panels show their own close button; sheets have one already. */
  onClose?: () => void;
  workspaceId?: string | null;
}

export function Panel({ studio, chat, state, onChange, onClose, workspaceId }: PanelProps) {
  const idBase = useId();
  const documents = useCapability('documents');
  const workspaces = useCapability('workspaces');
  // Without a library there are no sources or attached files; without folders, no folder tabs.
  const tabs = TABS[studio].filter((item) => (documents || (item.id !== 'sources' && item.id !== 'files')) && (workspaces || !FOLDER_TABS.includes(item.id)));
  const tab = tabs.some((item) => item.id === state.tab) ? state.tab : tabs[0]!.id;
  const messages = chat?.messages ?? [];
  const answers = messages.filter((message) => message.role === 'assistant');
  const seq = state.seq ?? lastAnswerSeq(messages);
  const message = seq === null ? null : (answers.find((item) => item.seq === seq) ?? answers[answers.length - 1] ?? null);
  const card = message?.route ?? null;
  const picker = message && (tab === 'route' || tab === 'sources') ? <AnswerPicker answers={answers} seq={message.seq} onPick={(next) => onChange({ seq: next, source: null })} /> : null;

  const needsFolder = (
    <Empty title="No folder chosen" left>
      Choose a folder at the top of this studio. Waystone can only read and change files inside a folder you have authorised.
    </Empty>
  );

  return (
    <div className="panel">
      <div className="panel__head">
        <Tabs tabs={tabs} value={tab} onChange={(next) => onChange({ tab: next })} label="Details" idBase={idBase} />
        {onClose && <CloseButton onClick={onClose} label="Close the side panel" />}
      </div>
      <div className="panel__body" {...tabPanelProps(idBase, tab)}>
        {picker}
        {tab === 'route' &&
          (card ? (
            <RouteDetails card={card} focusSource={null} passages />
          ) : (
            <Empty title="No route yet" left>
              Every answer carries a route card: which model wrote it, what the plan was, and what was checked. It appears here once there is an answer.
            </Empty>
          ))}
        {tab === 'sources' &&
          (card ? (
            <SourcesList card={card} focus={state.source} passages />
          ) : (
            <Empty title="No sources yet" left>
              When an answer draws on your documents, the passages it was given are listed here, with a mark on the ones it cited.
            </Empty>
          ))}
        {tab === 'files' && <Attachments documents={chat?.attachments ?? []} />}
        {(tab === 'tree' || tab === 'run' || tab === 'changes') &&
          (workspaceId ? (
            <Suspense fallback={<Spinner label="Opening the folder" />}>
              {tab === 'tree' && <WorkspaceFiles workspaceId={workspaceId} />}
              {tab === 'run' && <WorkspaceRun workspaceId={workspaceId} />}
              {tab === 'changes' && <WorkspaceChanges workspaceId={workspaceId} />}
            </Suspense>
          ) : (
            needsFolder
          ))}
      </div>
    </div>
  );
}
