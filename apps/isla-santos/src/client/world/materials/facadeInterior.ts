/**
 * Shader code for what is seen through shop windows and lobby glass (facadeMaterial.ts includes
 * it). No geometry: the view ray is followed into a room and the pictures of interiorAtlas.ts
 * are placed in it:
 *
 *   back and side walls  bays of shelves, counters, rails, lift doors (back modules)
 *   the window           things standing behind the glass (display modules): they slide
 *                        against the back wall as the player walks past, which is what makes
 *                        the room read as deep
 *   the glass            a neon sign and a poster or a notice (decals)
 *   floor, ceiling       drawn here: tiles, boards, chequers, concrete or marble; rows of lamps
 *
 * A shop's room is as wide as its unit; a lobby is one room across the whole wall. Which
 * pictures a room uses comes from the shop table: one column per sign number, then the
 * lobbies. Shops are lit by day and through the evening; each closes at its own time during
 * the night, leaving a night light, and a few never close.
 */
import { SIGN_COUNT, SIGN_STEP, USE_CODE } from '../build/facadeStyles';
import { OFF_SPREAD, OFF_START } from './facadeNight';
import {
  ATLAS_H, BACK_COLS, BACK_DRAWERS, BACK_ROWS, DECAL_COLS, DECAL_DRAWERS, DISPLAY_COLS, DISPLAY_DRAWERS, DISPLAY_ROWS, FLOOR, LOBBY_ROW0,
  LOBBY_ROWS, MODULE_H, MODULE_M, NONE,
} from './interiorAtlas';

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);
/** A module's cell in texture coordinates, and where the three kinds of picture start. */
const CELL_V = MODULE_H / ATLAS_H;
const BACK_CELL = `vec2(${1 / BACK_COLS}, ${CELL_V})`;
const DISPLAY_CELL = `vec2(${1 / DISPLAY_COLS}, ${CELL_V})`;
const DECAL_CELL = `vec2(${1 / DECAL_COLS}, ${CELL_V / 2})`;
const DISPLAY_V0 = BACK_ROWS * CELL_V;
const DECAL_V0 = (BACK_ROWS + DISPLAY_ROWS) * CELL_V;
const MODULE = `vec2(${f(MODULE_M[0])}, ${f(MODULE_M[1])})`;

/** Lobby columns of the shop table by what the lobby is. */
const lobbyRows = (cat: string): number[] => LOBBY_ROWS.flatMap((c, i) => (c === cat ? [i] : []));
/** GLSL: pick one of `rows` with the 0–1 number `h`. */
export function pickRow(rows: readonly number[], h: string): string {
  return rows.reduceRight((rest, r, i) => (i === rows.length - 1 ? f(r) : `${h} < ${(i + 1) / rows.length} ? ${f(r)} : ${rest}`), '');
}

/** Declarations for the fragment shader: the two textures and the sign number of a wall's first shop. */
export const INTERIOR_DECLS = /* glsl */ `
uniform sampler2D uIntTex;
uniform highp sampler2D uShopTex;
flat varying float vFSign;
`;

/**
 * Needs from facadeMaterial.ts: fHash, fHash3, fNoise, fPx, uFacNight, uFacLamp, vFb. The
 * caller sets fDist (metres from the eye to the fragment) once per fragment and, before drawing
 * glass with a shop or a lobby behind it, the four fShop* globals.
 */
