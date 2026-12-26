// A bell before it is a bell: how it goes from something somebody has thrown at a wheel to something you could be sung
// out of, and what a name looks like when it has been leant on. And the forty bits of wood the names are on.

import * as THREE from 'three';
import { SLIP } from '../sculpt/hands.ts';
import { faceOf } from '../sculpt/mason.ts';
import { empty, toGeometry, type Skinned } from '../sculpt/mesh.ts';
import { STAMP, WHEEL } from '../sculpt/bench.ts';
import { letters } from '../sculpt/sign.ts';
import type { P3, Skin } from '../sculpt/shape.ts';
import { timber } from '../sculpt/skins.ts';
import { through } from '../sculpt/sweep.ts';
import { STRIPS, type Age, type Clay } from '../sim/clay.ts';
import { clamp, lerp } from '../sim/vec.ts';
import { glyph, setLine } from '../ui/font.ts';
import { fbm3, hash, noise3 } from './noise.ts';
import { paint } from './paint.ts';
import { mixTint } from './palette.ts';
import { LAYER, laid } from './textures.ts';

/** The outline of it, from the lip to the crown, and how big it is. It is a small one of the one it is going to be. */
const K = 0.32;
const OUTLINE = through(([[0.86, 0.0], [0.955, 0.012], [1, 0.06], [0.945, 0.2], [0.8, 0.46], [0.672, 0.82], [0.6, 1.18], [0.558, 1.42], [0.44, 1.56], [0.2, 1.622], [0, 1.632]] as const).map(([r, y]) => [r * K, WHEEL.y + y * K, 0]));
/** Ribs that go all the way round, by how high they are. */
const RIBS = [0.335, 0.655, 1.03, 1.17].map((y) => WHEEL.y + y * K);
/** Where the name goes. */
export const BAND = { y: WHEEL.y + 0.842 * K, half: STAMP.high / 2 } as const;

interface Ring {
  r: number;
  y: number;
  /** Which way out is, going up. */
  out: number;
  up: number;
}
const TALL = 150;
const ROUND = 144;
/** What it is that is on the wheel: how it goes in and out, in even steps, and how far along that is as far as a hand goes. */
interface Shape {
  rings: readonly Ring[];
  /** The top edge of it, for anything that has got one. The rest of it is on the inside. */
  rim: number;
  /** How far over it is to one side, how far out of round, and how much of a mess. */
  lean: number;
  wonky: number;
  lumpy: number;
}
/** The outline again, in even steps, with whatever goes round it. */
function evenly(line: (u: number) => P3, ribs: readonly number[], proud: number): Ring[] {
  const fine = Array.from({ length: 1201 }, (_, i) => line(i / 1200));
  const far = [0];
  for (let i = 1; i < fine.length; i++) far.push((far[i - 1] as number) + Math.hypot(fine[i]![0] - fine[i - 1]![0], fine[i]![1] - fine[i - 1]![1]));
  const all = far.at(-1) as number;
  const list: Ring[] = [];
  let k = 0;
  for (let i = 0; i <= TALL; i++) {
    const want = (i / TALL) * all;
    while (k < far.length - 2 && (far[k + 1] as number) < want) k++;
    const t = (want - (far[k] as number)) / Math.max(1e-9, (far[k + 1] as number) - (far[k] as number));
    const [a, b] = [fine[k]!, fine[k + 1]!];
    list.push({ r: lerp(a[0], b[0], t), y: lerp(a[1], b[1], t), out: 1, up: 0 });
  }
  const bare = list.map((p) => ({ ...p }));
  list.forEach((p, i) => {
    const [a, b] = [bare[Math.max(0, i - 1)] as Ring, bare[Math.min(TALL, i + 1)] as Ring];
    const l = Math.hypot(b.r - a.r, b.y - a.y) || 1;
    const [ou, uu] = [(b.y - a.y) / l, -(b.r - a.r) / l];
    let h = 0;
    for (const y of ribs) h += proud * Math.exp(-(((p.y - y) / 0.0046) ** 2));
    p.r = Math.max(0, p.r + ou * h);
    p.y += uu * h;
  });
  list.forEach((p, i) => {
    const [a, b] = [list[Math.max(0, i - 1)] as Ring, list[Math.min(TALL, i + 1)] as Ring];
    const l = Math.hypot(b.r - a.r, b.y - a.y) || 1;
    [p.out, p.up] = [(b.y - a.y) / l, -(b.r - a.r) / l];
  });
  return list;
}
const RINGS: readonly Ring[] = evenly(OUTLINE, RIBS, 0.0042);

