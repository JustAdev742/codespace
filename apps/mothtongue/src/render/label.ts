// A scrap of cloth with a key sewn on it, hung on whatever it is that wants pressing. There is only ever one: whoever
// tied it on takes it off again to use somewhere else.

import * as THREE from 'three';
import { clamp, smooth } from '../sim/vec.ts';
import type { Floss, Strand } from './floss.ts';
import { tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';

const HIGH = 0.3;
interface At {
  does: string;
  x: number;
  y: number;
  z: number;
  /** For somewhere there isn't room for a big one. */
  size?: number;
}

export class Label {
  readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.35 }));
  private readonly cloths = new Map<string, { map: THREE.CanvasTexture; wide: number }>();
  private readonly at = new THREE.Vector3();
  private readonly was = new THREE.Vector3();
  private readonly spare = new THREE.Vector3();
  private key = '';
  private out = 0;
  private big = 1;
  private swing = 0;
  private spin = 0;
  private t = 0;
  /** How far it has been blown over to one side, so as not to be behind her. */
  private aside = 0;
  private yarn: Strand | null = null;
  private readonly floss: Floss;

  constructor(floss: Floss) {
    this.floss = floss;
    this.mesh.layers.set(GOLD_LAYER);
    this.mesh.visible = false;
    this.mesh.material.color.setScalar(0.92);
  }

  /** What it says to do, if it is tied to anything. */
  get says(): string | null {
    return this.out > 0.3 && this.key !== '' ? this.key : null;
  }

  /** Where it is in the picture, if it is: how far across and down, and how big, all as parts of how high the picture is. */
  on(cam: THREE.PerspectiveCamera): { x: number; y: number; w: number; h: number } | null {
    if (!this.mesh.visible || this.out < 0.3) return null;
    const p = this.spare.copy(this.mesh.position).applyMatrix4(cam.matrixWorldInverse);
    if (p.z > -0.3) return null;
    const high = 2 * -p.z * Math.tan((cam.fov * Math.PI) / 360);
    return { x: cam.aspect / 2 + p.x / high, y: 0.5 - p.y / high, w: this.mesh.scale.x / high, h: this.mesh.scale.y / high };
  }

  /** What is sewn on the one that goes with that. */
  sew(key: string, cloth: HTMLCanvasElement): void {
    this.cloths.get(key)?.map.dispose();
    const map = new THREE.CanvasTexture(cloth);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    this.cloths.set(key, { map, wide: cloth.width / cloth.height });
    if (key === this.key) this.key = '';
  }

  /** `her` is whoever might be standing in front of it. */
  update(at: At | null, real: number, cam: THREE.PerspectiveCamera, her: { x: number; y: number; z: number } | null = null): void {
    this.t += real;
    const same = at !== null && at.does === this.key && this.at.distanceTo(this.spare.set(at.x, at.y, at.z)) < 2.5;
    // It has to come off one thing before it can go on another.
    const on = at !== null && (same || this.out < 0.02);
    this.out = clamp(this.out + (on ? real / 0.32 : -real / 0.13), 0, 1);
    if (at && on) {
      const cloth = this.cloths.get(at.does);
      if (!cloth) return;
      if (at.does !== this.key) {
        this.key = at.does;
        this.mesh.material.map = cloth.map;
        this.mesh.material.needsUpdate = true;
      }
      if (!same) this.was.set(at.x, at.y, at.z);
      this.at.set(at.x, at.y, at.z);
      this.big = at.size ?? 1;
    }
    this.mesh.visible = this.out > 0.02 && this.key !== '';
    if (!this.mesh.visible) return;
    this.hang();
    const right = this.spare.set(1, 0, 0).transformDirection(cam.matrixWorld);
    const side = this.was.sub(this.at).dot(right) / Math.max(real, 1e-3);
    this.was.copy(this.at);
    this.spin += (-this.swing * 60 - this.spin * 6 + clamp(side, -4, 4) * 9) * Math.min(real, 0.03);
    this.swing = clamp(this.swing + this.spin * Math.min(real, 0.03), -0.9, 0.9);
    // It is as big as it has to be to be read, from however far off anybody has noticed it.
    const far = this.at.distanceTo(cam.position) * Math.tan((cam.fov * Math.PI) / 360);
    const size = clamp(far * 0.125, HIGH, 1.5) * this.big * smooth(this.out) * (1 + 0.12 * (1 - this.out));
    this.mesh.quaternion.copy(cam.quaternion);
    this.mesh.rotateZ(this.swing + 0.05 * Math.sin(this.t * 1.9) - 0.05);
    this.mesh.scale.set(size * (this.cloths.get(this.key)?.wide ?? 1), size, 1);
    this.mesh.position.copy(this.at).addScaledVector(this.spare.set(0, 0, 1).transformDirection(cam.matrixWorld), 0.1);
    this.mesh.position.y += 0.03 * Math.sin(this.t * 2.3) + size * 0.5;
    let clear = 0;
    if (her) {
      const it = this.spare.copy(this.mesh.position).applyMatrix4(cam.matrixWorldInverse);
      const [x, y, deep] = [it.x, it.y, -it.z];
      it.set(her.x, her.y + 0.9, her.z).applyMatrix4(cam.matrixWorldInverse);
      const near = deep / Math.max(0.5, -it.z);
      const want = 0.42 * near + this.mesh.scale.x * 0.5;
      const off = x - it.x * near;
      if (near > 1.02 && Math.abs(off) < want && Math.abs(y - it.y * near) < 0.95 * near) clear = (off + this.aside * 0.3 < 0 ? -want : want) - off;
    }
    this.aside += (clamp(clear, -1.5, 1.5) - this.aside) * Math.min(1, real * 7);
    this.mesh.position.addScaledVector(this.spare.set(1, 0, 0).transformDirection(cam.matrixWorld), this.aside);
  }

  /** The bit of wool it is tied on by. */
  private hang(): void {
    if (this.yarn) return;
    this.yarn = this.floss.add({
      width: 0.018,
      color: tint('oatPale', 1.1),
      slub: true,
      glow: 0.1,
      loose: 0.12,
      live: (s) => {
        if (!this.mesh.visible) {
          this.yarn = null;
          return false;
        }
        s.a.copy(this.at).y -= 0.72;
        s.b.copy(this.mesh.position).y -= this.mesh.scale.y * 0.42;
        s.c.lerpVectors(s.a, s.b, 0.5);
        s.c.x += 0.05 * Math.sin(this.t * 1.7);
        s.head = smooth(this.out);
        return true;
      },
    });
  }
}
