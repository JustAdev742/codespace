// The 3D engine for the CCTV feeds (WebGL2).
//
// The same scenes the canvas renderer paints (cctv.ts builds them from the
// map) are turned into triangle meshes and drawn with a depth buffer, lit per
// pixel from a light map of the floor (each lighting group's level times the
// baked falloff from its fixtures, so switching a room's lights off darkens
// exactly that room), with procedural surface materials, a mirrored pass for
// reflections in polished floors, soft ground shadows, and a camera pass on
// top: bloom, lens distortion, colour fringing, grain, scanlines, vignette,
// infrared and thermal. One shared context draws every feed and the result is
// copied onto that feed's own canvas, where the labels are drawn as before.
//
// The canvas renderer stays as the "performance" picture and as the fallback:
// when WebGL2 is missing, the context is lost or frames come too slowly,
// renderFeedGL returns null and the caller paints the old way.

import { idx, T_DOOR, T_FLOOR, T_OUTDOOR, T_COUNTER, type GameMap } from "../../sim/map/build";
import { GRID_H, GRID_W } from "../../sim/map/defs";
import type { FloorId } from "../../sim/types";
import { buildFigure } from "./figures";
import { shownOpen } from "./doors";
import type { Face, Model, RGB, V3 } from "./mesh";
import {
  drawDead,
  drawRain,
  drawTag,
  flicker,
  illumOn,
  lightLevel,
  lightTints,
  osd,
  projectPoly,
  sceneFor,
  tileLight,
  WALL_H,
  type FeedActor,
  type FeedInput,
  type HitBox,
  type Proj,
  type Rect,
  type Scene,
} from "./cctv";
import { MAX_JOINTS, VERTEX_BYTES, blendPose, characterFor, clipFor, modelsLoaded, requestCharacters, samplePose, standInFor, stanceOf, type CharacterData, type LoadedCharacter, type Stance } from "./characters";

// ------------------------------------------------------------------ vertex data
// position 3, normal 3, colour 3, (shade | alpha) 1, material 1, emissive 1, heat 1, blink phase 1
const STRIDE = 14;

const MAT: Record<string, number> = { marble: 1, carpet: 2, vinyl: 3, raised: 4, concrete: 5, steel: 6, asphalt: 7, street: 8, plaster: 9, block: 10, facade: 11, ceiling: 12, gloss: 13 };

class VB {
  a = new Float32Array(STRIDE * 3 * 2048);
  n = 0;
  reset() {
    this.n = 0;
  }
  get count() {
    return this.n / STRIDE;
  }
  vert(p: V3, n: V3, c: RGB, shade: number, mat: number, emit: number, heat: number, phase: number) {
    if (this.n + STRIDE > this.a.length) {
      const b = new Float32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    const a = this.a;
    let i = this.n;
    a[i++] = p[0];
    a[i++] = p[1];
    a[i++] = p[2];
    a[i++] = n[0];
    a[i++] = n[1];
    a[i++] = n[2];
    a[i++] = c[0];
    a[i++] = c[1];
    a[i++] = c[2];
    a[i++] = shade;
    a[i++] = mat;
    a[i++] = emit;
    a[i++] = heat;
    a[i++] = phase;
    this.n = i;
  }
  /** a flat polygon: a fan when convex, ear-clipped when not (plates cut round a bore, profiles) */
  poly(pts: V3[], n: V3, c: RGB, shade: number, mat = 0, emit = 0, heat = 0, phase = -1) {
    const tris = pts.length > 4 ? triangulate(pts, n) : null;
    if (tris) {
      for (const k of tris) this.vert(pts[k], n, c, shade, mat, emit, heat, phase);
      return;
    }
    for (let i = 1; i + 1 < pts.length; i++) {
      this.vert(pts[0], n, c, shade, mat, emit, heat, phase);
      this.vert(pts[i], n, c, shade, mat, emit, heat, phase);
      this.vert(pts[i + 1], n, c, shade, mat, emit, heat, phase);
    }
  }
  /** a quad whose corners carry their own alpha (soft-edged shadows) */
  quadA(p: V3[], al: number[], c: RGB) {
    for (const k of [0, 1, 2, 0, 2, 3]) this.vert(p[k], UP, c, al[k], 0, 0, 0, -1);
  }
}

/** Indices of the triangles of a concave polygon, or null when it is convex (a fan does). */
function triangulate(pts: V3[], n: V3): number[] | null {
  // work in the plane: drop the axis the normal points along
  const ax = Math.abs(n[0]) > Math.abs(n[1]) && Math.abs(n[0]) > Math.abs(n[2]) ? 0 : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2;
  const u = (ax + 1) % 3;
  const v = (ax + 2) % 3;
  const N = pts.length;
  const cross = (a: number, b: number, c: number) => (pts[b][u] - pts[a][u]) * (pts[c][v] - pts[a][v]) - (pts[b][v] - pts[a][v]) * (pts[c][u] - pts[a][u]);
  let area = 0;
  for (let i = 0; i < N; i++) area += pts[i][u] * pts[(i + 1) % N][v] - pts[(i + 1) % N][u] * pts[i][v];
  const sign = area >= 0 ? 1 : -1;
  let concave = false;
  for (let i = 0; i < N && !concave; i++) if (cross(i, (i + 1) % N, (i + 2) % N) * sign < -1e-9) concave = true;
  if (!concave) return null;
  const idxs = Array.from({ length: N }, (_, i) => i);
  const out: number[] = [];
  let guard = N * N;
  while (idxs.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < idxs.length; i++) {
      const a = idxs[(i + idxs.length - 1) % idxs.length];
      const b = idxs[i];
      const c = idxs[(i + 1) % idxs.length];
      if (cross(a, b, c) * sign <= 1e-10) continue;
      // an ear holds no other corner of the polygon
      let clear = true;
      for (const k of idxs) {
        if (k === a || k === b || k === c) continue;
        if (cross(a, b, k) * sign >= 0 && cross(b, c, k) * sign >= 0 && cross(c, a, k) * sign >= 0) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      out.push(a, b, c);
      idxs.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idxs.length === 3) out.push(idxs[0], idxs[1], idxs[2]);
  return out;
}

const UP: V3 = [0, 0, 1];
const BLACK: RGB = [0, 0, 0];
const c255 = (c: RGB): RGB => [c[0] / 255, c[1] / 255, c[2] / 255];
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const lift = (p: V3, n: V3, d: number): V3 => [p[0] + n[0] * d, p[1] + n[1] * d, p[2] + n[2] * d];

function newell(pts: V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function faceNormal(f: Face): V3 {
  if (f.nrm) return f.nrm;
  if (f.n) return [f.n[0], f.n[1], 0];
  if (f.top !== undefined) return UP;
  return newell(f.pts);
}

function rgba(s: string | undefined, fallback: [number, number, number, number]): [number, number, number, number] {
  const m = s ? /rgba?\(([^)]+)\)/.exec(s) : null;
  if (!m) return fallback;
  const v = m[1].split(",").map(Number);
  return [v[0] / 255, v[1] / 255, v[2] / 255, v[3] ?? 1];
}

/** A low sphere: plants, lamp heads. */
function sphere(vb: VB, c: V3, r: number, col: RGB, shade: number, emit: number, heat: number) {
  const RINGS = 5;
  const SEG = 8;
  const pt = (i: number, j: number): V3 => {
    const th = (i / RINGS) * Math.PI;
    const ph = (j / SEG) * Math.PI * 2;
    return [c[0] + r * Math.sin(th) * Math.cos(ph), c[1] + r * Math.sin(th) * Math.sin(ph), c[2] + r * 0.9 * Math.cos(th)];
  };
  for (let i = 0; i < RINGS; i++)
    for (let j = 0; j < SEG; j++) {
      const q = [pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)];
      const m: V3 = [(q[0][0] + q[2][0]) / 2 - c[0], (q[0][1] + q[2][1]) / 2 - c[1], (q[0][2] + q[2][2]) / 2 - c[2]];
      const l = Math.hypot(m[0], m[1], m[2]) || 1;
      // leaf clumps: every other facet a little lighter
      vb.poly(q, [m[0] / l, m[1] / l, m[2] / l], col, shade * ((i + j) % 2 ? 1.12 : 0.92), 0, emit, heat);
    }
}

// ------------------------------------------------------------------ scene meshes
interface StaticMesh {
  opaque: Buf;
  overlay: Buf;
  glass: Buf;
  /** door status lamps and the two builds of every door: decided each frame */
  leds: Face[];
  doors: Model[];
  /** modelled props drawn in place of built ones (cars, vans) */
  stands: Stand[];
}

interface Stand {
  ch: LoadedCharacter;
  x: number;
  y: number;
  cos: number;
  sin: number;
  scale: V3;
  tint: RGB;
}

interface Buf {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  count: number;
}

/** Lines, bands, lamps and handles drawn on a flat quad, as thin geometry just off its surface. */
function decoGeometry(f: Face, n: V3, overlay: VB, opaque: VB) {
  const d = f.deco!;
  if (f.pts.length !== 4) return;
  const [p0, p1, p2, p3] = f.pts;
  const at = (u: number, v: number): V3 => lift(lerp3(lerp3(p0, p1, u), lerp3(p3, p2, u), v), n, 0.004);
  const w = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) || 1;
  const h = Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]) || 1;
  const band = (u0: number, v0: number, u1: number, v1: number, col: [number, number, number, number]) =>
    overlay.poly([at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)], n, [col[0], col[1], col[2]], col[3]);
  for (const [v0, v1, col] of d.fills ?? []) band(0, v0, 1, v1, rgba(col, [0, 0, 0, 0.1]));
  const line = rgba(d.col, [0, 0, 0, 0.3]);
  line[3] = Math.min(1, line[3] * 1.6);
  const dv = 0.007 / h;
  const du = 0.007 / w;
  if (!d.stripes) {
    for (const v of d.h ?? []) band(0, Math.max(0, v - dv), 1, Math.min(1, v + dv), line);
    if (d.v) for (let i = 1; i < d.v; i++) band(i / d.v - du, 0, i / d.v + du, 1, line);
  } else {
    const k = 6;
    const col = rgba(d.col, [0, 0, 0, 0.8]);
    for (let i = -1; i < k; i++) {
      const c = (x: number) => Math.max(0, Math.min(1, x));
      overlay.poly([at(c(i / k), 0), at(c((i + 0.5) / k), 0), at(c((i + 1) / k), 1), at(c((i + 0.5) / k), 1)], n, [col[0], col[1], col[2]], col[3]);
    }
  }
  if (d.knobs) {
    const rows = [0, ...(d.h ?? []), 1];
    const cols = d.v ?? 1;
    const su = 0.012 / w;
    const sv = 0.012 / h;
    for (let r = 0; r + 1 < rows.length; r++)
      for (let k = 0; k < cols; k++) {
        const u = (k + (d.knobs === "bar" ? 0.82 : 0.5)) / cols;
        const v = rows[r] + (rows[r + 1] - rows[r]) * (d.knobs === "pull" ? 0.72 : 0.5);
        const bu = d.knobs === "pull" ? su * 5 : su;
        const bv = d.knobs === "bar" ? sv * 5 : sv;
        band(u - bu, v - bv, u + bu, v + bv, d.knobs === "key" ? [0.16, 0.12, 0.04, 0.8] : [0.82, 0.83, 0.84, 0.75]);
      }
  }
  if (d.leds) {
    const su = 0.011 / w;
    const sv = 0.011 / h;
    for (let r = 0; r < d.leds; r++)
      for (let k = 0; k < 3; k++) {
        const ph = Math.abs(Math.sin(r * 12.9898 + k * 78.233 + w * 3.1) * 43758.5453) % 1;
        const u = 0.12 + k * 0.1;
        const v = (r + 0.5) / d.leds;
        const q = [at(u - su, v - sv), at(u + su, v - sv), at(u + su, v + sv), at(u - su, v + sv)].map((p) => lift(p, n, 0.003));
        opaque.poly(q, n, k === 2 && ph > 0.7 ? [1, 0.71, 0.28] : [0.42, 0.94, 0.55], 1, 0, 1, 0, ph);
      }
  }
}

