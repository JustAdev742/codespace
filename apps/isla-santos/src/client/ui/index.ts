import { h, render } from 'preact';
import * as THREE from 'three';
import type { BootOptions } from '../boot';
import { BUILD_LABEL } from '../core/build';
import type { Context } from '../core/context';
import { AudioToken, GameClockToken, HudToken, LocalPlayerToken, UiToken, WalletToken, WantedToken, WorldDataToken, WorldQueryToken, type HudApi, type UiApi } from '../core/contracts';
import { registerDebug } from '../core/debug';
import { canTurnStage, phoneDevice, planStage, setStageTurn } from '../core/device';
import { Phase, type Engine, type System } from '../core/engine';
import { BASE_MOUSE_SENSITIVITY, BASE_TOUCH_SENSITIVITY, InputToken, type Input } from '../core/input';
import { SettingsToken, type Settings } from '../core/settings';
import { CameraToken, RenderSystemToken } from '../render/renderer';
import { islaSantosGeo, islaSantosSpec } from '../../shared/world/mapData';
import { App } from './App';
import type { UiEnv } from './env';
import { MinimapRenderer } from './hud/minimap';
import { StreetLocator } from './hud/streets';
import { MapModel } from './map/mapModel';
import { loadBindings } from './menus/ControlsScreen';
import { setUiSoundPlayer, uiSound } from './sound';
import { formatClock, UiState, type ScreenId } from './store';
import './styles.css';

/**
 * UI entry point (owner: principal): HUD, minimap, map, pause/settings/controls/title
 * screens and the F3 performance overlay. Provides HudToken so gameplay and online code can
 * post notifications, objectives, subtitles, banners, blips and waypoints.
 */
export async function registerUi(boot: BootOptions): Promise<void> {
  const { engine } = boot;
  const ctx = engine.ctx;
  const settings = ctx.get(SettingsToken);
  const input = ctx.get(InputToken);
  const spec = islaSantosSpec();
  const geo = islaSantosGeo();
  setUiSoundPlayer((id) => ctx.tryGet(AudioToken)?.play(id));
  const ui = new UiState();
  const hud = ui.createHudApi();
  ctx.provide(HudToken, hud);
  const uiApi: UiApi = {
    registerScreen: (id, component, opts = {}) => ui.registerScreen({ id, component, opts }),
    registerHudWidget: (id, component) => ui.registerWidget({ id, component }),
    open: (id) => {
      uiSound('ui_select');
      ui.open(id);
    },
    back: () => {
      uiSound('ui_back');
      ui.back();
    },
    closeAll: () => ui.closeAll(),
    current: () => ui.screen,
    onChange: (fn) => ui.screens.subscribe((s) => fn(s)),
  };
  ctx.provide(UiToken, uiApi);
  loadBindings(input);

  const automation = typeof navigator !== 'undefined' && navigator.webdriver === true;
  const model = new MapModel(spec, geo);
  const minimap = new MinimapRenderer(model);
  const env: UiEnv = {
    engine,
    ctx,
    mode: boot.mode,
    ui,
    hud,
    settings,
    input,
    spec,
    geo,
    model,
    focus: { x: 0, z: 0, heading: 0 },
    automation,
    canSwitchMode: !boot.params.has('demo'),
    switchMode: (mode) => {
      const params = new URLSearchParams(location.search);
      if (mode) params.set('mode', mode);
      else params.delete('mode');
      location.search = params.toString();
    },
    applyQuality: () => ctx.tryGet(RenderSystemToken)?.resize(),
    start: boot.start,
    build: BUILD_LABEL,
  };

  const host = document.createElement('div');
  host.className = 'ui-layer';
  boot.uiElement.appendChild(host);
  // `?touch=1` shows the on-screen controls whatever the device (tests, trying them with a mouse).
  const system = new UiSystem(env, minimap, new StreetLocator(spec), boot.gameElement, host, boot.params.get('touch') === '1');
  engine.add(system);
  render(h(App, { env, minimap, resume: () => system.resume() }), host);

  // Title screen on a normal launch; skipped when a mode is chosen in the URL or under automation.
  if (!boot.params.has('mode') && !automation && !boot.params.has('notitle')) ui.open('title');

  registerDebug('ui', () => ({
    device: ui.device.value,
    touch: ui.touch.value,
    turn: ui.turn.value,
    playerMode: ui.playerMode.value,
    screens: ui.screens.value,
    location: ui.location.value,
    toasts: ui.toasts.value.map((t) => t.text),
    objective: ui.objective.value,
    wallet: ui.wallet.value,
    wanted: ui.wanted.value,
    vehicle: ui.vehicle.value,
    waypoint: ui.waypoint,
    blips: [...ui.blips.values()],
  }));
  registerDebug('uiOpen', (screen: ScreenId | null) => {
    if (screen) ui.open(screen);
    else ui.closeAll();
  });
  registerDebug('hud', (method: keyof HudApi, ...args: unknown[]) => (hud[method] as (...a: unknown[]) => unknown)(...args));
}

