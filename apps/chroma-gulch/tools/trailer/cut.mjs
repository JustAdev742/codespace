#!/usr/bin/env node
// Puts the trailer together from what capture.mjs left in the out folder:
//
//   1. the soundtrack: every sound call the game made during each shot (shots/<id>.json), played
//      back shot after shot through the game's own audio engine in an OfflineAudioContext, with
//      the music driven by the cue sheet below instead of the game's per-phase states, so the
//      score carries across the cuts. Loops a shot started are stopped at its cut.
//   2. the picture: the shots' frames in the order the shots file gives them, at 30 fps.
//   3. mastering: a gentle compressor, the gain for -15.5 LUFS, and a limiter at -1.5 dBFS (ffmpeg)
//   4. the two together: out/chroma-gulch-trailer.mp4 (H.264 High at Level 4.1, AAC, about 8 Mbit/s),
//      a lighter copy for phones, out/chroma-gulch-trailer-small.mp4 (about 3 Mbit/s), and out/score.wav.
//      --intro puts a studio ident first, fitted to the trailer's size, frame rate, colour and
//      loudness, then half a second of black. The ident is not part of the repository.
//
//   node tools/trailer/cut.mjs [--out dist/trailer] [--file tools/trailer/shots.js] [--audio-only]
//                              [--mix music=1,sfx=0.8,ambience=0.5] [--intro studio-ident.mp4]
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
function shotOrder() {
  const window = {};
  new Function('window', readFileSync(FILE, 'utf8'))(window);
  return window.__trShots.map((s) => s.id);
}
const order = shotOrder();
const shots = [];
let at = 0;
for (const id of order) {
  const f = path.join(OUT, 'shots', `${id}.json`);
  if (!existsSync(f)) throw new Error(`no capture of "${id}" in ${OUT}/shots: run capture.mjs first`);
  const s = JSON.parse(readFileSync(f, 'utf8'));
  const dur = s.frames / s.fps;
  shots.push({ ...s, at, dur, marks: s.marks || {} });
  at += dur;
}
const TOTAL = at;
say(`${shots.length} shots, ${TOTAL.toFixed(2)} s`);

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
for (const c of CUES) {
  const s = shots.find((x) => x.id === c.shot);
  if (!s) continue;
  const t = s.at + Math.min(s.dur, typeof c.t === 'function' ? c.t(s.marks) : c.t);
  if (c.music) calls.push([t, 'setMusic', [c.music, { immediate: c.immediate ?? true, intensity: c.intensity }]]);
  if (c.danger !== undefined || c.param) calls.push([t, 'setMusicParam', [{ ...(c.param || {}), ...(c.danger !== undefined ? { danger: c.danger } : {}) }]]);
  if (c.play) calls.push([t, 'play', [c.play, {}]]);
}
calls.sort((a, b) => a[0] - b[0]);
say(`${calls.length} engine calls (${thinned} repeats thinned); mix ${JSON.stringify(SETTINGS)}`);

