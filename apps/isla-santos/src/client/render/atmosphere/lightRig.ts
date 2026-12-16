/**
 * The lights the atmosphere drives.
 *
 * `fill` is a hemisphere light carrying the ambient light that is not the sky's own (the sky
 * comes from scene.environment): bounce light from the sunlit surroundings and the city's light
 * at night (SkyModel.fillUp / fillDown). It only adds diffuse light, so nothing mirrors it.
 *
 * `light` is the one shadow-casting light: the sun by day, the moon by night (the sky model
 * hands over while the light is at zero, so shadows never pop from one to the other).
 *
 * Its shadow map covers a square of ground around a focus point in front of the camera. To
 * keep shadow edges from crawling:
 *   - the light's direction moves in small steps (DIRECTION_STEP), not continuously, so the map
 *     is re-projected a few times a second at most while the sun moves;
 *   - the square's centre is snapped to whole texels of the map in the light's own frame, so
 *     moving the camera slides the map over the world without resampling it;
 *   - the square's size changes in coarse steps only (it grows when the camera rises).
 * One map means one resolution: sharp near the camera at street level, coarse from the air.
 * Cascades are the next stage's work.
 */
import * as THREE from 'three';

/** Quantum of the light's direction (radians): about 0.04°. */
const DIRECTION_STEP = 0.0007;
/** How far behind the focus the shadow camera stands (metres): casters up to there throw shadows. */
const BACK = 2600;

export class LightRig {
  readonly light = new THREE.DirectionalLight(0xffffff, 0);
  readonly fill = new THREE.HemisphereLight(0x000000, 0x000000, 1);
  /** Half the side of the shadowed square (metres) and the size of one shadow texel (metres), for debugging. */
  radius = 0;
  texel = 0;

  readonly #dir = new THREE.Vector3(0.3, 0.8, 0.5).normalize();
  readonly #right = new THREE.Vector3();
  readonly #up = new THREE.Vector3();
  readonly #focus = new THREE.Vector3();
  readonly #forward = new THREE.Vector3();
  #mapSize = 0;
  #baseRadius = 150;

  constructor() {
    this.light.name = 'key-light';
    this.fill.name = 'fill-light';
    this.light.castShadow = true;
    this.light.shadow.bias = -0.0003;
    this.light.shadow.radius = 1.4;
    this.configure(2048, 350, true);
  }

  /** Apply a quality profile's shadow settings. */
  configure(mapSize: number, distance: number, enabled: boolean): void {
    const light = this.light;
    // Toggling castShadow recompiles every lit material: only when the setting really changes.
    if (light.castShadow !== enabled) light.castShadow = enabled;
    this.#baseRadius = Math.min(260, Math.max(60, distance * 0.5));
    if (mapSize !== this.#mapSize) {
      this.#mapSize = mapSize;
      light.shadow.mapSize.set(mapSize, mapSize);
      if (light.shadow.map) {
        light.shadow.map.dispose();
        light.shadow.map = null;
      }
    }
  }

  /**
   * Place the light for this frame. `direction` points to the light, `color` is its irradiance
   * (rgb, scene units), `groundY` the ground height under the camera.
   */
  update(camera: THREE.PerspectiveCamera, direction: ArrayLike<number>, color: ArrayLike<number>, groundY: number): void {
    const light = this.light;
    const peak = Math.max(color[0]!, color[1]!, color[2]!);
    if (peak > 1e-5) {
      light.color.setRGB(color[0]! / peak, color[1]! / peak, color[2]! / peak);
      light.intensity = peak;
    } else {
      light.intensity = 0;
    }
    // No light, no shadow pass.
    light.shadow.autoUpdate = light.castShadow && peak > 1e-4;

    // Quantise the direction (elevation and bearing separately, so it never drifts).
    const el = Math.asin(Math.max(-1, Math.min(1, direction[1]!)));
    const az = Math.atan2(direction[0]!, -direction[2]!);
    const elQ = Math.max(0.035, Math.round(el / DIRECTION_STEP) * DIRECTION_STEP);
    const azStep = DIRECTION_STEP / Math.max(Math.cos(elQ), 0.05);
    const azQ = Math.round(az / azStep) * azStep;
    const dir = this.#dir.set(Math.cos(elQ) * Math.sin(azQ), Math.sin(elQ), -Math.cos(elQ) * Math.cos(azQ));

    // Focus: ahead of the camera on the ground it looks at; further when the camera is high.
    const forward = camera.getWorldDirection(this.#forward);
    const height = Math.max(0, camera.position.y - groundY);
    const reach = Math.min(2400, height / Math.max(-forward.y, 0.18));
    const wanted = Math.max(this.#baseRadius, reach * 0.55);
    // Radius in steps of a quarter octave, so the texel size holds still while flying.
    const radius = this.#baseRadius * Math.pow(2, Math.ceil(Math.log2(wanted / this.#baseRadius) * 4 - 1e-6) / 4);
    // At street level the square sits a little ahead of the camera; from the air it sits where
    // the view meets the ground.
    const flat = Math.hypot(forward.x, forward.z);
    const hx = flat > 1e-4 ? forward.x / flat : 0, hz = flat > 1e-4 ? forward.z / flat : 0;
    const t = Math.min(1, Math.max(0, (height - 20) / 60));
    const high = t * t * (3 - 2 * t);
    const ahead = radius * 0.45 * (1 - high) + reach * flat * high;
    const focus = this.#focus.set(camera.position.x + hx * ahead, groundY, camera.position.z + hz * ahead);

    // Snap the focus to whole texels in the light's frame.
    const right = this.#right.set(0, 1, 0).cross(dir).normalize();
    const up = this.#up.copy(dir).cross(right);
    const texel = (radius * 2) / this.#mapSize;
    const fx = Math.round(focus.dot(right) / texel) * texel;
    const fy = Math.round(focus.dot(up) / texel) * texel;
    const fz = focus.dot(dir);
    focus.set(0, 0, 0).addScaledVector(right, fx).addScaledVector(up, fy).addScaledVector(dir, fz);

    light.target.position.copy(focus);
    light.position.copy(focus).addScaledVector(dir, BACK);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();

    const cam = light.shadow.camera;
    if (cam.right !== radius) {
      cam.left = -radius;
      cam.right = radius;
      cam.top = radius;
      cam.bottom = -radius;
      cam.near = 10;
      cam.far = BACK + Math.max(600, radius * 2.5);
      cam.updateProjectionMatrix();
    }
    // Push the lookup along the normal by about one and a half texels: no acne on slopes.
    light.shadow.normalBias = texel * 1.6;
    this.radius = radius;
    this.texel = texel;
  }

  /** The fill light: irradiance (rgb, scene units) on upward- and on downward-facing surfaces. */
  setFill(up: ArrayLike<number>, down: ArrayLike<number>): void {
    this.fill.color.setRGB(up[0]!, up[1]!, up[2]!);
    this.fill.groundColor.setRGB(down[0]!, down[1]!, down[2]!);
  }

  dispose(): void {
    this.fill.removeFromParent();
    this.fill.dispose();
    this.light.removeFromParent();
    this.light.target.removeFromParent();
    this.light.shadow.dispose();
    this.light.dispose();
  }
}
