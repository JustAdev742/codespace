import { useEffect, useRef, useState } from 'preact/hooks';
import type { UiScreenProps } from '../../core/contracts';
import type { ChatLine } from '../client';
import { useTicker } from './hooks';
import type { OnlineUiCtx } from './context';

/**
 * Session chat (online team). ChatScreen is the input, opened with T and registered with
 * { showHud: true, pauses: false, releasePointer: false }: the game keeps running and the
 * pointer stays captured; Enter sends and closes, Esc closes. ChatFeed is the HUD widget that
 * shows the last lines over gameplay and fades each one after FEED_FADE_MS.
 */

const FEED_LINES = 6;
const FEED_FADE_MS = 12_000;

function Line({ l }: { l: ChatLine }) {
  return (
    <div class={`line${l.system ? ' system' : ''}`}>
      {!l.system && <b>{l.name}</b>}
      {l.text}
    </div>
  );
}

export function ChatScreen({ back, o }: UiScreenProps & { o: OnlineUiCtx }) {
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const lines = o.client.chat.value.slice(-12);
  const inSession = o.client.session.value !== null;
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div class="ol-chat" data-screen="chat">
      <div class="log" aria-live="polite">
        {lines.map((l) => (
          <Line key={l.id} l={l} />
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) o.client.sendChat(text);
          setText('');
          back();
        }}
      >
        <label for="ol-chat-input">{inSession ? 'Say' : 'Offline'}</label>
        <input
          id="ol-chat-input"
          ref={input}
          maxLength={200}
          autocomplete="off"
          spellcheck={false}
          value={text}
          disabled={!inSession}
          placeholder={inSession ? 'Message everyone in the session' : 'Join a session to chat'}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              back();
            }
          }}
        />
      </form>
      <div class="hint">
        <span class="key">Enter</span>Send
        <span style={{ marginLeft: '16px' }} />
        <span class="key">Esc</span>Close
      </div>
    </div>
  );
}

export function ChatFeed({ o, screen }: { o: OnlineUiCtx; screen: () => string | null }) {
  useTicker(1000);
  const lines = o.client.chat.value.slice(-FEED_LINES);
  if (screen() === 'chat' || lines.length === 0) return null;
  const now = performance.now();
  return (
    <div class="ol-feed" aria-hidden="true">
      {lines.map((l) => (
        <div key={l.id} class={`line${l.system ? ' system' : ''}${now - l.at > FEED_FADE_MS ? ' old' : ''}`}>
          {!l.system && <b>{l.name}</b>}
          {l.text}
        </div>
      ))}
    </div>
  );
}