const tmpDir = new THREE.Vector3();
/** How long the window must keep one shape before the stage follows it (ms). */
const STAGE_SETTLE_MS = 250;

class UiSystem implements System {
  readonly name = 'ui';
  readonly phase = Phase.UI;

  readonly #engine: Engine;
  readonly #ctx: Context;
  readonly #input: Input;
  readonly #settings: Settings;
  #camera: THREE.PerspectiveCamera | null = null;
  #lastReal = -1;
  #hudAcc = 1;
  #mapAcc = 1;
  #fpsFrames = 0;
  #fpsAcc = 0;
  #camHeading = 0;
  #ignorePauseUntil = 0;
  #expectUnlock = false;
  #pausedByUi = false;
  /** Pending stage check after the window changed shape (see #settleStage). */
  #stageTimer: ReturnType<typeof setTimeout> | undefined;
  #offStage: Array<() => void> = [];

  constructor(
    readonly env: UiEnv,
    readonly minimap: MinimapRenderer,
    readonly streets: StreetLocator,
    readonly gameElement: HTMLElement,
    /** The element all UI is drawn in: it carries the `touch` class while fingers play. */
    readonly host: HTMLElement,
    /** Show the on-screen controls whatever the device and the setting. */
    readonly forceTouch = false,
  ) {
    this.#engine = env.engine;
    this.#ctx = env.ctx;
    this.#input = env.input;
    this.#settings = env.settings;
  }

