import {
  DirectionalLight, HemisphereLight, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, RenderPipeline,
  Scene, WebGPURenderer,
} from 'three/webgpu';
import type { Sphere } from 'three/webgpu';
import { float, mix, mrt, normalView, output, pass, renderOutput, screenSize, screenUV, smoothstep, vec2, vec3, vec4 } from 'three/tsl';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { clamp01, lerp } from '../core/math.ts';
import { Daylight } from './light.ts';
import { PaperWorld } from './paper.ts';
import type { Node } from './paper.ts';
import { makeSea, makeSky } from './sky.ts';
import { makeFolds, makeGrain } from './textures.ts';

export type Quality = 'low' | 'medium' | 'high';

interface Tier { cascades: number; shadowSize: number; shadowFar: number; samples: number; ao: boolean; bloom: boolean; scale: number; maxPixels: number }

const TIERS: Record<Quality, Tier> = {
  low: { cascades: 1, shadowSize: 1024, shadowFar: 55, samples: 0, ao: false, bloom: false, scale: 0.8, maxPixels: 1280 * 720 },
  medium: { cascades: 2, shadowSize: 1536, shadowFar: 120, samples: 4, ao: false, bloom: true, scale: 1, maxPixels: 1920 * 1080 },
  high: { cascades: 3, shadowSize: 2048, shadowFar: 170, samples: 0, ao: true, bloom: true, scale: 1, maxPixels: 2560 * 1440 },
};

/** Things on this layer are never drawn: they only throw shadows, for a whole region in one go. */
export const SHADE_LAYER = 1;

export interface ViewStats { calls: number; triangles: number; backend: string; width: number; height: number; scale: number }

/** Owns the renderer, the light and the final image. Knows nothing about the rules of the game. */
export class View {
  readonly renderer: WebGPURenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(62, 1, 0.08, 2400);
  readonly paper: PaperWorld;
  private readonly sun = new DirectionalLight();
  private readonly fill = new HemisphereLight();
  private readonly light = new Daylight();
  private csm: CSMShadowNode | null = null;
  private pipeline: RenderPipeline | null = null;
  private quality: Quality = 'medium';
  /** Extra resolution scale chosen by the frame-time governor. */
  dynamicScale = 1;
  private width = 1;
  private height = 1;
  private sky;
  private sea;
  /** How far shadows are drawn, as a multiple of the tier's own distance. */
  private spread = 1;

