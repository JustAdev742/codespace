// A studio: the frame Chat, Research, Create and Code share. A list of conversations, the
// thread with its composer, and an optional side panel for the route, sources and files.

import { PanelLeft, PanelRight, SquarePen } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { IN_BROWSER } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { Message, Studio as StudioKind, TurnRequest } from '../../api/types';
import { Sheet } from '../../components/overlay';
import { DesktopOnly, Empty, ErrorNote, IconButton, Spinner } from '../../components/ui';
import { plural } from '../../lib/format';
import { useLayout, useLoad, useMediaQuery } from '../../lib/hooks';
import { linkProps, navigate, pathFor } from '../../lib/router';
import { bumpConversations, toastError, useApp, useCapability, useInBrowser } from '../../state/app';
import { clearDraft, draftKey, getDraft, isAnswering, loadConversation, moveDraft, primeChat, sendTurn, setConversation, stopTurn, useOptionalChat } from '../../state/chat';
import type { Stone } from '../../state/route';
import { CodeEmpty, WorkspaceMenu, getPendingWorkspace, setPendingWorkspace, usePendingWorkspace } from '../code/Workspaces';
import { RefineBar, Starters } from '../create/Starters';
import { TopBar, useTitle } from '../shell/Chrome';
import { Composer } from './Composer';
import { ConversationList } from './ConversationList';
import { Panel, defaultPanelTab, type PanelState, type PanelTab } from './Panel';
import { PANEL_ID } from './RouteCard';
import { Thread } from './Thread';
import { StoneGlyph, TrailSvg, Waymark } from './Trail';

const STUDIO_NAME: Record<StudioKind, string> = { chat: 'Chat', code: 'Code', research: 'Research', create: 'Create' };

const NEW_TITLE: Record<StudioKind, string> = { chat: 'New conversation', research: 'New research thread', create: 'New piece', code: 'New coding session' };

export const BROWSING_NOTE = 'Waystone answers from your documents and from what the model already knows. It cannot browse the web.';

/** Research where there is no library (the web app). */
const NO_LIBRARY_NOTE = 'Waystone answers from what the model already knows and from anything you paste into your message. It cannot browse the web.';

function panelPreference(studio: StudioKind): boolean {
  try {
    const stored = localStorage.getItem(`waystone.panel.${studio}`);
    if (stored !== null) return stored === '1';
  } catch {
    // optional
  }
  // Research is about the sources and Code about the folder, so their panels start open.
  return studio === 'research' || studio === 'code';
}

function rememberPanel(studio: StudioKind, open: boolean): void {
  try {
    localStorage.setItem(`waystone.panel.${studio}`, open ? '1' : '0');
  } catch {
    // optional
  }
}

// ---- empty states ----

const LEGEND_STEP: Stone[] = [
  { key: 'a', modelId: '', name: 'A smaller model', tier: 'pebble', level: 0, state: 'failed', passed: 0, failed: 1, repair: false, answered: false, withdrawn: true },
  { key: 'b', modelId: '', name: 'A larger model', tier: 'cobble', level: 1, state: 'passed', passed: 1, failed: 0, repair: false, answered: true, withdrawn: false },
];

/** The web app: one model per message and no mechanical checks, so the legend says only that. */
function ChatEmptyInBrowser() {
  return (
    <div className="welcome">
      <Waymark size={44} />
      <h2 className="welcome__title">Ask, and see how the answer was made</h2>
      <p className="welcome__lede">
        Waystone answers on this device, inside this browser, with one model: the one your answer mode and this device's memory allow. Nothing you type leaves the device.
      </p>
      <h3 className="welcome__h">Under every answer there is a trail</h3>
      <ul className="legend">
        <li>
          <span className="legend__glyph">
            <StoneGlyph tier="cobble" state="plain" scale={1.25} />
          </span>
          <span>
            <strong>Unchecked.</strong> This app does not recompute sums, run code or match citations; the desktop app does. Read the answer as you would any unverified text.
          </span>
        </li>
      </ul>
      <p className="welcome__lede">Open the trail to see which model answered, why that one, and how long it took.</p>
    </div>
  );
}