  init(ctx: Context): void {
    this.#camera = ctx.tryGet(CameraToken) ?? null;
    this.#applySettings('*');
    this.#engine.events.on('settings:changed', ({ key }) => this.#applySettings(key));

    const ui = this.env.ui;
    this.#syncDevice();
    this.#syncStage();
    // A turning phone sends several window sizes on the way round, and tilting near the diagonal
    // can send it back and forth: the stage follows once the shape has held still.
    const settle = () => this.#settleStage();
    for (const [target, type] of [[window, 'resize'], [window, 'orientationchange'], [window.visualViewport, 'resize']] as const) {
      if (!target) continue;
      target.addEventListener(type, settle);
      this.#offStage.push(() => target.removeEventListener(type, settle));
    }
    ui.screens.subscribe((screens) => this.#onScreens(screens));
    window.addEventListener('popstate', this.#onBack);
    this.#offStage.push(() => window.removeEventListener('popstate', this.#onBack));
    document.addEventListener('pointerlockchange', this.#onLockChange);
    this.gameElement.addEventListener('mousedown', this.#onGameMouseDown);
    this.#updateLockHint();
  }

  /** Follow the device in use: a finger brings the on-screen controls, a key or a mouse takes them away. */
  #syncDevice(): void {
    const ui = this.env.ui;
    const device = this.#input.lastDevice;
    if (ui.device.value !== device) ui.device.value = device;
    const pref = this.#settings.values.touchControls;
    const touch = this.forceTouch || pref === 'on' || (pref === 'auto' && device === 'touch');
    if (ui.touch.value === touch) return;
    ui.touch.value = touch;
    this.host.classList.toggle('touch', touch);
    if (touch) {
      // No pointer to capture on a touch screen: let go of it without that reading as Esc.
      if (this.#input.pointerLocked) {
        this.#expectUnlock = true;
        this.#input.exitPointerLock();
      }
    }
    this.#updateLockHint();
  }

  /** Check the stage once the window has kept one shape for STAGE_SETTLE_MS. */
  #settleStage(): void {
    clearTimeout(this.#stageTimer);
    this.#stageTimer = setTimeout(() => this.#syncStage(), STAGE_SETTLE_MS);
  }

  /**
   * A touch screen held upright (core/device planStage): a phone that has not chosen otherwise is
   * asked to turn (the turn screen, which pauses play); a phone whose screen will not rotate may
   * have the stage turned for it; a tablet plays upright. Runs at start, when the window has
   * settled into a new shape and when the choice changes; never every frame.
   */
  #syncStage(): void {
    const ui = this.env.ui;
    const upright = canTurnStage();
    const chosen = this.#settings.values.uprightPhone;
    const plan = planStage(chosen, upright, phoneDevice());
    // The page rotated by itself, so the phone's rotation lock is off: ask again next time.
    if (plan.choice !== chosen) this.#settings.set('uprightPhone', plan.choice);
    // Every finger position means something else after the turn: let go of them all.
    if (setStageTurn(plan.turn)) this.#input.releaseVirtual();
    const turn = !upright ? 'none' : plan.turn !== 0 ? 'sideways' : 'upright';
    if (ui.turn.value !== turn) ui.turn.value = turn;
    if (plan.ask) ui.open('turn');
    else ui.close('turn');
  }

  /** Close every screen and hand control back to the player (called from a click, so pointer lock may be re-acquired). */
  resume(): void {
    if (this.env.ui.screen) uiSound('ui_back');
    this.env.ui.closeAll();
  }

  #open(screen: ScreenId): void {
    uiSound('ui_select');
    this.env.ui.open(screen);
  }

  #back(): void {
    uiSound('ui_back');
    this.env.ui.back();
  }

