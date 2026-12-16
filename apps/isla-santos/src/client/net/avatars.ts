import * as THREE from 'three';
import type { CharacterAppearance, PlayerSnapshot, RemoteAvatar, RemoteAvatarFactory, WorldQueryApi } from '../core/contracts';

/**
 * Fallback remote-player avatar (online team): used when gameplay does not provide
 * RemoteAvatarFactoryToken. A clean capsule figure in the player's outfit colours, a facing
 * marker, and a name tag that stays readable at distance; feet placed on the ground through
 * WorldQueryToken when the world provides it. It eases toward each applied state (the
 * interpolation buffer already supplies smooth ~100 ms-delayed states, the easing only
 * hides frame-rate differences) and does no per-frame allocation.
 *
 * Geometry and the shared materials are created once per factory; each avatar adds one
 * material (its colours) and one name-tag texture.
 */

const BODY_RADIUS = 0.3;
const BODY_LENGTH = 1.05;
const HEIGHT = BODY_LENGTH + BODY_RADIUS * 2;
const TAG_Y = HEIGHT + 0.45;
/** Name tags fade out beyond this distance (m) and hide beyond TAG_HIDE_M. */
const TAG_FADE_M = 90;
const TAG_HIDE_M = 160;
/** Height of the tag's lettering at scale 1 (m): 58 px of the 128 px canvas on a 0.6 m sprite. */
const TAG_TEXT_M = 0.6 * (58 / 128);
/** Beyond arm's length the lettering keeps this fraction of the view height (15 px at 720p). */
const TAG_TEXT_SCREEN = 0.021;

const tmpV = new THREE.Vector3();

export class CapsuleAvatarFactory implements RemoteAvatarFactory {
  readonly #body = new THREE.CapsuleGeometry(BODY_RADIUS, BODY_LENGTH, 6, 14);
  readonly #visor = new THREE.BoxGeometry(0.34, 0.1, 0.12);
  readonly #ring = new THREE.RingGeometry(0.42, 0.5, 32);
  readonly #visorMat = new THREE.MeshStandardMaterial({ color: 0x0b0f14, roughness: 0.25, metalness: 0.4 });
  readonly #ringMat = new THREE.MeshBasicMaterial({ color: 0xff9f43, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
  readonly avatars = new Set<CapsuleAvatar>();

  constructor(
    readonly scene: THREE.Scene,
    readonly camera: THREE.Camera | null,
    readonly world: () => WorldQueryApi | undefined,
  ) {
    this.#ring.rotateX(-Math.PI / 2);
  }

  create(id: string, appearance: CharacterAppearance, opts: { local?: boolean } = {}): CapsuleAvatar {
    const a = new CapsuleAvatar(this, id, appearance, this.#body, this.#visor, this.#visorMat, this.#ring, this.#ringMat, opts.local === true);
    this.avatars.add(a);
    return a;
  }

  /** Per-frame: ease every avatar toward its target and fade name tags by distance. */
  update(dt: number): void {
    for (const a of this.avatars) a.tick(dt);
  }

  dispose(): void {
    for (const a of [...this.avatars]) a.dispose();
    this.#body.dispose();
    this.#visor.dispose();
    this.#ring.dispose();
    this.#visorMat.dispose();
    this.#ringMat.dispose();
  }
}

export class CapsuleAvatar implements RemoteAvatar {
  readonly root = new THREE.Group();
  readonly #mat: THREE.MeshStandardMaterial;
  readonly #tag: THREE.Sprite;
  readonly #tagTex: THREE.CanvasTexture;
  readonly #canvas: HTMLCanvasElement;
  readonly #target = new THREE.Vector3();
  #targetHeading = 0;
  #heading = 0;
  #placed = false;
  #name = '';

