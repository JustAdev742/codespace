import * as THREE from 'three';
import { token, type Context } from '../core/context';
import { Phase, ProfilerToken, type System } from '../core/engine';
import type { Profiler } from '../core/profiler';
import type { BootJournal } from '../core/bootJournal';
import type { QualityLevel, Settings } from '../core/settings';

/**
 * A render pipeline turns (scene, camera) into pixels. The default draws straight to the
 * canvas; the graphics team installs the full post-processing pipeline through
 * RenderSystem.setPipeline() without touching this file.
 */
export interface RenderPipeline {
  render(dt: number): void;
  setSize(width: number, height: number, pixelRatio: number): void;
  dispose(): void;
}

export const RendererToken = token<THREE.WebGLRenderer>('renderer');
export const SceneToken = token<THREE.Scene>('scene');
export const CameraToken = token<THREE.PerspectiveCamera>('camera');
export const RenderSystemToken = token<RenderSystem>('render-system');

/** This tab's count of graphics resets in a row (sessionStorage), and how many reload by themselves. */
const RESETS_KEY = 'isla-santos.graphics-resets';
const RESETS_BEFORE_ASKING = 2;

export class RenderSystem implements System {
  readonly name = 'render';
  readonly phase = Phase.Render;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  #pipeline: RenderPipeline | null = null;
  #profiler!: Profiler;
  readonly #settings: Settings;
  readonly #journal: BootJournal | null;
  #width = 1;
  #height = 1;
  #pixelRatio = 0;
  #resetsTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #resizeObserver: ResizeObserver;
  /** Called after every rendered frame (screenshot hooks, UI sync). */
  readonly afterRender = new Set<() => void>();

  /**
   * The settings come before init: a graphics context lost while the island loads still steps
   * the quality down. The journal hears of every reset (core/bootJournal).
   */
  constructor(readonly container: HTMLElement, settings: Settings, journal: BootJournal | null = null) {
    this.#settings = settings;
    this.#journal = journal;
    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // AA is done in post (SMAA/FXAA) so it composes with the render scale
      powerPreference: 'high-performance',
      stencil: false,
      preserveDrawingBuffer: new URLSearchParams(location.search).has('capture'),
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = true;
    this.renderer.domElement.id = 'game-canvas';
    this.renderer.domElement.tabIndex = 0;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(70, 1, 0.2, 24000);
    this.camera.position.set(0, 60, 120);

    // Observations arrive at most once a frame, after layout and before paint: resizing here
    // means the frame that shows a new shape (a turned stage, a toolbar sliding away) is drawn
    // at that shape, not stretched from the last one. resize() skips sizes it already has.
    this.#resizeObserver = new ResizeObserver(() => this.resize());
    this.#resizeObserver.observe(container);
    this.renderer.domElement.addEventListener('webglcontextlost', this.#onContextLost);
    document.addEventListener('visibilitychange', this.#onVisibility);
  }

  /**
   * When the page was last hidden or shown again (ms, performance.now), to tell a trip to another
   * app from a memory shortage: iOS often reports the loss only as the page comes back.
   */
  #visibilityAt = -Infinity;
  readonly #onVisibility = (): void => {
    this.#visibilityAt = performance.now();
  };

  /**
   * The browser took the graphics context away: iOS does it to a page whose graphics memory
   * runs short, or after a switch to another app. The ground and facade layers keep no copy
   * of their pixels once uploaded, so the game cannot rebuild them in place: it reloads (the
   * autosave keeps the player's place). After a shortage it reloads a quality level lower if
   * it can, so a phone that ran out of memory does not run out again; a trip to another app
   * keeps the quality. Resets in a row are counted for this tab: past RESETS_BEFORE_ASKING the
   * game stops reloading by itself and asks, so a phone that cannot cope never loops.
   */
  readonly #onContextLost = (event: Event): void => {
    event.preventDefault();
    this.#journal?.contextLost();
    const away = document.visibilityState === 'hidden' || performance.now() - this.#visibilityAt < 5000;
    let resets = 0;
    try {
      resets = Number(sessionStorage.getItem(RESETS_KEY) ?? 0) + 1;
      sessionStorage.setItem(RESETS_KEY, String(resets));
    } catch {
      /* storage refused: no count, so no loop guard either; the quality still steps down */
    }
    const level = this.#settings.values.quality;
    const lower: Partial<Record<QualityLevel, QualityLevel>> = { ultra: 'high', high: 'medium', medium: 'low' };
    const next = away || !level ? undefined : lower[level];
    if (next) this.#settings.set('quality', next);
    const note = document.createElement('div');
    note.setAttribute('role', 'alert');
    note.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;background:#0b0d10;color:#e8e8e8;font:600 16px/1.4 system-ui,sans-serif;z-index:1000;text-align:center;padding:24px;cursor:pointer';
    this.container.appendChild(note);
    if (!away && !next && resets > RESETS_BEFORE_ASKING) {
      note.textContent = 'The graphics keep failing on this device. Close other tabs and apps, then tap here to try again with lighter graphics.';
      // Try again in the safe profile, keeping the count: one more reset asks again at once.
      note.addEventListener('click', () => {
        this.#journal?.safeNext();
        location.reload();
      });
      return;
    }
    note.textContent = next ? `The graphics were reset. Reloading at ${next} quality…` : 'The graphics were reset. Reloading…';
    setTimeout(() => location.reload(), 1200);
  };

  provide(ctx: Context): void {
    ctx.provide(RendererToken, this.renderer);
    ctx.provide(SceneToken, this.scene);
    ctx.provide(CameraToken, this.camera);
    ctx.provide(RenderSystemToken, this);
  }

  init(ctx: Context): void {
    this.#profiler = ctx.get(ProfilerToken);
    this.camera.fov = this.#settings.values.fov;
    this.resize();
    // A minute without a reset ends a run of them.
    this.#resetsTimer = setTimeout(() => {
      try {
        sessionStorage.removeItem(RESETS_KEY);
      } catch {
        /* nothing to clear */
      }
    }, 60_000);
  }

  setPipeline(pipeline: RenderPipeline | null): void {
    this.#pipeline?.dispose();
    this.#pipeline = pipeline;
    this.resize(true);
  }

  get pipeline(): RenderPipeline | null {
    return this.#pipeline;
  }

  get size(): { width: number; height: number } {
    return { width: this.#width, height: this.#height };
  }

  /** Size the canvas and pipeline to the container; `force` even when nothing changed. */
  resize(force = false): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const q = this.#settings?.quality;
    const pr = Math.min(window.devicePixelRatio || 1, q?.maxPixelRatio ?? 1) * (q?.renderScale ?? 1);
    // Reallocating the drawing buffer and every render target costs a frame and memory churn.
    if (!force && w === this.#width && h === this.#height && pr === this.#pixelRatio) return;
    this.#width = w;
    this.#height = h;
    this.#pixelRatio = pr;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.#pipeline?.setSize(w, h, pr);
  }

  lateUpdate(dt: number): void {
    if (this.#pipeline) this.#pipeline.render(dt);
    else this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info;
    this.#profiler.render = {
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
    };
    for (const fn of this.afterRender) fn();
  }

  dispose(): void {
    this.#resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.#onContextLost);
    document.removeEventListener('visibilitychange', this.#onVisibility);
    clearTimeout(this.#resetsTimer);
    this.#pipeline?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
