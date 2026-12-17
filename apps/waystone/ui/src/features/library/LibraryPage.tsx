// Library: projects, the documents each one holds, and a way to see what a search of those
// documents finds. Documents are stored as extracted text, split into passages.

import { Check, Eye, FolderPlus, Pencil, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { DocumentInfo, Project, RetrieveResult } from '../../api/types';
import { Dialog } from '../../components/overlay';
import { ConfirmDialog, DesktopOnly, Empty, ErrorNote, Spinner } from '../../components/ui';
import { formatBytes, formatDate, plural } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import { linkProps } from '../../lib/router';
import { bumpConversations, refreshProjects, setCurrentProject, useApp, useCapability } from '../../state/app';
import { forgetAllChats } from '../../state/chat';
import { retrievalLabel } from '../../state/route';
import { Page, Section } from '../shell/Chrome';
import { DocumentPreview } from './DocumentPreview';

// ---- projects ----

function ProjectDialog({ project, open, onClose }: { project: Project | null; open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const nameId = useId();
  const textId = useId();
  useEffect(() => {
    if (open) {
      setName(project?.name ?? '');
      setInstructions(project?.instructions ?? '');
    }
  }, [open, project]);
  const action = useAction(async () => {
    if (project) {
      await ep.updateProject(project.id, { name: name.trim(), instructions: instructions.trim() });
    } else {
      const created = await ep.createProject(name.trim(), instructions.trim());
      setCurrentProject(created.id);
    }
    await refreshProjects();
    bumpConversations();
    onClose();
  });
  return (
    <Dialog
      open={open}
      onClose={() => {
        action.clearError();
        onClose();
      }}
      title={project ? 'Edit project' : 'New project'}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={`${nameId}-form`} className="btn btn--primary" disabled={action.busy || name.trim() === ''}>
            {action.busy ? 'Saving…' : project ? 'Save' : 'Create project'}
          </button>
        </>
      }
    >
      <form
        id={`${nameId}-form`}
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) void action.run();
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor={nameId}>
            Name
          </label>
          <input id={nameId} className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} data-autofocus autoComplete="off" />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={textId}>
            Standing instructions <span className="field__optional">(optional)</span>
          </label>
          <textarea id={textId} className="textarea" rows={5} value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder="For example: this is about the allotment society. Use metric units and keep answers short." />
          <p className="field__hint">Given to the model with every request in this project's conversations.</p>
        </div>
        {action.error && <ErrorNote>{action.error}</ErrorNote>}
      </form>
    </Dialog>
  );
}