// ------------------------------------------------------------------ the soundtrack
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try { return require('playwright'); } catch { /* fall through to the global install */ }
  return require(path.join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'playwright'));
}
mkdirSync(OUT, { recursive: true });
const bundle = path.join(OUT, 'audio-bundle.js');
await build({ entryPoints: [path.join(root, 'src/client/src/audio/index.js')], bundle: true, format: 'iife', globalName: 'ChromaAudio', target: 'es2022', outfile: bundle, logLevel: 'error' });
const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const mixPath = path.join(OUT, 'score-mix.wav'), wavPath = path.join(OUT, 'score.wav');
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  await page.setContent('<!doctype html><title>score</title>');
  await page.addScriptTag({ content: readFileSync(bundle, 'utf8') });
  const t0 = Date.now();
  const info = await page.evaluate(async ({ calls, total, settings }) => {
    const SR = 48000, Q = 128;
    // the engine's per-play variation, from a fixed seed: the same soundtrack every run
    let seed = 0x5eed;
    Math.random = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const ctx = new OfflineAudioContext(2, Math.ceil((total + 0.5) * SR), SR);
    const A = window.ChromaAudio.createAudio(settings, { context: ctx });
    A.unlock();
    let i = 0;
    const run = (t) => { while (i < calls.length && calls[i][0] <= t) { const [, name, args] = calls[i++]; A[name](...args); } };
    run(0);
    const q = 6 * Q, n = Math.floor(((total + 0.5) * SR) / q);
    for (let k = 1; k < n; k++) {
      const t = (k * q) / SR;
      ctx.suspend(t).then(() => { try { run(t); A.update(q / SR); } finally { ctx.resume(); } });
    }
    const buf = await ctx.startRendering();
    window.__score = buf;
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    let peak = 0, s2 = 0, nan = 0;
    for (let j = 0; j < L.length; j++) {
      const a = L[j], b = R[j];
      if (!Number.isFinite(a) || !Number.isFinite(b)) { nan++; continue; }
      peak = Math.max(peak, Math.abs(a), Math.abs(b)); s2 += a * a + b * b;
    }
    return { len: L.length, peak, rms: Math.sqrt(s2 / (2 * L.length)), nan, played: i };
  }, { calls, total: TOTAL, settings: SETTINGS });
  say(`score: ${info.played}/${calls.length} calls, ${(info.len / 48000).toFixed(1)} s rendered in ${((Date.now() - t0) / 1000).toFixed(1)} s; peak ${info.peak.toFixed(3)}, rms ${info.rms.toFixed(4)}, nan ${info.nan}`);
  if (info.nan) throw new Error('the score has NaN samples');
  // level: peaks to -1 dBFS at most, a short fade in, and out with the picture's last fade
  const gain = Math.min(1.6, 0.89 / Math.max(1e-6, info.peak));
  const chunks = [];
  for (let from = 0; from < info.len; from += 48000 * 10) {
    chunks.push(Buffer.from(await page.evaluate(({ from, gain, total }) => {
      const buf = window.__score, SR = 48000, L = buf.getChannelData(0), R = buf.getChannelData(1);
      const to = Math.min(L.length, from + SR * 10), out = new Int16Array((to - from) * 2);
      const end = Math.round(total * SR), fadeOut = Math.round(1.2 * SR), fadeIn = Math.round(0.25 * SR);
      for (let j = from; j < to; j++) {
        let g = gain;
        if (j < fadeIn) g *= j / fadeIn;
        if (j > end - fadeOut) g *= Math.max(0, (end - j) / fadeOut);
        out[(j - from) * 2] = Math.max(-1, Math.min(1, L[j] * g)) * 32767;
        out[(j - from) * 2 + 1] = Math.max(-1, Math.min(1, R[j] * g)) * 32767;
      }
      const bytes = new Uint8Array(out.buffer);
      let bin = '';
      for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
      return btoa(bin);
    }, { from, gain, total: TOTAL }), 'base64'));
  }
  const data = Buffer.concat(chunks), head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8); head.write('fmt ', 12);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(48000, 24);
  head.writeUInt32LE(48000 * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  writeFileSync(mixPath, Buffer.concat([head, data]));
  say(`mixed (gain ${gain.toFixed(2)})`);
  if (errors.length) say(`page said: ${[...new Set(errors)].slice(0, 8).join(' | ')}`);
} finally {
  await browser.close();
}
// ------------------------------------------------------------------ mastering
// The game's mix is built to sit under play, and swings 12 LU from the trail to the fight; a
// trailer wants it closer. Measure after the compressor, then make up to the target.
const COMP = 'acompressor=threshold=0.05:ratio=2:attack=10:release=250:knee=4';
const TARGET = -15.5;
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
const fps = shots[0].fps, W = shots[0].w, H = shots[0].h, SR = 48000;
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
const mp4 = path.join(OUT, 'chroma-gulch-trailer.mp4');
encode(mp4, 17, '192k', 20);
say(`wrote ${rel(mp4)}: ${frames} frames, ${(frames / fps).toFixed(2)} s, ${mb(mp4)}`);
// the same frames and sound, lighter: the difference is hard to see, and it is well under half the size
const small = path.join(OUT, 'chroma-gulch-trailer-small.mp4');
encode(small, 23, '160k', 8);
say(`wrote ${rel(small)}: ${mb(small)}`);
