import type { Blip, BlipIcon, RouteLine, WaypointKind } from '../../core/contracts';
import { districtCells } from '../../../shared/world/districtCells';
import type { IslandGeo } from '../../../shared/world/geo';
import type { RoadEdge } from '../../../shared/world/gen/roadTypes';
import type { MapSpec, RoadClass } from '../../../shared/world/spec';

/**
 * Vector map of Isla Santos built once from the map spec, drawn by both the minimap and the
 * full-screen map. Paths are in world metres; drawing sets a world→screen transform, so the
 * same Path2D objects serve every zoom level and rotation.
 */

export interface MapView {
  /** World point at the centre of the viewport. */
  cx: number;
  cz: number;
  /** World metres per CSS pixel. */
  mpp: number;
  /** Map rotation in radians (minimap rotates with the camera; full map is north-up). */
  rotation: number;
  width: number;
  height: number;
}

export interface MapRoadLine {
  path: Path2D;
  cls: RoadClass | 'local';
  /** Real carriageway width (m), used at high zoom. */
  width: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

const ROAD_STYLE: Record<RoadClass | 'local', { color: string; minPx: number; casing: string }> = {
  freeway: { color: '#f2a33a', minPx: 3.4, casing: '#5a3a12' },
  highway: { color: '#e9c46a', minPx: 2.6, casing: '#4e4220' },
  mountain: { color: '#d9b56a', minPx: 2.0, casing: '#463a1f' },
  arterial: { color: '#d4d9df', minPx: 2.0, casing: '#2d333a' },
  collector: { color: '#a8b0b8', minPx: 1.4, casing: '#262b31' },
  service: { color: '#7f8891', minPx: 1, casing: '#22272c' },
  local: { color: '#737c86', minPx: 0.9, casing: '#1f242a' },
};

export const BLIP_COLORS: Record<BlipIcon, string> = {
  player: '#ffffff', mission: '#ffcf3f', property: '#4aa3ff', business: '#b388ff', shop: '#2ec4b6', garage: '#4aa3ff',
  police: '#4a7dff', hospital: '#ff5e62', vehicle: '#9ad0ff', race: '#ff9f43', activity: '#7ee08a', friend: '#2ec4b6',
  target: '#ff4d5e', poi: '#e6ebf0',
};

const ARCHETYPE_TINT: Record<string, string> = {
  cbd: '#3a3237', premium_commercial: '#3a362f', uptown: '#38313a', urban_mixed: '#35322f', urban_dense: '#33302e',
  civic_medical: '#2f3440', suburban: '#2f3630', hillside_estates: '#323730', luxury_estates: '#383729',
  upscale_residential: '#313730', beachfront: '#3d3a2f', industrial: '#2f2f36', port: '#2c2e35', airport: '#30323a',
  marina: '#2b353b', wetlands: '#26352e', mountain: '#2c3329', highlands: '#30332a', rural_valley: '#2e3628',
  park_neighbourhood: '#2b372d',
};

export class MapModel {
  readonly coast: Path2D;
  readonly islands: Path2D[];
  readonly water: Array<{ path: Path2D; inland: boolean }>;
  readonly parks: Path2D[];
  readonly beaches: Path2D[];
  readonly special: Array<{ path: Path2D; kind: string }>;
  readonly roads: MapRoadLine[] = [];
  readonly rail: Path2D[];
  readonly labels: Array<{ text: string; x: number; z: number; tier: 0 | 1 | 2 }>;
  /** Exact district cells (power diagram), tinted by archetype. */
  readonly districts: Array<{ id: string; path: Path2D; tint: string }>;
  readonly districtBorders: Path2D;

  constructor(readonly spec: MapSpec, readonly geo: IslandGeo) {
    this.coast = polyPath(spec.coastline, true);
    this.islands = spec.islands.map((i) => polyPath(i.polygon, true));
    this.water = spec.waterBodies.map((w) => ({ path: polyPath(w.polygon, true), inland: w.surface > 1 }));
    this.parks = spec.zones.filter((z) => z.kind === 'park' || z.kind === 'golf').map((z) => polyPath(z.polygon, true));
    this.beaches = spec.zones.filter((z) => z.kind === 'beach').map((z) => polyPath(z.polygon, true));
    this.special = spec.zones.filter((z) => z.kind === 'airport' || z.kind === 'port' || z.kind === 'rail_yard' || z.kind === 'wetlands').map((z) => ({ path: polyPath(z.polygon, true), kind: z.kind }));
    for (const r of spec.roads) this.addRoad(r.points, r.class, r.lanes * 2 * 3.6 + 4);
    this.rail = spec.railways.map((r) => polyPath(r.points, false));
    const archetype = new Map(spec.districts.map((d) => [d.id, d.archetype]));
    this.districtBorders = new Path2D();
    this.districts = districtCells(spec)
      .filter((c) => c.polygon.length >= 3)
      .map((c) => {
        const path = polyPath(c.polygon, true);
        this.districtBorders.addPath(path);
        return { id: c.id, path, tint: ARCHETYPE_TINT[archetype.get(c.id)!] ?? '#303438' };
      });
    this.labels = [
      ...spec.districts.map((d) => ({ text: d.name.replace(/ \(.*\)$/, ''), x: d.seed[0], z: d.seed[1], tier: (d.archetype === 'cbd' ? 0 : 1) as 0 | 1 })),
      ...spec.waterBodies.map((w) => {
        const c = centroid(w.polygon);
        return { text: w.name, x: c[0], z: c[1], tier: 2 as const };
      }),
    ];
  }

