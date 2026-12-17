/**
 * The atmosphere system: the game clock and everything in the picture that follows from it.
 * Each frame, after the camera has been placed and before the frame is drawn:
 *
 *   clock (engine.simTime) → sky model (sky/skyModel.ts: lookup table, light, fog air, exposure)
 *     → lookup texture      (when the table changed: a few times a second at most)
 *     → sky dome uniforms   (sun, moon, stars, clouds)
 *     → fog data            (fog.ts: every material's aerial perspective)
 *     → key light + shadow  (lightRig.ts: sun or moon)
 *     → scene.environment   (skyEnvironment.ts: refreshed over several frames when the sky has changed)
 *     → renderer.toneMappingExposure (eye adaptation, smoothed in real time)
 *
 * It provides GameClockToken, EnvironmentToken and AtmosphereToken, and the debug commands
 * setTime, setTimeSpeed, environmentState, atmosphereTune and atmosphereShow (switch the dome,
 * fog, shadows, fill light, key light or environment map off and on). It knows nothing about the island:
 * the ground height under the camera and the city whose lights glow at night come in as options.
 */
import * as THREE from 'three';
import type { BootOptions } from '../../boot';
import { token, type Context } from '../../core/context';
import { EnvironmentToken, GameClockToken, type EnvironmentApi, type GameClockApi, type Vec3Like } from '../../core/contracts';
import { registerDebug } from '../../core/debug';
import { Phase, type Engine, type System } from '../../core/engine';
import type { Profiler } from '../../core/profiler';
import { SettingsToken, type Settings } from '../../core/settings';
import { CameraToken, RendererToken, SceneToken } from '../renderer';
import { EYE_ALT, type RGB } from '../sky/atmosphere';
import { DEFAULT_START_HOUR, formatHours, GameClock, type ClockState } from '../sky/clock';
import { DEFAULT_TUNING, luminance, SkyModel, type SkyTuning } from '../sky/skyModel';
import { createAtmosphereFog, FOG_HEIGHTS, installFogChunks, writeFogLayers, writeFogRings, writeFogUnderwater, writeStreetLight } from './fog';
import { LightRig } from './lightRig';
import { makeNoiseTexture } from './noise';
import { SkyDome } from './skyDome';
import { SkyEnvironment } from './skyEnvironment';
import { installToneMapping } from './tonemap';
import { createLutTexture, createSkyUniforms, CIRRUS_TILE, CUMULUS_HEIGHT, CIRRUS_HEIGHT, CUMULUS_TILE, skyCloudsGlsl, skyCommonGlsl, writeLutTexture, type SkyUniforms } from './skyShader';

export interface AtmosphereOptions {
  /** Ground height (metres) under a point: the shadowed square sits on it. Flat ground at 0 without it. */
  groundHeight?: (x: number, z: number) => number;
  /** A city whose lights glow in the night sky: centre, radius of the built-up area (metres), strength 0–1. */
  cityGlow?: { x: number; z: number; radius: number; strength?: number };
  /** Clock at the start when the query string has no `time` / `timeSpeed`. */
  startHour?: number;
  timeSpeed?: number;
  /** Seed of the cloud noise. */
  seed?: number;
  /** Changes to the sky's tuning (see SkyTuning). */
  tuning?: Partial<SkyTuning>;
}

/** What the next stage (weather) drives. */
export interface CloudState {
  /** Share of the sky under cumulus, 0–1, and how dense (dark underneath) they are, 0–1. */
  cover: number;
  density: number;
  /** Share of the sky under high cirrus, 0–1, and its opacity. */
  cirrus: number;
  cirrusOpacity: number;
}

/** What other world systems (water, facades) read from the atmosphere. */
export interface AtmosphereApi {
  readonly clock: GameClock;
  readonly model: SkyModel;
  /** Uniform objects of the sky (lookup texture, sun and moon directions): spread into a ShaderMaterial's uniforms. */
  readonly skyUniforms: SkyUniforms;
  /** GLSL declaring those uniforms and `vec3 islaSky( vec3 dir )`. */
  readonly skyGlsl: string;
  /** GLSL for `vec3 islaClouds( vec3 dir, vec3 behind, vec3 cameraPosition )` (the cheap variant), to follow skyGlsl. */
  readonly cloudGlsl: string;
  readonly clouds: CloudState;
  /** Wind over the ground, m/s. */
  readonly wind: { x: number; z: number };
  /** Light on level ground from the sun or moon and the sky: rgb irradiance. Refreshed each frame. */
  readonly groundLight: THREE.Vector3;
  /** 0 by day, 1 at night. */
  night(): number;
  /** Under-water fog on (colour as reflectance of the water, extinction per metre) or off (null). */
  setUnderwater(color: THREE.Color | null, density?: number): void;
  getState(): AtmosphereState;
  setState(state: Partial<AtmosphereState> | null | undefined): void;
}
export const AtmosphereToken = token<AtmosphereApi>('atmosphere');

