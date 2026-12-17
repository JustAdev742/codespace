// Folders the user has authorised for the coding assistant: choosing one, authorising a new
// one by its absolute path, and the permissions that belong to a folder.

import { Check, ChevronDown, Folder, FolderPlus, Settings2, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { errorMessage, isUnavailable } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { Workspace } from '../../api/types';
import { Dialog, Menu, MenuItem, MenuLabel, MenuSeparator } from '../../components/overlay';
import { ConfirmDialog, ErrorNote, Spinner, ToggleRow, UnavailableNote } from '../../components/ui';
import { useAction } from '../../lib/hooks';
import { createStore, useStore } from '../../lib/store';
import { toast, useApp } from '../../state/app';

interface WorkspaceState {
  list: Workspace[] | null;
  error: string | null;
  unavailable: boolean;
  /** The folder a new coding session will use. Remembered on this device. */
  pending: string | null;
}

const KEY = 'waystone.workspace';

function remembered(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

const store = createStore<WorkspaceState>({ list: null, error: null, unavailable: false, pending: remembered() });
let loading: Promise<void> | null = null;

export function refreshWorkspaces(): Promise<void> {
  loading ??= ep
    .listWorkspaces()
    .then(
      (list) => {
        const state = store.get();
        const pending = state.pending && list.some((item) => item.id === state.pending) ? state.pending : null;
        store.set({ list, error: null, unavailable: false, pending });
      },
      (error: unknown) => store.patch({ error: errorMessage(error), unavailable: isUnavailable(error) }),
    )
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function useWorkspaces(): WorkspaceState {
  const state = useStore(store, (value) => value);
  useEffect(() => {
    if (store.get().list === null) void refreshWorkspaces();
  }, []);
  return state;
}

/** The folder a new coding session will use. Does not load the list. */
export function usePendingWorkspace(): string | null {
  return useStore(store, (value) => value.pending);
}

export function getPendingWorkspace(): string | null {
  return store.get().pending;
}

export function setPendingWorkspace(id: string | null): void {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // optional
  }
  store.patch({ pending: id });
}

export function workspaceById(list: Workspace[] | null, id: string | null | undefined): Workspace | null {
  if (!id || !list) return null;
  return list.find((item) => item.id === id) ?? null;
}

/** Authorise a folder by its absolute path. */
export function AuthoriseForm({ onDone, autoFocus }: { onDone: (workspace: Workspace) => void; autoFocus?: boolean }) {
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const pathId = useId();
  const nameId = useId();
  const action = useAction(async () => {
    const workspace = await ep.createWorkspace(path.trim(), name.trim() || undefined);
    await refreshWorkspaces();
    setPath('');
    setName('');
    onDone(workspace);
  });
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (path.trim()) void action.run();
      }}
    >
      <div className="field">
        <label className="field__label" htmlFor={pathId}>
          Full path of the folder
        </label>
        <input id={pathId} className="input input--mono" value={path} onChange={(event) => setPath(event.target.value)} placeholder="/home/you/projects/my-app" autoComplete="off" autoCapitalize="off" spellCheck={false} data-autofocus={autoFocus || undefined} />
        <p className="field__hint">The system root, your home folder itself and Waystone's own data folder cannot be authorised.</p>
      </div>
      <div className="field">
        <label className="field__label" htmlFor={nameId}>
          Name <span className="field__optional">(optional)</span>
        </label>
        <input id={nameId} className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Shown in the folder list" />
      </div>
      {action.error && <ErrorNote>{action.error}</ErrorNote>}
      <div>
        <button type="submit" className="btn btn--primary" disabled={action.busy || path.trim() === ''}>
          <FolderPlus className="icon" aria-hidden />
          {action.busy ? 'Authorising…' : 'Authorise this folder'}
        </button>
      </div>
    </form>
  );
}

export function SafetyNote() {
  const sandbox = useApp((state) => state.status?.sandbox ?? null);
  return (
    <div className="safety">
      <h3 className="safety__title">
        <ShieldCheck className="icon" aria-hidden />
        What authorising a folder allows
      </h3>
      <ul className="safety__list">
        <li>The assistant can read files inside the folder, and nowhere else. Links that lead out of it are refused.</li>
        <li>It asks before it edits a file or runs a command, unless you allow that for the folder. Anything that could destroy work always asks.</li>
        <li>Commands run in a sandbox without network access.</li>
      </ul>
      {sandbox && (
        <p className={`safety__sandbox${sandbox.runs_code ? '' : ' safety__sandbox--warn'}`}>
          {!sandbox.runs_code && <TriangleAlert className="icon icon--sm" aria-hidden />}
          <span>
            <strong>Sandbox on this device:</strong> {sandbox.description || sandbox.isolation}
          </span>
        </p>
      )}
    </div>
  );
}

