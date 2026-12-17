#!/usr/bin/env node
// Rasterise the web app's icons from web/icon.svg and web/icon-full.svg with Chromium
// (Playwright), into web/icons/. Run it after changing the mark:
//
//   node scripts/web-icons.mjs
//
// The PNGs are committed, so building the app needs no browser. Playwright is not a dependency
// of the app; install it next to the build to run this (npm install --no-save playwright).
//
//   apple-touch-icon.png   180 px, full bleed: the iPhone cuts its own rounded corners
//   icon-192.png, -512     the mark as drawn, rounded corners and all ("any")
//   icon-maskable-*.png    full bleed with the stones inside the safe zone ("maskable")

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(here, '../web');
const BACKGROUND = [0xef, 0xe9, 0xdd];

const outputs = [
  { file: 'apple-touch-icon.png', source: 'icon-full.svg', size: 180, scale: 0.9 },
  { file: 'icon-192.png', source: 'icon.svg', size: 192 },
  { file: 'icon-512.png', source: 'icon.svg', size: 512 },
  // Android's safe zone is the centred circle of 80% of the width; 0.78 keeps the stones inside it.
  { file: 'icon-maskable-192.png', source: 'icon-full.svg', size: 192, scale: 0.78, safeZone: true },
  { file: 'icon-maskable-512.png', source: 'icon-full.svg', size: 512, scale: 0.78, safeZone: true },
];

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
let failed = false;

for (const output of outputs) {
  let svg = readFileSync(join(webDir, output.source), 'utf8').replace('SCALE', String(output.scale ?? 1));
  svg = svg.replace('<svg ', `<svg width="${output.size}" height="${output.size}" `);
  await page.setViewportSize({ width: output.size, height: output.size });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`);
  const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: output.size, height: output.size } });
  writeFileSync(join(webDir, 'icons', output.file), png);

  if (output.safeZone) {
    // Every pixel outside the safe circle must be plain background, or a mask could cut the mark.
    const outside = await page.evaluate(
      async ({ data, size, background }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, size, size).data;
        const radius = size * 0.4;
        let count = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) <= radius) continue;
            const i = (y * size + x) * 4;
            const off = Math.abs(pixels[i] - background[0]) + Math.abs(pixels[i + 1] - background[1]) + Math.abs(pixels[i + 2] - background[2]);
            if (off > 6 || pixels[i + 3] < 255) count++;
          }
        }
        return count;
      },
      { data: png.toString('base64'), size: output.size, background: BACKGROUND },
    );
    if (outside > 0) {
      console.error(`not ok - ${output.file}: ${outside} pixels of the mark fall outside the safe zone`);
      failed = true;
      continue;
    }
  }
  console.log(`ok - ${output.file} (${output.size} px, ${png.length} bytes)`);
}

await browser.close();
if (failed) process.exit(1);
