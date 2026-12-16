import * as THREE from 'three';
import type { PlayerSnapshot } from '../core/contracts';
import type { Input } from '../core/input';
import { emptyPlayer } from '../../shared/net/snapshot';
import type { CapsuleAvatar } from './avatars';

/**
 * Stand-ins that keep online play testable in a build without gameplay or world (online
 * team). Nothing here runs when gameplay provides LocalPlayerToken.
 *
 * FallbackPlayer: the "camera position" the task allows publishing, made walkable: a point
 * on the ground moved with WASD relative to the camera (walk 4.2 m/s, Shift 7 m/s: inside the
 * server's on-foot limit of 9 m/s), drawn as the same capsule other players see, with a
 * chase camera behind it (mouse look while the pointer is locked). Its state is what the
 * replication system publishes. A scripted walk (netWalk debug command) drives it in tests.
 *
 * FallbackStage: when the scene has no lights and the world provides no ground, a neutral
 * proving ground (lit asphalt plane with a metre grid, sky colour, fog) so players are
 * visible at all. It recentres under the player in 10 m steps, so the grid stays put in
 * world space wherever the session spawns.
 */

const WALK = 4.2;
const RUN = 7;
const TURN_RATE = 10;
const CAM_DIST = 7.5;
const CAM_PITCH = 0.32;

export class FallbackPlayer {
  readonly snap: PlayerSnapshot = emptyPlayer();
  /** Camera yaw (rad, 0 = north, clockwise), set by mouse look. */
  yaw = 0;
  pitch = CAM_PITCH;
  #walk: { x: number; z: number; speed: number } | null = null;
  #placed = false;
  readonly #tmp = new THREE.Vector3();

  constructor(readonly avatar: CapsuleAvatar | null) {
    this.snap.health = 100;
    this.snap.armor = 0;
  }

  get placed(): boolean {
    return this.#placed;
  }

  get walking(): boolean {
    return this.#walk !== null;
  }

  place(x: number, y: number, z: number, heading: number): void {
    const s = this.snap;
    s.position.x = x;
    s.position.y = y;
    s.position.z = z;
    s.heading = heading;
    s.velocity.x = s.velocity.y = s.velocity.z = 0;
    s.gait = 0;
    this.yaw = heading;
    this.#walk = null;
    this.#placed = true;
    this.avatar?.apply(s);
  }

  /** Walk to an offset from the current position (debug/testing). */
  walkBy(dx: number, dz: number, speed = WALK): void {
    this.#walk = { x: this.snap.position.x + dx, z: this.snap.position.z + dz, speed: Math.min(RUN, Math.max(0.5, speed)) };
  }

  stop(): void {
    this.#walk = null;
  }

  /** Turn towards a point; the camera yaw follows, offset by `cameraOffset` rad (debug/testing). */
  face(x: number, z: number, cameraOffset = 0): void {
    const s = this.snap;
    const dx = x - s.position.x;
    const dz = z - s.position.z;
    if (Math.hypot(dx, dz) < 0.01) return;
    s.heading = Math.atan2(dx, -dz);
    this.yaw = s.heading + cameraOffset;
    this.avatar?.apply(s);
  }