function addFace(f: Face, opaque: VB, overlay: VB, glass: VB, leds: Face[] | null, off: number, parent?: V3) {
  const n = parent ?? faceNormal(f);
  if (f.ball) {
    sphere(opaque, f.ball.c, f.ball.r, c255(f.rgb), 0.9, 0, 0);
    return;
  }
  if (f.part === "led") {
    leds?.push(f);
    return;
  }
  const pts = off ? f.pts.map((p) => lift(p, n, off)) : f.pts;
  if (f.glass) {
    glass.poly(pts, n, [0.6, 0.8, 0.86], 0.2, MAT.gloss);
    return;
  }
  const mat = f.mat ? (MAT[f.mat] ?? 0) : f.gloss ? MAT.gloss : 0;
  if (f.emit) opaque.poly(pts, n, c255(f.emit), 1, 0, 1, 0, f.blink ?? -1);
  else opaque.poly(pts, n, c255(f.rgb), f.shade, mat, 0, f.heat ?? 0);
  if (f.deco) decoGeometry({ ...f, pts }, n, overlay, opaque);
  // details ride just off their parent's surface
  if (f.decals) for (const dc of f.decals) addFace(dc, opaque, overlay, glass, leds, off + 0.005, n);
}

function buildVBs(scene: Scene) {
  const opaque = new VB();
  const overlay = new VB();
  const glass = new VB();
  const leds: Face[] = [];
  const doors: Model[] = [];
  for (const f of scene.floor) addFace(f, opaque, overlay, glass, leds, 0);
  for (const f of scene.ceil) addFace(f, opaque, overlay, glass, leds, 0);
  for (const f of scene.items) addFace(f, opaque, overlay, glass, leds, 0);
  const stands: Stand[] = [];
  for (const m of scene.models) {
    if (m.door !== undefined) {
      doors.push(m);
      continue;
    }
    // a modelled car or van stands in for the built one once its file has arrived
    const st = m.stand;
    const ch = st ? standInFor(st.kind, st.pick) : null;
    if (st && ch) {
      // a car keeps its model's proportions; a van is fitted to the bay and the height the built one has
      const w = ch.data.width || 0.45;
      const h = ch.data.height || 0.4;
      const scale: V3 = st.tall > 0 ? [st.len, Math.min(st.wid, st.len * w * 1.25) / w, st.tall / h] : [st.len, st.len, st.len];
      // the paint is laid over a pale model: brighter than the flat colour it replaces
      const k = st.kind === "van" ? 1 / 206 : 1 / 150;
      stands.push({ ch, x: st.x, y: st.y, cos: st.dx, sin: st.dy, scale, tint: [Math.min(1.25, st.paint[0] * k), Math.min(1.25, st.paint[1] * k), Math.min(1.25, st.paint[2] * k)] });
      continue;
    }
    for (const f of m.faces) addFace(f, opaque, overlay, glass, leds, 0);
  }
  // ceiling light panels (their brightness follows their lighting group) and street lamps
  for (const fx of scene.fixtures) {
    if (fx.panel) opaque.poly(fx.panel, [0, 0, -1], [1, 0.98, 0.9], 1, 0, 2, 0);
    else if (fx.outdoor) {
      const r = 0.06;
      const col: RGB = [0.16, 0.165, 0.18];
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
        const a: V3 = [fx.x + (dx - dy) * r, fx.y + (dy + dx) * r, 0];
        const b: V3 = [fx.x + (dx + dy) * r, fx.y + (dy - dx) * r, 0];
        opaque.poly([a, b, [b[0], b[1], 5.2], [a[0], a[1], 5.2]], [dx, dy, 0], col, 0.9);
      }
      sphere(opaque, [fx.x, fx.y, 5.25], 0.24, [1, 0.77, 0.47], 1, 1, 0);
    }
  }
  // painted lines on the floor
  for (let i = 0; i < scene.paint.length; i += 4) {
    const [x1, y1, x2, y2] = [scene.paint[i], scene.paint[i + 1], scene.paint[i + 2], scene.paint[i + 3]];
    const l = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = (-(y2 - y1) / l) * 0.04;
    const ny = ((x2 - x1) / l) * 0.04;
    overlay.poly([[x1 - nx, y1 - ny, 0.006], [x2 - nx, y2 - ny, 0.006], [x2 + nx, y2 + ny, 0.006], [x1 + nx, y1 + ny, 0.006]], UP, [0.88, 0.86, 0.78], 0.5);
  }
  // where walls meet the floor and the ceiling the light does not reach: soft gradients on both surfaces
  for (let i = 0; i < scene.ao.length; i += 6) {
    const [x0, y0, x1, y1, nx, ny] = [scene.ao[i], scene.ao[i + 1], scene.ao[i + 2], scene.ao[i + 3], scene.ao[i + 4], scene.ao[i + 5]];
    const e = 0.004;
    overlay.quadA([[x0, y0, e], [x1, y1, e], [x1 + nx * 0.7, y1 + ny * 0.7, e], [x0 + nx * 0.7, y0 + ny * 0.7, e]], [0.34, 0.34, 0, 0], BLACK);
    const wx0 = x0 + nx * e;
    const wy0 = y0 + ny * e;
    const wx1 = x1 + nx * e;
    const wy1 = y1 + ny * e;
    overlay.quadA([[wx0, wy0, 0], [wx1, wy1, 0], [wx1, wy1, 0.6], [wx0, wy0, 0.6]], [0.3, 0.3, 0, 0], BLACK);
    overlay.quadA([[wx0, wy0, WALL_H], [wx1, wy1, WALL_H], [wx1, wy1, WALL_H - 0.7], [wx0, wy0, WALL_H - 0.7]], [0.36, 0.36, 0, 0], BLACK);
  }
  // soft shadows under furniture, leaning away from the nearest lamp
  for (let i = 0; i < scene.shadows.length; i += 8) {
    const s = scene.shadows;
    const ox = s[i + 6] * 0.5;
    const oy = s[i + 7] * 0.5;
    softRect(overlay, s[i] + ox, s[i + 1] + oy, s[i + 2] + ox, s[i + 3] + oy, 0.28, Math.min(0.5, s[i + 4] * 0.5), 0.008);
  }
  return { opaque, overlay, glass, leds, doors, stands };
}