  update(): void {
    const nowMs = performance.now();
    const realDt = this.#lastReal < 0 ? 1 / 60 : Math.min(0.25, (nowMs - this.#lastReal) / 1000);
    this.#lastReal = nowMs;
    const ui = this.env.ui;
    const input = this.#input;
    this.#syncDevice();
    // The map and minimap show the plan's trunk roads until the generated streets exist.
    if (!this.env.model.hasNetwork) {
      const world = this.#ctx.tryGet(WorldDataToken);
      if (world) this.env.model.useNetwork(world.roads.edges);
    }

    // --- global UI actions -----------------------------------------------------------
    if (input.pressed('debugOverlay')) ui.debugOverlay.value = !ui.debugOverlay.value;
    const screen = ui.screen;
    // The turn screen goes away when the phone turns or a choice is made there, not with a key.
    if (!ui.capturingKey && screen !== 'turn') {
      if (input.pressed('pause') && nowMs >= this.#ignorePauseUntil) {
        if (!screen) this.#open('pause');
        else if (screen === 'pause') this.resume();
        else if (screen !== 'title') this.#back();
      } else if (input.pressed('map')) {
        if (!screen) this.#open('map');
        else if (screen === 'map') this.#back();
      } else if (input.pressed('cancel') && screen && screen !== 'title') {
        if (screen === 'pause') this.resume();
        else this.#back();
      }
    }

    ui.expire(nowMs / 1000);
    this.#fpsFrames++;
    this.#fpsAcc += realDt;
    if (this.#fpsAcc >= 0.5) {
      ui.fps.value = Math.round(this.#fpsFrames / this.#fpsAcc);
      this.#fpsFrames = 0;
      this.#fpsAcc = 0;
    }

    // --- focus: the local player, or the camera before gameplay provides one ---------
    const cam = this.#camera;
    if (cam) {
      cam.getWorldDirection(tmpDir);
      if (Math.abs(tmpDir.x) + Math.abs(tmpDir.z) > 1e-3) this.#camHeading = Math.atan2(tmpDir.x, -tmpDir.z);
    }
    const player = this.#ctx.tryGet(LocalPlayerToken);
    const snap = player?.snapshot() ?? null;
    const focus = this.env.focus;
    if (snap) {
      focus.x = snap.position.x;
      focus.z = snap.position.z;
      focus.heading = snap.heading;
    } else if (cam) {
      focus.x = cam.position.x;
      focus.z = cam.position.z;
      focus.heading = this.#camHeading;
    }
    const vel = snap?.mode === 'vehicle' && snap.vehicle ? snap.vehicle.velocity : snap?.velocity;
    const speed = vel ? Math.hypot(vel.x, vel.y, vel.z) : 0;

    // --- minimap at ~30 Hz -------------------------------------------------------------
    this.#mapAcc += realDt;
    if (this.#mapAcc >= 1 / 30 && !screen) {
      this.minimap.draw({ x: focus.x, z: focus.z, heading: focus.heading, cameraHeading: this.#camHeading, speed }, ui.blips.values(), ui.waypoint, ui.route, this.#mapAcc);
      this.#mapAcc = 0;
    }

    // --- HUD text at ~8 Hz -------------------------------------------------------------
    this.#hudAcc += realDt;
    if (this.#hudAcc < 0.125) return;
    this.#hudAcc = 0;
    const world = this.#ctx.tryGet(WorldQueryToken);
    const district = world?.locationName(focus.x, focus.z) ?? this.env.geo.locationName(focus.x, focus.z);
    const street = world?.streetName?.(focus.x, focus.z) ?? this.streets.nearest(focus.x, focus.z);
    const loc = ui.location.value;
    if (loc.district !== district || loc.street !== street) ui.location.value = { district, street };

    const clock = this.#ctx.tryGet(GameClockToken);
    const clockView = clock ? { time: formatClock(clock.timeOfDay()), weather: prettify(clock.weather()) } : null;
    if (JSON.stringify(clockView) !== JSON.stringify(ui.clock.value)) ui.clock.value = clockView;

    const wallet = this.#ctx.tryGet(WalletToken);
    const w = wallet ? { cash: wallet.cash(), bank: wallet.bank() } : null;
    if (w?.cash !== ui.wallet.value?.cash || w?.bank !== ui.wallet.value?.bank) ui.wallet.value = w;

    const wanted = this.#ctx.tryGet(WantedToken);
    const wv = { level: wanted?.level() ?? 0, searching: wanted?.searching() ?? false };
    if (wv.level !== ui.wanted.value.level || wv.searching !== ui.wanted.value.searching) ui.wanted.value = wv;

    const playerMode = snap?.mode === 'vehicle' ? 'vehicle' : 'onfoot';
    if (ui.playerMode.value !== playerMode) {
      ui.playerMode.value = playerMode;
      this.host.classList.toggle('driving', playerMode === 'vehicle');
    }
    if (snap) {
      const vit = { health: snap.health / 100, armor: snap.armor / 100 };
      if (vit.health !== ui.vitals.value.health || vit.armor !== ui.vitals.value.armor) ui.vitals.value = vit;
      const v = snap.mode === 'vehicle' ? snap.vehicle : null;
      if (v) {
        const gear = v.gear === undefined ? '' : v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear);
        ui.vehicle.value = { speed, rpm: v.rpm / (v.redline ?? 7000), gear, name: prettify(v.modelId) };
      } else if (ui.vehicle.value) ui.vehicle.value = null;
    }
  }

  dispose(): void {
    clearTimeout(this.#stageTimer);
    for (const off of this.#offStage.splice(0)) off();
    document.removeEventListener('pointerlockchange', this.#onLockChange);
    this.gameElement.removeEventListener('mousedown', this.#onGameMouseDown);
  }

  #applySettings(key: string): void {
    const v = this.#settings.values;
    const all = key === '*';
    if (all || key === 'mouseSensitivity') this.#input.mouseSensitivity = BASE_MOUSE_SENSITIVITY * v.mouseSensitivity;
    if (all || key === 'touchSensitivity') this.#input.touchSensitivity = BASE_TOUCH_SENSITIVITY * v.touchSensitivity;
    if (all || key === 'invertY') this.#input.invertY = v.invertY;
    if ((all || key === 'fov') && this.#camera) {
      this.#camera.fov = v.fov;
      this.#camera.updateProjectionMatrix();
    }
    this.env.ui.subtitlesEnabled = v.subtitles;
    this.env.ui.showFps.value = v.showFps;
    if (key === 'uprightPhone') this.#syncStage();
  }

  /** Whether the page holds a history entry of its own (#guardBack). */
  #backGuarded = false;

  /**
   * A swipe from the left edge of an iPhone's screen, or a back button, would leave the game in
   * the middle of play. While playing, the page keeps one history entry of its own: going back
   * to it opens the pause menu instead. Back again from there leaves, as a player expects.
   */
  #guardBack(): void {
    if (this.#backGuarded || this.env.automation) return;
    try {
      history.pushState({ isla: 'playing' }, '');
      this.#backGuarded = true;
    } catch {
      /* a sandboxed page may refuse: back then leaves, as it would anyway */
    }
  }

  readonly #onBack = (e: PopStateEvent): void => {
    // Forward again, onto the page's own entry: the guard holds once more.
    if ((e.state as { isla?: string } | null)?.isla === 'playing') {
      this.#backGuarded = true;
      return;
    }
    if (!this.#backGuarded) return;
    this.#backGuarded = false;
    if (!this.env.ui.screen) this.#open('pause');
  };

  #onScreens(screens: ScreenId[]): void {
    const open = screens.length > 0;
    if (!open) this.#guardBack();
    this.#input.gameplayEnabled = !open;
    // Single-player pauses under menus (except the live title backdrop and screens that opt
    // out, such as chat); online never pauses.
    const ui = this.env.ui;
    const shouldPause = open && screens[0] !== 'title' && this.env.mode !== 'online' && screens.some((id) => ui.options(id).pauses !== false);
    const release = open && screens.some((id) => ui.options(id).releasePointer !== false);
    if (shouldPause !== this.#pausedByUi) {
      this.#pausedByUi = shouldPause;
      this.#engine.setPaused(shouldPause);
    }
    if (release) {
      if (this.#input.pointerLocked) {
        this.#expectUnlock = true;
        this.#input.exitPointerLock();
      }
    } else if (!open && !this.env.automation && !this.env.ui.touch.value && navigator.userActivation?.isActive) this.#input.requestPointerLock();
    this.#updateLockHint();
  }

  readonly #onLockChange = (): void => {
    const locked = this.#input.pointerLocked;
    if (!locked && !this.#expectUnlock && !this.env.ui.screen && !this.env.automation && !this.env.ui.touch.value) {
      // The browser releases pointer lock on Esc without always delivering the key: treat it as pause.
      this.#open('pause');
      this.#ignorePauseUntil = performance.now() + 300;
    }
    if (!locked) this.#expectUnlock = false;
    this.#updateLockHint();
  };

  readonly #onGameMouseDown = (): void => {
    if (!this.env.ui.screen && !this.#input.pointerLocked && !this.env.automation && !this.env.ui.touch.value) this.#input.requestPointerLock();
  };

  #updateLockHint(): void {
    this.env.ui.lockHint.value = !this.env.automation && !this.env.ui.touch.value && !this.#input.pointerLocked && !this.env.ui.screen;
  }
}

function prettify(id: string): string {
  return id.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