/** What a save game keeps. */
export interface AtmosphereState extends ClockState {
  /** Weather held by a mission, or null (the next stage's forecast). */
  weather: string | null;
}

/** Sun disc radiance relative to the sun's irradiance on the ground: bright enough to bloom, not so bright that a red sunset sun turns white. */
const SUN_DISC_GAIN = 42;
/** Seconds for the exposure to cover most of a change. */
const EXPOSURE_TIME = 1.6;
/** Mean reflectance of the ground the sky is reflected over. */
const GROUND_ALBEDO: RGB = [0.2, 0.185, 0.16];
/**
 * Everything melts into the horizon's colour between these shares of the camera's far distance:
 * complete well inside the far plane and inside the rim of the ocean disc (23 km), so neither shows.
 */
const FAR_MELT_START = 0.68;
const FAR_MELT_END = 0.93;
/** Clouds move this much faster than the wind at the ground. */
const WIND_ALOFT = 4;
/** Share of the city's street-level light outside the built-up area (roads, villages, the port). */
const STREET_LIGHT_OUTSIDE = 0.15;

export class AtmosphereSystem implements System, AtmosphereApi {
  readonly name = 'atmosphere';
  readonly phase = Phase.Camera + 60;
  readonly clock: GameClock;
  readonly model: SkyModel;
  readonly skyUniforms: SkyUniforms = createSkyUniforms();
  readonly skyGlsl: string;
  readonly cloudGlsl = skyCloudsGlsl(0);
  readonly clouds: CloudState = { cover: 0.34, density: 0.62, cirrus: 0.42, cirrusOpacity: 0.5 };
  readonly wind = { x: 2.8, z: -1.1 };
  readonly groundLight = this.skyUniforms.uGroundLight.value;
  readonly rig = new LightRig();
  readonly fog = createAtmosphereFog();
  /** Multiplies the adapted exposure (photo mode, tuning). */
  exposureBias = 1;
  exposure = 1;

  readonly #engine: Engine;
  readonly #options: AtmosphereOptions;
  #renderer!: THREE.WebGLRenderer;
  #scene!: THREE.Scene;
  #camera!: THREE.PerspectiveCamera;
  #settings!: Settings;
  #profiler!: Profiler;
  #dome!: SkyDome;
  #env!: SkyEnvironment;
  #lut!: { texture: THREE.DataTexture; data: Uint16Array };
  #noise!: THREE.DataTexture;
  #lastSim = -1;
  #lutSeen = -1;
  #lastReal = -1;
  #heldWeather: string | null = null;
  #underwater: THREE.Color | null = null;
  #underwaterDensity = 0;
  #started = false;
  /** State of the sky when the environment map was last refreshed. */
  #envAmbient = 1;
  #envSunX = 0;
  #envSunY = 1;
  #envSunZ = 0;
  #envKey = 0;
  #envAt = 0;
  #envIntensity = 1;
  #forceRefresh = true;
  #offSettings: (() => void) | null = null;
  #prevToneMapping: THREE.ToneMapping = THREE.AgXToneMapping;
  readonly #lightDir: Vec3Like = { x: 0, y: 1, z: 0 };
  readonly #tmp: RGB = [0, 0, 0];
  readonly #tmp2: RGB = [0, 0, 0];
  readonly #cloudOffset = [0, 0, 0, 0];

