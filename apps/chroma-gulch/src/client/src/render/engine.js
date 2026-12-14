// Renderer, scene and camera. Owns the WebGL context, the quality tier and the frame stats.
import * as THREE from 'three';

export const QUALITY = {
  low: { pixelRatio: 1, shadows: 0, antialias: false, far: 1500, lodBias: 0.55, grass: 0 },
  medium: { pixelRatio: 1.25, shadows: 1536, antialias: true, far: 2600, lodBias: 1, grass: 0.6 },
  high: { pixelRatio: 2, shadows: 2048, antialias: true, far: 3200, lodBias: 1.5, grass: 1 },
};

/**
 * Where a frame's time goes, section by section. Off unless something switches it on
 * (tools/perf.mjs does); when off, a mark is one branch.
 */
export class Profiler {
  constructor() { this.on = false; this.reset(); }
  reset() { this.sum = {}; this.frames = 0; this.dts = []; this._t = 0; }
  begin(dt) { if (!this.on) return; this.frames++; if (this.dts.length < 72000) this.dts.push(dt * 1000); this._t = performance.now(); }
  mark(name) { if (!this.on) return; const t = performance.now(); this.sum[name] = (this.sum[name] || 0) + (t - this._t); this._t = t; }
  /** Milliseconds per frame by section, and the spread of whole-frame times. */
  report() {
    const n = Math.max(1, this.frames), ms = {};
    for (const k in this.sum) ms[k] = this.sum[k] / n;
    const d = this.dts.slice().sort((a, b) => a - b), at = (q) => (d.length ? d[Math.min(d.length - 1, Math.floor(q * d.length))] : 0);
    return { frames: this.frames, ms, frame: { avg: d.reduce((a, b) => a + b, 0) / Math.max(1, d.length), p50: at(0.5), p95: at(0.95), p99: at(0.99), p999: at(0.999), max: at(1) } };
  }
}

export class Engine {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.q = QUALITY[settings.quality] || QUALITY.medium;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: this.q.antialias, powerPreference: 'high-performance', stencil: false });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping; // keeps hue and saturation honest: colour matching is the game
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = this.q.shadows > 0;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.info.autoReset = true;
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(settings.fov || 58, 1, 0.25, this.q.far);
    this.camera.position.set(0, 30, 60);
    this.scene.add(this.camera);
    this.scale = 1; // dynamic resolution factor
    this.frame = { dt: 0, fps: 60, ms: 16.7, worst: 16.7, calls: 0, tris: 0 };
    this.prof = new Profiler();
    this._acc = 0; this._n = 0; this._worst = 0; this._slow = 0; this._fast = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; });
  }
  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio) * this.scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.width = w; this.height = h;
  }
  setFov(fov) { if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); } }
  /** Track frame time; nudge resolution down when the GPU cannot keep up and back up when it can. */
  tick(dt) {
    const f = this.frame;
    f.dt = dt;
    this._acc += dt; this._n++;
    if (dt > this._worst) this._worst = dt;
    if (this._acc >= 0.5) {
      f.ms = (this._acc / this._n) * 1000;
      f.fps = 1000 / f.ms;
      f.worst = this._worst * 1000;
      this._acc = 0; this._n = 0; this._worst = 0;
      if (this.settings.dynamicRes !== false) {
        if (f.fps < 42) { this._slow++; this._fast = 0; } else if (f.fps > 57) { this._fast++; this._slow = 0; } else { this._slow = 0; this._fast = 0; }
        if (this._slow >= 3 && this.scale > 0.6) { this.scale = Math.max(0.6, this.scale - 0.1); this._slow = 0; this.resize(); }
        else if (this._fast >= 8 && this.scale < 1) { this.scale = Math.min(1, this.scale + 0.1); this._fast = 0; this.resize(); }
      }
    }
  }
  render() {
    if (this.lost) return;
    this.renderer.render(this.scene, this.camera);
    const i = this.renderer.info.render;
    this.frame.calls = i.calls; this.frame.tris = i.triangles;
  }
  /** Project a world point to CSS pixels. Returns false if behind the camera. */
  project(v, out) {
    _v.copy(v).project(this.camera);
    if (_v.z > 1) return false;
    out.x = (_v.x * 0.5 + 0.5) * this.width;
    out.y = (-_v.y * 0.5 + 0.5) * this.height;
    return true;
  }
}
const _v = new THREE.Vector3();
