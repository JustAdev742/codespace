/**
 * The facade material: one MeshStandardMaterial that draws every building surface from the
 * per-vertex data of buildingBuild.ts and the style table of facadeStyles.ts. Three's lights,
 * shadows, fog, environment reflections and tone mapping apply unchanged; this file only
 * decides albedo, normal, roughness, metalness and emitted light per fragment.
 *
 * Walls. A wall is divided into whole bays and storeys. Inside a bay the style's pattern places
 * an opening; the fragment's view ray is followed into the opening (no extra geometry):
 *
 *   reveal    the ray may hit the jamb, sill or head of the opening before it reaches the glass,
 *             so windows sit visibly inside the wall and their depth changes with the view
 *   glass     frames and mullions lie in the glass plane; each pane tilts a hair, which breaks
 *             up reflections the way real glazing does. Glass mirrors the street in front of it
 *             (materials/facadeReflect.ts), not only the sky
 *   room      behind the glass the ray is intersected with a room the size of the bay (interior
 *             mapping): ceiling with light fittings, floor, side walls, a back wall with
 *             furniture; blinds are drawn in some windows. Rooms are dim by day and some are lit
 *             at night (uFacNight)
 *
 * The ground floor depends on its use and on what the wall faces: shopfronts with a door, stall
 * riser, piers and a fascia; glazed lobbies with an entrance; loading doors; garage doors;
 * homes with a front door; service doors on secondary walls; nothing on party walls.
 *
 * Far away (when a storey shrinks to a pixel or two) the pattern fades to its average colour,
 * gloss and glow, so towers on the skyline neither shimmer nor lose their reflections.
 */
import * as THREE from 'three';
import { CLS, FACADE_LAYERS, LAYER, PATTERN, SHOPFRONT, SIGN_COLS, SIGN_ROWS } from '../build/facadeStyles';
import { DETAIL_GLSL } from './facadeDetail';
import { REFLECT_APPLY, REFLECT_GLSL } from './facadeReflect';
import { INTERIOR_DECLS, INTERIOR_GLSL } from './facadeInterior';
import { OFF_SPREAD, OFF_START, ON_SPREAD, ON_START, ROOM_LAMP } from './facadeNight';
import type { FacadeTextures } from './facadeTextures';
import type { InteriorAtlas } from './interiorAtlas';

const N_LAYERS = FACADE_LAYERS.length;