  constructor(
    private readonly factory: CapsuleAvatarFactory,
    readonly id: string,
    appearance: CharacterAppearance,
    body: THREE.BufferGeometry,
    visor: THREE.BufferGeometry,
    visorMat: THREE.Material,
    ring: THREE.BufferGeometry,
    ringMat: THREE.Material,
    readonly local: boolean,
  ) {
    const top = new THREE.Color(appearance.outfit.topColor);
    // lift very dark outfits a little so the figure reads against asphalt and night
    const hsl = { h: 0, s: 0, l: 0 };
    top.getHSL(hsl);
    if (hsl.l < 0.32) top.setHSL(hsl.h, hsl.s, 0.32);
    this.#mat = new THREE.MeshStandardMaterial({ color: top, roughness: 0.55, metalness: 0.05 });
    const mesh = new THREE.Mesh(body, this.#mat);
    mesh.position.y = HEIGHT / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.root.add(mesh);
    const v = new THREE.Mesh(visor, visorMat);
    v.position.set(0, HEIGHT - 0.32, -BODY_RADIUS + 0.02);
    this.root.add(v);
    if (!local) {
      const r = new THREE.Mesh(ring, ringMat);
      r.position.y = 0.03;
      r.renderOrder = 1;
      this.root.add(r);
    }
    this.#canvas = document.createElement('canvas');
    this.#canvas.width = 512;
    this.#canvas.height = 128;
    this.#tagTex = new THREE.CanvasTexture(this.#canvas);
    this.#tagTex.colorSpace = THREE.SRGBColorSpace;
    this.#tagTex.anisotropy = 4;
    const tagMat = new THREE.SpriteMaterial({ map: this.#tagTex, transparent: true, depthTest: false, depthWrite: false });
    this.#tag = new THREE.Sprite(tagMat);
    this.#tag.scale.set(2.4, 0.6, 1);
    this.#tag.position.y = TAG_Y;
    this.#tag.renderOrder = 10;
    this.#tag.visible = !local;
    this.root.add(this.#tag);
    this.root.name = `net-avatar-${id}`;
    this.root.visible = false;
    factory.scene.add(this.root);
  }

  apply(s: PlayerSnapshot): void {
    let y = s.position.y;
    const world = this.factory.world();
    if (world) {
      const g = world.surfaceBelow(s.position.x, s.position.y + 1.5, s.position.z) ?? world.groundHeight(s.position.x, s.position.z);
      if (Number.isFinite(g) && Math.abs(g - y) < 3) y = g;
    }
    this.#target.set(s.position.x, y, s.position.z);
    this.#targetHeading = s.heading;
    if (!this.#placed) {
      this.#placed = true;
      this.root.position.copy(this.#target);
      this.#heading = s.heading;
      this.root.visible = true;
    }
    this.#mat.opacity = s.mode === 'dead' ? 0.35 : 1;
    this.#mat.transparent = s.mode === 'dead';
  }

  setDisplayName(name: string): void {
    if (name === this.#name) return;
    this.#name = name;
    drawTag(this.#canvas, name);
    this.#tagTex.needsUpdate = true;
  }

  tick(dt: number): void {
    if (!this.#placed) return;
    const k = 1 - Math.exp(-dt / 0.06);
    const p = this.root.position;
    if (p.distanceToSquared(this.#target) > 400) p.copy(this.#target);
    else p.lerp(this.#target, k);
    let d = (this.#targetHeading - this.#heading) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    else if (d < -Math.PI) d += Math.PI * 2;
    this.#heading += d * k;
    // heading 0 = north (-z), clockwise: three.js yaw is counter-clockwise around +y
    this.root.rotation.y = -this.#heading;
    const cam = this.factory.camera;
    if (cam && !this.local) {
      const dist = cam.getWorldPosition(tmpV).distanceTo(p);
      const mat = this.#tag.material as THREE.SpriteMaterial;
      mat.opacity = dist > TAG_FADE_M ? Math.max(0, 1 - (dist - TAG_FADE_M) / (TAG_HIDE_M - TAG_FADE_M)) : 1;
      this.#tag.visible = dist < TAG_HIDE_M;
      // natural size up close; beyond that the lettering keeps TAG_TEXT_SCREEN of the view height
      const fov = (cam as THREE.PerspectiveCamera).isPerspectiveCamera ? (cam as THREE.PerspectiveCamera).fov : 60;
      const s = Math.max(1, (TAG_TEXT_SCREEN * 2 * dist * Math.tan((fov * Math.PI) / 360)) / TAG_TEXT_M);
      this.#tag.scale.set(2.4 * s, 0.6 * s, 1);
      this.#tag.position.y = TAG_Y + 0.3 * (s - 1);
    }
  }

  get position(): THREE.Vector3 {
    return this.root.position;
  }

  dispose(): void {
    this.factory.avatars.delete(this);
    this.root.removeFromParent();
    this.#mat.dispose();
    this.#tagTex.dispose();
    (this.#tag.material as THREE.SpriteMaterial).dispose();
  }
}

function drawTag(canvas: HTMLCanvasElement, name: string): void {
  const g = canvas.getContext('2d');
  if (!g) return;
  const w = canvas.width;
  const h = canvas.height;
  g.clearRect(0, 0, w, h);
  g.font = '700 58px "Barlow Condensed", "Arial Narrow", sans-serif';
  const text = name.toUpperCase();
  const tw = Math.min(w - 40, g.measureText(text).width);
  const pw = tw + 56;
  const x0 = (w - pw) / 2;
  const y0 = 18;
  const ph = 84;
  g.fillStyle = 'rgba(7, 10, 14, 0.78)';
  roundRect(g, x0, y0, pw, ph, 14);
  g.fill();
  g.fillStyle = '#ff9f43';
  g.fillRect(x0 + 14, y0 + 20, 6, ph - 40);
  g.fillStyle = '#e6ebf0';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(text, x0 + 34, y0 + ph / 2 + 2, w - 80);
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
