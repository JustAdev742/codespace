#!/usr/bin/env node
// Puts the trailer together from what capture.mjs left in the out folder:
//
//   1. the soundtrack, one of two ways:
//      - a shots file with no score (shots.js): every sound call the game made during each shot
//        (shots/<id>.json), played back shot after shot through the game's own audio engine in an
//        OfflineAudioContext, the music driven by the cue sheet below instead of the game's
//        per-phase states, so it carries across the cuts. Loops a shot started stop at its cut.
//      - a shots file with a score (hype.js, window.__trMeta.score): three stems, each rendered in
//        its own OfflineAudioContext and mixed in ffmpeg: the music (the score's own arrangement,
//        composed to the cut), the game's sounds from every shot, and the designed hits (booms,
//        risers, whooshes) placed on the marks the shots left. --stems music=1,sfx=0.75,hits=0.9
//        reweights them.
//      Post shots (a shot replayed backwards with a tape look, like the rewind) are made here from
//      the frames of the shot they name.
//   2. the picture: the shots' frames in the order the shots file gives them, at 30 fps.
//   3. mastering: a gentle compressor, the gain for the shots file's loudness (-15.5 LUFS unless
//      it says otherwise), and a limiter at -1.5 dBFS (ffmpeg)
//   4. the two together: out/chroma-gulch-trailer.mp4 (H.264 High at Level 4.1, AAC, about 8 Mbit/s),
//      a lighter copy for phones, out/chroma-gulch-trailer-small.mp4 (about 3 Mbit/s), and out/score.wav.
//      A shots file can name its film otherwise (window.__trMeta.name).
//      --intro puts a studio ident first, fitted to the trailer's size, frame rate, colour and
//      loudness, then half a second of black. The ident is not part of the repository.
//
//   node tools/trailer/cut.mjs [--out dist/trailer] [--file tools/trailer/shots.js] [--audio-only]
//                              [--mix music=1,sfx=0.8,ambience=0.5] [--stems music=1,sfx=0.75,hits=0.9]
//                              [--intro studio-ident.mp4]
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const OUT = path.resolve(root, arg('out', 'dist/trailer'));
const FILE = path.resolve(root, arg('file', 'tools/trailer/shots.js'));
const AUDIO_ONLY = process.argv.includes('--audio-only');
const INTRO = process.argv.includes('--intro') ? path.resolve(root, arg('intro') ?? '') : null;
const say = (s) => process.stdout.write(s + '\n');
const rel = (p) => (p.startsWith(root + path.sep) ? path.relative(root, p) : p);

// ------------------------------------------------------------------ the cue sheet
// Music by act, switched on the cut (t: seconds into the shot; a function of the marks the shot
// left when the moment is the game's, like the instant the buggy hits the tower). Stings and
// accents are the game's own sounds.
const CUES = [
  { shot: 'open', t: 0, music: 'trail', intensity: 0.25 },
  { shot: 'nest', t: 0, music: 'raid', intensity: 0.35, danger: 0.25 },
  { shot: 'posse', t: 0, music: 'lobby', intensity: 0.7 },
  { shot: 'meet-tongue', t: 0.25, play: 'ui.card' },
  { shot: 'meet-tail', t: 0.25, play: 'ui.card' },
  { shot: 'meet-eyes', t: 0.25, play: 'ui.card' },
  { shot: 'meet-scales', t: 0.25, play: 'ui.card' },
  { shot: 'ride', t: 0, music: 'trail', intensity: 0.9 },
  // the music drops out a breath before the buggy hits the tower, so the crash and the cracks land
  // in the hush (an immediate switch fades in 0.35 s; this clears the score's last beat too)
  { shot: 'crash', t: (n) => Math.max(0, (n.hit ?? 2.4) - 0.6), music: 'silence', immediate: true },
  { shot: 'paint', t: 0, music: 'raid', intensity: 0.45, danger: 0.2 },
  { shot: 'spotted', t: 0, param: { danger: 0.85 } },
  { shot: 'spotted', t: (n) => n.busted ?? 2.2, music: 'alarm' },
  { shot: 'showdown', t: 0, music: 'showdown', intensity: 1 },
  { shot: 'secret', t: 0, music: 'vote', intensity: 0.4 },
  { shot: 'camp', t: 0, music: 'campfire', intensity: 0.5 },
  { shot: 'vote', t: 0, music: 'vote', intensity: 0.8 },
  { shot: 'poll', t: 0, music: 'campfire', intensity: 0.6 },
  { shot: 'roost', t: 0, music: 'intro', intensity: 0.6 },
  { shot: 'gallo', t: 0.5, music: 'boss', intensity: 1 },
  { shot: 'takeoff', t: 0, music: 'getaway', intensity: 1 },
  { shot: 'logo', t: 0.05, music: 'victory', intensity: 1 },
  { shot: 'logo', t: 0.7, play: 'sting.golden' },
];
// a trailer is carried by its score: the music sits higher against the effects than in play
const SETTINGS = { master: 0.85, music: 1, sfx: 0.8, ambience: 0.5 };
for (const kv of (arg('mix', '') || '').split(',').filter(Boolean)) { const [k, v] = kv.split('='); SETTINGS[k] = Number(v); }
// the same one-shot again this soon after itself is dropped: seven riders hammering one rooster
// is a wall of noise on a soundtrack, where in play the engine's voice cap makes it a stutter
const MIN_GAP = 0.15;
// what the trailer's own score replaces in a shot's log
const DROP = new Set(['setMusic', 'setMusicParam']);

