/**
 * scene.environment from the current sky: what glass, car paint and wet ground reflect, and
 * the ambient light of every standard material.
 *
 * Three.js r187 expects a prefiltered cube map: mip level 0 is a mirror, the last level holds
 * the cosine-weighted average (diffuse light), the levels between are blurred for increasing
 * roughness (roughness = 1 − sqrt(1 − level / last level)). Its PMREMGenerator builds one at
 * 256 pixels a face with 256 samples per pixel, far too slow to follow a moving sun. The sky is
 * smooth, so a small cube does: this module renders the sky (table, clouds, a ground half) into
 * a 64-pixel cube and filters it into the same layout with a handful of samples, a few draw
 * calls per frame, in place: the texture object never changes, so no shader is recompiled.
 *
 * A refresh takes STEPS frames (two for the six faces of the sky, one per filtered level).
 */
import * as THREE from 'three';
import { skyCloudsGlsl, skyCommonGlsl, type SkyUniforms } from './skyShader';

/** Samples of the GGX lobe for the one sharp filtered level. */
const GGX_SAMPLES = 24;
/** Face size of the source mip the rough levels integrate over. */
const INTEGRATION_SIZE = 8;

export class SkyEnvironment {
  /** The prefiltered cube map (assign to scene.environment once). */
  readonly texture: THREE.CubeTexture;
  /** Radiance of the ground half and a constant added everywhere (set before a refresh). */
  readonly ground = new THREE.Vector3(0.1, 0.1, 0.1);
  readonly fill = new THREE.Vector3();
  /** Where the clouds are seen from. */
  readonly camera = new THREE.Vector3();
  /** CPU milliseconds of the last complete refresh (all steps), and how many were done. */
  lastMs = 0;
  refreshes = 0;

  readonly #renderer: THREE.WebGLRenderer;
  readonly #source: THREE.WebGLCubeRenderTarget;
  readonly #target: THREE.WebGLCubeRenderTarget;
  readonly #box: THREE.Mesh;
  readonly #cameras: THREE.PerspectiveCamera[];
  readonly #sky: THREE.ShaderMaterial;
  readonly #copy: THREE.ShaderMaterial;
  readonly #ggx: THREE.ShaderMaterial;
  readonly #integrate: THREE.ShaderMaterial;
  readonly #levels: number;
  #step = -1;
  #ms = 0;

