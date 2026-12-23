import * as THREE from 'three';
import type { P3 } from '../sculpt/shape.ts';

export function holding(bones: readonly THREE.Bone[]): () => void {
  const was = bones.map((b) => b.matrixWorld.clone());
  return () => bones.forEach((b, i) => b.matrixWorld.copy(was[i] as THREE.Matrix4));
}

/** Bones that hang on nothing: somebody has to say where each one is. */
export class Rig {
  readonly bones: THREE.Bone[];
  readonly skeleton: THREE.Skeleton;

  constructor(joints: readonly P3[]) {
    this.bones = joints.map(() => {
      const b = new THREE.Bone();
      b.matrixAutoUpdate = false;
      b.matrixWorldAutoUpdate = false;
      return b;
    });
    this.skeleton = new THREE.Skeleton(this.bones, joints.map((p) => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2])));
  }

  at(i: number): THREE.Matrix4 {
    return (this.bones[i] as THREE.Bone).matrixWorld;
  }

  /** Remembers where everything is. Call what comes back to put it there again. */
  hold(): () => void {
    return holding(this.bones);
  }
}
