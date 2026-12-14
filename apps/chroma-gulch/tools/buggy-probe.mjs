// Characterises the buggy: settle, acceleration, braking, and the crate g-load by terrain and speed.
import { World } from '../src/shared/world.js';
import { makeBuggy, stepBuggy } from '../src/shared/physics/buggy.js';
import { quatYaw, angleDiff, clamp } from '../src/shared/math.js';
const world = new World();
const dt = 1 / 60;
const rules = { buggyBrakes: true };
const fmt = (n, d = 2) => (n === null || n === undefined ? "n/a" : n.toFixed(d));

// 1. settle
{
  const b = makeBuggy(-60, 400, Math.PI / 2, world);
  let maxG = 0;
  for (let i = 0; i < 180; i++) { stepBuggy(b, { throttle: 0, steer: 0 }, dt, world, rules); if (i > 30) maxG = Math.max(maxG, b.gPeak); }
  console.log(`settle: y-ground=${fmt(b.p[1] - world.heightAt(b.p[0], b.p[2]))} comp=${b.comp.map((c) => fmt(c)).join(',')} speed=${fmt(b.speed)} up=${fmt(b.up)} g after settle=${fmt(maxG)}`);
}
// 2. accelerate along the airstrip (flat salt), then brake
{
  const b = makeBuggy(45, 426, Math.PI / 2, world);
  for (let i = 0; i < 60; i++) stepBuggy(b, { throttle: 0, steer: 0 }, dt, world, rules);
  let t5 = null, t10 = null, t15 = null, maxG = 0;
  for (let i = 0; i < 60 * 9; i++) {
    stepBuggy(b, { throttle: 1, steer: 0 }, dt, world, rules); maxG = Math.max(maxG, b.gPeak);
    if (!t5 && b.speed >= 5) t5 = i * dt; if (!t10 && b.speed >= 10) t10 = i * dt; if (!t15 && b.speed >= 15) t15 = i * dt;
  }
  const top = b.speed, x0 = b.p[0];
  let bt = 0, bg = 0;
  while (b.speed > 0.3 && bt < 10) { stepBuggy(b, { throttle: -1, steer: 0 }, dt, world, rules); bt += dt; bg = Math.max(bg, b.gPeak); }
  console.log(`accel: 0-5 ${fmt(t5)}s 0-10 ${fmt(t10)}s 0-15 ${fmt(t15)}s top=${fmt(top)} m/s accelG=${fmt(maxG)} | brake from top: ${fmt(bt)}s ${fmt(b.p[0] - x0, 1)}m brakeG=${fmt(bg)}`);
}
// 3. cornering on flat: full lock at various speeds -> rollover?
for (const v of [6, 10, 14, 17]) {
  const b = makeBuggy(60, 426, Math.PI / 2, world);
  for (let i = 0; i < 60; i++) stepBuggy(b, { throttle: 0, steer: 0 }, dt, world, rules);
  for (let i = 0; i < 600 && b.speed < v; i++) stepBuggy(b, { throttle: 1, steer: 0 }, dt, world, rules);
  const yaw0 = quatYaw(b.q);
  let minUp = 1, maxG = 0, turned = 0, prev = yaw0;
  for (let i = 0; i < 120; i++) { stepBuggy(b, { throttle: 0.6, steer: 1 }, dt, world, rules); minUp = Math.min(minUp, b.up); maxG = Math.max(maxG, b.gPeak); const y = quatYaw(b.q); turned += angleDiff(prev, y); prev = y; }
  console.log(`corner @${v}: minUp=${fmt(minUp)} maxG=${fmt(maxG)} turned=${fmt((turned * 180) / Math.PI, 0)}deg in 2s, speed after=${fmt(b.speed)}`);
}
// 4. g-load histograms: follow a heading over terrain at a held speed
function cruise(label, x, z, yaw, target, secs) {
  const b = makeBuggy(x, z, yaw, world);
  for (let i = 0; i < 60; i++) stepBuggy(b, { throttle: 0, steer: 0 }, dt, world, rules);
  const peaks = []; let minUp = 1, hits = 0, air = 0, dist = 0;
  for (let i = 0; i < secs * 60; i++) {
    const err = angleDiff(quatYaw(b.q), yaw);
    const th = b.speed < target ? 1 : b.speed > target + 1 ? -0.3 : 0.15;
    stepBuggy(b, { throttle: th, steer: clamp(err * 2, -1, 1) }, dt, world, rules);
    peaks.push(b.gPeak); minUp = Math.min(minUp, b.up); if (b.hit > 0.5) hits++; if (!b.contact) air++; dist += Math.abs(b.speed) * dt;
  }
  // events: local maxima above thresholds, separated by 0.5 s
  const count = (thr) => { let n = 0, cool = 0; for (const p of peaks) { if (cool > 0) cool--; else if (p > thr) { n++; cool = 30; } } return n; };
  const sorted = [...peaks].sort((a, c) => a - c);
  const q = (p) => sorted[Math.floor(sorted.length * p)];
  console.log(`${label.padEnd(26)} v=${String(target).padStart(2)} dist=${fmt(dist, 0).padStart(4)}m p50=${fmt(q(0.5))} p95=${fmt(q(0.95))} p99=${fmt(q(0.99))} max=${fmt(sorted[sorted.length - 1])} | events >2g:${count(2)} >3g:${count(3)} >4.5g:${count(4.5)} >7g:${count(7)} | minUp=${fmt(minUp)} hits=${hits} air=${fmt((air / peaks.length) * 100, 0)}%`);
}
for (const v of [8, 12, 17]) cruise('road west (on road)', -70, 399, -Math.PI / 2 - 0.3, v, 12);
for (const v of [5, 8, 12, 17]) cruise('grass off-road', -100, 250, -Math.PI / 2, v, 14);
for (const v of [5, 8, 12, 17]) cruise('desert off-road', 150, 200, Math.PI / 2, v, 12);
for (const v of [5, 8, 12]) cruise('forest off-road', -200, -150, -Math.PI / 2, v, 10);
