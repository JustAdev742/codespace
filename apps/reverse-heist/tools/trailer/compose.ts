// The trailer's edit: plates (camera footage rendered by the engine), the real desk filmed
// frame by frame, title cards, the crew's radio as the desk's scanner shows it, the morning
// paper and the end card, composed one frame at a time from edl.json.

export const FPS = 30;
const W = 1920;
const H = 1080;

type Rect = [number, number, number, number];
type In = "power" | "switch" | "flash" | "fade";
interface Clip {
  id: string;
  kind: "black" | "plate" | "desk" | "card" | "paper" | "logo";
  at: number;
  dur: number;
  in?: In;
  // desk
  src?: string;
  from?: number;
  rect?: [Rect, Rect];
  // card
  lines?: string[];
  style?: "hit";
  stamp?: string;
  /** brightness and contrast for a plate that came out too dark to read */
  grade?: { brightness?: number; contrast?: number };
}
interface Radio {
  at: number;
  dur: number;
  who: string;
  text: string;
  /** seconds after `at` when the words come through; null keeps it noise */
  clearAt: number | null;
}
export interface Edl {
  fps: number;
  bpm: number;
  length: number;
  clips: Clip[];
  radio: Radio[];
  /** small print over the picture, bottom right */
  notes?: { at: number; dur: number; text: string }[];
  logo: { tagline: string; cta: string; url: string; features: string };
  paper: { src: string };
}

const PAPER = "#e8e2d0";
const RED = "#ff5a4e";
const AMBER = "#ffb547";
const BASE = "/tools/trailer/out/";

let edl: Edl;
const out = document.createElement("canvas");
out.width = W;
out.height = H;
const ctx = out.getContext("2d")!;

// ---------------------------------------------------------------- utilities

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (k: number) => {
  k = clamp(k);
  return k * k * (3 - 2 * k);
};
const easeOut = (k: number) => 1 - (1 - clamp(k)) ** 3;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const pad = (n: number) => String(Math.max(0, n)).padStart(4, "0");

/** a deterministic random in 0..1 from integers */
function hash(a: number, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const images = new Map<string, Promise<HTMLImageElement | null>>();
function image(url: string): Promise<HTMLImageElement | null> {
  let p = images.get(url);
  if (!p) {
    p = new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = url;
    });
    images.set(url, p);
    // keep the cache to the frames around the playhead
    if (images.size > 48) images.delete(images.keys().next().value!);
  }
  return p;
}

function font(weight: number, size: number, family: "label" | "mono" | "body") {
  const fam = family === "label" ? '"Barlow Condensed"' : family === "mono" ? '"IBM Plex Mono"' : '"IBM Plex Sans"';
  return `${weight} ${size}px ${fam}`;
}

// grain and vignette, made once
const grains: HTMLCanvasElement[] = [];
function makeGrain() {
  for (let g = 0; g < 8; g++) {
    const c = document.createElement("canvas");
    c.width = 960;
    c.height = 540;
    const x = c.getContext("2d")!;
    const id = x.createImageData(960, 540);
    for (let i = 0; i < id.data.length; i += 4) {
      const v = Math.floor(hash(i, g, 7) * 255);
      id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
      id.data[i + 3] = 255;
    }
    x.putImageData(id, 0, 0);
    grains.push(c);
  }
}
const vignette = document.createElement("canvas");
function makeVignette() {
  vignette.width = W;
  vignette.height = H;
  const x = vignette.getContext("2d")!;
  const g = x.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 1.05);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,0.55)");
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
}

// ---------------------------------------------------------------- transitions

/** a tube coming on: a line across the middle opening to the full frame through a wash of white (as the desk's screens do) */
function powerOn(k: number) {
  const line = Math.min(1, k / 0.22);
  const open = k < 0.22 ? 0 : 1 - (1 - (k - 0.22) / 0.78) ** 3;
  const half = Math.max(2, (H / 2) * open);
  const cx = W / 2;
  const hw = (W / 2) * (0.15 + 0.85 * line);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H / 2 - half);
  ctx.fillRect(0, H / 2 + half, W, H / 2 - half);
  if (hw < W / 2) {
    ctx.fillRect(0, H / 2 - half, cx - hw, half * 2);
    ctx.fillRect(cx + hw, H / 2 - half, cx - hw, half * 2);
  }
  ctx.fillStyle = `rgba(225,240,232,${(0.85 * (1 - open) ** 1.5).toFixed(3)})`;
  ctx.fillRect(cx - hw, H / 2 - half, hw * 2, half * 2);
}