/**
 * A polygon's shadow on the floor from a lamp overhead: every corner carried along the ray from
 * the lamp through it until it meets the floor. The shadow thins with its length, and is cut
 * short of running across the whole room when the lamp is low or far.
 */
const SHADOW_REACH = 2.4;
function castShadow(vb: VB, pts: V3[], lamp: { x: number; y: number; z: number }, strength: number) {
  const n = pts.length;
  if (n < 3 || strength < 0.02) return;
  const out = shadowPts;
  const al = shadowAl;
  for (let i = 0; i < n; i++) {
    const v = pts[i];
    const vz = Math.min(Math.max(v[2], 0), lamp.z - 0.6);
    const t = lamp.z / (lamp.z - vz) - 1;
    let dx = (v[0] - lamp.x) * t;
    let dy = (v[1] - lamp.y) * t;
    const len = Math.hypot(dx, dy);
    if (len > SHADOW_REACH) {
      dx *= SHADOW_REACH / len;
      dy *= SHADOW_REACH / len;
    }
    const o = (out[i] ??= [0, 0, 0]);
    o[0] = v[0] + dx;
    o[1] = v[1] + dy;
    o[2] = 0.013;
    al[i] = strength * (1 - 0.7 * Math.min(1, len / SHADOW_REACH));
  }
  for (let i = 1; i + 1 < n; i++) {
    vb.vert(out[0], UP, BLACK, al[0], 0, 0, 0, -1);
    vb.vert(out[i], UP, BLACK, al[i], 0, 0, 0, -1);
    vb.vert(out[i + 1], UP, BLACK, al[i + 1], 0, 0, 0, -1);
  }
}
const shadowPts: V3[] = [];
const shadowAl: number[] = [];

