/**
 * What a building's glass mirrors: the street in front of it.
 *
 * scene.environment holds the sky and a plain ground half, so on its own a window facing the
 * street mirrors the horizon of an empty plain, and a glass tower mirrors only sky. Here the
 * view ray, once the pane has reflected it, is followed across the street: down to the pavement
 * and the road, into the facades of the buildings across it, or over their roofs into the sky,
 * which the environment map still supplies. Each pane is tilted a hair (facadeMaterial.ts), so
 * the mirrored street breaks up from pane to pane the way it does in real glazing.
 *
 * The buildings across the street are invented, not looked up. They are laid out in world
 * coordinates from the line of the wall that mirrors them, so they stay put while the camera
 * moves, every pane along one street mirrors the same row, and nothing swims. A row is a run of
 * lots, each with its own height, wall, windows, shopfronts and, after dark, its own lit rooms;
 * glass towers stand across streets of towers, lower buildings across lower streets. They are
 * lit like the rest of the scene: the environment's diffuse light, the fill light, the sun or
 * moon (without shadows; lower floors are taken to be partly shaded by the street) and, after
 * dark, the city's light at street level (fog.ts), so mirrored lower floors glow like real ones.
 *
 * Fine detail (window grids, mullions, lamp pools, the centre line) fades to its average once it
 * is smaller than a pixel, measured from the pixel's angle and the length of the ray, so a far
 * tower does not sparkle.
 */

/** Width of one lot across the street (m). */
export const MIRROR_LOT = 23;

/**
 * File-scope GLSL, after Three's light and environment declarations. Needs from
 * facadeMaterial.ts: fHash, fHash3, fLampColor, uFacNight, uFacLamp; from Three: envMap,
 * envMapRotation, envMapIntensity, ENVMAP_MAX_LOD, viewMatrix and the scene's lights.
 */