/** the desk's camera switch: a roll of static over the new picture */
function switchStatic(sinceMs: number, f: number) {
  const k = 1 - sinceMs / 300;
  if (k <= 0) return;
  ctx.fillStyle = `rgba(200,210,205,${0.4 * k})`;
  for (let y = 0; y < H; y += 5) if (hash(y, f, 3) < 0.55) ctx.fillRect(0, y, W, 2 + hash(y, f, 4) * 4);
  ctx.fillStyle = `rgba(0,0,0,${0.55 * k})`;
  ctx.fillRect(0, ((sinceMs / 300) * H) % H, W, H * 0.18);
}

/** horizontal tearing and colour split, for a cut that lands hard */
function tear(strength: number, f: number) {
  if (strength <= 0) return;
  const snap = document.createElement("canvas");
  snap.width = W;
  snap.height = H;
  snap.getContext("2d")!.drawImage(out, 0, 0);
  const bands = 7;
  for (let b = 0; b < bands; b++) {
    const y = Math.floor(hash(b, f, 11) * H);
    const h = 10 + Math.floor(hash(b, f, 12) * 70);
    const dx = (hash(b, f, 13) - 0.5) * 120 * strength;
    ctx.drawImage(snap, 0, y, W, h, dx, y, W, h);
  }
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 0.35 * strength;
  ctx.filter = "sepia(1) saturate(6) hue-rotate(-50deg)";
  ctx.drawImage(snap, 8 * strength, 0);
  ctx.filter = "none";
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}

// ---------------------------------------------------------------- clips

async function drawPlate(c: Clip, i: number) {
  const im = await image(`${BASE}plates/${c.id}/${pad(i)}.jpg`);
  if (!im) return;
  if (c.grade) ctx.filter = `brightness(${c.grade.brightness ?? 1}) contrast(${c.grade.contrast ?? 1})`;
  ctx.drawImage(im, 0, 0, W, H);
  ctx.filter = "none";
}

async function drawDesk(c: Clip, i: number, local: number) {
  const im = await image(`${BASE}${c.src}/${pad((c.from ?? 0) + i)}.jpg`);
  if (!im) return;
  const [a, b] = c.rect ?? [
    [0, 0, im.width, im.height],
    [0, 0, im.width, im.height],
  ];
  const k = smooth(local / c.dur);
  const r = a.map((v, j) => lerp(v, b[j], k));
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(im, r[0], r[1], r[2], r[3], 0, 0, W, H);
}

/** draws a line of card text with *red* words, centred, with the given tracking (em) */
function cardLine(text: string, y: number, size: number, track: number, alpha: number) {
  ctx.font = font(700, size, "label");
  ctx.letterSpacing = `${track}em`;
  const parts = text.split(/(\*[^*]+\*)/).filter(Boolean);
  const widths = parts.map((p) => ctx.measureText(p.replace(/\*/g, "")).width);
  // measureText includes the trailing tracking of the last letter; take it off so the line centres
  const total = widths.reduce((s, w) => s + w, 0) - track * size;
  let x = W / 2 - total / 2;
  parts.forEach((p, j) => {
    const red = p.startsWith("*");
    const t = p.replace(/\*/g, "");
    ctx.globalAlpha = alpha;
    if (red) {
      ctx.shadowColor = "rgba(255,90,78,0.65)";
      ctx.shadowBlur = 36;
      ctx.fillStyle = RED;
    } else {
      ctx.shadowColor = "rgba(232,226,208,0.18)";
      ctx.shadowBlur = 40;
      ctx.fillStyle = PAPER;
    }
    ctx.fillText(t, x, y);
    x += widths[j];
  });
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  ctx.letterSpacing = "0px";
}

