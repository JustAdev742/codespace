import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { DEFAULT_APPEARANCE, type CharacterAppearance, type UiScreenProps } from '../../core/contracts';
import { useMenuNav } from '../../ui/menus/nav';
import { uiSound } from '../../ui/sound';
import type { SessionType } from '../../../shared/net/protocol';
import { sessionLabel } from '../client';
import type { PublicSession } from '../http';
import { sentence, useAction, useTicker } from './hooks';
import type { OnlineUiCtx } from './context';

/**
 * The Online hub screen (online team): sign-in / account creation / guest play, character
 * creation on first sign-in, then the lobby — quick join, the public session browser,
 * creating public / friends-only / invite-only / private sessions, joining by code, friends
 * (add by username, accept requests, join or invite) and the invites inbox. Master-detail
 * layout in the principal's menu language: big condensed menu items on the left, the
 * selected item's panel on the right; keyboard and gamepad through useMenuNav.
 */

type Props = UiScreenProps & { o: OnlineUiCtx };

export function OnlineHub({ back, closeAll, o }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const status = o.client.status.value;
  const account = o.client.account.value;
  const needsCharacter = o.client.needsCharacter.value;
  const character = o.client.character.value;
  const view = !account
    ? 'signin'
    : status === 'online'
      ? needsCharacter
        ? 'character'
        : 'lobby'
      : status === 'connecting' || status === 'reconnecting'
        ? 'connecting'
        : 'resume';
  const [tab, setTab] = useState<'play' | 'friends' | 'invites'>('play');
  useMenuNav(root, [view, tab]);
  const invites = o.client.invites.value.length;
  const requests = o.client.friends.value.incoming.length;

  // friend requests and presence are not pushed: refresh while the hub is open, and at once
  // when the Friends or Invites tab is opened
  useEffect(() => {
    if (view !== 'lobby') return;
    const refresh = () => {
      o.client.refreshFriends().catch(() => undefined);
      o.client.refreshInvites().catch(() => undefined);
    };
    refresh();
    const id = setInterval(refresh, SOCIAL_REFRESH_MS);
    return () => clearInterval(id);
  }, [view]);
  useEffect(() => {
    if (view !== 'lobby' || tab === 'play') return;
    if (tab === 'friends') o.client.refreshFriends().catch(() => undefined);
    else o.client.refreshInvites().catch(() => undefined);
  }, [tab]);

  const onKeyDown = (e: KeyboardEvent) => {
    // the game's input layer ignores keys typed into fields: Esc leaves the field first
    if (e.key === 'Escape' && e.target instanceof HTMLInputElement) {
      e.target.blur();
      e.stopPropagation();
    }
  };

  return (
    <div class="screen screen-dim ol-hub" data-screen="online" ref={root} onKeyDown={onKeyDown}>
      <div class="screen-header">
        <div class="brand">
          ISLA <span>SANTOS</span>
        </div>
        <div class="pause-meta">
          <b>Online</b>
          {account && (
            <span>
              {character && !needsCharacter ? character.name : account.username}
              {account.guest ? ' · guest' : ''}
            </span>
          )}
          <StatusLabel o={o} />
        </div>
      </div>

      {view === 'signin' && <SignIn o={o} />}
      {view === 'connecting' && <Connecting o={o} />}
      {view === 'resume' && <Resume o={o} />}
      {view === 'character' && <CreateCharacter o={o} />}
      {view === 'lobby' && (
        <>
          <div class="tabs ol-tabs" role="tablist">
            <button class="tab" role="tab" aria-selected={tab === 'play'} onClick={() => setTab('play')}>
              Play
            </button>
            <button class="tab" role="tab" aria-selected={tab === 'friends'} onClick={() => setTab('friends')}>
              Friends{requests > 0 && <span class="ol-badge">{requests}</span>}
            </button>
            <button class="tab" role="tab" aria-selected={tab === 'invites'} onClick={() => setTab('invites')}>
              Invites{invites > 0 && <span class="ol-badge">{invites}</span>}
            </button>
          </div>
          {tab === 'play' && <PlayTab o={o} closeAll={closeAll} />}
          {tab === 'friends' && <FriendsTab o={o} closeAll={closeAll} />}
          {tab === 'invites' && <InvitesTab o={o} closeAll={closeAll} />}
        </>
      )}

      <div class="footer-hints">
        <span>
          <span class="key">↑</span>
          <span class="key">↓</span>Navigate
        </span>
        <span>
          <span class="key">Enter</span>Select
        </span>
        <span>
          <span class="key">Esc</span>
          {o.client.session.value ? 'Back to the game' : 'Back'}
        </span>
        <button class="btn" onClick={back}>
          Close
        </button>
      </div>
    </div>
  );
}

