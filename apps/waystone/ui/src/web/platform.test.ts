import { describe, expect, it } from 'vitest';
import { HINT_QUIET_MS, isStandalone, safariOnIos, showInstallHint } from './platform';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const IPAD_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.7339.122 Mobile/15E148 Safari/604.1';
const IPHONE_FIREFOX = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/143.0 Mobile/15E148 Safari/605.1.15';
const IPHONE_EDGE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/140.0.3485.94 Mobile/15E148 Safari/605.1.15';
const IPHONE_WEBVIEW = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0.0';
const MAC_SAFARI = IPAD_SAFARI;
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

describe('platform: Safari on iPhone and iPad', () => {
  it('recognises Safari itself', () => {
    expect(safariOnIos(IPHONE_SAFARI, 5)).toBe('iphone');
    // iPadOS presents itself as a Mac with a touch screen.
    expect(safariOnIos(IPAD_SAFARI, 5)).toBe('ipad');
  });

  it('does not take other browsers, in-app web views or a Mac for Safari on iOS', () => {
    expect(safariOnIos(IPHONE_CHROME, 5)).toBeNull();
    expect(safariOnIos(IPHONE_FIREFOX, 5)).toBeNull();
    expect(safariOnIos(IPHONE_EDGE, 5)).toBeNull();
    expect(safariOnIos(IPHONE_WEBVIEW, 5)).toBeNull();
    expect(safariOnIos(MAC_SAFARI, 0)).toBeNull();
    expect(safariOnIos(ANDROID_CHROME, 5)).toBeNull();
  });

  it('shows the install hint only in Safari on iOS, not once installed, and not again for two weeks after "Not now"', () => {
    const base = { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: false, dismissedAt: null, now: 1_000_000_000_000 };
    expect(showInstallHint(base)).toBe('iphone');
    expect(showInstallHint({ ...base, standalone: true })).toBeNull();
    expect(showInstallHint({ ...base, userAgent: IPHONE_CHROME })).toBeNull();
    expect(showInstallHint({ ...base, dismissedAt: base.now - 60_000 })).toBeNull();
    expect(showInstallHint({ ...base, dismissedAt: base.now - HINT_QUIET_MS - 1 })).toBe('iphone');
  });

  it('knows when it was opened from the Home Screen', () => {
    const window = (standalone: boolean, media: boolean) => ({ matchMedia: () => ({ matches: media }) as MediaQueryList, navigator: { standalone } as unknown as Navigator });
    expect(isStandalone(window(true, false))).toBe(true);
    expect(isStandalone(window(false, true))).toBe(true);
    expect(isStandalone(window(false, false))).toBe(false);
  });
});
