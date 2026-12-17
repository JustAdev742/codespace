/**
 * Aerial perspective for every material: distance and height fog applied in linear light,
 * before tone mapping, whose colour is the sky's colour near the horizon in the direction of
 * view. So far hills turn blue-grey by day, the skyline glows towards a low sun, and distant
 * terrain, the ocean and the sky dome meet without a seam.
 *
 * HOW IT REACHES EVERY MATERIAL. Three.js builds its shaders from named chunks
 * (THREE.ShaderChunk). This module replaces the fog chunks and the tone-mapping chunk once, at
 * import, before any shader is compiled:
 *   fog_pars_vertex / fog_vertex   also pass the world-space vector from the camera to the vertex
 *   fog_pars_fragment              declare the shared data and islaFog()
 *   tonemapping_fragment           apply islaFog() in linear light, then tone-map as before
 *   fog_fragment                   Three's own fog, skipped while this fog is active
 * The fog is active only while scene.fog is the FogExp2 made by createAtmosphereFog(), whose
 * density is negative (a value Three's own fog never has). Scenes with an ordinary Fog or
 * FogExp2 (the test range, the fallback scene) render exactly as before.
 *
 * THE DATA. One Float32Array of vec4s shared by reference by every material's uniforms
 * (uIslaFog, added to THREE.UniformsLib.fog and to every ShaderLib entry that has fog):
 *   0–15   horizon ring A: sky colour about 1° above the horizon at 16 compass bearings,
 *          without the sun's haze lobe
 *   16–31  the sun's haze near the horizon at those bearings, without its phase function
 *   32–47  ring B: sky colour about 10° up (rgb); a = haze there relative to ring A's
 *   48–50  three layers of air: rgb = extinction per metre at the camera's height,
 *          a = 1 / scale height. Rayleigh (8 km), haze (1.2 km), ground mist (about 150 m)
 *   51     xyz = direction to the sun
 *   52     x = 1 under water, z and w = distances between which everything melts into the fog
 *          colour (just inside the camera's far plane)
 *   53     under water: rgb = colour, a = extinction per metre
 *   54     the city's light at street level: rgb = irradiance on the street (0 by day),
 *          a = height of the street near the camera (the ground under it)
 *   55     the built-up area: xy = centre (x, z), z = 1 / radius, w = share of the street light
 *          outside it
 * A ShaderMaterial with `fog: true` gets it by merging THREE.UniformsLib.fog into its uniforms
 * and including Three's fog chunks, like any material that supports Three's fog.
 *
 * THE CITY'S LIGHT AT STREET LEVEL. Until street lamps exist as lights, what all the lamps,
 * shopfronts and signs of a street add up to is one more ambient term, added to every lit
 * material's indirect diffuse light (lights_fragment_maps): warm, strongest on the street and
 * the lower floors, fading up the walls and out of the built-up area; roofs above the lamps
 * get almost none. So at night the street and the ground floors glow and the towers above are
 * moonlit, with their windows lit, and from the air the streets are a lit grid between dark
 * roofs. Materials that are the street itself (terrain, roads, pavements) define ISLA_GROUND
 * as the share of it they get (1 on roads and pavements, little in yards and parks, away from
 * the lamps), at any distance and on any slope; for everything else the height above the
 * street is taken from the ground under the camera, which holds nearby.
 * islaStreetLightAt() gives the same light at any point, for shaders that light a point they
 * invent (the street mirrored in glass, facadeReflect.ts).
 */
import * as THREE from 'three';

export const FOG_RING = 16;
const RING_A = 0;
const RING_M = 16;
const RING_B = 32;
const LAYERS = 48;
const SUN = 51;
const PARAMS = 52;
const WATER = 53;
const STREET = 54;
const CITY = 55;
export const FOG_VEC4S = 56;

/** The shared data (see the module comment for the layout). */
export const fogData = new Float32Array(FOG_VEC4S * 4);

/** Scale heights of the three layers (metres). */
export const FOG_HEIGHTS = [8000, 1200, 150] as const;

