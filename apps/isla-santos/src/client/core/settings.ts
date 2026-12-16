import { token } from './context';
import { touchFirstDevice } from './device';
import type { EventBus } from './events';

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';

/**
 * A quality profile is a budget, not a list of effects: every rendering and simulation
 * system reads the numbers it owns from here and scales itself. Values were chosen as
 * starting points and must be re-tuned from measured profiles (docs/PERFORMANCE.md).
 */
export interface QualityProfile {
  level: QualityLevel;
  /** Internal render resolution relative to the canvas size (upscaled by the AA pass). */
  renderScale: number;
  maxPixelRatio: number;
  shadows: { enabled: boolean; mapSize: number; cascades: number; distance: number };
  ambientOcclusion: 'off' | 'low' | 'high';
  bloom: boolean;
  antialias: 'off' | 'fxaa' | 'smaa';
  /** Max distance (m) at which full-detail world chunks are streamed in. */
  viewDistance: number;
  /** Multiplier on LOD switch distances (>1 keeps detail further away). */
  lodBias: number;
  /** 0..1 fraction of vegetation/prop instances drawn. */
  vegetationDensity: number;
  propDensity: number;
  pedestrianBudget: number;
  trafficBudget: number;
  anisotropy: number;
  reflections: 'off' | 'probe' | 'probe+ssr';
  volumetricClouds: boolean;
  waterQuality: 'low' | 'high';
}

export const QUALITY_PROFILES: Record<QualityLevel, QualityProfile> = {
  low: {
    level: 'low', renderScale: 0.75, maxPixelRatio: 1,
    shadows: { enabled: true, mapSize: 1024, cascades: 2, distance: 120 },
    ambientOcclusion: 'off', bloom: false, antialias: 'fxaa', viewDistance: 600, lodBias: 0.7,
    vegetationDensity: 0.35, propDensity: 0.4, pedestrianBudget: 30, trafficBudget: 20, anisotropy: 2,
    reflections: 'off', volumetricClouds: false, waterQuality: 'low',
  },
  medium: {
    level: 'medium', renderScale: 1, maxPixelRatio: 1,
    shadows: { enabled: true, mapSize: 2048, cascades: 3, distance: 220 },
    ambientOcclusion: 'low', bloom: true, antialias: 'smaa', viewDistance: 900, lodBias: 1,
    vegetationDensity: 0.6, propDensity: 0.7, pedestrianBudget: 60, trafficBudget: 40, anisotropy: 4,
    reflections: 'probe', volumetricClouds: false, waterQuality: 'high',
  },
  high: {
    level: 'high', renderScale: 1, maxPixelRatio: 1.5,
    shadows: { enabled: true, mapSize: 2048, cascades: 4, distance: 350 },
    ambientOcclusion: 'high', bloom: true, antialias: 'smaa', viewDistance: 1400, lodBias: 1.3,
    vegetationDensity: 0.85, propDensity: 1, pedestrianBudget: 100, trafficBudget: 60, anisotropy: 8,
    reflections: 'probe', volumetricClouds: true, waterQuality: 'high',
  },
  ultra: {
    level: 'ultra', renderScale: 1, maxPixelRatio: 2,
    shadows: { enabled: true, mapSize: 4096, cascades: 4, distance: 500 },
    ambientOcclusion: 'high', bloom: true, antialias: 'smaa', viewDistance: 2200, lodBias: 1.7,
    vegetationDensity: 1, propDensity: 1, pedestrianBudget: 160, trafficBudget: 90, anisotropy: 16,
    reflections: 'probe+ssr', volumetricClouds: true, waterQuality: 'high',
  },
};