  constructor(boot: BootOptions, options: AtmosphereOptions = {}) {
    this.#engine = boot.engine;
    this.#options = options;
    const hour = Number(boot.params.get('time'));
    const speed = Number(boot.params.get('timeSpeed'));
    this.clock = new GameClock(
      boot.params.has('time') && Number.isFinite(hour) ? hour : (options.startHour ?? DEFAULT_START_HOUR),
      1,
      boot.params.has('timeSpeed') && Number.isFinite(speed) ? speed : (options.timeSpeed ?? 1),
    );
    this.model = new SkyModel({ ...DEFAULT_TUNING, ...options.tuning });
    installFogChunks(this.model.tuning.mieG);
    installToneMapping();
    this.skyGlsl = skyCommonGlsl(this.model.tuning.mieG);
  }

  /** Publish the services; call before engine.init so every system finds them. */
  provide(ctx: Context): void {
    const clock: GameClockApi = {
      timeOfDay: () => this.clock.hours,
      day: () => this.clock.day,
      // Clear skies until the weather stage; a held weather is remembered for it.
      weather: () => 'clear',
      setTimeOfDay: (hours) => this.clock.skipTo(hours),
      setClock: (hours, day) => this.clock.set(hours, day),
      setWeather: (id) => {
        this.#heldWeather = id;
      },
      hoursPerSecond: () => this.clock.hoursPerSecond,
    };
    const environment: EnvironmentApi = {
      night: () => this.model.frame.night,
      wetness: () => 0,
      rain: () => 0,
      visibility: () => this.model.visibility(this.#camera ? this.#camera.position.y : 0),
      lightDirection: () => this.#lightDir,
      wind: () => this.wind,
    };
    ctx.provide(GameClockToken, clock);
    ctx.provide(EnvironmentToken, environment);
    ctx.provide(AtmosphereToken, this);
  }

  init(ctx: Context): void {
    this.#renderer = ctx.get(RendererToken);
    this.#scene = ctx.get(SceneToken);
    this.#camera = ctx.get(CameraToken);
    this.#settings = ctx.get(SettingsToken);
    this.#profiler = this.#engine.profiler;

    this.#lut = createLutTexture();
    this.#noise = makeNoiseTexture(this.#options.seed ?? 20231);
    this.skyUniforms.uSkyLut.value = this.#lut.texture;
    this.skyUniforms.uSkyNoise.value = this.#noise;
    this.#noise.anisotropy = Math.min(4, this.#settings.quality.anisotropy);

    this.#dome = this.#makeDome();
    this.#env = new SkyEnvironment(this.#renderer, this.skyUniforms, this.model.tuning.mieG, 64);
    this.#scene.add(this.#dome.mesh, this.rig.light, this.rig.light.target, this.rig.fill);
    this.#scene.fog = this.fog;
    this.#scene.background = null;
    this.#scene.environment = this.#env.texture;
    // The picture's tone curve (tonemap.ts) in place of Three's flat base AgX.
    this.#prevToneMapping = this.#renderer.toneMapping;
    this.#renderer.toneMapping = THREE.CustomToneMapping;
    this.#applyQuality();
    this.#offSettings = this.#engine.events.on('settings:changed', ({ key }) => {
      if (key === 'quality' || key === '*') this.#applyQuality();
    });

