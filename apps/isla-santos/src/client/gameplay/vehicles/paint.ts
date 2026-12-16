/**
 * Car body material: lamps that light up and paint that can be any colour.
 *
 * Every body comes from the asset pipeline textured in one colour (the Civica cyan, the Vela
 * orange...). A street needs more than seven colours, so the body shader repaints: texels that
 * match the model's paint key (its factory colour: a hue range for the coloured cars, "bright and
 * grey" for the silver and the white one) take the new colour, shaded by how bright the texel was
 * against the key's reference, so the baked highlights, panel gaps and shading carry over. Glass,
 * trim, tyres and lamps do not match the key and stay as they are; the lamp mask (the emissive
 * map: red = headlights, green = tail lights, blue = roof bar) is excluded outright.
 *
 * Lamps are lit from four numbers (head, tail, bar red, bar blue).
 *
 * One patch serves both ways cars are drawn: a single car has its paint and lamps in uniforms
 * (VehicleVisual, one material clone per car); instanced traffic has them in per-instance
 * attributes `aPaint` and `aLamps` (the FLEET define), so sixty cars of a model are one draw.
 */
import * as THREE from 'three';

export interface PaintKey {
  /** True: the paint is a hue; false: it is a bright grey (silver, white). */
  chromatic: boolean;
  /** Hue of the factory paint, 0..1 (chromatic keys). */
  hue: number;
  /** Half-width of the hue range, 0..1. */
  hueWidth: number;
  /** Chromatic: least saturation that counts as paint. Achromatic: most. */
  sat: number;
  /** Least brightness (display value, 0..1) that counts as paint. */
  minValue: number;
  /** Brightness of the factory paint in plain light: texels this bright take the new colour as it is. */
  ref: number;
}

/**
 * Paint keys by body file, measured from the base-colour textures (hue, saturation and value
 * histograms of the paint regions in display space).
 */
export const PAINT_KEYS: Record<string, PaintKey> = {
  'halden_civica.glb': { chromatic: true, hue: 0.535, hueWidth: 0.085, sat: 0.42, minValue: 0.12, ref: 0.56 },
  'brisa_sereno.glb': { chromatic: false, hue: 0, hueWidth: 0, sat: 0.16, minValue: 0.4, ref: 0.66 },
  'vantor_ridgeback.glb': { chromatic: true, hue: 0.42, hueWidth: 0.1, sat: 0.24, minValue: 0.08, ref: 0.27 },
  'marlow_stallion_gt.glb': { chromatic: true, hue: 0.0, hueWidth: 0.06, sat: 0.5, minValue: 0.1, ref: 0.55 },
  'solano_vela.glb': { chromatic: true, hue: 0.068, hueWidth: 0.06, sat: 0.55, minValue: 0.3, ref: 0.96 },
  'atlas_courier.glb': { chromatic: false, hue: 0, hueWidth: 0, sat: 0.14, minValue: 0.58, ref: 0.9 },
};

export interface BodyUniforms {
  /** x head, y tail, z bar red, w bar blue. */
  lamps: { value: THREE.Vector4 };
  /** Linear rgb of the new paint; w = 0 keeps the factory colour. */
  paint: { value: THREE.Vector4 };
}

const PARS = /* glsl */ `
uniform vec4 uPaintKey;
uniform vec2 uPaintRef;
#ifdef FLEET
  varying vec4 vPaint;
  varying vec4 vLamps;
#else
  uniform vec4 uPaint;
  uniform vec4 uLamps;
#endif
vec3 lampMask = vec3( 0.0 );
float paintHue( vec3 c, float mx, float mn ) {
  float d = mx - mn;
  if ( d < 1e-4 ) return 0.0;
  float h = mx == c.r ? ( c.g - c.b ) / d : mx == c.g ? 2.0 + ( c.b - c.r ) / d : 4.0 + ( c.r - c.g ) / d;
  return fract( h / 6.0 );
}`;