/** Up the outside, over the edge, and down the inside again to the middle of the bottom. */
function pot(points: readonly (readonly [number, number])[], more: Pick<Shape, 'lean' | 'wonky' | 'lumpy'>): Shape {
  const rings = evenly(through(points.map(([r, y]) => [r, WHEEL.y + y, 0] as const)), [], 0);
  const top = rings.reduce((best, p, i) => (p.y > (rings[best] as Ring).y ? i : best), 0);
  return { rings, rim: top / TALL, ...more };
}
/** What comes out when it isn't a bell, and what comes out when it isn't a bell again. */
const SHAPES: readonly [Shape, Shape, Shape] = [
  pot([[0.098, 0], [0.124, 0.004], [0.136, 0.026], [0.142, 0.08], [0.154, 0.135], [0.166, 0.166], [0.158, 0.182], [0.143, 0.174], [0.133, 0.14], [0.123, 0.085], [0.11, 0.04], [0.07, 0.026], [0, 0.024]], { lean: 0.13, wonky: 0.055, lumpy: 0.62 }),
  pot([[0.112, 0], [0.139, 0.005], [0.15, 0.03], [0.149, 0.11], [0.153, 0.19], [0.17, 0.262], [0.196, 0.304], [0.194, 0.317], [0.18, 0.311], [0.157, 0.268], [0.139, 0.19], [0.134, 0.1], [0.122, 0.045], [0.07, 0.03], [0, 0.028]], { lean: 0.035, wonky: 0.018, lumpy: 0.72 }),
  { rings: RINGS, rim: 1, lean: 0, wonky: 0, lumpy: 1 },
];
/** Where on it a hand is, when it is so far up what there is for a hand to go up. */
export const reached = (age: Age, hand: number): number => (age === 2 ? lerp(0.075, 0.815, hand) : lerp(0.05, SHAPES[age].rim - 0.045, hand));

/** What the outline is doing at a place on it, from 0 at the lip to 1 at the crown. */
export function ringAt(v: number, age: Age = 2): Ring {
  const x = clamp(v, 0, 1) * TALL;
  const i = Math.min(TALL - 1, Math.floor(x));
  const { rings } = SHAPES[age];
  const [a, b, t] = [rings[i] as Ring, rings[i + 1] as Ring, x - i];
  return { r: lerp(a.r, b.r, t), y: lerp(a.y, b.y, t), out: lerp(a.out, b.out, t), up: lerp(a.up, b.up, t) };
}
/** And at a height. */
export function ringUp(y: number): Ring {
  let [lo, hi] = [0.03, 1];
  for (let i = 0; i < 22; i++) {
    const m = (lo + hi) / 2;
    if (ringAt(m).y < y) lo = m;
    else hi = m;
  }
  return ringAt(lo);
}

/** Coils, laid round and round by somebody who knew that they were going to be smoothed, and thumbs. */
function lumps(x: number, y: number, z: number): number {
  const a = Math.atan2(x, z);
  const coil = Math.abs(Math.sin(y * 92 + a * 0.5 + 1.6 * noise3(x * 6, y * 5, z * 6)));
  const thumb = noise3(x * 21 + 4, y * 24, z * 21);
  return 0.0075 * (coil ** 0.7 - 0.62) + 0.021 * fbm3(x * 7.5, y * 8.5, z * 7.5) - 0.018 * Math.max(0, thumb - 0.14);
}

