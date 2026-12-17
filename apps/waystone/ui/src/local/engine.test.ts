import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PHONE_MODELS, toWebCatalog, type CatalogModel, type WebCatalogModel } from './catalog';
import { memoryBudget, parseUserAgent, type DeviceInfo } from './device';
import { assess, chooseModel, contextFor, needMb } from './engine';
import { PHONE } from './fakes';
import type { InstalledModel } from './store';

// The real phone catalog, as the web build writes it.
const raw = JSON.parse(readFileSync(new URL('../../../models/catalog.json', import.meta.url), 'utf8')) as { version?: number; updated?: string; models: CatalogModel[] };
const catalog = toWebCatalog(raw);
const byId = (id: string): WebCatalogModel => catalog.models.find((m) => m.id === id)!;
const installed = (...ids: string[]): InstalledModel[] => ids.map((id) => ({ id, entry: byId(id), path: '', bytes: byId(id).file.bytes, sha256: byId(id).file.sha256, installed_at: 0 }));
const ALL = [...PHONE_MODELS];
const phoneBudget = memoryBudget(PHONE, { model_memory_mb: null });

describe('the web catalog', () => {
  it('offers the phone-sized models with the desktop catalog\u2019s pinned files and Hugging Face addresses', () => {
    expect(catalog.models.map((m) => m.id)).toEqual(ALL);
    for (const model of catalog.models) {
      const desktop = raw.models.find((m) => m.id === model.id)!;
      expect(model.file).toEqual(desktop.file);
      expect(model.url).toBe(`https://huggingface.co/${desktop.file.repo}/resolve/${desktop.file.revision}/${desktop.file.name}`);
      expect(model.file.bytes).toBeLessThan(1.5 * 1024 ** 3);
    }
  });
});

describe('memoryBudget', () => {
  const device = (patch: Partial<DeviceInfo>): DeviceInfo => ({ ...PHONE, ...patch });

  it('gives a phone that does not report its memory about 2 GB', () => {
    expect(phoneBudget).toEqual({ mb: 2048, basis: 'This browser does not say how much memory the device has, so Waystone allows a model about 2 GB.' });
    expect(memoryBudget(device({ deviceClass: 'desktop' }), { model_memory_mb: null }).mb).toBe(3072);
  });

  it('uses half of the reported memory, up to what one WebAssembly instance can hold', () => {
    expect(memoryBudget(device({ deviceMemoryGb: 4 }), { model_memory_mb: null }).mb).toBe(2048);
    expect(memoryBudget(device({ deviceMemoryGb: 8 }), { model_memory_mb: null }).mb).toBe(3584);
  });

  it('lets the setting decide when it is set', () => {
    expect(memoryBudget(device({ deviceMemoryGb: 8 }), { model_memory_mb: 1500 })).toEqual({ mb: 1500, basis: 'The model memory limit in Settings is 1.5 GB.' });
    expect(memoryBudget(PHONE, { model_memory_mb: 16_000 }).mb).toBe(3584);
  });
});

describe('assess and contextFor on a phone (2 GB)', () => {
  it('rates each phone model by the memory it needs', () => {
    expect(ALL.map((id) => [id, needMb(byId(id).file.bytes, byId(id).default_ctx, byId(id).kv_bytes_per_token), assess(byId(id), phoneBudget, false).fit])).toEqual([
      ['qwen3.5-0.8b-q4km', 806, 'good'],
      ['bonsai2-2b-q2', 868, 'good'],
      ['qwen3.5-2b-q4km', 1568, 'tight'],
      ['bonsai2-4b-q2', 1662, 'tight'],
    ]);
    expect(assess(byId('qwen3.5-2b-q4km'), phoneBudget, false).reason).toMatch(/^Needs about 1\.5 GB, which leaves little room\./);
    expect(assess(byId('qwen3.5-0.8b-q4km'), phoneBudget, true).fit).toBe('too_big');
    expect(assess(byId('qwen3.5-0.8b-q4km'), { mb: 700, basis: '' }, false).fit).toBe('too_big');
  });

  it('shortens the context window until the model fits, but never below 2048', () => {
    const pebble = byId('qwen3.5-2b-q4km');
    expect(contextFor(pebble, phoneBudget, null)).toBe(8192);
    expect(contextFor(pebble, { mb: 1500, basis: '' }, null)).toBe(2048);
    expect(contextFor(pebble, { mb: 1000, basis: '' }, null)).toBe(2048);
    expect(contextFor(pebble, phoneBudget, 32_768)).toBe(32_768);
    expect(contextFor(pebble, phoneBudget, 65_536)).toBe(32_768);
    expect(contextFor(pebble, phoneBudget, 1024)).toBe(2048);
  });
});

