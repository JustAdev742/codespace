import * as THREE from 'three';
import { token, type Context } from '../core/context';
import { Phase, ProfilerToken, type System } from '../core/engine';
import type { Profiler } from '../core/profiler';
import { SettingsToken, type QualityLevel, type Settings } from '../core/settings';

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

export class RenderSystem implements System {
  readonly name = 'render';
  readonly phase = Phase.Render;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  #pipeline: RenderPipeline | null = null;
  #profiler!: Profiler;
  #settings!: Settings;
  #width = 1;
  #height = 1;
  #pixelRatio = 0;
  #resizeQueued = false;
  readonly #resizeObserver: ResizeObserver;
  /** Called after every rendered frame (screenshot hooks, UI sync). */
  readonly afterRender = new Set<() => void>();

  constructor(readonly container: HTMLElement) {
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

    // A phone's toolbars slide and its screen turns in many small steps: resize once a frame.
    this.#resizeObserver = new ResizeObserver(() => {
      if (this.#resizeQueued) return;
      this.#resizeQueued = true;
      requestAnimationFrame(() => {
        this.#resizeQueued = false;
        this.resize();
      });
    });
    this.#resizeObserver.observe(container);
    this.renderer.domElement.addEventListener('webglcontextlost', this.#onContextLost);
  }

  /**
   * The browser took the graphics context away: iOS does it to a page whose graphics memory
   * runs short, or after a switch to another app. The ground and facade layers keep no copy
   * of their pixels once uploaded, so the game cannot rebuild them in place: it reloads (the
   * autosave keeps the player's place), a quality level lower if it can, so a phone that ran
   * out of memory does not run out again.
   */
  readonly #onContextLost = (event: Event): void => {
    event.preventDefault();
    const level = this.#settings?.values.quality;
    const lower: Partial<Record<QualityLevel, QualityLevel>> = { ultra: 'high', high: 'medium', medium: 'low' };
    const next = level ? lower[level] : undefined;
    if (next) this.#settings.set('quality', next);
    const note = document.createElement('div');
    note.setAttribute('role', 'alert');
    note.textContent = next ? `The graphics were reset. Reloading at ${next} quality…` : 'The graphics were reset. Reloading…';
    note.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;background:#0b0d10;color:#e8e8e8;font:600 16px/1.4 system-ui,sans-serif;z-index:1000;text-align:center;padding:24px';
    this.container.appendChild(note);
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
    this.#settings = ctx.get(SettingsToken);
    this.camera.fov = this.#settings.values.fov;
    this.resize();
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
    this.#pipeline?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