function StatusLabel({ o }: { o: OnlineUiCtx }) {
  const s = o.client.status.value;
  const session = o.client.session.value;
  const label =
    s === 'online'
      ? session
        ? `${sessionLabel(session.type)} session · ${o.client.players.value.size}/${session.capacity}`
        : 'Connected'
      : s === 'connecting'
        ? 'Connecting'
        : s === 'reconnecting'
          ? 'Reconnecting'
          : s === 'failed'
            ? 'Disconnected'
            : o.client.account.value
              ? 'Offline'
              : 'Not signed in';
  return (
    <span class="ol-header-status">
      <i class={`ol-dot${s === 'online' ? ' on' : ''}`} />
      {label}
    </span>
  );
}

// --- sign-in -----------------------------------------------------------------------------------

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
/** How often the open hub refreshes friends (requests, presence) and invites. */
const SOCIAL_REFRESH_MS = 10_000;

function SignIn({ o }: { o: OnlineUiCtx }) {
  const [mode, setMode] = useState<'login' | 'register' | 'guest'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const failed = o.client.status.value === 'failed' ? sentence(o.client.statusReason.value) : '';
  const act = useAction(async () => {
    if (mode === 'guest') return o.client.guest();
    if (!USERNAME_RE.test(username)) throw new Error('usernames are 3 to 20 letters, digits or underscores');
    if (password.length < 8) throw new Error('passwords have at least 8 characters');
    if (mode === 'register' && password !== confirm) throw new Error('the two passwords differ');
    return mode === 'login' ? o.client.login(username, password) : o.client.register(username, password);
  });
  const item = (m: typeof mode, label: string, detail: string, first = false) => (
    <button class={`menu-item${mode === m ? ' selected' : ''}`} data-autofocus={first ? '' : undefined} onClick={() => setMode(m)}>
      {label}
      <small>{detail}</small>
    </button>
  );
  return (
    <div class="ol-body">
      <nav class="ol-menu" aria-label="Sign in">
        {item('login', 'Sign In', 'Your Isla Santos account', true)}
        {item('register', 'Create Account', 'Keep your character, money and property')}
        {item('guest', 'Play as Guest', 'Jump in now, upgrade to an account later')}
      </nav>
      <section class="panel ol-panel" key={mode}>
        <h2>{mode === 'login' ? 'Welcome back' : mode === 'register' ? 'New account' : 'Guest pass'}</h2>
        <p class="ol-lede">
          {mode === 'login'
            ? 'Your character, cash, vehicles and property live on the server: sign in from any browser and pick up where you left off.'
            : mode === 'register'
              ? 'Usernames are 3 to 20 letters, digits or underscores. Passwords need at least 8 characters.'
              : 'A guest account keeps its progress on this browser. Everything earned is kept if you create an account later.'}
        </p>
        <form
          class="ol-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act.run();
          }}
        >
          {mode !== 'guest' && (
            <>
              <label class="ol-field">
                <span>Username</span>
                <input class="ol-input" name="username" autocomplete="username" value={username} onInput={(e) => setUsername(e.currentTarget.value)} maxLength={20} spellcheck={false} />
              </label>
              <label class="ol-field">
                <span>Password</span>
                <input class="ol-input" name="password" type="password" autocomplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onInput={(e) => setPassword(e.currentTarget.value)} maxLength={128} />
              </label>
              {mode === 'register' && (
                <label class="ol-field">
                  <span>Repeat password</span>
                  <input class="ol-input" name="confirm" type="password" autocomplete="new-password" value={confirm} onInput={(e) => setConfirm(e.currentTarget.value)} maxLength={128} />
                </label>
              )}
            </>
          )}
          {(act.error || failed) && (
            <p class="ol-error" role="alert">
              {act.error ?? failed}
            </p>
          )}
          <div class="ol-actions">
            <button class="btn primary" type="submit" disabled={act.pending} data-action="submit">
              {act.pending ? 'Connecting…' : mode === 'login' ? 'Sign In' : mode === 'register' ? 'Create Account' : 'Play as Guest'}
            </button>
            {act.pending && <span class="ol-spinner" aria-hidden="true" />}
          </div>
        </form>
      </section>
    </div>
  );
}

