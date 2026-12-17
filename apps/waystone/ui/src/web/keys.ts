// Keys the web app keeps in localStorage and sessionStorage, in one place.

/** localStorage: the page died while a model was loading; the banner says so once. */
export const CRASH_NOTICE_KEY = 'waystone.crashNotice';
/** localStorage: when the Add to Home Screen hint was dismissed (ms since 1970). */
export const INSTALL_HINT_KEY = 'waystone.installHint';
/** sessionStorage: this tab reloaded once so the service worker could isolate it. */
export const ISOLATION_RELOAD_KEY = 'waystone.isolationReload';
/** localStorage: a reload did not make the page cross-origin isolated in this browser. */
export const ISOLATION_UNAVAILABLE_KEY = 'waystone.isolationUnavailable';