function drawCard(c: Clip, local: number, f: number) {
  ctx.fillStyle = "#030404";
  ctx.fillRect(0, 0, W, H);
  // faint scan texture
  ctx.fillStyle = "rgba(255,255,255,0.018)";
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  const lines = c.lines ?? [];
  const hit = c.style === "hit";
  const size = hit ? 168 : lines.length > 1 ? 118 : 132;
  const lh = size * 1.02;
  const k = local / c.dur;
  const alpha = hit ? 1 : easeOut(local / 0.3);
  const track = hit ? 0.1 + 0.03 * easeOut(k) : 0.06 + 0.07 * easeOut(k);
  const scale = hit ? 1 + 0.12 * (1 - easeOut(local / 0.22)) : 1.035 - 0.035 * easeOut(k);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(scale, scale);
  ctx.translate(-W / 2, -H / 2);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const y0 = H / 2 - ((lines.length - 1) * lh) / 2 + size * 0.04;
  lines.forEach((l, j) => cardLine(l, y0 + j * lh, size, track, alpha));
  ctx.restore();
  if (c.stamp) {
    ctx.font = font(500, 26, "mono");
    ctx.letterSpacing = "0.12em";
    ctx.fillStyle = `rgba(255,181,71,${0.85 * alpha})`;
    ctx.textAlign = "center";
    ctx.fillText(c.stamp, W / 2, y0 - size * 0.95);
    ctx.textAlign = "left";
    ctx.letterSpacing = "0px";
  }
  if (hit && local < 0.12) {
    ctx.fillStyle = `rgba(255,90,78,${0.35 * (1 - local / 0.12)})`;
    ctx.fillRect(0, 0, W, H);
  }
  void f;
}

