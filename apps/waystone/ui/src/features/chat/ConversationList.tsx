// The conversation column: the current project, search across every message, and the
// conversations of this studio grouped by how recently they were used.

import { Check, ChevronDown, Download, Ellipsis, FolderOpen, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { saveBlob } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { Conversation, SearchHit, Studio } from '../../api/types';
import { Dialog, Menu, MenuItem, MenuLabel, MenuSeparator } from '../../components/overlay';
import { ConfirmDialog, Empty, ErrorNote, Spinner } from '../../components/ui';
import { formatDate, formatTime, groupByRecency, recencyGroup } from '../../lib/format';
import { useAction, useDebounced, useLoad } from '../../lib/hooks';
import { linkProps, navigate, pathFor, urlFor } from '../../lib/router';
import { bumpConversations, setCurrentProject, toast, toastError, useApp, useCapability } from '../../state/app';
import { forgetChat, setConversation } from '../../state/chat';

const STUDIO_NOUN: Record<Studio, string> = { chat: 'conversation', research: 'research thread', create: 'piece', code: 'coding session' };

function when(ts: number): string {
  return recencyGroup(ts) === 'Today' ? formatTime(ts) : formatDate(ts);
}

/** Search results mark matches as [word]; show those as highlights, and nothing else. */
function Snippet({ text, query }: { text: string; query: string }) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const parts = text.split(/(\[[^[\]\n]{1,80}\])/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('[') && part.endsWith(']')) {
          const inner = part.slice(1, -1);
          const lower = inner.toLowerCase();
          if (terms.some((term) => lower.includes(term) || term.includes(lower))) return <mark key={i}>{inner}</mark>;
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function ProjectSwitcher() {
  const projects = useApp((state) => state.projects);
  const current = useApp((state) => state.currentProjectId);
  const project = projects.find((item) => item.id === current) ?? null;
  return (
    <Menu
      label="Project"
      trigger={(props) => (
        <button type="button" className="projectswitch" {...props}>
          <FolderOpen className="icon icon--sm" aria-hidden />
          <span className="truncate">
            <span className="sr-only">Project: </span>
            {project ? project.name : 'All conversations'}
          </span>
          <ChevronDown className="icon icon--sm" aria-hidden />
        </button>
      )}
    >
      <MenuLabel>Show conversations from</MenuLabel>
      <MenuItem checked={current === null} onSelect={() => setCurrentProject(null)} icon={current === null ? <Check className="icon" aria-hidden /> : <span className="icon" />}>
        Everything
      </MenuItem>
      {projects.map((item) => (
        <MenuItem key={item.id} checked={item.id === current} onSelect={() => setCurrentProject(item.id)} icon={item.id === current ? <Check className="icon" aria-hidden /> : <span className="icon" />}>
          {item.name}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => navigate('/library')} icon={<span className="icon" />}>
        Manage projects
      </MenuItem>
    </Menu>
  );
}

function RenameDialog({ conversation, onClose }: { conversation: Conversation | null; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const id = useId();
  useEffect(() => {
    if (conversation) setTitle(conversation.title);
  }, [conversation]);
  const action = useAction(async () => {
    if (!conversation) return;
    const updated = await ep.updateConversation(conversation.id, { title: title.trim() });
    setConversation(updated);
    bumpConversations();
    onClose();
  });
  return (
    <Dialog
      open={conversation !== null}
      onClose={onClose}
      title="Rename"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void action.run()} disabled={action.busy || title.trim() === ''}>
            {action.busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (title.trim()) void action.run();
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor={id}>
            Title
          </label>
          <input id={id} className="input" value={title} onChange={(event) => setTitle(event.target.value)} data-autofocus maxLength={200} />
        </div>
        {action.error && <ErrorNote>{action.error}</ErrorNote>}
      </form>
    </Dialog>
  );
}

function MoveDialog({ conversation, onClose }: { conversation: Conversation | null; onClose: () => void }) {
  const projects = useApp((state) => state.projects);
  const [target, setTarget] = useState('');
  const id = useId();
  useEffect(() => {
    if (conversation) setTarget(conversation.project_id ?? '');
  }, [conversation]);
  const action = useAction(async () => {
    if (!conversation) return;
    const updated = await ep.updateConversation(conversation.id, { project_id: target || null });
    setConversation(updated);
    bumpConversations();
    onClose();
  });
  return (
    <Dialog
      open={conversation !== null}
      onClose={onClose}
      title="Move to a project"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void action.run()} disabled={action.busy}>
            {action.busy ? 'Moving…' : 'Move'}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <label className="field__label" htmlFor={id}>
            Project
          </label>
          <select id={id} className="select" value={target} onChange={(event) => setTarget(event.target.value)} data-autofocus>
            <option value="">No project</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <p className="field__hint">A conversation in a project uses that project's instructions, library and memories.</p>
        </div>
        {action.error && <ErrorNote>{action.error}</ErrorNote>}
      </div>
    </Dialog>
  );
}

function ExportDialog({ conversation, onClose }: { conversation: Conversation | null; onClose: () => void }) {
  const [memory, setMemory] = useState(false);
  const id = useId();
  const action = useAction(async () => {
    if (!conversation) return;
    const { blob, filename } = await ep.exportConversation(conversation.id, 'capsule', memory);
    saveBlob(blob, filename ?? 'conversation.waypoint.json');
    onClose();
  });
  return (
    <Dialog
      open={conversation !== null}
      onClose={onClose}
      title="Export as a Waypoint capsule"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void action.run()} disabled={action.busy}>
            <Download className="icon" aria-hidden />
            {action.busy ? 'Preparing…' : 'Save capsule'}
          </button>
        </>
      }
    >
      <div className="stack">
        <p>A capsule is one file that holds this conversation, with its route cards, so that another Waystone can open it. It is saved to this device; nothing is uploaded.</p>
        <label className="checkrow" htmlFor={id}>
          <input id={id} type="checkbox" checked={memory} onChange={(event) => setMemory(event.target.checked)} />
          <span>Include the saved memories that apply to this conversation</span>
        </label>
        {action.error && <ErrorNote>{action.error}</ErrorNote>}
      </div>
    </Dialog>
  );
}

function ImportDialog({ open, onClose, studio }: { open: boolean; onClose: () => void; studio: Studio }) {
  const projectId = useApp((state) => state.currentProjectId);
  const [file, setFile] = useState<File | null>(null);
  const [memory, setMemory] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const fileId = useId();
  const memoryId = useId();
  useEffect(() => {
    if (open) {
      setFile(null);
      setMemory(false);
      setProblem(null);
    }
  }, [open]);
  const action = useAction(async () => {
    if (!file) return;
    setProblem(null);
    let capsule: unknown;
    try {
      capsule = JSON.parse(await file.text());
    } catch {
      setProblem('That file is not a Waypoint capsule: it could not be read as JSON.');
      return;
    }
    const result = await ep.importConversation(capsule, projectId, memory);
    const conversation = 'conversation' in result ? result.conversation : result;
    bumpConversations();
    toast(`Opened “${conversation.title}”.`, 'success');
    onClose();
    navigate(pathFor(conversation.studio ?? studio, conversation.id));
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Open a Waypoint capsule"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void action.run()} disabled={!file || action.busy}>
            {action.busy ? 'Opening…' : 'Open as a new conversation'}
          </button>
        </>
      }
    >
      <div className="stack">
        <p>Choose a capsule file exported from Waystone. It becomes a new conversation here; the file itself is not changed.</p>
        <div className="field">
          <label className="field__label" htmlFor={fileId}>
            Capsule file
          </label>
          <input id={fileId} className="fileinput" type="file" accept=".json,application/json" onChange={(event) => setFile(event.target.files?.[0] ?? null)} data-autofocus />
        </div>
        <label className="checkrow" htmlFor={memoryId}>
          <input id={memoryId} type="checkbox" checked={memory} onChange={(event) => setMemory(event.target.checked)} />
          <span>Also add the memories stored in the capsule to my memory</span>
        </label>
        {(problem || action.error) && <ErrorNote>{problem ?? action.error}</ErrorNote>}
      </div>
    </Dialog>
  );
}

export interface ConversationListProps {
  studio: Studio;
  currentId: string | null;
  /** Called after choosing something, so a drawer can close. */
  onNavigate?: () => void;
}

export function ConversationList({ studio, currentId, onNavigate }: ConversationListProps) {
  const projectId = useApp((state) => state.currentProjectId);
  const projects = useApp((state) => state.projects);
  const rev = useApp((state) => state.conversationsRev);
  const busy = useApp((state) => state.status?.busy);
  // Waypoint capsules are a desktop feature; Markdown export works everywhere.
  const capsules = useCapability('capsules');
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim(), 250);
  const list = useLoad(() => ep.listConversations({ studio, project: projectId, limit: 200 }), [studio, projectId, rev]);
  const search = useLoad<SearchHit[] | null>((signal) => (debounced ? ep.searchMessages(debounced, 40, signal) : Promise.resolve(null)), [debounced]);
  const [renaming, setRenaming] = useState<Conversation | null>(null);
  const [moving, setMoving] = useState<Conversation | null>(null);
  const [exporting, setExporting] = useState<Conversation | null>(null);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const [importing, setImporting] = useState(false);
  const searchId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => groupByRecency(list.data ?? [], (conversation) => conversation.updated_at), [list.data]);
  const noun = STUDIO_NOUN[studio];

  const go = (path: string) => {
    navigate(path);
    onNavigate?.();
  };

  const exportMarkdown = async (conversation: Conversation) => {
    try {
      const { blob, filename } = await ep.exportConversation(conversation.id, 'markdown');
      saveBlob(blob, filename ?? 'conversation.md');
    } catch (error) {
      toastError(error);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    await ep.deleteConversation(deleting.id);
    forgetChat(deleting.id);
    bumpConversations();
    if (deleting.id === currentId) navigate(pathFor(studio, 'new'), { replace: true });
  };

  const searching = debounced !== '';
  return (
    <div className="convlist">
      <div className="convlist__head">
        <ProjectSwitcher />
        <button type="button" className="btn btn--primary btn--sm" onClick={() => go(pathFor(studio, 'new'))}>
          <Plus className="icon" aria-hidden />
          New
        </button>
      </div>
      <div className="convlist__search">
        <label className="sr-only" htmlFor={searchId}>
          Search every conversation
        </label>
        <div className="searchbox">
          <Search className="icon" aria-hidden />
          <input id={searchId} className="input" type="search" placeholder="Search every conversation" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" />
        </div>
      </div>

      <div className="convlist__scroll" ref={listRef}>
        {searching ? (
          <section aria-label="Search results" aria-live="polite">
            {search.loading && !search.data && <Spinner label="Searching" />}
            {search.error && <ErrorNote onRetry={search.reload}>{search.error}</ErrorNote>}
            {search.data && search.data.length === 0 && (
              <Empty title="Nothing found" left>
                No message contains “{debounced}”. Search looks at the text of every conversation, in every studio.
              </Empty>
            )}
            {search.data && search.data.length > 0 && (
              <>
                <h2 className="convlist__group">
                  {search.data.length} {search.data.length === 1 ? 'message' : 'messages'} found
                </h2>
                <ul className="convlist__items">
                  {search.data.map((hit) => (
                    <li key={hit.message_id}>
                      <a
                        className="convitem convitem--hit"
                        href={urlFor(pathFor('chat', hit.conversation_id))}
                        onClick={(event) => {
                          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                          event.preventDefault();
                          // The conversation may belong to another studio; it redirects itself once loaded.
                          go(pathFor('chat', hit.conversation_id));
                        }}
                      >
                        <span className="convitem__title truncate">{hit.conversation_title}</span>
                        <span className="convitem__snippet">
                          <span className="convitem__who">{hit.role === 'user' ? 'You' : 'Answer'}:</span> <Snippet text={hit.snippet} query={debounced} />
                        </span>
                        <span className="convitem__meta num">{when(hit.created_at)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ) : (
          <nav aria-label={`${noun}s`}>
            {list.loading && !list.data && <Spinner label="Loading" />}
            {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
            {list.data && list.data.length === 0 && (
              <Empty title={`No ${noun}s yet`} left>
                {projectId ? 'Nothing in this project yet. ' : ''}What you start here is kept on this device, in one local database.
              </Empty>
            )}
            {groups.map((group) => (
              <section key={group.label}>
                <h2 className="convlist__group">{group.label}</h2>
                <ul className="convlist__items">
                  {group.items.map((conversation) => {
                    const answering = busy?.includes(conversation.id) ?? false;
                    const project = projectId === null && conversation.project_id ? projects.find((item) => item.id === conversation.project_id) : null;
                    const link = linkProps(pathFor(studio, conversation.id));
                    return (
                      <li key={conversation.id} className="convrow">
                        <a
                          className="convitem"
                          href={link.href}
                          aria-current={conversation.id === currentId ? 'page' : undefined}
                          onClick={(event) => {
                            link.onClick(event);
                            if (event.defaultPrevented) onNavigate?.();
                          }}
                        >
                          <span className="convitem__title truncate">{conversation.title || 'Untitled'}</span>
                          <span className="convitem__meta num">
                            {answering ? (
                              <span className="convitem__busy">
                                <span className="pulse" aria-hidden /> answering
                              </span>
                            ) : (
                              when(conversation.updated_at)
                            )}
                            {project ? ` · ${project.name}` : ''}
                          </span>
                        </a>
                        <Menu
                          label={`Actions for ${conversation.title || 'this conversation'}`}
                          align="end"
                          trigger={(props) => (
                            <button type="button" className="btn btn--ghost btn--icon btn--sm convrow__more" {...props} aria-label={`Actions for ${conversation.title || 'this conversation'}`}>
                              <Ellipsis className="icon" aria-hidden />
                            </button>
                          )}
                        >
                          <MenuItem onSelect={() => setRenaming(conversation)} icon={<Pencil className="icon" aria-hidden />}>
                            Rename
                          </MenuItem>
                          <MenuItem onSelect={() => setMoving(conversation)} icon={<FolderOpen className="icon" aria-hidden />}>
                            Move to a project
                          </MenuItem>
                          <MenuSeparator />
                          <MenuItem onSelect={() => void exportMarkdown(conversation)} icon={<Download className="icon" aria-hidden />}>
                            Export as Markdown
                          </MenuItem>
                          {capsules && (
                            <MenuItem onSelect={() => setExporting(conversation)} icon={<Download className="icon" aria-hidden />}>
                              Export as a capsule
                            </MenuItem>
                          )}
                          <MenuSeparator />
                          <MenuItem danger onSelect={() => setDeleting(conversation)} icon={<Trash2 className="icon" aria-hidden />}>
                            Delete
                          </MenuItem>
                        </Menu>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </nav>
        )}
      </div>

      {capsules && (
        <div className="convlist__foot">
          <button type="button" className="btn btn--ghost btn--sm btn--block" onClick={() => setImporting(true)}>
            <Upload className="icon icon--sm" aria-hidden />
            Open a capsule
          </button>
        </div>
      )}

      <RenameDialog conversation={renaming} onClose={() => setRenaming(null)} />
      <MoveDialog conversation={moving} onClose={() => setMoving(null)} />
      <ExportDialog conversation={exporting} onClose={() => setExporting(null)} />
      <ImportDialog open={importing} onClose={() => setImporting(false)} studio={studio} />
      <ConfirmDialog open={deleting !== null} onClose={() => setDeleting(null)} title="Delete this conversation?" confirmLabel="Delete" danger onConfirm={remove}>
        “{deleting?.title || 'Untitled'}” and its messages are removed from this device. This cannot be undone.
        {deleting && (busy?.includes(deleting.id) ?? false) ? ' An answer is still being written in it; that stops too.' : ''}
      </ConfirmDialog>
    </div>
  );
}

