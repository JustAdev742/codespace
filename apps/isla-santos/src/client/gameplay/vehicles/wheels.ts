/**
 * Procedural wheels: tyre, rim and brake, built once per size and style and shared by every car
 * that uses them.
 *
 * The Meshy bodies come with their wheels moulded into the arches; the asset pipeline
 * (tools/assets/process-vehicle.mjs) cuts those out, and these wheels turn, steer and ride the
 * suspension in their place.
 *
 * Wheel frame: the axle runs along x and +x is the outer face of a right-hand wheel (a left
 * wheel mirrors it with scale.x = -1); y up, z backward, as in the body frame.
 *   tyre   lathe of a sidewall-and-tread profile (bulged sidewalls, rounded shoulders, grooves)
 *   rim    lip and barrel (lathe) plus a face with windows between the spokes (extruded shape)
 *   brake  disc, hat and caliper in one vertex-coloured mesh; it steers but does not turn,
 *          which nobody can see on a plain disc
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RimStyle } from '../../../shared/content/vehicles';

export interface WheelSpec {
  /** Tyre outer radius. */
  radius: number;
  /** Rim radius (tyre bead). */
  rimRadius: number;
  /** Tyre width. */
  width: number;
  rim: RimStyle;
}

export interface WheelGeometries {
  tyre: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  brake: THREE.BufferGeometry;
}

const geoCache = new Map<string, WheelGeometries>();
const lowCache = new Map<string, WheelGeometries>();

/** Lathe around y, then turned so the axle is x. Points are (radius, axial position). */
function latheX(points: [number, number][], segments: number): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(points.map(([r, a]) => new THREE.Vector2(r, a)), segments);
  g.rotateZ(-Math.PI / 2);
  return g;
}

/** Tyre cross-section from the inner bead round the tread to the outer bead. */
function tyreProfile(R: number, rb: number, w: number, grooves: boolean): [number, number][] {
  const h = w / 2;
  const s = R - rb;
  const side = (sign: number): [number, number][] => [
    [rb + 0.004, sign * (h - 0.022)],
    [rb + 0.22 * s, sign * (h + 0.001)],
    [rb + 0.52 * s, sign * (h + 0.007)],
    [rb + 0.8 * s, sign * (h + 0.002)],
    [R - 0.024, sign * (h - 0.01)],
    [R - 0.007, sign * (h - 0.028)],
  ];
  const tread: [number, number][] = [];
  const t = h - 0.045;
  tread.push([R, -t]);
  if (grooves) {
    for (const g of [-0.5 * t, 0, 0.5 * t]) {
      tread.push([R, g - 0.007], [R - 0.008, g - 0.004], [R - 0.008, g + 0.004], [R, g + 0.007]);
    }
  }
  tread.push([R, t]);
  // A lathe's normals face outward when the profile runs towards +axial along the outside.
  return [...side(-1), ...tread, ...side(1).reverse()];
}

/** Rim lip and barrel: the outer lip ring, then the inside of the barrel back to the inner bead. */
function rimBarrel(rb: number, w: number, segments: number): THREE.BufferGeometry {
  const h = w / 2;
  return latheX([
    [rb - 0.012, -h + 0.03],
    [rb - 0.012, h - 0.04],
    [rb - 0.006, h - 0.026],
    [rb + 0.004, h - 0.018],
    [rb + 0.013, h - 0.02],
    [rb + 0.015, h - 0.027],
    [rb + 0.006, h - 0.034],
  ], segments);
}

interface Spoke {
  angle: number;
  /** Half-width at the hub and at the rim (m). */
  hub: number;
  rim: number;
}

/** Window between two spokes, an annular sector with edges parallel to the spokes. */
function spokeWindow(a: Spoke, b: Spoke, rin: number, rout: number, twist = 0): THREE.Path | null {
  let span = b.angle - a.angle;
  if (span <= 0) span += Math.PI * 2;
  const half = (s: Spoke, r: number) => {
    const t = (r - rin) / (rout - rin);
    return Math.asin(Math.min(0.99, (s.hub + (s.rim - s.hub) * t) / r));
  };
  const steps = 6;
  const pts: THREE.Vector2[] = [];
  const at = (r: number, th: number) => pts.push(new THREE.Vector2(Math.cos(th) * r, Math.sin(th) * r));
  const tw = (r: number) => twist * ((r - rin) / (rout - rin));
  // Leading edge, hub to rim.
  for (let i = 0; i <= steps; i++) {
    const r = rin + ((rout - rin) * i) / steps;
    at(r, a.angle + half(a, r) + tw(r));
  }
  const th0 = a.angle + half(a, rout) + tw(rout), th1 = a.angle + span - half(b, rout) + tw(rout);
  if (th1 - th0 < 0.02) return null;
  const arc = Math.max(2, Math.ceil((th1 - th0) / 0.12));
  for (let i = 1; i < arc; i++) at(rout, th0 + ((th1 - th0) * i) / arc);
  // Trailing edge, rim to hub.
  for (let i = steps; i >= 0; i--) {
    const r = rin + ((rout - rin) * i) / steps;
    at(r, a.angle + span - half(b, r) + tw(r));
  }
  const ih0 = a.angle + half(a, rin), ih1 = a.angle + span - half(b, rin);
  const iarc = Math.max(1, Math.ceil((ih1 - ih0) / 0.2));
  for (let i = iarc - 1; i > 0; i--) at(rin, ih0 + ((ih1 - ih0) * i) / iarc);
  return new THREE.Path(pts);
}

