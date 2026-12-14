// Renders a top-down debug map of the valley to a PPM (for eyeballing layout) and prints stats.
// Usage: node tools/worldmap.mjs out.ppm [scale]
import { writeFileSync } from 'node:fs';
import { World, GRID_N, CELL, WORLD_HALF, WATER_Y } from '../src/shared/world.js';

const t0 = performance.now();
const w = new World();
const ms = performance.now() - t0;
const out = process.argv[2];
let min = 1e9, max = -1e9;
for (const h of w.heights) { if (h < min) min = h; if (h > max) max = h; }
const counts = {};
for (const p of w.props) counts[p.t] = (counts[p.t] || 0) + 1;
console.log(`world gen ${ms.toFixed(0)} ms | heights ${min.toFixed(1)}..${max.toFixed(1)} | colliders ${w.colliders.length} | props ${w.props.length} | nav nodes ${w.nav.nodes.length}`);
console.log('props', JSON.stringify(counts));
for (const n of w.nests) console.log(`nest ${n.id}: y=${n.y.toFixed(1)} eggs=${n.eggSpots.length} cover=${n.cover.length} posts=${n.posts.length} patrols=${n.patrols.map((p) => p.length)} arena r=${n.arena.r.toFixed(0)} stagingY=${n.staging.y.toFixed(1)}`);
if (out) {
  const S = 1026, buf = Buffer.alloc(S * S * 3);
  const c = [0, 0, 0];
  for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
    const x = (px / S) * WORLD_HALF * 2 - WORLD_HALF, z = (py / S) * WORLD_HALF * 2 - WORLD_HALF;
    w.groundColorAt(x, z, c);
    const h = w.heightAt(x, z);
    const n = w.normalAt(x, z);
    let l = 0.62 + 0.55 * (n[0] * -0.5 + n[1] * 0.6 + n[2] * -0.4);
    let r = c[0] * l, g = c[1] * l, b = c[2] * l;
    if (h < WATER_Y) { const d = Math.min(1, (WATER_Y - h) / 5); r = r * (1 - d) * 0.5 + 0.16 * d + 0.1; g = g * (1 - d) * 0.6 + 0.45 * d + 0.12; b = b * (1 - d) * 0.6 + 0.62 * d + 0.15; }
    const i = (py * S + px) * 3;
    buf[i] = Math.min(255, r * 255); buf[i + 1] = Math.min(255, g * 255); buf[i + 2] = Math.min(255, b * 255);
  }
  const dot = (x, z, rad, col) => {
    const cx = Math.round(((x + WORLD_HALF) / (WORLD_HALF * 2)) * S), cy = Math.round(((z + WORLD_HALF) / (WORLD_HALF * 2)) * S);
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      if (dx * dx + dy * dy > rad * rad) continue;
      const X = cx + dx, Y = cy + dy;
      if (X < 0 || Y < 0 || X >= S || Y >= S) continue;
      const i = (Y * S + X) * 3; buf[i] = col[0]; buf[i + 1] = col[1]; buf[i + 2] = col[2];
    }
  };
  for (const p of w.props) {
    if (p.t === 'pine' || p.t === 'oak') dot(p.x, p.z, 1, [30, 70, 30]);
    else if (p.t === 'rock') dot(p.x, p.z, 0, [90, 85, 80]);
    else if (p.t === 'cactus') dot(p.x, p.z, 0, [40, 110, 60]);
    else if (p.t === 'building') dot(p.x, p.z, 3, [80, 40, 20]);
    else if (p.t === 'cover') dot(p.x, p.z, 1, [20, 20, 20]);
  }
  for (const n of w.nests) { dot(n.staging.x, n.staging.z, 3, [255, 255, 255]); if (n.camp) dot(n.camp.x, n.camp.z, 3, [255, 120, 0]); for (const e of n.eggSpots) dot(e.x, e.z, 1, [255, 255, 200]); }
  for (const l of w.landmarks) dot(l.x, l.z, 3, [255, 0, 255]);
  writeFileSync(out, Buffer.concat([Buffer.from(`P6\n${S} ${S}\n255\n`), buf]));
}
