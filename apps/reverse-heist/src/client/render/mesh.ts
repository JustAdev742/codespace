// Low-poly models for the CCTV renderer.
//
// A prop is built once per scene as a list of flat faces in its own frame:
// `a` runs across its front, `b` from the front edge into it, `z` up. The
// frame maps that onto the map (props only ever face along a grid axis).
// Every face keeps an outward normal, for culling and a fixed key light, and
// small details (screens, wheels, handles) ride on a parent face as decals so
// they are always painted straight after it and never fight it for depth.

export type V3 = [number, number, number];
export type RGB = [number, number, number];

export interface Deco {
  /** horizontal lines at these height fractions */
  h?: number[];
  /** vertical divisions */
  v?: number;
  /** rows of blinking status LEDs */
  leds?: number;
  /** a combination dial in the middle */
  dial?: boolean;
  /** a handle in every cell of the h/v grid: a locker bar, a drawer pull or a keyhole */
  knobs?: "bar" | "pull" | "key";
  /** diagonal hazard stripes */
  stripes?: boolean;
  /** line colour */
  col?: string;
  /** flat washes over a band of the face's height: from, to (fractions), colour */
  fills?: [number, number, string][];
}

export interface Face {
  pts: V3[];
  rgb: RGB;
  light: number;
  /** a door opening's edge faces: lit by whichever side is brighter */
  light2?: number;
  shade: number;
  /** outward normal of a one-sided vertical face (walls, box sides) */
  n?: [number, number];
  /** horizontal top face at this height (culled when the camera is below it) */
  top?: number;
  /** dynamic door part */
  door?: number;
  part?: "shutter" | "led";
  glass?: boolean;
  /** self-lit (screens, LEDs, exit signs): ignores the room's light level */
  emit?: RGB;
  /** blinking emissive, phase 0..1 */
  blink?: number;
  /** additive halo around an emissive face, as a multiple of its size */
  glow?: number;
  deco?: Deco;
  /** a round shape (foliage, lamp head): drawn as a shaded disc */
  ball?: { c: V3; r: number };
  /** outward normal of a model face, any orientation (culling) */
  nrm?: V3;
  /** painted straight after this face, and only when it is */
  decals?: Face[];
  /** rests on a surface this high: painted after the model's lower parts while the camera is above it */
  lay?: number;
  /** small detail, left out of thumbnails */
  fine?: boolean;
  /** opaque but glossy (car glass, a dark screen): catches a reflection streak */
  gloss?: boolean;
  /** warmth in the thermal palette, 0..1 (running machines) */
  heat?: number;
  /** centroid, cached on first use */
  c?: V3;
  /** surface material of building fabric (floors, walls, ceilings), for the 3D engine's textures */
  mat?: string;
}

/** One object, sorted against walls and people as a unit. */
export interface Model {
  x: number;
  y: number;
  /** height of the bounding sphere's centre, and its radius (frustum culling) */
  zc: number;
  r: number;
  faces: Face[];
  /** a door's state-dependent part: drawn only while that door is shut (0) or open (1) */
  door?: number;
  when?: 0 | 1;
  /**
   * A modelled prop the 3D engine may draw in place of these faces: where it stands, which way
   * its nose points (unit), its length, width and height in metres, which of its kind it is
   * (0..1) and its paint.
   */
  stand?: { kind: "car" | "van"; x: number; y: number; dx: number; dy: number; len: number; wid: number; tall: number; pick: number; paint: [number, number, number] };
}

export const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Fixed key light for props: from overhead and a little north-west, like the walls' shading. */
export function shadeN(n: V3): number {
  return 0.89 - 0.05 * n[0] - 0.07 * n[1] + (n[2] > 0 ? 0.23 * n[2] : 0.25 * n[2]);
}

export function centroid(pts: V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const q of pts) {
    x += q[0];
    y += q[1];
    z += q[2];
  }
  const k = 1 / pts.length;
  return [x * k, y * k, z * k];
}

/** Newell's method: a robust normal for a (nearly) planar polygon. */
function newell(pts: V3[]): V3 {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

export const lighten = (c: RGB, k: number): RGB => [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)];

export interface FaceOpts {
  heat?: number;
  lay?: number;
  fine?: boolean;
  gloss?: boolean;
  glass?: boolean;
  emit?: RGB;
  glow?: number;
  blink?: number;
  deco?: Deco;
  /** override the key-light shading */
  shade?: number;
}

