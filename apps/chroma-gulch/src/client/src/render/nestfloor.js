// Nest floors: the camouflage puzzle boards, drawn per pixel as part of the ground itself.
//
// A nest's floor is a patchwork of crisp colour patches, and reading where one ends is the
// stealth game. A painted texture cannot hold those borders at every camera distance (a 110 m
// site needs centimetres), so the fragment shader works the patchwork out itself: the nearest
// seed in the simulation's warped space decides the patch (see shared/nestfield.js for how it
// is kept identical to `zone.seedAt`), and the distance to the nearest border of a different
// colour gives an anti-aliased edge and a painted seam of constant width at any zoom.
//
// This is shader code for the terrain's own material (terrain.js), not a decal laid over it:
// a second surface on top of the ground has to win a depth tie against it everywhere, and it
// lost that tie along the skirts at terrain chunk borders. One surface has nothing to fight.
//
// Each paint also carries a quiet motif of its material (boards, tarp panels, salt cracks,
// basalt columns...). The motifs only nudge brightness by a few percent around 1, so the colour
// a chameleon samples and the colour the eye averages stay the same thing.
import * as THREE from 'three';
import { bakeNestField, CAND_K, MAX_SEEDS } from '../../../shared/nestfield.js';
import { GANGS } from '../../../shared/nests.js';

if (CAND_K !== 8) throw new Error('the floor shader reads eight candidates per cell (two rgba texels)');

/** Motif per paint name. Unknown names fall back to plain packed earth. */
const MOTIF = {
  rust: 0, ash: 0, gravel: 1, tarp: 2, plank: 3, boardwalk: 3, bone: 4, silt: 4,
  shadowrock: 5, reddust: 6, reed: 7, straw: 7, lily: 8, carpet: 9, basalt: 10,
};

