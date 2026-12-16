/**
 * GLSL shared by everything that draws the sky: the dome on screen, the small cube map the
 * world reflects (skyEnvironment.ts) and the water's reflection. One set of uniforms (the same
 * objects in every material, so one write updates them all) and one set of functions, so the
 * three always show the same sky.
 *
 *   islaSky( dir )        the atmosphere from the lookup table: gradient, glow around the sun
 *                         and the moon. Directions below the horizon get the horizon's colour.
 *   islaClouds( dir, col, camera )  two cloud layers over `col`
 *   islaSunDisc / islaMoon / islaStars   the bodies (dome only)
 *
 * The lookup table's layout is described in sky/skyModel.ts.
 */
import * as THREE from 'three';
import { LUT_BLOCKS, LUT_H, LUT_W } from '../sky/skyModel';
import { miePhaseGlsl } from './fog';

/** Height of the two cloud layers above sea level (metres). */
export const CUMULUS_HEIGHT = 1700;
export const CIRRUS_HEIGHT = 9000;
/** World metres covered by one repeat of the noise texture in each layer. */
export const CUMULUS_TILE = 14000;
export const CIRRUS_TILE = 52000;

export interface SkyUniforms {
  [name: string]: THREE.IUniform;
  uSkyLut: { value: THREE.Texture | null };
  uSkyNoise: { value: THREE.Texture | null };
  uSunDir: { value: THREE.Vector3 };
  uMoonDir: { value: THREE.Vector3 };
  /** Radiance at the centre of the sun's disc, and of the lit part of the moon. */
  uSunDisc: { value: THREE.Vector3 };
  uMoonDisc: { value: THREE.Vector3 };
  /** World to star-frame rotation; visibility of the stars 0–1; seconds for the twinkle. */
  uStarMatrix: { value: THREE.Matrix3 };
  uStars: { value: number };
  uSkyTime: { value: number };
  /** x cumulus cover 0–1, y cumulus density 0–1, z cirrus cover 0–1, w cirrus opacity 0–1. */
  uCloud: { value: THREE.Vector4 };
  /** Noise-space offset of the two layers (their drift), xy cumulus and zw cirrus. */
  uCloudOffset: { value: THREE.Vector4 };
  /** Light of the sun or the moon on the low and on the high layer, and where it comes from. */
  uCloudLightLow: { value: THREE.Vector3 };
  uCloudLightHigh: { value: THREE.Vector3 };
  uCloudLightDir: { value: THREE.Vector3 };
  /** Light the clouds get from the rest of the sky, and from below: the city at night and the lit ground by day. */
  uCloudAmbient: { value: THREE.Vector3 };
  uCloudGlow: { value: THREE.Vector3 };
  /** City glow in the sky: xy = unit direction (x, z) towards the city, z = strength, w = how much of it is all around (0 far away, 1 in town). */
  uCityGlow: { value: THREE.Vector4 };
  uCityColor: { value: THREE.Vector3 };
  /** Camera under water: rgb = the water's colour in the distance, a = 1 (0 above water). */
  uUnderwater: { value: THREE.Vector4 };
  /** The sun or the moon, whichever lights the scene: direction to it and its irradiance on a surface facing it. */
  uKeyDir: { value: THREE.Vector3 };
  uKeyLight: { value: THREE.Vector3 };
  /** Irradiance on level ground from the key light and the sky. */
  uGroundLight: { value: THREE.Vector3 };
}

