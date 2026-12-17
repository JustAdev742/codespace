import type { Blip, RouteLine, WaypointKind } from '../../core/contracts';
import { drawMap, type MapModel, type MapView } from '../map/mapModel';

export const MINIMAP_CSS_SIZE = 188;

export interface MinimapFrame {
  x: number;
  z: number;
  /** Player facing (radians, 0 = north, clockwise). */
  heading: number;
  /** Camera facing; the minimap rotates so the camera's forward points up. */
  cameraHeading: number;
  /** m/s — zooms out at speed. */
  speed: number;
}

/**
 * Draws the circular minimap into a canvas the HUD component hands over. Rotates with the
 * camera, zooms out with speed, and keeps pinned blips and the waypoint on its rim.
 */
export class MinimapRenderer {
  #canvas: HTMLCanvasElement | null = null;
  #ctx: CanvasRenderingContext2D | null = null;
  #north: HTMLElement | null = null;
  #mpp = 2.2;
  #dpr = 1;

  constructor(readonly model: MapModel) {}

  attach(canvas: HTMLCanvasElement | null, north: HTMLElement | null): void {
    this.#canvas = canvas;
    this.#north = north;
    this.#ctx = canvas?.getContext('2d') ?? null;
    if (canvas) {
      this.#dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(MINIMAP_CSS_SIZE * this.#dpr);
      canvas.height = Math.round(MINIMAP_CSS_SIZE * this.#dpr);
    }
  }

  draw(f: MinimapFrame, blips: Iterable<Blip>, waypoint: { x: number; z: number; kind?: WaypointKind } | null, route: RouteLine | null, dt: number): void {
    const ctx = this.#ctx;
    if (!ctx) return;
    // 2.2 m/px on foot (≈200 m radius) out to 5.5 m/px at 40 m/s.
    const target = 2.2 + Math.min(1, Math.abs(f.speed) / 40) * 3.3;
    this.#mpp += (target - this.#mpp) * Math.min(1, dt * 2.5);
    const view: MapView = { cx: f.x, cz: f.z, mpp: this.#mpp, rotation: f.cameraHeading, width: MINIMAP_CSS_SIZE, height: MINIMAP_CSS_SIZE };
    drawMap(ctx, this.model, view, this.#dpr, {
      labels: false,
      blips,
      player: { x: f.x, z: f.z, heading: f.heading },
      waypoint,
      route,
      circular: true,
    });
    if (this.#north) {
      // North sits on the rim at the angle north makes with the camera's forward.
      const a = -f.cameraHeading;
      const r = 86;
      this.#north.style.left = `${108 + Math.sin(a) * r}px`;
      this.#north.style.top = `${108 - Math.cos(a) * r}px`;
    }
  }
}
