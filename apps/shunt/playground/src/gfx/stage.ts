// Renderer, sky, sun and post-processing.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export const sunDirection = new THREE.Vector3(-0.52, 0.42, -0.60).normalize();

const skyFragment = /* glsl */ `
  varying vec3 vDir; uniform vec3 sun; uniform float ground;
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
  float fbm(vec2 p){ float a = .5, s = 0.; for (int i=0;i<5;i++){ s += a*vn(p); p = mat2(1.6,1.2,-1.2,1.6)*p; a *= .5; } return s; }
  vec3 sky(vec3 d){
    float y = max(d.y, 0.0), s = max(dot(d, sun), 0.0);
    vec3 zen = vec3(0.10,0.24,0.52), mid = vec3(0.34,0.55,0.82), hor = vec3(0.95,0.83,0.70);
    vec3 c = mix(hor, mid, pow(smoothstep(0.0,0.30,y),0.65)); c = mix(c, zen, smoothstep(0.12,0.9,y));
    c = mix(c, vec3(1.25,0.92,0.62), 0.55*pow(s,6.0)*(1.0-smoothstep(0.0,0.55,y)));
    c += vec3(1.0,0.72,0.42)*(0.35*pow(s,40.0)+1.4*pow(s,700.0)) + vec3(60.,48.,34.)*smoothstep(0.99990,0.99996,s);
    if (d.y > 0.015) {                                   // two decks of cloud lit from the sun side
      vec2 p = d.xz/(d.y+0.10)*0.9; float n = fbm(p*1.1+3.1), cov = smoothstep(0.50,0.80,n), lit = clamp((n - fbm(p*1.1+3.1+sun.xz*0.16))*3.5+0.62,0.,1.);
      vec3 cl = mix(vec3(0.50,0.54,0.64), vec3(1.30,1.18,1.02), lit) + vec3(0.9,0.6,0.3)*pow(s,8.0)*0.7;
      c = mix(c, cl, cov*smoothstep(0.02,0.20,d.y)*0.88);
      float w = fbm(vec2(p.x*0.35,p.y*1.6)+9.0); c = mix(c, vec3(1.08,1.02,0.96), smoothstep(0.55,0.95,w)*0.38*smoothstep(0.05,0.3,d.y));
    }
    return c;
  }
  void main(){ vec3 d = normalize(vDir); vec3 c = sky(d);
    if (ground > 0.5 && d.y < 0.0) { vec3 g = mix(vec3(0.34,0.30,0.25), vec3(0.085,0.085,0.09), smoothstep(0.0,0.22,-d.y)); c = mix(sky(vec3(d.x,0.0,d.z))*0.8, g, smoothstep(0.0,0.035,-d.y)); }
    gl_FragColor = vec4(c, 1.0); }`;

/** What the shaders of smoke and dust need to know about the picture that is already there. */
export interface AirUniforms { [name: string]: THREE.IUniform; depth: { value: THREE.Texture | null }; pixel: { value: THREE.Vector2 }; lens: { value: THREE.Vector2 } }

/** Draws smoke and dust into a picture of their own, at half size on fine screens and slow computers. They fade out where they reach into something solid. */
class AirPass extends Pass {
  constructor(readonly scene: THREE.Scene, readonly camera: THREE.PerspectiveCamera, readonly target: THREE.WebGLRenderTarget, readonly uniforms: AirUniforms, readonly coarse: () => number) { super(); this.needsSwap = false; }
  setSize(w: number, h: number): void { const k = this.coarse(); this.target.setSize(Math.ceil(w / k), Math.ceil(h / k)); this.uniforms.pixel.value.set(1 / this.target.width, 1 / this.target.height); }
  render(r: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    const color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(); this.uniforms.depth.value = read.depthTexture; this.uniforms.lens.value.set(this.camera.near, this.camera.far);
    r.setRenderTarget(this.target); r.setClearColor(0, 0); r.clear(); r.render(this.scene, this.camera); r.setClearColor(color, alpha);
  }
}

export interface StageOptions {
  quality?: 'low' | 'medium' | 'high';
  /** Pixels drawn for each CSS pixel, at most. The screen's own ratio is never exceeded. */
  sharpness?: number;
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer; readonly scene = new THREE.Scene(); readonly camera = new THREE.PerspectiveCamera(55, 1, 0.12, 6000);
  /** Smoke and dust live in a scene of their own. */
  readonly air = new THREE.Scene(); readonly airUniforms: AirUniforms = { depth: { value: null }, pixel: { value: new THREE.Vector2(1, 1) }, lens: { value: new THREE.Vector2(0.1, 1000) } };
  readonly sun: THREE.DirectionalLight; readonly composer: EffectComposer; readonly grade: ShaderPass; private bloom: UnrealBloomPass; private target: THREE.WebGLRenderTarget; quality: 'low' | 'medium' | 'high'; private sharpness: number; private size = ''; private shift = { x: 0, y: 0 };

