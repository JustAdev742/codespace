// The browser the end-to-end tests drive: Chromium (the default) or WebKit, Safari's engine.
//
//   WAYSTONE_E2E_BROWSER=webkit npm run test:e2e:pwa
//
// Playwright is not a dependency of the app. CI installs it next to the build:
//   npm install --no-save playwright@1.63.0 && npx playwright install --with-deps chromium   (or webkit)
//
// What differs by browser:
// - Chromium-only steps use the DevTools protocol: the iPhone's safe-area insets, Chromium's own
//   installability check, and crashing the page on purpose. WebKit skips them and says so.
// - Some behaviours were verified in Chromium and are only observed in WebKit, not required:
//   whether the headers the service worker adds make the page cross-origin isolated (several
//   llama.cpp threads), and the exact order in which an old and a new service worker hand over.
//   A WebKit run records what it saw for these, and every other check is the same.
// - Each WebKit context is a fresh persistent profile in a temporary folder, as an app added to
//   the Home Screen has storage of its own that lasts; Playwright's default WebKit contexts are
//   private (ephemeral) sessions.
// - Playwright's offline mode for WebKit fails every load, even of a page or file the service
//   worker answers, and of blob: addresses ("WebKit encountered an internal error", WebKit 26.6),
//   so it cannot show what works offline. In WebKit the offline steps run with the test server
//   refusing every connection, without Playwright's offline mode.
//
// WAYSTONE_E2E_PORTABLE=1 runs Chromium the way WebKit runs (no DevTools steps, observations
// instead of the Chromium-only requirements), to try the WebKit paths of the tests without WebKit.

import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const BROWSER = (process.env.WAYSTONE_E2E_BROWSER ?? 'chromium').trim().toLowerCase();
const PORTABLE = process.env.WAYSTONE_E2E_PORTABLE === '1';

/** Steps that need Chromium's DevTools protocol. */
export const CDP = BROWSER === 'chromium' && !PORTABLE;
/** Behaviours verified in Chromium are required there; other browsers record what they do. */
export const STRICT = BROWSER === 'chromium' && !PORTABLE;
/** Whether the tests use Playwright's offline mode as well as a server that refuses every
 *  connection (see above). */
export const OFFLINE_MODE = BROWSER === 'chromium' && !PORTABLE;
/** A name for this kind of run, for folders of results: chromium, chromium-portable or webkit. */
export const RUN_NAME = PORTABLE ? `${BROWSER}-portable` : BROWSER;

/**
 * Launches the browser. Returns null when Playwright is missing (the caller says how to get it).
 * `newContext` takes Playwright's context options; `close` ends everything that was opened.
 */
export async function launchBrowser() {
  if (BROWSER !== 'chromium' && BROWSER !== 'webkit') throw new Error(`WAYSTONE_E2E_BROWSER must be chromium or webkit, not "${BROWSER}".`);
  let playwright;
  try {
    playwright = createRequire(import.meta.url)('playwright');
  } catch {
    return null;
  }
  const type = playwright[BROWSER];
  if (BROWSER === 'chromium') {
    const browser = await type.launch();
    return {
      name: BROWSER,
      label: `${PORTABLE ? 'Chromium (portable mode)' : 'Chromium'} ${browser.version()}`,
      newContext: (options) => browser.newContext(options),
      close: () => browser.close(),
    };
  }
  const opened = [];
  let version = '';
  return {
    name: BROWSER,
    get label() {
      return `WebKit ${version}`.trim();
    },
    async newContext(options) {
      const dir = mkdtempSync(join(tmpdir(), 'waystone-webkit-'));
      const context = await type.launchPersistentContext(dir, options);
      version ||= context.browser()?.version() ?? '';
      opened.push({ context, dir });
      return context;
    },
    async close() {
      for (const { context, dir } of opened.splice(0)) {
        await context.close().catch(() => undefined);
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

export function installHint() {
  return `Playwright is not installed. In CI: npm install --no-save playwright@1.63.0 && npx playwright install --with-deps ${BROWSER}`;
}
