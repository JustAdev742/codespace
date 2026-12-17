import { signal } from '@preact/signals';
import type { ComponentType } from 'preact';
import type { Blip, HudApi, HudTimer, RouteLine, UiScreenOptions, UiScreenProps, WaypointKind } from '../core/contracts';
import type { InputDevice } from '../core/input';
import { uiSound } from './sound';

/**
 * UI state. Plain signals, owned by one UiState instance; the HUD system writes them at a
 * throttled rate and Preact components read them. Nothing here touches the engine directly,
 * so the HUD logic is testable without a DOM.
 */

/** Built-in screens; other teams add more through UiApi.registerScreen. */
export type BuiltinScreen = 'title' | 'pause' | 'map' | 'settings' | 'controls' | 'turn';
export type ScreenId = BuiltinScreen | (string & {});

export interface RegisteredScreen {
  id: string;
  component: ComponentType<UiScreenProps>;
  opts: UiScreenOptions;
}

export interface HudWidget {
  id: string;
  component: ComponentType;
}
export type ToastKind = 'info' | 'success' | 'warning' | 'money';

export interface Toast {
  id: number;
  text: string;
  kind: ToastKind;
  /** Real-time seconds (performance.now()/1000) when it starts leaving. */
  until: number;
  leaving: boolean;
}

export interface TimedText {
  title: string;
  text: string;
  until: number;
}

export interface LocationView {
  district: string;
  street: string;
}

export interface VehicleView {
  /** Speed in m/s (the HUD converts to the user's units). */
  speed: number;
  /** 0..1 of the redline, when known. */
  rpm: number;
  gear: string;
  name: string;
}

export const MAX_TOASTS = 4;
const LEAVE_S = 0.3;

export class UiState {
  /** Screen stack; the last entry is visible. Empty = gameplay. */
  readonly screens = signal<ScreenId[]>([]);
  readonly hudVisible = signal(true);
  readonly location = signal<LocationView>({ district: '', street: '' });
  readonly clock = signal<{ time: string; weather: string } | null>(null);
  readonly wallet = signal<{ cash: number; bank: number } | null>(null);
  readonly wanted = signal<{ level: number; searching: boolean }>({ level: 0, searching: false });
  readonly vitals = signal<{ health: number; armor: number }>({ health: 1, armor: 0 });
  readonly vehicle = signal<VehicleView | null>(null);
  readonly toasts = signal<Toast[]>([]);
  readonly objective = signal<string | null>(null);
  readonly subtitle = signal<TimedText | null>(null);
  readonly banner = signal<TimedText | null>(null);
  readonly reticle = signal(false);
  readonly debugOverlay = signal(false);
  readonly showFps = signal(false);
  readonly fps = signal(0);
  /** Desktop hint shown while the pointer is not captured during gameplay. */
  readonly lockHint = signal(false);
  /** The device in use: prompts name its buttons. */
  readonly device = signal<InputDevice>('keyboard');
  /** The game is being played with the on-screen touch controls: the HUD makes room for them. */
  readonly touch = signal(false);
  /** Whether the player drives or walks: the on-screen controls differ. */
  readonly playerMode = signal<'onfoot' | 'vehicle'>('onfoot');
  /**
   * A touch screen held upright can show the game turned a quarter turn (core/device): 'sideways'
   * while it is turned, 'upright' while it could be, 'none' where there is nothing to turn.
   */
  readonly turn = signal<'none' | 'upright' | 'sideways'>('none');
  /** Bumped whenever blips or the waypoint change, so canvases know to redraw. */
  readonly markersVersion = signal(0);

  /** Screens and HUD widgets registered by other teams (UiApi). */
  readonly registered = signal<ReadonlyMap<string, RegisteredScreen>>(new Map());
  readonly widgets = signal<readonly HudWidget[]>([]);

  readonly blips = new Map<string, Blip>();
  waypoint: { x: number; z: number; kind: WaypointKind } | null = null;
  /** The GPS line to the waypoint, drawn by the minimap and the map (not a signal: canvases poll it). */
  route: RouteLine | null = null;
  /** The countdown in the top-right column. */
  readonly timer = signal<HudTimer | null>(null);
  subtitlesEnabled = true;
  /** True while the controls screen waits for a key, so Esc does not also close the screen. */
  capturingKey = false;
  #nextToastId = 1;

  get screen(): ScreenId | null {
    const s = this.screens.value;
    return s.length ? s[s.length - 1]! : null;
  }

  open(id: ScreenId): void {
    const s = this.screens.value;
    if (s[s.length - 1] === id) return;
    this.screens.value = [...s.filter((x) => x !== id), id];
  }

  registerScreen(screen: RegisteredScreen): void {
    const next = new Map(this.registered.value);
    next.set(screen.id, screen);
    this.registered.value = next;
  }