  constructor(canvasEl: HTMLCanvasElement, o: StageOptions = {}) {
    this.quality = o.quality ?? 'high'; this.sharpness = o.sharpness ?? { low: 1, medium: 1.5, high: 2 }[this.quality];
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: false, powerPreference: 'high-performance', stencil: false }));
    r.toneMapping = THREE.NoToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.info.autoReset = false;
    const mat = (ground: number) => new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { sun: { value: sunDirection }, ground: { value: ground } }, vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position,1.); gl_Position = p.xyww; }', fragmentShader: skyFragment });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat(0)); dome.frustumCulled = false; dome.renderOrder = -10; this.scene.add(dome);
    // Reflections and ambient light come from the same sky plus a dark ground.
    const env = new THREE.Scene(), ball = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { sun: { value: sunDirection }, ground: { value: 1 } }, vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }', fragmentShader: skyFragment.replace('vec3(60.,48.,34.)', 'vec3(8.,6.,4.)') }));
    env.add(ball); const pm = new THREE.PMREMGenerator(r); this.scene.environment = pm.fromScene(env, 0, 0.1, 100).texture; this.scene.environmentIntensity = 0.85; pm.dispose();
    this.scene.fog = new THREE.FogExp2(0xc9b9a6, 0.00055);
    const sun = (this.sun = new THREE.DirectionalLight(0xffe2ba, 4.2)); sun.castShadow = true; const sz = this.quality === 'low' ? 1024 : this.quality === 'medium' ? 2048 : 4096; sun.shadow.mapSize.set(sz, sz);
    const c = sun.shadow.camera; c.left = c.bottom = -42; c.right = c.top = 42; c.near = 10; c.far = 360; sun.shadow.bias = -0.00025; sun.shadow.normalBias = 0.035; this.scene.add(sun, sun.target);
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: this.quality === 'low' ? 0 : 4, depthTexture: new THREE.DepthTexture(4, 4) });
    this.composer = new EffectComposer(r, this.target); const smoke = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.composer.addPass(new RenderPass(this.scene, this.camera)); this.composer.addPass(new AirPass(this.air, this.camera, smoke, this.airUniforms, () => (this.quality !== 'high' || this.renderer.getPixelRatio() > 1.4 ? 2 : 1)));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.55, 1.15); if (this.quality !== 'low') this.composer.addPass(this.bloom);
    this.grade = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, smoke: { value: null }, exposure: { value: 0.86 }, speed: { value: 0 }, time: { value: 0 }, flash: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      // ACES fit by Stephen Hill (as in three.js), then vignette, a trace of grain and speed streaks near the frame edge.
      fragmentShader: /* glsl */ `varying vec2 vUv; uniform sampler2D tDiffuse, smoke; uniform float exposure, speed, time, flash;
        vec3 aces(vec3 c){ const mat3 a = mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), b = mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); c = a*c; c = (c*(c+.0245786)-.000090537)/(c*(.983729*c+.4329510)+.238081); return clamp(b*c,0.,1.); }
        void main(){ vec2 d = vUv-.5; float r2 = dot(d,d); vec3 c = vec3(0.);
          float k = speed*smoothstep(.05,.42,r2)*.055; if (k > .0005) { for (int i=0;i<8;i++) c += texture2D(tDiffuse, vUv-d*k*(float(i)/7.)).rgb; c /= 8.; } else c = texture2D(tDiffuse, vUv).rgb;
          vec4 air = texture2D(smoke, vUv); c = c*(1.-air.a) + air.rgb;
          c = aces(c*exposure/.6*(1.+flash)); c *= 1.-.55*smoothstep(.12,.75,r2)*.8;
          c = mix(vec3(dot(c,vec3(.2126,.7152,.0722))), c, 1.08); c = pow(c, vec3(1./2.2)); c += (fract(sin(dot(vUv*vec2(1913.,1721.)+time, vec2(12.9898,78.233)))*43758.5453)-.5)*.012; gl_FragColor = vec4(c,1.); }`,
    });
    this.grade.uniforms.smoke.value = smoke.texture; this.composer.addPass(this.grade); this.resize();
  }
  resize(): void { const el = this.renderer.domElement, w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight, dpr = Math.min(devicePixelRatio || 1, this.sharpness), size = `${w} ${h} ${dpr}`; if (size === this.size) return; this.size = size; this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h, false); this.composer.setPixelRatio(dpr); this.composer.setSize(w, h); this.camera.aspect = w / h; this.frameAt(this.shift.x, this.shift.y); }
  setSharpness(s: number): void { this.sharpness = s; this.resize(); }
  /** Moves the middle of the picture by a part of its width to the right and of its height down, to where nothing covers it. */
  frameAt(x: number, y: number): void { this.shift = { x, y }; const w = Math.round(this.camera.aspect * 1000); if (x || y) this.camera.setViewOffset(w, 1000, -x * w, -y * 1000, w, 1000); else this.camera.clearViewOffset(); this.camera.updateProjectionMatrix(); }
  /** Keeps the sharp shadow area around a point, snapped to texels so shadows do not crawl. */
  follow(p: THREE.Vector3): void { const t = 84 / this.sun.shadow.mapSize.x, k = 8 * t; const q = new THREE.Vector3(Math.round(p.x / k) * k, Math.round(p.y / k) * k, Math.round(p.z / k) * k); this.sun.target.position.copy(q); this.sun.position.copy(q).addScaledVector(sunDirection, 180); }
  render(): void { this.renderer.info.reset(); this.composer.render(); }
}
