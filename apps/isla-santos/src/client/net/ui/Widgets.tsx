import { MAX_ATTEMPTS } from '../connection';
import { sessionLabel } from '../client';
import { heldKeys, type OnlineUiCtx } from './context';
import { sentence, useTicker } from './hooks';

/**
 * Online HUD widgets (online team), mounted through UiApi.registerHudWidget:
 *
 * - ConnectionQuality: a pill at the top centre while in a session: signal bars from RTT,
 *   jitter and snapshot loss, the round-trip time and the session's player count.
 * - ReconnectOverlay: while the socket is down after having been connected — the reason, the
 *   countdown to the next attempt and how long the server holds the character; after the
 *   last attempt, Reconnect and Online menu buttons.
 * - PlayerList: while Tab is held, everyone in the session with level, "you" and friends.
 */

export type Quality = 'good' | 'fair' | 'poor';

/** Link quality from smoothed RTT (ms), jitter (ms) and snapshot loss (0..1). */
export function linkQuality(rttMs: number, jitterMs: number, loss: number): { quality: Quality; bars: number } {
  const score = rttMs + 2 * jitterMs + loss * 2_000;
  if (score < 120) return { quality: 'good', bars: 4 };
  if (score < 220) return { quality: 'good', bars: 3 };
  if (score < 400) return { quality: 'fair', bars: 2 };
  return { quality: 'poor', bars: 1 };
}

export function ConnectionQuality({ o }: { o: OnlineUiCtx }) {
  useTicker(500);
  const session = o.client.session.value;
  if (o.client.status.value !== 'online' || !session) return null;
  const clock = o.client.conn.clock;
  const { quality, bars } = linkQuality(clock.rttMs, clock.jitterMs, o.rep.stats.loss);
  return (
    <div class="ol-net" data-widget="connection" title={`Jitter ${Math.round(clock.jitterMs)} ms · loss ${(o.rep.stats.loss * 100).toFixed(1)} %`}>
      <span class={`ol-bars ${quality}`} aria-label={`Connection ${quality}`}>
        {[0, 1, 2, 3].map((i) => (
          <i key={i} class={i < bars ? 'on' : ''} />
        ))}
      </span>
      <span class="ms">{clock.samples > 0 ? `${Math.round(clock.rttMs)} ms` : '—'}</span>
      <span class="sep" />
      <span>
        {sessionLabel(session.type)} · {o.client.players.value.size}/{session.capacity}
      </span>
    </div>
  );
}

export function ReconnectOverlay({ o }: { o: OnlineUiCtx }) {
  useTicker(250);
  const s = o.client.status.value;
  const conn = o.client.conn;
  const wasPlaying = conn.welcome !== null;
  if (!wasPlaying || (s !== 'reconnecting' && s !== 'failed')) return null;
  if (s === 'failed') {
    return (
      <div class="ol-reconnect ui-interactive" role="alertdialog" data-widget="reconnect">
        <h2>Disconnected</h2>
        <p>{sentence(o.client.statusReason.value) || 'The connection to the server was lost.'}</p>
        <div class="ol-actions">
          <button class="btn primary" onClick={() => void o.client.connect().catch(() => undefined)}>
            Reconnect
          </button>
          <button class="btn" onClick={() => o.ui.open('online')}>
            Online Menu
          </button>
        </div>
      </div>
    );
  }
  const wait = conn.retryAt ? Math.max(0, Math.ceil((conn.retryAt - performance.now()) / 1000)) : 0;
  return (
    <div class="ol-reconnect" role="status" data-widget="reconnect">
      <h2>
        <span class="ol-spinner" />
        Reconnecting
      </h2>
      <p>{sentence(o.client.statusReason.value) || 'Connection lost.'} The server holds your character for 60 seconds, so you continue where you were.</p>
      <div class="meta">
        {wait > 0 ? `Next attempt in ${wait} s` : 'Connecting now'} · attempt {Math.max(1, conn.attempt)} of {MAX_ATTEMPTS}
      </div>
    </div>
  );
}

export function PlayerList({ o }: { o: OnlineUiCtx }) {
  const session = o.client.session.value;
  if (!heldKeys.tab.value || !session) return null;
  const you = o.client.you;
  const players = [...o.client.players.value.values()].sort((a, b) => (a.id === you ? -1 : b.id === you ? 1 : b.repLevel - a.repLevel || a.name.localeCompare(b.name)));
  return (
    <div class="ol-players" data-widget="players">
      <header>
        <b>{sessionLabel(session.type)} session</b>
        <span>
          {players.length}/{session.capacity} players{session.code ? ` · code ${session.code}` : ''}
        </span>
      </header>
      <ol>
        {players.map((p) => (
          <li key={p.id} class={p.id === you ? 'me' : ''}>
            <span class="rank">{p.repLevel}</span>
            <span>{p.name}</span>
            <span class="tag">{p.id === you ? 'You' : o.client.isFriend(p.accountId) ? 'Friend' : ''}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