export function createSkyUniforms(): SkyUniforms {
  return {
    uSkyLut: { value: null },
    uSkyNoise: { value: null },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunDisc: { value: new THREE.Vector3() },
    uMoonDisc: { value: new THREE.Vector3() },
    uStarMatrix: { value: new THREE.Matrix3() },
    uStars: { value: 0 },
    uSkyTime: { value: 0 },
    uCloud: { value: new THREE.Vector4(0.3, 0.6, 0.3, 0.5) },
    uCloudOffset: { value: new THREE.Vector4() },
    uCloudLightLow: { value: new THREE.Vector3() },
    uCloudLightHigh: { value: new THREE.Vector3() },
    uCloudLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uCloudAmbient: { value: new THREE.Vector3() },
    uCloudGlow: { value: new THREE.Vector3() },
    uCityGlow: { value: new THREE.Vector4(1, 0, 0, 0) },
    uCityColor: { value: new THREE.Vector3(1, 0.62, 0.3) },
    uUnderwater: { value: new THREE.Vector4(0, 0, 0, 0) },
    uKeyDir: { value: new THREE.Vector3(0, 1, 0) },
    uKeyLight: { value: new THREE.Vector3() },
    uGroundLight: { value: new THREE.Vector3() },
  };
}

/** Declarations and islaSky(): needed by every user. */
export function skyCommonGlsl(mieG: number): string {
  return /* glsl */ `
uniform sampler2D uSkyLut;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec4 uCityGlow;
uniform vec3 uCityColor;
${miePhaseGlsl('islaMie', mieG)}

// The table's coordinates for a direction: x = compass bearing, y = sqrt( elevation / 90° )
// inside one of the stacked blocks.
vec2 islaLutUv( vec3 dir ) {
	float u = atan( dir.x, - dir.z ) * 0.15915494;
	float el = asin( clamp( dir.y, 0.0, 1.0 ) );
	float v = clamp( sqrt( el * 0.63661977 ), ${(0.5 / LUT_H).toFixed(6)}, ${(1 - 0.5 / LUT_H).toFixed(6)} );
	return vec2( u, v * ${(1 / LUT_BLOCKS).toFixed(8)} );
}

// Light pollution: a warm dome over the city, low in the sky.
vec3 islaCityGlow( vec3 dir ) {
	float low = exp( - max( dir.y, 0.0 ) * 7.0 );
	float toward = max( dot( normalize( dir.xz + vec2( 1e-5 ) ), uCityGlow.xy ), 0.0 );
	float lobe = mix( pow( toward, 6.0 ), 0.75, uCityGlow.w );
	return uCityColor * ( uCityGlow.z * low * lobe );
}

vec3 islaSky( vec3 dir ) {
	vec2 uv = islaLutUv( dir );
	vec3 base = texture2D( uSkyLut, uv ).rgb;
	vec3 sunHaze = texture2D( uSkyLut, uv + vec2( 0.0, ${(1 / LUT_BLOCKS).toFixed(8)} ) ).rgb;
	vec3 moonHaze = texture2D( uSkyLut, uv + vec2( 0.0, ${(2 / LUT_BLOCKS).toFixed(8)} ) ).rgb;
	vec3 d = vec3( dir.x, max( dir.y, 0.0 ), dir.z );
	d = normalize( d );
	return base + sunHaze * islaMie( dot( d, uSunDir ) ) + moonHaze * islaMie( dot( d, uMoonDir ) ) + islaCityGlow( d );
}
`;
}

/** Vertical distance between the cumulus shells of the deep variant (metres). */
const SHELL_SPACING = 210;

/**
 * Two cloud layers from the noise texture (noise.ts: R billows, G cells, B streaks, A slow
 * fields), each on a spherical shell above the round planet.
 *
 * Cumulus are a height field, not a threshold: the noise above the cover level is rescaled to
 * 0–1 so each cloud is a mound with a thick middle and thin edges, and small cells are carved
 * out of the edges only. A second sample a short step towards the light gives the slope, which
 * lights the near side and shades the far side (relief), and the height dims the base.
 *
 * `quality` 0 = one sample per layer and flat light (low quality, the environment cube, the
 * water's reflection); 1 = lit; 2 = lit, three shells one above the other, so the clouds have
 * bodies that shift against each other as the camera moves (settings.quality.volumetricClouds).
 */