export type Side = "front" | "back" | "left" | "right" | "top" | "bottom";
type BoxFaces = Record<Side, Face | null>;

/**
 * A prop's frame on its footprint: `front` is the outward direction of the
 * edge that b = 0 lies on. a runs along that edge, b into the prop.
 */
export class Frame {
  readonly A: number;
  readonly B: number;
  private ox: number;
  private oy: number;
  private ax: [number, number];
  private bx: [number, number];
  constructor(x: number, y: number, w: number, h: number, front: [number, number]) {
    this.bx = [-front[0], -front[1]];
    this.ax = [-this.bx[1], this.bx[0]];
    this.A = Math.abs(this.ax[0]) * w + Math.abs(this.ax[1]) * h;
    this.B = Math.abs(this.bx[0]) * w + Math.abs(this.bx[1]) * h;
    this.ox = this.ax[0] < 0 || this.bx[0] < 0 ? x + w : x;
    this.oy = this.ax[1] < 0 || this.bx[1] < 0 ? y + h : y;
  }
  w(a: number, b: number, z: number): V3 {
    return [this.ox + a * this.ax[0] + b * this.bx[0], this.oy + a * this.ax[1] + b * this.bx[1], z];
  }
}

export class Mesh {
  readonly faces: Face[] = [];
  constructor(
    readonly F: Frame,
    readonly light: number,
    private shadows: number[],
  ) {}

  private make(pts: V3[], rgb: RGB, inside: V3 | null, o: FaceOpts): Face {
    let nrm = newell(pts);
    if (inside) {
      const c = centroid(pts);
      if ((c[0] - inside[0]) * nrm[0] + (c[1] - inside[1]) * nrm[1] + (c[2] - inside[2]) * nrm[2] < 0) nrm = [-nrm[0], -nrm[1], -nrm[2]];
    }
    const f: Face = { pts, rgb, light: this.light, shade: o.shade ?? shadeN(nrm), nrm };
    if (o.heat) f.heat = o.heat;
    if (o.lay !== undefined) f.lay = o.lay;
    if (o.fine) f.fine = true;
    if (o.gloss) f.gloss = true;
    if (o.glass) {
      // glass shows from both sides
      f.glass = true;
      delete f.nrm;
    }
    if (o.emit) {
      f.emit = o.emit;
      f.glow = o.glow ?? 0;
      if (o.blink !== undefined) f.blink = o.blink;
    }
    if (o.deco) f.deco = o.deco;
    return f;
  }

  /** A free polygon in local coordinates, facing away from `inside` (or as wound, without it). */
  poly(local: [number, number, number][], rgb: RGB, o: FaceOpts = {}, inside?: [number, number, number]): Face {
    const f = this.make(
      local.map(([a, b, z]) => this.F.w(a, b, z)),
      rgb,
      inside ? this.F.w(inside[0], inside[1], inside[2]) : null,
      o,
    );
    this.faces.push(f);
    return f;
  }

  /**
   * An axis-aligned box. Vertical faces list their bottom edge first, so h/v
   * decoration and decals map across (u) and up (v); the top maps u across
   * and v from front to back. The bottom is only built where a robot's
   * camera could ever see it.
   */
  box(
    a0: number,
    a1: number,
    b0: number,
    b1: number,
    z0: number,
    z1: number,
    rgb: RGB,
    o: FaceOpts & { skip?: (Side | false)[]; decos?: Partial<Record<Side, Deco>>; topRgb?: RGB } = {},
  ): BoxFaces {
    const P = (a: number, b: number, z: number) => this.F.w(a, b, z);
    const inside = P((a0 + a1) / 2, (b0 + b1) / 2, (z0 + z1) / 2);
    const quads: Record<Side, V3[]> = {
      front: [P(a0, b0, z0), P(a1, b0, z0), P(a1, b0, z1), P(a0, b0, z1)],
      back: [P(a1, b1, z0), P(a0, b1, z0), P(a0, b1, z1), P(a1, b1, z1)],
      left: [P(a0, b1, z0), P(a0, b0, z0), P(a0, b0, z1), P(a0, b1, z1)],
      right: [P(a1, b0, z0), P(a1, b1, z0), P(a1, b1, z1), P(a1, b0, z1)],
      top: [P(a0, b0, z1), P(a1, b0, z1), P(a1, b1, z1), P(a0, b1, z1)],
      bottom: [P(a0, b1, z0), P(a1, b1, z0), P(a1, b0, z0), P(a0, b0, z0)],
    };
    const out: BoxFaces = { front: null, back: null, left: null, right: null, top: null, bottom: null };
    for (const side of ["front", "back", "left", "right", "top", "bottom"] as Side[]) {
      if (o.skip?.includes(side)) continue;
      if (side === "bottom" && z0 < 0.5) continue;
      const deco = o.decos?.[side] ?? (side === "top" || side === "bottom" ? undefined : o.deco);
      const f = this.make(quads[side], side === "top" && o.topRgb ? o.topRgb : rgb, inside, { ...o, deco });
      this.faces.push(f);
      out[side] = f;
    }
    return out;
  }