function Projects({ projects, currentId }: { projects: Project[]; currentId: string | null }) {
  const documents = useCapability('documents');
  const [editing, setEditing] = useState<Project | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Project | null>(null);

  const row = (project: Project | null) => {
    const id = project?.id ?? null;
    const current = id === currentId;
    return (
      <li key={id ?? 'none'} className={`projectrow${current ? ' projectrow--current' : ''}`}>
        <div className="projectrow__main">
          <p className="projectrow__name">
            {project ? project.name : 'No project'}
            {current && (
              <span className="badge badge--clay projectrow__badge">
                <Check className="icon" aria-hidden />
                Working here
              </span>
            )}
          </p>
          <p className="projectrow__text">{project ? project.instructions || 'No standing instructions.' : documents ? 'Conversations, documents and memories that belong to no project.' : 'Conversations and memories that belong to no project.'}</p>
        </div>
        <div className="projectrow__actions">
          {!current && (
            <button type="button" className="btn btn--sm" onClick={() => setCurrentProject(id)}>
              Work here
            </button>
          )}
          {project && (
            <>
              <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Edit ${project.name}`} title="Edit name and instructions" onClick={() => setEditing(project)}>
                <Pencil className="icon icon--sm" aria-hidden />
              </button>
              <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Delete ${project.name}`} title="Delete project" onClick={() => setDeleting(project)}>
                <Trash2 className="icon icon--sm" aria-hidden />
              </button>
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <>
      <ul className="projectlist">
        {row(null)}
        {projects.map((project) => row(project))}
      </ul>
      <div>
        <button type="button" className="btn" onClick={() => setCreating(true)}>
          <FolderPlus className="icon" aria-hidden />
          New project
        </button>
      </div>
      <ProjectDialog project={editing} open={editing !== null || creating} onClose={() => (creating ? setCreating(false) : setEditing(null))} />
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete the project “${deleting?.name ?? ''}”?`}
        confirmLabel="Delete project"
        danger
        onConfirm={async () => {
          if (!deleting) return;
          await ep.deleteProject(deleting.id);
          forgetAllChats();
          await refreshProjects();
          bumpConversations();
        }}
      >
        {documents ? 'The project is deleted together with its conversations, its documents and its memories.' : 'The project is deleted together with its conversations and its memories.'} This cannot be undone.
      </ConfirmDialog>
    </>
  );
}

// ---- documents ----

interface UploadState {
  id: number;
  name: string;
  state: 'sending' | 'done' | 'failed';
  note: string | null;
}

let uploadId = 0;

function Documents({ projectId, where }: { projectId: string | null; where: string }) {
  const indexed = useApp((state) => state.indexedRev);
  const documents = useLoad(async () => (await ep.listDocuments(projectId)).filter((doc) => doc.conversation_id === null && doc.project_id === projectId), [projectId, indexed]);
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [preview, setPreview] = useState<DocumentInfo | null>(null);
  const [deleting, setDeleting] = useState<DocumentInfo | null>(null);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUploads([]);
  }, [projectId]);

  const send = async (files: File[]) => {
    for (const file of files) {
      const id = ++uploadId;
      setUploads((list) => [...list, { id, name: file.name, state: 'sending', note: null }]);
      try {
        const result = await ep.uploadDocument(file, { project_id: projectId });
        setUploads((list) => list.map((item) => (item.id === id ? { ...item, state: 'done', note: result.note } : item)));
        documents.setData((list) => [result.document, ...(list ?? []).filter((doc) => doc.id !== result.document.id)]);
      } catch (error) {
        setUploads((list) => list.map((item) => (item.id === id ? { ...item, state: 'failed', note: errorMessage(error) } : item)));
      }
    }
  };

  const list = documents.data;
  const shown = uploads.filter((item) => item.state !== 'done' || item.note);
  return (
    <>
      <div
        className={`dropzone${over ? ' dropzone--over' : ''}`}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void send(Array.from(event.dataTransfer.files));
        }}
      >
        <div className="dropzone__text">
          <strong>Add documents to {where}</strong>
          <span>Text, Markdown, code, HTML and PDFs that have a text layer, up to 64 MB each. Only the text is stored, split into passages; the file itself is not kept.</span>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => fileRef.current?.click()}>
          <Upload className="icon" aria-hidden />
          Choose files
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            void send(files);
          }}
        />
      </div>

      {shown.length > 0 && (
        <ul className="uploads" aria-live="polite">
          {shown.map((item) => (
            <li key={item.id} className={`uploads__item uploads__item--${item.state}`}>
              <span className="uploads__name break">{item.name}</span>
              <span className="uploads__state">{item.state === 'sending' ? 'Reading the file…' : item.state === 'failed' ? `Could not be added. ${item.note ?? ''}` : item.note}</span>
              {item.state !== 'sending' && (
                <button type="button" className="linkbtn" onClick={() => setUploads((current) => current.filter((other) => other.id !== item.id))}>
                  Dismiss
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {documents.error && !list && <ErrorNote onRetry={documents.reload}>{documents.error}</ErrorNote>}
      {!list && !documents.error && <Spinner label="Reading the library" />}
      {list && list.length === 0 && (
        <Empty title="No documents here yet" left>
          Documents you add can be searched for every question in Research, and the answer cites the passages it used.
        </Empty>
      )}
      {list && list.length > 0 && (
        <div className="tablewrap" tabIndex={0} role="region" aria-label={`Documents in ${where}`}>
          <table className="table">
            <caption className="sr-only">Documents in {where}</caption>
            <thead>
              <tr>
                <th scope="col">Document</th>
                <th scope="col" className="num">
                  Size
                </th>
                <th scope="col" className="num">
                  Passages
                </th>
                <th scope="col">Added</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((doc) => (
                <tr key={doc.id}>
                  <th scope="row">
                    <span className="break">{doc.name}</span>
                    <span className="table__sub">{doc.kind}</span>
                  </th>
                  <td className="num nowrap">{formatBytes(doc.bytes)}</td>
                  <td className="num">{doc.chunk_count}</td>
                  <td className="nowrap tnum">{formatDate(doc.created_at)}</td>
                  <td className="table__actions">
                    <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Read the passages of ${doc.name}`} title="Read the passages" onClick={() => setPreview(doc)}>
                      <Eye className="icon icon--sm" aria-hidden />
                    </button>
                    <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Delete ${doc.name}`} title="Delete" onClick={() => setDeleting(doc)}>
                      <Trash2 className="icon icon--sm" aria-hidden />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <DocumentPreview id={preview?.id ?? null} name={preview?.name} onClose={() => setPreview(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete this document?"
        confirmLabel="Delete"
        danger
        onConfirm={async () => {
          if (!deleting) return;
          await ep.deleteDocument(deleting.id);
          documents.setData((current) => (current ? current.filter((doc) => doc.id !== deleting.id) : current));
        }}
      >
        “{deleting?.name}” and its passages are removed from this device. Answers that cited it keep their text, but the passages can no longer be shown.
      </ConfirmDialog>
    </>
  );
}

// ---- search ----

function SearchLibrary({ projectId, where }: { projectId: string | null; where: string }) {
  const embeddings = useApp((state) => state.status?.embeddings ?? false);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ query: string; data: RetrieveResult } | null>(null);
  const inputId = useId();
  const action = useAction(async () => {
    const asked = query.trim();
    const data = await ep.retrieve({ query: asked, project_id: projectId, limit: 8 });
    setResult({ query: asked, data });
  });
  useEffect(() => {
    setResult(null);
  }, [projectId]);
  return (
    <>
      <p className="section__lede">
        The lookup that Research runs before it answers: it finds passages in {where} and asks no model.{' '}
        {embeddings ? (
          'Passages are found by keyword and by meaning.'
        ) : (
          <>
            Passages are found by keyword. With the embeddings model from{' '}
            <a className="linkbtn" {...linkProps('/models')}>
              Models
            </a>{' '}
            installed, they are also found by meaning.
          </>
        )}
      </p>
      <form
        className="searchform"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.trim()) void action.run();
        }}
      >
        <label className="sr-only" htmlFor={inputId}>
          Words or a question to look for
        </label>
        <div className="searchbox grow">
          <Search className="icon" aria-hidden />
          <input id={inputId} className="input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Words or a question to look for" autoComplete="off" />
        </div>
        <button type="submit" className="btn" disabled={action.busy || query.trim() === ''}>
          {action.busy ? 'Searching…' : 'Find passages'}
        </button>
      </form>
      {action.error && <ErrorNote>{action.error}</ErrorNote>}
      <div aria-live="polite">
        {result &&
          (result.data.passages.length === 0 ? (
            <Empty title="No passage matches" left>
              Nothing in {where} matches “{result.query}”.
            </Empty>
          ) : (
            <>
              <p className="searchform__summary">
                {plural(result.data.passages.length, 'passage')} for “{result.query}”. <span className="muted">Method: {retrievalLabel(result.data.method).toLowerCase()}.</span>
              </p>
              <ol className="passages">
                {result.data.passages.map((passage) => (
                  <li key={`${passage.document_id}:${passage.chunk_id}`} className="passage">
                    <div className="passage__head">
                      <span className="passage__n num">{passage.n}</span>
                      <span className="passage__doc break">{passage.document}</span>
                      <span className="passage__score num" title="The search's own score for this passage; only the order matters">
                        score {passage.score.toFixed(3)}
                      </span>
                    </div>
                    <p className="passage__text">{passage.text}</p>
                  </li>
                ))}
              </ol>
            </>
          ))}
      </div>
    </>
  );
}

// ---- the page ----

export default function LibraryPage() {
  const projects = useApp((state) => state.projects);
  const currentId = useApp((state) => state.currentProjectId);
  const current = projects.find((project) => project.id === currentId) ?? null;
  const where = current ? `the project “${current.name}”` : 'the library outside any project';
  const documents = useCapability('documents');

  useEffect(() => {
    void refreshProjects();
  }, []);

  return (
    <Page
      title="Library"
      intro={
        documents ? (
          <p>
            Documents Waystone can draw on, kept on this device. A project groups conversations, documents and memories and can carry standing instructions; the project you work in decides which documents a question searches and where new conversations go.
          </p>
        ) : (
          <p>A project groups conversations and memories and can carry standing instructions. The project you work in decides where new conversations go.</p>
        )
      }
    >
      <Section title="Projects" aside={<span className="section__count num">{plural(projects.length, 'project')}</span>}>
        <Projects projects={projects} currentId={current ? current.id : null} />
      </Section>
      {documents ? (
        <>
          <Section title={current ? `Documents in “${current.name}”` : 'Documents outside any project'}>
            <Documents projectId={current ? current.id : null} where={where} />
          </Section>
          <Section title="See what a search finds">
            <SearchLibrary projectId={current ? current.id : null} where={where} />
          </Section>
        </>
      ) : (
        <Section title="Documents">
          <DesktopOnly title="A library of documents needs the desktop app.">
            It reads your files, splits them into passages and searches them for every question. Here, paste the text you want to ask about into your message.
          </DesktopOnly>
        </Section>
      )}
    </Page>
  );
}