export function skyCloudsGlsl(quality: 0 | 1 | 2): string {
  const shells = quality === 2 ? 3 : 1;
  return /* glsl */ `
uniform sampler2D uSkyNoise;
uniform vec4 uCloud;
uniform vec4 uCloudOffset;
uniform vec3 uCloudLightLow;
uniform vec3 uCloudLightHigh;
uniform vec3 uCloudLightDir;
uniform vec3 uCloudAmbient;
uniform vec3 uCloudGlow;

// Distance along a ray from the ground to a shell at height h above a round planet.
float islaShell( float sinEl, float h ) {
	const float R = 6360000.0;
	float b = R * sinEl;
	return ( 2.0 * R * h + h * h ) / ( sqrt( b * b + 2.0 * R * h + h * h ) + b );
}

// The slow fields, once per pixel: xy = a warp of the cloud shapes (so they do not look like
// the noise's own grid), z = cover, which itself varies across the sky (cloud fields and gaps).
vec3 islaCloudField( vec2 uv ) {
	float field = texture2D( uSkyNoise, uv * 0.19 + vec2( 0.37, 0.11 ) ).a;
	float cover = clamp( uCloud.x * ( 0.45 + 1.1 * field ), 0.0, 1.0 );
	${quality === 0 ? 'return vec3( 0.0, 0.0, cover );' : 'return vec3( ( texture2D( uSkyNoise, uv * 0.53 + 0.4 ).gb - 0.5 ) * 0.03, cover );'}
}

// Height of the cloud above its base, 0–1.
float islaCumulus( vec2 uv, vec3 field, float bias ) {
	float cover = clamp( field.z + bias, 0.0, 1.0 );
	float shape = texture2D( uSkyNoise, uv * 2.1 + field.xy * 2.0 ).r * 0.72 + texture2D( uSkyNoise, uv + field.xy ).r * 0.28;
	float h = clamp( ( shape - ( 1.0 - cover ) ) / max( cover, 0.05 ), 0.0, 1.0 );
	${
    quality === 0
      ? 'return h;'
      : /* glsl */ `vec4 fine = texture2D( uSkyNoise, uv * 6.93 + 0.23 );
	float detail = fine.g * 0.65 + fine.r * 0.35;
	return clamp( h - 0.38 * detail * ( 1.0 - h ) * smoothstep( 0.0, 0.5, h + 0.2 ), 0.0, 1.0 );`
  }
}

vec3 islaClouds( vec3 dir, vec3 col, vec3 camera ) {
	// No branches around the texture lookups: their filtering needs neighbouring pixels.
	float above = smoothstep( 0.004, 0.05, dir.y );
	float sinEl = max( dir.y, 0.004 );
	float toLight = dot( dir, uCloudLightDir );

	// High cirrus: fibres drawn out along the wind, in patches, lit from above, never dark.
	float tHigh = islaShell( sinEl, max( ${CIRRUS_HEIGHT.toFixed(1)} - camera.y, 100.0 ) );
	vec2 uvHigh = ( camera.xz + dir.xz * tHigh ) * ${(1 / CIRRUS_TILE).toExponential(6)} + uCloudOffset.zw;
	${
    quality === 0
      ? /* glsl */ `float fibres = texture2D( uSkyNoise, uvHigh * vec2( 1.0, 3.6 ) ).b;`
      : /* glsl */ `vec2 q = uvHigh + ( texture2D( uSkyNoise, uvHigh * 0.29 + 0.15 ).rg - 0.5 ) * 0.07;
	float fibres = texture2D( uSkyNoise, q * vec2( 1.0, 3.6 ) ).b * 0.6 + texture2D( uSkyNoise, q * vec2( 2.3, 9.0 ) + 0.31 ).b * 0.4;`
  }
	float patches = texture2D( uSkyNoise, uvHigh * 0.37 + 0.6 ).a;
	float cirrus = smoothstep( 1.0 - uCloud.z, 1.0 - uCloud.z + 0.6, fibres * ( 0.45 + 1.1 * patches ) ) * uCloud.w * 1.3;
	cirrus = min( cirrus * exp( - tHigh * 6.0e-6 ) * above, 0.9 );
	vec3 cirrusCol = uCloudLightHigh * ( 0.2 + 0.5 * pow( max( toLight, 0.0 ), 6.0 ) ) + uCloudAmbient * 0.6;
	col = mix( col, cirrusCol, cirrus );

	// Cumulus, front to back.
	float tBase = islaShell( sinEl, max( ${CUMULUS_HEIGHT.toFixed(1)} - camera.y, 50.0 ) );
	vec3 field = islaCloudField( ( camera.xz + dir.xz * tBase ) * ${(1 / CUMULUS_TILE).toExponential(6)} + uCloudOffset.xy );
	vec2 lightStep = uCloudLightDir.xz / max( uCloudLightDir.y, 0.35 ) * 0.008;
	// Thin edges between the eye and the light shine (the silver lining).
	float lining = pow( max( toLight, 0.0 ), 8.0 ) * 0.9;
	// The upper shells fade out towards the horizon, where they would show as stripes.
	float upper = smoothstep( 0.07, 0.3, dir.y );
	float trans = 1.0;
	vec3 acc = vec3( 0.0 );
	for ( int k = 0; k < ${shells}; k ++ ) {
		float fk = float( k );
		float tLow = islaShell( sinEl, max( ${CUMULUS_HEIGHT.toFixed(1)} + fk * ${SHELL_SPACING.toFixed(1)} - camera.y, 50.0 ) );
		vec2 uv = ( camera.xz + dir.xz * tLow ) * ${(1 / CUMULUS_TILE).toExponential(6)} + uCloudOffset.xy;
		float bias = - 0.07 * fk;
		float dens = islaCumulus( uv, field, bias );
		${
      quality === 0
        ? /* glsl */ `float relief = 0.62;`
        : /* glsl */ `// Slopes that face the light are bright, the far slopes lie in the cloud's own shade.
		float relief = clamp( 0.5 + ( dens - islaCumulus( uv + lightStep, field, bias ) ) * 3.5, 0.0, 1.0 );`
    }
		// The thick middle lets little light through to the base.
		float thin = exp( - dens * 2.4 * ( 0.4 + uCloud.y ) );
		float light = mix( 0.22, 1.0, relief ) * mix( 0.5, 1.0, thin )${shells > 1 ? ' * ( 0.8 + 0.2 * fk )' : ''};
		float alpha = smoothstep( 0.0, 0.14, dens ) * ( 0.75 + 0.25 * uCloud.y );
		// Far clouds sink into the haze.
		alpha *= exp( - tLow * 1.7e-5 ) * above * ( k == 0 ? 1.0 : upper );
		vec3 c = uCloudLightLow * ( 0.3 * light + 0.25 * lining * exp( - dens * 5.0 ) ) + uCloudAmbient * ( 0.5 + 0.5 * thin ) + uCloudGlow * ( 0.3 + 0.7 * dens );
		acc += trans * alpha * c;
		trans *= 1.0 - alpha;
	}
	return col * trans + acc;
}
`;
}

