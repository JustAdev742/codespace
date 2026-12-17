/**
 * Materials for the streamed ground: terrain (8-layer splat, triplanar cliffs, two-scale
 * anti-tiling, macro variation; optional far-cell mask and road overlay), roads (asphalt with
 * procedural lane markings), concrete (sidewalks, structures; biplanar), ballast and steel.
 *
 * All are MeshStandardMaterial with shader chunks swapped in onBeforeCompile, so Three's
 * lights, shadows, fog and tone mapping apply unchanged. Textures come from GroundTextures
 * (two texture arrays). Markings are computed per fragment from the road vertex attributes
 * written by roadBuild.ts (see MARK there), so they cost no geometry and cannot z-fight.
 */
import * as THREE from 'three';
import { MARK } from '../build/roadBuild';
import { LAYER_ASPHALT, LAYER_CONCRETE, LAYER_PAVEMENT, type GroundTextures } from './groundTextures';

const COMMON = /* glsl */ `
uniform highp sampler2DArray uGroundDiff;
uniform highp sampler2DArray uGroundNorm;
uniform float uLayerScale[10];
uniform float uLayerRough[10];
uniform vec3 uLayerTint[10];
uniform vec3 uLayerMean[10];
uniform vec2 uLayerFade[10];
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), u.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// Rotation for the second, larger-scale sample (breaks up tiling).
const mat2 gRot = mat2(0.8, 0.6, -0.6, 0.8);
`;

function bindCommon(shader: THREE.WebGLProgramParametersWithUniforms, tex: GroundTextures): void {
  shader.uniforms.uGroundDiff = { value: tex.diffuse };
  shader.uniforms.uGroundNorm = { value: tex.normal };
  shader.uniforms.uLayerScale = { value: tex.scale };
  shader.uniforms.uLayerRough = { value: tex.rough };
  shader.uniforms.uLayerTint = { value: tex.tint };
  shader.uniforms.uLayerMean = { value: tex.mean };
  shader.uniforms.uLayerFade = { value: tex.fade };
}

const VERT_WORLD = /* glsl */ `
#include <begin_vertex>
vGPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vGNrm = normalize(mat3(modelMatrix) * objectNormal);
`;

// ---------------------------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------------------------

export interface FarMask {
  texture: THREE.DataTexture;
  /** Cell index of texel (0, 0). */
  originCx: number;
  originCz: number;
  width: number;
  height: number;
}

export interface OverlayInfo {
  texture: THREE.DataTexture;
  x0: number;
  z0: number;
  sizeX: number;
  sizeZ: number;
}

/** Share of the city's light at street level on open ground (yards, lots, parks), away from the lamps. */
const TERRAIN_STREET_LIT = 0.2;

export interface TerrainMaterialOptions {
  /** Discard fragments inside cells drawn as near cells (the far terrain). */
  mask?: FarMask;
  /** Paint roads / sidewalks / rail from the overlay raster (far terrain, coarsest near LOD). */
  overlay?: OverlayInfo;
}

