import { signal } from '@preact/signals';
import { DEFAULT_APPEARANCE, type CharacterAppearance } from '../core/contracts';
import type { DecodedServer } from '../../shared/net/messages';
import { EventKind, type RpcMethod, type RpcParams } from '../../shared/net/rpc';
import {
  MsgType,
  type CharacterInfo, type Correction, type Joined, type JoinRequest, type PlayerInfo, type ServerPayload, type SessionType, type Welcome,
} from '../../shared/net/protocol';
import { ServiceError } from '../../shared/services/api';
import { Connection, type ConnState } from './connection';
import { HttpApi, TokenStore, type AccountInfo, type FriendsList } from './http';
import type { NetConfig } from './config';

/**
 * The online client's session layer (online team): sign-in, the game socket, and the session
 * flow on top of it — quick-join a public session (matchmaking), create a public / private /
 * friends-only / invite-only session, join by code, accept an invite, join a friend, join a
 * session from the browser, leave. It follows the server's Redirect to another server
 * process, resumes after a reconnect (or re-joins when the server no longer holds the
 * player), and keeps the roster, chat and invites.
 *
 * Everything the UI shows is a Preact signal. Real-time data (snapshots, corrections, map
 * blips, combat events) is handed to the replication system through `handlers`.
 */

export interface ChatLine {
  id: number;
  /** Entity id of the sender, or -1 for system lines. */
  from: number;
  name: string;
  text: string;
  /** Local ms when received. */
  at: number;
  system: boolean;
}

export interface InviteView {
  inviteId: string;
  fromAccountId: string;
  fromName: string;
  sessionId: string;
  expiresAt: number;
}

export interface NetHandlers {
  joined(j: Joined): void;
  left(reason: string): void;
  correction(c: Correction): void;
  snapshot(bytes: Uint8Array, nowMs: number): void;
  blips(b: Array<[number, number, number]>): void;
  event(kind: string, data: unknown): void;
}

export type Notify = (text: string, kind?: 'info' | 'success' | 'warning' | 'money') => void;

const CHAT_KEEP = 100;

export class OnlineClient {
  readonly http: HttpApi;
  readonly conn: Connection;

  readonly status = signal<ConnState>('offline');
  readonly statusReason = signal('');
  readonly account = signal<AccountInfo | null>(null);
  readonly character = signal<CharacterInfo | null>(null);
  /** Signed in and connected, but the account has no character yet. */
  readonly needsCharacter = signal(false);
  readonly session = signal<Joined | null>(null);
  readonly players = signal<ReadonlyMap<number, PlayerInfo>>(new Map());
  readonly chat = signal<ChatLine[]>([]);
  readonly invites = signal<InviteView[]>([]);
  readonly joining = signal(false);
  /** Bumped on every chat line (HUD feed animation). */
  readonly chatVersion = signal(0);
  readonly friends = signal<FriendsList>({ friends: [], incoming: [], outgoing: [] });

  handlers: NetHandlers | null = null;
  notify: Notify = () => undefined;

  #pendingJoin: { resolve(j: Joined): void; reject(e: Error): void; req: JoinRequest } | null = null;
  #redirectJoin: JoinRequest | null = null;
  /** Session to re-join if a reconnect finds the player no longer held. */
  #lastSessionId: string | null = null;
  #chatId = 0;

