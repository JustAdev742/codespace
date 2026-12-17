import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { installFogChunks } from '../../render/atmosphere/fog';
import { createGroundMaterials, type FarMask, type OverlayInfo } from './groundMaterials';
import type { GroundTextures } from './groundTextures';

/** Stand-ins: the materials only store the textures until a program is compiled. */
const tex = { diffuse: {}, normal: {}, scale: [], rough: [], tint: [], mean: [], fade: [] } as unknown as GroundTextures;
const mask = { texture: {}, originCx: 0, originCz: 0, width: 1, height: 1 } as unknown as FarMask;
const overlay = { texture: {}, x0: 0, z0: 0, sizeX: 1, sizeZ: 1 } as unknown as OverlayInfo;

function fragment(m: THREE.Material): string {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, defines: {} };
  m.onBeforeCompile(shader as never, null as never);
  return shader.fragmentShader;
}

describe('ground materials and the city light at street level', () => {
  const m = createGroundMaterials(tex, mask, overlay, new THREE.MeshStandardMaterial());

  it('marks the street itself, with the share of the light each surface gets', () => {
    expect(m.road.defines?.ISLA_GROUND).toBe('1.0');
    expect(m.walk.defines?.ISLA_GROUND).toBe('1.000');
    expect(Number(m.ballast.defines?.ISLA_GROUND)).toBeGreaterThan(0);
    expect(Number(m.ballast.defines?.ISLA_GROUND)).toBeLessThan(1);
    for (const t of [m.terrain, m.terrainOverlay, m.far]) expect(t.defines?.ISLA_GROUND).toBe('gStreetLit');
    // Bridges' parapets and undersides and tunnels are not the street: their height decides.
    for (const s of [m.struct, m.tube, m.steel]) expect(s.defines?.ISLA_GROUND).toBeUndefined();
  });

  it('gives open ground a little of the light and painted roads and pavements all of it', () => {
    const near = fragment(m.terrain);
    const far = fragment(m.far);
    for (const f of [near, far]) {
      const decl = f.indexOf('float gStreetLit =');
      expect(decl).toBeGreaterThan(0);
      // Declared in main() before the lights read it (lights_fragment_maps comes after map_fragment).
      expect(decl).toBeLessThan(f.indexOf('#include <lights_fragment_maps>'));
      const share = Number(/float gStreetLit = ([\d.]+);/.exec(f)?.[1]);
      expect(share).toBeGreaterThan(0);
      expect(share).toBeLessThan(0.5);
    }
    // The overlay (roads and pavements painted on the far terrain) raises it to 1 there.
    expect(far).toContain('gStreetLit = mix(gStreetLit, 1.0, max(ov.r, ov.g));');
  });

  it('applies the share where the city light joins the ambient light', () => {
    installFogChunks(0.76);
    const chunk = THREE.ShaderChunk.lights_fragment_maps;
    expect(chunk).toContain('islaStreetLight( geometryNormal ) * ( ISLA_GROUND )');
    expect(THREE.ShaderChunk.fog_pars_fragment).toContain('vec3 islaStreetLightAt( vec3 p, float h, float up, float ground, float known )');
  });
});
