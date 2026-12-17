#!/usr/bin/env node
// The trailer, recut for the places people scroll (docs/LAUNCH.md), from what cut.mjs left in the
// out folder: the film's frames in order (seq/), its sound (score.wav) and where each shot sits
// (timeline.json). Nothing here carries the studio ident: a feed decides in its first second
// whether to keep watching, so these open on the hook itself.
//
//   social/chroma-gulch-vertical.mp4   1080x1920, hook first: the unmask, then the heist, the
//                                      egg toss, the twist and the crash, the trailer framed
//                                      between a line on top and the call to play below, over a
//                                      blurred copy of itself (TikTok, Shorts, Reels)
//   social/loop-<name>.mp4             1280x720, a moment each, for X, Bluesky, Reddit, Discord
//   social/chroma-gulch-thumbnail.jpg  1280x720, for YouTube, itch.io and link previews
//
//   node tools/trailer/social.mjs [--out dist/hype] [--thumb <shot>:<seconds into it>]
//                                 [--only vertical,loops,thumb]
//
// The words and the frame layout are drawn by the game's own stylesheet and fonts (Rye and Zilla
// Slab, both under the SIL Open Font License), in a page Playwright renders to PNG.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const OUT = path.resolve(root, arg('out', 'dist/hype'));
const SOC = path.join(OUT, 'social');
const say = (s) => process.stdout.write(s + '\n');
const rel = (p) => (p.startsWith(root + path.sep) ? path.relative(root, p) : p);
const FPS = 30, SR = 48000;
const ONLY = (arg('only', 'vertical,loops,thumb')).split(','), want = (k) => ONLY.includes(k);

for (const need of ['seq', 'score.wav', 'timeline.json']) {
  if (!existsSync(path.join(OUT, need))) throw new Error(`${OUT}/${need} is missing: run cut.mjs on this folder first`);
}
const timeline = JSON.parse(readFileSync(path.join(OUT, 'timeline.json'), 'utf8'));
const shot = (id) => { const s = timeline.find((x) => x.id === id); if (!s) throw new Error(`no shot "${id}" in the timeline`); return s; };
/** From the start of shot a to the end of shot b, in seconds of film. */
const span = (a, b = a) => [shot(a).at, shot(b).at + shot(b).dur];
mkdirSync(SOC, { recursive: true });

// ------------------------------------------------------------------ the overlays, in the game's type
const client = path.join(root, 'dist', 'client');
const css = readdirSync(client).find((f) => /^app-.*\.css$/.test(f));
if (!css) throw new Error('no built stylesheet in dist/client: run `node tools/build.mjs` first');
const page0 = (w, h, body, bg = 'transparent') => `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${pathToFileURL(path.join(client, css))}">
<style>
  html, body { margin: 0; width: ${w}px; height: ${h}px; background: ${bg}; overflow: hidden; }
  body { position: relative; font-family: var(--body); color: var(--paper); }
  .hook { position: absolute; left: 60px; right: 60px; text-align: center; font-family: var(--display); line-height: 1.02;
    letter-spacing: 0.03em; color: var(--paper); text-shadow: 0 6px 0 rgba(20, 10, 6, 0.85), 0 0 34px rgba(0, 0, 0, 0.6); }
  .hook em { font-style: normal; color: #f6c453; }
  .line { position: absolute; left: 0; right: 0; text-align: center; font-weight: 600; text-transform: uppercase; letter-spacing: 0.26em;
    text-shadow: 0 3px 0 rgba(20, 10, 6, 0.85); }
  .url { position: absolute; left: 0; right: 0; text-align: center; font-weight: 600; letter-spacing: 0.03em; text-shadow: 0 3px 0 rgba(20, 10, 6, 0.85); }
  .logo { position: absolute; left: 0; right: 0; text-align: center; margin: 0; line-height: 1; }
  .shade { position: absolute; inset: 0; }
  .bgimg { position: absolute; inset: 0; background-size: cover; background-position: center; }
</style></head><body>${body}</body></html>`;

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
/** Render a page to a PNG (transparent where the page is), fitting every .fit to its width first. */
async function render(html, w, h, file, type = 'png') {
  const tmp = path.join(SOC, '.page.html');
  writeFileSync(tmp, html);
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(tmp).href);
  await page.evaluate(async () => {
    await Promise.all([document.fonts.load('40px Rye'), document.fonts.load('600 40px "Zilla Slab"')]);
    await document.fonts.ready;
    // the longest line of each block, as big as it can be within the block's width
    for (const el of document.querySelectorAll('.fit')) {
      let size = Number(el.dataset.max || 120);
      el.style.fontSize = `${size}px`;
      while (size > 20 && el.scrollWidth > el.clientWidth + 1) { size -= 2; el.style.fontSize = `${size}px`; }
    }
  });
  const ok = await page.evaluate(() => document.fonts.check('40px Rye') && document.fonts.check('600 40px "Zilla Slab"'));
  if (!ok) throw new Error('the game\'s fonts did not load into the overlay page');
  await page.screenshot({ path: file, type, omitBackground: type === 'png', ...(type === 'jpeg' ? { quality: 92 } : {}) });
  await page.close();
}

