/**
 * Water: the ocean to the horizon (a camera-following plane at sea level, which also fills the
 * harbor, marina and lagoon — their beds are below 0 m) and the inland bodies at their spec
 * surface elevations (lakes, Corona Reservoir, the wetlands channel) as triangulated polygons.
 *
 * Shading (custom ShaderMaterial): animated normals from a sum of directional waves (no
 * displacement), a Fresnel blend of a depth-tinted body colour with the reflection of the sky,
 * the glitter of the sun or the moon, depth-based transparency and colour from the terrain
 * height grid (TerrainModel.h as a half-float texture), and animated foam along the shoreline.
 *
 * Light comes from the atmosphere (render/atmosphere): the reflection samples the same sky
 * lookup table as the dome (islaSky, with the clouds on high water quality), the body and the
 * foam are lit by the light reaching level ground, the glitter by the sun or the moon, and the
 * material uses the same aerial-perspective fog as every other material (Three's fog chunks,
 * patched by the atmosphere), so the sea melts into the sky at the horizon.
 *
 * Underwater: when the camera is below the surface it is over, the atmosphere's fog switches to
 * a dense blue-green (AtmosphereApi.setUnderwater) and the audio space becomes 'underwater'.
 */
import * as THREE from 'three';
import type { Context } from '../core/context';
import { AudioToken } from '../core/contracts';
import { Phase, type System } from '../core/engine';
import { SettingsToken, type Settings } from '../core/settings';
import type { AtmosphereApi } from '../render/atmosphere';
import { CameraToken, SceneToken } from '../render/renderer';
import type { WorldData } from '../../shared/world/gen/world';

/** The water's colour in the distance when seen from below the surface (as a reflectance), and its extinction per metre. */
const UNDERWATER = new THREE.Color(0.03, 0.17, 0.2);
const UNDERWATER_DENSITY = 0.045;

/** Where the ocean disc's centre sits relative to the camera (metres): see update(). */
const OCEAN_OFFSET_X = 3.7;
const OCEAN_OFFSET_Z = 2.3;

export class WaterSystem implements System {
  readonly name = 'water';
  readonly phase = Phase.World + 10;
  readonly group = new THREE.Group();
  readonly material: THREE.ShaderMaterial;
  #ocean!: THREE.Mesh;
  #camera!: THREE.PerspectiveCamera;
  #settings!: Settings;
  #audio: { setSpace(s: 'outdoor' | 'interior' | 'tunnel' | 'underwater'): void } | null = null;
  #under = false;
  #time = 0;
  readonly #world: WorldData;
  readonly #atmosphere: AtmosphereApi;
  readonly #heightTex: THREE.DataTexture;
  readonly #rect: THREE.Vector4;
  readonly #texel: THREE.Vector2;