/** A rectangle of shade on the floor with a feathered edge. */
function softRect(vb: VB, x0: number, y0: number, x1: number, y1: number, feather: number, a: number, z: number) {
  const g = feather;
  const inner: V3[] = [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
  const outer: V3[] = [[x0 - g, y0 - g, z], [x1 + g, y0 - g, z], [x1 + g, y1 + g, z], [x0 - g, y1 + g, z]];
  vb.quadA(inner, [a, a, a, a], BLACK);
  for (let k = 0; k < 4; k++) {
    const j = (k + 1) % 4;
    vb.quadA([outer[k], outer[j], inner[j], inner[k]], [0, 0, a, a], BLACK);
  }
}

// ------------------------------------------------------------------ shaders
const VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec3 aCol;
layout(location=3) in vec4 aP;
layout(location=4) in float aPhase;
uniform vec3 uCam;
uniform vec4 uRot;
uniform vec4 uProj;
uniform float uMirror;
out vec3 vPos; out vec3 vNrm; out vec3 vCol; out vec4 vP; out float vPhase; out float vDepth; out vec2 vUv;
void main() {
  vec3 d = vec3(aPos.xy, aPos.z * uMirror) - uCam;
  float fw = d.x * uRot.x + d.y * uRot.y;
  float rt = -d.x * uRot.y + d.y * uRot.x;
  float up = fw * uRot.w + d.z * uRot.z;
  float dp = fw * uRot.z - d.z * uRot.w;
  gl_Position = vec4(rt * uProj.x, up * uProj.y, dp * uProj.z + uProj.w, dp);
  vPos = aPos; vNrm = aNrm; vCol = aCol; vP = aP; vPhase = aPhase; vDepth = dp; vUv = vec2(0.0);
}`;

/**
 * A rigged character: each vertex follows up to four joints of the palette, then the figure is
 * turned to face its heading and stood where it is. It leaves the vertex shader as material 14,
 * which the fragment shader textures and shades by the lamp nearest it.
 */
const SKIN_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUv;
layout(location=3) in vec4 aJ;
layout(location=4) in vec4 aW;
uniform vec3 uCam;
uniform vec4 uRot;
uniform vec4 uProj;
uniform float uMirror;
uniform vec4 uModel;
uniform vec3 uScale;
uniform float uHeat;
uniform mat3x4 uJ[${MAX_JOINTS}];
out vec3 vPos; out vec3 vNrm; out vec3 vCol; out vec4 vP; out float vPhase; out float vDepth; out vec2 vUv;
void main() {
  vec4 p = vec4(aPos, 1.0);
  vec4 n = vec4(aNrm, 0.0);
  vec3 lp = vec3(0.0);
  vec3 ln = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    mat3x4 m = uJ[int(aJ[i] + 0.5)];
    lp += aW[i] * (p * m);
    ln += aW[i] * (n * m);
  }
  lp *= uScale;
  vec3 wp = vec3(uModel.x + lp.x * uModel.z - lp.y * uModel.w, uModel.y + lp.x * uModel.w + lp.y * uModel.z, lp.z);
  vec3 wn = vec3(ln.x * uModel.z - ln.y * uModel.w, ln.x * uModel.w + ln.y * uModel.z, ln.z);
  vec3 d = vec3(wp.xy, wp.z * uMirror) - uCam;
  float fw = d.x * uRot.x + d.y * uRot.y;
  float rt = -d.x * uRot.y + d.y * uRot.x;
  float up = fw * uRot.w + d.z * uRot.z;
  float dp = fw * uRot.z - d.z * uRot.w;
  gl_Position = vec4(rt * uProj.x, up * uProj.y, dp * uProj.z + uProj.w, dp);
  vPos = wp; vNrm = wn; vCol = vec3(1.0); vP = vec4(1.0, 14.0, 0.0, uHeat); vPhase = -1.0; vDepth = dp; vUv = aUv;
}`;

const FS = `#version 300 es
precision highp float;
in vec3 vPos; in vec3 vNrm; in vec3 vCol; in vec4 vP; in float vPhase; in float vDepth; in vec2 vUv;
uniform sampler2D uLight;
uniform sampler2D uTex;
uniform vec3 uKey;
uniform vec3 uTint;
uniform sampler2D uRefl;
uniform vec3 uEye;
uniform float uTime;
uniform int uMode;
uniform float uOverlay;
uniform float uMirror;
uniform float uReflOn;
uniform vec2 uInvView;
uniform float uFar;
uniform float uWet;
uniform float uDetail;
uniform float uJoint;
uniform float uGain;
out vec4 o;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// distance to the nearest edge of a grid cell of size s, in metres
float grid(vec2 p, float s) { vec2 f = fract(p / s); return min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) * s; }
vec3 lightAt(vec3 p, vec3 n) { return texture(uLight, (p.xy + n.xy * 0.42) / vec2(${GRID_W}.0, ${GRID_H}.0)).rgb * 1.6; }
// how much of this pixel a joint of half-width w covers: far away it thins to a faint line
// instead of thickening or breaking into dots
float joint(float g, float w) { float aa = max(fwidth(g), 0.0001); return clamp((w - g) / aa + 0.5, 0.0, 1.0) * clamp(2.2 * w / aa, 0.3, 1.0); }
vec3 heatRamp(float v) { return vec3(v, v * v * 0.78, v * v * v * 0.35); }

void main() {
  vec3 n = normalize(vNrm);
  vec3 V = normalize(uEye - vPos);
  if (dot(n, V) < 0.0) n = -n;
  float shade = vP.x; float emit = vP.z; float heat = vP.w;
  int m = int(vP.y + 0.5);
  vec3 L = lightAt(vPos, n);
  // the camera's own gain: it opens up in a dim room
  if (uMode == 0) L *= uGain;
  if (uMode == 1) L = L * 0.95 + vec3(0.2);
  float fog = clamp(1.0 - (vDepth / uFar) * 0.72, 0.3, 1.0);

  if (uOverlay > 0.5) {
    if (uMode == 2) discard;
    vec3 c = m == 13 ? vCol * (L * 0.5 + 0.08) : vCol * min(L + 0.06, vec3(1.15));
    float a = shade;
    if (m == 13) { float fr = pow(1.0 - max(dot(n, V), 0.0), 3.0); a = mix(a, 0.6, fr); c += L * fr * 0.35; }
    o = vec4(c * fog, a);
    return;
  }
  // the mirrored pass shows what stands on the floor, not the floor itself
  if (uMirror < 0.0 && n.z > 0.5 && vPos.z < 0.05) discard;

  vec3 alb = vCol;
  float gloss = 0.0;
  vec2 p = vPos.xy;
  float z = vPos.z;
  float along = abs(n.x) > 0.5 ? p.y : p.x;
  // fine grain fades with distance: far away it would only shimmer
  float d = uDetail * clamp(1.25 - vDepth / 8.0, 0.0, 1.0);
  float jw = 0.009 * uJoint;
  if (m == 1) {            // marble tiles: faint veining, tone per slab, dark joints
    alb *= 0.96 + 0.07 * hash(floor(p));
    float vein = vn(p * 1.7 + vn(p * 4.3) * 1.3);
    alb *= 0.95 + 0.07 * vein + 0.05 * smoothstep(0.47, 0.5, vein) * smoothstep(0.53, 0.5, vein) * d;
    alb *= 1.0 - 0.42 * joint(grid(p, 1.0), jw);
    gloss = 0.6;
  } else if (m == 2) {     // carpet: tufted speckle
    alb *= 0.9 + 0.2 * hash(floor(p * 42.0)) * d;
    alb *= 0.94 + 0.12 * vn(p * 1.3);
  } else if (m == 3) {     // vinyl tiles
    alb *= 0.96 + 0.07 * vn(p * 3.1) * d;
    alb *= 1.0 - 0.2 * joint(grid(p, 1.0), jw);
    gloss = 0.3;
  } else if (m == 4) {     // raised access floor
    alb *= 0.93 + 0.1 * hash(floor(p / 0.6));
    alb *= 1.0 - 0.45 * joint(grid(p, 0.6), jw * 1.2);
    gloss = 0.32;
  } else if (m == 5) {     // poured concrete
    alb *= 0.82 + 0.34 * vn(p * 1.7) * vn(p * 6.3 + 3.0);
    alb = mix(alb * 0.7, alb, smoothstep(0.0, 0.015, grid(p, 3.0)));
    gloss = 0.07;
  } else if (m == 6) {     // steel plate, brushed
    alb *= 0.92 + 0.12 * vn(vec2(p.x * 38.0, p.y * 2.0)) * d;
    alb *= 1.0 - 0.42 * joint(grid(p, 1.0), jw * 1.2);
    gloss = 0.7;
  } else if (m == 7 || m == 8) { // asphalt and street, slick when it rains
    alb *= 0.9 + 0.2 * vn(p * 9.0) * d;
    alb *= 0.86 + 0.26 * vn(p * 0.8);
    gloss = 0.1 + uWet * 0.7;
  } else if (m == 9) {     // plaster: dado below the rail, skirting, the ceiling's shadow
    alb *= 0.95 + 0.08 * vn(vec2(along * 1.4, z * 1.4));
    if (z < 1.0) alb *= 0.84;
    alb *= mix(0.62, 1.0, smoothstep(0.0, 0.018, abs(z - 1.0)));
    if (z < 0.12) alb *= 0.5;
  } else if (m == 10) {    // painted blockwork
    float row = floor(z / 0.2);
    float u = along / 0.4 + 0.5 * mod(row, 2.0);
    float mortar = min(fract(z / 0.2) * 0.2, min(fract(u), 1.0 - fract(u)) * 0.4);
    alb *= 0.95 + 0.07 * hash(vec2(floor(u), row));
    alb *= 1.0 - 0.2 * joint(mortar, jw * 0.8);
    if (z < 0.12) alb *= 0.55;
  } else if (m == 11) {    // facade: stone panels and dark glazing above the ground floor
    alb = mix(alb * 0.7, alb, smoothstep(0.0, 0.02, min(grid(vec2(along, z), 1.2), 1.0)));
    float wy = fract((z - 2.7) / 1.9);
    float wx = fract(along / 1.5);
    if (z > 2.7 && wy < 0.62 && wx > 0.14 && wx < 0.86) { alb = vec3(0.03, 0.04, 0.055); gloss = 0.8; }
  } else if (m == 12) {    // suspended ceiling tiles
    alb *= 0.97 + 0.05 * hash(floor(p / 0.6));
    alb *= 1.0 - 0.3 * joint(grid(p, 0.6), jw);
  } else if (m == 13) {
    gloss = 0.75;
  } else if (m == 14) {    // a rigged character: its own texture, lit from the lamp nearest it
    alb = (texture(uTex, vUv).rgb * 1.12 + 0.012) * uTint;
    shade = 0.58 + 0.3 * max(0.0, n.z) + 0.34 * max(0.0, dot(n, uKey)) - 0.14 * max(0.0, -n.z);
  }

  vec3 col;
  if (emit > 1.5) {
    // a light panel is as bright as its lighting group
    col = vec3(1.0, 0.98, 0.9) * clamp(0.1 + dot(L, vec3(0.34)) * 1.05, 0.0, 1.35);
  } else if (emit > 0.5) {
    float k = vPhase < 0.0 ? 1.0 : (fract(uTime * 1.7 + vPhase) < 0.55 ? 1.0 : 0.22);
    col = alb * k * 1.2;
  } else {
    vec3 amb = vec3(0.042, 0.058, 0.088);
    col = alb * (L * 0.9 + amb) * shade;
    if (gloss > 0.0) {
      // the lamps overhead as a soft highlight, and the room itself mirrored in a polished floor
      vec3 H = normalize(V + vec3(0.0, 0.0, 1.0));
      col += L * pow(max(dot(n, H), 0.0), 48.0) * gloss * 0.5;
      if (uReflOn > 0.5 && n.z > 0.9 && z < 0.05) {
        float fr = 0.22 + 0.78 * pow(1.0 - max(dot(n, V), 0.0), 2.5);
        vec2 uv = gl_FragCoord.xy * uInvView;
        vec2 px = uInvView * 2.0;
        vec3 r = texture(uRefl, uv).rgb * 0.4 + (texture(uRefl, uv + vec2(px.x, 0.0)).rgb + texture(uRefl, uv - vec2(px.x, 0.0)).rgb + texture(uRefl, uv + vec2(0.0, px.y)).rgb + texture(uRefl, uv - vec2(0.0, px.y)).rgb) * 0.15;
        col += r * gloss * fr * 0.62;
      }
    }
    col *= fog;
  }
  if (uMode == 2) {
    col = heat > 0.001 ? heatRamp(min(1.0, heat * (0.82 + 0.18 * shade)) * max(0.6, fog)) : vec3(0.47, 0.27, 0.82) * (0.15 + 0.07 * shade) * fog;
  }
  o = vec4(col, 1.0);
}`;

const QUAD_VS = `#version 300 es
out vec2 vUv;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const BRIGHT_FS = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uTex; uniform vec2 uPx; out vec4 o;
void main() {
  vec3 c = (texture(uTex, vUv + uPx * vec2(-1.0, -1.0)).rgb + texture(uTex, vUv + uPx * vec2(1.0, -1.0)).rgb + texture(uTex, vUv + uPx * vec2(-1.0, 1.0)).rgb + texture(uTex, vUv + uPx * vec2(1.0, 1.0)).rgb) * 0.25;
  o = vec4(max(c - 0.62, 0.0) * 2.1, 1.0);
}`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uTex; uniform vec2 uDir; out vec4 o;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 0.227;
  c += (texture(uTex, vUv + uDir * 1.385).rgb + texture(uTex, vUv - uDir * 1.385).rgb) * 0.316;
  c += (texture(uTex, vUv + uDir * 3.231).rgb + texture(uTex, vUv - uDir * 3.231).rgb) * 0.07;
  o = vec4(c, 1.0);
}`;

/** lens distortion strength; the same numbers map hit boxes on the CPU */
const LENS_K = 0.085;
const LENS_S = 1 / (1 + LENS_K * 0.5);

const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uScene; uniform sampler2D uBloom;
uniform float uTime; uniform int uMode; uniform float uCrt; uniform float uBad; uniform float uQuality; uniform float uBloomOn; uniform vec2 uRes; uniform float uGrain; uniform float uGain;
out vec4 o;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 lens(vec2 uv) { vec2 c = uv - 0.5; return 0.5 + c * (1.0 + ${LENS_K.toFixed(3)} * dot(c, c)) * ${LENS_S.toFixed(5)}; }
void main() {
  vec2 uv = vUv;
  if (uBad > 0.5) {
    // interference: torn rows and a rolling bar
    float row = floor(uv.y * 54.0);
    uv.x += (hash(vec2(row, floor(uTime * 14.0))) - 0.5) * 0.05 * step(0.86, hash(vec2(row * 1.7, floor(uTime * 9.0))));
  }
  if (uQuality < 0.7) {
    // starved bandwidth: blocks
    vec2 b = uRes / mix(5.0, 2.0, uQuality);
    uv = mix(uv, (floor(uv * b) + 0.5) / b, 0.75);
  }
  vec2 c = uv - 0.5;
  vec2 d = lens(uv);
  vec2 ca = c * 0.0045 * dot(c, c) * 4.0;
  vec3 col = vec3(texture(uScene, lens(uv + ca)).r, texture(uScene, d).g, texture(uScene, lens(uv - ca)).b);
  if (uBloomOn > 0.5) col += texture(uBloom, d).rgb * 0.85;
  if (uMode == 1) {
    float l = dot(col, vec3(0.3, 0.59, 0.11));
    l = pow(l, 0.82) * 1.85 + 0.025;
    col = vec3(0.42, 1.0, 0.5) * l + vec3(0.25, 0.3, 0.25) * max(l - 0.85, 0.0);
  } else if (uMode == 0) {
    // a small sensor's response: gentle contrast, highlights rolled off, colour a little muted
    col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);
    float l = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(vec3(l), col, 0.84);
  }
  float g = hash(gl_FragCoord.xy + fract(uTime * 7.31) * vec2(91.7, 57.3)) - 0.5;
  col += g * (((uMode == 1 ? 0.11 : 0.05) + (uGain - 1.0) * 0.045) * uGrain + (1.0 - uQuality) * 0.13 + uBad * 0.12);
  if (uBad > 0.5) col += 0.05 * step(abs(fract(uTime * 0.35) - vUv.y), 0.06);
  if (uCrt > 0.5) col *= mod(gl_FragCoord.y, 3.0) < 1.0 ? 0.78 : 1.0;
  col *= 1.0 - 0.6 * smoothstep(0.3, 0.95, length(c) * 1.22);
  o = vec4(col, 1.0);
}`;