// ------------------------------------------------------------------ the shots, in order
// The shots file is read here for its order, its post shots and, when it has one, its score.
function readShots() {
  const window = {};
  new Function('window', readFileSync(FILE, 'utf8'))(window);
  return { defs: window.__trShots, meta: window.__trMeta || {} };
}
const { defs, meta: META } = readShots();
const SCORE = META.score || null;
const pad5 = (n) => String(n).padStart(5, '0');

// Shots made from other shots' frames. A rewind is the shot it names, from one of its marks back
// to its first frame, run backwards at speed and dressed as a tape being spooled.
const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
for (const d of defs.filter((x) => x.post)) {
  const { reverse, to } = d.post;
  const src = JSON.parse(readFileSync(path.join(OUT, 'shots', `${reverse}.json`), 'utf8'));
  const fps = src.fps, n = Math.round(d.beats * (META.beat || 0.5) * fps);
  const last = Math.min(src.frames - 1, Math.round((src.marks?.[to] ?? src.frames / fps) * fps));
  const tmp = path.join(OUT, 'post-tmp'), dir = path.join(OUT, 'frames', d.id);
  for (const x of [tmp, dir]) { rmSync(x, { recursive: true, force: true }); mkdirSync(x, { recursive: true }); }
  for (let i = 0; i < n; i++) {
    const f = Math.round(last * (1 - i / Math.max(1, n - 1)));
    symlinkSync(path.join(OUT, 'frames', reverse, `${pad5(f)}.jpg`), path.join(tmp, `${pad5(i)}.jpg`));
  }
  const fs = Math.round(src.h * 0.1);
  const look = [
    'hue=s=0.3', 'eq=contrast=1.12:brightness=-0.02', 'colorbalance=bs=0.08:bm=0.04:rs=-0.03',
    // the picture wobbles in the gate as a tape does at speed
    'crop=w=iw*0.985:h=ih*0.985:x=(iw-ow)/2*(1+sin(n*2.3)):y=(ih-oh)/2*(1+sin(n*1.7))', `scale=${src.w}:${src.h}`,
    'noise=alls=12:allf=t',
    existsSync(FONT) ? `drawtext=fontfile=${FONT}:text='\u25C0\u25C0':fontsize=${fs}:x=${Math.round(src.w * 0.055)}:y=${Math.round(src.h * 0.07)}:fontcolor=white@0.9:shadowcolor=black@0.55:shadowx=3:shadowy=3` : null,
    // the same JPEG layout as the captured frames (4:2:0). A change of layout mid-sequence makes
    // ffmpeg rebuild its filters, which restarts every frame count a trim or a fade goes by.
    'format=yuvj420p',
  ].filter(Boolean).join(',');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(tmp, '%05d.jpg'), '-vf', look, '-q:v', '2', '-start_number', '0', path.join(dir, '%05d.jpg')]);
  rmSync(tmp, { recursive: true, force: true });
  writeFileSync(path.join(OUT, 'shots', `${d.id}.json`), JSON.stringify({ id: d.id, fps, frames: n, w: src.w, h: src.h, marks: {}, sounds: [] }));
  say(`${d.id}: ${n} frames, ${reverse} from frame ${last} back to its first`);
}

