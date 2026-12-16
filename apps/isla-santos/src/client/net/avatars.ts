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
 * A player driving a vehicle (PlayerSnapshot.vehicle, seat 0) is drawn as a plain car body
 * in their outfit colour, placed and turned by the interpolated vehicle state; passengers are
 * hidden inside (only their tag shows), so a shared car is drawn once, by its driver.
 *
 * Geometry and the shared materials are created once per factory; each avatar adds one
 * material (its colours), one car paint material when it first drives, and one tag texture.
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
  /** Car parts, shared by every avatar (built on first use). */
  #car: CarParts | null = null;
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

  /** Shared car geometry and materials (lazily: most sessions start on foot). */
  carParts(): CarParts {
    if (!this.#car) this.#car = buildCarParts();
    return this.#car;
  }

  dispose(): void {
    for (const a of [...this.avatars]) a.dispose();
    if (this.#car) for (const r of this.#car.disposables) r.dispose();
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
  /** Capsule, visor and ground ring: hidden while seated in a vehicle. */
  readonly #figure = new THREE.Group();
  readonly #topColor: THREE.Color;
  #car: THREE.Group | null = null;
  #carMat: THREE.MeshStandardMaterial | null = null;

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
    this.#topColor = top;
    this.#mat = new THREE.MeshStandardMaterial({ color: top, roughness: 0.55, metalness: 0.05 });
    const mesh = new THREE.Mesh(body, this.#mat);
    mesh.position.y = HEIGHT / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.#figure.add(mesh);
    const v = new THREE.Mesh(visor, visorMat);
    v.position.set(0, HEIGHT - 0.32, -BODY_RADIUS + 0.02);
    this.#figure.add(v);
    if (!local) {
      const r = new THREE.Mesh(ring, ringMat);
      r.position.y = 0.03;
      r.renderOrder = 1;
      this.#figure.add(r);
    }
    this.root.add(this.#figure);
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
    const veh = s.mode === 'vehicle' ? s.vehicle : null;
    const at = veh ? veh.position : s.position;
    let y = at.y;
    const world = this.factory.world();
    if (world) {
      const g = world.surfaceBelow(at.x, at.y + 1.5, at.z) ?? world.groundHeight(at.x, at.z);
      if (Number.isFinite(g) && Math.abs(g - y) < 3) y = g;
    }
    this.#target.set(at.x, y, at.z);
    // a vehicle's yaw from its quaternion (heading is clockwise, three.js yaw counter-clockwise)
    this.#targetHeading = veh ? -2 * Math.atan2(veh.rotation[1], veh.rotation[3]) : s.heading;
    this.#figure.visible = veh === null;
    const driving = veh !== null && veh.seat === 0;
    if (driving && !this.#car) this.#buildCar();
    if (this.#car) this.#car.visible = driving;
    if (!this.#placed) {
      this.#placed = true;
      this.root.position.copy(this.#target);
      this.#heading = s.heading;
      this.root.visible = true;
    }
    this.#mat.opacity = s.mode === 'dead' ? 0.35 : 1;
    this.#mat.transparent = s.mode === 'dead';
  }

  #buildCar(): void {
    const parts = this.factory.carParts();
    const paint = this.#topColor.clone();
    const hsl = { h: 0, s: 0, l: 0 };
    paint.getHSL(hsl);
    paint.setHSL(hsl.h, Math.min(1, hsl.s * 1.15), Math.min(0.62, Math.max(0.4, hsl.l)));
    this.#carMat = new THREE.MeshStandardMaterial({ color: paint, roughness: 0.32, metalness: 0.55 });
    const car = new THREE.Group();
    car.name = 'net-avatar-car';
    const body = new THREE.Mesh(parts.body, this.#carMat);
    body.position.y = 0.36 + CAR_BODY_H / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    car.add(body);
    const cabin = new THREE.Mesh(parts.cabin, parts.glass);
    cabin.position.set(0, 0.36 + CAR_BODY_H + CAR_CABIN_H / 2 - 0.02, 0.25);
    cabin.castShadow = true;
    car.add(cabin);
    for (const [x, z] of WHEEL_SPOTS) {
      const w = new THREE.Mesh(parts.wheel, parts.tyre);
      w.position.set(x, WHEEL_R, z);
      car.add(w);
    }
    const head = new THREE.Mesh(parts.lamp, parts.headlight);
    head.position.set(0, 0.36 + CAR_BODY_H * 0.62, -CAR_LEN / 2 - 0.005);
    car.add(head);
    const tail = new THREE.Mesh(parts.lamp, parts.taillight);
    tail.position.set(0, 0.36 + CAR_BODY_H * 0.62, CAR_LEN / 2 + 0.005);
    car.add(tail);
    car.visible = false;
    this.root.add(car);
    this.#car = car;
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
    this.#carMat?.dispose();
    this.#tagTex.dispose();
    (this.#tag.material as THREE.SpriteMaterial).dispose();
  }
}

// --- fallback car -------------------------------------------------------------------------------

/** Compact proportions (m): the starter cars are compacts. Front is -z, like the figure. */
const CAR_LEN = 4.3;
const CAR_W = 1.84;
const CAR_BODY_H = 0.62;
const CAR_CABIN_H = 0.55;
const WHEEL_R = 0.36;
/** Wheels stand a little proud of the body so they read from behind and from the side. */
const WHEEL_SPOTS: ReadonlyArray<readonly [number, number]> = [
  [-CAR_W / 2 + 0.02, -1.36],
  [CAR_W / 2 - 0.02, -1.36],
  [-CAR_W / 2 + 0.02, 1.34],
  [CAR_W / 2 - 0.02, 1.34],
];

interface CarParts {
  body: THREE.BufferGeometry;
  cabin: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  lamp: THREE.BufferGeometry;
  glass: THREE.Material;
  tyre: THREE.Material;
  headlight: THREE.Material;
  taillight: THREE.Material;
  disposables: Array<{ dispose(): void }>;
}

function buildCarParts(): CarParts {
  const body = new THREE.BoxGeometry(CAR_W, CAR_BODY_H, CAR_LEN);
  // cabin: narrower, shorter, glass all round
  const cabin = new THREE.BoxGeometry(CAR_W - 0.22, CAR_CABIN_H, CAR_LEN * 0.5);
  const wheel = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.3, 18);
  wheel.rotateZ(Math.PI / 2);
  const lamp = new THREE.BoxGeometry(CAR_W - 0.3, 0.1, 0.02);
  // no environment map in the fallback stage: metallic glass would render black, so slate tint
  const glass = new THREE.MeshStandardMaterial({ color: 0x46586b, roughness: 0.18, metalness: 0.15 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.85, metalness: 0 });
  const headlight = new THREE.MeshStandardMaterial({ color: 0xfff3dc, emissive: 0xfff0d0, emissiveIntensity: 1.6 });
  const taillight = new THREE.MeshStandardMaterial({ color: 0x8a1010, emissive: 0xd11a1a, emissiveIntensity: 1.2 });
  return { body, cabin, wheel, lamp, glass, tyre, headlight, taillight, disposables: [body, cabin, wheel, lamp, glass, tyre, headlight, taillight] };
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