  /**
   * A profile in (b, z) swept across a from a0 to a1: car bodies, sloped
   * desks, reclined backrests. `inset` pulls each profile vertex in from both
   * sides (a car's tumblehome). Strip i runs from vertex i to vertex i + 1.
   */
  extrude(
    profile: [number, number][],
    a0: number,
    a1: number,
    rgb: RGB,
    o: FaceOpts & { inset?: number[]; strip?: (i: number) => (FaceOpts & { rgb?: RGB }) | null; sideRgb?: RGB; sideOpts?: FaceOpts } = {},
  ): { left: Face; right: Face; strips: (Face | null)[] } {
    const n = profile.length;
    const ins = (i: number) => o.inset?.[i] ?? 0;
    let cb = 0;
    let cz = 0;
    for (const [b, z] of profile) {
      cb += b;
      cz += z;
    }
    const inside = this.F.w((a0 + a1) / 2, cb / n, cz / n);
    const L = profile.map(([b, z], i) => this.F.w(a0 + ins(i), b, z));
    const R = profile.map(([b, z], i) => this.F.w(a1 - ins(i), b, z));
    const side = { ...o, ...o.sideOpts };
    const left = this.make(L.slice().reverse(), o.sideRgb ?? rgb, inside, side);
    const right = this.make(R, o.sideRgb ?? rgb, inside, side);
    this.faces.push(left, right);
    const strips: (Face | null)[] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const so = o.strip ? o.strip(i) : {};
      if (so === null) {
        strips.push(null);
        continue;
      }
      const f = this.make([L[i], R[i], R[j], L[j]], so.rgb ?? rgb, inside, { ...o, ...so });
      this.faces.push(f);
      strips.push(f);
    }
    return { left, right, strips };
  }

  /**
   * A prism around an axis (z: pots, pipes; a or b: tanks, rollers).
   * c1, c2 are the centre's other two coordinates, in (a, b, z) order.
   */
  cyl(
    axis: "z" | "a" | "b",
    c1: number,
    c2: number,
    from: number,
    to: number,
    r0: number,
    r1: number,
    sides: number,
    rgb: RGB,
    o: FaceOpts & { caps?: [boolean, boolean]; capRgb?: RGB; capDeco?: Deco } = {},
  ): { ring: Face[]; cap0: Face | null; cap1: Face | null } {
    const at = (t: number, r: number, ang: number): V3 => {
      const u = Math.cos(ang) * r;
      const v = Math.sin(ang) * r;
      if (axis === "z") return this.F.w(c1 + u, c2 + v, t);
      if (axis === "a") return this.F.w(t, c1 + u, c2 + v);
      return this.F.w(c1 + u, t, c2 + v);
    };
    const mid = (from + to) / 2;
    const inside = axis === "z" ? this.F.w(c1, c2, mid) : axis === "a" ? this.F.w(mid, c1, c2) : this.F.w(c1, mid, c2);
    const r0s: V3[] = [];
    const r1s: V3[] = [];
    for (let k = 0; k < sides; k++) {
      const ang = ((k + 0.5) / sides) * Math.PI * 2;
      r0s.push(at(from, r0, ang));
      r1s.push(at(to, r1, ang));
    }
    const ring: Face[] = [];
    for (let k = 0; k < sides; k++) {
      const k2 = (k + 1) % sides;
      const f = this.make([r0s[k], r0s[k2], r1s[k2], r1s[k]], rgb, inside, o);
      this.faces.push(f);
      ring.push(f);
    }
    const [c0, c1on] = o.caps ?? [true, true];
    let cap0: Face | null = null;
    let cap1: Face | null = null;
    if (c0) {
      cap0 = this.make(r0s.slice().reverse(), o.capRgb ?? rgb, inside, { ...o, deco: o.capDeco });
      this.faces.push(cap0);
    }
    if (c1on) {
      cap1 = this.make(r1s, o.capRgb ?? rgb, inside, { ...o, deco: o.capDeco });
      this.faces.push(cap1);
    }
    return { ring, cap0, cap1 };
  }

  /** A shaded disc (foliage). */
  ball(a: number, b: number, z: number, r: number, rgb: RGB, o: FaceOpts = {}): Face {
    const c = this.F.w(a, b, z);
    const f: Face = { pts: [c], ball: { c, r }, rgb, light: this.light, shade: 1 };
    if (o.lay !== undefined) f.lay = o.lay;
    this.faces.push(f);
    return f;
  }

  /** A patch on a quad face, by fractions across (u) and up (v), standing just proud of it. */
  decal(parent: Face | null, u0: number, u1: number, v0: number, v1: number, rgb: RGB, o: FaceOpts = {}): Face | null {
    if (!parent || parent.pts.length !== 4) return null;
    const [p0, p1, p2, p3] = parent.pts;
    const n = parent.nrm ?? [0, 0, 1];
    const e = 0.006;
    const at = (u: number, v: number): V3 => {
      const bx = p0[0] + (p1[0] - p0[0]) * u;
      const by = p0[1] + (p1[1] - p0[1]) * u;
      const bz = p0[2] + (p1[2] - p0[2]) * u;
      const tx = p3[0] + (p2[0] - p3[0]) * u;
      const ty = p3[1] + (p2[1] - p3[1]) * u;
      const tz = p3[2] + (p2[2] - p3[2]) * u;
      return [bx + (tx - bx) * v + n[0] * e, by + (ty - by) * v + n[1] * e, bz + (tz - bz) * v + n[2] * e];
    };
    return this.attach(parent, [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)], rgb, o);
  }

  /** A decal polygon given in local coordinates on the parent's plane (wheels, window shapes). */
  decalPoly(parent: Face | null, local: [number, number, number][], rgb: RGB, o: FaceOpts = {}): Face | null {
    if (!parent) return null;
    const n = parent.nrm ?? [0, 0, 1];
    const e = 0.006;
    const pts = local.map(([a, b, z]) => {
      const q = this.F.w(a, b, z);
      return [q[0] + n[0] * e, q[1] + n[1] * e, q[2] + n[2] * e] as V3;
    });
    return this.attach(parent, pts, rgb, o);
  }

  private attach(parent: Face, pts: V3[], rgb: RGB, o: FaceOpts): Face {
    const f: Face = { pts, rgb, light: this.light, shade: o.shade ?? parent.shade };
    if (o.emit) {
      f.emit = o.emit;
      f.glow = o.glow ?? 0;
      if (o.blink !== undefined) f.blink = o.blink;
    }
    if (o.fine) f.fine = true;
    if (o.gloss) f.gloss = true;
    if (o.deco) f.deco = o.deco;
    if (o.heat) f.heat = o.heat;
    (parent.decals ??= []).push(f);
    return f;
  }

  /** A soft contact shadow on the floor under part of the prop; k scales its darkness. */
  shadow(a0: number, a1: number, b0: number, b1: number, k: number) {
    const p = this.F.w(a0, b0, 0);
    const q = this.F.w(a1, b1, 0);
    this.shadows.push(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1]), k, this.light);
  }

  model(): Model {
    return modelOf(this.faces);
  }
}

/** Bounds of a set of faces, as a model sorted and culled as one object. */
export function modelOf(faces: Face[]): Model {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const f of faces)
    for (const q of f.ball ? [[f.ball.c[0] - f.ball.r, f.ball.c[1] - f.ball.r, f.ball.c[2] - f.ball.r] as V3, [f.ball.c[0] + f.ball.r, f.ball.c[1] + f.ball.r, f.ball.c[2] + f.ball.r] as V3] : f.pts) {
      if (q[0] < x0) x0 = q[0];
      if (q[0] > x1) x1 = q[0];
      if (q[1] < y0) y0 = q[1];
      if (q[1] > y1) y1 = q[1];
      if (q[2] < z0) z0 = q[2];
      if (q[2] > z1) z1 = q[2];
    }
  return {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    zc: (z0 + z1) / 2,
    r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 0.05,
    faces,
  };
}