  update(dt: number, input: Input | null, groundY: (x: number, z: number, y: number) => number): void {
    if (!this.#placed || dt <= 0) return;
    const s = this.snap;
    let vx = 0;
    let vz = 0;
    if (this.#walk) {
      const dx = this.#walk.x - s.position.x;
      const dz = this.#walk.z - s.position.z;
      const d = Math.hypot(dx, dz);
      const step = this.#walk.speed * dt;
      if (d <= step || d < 0.01) {
        s.position.x = this.#walk.x;
        s.position.z = this.#walk.z;
        this.#walk = null;
      } else {
        vx = (dx / d) * this.#walk.speed;
        vz = (dz / d) * this.#walk.speed;
      }
    } else if (input) {
      const mx = input.axis('moveX');
      const my = input.axis('moveY');
      const len = Math.hypot(mx, my);
      if (len > 0.05) {
        const speed = (input.down('sprint') ? RUN : WALK) * Math.min(1, len);
        // camera-relative: forward = (sin yaw, -cos yaw), right = (cos yaw, sin yaw)
        const fx = Math.sin(this.yaw);
        const fz = -Math.cos(this.yaw);
        const dirX = (fx * my + Math.cos(this.yaw) * mx) / len;
        const dirZ = (fz * my + Math.sin(this.yaw) * mx) / len;
        vx = dirX * speed;
        vz = dirZ * speed;
      }
    }
    s.position.x += vx * dt;
    s.position.z += vz * dt;
    s.position.y = groundY(s.position.x, s.position.z, s.position.y);
    s.velocity.x = vx;
    s.velocity.y = 0;
    s.velocity.z = vz;
    const speed = Math.hypot(vx, vz);
    s.gait = speed < 0.2 ? 0 : speed < 2.5 ? 1 : speed < 6.5 ? 2 : 3;
    if (speed > 0.2) {
      const target = Math.atan2(vx, -vz);
      let d = (target - s.heading) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      else if (d < -Math.PI) d += Math.PI * 2;
      s.heading += d * Math.min(1, TURN_RATE * dt);
    }
    this.avatar?.apply(s);
  }

  /** Chase camera; mouse look turns it while the pointer is locked. */
  updateCamera(camera: THREE.PerspectiveCamera, input: Input | null): void {
    if (!this.#placed) return;
    if (input?.pointerLocked) {
      const look = input.lookDelta();
      this.yaw += look.x;
      this.pitch = Math.min(1.2, Math.max(-0.1, this.pitch + look.y));
    }
    const p = this.avatar?.position ?? this.#tmp.set(this.snap.position.x, this.snap.position.y, this.snap.position.z);
    const horiz = CAM_DIST * Math.cos(this.pitch);
    camera.position.set(
      p.x - Math.sin(this.yaw) * horiz,
      p.y + 1.6 + CAM_DIST * Math.sin(this.pitch),
      p.z + Math.cos(this.yaw) * horiz,
    );
    camera.lookAt(p.x, p.y + 1.4, p.z);
  }
}

/** True when the scene has nothing to light the players with. */
export function sceneIsEmpty(scene: THREE.Scene): boolean {
  let lit = false;
  scene.traverse((o) => {
    if ((o as THREE.Light).isLight) lit = true;
  });
  return !lit;
}

export class FallbackStage {
  readonly group = new THREE.Group();
  readonly #ground: THREE.Mesh;
  readonly #sun: THREE.DirectionalLight;
  readonly #texture: THREE.CanvasTexture;
  readonly #prevBackground: THREE.Scene['background'];
  readonly #prevFog: THREE.Scene['fog'];

  constructor(readonly scene: THREE.Scene) {
    this.group.name = 'net-fallback-stage';
    this.#prevBackground = scene.background;
    this.#prevFog = scene.fog;
    const sky = new THREE.Color(0x8fa6bd);
    scene.background = sky;
    scene.fog = new THREE.Fog(sky, 60, 420);

    const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x3b3a36, 1.4);
    this.group.add(hemi);
    this.#sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
    this.#sun.castShadow = true;
    this.#sun.shadow.mapSize.set(1024, 1024);
    const sc = this.#sun.shadow.camera;
    sc.left = -30;
    sc.right = 30;
    sc.top = 30;
    sc.bottom = -30;
    sc.near = 1;
    sc.far = 120;
    this.#sun.shadow.bias = -0.0005;
    this.group.add(this.#sun, this.#sun.target);

    this.#texture = gridTexture();
    const size = 1200;
    this.#texture.repeat.set(size / 10, size / 10);
    const mat = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, map: this.#texture, roughness: 0.92, metalness: 0 });
    this.#ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    this.#ground.rotation.x = -Math.PI / 2;
    this.#ground.receiveShadow = true;
    this.#ground.name = 'net-fallback-ground';
    this.group.add(this.#ground);
    scene.add(this.group);
  }

  /** Keep the ground and the shadow frustum under the player. */
  follow(x: number, z: number): void {
    // whole 10 m tiles, so the grid texture stays fixed in world space
    this.#ground.position.set(Math.round(x / 10) * 10, 0, Math.round(z / 10) * 10);
    this.#sun.position.set(x + 30, 60, z + 20);
    this.#sun.target.position.set(x, 0, z);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.#ground.geometry.dispose();
    (this.#ground.material as THREE.Material).dispose();
    this.#texture.dispose();
    this.#sun.shadow.map?.dispose();
    this.scene.background = this.#prevBackground;
    this.scene.fog = this.#prevFog;
  }
}

/** One 10 m tile: asphalt tone, faint metre lines, a stronger edge every 10 m. */
function gridTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#6d737a';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(20, 24, 28, 0.22)';
  g.lineWidth = 1;
  for (let i = 1; i < 10; i++) {
    const p = Math.round((i * 256) / 10) + 0.5;
    g.beginPath();
    g.moveTo(p, 0);
    g.lineTo(p, 256);
    g.moveTo(0, p);
    g.lineTo(256, p);
    g.stroke();
  }
  g.strokeStyle = 'rgba(14, 17, 20, 0.55)';
  g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, 253, 253);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