const FRAG_HEAD = /* glsl */`
uniform sampler2D uField;   // rg: the simulation's warp, in metres, over the nest's square
uniform sampler2D uRim;     // r: the outline's radius minus the nest radius, around the circle
uniform sampler2D uCand;    // two rgba texels per cell of warped space: the seeds that can matter there
uniform vec4 uSeed[CG_SEEDS + 1]; // xy: seed position from the nest centre, z: paint (-1 = bare ground); the last is "no seed", far away
uniform vec3 uPal[4];       // the gang's four paints
uniform vec4 uPat[4];       // per paint: motif, cos and sin of the motif's heading
uniform vec4 uGeom;         // half-size of the warp square, nest radius, debug view, half-size of uCand
uniform vec2 uCentre;       // the nest's centre in the world

const float SEAM = 0.055;   // painted line along a border, per side (m)
const float SEAM_K = 0.34;  // how much darker the line is
const float SOFT = 0.55;    // a patch dims slightly toward its edge over this distance (m)
const float SOFT_K = 0.09;

// One listed seed: is it nearer than the best so far? Lists run in rising index and the test is
// strict, so a tie goes to the lower index, as in zone.seedAt. An empty slot names the far-off
// "no seed", which never wins, so the tests run straight through with no loop to manage.
#define F_NEAR(i) { vec2 dv = uSeed[i].xy - fW; float d2 = dot(dv, dv); if (d2 < fDa) { fDa = d2; fA = i; } }
// One listed seed: is the line midway between it and my seed the nearest border with another paint?
#define F_EDGE(i) { vec4 s = uSeed[i]; vec2 ab = fSa.xy - s.xy; float l = max(1e-4, length(ab)); vec2 dv = s.xy - fW; float e = (dot(dv, dv) - fDa) / (2.0 * l); if (s.z != fSa.z && e < fE) { fE = e; fN = ab / l; fIdB = s.z; } }

// Lattice hash (a multiply-xorshift integer mixer), then value noise built on it.
vec2 fHash2(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 32768);
  uint h = q.x * 0x9E3779B1u + q.y * 0x85EBCA77u;
  h ^= h >> 16; h *= 0x7FEB352Du; h ^= h >> 15; h *= 0x846CA68Bu; h ^= h >> 16;
  uint k = h * 0x9E3779B1u; k ^= k >> 15;
  return vec2(float(h >> 8), float(k >> 8)) * (1.0 / 16777216.0);
}
float fHash(vec2 p) { return fHash2(p).x; }
float fNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Share of a pixel of size px, centred f from a line, that a band of half-width hw covers.
// Exact for a box filter, so thin lines fade with distance instead of crawling.
float fBand(float f, float hw, float px) {
  return clamp((f + hw) / px + 0.5, 0.0, 1.0) - clamp((f - hw) / px + 0.5, 0.0, 1.0);
}
// Hexagons one unit across. x: distance to the hexagon's edge, y: its random number.
vec2 fHex(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec2 a = mod(p, s) - s * 0.5, b = mod(p - s * 0.5, s) - s * 0.5;
  vec2 g = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = p - g;
  g = abs(g);
  return vec2(0.5 - max(dot(g, s * 0.5), g.x), fHash(floor(id * 2.0 + 0.5)));
}
// Two crossed sine waves that bend a regular tiling until it looks laid by hand.
vec2 fWobble(vec2 p, float k, float a) {
  return p + a * vec2(sin(p.y * k + 1.3) + 0.5 * sin(p.y * k * 2.3 + p.x * k * 0.7), sin(p.x * k * 1.1 + 4.1) + 0.5 * sin(p.x * k * 1.9 - p.y * k * 0.6 + 2.0));
}
// Coursed paving: rows H deep of stones about W long, every joint nudged. x: metres to the
// nearest joint, y: the stone's random number.
vec2 fPaving(vec2 p, float H, float W) {
  float row = floor(p.y / H);
  float u = p.x / W + fHash(vec2(row, 7.0)) * 3.0;               // each course starts somewhere else
  float k = floor(u), j0 = k + (fHash(vec2(k, row)) - 0.5) * 0.6, lo, hi, id;
  if (u < j0) { hi = j0; lo = k - 1.0 + (fHash(vec2(k - 1.0, row)) - 0.5) * 0.6; id = k - 1.0; }
  else { lo = j0; hi = k + 1.0 + (fHash(vec2(k + 1.0, row)) - 0.5) * 0.6; id = k; }
  return vec2(min(min(u - lo, hi - u) * W, (0.5 - abs(fract(p.y / H) - 0.5)) * H), fHash(vec2(id, row + 31.0)));
}

// --- motifs: each returns a brightness factor that averages 1 over the patch ---------------
float fDirt(vec2 p, float px) {      // packed earth, rust, ash: blotches and a few pits
  float pits = smoothstep(0.74, 0.86, fNoise(p * 6.5 + 3.0)) - 0.079;  // minus their mean cover
  return 1.0 + (fNoise(p * 0.8) - 0.5) * 0.13 - pits * 0.11 * (1.0 - smoothstep(0.03, 0.12, px));
}
float fPebbles(vec2 p, float px) {   // gravel: a mosaic of small stones
  vec2 c = fHex(fWobble(p / 0.2, 1.7, 0.16));
  float fade = 1.0 - smoothstep(0.045, 0.16, px);
  float gap = mix(0.16, fBand(c.x * 0.2, 0.009, px), fade);       // past a pebble per pixel: the gaps' mean cover
  return (1.0 + (c.y - 0.5) * 0.22 * fade) * (1.0 - gap * 0.26) * 1.0434;
}
float fTarp(vec2 p, float px) {      // sewn panels of sheeting, wrinkled
  const vec2 S = vec2(3.1, 2.3);
  vec2 de = S * 0.5 - abs((fract(p / S) - 0.5) * S);            // metres to the panel's edges
  float hem = max(fBand(de.x, 0.008, px), fBand(de.y, 0.008, px));
  float stitch = max(fBand(de.x - 0.06, 0.007, px), fBand(de.y - 0.06, 0.007, px));
  float wrinkle = (fNoise(vec2(p.x * 0.42, p.y * 2.6)) - 0.5) * 0.08 + (fNoise(p * 0.8 + 5.0) - 0.5) * 0.06;
  float weave = sin(p.x * 251.0) * sin(p.y * 251.0) * 0.035 * (1.0 - smoothstep(0.003, 0.011, px));
  return (1.0 + wrinkle + weave) * (1.0 - hem * 0.30) * (1.0 + stitch * 0.11);
}
float fBoards(vec2 p, float px) {    // planking: boards along x, staggered butt joints
  const float W = 0.26, L = 2.9;
  float row = floor(p.y / W);
  float fy = (fract(p.y / W) - 0.5) * W;
  float along = p.x + fHash(vec2(row, 3.0)) * L;
  float seg = floor(along / L);
  float fx = (fract(along / L) - 0.5) * L;
  float gap = max(fBand(W * 0.5 - abs(fy), 0.011, px), fBand(L * 0.5 - abs(fx), 0.009, px));
  gap = mix(gap, 0.0876, smoothstep(0.1, 0.5, px));              // past a board per pixel: the gaps' mean cover
  float tone = (fHash(vec2(row, seg)) - 0.5) * 0.12 * (1.0 - smoothstep(0.09, 0.32, px));
  float grain = (fNoise(vec2(p.x * 1.3 + row * 7.0, p.y * 31.0)) - 0.5) * 0.06 * (1.0 - smoothstep(0.004, 0.028, px));
  return (1.0 + tone + grain) * (1.0 - gap * 0.30) * 1.027;
}
float fCracks(vec2 p, float px) {    // salt crust and dried silt: plates with hairline cracks
  vec2 c = fHex(fWobble(p / 1.2, 1.3, 0.2));
  float e = c.x * 1.2;
  float fade = 1.0 - smoothstep(0.25, 0.9, px);
  float lip = (1.0 - smoothstep(0.02, 0.17, e)) * 0.055;         // plates curl up toward their edges
  return (1.0 + ((c.y - 0.5) * 0.07 + lip - 0.011) * fade) * (1.0 - fBand(e, 0.011, px) * 0.32) * 1.0078;
}
float fFlags(vec2 p, float px) {     // flagstones: coursed slabs, wide joints
  vec2 c = fPaving(fWobble(p, 0.55, 0.09), 1.05, 1.7);
  float fade = 1.0 - smoothstep(0.35, 1.3, px);
  float joint = mix(0.086, fBand(c.x, 0.03, px), fade);           // far off: the joints' mean cover
  return (1.0 + (c.y - 0.5) * 0.16 * fade + (fNoise(p * 2.3) - 0.5) * 0.05) * (1.0 - joint * 0.30) * 1.0265;
}
float fRipples(vec2 p, float px) {   // wind ripples in dust
  float w = fNoise(p * 0.22) * 4.6;
  float fade = 1.0 - smoothstep(0.12, 0.5, px);
  return 1.0 + sin((p.y + w) * 9.0) * 0.05 * fade + (fNoise(p * 1.6 + 2.0) - 0.5) * 0.07;
}
float fStrokes(vec2 p, float px) {   // straw and reed laid two ways
  vec2 r = vec2(p.x * 0.5 - p.y * 0.866, p.x * 0.866 + p.y * 0.5);
  float a = fNoise(vec2(p.x * 1.2, p.y * 12.0)), b = fNoise(vec2(r.x * 1.4 + 9.0, r.y * 14.0));
  float s = (smoothstep(0.58, 0.72, a) - smoothstep(0.58, 0.72, 1.0 - a)) * 0.6 + (smoothstep(0.6, 0.74, b) - smoothstep(0.6, 0.74, 1.0 - b)) * 0.4;
  return 1.0 + s * 0.105 * (1.0 - smoothstep(0.05, 0.22, px));
}
float fLily(vec2 p, float px) {      // lily pads on still mud
  vec2 q = p / 0.95, c = floor(q), h = fHash2(c);
  vec2 f = fract(q) - 0.5 - (h - 0.5) * 0.36;
  float l = length(f), rad = 0.2 + 0.12 * fract(h.x * 7.31 + h.y * 3.17);
  float d = (l - rad) * 0.95;                                    // metres outside the pad
  float ang = atan(f.y, f.x + 1e-5) - h.x * 6.2832;
  float notch = (1.0 - smoothstep(0.16, 0.26, abs(mod(ang + 3.1416, 6.2832) - 3.1416))) * step(0.03, l);
  float pad = clamp(0.5 - d / px, 0.0, 1.0) * (1.0 - notch);
  float fade = 1.0 - smoothstep(0.2, 0.7, px);
  return 1.0 + (pad * 0.12 - fBand(d, 0.012, px) * (1.0 - notch) * 0.15 - 0.017) * fade;
}
float fCarpet(vec2 p, float px) {    // a woven runner: diamond lattice and ribbing
  const float S = 1.35;
  vec2 f = abs(fract(p / S) - 0.5);
  float dia = f.x + f.y;
  float lattice = fBand((dia - 0.5) * S * 0.7071, 0.03, px);
  float inner = fBand((dia - 0.2) * S * 0.7071, 0.018, px);
  float rib = sin(p.y * 190.0) * 0.03 * (1.0 - smoothstep(0.004, 0.015, px));
  float weave = mix(lattice * 0.14 - inner * 0.13, 0.0124, smoothstep(0.3, 1.0, px)); // far off: the pattern's mean
  return (1.0 + (fNoise(p * 0.7) - 0.5) * 0.06 + rib) * (1.0 + weave) * 0.9878;
}
float fBasalt(vec2 p, float px) {    // basalt columns seen end on
  vec2 c = fHex(p / 0.82);
  float fade = 1.0 - smoothstep(0.2, 0.75, px);
  float joint = mix(0.0784, fBand(c.x * 0.82, 0.016, px), fade);  // past a column per pixel: the joints' mean cover
  return (1.0 + (c.y - 0.5) * 0.19 * fade) * (1.0 - joint * 0.30) * 1.0241;
}
float fMotif(float id, vec2 p, float px) {
  if (id < 0.5) return fDirt(p, px);
  if (id < 1.5) return fPebbles(p, px);
  if (id < 2.5) return fTarp(p, px);
  if (id < 3.5) return fBoards(p, px);
  if (id < 4.5) return fCracks(p, px);
  if (id < 5.5) return fFlags(p, px);
  if (id < 6.5) return fRipples(p, px);
  if (id < 7.5) return fStrokes(p, px);
  if (id < 8.5) return fLily(p, px);
  if (id < 9.5) return fCarpet(p, px);
  return fBasalt(p, px);
}`;

