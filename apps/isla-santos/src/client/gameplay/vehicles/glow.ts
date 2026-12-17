/**
 * Lamp glows: the soft halo around lit headlamps, tail lamps and light bars, for every car in
 * one draw call. Cars add their lit lamps each frame (world position, colour times strength,
 * size in metres); the points are drawn additively, sized with distance like the lamp itself,
 * and hidden behind whatever stands in front of the lamp.
 *
 * Turn indicators are halos only (the body textures have no indicator lamps to light): amber,
 * at the corners of the car, flashing in step with blinkOn().
 */
import * as THREE from 'three';

const vertexShader = /* glsl */ `
attribute vec3 glow;
attribute float size;
varying vec3 vGlow;
uniform float uScale;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min( 512.0, size * uScale / max( 0.1, -mv.z ) );
  vGlow = glow;
}`;

const fragmentShader = /* glsl */ `
varying vec3 vGlow;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot( d, d ) * 4.0;
  if ( r2 > 1.0 ) discard;
  float halo = exp( -r2 * 9.0 ) * ( 1.0 - r2 );
  float core = exp( -r2 * 90.0 );
  gl_FragColor = vec4( vGlow * ( 0.6 * halo + 2.0 * core ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Colour times strength of a turn indicator's halo. */
export const INDICATOR_COLOR: readonly [number, number, number] = [1.5, 0.62, 0.04];

/** Is an indicator lit at time t (s)? 1.5 flashes a second, on for a little over half of each. */
export function blinkOn(t: number): boolean {
  return (t * 1.5) % 1 < 0.55;
}

export class LampGlow {
  readonly points: THREE.Points;
  readonly #pos: Float32Array;
  readonly #col: Float32Array;
  readonly #size: Float32Array;
  readonly #geo = new THREE.BufferGeometry();
  readonly #mat: THREE.ShaderMaterial;
  #n = 0;

  constructor(readonly capacity = 1024) {
    this.#pos = new Float32Array(capacity * 3);
    this.#col = new Float32Array(capacity * 3);
    this.#size = new Float32Array(capacity);
    this.#geo.setAttribute('position', new THREE.BufferAttribute(this.#pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.#geo.setAttribute('glow', new THREE.BufferAttribute(this.#col, 3).setUsage(THREE.DynamicDrawUsage));
    this.#geo.setAttribute('size', new THREE.BufferAttribute(this.#size, 1).setUsage(THREE.DynamicDrawUsage));
    this.#geo.setDrawRange(0, 0);
    this.#mat = new THREE.ShaderMaterial({
      name: 'lamp-glow', vertexShader, fragmentShader,
      uniforms: { uScale: { value: 600 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.#geo, this.#mat);
    this.points.name = 'lamp-glow';
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  /** Pixels per metre at 1 m from the camera (viewport height and vertical field of view). */
  setView(heightPx: number, fovDeg: number): void {
    this.#mat.uniforms.uScale!.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  begin(): void {
    this.#n = 0;
  }

  add(x: number, y: number, z: number, r: number, g: number, b: number, size: number): void {
    if (this.#n >= this.capacity) return;
    const i = this.#n++;
    this.#pos[i * 3] = x; this.#pos[i * 3 + 1] = y; this.#pos[i * 3 + 2] = z;
    this.#col[i * 3] = r; this.#col[i * 3 + 1] = g; this.#col[i * 3 + 2] = b;
    this.#size[i] = size;
  }

  end(): void {
    const n = this.#n;
    this.#geo.setDrawRange(0, n);
    for (const name of ['position', 'glow', 'size'] as const) {
      const a = this.#geo.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.#geo.dispose();
    this.#mat.dispose();
  }
}
