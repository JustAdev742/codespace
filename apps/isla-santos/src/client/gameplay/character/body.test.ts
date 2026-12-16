import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, type CharacterAppearance } from '../../core/contracts';
import { BodyModel, REGION, shapeKey } from './body';
import { BONES, BONE_INDEX, buildRig } from './rig';

function bodyFor(a: CharacterAppearance) {
  const rig = buildRig(a);
  return { rig, model: new BodyModel(a, rig) };
}

describe('procedural body', () => {
  const { rig, model } = bodyFor(DEFAULT_APPEARANCE);
  const mesh = model.build(0.024, 'full');
  const nv = mesh.positions.length / 3;

  it('stands on the ground at the rig height', () => {
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < nv; i++) {
      minY = Math.min(minY, mesh.positions[i * 3 + 1]!);
      maxY = Math.max(maxY, mesh.positions[i * 3 + 1]!);
    }
    expect(Math.abs(minY)).toBeLessThan(0.02);
    // Hair adds a little above the skull.
    expect(maxY).toBeGreaterThan(rig.dims.height - 0.03);
    expect(maxY).toBeLessThan(rig.dims.height + 0.06);
  });

  it('has normalised skin weights on valid bones', () => {
    for (let v = 0; v < nv; v++) {
      let s = 0;
      for (let k = 0; k < 4; k++) {
        const w = mesh.skinWeight[v * 4 + k]!;
        expect(w).toBeGreaterThanOrEqual(0);
        s += w;
        if (w > 0) expect(mesh.skinIndex[v * 4 + k]!).toBeLessThan(BONES.length);
      }
      expect(Math.abs(s - 1)).toBeLessThan(1e-4);
    }
  });

  it('never skins one limb to the opposite side', () => {
    const rightBones = new Set(['upperArmR', 'forearmR', 'handR', 'thighR', 'shinR', 'footR', 'toeR'].map((b) => BONE_INDEX[b as keyof typeof BONE_INDEX]));
    const leftHandX = rig.joints.handL[0];
    for (let v = 0; v < nv; v++) {
      if (mesh.positions[v * 3]! > leftHandX + 0.02) continue;
      for (let k = 0; k < 4; k++) {
        if (mesh.skinWeight[v * 4 + k]! > 0.01) expect(rightBones.has(mesh.skinIndex[v * 4 + k]!)).toBe(false);
      }
    }
  });

  it('is left-right symmetric', () => {
    let left = 0, right = 0;
    for (let v = 0; v < nv; v++) {
      const x = mesh.positions[v * 3]!;
      if (x < -0.01) left++;
      else if (x > 0.01) right++;
    }
    expect(Math.abs(left - right) / Math.max(left, right)).toBeLessThan(0.08);
  });

  it('classifies skin, clothing, shoes and hair', () => {
    const seen = new Set<number>();
    for (let v = 0; v < nv; v++) seen.add(mesh.region[v]!);
    for (const r of [REGION.Skin, REGION.Top, REGION.Legs, REGION.Shoes, REGION.Hair]) expect(seen.has(r)).toBe(true);
    for (let v = 0; v < nv; v++) {
      expect(mesh.ao[v]!).toBeGreaterThanOrEqual(0.25);
      expect(mesh.ao[v]!).toBeLessThanOrEqual(1);
    }
  });

  it('splits into a body and a finer head that meet at the neck', () => {
    const head = model.build(0.008, 'head');
    let minY = Infinity;
    for (let i = 0; i < head.positions.length / 3; i++) minY = Math.min(minY, head.positions[i * 3 + 1]!);
    expect(minY).toBeGreaterThanOrEqual(model.headCut - 1e-6);
    expect(head.indices.length).toBeGreaterThan(1000);
  });

  it('keys the cache by shape but not by colour', () => {
    const recolored: CharacterAppearance = { ...DEFAULT_APPEARANCE, skinTone: 0.9, outfit: { ...DEFAULT_APPEARANCE.outfit, topColor: '#aa0000' } };
    const taller: CharacterAppearance = { ...DEFAULT_APPEARANCE, height: 0.9 };
    expect(shapeKey(recolored)).toBe(shapeKey(DEFAULT_APPEARANCE));
    expect(shapeKey(taller)).not.toBe(shapeKey(DEFAULT_APPEARANCE));
  });

  it('builds a feminine body with a different silhouette', () => {
    const fem = bodyFor({ ...DEFAULT_APPEARANCE, bodyType: 'feminine', hairStyle: 4 });
    expect(fem.rig.dims.height).toBeLessThan(rig.dims.height);
    const m = fem.model.build(0.03, 'full');
    expect(m.indices.length).toBeGreaterThan(5000);
  });
});