// Runs after the ground's own colour is in diffuseColor, and paints over it. `vWPos` is the
// fragment's world position (the ground material's varying). Derivatives are all taken up
// front, outside any branch, so they are defined on every pixel.
const FRAG_MAIN = /* glsl */`
  vec2 fRel = vWPos.xz - uCentre;                                // metres from the nest centre
  vec2 fPx = dFdx(fRel), fPy = dFdy(fRel);                       // metres of ground per pixel
  vec2 fW = fRel + textureLod(uField, fRel / (2.0 * uGeom.x) + 0.5, 0.0).rg;
  vec2 fQx = dFdx(fW), fQy = dFdy(fW);                           // warped metres per pixel
  float fD = length(fRel);
  bool fDbg = uGeom.z > 0.5, fNear = fD < uGeom.y + 4.0;         // nothing is painted beyond r + 3.5
  int fA = 0; vec4 fSa = vec4(0.0, 0.0, -1.0, 0.0); float fRimE = -1.0;
  if (fNear) {
    // --- the floor's ragged outline --------------------------------------------------------
    vec2 fDir = fRel / max(fD, 1e-4);
    float fRimR = uGeom.y;
    // the outline never comes inside r - 3.5, so most of the floor need not look it up
    if (fD > uGeom.y - 4.6) fRimR += textureLod(uRim, vec2(atan(fRel.y, fRel.x) * 0.15915494 + 0.5, 0.5), 0.0).r;
    else fRimR += 4.6;
    fRimE = fRimR - fD;                                          // metres inside the outline
    float fRimG = max(1e-6, length(vec2(dot(fDir, fPx), dot(fDir, fPy))));
    float fRimCov = clamp(fRimE / fRimG + 0.5, 0.0, 1.0);
    if (fRimCov > 0.0 || fDbg) {
      // --- the patch: nearest seed, as zone.seedAt picks it. Only the seeds listed for this
      // cell of warped space can be it (nestfield.js proves the list complete) -----------------
      ivec2 fCell = ivec2(clamp((fW / (2.0 * uGeom.w) + 0.5) * float(CG_CAND), 0.0, float(CG_CAND) - 1.0));
      ivec4 fC = ivec4(texelFetch(uCand, ivec2(fCell.x * 2, fCell.y), 0) * 255.0 + 0.5), fC2 = ivec4(CG_SEEDS);
      bool fMore = fC.w < CG_SEEDS;                              // a crowded cell: its list runs on into the second texel
      float fDa = 1e9;
      F_NEAR(fC.x) F_NEAR(fC.y) F_NEAR(fC.z) F_NEAR(fC.w)
      if (fMore) {
        fC2 = ivec4(texelFetch(uCand, ivec2(fCell.x * 2 + 1, fCell.y), 0) * 255.0 + 0.5);
        F_NEAR(fC2.x) F_NEAR(fC2.y) F_NEAR(fC2.z) F_NEAR(fC2.w)
      }
      fSa = uSeed[fA];
      // --- the nearest border with a patch of another paint (same paint runs on unbroken) -
      float fE = 1e9, fIdB = -1.0; vec2 fN = vec2(1.0, 0.0);
      F_EDGE(fC.x) F_EDGE(fC.y) F_EDGE(fC.z) F_EDGE(fC.w)
      if (fMore) { F_EDGE(fC2.x) F_EDGE(fC2.y) F_EDGE(fC2.z) F_EDGE(fC2.w) }
      float fG = max(1e-6, length(vec2(dot(fN, fQx), dot(fN, fQy)))); // metres per pixel across that border
      float fCov = clamp(fE / fG + 0.5, 0.0, 1.0);               // share of this pixel on my side of it
      float fMine = fSa.z >= 0.0 ? fCov : 0.0;
      float fTheirs = fIdB >= 0.0 ? 1.0 - fCov : 0.0;
      float fAlpha = (fMine + fTheirs) * fRimCov;
      if (fAlpha > 0.004) {
        // --- colour: paint x motif, with a painted seam where the paint stops --------------
        vec3 fCol = vec3(0.0);
        float fTone = 1.0 + (fNoise(fRel * 0.097 + 7.3) - 0.5) * 0.05; // broad blotches shared across patches
        if (fMine > 0.0) {
          int k = int(fSa.z);
          vec4 pat = uPat[k];
          vec2 q = vec2(fRel.x * pat.y - fRel.y * pat.z, fRel.x * pat.z + fRel.y * pat.y);
          float m = fMotif(pat.x, q, max(1e-5, max(length(fPx), length(fPy))));
          float e = max(0.0, fE), g = fG;
          if (fRimE < fE) { e = max(0.0, fRimE); g = fRimG; }     // the floor's own outline is nearer
          float seam = (clamp((SEAM - e) / g + 0.5, 0.0, 1.0) - clamp(0.5 - e / g, 0.0, 1.0)) / max(1e-3, clamp(e / g + 0.5, 0.0, 1.0));
          float soft = clamp(1.0 - e / SOFT, 0.0, 1.0);
          fCol += uPal[k] * (m * fTone * (1.0 - seam * SEAM_K) * (1.0 - soft * soft * SOFT_K) * fMine);
        }
        if (fTheirs > 0.0) {
          // the sliver of the neighbouring patch inside this pixel sits in that patch's own seam
          float seam = (clamp(0.5 - fE / fG, 0.0, 1.0) - clamp(0.5 - (SEAM + fE) / fG, 0.0, 1.0)) / max(1e-3, 1.0 - fCov);
          fCol += uPal[int(fIdB)] * (fTone * (1.0 - seam * SEAM_K) * (1.0 - SOFT_K) * fTheirs);
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, fCol / max(1e-4, fMine + fTheirs), fAlpha);
      }
    }
  }`;