function ChatEmpty() {
  const web = useInBrowser();
  // IN_BROWSER is fixed at build time, so the desktop bundle carries none of the web wording.
  if (IN_BROWSER && web) return <ChatEmptyInBrowser />;
  return (
    <div className="welcome">
      <Waymark size={44} />
      <h2 className="welcome__title">Ask, and see how the answer was made</h2>
      <p className="welcome__lede">
        Waystone starts with the smallest model on this device that is likely to get it right, checks the draft wherever a check exists, and hands the task to a larger model only when a check fails.
      </p>
      <h3 className="welcome__h">Under every answer there is a trail</h3>
      <ul className="legend">
        <li>
          <span className="legend__glyph">
            <StoneGlyph tier="cobble" state="passed" scale={1.25} />
          </span>
          <span>
            <strong>Checked.</strong> A mechanical check ran and passed: arithmetic recomputed or done by the calculator, code run, JSON validated, or citations matched to your sources.
          </span>
        </li>
        <li>
          <span className="legend__glyph">
            <StoneGlyph tier="cobble" state="plain" scale={1.25} />
          </span>
          <span>
            <strong>Unchecked.</strong> Nothing in the answer could be checked mechanically. Read it as you would any unverified text.
          </span>
        </li>
        <li>
          <span className="legend__glyph">
            <StoneGlyph tier="cobble" state="failed" scale={1.25} />
          </span>
          <span>
            <strong>Check failed, shown anyway.</strong> A check failed and no model on this device did better. The route card says which check.
          </span>
        </li>
        <li>
          <span className="legend__glyph">
            <TrailSvg stones={LEGEND_STEP} scale={1.1} />
          </span>
          <span>
            <strong>A step up.</strong> One stone per attempt, larger for a larger model. The path rises where the task was handed on.
          </span>
        </li>
      </ul>
    </div>
  );
}

function ResearchEmpty() {
  const projectId = useApp((state) => state.currentProjectId);
  const projects = useApp((state) => state.projects);
  const indexed = useApp((state) => state.indexedRev);
  const project = projects.find((item) => item.id === projectId) ?? null;
  const library = useLoad(async () => {
    const documents = await ep.listDocuments(projectId);
    return documents.filter((doc) => doc.conversation_id === null && doc.project_id === projectId).length;
  }, [projectId, indexed]);
  const where = project ? `the “${project.name}” library` : 'the library outside any project';
  return (
    <div className="welcome welcome--left">
      <h2 className="welcome__title">Ask about your documents</h2>
      <p className="welcome__lede">{BROWSING_NOTE}</p>
      <ul className="welcome__points">
        <li>
          {library.data === null ? (
            library.error ? (
              'The library could not be read just now.'
            ) : (
              'Reading the library…'
            )
          ) : library.data === 0 ? (
            <>There are no documents in {where} yet. </>
          ) : (
            <>
              {plural(library.data, 'document')} in {where} can be searched for each question.{' '}
            </>
          )}
          <a className="linkbtn" {...linkProps('/library')}>
            Open the library
          </a>
        </li>
        <li>Attach a file with the paperclip to ask about that file in this conversation only.</li>
        <li>The passages given to the model are listed under Sources, with a mark on the ones the answer cited. Citations are checked against those passages.</li>
      </ul>
    </div>
  );
}

/** Research in a build without the document library (the web app). */
function ResearchEmptyWithoutLibrary() {
  return (
    <div className="welcome welcome--left">
      <h2 className="welcome__title">Ask about a text you paste in</h2>
      <p className="welcome__lede">{NO_LIBRARY_NOTE}</p>
      <DesktopOnly title="Searching a library of your documents needs the desktop app.">
        The desktop app reads your files, splits them into passages and searches them for each question. This app keeps no documents.
      </DesktopOnly>
    </div>
  );
}

/** Code in a build that cannot open folders or run code (the web app). */
function CodeEmptyWithoutFolders() {
  return (
    <div className="codeempty">
      <h2 className="starters__title">Ask about code</h2>
      <p className="starters__lede">Paste code into a message to have it explained, reviewed or changed. The answer is written on this device.</p>
      <DesktopOnly title="Project folders, running code and the coding agent need the desktop app.">
        A browser cannot open a folder on this device or run programs in a sandbox, so code in an answer here is shown as written, without a check.
      </DesktopOnly>
    </div>
  );
}

// ---- the studio ----