  /** Add a road line (the plan's trunk network, until the generated network replaces it). */
  addRoad(points: ReadonlyArray<readonly [number, number]>, cls: RoadClass | 'local', width: number): void {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const [x, z] of points) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    this.roads.push({ path: polyPath(points, false), cls, width, minX, minZ, maxX, maxZ });
    sortRoads(this.roads);
  }

  /** True once useNetwork() has put the generated streets on the map. */
  hasNetwork = false;

  /**
   * Replaces the plan's trunk roads with the generated road network: every street, at its real
   * shape and carriageway width. Until then the map shows only the trunk roads of the plan,
   * which leaves the city's own streets (most of downtown) off it.
   */
  useNetwork(edges: ReadonlyArray<Pick<RoadEdge, 'pts' | 'cls' | 'halfWidth'>>): void {
    const lines: MapRoadLine[] = [];
    for (const e of edges) {
      const p = e.pts;
      const n = p.length / 3;
      if (n < 2) continue;
      const path = new Path2D();
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < n; i++) {
        const x = p[i * 3]!, z = p[i * 3 + 2]!;
        if (i === 0) path.moveTo(x, z);
        else path.lineTo(x, z);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      // A slip road is drawn like the highway it joins.
      const cls = e.cls === 'ramp' ? 'highway' : e.cls;
      lines.push({ path, cls, width: e.halfWidth * 2, minX, minZ, maxX, maxZ });
    }
    if (!lines.length) return;
    this.roads.length = 0;
    this.roads.push(...lines);
    sortRoads(this.roads);
    this.hasNetwork = true;
  }
}

const ROAD_ORDER: ReadonlyArray<RoadClass | 'local'> = ['local', 'service', 'collector', 'mountain', 'arterial', 'highway', 'freeway'];

/** Smaller roads first, so the bigger ones are drawn over them at junctions. */
function sortRoads(roads: MapRoadLine[]): void {
  roads.sort((a, b) => ROAD_ORDER.indexOf(a.cls) - ROAD_ORDER.indexOf(b.cls));
}

export interface DrawOptions {
  labels: boolean;
  blips: Iterable<Blip>;
  player: { x: number; z: number; heading: number } | null;
  waypoint: { x: number; z: number; kind?: WaypointKind } | null;
  /** The GPS line to the waypoint, drawn over the roads in the waypoint's colour. */
  route?: RouteLine | null;
  /** Optional calibration overlay. */
  reference?: { image: CanvasImageSource; x: number; z: number; width: number; height: number; rotation: number; opacity: number } | null;
  /** Clip to a circle (minimap). */
  circular?: boolean;
}

/** World→screen: screen = centre + R(-rotation) * (world - c) / mpp. */
export function applyView(ctx: CanvasRenderingContext2D, v: MapView, dpr: number): void {
  const s = dpr / v.mpp;
  const c = Math.cos(-v.rotation), sn = Math.sin(-v.rotation);
  // (cx, cz) maps to the viewport centre
  const tx = (v.width / 2) * dpr, ty = (v.height / 2) * dpr;
  ctx.setTransform(s * c, s * sn, -s * sn, s * c, tx - s * (c * v.cx - sn * v.cz), ty - s * (sn * v.cx + c * v.cz));
}

export function worldToScreen(v: MapView, x: number, z: number): [number, number] {
  const c = Math.cos(-v.rotation), s = Math.sin(-v.rotation);
  const dx = (x - v.cx) / v.mpp, dz = (z - v.cz) / v.mpp;
  return [v.width / 2 + c * dx - s * dz, v.height / 2 + s * dx + c * dz];
}

export function screenToWorld(v: MapView, sx: number, sy: number): [number, number] {
  const c = Math.cos(v.rotation), s = Math.sin(v.rotation);
  const dx = sx - v.width / 2, dy = sy - v.height / 2;
  return [v.cx + (c * dx - s * dy) * v.mpp, v.cz + (s * dx + c * dy) * v.mpp];
}