export const INTERIOR_GLSL = /* glsl */ `
float fDist;
// The room's column in the shop table; its door (centre, m from the room's left end; negative:
// none); where this unit starts in the room, and the room's width (m).
float fShopRow;
float fShopDoor;
float fShopOff;
float fShopW;

// The sign number of shop unit k of this wall (buildingBuild.ts gives the boards the same).
float fShopSign(float k) {
  return mod(vFSign + ${f(SIGN_STEP)} * k, ${f(SIGN_COUNT)});
}

// The shop table column of a lobby by what the building is.
float fLobbyRow(int use) {
  float h = fHash(vec2(vFb.y * 211.0, 5.0));
  float r = use == ${USE_CODE.hotel_lobby} ? (${pickRow(lobbyRows('hotel'), 'h')}) : use == ${USE_CODE.bank} ? (${pickRow(lobbyRows('bank'), 'h')}) : (${pickRow(lobbyRows('lobby'), 'h')});
  return ${f(LOBBY_ROW0)} + r;
}

vec4 fShopData(int row) {
  return texelFetch(uShopTex, ivec2(int(fShopRow + 0.5), row), 0) * 255.0;
}

// One picture of the interior atlas. index = drawer + drawers · variant; l: position in the
// picture (0–1, y up); foot: pixel footprint in picture units (for the mip level).
vec4 fAtlas(float index, float drawers, float cols, vec2 cellUv, float v0, vec2 l, vec2 foot) {
  float n = mod(index, drawers) * 4.0 + floor(index / drawers);
  vec2 c = vec2(mod(n, cols), floor(n / cols));
  // Stay clear of the neighbouring pictures, more so the smaller the picture is drawn.
  vec2 inset = clamp(foot * 1.5, vec2(0.006), vec2(0.2));
  vec2 uv = (c + clamp(vec2(l.x, 1.0 - l.y), inset, 1.0 - inset)) * cellUv + vec2(0.0, v0);
  vec2 g = min(foot, vec2(0.12)) * cellUv;
  return textureGrad(uIntTex, uv, vec2(g.x, 0.0), vec2(0.0, g.y));
}

// A bay of shelving and the like on a wall of the room: a: metres along the wall, counted from
// the end that is on the right for someone facing the wall (the wall coordinate runs right to
// left seen from the street, and pictures must read left to right); len: the wall's length;
// y: height; salt: tells the walls of a room apart.
vec3 fShopBay(vec4 backs, float a, float len, float y, float salt, vec2 foot) {
  float n = max(1.0, floor(len / ${f(MODULE_M[0])} + 0.5));
  float bw = len / n;
  float bay = min(floor(a / bw), n - 1.0);
  float pick = floor(fHash(vec2(bay + salt, fShopRow * 7.0 + vFb.y * 131.0)) * 3.999);
  float index = pick < 0.5 ? backs.r : pick < 1.5 ? backs.g : pick < 2.5 ? backs.b : backs.a;
  return fAtlas(index, ${f(BACK_DRAWERS)}, ${f(BACK_COLS)}, ${BACK_CELL}, 0.0, vec2(1.0 - (a / bw - bay), y / ${f(MODULE_M[1])}), foot / vec2(bw, ${f(MODULE_M[1])})).rgb;
}

// The floor at p (m); px: metres under a pixel along each axis.
vec3 fShopFloor(float kind, vec2 p, vec3 h, vec2 px) {
  float blur = max(px.x, px.y);
  if (kind < ${f(FLOOR.Tile + 0.5)}) {
    vec2 g = 0.3 - abs(fract(p / 0.6) - 0.5) * 0.6;
    float joint = (1.0 - smoothstep(0.004, 0.012 + blur, min(g.x, g.y))) * (1.0 - smoothstep(0.05, 0.3, blur));
    return mix(mix(vec3(0.62, 0.6, 0.56), vec3(0.5, 0.52, 0.54), h.x), vec3(0.3), joint * 0.6);
  }
  if (kind < ${f(FLOOR.Wood + 0.5)}) {
    float plank = floor(p.x / 0.14);
    float along = p.y + fHash(vec2(plank, 3.0)) * 1.7;
    float tone = mix(fHash(vec2(plank, floor(along / 1.4))), 0.5, smoothstep(0.03, 0.14, px.x));
    vec3 wood = mix(vec3(0.3, 0.19, 0.11), vec3(0.47, 0.33, 0.19), tone);
    return wood * mix(vec3(1.0), vec3(0.85, 0.92, 1.1), h.x * 0.35);
  }
  if (kind < ${f(FLOOR.Check + 0.5)}) {
    vec2 c = floor(p / 0.4);
    float even = mod(c.x + c.y, 2.0);
    vec3 dark = h.x < 0.5 ? vec3(0.06) : vec3(0.3, 0.07, 0.06);
    vec3 light = vec3(0.74, 0.72, 0.66);
    return mix(mix(dark, light, even), mix(dark, light, 0.5), smoothstep(0.08, 0.3, blur));
  }
  if (kind < ${f(FLOOR.Concrete + 0.5)}) return vec3(0.36, 0.36, 0.35) * mix(0.85, 1.08, fNoise(p * 1.3));
  // Marble: large polished slabs with veins.
  vec2 g = 0.45 - abs(fract(p / 0.9) - 0.5) * 0.9;
  float joint = (1.0 - smoothstep(0.003, 0.01 + blur, min(g.x, g.y))) * (1.0 - smoothstep(0.05, 0.3, blur));
  float vein = smoothstep(0.42, 0.5, fNoise(p * 1.7 + fNoise(p * 0.6) * 4.0)) * (1.0 - smoothstep(0.05, 0.25, blur));
  vec3 stone = h.x < 0.35 ? vec3(0.3, 0.29, 0.3) : vec3(0.68, 0.66, 0.62);
  return mix(mix(stone, stone * 0.55 + 0.12, vein * 0.5), vec3(0.2), joint * 0.5);
}

// The room behind shop or lobby glass, as light arriving at the glass. q: where the ray enters,
// in the unit's cross-section (m, x along the wall from the unit's left end, y above the
// pavement); cell.y: the storey height; rd: the ray (x along the wall, y up, z in); D: depth of
// the room; h: three 0–1 numbers of the unit; lobby: 0 shop, 1 lobby.
vec3 fShop(vec2 q, vec2 cell, vec3 rd, float D, vec3 h, float lobby) {
  vec4 backs = fShopData(0);
  vec4 shows = fShopData(1);
  vec4 info = fShopData(2);
  // A lobby is one room, so what varies from shop to shop is the building's there.
  if (lobby > 0.5) h = fHash3(vec2(vFb.y * 57.0, 9.0));
  q.x += fShopOff;
  float W = max(fShopW, 1.0);
  float H = cell.y - (lobby > 0.5 ? 0.5 : 0.3);
  vec3 lampC = mix(vec3(0.86, 0.93, 1.0), vec3(1.0, 0.78, 0.5), info.g / 255.0);
  // Open, closed for the night, or one of the few that never close.
  float closeAt = 1.0 + ${f(OFF_START)} + ${f(OFF_SPREAD)} * (0.04 + 0.5 * h.y);
  float open = h.z < 0.14 || lobby > 0.5 ? 1.0 : 1.0 - smoothstep(closeAt, closeAt + 0.03, uFacNight.x);
  // By day the eye is set for the sunlit street and a shop's lamps look modest; they come
  // into their own as the light goes.
  float lampL = mix(0.035, 1.0, open) * uFacLamp.x * mix(0.85, 1.15, h.x) * mix(0.5, 0.75, clamp(uFacNight.x, 0.0, 1.0));

  float rz = max(rd.z, 1e-3);
  float tx = rd.x > 1e-4 ? (W - q.x) / rd.x : (rd.x < -1e-4 ? -q.x / rd.x : 1e9);
  float ty = rd.y > 1e-4 ? (H - q.y) / rd.y : (rd.y < -1e-4 ? -q.y / rd.y : 1e9);
  float tz = D / rz;
  float t = min(tx, min(ty, tz));
  vec3 hit = vec3(q, 0.0) + rd * t;
  float deep = clamp(hit.z / D, 0.0, 1.0);
  // Pixel footprint (m) on a surface parallel to the glass at the depth of the hit, and 0–1
  // "too far to make anything out": the pictures fade to plain colours.
  vec2 foot = fPx * ((fDist + t) / max(fDist, 0.5));
  float far = smoothstep(0.03, 0.14, max(foot.x, foot.y));
  // Distance to the two nearer walls, floor or ceiling, for the shade in corners.
  vec3 dd = vec3(min(hit.x, W - hit.x), min(hit.y, H - hit.y), D - hit.z);
  float corner;

  vec3 paint = lobby > 0.5 ? mix(vec3(0.8, 0.78, 0.74), vec3(0.5, 0.46, 0.42), h.x) : mix(vec3(0.78, 0.74, 0.66), vec3(0.62, 0.68, 0.72), h.x);
  vec3 col = paint;
  float glow = 0.0;
  if (t >= tz) {
    // Back wall: the room's back modules up to 2.2 m, paint above, washed by the lamps.
    vec3 tex = fShopBay(backs, hit.x, W, hit.y, 0.0, foot);
    if (hit.y < ${f(MODULE_M[1])}) col = mix(tex, paint * 0.75, far * 0.6);
    corner = min(dd.x, dd.y);
    glow = (1.0 - smoothstep(0.0, 0.6, H - hit.y)) * 0.1;
  } else if (t >= ty) {
    corner = min(dd.x, dd.z);
    vec2 footF = vec2(foot.x, foot.y * rz / max(abs(rd.y), 0.02));
    if (rd.y > 0.0) {
      // Ceiling: rows of lamps (strips in a lobby), an even glow from far away.
      col = vec3(0.8, 0.8, 0.78);
      vec2 g = abs(fract(hit.xz / vec2(1.7, 1.9)) - 0.5) * vec2(1.7, 1.9);
      float lampD = lobby > 0.5 ? max(g.x - 0.55, g.y) : length(g);
      float blur = max(footF.x, footF.y);
      glow = mix(1.0 - smoothstep(0.07, 0.1 + blur, lampD), 0.02, smoothstep(0.04, 0.3, blur));
    } else {
      col = fShopFloor(info.r, hit.xz, h, footF);
      // Polished floors pick up the lamps.
      col += (info.r > ${f(FLOOR.Concrete + 0.5)} || info.r < ${f(FLOOR.Tile + 0.5)} ? 0.07 : 0.025) * (1.0 - deep * 0.6);
    }
  } else {
    // Side walls: shelving runs along them in a shop; plain in a lobby.
    corner = min(dd.y, dd.z);
    if (lobby < 0.5 && hit.y < ${f(MODULE_M[1])}) {
      // The wall at x = W is on the left seen from the street: facing it, its far end is on the
      // right. The other wall is the other way round.
      float atW = step(0.0, rd.x);
      vec2 footS = vec2(foot.x * rz / max(abs(rd.x), 0.02), foot.y);
      vec3 tex = fShopBay(backs, mix(hit.z, D - hit.z, atW), D, hit.y, 20.0 + 20.0 * atW, footS);
      col = mix(tex, paint * 0.75, max(far, smoothstep(0.04, 0.2, footS.x)) * 0.7);
    }
  }
  // Lamps hang from the ceiling: brightest under it, dimmer towards the floor and the back.
  float pool = mix(0.62, 1.1, clamp(hit.y / H, 0.0, 1.0)) * mix(1.0, 0.62, deep);
  vec3 light = vec3(uFacNight.y * mix(1.0, 0.25, deep)) + lampC * (lampL * pool);
  vec3 room = col * light * mix(0.6, 1.0, smoothstep(0.0, 0.45, corner)) + glow * lampC * lampL * 2.0;

  // Things standing behind the glass, one slot at a time: a shop's window display 0.6 m in, a
  // lobby's desks and plants in the middle of the room.
  float dz = lobby > 0.5 ? 3.4 : 0.6;
  float pitch = lobby > 0.5 ? 3.6 : 1.5;
  float td = dz / rz;
  if (td < t) {
    vec2 pd = q + rd.xy * td;
    float slot = floor(pd.x / pitch);
    float cx = (slot + 0.5) * pitch;
    vec3 hs = fHash3(vec2(slot, fShopRow * 3.0 + vFb.y * 71.0));
    float pick = floor(hs.x * 3.999);
    float index = pick < 0.5 ? shows.r : pick < 1.5 ? shows.g : pick < 2.5 ? shows.b : shows.a;
    vec2 l = vec2(0.5 - (pd.x - cx) / ${f(MODULE_M[0])}, pd.y / ${f(MODULE_M[1])});
    // Not in the doorway, not through a side wall, and not every slot.
    bool stands = index < ${f(NONE - 0.5)} && hs.y < (lobby > 0.5 ? 0.6 : 0.72) && abs(cx - fShopDoor) > (lobby > 0.5 ? 2.6 : 1.25) && cx > 0.8 && cx < W - 0.8;
    if (stands && l.x > 0.0 && l.x < 1.0 && l.y > 0.0 && l.y < 1.0) {
      vec2 footD = fPx * ((fDist + td) / max(fDist, 0.5)) / ${MODULE};
      vec4 d = fAtlas(index, ${f(DISPLAY_DRAWERS)}, ${f(DISPLAY_COLS)}, ${DISPLAY_CELL}, ${DISPLAY_V0}, l, footD);
      // Daylight from the street falls on what stands in the window.
      vec3 lit = d.rgb * (vec3(uFacNight.y * mix(1.6, 0.6, lobby)) + lampC * lampL * 0.95);
      room = mix(room, lit, d.a * (1.0 - far));
    }
  }

  // On a shop's glass: a neon sign on one side of the door, a poster or a notice on the other.
  if (lobby < 0.5 && far < 0.99) {
    float door = fShopDoor < 0.0 ? W * 0.5 : fShopDoor;
    float side = W - door > door ? 1.0 : -1.0;
    if (info.b < ${f(NONE - 0.5)}) {
      float cx = clamp(door + side * 1.3, 0.95, W - 0.95);
      vec2 l = (q - vec2(cx, 1.95)) / vec2(-1.0, 0.5) + 0.5;
      if (abs(cx - door) > 1.1 && l.x > 0.0 && l.x < 1.0 && l.y > 0.0 && l.y < 1.0) {
        vec4 d = fAtlas(info.b, ${f(DECAL_DRAWERS)}, ${f(DECAL_COLS)}, ${DECAL_CELL}, ${DECAL_V0}, l, fPx / vec2(1.0, 0.5));
        // The tubes show by day and are among the brightest things in the street at night;
        // a closed shop leaves them off.
        room = mix(room, d.rgb * (0.5 + 1.8 * uFacNight.z) * open, d.a * (1.0 - far) * mix(0.35, 1.0, open));
      }
    }
    if (info.a < ${f(NONE - 0.5)}) {
      float cx = clamp(door - side * 1.35, 0.9, W - 0.9);
      vec2 l = (q - vec2(cx, 1.35)) / vec2(-0.9, 0.45) + 0.5;
      if (abs(cx - door) > 1.05 && l.x > 0.0 && l.x < 1.0 && l.y > 0.0 && l.y < 1.0) {
        vec4 d = fAtlas(info.a, ${f(DECAL_DRAWERS)}, ${f(DECAL_COLS)}, ${DECAL_CELL}, ${DECAL_V0}, l, fPx / vec2(0.9, 0.45));
        // Paper on the inside of the glass: lit by the street by day, by the shop at night.
        room = mix(room, d.rgb * (uFacNight.y * 2.2 + lampC * lampL * 0.3), d.a * (1.0 - far));
      }
    }
  }
  return room;
}
`;
