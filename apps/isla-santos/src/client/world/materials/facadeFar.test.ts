import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FAR_ORIGIN } from '../build/farCityBuild';
import { createFarFacadeMaterial, farBoxGeometry, farVertexEdits, MASK_BUILDINGS, MASK_GROUND } from './facadeFar';
import { createFacadeMaterial } from './facadeMaterial';
import type { FacadeTextures } from './facadeTextures';
import type { FarMask } from './groundMaterials';
import type { InteriorAtlas } from './interiorAtlas';

/** Stand-ins: the material only stores the textures until a program is compiled. */
function facade(): ReturnType<typeof createFacadeMaterial> {
  const tex = { diffuse: {}, normal: {}, styles: {}, scale: [], rough: [], metal: [], mean: [] } as unknown as FacadeTextures;
  return createFacadeMaterial(tex, {} as THREE.Texture, { texture: {}, table: {} } as unknown as InteriorAtlas);
}

function compile(m: THREE.Material): { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> } {
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader, defines: {} };
  m.onBeforeCompile(shader as never, null as never);
  return shader;
}

const mask = { texture: { image: { data: new Uint8Array(4) } }, originCx: FAR_ORIGIN.cx, originCz: FAR_ORIGIN.cz, width: 2, height: 2 } as unknown as FarMask;

describe('far facade material', () => {
  it('writes every varying the facade declares, from the instance data alone', () => {
    const base = facade();
    const near = compile(base);
    const far = compile(createFarFacadeMaterial(facade, base, mask));
    // What the facade's vertex stage hands to its fragment stage.
    const varyings = [...near.vertexShader.matchAll(/varying\s+\w+\s+(vF\w+|vTint)\s*;/g)].map((m) => m[1]!);
    expect(varyings.length).toBeGreaterThanOrEqual(6);
    const main = far.vertexShader.slice(far.vertexShader.indexOf('void main()'));
    for (const v of varyings) expect(main, `far vertex stage must write ${v}`).toMatch(new RegExp(`\\b${v}\\s*=`));
    // No read of the mesh attributes the far boxes do not have.
    expect(far.vertexShader).not.toMatch(/\battribute\s+\w+\s+(fa|fb|fc|tint)\s*;/);
    expect(main).not.toMatch(/=\s*(fa|fb|tint)\s*;/);
    expect(main).not.toMatch(/\bfc\.[xyzw]/);
    // The fragment stage is the facade's own.
    expect(far.fragmentShader).toBe(near.fragmentShader);
    expect(far.uniforms.uFarCells).toBeDefined();
    // The projection comes after the far position is in place, the hide after the projection.
    expect(main.indexOf('transformed = fFarPos')).toBeLessThan(main.indexOf('#include <project_vertex>'));
    expect(main.indexOf('fFarHide) gl_Position')).toBeGreaterThan(main.indexOf('#include <project_vertex>'));
    for (const [find] of farVertexEdits()) expect(THREE.ShaderLib.physical.vertexShader).toContain(find);
  });

  it('shares the lights of the facade it stands in for and compiles to its own program', () => {
    const base = facade();
    const far = createFarFacadeMaterial(facade, base, mask);
    expect(far.night).toBe(base.night);
    expect(far.lamp).toBe(base.lamp);
    expect(far.customProgramCacheKey()).not.toBe(base.customProgramCacheKey());
    expect(() => createFarFacadeMaterial(facade, base, { ...mask, originCx: mask.originCx + 1 } as FarMask)).toThrow();
    expect(MASK_BUILDINGS / 255).toBeGreaterThan(0.9);
    // The far terrain's test (> 0.5) passes for both; the far city's (> 0.9) only for cells with buildings.
    expect(MASK_GROUND / 255).toBeGreaterThan(0.5);
    expect(MASK_GROUND / 255).toBeLessThan(0.9);
  });

  it('draws a box whose faces wind counter-clockwise seen from outside', () => {
    const g = farBoxGeometry();
    expect(g.position.length).toBe(20 * 3);
    expect(g.index.length).toBe(30);
    for (let t = 0; t < g.index.length; t += 3) {
      const [a, b, c] = [g.index[t]!, g.index[t + 1]!, g.index[t + 2]!].map((i) => [g.position[i * 3]!, g.position[i * 3 + 1]!, g.position[i * 3 + 2]!]);
      const u = [b![0]! - a![0]!, b![1]! - a![1]!, b![2]! - a![2]!], v = [c![0]! - a![0]!, c![1]! - a![1]!, c![2]! - a![2]!];
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const i = g.index[t]!;
      const dot = n[0]! * g.normal[i * 3]! + n[1]! * g.normal[i * 3 + 1]! + n[2]! * g.normal[i * 3 + 2]!;
      expect(dot).toBeGreaterThan(0);
    }
    // No bottom face.
    for (let i = 0; i < 20; i++) expect(g.normal[i * 3 + 1]).toBeGreaterThanOrEqual(0);
  });
});
