// Memory: the notes Waystone keeps in mind. Only the user writes here.

import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import * as ep from '../../api/endpoints';
import type { MemoryItem, Project } from '../../api/types';
import { ConfirmDialog, Empty, ErrorNote, Spinner, Switch, ToggleRow } from '../../components/ui';
import { formatDate, plural } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import { toast, toastError, updateSettings, useApp } from '../../state/app';
import { Page, Section } from '../shell/Chrome';

const SOURCE_LABEL: Record<string, string> = {
  user: 'Written by you',
  imported: 'Came with a capsule you opened',
};

function AddForm({ projects, defaultProject, onAdded }: { projects: Project[]; defaultProject: string | null; onAdded: (item: MemoryItem) => void }) {
  const [text, setText] = useState('');
  const [scope, setScope] = useState<string>(defaultProject ?? '');
  const textId = useId();
  const scopeId = useId();
  const action = useAction(async () => {
    const item = await ep.addMemory(text.trim(), scope || null);
    setText('');
    onAdded(item);
    toast('Saved to memory.', 'success');
  });
  return (
    <form
      className="memoryadd"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) void action.run();
      }}
    >
      <div className="field">
        <label className="field__label" htmlFor={textId}>
          Something to keep in mind
        </label>
        <textarea id={textId} className="textarea" rows={2} value={text} onChange={(event) => setText(event.target.value)} placeholder="For example: I write British English. I garden in a cold climate." maxLength={2000} />
      </div>
      <div className="memoryadd__row">
        <div className="field">
          <label className="field__label" htmlFor={scopeId}>
            Applies to
          </label>
          <select id={scopeId} className="select" value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="">Every conversation</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                Only the project “{project.name}”
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn--primary" disabled={action.busy || text.trim() === ''}>
          <Plus className="icon" aria-hidden />
          {action.busy ? 'Saving…' : 'Save to memory'}
        </button>
      </div>
      {action.error && <ErrorNote>{action.error}</ErrorNote>}
    </form>
  );
}

function MemoryRow({ item, onChange, onDelete }: { item: MemoryItem; onChange: (item: MemoryItem) => void; onDelete: (item: MemoryItem) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  const textId = useId();
  const labelId = useId();
  const save = useAction(async () => {
    const next = text.trim();
    await ep.updateMemory(item.id, { text: next });
    onChange({ ...item, text: next, updated_at: Date.now() });
    setEditing(false);
  });
  const toggle = async (enabled: boolean) => {
    onChange({ ...item, enabled });
    try {
      await ep.updateMemory(item.id, { enabled });
    } catch (error) {
      onChange(item);
      toastError(error);
    }
  };
  return (
    <li className={`memory${item.enabled ? '' : ' memory--off'}`}>
      {editing ? (
        <form
          className="memory__edit"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim()) void save.run();
          }}
        >
          <label className="sr-only" htmlFor={textId}>
            Edit this memory
          </label>
          <textarea id={textId} className="textarea" rows={3} value={text} onChange={(event) => setText(event.target.value)} maxLength={2000} data-autofocus autoFocus />
          {save.error && <ErrorNote>{save.error}</ErrorNote>}
          <div className="row">
            <button type="submit" className="btn btn--primary btn--sm" disabled={save.busy || text.trim() === '' || text.trim() === item.text}>
              {save.busy ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setText(item.text);
                setEditing(false);
                save.clearError();
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="memory__main">
            <p className="memory__text" id={labelId}>
              {item.text}
            </p>
            <p className="memory__meta">
              {SOURCE_LABEL[item.source] ?? item.source} · {formatDate(item.updated_at)}
              {item.enabled ? '' : ' · switched off, not used'}
            </p>
          </div>
          <div className="memory__controls">
            <Switch checked={item.enabled} onChange={(next) => void toggle(next)} label={`Use this memory: ${item.text.slice(0, 60)}`} />
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Edit this memory" title="Edit" aria-describedby={labelId} onClick={() => setEditing(true)}>
              <Pencil className="icon icon--sm" aria-hidden />
            </button>
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Delete this memory" title="Delete" aria-describedby={labelId} onClick={() => onDelete(item)}>
              <Trash2 className="icon icon--sm" aria-hidden />
            </button>
          </div>
        </>
      )}
    </li>
  );
}