function Connecting({ o }: { o: OnlineUiCtx }) {
  useTicker(250);
  const conn = o.client.conn;
  const wait = conn.retryAt ? Math.max(0, Math.ceil((conn.retryAt - performance.now()) / 1000)) : 0;
  return (
    <div class="ol-body single">
      <section class="panel ol-panel">
        <h2>
          <span class="ol-pending">
            <span class="ol-spinner" />
            {o.client.status.value === 'reconnecting' ? 'Reconnecting' : 'Connecting'}
          </span>
        </h2>
        <p class="ol-lede">
          {o.client.status.value === 'reconnecting'
            ? `${sentence(o.client.statusReason.value) || 'Connection lost.'} ${wait > 0 ? `Next attempt in ${wait} s` : 'Trying now'} (attempt ${conn.attempt}).`
            : 'Signing in to the Isla Santos servers…'}
        </p>
        <div class="ol-actions">
          <button class="btn" data-autofocus onClick={() => void o.client.signOut()}>
            Cancel and sign out
          </button>
        </div>
      </section>
    </div>
  );
}

function Resume({ o }: { o: OnlineUiCtx }) {
  const account = o.client.account.value!;
  const act = useAction(() => o.client.connect());
  const failed = o.client.status.value === 'failed' ? sentence(o.client.statusReason.value) : null;
  return (
    <div class="ol-body">
      <nav class="ol-menu">
        <button class="menu-item selected" data-autofocus onClick={() => void act.run()} disabled={act.pending}>
          Continue
          <small>As {account.username}</small>
        </button>
        <button class="menu-item danger" onClick={() => void o.client.signOut()}>
          Sign Out
          <small>Use another account</small>
        </button>
      </nav>
      <section class="panel ol-panel">
        <h2>Not connected</h2>
        <p class="ol-lede">You are signed in on this browser but not connected to a game server.</p>
        {(act.error || failed) && (
          <p class="ol-error" role="alert">
            {act.error ?? failed}
          </p>
        )}
        {act.pending && (
          <span class="ol-pending">
            <span class="ol-spinner" />
            Connecting
          </span>
        )}
      </section>
    </div>
  );
}

// --- character creation ------------------------------------------------------------------------

const OUTFIT_COLOURS = ['#2f3b4c', '#7b2d26', '#1f6f5c', '#c58b2b', '#5a3d7a', '#d8d4cc', '#1e1e22', '#3f6fb5'];