/** `dry` is one that has stood on a plank since: all of what was wrong with it is still wrong with it. */
function lathe(tall: number, round: number, age: Age = 2, dry = false): THREE.BufferGeometry {
  const { rim, lean, wonky, lumpy } = SHAPES[age];
  const top = ringAt(rim, age).y;
  const n = (tall + 1) * round;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const color = new Float32Array(n * 3);
  const surf = new Float32Array(n * 4);
  const bake = new Float32Array(n * 2);
  const lump = new Float32Array(n * 4);
  const e = 0.004;
  for (let i = 0; i <= tall; i++) {
    const v = i / tall;
    const g = ringAt(v, age);
    const inside = rim < 1 && v > rim;
    // As far up it as a hand has to go to get there, whichever side of it that is.
    const far = rim === 1 ? v : inside ? 1 - (v - rim) / (1 - rim) : v / rim;
    const high = (g.y - WHEEL.y) / Math.max(1e-6, top - WHEEL.y);
    for (let j = 0; j < round; j++) {
      const k = i * round + j;
      const a = (j / round) * Math.PI * 2;
      const [s, c] = [Math.sin(a), Math.cos(a)];
      const r = g.r * (1 + wonky * high * (Math.sin(a + 0.7) + 0.6 * Math.sin(a * 2 + 2.1)));
      const [x, z] = [r * s + lean * (g.y - WHEEL.y), r * c];
      const y = g.y + wonky * 0.14 * high * Math.sin(a * 2 + 0.4);
      position.set([x, y, z], k * 3);
      normal.set([g.out * s, g.up, g.out * c], k * 3);
      const h = lumps(x, y, z) * lumpy;
      // Round it that way, and up it the other.
      lump.set([h, (lumps(x + c * e, y, z - s * e) * lumpy - h) / e, (lumps(x - g.up * s * e, y + g.out * e, z - g.up * c * e) * lumpy - h) / e, far], k * 4);
      if (dry) for (const [m, w] of [g.out * s, g.up, g.out * c].entries()) position[k * 3 + m] = (position[k * 3 + m] as number) + w * h * 0.42;
      const t = 0.93 + 0.22 * noise3(x * 11, y * 9, z * 11);
      color.set(SLIP.map((w, m) => w * t * (dry ? (DRY[m] as number) : 1)), k * 3);
      surf.set([LAYER.clay, 4.4, dry ? 0.95 : 0.62, 0.02], k * 4);
      bake.set([inside ? 0.22 + 0.62 * high * high : 0.62 + 0.38 * clamp((g.y - WHEEL.y) / 0.1, 0, 1), 0], k * 2);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < tall; i++)
    for (let j = 0; j < round; j++) {
      const [a, b] = [i * round + j, i * round + ((j + 1) % round)];
      index.push(a, b, a + round, b, b + round, a + round);
    }
  const g = new THREE.BufferGeometry();
  for (const [name, x, w] of [['position', position, 3], ['normal', normal, 3], ['color', color, 3], ['aSurf', surf, 4], ['aBake', bake, 2], ['aLump', lump, 4]] as const) g.setAttribute(name, new THREE.BufferAttribute(x, w));
  g.setIndex(index);
  if (dry) g.computeVertexNormals();
  return g;
}
/** What clay does when nobody has ever had the heart to throw it out. */
const DRY = [1.5, 1.36, 1.2] as const;
/** One of the other two, some years later, standing on nothing with its middle at the origin. */
export const kept = (age: 0 | 1): THREE.BufferGeometry => lathe(64, 72, age, true).translate(0, -WHEEL.y, 0);

/** How far in it is, everywhere on the stamp: red is how deep. A dot is a fifth of a millimetre. */
const SHEET = { w: 1024, h: 256 } as const;
function pressed(text: string, c: HTMLCanvasElement): void {
  c.width = SHEET.w;
  c.height = SHEET.h;
  const x = c.getContext('2d') as CanvasRenderingContext2D;
  x.fillStyle = '#000';
  x.fillRect(0, 0, SHEET.w, SHEET.h);
  x.lineJoin = x.lineCap = 'round';
  // The edge of the block itself, which goes in as well, and rounds over the way wet things do.
  const pad = 26;
  for (let i = 0; i < 9; i++) {
    const v = Math.round(96 * ((i + 1) / 9) ** 0.8);
    x.fillStyle = `rgb(${v},${v},${v})`;
    const o = pad - 8 + i * 2;
    x.beginPath();
    x.roundRect(o, o, SHEET.w - o * 2, SHEET.h - o * 2, 14);
    x.fill();
  }
  const line = setLine(text.toUpperCase());
  const cap = Math.min(118, (SHEET.w - pad * 2 - 74) / (line.width / 14));
  const k = cap / 14;
  const [left, foot] = [(SHEET.w - line.width * k) / 2, SHEET.h / 2 + cap / 2];
  for (let i = 0; i < 8; i++) {
    const v = Math.round(lerp(104, 255, (i / 7) ** 0.75));
    x.strokeStyle = `rgb(${v},${v},${v})`;
    x.lineWidth = lerp(27, 9, i / 7) * (cap / 118) ** 0.5;
    for (const g of line.glyphs)
      for (const s of glyph(g.ch).strokes) {
        x.beginPath();
        s.forEach(([px, py], n) => x[n ? 'lineTo' : 'moveTo'](left + (g.x + px) * k, foot - py * k));
        x.stroke();
      }
  }
}

export class WetBell {
  readonly group = new THREE.Group();
  /** How far in the name is. */
  readonly dent = { value: 0 };
  /** How far up the inside of it the bronze has got, how hot that still is, how dry the clay, and what time it is. */
  readonly hot = { value: new THREE.Vector4(0, 0, 0, 0) };
  /** Where her hands are on it, and how hard: there is a furrow under each of them. */
  private readonly furrow = { value: new THREE.Vector2(0.4, 0) };
  private readonly strips = new Uint8Array(STRIPS * 4);
  private readonly worked = new THREE.DataTexture(this.strips, STRIPS, 1, THREE.RGBAFormat);
  private readonly canvas = document.createElement('canvas');
  private readonly name = new THREE.CanvasTexture(this.canvas);
  private readonly seen: THREE.Mesh;
  private readonly cast: THREE.Mesh;
  private readonly made: [THREE.BufferGeometry, THREE.BufferGeometry][] = [];
  private age: Age | null = null;

  constructor(layer: number) {
    this.worked.minFilter = this.worked.magFilter = THREE.LinearFilter;
    pressed('', this.canvas);
    this.name.anisotropy = 8;
    this.name.generateMipmaps = true;
    this.name.minFilter = THREE.LinearMipmapLinearFilter;
    const front = ringUp(BAND.y);
    const mat = paint({
      solid: true,
      kept: true,
      bump: 0.55,
      key: 'wet',
      uniforms: {
        uWorked: { value: this.worked },
        uName: { value: this.name },
        uDent: this.dent,
        uFurrow: this.furrow,
        uHot: this.hot,
        // How far round it goes either way, the middle of it, half of how high, and how far that is out from the middle.
        uBand: { value: new THREE.Vector4(STAMP.wide / 2 / front.r, BAND.y, BAND.half, front.r) },
      },
      declare: /* glsl */ `
attribute vec4 aLump;
uniform sampler2D uWorked;
uniform vec2 uFurrow;
varying vec4 vWork;
`,
      sway: /* glsl */ `
{
  vec4 wk = texture2D(uWorked, vec2(aLump.w, 0.5));
  float raw = 1.0 - smoothstep(0.0, 1.0, wk.r);
  vec3 round_ = normalize(cross(vec3(0.0, 1.0, 0.0), normal) + vec3(1e-5, 0.0, 0.0));
  vec3 up_ = cross(normal, round_);
  // Where a hand is, it gives.
  float under = (aLump.w - uFurrow.x) / 0.045;
  float give = uFurrow.y * exp(-under * under);
  transformed += normal * (aLump.x * raw - 0.0038 * give);
  vNormal = normalize(normalMatrix * normalize(normal - (round_ * aLump.y + up_ * aLump.z) * raw - up_ * give * under * 0.13));
  vWork = vec4(wk.rg, aLump.w, aLump.x * raw);
}
`,
      declareFragment: /* glsl */ `
varying vec4 vWork;
uniform sampler2D uName;
uniform vec4 uBand;
uniform float uDent;
uniform vec2 uFurrow;
uniform vec4 uHot;
float deepAt(vec2 at) { return texture2D(uName, at).r; }
`,
      tint: /* glsl */ `
{
  vec3 az = cross(vAx, vAy);
  vec3 round_ = normalize(cross(vec3(0.0, 1.0, 0.0), restN) + vec3(1e-5, 0.0, 0.0));
  vec3 up_ = cross(restN, round_);
  float smoothed = smoothstep(0.25, 1.0, vWork.x);
  // Every finger that has ever been round it has left a line, and they only nearly go all the way.
  float lines = sin(vRest.y * 1250.0 + 3.0 * sin(vRest.y * 170.0) + 1.4 * sin(atan(vRest.x, vRest.z) + vRest.y * 40.0));
  float broad = sin(vRest.y * 310.0 + 2.0 * sin(vRest.y * 61.0));
  vec3 g = up_ * (lines * 0.055 + broad * 0.05) * smoothed;
  // Down in between the lumps nobody has been yet.
  diffuseColor.rgb *= mix(clamp(1.0 + vWork.w * 34.0, 0.45, 1.15), 1.0, smoothed);
  float wet = clamp(vWork.y, 0.0, 1.0);
  float damp = 0.42 * smoothed + 0.58 * wet;
  float ink = 0.0;
  if (uDent > 0.0) {
    vec2 at = vec2(atan(vRest.x, vRest.z) / uBand.x, (vRest.y - uBand.y) / uBand.z);
    if (abs(at.x) < 1.06 && abs(at.y) < 1.2) {
      // The sheet is a bit bigger than the block, so that there is somewhere for the edge to be.
      vec2 uv = at / vec2(1.053, 1.2) * 0.5 + 0.5;
      vec2 e = vec2(1.4 / ${SHEET.w}.0, 1.4 / ${SHEET.h}.0);
      vec2 d = vec2(deepAt(uv + vec2(e.x, 0.0)) - deepAt(uv - vec2(e.x, 0.0)), deepAt(uv + vec2(0.0, e.y)) - deepAt(uv - vec2(0.0, e.y)));
      // Metres in, over metres along.
      vec2 slope = d * 0.0062 / (2.0 * e * vec2(2.0 * uBand.x * uBand.w * 1.053, 2.0 * uBand.z * 1.2));
      float deep = deepAt(uv);
      g -= (round_ * slope.x + up_ * slope.y) * uDent * 0.9;
      // Last year's slip is still in the letters, and so is the shadow.
      ink = smoothstep(0.42, 0.95, deep) * uDent;
      diffuseColor.rgb *= 1.0 - 0.62 * ink - 0.12 * smoothstep(0.1, 0.4, deep) * uDent;
      damp = max(damp, 0.5 * uDent * smoothstep(0.05, 0.3, deep));
    }
  }
  normal = normalize(normal - faceDirection * (vAx * g.x + vAy * g.y + az * g.z));
  diffuseColor.rgb *= 1.0 - 0.3 * damp;
  roughnessFactor = mix(roughnessFactor, 0.2, damp * 0.9 * (1.0 - 0.6 * ink));
  if (uHot.z > 0.0) {
    // It has stood by the furnace for two days, and it is as dry as it is going to get: it has opened, here and there.
    float turn_ = atan(vRest.x, vRest.z);
    float way = vRest.y * 34.0 + 2.3 * sin(turn_ * 3.0 + vRest.y * 9.0) + 1.1 * sin(turn_ * 8.0 + 2.0) + 0.5 * sin(turn_ * 21.0);
    float up = turn_ * 7.0 + 1.9 * sin(vRest.y * 31.0) + 0.7 * sin(vRest.y * 83.0 + 1.0);
    float some = smoothstep(0.1, 0.75, sin(turn_ * 2.0 + vRest.y * 13.0) * sin(turn_ * 5.0 - vRest.y * 17.0 + 1.0) + 0.25);
    float crack = max(smoothstep(0.05, 0.012, abs(sin(way))), smoothstep(0.075, 0.02, abs(sin(up)))) * some * (1.0 - smoothstep(0.0, 0.3, ink));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.55, 1.36, 1.18) + vec3(0.012, 0.009, 0.007), uHot.z);
    diffuseColor.rgb *= 1.0 - 0.7 * crack * uHot.z;
    roughnessFactor = mix(roughnessFactor, 0.94, uHot.z);
    // And then you can see where it has got to. It is thinnest where somebody leant on it.
    float level = vRest.y - uHot.x - 0.005 * sin(turn_ * 9.0 + uHot.w * 5.0) - 0.003 * sin(turn_ * 23.0 - uHot.w * 7.0);
    float behind = 1.0 - smoothstep(-0.055, 0.004, level);
    float coming = exp(-level * level / 0.00055) * smoothstep(0.985, 0.95, uHot.x);
    float beat = 1.0 + 0.07 * sin(uHot.w * 2.1 + vRest.y * 14.0) + 0.05 * sin(uHot.w * 5.3 + turn_ * 4.0);
    vec3 ember = mix(vec3(0.95, 0.075, 0.005), vec3(2.0, 0.44, 0.06), uHot.y * uHot.y);
    totalEmissiveRadiance += ember * uHot.y * beat * (behind * (0.045 + 2.1 * ink + 1.15 * crack) + coming * (0.3 + 1.2 * ink));
  }
}
`,
    });
    this.seen = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.seen.receiveShadow = true;
    this.cast = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    this.cast.castShadow = true;
    this.cast.layers.set(layer);
    this.group.add(this.seen, this.cast);
    this.shape(2);
  }

  /** What somebody of that age has got on the wheel. */
  shape(age: Age): void {
    if (age === this.age) return;
    this.age = age;
    const made = (this.made[age] ??= [age === 2 ? lathe(TALL, ROUND) : lathe(110, 96, age), lathe(26, 28, age)]);
    [this.seen.geometry, this.cast.geometry] = made;
  }

  /** The name that is going to be on it. */
  write(name: string): void {
    pressed(name, this.canvas);
    this.name.needsUpdate = true;
  }

  update(c: Clay, touching: number): void {
    for (let i = 0; i < STRIPS; i++) {
      this.strips[i * 4] = Math.round(255 * (c.smooth[i] as number));
      this.strips[i * 4 + 1] = Math.round(255 * (c.wet[i] as number));
      this.strips[i * 4 + 3] = 255;
    }
    this.worked.needsUpdate = true;
    this.furrow.value.set(c.hand, touching);
  }
}

/** A bit of wood with the corners rubbed off it, lying along x. */
function block(into: Skinned, w: number, h: number, d: number, skin: Skin, seed: number): void {
  const b = 0.0042;
  const way = laid(LAYER.wood, [1, 0, 0]);
  const cut: readonly (readonly [number, number])[] = [[h, -d], [h, d - b], [h - b, d], [b - h, d], [-h, d - b], [-h, -d]];
  const steps = 16;
  const add = (p: P3, n: P3, t: number): void => {
    into.position.push(...p);
    into.normal.push(...n);
    into.color.push(skin.color[0] * t, skin.color[1] * t, skin.color[2] * t);
    into.surf.push(way, skin.scale, skin.rough, skin.fuzz);
    into.bake.push(0.95, 0);
    into.skinIndex.push(0, 0, 0, 0);
    into.skinWeight.push(1, 0, 0, 0);
  };
  for (let s = 0; s < cut.length - 1; s++) {
    const [p, q] = [cut[s]!, cut[s + 1]!];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    // The two long sides of it, and the corners that have gone round.
    const n: P3 = [0, -(q[1] - p[1]) / -l, (p[0] - q[0]) / l];
    const worn = s === 1 || s === 3 ? 1.35 : 1;
    const base = into.position.length / 3;
    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * 2 - 1;
      const end = Math.abs(x) > 0.985 ? 0.9 : 1;
      for (const c of [p, q]) add([x * w, c[0] * end + 0.0007 * noise3(x * 3, seed, c[1] * 60), c[1] * (c[1] > 0 ? 0.985 + 0.015 * end : 1)], n, worn * (0.94 + 0.16 * noise3(x * 2.4, seed * 1.3, s)));
    }
    for (let i = 0; i < steps; i++) {
      const v = base + i * 2;
      into.index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  for (const m of [-1, 1]) {
    const base = into.position.length / 3;
    for (const [y, z] of cut) add([m * w, y * 0.9, z], [m, 0, 0], 1.2);
    for (let i = 1; i < cut.length - 1; i++) into.index.push(base, ...(m > 0 ? [base + i + 1, base + i] : [base + i, base + i + 1]));
  }
}

/** One of the forty. They were cut to go round a bell, so they do. It lies along x, and looks at +z. */
export function stamp(name: string, n: number): { cut: THREE.BufferGeometry; from: THREE.Vector3 } {
  const s = empty();
  const { wide, high, deep } = STAMP;
  const [w, h, d] = [wide / 2, high / 2, deep / 2];
  const tone = 0.62 + 0.3 * hash(n * 3.7 + 1);
  const warm = 0.12 * (hash(n * 1.9 + 5) - 0.5);
  const wood = timber('timber', tone);
  wood.color = [wood.color[0] * (1 + warm), wood.color[1], wood.color[2] * (1 - warm)];
  wood.scale = 3.2;
  wood.rough = 0.62;
  block(s, w, h, d, wood, n * 5 + 2);
  const line = setLine(name.toUpperCase());
  const cap = Math.min(0.0212, (wide - 0.022) / (line.width / 14));
  // It has been pressed so often that there is clay in it for good. You read it by that.
  letters(s, faceOf(-w, d, w, d), name.toUpperCase(), w, -cap / 2, cap, 0.0007, { color: mixTint('linen', 'stonePale', 0.35, 0.86), layer: 'clay', scale: 6, rough: 0.9, fuzz: 0 }, 0.00135);
  const rho = ringUp(BAND.y).r + d;
  for (let i = 0; i < s.position.length; i += 3) {
    const [x, z] = [s.position[i] as number, s.position[i + 2] as number];
    const a = x / rho;
    const [sn, cs] = [Math.sin(a), Math.cos(a)];
    s.position[i] = (rho + z) * sn;
    s.position[i + 2] = (rho + z) * cs - rho;
    const [nx, nz] = [s.normal[i] as number, s.normal[i + 2] as number];
    s.normal[i] = nx * cs + nz * sn;
    s.normal[i + 2] = nz * cs - nx * sn;
  }
  // Each out of a different part of the plank, and none of them across the end of it.
  const from = new THREE.Vector3(0.104 + 0.1 * hash(n * 5.3 + 2), 0.04 + 0.23 * hash(n * 2.9 + 7), 0.05);
  for (let i = 0; i < s.position.length; i += 3) {
    s.position[i] = (s.position[i] as number) + from.x;
    s.position[i + 1] = (s.position[i + 1] as number) + from.y;
    s.position[i + 2] = (s.position[i + 2] as number) + from.z;
  }
  return { cut: toGeometry(s, false), from };
}
