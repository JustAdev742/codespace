// The folder views of the Code studio's side panel: the file tree with a viewer and editor,
// a command runner, and the uncommitted changes. Everything here is the user's own action;
// the assistant's edits and commands go through the approval dialog instead.

import { ChevronRight, File as FileIcon, Folder, FolderOpen, GitBranch, Pencil, Play, RefreshCw, Save, Search, TriangleAlert } from 'lucide-react';
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { errorMessage, isAbort, isUnavailable } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { RunResult, TreeEntry } from '../../api/types';
import { DiffView, diffStats } from '../../components/DiffView';
import { Dialog } from '../../components/overlay';
import { CopyButton, Empty, ErrorNote, Spinner, UnavailableNote } from '../../components/ui';
import { formatBytes, formatDuration, plural } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { createStore, useStore } from '../../lib/store';
import { toast, useApp } from '../../state/app';
import { highlight, languageForPath, languageLabel, resolveLanguage } from '../chat/highlight';

// ---- files ----

const ROOT_DEPTH = 4;
const BRANCH_DEPTH = 3;

interface Tree {
  /** Children of each directory ('' is the folder itself), in the server's order. */
  children: Map<string, TreeEntry[]>;
  /** Directories whose children are known. */
  loaded: Set<string>;
  truncated: boolean;
}

function parentOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

function depthOf(path: string): number {
  return path === '' ? 0 : path.split('/').length;
}

/** Fold a listing of `base` (to `depth` levels below it) into the tree. */
export function mergeTree(tree: Tree | null, base: string, depth: number, entries: TreeEntry[], truncated: boolean): Tree {
  const children = new Map(tree?.children ?? []);
  const loaded = new Set(tree?.loaded ?? []);
  const baseDepth = depthOf(base);
  // Everything under `base` is replaced by what the server just said.
  for (const key of [...children.keys()]) {
    if (key === base || key.startsWith(base === '' ? '' : `${base}/`)) children.delete(key);
  }
  children.set(base, []);
  loaded.add(base);
  for (const entry of entries) {
    const parent = parentOf(entry.path);
    const list = children.get(parent);
    if (list) list.push(entry);
    else children.set(parent, [entry]);
    // A directory closer than the listing's edge has all its children in the listing.
    if (entry.dir && depthOf(entry.path) - baseDepth < depth) {
      loaded.add(entry.path);
      if (!children.has(entry.path)) children.set(entry.path, []);
    }
  }
  return { children, loaded, truncated: truncated || (tree?.truncated ?? false) };
}

