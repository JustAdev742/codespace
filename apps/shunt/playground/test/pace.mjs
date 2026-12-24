// The choice of resolution (src/gfx/pace.ts) against made-up devices: node playground/test/pace.mjs
// A device needs `cpu` ms for each frame and `gpu` ms for the sharpest picture, less in proportion to the pixels, and shows a frame
// at the next beat of a 60 Hz display, or at every second one while it saves its battery.
import assert from 'node:assert/strict';
import { Pace } from '../src/gfx/pace.ts';

function drive({ cpu = 4, gpu, saver = false, most = 2 }, seconds, change) {
  let at = most, t = 0, sharp = 0, late = 0, changes = 0; const d = { cpu, gpu, saver }, p = new Pace(most, 0.8, r => { at = r; ++changes; });
  while (t < seconds) {
    change?.(d, t); const work = Math.max(d.cpu, d.gpu * (at / most) ** 2), beat = 1000 / 60, dt = Math.max(d.saver ? 2 : 1, Math.ceil(work / beat - 1e-9)) * beat; p.tick(dt / 1000); t += dt / 1000; sharp += at * dt; if (dt > 20) late += dt;
  }
  return { ratio: p.ratio, sharpness: sharp / t / 1000, late: late / t / 1000, changes };
}
const cases = [
  ['a fast phone stays sharp', { gpu: 9 }, 60, null, r => r.ratio === 2 && r.changes === 0],
  ['a middling phone gives up a few pixels and is on time', { gpu: 24 }, 60, null, r => r.ratio < 1.75 && r.ratio >= 1.4 && r.late < 0.12],
  ['a slow phone goes further down', { gpu: 60 }, 60, null, r => r.ratio <= 1.05 && r.late < 0.12],
  ['a very slow one ends at the lowest resolution', { gpu: 900 }, 60, null, r => r.ratio === 0.8],
  ['a battery saver at 30 frames a second does not cost sharpness', { gpu: 9, saver: true }, 120, null, r => r.ratio === 2 && r.sharpness > 1.95],
  ['neither does a slow processor', { gpu: 9, cpu: 28 }, 120, null, r => r.ratio === 2 && r.sharpness > 1.95],
  ['after a hot spell it becomes sharp again', { gpu: 9 }, 240, (d, t) => { d.gpu = t > 20 && t < 60 ? 30 : 9; }, r => r.ratio === 2 && r.late < 0.1],
  ['a screen of low resolution is left alone', { gpu: 9, most: 1 }, 60, null, r => r.ratio === 1 && r.changes === 0],
];
for (const [name, device, seconds, change, good] of cases) { const r = drive(device, seconds, change); assert.ok(good(r), `${name}: ${JSON.stringify(r)}`); console.log(`ok   ${name} (${r.ratio.toFixed(2)}, late ${(100 * r.late).toFixed(0)} % of the time, ${r.changes} changes)`); }