export function createTerrainMaterial(tex: GroundTextures, opts: TerrainMaterialOptions = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  m.name = opts.mask ? 'terrain-far' : opts.overlay ? 'terrain-overlay' : 'terrain';
  // ISLA_GROUND: the street's own surface, lit by the city at night at any distance (fog.ts);
  // its value is the share of the street's light it gets: gStreetLit (TERRAIN_FRAG), full on
  // the roads and pavements the overlay paints, little in yards, lots and parks.
  m.defines = { ISLA_GROUND: 'gStreetLit', ...(opts.mask ? { FAR_MASK: '' } : {}), ...(opts.overlay ? { ROAD_OVERLAY: '' } : {}) };
  m.onBeforeCompile = (shader) => {
    bindCommon(shader, tex);
    if (opts.mask) {
      shader.uniforms.uFarMask = { value: opts.mask.texture };
      shader.uniforms.uMaskOrigin = { value: new THREE.Vector2(opts.mask.originCx, opts.mask.originCz) };
      shader.uniforms.uMaskSize = { value: new THREE.Vector2(opts.mask.width, opts.mask.height) };
    }
    if (opts.overlay) {
      shader.uniforms.uOverlay = { value: opts.overlay.texture };
      shader.uniforms.uOverlayOrigin = { value: new THREE.Vector2(opts.overlay.x0, opts.overlay.z0) };
      shader.uniforms.uOverlaySize = { value: new THREE.Vector2(opts.overlay.sizeX, opts.overlay.sizeZ) };
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 splatA;\nattribute vec4 splatB;\nvarying vec4 vSplatA;\nvarying vec4 vSplatB;\nvarying vec3 vGPos;\nvarying vec3 vGNrm;`)
      .replace('#include <begin_vertex>', `${VERT_WORLD}\nvSplatA = splatA;\nvSplatB = splatB;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${COMMON}\nvarying vec4 vSplatA;\nvarying vec4 vSplatB;\nvarying vec3 vGPos;\nvarying vec3 vGNrm;
#ifdef FAR_MASK
uniform highp sampler2D uFarMask;
uniform vec2 uMaskOrigin;
uniform vec2 uMaskSize;
#endif
#ifdef ROAD_OVERLAY
uniform sampler2D uOverlay;
uniform vec2 uOverlayOrigin;
uniform vec2 uOverlaySize;
#endif`,
      )
      .replace('#include <map_fragment>', TERRAIN_FRAG)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(gNP, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => m.name;
  return m;
}

const TERRAIN_FRAG = /* glsl */ `
vec3 gP = vGPos;
// Share of the city's street-level light (fog.ts, ISLA_GROUND): the lamps line the streets, so
// yards, lots and parks get little of it; roads and pavements painted by the overlay get it all.
float gStreetLit = ${TERRAIN_STREET_LIT.toFixed(3)};
#ifdef FAR_MASK
{
  vec2 mc = floor(gP.xz / 256.0) - uMaskOrigin;
  if (mc.x >= 0.0 && mc.y >= 0.0 && mc.x < uMaskSize.x && mc.y < uMaskSize.y && texelFetch(uFarMask, ivec2(mc), 0).r > 0.5) discard;
}
#endif
vec3 gN = normalize(vGNrm);
float gW[8];
gW[0] = vSplatA.x; gW[1] = vSplatA.y; gW[2] = vSplatA.z; gW[3] = vSplatA.w;
gW[4] = vSplatB.x; gW[5] = vSplatB.y; gW[6] = vSplatB.z; gW[7] = vSplatB.w;
float gSum = 0.0;
for (int k = 0; k < 8; k++) gSum += gW[k];
gSum = max(gSum, 1e-3);
vec3 gdx = dFdx(gP), gdy = dFdy(gP);
float gDist = length(vViewPosition);
float gFar = smoothstep(25.0, 260.0, gDist);
vec3 tw = pow(abs(gN), vec3(4.0));
tw /= (tw.x + tw.y + tw.z);
vec3 gCol = vec3(0.0);
vec3 gPert = vec3(0.0);
float gRough = 0.0;
// Vegetation hue: broad patches of dry gold and greener ground.
float gHue = smoothstep(0.3, 0.75, gNoise(gP.xz * 0.0016 + 11.3) * 0.7 + gNoise(gP.xz * 0.009 - 4.1) * 0.3);
vec3 gVeg = mix(vec3(1.14, 1.0, 0.8), vec3(0.84, 1.05, 0.96), gHue);
for (int k = 0; k < 8; k++) {
  float w = gW[k] / gSum;
  if (w < 0.008) continue;
  float sc = uLayerScale[k];
  float layer = float(k);
  vec3 c;
  vec3 pn;
  bool triK = k == 4 || (k == 3 && gN.y < 0.8);
  if (triK) {
    vec3 cx = textureGrad(uGroundDiff, vec3(gP.zy * sc, layer), gdx.zy * sc, gdy.zy * sc).rgb;
    vec3 cy = textureGrad(uGroundDiff, vec3(gP.xz * sc, layer), gdx.xz * sc, gdy.xz * sc).rgb;
    vec3 cz = textureGrad(uGroundDiff, vec3(gP.xy * sc, layer), gdx.xy * sc, gdy.xy * sc).rgb;
    c = cx * tw.x + cy * tw.y + cz * tw.z;
    vec2 nx = textureGrad(uGroundNorm, vec3(gP.zy * sc, layer), gdx.zy * sc, gdy.zy * sc).xy * 2.0 - 1.0;
    vec2 ny = textureGrad(uGroundNorm, vec3(gP.xz * sc, layer), gdx.xz * sc, gdy.xz * sc).xy * 2.0 - 1.0;
    vec2 nz = textureGrad(uGroundNorm, vec3(gP.xy * sc, layer), gdx.xy * sc, gdy.xy * sc).xy * 2.0 - 1.0;
    pn = vec3(0.0, -nx.y, nx.x) * tw.x + vec3(ny.x, 0.0, -ny.y) * tw.y + vec3(nz.x, -nz.y, 0.0) * tw.z;
  } else {
    vec2 uv1 = gP.xz * sc;
    float s2 = sc * 0.23;
    vec2 uv2 = gRot * gP.xz * s2 + vec2(0.31, 0.67);
    vec3 c1 = textureGrad(uGroundDiff, vec3(uv1, layer), gdx.xz * sc, gdy.xz * sc).rgb;
    vec3 c2 = textureGrad(uGroundDiff, vec3(uv2, layer), gRot * gdx.xz * s2, gRot * gdy.xz * s2).rgb;
    float mixF = mix(0.35, 0.72, gFar);
    c = mix(c1, c2, mixF);
    vec2 n1 = textureGrad(uGroundNorm, vec3(uv1, layer), gdx.xz * sc, gdy.xz * sc).xy * 2.0 - 1.0;
    vec2 n2 = transpose(gRot) * (textureGrad(uGroundNorm, vec3(uv2, layer), gRot * gdx.xz * s2, gRot * gdy.xz * s2).xy * 2.0 - 1.0);
    vec2 nn = mix(n1, n2, mixF);
    pn = vec3(nn.x, 0.0, -nn.y);
  }
  // Far away a layer's detail (and with it any tiling) fades to the layer's mean colour.
  // Triplanar faces have no second, larger-scale sample: they fade twice as early, fully.
  float fd = smoothstep(uLayerFade[k].x, uLayerFade[k].y, gDist * (triK ? 2.0 : 1.0));
  c = mix(c, uLayerMean[k], fd * (triK ? 1.0 : 0.9));
  c *= uLayerTint[k];
  if (k < 2) c *= gVeg;
  gCol += c * w;
  gPert += pn * (w * (1.0 - fd * 0.8));
  gRough += uLayerRough[k] * w;
}
// Macro variation: broad light/dark patches so large areas never read as one tile.
float gMv = gNoise(gP.xz * 0.0043) * 0.6 + gNoise(gP.xz * 0.021 + 3.7) * 0.4;
gCol *= 0.8 + 0.4 * gMv;
float gPertK = 0.9 * (1.0 - gFar * 0.6);
#ifdef ROAD_OVERLAY
{
  vec3 ov = texture(uOverlay, (gP.xz - uOverlayOrigin) / uOverlaySize).rgb;
  gCol = mix(gCol, vec3(0.055, 0.055, 0.06), ov.r);
  gCol = mix(gCol, vec3(0.32, 0.31, 0.29), ov.g * (1.0 - ov.r));
  gCol = mix(gCol, vec3(0.17, 0.16, 0.15), ov.b * (1.0 - ov.r));
  gPertK *= 1.0 - max(ov.r, ov.g);
  gStreetLit = mix(gStreetLit, 1.0, max(ov.r, ov.g));
  gRough = mix(gRough, 0.85, max(ov.r, ov.g));
}
#endif
diffuseColor.rgb *= gCol;
vec3 gNP = normalize(gN + gPert * gPertK);
`;

// ---------------------------------------------------------------------------------------------
// Roads
// ---------------------------------------------------------------------------------------------

export function createRoadMaterial(tex: GroundTextures): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0 });
  m.name = 'road';
  m.defines = { ISLA_GROUND: '1.0' };
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  m.polygonOffsetUnits = -4;
  m.onBeforeCompile = (shader) => {
    bindCommon(shader, tex);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 lane;\nattribute vec4 mark;\nattribute vec4 mark2;\nvarying vec2 vLane;\nvarying vec4 vMark;\nvarying vec4 vMark2;\nvarying vec3 vGPos;\nvarying vec3 vGNrm;`)
      .replace('#include <begin_vertex>', `${VERT_WORLD}\nvLane = lane;\nvMark = mark;\nvMark2 = mark2;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}\nvarying vec2 vLane;\nvarying vec4 vMark;\nvarying vec4 vMark2;\nvarying vec3 vGPos;\nvarying vec3 vGNrm;\n${MARKINGS}`)
      .replace('#include <map_fragment>', ROAD_FRAG)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(rNP, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => 'road';
  return m;
}

const MARKINGS = /* glsl */ `
float mLine(float d, float halfW) {
  float fw = fwidth(d) + 1e-4;
  return clamp((halfW - abs(d)) / fw + 0.5, 0.0, 1.0);
}
float mDash(float s, float period, float duty) {
  float f = fract(s / period);
  float fw = fwidth(s) / period + 1e-4;
  return clamp((duty - f) / fw + 0.5, 0.0, 1.0) * clamp(f / fw + 0.5, 0.0, 1.0);
}
// Airport pavements (pavementBuild.ts): u across the long axis, s along it from one end.
vec2 airfieldMarkings(float u, float s, float hw, float len, int f) {
  float a = abs(u);
  float e = min(s, len - s);
  if ((f & ${MARK.Runway}) != 0) {
    float w = mLine(a - (hw - 1.2), 0.45);
    if (e > 90.0) w = max(w, mLine(u, 0.45) * mDash(s - 90.0, 50.0, 0.6));
    if (e > 6.0 && e < 36.0 && a < hw - 3.0) w = max(w, mLine(fract(u / 3.6) - 0.5, 0.25));
    w = max(w, mLine(e - 322.0, 22.5) * mLine(a - (hw * 0.25 + 4.5), 4.5));
    for (int k = 0; k < 3; k++) {
      float at = 150.0 + float(k) * 300.0;
      if (k == 1) continue;
      w = max(w, mLine(e - (at + 11.0), 11.0) * mLine(a - (hw * 0.25 + 2.0), 0.9));
      w = max(w, mLine(e - (at + 11.0), 11.0) * mLine(a - (hw * 0.25 + 5.0), 0.9));
    }
    return vec2(w, 0.0);
  }
  if ((f & ${MARK.Taxiway}) != 0) return vec2(0.0, max(mLine(u, 0.15), mLine(a - (hw - 0.8), 0.15)));
  return vec2(0.0);
}
// x = white coverage, y = yellow coverage.
vec2 roadMarkings(vec2 ls, vec4 m1, vec4 m2) {
  float lw = m1.x;
  int pf = int(m1.w + 0.5);
  if ((pf & ${MARK.Runway | MARK.Taxiway}) != 0) return airfieldMarkings(ls.x, ls.y, m1.y, m2.x, pf);
  if (lw < 0.5) return vec2(0.0);
  float u = ls.x, s = ls.y;
  float inner = m1.y;
  int lanesF = int(mod(m1.z + 0.5, 16.0));
  int lanesB = int(floor((m1.z + 0.5) / 16.0));
  int f = int(m1.w + 0.5);
  float white = 0.0, yellow = 0.0;
  const float HW = 0.07;
  if ((f & ${MARK.OneWay}) != 0) {
    float right = inner, left = inner - float(lanesF) * lw;
    if ((f & ${MARK.OuterWhite}) != 0) white = max(white, mLine(u - (right + 0.12), HW));
    if ((f & ${MARK.InnerYellow}) != 0) yellow = max(yellow, mLine(u - (left - 0.12), HW));
    for (int k = 1; k < 8; k++) {
      if (k >= lanesF) break;
      white = max(white, mLine(u - (left + float(k) * lw), 0.06) * mDash(s, 12.0, 0.25));
    }
    if ((f & ${MARK.StopBars}) != 0 && m2.w >= 0.0 && u > left && u < right) white = max(white, mLine(s - m2.w, 0.25));
  } else {
    float a = abs(u);
    bool fwd = u >= 0.0;
    int lanes = fwd ? lanesF : lanesB;
    if ((f & ${MARK.CenterDouble}) != 0) yellow = max(yellow, mLine(a - max(0.17, inner - 0.2), 0.06));
    if ((f & ${MARK.PaintedMedian}) != 0) {
      yellow = max(yellow, mLine(a - (inner - 0.12), HW));
      if (a < inner - 0.25) yellow = max(yellow, mLine(fract((s + a) / 5.0) - 0.5, 0.06));
    }
    if ((f & ${MARK.InnerYellow}) != 0) yellow = max(yellow, mLine(a - (inner - 0.12), HW));
    if ((f & ${MARK.OuterWhite}) != 0) white = max(white, mLine(a - (inner + float(lanes) * lw + 0.12), HW));
    for (int k = 1; k < 8; k++) {
      if (k >= lanes) break;
      white = max(white, mLine(a - (inner + float(k) * lw), 0.06) * mDash(s, 12.0, 0.25));
    }
    if ((f & ${MARK.StopBars}) != 0 && a > inner && a < inner + float(lanes) * lw) {
      float bar = fwd ? m2.w : m2.z;
      if (bar >= 0.0) white = max(white, mLine(s - bar, 0.25));
    }
  }
  if ((f & ${MARK.Crosswalks}) != 0) {
    float zebra = mLine(fract(u / 1.2) - 0.5, 0.25);
    if (m2.x >= 0.0 && s > m2.x + 0.4 && s < m2.x + 3.4) white = max(white, zebra);
    if (m2.y >= 0.0 && s < m2.y - 0.4 && s > m2.y - 3.4) white = max(white, zebra);
  }
  return vec2(white, yellow);
}
`;

const ROAD_FRAG = /* glsl */ `
vec3 rP = vGPos;
vec3 rN = normalize(vGNrm);
// Asphalt, or concrete paving for aprons and quays.
bool rConc = (int(vMark.w + 0.5) & ${MARK.Concrete}) != 0;
int rL = rConc ? ${LAYER_PAVEMENT} : ${LAYER_ASPHALT};
float rLayer = float(rL);
float rSc = uLayerScale[rL] * (rConc ? 0.5 : 1.0);
vec2 rdx = dFdx(rP.xz), rdy = dFdy(rP.xz);
vec2 ruv = rP.xz * rSc;
vec3 rc1 = textureGrad(uGroundDiff, vec3(ruv, rLayer), rdx * rSc, rdy * rSc).rgb;
vec2 ruv2 = gRot * rP.xz * (rSc * 0.19) + 0.4;
vec3 rc2 = textureGrad(uGroundDiff, vec3(ruv2, rLayer), gRot * rdx * rSc * 0.19, gRot * rdy * rSc * 0.19).rgb;
vec2 rn = textureGrad(uGroundNorm, vec3(ruv, rLayer), rdx * rSc, rdy * rSc).xy * 2.0 - 1.0;
float rFar = smoothstep(30.0, 250.0, length(vViewPosition));
vec3 rCol = mix(rc1, rc2, mix(0.35, 0.7, rFar));
rCol = mix(rCol, uLayerMean[rL], smoothstep(uLayerFade[rL].x, uLayerFade[rL].y, length(vViewPosition)) * 0.8) * uLayerTint[rL];
float rWear = gNoise(rP.xz * 0.045) * 0.65 + gNoise(rP.xz * 0.21) * 0.35;
rCol *= 0.8 + 0.35 * rWear;
vec2 rPaint = roadMarkings(vLane, vMark, vMark2);
float rPaintA = max(rPaint.x, rPaint.y);
rCol = mix(rCol, vec3(0.78, 0.78, 0.76), rPaint.x * 0.92);
rCol = mix(rCol, vec3(0.78, 0.55, 0.09), rPaint.y * 0.92);
diffuseColor.rgb *= rCol;
float rRough = mix(uLayerRough[rL], 0.62, rPaintA);
vec3 rNP = normalize(rN + vec3(rn.x, 0.0, -rn.y) * 0.6 * (1.0 - rPaintA));
`;

// ---------------------------------------------------------------------------------------------
// Concrete (sidewalks, structures), ballast, steel
// ---------------------------------------------------------------------------------------------

/**
 * Biplanar-textured material (dominant-axis projection) using one ground layer. `streetLit`:
 * for the street's own surface (pavements, track bed), the share of the city's light at street
 * level it gets at night, at any distance (fog.ts).
 */
export function createConcreteMaterial(tex: GroundTextures, layer: number, tint: THREE.ColorRepresentation, name: string, scale = 1, streetLit?: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.9, metalness: 0 });
  m.name = name;
  if (streetLit !== undefined) m.defines = { ISLA_GROUND: streetLit.toFixed(3) };
  m.onBeforeCompile = (shader) => {
    bindCommon(shader, tex);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vGPos;\nvarying vec3 vGNrm;`)
      .replace('#include <begin_vertex>', VERT_WORLD);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}\nvarying vec3 vGPos;\nvarying vec3 vGNrm;`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
vec3 cP = vGPos;
vec3 cN = normalize(vGNrm);
vec3 cA = abs(cN);
float cSc = uLayerScale[${layer}] * ${scale.toFixed(3)};
vec3 cdx = dFdx(cP) * cSc, cdy = dFdy(cP) * cSc;
vec2 cuv; vec2 cgx; vec2 cgy;
if (cA.y >= cA.x && cA.y >= cA.z) { cuv = cP.xz; cgx = cdx.xz; cgy = cdy.xz; }
else if (cA.x >= cA.z) { cuv = cP.zy; cgx = cdx.zy; cgy = cdy.zy; }
else { cuv = cP.xy; cgx = cdx.xy; cgy = cdy.xy; }
vec3 cCol = textureGrad(uGroundDiff, vec3(cuv * cSc, ${layer}.0), cgx, cgy).rgb;
cCol = mix(cCol, uLayerMean[${layer}], smoothstep(uLayerFade[${layer}].x, uLayerFade[${layer}].y, length(vViewPosition)) * 0.85) * uLayerTint[${layer}];
vec2 cn = textureGrad(uGroundNorm, vec3(cuv * cSc, ${layer}.0), cgx, cgy).xy * 2.0 - 1.0;
cCol *= 0.86 + 0.28 * gNoise(cP.xz * 0.07 + cP.y * 0.05);
diffuseColor.rgb *= cCol;
vec3 cT = cA.y >= cA.x && cA.y >= cA.z ? vec3(cn.x, 0.0, -cn.y) : (cA.x >= cA.z ? vec3(0.0, -cn.y, cn.x) : vec3(cn.x, -cn.y, 0.0));
vec3 cNP = normalize(cN + cT * 0.5);
`,
      )
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = uLayerRough[${layer}];`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(cNP, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => name;
  return m;
}

export interface GroundMaterials {
  terrain: THREE.MeshStandardMaterial;
  terrainOverlay: THREE.MeshStandardMaterial;
  far: THREE.MeshStandardMaterial;
  road: THREE.MeshStandardMaterial;
  walk: THREE.MeshStandardMaterial;
  struct: THREE.MeshStandardMaterial;
  tube: THREE.MeshStandardMaterial;
  ballast: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  /** Buildings (buildingBuild.ts): the facade material, created by the caller. */
  building: THREE.Material;
}

export function createGroundMaterials(tex: GroundTextures, mask: FarMask, overlay: OverlayInfo, building: THREE.Material): GroundMaterials {
  const struct = createConcreteMaterial(tex, LAYER_CONCRETE, 0xd8d2c8, 'struct', 0.7);
  const tube = createConcreteMaterial(tex, LAYER_CONCRETE, 0x9a958c, 'tube', 0.7);
  return {
    terrain: createTerrainMaterial(tex),
    terrainOverlay: createTerrainMaterial(tex, { overlay }),
    far: createTerrainMaterial(tex, { mask, overlay }),
    road: createRoadMaterial(tex),
    walk: createConcreteMaterial(tex, LAYER_PAVEMENT, 0xffffff, 'walk', 1, 1),
    struct,
    tube,
    ballast: createConcreteMaterial(tex, 2, 0x8f8a84, 'ballast', 2.2, 0.5),
    steel: new THREE.MeshStandardMaterial({ name: 'steel', color: 0x8a8580, metalness: 0.85, roughness: 0.38 }),
    building,
  };
}