/** GLSL for the haze's phase function (Cornette–Shanks) with asymmetry g, as `float name(float cosAngle)`. */
export function miePhaseGlsl(name: string, g: number): string {
  const g2 = g * g;
  const k = ((3 / (8 * Math.PI)) * (1 - g2)) / (2 + g2);
  return /* glsl */ `float ${name}( float c ) { return ${k.toFixed(7)} * ( 1.0 + c * c ) / pow( max( ${(1 + g2).toFixed(5)} - ${(2 * g).toFixed(5)} * c, 1e-4 ), 1.5 ); }`;
}

/**
 * GLSL for the fog's colour in a direction, `vec3 islaFogGlow( vec3 dir )`: the sky near the
 * horizon at that bearing, a little higher for rays that climb, plus the sun's haze lobe. Needs
 * `uniform vec4 uIslaFog[ FOG_VEC4S ]` declared before it. The sky dome uses the same function
 * at and below the horizon, so what distant land and sea melt into is exactly what is drawn
 * behind them.
 */
export function fogGlowGlsl(mieG: number): string {
  return /* glsl */ `
		${miePhaseGlsl('islaFogMie', mieG)}
		vec3 islaFogGlow( vec3 dir ) {
			float a = atan( dir.x, - dir.z ) * ${(FOG_RING / (Math.PI * 2)).toFixed(6)};
			a += a < 0.0 ? ${FOG_RING}.0 : 0.0;
			int i0 = int( a ) & ${FOG_RING - 1};
			int i1 = ( i0 + 1 ) & ${FOG_RING - 1};
			float t = fract( a );
			vec3 sa = mix( uIslaFog[ i0 ].rgb, uIslaFog[ i1 ].rgb, t );
			vec3 ma = mix( uIslaFog[ ${RING_M} + i0 ].rgb, uIslaFog[ ${RING_M} + i1 ].rgb, t );
			vec4 sb = mix( uIslaFog[ ${RING_B} + i0 ], uIslaFog[ ${RING_B} + i1 ], t );
			float up = smoothstep( 0.0, 0.19, dir.y );
			return mix( sa, sb.rgb, up ) + ma * ( mix( 1.0, sb.a, up ) * islaFogMie( dot( dir, uIslaFog[ ${SUN} ].xyz ) ) );
		}
`;
}

let installed = false;

/**
 * Patch Three's shader chunks (see the module comment). Idempotent. `mieG` must be the sky
 * model's haze asymmetry so the fog's glow towards the sun matches the sky's.
 */