export function drawMap(ctx: CanvasRenderingContext2D, model: MapModel, v: MapView, dpr: number, o: DrawOptions): void {
  const W = v.width * dpr, H = v.height * dpr;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (o.circular) {
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, Math.min(W, H) / 2, 0, Math.PI * 2);
    ctx.clip();
  }
  // Ocean
  const ocean = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H));
  ocean.addColorStop(0, '#0f2a3d');
  ocean.addColorStop(1, '#091a27');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, W, H);

  applyView(ctx, v, dpr);
  // The transform scales world metres by dpr/mpp, so N CSS pixels of line width = N * mpp metres.
  const px = v.mpp;

  // Land with district tints and borders, clipped to the coastline.
  ctx.save();
  ctx.fillStyle = '#2e3338';
  ctx.fill(model.coast);
  for (const isl of model.islands) ctx.fill(isl);
  ctx.clip(model.coast);
  for (const d of model.districts) {
    ctx.fillStyle = d.tint;
    ctx.fill(d.path);
  }
  ctx.lineWidth = 1.2 * px;
  ctx.strokeStyle = 'rgba(214, 222, 230, 0.13)';
  ctx.stroke(model.districtBorders);
  ctx.restore();
  for (const isl of model.islands) { ctx.fillStyle = '#2c2e35'; ctx.fill(isl); }

  for (const s of model.special) {
    ctx.fillStyle = s.kind === 'wetlands' ? '#25382f' : s.kind === 'airport' ? '#353840' : '#30323a';
    ctx.fill(s.path);
  }
  ctx.fillStyle = '#28432f';
  for (const p of model.parks) ctx.fill(p);
  ctx.fillStyle = '#5c533d';
  for (const p of model.beaches) ctx.fill(p);
  for (const w of model.water) {
    ctx.fillStyle = w.inland ? '#173f5c' : '#0f2a3d';
    ctx.fill(w.path);
  }
  // Shoreline
  ctx.lineWidth = 1.5 * px;
  ctx.strokeStyle = 'rgba(120, 180, 220, 0.35)';
  ctx.stroke(model.coast);

  // Rail
  ctx.lineWidth = Math.max(1.6 * px, 6);
  ctx.strokeStyle = '#6d747c';
  ctx.setLineDash([]);
  for (const r of model.rail) ctx.stroke(r);
  ctx.lineWidth = Math.max(0.8 * px, 3);
  ctx.strokeStyle = '#c9ced4';
  ctx.setLineDash([Math.max(8 * px, 20), Math.max(8 * px, 20)]);
  for (const r of model.rail) ctx.stroke(r);
  ctx.setLineDash([]);

  // Roads: casing pass then fill pass, culled by view radius.
  const viewR = Math.hypot(v.width, v.height) * 0.5 * v.mpp;
  const visible = model.roads.filter((r) => r.maxX >= v.cx - viewR && r.minX <= v.cx + viewR && r.maxZ >= v.cz - viewR && r.minZ <= v.cz + viewR);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const showLocal = v.mpp < 6;
  for (const pass of [0, 1] as const) {
    for (const r of visible) {
      if (r.cls === 'local' && !showLocal) continue;
      const st = ROAD_STYLE[r.cls];
      const w = Math.max(st.minPx * px, r.width);
      ctx.lineWidth = pass === 0 ? w + 1.6 * px : w;
      ctx.strokeStyle = pass === 0 ? st.casing : st.color;
      ctx.stroke(r.path);
    }
  }

  if (o.route && o.route.x.length > 1) {
    const { x, z } = o.route;
    ctx.beginPath();
    ctx.moveTo(x[0]!, z[0]!);
    for (let i = 1; i < x.length; i++) ctx.lineTo(x[i]!, z[i]!);
    ctx.lineWidth = 7.5 * px;
    ctx.strokeStyle = 'rgba(12, 9, 16, 0.78)';
    ctx.stroke();
    ctx.lineWidth = 4.5 * px;
    ctx.strokeStyle = waypointColor(o.waypoint?.kind);
    ctx.stroke();
  }

  if (o.reference) {
    const rf = o.reference;
    ctx.save();
    ctx.globalAlpha = rf.opacity;
    ctx.translate(rf.x, rf.z);
    ctx.rotate(rf.rotation);
    ctx.drawImage(rf.image, 0, 0, rf.width, rf.height);
    ctx.restore();
  }

  // Screen-space overlays: labels, blips, waypoint, player.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (o.labels) drawLabels(ctx, model, v);
  if (o.waypoint) drawWaypoint(ctx, v, o.waypoint, !!o.circular);
  for (const blip of o.blips) drawBlip(ctx, v, blip, !!o.circular);
  if (o.player) {
    const [sx, sy] = worldToScreen(v, o.player.x, o.player.z);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(o.player.heading - v.rotation);
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawLabels(ctx: CanvasRenderingContext2D, model: MapModel, v: MapView): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Most important first; a label that would overlap an already placed one is skipped.
  const placed: Array<[number, number, number, number]> = [];
  const order = [...model.labels].sort((a, b) => a.tier - b.tier);
  for (const l of order) {
    if (l.tier === 2 && v.mpp > 14) continue;
    if (l.tier === 1 && v.mpp > 30) continue;
    const [sx, sy] = worldToScreen(v, l.x, l.z);
    if (sx < -100 || sy < -40 || sx > v.width + 100 || sy > v.height + 40) continue;
    const size = l.tier === 0 ? 17 : l.tier === 1 ? 13 : 12;
    ctx.font = `${l.tier === 2 ? 'italic 500' : '700'} ${size}px "Barlow Condensed", sans-serif`;
    const text = l.tier === 2 ? l.text : l.text.toUpperCase();
    const hw = ctx.measureText(text).width / 2 + 4, hh = size / 2 + 2;
    const box: [number, number, number, number] = [sx - hw, sy - hh, sx + hw, sy + hh];
    if (placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) continue;
    placed.push(box);
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(5, 8, 12, 0.85)';
    ctx.strokeText(text, sx, sy);
    ctx.fillStyle = l.tier === 2 ? '#8fc3e6' : l.tier === 0 ? '#ffd2a1' : '#d7dde3';
    ctx.fillText(text, sx, sy);
  }
}

