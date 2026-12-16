// Draws the home-screen icons from the tab icon (src/client/favicon.svg): an egg on dark wood,
// square for iOS and Android, and a smaller egg for Android's masks, which crop to a circle.
// Run it after changing favicon.svg:  node tools/icons.mjs
// The copies in the repository were then cut to 256 colours, which looks the same at a quarter
// of the weight: python3 -c "from PIL import Image; ..." (Image.quantize(256), saved optimized).
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// Playwright as the other tools find it: a global install (NODE_PATH) or the project's own
const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = await readFile(path.join(root, 'src/client/favicon.svg'), 'utf8');
const out = path.join(root, 'src/client/icons');
// [file, size in px, the egg's height as a share of the icon]
const ICONS = [['apple-touch-icon.png', 180, 0.74], ['icon-192.png', 192, 0.74], ['icon-512.png', 512, 0.74], ['icon-maskable-512.png', 512, 0.56]];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [file, size, egg] of ICONS) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><style>
    html, body { margin: 0; width: ${size}px; height: ${size}px; overflow: hidden; }
    body { display: grid; place-items: center; background: radial-gradient(circle at 50% 46%, #6b4630 0%, #4a2f20 42%, #2b1a12 78%); }
    svg { width: ${Math.round(size * egg)}px; height: ${Math.round(size * egg)}px; filter: drop-shadow(0 ${Math.max(2, Math.round(size / 64))}px 0 rgba(0, 0, 0, 0.45)); }
  </style>${svg}`);
  await page.screenshot({ path: path.join(out, file), omitBackground: false });
  console.log(file, size);
}
await browser.close();
