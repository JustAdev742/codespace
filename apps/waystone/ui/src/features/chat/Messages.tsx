// The parts of a thread: the user's messages, stored answers, and the answer being made.

import { BookmarkPlus, ChevronRight, CircleAlert, FileText, Info, Pencil, RefreshCw, RotateCcw, Unplug } from 'lucide-react';
import { memo, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import * as ep from '../../api/endpoints';
import type { DocumentInfo, Message } from '../../api/types';
import { Dialog } from '../../components/overlay';
import { CopyButton, ErrorNote, IconButton } from '../../components/ui';
import { useAction, useReducedMotion } from '../../lib/hooks';
import { retrievalLabel } from '../../state/route';
import { toast, useApp } from '../../state/app';
import { announceBoundary, isAgentTurn, isFinished, type LiveTurn } from '../../state/turn';
import { AgentSteps, liveSteps, storedSteps } from './AgentSteps';
import { Markdown } from './Markdown';
import { PANEL_ID, LiveTrail, RouteDetails, TrailBar } from './RouteCard';

// ---- thinking ----

export function Thinking({ text, live, defaultOpen }: { text: string; live?: boolean; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  if (!text.trim()) return null;
  return (
    <details className={`thinking${live ? ' thinking--live' : ''}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="thinking__summary">
        <ChevronRight className="icon icon--sm thinking__chev" aria-hidden />
        {live ? 'Thinking' : 'Reasoning'}
        <span className="thinking__hint">{live ? 'the model’s working notes, not the answer' : 'the model’s working notes for this answer'}</span>
      </summary>
      <div className="thinking__body">{text}</div>
    </details>
  );
}

// ---- save to memory ----

export interface MemoryDraft {
  text: string;
  projectId: string | null;
}

export function SaveMemoryDialog({ draft, onClose }: { draft: MemoryDraft | null; onClose: () => void }) {
  const projects = useApp((state) => state.projects);
  const [text, setText] = useState('');
  const [scope, setScope] = useState<'all' | 'project'>('all');
  const id = useId();
  useEffect(() => {
    if (draft) {
      setText(draft.text);
      setScope('all');
    }
  }, [draft]);
  const project = draft?.projectId ? (projects.find((item) => item.id === draft.projectId) ?? null) : null;
  const action = useAction(async () => {
    await ep.addMemory(text.trim(), scope === 'project' && project ? project.id : null);
    toast('Saved to memory.', 'success');
    onClose();
  });
  return (
    <Dialog
      open={draft !== null}
      onClose={onClose}
      title="Save to memory"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void action.run()} disabled={action.busy || text.trim() === ''}>
            {action.busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">Memory is something you write. Waystone uses what is saved here in later conversations; models cannot add to it or change it.</p>
        <div className="field">
          <label className="field__label" htmlFor={id}>
            What to remember
          </label>
          <textarea id={id} className="textarea" rows={5} value={text} onChange={(event) => setText(event.target.value)} data-autofocus />
          <p className="field__hint">Short, plain statements work best. Edit this down to what matters.</p>
        </div>
        {project && (
          <fieldset className="choice">
            <legend className="field__label">Where it applies</legend>
            <label className="choice__item">
              <input type="radio" name={`${id}-scope`} checked={scope === 'all'} onChange={() => setScope('all')} />
              Everywhere
            </label>
            <label className="choice__item">
              <input type="radio" name={`${id}-scope`} checked={scope === 'project'} onChange={() => setScope('project')} />
              Only in the project “{project.name}”
            </label>
          </fieldset>
        )}
        {action.error && <ErrorNote>{action.error}</ErrorNote>}
      </div>
    </Dialog>
  );
}

/** The text to offer for saving: the selection if it lies inside `container`, else `fallback`. */
function selectionWithin(container: HTMLElement | null, fallback: string): string {
  const selection = window.getSelection();
  if (container && selection && !selection.isCollapsed && selection.anchorNode && selection.focusNode && container.contains(selection.anchorNode) && container.contains(selection.focusNode)) {
    const text = selection.toString().trim();
    if (text) return text;
  }
  return fallback;
}

// ---- the user's message ----

export interface UserMessageProps {
  message: Message;
  attachments: DocumentInfo[];
  /** Editing replaces this message and everything after it. Absent while an answer is being made. */
  onEdit?: (text: string) => void;
  onRemember: (text: string) => void;
}

export const UserMessage = memo(function UserMessage({ message, attachments, onEdit, onRemember }: UserMessageProps) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(message.content);
  const bodyRef = useRef<HTMLDivElement>(null);
  const editId = useId();
  const attached = message.attachments.map((id) => attachments.find((doc) => doc.id === id)).filter((doc): doc is DocumentInfo => !!doc);
  const missing = message.attachments.length - attached.length;

  if (editing && onEdit) {
    const submit = () => {
      const next = text.trim();
      if (!next) return;
      setEditing(false);
      onEdit(next);
    };
    return (
      <article className="msg msg--user msg--editing" aria-label="Your message, being edited">
        <div className="msg__edit">
          <label className="sr-only" htmlFor={editId}>
            Edit your message
          </label>
          <textarea
            id={editId}
            className="textarea"
            rows={Math.min(12, Math.max(3, text.split('\n').length + 1))}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setEditing(false);
                setText(message.content);
              }
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit();
            }}
            autoFocus
          />
          <p className="field__hint">Sending replaces this message and everything after it in the conversation.</p>
          <div className="row">
            <button type="button" className="btn btn--primary btn--sm" onClick={submit} disabled={text.trim() === ''}>
              Send
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setEditing(false);
                setText(message.content);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className="msg msg--user" aria-label="You said">
      <div className="msg__bubble" ref={bodyRef}>
        {message.content}
      </div>
      {(attached.length > 0 || missing > 0) && (
        <ul className="msg__files" aria-label="Attached to this message">
          {attached.map((doc) => (
            <li key={doc.id} className="chip">
              <FileText className="icon icon--sm" aria-hidden />
              <span className="truncate">{doc.name}</span>
            </li>
          ))}
          {missing > 0 && <li className="chip">{missing === 1 ? 'One attachment was deleted' : `${missing} attachments were deleted`}</li>}
        </ul>
      )}
      <div className="msg__actions">
        <CopyButton text={message.content} label="Copy message" />
        {onEdit && (
          <IconButton label="Edit and send again" small onClick={() => setEditing(true)}>
            <Pencil className="icon icon--sm" aria-hidden />
          </IconButton>
        )}
        <IconButton label="Save to memory" small onClick={() => onRemember(selectionWithin(bodyRef.current, message.content))}>
          <BookmarkPlus className="icon icon--sm" aria-hidden />
        </IconButton>
      </div>
    </article>
  );
});

/** The message as typed, shown before the server has stored it (or when it never was). */
export function PendingUserMessage({ text, failed }: { text: string; failed: boolean }) {
  return (
    <article className="msg msg--user" aria-label={failed ? 'Your message, not sent' : 'You said'}>
      <div className={`msg__bubble${failed ? ' msg__bubble--unsent' : ''}`}>{text}</div>
      {failed && <p className="msg__unsent">Not sent</p>}
    </article>
  );
}

// ---- a stored answer ----

export interface RouteLink {
  /** The side panel is showing route cards, so the trail selects there instead of opening here. */
  inPanel: boolean;
  selected: boolean;
  select: (seq: number, tab: 'route' | 'sources', source?: number) => void;
}

export interface AssistantMessageProps {
  message: Message;
  showReasoning: boolean;
  route: RouteLink;
  onRegenerate?: () => void;
  onRemember: (text: string) => void;
  /** Extra controls under the answer (the refine bar in Create). */
  extra?: ReactNode;
}

export const AssistantMessage = memo(function AssistantMessage({ message, showReasoning, route, onRegenerate, onRemember, extra }: AssistantMessageProps) {
  const [open, setOpen] = useState(false);
  const [focusSource, setFocusSource] = useState<number | null>(null);
  const [workedOpen, setWorkedOpen] = useState(message.content.trim() === '');
  const bodyRef = useRef<HTMLDivElement>(null);
  const cardId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  // Opening the card scrolls it into view: below the last answer it would open under the composer.
  const toggleCard = () => {
    if (route.inPanel) {
      route.select(message.seq, 'route');
      return;
    }
    const opening = !open;
    setOpen(opening);
    if (opening) window.requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' }));
  };
  const card = message.route;
  const agent = card?.agent ?? null;
  const expanded = route.inPanel ? route.selected : open;

  const onCite = (n: number) => {
    if (route.inPanel) {
      route.select(message.seq, 'sources', n);
      return;
    }
    setOpen(true);
    // A new object each time, so citing the same source twice scrolls to it twice.
    setFocusSource(null);
    window.requestAnimationFrame(() => setFocusSource(n));
  };

  return (
    <article className="msg msg--assistant" aria-label={card?.answered_by ? `${card.answered_by.name} answered` : 'Answer'}>
      {agent && agent.steps.length > 0 && (
        <details className="worked" open={workedOpen} onToggle={(event) => setWorkedOpen(event.currentTarget.open)}>
          <summary className="worked__summary">
            <ChevronRight className="icon icon--sm thinking__chev" aria-hidden />
            Worked in the folder: {agent.steps.length} {agent.steps.length === 1 ? 'step' : 'steps'}
            {agent.changed_files.length > 0 ? `, ${agent.changed_files.length} ${agent.changed_files.length === 1 ? 'file' : 'files'} changed` : ''}
          </summary>
          <AgentSteps steps={storedSteps(agent.steps)} />
        </details>
      )}
      <Thinking text={message.reasoning} defaultOpen={showReasoning} />
      <div ref={bodyRef}>
        {message.content.trim() === '' ? (
          <p className="msg__empty">{agent ? 'The assistant finished without a closing remark. Its steps are above.' : 'This answer is empty.'}</p>
        ) : (
          <Markdown text={message.content} citations={card?.sources.length ?? 0} onCite={card && card.sources.length > 0 ? onCite : undefined} />
        )}
      </div>
      <div className="msg__foot">
        {card ? (
          <TrailBar card={card} expanded={expanded} controls={route.inPanel ? PANEL_ID : cardId} onToggle={toggleCard} />
        ) : (
          <span className="msg__noroute">No route was recorded for this answer.</span>
        )}
        <div className="msg__actions">
          <CopyButton text={message.content} label="Copy answer" />
          {onRegenerate && (
            <IconButton label="Answer again" small onClick={onRegenerate}>
              <RefreshCw className="icon icon--sm" aria-hidden />
            </IconButton>
          )}
          <IconButton label="Save to memory" small onClick={() => onRemember(selectionWithin(bodyRef.current, message.content))}>
            <BookmarkPlus className="icon icon--sm" aria-hidden />
          </IconButton>
        </div>
      </div>
      {card && !route.inPanel && (
        <div id={cardId} ref={cardRef} className="msg__card" hidden={!open}>
          {open && <RouteDetails card={card} focusSource={focusSource} />}
        </div>
      )}
      {extra}
    </article>
  );
});

// ---- the answer in progress ----

function speech(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' code block. ').replace(/[*_`#>|]/g, '');
}

/**
 * Reads a growing answer to screen readers a sentence at a time. A polite log: complete
 * sentences are appended as they arrive, so nothing is announced token by token and nothing
 * is repeated when the stored answer replaces the draft.
 */
export function LiveAnnouncer({ text, live }: { text: string; live: boolean }) {
  const [chunks, setChunks] = useState<{ id: number; text: string }[]>([]);
  const offset = useRef(0);
  const armed = useRef(false);
  const nextId = useRef(0);
  useEffect(() => {
    if (live) armed.current = true;
    if (!armed.current) {
      offset.current = text.length;
      return;
    }
    let from = offset.current;
    const additions: string[] = [];
    if (text.length < from) {
      // The draft was withdrawn; start again from the top of the new one.
      from = 0;
      if (live) additions.push('The draft was withdrawn.');
    }
    const end = live ? announceBoundary(text, from) : text.length;
    if (end > from) additions.push(speech(text.slice(from, end)));
    offset.current = Math.max(end, from);
    if (!live) armed.current = false;
    const spoken = additions.map((piece) => piece.trim()).filter(Boolean);
    if (spoken.length > 0) setChunks((prev) => [...prev.slice(-3), ...spoken.map((piece) => ({ id: nextId.current++, text: piece }))]);
  }, [text, live]);
  return (
    <div className="sr-only" role="log" aria-live="polite" aria-relevant="additions">
      {chunks.map((chunk) => (
        <p key={chunk.id}>{chunk.text}</p>
      ))}
    </div>
  );
}

/** Show a growing text at most every `ms`, so long answers do not re-render per token. */
function useThrottled(value: string, ms: number): string {
  const [shown, setShown] = useState(value);
  const latest = useRef(value);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    latest.current = value;
    if (timer.current !== null) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setShown(latest.current);
    }, ms);
  }, [value, ms]);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  // A shorter text means the draft was reset: show that at once.
  return value.length < shown.length ? value : shown;
}