export function AuthoriseDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (workspace: Workspace) => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Authorise a folder">
      <div className="stack">
        <AuthoriseForm
          autoFocus
          onDone={(workspace) => {
            onDone(workspace);
            onClose();
          }}
        />
        <SafetyNote />
      </div>
    </Dialog>
  );
}

/** Permissions for one folder: automatic edits, commands that may run unasked, and withdrawal. */
export function WorkspaceSettings({ workspace, onClose, onRemoved }: { workspace: Workspace | null; onClose: () => void; onRemoved: (id: string) => void }) {
  const [commands, setCommands] = useState('');
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const commandsId = useId();
  const nameId = useId();
  const current = workspace;

  useEffect(() => {
    if (workspace) {
      setCommands(workspace.allowed_commands.join('\n'));
      setName(workspace.name);
      setError(null);
    }
  }, [workspace]);

  const patch = async (change: Parameters<typeof ep.updateWorkspace>[1], done?: string) => {
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      await ep.updateWorkspace(current.id, change);
      await refreshWorkspaces();
      if (done) toast(done, 'success');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const live = useWorkspaces().list?.find((item) => item.id === current?.id) ?? current;

  return (
    <>
      <Dialog open={workspace !== null && !confirm} onClose={onClose} title="Folder permissions" wide>
        {live && (
          <div className="stack">
            <dl className="facts">
              <dt>Folder</dt>
              <dd className="mono">{live.path}</dd>
            </dl>
            <form
              className="row row--wrap"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim() && name.trim() !== live.name) void patch({ name: name.trim() }, 'Renamed.');
              }}
            >
              <div className="field grow">
                <label className="field__label" htmlFor={nameId}>
                  Name
                </label>
                <input id={nameId} className="input" value={name} onChange={(event) => setName(event.target.value)} />
              </div>
              <button type="submit" className="btn settings__inline" disabled={busy || name.trim() === '' || name.trim() === live.name}>
                Rename
              </button>
            </form>

            <ToggleRow title="Apply edits without asking" checked={live.auto_edit} onChange={(next) => void patch({ auto_edit: next })} disabled={busy}>
              When this is on, the assistant changes files in this folder directly. A change that empties a file or removes far more than it adds still asks first.
            </ToggleRow>

            <div className="field">
              <label className="field__label" htmlFor={commandsId}>
                Commands that may run without asking
              </label>
              <textarea id={commandsId} className="textarea input--mono" rows={4} value={commands} onChange={(event) => setCommands(event.target.value)} placeholder={'pytest\ncargo test'} spellCheck={false} autoCapitalize="off" />
              <p className="field__hint">
                One command prefix per line. A command runs unasked only if it starts with one of these, is a single plain command, and the sandbox confines files. Entries that could destroy work are refused.
              </p>
              <div>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void patch(
                      {
                        allowed_commands: commands
                          .split('\n')
                          .map((line) => line.trim())
                          .filter(Boolean),
                      },
                      'Allowed commands saved.',
                    )
                  }
                >
                  Save commands
                </button>
              </div>
            </div>

            {error && <ErrorNote>{error}</ErrorNote>}

            <div className="dangerzone">
              <div className="grow">
                <strong>Withdraw authorisation</strong>
                <p className="muted">Waystone forgets this folder. Its files are not touched.</p>
              </div>
              <button type="button" className="btn btn--danger" onClick={() => setConfirm(true)}>
                Withdraw
              </button>
            </div>
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Withdraw this folder?"
        confirmLabel="Withdraw"
        danger
        onConfirm={async () => {
          if (!current) return;
          await ep.deleteWorkspace(current.id);
          await refreshWorkspaces();
          onRemoved(current.id);
          onClose();
        }}
      >
        The assistant will no longer be able to read or change anything in <span className="mono">{current?.path}</span>. The files stay exactly as they are.
      </ConfirmDialog>
    </>
  );
}

