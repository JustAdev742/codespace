/**
 * The picture's tone curve: AgX with a "look".
 *
 * Three.js ships AgX in its base form, which is deliberately flat and desaturated (a starting
 * point for grading): a clear sky comes out grey-blue and a red sign salmon. AgX's own answer is
 * a look applied after its sigmoid, in its log-encoded space: a power (contrast) and a
 * saturation. This module provides that curve
 *
 *   as GLSL        toneMapGlsl(): `vec3 islaToneMap( vec3 color )`, colour already exposed,
 *                  linear sRGB in, display-linear sRGB out. The next stage's post-processing
 *                  pipeline uses it in its output pass.
 *   in Three       installToneMapping(): replaces the body of Three's CustomToneMapping shader
 *                  function, so `renderer.toneMapping = THREE.CustomToneMapping` gives every
 *                  material this curve (with renderer.toneMappingExposure, as usual)
 *   on the CPU     toneMap(): the same arithmetic for tests and tools
 *
 * Scenes that keep THREE.AgXToneMapping (the test range, the labs) are untouched.
 */
import * as THREE from 'three';

/** The look: contrast as a power in AgX's log-encoded space (1 = base AgX), and saturation (1 = base). */
export const LOOK_POWER = 1.25;
export const LOOK_SATURATION = 1.35;

/** AgX's working range in stops around middle grey, as log2 of scene values (Three's constants). */
const MIN_EV = -12.47393;
const MAX_EV = 4.026069;

// Column-major 3×3 matrices (Three's shader constants).
const TO_REC2020 = [0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.088, 0.0433, 0.0113, 0.8956];
const FROM_REC2020 = [1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187];
const INSET = [0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859];
const OUTSET = [1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405];

const mat3 = (m: number[]): string => `mat3( ${m.map((x) => x.toPrecision(16)).join(', ')} )`;

/** GLSL: `vec3 islaToneMap( vec3 color )` (see the module comment). Self-contained. */
export function toneMapGlsl(power = LOOK_POWER, saturation = LOOK_SATURATION): string {
  return /* glsl */ `
vec3 islaAgxSigmoid( vec3 x ) {
	vec3 x2 = x * x;
	vec3 x4 = x2 * x2;
	return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 islaToneMap( vec3 color ) {
	color = ${mat3(INSET)} * ( ${mat3(TO_REC2020)} * color );
	color = clamp( ( log2( max( color, 1e-10 ) ) - ( ${MIN_EV.toFixed(6)} ) ) / ${(MAX_EV - MIN_EV).toFixed(6)}, 0.0, 1.0 );
	color = islaAgxSigmoid( color );
	// The look: contrast, then saturation around the luma.
	color = pow( max( color, 0.0 ), vec3( ${power.toFixed(4)} ) );
	float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
	color = luma + ${saturation.toFixed(4)} * ( color - luma );
	color = ${mat3(OUTSET)} * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	color = ${mat3(FROM_REC2020)} * color;
	return clamp( color, 0.0, 1.0 );
}
`;
}

let installed = false;

/**
 * Make Three's CustomToneMapping this curve. Idempotent; call before the first shader is
 * compiled, then set `renderer.toneMapping = THREE.CustomToneMapping`.
 */
export function installToneMapping(): void {
  if (installed) return;
  installed = true;
  const chunk = THREE.ShaderChunk;
  const stub = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
  if (!chunk.tonemapping_pars_fragment.includes(stub)) throw new Error('[atmosphere] tonemapping_pars_fragment has changed: CustomToneMapping stub not found');
  chunk.tonemapping_pars_fragment = chunk.tonemapping_pars_fragment.replace(stub, `${toneMapGlsl()}\nvec3 CustomToneMapping( vec3 color ) { return islaToneMap( color * toneMappingExposure ); }`);
}

function mul(m: number[], r: number, g: number, b: number, out: number[]): void {
  out[0] = m[0]! * r + m[3]! * g + m[6]! * b;
  out[1] = m[1]! * r + m[4]! * g + m[7]! * b;
  out[2] = m[2]! * r + m[5]! * g + m[8]! * b;
}

function sigmoid(x: number): number {
  const x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

/** The curve on the CPU: exposed linear sRGB in, display-linear sRGB (0–1) out. */
export function toneMap(r: number, g: number, b: number, out: number[] = [0, 0, 0], power = LOOK_POWER, saturation = LOOK_SATURATION): number[] {
  mul(TO_REC2020, r, g, b, out);
  mul(INSET, out[0]!, out[1]!, out[2]!, out);
  for (let c = 0; c < 3; c++) {
    const e = Math.min(1, Math.max(0, (Math.log2(Math.max(out[c]!, 1e-10)) - MIN_EV) / (MAX_EV - MIN_EV)));
    out[c] = Math.pow(Math.max(0, sigmoid(e)), power);
  }
  const luma = 0.2126 * out[0]! + 0.7152 * out[1]! + 0.0722 * out[2]!;
  for (let c = 0; c < 3; c++) out[c] = luma + saturation * (out[c]! - luma);
  mul(OUTSET, out[0]!, out[1]!, out[2]!, out);
  for (let c = 0; c < 3; c++) out[c] = Math.pow(Math.max(0, out[c]!), 2.2);
  mul(FROM_REC2020, out[0]!, out[1]!, out[2]!, out);
  for (let c = 0; c < 3; c++) out[c] = Math.min(1, Math.max(0, out[c]!));
  return out;
}

/** sRGB transfer function: display-linear 0–1 to the encoded value 0–1. */
export function srgbEncode(x: number): number {
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}