export interface LiveAnswerProps {
  turn: LiveTurn;
  showReasoning: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}

export function LiveAnswer({ turn, showReasoning, onRetry, onDismiss }: LiveAnswerProps) {
  const text = useThrottled(turn.text, 70);
  const running = !isFinished(turn);
  const agent = isAgentTurn(turn);
  const steps = liveSteps(turn.steps);

  return (
    <article className="msg msg--assistant msg--live" aria-label="Answer in progress" aria-busy={running}>
      {turn.retrieved && turn.retrieved.passages > 0 && (
        <p className="msg__retrieved">
          <FileText className="icon icon--sm" aria-hidden />
          {turn.retrieved.method === 'workspace_files' ? 'Read ' : `${turn.retrieved.passages} ${turn.retrieved.passages === 1 ? 'passage' : 'passages'} from `}
          {turn.retrieved.documents.join(', ') || 'your documents'}
          <span className="muted"> · {retrievalLabel(turn.retrieved.method).toLowerCase()}</span>
        </p>
      )}

      {turn.notices.map((notice, i) => (
        <div key={i} className="resetnote" role="status">
          <RotateCcw className="icon icon--sm" aria-hidden />
          <span>{notice.reason}</span>
        </div>
      ))}

      {steps.length > 0 && <AgentSteps steps={steps} live={running} />}

      <Thinking text={turn.reasoning} live={running} defaultOpen={showReasoning} />

      {text !== '' && (
        <div className={running ? 'msg__draft' : undefined}>
          <Markdown text={text} citations={turn.card?.sources.length ?? 0} />
        </div>
      )}

      {turn.phase === 'error' && turn.error && (
        <div className="notice notice--danger" role="alert">
          <CircleAlert className="icon" aria-hidden />
          <div className="grow">
            <p>{turn.error.message}</p>
            <div className="row msg__retry">
              <button type="button" className="btn btn--sm" onClick={onRetry}>
                <RefreshCw className="icon icon--sm" aria-hidden />
                Try again
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={onDismiss}>
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {turn.phase === 'done' && turn.result === null && (
        <div className="notice" role="status">
          <Info className="icon" aria-hidden />
          <div className="grow">
            <p>Stopped before anything was written. Your message is kept.</p>
            <div className="row msg__retry">
              <button type="button" className="btn btn--sm" onClick={onRetry}>
                <RefreshCw className="icon icon--sm" aria-hidden />
                Answer it
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={onDismiss}>
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {turn.phase === 'detached' && (
        <div className="notice notice--caution" role="status">
          <Unplug className="icon" aria-hidden />
          <div>The connection to Waystone dropped. The answer is still being written on this device and will appear here when it is finished.</div>
        </div>
      )}

      {(running || turn.phase === 'detached') && <LiveTrail turn={turn} />}
      {agent && running && turn.approval && <p className="msg__waiting">The assistant has asked for permission and is waiting for your answer.</p>}
    </article>
  );
}
