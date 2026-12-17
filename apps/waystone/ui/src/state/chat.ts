// Conversations that are open in this tab, and the answers being streamed into them.
//
// The server generates and stores an answer even if nobody is listening, so a stream is a
// view of the work, not the work itself. State lives outside React: an answer keeps
// arriving while the user looks at another screen, and is there when they come back.

import { ApiError, errorMessage, isAbort } from '../api/client';
import * as ep from '../api/endpoints';
import type { ApprovalOutcome, Conversation, DocumentInfo, Message, Mode, Studio, TurnEvent, TurnRequest } from '../api/types';
import { createStore, useStore, type Store } from '../lib/store';
import { bumpConversations, queueApproval, refreshStatus, resolveApproval } from './app';
import { isFinished, messagesAfterTurn, reduceTurn, startTurn, type LiveTurn, type TurnAction } from './turn';

export interface ChatState {
  id: string;
  load: 'loading' | 'ready' | 'error' | 'missing';
  error: string | null;
  conversation: Conversation | null;
  messages: Message[];
  /** Every document attached anywhere in this conversation. */
  attachments: DocumentInfo[];
  /** The answer being made in this tab, or the last one if it failed or was stopped empty. */
  turn: LiveTurn | null;
  /** An answer is in progress on the server that this tab is not streaming (after a reload). */
  serverBusy: boolean;
}

const chats = new Map<string, Store<ChatState>>();
const pollers = new Map<string, number>();

function chatStore(id: string): Store<ChatState> {
  let store = chats.get(id);
  if (!store) {
    store = createStore<ChatState>({ id, load: 'loading', error: null, conversation: null, messages: [], attachments: [], turn: null, serverBusy: false });
    chats.set(id, store);
    void loadConversation(id);
  }
  return store;
}

/** A conversation that was just created here: known to be empty, so there is nothing to load. */
export function primeChat(conversation: Conversation): void {
  if (chats.has(conversation.id)) return;
  chats.set(conversation.id, createStore<ChatState>({ id: conversation.id, load: 'ready', error: null, conversation, messages: [], attachments: [], turn: null, serverBusy: false }));
}

export function useChat(id: string): ChatState {
  return useStore(chatStore(id), (state) => state);
}

const noChat = createStore<ChatState | null>(null);

/** The conversation's state, or null while there is no conversation yet (a new one). */
export function useOptionalChat(id: string | null): ChatState | null {
  return useStore<ChatState | null, ChatState | null>(id ? (chatStore(id) as Store<ChatState | null>) : noChat, (state) => state);
}

export function getChat(id: string): ChatState {
  return chatStore(id).get();
}

export function forgetChat(id: string): void {
  stopPolling(id);
  chats.delete(id);
}

export function forgetAllChats(): void {
  for (const id of [...pollers.keys()]) stopPolling(id);
  chats.clear();
}

function stopPolling(id: string): void {
  const timer = pollers.get(id);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    pollers.delete(id);
  }
}

/** While an answer is in progress that we are not streaming, look again until it is stored. */
function pollWhileBusy(id: string, delay = 1500): void {
  stopPolling(id);
  const timer = window.setTimeout(() => {
    pollers.delete(id);
    void loadConversation(id);
  }, delay);
  pollers.set(id, timer);
}

const loads = new Map<string, Promise<void>>();

/** Read the conversation from the server. Calls made while one is under way share it. */
export function loadConversation(id: string): Promise<void> {
  let pending = loads.get(id);
  if (!pending) {
    pending = fetchConversation(id).finally(() => loads.delete(id));
    loads.set(id, pending);
  }
  return pending;
}

async function fetchConversation(id: string): Promise<void> {
  const store = chats.get(id);
  if (!store) return;
  try {
    const detail = await ep.getConversation(id);
    const current = store.get();
    const streaming = current.turn !== null && !isFinished(current.turn);
    if (streaming) {
      // Our own stream is the fresher source for messages; only take what it does not carry.
      store.patch({ load: 'ready', error: null, conversation: detail.conversation, attachments: detail.attachments });
      return;
    }
    const detached = current.turn?.phase === 'detached';
    store.patch({
      load: 'ready',
      error: null,
      conversation: detail.conversation,
      messages: detail.messages,
      attachments: detail.attachments,
      serverBusy: detail.busy,
      // A detached turn is over once the server says the conversation is no longer busy.
      turn: detached && !detail.busy ? null : current.turn,
    });
    if (detail.busy) {
      pollWhileBusy(id);
    } else if (current.serverBusy || detached) {
      bumpConversations();
      void refreshStatus().catch(() => undefined);
    }
  } catch (error) {
    if (isAbort(error)) return;
    const missing = error instanceof ApiError && error.status === 404;
    const current = store.get();
    if (current.load === 'ready' && !missing) {
      // Keep what we have; try again shortly if we were waiting on an answer.
      if (current.serverBusy || current.turn?.phase === 'detached') pollWhileBusy(id, 3000);
      return;
    }
    store.patch({ load: missing ? 'missing' : 'error', error: errorMessage(error) });
  }
}

function dispatch(id: string, action: TurnAction): void {
  const store = chats.get(id);
  if (!store) return;
  store.set((state) => (state.turn ? { ...state, turn: reduceTurn(state.turn, action) } : state));
}

/** True when an answer is being made for this conversation, by this tab or another. */
export function isAnswering(state: ChatState): boolean {
  return state.serverBusy || (state.turn !== null && !isFinished(state.turn));
}

