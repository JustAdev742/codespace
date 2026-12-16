/**
 * TEMPORARY lighting — a fixed mid-afternoon sun, hemisphere fill, a gradient sky dome and
 * altitude-aware haze. One self-contained, removable system: a later stage replaces it with the
 * full sky / time-of-day / weather system, which must keep providing SkyStateToken (the water
 * shader reads sun direction and sky colours from it) or the water falls back to these values.
 *
 * Fog: exponential-squared haze whose density thins with camera altitude (haze lives in the
 * lower atmosphere), so the island stays visible from an aerial overview while mountains seen
 * from the city 5–10 km away fade into the horizon colour.
 */
import * as THREE from 'three';
import { token, type Context } from '../core/context';
import { Phase, type System } from '../core/engine';
import { SettingsToken, type Settings } from '../core/settings';
import { CameraToken, SceneToken } from './renderer';

export interface SkyState {
  /** Unit vector towards the sun. */
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  zenith: THREE.Color;
  horizon: THREE.Color;
  /** Current fog colour and exp² density (water and underwater effects follow it). */
  fogColor: THREE.Color;
  fogDensity: number;
}

export const SkyStateToken = token<SkyState>('sky-state');

const SUN_ELEVATION = 52;
const SUN_AZIMUTH = 215; // degrees from north towards east; afternoon sun from the south-west
const BASE_DENSITY = 0.000105;

export class TempLighting implements System {
  readonly name = 'temp-lighting';
  readonly phase = Phase.Camera + 60;
  readonly sky: SkyState;
  #scene!: THREE.Scene;
  #camera!: THREE.PerspectiveCamera;
  #settings!: Settings;
  readonly #hemi: THREE.HemisphereLight;
  readonly #sun: THREE.DirectionalLight;
  readonly #dome: THREE.Mesh;
  readonly #fog: THREE.FogExp2;
  #shadowSize = 0;
  /** Overrides (underwater) set by the water system. */
  fogOverride: { color: THREE.Color; density: number } | null = null;

  constructor() {
    const el = THREE.MathUtils.degToRad(SUN_ELEVATION), az = THREE.MathUtils.degToRad(SUN_AZIMUTH);
    // North = −z, east = +x.
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    this.sky = {
      sunDirection: dir,
      sunColor: new THREE.Color(1.0, 0.95, 0.86),
      zenith: new THREE.Color(0.16, 0.36, 0.72),
      horizon: new THREE.Color(0.66, 0.77, 0.88),
      fogColor: new THREE.Color(0.66, 0.77, 0.88),
      fogDensity: BASE_DENSITY,
    };
    this.#hemi = new THREE.HemisphereLight(0xbcd4ee, 0x7a6e58, 1.15);
    this.#sun = new THREE.DirectionalLight(0xfff1dc, 3.1);
    this.#sun.castShadow = true;
    this.#sun.shadow.bias = -0.0004;
    this.#sun.shadow.normalBias = 0.6;
    this.#fog = new THREE.FogExp2(this.sky.fogColor.getHex(), BASE_DENSITY);
    this.#dome = makeDome(this.sky);
  }

  provide(ctx: Context): void {
    ctx.provide(SkyStateToken, this.sky);
  }

  init(ctx: Context): void {
    this.#scene = ctx.get(SceneToken);
    this.#camera = ctx.get(CameraToken);
    this.#settings = ctx.get(SettingsToken);
    this.#scene.add(this.#hemi, this.#sun, this.#sun.target, this.#dome);
    this.#scene.fog = this.#fog;
    this.#scene.background = this.sky.horizon.clone();
    this.#applyShadowSettings();
  }

  #applyShadowSettings(): void {
    const s = this.#settings.quality.shadows;
    this.#sun.castShadow = s.enabled;
    if (s.mapSize !== this.#shadowSize) {
      this.#shadowSize = s.mapSize;
      this.#sun.shadow.mapSize.set(s.mapSize, s.mapSize);
      this.#sun.shadow.map?.dispose();
      this.#sun.shadow.map = null;
    }
    const r = Math.min(160, s.distance * 0.5);
    const cam = this.#sun.shadow.camera;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = 1;
    cam.far = 1600;
    cam.updateProjectionMatrix();
  }

  update(): void {
    const c = this.#camera.position;
    if (this.#shadowSize !== this.#settings.quality.shadows.mapSize) this.#applyShadowSettings();
    // Sun shadow frustum follows the camera, snapped to shadow texels to avoid shimmering.
    const cam = this.#sun.shadow.camera;
    const texel = (cam.right - cam.left) / Math.max(1, this.#shadowSize);
    const tx = Math.round(c.x / texel) * texel, tz = Math.round(c.z / texel) * texel;
    const d = this.sky.sunDirection;
    this.#sun.target.position.set(tx, c.y - 20, tz);
    this.#sun.position.set(tx + d.x * 800, c.y - 20 + d.y * 800, tz + d.z * 800);
    this.#sun.target.updateMatrixWorld();
    // Haze thins with altitude above ~200 m.
    const alt = Math.max(0, c.y);
    const density = BASE_DENSITY * THREE.MathUtils.clamp(1.15 - alt / 3500, 0.12, 1);
    if (this.fogOverride) {
      this.#fog.color.copy(this.fogOverride.color);
      this.#fog.density = this.fogOverride.density;
      (this.#scene.background as THREE.Color).copy(this.fogOverride.color);
    } else {
      this.#fog.color.copy(this.sky.horizon);
      this.#fog.density = density;
      (this.#scene.background as THREE.Color).copy(this.sky.horizon);
    }
    this.sky.fogColor.copy(this.#fog.color);
    this.sky.fogDensity = this.#fog.density;
    this.#dome.position.copy(c);
    this.#dome.visible = !this.fogOverride;
  }

  dispose(): void {
    this.#scene.remove(this.#hemi, this.#sun, this.#sun.target, this.#dome);
    if (this.#scene.fog === this.#fog) this.#scene.fog = null;
    this.#dome.geometry.dispose();
    (this.#dome.material as THREE.Material).dispose();
    this.#sun.shadow.map?.dispose();
  }
}

/** Sky dome: zenith → horizon gradient, a soft sun disc and glow; drawn behind everything. */
function makeDome(sky: SkyState): THREE.Mesh {
  const geo = new THREE.SphereGeometry(20000, 32, 16);
  const mat = new THREE.ShaderMaterial({
    name: 'sky-dome',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: sky.zenith },
      uHorizon: { value: sky.horizon },
      uSunDir: { value: sky.sunDirection },
      uSunColor: { value: sky.sunColor },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
        // Below the horizon: the haze colour (the ocean covers it).
        if (d.y < 0.0) col = uHorizon;
        float s = max(dot(d, uSunDir), 0.0);
        col += uSunColor * (pow(s, 900.0) * 12.0 + pow(s, 24.0) * 0.18);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.name = 'sky-dome';
  m.frustumCulled = false;
  m.renderOrder = -1000;
  return m;
}