function CreateCharacter({ o }: { o: OnlineUiCtx }) {
  const [name, setName] = useState(o.client.account.value?.username.replace(/_/g, ' ').slice(0, 24) ?? '');
  const [body, setBody] = useState<CharacterAppearance['bodyType']>('masculine');
  const [colour, setColour] = useState(OUTFIT_COLOURS[0]!);
  const appearance = useMemo<CharacterAppearance>(
    () => ({ ...DEFAULT_APPEARANCE, bodyType: body, outfit: { ...DEFAULT_APPEARANCE.outfit, topColor: colour } }),
    [body, colour],
  );
  const act = useAction(async () => {
    if (name.trim().length < 2) throw new Error('names have at least 2 characters');
    await o.client.createCharacter(name.trim(), appearance);
  });
  return (
    <div class="ol-body single">
      <section class="panel ol-panel">
        <h2>Who are you on the island?</h2>
        <p class="ol-lede">One character per account to start. You arrive downtown at the Plaza de los Santos with a used Halden Civica and a little money in the bank.</p>
        <div class="ol-creator">
          <div class="ol-figure" aria-hidden="true">
            <Figure colour={colour} body={body} />
          </div>
          <form
            class="ol-form"
            onSubmit={(e) => {
              e.preventDefault();
              void act.run();
            }}
          >
            <label class="ol-field">
              <span>Name</span>
              <input class="ol-input" name="character-name" data-autofocus value={name} maxLength={24} onInput={(e) => setName(e.currentTarget.value)} spellcheck={false} />
            </label>
            <div class="ol-field">
              <span>Build</span>
              <div class="seg ol-seg">
                <button type="button" aria-pressed={body === 'masculine'} onClick={() => setBody('masculine')}>
                  Broad
                </button>
                <button type="button" aria-pressed={body === 'feminine'} onClick={() => setBody('feminine')}>
                  Slim
                </button>
              </div>
            </div>
            <div class="ol-field">
              <span>Jacket colour</span>
              <div class="ol-swatches">
                {OUTFIT_COLOURS.map((c) => (
                  <button type="button" key={c} class="ol-swatch" style={{ background: c }} aria-pressed={c === colour} aria-label={`Colour ${c}`} onClick={() => setColour(c)} />
                ))}
              </div>
            </div>
            {act.error && (
              <p class="ol-error" role="alert">
                {act.error}
              </p>
            )}
            <div class="ol-actions">
              <button class="btn primary" type="submit" disabled={act.pending}>
                {act.pending ? 'Creating…' : 'Create Character'}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}

function Figure({ colour, body }: { colour: string; body: CharacterAppearance['bodyType'] }): JSX.Element {
  const w = body === 'masculine' ? 46 : 38;
  return (
    <svg width="110" height="180" viewBox="0 0 110 180">
      <ellipse cx="55" cy="172" rx="34" ry="5" fill="rgba(0,0,0,0.45)" />
      <rect x={55 - w / 2} y="52" width={w} height="74" rx={w / 2} fill={colour} />
      <rect x={55 - w / 2 + 4} y="118" width={w - 8} height="50" rx="10" fill="#1f2329" />
      <circle cx="55" cy="34" r="17" fill="#c99a78" />
      <rect x="44" y="30" width="22" height="6" rx="3" fill="#0b0f14" />
    </svg>
  );
}

// --- lobby: play ---------------------------------------------------------------------------------

type PlayDetail = 'browse' | 'create' | 'code';

function PlayTab({ o, closeAll }: { o: OnlineUiCtx; closeAll: () => void }) {
  const [detail, setDetail] = useState<PlayDetail>('browse');
  const session = o.client.session.value;
  const joining = o.client.joining.value;
  const quick = useAction(async () => {
    await o.client.quickJoin();
    closeAll();
  });
  const leave = useAction(() => o.client.leave());
  const done = () => closeAll();
  return (
    <div class="ol-body">
      <nav class="ol-menu" aria-label="Play">
        {session && (
          <button class="menu-item" data-autofocus onClick={closeAll}>
            Resume
            <small>Back into your {sessionLabel(session.type)} session</small>
          </button>
        )}
        <button class="menu-item" data-autofocus={session ? undefined : ''} data-action="quick-join" disabled={joining} onClick={() => void quick.run()}>
          Quick Join
          <small>{quick.pending ? 'Finding a session…' : 'Matchmake into a public session'}</small>
        </button>
        <button class={`menu-item${detail === 'browse' ? ' selected' : ''}`} onClick={() => setDetail('browse')}>
          Browse Sessions
          <small>Public sessions and who is in them</small>
        </button>
        <button class={`menu-item${detail === 'create' ? ' selected' : ''}`} onClick={() => setDetail('create')}>
          Create Session
          <small>Public, friends only, invite only or private</small>
        </button>
        <button class={`menu-item${detail === 'code' ? ' selected' : ''}`} onClick={() => setDetail('code')}>
          Join by Code
          <small>A private session code from a friend</small>
        </button>
        <div class="divider" />
        <button class="menu-item" onClick={() => o.ui.open('properties')}>
          Real Estate
          <small>Apartments, garages and businesses</small>
        </button>
        {session ? (
          <button class="menu-item danger" disabled={leave.pending} onClick={() => void leave.run()}>
            Leave Session
            <small>Your character is saved on the server</small>
          </button>
        ) : (
          <button class="menu-item danger" onClick={() => void o.client.signOut()}>
            Sign Out
            <small>Switch account</small>
          </button>
        )}
      </nav>
      <section class="panel ol-panel" key={detail}>
        {session && <CurrentSession o={o} />}
        {quick.error && (
          <p class="ol-error" role="alert">
            {quick.error}
          </p>
        )}
        {detail === 'browse' && <SessionBrowser o={o} onJoined={done} />}
        {detail === 'create' && <CreateSession o={o} onJoined={done} />}
        {detail === 'code' && <JoinByCode o={o} onJoined={done} />}
      </section>
    </div>
  );
}

function CurrentSession({ o }: { o: OnlineUiCtx }) {
  const s = o.client.session.value!;
  return (
    <div class="ol-current">
      <div>
        <div class="title">
          {sessionLabel(s.type)} session · {o.client.players.value.size}/{s.capacity}
        </div>
        <div class="ol-note">{s.type === 'private' ? 'Share the code so friends can join.' : s.type === 'invite' ? 'Invite friends from the Friends tab.' : 'You are in this session now.'}</div>
      </div>
      {s.code && <div class="code">{s.code}</div>}
    </div>
  );
}

function SessionBrowser({ o, onJoined }: { o: OnlineUiCtx; onJoined: () => void }) {
  const [list, setList] = useState<PublicSession[] | null>(null);
  const load = useAction(async () => setList(await o.client.http.sessions()));
  const join = useAction(async (id: string) => {
    await o.client.joinSession(id);
    onJoined();
  });
  useEffect(() => {
    void load.run();
    const id = setInterval(() => void load.run(), 5_000);
    return () => clearInterval(id);
  }, []);
  const current = o.client.session.value?.sessionId;
  return (
    <>
      <h3>Public sessions</h3>
      {join.error && (
        <p class="ol-error" role="alert">
          {join.error}
        </p>
      )}
      {list === null ? (
        <span class="ol-pending">
          <span class="ol-spinner" />
          Loading
        </span>
      ) : list.length === 0 ? (
        <div class="ol-empty">{load.error ?? 'No public sessions are running. Quick Join starts one and others will find you here.'}</div>
      ) : (
        <div class="ol-list" data-list="sessions">
          {list.map((s) => {
            const mine = s.sessionId === current;
            return (
              <div class="ol-row" key={s.sessionId} data-session={s.sessionId}>
                <span class={`ol-chip ${s.type}`}>{sessionLabel(s.type)}</span>
                <div>
                  <div class="title">Session {s.sessionId.slice(0, 6).toUpperCase()}</div>
                  <div class="sub">
                    {mine ? 'You are here' : s.full ? 'Full' : `${s.capacity - s.players} open slot${s.capacity - s.players === 1 ? '' : 's'}`} · server {s.serverId}
                  </div>
                </div>
                <div class="end">
                  <div class="ol-fill">
                    <div class="n">
                      {s.players}/{s.capacity}
                    </div>
                    <div class="bar">
                      <i style={{ width: `${Math.round((100 * s.players) / Math.max(1, s.capacity))}%` }} />
                    </div>
                  </div>
                  <button class="btn small" disabled={mine || s.full || join.pending} onClick={() => void join.run(s.sessionId)}>
                    {mine ? 'Joined' : 'Join'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

const TYPES: Array<{ type: Exclude<SessionType, 'solo'>; label: string; detail: string }> = [
  { type: 'public', label: 'Public', detail: 'Listed in the browser; anyone can join.' },
  { type: 'friends', label: 'Friends', detail: 'Only your friends can join, from their Friends tab.' },
  { type: 'invite', label: 'Invite', detail: 'Only players you invite can join.' },
  { type: 'private', label: 'Private', detail: 'Unlisted. Anyone with the six-character code can join.' },
];
const CAPACITIES = [4, 8, 16, 32];

function CreateSession({ o, onJoined }: { o: OnlineUiCtx; onJoined: () => void }) {
  const [type, setType] = useState<Exclude<SessionType, 'solo'>>('public');
  const [capacity, setCapacity] = useState(16);
  const act = useAction(async () => {
    await o.client.create(type, capacity);
    onJoined();
  });
  const t = TYPES.find((x) => x.type === type)!;
  return (
    <>
      <h3>New session</h3>
      <div class="ol-form">
        <div class="ol-field">
          <span>Who can join</span>
          <div class="seg ol-seg">
            {TYPES.map((x) => (
              <button key={x.type} type="button" aria-pressed={type === x.type} onClick={() => setType(x.type)}>
                {x.label}
              </button>
            ))}
          </div>
          <div class="ol-note">{t.detail}</div>
        </div>
        <div class="ol-field">
          <span>Max players</span>
          <div class="seg ol-seg">
            {CAPACITIES.map((c) => (
              <button key={c} type="button" aria-pressed={capacity === c} onClick={() => setCapacity(c)}>
                {c}
              </button>
            ))}
          </div>
        </div>
        {act.error && (
          <p class="ol-error" role="alert">
            {act.error}
          </p>
        )}
        <div class="ol-actions">
          <button class="btn primary" disabled={act.pending} onClick={() => void act.run()}>
            {act.pending ? 'Creating…' : `Create ${t.label} Session`}
          </button>
        </div>
      </div>
    </>
  );
}

function JoinByCode({ o, onJoined }: { o: OnlineUiCtx; onJoined: () => void }) {
  const [code, setCode] = useState('');
  const act = useAction(async () => {
    const c = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(c)) throw new Error('codes are six letters or digits');
    await o.client.joinCode(c);
    onJoined();
  });
  return (
    <>
      <h3>Join a private session</h3>
      <form
        class="ol-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act.run();
        }}
      >
        <label class="ol-field">
          <span>Session code</span>
          <input class="ol-input code" name="code" maxLength={6} value={code} onInput={(e) => setCode(e.currentTarget.value.toUpperCase())} placeholder="K7Q2XM" spellcheck={false} autocomplete="off" />
        </label>
        {act.error && (
          <p class="ol-error" role="alert">
            {act.error}
          </p>
        )}
        <div class="ol-actions">
          <button class="btn primary" type="submit" disabled={act.pending}>
            {act.pending ? 'Joining…' : 'Join'}
          </button>
        </div>
      </form>
    </>
  );
}

// --- lobby: friends --------------------------------------------------------------------------------

function FriendsTab({ o, closeAll }: { o: OnlineUiCtx; closeAll: () => void }) {
  const [username, setUsername] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const list = o.client.friends.value;
  const session = o.client.session.value;
  const add = useAction(async () => {
    const u = username.trim();
    if (!USERNAME_RE.test(u)) throw new Error('usernames are 3 to 20 letters, digits or underscores');
    const r = await o.client.http.friendRequest(u);
    setSent(r.status === 'accepted' ? `You and ${u} are now friends.` : `Request sent to ${u}.`);
    setUsername('');
    await o.client.refreshFriends();
  });
  const respond = useAction(async (accountId: string, accept: boolean) => {
    await o.client.http.friendRespond(accountId, accept);
    await o.client.refreshFriends();
  });
  const invite = useAction(async (accountId: string, name: string) => {
    await o.client.invite(accountId);
    o.hud?.notify(`Invite sent to *${name}*`, { kind: 'success' });
  });
  const joinFriend = useAction(async (accountId: string) => {
    await o.client.joinFriend(accountId);
    closeAll();
  });
  const error = add.error ?? respond.error ?? invite.error ?? joinFriend.error;
  return (
    <div class="ol-body">
      <section class="panel ol-panel">
        <h3>Add a friend</h3>
        <form
          class="ol-form"
          onSubmit={(e) => {
            e.preventDefault();
            setSent(null);
            void add.run();
          }}
        >
          <label class="ol-field">
            <span>Username</span>
            <input class="ol-input" name="friend" data-autofocus value={username} maxLength={20} onInput={(e) => setUsername(e.currentTarget.value)} spellcheck={false} autocomplete="off" />
          </label>
          <div class="ol-actions">
            <button class="btn primary" type="submit" disabled={add.pending}>
              Send Request
            </button>
          </div>
        </form>
        {sent && <p class="ol-ok">{sent}</p>}
        {error && (
          <p class="ol-error" role="alert">
            {error}
          </p>
        )}
        <h3>Requests</h3>
        {list.incoming.length === 0 ? (
          <div class="ol-note">No requests waiting.</div>
        ) : (
          <div class="ol-list">
            {list.incoming.map((f) => (
              <div class="ol-row" key={f.accountId}>
                <i class="ol-dot" />
                <div class="title">{f.username}</div>
                <div class="end">
                  <button class="btn small primary" onClick={() => void respond.run(f.accountId, true)}>
                    Accept
                  </button>
                  <button class="btn small ghost" onClick={() => void respond.run(f.accountId, false)}>
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {list.outgoing.length > 0 && (
          <>
            <h3>Waiting for them</h3>
            <div class="ol-note">{list.outgoing.map((f) => f.username).join(', ')}</div>
          </>
        )}
      </section>
      <section class="panel ol-panel">
        <h3>Friends</h3>
        {list.friends.length === 0 ? (
          <div class="ol-empty">Add friends by username. Friends see each other on the map and can join friends-only sessions.</div>
        ) : (
          <div class="ol-list">
            {list.friends.map((f) => (
              <div class="ol-row" key={f.accountId}>
                <i class={`ol-dot${f.online ? ' on' : ''}`} />
                <div>
                  <div class="title">{f.username}</div>
                  <div class="sub">{f.inSession ? 'Playing in a session' : f.online ? 'Online, in the menus' : 'Offline'}</div>
                </div>
                <div class="end">
                  {session && (session.type !== 'solo') && (
                    <button class="btn small" disabled={invite.pending} onClick={() => void invite.run(f.accountId, f.username)}>
                      Invite
                    </button>
                  )}
                  {f.inSession && (
                    <button class="btn small primary" disabled={joinFriend.pending} onClick={() => void joinFriend.run(f.accountId)}>
                      Join
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// --- lobby: invites -----------------------------------------------------------------------------

function InvitesTab({ o, closeAll }: { o: OnlineUiCtx; closeAll: () => void }) {
  useTicker(1000);
  const invites = o.client.invites.value;
  const accept = useAction(async (inviteId: string) => {
    await o.client.acceptInvite(inviteId);
    closeAll();
  });
  const now = Date.now();
  return (
    <div class="ol-body single">
      <section class="panel ol-panel">
        <h3>Invites</h3>
        {accept.error && (
          <p class="ol-error" role="alert">
            {accept.error}
          </p>
        )}
        {invites.length === 0 ? (
          <div class="ol-empty">No invites. When a friend invites you to their session it shows up here and on screen.</div>
        ) : (
          <div class="ol-list">
            {invites.map((i) => {
              const left = Math.max(0, Math.round((i.expiresAt - now) / 1000));
              return (
                <div class="ol-row" key={i.inviteId}>
                  <span class="ol-chip invite">Invite</span>
                  <div>
                    <div class="title">From {i.fromName}</div>
                    <div class="sub">{left > 0 ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Expired'}</div>
                  </div>
                  <div class="end">
                    <button class="btn small primary" disabled={left === 0 || accept.pending} onClick={() => void accept.run(i.inviteId)}>
                      Join
                    </button>
                    <button
                      class="btn small ghost"
                      onClick={() => {
                        uiSound('ui_back');
                        o.client.invites.value = o.client.invites.value.filter((x) => x.inviteId !== i.inviteId);
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
