// The web app's start-up, run once from main.tsx in the web build only: the iPhone layout hooks
// (safe areas, the on-screen keyboard, standalone mode), the service worker, and asking the
// browser to keep Waystone's data once the app is installed.

import './web.css';
import { isStandalone } from './platform';
import { startServiceWorker } from './pwa';
import { trackViewport } from './viewport';

async function keepData(): Promise<void> {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted()) && navigator.storage.persist) await navigator.storage.persist();
  } catch {
    // The browser decides; Settings shows the outcome and can ask again.
  }
}

/** Follow the app's own theme choice in the browser's colour around the page (the iPhone's
 *  status bar area and toolbars), not only the system's light or dark setting. */
function syncThemeColour(): void {
  const metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
  const original = metas.map((meta) => ({ meta, media: meta.getAttribute('media'), content: meta.content }));
  const light = original.find((item) => item.media?.includes('light'))?.content;
  const dark = original.find((item) => item.media?.includes('dark'))?.content;
  if (!light || !dark) return;
  const apply = () => {
    const theme = document.documentElement.getAttribute('data-theme');
    for (const item of original) {
      if (theme === 'light' || theme === 'dark') {
        item.meta.removeAttribute('media');
        item.meta.content = theme === 'light' ? light : dark;
      } else {
        if (item.media) item.meta.setAttribute('media', item.media);
        item.meta.content = item.content;
      }
    }
  };
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  apply();
}

export function startWeb(): void {
  const root = document.documentElement;
  root.setAttribute('data-web', '');
  const standalone = isStandalone();
  if (standalone) root.setAttribute('data-standalone', '');
  trackViewport();
  syncThemeColour();
  void startServiceWorker();
  // Installed: ask that the browser keep conversations and models when space runs low. A tab
  // does not ask unprompted (Firefox would put a prompt in front of the person); Settings can.
  if (standalone) void keepData();
}