const COMMON = /* glsl */ `
uniform highp sampler2DArray uFacDiff;
uniform highp sampler2DArray uFacNorm;
uniform highp sampler2D uStyleTex;
uniform sampler2D uSignTex;
uniform float uFacScale[${N_LAYERS}];
uniform float uFacRough[${N_LAYERS}];
uniform float uFacMetal[${N_LAYERS}];
uniform vec3 uFacMean[${N_LAYERS}];
// The city's lights (materials/facadeNight.ts writes them from the clock):
// x: evening phase. 0 by day; 0 to 1 through dusk while windows switch on one by one; 1 through
//    the evening; 1 to ${(1 + OFF_START + OFF_SPREAD).toFixed(2)} from late evening to dawn while they switch off
// y: daylight reaching rooms   z: sign glow (radiance)   w: share of tonight's lit windows that
//    are on right now (what distant walls show)
uniform vec4 uFacNight;
// x: radiance scale of room lights
uniform vec4 uFacLamp;
${INTERIOR_DECLS}varying vec4 vFa;
// Constant across a face. Interpolating them would add rounding noise that the per-window
// hashes amplify into speckle, so they are passed flat.
flat varying vec4 vFb;
flat varying vec4 vFc;
varying vec3 vTint;
varying vec3 vFPos;
varying vec3 vFNrm;

// refl: how much of the street the surface mirrors in place of the environment's horizon (glass).
struct FSurf { vec3 albedo; vec3 normal; float rough; float metal; vec3 emit; float ao; float refl; };

// Texture gradients of the surface coordinates (per pixel), shared by every lookup so that
// jumps in the looked-up position (reveals, rooms) cannot pick a wrong mip level.
vec2 fGx;
vec2 fGy;
// Metres of surface under one pixel (along u, along v), and 0–1 "too small to draw": fine
// patterns (blind slats, shelves, light fittings) fade to their average as it rises.
vec2 fPx;
float fTiny;
// For the mirrored street (materials/facadeReflect.ts): 1 where the building stands among towers,
// and the angle one pixel spans (radians).
float fMirrorTall;
float fMirrorAngle;

float fHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 fHash3(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

// Is the light behind window 'id' on? Each window that is lit tonight (its hash under the
// style's share) has its own switch-on time during dusk and its own bedtime.
float fLit(vec2 id, float pick, float share) {
  vec3 w = fHash3(id * 3.17 + vFb.y * 57.3 + 11.0);
  float e = uFacNight.x;
  float tOn = ${ON_START.toFixed(3)} + ${ON_SPREAD.toFixed(3)} * w.x;
  float tOff = 1.0 + ${OFF_START.toFixed(3)} + ${OFF_SPREAD.toFixed(3)} * w.y;
  return step(pick, share) * smoothstep(tOn, tOn + 0.03, e) * (1.0 - smoothstep(tOff, tOff + 0.03, e));
}
float fNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), w.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), w.x), w.y);
}

FSurf fMix(FSurf a, FSurf b, float t) {
  FSurf r;
  r.albedo = mix(a.albedo, b.albedo, t);
  r.normal = normalize(mix(a.normal, b.normal, t));
  r.rough = mix(a.rough, b.rough, t);
  r.metal = mix(a.metal, b.metal, t);
  r.emit = mix(a.emit, b.emit, t);
  r.ao = mix(a.ao, b.ao, t);
  r.refl = mix(a.refl, b.refl, t);
  return r;
}

// A texture layer in the surface's own plane: albedo relative to the layer's mean times the
// tint, so the tint is the colour the surface ends up with.
void fLayer(int layer, vec2 uv, vec3 tint, vec3 T, vec3 Bt, vec3 N, float fade, inout FSurf s) {
  float sc = uFacScale[layer];
  // The images are stored top row first, so v runs down the image: flipped here, the top of
  // the image is up the wall (up the slope of a roof), which is also the direction the green
  // channel of an OpenGL normal map leans to.
  vec3 st = vec3(uv.x * sc, -uv.y * sc, float(layer));
  vec2 gx = vec2(fGx.x, -fGx.y) * sc, gy = vec2(fGy.x, -fGy.y) * sc;
  vec3 c = textureGrad(uFacDiff, st, gx, gy).rgb / max(uFacMean[layer], vec3(0.02));
  vec3 nm = textureGrad(uFacNorm, st, gx, gy).xyz * 2.0 - 1.0;
  c = mix(c, vec3(1.0), fade);
  nm.xy *= 1.0 - fade;
  s.albedo = min(c * tint, vec3(1.0));
  s.normal = normalize(T * nm.x + Bt * nm.y + N * max(nm.z, 0.3));
  s.rough = uFacRough[layer];
  s.metal = uFacMetal[layer];
}

// The colour of a room's lamps, from cool white tubes (0) to warm bulbs (1). More saturated
// than real lamps: the tone curve bleaches bright colours towards white, and a night city should
// glow amber and white, not beige.
vec3 fLampColor(float warm) {
  return mix(vec3(0.78, 0.92, 1.05), vec3(1.2, 0.56, 0.16), clamp(0.4 + 0.6 * warm, 0.0, 1.0));
}

// The room behind a pane. q: where the ray enters, in the room's cross-section (m); cell: that
// cross-section; rd: the ray (x along the wall, y up, z into the room); D: room depth.
// kind 0 office, 1 home, 2 industrial, 3 shop, 4 lobby.
vec3 fRoom(vec2 q, vec2 cell, vec3 rd, float D, vec3 h, float kind, float lit, vec3 lamp) {
  float tx = rd.x > 1e-4 ? (cell.x - q.x) / rd.x : (rd.x < -1e-4 ? -q.x / rd.x : 1e9);
  float ty = rd.y > 1e-4 ? (cell.y - q.y) / rd.y : (rd.y < -1e-4 ? -q.y / rd.y : 1e9);
  float tz = D / max(rd.z, 1e-3);
  float t = min(tx, min(ty, tz));
  vec3 hit = vec3(q, 0.0) + rd * t;
  vec3 wallC = kind > 0.5 && kind < 1.5 ? mix(vec3(0.74, 0.66, 0.55), vec3(0.6, 0.67, 0.7), h.x) : mix(vec3(0.72, 0.72, 0.7), vec3(0.58, 0.62, 0.66), h.x);
  if (kind > 2.5 && kind < 3.5) wallC = mix(vec3(0.8, 0.76, 0.68), vec3(0.62, 0.7, 0.74), h.x);
  if (kind > 3.5) wallC = mix(vec3(0.78, 0.74, 0.66), vec3(0.5, 0.46, 0.42), h.x);
  vec3 col;
  float glow = 0.0;
  float wash = 1.0;
  if (t >= tz) {
    // Back wall: furniture, shelves or a reception desk as flat shapes.
    vec2 f = hit.xy / cell;
    col = wallC;
    // Downlights wash the wall in scallops under the ceiling.
    wash = 1.0 + 0.3 * cos(f.x * 6.2832 * (2.0 + floor(h.y * 3.0))) * smoothstep(0.35, 0.9, f.y) * (1.0 - fTiny);
    if (kind > 2.5 && kind < 3.5) {
      // Shop: shelves of goods up to door height.
      vec2 g = vec2(hit.x / 0.28, hit.y / 0.42);
      vec3 goods = mix(0.2 + 0.55 * fHash3(floor(g) + h.xy * 50.0), vec3(0.47), fTiny);
      float shelf = step(hit.y, 2.2) * mix(step(0.12, fract(g.y)), 0.88, fTiny);
      col = mix(col, goods, shelf * 0.85);
    } else if (kind > 3.5) {
      // Lobby: lift doors and a desk.
      float lift = step(abs(fract(f.x * 3.0 + h.z) - 0.5), 0.16) * step(f.y, 0.55);
      col = mix(col, vec3(0.32, 0.33, 0.35), lift);
      col = mix(col, vec3(0.18, 0.14, 0.11), step(f.y, 0.2) * step(abs(f.x - 0.5), 0.3));
    } else {
      float desk = step(f.y, 0.26 + 0.1 * h.y) * step(0.18, fract(f.x * (2.0 + floor(h.z * 3.0)) + h.x));
      col = mix(col, col * 0.4 + vec3(0.05, 0.04, 0.03), desk);
      float door = step(abs(f.x - (0.2 + 0.6 * h.z)), 0.1) * step(f.y, 0.62) * step(0.45, h.y);
      col = mix(col, vec3(0.3, 0.22, 0.16), door);
    }
  } else if (t >= ty) {
    if (rd.y > 0.0) {
      // Ceiling with light fittings.
      col = vec3(0.86, 0.86, 0.84);
      vec2 g = fract(hit.xz / vec2(1.5, 1.7));
      float panel = mix(step(0.28, g.x) * step(g.x, 0.72) * step(0.2, g.y) * step(g.y, 0.8), 0.26, fTiny);
      glow = panel * (kind < 0.5 || kind > 2.5 ? 1.0 : 0.25);
    } else {
      col = kind > 2.5 ? mix(vec3(0.34, 0.33, 0.31), vec3(0.24, 0.22, 0.2), h.y) : mix(vec3(0.2, 0.17, 0.14), vec3(0.3, 0.26, 0.21), h.y);
    }
  } else {
    col = wallC * 0.86;
  }
  float deep = clamp(hit.z / D, 0.0, 1.0);
  float day = uFacNight.y * mix(1.0, 0.22, deep);
  // Shops and lobbies keep their lights on through the day.
  float on = max(lit, kind > 2.5 ? 0.3 : 0.0);
  // Lamps hang from the ceiling: the room is brightest under it and dims towards the floor and
  // the back, which is what makes a lit window read as a room and not as a glowing panel.
  float pool = mix(0.45, 1.0, smoothstep(0.0, 1.0, hit.y / max(cell.y, 0.1))) * mix(1.0, 0.5, deep);
  return col * (day + on * pool * wash * lamp) + glow * on * lamp * 1.6;
}

${INTERIOR_GLSL}
// A pane of glass at q (m, in the room's cross-section) with the room behind it.
void fGlass(vec2 q, vec2 cell, vec2 win, vec2 id, vec3 rd, vec3 glassCol, float reflect, vec3 N, vec3 T, vec3 Bt, float kind, float share, float warm, float D, inout FSurf s) {
  q = clamp(q, vec2(0.0), cell);
  vec3 h = fHash3(id * 1.37 + vFb.y * 91.7);
  // The tilt shows as a broken reflection while a pane spans a few pixels; smaller, it would
  // only make the mirrored street sparkle.
  vec2 tilt = (fHash3(id * 2.71 + 3.1).xy - 0.5) * 0.03 * (1.0 - smoothstep(0.04, 0.25, max(fPx.x, fPx.y)));
  s.normal = normalize(N + T * tilt.x + Bt * tilt.y);
  s.refl = 1.0;
  s.albedo = glassCol * 0.55;
  s.metal = reflect;
  s.rough = 0.06;
  s.ao = 1.0;
  float lit = fLit(id, h.z, share);
  float fres = pow(1.0 - clamp(rd.z, 0.0, 1.0), 4.0);
  // Dark and mirrored glass both hide the room.
  float body = dot(glassCol, vec3(0.3, 0.55, 0.15));
  float through = (1.0 - reflect * 0.8) * (1.0 - fres) * mix(0.4, 1.0, smoothstep(0.01, 0.12, body));
  vec3 lamp = fLampColor(warm + (h.x - 0.5) * 0.5) * ( mix(0.75, 1.3, h.y) * uFacLamp.x );
  // Blinds hang from the head of the window (win = its sill and head in the cell).
  float fy = (q.y - win.x) / max(win.y - win.x, 0.01);
  float blind = kind > 2.5 ? 0.0 : step(h.x, 0.4) * (0.2 + 0.65 * h.y);
  vec3 room;
  if (fy > 1.0 - blind) {
    float slat = mix(0.78 + 0.22 * step(0.5, fract(q.y / 0.055)), 0.89, smoothstep(0.008, 0.03, fPx.y));
    room = mix(vec3(0.8, 0.78, 0.72), vec3(0.62, 0.64, 0.66), h.z) * slat * (uFacNight.y * 1.5 + lit * 0.6 * lamp);
  } else if (kind > 2.5) {
    // Shop and lobby glass is clear: the room shows, and the street is only mirrored at a
    // glancing angle (materials/facadeInterior.ts draws the room).
    s.albedo = vec3(0.025);
    // Negative: not a metal, and the material's last step gives it the reflection of two
    // surfaces of glass.
    s.metal = -1.0;
    s.emit = fShop(q, cell, rd, D, h, kind - 3.0) * (1.0 - fres * 0.85);
    return;
  } else {
    room = fRoom(q, cell, rd, D, h, kind, lit, lamp);
  }
  s.emit = room * through * mix(vec3(1.0), glassCol * 2.2, 0.45);
}

// Follow the view ray into an opening. p: the fragment in the cell (m); rect: the opening
// (x0, y0, x1, y1); r: how far the glass sits behind the wall. Returns true when the ray
// reaches the glass plane (at q); otherwise it hit the side of the opening: sideN is that
// side's normal (x along the wall, y up) and depth how far in.
bool fReveal(vec2 p, vec4 rect, float r, vec3 rd, out vec2 q, out vec2 sideN, out float depth) {
  vec2 d = rd.xy / max(rd.z, 0.06);
  q = p + d * r;
  depth = r;
  sideN = vec2(0.0);
  if (q.x >= rect.x && q.x <= rect.z && q.y >= rect.y && q.y <= rect.w) return true;
  float tx = d.x > 1e-5 ? (rect.z - p.x) / d.x : (d.x < -1e-5 ? (rect.x - p.x) / d.x : 1e9);
  float ty = d.y > 1e-5 ? (rect.w - p.y) / d.y : (d.y < -1e-5 ? (rect.y - p.y) / d.y : 1e9);
  if (tx < ty) {
    depth = tx;
    sideN = vec2(-sign(d.x), 0.0);
  } else {
    depth = ty;
    sideN = vec2(0.0, -sign(d.y));
  }
  q = p + d * depth;
  return false;
}

// Coverage of a rectangle by the pixel at p (for anti-aliased opening edges).
float fCover(vec2 p, vec4 rect, vec2 px) {
  vec2 a = clamp((p - rect.xy) / px + 0.5, 0.0, 1.0);
  vec2 b = clamp((rect.zw - p) / px + 0.5, 0.0, 1.0);
  return a.x * a.y * b.x * b.y;
}

// Sill and head of a style's window in a storey of height ch (m above the floor line). Negative
// style values count down from the next floor line; the result always leaves a window at least
// 0.4 m tall inside the storey (facadeStyles.test.ts checks the same rule).
vec2 fSillHead(vec4 s1, float ch) {
  float sill = s1.y < 0.0 ? ch + s1.y : s1.y;
  float head = s1.z <= 0.0 ? ch + s1.z : min(s1.z, ch - 0.3);
  sill = clamp(sill, 0.0, max(ch - 0.9, 0.0));
  head = clamp(head, sill + 0.4, max(ch - 0.05, sill + 0.4));
  return vec2(sill, head);
}

// Distance (m) from x to the nearest of n evenly spaced lines across [0, w], edges included.
float fGrid(float x, float w, float n) {
  return abs(fract(x / w * n + 0.5) - 0.5) * (w / n);
}

${DETAIL_GLSL}
// The wall of a building: fa = (metres along the wall, metres above the ground line, wall
// length), fb = (style, seed, ground floor height, floor height), fc = (bays, units, door,
// use + 16 · facing).
FSurf fWall(vec3 T, vec3 Bt, vec3 N, vec3 rd, float texFade, vec2 px) {
  FSurf wall;
  wall.emit = vec3(0.0);
  wall.ao = 1.0;
  wall.refl = 0.0;
  int st = int(vFb.x + 0.5);
  vec4 s0 = texelFetch(uStyleTex, ivec2(0, st), 0);
  vec4 s1 = texelFetch(uStyleTex, ivec2(1, st), 0);
  vec4 s2 = texelFetch(uStyleTex, ivec2(2, st), 0);
  vec4 s3 = texelFetch(uStyleTex, ivec2(3, st), 0);
  vec4 s4 = texelFetch(uStyleTex, ivec2(4, st), 0);
  vec4 s5 = texelFetch(uStyleTex, ivec2(5, st), 0);
  vec4 s6 = texelFetch(uStyleTex, ivec2(6, st), 0);
  int wallLayer = int(s0.x + 0.5);
  int pattern = int(s0.y + 0.5);
  float edge = s0.z;
  float u = vFa.x, y = vFa.y, L = vFa.z;
  float gfH = vFb.z, flH = vFb.w;
  float bays = vFc.x, units = vFc.y, doorU = vFc.z;
  int flags = int(vFc.w + 0.5);
  int facing = flags / 16;
  int use = flags - facing * 16;
  bool curtain = pattern == ${PATTERN.Curtain};
  vec2 uv = vec2(u, y);

  // The wall itself.
  if (y < 0.0) {
    // Plinth where the ground falls away under the building.
    fLayer(${LAYER.Concrete}, uv, vec3(0.36, 0.36, 0.35), T, Bt, N, texFade, wall);
    return wall;
  }
  if (curtain && facing > 0) {
    // Spandrel glass between the vision panels.
    wall.albedo = s4.rgb * 0.55;
    wall.metal = s3.a * 0.9;
    wall.rough = 0.09;
    wall.normal = N;
    wall.refl = 1.0;
  } else {
    fLayer(curtain ? ${LAYER.Concrete} : wallLayer, uv, vTint, T, Bt, N, texFade, wall);
    // Weathering: broad blotches, and grime where rain splashes up from the pavement.
    wall.albedo *= mix(0.87, 1.05, fNoise(vec2(u * 0.11, y * 0.045) + vFb.y * 37.0));
    wall.albedo *= mix(0.8, 1.0, smoothstep(0.0, 1.0, y));
  }
  // A glass tower stands on a stone base at street level (materials/facadeDetail.ts).
  if (curtain && facing > 0 && y < vFb.z) {
    fPodium(uv, T, Bt, N, texFade, wall);
    wall.refl = 0.0;
  }
  if (pattern == ${PATTERN.Containers}) {
    // One colour per container, dark joints between them.
    float bw0 = L / max(bays, 1.0);
    vec2 id = vec2(floor(u / bw0), floor(y / flH));
    vec3 hc = fHash3(id + vFb.y * 61.0);
    vec3 paint = hc.x < 0.2 ? vec3(0.42, 0.07, 0.05) : hc.x < 0.4 ? vec3(0.05, 0.16, 0.3) : hc.x < 0.55 ? vec3(0.07, 0.22, 0.11) : hc.x < 0.7 ? vec3(0.5, 0.3, 0.06) : hc.x < 0.85 ? vec3(0.33, 0.34, 0.35) : vec3(0.45, 0.2, 0.06);
    wall.albedo = wall.albedo / max(vTint, vec3(0.05)) * paint * mix(0.8, 1.1, hc.y);
    float joint = min(fGrid(u, L, max(bays, 1.0)), abs(fract(y / flH + 0.5) - 0.5) * flH);
    wall.ao = mix(0.35, 1.0, smoothstep(0.0, 0.07, joint));
    return wall;
  }
  if (facing == 0) return wall;

  bool ground = y < gfH;
  float ch = ground ? gfH : flH;
  float cy = ground ? y : mod(y - gfH, flH);
  float row = ground ? -1.0 : floor((y - gfH) / flH);
  float span = L - 2.0 * edge;
  float uu = u - edge;
  bool home = use == 4 || use == 0;

  // Stone band at every floor line.
  if (!ground && s0.w > 0.0 && cy < s0.w && !curtain) {
    wall.albedo = mix(wall.albedo, vec3(0.6, 0.57, 0.5) * mix(0.9, 1.05, fNoise(uv * 3.0)), 0.85);
    wall.normal = normalize(N + Bt * 0.25);
  }

  // What stands in this part of the wall: an opening rectangle in a cell, and what fills it.
  // content 0 window, 1 shop window, 2 shutter, 3 door (solid), 4 lobby glass
  vec2 cell = vec2(1.0, ch);
  vec2 p = vec2(0.0, cy);
  vec2 id = vec2(0.0, row);
  vec4 rect = vec4(0.0);
  float r = s1.w;
  float content = -1.0;
  float panesX = s5.x, panesY = s5.y;
  float frameW = s2.a;
  vec3 frameCol = s2.rgb;
  float kind = s6.z;
  float roomD = 5.0;
  vec3 doorCol = vec3(0.2, 0.14, 0.1);

  if (ground && facing == 2 && units > 0.5 && !home) {
    float uw = span / units;
    float k = clamp(floor(uu / uw), 0.0, units - 1.0);
    float x = uu - k * uw;
    cell = vec2(uw, gfH);
    p = vec2(x, cy);
    id = vec2(k + 100.0, -1.0);
    if (uu >= 0.0 && uu <= span) {
      if (use == 1 || use == 2) {
        // Shopfront: piers, a stall riser, glass to the fascia, a door.
        float xd = mod(k, 2.0) < 0.5 ? uw * 0.5 : uw * 0.3;
        bool atDoor = abs(x - xd) < 0.55;
        float top = gfH - ${SHOPFRONT.fascia.toFixed(2)};
        rect = vec4(${SHOPFRONT.pier.toFixed(2)}, atDoor ? 0.03 : ${SHOPFRONT.riser.toFixed(2)}, uw - ${SHOPFRONT.pier.toFixed(2)}, top);
        r = atDoor ? 0.5 : 0.2;
        content = 1.0;
        panesX = max(1.0, floor((uw - ${(2 * SHOPFRONT.pier).toFixed(2)}) / 1.8 + 0.5));
        panesY = 1.0;
        frameW = 0.045;
        frameCol = mix(vec3(0.03, 0.03, 0.035), vec3(0.45, 0.46, 0.47), step(0.6, fHash(id + vFb.y * 13.0)));
        kind = 3.0;
        roomD = 7.0;
        fShopRow = fShopSign(k);
        fShopDoor = xd;
        fShopOff = 0.0;
        fShopW = uw;
        // Piers, riser and fascia: the building's wall or the shop's own paint.
        fShopfront(x, uw, y, top, gfH, uv, frameCol, curtain, N, wall);
      } else if (use == 8) {
        // Loading door and a staff door.
        float dw = min(1.9, uw * 0.3);
        float dh = min(4.4, gfH - 1.0);
        if (abs(x - uw * 0.45) < dw + 0.2) {
          rect = vec4(uw * 0.45 - dw, 0.0, uw * 0.45 + dw, dh);
          content = 2.0;
          r = 0.18;
        } else {
          rect = vec4(uw * 0.86 - 0.5, 0.0, uw * 0.86 + 0.5, 2.1);
          content = 3.0;
          r = 0.12;
          doorCol = vec3(0.3, 0.32, 0.34);
        }
      } else if (use == 10) {
        float dw = min(2.5, uw * 0.5 - 0.4);
        rect = vec4(uw * 0.5 - dw, 0.0, uw * 0.5 + dw, min(2.3, gfH - 0.5));
        content = 2.0;
        r = 0.12;
      } else {
        // Lobby: tall glass between stone piers.
        rect = vec4(0.45, 0.15, uw - 0.45, gfH - 0.6);
        r = 0.3;
        content = 4.0;
        panesX = 2.0;
        panesY = 2.0;
        frameW = 0.05;
        kind = 4.0;
        roomD = 9.0;
        fShopRow = fLobbyRow(use);
        fShopDoor = doorU >= 0.0 ? doorU - edge : -1.0;
        fShopOff = k * uw;
        fShopW = span;
      }
    }
  } else if (ground && facing == 1 && !home) {
    // Service doors along a secondary wall.
    float x = mod(u + 3.0 + vFb.y * 7.0, 15.0);
    cell = vec2(15.0, gfH);
    p = vec2(x, cy);
    id = vec2(floor((u + 3.0) / 15.0) + 300.0, -1.0);
    rect = vec4(1.0, 0.0, 2.0, 2.1);
    r = 0.12;
    content = L > 4.0 ? 3.0 : -1.0;
    doorCol = vec3(0.26, 0.28, 0.3);
  } else if (bays > 0.5 && uu >= 0.0 && uu <= span) {
    // Windows by the style's pattern (upper floors, and the ground floor of homes).
    float bw = span / bays;
    float col = clamp(floor(uu / bw), 0.0, bays - 1.0);
    float x = uu - col * bw;
    cell = vec2(bw, ch);
    p = vec2(x, cy);
    id = vec2(col, row);
    vec2 sh = fSillHead(s1, ch);
    float sill = sh.x, head = sh.y;
    float w = bw * s1.x;
    // Balcony bays have a door-height window.
    if (!ground && s5.z > 0.5 && facing == 2 && mod(col + floor(vFb.y * s5.z), s5.z) < 0.5) {
      sill = 0.06;
      w = max(w, bw * 0.62);
    }
    if (ground) sill += 0.15;
    if (pattern == ${PATTERN.Curtain} || pattern == ${PATTERN.Ribbon}) rect = vec4(-1000.0, sill, 1000.0, head);
    else rect = vec4((bw - w) * 0.5, sill, (bw + w) * 0.5, head);
    content = 0.0;
    if (pattern == ${PATTERN.Strip} && !ground) {
      // Recessed panel between the windows of consecutive floors.
      if (x > rect.x && x < rect.z && (cy < sill || cy > head)) {
        wall.albedo = s4.rgb * mix(0.85, 1.05, fNoise(uv * 2.0));
        wall.rough = 0.55;
        wall.normal = N;
        wall.ao = 0.85;
      }
    }
    // Front door of a home: it replaces whatever stands at the entrance, and a window that
    // would overlap it is left out.
    float wx0 = edge + col * bw + rect.x, wx1 = edge + col * bw + rect.z;
    if (ground && doorU >= 0.0 && rect.x > -100.0 && abs(u - doorU) >= 1.0 && wx0 < doorU + 1.0 && wx1 > doorU - 1.0) content = -1.0;
    if (ground && doorU >= 0.0 && abs(u - doorU) < 1.0) {
      p = vec2(u - doorU + 1.0, cy);
      cell = vec2(2.0, ch);
      id = vec2(500.0, -1.0);
      rect = vec4(0.48, 0.02, 1.52, min(2.15, ch - 0.3));
      content = 3.0;
      r = max(r, 0.14);
      vec3 hd = fHash3(vec2(vFb.y * 311.0, 7.0));
      doorCol = hd.x < 0.3 ? vec3(0.22, 0.12, 0.07) : hd.x < 0.5 ? vec3(0.32, 0.04, 0.04) : hd.x < 0.7 ? vec3(0.05, 0.1, 0.16) : hd.x < 0.85 ? vec3(0.05, 0.05, 0.055) : vec3(0.6, 0.6, 0.57);
    } else if (content >= 0.0 && pattern != ${PATTERN.Curtain} && pattern != ${PATTERN.Ribbon} && cy < rect.y && cy > rect.y - 0.07 && x > rect.x - 0.08 && x < rect.z + 0.08) {
      // Projecting sill.
      wall.albedo = mix(wall.albedo, vec3(0.62, 0.6, 0.55), 0.8);
      wall.normal = normalize(N + Bt * 0.6);
    }
  }
  if (content < 0.0) return wall;

  // Entrance of a lobby: double doors where the building's entrance is.
  bool entrance = content > 3.5 && doorU >= 0.0 && abs(u - doorU) < 1.9;

  FSurf op = wall;
  op.refl = 0.0;
  vec2 q;
  vec2 sideN;
  float depth;
  if (!fReveal(p, rect, r, rd, q, sideN, depth)) {
    // The side of the opening.
    op.normal = normalize(T * sideN.x + Bt * sideN.y + N * 0.05);
    op.ao = mix(0.85, 0.5, clamp(depth / max(r, 0.01), 0.0, 1.0));
    op.albedo = wall.albedo * 0.9;
  } else if (content > 1.5 && content < 2.5) {
    // Roller shutter.
    vec3 hs = fHash3(id + vFb.y * 53.0);
    vec3 paint = hs.x < 0.35 ? vec3(0.55, 0.56, 0.56) : hs.x < 0.6 ? vec3(0.7, 0.68, 0.6) : hs.x < 0.8 ? vec3(0.12, 0.25, 0.38) : vec3(0.16, 0.3, 0.2);
    fLayer(${LAYER.Shutter}, q, paint, T, Bt, N, texFade, op);
    op.ao = 0.85;
  } else if (content > 2.5 && content < 3.5) {
    // Panelled door with a frame.
    vec2 a = (q - rect.xy) / (rect.zw - rect.xy);
    float fr = min(min(a.x, 1.0 - a.x) * (rect.z - rect.x), (1.0 - a.y) * (rect.w - rect.y));
    vec2 pa = abs(fract(a * vec2(2.0, 3.0)) - 0.5);
    float panel = step(max(pa.x, pa.y), 0.36);
    op.albedo = fr < 0.07 ? frameCol : doorCol * mix(1.0, 0.72, panel);
    op.normal = N;
    op.rough = 0.45;
    op.metal = 0.0;
    op.ao = 0.9;
  } else {
    // Glass with frames and mullions.
    vec2 size = rect.zw - rect.xy;
    vec2 a = q - rect.xy;
    float gx = rect.x < -100.0 ? fGrid(q.x, cell.x, panesX) : fGrid(a.x, size.x, panesX);
    float gy = fGrid(a.y, size.y, panesY);
    if (content > 0.5 && content < 1.5) {
      // Shop door: its own frame and a transom over it.
      float xd = mod(id.x - 100.0, 2.0) < 0.5 ? cell.x * 0.5 : cell.x * 0.3;
      if (abs(q.x - xd) < 0.56) {
        gx = min(abs(abs(q.x - xd) - 0.5), gx);
        gy = min(gy, abs(q.y - 2.15));
      }
    }
    if (entrance) {
      float xe = u - doorU;
      gx = min(gx, min(abs(xe), abs(abs(xe) - 0.95)));
      gy = min(gy, abs(q.y - 2.3));
    }
    float fm = 1.0 - smoothstep(frameW - px.x * 0.5, frameW + px.x * 0.5, min(gx, gy));
    FSurf glass = op;
    glass.emit = vec3(0.0);
    vec2 pane = floor(vec2(rect.x < -100.0 ? q.x / cell.x : a.x / size.x, a.y / size.y) * vec2(panesX, panesY));
    fGlass(q, cell, rect.yw, id, rd, s3.rgb, content > 0.5 ? min(s3.a, 0.3) : s3.a, N, T, Bt, kind, content > 0.5 ? 1.0 : s6.x, s6.y, roomD, glass);
    glass.normal = normalize(glass.normal + T * (fHash(pane + id * 7.0) - 0.5) * 0.012 * (1.0 - smoothstep(0.04, 0.25, max(px.x, px.y))));
    FSurf frame = op;
    frame.albedo = frameCol;
    frame.normal = N;
    frame.rough = 0.4;
    frame.metal = 0.5;
    frame.ao = 0.9;
    frame.emit = vec3(0.0);
    op = fMix(glass, frame, fm);
  }
  return fMix(wall, op, fCover(p, rect, max(px, vec2(1e-4))));
}

// Lit windows at a distance: blocks of 2 x 2, 4 x 4 ... windows, each as bright as its windows
// are on average (p is the share that is lit; the spread is that of the mean of n * n windows).
float fFarBlock(vec2 id, float level, float p) {
  float n = exp2(level);
  float h = fHash(floor(id / n) * 1.91 + vec2(level * 17.0, vFb.y * 73.1));
  return clamp(p + (h - 0.5) * 3.46 * sqrt(p * (1.0 - p)) / n, 0.0, 1.0);
}

// How lit the window cell 'id' (of size 'cell', m) looks from far away. While a window covers
// about a pixel the real windows show, the same ones the near wall lights; beyond that, ever
// larger blocks. So a far tower keeps a pattern of lights that neither shimmers nor melts into
// an even glow.
float fFarLit(vec2 id, vec2 cell, float share) {
  float p = share * uFacNight.w;
  float lod = max(log2(max(fPx.x / cell.x, fPx.y / cell.y) * 1.4), 0.0);
  float l0 = floor(lod);
  float a;
  if (l0 < 0.5) {
    vec3 h = fHash3(id * 1.37 + vFb.y * 91.7);
    a = fLit(id, h.z, share) * mix(0.75, 1.3, h.y);
  } else {
    a = fFarBlock(id, l0, p);
  }
  return mix(a, fFarBlock(id, l0 + 1.0, p), lod - l0);
}

// What a wall looks like once its windows are too small to resolve.
FSurf fWallFar(vec3 N, vec3 T, vec3 Bt, float texFade) {
  FSurf wall;
  wall.emit = vec3(0.0);
  wall.ao = 1.0;
  wall.refl = 0.0;
  int st = int(vFb.x + 0.5);
  vec4 s0 = texelFetch(uStyleTex, ivec2(0, st), 0);
  vec4 s1 = texelFetch(uStyleTex, ivec2(1, st), 0);
  vec4 s3 = texelFetch(uStyleTex, ivec2(3, st), 0);
  vec4 s4 = texelFetch(uStyleTex, ivec2(4, st), 0);
  vec4 s6 = texelFetch(uStyleTex, ivec2(6, st), 0);
  int pattern = int(s0.y + 0.5);
  int flags = int(vFc.w + 0.5);
  int facing = flags / 16;
  float flH = vFb.w;
  bool curtain = pattern == ${PATTERN.Curtain};
  fLayer(curtain ? ${LAYER.Concrete} : int(s0.x + 0.5), vFa.xy, vTint, T, Bt, N, 1.0, wall);
  wall.normal = N;
  if (vFa.y < 0.0 || facing == 0 || pattern == ${PATTERN.None} || pattern == ${PATTERN.Containers} || vFc.x < 0.5) return wall;
  vec2 sh = fSillHead(s1, flH);
  float vert = clamp((sh.y - sh.x) / flH, 0.0, 1.0);
  float ratio = curtain ? vert : pattern == ${PATTERN.Ribbon} ? vert : vert * s1.x;
  float span = max(vFa.z - 2.0 * s0.z, 0.0) / max(vFa.z, 0.1);
  ratio *= curtain ? 1.0 : span;
  FSurf glass = wall;
  glass.albedo = s3.rgb * 0.55;
  glass.metal = s3.a;
  glass.rough = 0.1;
  glass.refl = 1.0;
  vec3 lamp = fLampColor(s6.y);
  // The window this pixel is in (the same grid as fWall) and how lit it is.
  float gfH = vFb.z;
  float bw = max(vFa.z - 2.0 * s0.z, 0.1) / max(vFc.x, 1.0);
  bool groundFloor = vFa.y < gfH;
  int use = flags - facing * 16;
  vec2 id = vec2(clamp(floor((vFa.x - s0.z) / bw), 0.0, vFc.x - 1.0), groundFloor ? -1.0 : floor((vFa.y - gfH) / flH));
  // Shopfronts and lobbies are all lit until late; everything else window by window.
  bool front = groundFloor && facing == 2 && vFc.y > 0.5 && use != 4 && use != 0;
  float lit = front ? uFacNight.w : fFarLit(id, vec2(bw, groundFloor ? gfH : flH), s6.x);
  glass.emit = vec3(0.3) * uFacNight.y * (1.0 - s3.a * 0.8) + lamp * (lit * uFacLamp.x * 0.42 * (1.0 - s3.a * 0.5));
  if (curtain) {
    // The rest of a curtain wall is spandrel glass.
    wall.albedo = s4.rgb * 0.55;
    wall.metal = s3.a * 0.9;
    wall.rough = 0.1;
    wall.refl = 1.0;
  }
  return fMix(wall, glass, ratio);
}
`;