    registerDebug('setTime', (hours: number, day?: number) => {
      this.clock.set(Number(hours), day === undefined ? undefined : Number(day));
      return this.clock.getState();
    });
    registerDebug('setTimeSpeed', (multiplier: number) => {
      this.clock.speed = Number(multiplier);
      return this.clock.speed;
    });
    registerDebug('environmentState', () => this.describe());
    registerDebug('atmosphereTune', (values: Record<string, unknown>) => this.tune(values));
    // Switch parts of the picture off to see what each contributes: dome, fog, shadows, fill.
    registerDebug('atmosphereShow', (part: string, on = true) => {
      const show = !!on;
      if (part === 'dome') this.#dome.mesh.visible = show;
      else if (part === 'fog') this.#scene.fog = show ? this.fog : null;
      else if (part === 'shadows') this.rig.light.castShadow = show && this.#settings.quality.shadows.enabled;
      else if (part === 'fill') this.rig.fill.visible = show;
      else if (part === 'key') this.rig.light.visible = show;
      else if (part === 'environment') this.#scene.environment = show ? this.#env.texture : null;
      else throw new Error(`[atmosphere] unknown part: ${part}`);
      return { part, on: show };
    });
    this.#started = true;
  }

  #applyQuality(): void {
    const q = this.#settings.quality;
    this.rig.configure(q.shadows.mapSize, q.shadows.distance, q.shadows.enabled);
    if (this.#dome && (this.#dome.mesh.userData.detail as number | undefined) !== this.#cloudDetail()) {
      const old = this.#dome;
      this.#dome = this.#makeDome();
      this.#scene.add(this.#dome.mesh);
      old.dispose();
    }
  }

  /** The cloud variant the dome draws at the current quality (skyCloudsGlsl). */
  #cloudDetail(): 0 | 1 | 2 {
    const q = this.#settings.quality;
    return q.level === 'low' ? 0 : q.volumetricClouds ? 2 : 1;
  }

  #makeDome(): SkyDome {
    const detail = this.#cloudDetail();
    const dome = new SkyDome(this.skyUniforms, this.model.tuning.mieG, detail);
    dome.mesh.userData.detail = detail;
    return dome;
  }

  night(): number {
    return this.model.frame.night;
  }

  setUnderwater(color: THREE.Color | null, density = 0.045): void {
    this.#underwater = color;
    this.#underwaterDensity = density;
  }

  getState(): AtmosphereState {
    return { ...this.clock.getState(), weather: this.#heldWeather };
  }

  setState(state: Partial<AtmosphereState> | null | undefined): void {
    if (!state) return;
    this.clock.setState(state);
    if (state.weather === null || typeof state.weather === 'string') this.#heldWeather = state.weather;
  }

  update(): void {
    // The clock runs on simulated time: it stops with the game and follows slow motion.
    const sim = this.#engine.simTime;
    if (this.#lastSim >= 0 && sim > this.#lastSim) {
      const dt = sim - this.#lastSim;
      this.clock.advance(dt);
      // Clouds drift with the wind, faster aloft.
      const o = this.#cloudOffset;
      o[0] = wrap01(o[0]! - (this.wind.x * WIND_ALOFT * dt) / CUMULUS_TILE);
      o[1] = wrap01(o[1]! - (this.wind.z * WIND_ALOFT * dt) / CUMULUS_TILE);
      o[2] = wrap01(o[2]! - (this.wind.x * WIND_ALOFT * 2.2 * dt) / CIRRUS_TILE);
      o[3] = wrap01(o[3]! - (this.wind.z * WIND_ALOFT * 2.2 * dt) / CIRRUS_TILE);
    }
    this.#lastSim = sim;
  }

  lateUpdate(): void {
    if (!this.#started) return;
    const model = this.model, clock = this.clock, f = model.frame, u = this.skyUniforms;
    const camera = this.#camera;
    const now = performance.now();
    const realDt = this.#lastReal < 0 ? 0 : Math.min(0.5, (now - this.#lastReal) / 1000);
    this.#lastReal = now;

    const running = this.#engine.paused ? 0 : this.#engine.timeScale;
    model.update(clock.hours, clock.day, clock.hoursPerSecond * running);
    const jumped = model.jumped || this.#forceRefresh;

    if (model.lutVersion !== this.#lutSeen) {
      this.#lutSeen = model.lutVersion;
      writeLutTexture(model.lut, this.#lut.data, this.#lut.texture);
      writeFogRings({ ringA: model.ringS, ringM: model.ringM, ringB: model.ringB, ringBHaze: model.ringBHaze });
    }

    // Sun, moon, stars.
    u.uSunDir.value.set(f.sunDir[0], f.sunDir[1], f.sunDir[2]);
    u.uMoonDir.value.set(f.moonDir[0], f.moonDir[1], f.moonDir[2]);
    u.uSunDisc.value.set(f.sunLight[0] * SUN_DISC_GAIN, f.sunLight[1] * SUN_DISC_GAIN, f.sunLight[2] * SUN_DISC_GAIN);
    const t = this.#tmp, t2 = this.#tmp2;
    model.atmosphere.sunTransmittance(EYE_ALT, f.moonDir[1], t);
    // The moon's face keeps its real brightness: a pale ghost by day, the brightest thing at night.
    const moonGlow = 0.2 + 1.5 * f.night;
    u.uMoonDisc.value.set(t[0] * moonGlow, t[1] * 0.97 * moonGlow, t[2] * 0.9 * moonGlow);
    u.uStarMatrix.value.fromArray(f.starMatrix);
    // A bright moon washes the faint stars out.
    u.uStars.value = f.stars * (1 - 0.45 * f.moonPhase * Math.max(0, Math.min(1, f.moonDir[1] * 4)));
    u.uSkyTime.value = (this.#engine.simTime % 3600) + 1;

    // Clouds: lit by the sun at their own height (still lit after sunset on the ground) or the moon.
    const c = this.clouds;
    u.uCloud.value.set(c.cover, c.density, c.cirrus, c.cirrusOpacity);
    const o = this.#cloudOffset;
    u.uCloudOffset.value.set(o[0]!, o[1]!, o[2]!, o[3]!);
    model.sunLightAt(CUMULUS_HEIGHT / 1000, t);
    model.sunLightAt(CIRRUS_HEIGHT / 1000, t2);
    const ws = luminance(t[0], t[1], t[2]), wm = luminance(f.moonLight[0], f.moonLight[1], f.moonLight[2]);
    u.uCloudLightLow.value.set(t[0] + f.moonLight[0], t[1] + f.moonLight[1], t[2] + f.moonLight[2]);
    u.uCloudLightHigh.value.set(t2[0] + f.moonLight[0], t2[1] + f.moonLight[1], t2[2] + f.moonLight[2]);
    const wsum = ws + wm;
    if (wsum > 1e-7) {
      u.uCloudLightDir.value
        .set((f.sunDir[0] * ws + f.moonDir[0] * wm) / wsum, Math.max(0.04, (f.sunDir[1] * ws + f.moonDir[1] * wm) / wsum), (f.sunDir[2] * ws + f.moonDir[2] * wm) / wsum)
        .normalize();
    }
    u.uCloudAmbient.value.set(model.skyMean[0], model.skyMean[1], model.skyMean[2]);

    // Light on the clouds from below: the lit ground by day, the city at night.
    const ce = model.skyIrradiance, cf = model.fillUp, lift = 0.018 * Math.max(0, f.keyDir[1]);
    const glow = u.uCloudGlow.value.set(
      f.keyLight[0] * lift + (ce[0] + cf[0]) * 0.018,
      f.keyLight[1] * lift + (ce[1] + cf[1]) * 0.018,
      f.keyLight[2] * lift + (ce[2] + cf[2]) * 0.018,
    );
    // The city's glow in the night sky, by where the camera is.
    const city = this.#options.cityGlow;
    if (city) {
      const dx = city.x - camera.position.x, dz = city.z - camera.position.z;
      const dist = Math.hypot(dx, dz);
      const inTown = 1 - smooth(city.radius * 0.6, city.radius * 2.5, dist);
      const strength = (city.strength ?? 1) * f.night * (0.18 + 0.82 / (1 + (dist / (city.radius * 2)) ** 2));
      u.uCityGlow.value.set(dist > 1 ? dx / dist : 1, dist > 1 ? dz / dist : 0, strength * 0.02, inTown);
      const g = strength * 0.012 * (0.3 + 0.7 * inTown);
      glow.set(glow.x + u.uCityColor.value.x * g, glow.y + u.uCityColor.value.y * g, glow.z + u.uCityColor.value.z * g);
    }

    // The key light and its shadow.
    const ground = this.#options.groundHeight ? this.#options.groundHeight(camera.position.x, camera.position.z) : 0;
    this.rig.update(camera, f.keyDir, f.keyLight, Number.isFinite(ground) ? ground : 0);
    this.#lightDir.x = f.keyDir[0];
    this.#lightDir.y = f.keyDir[1];
    this.#lightDir.z = f.keyDir[2];
    u.uKeyDir.value.set(f.keyDir[0], f.keyDir[1], f.keyDir[2]);
    u.uKeyLight.value.set(f.keyLight[0], f.keyLight[1], f.keyLight[2]);
    // Ambient light that is not the sky's own: bounce light and the city's light.
    const fu = model.fillUp;
    this.rig.setFill(fu, model.fillDown);
    const up = Math.max(0, f.keyDir[1]);
    const e = model.skyIrradiance;
    this.groundLight.set(f.keyLight[0] * up + e[0] + fu[0], f.keyLight[1] * up + e[1] + fu[1], f.keyLight[2] * up + e[2] + fu[2]);

    // The city's light at street level (lamps and shopfronts added up), around the camera's street.
    const sl = model.streetLight, groundY = Number.isFinite(ground) ? ground : 0;
    if (city) writeStreetLight(sl[0], sl[1], sl[2], groundY, city.x, city.z, city.radius, STREET_LIGHT_OUTSIDE);
    else writeStreetLight(0, 0, 0, groundY, 0, 0, 1, 0);

    // Fog.
    writeFogLayers(model.fogBeta, camera.position.y, f.sunDir[0], f.sunDir[1], f.sunDir[2], camera.far * FAR_MELT_START, camera.far * FAR_MELT_END);
    const uw = u.uUnderwater.value;
    if (this.#underwater) {
      // Under water the light is what reaches the surface, tinted by the water.
      const k = Math.max(0.004, luminance(this.groundLight.x, this.groundLight.y, this.groundLight.z) / Math.PI);
      uw.set(this.#underwater.r * k, this.#underwater.g * k, this.#underwater.b * k, 1);
      writeFogUnderwater(true, uw.x, uw.y, uw.z, this.#underwaterDensity);
    } else {
      uw.w = 0;
      writeFogUnderwater(false);
    }

    // Exposure: follow the model's target smoothly in real time; jump with the clock.
    const target = model.exposureTarget;
    if (jumped || realDt <= 0) this.exposure = target;
    else this.exposure += (target - this.exposure) * (1 - Math.exp(-realDt / EXPOSURE_TIME));
    this.#renderer.toneMappingExposure = this.exposure * this.exposureBias;

    this.#dome.setView(camera, this.#renderer.domElement.height);
    this.#refreshEnvironment(jumped, now);
    this.#forceRefresh = false;

    const p = this.#profiler;
    p.setCounter('atmo.bakeMs', model.lastWorkMs);
    p.setCounter('atmo.keyframeMs', model.keyframeMs);
    p.setCounter('atmo.keyframes', model.keyframes);
    p.setCounter('atmo.envMs', this.#env.lastMs);
    p.setCounter('atmo.envRefreshes', this.#env.refreshes);
  }

  /** Keep scene.environment in step with the sky: a refresh over several frames when it has changed enough. */
  #refreshEnvironment(jumped: boolean, now: number): void {
    const model = this.model, f = model.frame, env = this.#env;
    const e = model.skyIrradiance;
    const ambient = luminance(e[0], e[1], e[2]);
    const key = luminance(f.keyLight[0], f.keyLight[1], f.keyLight[2]) * Math.max(0, f.keyDir[1]);

    // A clock jump starts over from the new sky even while a refresh is running (and finishes it below).
    if (!env.busy || jumped) {
      const sunMoved = f.sunDir[0] * this.#envSunX + f.sunDir[1] * this.#envSunY + f.sunDir[2] * this.#envSunZ < 0.99966; // 1.5°
      const lightChanged = Math.abs(ambient - this.#envAmbient) > 0.04 * this.#envAmbient || Math.abs(key - this.#envKey) > 0.05 * Math.max(this.#envKey, 0.02);
      // Clouds drift even when the light holds still.
      const stale = now - this.#envAt > 12000;
      if (jumped || lightChanged || (sunMoved && f.sunDir[1] > -0.3) || stale) {
        // The ground half: what the sun or moon and the sky put on level ground, reflected.
        const g = this.groundLight;
        env.ground.set((GROUND_ALBEDO[0] * g.x) / Math.PI, (GROUND_ALBEDO[1] * g.y) / Math.PI, (GROUND_ALBEDO[2] * g.z) / Math.PI);
        env.camera.copy(this.#camera.position);
        env.request(jumped);
        this.#envSunX = f.sunDir[0];
        this.#envSunY = f.sunDir[1];
        this.#envSunZ = f.sunDir[2];
        this.#envKey = key;
        this.#pendingAmbient = ambient;
      }
    }
    if (env.busy && env.work(jumped)) {
      this.#envAmbient = this.#pendingAmbient;
      this.#envAt = now;
    }
    // Between refreshes the light keeps changing: scale the map instead of redrawing it.
    this.#envIntensity = this.#envAmbient > 1e-6 ? Math.min(2, Math.max(0.5, ambient / this.#envAmbient)) : 1;
    this.#scene.environmentIntensity = this.#envIntensity;
  }
  #pendingAmbient = 1;

  /** Live tuning from the console: sky tuning fields, cloud fields, exposureBias. Returns what was applied. */
  tune(values: Record<string, unknown>): Record<string, unknown> {
    const applied: Record<string, unknown> = {};
    const tuning = this.model.tuning as unknown as Record<string, unknown>;
    const clouds = this.clouds as unknown as Record<string, unknown>;
    let rebuildAir = false, invalidate = false;
    for (const [key, value] of Object.entries(values ?? {})) {
      if (key === 'exposureBias' && typeof value === 'number') {
        this.exposureBias = value;
        applied[key] = value;
      } else if (key in clouds && typeof value === 'number') {
        clouds[key] = value;
        applied[key] = value;
      } else if (key === 'haze' || key === 'ozone' || key === 'albedo') {
        (this.model.tuning.air as unknown as Record<string, unknown>)[key] = value;
        rebuildAir = invalidate = true;
        applied[key] = value;
      } else if (key in tuning && key !== 'air') {
        tuning[key] = value;
        invalidate = true;
        applied[key] = value;
      }
    }
    if (invalidate) this.model.invalidate(rebuildAir);
    this.#forceRefresh = true;
    return applied;
  }

  /** Everything the atmosphere is doing, as plain numbers (debug command environmentState). */
  describe(): Record<string, unknown> {
    const m = this.model, f = m.frame, deg = 180 / Math.PI;
    const r3 = (v: ArrayLike<number>): number[] => [round(v[0]!), round(v[1]!), round(v[2]!)];
    const light = this.rig.light;
    return {
      time: this.clock.hours,
      clock: formatHours(this.clock.hours),
      day: this.clock.day,
      speed: this.clock.speed,
      hoursPerSecond: this.clock.hoursPerSecond,
      weather: 'clear',
      sun: { elevation: round(f.sunElevation * deg), azimuth: round(f.sunAzimuth * deg), light: r3(f.sunLight) },
      moon: { elevation: round(f.moonElevation * deg), azimuth: round(f.moonAzimuth * deg), phase: round(f.moonPhase), light: r3(f.moonLight) },
      night: round(f.night),
      dark: round(f.dark),
      stars: round(this.skyUniforms.uStars.value),
      exposure: round(this.exposure * this.exposureBias),
      exposureTarget: round(m.exposureTarget),
      keyLight: {
        isMoon: f.keyIsMoon,
        direction: r3(f.keyDir),
        color: [round(light.color.r), round(light.color.g), round(light.color.b)],
        intensity: round(light.intensity),
        shadowRadius: round(this.rig.radius),
        shadowTexel: round(this.rig.texel),
      },
      ambient: { skyIrradiance: r3(m.skyIrradiance), zenith: r3(m.zenith), horizon: r3(m.horizon), fillUp: r3(m.fillUp), fillDown: r3(m.fillDown), streetLight: r3(m.streetLight), groundLight: r3(this.groundLight.toArray()), environmentIntensity: round(this.#envIntensity) },
      fog: {
        visibility: Math.round(m.visibility(this.#camera.position.y)),
        heights: [...FOG_HEIGHTS],
        rayleigh: [m.fogBeta[0]!, m.fogBeta[1]!, m.fogBeta[2]!],
        haze: m.fogBeta[4]!,
        mist: m.fogBeta[7]!,
        underwater: this.#underwater !== null,
      },
      clouds: { ...this.clouds },
      wind: { ...this.wind },
      cost: { keyframes: m.keyframes, keyframeMs: round(m.keyframeMs), bakeMsThisFrame: round(m.lastWorkMs), envRefreshes: this.#env.refreshes, envRefreshMs: round(this.#env.lastMs), envSteps: this.#env.steps },
    };
  }

  dispose(): void {
    this.#offSettings?.();
    if (!this.#started) return;
    this.#dome.dispose();
    this.#env.dispose();
    this.rig.dispose();
    this.#lut.texture.dispose();
    this.#noise.dispose();
    this.#renderer.toneMapping = this.#prevToneMapping;
    if (this.#scene.fog === this.fog) this.#scene.fog = null;
    if (this.#scene.environment === this.#env.texture) this.#scene.environment = null;
  }
}

function wrap01(x: number): number {
  return x - Math.floor(x);
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function round(x: number): number {
  return Math.round(x * 10000) / 10000;
}