const PAINT = /* glsl */ `
#ifdef USE_EMISSIVEMAP
  lampMask = texture2D( emissiveMap, vEmissiveMapUv ).rgb;
#endif
#ifdef USE_MAP
{
  #ifdef FLEET
    vec4 paint = vPaint;
  #else
    vec4 paint = uPaint;
  #endif
  if ( paint.a > 0.0 ) {
    // The key was measured in display space.
    vec3 c = pow( max( diffuseColor.rgb, vec3( 0.0 ) ), vec3( 0.4545 ) );
    float mx = max( c.r, max( c.g, c.b ) ), mn = min( c.r, min( c.g, c.b ) );
    float sat = mx > 1e-4 ? ( mx - mn ) / mx : 0.0;
    float m;
    if ( uPaintKey.w > 0.5 ) {
      float dh = abs( fract( paintHue( c, mx, mn ) - uPaintKey.x + 0.5 ) - 0.5 );
      m = ( 1.0 - smoothstep( uPaintKey.y * 0.75, uPaintKey.y, dh ) ) * smoothstep( uPaintKey.z * 0.6, uPaintKey.z, sat );
    } else {
      m = 1.0 - smoothstep( uPaintKey.z, uPaintKey.z * 1.7, sat );
    }
    m *= smoothstep( uPaintRef.x * 0.75, uPaintRef.x, mx );
    m *= 1.0 - clamp( 4.0 * max( lampMask.r, max( lampMask.g, lampMask.b ) ), 0.0, 1.0 );
    // Shade of the texel against plain paint, carried over to the new colour (in linear light).
    float shade = pow( clamp( mx / uPaintRef.y, 0.0, 1.6 ), 2.2 );
    diffuseColor.rgb = mix( diffuseColor.rgb, paint.rgb * shade, m * paint.a );
  }
}
#endif`;

const LAMPS = /* glsl */ `
#ifdef USE_EMISSIVEMAP
{
  #ifdef FLEET
    vec4 lamps = vLamps;
  #else
    vec4 lamps = uLamps;
  #endif
  // The lamp's own texture shows through: reflectors and LED strips light up brighter.
  float lampLum = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  float lampBlue = step( diffuseColor.r, diffuseColor.b );
  totalEmissiveRadiance = lampMask.r * lamps.x * vec3( 1.0, 0.92, 0.8 ) * ( 0.3 + 1.4 * lampLum )
    + lampMask.g * lamps.y * vec3( 1.0, 0.02, 0.01 ) * ( 0.35 + 1.3 * diffuseColor.r )
    + lampMask.b * ( ( 1.0 - lampBlue ) * lamps.z * vec3( 1.0, 0.05, 0.03 ) + lampBlue * lamps.w * vec3( 0.08, 0.24, 1.0 ) );
}
#endif`;

/**
 * A body material with lamps and repaintable paint, cloned from the model's own. `fleet` makes
 * the instanced flavour (per-instance attributes aPaint and aLamps instead of the uniforms).
 */
export function bodyMaterial(base: THREE.MeshStandardMaterial, file: string, fleet = false): { material: THREE.MeshStandardMaterial; uniforms: BodyUniforms } {
  const material = base.clone();
  const key = PAINT_KEYS[file];
  const uniforms: BodyUniforms = { lamps: { value: new THREE.Vector4() }, paint: { value: new THREE.Vector4() } };
  const uKey = { value: key ? new THREE.Vector4(key.hue, key.hueWidth, key.sat, key.chromatic ? 1 : 0) : new THREE.Vector4() };
  const uRef = { value: key ? new THREE.Vector2(key.minValue, key.ref) : new THREE.Vector2(2, 1) };
  if (fleet) material.defines = { ...material.defines, FLEET: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPaintKey = uKey;
    shader.uniforms.uPaintRef = uRef;
    if (fleet) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aPaint;\nattribute vec4 aLamps;\nvarying vec4 vPaint;\nvarying vec4 vLamps;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint = aPaint;\nvLamps = aLamps;');
    } else {
      shader.uniforms.uLamps = uniforms.lamps;
      shader.uniforms.uPaint = uniforms.paint;
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <emissivemap_pars_fragment>', `#include <emissivemap_pars_fragment>\n${PARS}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${PAINT}`)
      .replace('#include <emissivemap_fragment>', LAMPS);
  };
  // Every car of a flavour shares one program: only uniform and attribute values differ.
  material.customProgramCacheKey = () => (fleet ? 'vehicle-body-fleet-1' : 'vehicle-body-1');
  return { material, uniforms };
}

const _c = new THREE.Color();

/** Linear rgb of a CSS colour, written into a vec4 (w = 1); null clears it (factory paint). */
export function setPaint(out: THREE.Vector4, css: string | null): THREE.Vector4 {
  if (css === null) return out.set(0, 0, 0, 0);
  _c.set(css);
  return out.set(_c.r, _c.g, _c.b, 1);
}