export default function MemoryPage() {
  const projects = useApp((state) => state.projects);
  const currentProjectId = useApp((state) => state.currentProjectId);
  const enabled = useApp((state) => state.status?.settings.memory_enabled ?? true);
  const memory = useLoad(() => ep.listMemory(), []);
  const [deleting, setDeleting] = useState<MemoryItem | null>(null);
  const [clearing, setClearing] = useState(false);

  const items = memory.data;
  const groups = useMemo(() => {
    const list = items ?? [];
    const result: { key: string; title: string; items: MemoryItem[] }[] = [];
    const everywhere = list.filter((item) => item.project_id === null);
    if (everywhere.length > 0) result.push({ key: 'all', title: 'Every conversation', items: everywhere });
    for (const project of projects) {
      const mine = list.filter((item) => item.project_id === project.id);
      if (mine.length > 0) result.push({ key: project.id, title: `Only the project “${project.name}”`, items: mine });
    }
    const known = new Set(projects.map((project) => project.id));
    const orphans = list.filter((item) => item.project_id !== null && !known.has(item.project_id));
    if (orphans.length > 0) result.push({ key: 'other', title: 'Another project', items: orphans });
    return result;
  }, [items, projects]);

  const replace = (next: MemoryItem) => memory.setData((list) => (list ? list.map((item) => (item.id === next.id ? next : item)) : list));

  return (
    <Page
      title="Memory"
      intro={
        <p>
          Notes you want Waystone to keep in mind, such as how you like answers written or facts about your work. <strong>Only you write memory.</strong> A model is given these notes with a request; it cannot add, change or delete one.
        </p>
      }
    >
      <Section title="Use">
        <ToggleRow title="Use saved memories in conversations" checked={enabled} onChange={(next) => updateSettings({ memory_enabled: next }).catch(toastError)}>
          {enabled ? 'The notes below that are switched on are given to the model with each request.' : 'Off: the notes below are kept, and none of them is given to a model.'}
        </ToggleRow>
      </Section>

      <Section title="Add a memory">
        <AddForm projects={projects} defaultProject={currentProjectId} onAdded={(item) => memory.setData((list) => [item, ...(list ?? [])])} />
      </Section>

      <Section
        title="Saved"
        aside={
          items && items.length > 0 ? (
            <button type="button" className="btn btn--ghost btn--sm btn--danger" onClick={() => setClearing(true)}>
              <Trash2 className="icon icon--sm" aria-hidden />
              Delete all
            </button>
          ) : undefined
        }
      >
        {memory.error && !items && <ErrorNote onRetry={memory.reload}>{memory.error}</ErrorNote>}
        {!items && !memory.error && <Spinner label="Reading memory" />}
        {items && items.length === 0 && (
          <Empty title="Nothing is saved" left>
            Add a note above, or use “Save to memory” under any message to keep a sentence from a conversation.
          </Empty>
        )}
        {groups.map((group) => (
          <div key={group.key} className="memorygroup">
            <h3 className="memorygroup__title">
              {group.title} <span className="memorygroup__count num">{plural(group.items.length, 'note')}</span>
            </h3>
            <ul className="memorylist">
              {group.items.map((item) => (
                <MemoryRow key={item.id} item={item} onChange={replace} onDelete={setDeleting} />
              ))}
            </ul>
          </div>
        ))}
      </Section>

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete this memory?"
        confirmLabel="Delete"
        danger
        onConfirm={async () => {
          if (!deleting) return;
          await ep.deleteMemory(deleting.id);
          memory.setData((list) => (list ? list.filter((item) => item.id !== deleting.id) : list));
        }}
      >
        “{deleting?.text}”
      </ConfirmDialog>
      <ConfirmDialog
        open={clearing}
        onClose={() => setClearing(false)}
        title="Delete every memory?"
        confirmLabel="Delete all"
        danger
        onConfirm={async () => {
          await ep.clearMemory();
          memory.setData([]);
          toast('All memories were deleted.', 'success');
        }}
      >
        All {items ? plural(items.length, 'note') : 'notes'}, in every project, will be deleted from this device. This cannot be undone.
      </ConfirmDialog>
    </Page>
  );
}