describe('chooseModel', () => {
  const crashed = new Set<string>();
  const pick = (mode: 'speed' | 'balanced' | 'max', ids = ALL, budget = phoneBudget, pinned: string | null = null, broken = crashed) => {
    const choice = chooseModel(installed(...ids), budget, mode, pinned, broken);
    if ('error' in choice) throw new Error(choice.error);
    return choice;
  };

  it('takes the smallest for speed, the largest that fits comfortably for balanced, and the largest that fits for max', () => {
    expect(pick('speed').model.id).toBe('qwen3.5-0.8b-q4km');
    expect(pick('balanced').model.id).toBe('bonsai2-2b-q2');
    const max = pick('max');
    expect(max.model.id).toBe('qwen3.5-2b-q4km');
    expect(max.notes).toEqual(['Max mode uses the largest installed model that fits in memory.', "Pebble only just fits in this browser's memory."]);
  });

  it('says when a model is the only one installed', () => {
    expect(pick('balanced', ['qwen3.5-0.8b-q4km']).notes).toEqual(['Pebble Lite is the only model installed on this device.']);
  });

  it('passes over a model that crashed the page, and says so', () => {
    const choice = pick('max', ALL, phoneBudget, null, new Set(['qwen3.5-2b-q4km']));
    expect(choice.model.id).toBe('bonsai2-4b-q2');
    expect(choice.notes).toContain('Pebble is installed but does not fit in memory here.');
  });

  it('honours a pinned model', () => {
    const choice = pick('speed', ALL, phoneBudget, 'bonsai2-4b-q2');
    expect(choice.model.id).toBe('bonsai2-4b-q2');
    expect(choice.notes).toEqual(['Cobble Ternary answered because this conversation is pinned to it.']);
    expect(chooseModel(installed('qwen3.5-0.8b-q4km'), phoneBudget, 'speed', 'bonsai2-4b-q2', crashed)).toEqual({
      error: 'The model this conversation is pinned to (bonsai2-4b-q2) is not installed on this device. Install it again or unpin it.',
    });
  });

  it('explains when nothing is installed or nothing fits', () => {
    expect(chooseModel([], phoneBudget, 'balanced', null, crashed)).toEqual({ error: 'No model is installed on this device yet. Open Models and install one first.' });
    expect(chooseModel(installed(...ALL), { mb: 600, basis: 'The model memory limit in Settings is 0.6 GB.' }, 'balanced', null, crashed)).toEqual({
      error: "none of the installed models fits in this browser's memory (the smallest, Pebble Lite, needs about 0.8 GB; the model memory limit in Settings is 0.6 GB). Install a smaller model.",
    });
  });
});

describe('parseUserAgent', () => {
  it('recognises an iPhone in Safari, including the iPhone 14 Pro on iOS 18', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
    expect(parseUserAgent(ua)).toEqual({ os: 'iOS', osVersion: '18.2', deviceClass: 'phone', browser: 'Safari' });
  });

  it('recognises an iPad that presents itself as a Mac, Android phones and desktops', () => {
    const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
    expect(parseUserAgent(ipad, 5)).toMatchObject({ os: 'iPadOS', deviceClass: 'tablet' });
    expect(parseUserAgent(ipad, 0)).toMatchObject({ os: 'macOS', deviceClass: 'laptop' });
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36')).toEqual({ os: 'Android', osVersion: '15', deviceClass: 'phone', browser: 'Chrome' });
    expect(parseUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0 Safari/537.36')).toMatchObject({ os: 'Linux', deviceClass: 'desktop' });
  });
});