  constructor(readonly cfg: NetConfig, tokens = new TokenStore()) {
    this.http = new HttpApi(cfg.http, tokens);
    this.account.value = this.http.account;
    this.conn = new Connection(this.http, cfg.ws, {
      state: (s, why) => {
        this.status.value = s;
        this.statusReason.value = why || this.conn.lastReason;
        if (s === 'failed' && this.#pendingJoin) this.#rejectJoin(new ServiceError('unavailable', why));
      },
      welcome: (w) => this.#onWelcome(w),
      message: (m) => this.#onMessage(m),
      snapshot: (bytes, now) => this.handlers?.snapshot(bytes, now),
    });
  }

  get you(): number {
    return this.session.value?.you ?? -1;
  }

  get signedIn(): boolean {
    return this.account.value !== null;
  }

  // --- sign-in ---------------------------------------------------------------------------------

  async login(username: string, password: string): Promise<Welcome> {
    const t = await this.http.login(username, password);
    this.account.value = t.account;
    return this.connect();
  }

  async register(username: string, password: string): Promise<Welcome> {
    const t = await this.http.register(username, password);
    this.account.value = t.account;
    return this.connect();
  }

  async guest(): Promise<Welcome> {
    const t = await this.http.guest();
    this.account.value = t.account;
    return this.connect();
  }

  /** Connect with the stored tokens (a previous sign-in). */
  connect(): Promise<Welcome> {
    return this.conn.connect();
  }

  async signOut(): Promise<void> {
    this.leaveSilently();
    this.conn.disconnect('signed out');
    await this.http.logout();
    this.account.value = null;
    this.character.value = null;
    this.needsCharacter.value = false;
    this.invites.value = [];
    this.chat.value = [];
  }

  /** Create the account's character and reconnect playing it. */
  async createCharacter(name: string, appearance: CharacterAppearance = DEFAULT_APPEARANCE): Promise<CharacterInfo> {
    const c = await this.http.createCharacter(name, appearance);
    await this.playCharacter(c.id);
    return c;
  }

  /** Reconnect playing another character of this account (leaves the current session). */
  async playCharacter(characterId: string): Promise<void> {
    this.leaveSilently();
    this.conn.character = characterId;
    await this.conn.switchServer(this.conn.url);
  }

  async refreshFriends(): Promise<FriendsList> {
    this.friends.value = await this.http.friends();
    return this.friends.value;
  }

  isFriend(accountId: string): boolean {
    return this.friends.value.friends.some((f) => f.accountId === accountId);
  }

  // --- sessions --------------------------------------------------------------------------------

  quickJoin(): Promise<Joined> {
    return this.join({ mode: 'matchmake' });
  }

  create(type: Exclude<SessionType, 'solo'> | 'solo', capacity?: number): Promise<Joined> {
    return this.join({ mode: 'create', type, capacity });
  }

  joinCode(code: string): Promise<Joined> {
    return this.join({ mode: 'code', code: code.trim().toUpperCase() });
  }

  acceptInvite(inviteId: string): Promise<Joined> {
    this.invites.value = this.invites.value.filter((i) => i.inviteId !== inviteId);
    return this.join({ mode: 'invite', inviteId });
  }

  joinFriend(accountId: string): Promise<Joined> {
    return this.join({ mode: 'friend', accountId });
  }

  joinSession(sessionId: string): Promise<Joined> {
    return this.join({ mode: 'session', sessionId });
  }

  join(req: JoinRequest): Promise<Joined> {
    if (this.status.value !== 'online') return Promise.reject(new ServiceError('unavailable', 'not connected'));
    if (this.needsCharacter.value) return Promise.reject(new ServiceError('no_character', 'create a character first'));
    if (this.#pendingJoin) return Promise.reject(new ServiceError('invalid_state', 'already joining'));
    this.joining.value = true;
    return new Promise<Joined>((resolve, reject) => {
      this.#pendingJoin = { resolve, reject, req };
      this.conn.send(MsgType.Join, req);
    });
  }

  /** Leave the session for the lobby (the server saves the character). */
  async leave(): Promise<void> {
    if (!this.session.value) return;
    this.#lastSessionId = null;
    this.conn.send(MsgType.Leave, {});
    const deadline = performance.now() + 5_000;
    while (this.session.value && performance.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  }

  /** Leave without waiting (page unload, sign out). */
  leaveSilently(): void {
    this.#lastSessionId = null;
    if (this.session.value) this.conn.send(MsgType.Leave, {});
  }

  sendChat(text: string): boolean {
    const t = text.trim();
    if (!t || !this.session.value) return false;
    return this.conn.send(MsgType.Chat, { text: t.slice(0, 200) });
  }

  rpc<M extends RpcMethod>(m: M, p?: RpcParams<M>, idem?: string): Promise<unknown> {
    return this.conn.rpc(m, p, idem);
  }

  async invite(accountId: string): Promise<void> {
    await this.rpc('session.invite', { accountId });
  }

  async refreshInvites(): Promise<InviteView[]> {
    if (this.status.value !== 'online') return this.invites.value;
    const r = (await this.rpc('session.invites')) as { invites: Array<{ inviteId: string; fromAccountId: string; fromName: string; sessionId: string; expiresAtMs: number }> };
    this.invites.value = r.invites.map((i) => ({ inviteId: i.inviteId, fromAccountId: i.fromAccountId, fromName: i.fromName, sessionId: i.sessionId, expiresAt: i.expiresAtMs }));
    return this.invites.value;
  }

  playerName(id: number): string {
    return this.players.value.get(id)?.name ?? `Player ${id}`;
  }

  // --- inbound ---------------------------------------------------------------------------------

  #onWelcome(w: Welcome): void {
    this.character.value = w.character;
    this.needsCharacter.value = w.character === null;
    if (this.account.value?.id !== w.accountId) this.account.value = { id: w.accountId, username: w.username, guest: this.account.value?.guest ?? false };
    const redirected = this.#redirectJoin;
    this.#redirectJoin = null;
    if (w.resuming) return; // Joined { resumed: true } follows
    if (redirected) {
      this.conn.send(MsgType.Join, redirected);
      return;
    }
    if (this.session.value || this.#lastSessionId) {
      // the server no longer holds us (grace expired, server restarted): try to get back in
      const sessionId = this.session.value?.sessionId ?? this.#lastSessionId!;
      this.#clearSession('reconnected');
      this.handlers?.left('reconnected');
      if (!this.#pendingJoin) {
        this.joining.value = true;
        this.#pendingJoin = {
          resolve: () => this.notify('Reconnected: back in the session', 'success'),
          reject: () => this.notify('Reconnected, but that session has ended', 'warning'),
          req: { mode: 'session', sessionId },
        };
      }
      this.conn.send(MsgType.Join, this.#pendingJoin.req);
    } else if (this.#pendingJoin) {
      this.conn.send(MsgType.Join, this.#pendingJoin.req);
    }
  }

  #onMessage(m: DecodedServer): void {
    switch (m.type) {
      case MsgType.Joined: {
        const j = m.data;
        this.session.value = j;
        this.#lastSessionId = j.sessionId;
        const map = new Map<number, PlayerInfo>();
        for (const p of j.players) map.set(p.id, p);
        this.players.value = map;
        this.joining.value = false;
        this.handlers?.joined(j);
        if (j.resumed) this.#system('Reconnected');
        else this.#system(`Joined a ${sessionLabel(j.type)} session (${j.players.length}/${j.capacity})`);
        const pj = this.#pendingJoin;
        this.#pendingJoin = null;
        pj?.resolve(j);
        break;
      }
      case MsgType.Left:
        this.#clearSession(m.data.reason);
        this.handlers?.left(m.data.reason);
        break;
      case MsgType.PlayerJoined: {
        const map = new Map(this.players.value);
        map.set(m.data.id, m.data);
        this.players.value = map;
        this.#system(`${m.data.name} joined`);
        break;
      }
      case MsgType.PlayerLeft: {
        const name = this.playerName(m.data.id);
        const map = new Map(this.players.value);
        map.delete(m.data.id);
        this.players.value = map;
        this.#system(`${name} left`);
        break;
      }
      case MsgType.ChatMsg:
        this.#pushChat({ id: ++this.#chatId, from: m.data.from, name: m.data.name, text: m.data.text, at: performance.now(), system: false });
        break;
      case MsgType.Correction:
        this.handlers?.correction(m.data);
        break;
      case MsgType.Blips:
        this.handlers?.blips(m.data.b);
        break;
      case MsgType.Event:
        this.#onEvent(m.data.k, m.data.d);
        break;
      case MsgType.Redirect:
        this.#onRedirect(m.data);
        break;
      case MsgType.Error:
        if (this.#pendingJoin) this.#rejectJoin(new ServiceError(m.data.code, m.data.msg));
        else if (!m.data.fatal) this.notify(m.data.msg, 'warning');
        break;
      default:
        break;
    }
  }

  #onEvent(kind: string, data: unknown): void {
    if (kind === EventKind.Invite) {
      const d = data as { inviteId: string; fromAccountId: string; fromName: string; sessionId: string; expiresAt: number };
      if (d && typeof d.inviteId === 'string') {
        this.invites.value = [...this.invites.value.filter((i) => i.inviteId !== d.inviteId), d];
        this.notify(`${d.fromName} invited you to their session. Open Online to accept.`, 'info');
      }
    } else if (kind === EventKind.Shutdown) {
      this.notify('The server is restarting: you will be reconnected.', 'warning');
    }
    this.handlers?.event(kind, data);
  }

  #onRedirect(r: ServerPayload<typeof MsgType.Redirect>): void {
    // the session lives on another server process: connect there and join it with the ticket
    this.#redirectJoin = { mode: 'session', sessionId: r.sessionId, ticket: r.ticket ?? undefined };
    void this.conn.switchServer(r.url).catch((e: unknown) => this.#rejectJoin(e instanceof Error ? e : new Error(String(e))));
  }

  #rejectJoin(e: Error): void {
    const pj = this.#pendingJoin;
    this.#pendingJoin = null;
    this.joining.value = false;
    pj?.reject(e);
  }

  #clearSession(reason: string): void {
    if (this.session.value) this.#system(reason === 'left' ? 'Left the session' : `Left the session (${reason})`);
    this.session.value = null;
    this.players.value = new Map();
  }

  #system(text: string): void {
    this.#pushChat({ id: ++this.#chatId, from: -1, name: '', text, at: performance.now(), system: true });
  }

  #pushChat(line: ChatLine): void {
    const list = this.chat.value.length >= CHAT_KEEP ? this.chat.value.slice(-CHAT_KEEP + 1) : this.chat.value.slice();
    list.push(line);
    this.chat.value = list;
    this.chatVersion.value++;
  }
}

export function sessionLabel(type: SessionType): string {
  switch (type) {
    case 'public':
      return 'public';
    case 'private':
      return 'private';
    case 'friends':
      return 'friends-only';
    case 'invite':
      return 'invite-only';
    default:
      return 'solo';
  }
}