  constructor(renderer: THREE.WebGLRenderer, uniforms: SkyUniforms, mieG: number, readonly size = 64) {
    this.#renderer = renderer;
    const options = { type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter } as const;
    this.#source = new THREE.WebGLCubeRenderTarget(size, { ...options, generateMipmaps: true });
    this.#source.texture.name = 'sky-env-source';
    this.#target = new THREE.WebGLCubeRenderTarget(size, { ...options, generateMipmaps: false });
    // Levels down to 8 pixels a face, like Three's own PMREM.
    this.#levels = Math.log2(size) - 3 + 1;
    for (let lod = 0; lod < this.#levels; lod++) this.#target.texture.mipmaps.push({ width: size >> lod, height: size >> lod } as never);
    this.#target.texture.name = 'sky-env';
    this.#target.texture.isPMREMTexture = true;
    this.texture = this.#target.texture;

    const cube = new THREE.CubeCamera(1, 10, this.#source);
    cube.coordinateSystem = renderer.coordinateSystem;
    cube.updateCoordinateSystem();
    this.#cameras = cube.children as THREE.PerspectiveCamera[];
    this.#box = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5));
    this.#box.frustumCulled = false;

    const base = { vertexShader: THREE.ShaderChunk.cube_vert, side: THREE.BackSide, blending: THREE.NoBlending, depthTest: false, depthWrite: false, toneMapped: false, fog: false } as const;
    this.#sky = new THREE.ShaderMaterial({
      ...base,
      name: 'sky-env-sky',
      uniforms: { ...uniforms, uEnvGround: { value: this.ground }, uEnvFill: { value: this.fill }, uEnvCamera: { value: this.camera } },
      fragmentShader: /* glsl */ `
        varying vec3 vWorldDirection;
        uniform vec3 uEnvGround;
        uniform vec3 uEnvFill;
        uniform vec3 uEnvCamera;
        ${skyCommonGlsl(mieG)}
        ${skyCloudsGlsl(0)}
        void main() {
          vec3 dir = normalize( vWorldDirection );
          vec3 col = islaClouds( dir, islaSky( dir ), uEnvCamera );
          // The lower half is the ground: what lights the underside of things.
          col = mix( col, uEnvGround, smoothstep( 0.03, - 0.14, dir.y ) );
          gl_FragColor = vec4( col + uEnvFill, 1.0 );
        }`,
    });
    this.#copy = new THREE.ShaderMaterial({
      ...base,
      name: 'sky-env-copy',
      uniforms: { envMap: { value: this.#source.texture } },
      fragmentShader: /* glsl */ `
        varying vec3 vWorldDirection;
        uniform samplerCube envMap;
        void main() {
          gl_FragColor = vec4( textureLod( envMap, normalize( vWorldDirection ), 0.0 ).rgb, 1.0 );
        }`,
    });
    // After Three's PMREMGenerator (GGX importance sampling with V = N), with fewer samples.
    this.#ggx = new THREE.ShaderMaterial({
      ...base,
      name: 'sky-env-ggx',
      uniforms: { envMap: { value: this.#source.texture }, roughness: { value: 0 }, lodBias: { value: 0 } },
      fragmentShader: /* glsl */ `
        #define GGX_SAMPLES ${GGX_SAMPLES}u
        varying vec3 vWorldDirection;
        uniform samplerCube envMap;
        uniform float roughness;
        uniform float lodBias;
        float radicalInverse( uint bits ) {
          bits = ( bits << 16u ) | ( bits >> 16u );
          bits = ( ( bits & 0x55555555u ) << 1u ) | ( ( bits & 0xAAAAAAAAu ) >> 1u );
          bits = ( ( bits & 0x33333333u ) << 2u ) | ( ( bits & 0xCCCCCCCCu ) >> 2u );
          bits = ( ( bits & 0x0F0F0F0Fu ) << 4u ) | ( ( bits & 0xF0F0F0F0u ) >> 4u );
          bits = ( ( bits & 0x00FF00FFu ) << 8u ) | ( ( bits & 0xFF00FF00u ) >> 8u );
          return float( bits ) * 2.3283064365386963e-10;
        }
        void main() {
          vec3 N = normalize( vWorldDirection );
          float alpha = roughness * roughness;
          float alpha2 = alpha * alpha;
          vec3 up = abs( N.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
          vec3 tangent = normalize( cross( up, N ) );
          vec3 bitangent = cross( N, tangent );
          vec3 sum = vec3( 0.0 );
          float weight = 0.0;
          for ( uint i = 0u; i < GGX_SAMPLES; i ++ ) {
            vec2 Xi = vec2( ( float( i ) + 0.5 ) / float( GGX_SAMPLES ), radicalInverse( i ) );
            float invQ = 1.0 / ( 1.0 - Xi.x + alpha2 * Xi.x );
            float NdotL = ( 1.0 - Xi.x - alpha2 * Xi.x ) * invQ;
            if ( NdotL > 0.0 ) {
              float phi = 6.283185307 * Xi.y;
              float sinTheta = 2.0 * alpha * sqrt( Xi.x * ( 1.0 - Xi.x ) ) * invQ;
              vec3 L = N * NdotL + ( tangent * cos( phi ) + bitangent * sin( phi ) ) * sinTheta;
              float lod = max( log2( alpha2 * invQ ) + lodBias, 0.0 );
              sum += textureLod( envMap, L, lod ).rgb * NdotL;
              weight += NdotL;
            }
          }
          gl_FragColor = vec4( sum / weight, 1.0 );
        }`,
    });
    // The rough levels: every texel of a small mip of the source, weighted by the GGX lobe.
    this.#integrate = new THREE.ShaderMaterial({
      ...base,
      name: 'sky-env-integrate',
      uniforms: { envMap: { value: this.#source.texture }, roughness: { value: 1 }, sourceLod: { value: Math.log2(size / INTEGRATION_SIZE) }, sourceSize: { value: INTEGRATION_SIZE } },
      fragmentShader: /* glsl */ `
        varying vec3 vWorldDirection;
        uniform samplerCube envMap;
        uniform float roughness;
        uniform float sourceLod;
        uniform int sourceSize;
        void main() {
          vec3 N = normalize( vWorldDirection );
          float alpha = roughness * roughness;
          float alpha2 = alpha * alpha;
          float texelSize = 2.0 / float( sourceSize );
          vec3 sum = vec3( 0.0 );
          float total = 0.0;
          for ( int face = 0; face < 3; face ++ ) {
            for ( int y = 0; y < sourceSize; y ++ ) {
              for ( int x = 0; x < sourceSize; x ++ ) {
                vec2 uv = ( vec2( x, y ) + 0.5 ) * texelSize - 1.0;
                vec3 texel = face == 0 ? vec3( 1.0, uv ) : ( face == 1 ? vec3( uv.x, 1.0, uv.y ) : vec3( uv, 1.0 ) );
                float invDistance = inversesqrt( 1.0 + dot( uv, uv ) );
                float NdotL = dot( N, texel );
                texel *= NdotL < 0.0 ? - 1.0 : 1.0;
                NdotL = abs( NdotL ) * invDistance;
                float d = 1.0 + alpha2 + ( alpha2 - 1.0 ) * NdotL;
                float w = NdotL * invDistance * invDistance * invDistance / ( d * d );
                sum += textureLod( envMap, texel, sourceLod ).rgb * w;
                total += w;
              }
            }
          }
          gl_FragColor = vec4( sum / total, 1.0 );
        }`,
    });
  }

