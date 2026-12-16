/**
 * Water: the ocean to the horizon (a camera-following plane at sea level, which also fills the
 * harbor, marina and lagoon — their beds are below 0 m) and the inland bodies at their spec
 * surface elevations (lakes, Corona Reservoir, the wetlands channel) as triangulated polygons.
 *
 * Shading (custom ShaderMaterial, Three's fog + tone mapping): animated normals from a sum of
 * directional waves (no displacement), Fresnel blend of a depth-tinted body colour with the sky
 * gradient reflection, sun glint, depth-based transparency and colour from the terrain height
 * grid (TerrainModel.h as a half-float texture), and animated foam along the shoreline.
 *
 * Underwater: when the camera is below the surface it is over, fog and background switch to a
 * dense blue-green (TempLighting.fogOverride) and the audio space becomes 'underwater'.
 */
import * as THREE from 'three';
import type { Context } from '../core/context';
import { AudioToken } from '../core/contracts';
import { Phase, type System } from '../core/engine';
import { SettingsToken, type Settings } from '../core/settings';
import type { TempLighting } from '../render/tempLighting';
import { SkyStateToken, type SkyState } from '../render/tempLighting';
import { CameraToken, SceneToken } from '../render/renderer';
import type { WorldData } from '../../shared/world/gen/world';

const UNDERWATER = new THREE.Color(0.03, 0.17, 0.2);

export class WaterSystem implements System {
  readonly name = 'water';
  readonly phase = Phase.World + 10;
  readonly group = new THREE.Group();
  readonly material: THREE.ShaderMaterial;
  readonly lakeMaterial: THREE.ShaderMaterial;
  #ocean!: THREE.Mesh;
  #camera!: THREE.PerspectiveCamera;
  #settings!: Settings;
  #sky: SkyState | null = null;
  #lighting: TempLighting | null;
  #audio: { setSpace(s: 'outdoor' | 'interior' | 'tunnel' | 'underwater'): void } | null = null;
  #under = false;
  #time = 0;
  readonly #world: WorldData;
  readonly #heightTex: THREE.DataTexture;

  constructor(world: WorldData, lighting: TempLighting | null) {
    this.#world = world;
    this.#lighting = lighting;
    this.#heightTex = heightTexture(world);
    const g = world.terrain.fine;
    const rect = new THREE.Vector4(g.x0, g.z0, (g.nx - 1) * g.cell, (g.nz - 1) * g.cell);
    // Half a texel inset so samples hit texel centres at the grid's vertices.
    const texel = new THREE.Vector2(1 / g.nx, 1 / g.nz);
    this.material = makeWaterMaterial(this.#heightTex, rect, texel, 1);
    this.lakeMaterial = makeWaterMaterial(this.#heightTex, rect, texel, 0.45);
    this.group.name = 'water';
  }

  init(ctx: Context): void {
    this.#camera = ctx.get(CameraToken);
    this.#settings = ctx.get(SettingsToken);
    this.#sky = ctx.tryGet(SkyStateToken) ?? null;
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
      const mesh = new THREE.Mesh(geo, this.lakeMaterial.clone());
      (mesh.material as THREE.ShaderMaterial).uniforms.uLevel = { value: wb.surface };
      mesh.name = `water:${wb.id}`;
      mesh.renderOrder = 10;
      this.group.add(mesh);
    }
    scene.add(this.group);
  }

  update(dt: number): void {
    this.#time += dt;
    const c = this.#camera.position;
    this.#ocean.position.set(c.x, 0, c.z);
    const hq = this.#settings.quality.waterQuality === 'high' ? 1 : 0;
    for (const child of this.group.children) {
      const u = ((child as THREE.Mesh).material as THREE.ShaderMaterial).uniforms;
      u.uTime!.value = this.#time;
      u.uHigh!.value = hq;
      if (this.#sky) {
        u.uSunDir!.value = this.#sky.sunDirection;
        u.uSunColor!.value = this.#sky.sunColor;
        u.uZenith!.value = this.#sky.zenith;
        u.uHorizon!.value = this.#sky.horizon;
      }
    }
    // Underwater?
    const level = this.#world.waterLevel(c.x, c.z);
    const under = level !== null && c.y < level - 0.05;
    if (under !== this.#under) {
      this.#under = under;
      if (this.#lighting) this.#lighting.fogOverride = under ? { color: UNDERWATER, density: 0.045 } : null;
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

function makeWaterMaterial(height: THREE.Texture, rect: THREE.Vector4, texel: THREE.Vector2, waveScale: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'water',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uHigh: { value: 1 },
        uLevel: { value: 0 },
        uWaveScale: { value: waveScale },
        uHeight: { value: height },
        uRect: { value: rect },
        uTexel: { value: texel },
        uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() },
        uSunColor: { value: new THREE.Color(1, 0.95, 0.86) },
        uZenith: { value: new THREE.Color(0.16, 0.36, 0.72) },
        uHorizon: { value: new THREE.Color(0.66, 0.77, 0.88) },
        uDeep: { value: new THREE.Color(0.012, 0.075, 0.11) },
        uShallow: { value: new THREE.Color(0.06, 0.32, 0.3) },
      },
    ]),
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
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      varying vec3 vWorld;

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

        float cosT = clamp(dot(N, V), 0.0, 1.0);
        // Capped so grazing views keep some of the water's own colour.
        float F = min(0.02 + 0.98 * pow(1.0 - cosT, 5.0), 0.78);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        vec3 sky = mix(uHorizon, uZenith, pow(R.y, 0.6));
        vec3 body = mix(uShallow, uDeep, 1.0 - exp(-depth * 0.16));
        // Light scattered in the body (brighter where the sun is high).
        body *= 0.75 + 0.5 * max(uSunDir.y, 0.0);
        vec3 col = mix(body, sky * 0.9, F);
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), mix(900.0, 300.0, fade)) * mix(4.0, 0.6, fade);
        col += uSunColor * spec;

        // Shoreline foam: a band where the water gets shallow, broken up and pulsing.
        float n = vnoise(p.xz * 0.35 + vec2(t * 0.2, -t * 0.13)) * 0.6 + vnoise(p.xz * 1.3 - t * 0.3) * 0.4;
        float band = 1.0 - smoothstep(0.0, 0.9 + 0.6 * n, depth);
        float pulse = 0.55 + 0.45 * sin(t * 1.4 - depth * 5.0 + n * 3.0);
        float foam = clamp(band * pulse * smoothstep(0.25, 0.6, n + band * 0.4), 0.0, 1.0);
        col = mix(col, vec3(0.92, 0.95, 0.95), foam * 0.85);

        // The ocean disc's rim melts into the horizon colour (seen from altitude).
        col = mix(col, uHorizon, smoothstep(13000.0, 22500.0, length(p.xz - cameraPosition.xz)));
        float alpha = clamp(0.35 + depth * 0.35 + F * 0.6, 0.0, 1.0);
        alpha = max(alpha, foam);
        if (!gl_FrontFacing) { col = mix(uShallow * 0.6, sky * 0.5, F); alpha = 0.9; }
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}