export function installFogChunks(mieG: number): void {
  if (installed) return;
  installed = true;
  const chunk = THREE.ShaderChunk;

  chunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	#ifdef FOG_EXP2
		varying vec3 vIslaFogDir;
	#endif
#endif
`;

  chunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	#ifdef FOG_EXP2
		// World-space vector from the camera to this vertex (the view matrix's rotation undone).
		vIslaFogDir = mvPosition.xyz * mat3( viewMatrix );
	#endif
#endif
`;

  chunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
		#define ISLA_FOG
		uniform vec4 uIslaFog[ ${FOG_VEC4S} ];
		varying vec3 vIslaFogDir;
		${fogGlowGlsl(mieG)}
		vec3 islaFog( vec3 color ) {
			vec3 toFrag = vIslaFogDir;
			float dist = length( toFrag );
			vec3 dir = toFrag / max( dist, 1e-3 );
			vec4 prm = uIslaFog[ ${PARAMS} ];
			vec3 tau;
			vec3 glow;
			if ( prm.x > 0.5 ) {
				tau = vec3( uIslaFog[ ${WATER} ].a * dist );
				glow = uIslaFog[ ${WATER} ].rgb;
			} else {
				// Optical depth of each exponential layer along the ray: density at the camera
				// times distance times ( 1 - exp( -x ) ) / x, x = height difference / scale height.
				vec3 x = clamp( toFrag.y * vec3( uIslaFog[ ${LAYERS} ].a, uIslaFog[ ${LAYERS + 1} ].a, uIslaFog[ ${LAYERS + 2} ].a ), - 40.0, 40.0 );
				x += step( abs( x ), vec3( 1e-3 ) ) * 2e-3;
				vec3 f = ( 1.0 - exp( - x ) ) / x;
				tau = ( uIslaFog[ ${LAYERS} ].rgb * f.x + uIslaFog[ ${LAYERS + 1} ].rgb * f.y + uIslaFog[ ${LAYERS + 2} ].rgb * f.z ) * dist;
				glow = islaFogGlow( dir );
			}
			vec3 through = exp( - tau ) * ( 1.0 - smoothstep( prm.z, prm.w, dist ) );
			return color * through + glow * ( 1.0 - through );
		}
		// The city's light at street level at the world point p (see the module comment). h: its
		// height above the street; up: the vertical part of its world normal; ground: 1 for the
		// street itself (terrain, roads, pavements), whose height above the street is zero
		// wherever it is; known: 1 when h is exact however far p is from the camera.
		vec3 islaStreetLightAt( vec3 p, float h, float up, float ground, float known ) {
			vec4 st = uIslaFog[ ${STREET} ];
			if ( st.r + st.g + st.b <= 0.0 ) return vec3( 0.0 );
			vec4 city = uIslaFog[ ${CITY} ];
			float area = mix( city.w, 1.0, 1.0 - smoothstep( 0.8, 1.7, length( p.xz - city.xy ) * city.z ) );
			// Nearby the ground under the camera stands for the street; beyond a few hundred
			// metres (ground unknown) every height gets a dim mean, which keeps distant towers
			// dark around their lit windows.
			float near = max( known, 1.0 - smoothstep( 350.0, 1000.0, length( p.xz - cameraPosition.xz ) ) );
			// Walls: full at the street, fading up to the fourth floor or so.
			float wall = mix( 0.22, 1.0 - 0.9 * smoothstep( 2.0, 26.0, h ), near );
			// Tops: the lamps stand 6 to 9 m tall, so a roof above them gets almost nothing, and
			// from the air the lit streets stand out between dark roofs.
			float top = mix( 0.03, 1.0 - 0.97 * smoothstep( 3.0, 10.0, h ), near );
			float height = mix( mix( wall, top, max( up, 0.0 ) ), 1.0, ground );
			// Lamps shine down and out: full on the street, less on walls, little on undersides.
			return st.rgb * ( area * height * ( 0.6 + 0.4 * up ) );
		}
		// The same for this fragment, whose view-space normal is n. Materials that are the
		// street itself define ISLA_GROUND as the share of the street's light they get, an
		// expression evaluated in main() (1 on roads and pavements, less where lamps are far).
		vec3 islaStreetLight( vec3 n ) {
			vec3 p = cameraPosition + vIslaFogDir;
			float up = dot( n, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
			#ifdef ISLA_GROUND
				return islaStreetLightAt( p, 0.0, up, 1.0, 1.0 );
			#else
				return islaStreetLightAt( p, p.y - uIslaFog[ ${STREET} ].a, up, 0.0, 0.0 );
			#endif
		}
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`;

  chunk.tonemapping_fragment = /* glsl */ `
#ifdef ISLA_FOG
	if ( fogDensity < 0.0 ) gl_FragColor.rgb = islaFog( gl_FragColor.rgb );
#endif
#if defined( TONE_MAPPING )
	gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif
`;

  // The city's light at street level joins the ambient light of every lit material.
  chunk.lights_fragment_maps = /* glsl */ `
#if defined( RE_IndirectDiffuse ) && defined( ISLA_FOG )
	#ifdef ISLA_GROUND
		if ( fogDensity < 0.0 ) irradiance += islaStreetLight( geometryNormal ) * ( ISLA_GROUND );
	#else
		if ( fogDensity < 0.0 ) irradiance += islaStreetLight( geometryNormal );
	#endif
#endif
${chunk.lights_fragment_maps}`;

  chunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = fogDensity < 0.0 ? 0.0 : 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;

  // Every built-in material copies its uniforms from ShaderLib; typed arrays are copied by
  // reference, so all of them share fogData.
  const libFog = THREE.UniformsLib.fog as Record<string, THREE.IUniform>;
  libFog.uIslaFog = { value: fogData };
  const lib = THREE.ShaderLib as Record<string, { uniforms?: Record<string, THREE.IUniform> }>;
  for (const key of Object.keys(lib)) {
    const u = lib[key]?.uniforms;
    if (u && 'fogColor' in u) u.uIslaFog = { value: fogData };
  }
}

/** The scene.fog that switches the atmosphere's fog on (see the module comment). */
export function createAtmosphereFog(): THREE.FogExp2 {
  const fog = new THREE.FogExp2(0x000000, -1);
  fog.name = 'isla-atmosphere';
  return fog;
}

/** Is `fog` the atmosphere's fog (as opposed to one of Three's own)? */
export function isAtmosphereFog(fog: THREE.Scene['fog']): boolean {
  return !!fog && (fog as THREE.FogExp2).isFogExp2 === true && (fog as THREE.FogExp2).density < 0;
}

/** What the fog needs from the sky and the air each frame. */
export interface FogInput {
  /** Horizon ring colours from the sky model (FOG_RING × rgb each). */
  ringA: Float32Array;
  ringM: Float32Array;
  ringB: Float32Array;
  /** Haze of ring B relative to ring A, per bearing. */
  ringBHaze: Float32Array;
}

export function writeFogRings(input: FogInput): void {
  for (let k = 0; k < FOG_RING; k++) {
    fogData[(RING_A + k) * 4] = input.ringA[k * 3]!;
    fogData[(RING_A + k) * 4 + 1] = input.ringA[k * 3 + 1]!;
    fogData[(RING_A + k) * 4 + 2] = input.ringA[k * 3 + 2]!;
    fogData[(RING_M + k) * 4] = input.ringM[k * 3]!;
    fogData[(RING_M + k) * 4 + 1] = input.ringM[k * 3 + 1]!;
    fogData[(RING_M + k) * 4 + 2] = input.ringM[k * 3 + 2]!;
    fogData[(RING_B + k) * 4] = input.ringB[k * 3]!;
    fogData[(RING_B + k) * 4 + 1] = input.ringB[k * 3 + 1]!;
    fogData[(RING_B + k) * 4 + 2] = input.ringB[k * 3 + 2]!;
    fogData[(RING_B + k) * 4 + 3] = input.ringBHaze[k]!;
  }
}

/**
 * The air for this frame. `beta` holds, per layer, the extinction per metre at sea level (rgb);
 * `cameraY` is the camera's height above sea level.
 */
export function writeFogLayers(beta: Float32Array, cameraY: number, sunX: number, sunY: number, sunZ: number, fadeStart: number, fadeEnd: number): void {
  for (let l = 0; l < 3; l++) {
    const h = FOG_HEIGHTS[l]!;
    const k = Math.exp(-Math.max(cameraY, -50) / h);
    fogData[(LAYERS + l) * 4] = beta[l * 3]! * k;
    fogData[(LAYERS + l) * 4 + 1] = beta[l * 3 + 1]! * k;
    fogData[(LAYERS + l) * 4 + 2] = beta[l * 3 + 2]! * k;
    fogData[(LAYERS + l) * 4 + 3] = 1 / h;
  }
  fogData[SUN * 4] = sunX;
  fogData[SUN * 4 + 1] = sunY;
  fogData[SUN * 4 + 2] = sunZ;
  fogData[PARAMS * 4 + 2] = fadeStart;
  fogData[PARAMS * 4 + 3] = fadeEnd;
}

/**
 * The city's light at street level (see the module comment): irradiance on the street (rgb,
 * 0 by day), the street's height near the camera, and the built-up area (centre, radius, and
 * the share of the light outside it).
 */
export function writeStreetLight(r: number, g: number, b: number, streetY: number, cityX: number, cityZ: number, cityRadius: number, outside: number): void {
  fogData[STREET * 4] = r;
  fogData[STREET * 4 + 1] = g;
  fogData[STREET * 4 + 2] = b;
  fogData[STREET * 4 + 3] = streetY;
  fogData[CITY * 4] = cityX;
  fogData[CITY * 4 + 1] = cityZ;
  fogData[CITY * 4 + 2] = 1 / Math.max(cityRadius, 1);
  fogData[CITY * 4 + 3] = outside;
}

/** Switch the under-water fog on (its colour and extinction per metre) or off. */
export function writeFogUnderwater(on: boolean, r = 0, g = 0, b = 0, density = 0): void {
  fogData[PARAMS * 4] = on ? 1 : 0;
  if (on) {
    fogData[WATER * 4] = r;
    fogData[WATER * 4 + 1] = g;
    fogData[WATER * 4 + 2] = b;
    fogData[WATER * 4 + 3] = density;
  }
}