// ------------------------------------------------------------------ engine
interface Target {
  w: number;
  h: number;
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  depth: WebGLRenderbuffer | null;
}

interface FloorLight {
  grp: Int16Array;
  ill: Float32Array;
}

class Engine {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  dead = false;
  private scene: WebGLProgram;
  private bright: WebGLProgram;
  private blur: WebGLProgram;
  private post: WebGLProgram;
  private uni = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  private meshes = new Map<Scene, StaticMesh>();
  private targets = new Map<string, Target>();
  private lightTex: WebGLTexture;
  private lightPix = new Uint8Array(GRID_W * GRID_H * 4);
  /** each camera's gain, eased so it lags a change in the light the way a real one does */
  private gains = new Map<string, number>();
  private floorLight = new WeakMap<GameMap, FloorLight[]>();
  private dynOpaque = new VB();
  private dynOverlay = new VB();
  private dynGlass = new VB();
  /** what people and robots cast on the floor, from the lamps nearest them */
  private dynShadow = new VB();
  private dyn: Buf[];
  private emptyVao: WebGLVertexArrayObject;
  private skin: WebGLProgram;
  /** stands in on the characters' texture unit while nothing else is bound there */
  private whiteTex: WebGLTexture;
  private charGl = new Map<CharacterData, { vao: WebGLVertexArrayObject; count: number; tex: WebGLTexture }>();
  /** the rigged characters in this picture, and the buffers their poses are worked out in (reused) */
  private cast: { ch: LoadedCharacter; x: number; y: number; cos: number; sin: number; heat: number; kx: number; ky: number; kz: number; scale: number; tint: RGB; pose: Float32Array }[] = [];
  private castN = 0;
  private scratch = new Float32Array(MAX_JOINTS * 12);
  /** what each person was last doing and since when, so a change of clip is cross-faded */
  private stances = new Map<string, { stance: Stance; since: number; prev: Stance; offset: number }>();
  private modelsSeen = 0;
  /**
   * The first main-monitor frames are timed to the end (finish() waits for the
   * graphics card): "probing" until enough are in, then "ok", or the engine
   * gives up and the canvas renderer takes over for good.
   */
  state: "probing" | "ok" = "probing";
  private probeMs = 0;
  private probeN = 0;
  /** ?gl=force keeps the engine on however slow it is (screenshots on machines without a graphics card) */
  force = typeof location !== "undefined" && /[?&]gl=force\b/.test(location.search);

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = 640;
    this.canvas.height = 360;
    const gl = this.canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
    if (!gl) throw new Error("no webgl2");
    this.gl = gl;
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.dead = true;
    });
    this.scene = this.program(VS, FS);
    this.skin = this.program(SKIN_VS, FS);
    this.bright = this.program(QUAD_VS, BRIGHT_FS);
    this.blur = this.program(QUAD_VS, BLUR_FS);
    this.post = this.program(QUAD_VS, POST_FS);
    this.lightTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.lightTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, GRID_W, GRID_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.lightPix);
    this.dyn = [this.buffer(), this.buffer(), this.buffer(), this.buffer()];
    this.emptyVao = gl.createVertexArray()!;
    this.whiteTex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE0);
  }

  private program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("shader: " + gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("link: " + gl.getProgramInfoLog(p));
    this.uni.set(p, new Map());
    return p;
  }

  private u(p: WebGLProgram, name: string): WebGLUniformLocation | null {
    const m = this.uni.get(p)!;
    if (!m.has(name)) m.set(name, this.gl.getUniformLocation(p, name));
    return m.get(name)!;
  }

  private buffer(): Buf {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const B = STRIDE * 4;
    const at = (loc: number, size: number, off: number) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, B, off * 4);
    };
    at(0, 3, 0);
    at(1, 3, 3);
    at(2, 3, 6);
    at(3, 4, 9);
    at(4, 1, 13);
    gl.bindVertexArray(null);
    return { vao, vbo, count: 0 };
  }

  private fill(b: Buf, vb: VB, usage: number) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vb.a.subarray(0, vb.n), usage);
    b.count = vb.count;
  }

  /** A character's vertex array and texture, made the first time it is drawn. */
  private character(ch: LoadedCharacter) {
    let g = this.charGl.get(ch.data);
    if (g) return g;
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, ch.data.vertices, gl.STATIC_DRAW);
    const at = (loc: number, size: number, type: number, norm: boolean, off: number) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, norm, VERTEX_BYTES, off);
    };
    at(0, 3, gl.FLOAT, false, 0);
    at(1, 3, gl.BYTE, true, 12);
    at(2, 2, gl.UNSIGNED_SHORT, true, 16);
    at(3, 4, gl.UNSIGNED_BYTE, false, 20);
    at(4, 4, gl.UNSIGNED_BYTE, true, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ch.data.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    let tex = this.whiteTex;
    if (ch.image) {
      tex = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ch.image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
      gl.activeTexture(gl.TEXTURE0);
    }
    g = { vao, count: ch.data.indices.length, tex };
    this.charGl.set(ch.data, g);
    return g;
  }

  /**
   * Someone's pose at this moment: the clip for what they are doing, cross-faded from the clip
   * for what they were doing a moment ago. Worked out from the clock alone, so every screen that
   * shows them in a frame shows the same pose.
   */
  private pose(id: string, ch: CharacterData, stance: Stance, time: number, out: Float32Array) {
    let st = this.stances.get(id);
    if (!st) {
      st = { stance, since: -1, prev: stance, offset: (idHash(id) % 997) / 97 };
      this.stances.set(id, st);
    } else if (st.stance !== stance) {
      st.prev = st.stance;
      st.stance = stance;
      st.since = time;
    }
    const n = ch.joints * 12;
    const t = time + st.offset;
    const clip = clipFor(ch, stance);
    if (!clip) return false;
    samplePose(clip, ch.joints, clip.loop ? t * RATE[stance] : Math.max(0, time - st.since), out);
    const k = (time - st.since) / FADE_S;
    if (k < 1 && st.prev !== stance) {
      const from = clipFor(ch, st.prev);
      if (from && from !== clip) {
        samplePose(from, ch.joints, t * RATE[st.prev], this.scratch);
        // from the old pose towards the new one, eased
        const e = k * k * (3 - 2 * k);
        blendPose(this.scratch, out, e, n);
        out.set(this.scratch.subarray(0, n));
      }
    }
    return true;
  }

  private mesh(scene: Scene): StaticMesh {
    // a model that has arrived since the scenery was built takes its place in it
    if (this.modelsSeen !== modelsLoaded()) {
      this.modelsSeen = modelsLoaded();
      for (const om of this.meshes.values())
        for (const b of [om.opaque, om.overlay, om.glass]) {
          this.gl.deleteBuffer(b.vbo);
          this.gl.deleteVertexArray(b.vao);
        }
      this.meshes.clear();
    }
    const hit = this.meshes.get(scene);
    if (hit) {
      // most recently used last
      this.meshes.delete(scene);
      this.meshes.set(scene, hit);
      return hit;
    }
    const gl = this.gl;
    const v = buildVBs(scene);
    const m: StaticMesh = { opaque: this.buffer(), overlay: this.buffer(), glass: this.buffer(), leds: v.leds, doors: v.doors, stands: v.stands };
    this.fill(m.opaque, v.opaque, gl.STATIC_DRAW);
    this.fill(m.overlay, v.overlay, gl.STATIC_DRAW);
    this.fill(m.glass, v.glass, gl.STATIC_DRAW);
    this.meshes.set(scene, m);
    if (this.meshes.size > 28) {
      const [old, om] = this.meshes.entries().next().value as [Scene, StaticMesh];
      for (const b of [om.opaque, om.overlay, om.glass]) {
        gl.deleteBuffer(b.vbo);
        gl.deleteVertexArray(b.vao);
      }
      this.meshes.delete(old);
    }
    return m;
  }

  private target(key: string, w: number, h: number, depth: boolean): Target {
    const gl = this.gl;
    let t = this.targets.get(key);
    if (t && (t.w !== w || t.h !== h)) {
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
      if (t.depth) gl.deleteRenderbuffer(t.depth);
      t = undefined;
    }
    if (!t) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      let rb: WebGLRenderbuffer | null = null;
      if (depth) {
        rb = gl.createRenderbuffer()!;
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      }
      t = { w, h, fbo, tex, depth: rb };
      this.targets.set(key, t);
    }
    return t;
  }

  private msaa: { w: number; h: number; fbo: WebGLFramebuffer; col: WebGLRenderbuffer; dep: WebGLRenderbuffer } | null = null;

  private multisample(w: number, h: number) {
    const gl = this.gl;
    let m = this.msaa;
    if (m && (m.w !== w || m.h !== h)) {
      gl.deleteFramebuffer(m.fbo);
      gl.deleteRenderbuffer(m.col);
      gl.deleteRenderbuffer(m.dep);
      m = null;
    }
    if (!m) {
      const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
      const col = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, col);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
      const dep = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, dep);
      // the stencil plane lets overlapping shadow triangles darken a pixel once
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, w, h);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, col);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, dep);
      m = this.msaa = { w, h, fbo, col, dep };
    }
    return m;
  }

  /** Per floor: every tile's lighting group and baked falloff, spread one tile into the walls so sampling at a wall face finds its room. */
  private floorData(map: GameMap, f: FloorId): FloorLight {
    let per = this.floorLight.get(map);
    if (!per) this.floorLight.set(map, (per = []));
    if (per[f]) return per[f];
    const fl = map.floors[f];
    const ill0 = illumOn(map, f);
    const N = GRID_W * GRID_H;
    const grp = new Int16Array(N).fill(-1);
    const ill = new Float32Array(N);
    const open = (t: number) => t === T_FLOOR || t === T_DOOR || t === T_OUTDOOR || t === T_COUNTER;
    for (let i = 0; i < N; i++)
      if (open(fl.tile[i])) {
        grp[i] = tileLight(map, f, i);
        ill[i] = ill0[i];
      }
    for (let pass = 0; pass < 2; pass++) {
      const g2 = grp.slice();
      const i2 = ill.slice();
      for (let y = 0; y < GRID_H; y++)
        for (let x = 0; x < GRID_W; x++) {
          const i = idx(x, y);
          if (grp[i] >= 0) continue;
          let best = -1;
          let bi = 0;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) continue;
              const j = idx(nx, ny);
              if (grp[j] >= 0 && ill[j] > bi) {
                bi = ill[j];
                best = grp[j];
              }
            }
          g2[i] = best;
          i2[i] = bi * 0.9;
        }
      grp.set(g2);
      ill.set(i2);
    }
    per[f] = { grp, ill };
    return per[f];
  }

  /**
   * The gain a camera settles on for the light in front of it. A dim but lit room (a car park,
   * a plant room) is opened up and gets noisier; a room with its lights out stays dark, so
   * night vision is still the answer there.
   */
  private gain(map: GameMap, input: FeedInput, grp: Int16Array | number[]): number {
    const c = input.cam;
    const pix = this.lightPix;
    const reach = Math.min(c.range, 7) * 0.55;
    const qx = c.x + Math.cos(c.yaw) * reach;
    const qy = c.y + Math.sin(c.yaw) * reach;
    let sum = 0;
    let n = 0;
    for (let y = Math.max(0, Math.floor(qy) - 5); y <= Math.min(GRID_H - 1, Math.floor(qy) + 5); y++)
      for (let x = Math.max(0, Math.floor(qx) - 5); x <= Math.min(GRID_W - 1, Math.floor(qx) + 5); x++) {
        const i = idx(x, y);
        if (grp[i] < 0) continue;
        sum += (pix[i * 4] * 0.3 + pix[i * 4 + 1] * 0.59 + pix[i * 4 + 2] * 0.11) * (1.6 / 255);
        n++;
      }
    const avg = n ? sum / n : 1;
    const lit = Math.min(1, Math.max(0, (avg - 0.1) / 0.16));
    const want = 1 + (Math.min(1.75, Math.max(1, 0.7 / Math.max(avg, 0.05))) - 1) * lit * lit * (3 - 2 * lit);
    const key = map.id + "/" + input.id;
    const prev = this.gains.get(key);
    const g = prev === undefined ? want : prev + (want - prev) * 0.1;
    this.gains.set(key, g);
    return g;
  }

  private uploadLight(map: GameMap, input: FeedInput, torches: { x: number; y: number }[]): number {
    const gl = this.gl;
    const f = input.cam.f;
    const { grp, ill } = this.floorData(map, f);
    const tints = lightTints(map);
    const level: number[] = [];
    const pix = this.lightPix;
    for (let i = 0; i < grp.length; i++) {
      const g = grp[i];
      let r = 0.02;
      let gg = 0.025;
      let b = 0.035;
      if (g >= 0) {
        let lv = level[g];
        if (lv === undefined) lv = level[g] = Math.min(1.25, flicker(lightLevel(map, input.lights, g), (g * 0.37) % 1, input.time));
        const t = tints[g] ?? [1, 1, 1];
        const k = lv * ill[i];
        r = t[0] * k;
        gg = t[1] * k;
        b = t[2] * k;
      }
      pix[i * 4] = Math.min(255, (r / 1.6) * 255);
      pix[i * 4 + 1] = Math.min(255, (gg / 1.6) * 255);
      pix[i * 4 + 2] = Math.min(255, (b / 1.6) * 255);
      pix[i * 4 + 3] = 255;
    }
    const gain = this.gain(map, input, grp);
    // torches: a warm pool where the beam lands
    for (const t of torches) {
      const tx = Math.floor(t.x);
      const ty = Math.floor(t.y);
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const x = tx + dx;
          const y = ty + dy;
          if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) continue;
          const k = Math.max(0, 1 - Math.hypot(x + 0.5 - t.x, y + 0.5 - t.y) / 2.4) * 110;
          const i = idx(x, y) * 4;
          pix[i] = Math.min(255, pix[i] + k);
          pix[i + 1] = Math.min(255, pix[i + 1] + k * 0.95);
          pix[i + 2] = Math.min(255, pix[i + 2] + k * 0.8);
        }
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.lightTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RGBA, gl.UNSIGNED_BYTE, pix);
    return gain;
  }

  /** Doors as they stand, status lamps, people and robots, and the shade under them. */
  private dynamic(map: GameMap, scene: Scene, mesh: StaticMesh, input: FeedInput, p: Proj, hits: HitBox[], torches: { x: number; y: number }[]) {
    const op = this.dynOpaque;
    const ov = this.dynOverlay;
    const gs = this.dynGlass;
    const sh = this.dynShadow;
    op.reset();
    ov.reset();
    gs.reset();
    sh.reset();
    this.castN = 0;
    // the lamps that are on, for the shadows people cast (main monitor only)
    const lamps: { x: number; y: number; z: number; lv: number }[] = [];
    if (input.large && input.mode !== "thermal")
      for (const fx of scene.fixtures) {
        const lv = Math.min(1, lightLevel(map, input.lights, fx.light));
        if (lv > 0.12) lamps.push({ x: fx.x, y: fx.y, z: fx.outdoor ? 5.2 : WALL_H - 0.04, lv });
      }
    for (const m of mesh.doors) {
      const dv = input.doors[m.door!];
      if (!dv || (m.when === 1) !== shownOpen(map, m.door!, dv)) continue;
      for (const f of m.faces) addFace(f, op, ov, gs, null, 0);
    }
    for (const f of mesh.leds) {
      const dv = input.doors[f.door!];
      if (!dv) continue;
      const col: RGB = dv.locked ? (dv.mode === "lockdown" ? [1, 0.29, 0.24] : [1, 0.71, 0.28]) : [0.49, 0.94, 0.6];
      const n = faceNormal(f);
      op.poly(f.pts.map((q) => lift(q, n, 0.006)), n, col, 1, 0, 1, 0);
    }
    const c = input.cam;
    for (const a of input.actors) {
      if (a.f !== c.f) continue;
      const fig = buildFigure(a, input.time, 1);
      // the two lamps nearest them: each casts a shadow, the nearer one the stronger, so the
      // shadow swings round as they walk under a lamp instead of jumping from one to the next
      let l0: (typeof lamps)[number] | null = null;
      let l1: (typeof lamps)[number] | null = null;
      let d0 = 7;
      let d1 = 7;
      for (const l of lamps) {
        const d = Math.hypot(l.x - a.x, l.y - a.y);
        if (d < d0) {
          l1 = l0;
          d1 = d0;
          l0 = l;
          d0 = d;
        } else if (d < d1) {
          l1 = l;
          d1 = d;
        }
      }
      const cast: { l: (typeof lamps)[number]; k: number }[] = [];
      if (l0) {
        const w0 = l1 ? d1 / (d0 + d1 + 0.001) : 1;
        cast.push({ l: l0, k: 0.52 * l0.lv * w0 * Math.max(0.25, 1 - d0 / 7) });
        if (l1 && 1 - w0 > 0.12) cast.push({ l: l1, k: 0.52 * l1.lv * (1 - w0) * Math.max(0.25, 1 - d1 / 7) });
      }
      // the light falls on them from the nearest lamp, not from a fixed corner of the building
      let kx = 0.4;
      let ky = 0.29;
      let kz = 0.87;
      if (l0) {
        const dx = l0.x - a.x;
        const dy = l0.y - a.y;
        const dz = l0.z - 1.1;
        const dl = Math.hypot(dx, dy, dz) || 1;
        kx = dx / dl;
        ky = dy / dl;
        kz = dz / dl;
      }
      // a rigged character plays them where one has arrived; the built figure still gives the
      // box a click must land in and the shape of the shadow, and is all there is until then
      let rigged = false;
      const ch = characterFor(a.look);
      if (ch) {
        let e = this.cast[this.castN];
        if (!e) this.cast[this.castN] = e = { ch, x: 0, y: 0, cos: 1, sin: 0, heat: 0, kx: 0, ky: 0, kz: 1, scale: 1, tint: WHITE, pose: new Float32Array(MAX_JOINTS * 12) };
        if (this.pose(a.id, ch.data, stanceOf(a), input.time, e.pose)) {
          e.ch = ch;
          e.x = a.x;
          e.y = a.y;
          e.cos = Math.cos(a.facing);
          e.sin = Math.sin(a.facing);
          e.heat = 0.86;
          e.kx = kx;
          e.ky = ky;
          e.kz = kz;
          // one model plays the whole crew: a build and a shade of kit of their own tells them apart
          const h = idHash(a.id);
          e.scale = 0.955 + (h % 9) * 0.011;
          e.tint = a.look === "crew" ? KIT[(h >>> 4) % KIT.length] : WHITE;
          this.castN++;
          rigged = true;
        }
      }
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const f of fig.parts) {
        const nz = f.n[2];
        const key = f.n[0] * kx + f.n[1] * ky + f.n[2] * kz;
        const shade = 0.56 + 0.34 * Math.max(0, nz) + 0.3 * Math.max(0, key) - 0.14 * Math.max(0, -nz);
        if (f.emit) {
          if (!rigged) op.poly(f.pts, f.n, c255(f.emit), 1, 0, 1, 0, f.blink ?? -1);
        } else {
          if (!rigged || f.carried) op.poly(f.pts, f.n, c255(f.rgb), shade, 0, 0, f.heat);
          for (const c of cast) castShadow(sh, f.pts, c.l, c.k);
        }
        // the box a click must land in, from the same projection the canvas renderer uses
        const n = projectPoly(p, f.pts, polyBuf);
        for (let i = 0; i < n; i++) {
          const x = polyBuf[i * 2];
          const y = polyBuf[i * 2 + 1];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      if (Number.isFinite(minX) && maxX > 0 && minX < p.W && maxY > 0 && minY < p.H && maxY - minY >= 2) hits.push(lensBox(a.id, minX, minY, maxX, maxY, p.W, p.H));
      // shade on the floor under them: dense at the feet, feathered out
      // with a cast shadow as well, this is only the dark where their feet meet the floor
      const r = (a.kind === "robot" ? 0.5 : 0.42) * (cast.length ? 0.8 : 1);
      const z = 0.012;
      const centre: V3 = [a.x, a.y, z];
      const dense = cast.length ? 0.36 : 0.5;
      for (let k = 0; k < 12; k++) {
        const a0 = (k / 12) * Math.PI * 2;
        const a1 = ((k + 1) / 12) * Math.PI * 2;
        ov.vert(centre, UP, BLACK, dense, 0, 0, 0, -1);
        ov.vert([a.x + Math.cos(a0) * r, a.y + Math.sin(a0) * r, z], UP, BLACK, 0, 0, 0, 0, -1);
        ov.vert([a.x + Math.cos(a1) * r, a.y + Math.sin(a1) * r, z], UP, BLACK, 0, 0, 0, 0, -1);
      }
      if (fig.torch) torches.push({ x: fig.torch.at[0] + fig.torch.dir[0] * 2.6, y: fig.torch.at[1] + fig.torch.dir[1] * 2.6 });
    }
    const gl = this.gl;
    this.fill(this.dyn[0], op, gl.DYNAMIC_DRAW);
    this.fill(this.dyn[1], ov, gl.DYNAMIC_DRAW);
    this.fill(this.dyn[2], gs, gl.DYNAMIC_DRAW);
    this.fill(this.dyn[3], sh, gl.DYNAMIC_DRAW);
  }

  /** One timed main-monitor frame, start to pixels on the feed's canvas. */
  probe(ms: number) {
    // the first frame compiles shaders and builds the scene: not representative
    if (this.probeN > 0) this.probeMs += ms;
    if (++this.probeN >= PROBE_FRAMES + 1) {
      if (this.force || this.probeMs / PROBE_FRAMES <= PROBE_BUDGET_MS) this.state = "ok";
      else this.dead = true;
    }
  }

  /** Every so often a frame is timed again: a machine that slows down later (thermal throttling, a heavier scene) still falls back. */
  tick = 0;
  private ema = 0;
  watch(ms: number) {
    this.ema = this.ema ? this.ema * 0.6 + ms * 0.4 : ms;
    if (!this.force && this.ema > WATCH_BUDGET_MS) this.dead = true;
  }

  private draw(b: Buf) {
    if (!b.count) return;
    const gl = this.gl;
    gl.bindVertexArray(b.vao);
    gl.drawArrays(gl.TRIANGLES, 0, b.count);
  }

  render(map: GameMap, input: FeedInput, pw: number, ph: number, W: number, H: number): HitBox[] {
    const gl = this.gl;
    const c = input.cam;
    const large = input.large;
    const scene = sceneFor(map, input.id, c, true);
    const mesh = this.mesh(scene);
    const p: Proj = { cx: c.x, cy: c.y, cz: c.height, cosY: Math.cos(c.yaw), sinY: Math.sin(c.yaw), cosP: Math.cos(c.pitch), sinP: Math.sin(c.pitch), F: W / 2 / Math.tan(c.fov / 2), W, H };
    const hits: HitBox[] = [];
    const torches: { x: number; y: number }[] = [];
    this.dynamic(map, scene, mesh, input, p, hits, torches);
    const gain = this.uploadLight(map, input, torches);

    if (this.canvas.width < pw || this.canvas.height < ph) {
      this.canvas.width = Math.max(this.canvas.width, pw);
      this.canvas.height = Math.max(this.canvas.height, ph);
    }
    const mode = input.mode === "nv" ? 1 : input.mode === "thermal" ? 2 : 0;
    const far = c.range + 9;
    const near = 0.18;
    const th = Math.tan(c.fov / 2);
    const s = this.scene;
    const k = this.skin;
    // what both programs (the scene's and the rigged characters') need for the whole picture
    const modelled = this.castN > 0 || mesh.stands.length > 0;
    for (const g of modelled ? [k, s] : [s]) {
      gl.useProgram(g);
      gl.uniform4f(this.u(g, "uRot"), p.cosY, p.sinY, p.cosP, p.sinP);
      gl.uniform4f(this.u(g, "uProj"), 1 / th, pw / ph / th, (far + near) / (far - near), (-2 * far * near) / (far - near));
      gl.uniform1f(this.u(g, "uTime"), input.time % 1000);
      gl.uniform1i(this.u(g, "uMode"), mode);
      gl.uniform1f(this.u(g, "uFar"), far);
      gl.uniform1f(this.u(g, "uWet"), input.rain ? 1 : 0);
      gl.uniform1f(this.u(g, "uDetail"), large ? 1 : 0);
      gl.uniform1f(this.u(g, "uJoint"), large ? 1 : 1.6);
      gl.uniform1f(this.u(g, "uGain"), gain);
      gl.uniform1i(this.u(g, "uLight"), 0);
      gl.uniform1i(this.u(g, "uRefl"), 1);
      gl.uniform1i(this.u(g, "uTex"), 2);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.lightTex);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);

    const sky = mode === 1 ? [0.02, 0.06, 0.03] : mode === 2 ? [0.04, 0.03, 0.09] : [0.03, 0.034, 0.042];
    let reflTex: WebGLTexture | null = null;
    // only the multisampled target of the main monitor has a stencil plane
    let stencil = false;
    const pass = (mirror: boolean) => {
      // creating a render target binds its texture: put the light map (and the mirror image) back on their units
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, mirror ? null : reflTex);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.lightTex);
      gl.clearColor(sky[0], sky[1], sky[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.uniform1f(this.u(s, "uMirror"), mirror ? -1 : 1);
      gl.uniform3f(this.u(s, "uCam"), c.x, c.y, c.height);
      // the mirrored room is lit as if seen from under the floor
      gl.uniform3f(this.u(s, "uEye"), c.x, c.y, mirror ? -c.height : c.height);
      gl.uniform1f(this.u(s, "uOverlay"), 0);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      this.draw(mesh.opaque);
      this.draw(this.dyn[0]);
      if (modelled) {
        // the rigged characters and the modelled props: their own program, one palette and one draw each
        gl.useProgram(k);
        gl.uniform1f(this.u(k, "uMirror"), mirror ? -1 : 1);
        gl.uniform3f(this.u(k, "uCam"), c.x, c.y, c.height);
        gl.uniform3f(this.u(k, "uEye"), c.x, c.y, mirror ? -c.height : c.height);
        gl.uniform1f(this.u(k, "uOverlay"), 0);
        gl.uniform1f(this.u(k, "uReflOn"), 0);
        gl.activeTexture(gl.TEXTURE2);
        for (let i = 0; i < this.castN; i++) {
          const e = this.cast[i];
          const g = this.character(e.ch);
          gl.bindTexture(gl.TEXTURE_2D, g.tex);
          gl.uniform4f(this.u(k, "uModel"), e.x, e.y, e.cos, e.sin);
          gl.uniform3f(this.u(k, "uScale"), e.scale, e.scale, e.scale);
          gl.uniform3f(this.u(k, "uTint"), e.tint[0], e.tint[1], e.tint[2]);
          gl.uniform1f(this.u(k, "uHeat"), e.heat);
          gl.uniform3f(this.u(k, "uKey"), e.kx, e.ky, e.kz);
          gl.uniformMatrix3x4fv(this.u(k, "uJ[0]"), false, e.pose, 0, e.ch.data.joints * 12);
          gl.bindVertexArray(g.vao);
          gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
        }
        if (mesh.stands.length) {
          // props do not move: one joint, never turned
          gl.uniformMatrix3x4fv(this.u(k, "uJ[0]"), false, STILL);
          gl.uniform1f(this.u(k, "uHeat"), 0.04);
          gl.uniform3f(this.u(k, "uKey"), 0.33, 0.24, 0.91);
          for (const e of mesh.stands) {
            const g = this.character(e.ch);
            gl.bindTexture(gl.TEXTURE_2D, g.tex);
            gl.uniform4f(this.u(k, "uModel"), e.x, e.y, e.cos, e.sin);
            gl.uniform3f(this.u(k, "uScale"), e.scale[0], e.scale[1], e.scale[2]);
            gl.uniform3f(this.u(k, "uTint"), e.tint[0], e.tint[1], e.tint[2]);
            gl.bindVertexArray(g.vao);
            gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
          }
        }
        gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindVertexArray(null);
        gl.useProgram(s);
      }
      if (mirror) return;
      gl.uniform1f(this.u(s, "uOverlay"), 1);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      if (stencil && this.dyn[3].count) {
        // cast shadows: many flattened triangles overlap, and the stencil lets each pixel darken once
        gl.enable(gl.STENCIL_TEST);
        gl.stencilFunc(gl.NOTEQUAL, 1, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        this.draw(this.dyn[3]);
        gl.disable(gl.STENCIL_TEST);
      }
      this.draw(mesh.overlay);
      this.draw(this.dyn[1]);
      this.draw(mesh.glass);
      this.draw(this.dyn[2]);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    };

    // polished floors mirror the room: the same scene upside down, at half size, on the main monitor
    const reflect = large && mode !== 2;
    if (reflect) {
      const rt = this.target("refl", Math.max(2, pw >> 1), Math.max(2, ph >> 1), true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
      gl.viewport(0, 0, rt.w, rt.h);
      gl.uniform1f(this.u(s, "uReflOn"), 0);
      pass(true);
      reflTex = rt.tex;
    }
    const st = this.target(large ? "main" : `thumb${pw}x${ph}`, pw, ph, !large);
    // the main monitor is drawn multisampled (smooth edges) and resolved into its texture
    const ms = large ? this.multisample(pw, ph) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, ms ? ms.fbo : st.fbo);
    gl.viewport(0, 0, pw, ph);
    gl.uniform1f(this.u(s, "uReflOn"), reflect ? 1 : 0);
    gl.uniform2f(this.u(s, "uInvView"), 1 / pw, 1 / ph);
    stencil = !!ms;
    pass(false);
    if (ms) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ms.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, st.fbo);
      gl.blitFramebuffer(0, 0, pw, ph, 0, 0, pw, ph, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }

    // the camera: glow from what is bright, then lens, grain and the rest
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.emptyVao);
    const bloom = large && mode !== 2;
    let bloomTex: WebGLTexture | null = null;
    if (bloom) {
      const bw = Math.max(2, pw >> 2);
      const bh = Math.max(2, ph >> 2);
      const a = this.target("bloomA", bw, bh, false);
      const b = this.target("bloomB", bw, bh, false);
      gl.viewport(0, 0, bw, bh);
      gl.activeTexture(gl.TEXTURE0);
      gl.useProgram(this.bright);
      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fbo);
      gl.bindTexture(gl.TEXTURE_2D, st.tex);
      gl.uniform1i(this.u(this.bright, "uTex"), 0);
      gl.uniform2f(this.u(this.bright, "uPx"), 1 / pw, 1 / ph);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(this.blur);
      gl.uniform1i(this.u(this.blur, "uTex"), 0);
      for (let k = 0; k < 2; k++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.fbo);
        gl.bindTexture(gl.TEXTURE_2D, a.tex);
        gl.uniform2f(this.u(this.blur, "uDir"), (1 + k) / bw, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, a.fbo);
        gl.bindTexture(gl.TEXTURE_2D, b.tex);
        gl.uniform2f(this.u(this.blur, "uDir"), 0, (1 + k) / bh);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      bloomTex = a.tex;
    }
    const po = this.post;
    gl.useProgram(po);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pw, ph);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, st.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTex ?? st.tex);
    gl.uniform1i(this.u(po, "uScene"), 0);
    gl.uniform1i(this.u(po, "uBloom"), 1);
    gl.uniform1f(this.u(po, "uTime"), input.time % 1000);
    gl.uniform1i(this.u(po, "uMode"), mode);
    // on the small wall screens scanlines and grain would swallow the picture
    gl.uniform1f(this.u(po, "uCrt"), input.crt && large ? 1 : 0);
    gl.uniform1f(this.u(po, "uGrain"), large ? 1 : 0.45);
    gl.uniform1f(this.u(po, "uGain"), gain);
    gl.uniform1f(this.u(po, "uBad"), input.status === "interference" ? 1 : 0);
    gl.uniform1f(this.u(po, "uQuality"), input.quality);
    gl.uniform1f(this.u(po, "uBloomOn"), bloomTex ? 1 : 0);
    gl.uniform2f(this.u(po, "uRes"), pw, ph);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    return hits;
  }
}

