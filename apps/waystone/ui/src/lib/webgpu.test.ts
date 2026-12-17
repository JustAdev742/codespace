import { describe, expect, it } from 'vitest';
import { isWebKit, webGpuState } from './webgpu';

const UA = {
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1',
  // iPadOS asks for desktop sites by default and presents itself as a Mac.
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  playwrightWebKit: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  headless: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36',
  androidChrome: 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
};

describe('isWebKit', () => {
  it('is true for Safari and for every browser on iOS and iPadOS', () => {
    for (const ua of [UA.iphoneSafari, UA.iphoneChrome, UA.ipad, UA.playwrightWebKit]) expect(isWebKit(ua)).toBe(true);
  });

  it('is false for Chromium-based browsers and Firefox', () => {
    for (const ua of [UA.chrome, UA.headless, UA.androidChrome, UA.edge, UA.firefox, '']) expect(isWebKit(ua)).toBe(false);
  });
});

describe('webGpuState', () => {
  it('says whether the engine may use the WebGPU a browser offers', () => {
    expect(webGpuState({ userAgent: UA.chrome, gpu: {} })).toBe('usable');
    expect(webGpuState({ userAgent: UA.iphoneSafari, gpu: {} })).toBe('webkit');
    expect(webGpuState({ userAgent: UA.chrome })).toBe('none');
    expect(webGpuState({ userAgent: UA.iphoneSafari, gpu: undefined })).toBe('none');
    expect(webGpuState(undefined)).toBe('none');
  });
});