const shots = [];
let at = 0;
for (const { id } of defs) {
  const f = path.join(OUT, 'shots', `${id}.json`);
  if (!existsSync(f)) throw new Error(`no capture of "${id}" in ${OUT}/shots: run capture.mjs first`);
  const s = JSON.parse(readFileSync(f, 'utf8'));
  const dur = s.frames / s.fps;
  shots.push({ ...s, at, dur, marks: s.marks || {} });
  at += dur;
}
const TOTAL = at;
say(`${shots.length} shots, ${TOTAL.toFixed(2)} s`);
// where each shot sits in the film (without any ident), for social.mjs
writeFileSync(path.join(OUT, 'timeline.json'), JSON.stringify(shots.map((s) => ({ id: s.id, at: s.at, dur: s.dur, marks: s.marks })), null, 1));

// the ident, looked at now so a bad one stops the cut before the long part
let intro = null;
if (INTRO) {
  if (!existsSync(INTRO) || !statSync(INTRO).isFile()) throw new Error(`--intro: no such file ${INTRO}`);
  const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,duration,color_space,color_range:format=duration', '-of', 'json', INTRO], { encoding: 'utf8' }));
  const v = (p.streams || []).find((st) => st.codec_type === 'video');
  if (!v) throw new Error(`--intro: ${INTRO} has no picture`);
  const d = Number(v.duration), dur = d > 0 ? d : Number(p.format?.duration);
  if (!(dur > 0)) throw new Error(`--intro: cannot tell how long ${INTRO} runs`);
  intro = { v, dur, hasAudio: p.streams.some((st) => st.codec_type === 'audio') };
}

// one timeline of engine calls, in seconds from the first frame
const calls = [];
let thinned = 0;
for (const s of shots) {
  const open = new Set(), lastPlay = new Map();
  for (const [t, name, args] of s.sounds) {
    // the log is in seconds from the shot's first frame; nothing can come after its last
    if (t > s.dur + 0.5) throw new Error(`${s.id}: a sound at ${t} s in a ${s.dur.toFixed(2)} s shot (a log in ms? capture it again)`);
    if (DROP.has(name)) continue;
    if (name === 'play') {
      const last = lastPlay.get(args[0]);
      if (last !== undefined && t - last < MIN_GAP) { thinned++; continue; }
      lastPlay.set(args[0], t);
    }
    const a = [...args];
    if (name === 'loop') { a[0] = `${s.id}:${a[0]}`; open.add(a[0]); }
    if (name === 'stopLoop') { a[0] = `${s.id}:${a[0]}`; open.delete(a[0]); }
    calls.push([s.at + Math.min(t, s.dur), name, a]);
  }
  // a cut ends whatever the shot left running
  for (const id of open) calls.push([s.at + s.dur, 'stopLoop', [id, 0.06]]);
}
if (!SCORE) {
  for (const c of CUES) {
    const s = shots.find((x) => x.id === c.shot);
    if (!s) continue;
    const t = s.at + Math.min(s.dur, typeof c.t === 'function' ? c.t(s.marks) : c.t);
    if (c.music) calls.push([t, 'setMusic', [c.music, { immediate: c.immediate ?? true, intensity: c.intensity }]]);
    if (c.danger !== undefined || c.param) calls.push([t, 'setMusicParam', [{ ...(c.param || {}), ...(c.danger !== undefined ? { danger: c.danger } : {}) }]]);
    if (c.play) calls.push([t, 'play', [c.play, {}]]);
  }
}
calls.sort((a, b) => a[0] - b[0]);
say(`${calls.length} engine calls (${thinned} repeats thinned); mix ${JSON.stringify(SETTINGS)}`);