/** Sun disc, moon and stars: the dome only. */
export function skyBodiesGlsl(): string {
  return /* glsl */ `
uniform vec3 uSunDisc;
uniform vec3 uMoonDisc;
uniform mat3 uStarMatrix;
uniform float uStars;
uniform float uSkyTime;

const float SUN_COS = ${Math.cos((0.42 * Math.PI) / 180).toFixed(8)};
const float MOON_RADIUS = ${((0.8 * Math.PI) / 180).toFixed(8)};

vec3 islaSunDisc( vec3 dir ) {
	float c = dot( dir, uSunDir );
	// Angle from the centre in units of the disc's radius (small angles).
	float r2 = ( 1.0 - c ) / ( 1.0 - SUN_COS );
	float edge = 1.0 - smoothstep( 0.82, 1.0, r2 );
	// Limb darkening: the edge of the disc is dimmer and redder.
	float mu = sqrt( max( 1.0 - r2, 0.0 ) );
	vec3 limb = 1.0 - vec3( 0.42, 0.56, 0.72 ) * ( 1.0 - mu );
	// A tight glare around it, on top of the haze glow that comes from the table.
	float glare = 1.0 / ( 1.0 + 2600.0 * ( 1.0 - c ) );
	return uSunDisc * ( limb * edge + 0.018 * glare * glare );
}

vec3 islaMoon( vec3 dir, sampler2D noise ) {
	float c = dot( dir, uMoonDir );
	if ( c < 0.9995 ) {
		float glare = 1.0 / ( 1.0 + 900.0 * ( 1.0 - c ) );
		return uMoonDisc * ( 0.02 * glare * glare );
	}
	// A sphere seen from far away: build its surface normal from the offset inside the disc.
	vec3 right = normalize( cross( vec3( 0.0, 1.0, 0.0003 ), uMoonDir ) );
	vec3 up = cross( uMoonDir, right );
	vec3 off = dir - uMoonDir * c;
	vec2 p = vec2( dot( off, right ), dot( off, up ) ) / sin( MOON_RADIUS );
	float r2 = dot( p, p );
	float glare = 1.0 / ( 1.0 + 900.0 * ( 1.0 - c ) );
	vec3 halo = uMoonDisc * ( 0.02 * glare * glare );
	if ( r2 > 1.0 ) return halo;
	float z = sqrt( 1.0 - r2 );
	vec3 n = right * p.x + up * p.y - uMoonDir * z;
	// The lit side faces the sun; a trace of earthshine on the dark side.
	float lit = smoothstep( - 0.04, 0.16, dot( n, uSunDir ) );
	// Maria: darker patches fixed to the face.
	float maria = textureLod( noise, p * 0.11 + vec2( 0.21, 0.63 ), 0.0 ).b;
	float albedo = mix( 0.52, 1.0, smoothstep( 0.3, 0.7, maria ) ) * ( 0.86 + 0.14 * textureLod( noise, p * 0.45, 0.0 ).g );
	float edge = 1.0 - smoothstep( 0.9, 1.0, r2 );
	return halo + uMoonDisc * ( albedo * ( lit * ( 0.55 + 0.45 * z ) + 0.012 ) * edge );
}

vec3 islaHash3( vec2 p ) {
	uvec2 q = uvec2( ivec2( p ) ) * uvec2( 1597334673u, 3812015801u );
	uint n = ( q.x ^ q.y ) * 1597334673u;
	uvec3 r = uvec3( n, n * 16807u, n * 48271u );
	return vec3( r >> 8 ) * ( 1.0 / 16777215.0 );
}

// One layer of stars: a grid on the faces of a cube around the sky, at most one star per cell.
// 'px' is the size of a pixel in cell units, so stars are a pixel or two wide at any resolution.
float islaStarLayer( vec3 c, float cells, float px, float density, out vec3 tint ) {
	vec3 a = abs( c );
	vec2 uv;
	float face;
	if ( a.x >= a.y && a.x >= a.z ) { uv = c.yz / a.x; face = c.x > 0.0 ? 0.0 : 1.0; }
	else if ( a.y >= a.z ) { uv = c.xz / a.y; face = c.y > 0.0 ? 2.0 : 3.0; }
	else { uv = c.xy / a.z; face = c.z > 0.0 ? 4.0 : 5.0; }
	vec2 g = ( uv * 0.5 + 0.5 ) * cells;
	vec2 cell = floor( g );
	vec3 h = islaHash3( cell + face * 977.0 );
	vec3 h2 = islaHash3( cell + face * 977.0 + 4133.0 );
	tint = mix( vec3( 1.0, 0.78, 0.6 ), vec3( 0.68, 0.8, 1.0 ), h2.x );
	if ( h.z > density ) return 0.0;
	vec2 d = g - cell - ( 0.15 + 0.7 * h.xy );
	float size = max( px, 0.02 ) * 0.9;
	float core = exp( - dot( d, d ) / ( size * size ) );
	// Magnitudes: many faint stars, few bright ones.
	float mag = pow( h2.y, 6.0 ) * 2.6 + 0.16 * h2.z + 0.03;
	float twinkle = 0.82 + 0.18 * sin( uSkyTime * ( 2.0 + 5.0 * h.x ) + h.y * 40.0 );
	return core * mag * twinkle;
}

vec3 islaStars( vec3 dir, float pixelAngle, sampler2D noise ) {
	if ( uStars < 0.003 || dir.y < 0.0 ) return vec3( 0.0 );
	vec3 c = uStarMatrix * dir;
	vec3 tintA, tintB;
	float bright = islaStarLayer( c, 46.0, pixelAngle * 46.0 * 0.62, 0.34, tintA );
	float faint = islaStarLayer( c.zxy, 150.0, pixelAngle * 150.0 * 0.62, 0.42, tintB ) * 0.34;
	vec3 stars = tintA * bright + tintB * faint;
	// The Milky Way: a band around the galactic equator, brighter towards the galactic centre.
	const vec3 pole = vec3( - 0.8676, - 0.1981, 0.4561 );
	const vec3 centre = vec3( - 0.0550, - 0.8734, - 0.4839 );
	float lat = dot( c, pole );
	vec3 inPlane = normalize( c - pole * lat );
	float lon = atan( dot( inPlane, cross( pole, centre ) ), dot( inPlane, centre ) );
	// Longitude wraps exactly three times round the noise, so the band has no seam.
	vec2 muv = vec2( lon * 0.4774648, lat * 1.9 );
	float clumps = textureLod( noise, muv, 0.0 ).b * 0.6 + textureLod( noise, muv * 4.0 + 0.4, 0.0 ).r * 0.4;
	float dust = smoothstep( 0.35, 0.75, textureLod( noise, muv * 2.0 + vec2( 0.7, 0.2 ), 0.0 ).a );
	float towardCentre = 0.5 + 0.5 * dot( inPlane, centre );
	float width = mix( 0.1, 0.2, towardCentre );
	float band = exp( - lat * lat / ( width * width ) ) * ( 0.35 + 0.9 * towardCentre * towardCentre );
	band *= ( 0.35 + 1.1 * clumps ) * ( 1.0 - 0.7 * dust * exp( - lat * lat * 90.0 ) );
	vec3 milky = vec3( 0.62, 0.72, 1.0 ) * band * 0.0052 + vec3( 1.0, 0.82, 0.6 ) * band * towardCentre * towardCentre * 0.0022;
	// Starlight is lost in the thick air near the horizon.
	float air = smoothstep( 0.0, 0.3, dir.y );
	return ( stars * 0.085 + milky ) * ( uStars * air );
}
`;
}