export function Studio({ studio, id }: { studio: StudioKind; id: string | null }) {
  const conversationId = id && id !== 'new' ? id : null;
  const layout = useLayout();
  const wide = useMediaQuery('(min-width: 1240px)');
  const chat = useOptionalChat(conversationId);
  const conversation = chat?.conversation ?? null;
  const currentProjectId = useApp((state) => state.currentProjectId);
  const projects = useApp((state) => state.projects);
  const changed = useApp((state) => state.changedConversation);
  const pendingWorkspace = usePendingWorkspace();
  const workspaces = useCapability('workspaces');
  const documents = useCapability('documents');

  const [listOpen, setListOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() => panelPreference(studio));
  const [sheetOpen, setSheetOpen] = useState(false);
  const [panel, setPanel] = useState<PanelState>(() => ({ open: true, tab: defaultPanelTab(studio), seq: null, source: null }));

  useTitle(conversation?.title || STUDIO_NAME[studio]);

  // A conversation opened under another studio's address belongs to its own studio.
  const elsewhere = conversation !== null && conversation.studio !== studio;
  useEffect(() => {
    if (conversation && conversationId && conversation.studio !== studio) navigate(pathFor(conversation.studio, conversationId), { replace: true });
  }, [conversation, conversationId, studio]);

  // Coming back to a conversation, or hearing that it changed elsewhere: read it again.
  useEffect(() => {
    if (conversationId) void loadConversation(conversationId);
  }, [conversationId]);
  const changedRev = changed && changed.id === conversationId ? changed.rev : 0;
  useEffect(() => {
    if (changedRev && conversationId) void loadConversation(conversationId);
  }, [changedRev, conversationId]);

  useEffect(() => {
    setPanel((current) => ({ ...current, seq: null, source: null }));
  }, [conversationId]);

  const inline = wide && panelOpen;
  const togglePanel = () => {
    if (wide) {
      rememberPanel(studio, !panelOpen);
      setPanelOpen(!panelOpen);
    } else {
      setSheetOpen(true);
    }
  };
  const selectInPanel = useCallback(
    (seq: number, tab: PanelTab, source?: number) => {
      setPanel((current) => ({ ...current, seq, tab, source: source ?? null }));
      if (wide) setPanelOpen(true);
      else setSheetOpen(true);
    },
    [wide],
  );

  // ---- the folder (Code) ----
  const workspaceId = studio === 'code' ? (conversation ? conversation.workspace_id : pendingWorkspace) : null;
  const pickWorkspace = async (next: string | null) => {
    if (!conversation) {
      setPendingWorkspace(next);
      return;
    }
    try {
      setConversation(await ep.updateConversation(conversation.id, { workspace_id: next }));
      if (next) setPendingWorkspace(next);
    } catch (error) {
      toastError(error);
    }
  };

  // ---- sending ----
  const creating = useRef<Promise<string> | null>(null);
  const ensureConversation = useCallback((): Promise<string> => {
    if (conversationId) return Promise.resolve(conversationId);
    if (!creating.current) {
      const pending = (async () => {
        const created = await ep.createConversation({ studio, project_id: currentProjectId, workspace_id: studio === 'code' ? getPendingWorkspace() : null });
        primeChat(created);
        const from = draftKey(studio, null);
        const pin = getDraft(from).pin;
        moveDraft(from, created.id);
        bumpConversations();
        navigate(pathFor(studio, created.id), { replace: true });
        if (pin) {
          try {
            setConversation(await ep.updateConversation(created.id, { pinned_model: pin }));
          } catch (error) {
            toastError(error);
          }
        }
        return created.id;
      })();
      creating.current = pending;
      const clear = () => {
        if (creating.current === pending) creating.current = null;
      };
      pending.then(clear, clear);
    }
    return creating.current;
  }, [conversationId, studio, currentProjectId]);

  const turn = useCallback(
    async (request: TurnRequest): Promise<string | null> => {
      try {
        const target = await ensureConversation();
        sendTurn(target, request);
        return target;
      } catch (error) {
        toastError(error);
        return null;
      }
    },
    [ensureConversation],
  );
  const onTurn = useCallback((request: TurnRequest) => void turn(request), [turn]);
  const sendFromComposer = useCallback(
    (request: TurnRequest) => {
      void turn(request).then((target) => {
        if (target) clearDraft(target);
      });
    },
    [turn],
  );
  const sendText = useCallback((text: string) => void turn({ text }), [turn]);
  const stop = () => {
    if (conversationId) stopTurn(conversationId).catch(toastError);
  };

  // ---- what the thread shows when it has no messages ----
  let empty: ReactNode;
  if (conversationId && chat && chat.load === 'loading') {
    empty = <Spinner label="Opening the conversation" />;
  } else if (conversationId && chat && chat.load === 'missing') {
    empty = (
      <Empty
        title="This conversation is not on this device"
        action={
          <a className="btn" {...linkProps(pathFor(studio, 'new'))}>
            Start a new one
          </a>
        }
      >
        It may have been deleted, or the link may belong to another copy of Waystone.
      </Empty>
    );
  } else if (conversationId && chat && chat.load === 'error') {
    empty = <ErrorNote onRetry={() => void loadConversation(conversationId)}>{chat.error ?? 'The conversation could not be opened.'}</ErrorNote>;
  } else if (studio === 'research') {
    empty = documents ? <ResearchEmpty /> : <ResearchEmptyWithoutLibrary />;
  } else if (studio === 'create') {
    empty = <Starters onSend={sendText} />;
  } else if (studio === 'code') {
    empty = workspaces ? <CodeEmpty currentId={workspaceId} onPick={(next) => void pickWorkspace(next)} /> : <CodeEmptyWithoutFolders />;
  } else {
    empty = <ChatEmpty />;
  }

  const usable = !conversationId || (chat !== null && chat.load === 'ready' && !elsewhere);
  const answering = chat ? isAnswering(chat) : false;
  const project = conversation?.project_id ? (projects.find((item) => item.id === conversation.project_id) ?? null) : null;
  const compact = layout !== 'desktop';

  const extra = studio === 'create' ? (_message: Message, isLast: boolean) => (isLast ? <RefineBar onSend={sendText} /> : null) : undefined;

  const panelNode = (onClose?: () => void) => <Panel studio={studio} chat={chat} state={panel} onChange={(patch) => setPanel((current) => ({ ...current, ...patch }))} onClose={onClose} workspaceId={workspaceId} />;

  return (
    <div className={`studio${inline ? ' studio--panel' : ''}`} data-studio={studio}>
      {!compact && (
        <aside className="studio__list" aria-label={`${STUDIO_NAME[studio]} conversations`}>
          <ConversationList studio={studio} currentId={conversationId} />
        </aside>
      )}
      <div className="studio__main">
        <TopBar
          dense
          title={conversation?.title || NEW_TITLE[studio]}
          subtitle={project ? project.name : undefined}
          lead={
            compact ? (
              <IconButton label="Conversations" onClick={() => setListOpen(true)} aria-haspopup="dialog" aria-expanded={listOpen}>
                <PanelLeft className="icon" aria-hidden />
              </IconButton>
            ) : undefined
          }
          actions={
            <>
              {studio === 'code' && workspaces && <WorkspaceMenu currentId={workspaceId} onPick={(next) => void pickWorkspace(next)} compact={layout === 'phone'} />}
              {compact && (
                <IconButton label="New conversation" onClick={() => navigate(pathFor(studio, 'new'))}>
                  <SquarePen className="icon" aria-hidden />
                </IconButton>
              )}
              <IconButton
                label={inline ? 'Hide details' : 'Show details'}
                onClick={togglePanel}
                aria-expanded={wide ? inline : sheetOpen}
                aria-controls={wide ? PANEL_ID : undefined}
                aria-haspopup={wide ? undefined : 'dialog'}
              >
                <PanelRight className="icon" aria-hidden />
              </IconButton>
            </>
          }
        />
        <main className="studio__thread" id="main" tabIndex={-1}>
          <Thread key={conversationId ?? 'new'} chat={elsewhere ? null : chat} empty={empty} panel={{ inPanel: inline, seq: panel.seq, select: selectInPanel }} onTurn={onTurn} extra={extra} />
          {usable && (
            <Composer
              studio={studio}
              conversation={conversation}
              draftKey={draftKey(studio, conversationId)}
              answering={answering}
              onSend={sendFromComposer}
              onStop={stop}
              ensureConversation={ensureConversation}
              hasWorkspace={workspaceId !== null}
              note={studio === 'research' ? (documents ? BROWSING_NOTE : NO_LIBRARY_NOTE) : undefined}
            />
          )}
        </main>
      </div>
      {inline && (
        <aside className="studio__panel" id={PANEL_ID} aria-label="Details">
          {panelNode(() => {
            rememberPanel(studio, false);
            setPanelOpen(false);
          })}
        </aside>
      )}
      {compact && (
        <Sheet open={listOpen} onClose={() => setListOpen(false)} title={`${STUDIO_NAME[studio]} conversations`} side="left" className="sheet--list">
          <ConversationList studio={studio} currentId={conversationId} onNavigate={() => setListOpen(false)} />
        </Sheet>
      )}
      {!wide && (
        <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Details" side={layout === 'phone' ? 'bottom' : 'right'} className="sheet--panel">
          {panelNode()}
        </Sheet>
      )}
    </div>
  );
}
