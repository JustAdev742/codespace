// The thread: stored messages, then the answer being made. It keeps itself scrolled to the
// newest text while the reader is at the bottom, and leaves them alone when they scroll up.

import { ArrowDown } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as ep from '../../api/endpoints';
import type { Message, TurnRequest } from '../../api/types';
import { toastError, useApp } from '../../state/app';
import { dismissTurn, isAnswering, type ChatState } from '../../state/chat';
import { isFinished, showsOptimisticUser } from '../../state/turn';
import { AssistantMessage, LiveAnnouncer, LiveAnswer, PendingUserMessage, SaveMemoryDialog, UserMessage, type MemoryDraft, type RouteLink } from './Messages';
import { Spinner } from '../../components/ui';

export interface ThreadProps {
  chat: ChatState | null;
  /** Shown instead of messages when the conversation is empty. */
  empty: ReactNode;
  panel: { inPanel: boolean; seq: number | null; select: RouteLink['select'] };
  onTurn: (request: TurnRequest) => void;
  /** Extra controls under an answer; `isLast` is true for the newest one. */
  extra?: (message: Message, isLast: boolean) => ReactNode;
}

export function Thread({ chat, empty, panel, onTurn, extra }: ThreadProps) {
  const showReasoning = useApp((state) => state.status?.settings.show_reasoning ?? false);
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const [memory, setMemory] = useState<MemoryDraft | null>(null);

  const messages = chat?.messages ?? [];
  const turn = chat?.turn ?? null;
  const answering = chat ? isAnswering(chat) : false;
  const projectId = chat?.conversation?.project_id ?? null;
  const lastSeq = messages.length > 0 ? messages[messages.length - 1]!.seq : -1;

  const signature = `${messages.length}:${turn ? `${turn.phase}:${turn.text.length}:${turn.reasoning.length}:${turn.steps.length}:${turn.notices.length}:${turn.stages.length}` : ''}:${chat?.serverBusy ? 1 : 0}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [signature]);

  // While an answer is being written its height also changes a moment after the text does
  // (the draft is re-rendered at intervals; maths and highlighting arrive late). Follow that
  // too, but only during a turn: opening a route card must never move the page.
  const following = turn !== null && !isFinished(turn);
  useEffect(() => {
    const el = scroller.current;
    const content = inner.current;
    if (!following || !el || !content || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [following]);

  // Sending always brings the reader back to the newest message.
  const startedAt = turn?.startedAt ?? 0;
  useLayoutEffect(() => {
    if (!startedAt) return;
    stick.current = true;
    setAway(false);
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [startedAt]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    stick.current = near;
    setAway(!near);
  };

  const remember = useCallback((text: string) => setMemory({ text, projectId }), [projectId]);
  const regenerate = useCallback(() => onTurn({ text: '', regenerate: true }), [onTurn]);

  const retry = () => {
    if (!chat || !turn) return;
    const request = turn.user !== null || turn.request.regenerate ? { text: '', regenerate: true } : turn.request;
    dismissTurn(chat.id);
    onTurn(request);
  };

  const stop = async () => {
    if (!chat) return;
    try {
      await ep.stopConversation(chat.id);
    } catch (error) {
      toastError(error);
    }
  };

  const isEmpty = messages.length === 0 && turn === null && !(chat?.serverBusy ?? false);
  const liveText = turn ? turn.text : messages.length > 0 && messages[messages.length - 1]!.role === 'assistant' ? messages[messages.length - 1]!.content : '';

  return (
    <div className="thread" ref={scroller} onScroll={onScroll}>
      <div ref={inner} className={`thread__inner${isEmpty ? ' thread__inner--empty' : ''}`}>
        {isEmpty && empty}
        {messages.map((message) =>
          message.role === 'user' ? (
            <UserMessage
              key={message.id}
              message={message}
              attachments={chat?.attachments ?? []}
              onEdit={answering ? undefined : (text) => onTurn({ text, edit_seq: message.seq, attachments: message.attachments.length > 0 ? message.attachments : undefined })}
              onRemember={remember}
            />
          ) : (
            <AssistantMessage
              key={message.id}
              message={message}
              showReasoning={showReasoning}
              route={{ inPanel: panel.inPanel, selected: panel.inPanel && (panel.seq ?? lastAnswerSeq(messages)) === message.seq, select: panel.select }}
              onRegenerate={!answering && message.seq === lastSeq ? regenerate : undefined}
              onRemember={remember}
              extra={extra?.(message, message.seq === lastSeq && !answering)}
            />
          ),
        )}
        {turn && showsOptimisticUser(turn) && <PendingUserMessage text={turn.request.text} failed={turn.phase === 'error'} />}
        {turn && chat && <LiveAnswer turn={turn} showReasoning={showReasoning} onRetry={retry} onDismiss={() => dismissTurn(chat.id)} />}
        {chat?.serverBusy && (turn === null || isFinished(turn)) && turn?.phase !== 'detached' && (
          <div className="busynote" role="status">
            <Spinner />
            <span className="grow">An answer is being written on this device. It will appear here when it is finished.</span>
            <button type="button" className="btn btn--sm" onClick={() => void stop()}>
              Stop
            </button>
          </div>
        )}
      </div>
      <LiveAnnouncer text={liveText} live={turn !== null && !isFinished(turn)} />
      {away && !isEmpty && (
        <button
          type="button"
          className="thread__jump btn btn--sm"
          onClick={() => {
            const el = scroller.current;
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
          }}
        >
          <ArrowDown className="icon icon--sm" aria-hidden />
          Latest
        </button>
      )}
      <SaveMemoryDialog draft={memory} onClose={() => setMemory(null)} />
    </div>
  );
}

export function lastAnswerSeq(messages: Message[]): number | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'assistant') return messages[i]!.seq;
  }
  return null;
}