/** The lookup table as a texture: three stacked blocks, half floats, wrapping in bearing. */
export function createLutTexture(): { texture: THREE.DataTexture; data: Uint16Array } {
  const data = new Uint16Array(LUT_W * LUT_H * LUT_BLOCKS * 4);
  const one = THREE.DataUtils.toHalfFloat(1);
  for (let i = 3; i < data.length; i += 4) data[i] = one;
  const texture = new THREE.DataTexture(data, LUT_W, LUT_H * LUT_BLOCKS, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.name = 'sky-lut';
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return { texture, data };
}

/** Copy the model's table (rgb floats, block by block) into the texture's half floats. */
export function writeLutTexture(lut: Float32Array, data: Uint16Array, texture: THREE.DataTexture): void {
  const n = LUT_W * LUT_H * LUT_BLOCKS;
  const toHalf = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < n; i++) {
    // Half floats end at 65504: the table never gets near it, but a clamp is cheap insurance.
    data[i * 4] = toHalf(Math.min(lut[i * 3]!, 60000));
    data[i * 4 + 1] = toHalf(Math.min(lut[i * 3 + 1]!, 60000));
    data[i * 4 + 2] = toHalf(Math.min(lut[i * 3 + 2]!, 60000));
  }
  texture.needsUpdate = true;
}