function TreeLevel({ tree, parent, open, loading, selected, onToggle, onOpenFile, level }: { tree: Tree; parent: string; open: Set<string>; loading: Set<string>; selected: string | null; onToggle: (path: string) => void; onOpenFile: (path: string) => void; level: number }) {
  const entries = tree.children.get(parent) ?? [];
  if (entries.length === 0) {
    return parent === '' ? null : <p className="filetree__empty">{loading.has(parent) ? 'Reading…' : 'Empty'}</p>;
  }
  return (
    <ul className="filetree__list" style={{ '--level': level } as React.CSSProperties}>
      {entries.map((entry) => {
        if (entry.dir) {
          const isOpen = open.has(entry.path);
          return (
            <li key={entry.path}>
              <button type="button" className="filetree__row" aria-expanded={isOpen} onClick={() => onToggle(entry.path)}>
                <ChevronRight className="icon icon--sm filetree__chev" aria-hidden />
                {isOpen ? <FolderOpen className="icon icon--sm" aria-hidden /> : <Folder className="icon icon--sm" aria-hidden />}
                <span className="truncate">{entry.name}</span>
              </button>
              {isOpen && <TreeLevel tree={tree} parent={entry.path} open={open} loading={loading} selected={selected} onToggle={onToggle} onOpenFile={onOpenFile} level={level + 1} />}
            </li>
          );
        }
        return (
          <li key={entry.path}>
            <button type="button" className="filetree__row filetree__row--file" aria-current={selected === entry.path ? 'true' : undefined} onClick={() => onOpenFile(entry.path)}>
              <FileIcon className="icon icon--sm" aria-hidden />
              <span className="truncate">{entry.name}</span>
              <span className="filetree__size num">{formatBytes(entry.bytes)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function WorkspaceFiles({ workspaceId }: { workspaceId: string }) {
  const rev = useApp((state) => state.conversationsRev);
  const [tree, setTree] = useState<Tree | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const filterId = useId();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const readRoot = (keep: boolean) => {
    ep.workspaceTree(workspaceId, '', ROOT_DEPTH).then(
      (result) => {
        if (!alive.current) return;
        setError(null);
        setUnavailable(false);
        setTree((current) => {
          const next = mergeTree(null, '', ROOT_DEPTH, result.entries, result.truncated);
          if (!keep || !current) return next;
          // Keep deeper listings that were opened by hand, when their folder still exists.
          for (const [key, list] of current.children) {
            if (!next.children.has(key) && next.children.get(parentOf(key))?.some((entry) => entry.path === key)) {
              next.children.set(key, list);
              if (current.loaded.has(key)) next.loaded.add(key);
            }
          }
          return next;
        });
      },
      (e: unknown) => {
        if (!alive.current || isAbort(e)) return;
        setError(errorMessage(e));
        setUnavailable(isUnavailable(e));
      },
    );
  };

  // A new folder starts from nothing; a finished turn may have changed files, so look again.
  useEffect(() => {
    setTree(null);
    setOpen(new Set());
    setFile(null);
    setFilter('');
    readRoot(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    readRoot(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);

  const toggle = (path: string) => {
    const isOpen = open.has(path);
    setOpen((current) => {
      const next = new Set(current);
      if (isOpen) next.delete(path);
      else next.add(path);
      return next;
    });
    if (!isOpen && tree && !tree.loaded.has(path) && !loading.has(path)) {
      setLoading((current) => new Set(current).add(path));
      ep.workspaceTree(workspaceId, path, BRANCH_DEPTH)
        .then(
          (result) => {
            if (alive.current) setTree((current) => mergeTree(current, path, BRANCH_DEPTH, result.entries, result.truncated));
          },
          (e: unknown) => {
            if (alive.current && !isAbort(e)) toast(errorMessage(e), 'error');
          },
        )
        .finally(() => {
          if (alive.current)
            setLoading((current) => {
              const next = new Set(current);
              next.delete(path);
              return next;
            });
        });
    }
  };

  const matches = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle || !tree) return null;
    const found: TreeEntry[] = [];
    for (const list of tree.children.values()) {
      for (const entry of list) {
        if (!entry.dir && entry.path.toLowerCase().includes(needle)) found.push(entry);
      }
    }
    found.sort((a, b) => a.path.localeCompare(b.path));
    return found.slice(0, 200);
  }, [filter, tree]);

  if (unavailable) return <UnavailableNote what="Browsing a folder" />;
  if (error && !tree) return <ErrorNote onRetry={() => readRoot(false)}>{error}</ErrorNote>;
  if (!tree) return <Spinner label="Reading the folder" />;

  const rootEmpty = (tree.children.get('') ?? []).length === 0;
  return (
    <div className="filetree">
      <div className="filetree__tools">
        <label className="sr-only" htmlFor={filterId}>
          Find a file by name
        </label>
        <div className="searchbox grow">
          <Search className="icon" aria-hidden />
          <input id={filterId} className="input" type="search" placeholder="Find a file by name" value={filter} onChange={(event) => setFilter(event.target.value)} autoComplete="off" spellCheck={false} />
        </div>
        <button type="button" className="btn btn--ghost btn--icon" aria-label="Read the folder again" title="Read the folder again" onClick={() => readRoot(true)}>
          <RefreshCw className="icon" aria-hidden />
        </button>
      </div>
      {error && <ErrorNote onRetry={() => readRoot(true)}>{error}</ErrorNote>}
      {tree.truncated && (
        <p className="filetree__note">
          <TriangleAlert className="icon icon--sm" aria-hidden /> The folder is large, so this list is not complete. Open a subfolder to see more of it.
        </p>
      )}
      {rootEmpty ? (
        <Empty title="Nothing to show" left>
          The folder is empty, or everything in it is ignored by its .gitignore.
        </Empty>
      ) : matches ? (
        matches.length === 0 ? (
          <Empty title="No file matches" left>
            Only folders that have been opened in this list are searched.
          </Empty>
        ) : (
          <ul className="filetree__list filetree__list--flat" aria-label="Matching files">
            {matches.map((entry) => (
              <li key={entry.path}>
                <button type="button" className="filetree__row filetree__row--file" onClick={() => setFile(entry.path)}>
                  <FileIcon className="icon icon--sm" aria-hidden />
                  <span className="truncate filetree__path">{entry.path}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <nav aria-label="Files in the folder">
          <TreeLevel tree={tree} parent="" open={open} loading={loading} selected={file} onToggle={toggle} onOpenFile={setFile} level={0} />
        </nav>
      )}
      <p className="filetree__foot">Files that .gitignore ignores, .git and generated folders are left out.</p>
      <FileDialog workspaceId={workspaceId} path={file} onClose={() => setFile(null)} onSaved={() => readRoot(true)} />
    </div>
  );
}

// ---- one file: read, then edit and save ----

const Code = memo(function Code({ text, language }: { text: string; language: string | null }) {
  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n').length : text.split('\n').length;
  const gutter = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join('\n'), [lines]);
  return (
    <div className="fileview" role="region" aria-label="File contents" tabIndex={0}>
      <pre className="fileview__gutter" aria-hidden>
        {gutter}
      </pre>
      <pre className="fileview__code">
        <code className="hljs">{highlight(text, language)}</code>
      </pre>
    </div>
  );
});

function FileDialog({ workspaceId, path, onClose, onSaved }: { workspaceId: string; path: string | null; onClose: () => void; onSaved: () => void }) {
  const file = useLoad((signal) => (path ? ep.workspaceFile(workspaceId, path).then((result) => (signal.aborted ? null : result)) : Promise.resolve(null)), [workspaceId, path]);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const editorId = useId();

  useEffect(() => {
    setDraft(null);
    setSaveError(null);
    setLeaving(false);
  }, [path]);

  const data = file.data && file.data.path === path ? file.data : null;
  const editing = draft !== null;
  const dirty = editing && data !== null && draft !== data.text;
  const language = data ? (resolveLanguage(data.language) ?? languageForPath(data.path)) : null;

  const close = () => {
    if (dirty && !leaving) {
      setLeaving(true);
      return;
    }
    onClose();
  };

  const save = async () => {
    if (!path || draft === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await ep.saveWorkspaceFile(workspaceId, path, draft);
      file.setData((previous) => (previous ? { ...previous, text: draft, bytes: saved.bytes } : previous));
      setDraft(null);
      setLeaving(false);
      toast(`Saved ${path}.`, 'success');
      onSaved();
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={path !== null}
      onClose={close}
      title={path ?? 'File'}
      wide
      dismissOnScrim={!dirty}
      footer={
        data ? (
          editing ? (
            <>
              <span className="grow muted">{dirty ? 'Unsaved changes' : 'No changes yet'}</span>
              <button
                type="button"
                className="btn"
                disabled={saving}
                onClick={() => {
                  setDraft(null);
                  setLeaving(false);
                  setSaveError(null);
                }}
              >
                {dirty ? 'Discard changes' : 'Stop editing'}
              </button>
              <button type="button" className="btn btn--primary" disabled={saving || !dirty} onClick={() => void save()}>
                <Save className="icon" aria-hidden />
                {saving ? 'Saving…' : 'Save'}
              </button>
            </>
          ) : (
            <>
              <span className="grow muted num">
                {languageLabel(language ?? data.language)} · {formatBytes(data.bytes)}
              </span>
              <CopyButton text={data.text} label="Copy the file" small={false} withText />
              <button type="button" className="btn" disabled={data.truncated} onClick={() => setDraft(data.text)} title={data.truncated ? 'Too large to edit here' : undefined}>
                <Pencil className="icon" aria-hidden />
                Edit
              </button>
            </>
          )
        ) : undefined
      }
    >
      <div className="filedialog">
        {file.error && !data && <ErrorNote onRetry={file.reload}>{file.error}</ErrorNote>}
        {!data && !file.error && <Spinner label="Reading the file" />}
        {data && data.truncated && (
          <div className="notice notice--caution" role="status">
            <TriangleAlert className="icon" aria-hidden />
            <div>Only the first part of this file is shown, because it is larger than 512 KiB. It cannot be edited here: saving would cut it short.</div>
          </div>
        )}
        {leaving && (
          <div className="notice notice--caution" role="alert">
            <TriangleAlert className="icon" aria-hidden />
            <div className="grow">You have changes that are not saved.</div>
            <button type="button" className="btn btn--sm" onClick={() => setLeaving(false)}>
              Keep editing
            </button>
            <button type="button" className="btn btn--sm btn--danger" onClick={onClose}>
              Close without saving
            </button>
          </div>
        )}
        {saveError && <ErrorNote>{saveError}</ErrorNote>}
        {data &&
          (editing ? (
            <>
              <label className="sr-only" htmlFor={editorId}>
                Contents of {data.path}
              </label>
              <textarea id={editorId} className="textarea input--mono fileedit" value={draft} onChange={(event) => setDraft(event.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" data-autofocus />
            </>
          ) : data.text === '' ? (
            <p className="muted">This file is empty.</p>
          ) : (
            <Code text={data.text} language={language} />
          ))}
      </div>
    </Dialog>
  );
}

// ---- run a command ----

interface RunRecord {
  id: number;
  command: string;
  result: RunResult | null;
  error: string | null;
}

interface RunState {
  runs: RunRecord[];
  running: { id: number; command: string; startedAt: number } | null;
  command: string;
}

const runStores = new Map<string, ReturnType<typeof createStore<RunState>>>();
const runAborts = new Map<string, AbortController>();
let runId = 0;

function runStore(workspaceId: string) {
  let store = runStores.get(workspaceId);
  if (!store) {
    store = createStore<RunState>({ runs: [], running: null, command: '' });
    runStores.set(workspaceId, store);
  }
  return store;
}

function startRun(workspaceId: string, command: string, timeoutSeconds: number): void {
  const store = runStore(workspaceId);
  if (store.get().running) return;
  const id = ++runId;
  const abort = new AbortController();
  runAborts.set(workspaceId, abort);
  store.patch({ running: { id, command, startedAt: Date.now() } });
  const finish = (record: RunRecord | null) => {
    runAborts.delete(workspaceId);
    store.set((state) => ({ ...state, running: null, runs: record ? [record, ...state.runs].slice(0, 8) : state.runs }));
  };
  ep.runInWorkspace(workspaceId, command, abort.signal, timeoutSeconds).then(
    (result) => finish({ id, command, result, error: null }),
    (error: unknown) => finish(isAbort(error) ? { id, command, result: null, error: 'You stopped waiting for this command. It may have kept running until its time limit.' } : { id, command, result: null, error: errorMessage(error) }),
  );
}

function Output({ label, text }: { label: string; text: string }) {
  return (
    <div className="runout">
      <div className="runout__head">
        <span className="runout__label">{label}</span>
        <CopyButton text={text} label={`Copy ${label.toLowerCase()}`} />
      </div>
      <pre className="runout__pre" tabIndex={0} aria-label={label}>
        {text}
      </pre>
    </div>
  );
}

function RunView({ record }: { record: RunRecord }) {
  const result = record.result;
  const ok = result !== null && result.code === 0 && !result.timed_out;
  return (
    <li className="run">
      <div className="run__head">
        <code className="run__command">{record.command}</code>
        {result && (
          <span className={`badge ${ok ? 'badge--lichen' : 'badge--ochre'}`}>
            {result.timed_out ? 'Timed out' : result.code === null ? 'Ended without an exit code' : `Exit ${result.code}`}
          </span>
        )}
      </div>
      {result && (
        <p className="run__meta num">
          {formatDuration(result.duration_ms)} · sandbox: {result.isolation}
          {result.truncated ? ' · output cut short' : ''}
        </p>
      )}
      {record.error && <ErrorNote>{record.error}</ErrorNote>}
      {result && result.stdout !== '' && <Output label="Output" text={result.stdout} />}
      {result && result.stderr !== '' && <Output label="Errors" text={result.stderr} />}
      {result && result.stdout === '' && result.stderr === '' && <p className="run__meta">The command printed nothing.</p>}
    </li>
  );
}

const LIMITS = [
  { seconds: 120, label: '2 minutes' },
  { seconds: 300, label: '5 minutes' },
  { seconds: 600, label: '10 minutes' },
];

export function WorkspaceRun({ workspaceId }: { workspaceId: string }) {
  const sandbox = useApp((state) => state.status?.sandbox ?? null);
  const state = useStore(runStore(workspaceId), (value) => value);
  const [limit, setLimit] = useState(120);
  const [, setTick] = useState(0);
  const commandId = useId();
  const limitId = useId();
  const store = runStore(workspaceId);

  useEffect(() => {
    if (!state.running) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [state.running]);

  const command = state.command;
  const submit = () => {
    const text = command.trim();
    if (text === '' || state.running) return;
    startRun(workspaceId, text, limit);
  };

  return (
    <div className="runpane">
      {sandbox && (
        <p className={`runpane__sandbox${sandbox.runs_code ? '' : ' runpane__sandbox--warn'}`}>
          {!sandbox.runs_code && <TriangleAlert className="icon icon--sm" aria-hidden />}
          <span>
            <strong>Sandbox: {sandbox.isolation}.</strong> {sandbox.description}
          </span>
        </p>
      )}
      <form
        className="runpane__form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor={commandId}>
            Command to run in the folder
          </label>
          <input id={commandId} className="input input--mono" value={command} onChange={(event) => store.patch({ command: event.target.value })} placeholder="for example: git status" autoComplete="off" autoCapitalize="off" spellCheck={false} />
        </div>
        <div className="runpane__row">
          <label className="sr-only" htmlFor={limitId}>
            Time limit
          </label>
          <select id={limitId} className="select" value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
            {LIMITS.map((item) => (
              <option key={item.seconds} value={item.seconds}>
                Limit: {item.label}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn--primary" disabled={command.trim() === '' || state.running !== null}>
            <Play className="icon" aria-hidden />
            Run
          </button>
        </div>
      </form>
      {state.running && (
        <div className="notice" role="status">
          <Spinner />
          <div className="grow">
            Running <code>{state.running.command}</code>
            <span className="num"> · {formatDuration(Math.max(0, Math.floor((Date.now() - state.running.startedAt) / 1000) * 1000))}</span>. The output appears when the command ends.
          </div>
          <button type="button" className="btn btn--sm" onClick={() => runAborts.get(workspaceId)?.abort()}>
            Stop waiting
          </button>
        </div>
      )}
      {state.runs.length === 0 && !state.running ? (
        <Empty title="Nothing has been run yet" left>
          A command you type here runs once, in the sandbox, with this folder as its working directory. The assistant's own commands ask for your approval in the conversation.
        </Empty>
      ) : (
        <ol className="runs" aria-label="Commands run, newest first">
          {state.runs.map((record) => (
            <RunView key={record.id} record={record} />
          ))}
        </ol>
      )}
    </div>
  );
}

// ---- uncommitted changes ----

const STATE_LABEL: Record<string, string> = { modified: 'Changed', added: 'Added', deleted: 'Deleted', renamed: 'Renamed', untracked: 'New', conflict: 'Conflict' };

export function WorkspaceChanges({ workspaceId }: { workspaceId: string }) {
  const rev = useApp((state) => state.conversationsRev);
  const git = useLoad(() => ep.workspaceGit(workspaceId), [workspaceId, rev]);
  if (git.unavailable) return <UnavailableNote what="Looking at changes" />;
  if (git.error && !git.data) return <ErrorNote onRetry={git.reload}>{git.error}</ErrorNote>;
  if (!git.data) return <Spinner label="Reading the repository" />;
  const data = git.data;
  if (!data.is_repo) {
    return (
      <Empty title="This folder is not a Git repository" left>
        When the folder is under Git, the files changed since the last commit and their differences are shown here. Waystone only reads the repository; it never commits.
      </Empty>
    );
  }
  const stats = diffStats(data.diff);
  return (
    <div className="changes">
      <div className="changes__head">
        <span className="changes__branch">
          <GitBranch className="icon icon--sm" aria-hidden />
          <span className="sr-only">Branch: </span>
          {data.branch ?? 'No branch'}
        </span>
        <span className="grow muted num">
          {data.files.length === 0 ? 'No changes' : `${data.files.length} ${plural(data.files.length, 'file')} changed`}
          {data.diff ? ` · +${stats.added} −${stats.removed}` : ''}
        </span>
        <button type="button" className="btn btn--ghost btn--icon" aria-label="Read the changes again" title="Read the changes again" onClick={git.reload} disabled={git.loading}>
          <RefreshCw className="icon" aria-hidden />
        </button>
      </div>
      {git.error && <ErrorNote onRetry={git.reload}>{git.error}</ErrorNote>}
      {data.files.length === 0 ? (
        <Empty title="Nothing has changed" left>
          The folder matches its last commit.
        </Empty>
      ) : (
        <ul className="changes__files">
          {data.files.map((item) => (
            <li key={item.path}>
              <span className={`badge badge--outline changes__state changes__state--${item.state}`}>{STATE_LABEL[item.state] ?? item.state}</span>
              <span className="mono break">{item.path}</span>
            </li>
          ))}
        </ul>
      )}
      {data.diff !== '' && <DiffView diff={data.diff} label="Differences since the last commit" />}
      {data.truncated && <p className="muted">The differences are long, so only the first part is shown.</p>}
      {data.files.length > 0 && data.diff === '' && <p className="muted">New files that Git does not track yet have no differences to show.</p>}
    </div>
  );
}
