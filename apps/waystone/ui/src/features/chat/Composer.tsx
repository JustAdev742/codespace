// The composer: a multiline message box with the choices that belong to a message (mode,
// which model, what to attach) and the one primary action of the screen: Send.

import { ArrowUp, Check, ChevronDown, CloudUpload, FileText, Paperclip, Pin, Route as RouteIcon, Square, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { errorMessage, IN_BROWSER } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { Conversation, Mode, Studio, TurnRequest } from '../../api/types';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../../components/overlay';
import { Segmented, Switch } from '../../components/ui';
import { formatBytes } from '../../lib/format';
import { useLayout, useMediaQuery } from '../../lib/hooks';
import { linkProps } from '../../lib/router';
import { installedChatModels, toastError, useApp, useCapability, useInBrowser } from '../../state/app';
import { setConversation, setDraft, updateDraft, useDraft } from '../../state/chat';
import { shortBase } from '../../lib/format';

const MODES: { value: Mode; label: string; title: string }[] = [
  { value: 'speed', label: 'Speed', title: 'Speed: the smallest model that is likely to manage, with the fewest corrections.' },
  { value: 'balanced', label: 'Balanced', title: 'Balanced: start small, check the draft, hand up when a check fails.' },
  { value: 'max', label: 'Max', title: 'Max: prefer the most capable model that fits, and spend more time checking.' },
];

/** In the web app one model answers each message; the mode chooses which. */
const MODES_WEB: { value: Mode; label: string; title: string }[] = [
  { value: 'speed', label: 'Speed', title: 'Speed: the smallest installed model. Quickest.' },
  { value: 'balanced', label: 'Balanced', title: 'Balanced: the largest installed model that fits comfortably in memory.' },
  { value: 'max', label: 'Max', title: 'Max: the largest model that fits at all, reasoning before it answers. Slowest.' },
];

const PLACEHOLDER: Record<Studio, string> = {
  chat: 'Write a message',
  research: 'Ask about your documents',
  create: 'Describe what to write',
  code: 'Ask about the code, or describe a change',
};

let uploadId = 0;

export interface ComposerProps {
  studio: Studio;
  conversation: Conversation | null;
  draftKey: string;
  answering: boolean;
  onSend: (request: TurnRequest) => void;
  onStop: () => void;
  /** Uploads need a conversation to belong to; this creates one for a new conversation. */
  ensureConversation: () => Promise<string>;
  /** Code: the conversation has a folder, so the assistant can be allowed to work in it. */
  hasWorkspace?: boolean;
  /** Shown under the box (the standing note in Research). */
  note?: ReactNode;
}

export function Composer({ studio, conversation, draftKey, answering, onSend, onStop, ensureConversation, hasWorkspace, note }: ComposerProps) {
  const draft = useDraft(draftKey);
  const layout = useLayout();
  const coarse = useMediaQuery('(pointer: coarse)');
  const settings = useApp((state) => state.status?.settings ?? null);
  const installed = useApp((state) => state.status?.installed ?? 0);
  const engineFound = useApp((state) => state.status?.engine.found ?? true);
  const models = useApp((state) => state.models);
  const apis = useApp((state) => state.apis);
  // The web app has no document library and cannot open folders: no attachments, no agent.
  const documents = useCapability('documents');
  const workspaces = useCapability('workspaces');
  const inBrowser = useInBrowser();
  // IN_BROWSER is fixed at build time, so the desktop bundle carries none of the web wording.
  const web = IN_BROWSER && inBrowser;
  const modes = web ? MODES_WEB : MODES;
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef(draftKey);
  const hintId = useId();
  const libraryId = useId();
  const agentId = useId();
  useEffect(() => {
    keyRef.current = draftKey;
  }, [draftKey]);

  // Grow with the text, up to a share of the screen.
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = `${Math.min(area.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
  }, [draft.text, layout]);

  const chat = installedChatModels(models);
  const mode: Mode = draft.mode ?? conversation?.mode ?? settings?.mode ?? 'balanced';
  const pinnedId = conversation ? conversation.pinned_model : draft.pin;
  const pinnedModel = pinnedId ? (chat.find((model) => model.id === pinnedId) ?? null) : null;
  // A service the user added and chose here: the only way a message leaves the device.
  const pinnedApi = pinnedId ? (apis.find((api) => api.id === pinnedId) ?? null) : null;
  const pinned = pinnedModel ?? pinnedApi;
  const uploading = draft.uploads.some((upload) => upload.error === null);
  const canSend = draft.text.trim() !== '' && !answering && !uploading;
  const agentOn = studio === 'code' && workspaces && draft.agent && !!hasWorkspace;

  const send = () => {
    if (!canSend) return;
    const request: TurnRequest = { text: draft.text.trim() };
    if (draft.attachments.length > 0) request.attachments = draft.attachments.map((doc) => doc.id);
    if (draft.mode) request.mode = draft.mode;
    if (studio === 'research' && draft.useLibrary !== null) request.use_library = draft.useLibrary;
    if (agentOn) request.agent = true;
    onSend(request);
  };

  const setPin = async (id: string | null) => {
    if (!conversation) {
      setDraft(draftKey, { pin: id });
      return;
    }
    try {
      setConversation(await ep.updateConversation(conversation.id, { pinned_model: id }));
    } catch (error) {
      toastError(error);
    }
  };

  const addFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const pending = files.map((file) => ({ id: ++uploadId, name: file.name, error: null as string | null, file }));
    updateDraft(keyRef.current, (current) => ({ ...current, uploads: [...current.uploads, ...pending.map(({ id, name, error }) => ({ id, name, error }))] }));
    let conversationId: string;
    try {
      conversationId = await ensureConversation();
    } catch (error) {
      const message = errorMessage(error);
      updateDraft(keyRef.current, (current) => ({ ...current, uploads: current.uploads.map((upload) => (pending.some((p) => p.id === upload.id) ? { ...upload, error: message } : upload)) }));
      return;
    }
    // Creating the conversation moved the draft to the conversation's own key.
    const key = conversationId;
    await Promise.all(
      pending.map(async (item) => {
        try {
          const { document, note: uploadNote } = await ep.uploadDocument(item.file, { conversation_id: conversationId });
          updateDraft(key, (current) => ({
            ...current,
            uploads: current.uploads.filter((upload) => upload.id !== item.id),
            attachments: [...current.attachments, document],
            notes: uploadNote ? [...current.notes, { name: document.name, note: uploadNote }] : current.notes,
          }));
        } catch (error) {
          const message = errorMessage(error);
          updateDraft(key, (current) => ({ ...current, uploads: current.uploads.map((upload) => (upload.id === item.id ? { ...upload, error: message } : upload)) }));
        }
      }),
    );
  };

  const removeAttachment = (id: string) => {
    const doc = draft.attachments.find((item) => item.id === id);
    updateDraft(draftKey, (current) => ({ ...current, attachments: current.attachments.filter((item) => item.id !== id), notes: current.notes.filter((item) => item.name !== doc?.name) }));
    // It was uploaded only for this message; do not leave it behind.
    void ep.deleteDocument(id).catch(() => undefined);
  };

  if (installed === 0 && apis.length === 0) {
    return (
      <div className="composer composer--blocked">
        <p>
          <strong>No model is installed,</strong> so there is nothing on this device to answer with yet.
        </p>
        <a className="btn btn--primary" {...linkProps('/models')}>
          Choose a model
        </a>
      </div>
    );
  }

  const modeControl =
    layout === 'phone' ? (
      <Menu
        label="Mode for this message"
        trigger={(props) => (
          <button type="button" className="btn btn--sm btn--quiet" {...props} disabled={!!pinned}>
            <span className="sr-only">Mode: </span>
            {modes.find((item) => item.value === mode)?.label}
            <ChevronDown className="icon icon--sm" aria-hidden />
          </button>
        )}
      >
        <MenuLabel>Mode for this message</MenuLabel>
        {modes.map((item) => (
          <MenuItem key={item.value} checked={item.value === mode} onSelect={() => setDraft(draftKey, { mode: item.value })} icon={item.value === mode ? <Check className="icon" aria-hidden /> : <span className="icon" />}>
            <span className="menu__two">
              <span>{item.label}</span>
              <span className="menu__sub">{item.title.slice(item.title.indexOf(':') + 2)}</span>
            </span>
          </MenuItem>
        ))}
      </Menu>
    ) : (
      <Segmented value={mode} options={modes} onChange={(value) => setDraft(draftKey, { mode: value })} label="Mode for this message" disabled={!!pinned} />
    );

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      onDragOver={(event) => {
        if (documents && event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!documents || event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        void addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {!engineFound && (
        <p className="composer__warn" role="status">
          The inference engine is missing, so models cannot run. Settings shows where Waystone looked for it.
        </p>
      )}
      {(draft.attachments.length > 0 || draft.uploads.length > 0) && (
        <ul className="composer__files" aria-label="Attached to the next message">
          {draft.attachments.map((doc) => (
            <li key={doc.id} className="chip">
              <FileText className="icon icon--sm" aria-hidden />
              <span className="truncate">{doc.name}</span>
              <span className="muted num nowrap">{formatBytes(doc.bytes)}</span>
              <button type="button" className="chip__remove" onClick={() => removeAttachment(doc.id)} aria-label={`Remove ${doc.name}`}>
                <X className="icon icon--sm" aria-hidden />
              </button>
            </li>
          ))}
          {draft.uploads.map((upload) => (
            <li key={upload.id} className={`chip${upload.error ? ' chip--error' : ''}`}>
              {upload.error ? <X className="icon icon--sm" aria-hidden /> : <span className="spinner" aria-hidden />}
              <span className="truncate">{upload.name}</span>
              <span className="muted">{upload.error ? 'not attached' : 'reading…'}</span>
              {upload.error && (
                <button type="button" className="chip__remove" onClick={() => updateDraft(draftKey, (current) => ({ ...current, uploads: current.uploads.filter((item) => item.id !== upload.id) }))} aria-label={`Dismiss ${upload.name}`}>
                  <X className="icon icon--sm" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {draft.uploads
        .filter((upload) => upload.error)
        .map((upload) => (
          <p key={upload.id} className="composer__note composer__note--error" role="alert">
            <strong>{upload.name}:</strong> {upload.error}
          </p>
        ))}
      {draft.notes.map((item, i) => (
        <p key={i} className="composer__note" role="status">
          <strong>{item.name}:</strong> {item.note}
        </p>
      ))}

      <div className="composer__box">
        <label className="sr-only" htmlFor={`${hintId}-area`}>
          Message
        </label>
        <textarea
          id={`${hintId}-area`}
          ref={areaRef}
          className="composer__area"
          rows={1}
          value={draft.text}
          placeholder={PLACEHOLDER[studio]}
          aria-describedby={coarse ? undefined : hintId}
          onChange={(event) => setDraft(draftKey, { text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            // On a touch keyboard Enter makes a new line; the Send button sends.
            const wantsSend = event.metaKey || event.ctrlKey || (!event.shiftKey && !coarse);
            if (!wantsSend) return;
            event.preventDefault();
            send();
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (documents && files.length > 0) {
              event.preventDefault();
              void addFiles(files);
            }
          }}
        />
        <div className="composer__bar">
          {documents && (
            <>
              <input
                ref={fileRef}
                type="file"
                multiple
                hidden
                tabIndex={-1}
                onChange={(event) => {
                  void addFiles(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
              />
              <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={() => fileRef.current?.click()} aria-label="Attach files" title="Attach text, Markdown, code, HTML or PDF files. Only their text is kept.">
                <Paperclip className="icon" aria-hidden />
              </button>
            </>
          )}
          {modeControl}
          <Menu
            label="Which model answers"
            trigger={(props) => (
              <button type="button" className="btn btn--sm btn--quiet composer__pin" {...props} title={pinned ? `${pinned.name} answers every message here; routing is off.` : 'Wayfinder picks the model for each message.'}>
                {pinnedApi ? <CloudUpload className="icon icon--sm" aria-hidden /> : pinned ? <Pin className="icon icon--sm" aria-hidden /> : <RouteIcon className="icon icon--sm" aria-hidden />}
                <span className="truncate">{pinned ? pinned.name : 'Wayfinder'}</span>
                <ChevronDown className="icon icon--sm" aria-hidden />
              </button>
            )}
          >
            <MenuLabel>Which model answers here</MenuLabel>
            <MenuItem checked={!pinned} onSelect={() => void setPin(null)} icon={!pinned ? <Check className="icon" aria-hidden /> : <span className="icon" />}>
              <span className="menu__two">
                <span>Wayfinder chooses</span>
                <span className="menu__sub">{web ? 'The model your answer mode and the memory allow' : 'Smallest model likely to succeed, checked, handed up if needed'}</span>
              </span>
            </MenuItem>
            <MenuSeparator />
            {chat.map((model) => (
              <MenuItem key={model.id} checked={pinned?.id === model.id} onSelect={() => void setPin(model.id)} icon={pinned?.id === model.id ? <Check className="icon" aria-hidden /> : <span className="icon" />}>
                <span className="menu__two">
                  <span>Always {model.name}</span>
                  <span className="menu__sub">
                    {shortBase(model.base)} · no routing
                  </span>
                </span>
              </MenuItem>
            ))}
            {apis.length > 0 && (
              <>
                <MenuSeparator />
                <MenuLabel>Services you added: messages leave this device</MenuLabel>
                {apis.map((api) => (
                  <MenuItem key={api.id} checked={pinned?.id === api.id} onSelect={() => void setPin(api.id)} icon={pinned?.id === api.id ? <Check className="icon" aria-hidden /> : <CloudUpload className="icon" aria-hidden />}>
                    <span className="menu__two">
                      <span>Always {api.name}</span>
                      <span className="menu__sub">
                        {api.model} at {api.host}
                      </span>
                    </span>
                  </MenuItem>
                ))}
              </>
            )}
          </Menu>

          {studio === 'research' && documents && (
            <span className="composer__toggle">
              <Switch checked={draft.useLibrary ?? true} onChange={(next) => setDraft(draftKey, { useLibrary: next })} labelledBy={libraryId} />
              <span id={libraryId}>Use library</span>
            </span>
          )}
          {studio === 'code' && workspaces && (
            <span className="composer__toggle" title={hasWorkspace ? 'Let the assistant read, edit and run things in the folder. Edits and commands ask first.' : 'Choose a folder first.'}>
              <Switch checked={agentOn} onChange={(next) => setDraft(draftKey, { agent: next })} labelledBy={agentId} disabled={!hasWorkspace} />
              <span id={agentId}>Agent</span>
            </span>
          )}

          <span className="composer__spacer" />
          {answering ? (
            <button type="button" className="btn btn--sm composer__stop" onClick={onStop}>
              <Square className="icon icon--sm" aria-hidden />
              Stop
            </button>
          ) : (
            <button type="submit" className="btn btn--primary btn--sm composer__send" disabled={!canSend} aria-label="Send message">
              <ArrowUp className="icon" aria-hidden />
              <span className="composer__sendlabel">Send</span>
            </button>
          )}
        </div>
      </div>
      <div className="composer__under">
        {pinnedApi && (
          <p className="composer__remote" role="note">
            <CloudUpload className="icon icon--sm" aria-hidden />
            <span>
              Messages here are sent to <strong>{pinnedApi.host}</strong> ({pinnedApi.model}), with this conversation so far. Choose Wayfinder to keep them on this device.
            </span>
          </p>
        )}
        {note && <p className="composer__standing">{note}</p>}
        {!coarse && (
          <p className="composer__hint" id={hintId}>
            <kbd>Enter</kbd> to send, <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line
          </p>
        )}
      </div>
    </form>
  );
}