function circlePath(cx: number, cy: number, r: number): THREE.Path {
  const p = new THREE.Path();
  p.absarc(cx, cy, r, 0, Math.PI * 2, false);
  return p;
}

/** Spokes and windows for a style, on a face of radius rf. */
function rimFace(style: RimStyle, rf: number): { shape: THREE.Shape; dish: number; depth: number } {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, rf, 0, Math.PI * 2, false);
  const spokes = (n: number, hub: number, rim: number, offset = 0): Spoke[] =>
    Array.from({ length: n }, (_, i) => ({ angle: offset + (i * Math.PI * 2) / n, hub, rim }));
  const ring = (list: Spoke[], rin: number, rout: number, twist = 0) => {
    for (let i = 0; i < list.length; i++) {
      const w = spokeWindow(list[i]!, list[(i + 1) % list.length]!, rin, rout, twist);
      if (w) shape.holes.push(w);
    }
  };
  let dish = 0.03, depth = 0.016;
  switch (style) {
    case 'spoke5':
      ring(spokes(5, 0.026, 0.02, Math.PI / 2), rf * 0.34, rf * 0.86);
      dish = 0.036;
      break;
    case 'spoke10':
      ring(spokes(10, 0.011, 0.009, Math.PI / 2), rf * 0.36, rf * 0.88);
      dish = 0.03;
      break;
    case 'twin5': {
      const list: Spoke[] = [];
      for (let i = 0; i < 5; i++) {
        const c = Math.PI / 2 + (i * Math.PI * 2) / 5;
        list.push({ angle: c - 0.12, hub: 0.009, rim: 0.008 }, { angle: c + 0.12, hub: 0.009, rim: 0.008 });
      }
      ring(list, rf * 0.36, rf * 0.88);
      dish = 0.034;
      break;
    }
    case 'mesh': {
      ring(spokes(10, 0.008, 0.007, Math.PI / 2), rf * 0.3, rf * 0.58);
      ring(spokes(20, 0.006, 0.006, Math.PI / 2 + Math.PI / 20), rf * 0.62, rf * 0.9);
      dish = 0.04;
      depth = 0.012;
      break;
    }
    case 'turbine':
      ring(spokes(14, 0.006, 0.012, Math.PI / 2), rf * 0.32, rf * 0.9, 0.55);
      dish = 0.02;
      break;
    case 'steel':
      for (let i = 0; i < 8; i++) {
        const th = (i * Math.PI * 2) / 8 + Math.PI / 8;
        shape.holes.push(circlePath(Math.cos(th) * rf * 0.6, Math.sin(th) * rf * 0.6, rf * 0.1));
      }
      dish = 0.022;
      depth = 0.008;
      break;
  }
  return { shape, dish, depth };
}

function buildRim(spec: WheelSpec, segments: number): THREE.BufferGeometry {
  const { rimRadius: rb, width: w } = spec;
  const h = w / 2;
  const rf = rb - 0.01;
  const { shape, dish, depth } = rimFace(spec.rim, rf);
  const face = new THREE.ExtrudeGeometry(shape, {
    depth, curveSegments: Math.max(10, segments >> 1), steps: 1,
    bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 1,
  });
  // Extruded along +z; turn it so it runs along +x, set back into the dish.
  face.rotateY(Math.PI / 2);
  const faceBack = h - 0.03 - dish - depth;
  face.translate(faceBack, 0, 0);

  // Centre cap and lug nuts stand proud of the face.
  const parts: THREE.BufferGeometry[] = [rimBarrel(rb, w, segments), face];
  const capR = spec.rim === 'steel' ? rf * 0.3 : rf * 0.2;
  const cap = new THREE.CylinderGeometry(capR, capR * 1.06, 0.014, Math.max(12, segments >> 1));
  cap.rotateZ(-Math.PI / 2);
  cap.translate(faceBack + depth + 0.007, 0, 0);
  parts.push(cap);
  if (spec.rim !== 'steel') {
    for (let i = 0; i < 5; i++) {
      const th = (i * Math.PI * 2) / 5;
      const nut = new THREE.CylinderGeometry(0.008, 0.009, 0.012, 6);
      nut.rotateZ(-Math.PI / 2);
      nut.translate(faceBack + depth + 0.003, Math.cos(th) * capR * 1.45, Math.sin(th) * capR * 1.45);
      parts.push(nut);
    }
  }
  // Each part keeps its own normals: smooth on the turned surfaces, flat on the extruded face.
  const merged = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
  for (const g of parts) g.dispose();
  return merged;
}

/** Coloured copy of a geometry for the merged brake mesh. */
function painted(g: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const n = ng.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
  ng.setAttribute('color', new THREE.BufferAttribute(c, 3));
  ng.deleteAttribute('uv');
  return ng;
}