// ------------------------------------------------------------------ the soundtrack
// Without a score of its own, one render: the shots' sounds and the cue sheet's music together.
// With one (the shots file's __trMeta.score), three stems that are balanced afterwards:
//   music  the score's arrangement, alone, on the film's beat grid from its first frame
//   sfx    every sound the game made in the shots, slow motion and all, without its music
//   hits   the designed sounds (booms, risers, a scratch, a rewind) at the times the plan gives
// The render runs in steps of Q samples, and a call lands on the first step at or after its time.
// music.set() starts an immediate switch 30 ms after it is called, so the score is started on a
// step at MUSIC_CALL and its stem is cut from MUSIC_AT: the arrangement's first beat is the
// film's first frame.
const SR = 48000, STEP = 768;
const MUSIC_CALL = (29 * STEP) / SR, MUSIC_AT = MUSIC_CALL + 0.03;
let stems;
if (SCORE) {
  const plan = SCORE.plan(shots.map((s) => ({ id: s.id, at: s.at, dur: s.dur, marks: s.marks })), TOTAL);
  for (const h of plan.hits) if (typeof h[0] !== 'number' || !Number.isFinite(h[0])) throw new Error(`a hit without a time: ${JSON.stringify(h)}`);
  stems = [
    { name: 'music', settings: { master: SETTINGS.master, music: 1, sfx: 0, ambience: 0 }, offset: MUSIC_AT,
      calls: [[0, 'setMusic', ['hush', { immediate: true }]], [MUSIC_CALL, 'setMusic', [SCORE.music, { immediate: true, intensity: 1 }]]] },
    { name: 'sfx', settings: { ...SETTINGS, music: 0 }, offset: 0, calls },
    { name: 'hits', settings: {}, offset: 0, calls: [], hits: plan.hits },
  ];
  say(`score: "${SCORE.music}" from ${rel(path.resolve(path.dirname(FILE), SCORE.entry))}, ${plan.hits.length} designed hits`);
} else {
  stems = [{ name: 'mix', settings: SETTINGS, offset: 0, calls }];
}

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try { return require('playwright'); } catch { /* fall through to the global install */ }
  return require(path.join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'playwright'));
}
/** A 32-bit float WAV, so a stem that peaks over full scale is not clipped before the mix. */
function wavF32(data, channels = 2) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8); head.write('fmt ', 12);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(3, 20); head.writeUInt16LE(channels, 22); head.writeUInt32LE(SR, 24);
  head.writeUInt32LE(SR * channels * 4, 28); head.writeUInt16LE(channels * 4, 32); head.writeUInt16LE(32, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
mkdirSync(OUT, { recursive: true });
const bundle = path.join(OUT, 'audio-bundle.js');
const entry = SCORE ? path.resolve(path.dirname(FILE), SCORE.entry) : path.join(root, 'src/client/src/audio/index.js');
await build({ entryPoints: [entry], bundle: true, format: 'iife', globalName: 'ChromaAudio', target: 'es2022', outfile: bundle, logLevel: 'error' });
const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const mixPath = path.join(OUT, 'score-mix.wav'), wavPath = path.join(OUT, 'score.wav');
const stemPath = (name) => path.join(OUT, `stem-${name}.wav`);
try {
  for (const stem of stems) {
    // a fresh page each: nothing one stem's engine left behind reaches the next
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
    await page.setContent('<!doctype html><title>score</title>');
    await page.addScriptTag({ content: readFileSync(bundle, 'utf8') });
    const t0 = Date.now(), len = TOTAL + stem.offset + 0.5;
    const info = await page.evaluate(async ({ calls, hits, len, settings, step }) => {
      const SR = 48000;
      // the engine's per-play variation, from a fixed seed: the same soundtrack every run
      let seed = 0x5eed;
      Math.random = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const ctx = new OfflineAudioContext(2, Math.ceil(len * SR), SR);
      let i = 0;
      if (hits && hits.length) {
        const out = ctx.createGain();
        out.connect(ctx.destination);
        for (const [t, kind, ...rest] of hits) window.ChromaAudio.designed[kind](ctx, out, t, ...rest);
      }
      if (calls.length) {
        const A = window.ChromaAudio.createAudio(settings, { context: ctx });
        A.unlock();
        const run = (t) => { while (i < calls.length && calls[i][0] <= t) { const [, name, args] = calls[i++]; A[name](...args); } };
        run(0);
        const n = Math.floor((len * SR) / step);
        for (let k = 1; k < n; k++) {
          const t = (k * step) / SR;
          ctx.suspend(t).then(() => { try { run(t); A.update(step / SR); } finally { ctx.resume(); } });
        }
      }
      const buf = await ctx.startRendering();
      window.__stem = buf;
      const L = buf.getChannelData(0), R = buf.getChannelData(1);
      let peak = 0, s2 = 0, nan = 0;
      for (let j = 0; j < L.length; j++) {
        const a = L[j], b = R[j];
        if (!Number.isFinite(a) || !Number.isFinite(b)) { nan++; L[j] = 0; R[j] = 0; continue; }
        peak = Math.max(peak, Math.abs(a), Math.abs(b)); s2 += a * a + b * b;
      }
      return { len: L.length, peak, rms: Math.sqrt(s2 / (2 * L.length)), nan, played: i };
    }, { calls: stem.calls, hits: stem.hits || [], len, settings: stem.settings, step: STEP });
    say(`${stem.name}: ${info.played}/${stem.calls.length} calls${stem.hits ? `, ${stem.hits.length} hits` : ''}, ${(info.len / SR).toFixed(1)} s rendered in ${((Date.now() - t0) / 1000).toFixed(1)} s; peak ${info.peak.toFixed(3)}, rms ${info.rms.toFixed(4)}, nan ${info.nan}`);
    if (info.nan) throw new Error(`the ${stem.name} stem has NaN samples`);
    // out of the page ten seconds at a time, interleaved float, from the stem's offset on
    const chunks = [], from0 = Math.round(stem.offset * SR), end = from0 + Math.round((TOTAL + 0.5) * SR);
    for (let from = from0; from < Math.min(end, info.len); from += SR * 10) {
      chunks.push(Buffer.from(await page.evaluate(({ from, to }) => {
        const buf = window.__stem, L = buf.getChannelData(0), R = buf.getChannelData(1);
        const out = new Float32Array((to - from) * 2);
        for (let j = from; j < to; j++) { out[(j - from) * 2] = L[j]; out[(j - from) * 2 + 1] = R[j]; }
        const bytes = new Uint8Array(out.buffer);
        let bin = '';
        for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
        return btoa(bin);
      }, { from, to: Math.min(from + SR * 10, end, info.len) }), 'base64'));
    }
    writeFileSync(stemPath(stem.name), wavF32(Buffer.concat(chunks)));
    if (errors.length) say(`  page said: ${[...new Set(errors)].slice(0, 8).join(' | ')}`);
    await page.close();
  }
} finally {
  await browser.close();
}
// the stems together: each at its weight, a short fade in, and out with the picture's last fade
const W8 = SCORE ? { music: 1, sfx: 0.75, hits: 0.9, ...(SCORE.mix || {}) } : { mix: 1 };
for (const kv of (arg('stems', '') || '').split(',').filter(Boolean)) { const [k, v] = kv.split('='); W8[k] = Number(v); }
{
  const ins = stems.flatMap((st) => ['-i', stemPath(st.name)]);
  const g = stems.map((st, i) => `[${i}:a]atrim=end=${(TOTAL + 0.3).toFixed(3)},volume=${W8[st.name] ?? 1}[s${i}]`);
  g.push(`${stems.map((_, i) => `[s${i}]`).join('')}amix=inputs=${stems.length}:normalize=0:duration=longest,afade=t=in:d=0.25,afade=t=out:st=${(TOTAL - 1.2).toFixed(3)}:d=1.2[m]`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...ins, '-filter_complex', g.join(';'), '-map', '[m]', '-c:a', 'pcm_f32le', mixPath]);
  say(`mixed ${stems.map((st) => `${st.name} ${W8[st.name] ?? 1}`).join(', ')}`);
}
// ------------------------------------------------------------------ mastering
// The game's mix is built to sit under play, and swings 12 LU from the trail to the fight; a
// trailer wants it closer. Measure after the compressor, then make up to the target.
const COMP = 'acompressor=threshold=0.05:ratio=2:attack=10:release=250:knee=4';
const TARGET = META.loudness ?? -15.5;
const CEILING = 0.84; // the limiter's, -1.5 dBFS; latency=1 keeps its 3 ms lookahead from delaying the score
const measure = (file, filters = '') => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', `${filters ? filters + ',' : ''}ebur128=peak=true`, '-f', 'null', '-'], { encoding: 'utf8' });
  const sum = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  const num = (re) => { const m = sum.match(re); return m ? Number(m[1]) : NaN; };
  return { I: num(/I:\s+(-?[\d.]+) LUFS/), LRA: num(/LRA:\s+(-?[\d.]+) LU/), peak: num(/Peak:\s+(-?[\d.]+) dBFS/) };
};
const before = measure(mixPath), squeezed = measure(mixPath, COMP);
if (!Number.isFinite(squeezed.I)) throw new Error('could not measure the mix');
const makeup = TARGET - squeezed.I;
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mixPath, '-af', `${COMP},volume=${makeup.toFixed(2)}dB,alimiter=limit=${CEILING}:attack=3:release=80:level=false:latency=1`, '-c:a', 'pcm_s16le', wavPath]);
const after = measure(wavPath);
say(`mastered: ${before.I} LUFS, LRA ${before.LRA} LU -> ${after.I} LUFS, LRA ${after.LRA} LU, peak ${after.peak} dBFS (makeup ${makeup.toFixed(1)} dB)`);
say(`wrote ${rel(wavPath)}`);
if (AUDIO_ONLY) process.exit(0);

