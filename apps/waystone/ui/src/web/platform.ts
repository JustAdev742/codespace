// What the web app needs to know about where it runs: opened from the Home Screen or in a
// browser tab, and whether that browser is Safari on an iPhone or iPad (the only place the
// "Add to Home Screen" hint is shown, with Safari's own words).

/** Opened as an installed app (from the Home Screen), not in a browser tab. */
export function isStandalone(win: Pick<Window, 'matchMedia' | 'navigator'> = window): boolean {
  const media = typeof win.matchMedia === 'function' && win.matchMedia('(display-mode: standalone)').matches;
  return media || (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

// Other browsers and in-app web views on iOS use Safari's engine but add their own marks.
const NOT_SAFARI = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|Ddg\/|YaBrowser|Brave|FBAN|FBAV|Instagram|Line\/|Snapchat|Twitter|LinkedInApp|Pinterest|MicroMessenger|WhatsApp/;

/** "iphone" or "ipad" for Safari itself on those devices, null anywhere else. */
export function safariOnIos(userAgent: string, maxTouchPoints: number): 'iphone' | 'ipad' | null {
  const iphone = /iPhone|iPod/.test(userAgent);
  // iPadOS asks for desktop sites and presents itself as a Mac; touch gives it away.
  const ipad = /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  if (!iphone && !ipad) return null;
  // Safari says "Version/… Safari/…"; web views inside other apps usually say neither.
  if (!/Version\/[\d.]+.*Safari\//.test(userAgent) || NOT_SAFARI.test(userAgent)) return null;
  return iphone ? 'iphone' : 'ipad';
}

/** A dismissed hint comes back after two weeks: installing matters for keeping models. */
export const HINT_QUIET_MS = 14 * 24 * 60 * 60 * 1000;

export function showInstallHint(options: { userAgent: string; maxTouchPoints: number; standalone: boolean; dismissedAt: number | null; now: number }): 'iphone' | 'ipad' | null {
  if (options.standalone) return null;
  if (options.dismissedAt !== null && options.now - options.dismissedAt < HINT_QUIET_MS) return null;
  return safariOnIos(options.userAgent, options.maxTouchPoints);
}
