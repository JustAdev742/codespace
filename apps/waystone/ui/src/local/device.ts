// What this browser can tell about the device: what kind it is, how many cores, how much
// memory (when it says), which WebAssembly build llama.cpp needs, and storage space.

import type { DeviceClass, Settings } from '../api/types';
import type { Budget } from './engine';

export interface DeviceInfo {
  os: string;
  osVersion: string;
  deviceClass: DeviceClass;
  /** navigator.hardwareConcurrency */
  cores: number;
  /** navigator.deviceMemory (Chromium only; rounded, at most 8). */
  deviceMemoryGb: number | null;
  /** Cross-origin isolated: SharedArrayBuffer and so several threads are available. */
  isolated: boolean;
  /** The browser lacks JSPI or relaxed SIMD, so llama.cpp runs its compat build (Safari does). */
  compat: boolean;
  webgpu: boolean;
  browser: string;
}

// (func (result v128) (i8x16.relaxed_swizzle (i8x16.splat (i32.const 0)) (i8x16.splat (i32.const 0))))
const RELAXED_SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11]);

function relaxedSimd(): boolean {
  try {
    return WebAssembly.validate(RELAXED_SIMD);
  } catch {
    return false;
  }
}

/** The same test wllama makes before choosing its build. */
export function needsCompatBuild(userAgent: string): boolean {
  const firefox = /Firefox\/[0-9.]+(?:\s|$)/.test(userAgent);
  const jspi = typeof WebAssembly !== 'undefined' && 'Suspending' in WebAssembly;
  return firefox ? !relaxedSimd() : !jspi || !relaxedSimd();
}

export function parseUserAgent(ua: string, maxTouchPoints = 0): Pick<DeviceInfo, 'os' | 'osVersion' | 'deviceClass' | 'browser'> {
  const version = (match: RegExpExecArray | null) => (match?.[1] ?? '').replace(/_/g, '.');
  const browser = /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  if (/iPhone|iPod/.test(ua)) return { os: 'iOS', osVersion: version(/OS (\d+[_.\d]*)/.exec(ua)), deviceClass: 'phone', browser };
  // iPadOS presents itself as a Mac; touch support gives it away.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return { os: 'iPadOS', osVersion: version(/(?:OS|Version\/) ?(\d+[_.\d]*)/.exec(ua)), deviceClass: 'tablet', browser };
  if (/Android/.test(ua)) return { os: 'Android', osVersion: version(/Android (\d+[.\d]*)/.exec(ua)), deviceClass: /Mobile/.test(ua) ? 'phone' : 'tablet', browser };
  if (/Macintosh/.test(ua)) return { os: 'macOS', osVersion: version(/Mac OS X (\d+[_.\d]*)/.exec(ua)), deviceClass: 'laptop', browser };
  if (/Windows/.test(ua)) return { os: 'Windows', osVersion: version(/Windows NT (\d+[.\d]*)/.exec(ua)), deviceClass: 'desktop', browser };
  if (/CrOS/.test(ua)) return { os: 'ChromeOS', osVersion: '', deviceClass: 'laptop', browser };
  if (/Linux/.test(ua)) return { os: 'Linux', osVersion: '', deviceClass: 'desktop', browser };
  return { os: 'Unknown', osVersion: '', deviceClass: 'desktop', browser };
}

export function detectDevice(): DeviceInfo {
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown };
  const ua = nav.userAgent ?? '';
  return {
    ...parseUserAgent(ua, nav.maxTouchPoints ?? 0),
    cores: nav.hardwareConcurrency || 1,
    deviceMemoryGb: typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : null,
    isolated: typeof crossOriginIsolated === 'boolean' ? crossOriginIsolated : false,
    compat: needsCompatBuild(ua),
    webgpu: !!nav.gpu,
  };
}

/** The most one WebAssembly instance of llama.cpp is given (wllama's own limit). */
export const WASM_MEMORY_MB = 3584;

const gbText = (mb: number) => `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB`;

/** How much memory a model may use in this browser tab. */
export function memoryBudget(device: DeviceInfo, settings: Pick<Settings, 'model_memory_mb'>): Budget {
  if (settings.model_memory_mb) {
    const mb = Math.min(settings.model_memory_mb, WASM_MEMORY_MB);
    return { mb, basis: `The model memory limit in Settings is ${gbText(mb)}.` };
  }
  if (device.deviceMemoryGb) {
    const mb = Math.min(WASM_MEMORY_MB, Math.floor((device.deviceMemoryGb * 1024) / 2));
    return { mb, basis: `This browser reports about ${device.deviceMemoryGb} GB of memory; a model may use ${gbText(mb)} of it.` };
  }
  if (device.deviceClass === 'phone' || device.deviceClass === 'tablet') {
    return { mb: 2048, basis: 'This browser does not say how much memory the device has, so Waystone allows a model about 2 GB.' };
  }
  return { mb: 3072, basis: 'This browser does not say how much memory the device has, so Waystone allows a model about 3 GB.' };
}

export async function storageEstimate(): Promise<{ quota: number | null; usage: number | null; persisted: boolean | null }> {
  try {
    const estimate = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null;
    return { quota: estimate.quota ?? null, usage: estimate.usage ?? null, persisted };
  } catch {
    return { quota: null, usage: null, persisted: null };
  }
}
