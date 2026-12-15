/**
 * Renders the canonical map spec to docs/images/isla-santos-map.png (and an SVG) so the
 * geography can be reviewed against the reference image without starting the game.
 *
 *   npx tsx tools/render-map.ts [--out docs/images/isla-santos-map.png] [--px-per-km 60]
 *
 * District colours come from the real power-diagram lookup in src/shared/world/geo.ts.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';
import { islaSantosGeo, islaSantosSpec } from '../src/shared/world/mapData';

const args = process.argv.slice(2);
const argVal = (k: string, d: string) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1]! : d;
};
const out = resolve(argVal('--out', 'docs/images/isla-santos-map.png'));
const pxPerKm = Number(argVal('--px-per-km', '60'));

const spec = islaSantosSpec();
const geo = islaSantosGeo();
const b = spec.bounds;
const W = Math.round(((b.maxX - b.minX) / 1000) * pxPerKm);
const H = Math.round(((b.maxZ - b.minZ) / 1000) * pxPerKm);
const toPx = (x: number, z: number): [number, number] => [((x - b.minX) / (b.maxX - b.minX)) * W, ((z - b.minZ) / (b.maxZ - b.minZ)) * H];

const ARCH_COLOURS: Record<string, [number, number, number]> = {
  cbd: [214, 92, 92], premium_commercial: [232, 170, 92], uptown: [226, 132, 160], urban_mixed: [208, 150, 120],
  urban_dense: [190, 120, 110], civic_medical: [150, 170, 220], suburban: [170, 200, 140], hillside_estates: [196, 210, 150],
  luxury_estates: [222, 214, 150], upscale_residential: [200, 216, 170], beachfront: [240, 222, 170], industrial: [160, 150, 170],
  port: [140, 140, 160], airport: [175, 175, 185], marina: [150, 200, 210], wetlands: [130, 170, 140], mountain: [140, 150, 120],
  highlands: [160, 160, 125], rural_valley: [170, 190, 120], park_neighbourhood: [150, 200, 150],
};

// --- raster: land/water + district tint --------------------------------------
const rgba = Buffer.alloc(W * H * 4);
const districtIndex = new Map(spec.districts.map((d, i) => [d.id, i]));
const idGrid = new Int16Array(W * H);
for (let py = 0; py < H; py++) {
  for (let px = 0; px < W; px++) {
    const x = b.minX + ((px + 0.5) / W) * (b.maxX - b.minX);
    const z = b.minZ + ((py + 0.5) / H) * (b.maxZ - b.minZ);
    const o = (py * W + px) * 4;
    let c: [number, number, number];
    if (geo.isLand(x, z)) {
      const d = geo.districtAt(x, z);
      idGrid[py * W + px] = districtIndex.get(d.id)!;
      c = ARCH_COLOURS[d.archetype] ?? [200, 200, 200];
      const zone = geo.zonesAt(x, z)[0];
      if (zone?.kind === 'park') c = [120, 185, 110];
      else if (zone?.kind === 'beach') c = [246, 232, 190];
      else if (zone?.kind === 'wetlands') c = [118, 160, 128];
    } else {
      idGrid[py * W + px] = -1;
      const w = geo.waterBodyAt(x, z);
      c = w && w.surface > 1 ? [92, 150, 200] : [70, 125, 180];
    }
    rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
  }
}
// District borders
for (let py = 1; py < H; py++) {
  for (let px = 1; px < W; px++) {
    const i = py * W + px;
    const id = idGrid[i]!;
    if (id < 0) continue;
    if ((idGrid[i - 1]! >= 0 && idGrid[i - 1] !== id) || (idGrid[i - W]! >= 0 && idGrid[i - W] !== id)) {
      const o = i * 4;
      rgba[o] = Math.round(rgba[o]! * 0.55); rgba[o + 1] = Math.round(rgba[o + 1]! * 0.55); rgba[o + 2] = Math.round(rgba[o + 2]! * 0.55);
    }
  }
}

function encodePng(width: number, height: number, data: Buffer): Buffer {
  const crcTable = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, body: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// --- vector overlay -----------------------------------------------------------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const path = (pts: readonly (readonly [number, number])[], close = false) =>
  pts.map((p, i) => `${i ? 'L' : 'M'}${toPx(p[0], p[1]).map((v) => v.toFixed(1)).join(',')}`).join('') + (close ? 'Z' : '');

const parts: string[] = [];
parts.push(`<image href="data:image/png;base64,${encodePng(W, H, rgba).toString('base64')}" x="0" y="0" width="${W}" height="${H}"/>`);
// 1 km grid
for (let x = Math.ceil(b.minX / 1000) * 1000; x <= b.maxX; x += 1000) {
  const [px] = toPx(x, 0);
  parts.push(`<line x1="${px}" y1="0" x2="${px}" y2="${H}" stroke="#000" stroke-opacity="${x === 0 ? 0.35 : 0.08}"/>`);
}
for (let z = Math.ceil(b.minZ / 1000) * 1000; z <= b.maxZ; z += 1000) {
  const [, py] = toPx(0, z);
  parts.push(`<line x1="0" y1="${py}" x2="${W}" y2="${py}" stroke="#000" stroke-opacity="${z === 0 ? 0.35 : 0.08}"/>`);
}
parts.push(`<path d="${path(spec.coastline, true)}" fill="none" stroke="#1d3b57" stroke-width="2"/>`);
for (const r of spec.elevation.ridges) {
  parts.push(`<path d="${path(r.points.map((p) => [p[0], p[1]] as const))}" fill="none" stroke="#5a4a32" stroke-width="2" stroke-dasharray="2 4" opacity="0.7"/>`);
}
for (const rail of spec.railways) {
  parts.push(`<path d="${path(rail.points)}" fill="none" stroke="#333" stroke-width="3"/>`);
  parts.push(`<path d="${path(rail.points)}" fill="none" stroke="#fff" stroke-width="1.5" stroke-dasharray="6 6"/>`);
}
const roadStyle: Record<string, [string, number]> = {
  freeway: ['#f2b233', 5], highway: ['#f5d36a', 3.5], mountain: ['#e8c770', 3], arterial: ['#ffffff', 2.4], collector: ['#f4f4f4', 1.6], service: ['#ddd', 1],
};
for (const pass of [0, 1]) {
  for (const r of spec.roads) {
    const [col, w] = roadStyle[r.class] ?? ['#fff', 1];
    parts.push(pass === 0
      ? `<path d="${path(r.points)}" fill="none" stroke="#3a3a3a" stroke-width="${w + 2}" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="${path(r.points)}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
}
for (const r of spec.roads) {
  if (!r.ref) continue;
  const mid = r.points[Math.floor(r.points.length / 2)]!;
  const [px, py] = toPx(mid[0], mid[1]);
  parts.push(`<g transform="translate(${px},${py})"><rect x="-16" y="-9" width="32" height="18" rx="4" fill="#1f4fa0" stroke="#fff" stroke-width="1.5"/><text x="0" y="5" font-size="11" font-weight="700" text-anchor="middle" fill="#fff">${esc(r.ref)}</text></g>`);
}
for (const p of spec.pois) {
  const [px, py] = toPx(p.position[0], p.position[1]);
  parts.push(`<circle cx="${px}" cy="${py}" r="4" fill="#c0262d" stroke="#fff" stroke-width="1.5"/><text x="${px + 6}" y="${py - 5}" font-size="9" fill="#300" stroke="#fff" stroke-width="2.5" paint-order="stroke">${esc(p.name)}</text>`);
}
for (const d of spec.districts) {
  const [px, py] = toPx(d.seed[0], d.seed[1]);
  parts.push(`<text x="${px}" y="${py}" font-size="12" font-weight="700" text-anchor="middle" fill="#111" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(d.name)}</text>`);
}
for (const w of spec.waterBodies) {
  const c = w.polygon.reduce((a, p) => [a[0] + p[0] / w.polygon.length, a[1] + p[1] / w.polygon.length], [0, 0]);
  const [px, py] = toPx(c[0], c[1]);
  parts.push(`<text x="${px}" y="${py}" font-size="10" font-style="italic" text-anchor="middle" fill="#0b2f55" stroke="#cde" stroke-width="2" paint-order="stroke">${esc(w.name)}</text>`);
}
// Scale bar 0–5 km
const [sx0, sy0] = toPx(b.minX + 600, b.maxZ - 500);
const barPx = 5 * pxPerKm;
parts.push(`<g transform="translate(${sx0},${sy0})"><rect x="-6" y="-24" width="${barPx + 30}" height="36" fill="#fff" opacity="0.85" rx="4"/>` +
  [0, 1, 2, 3, 4].map((k) => `<rect x="${k * pxPerKm}" y="0" width="${pxPerKm}" height="6" fill="${k % 2 ? '#fff' : '#222'}" stroke="#222"/>`).join('') +
  `<text x="0" y="-8" font-size="11">0</text><text x="${barPx}" y="-8" font-size="11" text-anchor="middle">5 km</text></g>`);
const [cx, cy] = toPx(b.maxX - 700, b.minZ + 900);
parts.push(`<g transform="translate(${cx},${cy})"><circle r="26" fill="#fff" opacity="0.85"/><path d="M0,-20 L7,4 L0,0 L-7,4 Z" fill="#c0262d"/><text y="18" font-size="12" font-weight="700" text-anchor="middle">N</text></g>`);
parts.push(`<text x="16" y="28" font-size="22" font-weight="800" fill="#111" stroke="#fff" stroke-width="4" paint-order="stroke">ISLA SANTOS — canonical map spec (${esc(spec.reference.status)})</text>`);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">${parts.join('')}</svg>`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out.replace(/\.png$/, '.svg'), svg);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
await page.screenshot({ path: out, clip: { x: 0, y: 0, width: W, height: H } });
await browser.close();
console.log(`wrote ${out} (${W}x${H})`);