function buildBrake(spec: WheelSpec, caliper: THREE.Color, segments: number): THREE.BufferGeometry {
  const { rimRadius: rb, width: w } = spec;
  const h = w / 2;
  const { dish, depth } = rimFace(spec.rim, rb - 0.01);
  const faceBack = h - 0.03 - dish - depth;
  const discA = faceBack - 0.05;
  const rd = rb * 0.8;
  const disc = new THREE.CylinderGeometry(rd, rd, 0.026, segments);
  disc.rotateZ(-Math.PI / 2);
  disc.translate(discA, 0, 0);
  const hat = new THREE.CylinderGeometry(rd * 0.42, rd * 0.42, faceBack - discA, Math.max(12, segments >> 1));
  hat.rotateZ(-Math.PI / 2);
  hat.translate((faceBack + discA) / 2, 0, 0);

  // Caliper: an arc straddling the disc behind the top of the wheel.
  const cal = new THREE.Shape();
  const c0 = -0.36, c1 = 0.36;
  cal.absarc(0, 0, rd + 0.014, c0, c1, false);
  cal.absarc(0, 0, rd - 0.055, c1, c0, true);
  const calGeo = new THREE.ExtrudeGeometry(cal, {
    depth: 0.062, curveSegments: 8, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1,
  });
  calGeo.rotateY(Math.PI / 2);
  // Shape angle 0 points along shape x, which rotateY maps to -z (forward): turn it to sit
  // up and to the rear (+z) of the hub.
  calGeo.rotateX(Math.PI / 2 + 0.75);
  calGeo.translate(discA - 0.031, 0, 0);

  const disc_ = painted(disc, new THREE.Color(0x6b6e73));
  const hat_ = painted(hat, new THREE.Color(0x3c3e42));
  const cal_ = painted(calGeo, caliper);
  const merged = mergeGeometries([disc_, hat_, cal_], false)!;
  for (const g of [disc, hat, calGeo, disc_, hat_, cal_]) g.dispose();
  return merged;
}

const key = (s: WheelSpec, extra = '') => `${s.rim}|${s.radius.toFixed(3)}|${s.rimRadius.toFixed(3)}|${s.width.toFixed(3)}|${extra}`;

/** Full-detail geometries (shared; never dispose them). */
export function wheelGeometries(spec: WheelSpec, caliperColor: string): WheelGeometries {
  const k = key(spec, caliperColor);
  let g = geoCache.get(k);
  if (!g) {
    g = {
      tyre: latheX(tyreProfile(spec.radius, spec.rimRadius, spec.width, true), 44),
      rim: buildRim(spec, 40),
      brake: buildBrake(spec, new THREE.Color(caliperColor), 28),
    };
    geoCache.set(k, g);
  }
  return g;
}

/** Distant wheels: a plain tyre and a flat rim disc. */
export function wheelGeometriesLow(spec: WheelSpec): WheelGeometries {
  const k = key(spec);
  let g = lowCache.get(k);
  if (!g) {
    const h = spec.width / 2;
    const R = spec.radius, rb = spec.rimRadius;
    const tyre = latheX([[rb, -h + 0.02], [R - 0.03, -h - 0.004], [R, -h + 0.035], [R, h - 0.035], [R - 0.03, h + 0.004], [rb, h - 0.02]], 14);
    const disc = new THREE.CircleGeometry(rb, 14);
    disc.rotateY(Math.PI / 2);
    disc.translate(h - 0.05, 0, 0);
    g = { tyre, rim: disc, brake: new THREE.BufferGeometry() };
    lowCache.set(k, g);
  }
  return g;
}

// --- materials ---------------------------------------------------------------------------------

const matCache = new Map<string, THREE.Material>();

function cached<T extends THREE.Material>(k: string, make: () => T): T {
  let m = matCache.get(k) as T | undefined;
  if (!m) {
    m = make();
    matCache.set(k, m);
  }
  return m;
}

export const tyreMaterial = () =>
  cached('tyre', () => new THREE.MeshStandardMaterial({ name: 'tyre', color: 0x1a1a1c, roughness: 0.9, metalness: 0 }));

export const rimMaterial = (color: string, style: RimStyle) =>
  cached(`rim|${color}|${style === 'steel'}`, () =>
    new THREE.MeshStandardMaterial({
      name: 'rim', color, side: THREE.DoubleSide,
      // Painted steel wheels are duller than polished alloys.
      metalness: style === 'steel' ? 0.45 : 0.9,
      roughness: style === 'steel' ? 0.5 : 0.26,
    }));

export const brakeMaterial = () =>
  cached('brake', () => new THREE.MeshStandardMaterial({ name: 'brake', vertexColors: true, metalness: 0.6, roughness: 0.42 }));

/** The dark inside of the wheel arches. */
export const linerMaterial = () =>
  cached('liner', () => new THREE.MeshStandardMaterial({ name: 'arch-liner', color: 0x0c0c0d, roughness: 1, metalness: 0, side: THREE.DoubleSide }));
