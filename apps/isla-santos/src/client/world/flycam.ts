/**
 * Free-fly inspection camera (debug). Toggle with F4 or `__ISLA__.flyCam()`.
 *
 *   W A S D     move          Q / E   down / up
 *   Shift       ×6 speed      wheel   change base speed
 *   mouse       look (click the canvas to lock the pointer; right-drag also works unlocked)
 *
 * While active it owns the camera: it runs after the gameplay camera (Phase.Camera + 50) and
 * announces itself with `camera:override` { owner: 'flycam', active } so the player camera
 * yields. Keys are read from window events directly so it works with gameplay input disabled.
 */
import * as THREE from 'three';
import type { Context } from '../core/context';
import { Phase, type System } from '../core/engine';
import type { EventBus } from '../core/events';
import { CameraToken } from '../render/renderer';

export class FlyCam implements System {
  readonly name = 'flycam';
  readonly phase = Phase.Camera + 50;
  active = false;
  /** Base speed (m/s). */
  speed = 40;
  yaw = 0;
  pitch = 0;
  readonly position = new THREE.Vector3(0, 120, 220);
  #camera!: THREE.PerspectiveCamera;
  #events: EventBus | null = null;
  #canvas: HTMLElement | null = null;
  readonly #keys = new Set<string>();
  #dragging = false;
  readonly #listeners: Array<[EventTarget, string, EventListener]> = [];
  readonly #fwd = new THREE.Vector3();
  readonly #right = new THREE.Vector3();
  readonly #euler = new THREE.Euler(0, 0, 0, 'YXZ');

  init(ctx: Context): void {
    this.#camera = ctx.get(CameraToken);
    this.#canvas = document.getElementById('game-canvas');
    const on = (t: EventTarget, type: string, fn: EventListener) => {
      t.addEventListener(type, fn);
      this.#listeners.push([t, type, fn]);
    };
    on(window, 'keydown', ((e: KeyboardEvent) => {
      if (e.code === 'F4') {
        e.preventDefault();
        this.setActive(!this.active);
        return;
      }
      if (this.active) this.#keys.add(e.code);
    }) as EventListener);
    on(window, 'keyup', ((e: KeyboardEvent) => {
      this.#keys.delete(e.code);
    }) as EventListener);
    on(window, 'blur', () => this.#keys.clear());
    on(window, 'mousemove', ((e: MouseEvent) => {
      if (!this.active) return;
      if (document.pointerLockElement === this.#canvas || this.#dragging) this.look(e.movementX, e.movementY);
    }) as EventListener);
    on(window, 'mousedown', ((e: MouseEvent) => {
      if (!this.active) return;
      if (e.button === 2) this.#dragging = true;
      else if (e.button === 0 && this.#canvas && e.target === this.#canvas && document.pointerLockElement !== this.#canvas) void this.#canvas.requestPointerLock?.();
    }) as EventListener);
    on(window, 'mouseup', ((e: MouseEvent) => {
      if (e.button === 2) this.#dragging = false;
    }) as EventListener);
    on(window, 'wheel', ((e: WheelEvent) => {
      if (!this.active) return;
      this.speed = THREE.MathUtils.clamp(this.speed * (e.deltaY > 0 ? 0.8 : 1.25), 2, 2000);
    }) as EventListener);
  }

  bindEvents(events: EventBus): void {
    this.#events = events;
  }

  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (active) {
      // Start from wherever the camera is now.
      this.position.copy(this.#camera.position);
      this.#euler.setFromQuaternion(this.#camera.quaternion, 'YXZ');
      this.yaw = this.#euler.y;
      this.pitch = this.#euler.x;
    } else {
      this.#keys.clear();
      if (document.pointerLockElement === this.#canvas) document.exitPointerLock?.();
    }
    this.#events?.emit('camera:override', { owner: 'flycam', active });
  }

  look(dx: number, dy: number): void {
    this.yaw -= dx * 0.0024;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0024, -1.55, 1.55);
  }

  /** Point the camera at a world position. */
  lookAt(x: number, y: number, z: number): void {
    const dx = x - this.position.x, dy = y - this.position.y, dz = z - this.position.z;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    this.#apply();
  }

  setPose(x: number, y: number, z: number, yaw?: number, pitch?: number): void {
    this.position.set(x, y, z);
    if (yaw !== undefined) this.yaw = yaw;
    if (pitch !== undefined) this.pitch = pitch;
    this.#apply();
  }

  update(dt: number): void {
    if (!this.active) return;
    const k = this.#keys;
    const boost = k.has('ShiftLeft') || k.has('ShiftRight') ? 6 : 1;
    const v = this.speed * boost * Math.min(dt, 0.1);
    this.#fwd.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    this.#right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    if (k.has('KeyW')) this.position.addScaledVector(this.#fwd, v);
    if (k.has('KeyS')) this.position.addScaledVector(this.#fwd, -v);
    if (k.has('KeyD')) this.position.addScaledVector(this.#right, v);
    if (k.has('KeyA')) this.position.addScaledVector(this.#right, -v);
    if (k.has('KeyE')) this.position.y += v;
    if (k.has('KeyQ')) this.position.y -= v;
    this.#apply();
  }

  #apply(): void {
    if (!this.active) return;
    this.#camera.position.copy(this.position);
    this.#euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.#camera.quaternion.setFromEuler(this.#euler);
    this.#camera.updateMatrixWorld();
  }

  dispose(): void {
    for (const [t, type, fn] of this.#listeners) t.removeEventListener(type, fn);
    this.#listeners.length = 0;
  }
}