/** The folder control in the Code studio's top bar. */
export function WorkspaceMenu({ currentId, onPick, compact }: { currentId: string | null; onPick: (id: string | null) => void; compact?: boolean }) {
  const { list, unavailable } = useWorkspaces();
  const [authorise, setAuthorise] = useState(false);
  const [settings, setSettings] = useState<Workspace | null>(null);
  const current = workspaceById(list, currentId);
  if (unavailable) return null;
  return (
    <>
      <Menu
        label="Folder"
        align="end"
        trigger={(props) => (
          <button type="button" className="btn btn--sm wsbutton" data-chosen={current ? 'true' : undefined} {...props} title={current ? current.path : 'Choose the folder the assistant may work in'}>
            <Folder className="icon icon--sm" aria-hidden />
            <span className="truncate wsbutton__label">
              <span className="sr-only">Folder: </span>
              {current ? current.name : compact ? 'Folder' : 'Choose a folder'}
            </span>
            <ChevronDown className="icon icon--sm wsbutton__chev" aria-hidden />
          </button>
        )}
      >
        <MenuLabel>The folder this session works in</MenuLabel>
        {(list ?? []).map((workspace) => (
          <MenuItem key={workspace.id} checked={workspace.id === currentId} onSelect={() => onPick(workspace.id)} icon={workspace.id === currentId ? <Check className="icon" aria-hidden /> : <span className="icon" />}>
            <span className="menu__two">
              <span>{workspace.name}</span>
              <span className="menu__sub mono">{workspace.path}</span>
            </span>
          </MenuItem>
        ))}
        {list && list.length > 0 && (
          <MenuItem checked={currentId === null} onSelect={() => onPick(null)} icon={currentId === null ? <Check className="icon" aria-hidden /> : <span className="icon" />}>
            No folder
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem onSelect={() => setAuthorise(true)} icon={<FolderPlus className="icon" aria-hidden />}>
          Authorise a folder
        </MenuItem>
        {current && (
          <MenuItem onSelect={() => setSettings(current)} icon={<Settings2 className="icon" aria-hidden />}>
            Permissions for {current.name}
          </MenuItem>
        )}
      </Menu>
      <AuthoriseDialog open={authorise} onClose={() => setAuthorise(false)} onDone={(workspace) => onPick(workspace.id)} />
      <WorkspaceSettings
        workspace={settings}
        onClose={() => setSettings(null)}
        onRemoved={(id) => {
          if (id === currentId) onPick(null);
        }}
      />
    </>
  );
}

/** The empty state of a new coding session: choose or authorise a folder. */
export function CodeEmpty({ currentId, onPick }: { currentId: string | null; onPick: (id: string | null) => void }) {
  const { list, error, unavailable } = useWorkspaces();
  const current = workspaceById(list, currentId);
  return (
    <div className="codeempty">
      <h2 className="starters__title">Work on code in a folder you choose</h2>
      <p className="starters__lede">
        Ask about code here like in any conversation. With a folder authorised, you can browse and edit its files, run commands in a sandbox, and switch on <strong>Agent</strong> to let the assistant read, change and test the project itself, asking
        before each edit or command.
      </p>
      {unavailable && <UnavailableNote what="Working in folders" />}
      {error && !unavailable && <ErrorNote onRetry={() => void refreshWorkspaces()}>{error}</ErrorNote>}
      {list === null && !error && <Spinner label="Looking for authorised folders" />}
      {list && (
        <div className="codeempty__cols">
          <section className="card card__body" aria-labelledby="ce-folders">
            <h3 id="ce-folders" className="codeempty__h">
              {list.length === 0 ? 'No folder is authorised yet' : 'Authorised folders'}
            </h3>
            {list.length > 0 && (
              <ul className="folderlist">
                {list.map((workspace) => (
                  <li key={workspace.id}>
                    <button type="button" className="folderitem" aria-pressed={workspace.id === currentId} onClick={() => onPick(workspace.id === currentId ? null : workspace.id)}>
                      <Folder className="icon" aria-hidden />
                      <span className="grow">
                        <span className="folderitem__name">{workspace.name}</span>
                        <span className="folderitem__path mono">{workspace.path}</span>
                      </span>
                      {workspace.id === currentId && <Check className="icon" aria-hidden />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {current && <p className="muted">This session will work in “{current.name}”.</p>}
            <h4 className="codeempty__h codeempty__h--sub">Authorise another folder</h4>
            <AuthoriseForm onDone={(workspace) => onPick(workspace.id)} />
          </section>
          <SafetyNote />
        </div>
      )}
    </div>
  );
}
