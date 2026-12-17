import { registerAudio } from './audio';
import type { BootOptions, GameMode } from './boot';
import { BootJournal } from './core/bootJournal';
import { BUILD_LABEL } from './core/build';
import { debugApi, registerDebug } from './core/debug';
import { canTurnStage, phoneDevice, planStage, setStageTurn } from './core/device';
import { Engine } from './core/engine';
import { setModelTextureLimit, setPersonTextureLimit } from './core/gltf';
import { Input, InputToken } from './core/input';
import { Settings, SettingsToken } from './core/settings';
import { registerGameplay } from './gameplay';
import { registerServices } from './net';
import { registerPeople } from './people';
import { PhysicsToken, PhysicsWorld } from './physics/physics';
import { RenderSystem } from './render/renderer';
import { registerUi } from './ui';
import { registerWorld } from './world';

/**
 * Boot order is fixed and owned by the principal:
 *   core (settings, input, physics, renderer) → world → services → audio → gameplay → ui → init → start.
 * Teams add systems only through their register*() entry points.
 */
/**
 * iPhone Safari ignores user-scalable=no, and WebKit lets a pinch zoom the page from inside a
 * scrolling list whatever its touch-action: a zoomed page then traps the player, because the game
 * itself refuses the pinch that would undo it. Its own gesture events and two-finger moves are
 * refused everywhere instead. Pointer events still arrive, so the map's pinch keeps working.
 */
function refusePageZoom(): void {
  for (const type of ['gesturestart', 'gesturechange'])
    document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false },
  );
}

/**
 * After a crash (core/bootJournal) the game starts lighter: low quality, which stays (the device
 * ran out at the quality it had), and for this run only one parked car, a third of the traffic
 * and a nearer skyline. The title screen says so.
 */
function startSafely(params: URLSearchParams, settings: Settings): void {
  if (settings.values.quality !== 'low') settings.set('quality', 'low');
  const cars = params.get('vehicle');
  if (cars) params.set('vehicle', cars.split(',')[0]!);
  // A third of the traffic; none where there was none (switched off, or online by default).
  const traffic = params.get('traffic');
  const none = traffic === 'off' || traffic === '0' || traffic === 'false' || (traffic === null && params.get('mode') === 'online');
  if (!none) params.set('traffic', String(Math.min(Number(traffic) || 1, 1) / 3));
  params.set('safe', '1');
}

async function boot(): Promise<void> {
  refusePageZoom();
  const journal = new BootJournal(BUILD_LABEL);
  journal.attach();
  const buildEl = document.getElementById('boot-build');
  if (buildEl) buildEl.textContent = `Build ${BUILD_LABEL}`;
  const params = new URLSearchParams(location.search);
  // A page that cannot carry a query string (an embedded demo) may give start options as
  // window.__ISLA_PARAMS__ = "vehicle=solano_vela"; anything in the address still wins.
  const hosted = (globalThis as { __ISLA_PARAMS__?: unknown }).__ISLA_PARAMS__;
  if (typeof hosted === 'string') for (const [k, v] of new URLSearchParams(hosted)) if (!params.has(k)) params.set(k, v);
  const mode = (params.get('mode') as GameMode | null) ?? 'freeroam';
  const gameElement = document.getElementById('game')!;
  const uiElement = document.getElementById('ui-root')!;
  const bar = document.getElementById('boot-bar')!;
  const label = document.getElementById('boot-label')!;

  const progress = (fraction: number, text: string) => {
    bar.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
    label.textContent = text;
    journal.stage(text);
  };

  const engine = new Engine();
  const settings = engine.ctx.provide(SettingsToken, new Settings());
  settings.bindEvents(engine.events);
  if (journal.plan.safe) {
    startSafely(params, settings);
    console.info('[boot] safe start', journal.plan.reason, journal.plan.previous);
  }
  setModelTextureLimit(settings.quality.modelTextureSize, settings.quality.modelDetailTextureSize);
  setPersonTextureLimit(settings.quality.personTextureSize, settings.quality.personDetailTextureSize);
  // A phone whose screen will not rotate may have chosen to play turned (core/device): turn the
  // stage before anything is drawn in it, the loading screen included. The UI keeps it in step.
  setStageTurn(planStage(settings.values.uprightPhone, canTurnStage(), phoneDevice()).turn);

  const input = engine.add(new Input());
  engine.ctx.provide(InputToken, input);
  input.attach(gameElement);
  input.mouseSensitivity *= settings.values.mouseSensitivity;
  input.invertY = settings.values.invertY;

  progress(0.02, 'Starting physics');
  await PhysicsWorld.initRapier();
  const physics = engine.add(new PhysicsWorld());
  engine.ctx.provide(PhysicsToken, physics);

  const render = engine.add(new RenderSystem(gameElement, settings, journal));
  render.provide(engine.ctx);

  const bootOpts: BootOptions = { engine, mode, params, gameElement, uiElement, progress, start: journal.plan };
  // `?world=range` boots the gameplay test range instead of the island: a small flat arena with
  // fixtures (stairs, ramps, a pool, a car park) that starts in seconds. Gameplay e2e tests and
  // day-to-day work on characters, vehicles and combat use it; the island is the default.
  if (params.get('world') !== 'range') {
    progress(0.05, 'Generating Isla Santos');
    await registerWorld(bootOpts);
  }
  await registerServices(bootOpts);
  await registerAudio(bootOpts);
  await registerGameplay(bootOpts);
  registerPeople(bootOpts);
  await registerUi(bootOpts);

  await engine.init((f, name) => progress(0.1 + f * 0.85, `Initialising ${name}`));

  registerDebug('stats', () => engine.profiler.report());
  registerDebug('engineState', () => ({ frame: engine.frame, tick: engine.tick, simTime: engine.simTime, paused: engine.paused, timeScale: engine.timeScale, mode, systems: engine.systems.map((s) => ({ name: s.name, phase: s.phase, enabled: s.enabled !== false })) }));
  registerDebug('journal', () => ({ build: BUILD_LABEL, run: journal.run, plan: journal.plan }));
  registerDebug('setTimeScale', (s: number) => { engine.timeScale = s; });
  registerDebug('setPaused', (p: boolean) => engine.setPaused(p));
  /** Advance the simulation manually (tests): n frames of dt seconds each. */
  registerDebug('advance', (frames: number, dt = 1 / 60) => {
    for (let i = 0; i < frames; i++) engine.step(dt);
    return engine.tick;
  });
  registerDebug('setQuality', (q: 'low' | 'medium' | 'high' | 'ultra') => {
    settings.set('quality', q);
    render.resize();
  });

  const onFirstFrame = () => {
    render.afterRender.delete(onFirstFrame);
    journal.firstFrame();
    debugApi.ready = true;
    document.getElementById('boot')?.classList.add('done');
  };
  render.afterRender.add(onFirstFrame);
  progress(1, 'Ready');
  engine.start();

  if (import.meta.hot) import.meta.hot.dispose(() => engine.dispose());
}

boot().catch((err: unknown) => {
  console.error('[boot] failed', err);
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  debugApi.error = msg;
  const el = document.getElementById('boot-error');
  if (el) el.textContent = `Failed to start: ${msg}`;
});