// ------------------------------------------------------------------ the vertical teaser
// the film plays 1080 wide, a little above the middle; the words sit clear of the top bar and of
// the caption and buttons a phone's player lays over the bottom and right
const VW = 1080, VH = 1920, FH = Math.round((VW * 9) / 16 / 2) * 2, FY = Math.round((VH - FH) / 2 - 70);
const SEGS = [span('unmask'), span('snatch', 'spotted'), span('toss'), span('secret', 'unmask'), span('button', 'endcard')];
const overlay = path.join(SOC, '.vertical-overlay.png');
// the bands above and below the film are a blur of it, so they are as bright as the shot: a dark
// scrim behind the words keeps them readable over sky or a sheet of paper (none over the film)
const SCRIM = 'rgba(14, 7, 4, 0.62)';
if (want('vertical')) await render(page0(VW, VH, `
  <div class="shade" style="background: linear-gradient(180deg, ${SCRIM} 0, ${SCRIM} ${FY}px, transparent ${FY}px,
    transparent ${FY + FH}px, ${SCRIM} ${FY + FH}px, rgba(14, 7, 4, 0.7) ${VH}px);"></div>
  <div class="hook fit" data-max="118" style="top: 250px; white-space: nowrap;">ONE OF YOUR FRIENDS</div>
  <div class="hook fit" data-max="118" style="top: 392px; white-space: nowrap;">IS SECRETLY A <em>BIRD</em></div>
  <h1 class="logo" style="top: ${FY + FH + 70}px; font-size: 108px;"><span class="chroma">Chroma</span> Gulch</h1>
  <div class="line" style="top: ${FY + FH + 210}px; font-size: 30px;">Free in your browser &middot; 4&ndash;8 friends</div>
  <div class="url" style="top: ${FY + FH + 262}px; font-size: 40px;">chroma-gulch.onrender.com</div>`), VW, VH, overlay);

const seq = path.join(OUT, 'seq', '%06d.jpg'), wav = path.join(OUT, 'score.wav');
const nFrames = readdirSync(path.join(OUT, 'seq')).filter((f) => f.endsWith('.jpg')).length;
/** trim filters for a list of [t0, t1] spans: frames and samples on the same cut points. */
function spans(list, fadeOut = 0.25) {
  const g = [`[0:v]split=${list.length}${list.map((_, i) => `[sv${i}]`).join('')}`, `[1:a]asplit=${list.length}${list.map((_, i) => `[sa${i}]`).join('')}`];
  let total = 0;
  list.forEach(([t0, t1], i) => {
    const f0 = Math.round(t0 * FPS), f1 = Math.min(nFrames, Math.round(t1 * FPS)), d = (f1 - f0) / FPS;
    if (!(f1 > f0)) throw new Error(`empty span ${t0}-${t1}`);
    const s0 = Math.round((f0 * SR) / FPS), s1 = Math.round((f1 * SR) / FPS);
    // a few milliseconds of fade at each cut, so the music does not click where it jumps
    const last = i === list.length - 1;
    g.push(`[sv${i}]trim=start_frame=${f0}:end_frame=${f1},setpts=PTS-STARTPTS[v${i}]`);
    g.push(`[sa${i}]atrim=start_sample=${s0}:end_sample=${s1},asetpts=PTS-STARTPTS,afade=t=in:d=0.012,` +
      `afade=t=out:st=${(d - (last ? fadeOut : 0.012)).toFixed(3)}:d=${last ? fadeOut : 0.012}[a${i}]`);
    total += d;
  });
  g.push(`${list.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${list.length}:v=1:a=1[cv][ca]`);
  return { graph: g, total };
}
// JPEG frames are BT.601 at full range; what leaves here is BT.709 at limited range, tagged so
const toTV = 'scale=flags=lanczos+accurate_rnd+full_chroma_int+full_chroma_inp:in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p';
const x264 = (crf, maxMbit) => ['-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-level:v', '4.1',
  '-maxrate', `${maxMbit}M`, '-bufsize', `${2 * maxMbit}M`, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-color_range', 'tv', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'];