// Debug view (uGeom.z = 1): r = paint of the pixel's patch, g = seed index, b = inside the outline;
// black beyond the floor's reach. Tooling reads this back to hold the drawing to the simulation.
const FRAG_TAIL = /* glsl */`
  if (fDbg) gl_FragColor = fNear ? vec4((fSa.z + 1.0) / 8.0, float(fA) / 32.0, fRimE > 0.0 ? 1.0 : 0.0, 1.0) : vec4(0.0, 0.0, 0.0, 1.0);`;

function hashName(s) {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973;
  return h;
}

/** Paint index of a seed within its gang's palette, or -1 for bare ground. */
export function seedPaint(nest, seed) {
  return seed.c ? GANGS[nest.gang].palette.findIndex((p) => p.name === seed.name) : -1;
}

/**
 * Everything the ground material needs to paint one nest's floor onto the terrain it covers:
 * shader chunks, their uniforms, and the baked field behind them.
 *   head  goes after the fragment shader's `#include <common>` (and the `vWPos` varying)
 *   main  goes where the ground's colour has just been written to `diffuseColor`
 *   tail  goes at the very end of main()
 * `debug(on)` switches the readback view; `dispose()` frees the two data textures.
 */
export function nestFloorShader(nest) {
  const field = bakeNestField(nest);
  const warp = new THREE.DataTexture(field.warpHalf, field.n, field.n, THREE.RGFormat, THREE.HalfFloatType);
  const rim = new THREE.DataTexture(field.rimHalf, field.rimN, 1, THREE.RedFormat, THREE.HalfFloatType);
  for (const t of [warp, rim]) { t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; }
  rim.wrapS = THREE.RepeatWrapping;
  const cand = new THREE.DataTexture(field.cand, field.candN * 2, field.candN, THREE.RGBAFormat, THREE.UnsignedByteType);
  cand.minFilter = cand.magFilter = THREE.NearestFilter; cand.generateMipmaps = false; cand.needsUpdate = true;

  const pal = GANGS[nest.gang].palette;
  const seeds = [];
  for (let i = 0; i <= MAX_SEEDS; i++) { // one past the last: the "no seed" an empty list slot names
    const s = nest.seeds[i];
    seeds.push(s ? new THREE.Vector4(s.x - nest.x, s.z - nest.z, seedPaint(nest, s), 0) : new THREE.Vector4(1e4, 1e4, -1, 0));
  }
  const base = hashName(nest.id);
  const uniforms = {
    uField: { value: warp },
    uRim: { value: rim },
    uCand: { value: cand },
    uSeed: { value: seeds },
    uPal: { value: pal.map((p) => new THREE.Color().setRGB(p.c[0], p.c[1], p.c[2], THREE.SRGBColorSpace)) },
    uPat: { value: pal.map((p, k) => { const a = (base * 0.618 + k * 1.9) % Math.PI; return new THREE.Vector4(MOTIF[p.name] ?? 0, Math.cos(a), Math.sin(a), 0); }) },
    uGeom: { value: new THREE.Vector4(field.half, nest.r, 0, field.candHalf) },
    uCentre: { value: new THREE.Vector2(nest.x, nest.z) },
  };
  return {
    nest: nest.id, field, uniforms,
    defines: { CG_SEEDS: MAX_SEEDS, CG_CAND: field.candN },
    head: FRAG_HEAD, main: FRAG_MAIN, tail: FRAG_TAIL,
    reach: nest.r + 4,
    debug(on) { uniforms.uGeom.value.z = on ? 1 : 0; },
    dispose() { warp.dispose(); rim.dispose(); cand.dispose(); },
  };
}