/** frames timed before the engine is trusted, and what a main-monitor frame may cost on average */
/** seconds a change of clip is cross-faded over, and how fast each stance's clip is played */
const FADE_S = 0.22;
const RATE: Record<Stance, number> = { idle: 1, walk: 1, run: 0.92, sneak: 0.62, work: 1 };
const WHITE: RGB = [1, 1, 1];
/** the palette of something that does not move */
const STILL = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
/** shades of dark kit laid over the crew's texture: charcoal, navy, olive, pale grey, near black */
const KIT: RGB[] = [WHITE, [0.8, 0.9, 1.16], [1.06, 1.1, 0.82], [1.28, 1.26, 1.22], [0.78, 0.78, 0.8]];

function idHash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

const PROBE_FRAMES = 6;
// a graphics card draws a frame in a few milliseconds; software rendering takes 15 or more
const PROBE_BUDGET_MS = 9;
const WATCH_BUDGET_MS = 14;

const polyBuf = new Array<number>(80).fill(0);

/** Where a point of the undistorted picture lands after the lens, so labels and clicks follow the people. */
function lensPoint(x: number, y: number, W: number, H: number): [number, number] {
  const sx = x / W - 0.5;
  const sy = y / H - 0.5;
  let ux = sx;
  let uy = sy;
  for (let k = 0; k < 3; k++) {
    const g = (1 + LENS_K * (ux * ux + uy * uy)) * LENS_S;
    ux = sx / g;
    uy = sy / g;
  }
  return [(ux + 0.5) * W, (uy + 0.5) * H];
}