if (want('vertical')) {
  const { graph, total } = spans(SEGS);
  graph.push('[cv]split[c1][c2]');
  graph.push(`[c1]scale=-2:${VH},crop=${VW}:${VH},boxblur=26:2,eq=brightness=-0.20:saturation=0.8[bg]`);
  graph.push(`[c2]scale=${VW}:${FH}:flags=lanczos[fg]`);
  graph.push(`[bg][fg]overlay=0:${FY}[m]`);
  graph.push(`[m][2:v]overlay=0:0:shortest=1,${toTV}[v]`);
  const out = path.join(SOC, 'chroma-gulch-vertical.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', seq, '-i', wav, '-loop', '1', '-framerate', String(FPS), '-i', overlay,
    '-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[ca]', ...x264(19, 12), out], { stdio: 'inherit' });
  say(`wrote ${rel(out)}: ${total.toFixed(2)} s, ${(statSync(out).size / 1e6).toFixed(0)} MB`);
}

// ------------------------------------------------------------------ the loops
const LOOPS = {
  'cuckoo-unmasked': span('accuse', 'unmask'),
  'buggy-jump': span('jump'),
  'tongue-snatch': span('snatch', 'paint'),
  'egg-toss': span('toss'),
  'rooster-stomp': span('glare', 'bossdown'),
  'eggs-are-fragile': span('button'),
};
for (const [name, s] of Object.entries(want('loops') ? LOOPS : {})) {
  const { graph, total } = spans([s], 0.2);
  graph.push(`[cv]scale=1280:720:flags=lanczos,${toTV}[v]`);
  const out = path.join(SOC, `loop-${name}.mp4`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', seq, '-i', wav,
    '-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[ca]', ...x264(20, 8), out], { stdio: 'inherit' });
  say(`wrote ${rel(out)}: ${total.toFixed(2)} s`);
}

// ------------------------------------------------------------------ the thumbnail
// a frame of the film, the hook in big type, the logo: readable at the size a phone shows it
const [tid, tsec] = (arg('thumb', 'swap:1.95')).split(':');
const tf = Math.min(nFrames - 1, Math.round((shot(tid).at + Number(tsec)) * FPS)); // seq/ counts from 0
const still = path.join(OUT, 'seq', `${String(tf).padStart(6, '0')}.jpg`);
const thumb = path.join(SOC, 'chroma-gulch-thumbnail.jpg');
if (want('thumb')) await render(page0(1280, 720, `
  <div class="bgimg" style="background-image: url('${pathToFileURL(still)}'); background-position: 22% 92%; background-size: 136%;"></div>
  <div class="shade" style="background: linear-gradient(90deg, rgba(20, 10, 6, 0) 30%, rgba(20, 10, 6, 0.78) 62%);"></div>
  <div class="hook fit" data-max="104" style="top: 118px; left: 600px; right: 40px; text-align: right; white-space: nowrap;">ONE OF US</div>
  <div class="hook fit" data-max="104" style="top: 232px; left: 560px; right: 40px; text-align: right; white-space: nowrap;">IS A <em>BIRD.</em></div>
  <h1 class="logo" style="top: 520px; left: 560px; right: 40px; text-align: right; font-size: 92px;"><span class="chroma">Chroma</span> Gulch</h1>`, '#1a0f0a'), 1280, 720, thumb, 'jpeg');
if (want('thumb')) say(`wrote ${rel(thumb)} from ${tid} at ${tsec} s (frame ${tf})`);
await browser.close();