export interface UserSettings {
  quality: QualityLevel;
  fov: number;
  mouseSensitivity: number;
  invertY: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  dialogueVolume: number;
  subtitles: boolean;
  showFps: boolean;
  /** Metric (km/h) or imperial (mph) HUD units. */
  units: 'metric' | 'imperial';
  cameraShake: number;
  motionBlur: boolean;
  /** How far a dragged finger turns the camera, as a multiple of the standard. */
  touchSensitivity: number;
  /** On-screen stick and buttons: shown when a finger is in use, always, or never. */
  touchControls: 'auto' | 'on' | 'off';
  /** On a touch screen held upright, turn the game a quarter turn so it is played sideways: on a phone only (auto), always, or never. */
  sideways: 'auto' | 'on' | 'off';
}

export const DEFAULT_SETTINGS: UserSettings = {
  quality: 'high',
  fov: 70,
  mouseSensitivity: 1,
  invertY: false,
  masterVolume: 0.8,
  musicVolume: 0.6,
  sfxVolume: 0.9,
  dialogueVolume: 1,
  subtitles: true,
  showFps: false,
  units: 'metric',
  cameraShake: 1,
  motionBlur: false,
  touchSensitivity: 1,
  touchControls: 'auto',
  sideways: 'auto',
};

const STORAGE_KEY = 'isla-santos.settings.v1';

/**
 * Screen pixels a level may draw. A phone has few CSS pixels and three device pixels to each:
 * drawn at CSS size the picture is soft, and drawing it sharper costs less than a desktop
 * window does. So on a phone or tablet a level may use more device pixels, up to this budget.
 */
const TOUCH_PIXEL_BUDGET: Record<QualityLevel, { ratio: number; pixels: number }> = {
  low: { ratio: 1.5, pixels: 1.0e6 },
  medium: { ratio: 2, pixels: 2.0e6 },
  high: { ratio: 2.5, pixels: 3.2e6 },
  ultra: { ratio: 3, pixels: 5.0e6 },
};

export class Settings {
  #values: UserSettings;
  #events: EventBus | null = null;
  readonly #touchFirst = touchFirstDevice();
  readonly #touchProfiles = new Map<QualityLevel, QualityProfile>();

  /** The defaults on this device: a phone or tablet starts one level lower. */
  static defaults(): UserSettings {
    return touchFirstDevice() ? { ...DEFAULT_SETTINGS, quality: 'medium' } : { ...DEFAULT_SETTINGS };
  }

  constructor() {
    this.#values = { ...Settings.defaults(), ...Settings.#load() };
    const q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '').get('quality');
    if (q && q in QUALITY_PROFILES) this.#values.quality = q as QualityLevel;
  }

  bindEvents(events: EventBus): void {
    this.#events = events;
  }

  get values(): Readonly<UserSettings> {
    return this.#values;
  }

  get quality(): QualityProfile {
    const base = QUALITY_PROFILES[this.#values.quality];
    if (!this.#touchFirst || typeof window === 'undefined') return base;
    let q = this.#touchProfiles.get(base.level);
    if (!q) this.#touchProfiles.set(base.level, (q = { ...base }));
    const budget = TOUCH_PIXEL_BUDGET[base.level];
    const css = Math.max(1, window.innerWidth * window.innerHeight);
    q.maxPixelRatio = Math.max(base.maxPixelRatio, Math.min(budget.ratio, Math.sqrt(budget.pixels / css)));
    return q;
  }

  set<K extends keyof UserSettings>(key: K, value: UserSettings[K]): void {
    if (this.#values[key] === value) return;
    this.#values[key] = value;
    this.#save();
    this.#events?.emit('settings:changed', { key });
  }

  reset(): void {
    this.#values = Settings.defaults();
    this.#save();
    this.#events?.emit('settings:changed', { key: '*' });
  }

  static #load(): Partial<UserSettings> {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Partial<UserSettings>) : {};
    } catch {
      return {};
    }
  }

  #save(): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(this.#values));
    } catch {
      /* storage full or disabled: settings stay in memory */
    }
  }
}

export const SettingsToken = token<Settings>('settings');