function clampToCircle(v: MapView, sx: number, sy: number, inset: number): [number, number, boolean] {
  const cx = v.width / 2, cy = v.height / 2, r = Math.min(v.width, v.height) / 2 - inset;
  const dx = sx - cx, dy = sy - cy, d = Math.hypot(dx, dy);
  if (d <= r) return [sx, sy, false];
  return [cx + (dx / d) * r, cy + (dy / d) * r, true];
}

function drawBlip(ctx: CanvasRenderingContext2D, v: MapView, blip: Blip, circular: boolean): void {
  let [sx, sy] = worldToScreen(v, blip.x, blip.z);
  let clamped = false;
  if (circular) {
    if (!blip.pinned) {
      const r = Math.min(v.width, v.height) / 2;
      if (Math.hypot(sx - v.width / 2, sy - v.height / 2) > r - 6) return;
    } else [sx, sy, clamped] = clampToCircle(v, sx, sy, 9);
  } else if (sx < -20 || sy < -20 || sx > v.width + 20 || sy > v.height + 20) return;
  const color = blip.color ?? BLIP_COLORS[blip.icon];
  ctx.save();
  ctx.translate(sx, sy);
  ctx.beginPath();
  ctx.arc(0, 0, clamped ? 5 : 7, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#0a0d11';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  if (!clamped) {
    ctx.fillStyle = '#0a0d11';
    ctx.font = '700 9px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(BLIP_GLYPH[blip.icon], 0, 0.5);
  }
  ctx.restore();
}

const BLIP_GLYPH: Record<BlipIcon, string> = {
  player: '', mission: '!', property: 'H', business: '$', shop: 'S', garage: 'G', police: 'P', hospital: '+',
  vehicle: 'V', race: 'R', activity: 'A', friend: 'F', target: 'X', poi: '•',
};

/** Violet for the player's own waypoint, the mission yellow for a mission's. */
export function waypointColor(kind: WaypointKind | undefined): string {
  return kind === 'mission' ? BLIP_COLORS.mission : '#c86bff';
}

function drawWaypoint(ctx: CanvasRenderingContext2D, v: MapView, w: { x: number; z: number; kind?: WaypointKind }, circular: boolean): void {
  let [sx, sy] = worldToScreen(v, w.x, w.z);
  if (circular) [sx, sy] = clampToCircle(v, sx, sy, 10);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-7, -14);
  ctx.arc(0, -15, 7, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = waypointColor(w.kind);
  ctx.strokeStyle = '#120a16';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function polyPath(points: ReadonlyArray<readonly [number, number]>, close: boolean): Path2D {
  const p = new Path2D();
  points.forEach(([x, z], i) => (i ? p.lineTo(x, z) : p.moveTo(x, z)));
  if (close) p.closePath();
  return p;
}

function centroid(points: ReadonlyArray<readonly [number, number]>): [number, number] {
  let x = 0, z = 0;
  for (const p of points) { x += p[0]; z += p[1]; }
  return [x / points.length, z / points.length];
}
