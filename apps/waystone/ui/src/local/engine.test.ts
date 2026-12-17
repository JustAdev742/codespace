import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXPERIMENTAL_MODELS, PHONE_MODELS, downloadsOf, parseWebCatalog, toWebCatalog, type CatalogModel, type WebCatalogModel } from './catalog';
import { memoryBudget, parseUserAgent, type DeviceInfo } from './device';
import { assess, chooseModel, contextFor, memoryMb, needMb } from './engine';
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
    expect(catalog.models.map((m) => m.id)).toEqual([...ALL, ...EXPERIMENTAL_MODELS.map((m) => m.id)]);
    for (const model of catalog.models.filter((m) => !m.experimental)) {
      const desktop = raw.models.find((m) => m.id === model.id)!;
      expect(model.file).toEqual(desktop.file);
      expect(model.url).toBe(`https://huggingface.co/${desktop.file.repo}/resolve/${desktop.file.revision}/${desktop.file.name}`);
      expect(model.file.bytes).toBeLessThan(1.5 * 1024 ** 3);
    }
  });
});

describe('the experimental model in parts', () => {
  const qwen4 = byId('qwen4-35b-a3b-iq2xxs');

  it('downloads both files from the pinned commit, each with its own size and SHA-256', () => {
    const downloads = downloadsOf(qwen4);
    expect(downloads.map((d) => d.url)).toEqual([
      'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ2_XXS/Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf',
      'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ2_XXS/Qwen4-35B-A3B-UD-IQ2_XXS-00002-of-00002.gguf',
    ]);
    expect(qwen4.file.bytes).toBe(23396782368);
    expect(downloads.map((d) => d.file.sha256)).toEqual(['a3279790ac5ed52479275f9d7877f473f98261620541184d51a46d4414e2cc3b', '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4']);
    expect(qwen4).toMatchObject({ engine: 'pager', experimental: true, memory_mb: 1404 });
    // A single-file model downloads from its one address.
    expect(downloadsOf(byId('bonsai2-2b-q2')).map((d) => d.url)).toEqual([byId('bonsai2-2b-q2').url]);
  });

  it('survives the catalog check at run time, which drops an entry whose parts lack their addresses', () => {
    expect(parseWebCatalog(JSON.parse(JSON.stringify(catalog))).models.map((m) => m.id)).toEqual(catalog.models.map((m) => m.id));
    const { part_urls: _urls, ...broken } = qwen4;
    void _urls;
    expect(parseWebCatalog({ models: [broken] }).models).toEqual([]);
  });

  it('needs the memory measured for it, not its 22 GB, and more only for a longer context', () => {
    expect(memoryMb(qwen4, 2048)).toBe(1404);
    expect(memoryMb(qwen4, 4096)).toBe(1448);
    expect(assess(qwen4, phoneBudget, false)).toMatchObject({ fit: 'good', need_mb: 1404 });
    expect(assess(qwen4, { mb: 1500, basis: '' }, false).fit).toBe('tight');
    expect(contextFor(qwen4, phoneBudget, 8192)).toBe(4096);
    // Without a measured figure the file size counts, as before.
    expect(memoryMb(byId('bonsai2-2b-q2'), 2048)).toBe(needMb(byId('bonsai2-2b-q2').file.bytes, 2048, byId('bonsai2-2b-q2').kv_bytes_per_token));
  });

  it('answers only when pinned', () => {
    const both = installed('qwen3.5-0.8b-q4km', 'qwen4-35b-a3b-iq2xxs');
    for (const mode of ['speed', 'balanced', 'max'] as const) {
      const choice = chooseModel(both, phoneBudget, mode, null, new Set());
      expect('model' in choice && choice.model.id).toBe('qwen3.5-0.8b-q4km');
    }
    const pinned = chooseModel(both, phoneBudget, 'balanced', 'qwen4-35b-a3b-iq2xxs', new Set());
    expect('model' in pinned && pinned.model.id).toBe('qwen4-35b-a3b-iq2xxs');
    const alone = chooseModel(installed('qwen4-35b-a3b-iq2xxs'), phoneBudget, 'balanced', null, new Set());
    expect('error' in alone && alone.error).toMatch(/is experimental: it answers only in a conversation you pin to it/);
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