function lensBox(id: string, x0: number, y0: number, x1: number, y1: number, W: number, H: number): HitBox {
  const a = lensPoint(x0, y0, W, H);
  const b = lensPoint(x1, y1, W, H);
  return { id, x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] };
}

let engine: Engine | null = null;
let failed = false;
/** ?gl=off: never use the engine */
const glOff = typeof location !== "undefined" && /[?&]gl=off\b/.test(location.search);

/** Is the 3D engine in use (it exists and has not given up)? */
export function glActive(): boolean {
  return !!engine && !engine.dead && !failed;
}

/**
 * Draw one feed with the 3D engine onto its canvas. Returns the hit boxes, or
 * null when the engine cannot be used, in which case the caller paints with
 * the canvas renderer instead.
 */
export function renderFeedGL(ctx: CanvasRenderingContext2D, map: GameMap, W: number, H: number, input: FeedInput): HitBox[] | null {
  if (failed || glOff) return null;
  if (!engine) {
    try {
      engine = new Engine();
    } catch {
      failed = true;
      return null;
    }
  }
  if (engine.dead) {
    failed = true;
    return null;
  }
  // until the main monitor has shown the machine can keep up, the wall stays on the canvas renderer
  if (engine.state === "probing" && !input.large) return null;
  // the rigged characters are fetched once the engine is known to be staying
  if (engine.state === "ok" || engine.force) requestCharacters(import.meta.env.BASE_URL);
  if (input.status === "offline" || input.status === "rebooting" || input.status === "obscured") {
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    drawDead(ctx, W, H, input);
    ctx.restore();
    return [];
  }
  const pw = ctx.canvas.width;
  const ph = ctx.canvas.height;
  if (pw < 8 || ph < 8) return [];
  let hits: HitBox[];
  const probing = engine.state === "probing";
  const timed = probing || (input.large && ++engine.tick % 90 === 0);
  const t0 = performance.now();
  try {
    hits = engine.render(map, input, pw, ph, W, H);
  } catch {
    failed = true;
    return null;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // the engine draws into the bottom-left corner of its own canvas
  ctx.drawImage(engine.canvas, 0, engine.canvas.height - ph, pw, ph, 0, 0, pw, ph);
  ctx.restore();
  if (timed) {
    // reading a pixel back makes the browser finish the frame, so the time is the whole cost
    ctx.getImageData(0, 0, 1, 1);
    if (probing) engine.probe(performance.now() - t0);
    else engine.watch(performance.now() - t0);
  }
  ctx.save();
  if (input.rain && input.mode !== "thermal") drawRain(ctx, W, H, input);
  const taken: Rect[] = [];
  for (const h of hits) {
    const a = input.actors.find((x: FeedActor) => x.id === h.id);
    if (a && (a.tagged || input.hover === a.id)) drawTag(ctx, h, a, input, taken);
  }
  osd(ctx, W, H, input);
  ctx.restore();
  return hits;
}
