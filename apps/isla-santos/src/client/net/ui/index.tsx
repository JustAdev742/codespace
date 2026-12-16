import { signal } from '@preact/signals';
import type { BootOptions } from '../../boot';
import { HudToken, UiToken, type UiApi, type UiScreenProps } from '../../core/contracts';
import type { Context } from '../../core/context';
import { EventsToken, Phase, type System } from '../../core/engine';
import { uiSound } from '../../ui/sound';
import type { OnlineClient } from '../client';
import type { NetReplication } from '../replication';
import type { GameServices } from '../services/tokens';
import { ChatFeed, ChatScreen } from './Chat';
import { heldKeys, type OnlineUiCtx } from './context';
import { OnlineHub } from './Hub';
import { RealEstate, type EstateCtx } from './RealEstate';
import { SavesScreen, type SavesCtx } from './Saves';
import { ConnectionQuality, PlayerList, ReconnectOverlay } from './Widgets';
import './online.css';

/**
 * Registers the online team's UI through UiToken (never by editing src/client/ui):
 *
 * - every mode: the Real Estate screen ('properties', pause-menu entry), the property purchase
 *   dialog over whichever PropertyService is installed;
 * - story / free roam: Save & Load ('saves', pause-menu entry): autosave and manual slots;
 * - online mode: the hub ('online', pause-menu entry, opened at boot), chat ('chat', T), and
 *   the HUD widgets: connection quality, reconnecting overlay, player list (hold Tab), chat
 *   feed. Session changes and invites are announced through HudToken.
 */

export class ServicesUiSystem implements System {
  readonly name = 'services-ui';
  readonly phase = Phase.UI + 5;

  constructor(
    readonly services: GameServices,
    readonly online: boolean,
  ) {}

  init(ctx: Context): void {
    const ui = ctx.tryGet(UiToken);
    if (!ui) return;
    const e: EstateCtx = { services: this.services, ui, hud: ctx.tryGet(HudToken) ?? null, online: this.online };
    ui.registerScreen('properties', (p: UiScreenProps) => <RealEstate {...p} e={e} />, {
      menuEntry: { label: 'Real Estate', detail: 'Apartments, garages and businesses' },
    });
    if (!this.online) {
      const sv: SavesCtx = { services: this.services, hud: e.hud };
      ui.registerScreen('saves', (p: UiScreenProps) => <SavesScreen {...p} s={sv} />, {
        menuEntry: { label: 'Save & Load', detail: 'Save slots and autosave', modes: ['story', 'freeroam'] },
      });
    }
  }
}

export class OnlineUiSystem implements System {
  readonly name = 'online-ui';
  readonly phase = Phase.UI + 6;
  readonly #screen = signal<string | null>(null);
  #ui: UiApi | null = null;
  readonly #listeners: Array<() => void> = [];

  constructor(
    readonly client: OnlineClient,
    readonly rep: NetReplication,
    readonly services: GameServices,
    readonly boot: BootOptions,
  ) {}

  init(ctx: Context): void {
    const ui = ctx.tryGet(UiToken);
    if (!ui) return;
    this.#ui = ui;
    const hud = ctx.tryGet(HudToken) ?? null;
    const o: OnlineUiCtx = { client: this.client, rep: this.rep, services: this.services, ui, hud };
    const screen = () => this.#screen.value;

    ui.registerScreen('online', (p: UiScreenProps) => <OnlineHub {...p} o={o} />, {
      menuEntry: { label: 'Online', detail: 'Sessions, friends, invites', modes: ['online'] },
    });
    ui.registerScreen('chat', (p: UiScreenProps) => <ChatScreen {...p} o={o} />, { showHud: true, pauses: false, releasePointer: false });
    ui.registerHudWidget('online-connection', () => <ConnectionQuality o={o} />);
    ui.registerHudWidget('online-reconnect', () => <ReconnectOverlay o={o} />);
    ui.registerHudWidget('online-players', () => <PlayerList o={o} />);
    ui.registerHudWidget('online-chat', () => <ChatFeed o={o} screen={screen} />);

    this.#listeners.push(ui.onChange((s) => (this.#screen.value = s[s.length - 1] ?? null)));
    this.client.notify = (text, kind) => {
      if (kind === 'info') uiSound('notify');
      hud?.notify(text, { kind: kind ?? 'info' });
    };
    this.#listeners.push(
      ctx.get(EventsToken).on('net:session', ({ sessionId, resumed }) => {
        if (!sessionId) return;
        // joined from anywhere (hub, invite, debug command): get the hub out of the way
        if (ui.current() === 'online') ui.closeAll();
        const s = this.client.session.value;
        if (s && !resumed) hud?.notify(`Joined a *${s.type === 'friends' ? 'friends-only' : s.type === 'invite' ? 'invite-only' : s.type}* session · ${s.players.length}/${s.capacity} players`, { kind: 'success' });
        if (resumed) hud?.notify('Reconnected: you are back in your session', { kind: 'success' });
      }),
    );

    const isText = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    const onKeyDown = (e: KeyboardEvent) => {
      if (isText(e.target)) return;
      if (e.code === 'KeyT' && !e.repeat && ui.current() === null && this.client.session.value) {
        e.preventDefault();
        ui.open('chat');
      } else if (e.code === 'Tab') heldKeys.tab.value = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Tab') heldKeys.tab.value = false;
    };
    const onBlur = () => (heldKeys.tab.value = false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    this.#listeners.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    });

    // online starts at the hub: sign in, or pick a session with a stored sign-in
    if (!this.boot.params.has('nohub')) ui.open('online');
  }

  dispose(): void {
    for (const off of this.#listeners) off();
    this.#listeners.length = 0;
    this.#ui = null;
  }
}