  registerWidget(widget: HudWidget): void {
    this.widgets.value = [...this.widgets.value.filter((w) => w.id !== widget.id), widget];
  }

  /** Options of a registered screen; built-in screens use the defaults. */
  options(id: string): UiScreenOptions {
    return this.registered.value.get(id)?.opts ?? {};
  }

  /** True when the HUD should be drawn: no screen open, or the top one asks to keep it. */
  get hudShown(): boolean {
    const top = this.screen;
    return this.hudVisible.value && (top === null || this.options(top).showHud === true);
  }

  /** Close one screen wherever it is in the stack (the turn screen comes and goes with the phone). */
  close(id: ScreenId): void {
    const s = this.screens.value;
    if (s.includes(id)) this.screens.value = s.filter((x) => x !== id);
  }

  /** Close the top screen (Back). */
  back(): void {
    this.screens.value = this.screens.value.slice(0, -1);
  }

  closeAll(): void {
    if (this.screens.value.length) this.screens.value = [];
  }

  /** The HudApi other teams use. `now` is injectable for tests. */
  createHudApi(now: () => number = () => performance.now() / 1000): HudApi {
    return {
      notify: (text, opts) => {
        const toast: Toast = { id: this.#nextToastId++, text, kind: opts?.kind ?? 'info', until: now() + (opts?.durationS ?? 5), leaving: false };
        uiSound(toast.kind === 'money' ? 'money' : 'notify');
        const list = [...this.toasts.value, toast];
        this.toasts.value = list.length > MAX_TOASTS ? list.slice(list.length - MAX_TOASTS) : list;
      },
      setObjective: (text) => {
        this.objective.value = text;
      },
      subtitle: (speaker, text, durationS = 4) => {
        if (!this.subtitlesEnabled) return;
        this.subtitle.value = { title: speaker, text, until: now() + durationS };
      },
      banner: (title, subtitle = '', durationS = 4) => {
        this.banner.value = { title, text: subtitle, until: now() + durationS };
      },
      setBlip: (blip) => {
        this.blips.set(blip.id, { ...blip });
        this.markersVersion.value++;
      },
      removeBlip: (id) => {
        if (this.blips.delete(id)) this.markersVersion.value++;
      },
      setWaypoint: (x, z, kind = 'player') => {
        const w = this.waypoint;
        if (w && w.x === x && w.z === z && w.kind === kind) return;
        this.waypoint = { x, z, kind };
        this.markersVersion.value++;
      },
      clearWaypoint: () => {
        if (!this.waypoint) return;
        this.waypoint = null;
        this.route = null;
        this.markersVersion.value++;
      },
      waypoint: () => (this.waypoint ? { ...this.waypoint } : null),
      setRoute: (route) => {
        const before = this.route;
        const next = route && route.x.length > 1 ? route : null;
        if (!next && !before) return;
        this.route = next;
        // The map redraws on markersVersion: a new line, not the minimap's trimming as the player moves along it.
        const end = (r: RouteLine | null) => (r ? `${r.x[r.x.length - 1]},${r.z[r.z.length - 1]}` : '');
        if (!before || !next || end(before) !== end(next)) this.markersVersion.value++;
      },
      setTimer: (timer) => {
        const t = this.timer.value;
        const shown = timer ? { label: timer.label, seconds: Math.max(0, Math.ceil(timer.seconds)), warnBelowS: timer.warnBelowS ?? 30 } : null;
        if (t === shown || (t && shown && t.label === shown.label && t.seconds === shown.seconds && t.warnBelowS === shown.warnBelowS)) return;
        this.timer.value = shown;
      },
    };
  }

  /** Expire timed messages. Called every frame with real time (menus still animate while paused). */
  expire(t: number): void {
    const toasts = this.toasts.value;
    if (toasts.length) {
      let changed = false;
      const next: Toast[] = [];
      for (const toast of toasts) {
        if (t >= toast.until + LEAVE_S) {
          changed = true;
          continue;
        }
        if (t >= toast.until && !toast.leaving) {
          next.push({ ...toast, leaving: true });
          changed = true;
        } else next.push(toast);
      }
      if (changed) this.toasts.value = next;
    }
    if (this.subtitle.value && t >= this.subtitle.value.until) this.subtitle.value = null;
    if (this.banner.value && t >= this.banner.value.until) this.banner.value = null;
  }
}

/** Format money as the HUD shows it: $1,234,567. Negative values keep their sign. */
export function formatMoney(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.floor(Math.abs(v)).toLocaleString('en-US')}`;
}

/** 0..24 hours → "07:05". */
export function formatClock(hours: number): string {
  const h = ((hours % 24) + 24) % 24;
  const total = Math.floor(h * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function speedInUnits(ms: number, units: 'metric' | 'imperial'): number {
  return Math.round(Math.abs(ms) * (units === 'metric' ? 3.6 : 2.236936));
}
