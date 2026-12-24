import { Group, Matrix4, Mesh } from 'three/webgpu';
import { PAPER, mixRgb } from './palette.ts';
import { PaperMesh } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { PaperWorld } from './paper.ts';

export interface LetterPlace { x: number; y: number; z: number; yaw: number; scale: number }

/** The name of the game as folded letters standing in the shallows. They fall flat when play begins. */
export class TitleLetters {
  readonly group = new Group();
  private fall = 0;
  private falling = false;

  constructor(world: PaperWorld, at: LetterPlace) {
    const m = new PaperMesh();
    m.push(new Matrix4());
    m.text('Creasefall', 2.75, PAPER.milk, 0.55, 'centre', mixRgb(PAPER.coral, PAPER.brick, 0.35));
    m.pop();
    const mesh = new Mesh(m.build(), paperMaterial(world, { creaseWidth: 0.016 }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'title';
    this.group.add(mesh);
    this.group.position.set(at.x, at.y, at.z);
    this.group.scale.setScalar(at.scale);
    this.group.rotation.order = 'YXZ';
    this.group.rotation.y = at.yaw;
  }

  stand(): void { this.falling = false; this.fall = 0; this.group.visible = true; this.group.rotation.x = 0; }
  drop(): void { this.falling = true; }

  update(dt: number): void {
    if (!this.falling || !this.group.visible) return;
    this.fall = Math.min(1, this.fall + dt / 0.55);
    this.group.rotation.x = -Math.PI * 0.5 * this.fall * this.fall;
    if (this.fall >= 1) this.group.visible = false;
  }
}