/** The block that replaces <map_fragment>: picks the surface by class. */
const MAIN = /* glsl */ `
FSurf fs;
fs.emit = vec3(0.0);
fs.ao = 1.0;
fs.refl = 0.0;
{
  vec3 N = normalize(vFNrm);
  vec3 T;
  vec3 Bt;
  // Level surfaces use the world axes; everything else its own level line and slope line
  // (buildingBuild.ts lays the surface coordinates out the same way).
  if (abs(N.y) > 0.999) { T = vec3(1.0, 0.0, 0.0); Bt = vec3(0.0, 0.0, 1.0); }
  else { T = normalize(vec3(-N.z, 0.0, N.x)); Bt = cross(T, N); }
  vec3 V = vFPos - cameraPosition;
  float dist = length(V);
  V /= max(dist, 1e-4);
  fMirrorAngle = length(fwidth(V)) * 0.7;
  vec3 rd = vec3(dot(V, T), dot(V, Bt), max(-dot(V, N), 0.0));
  fGx = dFdx(vFa.xy);
  fGy = dFdy(vFa.xy);
  vec2 px = vec2(length(vec2(fGx.x, fGy.x)), length(vec2(fGx.y, fGy.y)));
  fPx = px;
  fDist = dist;
  fTiny = smoothstep(0.02, 0.09, max(px.x, px.y));
  float texFade = smoothstep(70.0, 320.0, dist) * 0.75;
  int cls = int(vFa.w + 0.5);
  int st = int(vFb.x + 0.5);
  int pat0 = int(texelFetch(uStyleTex, ivec2(0, st), 0).y + 0.5);
  fMirrorTall = pat0 == ${PATTERN.Curtain} || pat0 == ${PATTERN.Ribbon} || vFa.y > 45.0 ? 1.0 : 0.0;
  if (cls == ${CLS.Wall}) {
    float farK = smoothstep(0.3, 1.1, max(px.x, px.y));
    if (farK >= 1.0) fs = fWallFar(N, T, Bt, texFade);
    else {
      fs = fWall(T, Bt, N, rd, texFade, px);
      if (farK > 0.0) fs = fMix(fs, fWallFar(N, T, Bt, texFade), farK);
    }
  } else if (cls == ${CLS.RoofFlat}) {
    fLayer(${LAYER.Bitumen}, vFa.xy, vTint, T, Bt, N, texFade, fs);
    // Gravel speckle and ponding stains.
    fs.albedo *= mix(0.82, 1.08, fNoise(vFa.xy * 0.35 + vFb.y * 11.0)) * mix(0.93, 1.05, fHash(floor(vFa.xy * 14.0)));
  } else if (cls == ${CLS.RoofPitched}) {
    fLayer(int(texelFetch(uStyleTex, ivec2(5, st), 0).a + 0.5), vFa.xy, vTint, T, Bt, N, texFade, fs);
    fs.albedo *= mix(0.88, 1.06, fNoise(vFa.xy * 0.4 + vFb.y * 5.0));
  } else if (cls == ${CLS.Trim}) {
    fLayer(${LAYER.Plaster}, vFa.xy, vTint, T, Bt, N, texFade, fs);
    fs.rough = 0.7;
  } else if (cls == ${CLS.Metal}) {
    fs.albedo = vTint * mix(0.9, 1.05, fNoise(vFa.xy * 1.5));
    fs.normal = N;
    fs.rough = 0.45;
    fs.metal = 0.55;
  } else if (cls == ${CLS.Awning}) {
    float stripe = step(0.5, fract(vFa.x / 0.5 + vFb.y * 3.0));
    float plain = step(0.5, fHash(vec2(vFb.y * 97.0, floor(vFa.x / 40.0))));
    fs.albedo = mix(vTint, mix(vTint, vec3(0.75, 0.72, 0.66), 0.85), stripe * plain);
    fs.albedo *= mix(0.85, 1.0, fNoise(vFa.xy * 6.0));
    fs.normal = N;
    fs.rough = 0.92;
    fs.metal = 0.0;
  } else if (cls == ${CLS.Sign}) {
    float cellI = floor(vFa.z + 0.5);
    float sc = mod(cellI, ${SIGN_COLS}.0), sr = floor(cellI / ${SIGN_COLS}.0);
    vec2 suv = vec2((sc + clamp(vFa.x, 0.0, 1.0)) / ${SIGN_COLS}.0, 1.0 - (sr + 1.0 - clamp(vFa.y, 0.0, 1.0)) / ${SIGN_ROWS}.0);
    vec3 c = textureGrad(uSignTex, suv, fGx / vec2(${SIGN_COLS}.0, ${SIGN_ROWS}.0), fGy / vec2(${SIGN_COLS}.0, ${SIGN_ROWS}.0)).rgb;
    fs.albedo = c;
    fs.normal = N;
    fs.rough = 0.5;
    fs.metal = 0.0;
    fs.emit = c * uFacNight.z * step(0.2, fHash(vec2(cellI, vFb.y * 41.0)));
  } else if (cls == ${CLS.Glass}) {
    fs.albedo = vTint * 0.5;
    fs.normal = N;
    fs.rough = 0.07;
    fs.metal = 0.6;
    fs.emit = vTint * 0.05 * uFacNight.y;
  } else if (cls == ${CLS.Railing}) {
    // Bars between a top and a bottom rail; solid once the bars are thinner than a pixel.
    float h = vFa.z;
    float bar = abs(fract(vFa.x / 0.12) - 0.5) * 0.12;
    bool rail = vFa.y > h - 0.06 || vFa.y < 0.05;
    if (!rail && bar > 0.014 && px.x < 0.05) discard;
    fs.albedo = vTint;
    fs.normal = N;
    fs.rough = 0.5;
    fs.metal = 0.6;
  } else if (cls == ${CLS.Helipad}) {
    float R = vFa.z;
    float d = length(vFa.xy);
    vec3 c = vec3(0.13, 0.17, 0.15) * mix(0.85, 1.05, fNoise(vFa.xy * 0.8));
    float ring = 1.0 - smoothstep(0.02 * R, 0.03 * R, abs(d - 0.78 * R));
    float hbar = step(abs(abs(vFa.x) - 0.2 * R), 0.045 * R) * step(abs(vFa.y), 0.36 * R);
    float midBar = step(abs(vFa.y), 0.045 * R) * step(abs(vFa.x), 0.2 * R);
    c = mix(c, vec3(0.85, 0.85, 0.82), max(ring, max(hbar, midBar)));
    c = mix(c, vec3(0.7, 0.55, 0.05), step(0.93 * R, d));
    fs.albedo = c;
    fs.normal = N;
    fs.rough = 0.8;
    fs.metal = 0.0;
  } else {
    // Blank wall: the style's wall without openings (parapets, gable ends, plant rooms).
    vec4 s0 = texelFetch(uStyleTex, ivec2(0, st), 0);
    if (int(s0.y + 0.5) == ${PATTERN.Curtain}) {
      vec4 s3 = texelFetch(uStyleTex, ivec2(3, st), 0);
      vec4 s4 = texelFetch(uStyleTex, ivec2(4, st), 0);
      fs.albedo = s4.rgb * 0.55;
      fs.metal = s3.a * 0.9;
      fs.rough = 0.1;
      fs.normal = N;
      fs.refl = 1.0;
    } else {
      fLayer(int(s0.x + 0.5), vFa.xy, vTint, T, Bt, N, texFade, fs);
      fs.albedo *= mix(0.87, 1.05, fNoise(vec2(vFa.x * 0.11, vFa.y * 0.045) + vFb.y * 37.0));
    }
  }
}
diffuseColor.rgb = fs.albedo;
`;

