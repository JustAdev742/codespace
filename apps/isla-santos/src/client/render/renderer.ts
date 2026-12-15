import * as THREE from 'three';
import { token, type Context } from '../core/context';
import { Phase, ProfilerToken, type System } from '../core/engine';
import type { Profiler } from '../core/profiler';
import { SettingsToken, type Settings } from '../core/settings';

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
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = true;
    this.renderer.domElement.id = 'game-canvas';
    this.renderer.domElement.tabIndex = 0;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(70, 1, 0.2, 24000);
    this.camera.position.set(0, 60, 120);

    this.#resizeObserver = new ResizeObserver(() => this.resize());
    this.#resizeObserver.observe(container);
  }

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
    this.resize();
  }

  get pipeline(): RenderPipeline | null {
    return this.#pipeline;
  }

  get size(): { width: number; height: number } {
    return { width: this.#width, height: this.#height };
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.#width = w;
    this.#height = h;
    const q = this.#settings?.quality;
    const pr = Math.min(window.devicePixelRatio || 1, q?.maxPixelRatio ?? 1) * (q?.renderScale ?? 1);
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
    this.#pipeline?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
