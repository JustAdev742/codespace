/**
 * Shader code for the solid parts of a building at street level (facadeMaterial.ts includes
 * it): the stone base of a glass tower, and the piers, stall riser and fascia of a shopfront,
 * which many shops paint in the colours of their sign.
 */
import { LAYER } from '../build/facadeStyles';

/**
 * Needs from facadeMaterial.ts: FSurf, fLayer, fHash, fNoise, fPx, vFb, vTint; from
 * facadeInterior.ts: fShopData (the shop table; fShopRow must be set).
 */
export const DETAIL_GLSL = /* glsl */ `
// Street level of a glass tower: polished stone slabs down to the pavement.
void fPodium(vec2 uv, vec3 T, vec3 Bt, vec3 N, float fade, inout FSurf s) {
  float pick = fHash(vec2(vFb.y * 173.0, 2.0));
  vec3 stone = pick < 0.4 ? vec3(0.085, 0.085, 0.095) : pick < 0.75 ? vec3(0.4, 0.38, 0.35) : vec3(0.19, 0.18, 0.18);
  fLayer(${LAYER.Granite}, uv, stone, T, Bt, N, fade, s);
  // Slabs 1.5 m by 0.92 m, each a hair different, with a dark joint between them.
  vec2 slab = vec2(1.5, 0.92);
  vec2 g = (0.5 - abs(fract(uv / slab) - 0.5)) * slab;
  float blur = max(fPx.x, fPx.y);
  float joint = (1.0 - smoothstep(0.003, 0.008 + blur, min(g.x, g.y))) * (1.0 - smoothstep(0.03, 0.12, blur));
  s.albedo *= mix(0.92, 1.06, fHash(floor(uv / slab) + vFb.y * 31.0)) * mix(1.0, 0.4, joint);
  s.rough = mix(0.28, 0.5, joint);
  s.metal = 0.0;
  s.ao = 1.0;
}

// The solid parts of a shopfront. x: metres from the unit's left end; uw: the unit's width;
// y: height above the pavement; top: where the fascia starts; tower: the building is a glass
// tower (its stone base stays as it is).
void fShopfront(float x, float uw, float y, float top, float gfH, vec2 uv, vec3 frameCol, bool tower, vec3 N, inout FSurf wall) {
  vec4 c = fShopData(3);
  bool painted = c.a > 127.0 && !tower;
  vec3 paint = pow(c.rgb / 255.0, vec3(2.2));
  // Paint over the building's own wall: its texture and weathering stay, its colour goes.
  if (painted) {
    paint = mix(paint, vec3(dot(paint, vec3(0.3, 0.55, 0.15))), 0.12) * 0.9 + 0.006;
    wall.albedo = min(wall.albedo / max(vTint, vec3(0.05)), vec3(1.5)) * paint;
    wall.rough = 0.62;
  }
  // Fascia band: a painted board; the sign hangs on it.
  if (y > top + 0.04 && y < gfH - 0.06 && x > 0.15 && x < uw - 0.15) {
    wall.albedo = (painted ? paint * 0.7 : mix(vec3(0.035, 0.036, 0.04), frameCol, 0.5)) * mix(0.85, 1.05, fNoise(uv * 2.0));
    wall.rough = 0.6;
    wall.normal = N;
  }
}
`;