async function drawPaper(c: Clip, local: number) {
  ctx.fillStyle = "#0b0d0e";
  ctx.fillRect(0, 0, W, H);
  const im = await image(`${BASE}${edl.paper.src}`);
  if (!im) return;
  const k = local / c.dur;
  // it lands on the desk, then the camera creeps in on the headline
  const land = easeOut(local / 0.45);
  const scale = lerp(1.18, 1.0, land) * lerp(1, 1.06, smooth(k));
  const rot = lerp(-4.5, -1.2, land) + lerp(0, 0.6, smooth(k));
  const fit = Math.min((W * 0.86) / im.width, (H * 0.9) / im.height);
  ctx.save();
  ctx.translate(W / 2 + lerp(0, 40, smooth(k)), H / 2 + lerp(0, 24, smooth(k)));
  ctx.rotate((rot * Math.PI) / 180);
  ctx.scale(scale * fit, scale * fit);
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 24;
  ctx.drawImage(im, -im.width / 2, -im.height / 2);
  ctx.restore();
  // a desk lamp's pool of light
  const g = ctx.createRadialGradient(W * 0.42, H * 0.38, 80, W * 0.5, H * 0.5, W * 0.75);
  g.addColorStop(0, "rgba(255,236,200,0.06)");
  g.addColorStop(1, "rgba(0,0,0,0.55)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function spaced(text: string, x: number, y: number, size: number, weight: number, family: "label" | "mono" | "body", track: number, color: string, alpha: number) {
  ctx.font = font(weight, size, family);
  ctx.letterSpacing = `${track}em`;
  const w = ctx.measureText(text).width - track * size;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillText(text, x - w / 2, y);
  ctx.globalAlpha = 1;
  ctx.letterSpacing = "0px";
  return w;
}

async function drawLogo(c: Clip, local: number, i: number, f: number) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  const bg = await image(`${BASE}plates/logo-bg/${pad(i)}.jpg`);
  if (bg) {
    ctx.filter = "blur(2px) brightness(0.42) saturate(0.7)";
    ctx.drawImage(bg, 0, 0, W, H);
    ctx.filter = "none";
  }
  const g = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.1, W / 2, H / 2, H);
  g.addColorStop(0, "rgba(0,0,0,0.2)");
  g.addColorStop(1, "rgba(0,0,0,0.85)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.textBaseline = "middle";
  // the name comes on like a screen: a line, then the full height
  const on = clamp((local - 0.35) / 0.55);
  if (on > 0) {
    const size = 196;
    const track = 0.13 + 0.05 * (1 - easeOut((local - 0.35) / 2.2));
    const y = H * 0.43;
    ctx.save();
    const half = on < 0.25 ? 3 : (size * 0.62) * easeOut((on - 0.25) / 0.75);
    ctx.beginPath();
    ctx.rect(0, y - half, W, half * 2);
    ctx.clip();
    ctx.font = font(700, size, "label");
    ctx.letterSpacing = `${track}em`;
    const left = "REVERSE";
    const dash = "-";
    const right = "HEIST";
    const wl = ctx.measureText(left).width;
    const wd = ctx.measureText(dash).width;
    const wr = ctx.measureText(right).width - track * size;
    let x = W / 2 - (wl + wd + wr) / 2;
    const jitter = local < 1.1 ? (hash(f, 1, 9) - 0.5) * 10 * (1 - (local - 0.35) / 0.75) : 0;
    ctx.shadowColor = "rgba(232,226,208,0.22)";
    ctx.shadowBlur = 60;
    ctx.fillStyle = PAPER;
    ctx.fillText(left, x + jitter, y);
    x += wl;
    ctx.shadowColor = "rgba(255,90,78,0.75)";
    ctx.shadowBlur = 40;
    ctx.fillStyle = RED;
    ctx.fillText(dash, x, y);
    x += wd;
    ctx.shadowColor = "rgba(232,226,208,0.22)";
    ctx.shadowBlur = 60;
    ctx.fillStyle = PAPER;
    ctx.fillText(right, x - jitter, y);
    ctx.shadowBlur = 0;
    ctx.letterSpacing = "0px";
    ctx.restore();
    if (on < 1) {
      ctx.fillStyle = `rgba(232,240,236,${0.7 * (1 - on)})`;
      ctx.fillRect(0, y - half, W, half * 2);
    }
  }
  const L = edl.logo;
  const tag = easeOut((local - 1.9) / 0.8);
  if (tag > 0) spaced(L.tagline, W / 2, H * 0.43 + 150, 44, 600, "label", 0.34, "#c9cbc2", tag);
  const cta = easeOut((local - 5.6) / 0.7);
  if (cta > 0) {
    // a hairline between the name and the call to action
    ctx.fillStyle = `rgba(232,226,208,${0.25 * cta})`;
    ctx.fillRect(W / 2 - 160 * cta, H * 0.43 + 214, 320 * cta, 2);
    spaced(L.cta, W / 2, H * 0.43 + 278, 46, 700, "label", 0.22, AMBER, cta);
    spaced(L.url, W / 2, H * 0.43 + 344, 40, 500, "mono", 0.02, PAPER, cta);
  }
  const feat = easeOut((local - 7.0) / 0.8);
  if (feat > 0) spaced(L.features, W / 2, H - 84, 26, 400, "body", 0.04, "#8c938d", feat);
  // out to black at the very end
  const end = clamp((local - (c.dur - 1.2)) / 1.2);
  if (end > 0) {
    ctx.fillStyle = `rgba(0,0,0,${end})`;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------------------------------------------------------------- the scanner

const NOISE = "▒";
const SCRAMBLE = "▒░▓#/\\|=+-";

function radioText(r: Radio, local: number, f: number): { who: string; text: string; clear: boolean } {
  const chars = [...r.text];
  if (r.clearAt === null || local < r.clearAt) {
    return { who: r.clearAt === null ? r.who : "UNKNOWN", text: chars.map((ch) => (ch === " " ? " " : NOISE)).join(""), clear: false };
  }
  const k = clamp((local - r.clearAt) / 0.42);
  if (k >= 1) return { who: r.who, text: `“${r.text}”`, clear: true };
  const n = chars.length;
  const s = chars
    .map((ch, i) => {
      if (ch === " ") return " ";
      const at = i / n;
      if (k > at + 0.12) return ch;
      if (k > at - 0.1) return SCRAMBLE[Math.floor(hash(i, f, 21) * SCRAMBLE.length)];
      return NOISE;
    })
    .join("");
  return { who: k > 0.5 ? r.who : "UNKNOWN", text: k > 0.5 ? `“${s}”` : s, clear: k > 0.5 };
}

function drawRadio(t: number, f: number) {
  const live = edl.radio.filter((r) => t >= r.at && t < r.at + r.dur);
  // newest at the bottom, like the desk's scanner
  live.forEach((r, j) => {
    const local = t - r.at;
    const { who, text, clear } = radioText(r, local, f);
    const enter = easeOut(local / 0.26);
    const exit = clamp((r.at + r.dur - t) / 0.2);
    const alpha = Math.min(enter, exit);
    const x = 64 - 18 * (1 - enter);
    const y = H - 150 - (live.length - 1 - j) * 70;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textBaseline = "middle";
    ctx.font = font(600, 30, "label");
    ctx.letterSpacing = "0.1em";
    const ww = ctx.measureText(who).width;
    ctx.font = font(500, 31, "mono");
    ctx.letterSpacing = clear ? "0px" : "0.04em";
    const tw = ctx.measureText(text).width;
    const bw = 22 + ww + 16 + tw + 22;
    ctx.fillStyle = "rgba(6,8,9,0.84)";
    ctx.fillRect(x, y - 30, bw, 60);
    ctx.fillStyle = clear ? AMBER : "#5a6168";
    ctx.fillRect(x, y - 30, 5, 60);
    ctx.font = font(600, 30, "label");
    ctx.letterSpacing = "0.1em";
    ctx.fillStyle = clear ? AMBER : "#8f979e";
    ctx.fillText(who, x + 22, y + 1);
    ctx.font = font(500, 31, "mono");
    ctx.letterSpacing = clear ? "0px" : "0.04em";
    ctx.fillStyle = clear ? "#f1ead6" : "#8f979e";
    ctx.fillText(text, x + 22 + ww + 16, y + 1);
    ctx.restore();
  });
}

// ---------------------------------------------------------------- the frame

export async function loadEdl() {
  edl = await (await fetch("/tools/trailer/edl.json", { cache: "no-store" })).json();
  if (!grains.length) makeGrain();
  if (!vignette.width || vignette.width !== W) makeVignette();
  await document.fonts.load(font(700, 100, "label"));
  await document.fonts.load(font(600, 100, "label"));
  await document.fonts.load(font(500, 30, "mono"));
  await document.fonts.load(font(400, 30, "body"));
  return edl;
}

export function edlNow() {
  return edl;
}

export async function compose(f: number): Promise<HTMLCanvasElement> {
  const t = f / FPS;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = "none";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  const clip = edl.clips.find((c) => t >= c.at - 1e-6 && t < c.at + c.dur - 1e-6);
  let footage = false;
  if (clip) {
    const startF = Math.round(clip.at * FPS);
    const i = f - startF;
    const local = i / FPS;
    switch (clip.kind) {
      case "plate":
        await drawPlate(clip, i);
        footage = true;
        break;
      case "desk":
        await drawDesk(clip, i, local);
        footage = true;
        break;
      case "card":
        drawCard(clip, local, f);
        break;
      case "paper":
        await drawPaper(clip, local);
        break;
      case "logo":
        await drawLogo(clip, local, i, f);
        break;
      default:
        break;
    }
    const ms = local * 1000;
    if (clip.in === "power" && local < 0.62) powerOn(local / 0.62);
    if (clip.in === "switch") switchStatic(ms, f);
    if (clip.in === "flash") {
      if (i < 2) {
        ctx.fillStyle = `rgba(240,244,240,${i === 0 ? 0.85 : 0.35})`;
        ctx.fillRect(0, 0, W, H);
      }
      switchStatic(ms, f);
      if (i < 4) tear(1 - i / 4, f);
    }
    if (clip.in === "fade" && local < 0.5) {
      ctx.fillStyle = `rgba(0,0,0,${1 - smooth(local / 0.5)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
  drawRadio(t, f);
  for (const n of edl.notes ?? []) {
    if (t < n.at || t >= n.at + n.dur) continue;
    const k = Math.min(easeOut((t - n.at) / 0.6), clamp((n.at + n.dur - t) / 0.6));
    ctx.font = font(500, 17, "mono");
    ctx.letterSpacing = "0.18em";
    ctx.textBaseline = "alphabetic";
    const w = ctx.measureText(n.text).width;
    ctx.fillStyle = `rgba(200,204,196,${0.55 * k})`;
    ctx.fillText(n.text, W - 64 - w, H - 46);
    ctx.letterSpacing = "0px";
  }
  // finishing: a little grain over everything, a vignette over the footage
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = footage ? 0.07 : 0.05;
  ctx.drawImage(grains[f % grains.length], 0, 0, W, H);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (footage) ctx.drawImage(vignette, 0, 0);
  return out;
}