  /** Frames a refresh is spread over. */
  get steps(): number {
    return 2 + this.#levels;
  }

  get busy(): boolean {
    return this.#step >= 0;
  }

  /** Start a refresh (no effect while one is running). */
  request(): void {
    if (this.#step < 0) {
      this.#step = 0;
      this.#ms = 0;
    }
  }

  /**
   * Do one step of the running refresh, or all remaining steps when `finish` is set.
   * Returns true when a refresh was completed by this call.
   */
  work(finish = false): boolean {
    if (this.#step < 0) return false;
    const t0 = performance.now();
    do {
      this.#doStep(this.#step);
      this.#step++;
    } while (finish && this.#step < this.steps);
    this.#ms += performance.now() - t0;
    if (this.#step >= this.steps) {
      this.#step = -1;
      this.lastMs = this.#ms;
      this.refreshes++;
      return true;
    }
    return false;
  }

  #doStep(step: number): void {
    const last = this.#levels - 1;
    if (step === 0) this.#render(this.#source, 0, this.#sky, 0, 3);
    else if (step === 1) this.#render(this.#source, 0, this.#sky, 3, 6);
    else if (step === 2) this.#render(this.#target, 0, this.#copy, 0, 6);
    else {
      const lod = step - 2;
      const roughness = 1 - Math.sqrt(1 - lod / last);
      if (lod === 1 && last > 1) {
        // Match the source mip to the solid angle of a sample (see Three's PMREMGenerator).
        this.#ggx.uniforms.roughness!.value = roughness;
        this.#ggx.uniforms.lodBias!.value = Math.log2(this.size) + 0.5 * Math.log2(6 / (GGX_SAMPLES * Math.pow(roughness, 4))) + 0.5;
        this.#render(this.#target, lod, this.#ggx, 0, 6);
      } else {
        this.#integrate.uniforms.roughness!.value = roughness;
        this.#render(this.#target, lod, this.#integrate, 0, 6);
      }
    }
  }

  #render(target: THREE.WebGLCubeRenderTarget, lod: number, material: THREE.ShaderMaterial, from: number, to: number): void {
    const r = this.#renderer;
    const prevTarget = r.getRenderTarget(), prevFace = r.getActiveCubeFace(), prevMip = r.getActiveMipmapLevel();
    const prevXr = r.xr.enabled;
    r.xr.enabled = false;
    this.#box.material = material;
    const size = target.width >> lod;
    // The renderer uses the target's viewport as it is, also for a mip level.
    target.viewport.set(0, 0, size, size);
    const auto = target.texture.mipmapsAutoUpdate;
    for (let face = from; face < to; face++) {
      // Mipmaps of the source are generated once, when its last face has been drawn.
      target.texture.mipmapsAutoUpdate = face === 5;
      r.setRenderTarget(target, face, lod);
      r.render(this.#box, this.#cameras[face]!);
    }
    target.texture.mipmapsAutoUpdate = auto;
    target.viewport.set(0, 0, target.width, target.height);
    r.setRenderTarget(prevTarget, prevFace, prevMip);
    r.xr.enabled = prevXr;
  }

  dispose(): void {
    this.#source.dispose();
    this.#target.dispose();
    this.#box.geometry.dispose();
    this.#sky.dispose();
    this.#copy.dispose();
    this.#ggx.dispose();
    this.#integrate.dispose();
  }
}