export const REFLECT_GLSL = /* glsl */ `
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
// Irradiance (scene units) on a surface whose world normal is n: the environment's sky and
// ground, the fill light, and sunShare of the sun or moon.
vec3 fMirrorLight(vec3 n, float sunShare) {
  vec3 e = PI * textureLod(envMap, envMapRotation * n, ENVMAP_MAX_LOD).rgb * envMapIntensity;
  vec3 nv = normalize((viewMatrix * vec4(n, 0.0)).xyz);
  #if NUM_HEMI_LIGHTS > 0
  e += getHemisphereLightIrradiance(hemisphereLights[0], nv);
  #endif
  #if NUM_DIR_LIGHTS > 0
  e += directionalLights[0].color * max(dot(nv, directionalLights[0].direction), 0.0) * sunShare;
  #endif
  return e;
}

// The city's light at street level (fog.ts) at a mirrored point p, h metres above its street,
// whose world normal has vertical part up; ground: 1 for the street itself. Zero by day and
// when the atmosphere's fog is off.
vec3 fMirrorCity(vec3 p, float h, float up, float ground) {
  #ifdef ISLA_FOG
  if (fogDensity < 0.0) return islaStreetLightAt(p, h, up, ground, 1.0);
  #endif
  return vec3(0.0);
}

// The environment in direction d (world), as a mirror sees it.
vec3 fMirrorSky(vec3 d) {
  return textureLod(envMap, envMapRotation * d, 0.0).rgb * envMapIntensity;
}

// Share of a pixel covered by a band [-w, w], the pixel being fp wide and centred at d.
float fBand(float d, float w, float fp) {
  fp = max(fp, 1e-4);
  return clamp((min(d + 0.5 * fp, w) - max(d - 0.5 * fp, -w)) / fp, 0.0, 1.0);
}

// The same for bands repeating with period 1 (centred on whole numbers): their average once a
// pixel spans a period.
float fBands(float x, float w, float fp) {
  return mix(fBand(fract(x + 0.5) - 0.5, w, fp), 2.0 * w, smoothstep(0.5, 1.0, fp));
}

// The street mirrored by a pane. P: the pane (world); R: the mirrored ray (world); N: the
// wall's outward normal (world, level); ground: the street's height; tall: 0 a low street, 1 a
// street of towers; hp: the pane's height above the street; ang: the angle of a pixel
// (radians); d0: the camera's distance to the pane. Returns radiance, and how much of the ray
// the street stops (the rest goes on into the sky).
vec4 fMirrorStreet(vec3 P, vec3 R, vec3 N, float ground, float tall, float hp, float ang, float d0) {
  float away = dot(R, N);
  if (away < 0.015) return vec4(0.0);
  vec3 T = vec3(-N.z, 0.0, N.x);
  // The street: the wall's line (in 8 m steps) and direction pick its width and its row of
  // buildings, so neighbouring walls along one street mirror the same row.
  vec2 street = vec2(floor(dot(P, N) / 8.0), floor(dot(P, T) / 600.0)) + floor(N.xz * 8.0 + 0.5) * 31.0;
  vec3 hs = fHash3(street * 0.173 + 7.1);
  float W = mix(mix(16.0, 30.0, hs.x), mix(24.0, 42.0, hs.x), tall);
  float tf = W / away;
  float tg = R.y < -1e-4 ? -hp / R.y : 1e9;
  float lampsOn = smoothstep(0.0, 0.25, uFacNight.x);
  vec3 lamp = fLampColor(0.75) * uFacLamp.x;

  if (tg < tf) {
    // The ground: pavement along both walls, the road between with a dashed centre line, and
    // after dark the pools of the street lamps along both kerbs.
    vec3 G = P + R * tg;
    float fp = ang * (d0 + tg);
    float across = tg * away;
    float s = dot(G, T);
    float kerb = min(across, W - across);
    float road = smoothstep(3.2, 3.6, kerb);
    vec3 alb = mix(vec3(0.3, 0.29, 0.27), vec3(0.075, 0.076, 0.08), road);
    float dash = mix(step(0.5, fract(s / 6.0)), 0.5, smoothstep(1.0, 4.0, fp));
    alb = mix(alb, vec3(0.62, 0.5, 0.15), fBand(across - W * 0.5, 0.08, fp) * dash * road);
    vec3 col = alb / PI * (fMirrorLight(vec3(0.0, 1.0, 0.0), 0.55) + fMirrorCity(G, 0.0, 1.0, 1.0));
    float ls = s - 28.0 * floor(s / 28.0 + 0.5);
    float pool = exp(-(ls * ls + (kerb - 3.8) * (kerb - 3.8)) / 50.0);
    col += lamp * 0.06 * lampsOn * mix(pool, 0.2, smoothstep(4.0, 24.0, fp));
    return vec4(col, 1.0);
  }

  // The facade across the street.
  vec3 X = P + R * tf;
  float fp = ang * (d0 + tf) / max(away, 0.25);
  float h = X.y - ground;
  float s = dot(X, T);
  float lot = floor(s / ${MIRROR_LOT}.0);
  float x = s - lot * ${MIRROR_LOT}.0;
  vec3 hl = fHash3(vec2(lot, street.x * 1.7 + street.y) * 0.311 + hs.yz * 41.0);
  vec3 hm = fHash3(vec2(lot * 1.31, street.y - street.x) * 0.517 + 3.7);
  float H = tall > 0.5 ? mix(32.0, 170.0, hl.x * hl.x) : mix(7.0, 26.0, hl.x);
  if (tall > 0.5) H = max(H, hp * mix(0.6, 1.4, hm.x));
  // Some lots are open (a car park, a yard), and lots stand a little apart: the sky shows.
  float open = step(hl.y, tall > 0.5 ? 0.08 : 0.14);
  float inLot = fBand(x - ${MIRROR_LOT * 0.5}, ${MIRROR_LOT * 0.5 - 0.6}, fp) * (1.0 - open);
  float cover = (1.0 - smoothstep(H - fp, H + fp, h)) * inLot;
  if (cover <= 0.0) return vec4(0.0);

  bool glassy = tall > 0.5 && hl.z < 0.5;
  vec3 nO = -N;
  vec3 E = fMirrorLight(nO, mix(0.35, 1.0, smoothstep(2.0, 30.0, h))) + fMirrorCity(X, h, 0.0, 0.0);
  // Glass across the street mirrors the sky above this side.
  vec3 back = reflect(R, nO);
  back.y = max(back.y, 0.04);
  vec3 glassCol = fMirrorSky(normalize(back)) * (glassy ? 0.3 : 0.18) + E / PI * 0.02;
  float flH = glassy ? mix(3.6, 4.2, hm.y) : mix(3.0, 3.8, hm.y);
  float gfH = mix(4.0, 5.2, hm.z);
  float pick = hl.z;
  vec3 alb = glassy ? vec3(0.3, 0.3, 0.31) : pick < 0.2 ? vec3(0.5, 0.48, 0.44) : pick < 0.4 ? vec3(0.56, 0.48, 0.38) : pick < 0.6 ? vec3(0.34, 0.19, 0.14) : pick < 0.8 ? vec3(0.7, 0.69, 0.66) : vec3(0.24, 0.25, 0.27);
  alb *= mix(0.85, 1.1, hm.z);
  vec3 wall = alb / PI * E;
  vec3 col;

  if (h < gfH) {
    // Ground floor: shopfronts lit inside, piers between them, a fascia over them.
    vec3 signC = fHash3(vec2(floor(x / 7.5), lot) + 11.3);
    vec3 shop = E / PI * 0.04 + lamp * (0.05 + 0.12 * lampsOn) * mix(0.6, 1.2, signC.x);
    float fascia = smoothstep(0.78, 0.8, h / gfH);
    col = mix(shop, mix(alb, signC * 0.6, 0.5) / PI * E + signC * lamp * 0.04 * lampsOn, fascia);
    float pier = max(fBands(x / 7.5, 0.05, fp / 7.5), fBand(h - 0.25, 0.25, fp));
    col = mix(col, wall, pier);
  } else if (glassy) {
    // Vision glass between darker spandrels, mullions every 1.5 m, rooms lit after dark.
    vec3 tint = mix(vec3(0.5, 0.62, 0.68), vec3(0.55, 0.6, 0.55), hm.x);
    float fy = (h - gfH) / flH;
    float spandrel = fBands(fy - 0.14, 0.14, fp / flH);
    vec2 id = vec2(floor(x / 3.0) + lot * 17.0, floor(fy));
    float share = (0.2 + 0.3 * hm.z) * uFacNight.w;
    float lit = mix(step(fHash(id * 1.71 + street * 0.3), share), share, smoothstep(0.3, 1.0, fp / 3.0));
    col = glassCol * tint * mix(1.0, 0.55, spandrel) + lamp * 0.2 * lit * (1.0 - spandrel);
    col = mix(col, 0.35 / PI * E, fBands(x / 1.5, 0.02, fp / 1.5) * 0.4);
  } else {
    // Upper floors: punched windows in bays, some lit after dark, a parapet line on top.
    float bw = mix(2.4, 3.8, hm.x);
    float win = fBands(x / bw - 0.5, 0.29, fp / bw) * fBands((h - gfH) / flH - 0.55, 0.28, fp / flH);
    vec2 id = vec2(floor(x / bw) + lot * 17.0, floor((h - gfH) / flH));
    float share = (0.25 + 0.35 * hm.x) * uFacNight.w;
    float lit = mix(step(fHash(id * 1.31 + street * 0.7), share), share, smoothstep(0.3, 1.0, fp / bw));
    col = mix(wall, glassCol + lamp * 0.22 * lit, win);
    col *= 1.0 - 0.25 * fBand(h - (H - 0.6), 0.25, fp);
  }
  return vec4(col, cover);
}
#endif
`;

/**
 * Inside main(), after <lights_fragment_maps>: where a surface mirrors the street (fs.refl, set
 * by the facade's glass), the street replaces the environment's ground and horizon in the
 * radiance the material reflects. Needs fMirrorTall and fMirrorAngle (set by the facade's main
 * block) and fs, vFPos, vFNrm, vFa.
 */
export const REFLECT_APPLY = /* glsl */ `
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular ) && defined( ENVMAP_TYPE_PMREM )
if (fs.refl > 0.003) {
  vec3 fNw = vec3(vFNrm.x, 0.0, vFNrm.z);
  float fLen = length(fNw);
  if (fLen > 0.7) {
    fNw /= fLen;
    vec3 fV = vFPos - cameraPosition;
    float fD0 = length(fV);
    vec3 fR = reflect(fV / max(fD0, 1e-4), normalize(fs.normal));
    vec4 fStreet = fMirrorStreet(vFPos, fR, fNw, vFPos.y - vFa.y, fMirrorTall, max(vFa.y, 0.3), fMirrorAngle, fD0);
    radiance = mix(radiance, fStreet.rgb, fStreet.a * fs.refl);
  }
}
#endif
`;