/** Send a message (or regenerate, or edit) and stream the answer into the conversation. */
export function sendTurn(id: string, request: TurnRequest): void {
  const store = chatStore(id);
  if (isAnswering(store.get())) return;
  stopPolling(id);
  store.patch({ turn: startTurn(request, Date.now()), serverBusy: false });

  let ended = false;
  const onEvent = (event: TurnEvent) => {
    dispatch(id, event);
    if (event.type === 'approval') queueApproval(event.request);
    if (event.type === 'approval_resolved') resolveApproval(event.id);
    if (event.type === 'done') {
      ended = true;
      store.set((state) => {
        if (!state.turn) return state;
        const messages = messagesAfterTurn(state.messages, state.turn);
        // A stored answer replaces the live draft. A stop with nothing written keeps the
        // turn so the thread can say so and offer to try again.
        return { ...state, messages, conversation: event.conversation, turn: event.message ? null : state.turn };
      });
      bumpConversations();
      void refreshStatus().catch(() => undefined);
      void refreshAttachments(id);
    }
    if (event.type === 'error') {
      ended = true;
      store.set((state) => (state.turn ? { ...state, messages: messagesAfterTurn(state.messages, state.turn) } : state));
      bumpConversations();
      void refreshStatus().catch(() => undefined);
    }
    if (event.type === 'user') {
      store.set((state) => (state.turn ? { ...state, messages: messagesAfterTurn(state.messages, state.turn) } : state));
    }
  };

  ep.streamTurn(id, request, { onEvent }).then(
    () => {
      if (ended) return;
      // The stream closed without `done` or `error`: the server is still working.
      dispatch(id, { type: 'detached' });
      pollWhileBusy(id, 800);
    },
    (error: unknown) => {
      if (ended) return;
      const turn = store.get().turn;
      const started = turn !== null && (turn.user !== null || turn.stages.length > 0);
      if (started && !(error instanceof ApiError)) {
        // The connection dropped mid-answer. The answer is still being made and stored.
        dispatch(id, { type: 'detached' });
        pollWhileBusy(id, 800);
        return;
      }
      const code = error instanceof ApiError ? error.code : 'network';
      dispatch(id, { type: 'error', code, message: errorMessage(error) });
    },
  );
}

async function refreshAttachments(id: string): Promise<void> {
  const store = chats.get(id);
  if (!store) return;
  try {
    const detail = await ep.getConversation(id);
    store.patch({ attachments: detail.attachments, conversation: detail.conversation });
  } catch {
    // Not important enough to report.
  }
}

export async function stopTurn(id: string): Promise<void> {
  dispatch(id, { type: 'stop_requested' });
  await ep.stopConversation(id);
}

export function dismissTurn(id: string): void {
  const store = chats.get(id);
  if (!store) return;
  store.set((state) => (state.turn && isFinished(state.turn) ? { ...state, turn: null } : state));
}

/** The user decided here: show it at once, without waiting for the server to echo it. */
export function approvalResolved(conversationId: string, approvalId: string, decision: ApprovalOutcome): void {
  resolveApproval(approvalId);
  if (chats.has(conversationId)) dispatch(conversationId, { type: 'approval_resolved', id: approvalId, decision });
}

export function setConversation(conversation: Conversation): void {
  const store = chats.get(conversation.id);
  if (store) store.patch({ conversation });
}

export function addAttachment(id: string, document: DocumentInfo): void {
  const store = chats.get(id);
  if (store) store.set((state) => ({ ...state, attachments: [...state.attachments.filter((d) => d.id !== document.id), document] }));
}

// ---- drafts ----

export interface Draft {
  text: string;
  /** Uploaded and waiting to be sent with the next message. */
  attachments: DocumentInfo[];
  /** Notes the server returned for uploads (for example, a PDF without a text layer). */
  notes: { name: string; note: string }[];
  /** The mode chosen for the next message; null uses the conversation's or the global mode. */
  mode: Mode | null;
  /** A new conversation only: the model to pin once the conversation exists. */
  pin: string | null;
  /** Research: search the project library. Null leaves the decision to the server. */
  useLibrary: boolean | null;
  /** Code: let the assistant work in the workspace with tools. */
  agent: boolean;
  /** Files on their way to the server, or that failed to upload. */
  uploads: { id: number; name: string; error: string | null }[];
}

const emptyDraft: Draft = { text: '', attachments: [], notes: [], mode: null, pin: null, useLibrary: null, agent: false, uploads: [] };
const drafts = new Map<string, Store<Draft>>();

function draftStore(key: string): Store<Draft> {
  let store = drafts.get(key);
  if (!store) {
    store = createStore<Draft>(emptyDraft);
    drafts.set(key, store);
  }
  return store;
}

export function draftKey(studio: Studio, conversationId: string | null): string {
  return conversationId ?? `new:${studio}`;
}

export function useDraft(key: string): Draft {
  return useStore(draftStore(key), (state) => state);
}

export function getDraft(key: string): Draft {
  return draftStore(key).get();
}

export function setDraft(key: string, patch: Partial<Draft>): void {
  draftStore(key).patch(patch);
}

export function updateDraft(key: string, change: (draft: Draft) => Draft): void {
  draftStore(key).set(change);
}

/** After sending: the text and attachments go; the choices (mode, library, agent) stay. */
export function clearDraft(key: string): void {
  draftStore(key).set((draft) => ({ ...draft, text: '', attachments: [], notes: [], pin: null, uploads: [] }));
}

/** Whether any composer holds text or attachments not sent yet (a reload would lose them). */
export function hasUnsentDrafts(): boolean {
  for (const store of drafts.values()) {
    const draft = store.get();
    if (draft.text.trim() !== '' || draft.attachments.length > 0) return true;
  }
  return false;
}

export function moveDraft(from: string, to: string): void {
  const draft = draftStore(from).get();
  draftStore(to).set(draft);
  draftStore(from).set(emptyDraft);
}