export interface FacadeMaterial extends THREE.MeshStandardMaterial {
  /**
   * The city's lights, shared with the shader: x evening phase, y daylight reaching rooms,
   * z sign glow, w share of tonight's lit windows that are on. Written by CityLights
   * (world/cityLights.ts) from materials/facadeNight.ts.
   */
  night: THREE.Vector4;
  /** x: radiance scale of room lights. */
  lamp: THREE.Vector4;
}

export function createFacadeMaterial(tex: FacadeTextures, signs: THREE.Texture, interior: InteriorAtlas): FacadeMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 }) as FacadeMaterial;
  m.name = 'facade';
  m.night = new THREE.Vector4(0, 0.22, 0, 0);
  m.lamp = new THREE.Vector4(ROOM_LAMP, 0, 0, 0);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uFacDiff = { value: tex.diffuse };
    shader.uniforms.uFacNorm = { value: tex.normal };
    shader.uniforms.uStyleTex = { value: tex.styles };
    shader.uniforms.uSignTex = { value: signs };
    shader.uniforms.uIntTex = { value: interior.texture };
    shader.uniforms.uShopTex = { value: interior.table };
    shader.uniforms.uFacScale = { value: tex.scale };
    shader.uniforms.uFacRough = { value: tex.rough };
    shader.uniforms.uFacMetal = { value: tex.metal };
    shader.uniforms.uFacMean = { value: tex.mean };
    shader.uniforms.uFacNight = { value: m.night };
    shader.uniforms.uFacLamp = { value: m.lamp };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec4 fa;\nattribute vec4 fb;\nattribute vec4 fc;\nattribute vec3 tint;\nvarying vec4 vFa;\nflat varying vec4 vFb;\nflat varying vec4 vFc;\nflat varying float vFSign;\nvarying vec3 vTint;\nvarying vec3 vFPos;\nvarying vec3 vFNrm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvFa = fa;\nvFb = fb;\n// fc.w = use + 16 · facing + 64 · the sign number of the wall's first shop.\nvFSign = floor(fc.w / 64.0);\nvFc = vec4(fc.xyz, fc.w - vFSign * 64.0);\nvTint = tint;\nvFPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFNrm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace('#include <map_fragment>', MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(fs.rough, 0.04, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(fs.metal, 0.0, 1.0);')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(fs.normal, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += fs.emit;')
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${REFLECT_GLSL}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${REFLECT_APPLY}`)
      // Clear glass (fs.metal < 0): a pane mirrors about a tenth of what faces it.
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n{ vec3 f0 = vec3(0.1 * clamp(-fs.metal, 0.0, 1.0)); material.specularColor = max(material.specularColor, f0); material.specularColorBlended = max(material.specularColorBlended, f0); }',
      )
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= fs.ao;\nreflectedLight.indirectSpecular *= mix(1.0, fs.ao, 0.7);\nreflectedLight.directDiffuse *= mix(1.0, fs.ao, 0.5);');
  };
  m.customProgramCacheKey = () => 'facade';
  return m;
}