  constructor(world: WorldData, atmosphere: AtmosphereApi) {
    this.#world = world;
    this.#atmosphere = atmosphere;
    this.#heightTex = heightTexture(world);
    const g = world.terrain.fine;
    this.#rect = new THREE.Vector4(g.x0, g.z0, (g.nx - 1) * g.cell, (g.nz - 1) * g.cell);
    // Half a texel inset so samples hit texel centres at the grid's vertices.
    this.#texel = new THREE.Vector2(1 / g.nx, 1 / g.nz);
    this.material = makeWaterMaterial(atmosphere, this.#heightTex, this.#rect, this.#texel, 1, 0);
    this.group.name = 'water';
  }

  init(ctx: Context): void {
    this.#camera = ctx.get(CameraToken);
    this.#settings = ctx.get(SettingsToken);
    this.#audio = ctx.tryGet(AudioToken) ?? null;
    const scene = ctx.get(SceneToken);
    // Ocean: a disc under the camera reaching past the far plane's horizon.
    const ocean = new THREE.Mesh(new THREE.CircleGeometry(23000, 64).rotateX(-Math.PI / 2), this.material);
    ocean.name = 'ocean';
    ocean.frustumCulled = false;
    ocean.renderOrder = 10;
    this.#ocean = ocean;
    this.group.add(ocean);
    for (const wb of this.#world.spec.waterBodies) {
      if (wb.surface <= 0.05) continue;
      const contour = wb.polygon.map(([x, z]) => new THREE.Vector2(x, z));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const pos = new Float32Array(contour.length * 3);
      contour.forEach((p, i) => pos.set([p.x, wb.surface, p.y], i * 3));
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const idx: number[] = [];
      for (const t of tris) idx.push(t[0]!, t[2]!, t[1]!);
      geo.setIndex(idx);
      geo.computeBoundingSphere();
      // One material per body (its own surface level). Built, not cloned: a clone would copy the
      // sky's shared uniforms and stop following them.
      const mesh = new THREE.Mesh(geo, makeWaterMaterial(this.#atmosphere, this.#heightTex, this.#rect, this.#texel, 0.45, wb.surface));
      mesh.name = `water:${wb.id}`;
      mesh.renderOrder = 10;
      this.group.add(mesh);
    }
    scene.add(this.group);
  }

  update(dt: number): void {
    this.#time += dt;
    const c = this.#camera.position;
    // The disc is a fan of triangles around its centre. Directly under a level camera that
    // centre lies in the camera's own plane (clip w = 0), and a software rasteriser then draws
    // the whole fan over the picture: so the centre sits a few metres to one side.
    this.#ocean.position.set(c.x + OCEAN_OFFSET_X, 0, c.z + OCEAN_OFFSET_Z);
    const hq = this.#settings.quality.waterQuality === 'high' ? 1 : 0;
    for (const child of this.group.children) {
      const u = ((child as THREE.Mesh).material as THREE.ShaderMaterial).uniforms;
      u.uTime!.value = this.#time;
      u.uHigh!.value = hq;
    }
    // Underwater?
    const level = this.#world.waterLevel(c.x, c.z);
    const under = level !== null && c.y < level - 0.05;
    if (under !== this.#under) {
      this.#under = under;
      this.#atmosphere.setUnderwater(under ? UNDERWATER : null, UNDERWATER_DENSITY);
      this.#audio?.setSpace(under ? 'underwater' : 'outdoor');
    }
  }

  get underwater(): boolean {
    return this.#under;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const child of this.group.children) {
      const m = child as THREE.Mesh;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.#heightTex.dispose();
    if (this.#under) this.#atmosphere.setUnderwater(null);
  }
}

/** The terrain macro height grid as a half-float texture (depth colour, foam). */
function heightTexture(world: WorldData): THREE.DataTexture {
  const g = world.terrain.fine;
  const h = world.terrain.h;
  const data = new Uint16Array(h.length);
  for (let i = 0; i < h.length; i++) data[i] = THREE.DataUtils.toHalfFloat(h[i]!);
  const tex = new THREE.DataTexture(data, g.nx, g.nz, THREE.RedFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function makeWaterMaterial(atmosphere: AtmosphereApi, height: THREE.Texture, rect: THREE.Vector4, texel: THREE.Vector2, waveScale: number, level: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'water',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: {
      // Three's fog uniforms (with the atmosphere's shared fog data), this material's own, and
      // the sky's: the very uniform objects the atmosphere writes each frame.
      ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      uTime: { value: 0 },
      uHigh: { value: 1 },
      uLevel: { value: level },
      uWaveScale: { value: waveScale },
      uHeight: { value: height },
      uRect: { value: rect },
      uTexel: { value: texel },
      // Reflectance of deep and of shallow water (lit by the light on level ground).
      uDeep: { value: new THREE.Color(0.012, 0.075, 0.11) },
      uShallow: { value: new THREE.Color(0.06, 0.32, 0.3) },
      ...atmosphere.skyUniforms,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform float uHigh;
      uniform float uLevel;
      uniform float uWaveScale;
      uniform sampler2D uHeight;
      uniform vec4 uRect;
      uniform vec2 uTexel;
      uniform vec3 uKeyDir;
      uniform vec3 uKeyLight;
      uniform vec3 uGroundLight;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      varying vec3 vWorld;
      ${atmosphere.skyGlsl}
      ${atmosphere.cloudGlsl}

      vec2 wave(vec2 p, vec2 d, float L, float A, float t) {
        float k = 6.2831853 / L;
        float c = sqrt(9.81 / k);
        float ph = k * (dot(d, p) - c * t);
        return d * (A * k * cos(ph));
      }
      float h21(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
      }

      void main() {
        vec3 p = vWorld;
        vec3 toCam = cameraPosition - p;
        float dist = length(toCam);
        vec3 V = toCam / dist;
        float t = uTime;
        vec2 g = vec2(0.0);
        g += wave(p.xz, normalize(vec2(0.82, 0.57)), 47.0, 0.42, t);
        g += wave(p.xz, normalize(vec2(-0.38, 0.92)), 23.0, 0.2, t);
        g += wave(p.xz, normalize(vec2(0.96, -0.28)), 11.0, 0.085, t);
        if (uHigh > 0.5) {
          g += wave(p.xz, normalize(vec2(-0.71, -0.7)), 5.3, 0.04, t);
          g += wave(p.xz, normalize(vec2(0.15, -0.99)), 2.7, 0.017, t);
          g += wave(p.xz, normalize(vec2(0.6, 0.8)), 1.45, 0.008, t);
        }
        g *= uWaveScale;
        // Fade fine normals with distance (no shimmer), keep long swell.
        float fade = smoothstep(150.0, 3500.0, dist);
        g *= mix(1.0, 0.35, fade);
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
        if (!gl_FrontFacing) N = -N;

        // Terrain below (macro height grid) → depth.
        vec2 uv = (p.xz - uRect.xy) / uRect.zw;
        uv = uv * (1.0 - uTexel) + 0.5 * uTexel;
        float ground = texture2D(uHeight, uv).r;
        bool inside = uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0;
        float depth = inside ? max(uLevel - ground, 0.0) : 200.0;
        // The sea-level plane spans the whole island: drop it wherever the ground is clearly
        // above the surface instead of trusting the depth test (precision at altitude).
        if (inside && ground > uLevel + 1.5) discard;

        // Light on the water: what reaches level ground, as the radiance of a white surface.
        vec3 light = uGroundLight * 0.31830989;

        float cosT = clamp(dot(N, V), 0.0, 1.0);
        // Capped so grazing views keep some of the water's own colour.
        float F = min(0.02 + 0.98 * pow(1.0 - cosT, 5.0), 0.78);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        // The sky in the mirror direction, from the same table as the dome.
        vec3 sky = islaSky(R);
        if (uHigh > 0.5) sky = islaClouds(R, sky, cameraPosition);
        vec3 body = mix(uShallow, uDeep, 1.0 - exp(-depth * 0.16)) * light;
        vec3 col = mix(body, sky * 0.9, F);
        // Glitter of the sun or the moon.
        vec3 H = normalize(uKeyDir + V);
        float spec = pow(max(dot(N, H), 0.0), mix(900.0, 300.0, fade)) * mix(4.0, 0.6, fade);
        col += uKeyLight * (spec * 0.31830989 * smoothstep(-0.02, 0.06, uKeyDir.y));

        // Shoreline foam: a band where the water gets shallow, broken up and pulsing.
        float n = vnoise(p.xz * 0.35 + vec2(t * 0.2, -t * 0.13)) * 0.6 + vnoise(p.xz * 1.3 - t * 0.3) * 0.4;
        float band = 1.0 - smoothstep(0.0, 0.9 + 0.6 * n, depth);
        float pulse = 0.55 + 0.45 * sin(t * 1.4 - depth * 5.0 + n * 3.0);
        float foam = clamp(band * pulse * smoothstep(0.25, 0.6, n + band * 0.4), 0.0, 1.0);
        col = mix(col, vec3(0.86, 0.9, 0.9) * light, foam * 0.85);

        float alpha = clamp(0.35 + depth * 0.35 + F * 0.6, 0.0, 1.0);
        alpha = max(alpha, foam);
        if (!gl_FrontFacing) { col = mix(uShallow * light * 0.6, sky * 0.5, F); alpha = 0.9; }
        gl_FragColor = vec4(col, alpha);
        // Aerial perspective, then tone mapping (the atmosphere's fog lives in this chunk).
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}