// ------------------------------------------------------------------ the picture
const seq = path.join(OUT, 'seq');
rmSync(seq, { recursive: true, force: true });
mkdirSync(seq, { recursive: true });
let k = 0;
for (const s of shots) {
  for (let f = 0; f < s.frames; f++) {
    const src = path.join(OUT, 'frames', s.id, `${String(f).padStart(5, '0')}.jpg`);
    if (!existsSync(src)) throw new Error(`missing frame ${src}`);
    symlinkSync(src, path.join(seq, `${String(k++).padStart(6, '0')}.jpg`));
  }
}
// ------------------------------------------------------------------ the two together
// The frames are JPEG, which is BT.601 at full range. The video is BT.709 at limited range, and
// is tagged so, which is what players assume of HD. An ident that does not say is taken as BT.709.
// The change of standard goes through RGB. With ffmpeg's default rounding that step alone costs
// 9 dB of PSNR. With accurate rounding and full-resolution chroma the whole encode costs 0.4 dB
// (measured against the captured frames).
const fps = shots[0].fps, W = shots[0].w, H = shots[0].h;
const samples = (n) => Math.round((n * SR) / fps); // the sound that lasts n frames
const fit = (matrix, range) => `scale=${W}:${H}:force_original_aspect_ratio=decrease` +
  ':flags=lanczos+accurate_rnd+full_chroma_int+full_chroma_inp' +
  `:in_color_matrix=${matrix}:in_range=${range}:out_color_matrix=bt709:out_range=tv` +
  `,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;
const stereo = 'aformat=sample_fmts=fltp:channel_layouts=stereo';
const inputs = [], graph = [], parts = [];
let frames = k;
if (intro) {
  // its own frame rate becomes the trailer's, and its sound is cut to the length of its picture.
  // The sound is brought to the trailer's loudness, never past the trailer's ceiling; a silent or
  // nearly silent track is left as it is. Then a breath of black and silence, and the trailer's
  // own fade up.
  const n = Math.round(intro.dur * fps), gap = Math.round(0.5 * fps);
  const loud = intro.hasAudio ? measure(INTRO) : null;
  const room = Number.isFinite(loud?.peak) ? 20 * Math.log10(CEILING) - loud.peak : 0;
  const gain = loud?.I > -60 ? Math.min(TARGET - loud.I, room) : 0;
  const matrix = /bt470|smpte170|601/.test(intro.v.color_space || '') ? 'bt601' : 'bt709';
  inputs.push('-i', INTRO);
  graph.push(`[0:v]setpts=PTS-STARTPTS,fps=${fps},${fit(matrix, intro.v.color_range === 'pc' ? 'full' : 'tv')},` +
    `tpad=stop=-1:stop_mode=clone,trim=end_frame=${n}[iv]`);
  graph.push(intro.hasAudio
    ? `[0:a]aresample=${SR}:async=1:first_pts=0,${stereo},volume=${gain.toFixed(2)}dB,apad,atrim=end_sample=${samples(n)}[ia]`
    : `anullsrc=r=${SR}:cl=stereo,atrim=end_sample=${samples(n)}[ia]`);
  graph.push(`color=c=black:s=${W}x${H}:r=${fps},format=yuv420p,setsar=1,trim=end_frame=${gap}[gv]`);
  graph.push(`anullsrc=r=${SR}:cl=stereo,atrim=end_sample=${samples(gap)}[ga]`);
  parts.push('[iv][ia]', '[gv][ga]');
  frames += n + gap;
  say(`intro ${rel(INTRO)}: ${n} frames at ${fps} fps, ` +
    (loud ? `${loud.I} LUFS, peak ${loud.peak} dBFS, level ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB` : 'silent') +
    `, then ${gap} frames of black`);
}
const at0 = intro ? 1 : 0; // the input index of the frames; the score is the next one
inputs.push('-framerate', String(fps), '-i', path.join(seq, '%06d.jpg'), '-i', wavPath);
// the film's own first and last frames are a dark brown; a third of a second from and to true
// black makes it start and end on black, and meet the ident's black without a step. The filter
// shows frame s of a fade-in black and frame s + n of a fade-out black, so the fade-out starts
// one frame earlier than k - ramp for the last frame, k - 1, to be black.
const ramp = Math.round(fps / 3);
graph.push(`[${at0}:v]${fit('bt601', 'full')},fade=t=in:s=0:n=${ramp},fade=t=out:s=${k - 1 - ramp}:n=${ramp}[tv]`);
graph.push(`[${at0 + 1}:a]${stereo},apad,atrim=end_sample=${samples(k)}[ta]`);
parts.push('[tv][ta]');
graph.push(`${parts.join('')}concat=n=${parts.length}:v=1:a=1[v][a]`); // a part is a picture and its sound
// Level 4.1 (four reference frames at 1080p, not the five of preset slow) is what phones and TVs
// promise to play. The bitrate cap sits above the trailer's own peaks (16.5 and 6.7 Mbit/s over
// any second), so it only reins in what cannot be compressed, like an ident's full-screen static,
// which otherwise peaks near 90 Mbit/s and stalls a stream. Chroma is where JPEG put it: centred.
const encode = (out, crf, audioRate, maxMbit) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs,
  '-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[a]',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-level:v', '4.1',
  '-maxrate', `${maxMbit}M`, '-bufsize', `${2 * maxMbit}M`,
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-chroma_sample_location', 'center',
  '-c:a', 'aac', '-b:a', audioRate, '-movflags', '+faststart', out], { stdio: 'inherit' });
const mb = (f) => `${(statSync(f).size / 1e6).toFixed(0)} MB`;
const NAME = META.name || 'chroma-gulch-trailer';
const mp4 = path.join(OUT, `${NAME}.mp4`);
encode(mp4, 17, '192k', 20);
say(`wrote ${rel(mp4)}: ${frames} frames, ${(frames / fps).toFixed(2)} s, ${mb(mp4)}`);
// the same frames and sound, lighter: the difference is hard to see, and it is well under half the size
const small = path.join(OUT, `${NAME}-small.mp4`);
encode(small, 23, '160k', 8);
say(`wrote ${rel(small)}: ${mb(small)}`);