  constructor(canvas: HTMLCanvasElement, options: { forceWebGL?: boolean } = {}) {
    this.renderer = new WebGPURenderer({ canvas, antialias: false, forceWebGL: options.forceWebGL ?? false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.paper = new PaperWorld(makeGrain(), makeFolds(1024));
    this.scene.fogNode = this.paper.fogNode();
    this.sky = makeSky(this.paper);
    this.sea = makeSea(this.paper);
    this.scene.add(this.sky, this.sea);
    this.setHour(0);
    // The light also sees shapes that only exist to cast shadows.
    this.sun.shadow.camera.layers.enable(SHADE_LAYER);
    this.scene.add(this.sun, this.sun.target, this.fill);
  }

  async init(): Promise<void> { await this.renderer.init(); }

  get backend(): string {
    return (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const t = TIERS[q];
    this.sun.castShadow = true;
    this.sun.shadow.dispose();
    this.sun.shadow.mapSize.set(t.shadowSize, t.shadowSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 1.6;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 420;
    this.csm?.dispose();
    this.csm = new CSMShadowNode(this.sun, { cascades: t.cascades, maxFar: t.shadowFar * this.spread, mode: 'practical', lightMargin: 140 });
    this.csm.fade = t.cascades > 1;
    (this.sun.shadow as unknown as { shadowNode: unknown }).shadowNode = this.csm;
    this.buildPipeline(t);
    this.applySize();
  }

  private buildPipeline(t: Tier): void {
    this.pipeline?.dispose();
    const scenePass = pass(this.scene, this.camera, { samples: t.samples }) as Node;
    if (t.ao) scenePass.setMRT(mrt({ output, normal: normalView }));
    const colour = scenePass.getTextureNode('output') as Node;
    let image: Node = colour.rgb;
    if (t.ao) {
      const depth = scenePass.getTextureNode('depth');
      const occlusion = ao(depth, scenePass.getTextureNode('normal'), this.camera) as Node;
      occlusion.resolutionScale = 0.5;
      occlusion.radius.value = 0.9;
      occlusion.scale.value = 1.15;
      occlusion.thickness.value = 1.2;
      occlusion.samples.value = 12;
      // The raw result carries a 5x5 noise tile; average it out with a few bilinear taps.
      const tex = occlusion.getTextureNode() as Node;
      const px = vec2(2).div(screenSize) as Node;
      let sum: Node = tex.sample(screenUV).r;
      for (const [x, y] of [[-1.5, -0.5], [0.5, -1.5], [1.5, 0.5], [-0.5, 1.5], [-2.2, 1.8], [2.2, -1.8], [1.8, 2.2], [-1.8, -2.2]]) {
        sum = sum.add(tex.sample((screenUV as Node).add(px.mul(vec2(x!, y!)))).r);
      }
      const k = sum.div(9);
      // Contact shade takes on the colour of the surface instead of going grey.
      const near = float(1).sub(smoothstep(60, 140, scenePass.getViewZNode().negate()));
      image = image.mul(mix(vec3(1), mix(vec3(0.42, 0.36, 0.42), vec3(1), k), near));
    }
    if (t.bloom) image = image.add((bloom(vec4(image, 1), 0.2, 0.55, 0.92) as Node).rgb);
    const d = (screenUV as Node).sub(0.5);
    const vignette = float(1).sub(smoothstep(0.28, 0.95, d.dot(d).mul(2)).mul(0.24));
    image = image.mul(vignette);
    const pipeline = new RenderPipeline(this.renderer);
    pipeline.outputColorTransform = false;
    const final = renderOutput(vec4(image, 1)) as Node;
    pipeline.outputNode = t.samples > 0 ? final : fxaa(final);
    this.pipeline = pipeline;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.applySize();
  }

  private applySize(): void {
    const t = TIERS[this.quality];
    let ratio = Math.min(globalThis.devicePixelRatio || 1, 2) * t.scale;
    const pixels = this.width * this.height * ratio * ratio;
    if (pixels > t.maxPixels) ratio *= Math.sqrt(t.maxPixels / pixels);
    this.renderer.setPixelRatio(ratio * this.dynamicScale);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.csm?.updateFrustums();
  }

  /** How late it is, 0-1: the sun, the sky and everything they light. */
  setHour(hour: number): void {
    const l = this.light;
    if (!l.set(hour, this.paper)) return;
    this.sun.position.copy(l.dir).multiplyScalar(120);
    this.sun.color.copy(l.sun); this.sun.intensity = l.strength;
    this.fill.color.copy(l.above); this.fill.groundColor.copy(l.below); this.fill.intensity = l.fill;
  }

  setDynamicScale(s: number): void {
    if (s === this.dynamicScale) return;
    this.dynamicScale = s;
    this.applySize();
  }

  setFov(fov: number): void {
    if (Math.abs(this.camera.fov - fov) < 0.01) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.csm?.updateFrustums();
  }

  /** Shifts the picture sideways, in millimetres of a 35 mm frame. */
  setAside(mm: number): void {
    if (Math.abs(this.camera.filmOffset - mm) < 0.004) return;
    this.camera.filmOffset = mm;
    this.camera.updateProjectionMatrix();
    this.csm?.updateFrustums();
  }

  /**
   * From high up everything worth a shadow is far off and nothing is near: shadows reach further and the
   * near plane moves out, which also keeps the shoreline from flickering. `height` is over the ground.
   */
  setHeight(height: number): void {
    const k = clamp01((height - 8) / 70), near = lerp(0.08, 0.6, k), spread = lerp(1, 3.1, k);
    if (Math.abs(spread - this.spread) < 0.12 && !(k === 0 && this.spread !== 1)) return;
    this.spread = spread;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
    if (!this.csm) return;
    this.csm.maxFar = TIERS[this.quality].shadowFar * spread;
    this.csm.updateFrustums();
  }

  /**
   * Builds every shader of a frame side by side: the scene, its shadows and what is laid over the picture. WebGL 2 builds
   * on other threads, but the engine asks for each result at once and so waits for one after another. Here one frame is
   * drawn in which nobody asks, the engine skips what is not ready, and the results are collected afterwards. WebGPU is
   * quicker the plain way.
   */
  async compile(): Promise<void> {
    const backend = this.renderer.backend as unknown as { _completeCompile?: (o: unknown, pipeline: unknown) => void }, finish = backend._completeCompile;
    if (this.backend !== 'WebGL 2' || !finish) return;
    const open: Array<[unknown, unknown]> = [];
    backend._completeCompile = (o, pipeline) => { open.push([o, pipeline]); };
    try { this.render(); } finally { delete backend._completeCompile; }
    for (const [o, pipeline] of open) finish.call(backend, o, pipeline);
    // The scene is drawn once in each frame of the browser, so the next one has to begin first. A hidden page has none.
    await new Promise((done) => { requestAnimationFrame(done); setTimeout(done, 100); });
  }

  render(): void {
    const c = this.camera.position;
    this.sky.position.copy(c);
    const centre = this.paper.inkCentre.value as { x: number; y: number };
    this.sea.position.set(centre.x, 0, centre.y);
    this.scene.traverse((o) => {
      const range = o.userData.range as number | undefined, shade = o.userData.shade as number | undefined;
      if (range === undefined && shade === undefined) return;
      const m = o as unknown as { boundingSphere?: Sphere; geometry: { boundingSphere: Sphere } }, s = m.boundingSphere ?? m.geometry.boundingSphere;
      const far = s.radius > 0 ? s.center.distanceTo(c) - s.radius : Infinity;
      if (range !== undefined) o.visible = far < range;
      // The shadow of a small thing far away is less than a pixel, but costs as much as a near one.
      if (shade !== undefined) o.castShadow = far < shade;
    });
    this.renderer.info.reset();
    this.pipeline!.render();
  }

  stats(): ViewStats {
    const i = this.renderer.info.render;
    return {
      calls: i.drawCalls, triangles: i.triangles, backend: this.backend,
      width: this.renderer.domElement.width, height: this.renderer.domElement.height, scale: this.dynamicScale,
    };
  }
}
