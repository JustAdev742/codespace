// Doors on the CCTV feeds. Each opening is lined with a frame under a lintel
// that sits flush with the walls either side, and the leaves show what the
// door is doing: a swing door stands open at right angles while someone goes
// through, glass and lift doors slide into their pockets, a roller shutter
// drops, the garage door lifts up under the ceiling, and the vault door swings
// out of its round bore. Every door is built twice, shut and open, and the
// feed draws whichever matches the door's state; anything that stands out of
// the opening when open (a swung leaf, the vault door, the lifted garage door)
// is its own model so it sorts against the room it stands in. Card readers
// are decals on the wall face beside the latch, their LED showing the lock.

import { idx, T_DOOR, T_WALL, type GameMap, type MapDoor } from "../../sim/map/build";
import type { DoorView } from "../../sim/views";
import { Frame, hash, Mesh, modelOf, type Face, type Model, type RGB, type V3 } from "./mesh";

export const DOOR_H = 2.2;
const SHUTTER_H = 2.65;
const GARAGE_H = 2.6;
/** frame (jamb) width across the opening */
const FR = 0.07;

export type DoorStyle = "swing" | "slide" | "lift" | "shutter" | "vault" | "garage";

/** What the wall either side of an opening looks like, so the lintel matches it. */
export interface WallSide {
  rgb: RGB;
  h: number;
  shade: number;
  light: number;
}

export interface DoorLayout {
  /** b = 0 is the face the door swings out of (or the lift landing, the vault antechamber, the street) */
  F: Frame;
  front: [number, number];
  style: DoorStyle;
  /** the hinge (and so the handle on the other side) */
  hingeLow: boolean;
  lintelH: number;
  /** an open tile just in front of the opening and one just behind it */
  frontTile: number;
  backTile: number;
}

const EXIT_GREEN: RGB = [70, 235, 125];
const CHROME: RGB = [168, 172, 176];
const KICK: RGB = [136, 140, 144];
const VISION: RGB = [40, 52, 62];
const GLASS: RGB = [150, 190, 200];
const ALU: RGB = [150, 156, 160];
const LIFT_STEEL: RGB = [172, 176, 180];
const SHUTTER: RGB = [118, 122, 124];
const GARAGE: RGB = [104, 108, 110];
const VAULT_FRAME: RGB = [98, 102, 100];
const VAULT_DOOR: RGB = [150, 154, 150];
const BORE: RGB = [96, 100, 98];
const FRAME_RGB: Record<DoorStyle, RGB> = {
  swing: [72, 76, 82],
  slide: ALU,
  lift: [160, 164, 168],
  shutter: [86, 90, 94],
  vault: VAULT_FRAME,
  garage: [84, 88, 92],
};

const layouts = new WeakMap<MapDoor, DoorLayout>();

export function doorLayout(map: GameMap, d: MapDoor): DoorLayout {
  const known = layouts.get(d);
  if (known) return known;
  const xs = d.def.tiles.map((t) => t[0]);
  const ys = d.def.tiles.map((t) => t[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const w = Math.max(...xs) + 1 - x0;
  const h = Math.max(...ys) + 1 - y0;
  const k = d.def.kind;
  const style: DoorStyle = k === "shutter" ? "shutter" : k === "vault" ? "vault" : k === "garage" ? "garage" : d.id.includes("elev") ? "lift" : d.def.glass ? "slide" : "swing";
  const room = (r: number) => (r >= 0 ? map.rooms[r] : null);
  const [r0, r1] = d.sides;
  // which side (-1: up/left, +1: down/right) the door opens towards
  let s: number;
  if (style === "vault") s = room(r1)?.id === "vault" ? -1 : 1;
  else if (k === "exterior" || k === "garage") s = r1 < 0 ? 1 : -1;
  else if (style === "lift") s = room(r1)?.id.startsWith("elev") ? -1 : 1;
  else s = (room(r0)?.def.level ?? -1) > (room(r1)?.def.level ?? -1) ? -1 : 1;
  const front: [number, number] = d.horizontal ? [0, s] : [s, 0];
  const F = new Frame(x0, y0, w, h, front);
  const tileAt = (a: number, b: number) => {
    const q = F.w(a, b, 0);
    return idx(Math.floor(q[0]), Math.floor(q[1]));
  };
  const L: DoorLayout = {
    F,
    front,
    style,
    hingeLow: hash(d.cx * 3.1, d.cy * 1.7) < 0.5,
    lintelH: style === "shutter" ? SHUTTER_H : style === "garage" ? GARAGE_H : DOOR_H,
    frontTile: tileAt(F.A / 2, -0.5),
    backTile: tileAt(F.A / 2, 1.5),
  };
  layouts.set(d, L);
  return L;
}

/** Whether the feed should draw a door's open build. */
export function shownOpen(map: GameMap, door: number, dv: DoorView): boolean {
  const k = map.doors[door].def.kind;
  if (k === "vault") return dv.vaultOpen;
  if (k === "shutter") return !dv.down && !dv.moving;
  return dv.open;
}

/**
 * The door's models: the opening shut, the opening open, and whatever stands
 * out of it when open. `wall` describes the wall face on an open tile with the
 * given outward normal; `doorLight` is the opening's own light group.
 */
export function buildDoor(map: GameMap, d: MapDoor, wall: (tile: number, n: [number, number]) => WallSide, doorLight: number, out: Model[]) {
  const L = doorLayout(map, d);
  const { F, style, lintelH } = L;
  const A = F.A;
  const fr = wall(L.frontTile, L.front);
  const bk = wall(L.backTile, [-L.front[0], -L.front[1]]);
  const exterior = d.def.kind === "exterior";
  const frameRgb = FRAME_RGB[style];

  for (const when of [0, 1] as const) {
    const mF = new Mesh(F, fr.light, []);
    const mB = new Mesh(F, bk.light, []);
    const mD = new Mesh(F, doorLight, []);

    // the lintel: flush with each wall, its soffit lined like the frame
    const lf = mF.poly(
      [
        [0, 0, lintelH],
        [A, 0, lintelH],
        [A, 0, fr.h],
        [0, 0, fr.h],
      ],
      fr.rgb,
      { shade: fr.shade },
      [A / 2, 0.5, lintelH + 0.2],
    );
    const lb = mB.poly(
      [
        [A, 1, lintelH],
        [0, 1, lintelH],
        [0, 1, bk.h],
        [A, 1, bk.h],
      ],
      bk.rgb,
      { shade: bk.shade },
      [A / 2, 0.5, lintelH + 0.2],
    );
    mD.poly(
      [
        [0, 0, lintelH],
        [0, 1, lintelH],
        [A, 1, lintelH],
        [A, 0, lintelH],
      ],
      frameRgb,
      {},
      [A / 2, 0.5, lintelH + 0.2],
    );
    // emergency exit signs stay lit on battery: inside an exit, both sides of a stair door
    const sign = (m: Mesh, face: Face, h: number) => {
      const v = (z: number) => (z - lintelH) / (h - lintelH);
      const u = 0.21 / A;
      m.decal(face, 0.5 - u, 0.5 + u, v(2.28), v(2.48), EXIT_GREEN, { emit: EXIT_GREEN, glow: 1.6 });
    };
    if (lintelH < 2.28) {
      if (exterior) sign(mB, lb, bk.h);
      else if (d.id.includes("stairs")) {
        sign(mF, lf, fr.h);
        sign(mB, lb, bk.h);
      }
    }

    if (style === "vault") vaultBore(mF, mB, mD, A, lintelH, when);
    else {
      // jambs, lining the reveals
      mD.box(0, FR, 0, 1, 0, lintelH, frameRgb, { skip: ["left", "top"] });
      mD.box(A - FR, A, 0, 1, 0, lintelH, frameRgb, { skip: ["right", "top"] });
    }

    if (style === "swing" && when === 0) {
      const t = 0.045;
      const leaf = mD.box(FR + 0.006, A - FR - 0.006, 0.05, 0.05 + t, 0.012, lintelH - 0.012, leafRgb(d));
      // the front face runs a = 0 → A, the back A → 0
      const kit = leafKit(d);
      leafDetails(mD, leaf.front, L.hingeLow, { ...kit, panic: false });
      leafDetails(mD, leaf.back, !L.hingeLow, { ...kit, panic: exterior });
    } else if (style === "slide") {
      const zt = lintelH - 0.16;
      // the operator housing across the head, with its motion sensor
      const hd = mD.box(FR, A - FR, 0.3, 0.7, zt, lintelH, frameRgb, { skip: ["top"] });
      mD.decal(hd.front, 0.46, 0.54, 0.3, 0.7, [34, 36, 40], { fine: true });
      mD.decal(hd.back, 0.46, 0.54, 0.3, 0.7, [34, 36, 40], { fine: true });
      if (when === 0) {
        glassLeaf(mD, FR, A / 2 + 0.025, 0.43, 0.49, zt, d.index);
        glassLeaf(mD, A / 2 - 0.025, A - FR, 0.51, 0.57, zt, d.index);
      } else {
        // slid into their pockets: only the leading stiles show
        mD.box(FR, FR + 0.05, 0.43, 0.49, 0, zt, ALU, { skip: ["top"] });
        mD.box(A - FR - 0.05, A - FR, 0.51, 0.57, 0, zt, ALU, { skip: ["top"] });
      }
    } else if (style === "lift") {
      const v = (z: number) => (z - lintelH) / (fr.h - lintelH);
      // floor indicator over the landing doors
      mF.decal(lf, 0.38, 0.62, v(2.3), v(2.42), [255, 150, 60], { emit: [255, 150, 60], glow: 0.6 });
      const half = A / 2;
      if (when === 0) {
        const l = mD.box(FR, half, 0.05, 0.09, 0.01, lintelH - 0.01, LIFT_STEEL, { gloss: true });
        mD.box(half, A - FR, 0.05, 0.09, 0.01, lintelH - 0.01, LIFT_STEEL, { gloss: true });
        mD.decal(l.front, 0.985, 1, 0, 1, [40, 42, 46]);
      } else {
        mD.box(FR, FR + 0.04, 0.05, 0.09, 0.01, lintelH - 0.01, LIFT_STEEL);
        mD.box(A - FR - 0.04, A - FR, 0.05, 0.09, 0.01, lintelH - 0.01, LIFT_STEEL);
      }
    } else if (style === "shutter") {
      const hz = lintelH - 0.3;
      // the coil housing and the guide channels stay put
      mD.box(FR, A - FR, 0.25, 0.75, hz, lintelH, [78, 82, 86], { skip: ["top"] });
      mD.box(FR, FR + 0.05, 0.42, 0.58, 0, hz, [60, 64, 68], { skip: ["left", "top"] });
      mD.box(A - FR - 0.05, A - FR, 0.42, 0.58, 0, hz, [60, 64, 68], { skip: ["right", "top"] });
      if (when === 0) {
        const c = mD.poly(
          [
            [FR + 0.05, 0.5, 0],
            [A - FR - 0.05, 0.5, 0],
            [A - FR - 0.05, 0.5, hz],
            [FR + 0.05, 0.5, hz],
          ],
          SHUTTER,
        );
        // seen from either side
        delete c.nrm;
        c.part = "shutter";
        c.door = d.index;
      }
    } else if (style === "garage" && when === 0) {
      const lines = { h: [0.25, 0.5, 0.75], col: "rgba(0,0,0,0.3)" };
      // on the inside face, where it runs up into the building
      const g = mD.box(FR, A - FR, 0.84, 0.9, 0.01, lintelH, GARAGE, { deco: lines });
      for (let i = 0; i < 5; i++) mD.decal(g.front, 0.08 + i * 0.18, 0.2 + i * 0.18, 0.6, 0.68, [30, 34, 40], { gloss: true, fine: true });
    }

    // faces turned to one side take that side's light; edges take the brighter
    for (const f of mD.faces) litFrom(f, L.front, fr.light, bk.light);
    const m = modelOf([...mF.faces, ...mB.faces, ...mD.faces]);
    m.door = d.index;
    m.when = when;
    out.push(m);
  }

  // what stands out of the opening when it is open
  if (style === "swing") {
    const m = new Mesh(F, fr.light, []);
    const t = 0.045;
    const a0 = FR + 0.006;
    const W = A - FR - 0.006 - a0;
    const ah = L.hingeLow ? a0 : A - FR - 0.006 - t;
    const leaf = m.box(ah, ah + t, 0.05 - W, 0.05, 0.012, lintelH - 0.012, leafRgb(d));
    // swung a quarter turn: the inside face ends up on the right with the hinge low, on the left with it high
    const kit = leafKit(d);
    leafDetails(m, leaf.left, true, { ...kit, panic: exterior && !L.hingeLow });
    leafDetails(m, leaf.right, false, { ...kit, panic: exterior && L.hingeLow });
    const o = m.model();
    o.door = d.index;
    o.when = 1;
    out.push(o);
  } else if (style === "vault") out.push(vaultDoorOpen(F, fr.light, A, lintelH, d.index));
  else if (style === "garage") {
    // lifted up under the ceiling, inside
    const m = new Mesh(F, bk.light, []);
    m.box(FR, A - FR, 0.95, 0.95 + lintelH - 0.1, lintelH + 0.04, lintelH + 0.1, GARAGE, { deco: { h: [0.5], col: "rgba(0,0,0,0.3)" } });
    const o = m.model();
    o.door = d.index;
    o.when = 1;
    out.push(o);
  }
}

function litFrom(f: Face, front: [number, number], frontLight: number, backLight: number) {
  const n = f.nrm;
  const k = n ? n[0] * front[0] + n[1] * front[1] : 0;
  f.light = k < -0.5 ? backLight : frontLight;
  if (Math.abs(k) <= 0.5) f.light2 = backLight;
  if (f.decals)
    for (const dc of f.decals) {
      dc.light = f.light;
      if (f.light2 !== undefined) dc.light2 = f.light2;
    }
}

function leafRgb(d: MapDoor): RGB {
  if (d.def.kind === "exterior") return [78, 92, 86];
  return d.floor === 0 ? [128, 98, 70] : [104, 112, 120];
}

/** Steel service doors and stair doors have a vision panel; the ground floor's timber ones are panelled. */
function leafKit(d: MapDoor) {
  const exterior = d.def.kind === "exterior";
  return { wood: d.floor === 0 && !exterior, vision: !exterior && (d.floor === 1 || d.id.includes("stairs")) };
}

/** Kick plate, panels or a vision panel, and a lever handle or panic bar; `latchU1` puts the latch at u = 1. */
function leafDetails(m: Mesh, face: Face | null, latchU1: boolean, o: { wood: boolean; vision: boolean; panic: boolean }) {
  if (!face) return;
  const U = (u0: number, u1: number): [number, number] => (latchU1 ? [u0, u1] : [1 - u1, 1 - u0]);
  m.decal(face, 0.03, 0.97, 0, 0.1, KICK, { fine: true });
  if (o.wood) {
    const dark: RGB = [104, 78, 56];
    if (!o.vision) m.decal(face, 0.16, 0.84, 0.56, 0.9, dark, { fine: true });
    m.decal(face, 0.16, 0.84, 0.14, 0.46, dark, { fine: true });
  }
  if (o.vision) {
    const [u0, u1] = U(0.54, 0.74);
    m.decal(face, u0, u1, 0.52, 0.84, VISION, { gloss: true });
  }
  if (o.panic) {
    const [u0, u1] = U(0.1, 0.94);
    m.decal(face, u0, u1, 0.43, 0.48, CHROME);
  } else {
    const [u0, u1] = U(0.86, 0.92);
    m.decal(face, u0, u1, 0.42, 0.5, [60, 62, 66], { fine: true });
    const [h0, h1] = U(0.78, 0.92);
    m.decal(face, h0, h1, 0.455, 0.472, CHROME);
  }
}

/** A frameless-look glass leaf: aluminium stiles and rails round a pane with a safety band. */
function glassLeaf(m: Mesh, aL: number, aR: number, b0: number, b1: number, zt: number, door: number) {
  const S = 0.05;
  m.box(aL, aL + S, b0, b1, 0, zt, ALU, { skip: ["top"] });
  m.box(aR - S, aR, b0, b1, 0, zt, ALU, { skip: ["top"] });
  m.box(aL + S, aR - S, b0, b1, 0, 0.1, ALU, { skip: ["left", "right"] });
  m.box(aL + S, aR - S, b0, b1, zt - 0.06, zt, ALU, { skip: ["left", "right", "top"] });
  const bm = (b0 + b1) / 2;
  const g = m.poly(
    [
      [aL + S, bm, 0.1],
      [aR - S, bm, 0.1],
      [aR - S, bm, zt - 0.06],
      [aL + S, bm, zt - 0.06],
    ],
    GLASS,
    { glass: true },
  );
  g.door = door;
  const v = (z: number) => (z - 0.1) / (zt - 0.16);
  m.decal(g, 0.03, 0.97, v(1.42), v(1.48), [196, 202, 206], { fine: true });
}

const VN = 24;
const VR = 0.92;

/** The vault's steel face plates round a circular bore; shut, the door fills the front half of it. */
function vaultBore(mF: Mesh, mB: Mesh, mD: Mesh, A: number, lintelH: number, when: 0 | 1) {
  const cx = A / 2;
  const cz = lintelH / 2;
  const ang = (k: number) => (k / VN) * Math.PI * 2;
  const edge = (q: number): [number, number] => [
    [A, cz],
    [cx, lintelH],
    [0, cz],
    [cx, 0],
  ][q % 4] as [number, number];
  const corners: [number, number][] = [
    [A, lintelH],
    [0, lintelH],
    [0, 0],
    [A, 0],
  ];
  for (const b of [0, 1]) {
    const m = b === 0 ? mF : mB;
    for (let q = 0; q < 4; q++) {
      const pts: [number, number, number][] = [];
      const e0 = edge(q);
      const e1 = edge(q + 1);
      pts.push([e0[0], b, e0[1]], [corners[q][0], b, corners[q][1]], [e1[0], b, e1[1]]);
      for (let k = ((q + 1) * VN) / 4; k >= (q * VN) / 4; k--) pts.push([cx + Math.cos(ang(k)) * VR, b, cz + Math.sin(ang(k)) * VR]);
      m.poly(pts, VAULT_FRAME, {}, [cx, 0.5, cz]);
    }
  }
  // the bore, facing its axis; shut, the door hides its front half
  const b0 = when === 0 ? 0.5 : 0;
  for (let k = 0; k < VN; k++) {
    const p = (j: number, b: number): [number, number, number] => [cx + Math.cos(ang(j)) * VR, b, cz + Math.sin(ang(j)) * VR];
    const mid = ang(k + 0.5);
    mD.poly([p(k, b0), p(k + 1, b0), p(k + 1, 1), p(k, 1)], BORE, {}, [cx + Math.cos(mid) * VR * 2, 0.5, cz + Math.sin(mid) * VR * 2]);
  }
  if (when === 1) return;
  const disc = (m: Mesh, b: number) =>
    m.poly(
      Array.from({ length: VN }, (_, k): [number, number, number] => [cx + Math.cos(ang(k)) * (VR - 0.01), b, cz + Math.sin(ang(k)) * (VR - 0.01)]),
      VAULT_DOOR,
      {},
      [cx, 0.25, cz],
    );
  const face = disc(mF, 0);
  disc(mB, 0.5);
  wheel(mF, face, (u, v) => [cx + u, 0, cz + v]);
  mF.cyl("b", cx, cz, -0.16, 0, 0.07, 0.07, 8, CHROME, { caps: [true, false] });
}

/** Swung a quarter turn out of the bore on a hinge set off the wall, showing its thickness and bolts. */
function vaultDoorOpen(F: Frame, light: number, A: number, lintelH: number, door: number): Model {
  const m = new Mesh(F, light, []);
  const cz = lintelH / 2;
  const bc = -(VR + 0.08);
  const ah = A + 0.04;
  const c = m.cyl("a", bc, cz, ah - 0.5, ah, VR - 0.01, VR - 0.01, VN, VAULT_DOOR);
  wheel(m, c.cap1, (u, v) => [ah, bc + u, cz + v]);
  m.cyl("a", bc, cz, ah, ah + 0.16, 0.07, 0.07, 8, CHROME, { caps: [false, true] });
  c.ring.forEach((f, k) => {
    if (k % 2 === 0) m.decal(f, 0.25, 0.75, 0.3, 0.7, [184, 188, 186], { fine: true });
  });
  // hinge knuckles from the wall to the door's edge
  for (const z of [cz - 0.55, cz + 0.4]) m.box(ah - 0.12, ah + 0.06, -0.2, 0, z, z + 0.15, [92, 96, 94]);
  const o = m.model();
  o.door = door;
  o.when = 1;
  return o;
}

/** The spoked handwheel, the ring of bolt heads and the combination dial on the vault door's face. */
function wheel(m: Mesh, face: Face | null, at: (u: number, v: number) => [number, number, number]) {
  if (!face) return;
  const steel: RGB = [196, 200, 198];
  const q = (pts: [number, number][], rgb: RGB, fine = false) =>
    m.decalPoly(
      face,
      pts.map(([u, v]) => at(u, v)),
      rgb,
      { fine },
    );
  for (let k = 0; k < 3; k++) {
    const t = Math.PI / 2 + (k * Math.PI * 2) / 3;
    const ux = Math.cos(t);
    const uy = Math.sin(t);
    const w = 0.022;
    q(
      [
        [-uy * w, ux * w],
        [ux * 0.42 - uy * w, uy * 0.42 + ux * w],
        [ux * 0.42 + uy * w, uy * 0.42 - ux * w],
        [uy * w, -ux * w],
      ],
      steel,
    );
  }
  for (let j = 0; j < 16; j++) {
    const t0 = (j / 16) * Math.PI * 2;
    const t1 = ((j + 1) / 16) * Math.PI * 2;
    q(
      [
        [Math.cos(t0) * 0.39, Math.sin(t0) * 0.39],
        [Math.cos(t1) * 0.39, Math.sin(t1) * 0.39],
        [Math.cos(t1) * 0.44, Math.sin(t1) * 0.44],
        [Math.cos(t0) * 0.44, Math.sin(t0) * 0.44],
      ],
      steel,
    );
  }
  for (let j = 0; j < 12; j++) {
    const t = (j / 12) * Math.PI * 2;
    const x = Math.cos(t) * 0.8;
    const y = Math.sin(t) * 0.8;
    const s = 0.03;
    q(
      [
        [x - s, y - s],
        [x + s, y - s],
        [x + s, y + s],
        [x - s, y + s],
      ],
      [120, 124, 122],
      true,
    );
  }
  q(
    Array.from({ length: 8 }, (_, j): [number, number] => [0.52 + Math.cos((j / 8) * Math.PI * 2) * 0.08, 0.3 + Math.sin((j / 8) * Math.PI * 2) * 0.08]),
    [44, 46, 48],
  );
}

/**
 * Card readers (and the lift's call button) as decals for the wall faces
 * beside each opening, keyed by the open tile in front of the wall and the
 * direction from it to the wall: `${tile}:${dx},${dy}`.
 */
export function doorFixtures(map: GameMap, d: MapDoor, lightOf: (tile: number) => number, into: Map<string, Face[]>) {
  const L = doorLayout(map, d);
  if (L.style === "shutter" || L.style === "vault" || L.style === "garage") return;
  const { F } = L;
  const A = F.A;
  const fl = map.floors[d.floor];
  const sides = L.style === "lift" ? [0] : d.def.kind === "exterior" && L.style === "swing" ? [1] : [0, 1];
  for (const side of sides) {
    const dir = side === 0 ? [-L.front[0], -L.front[1]] : L.front;
    // beside the latch, or beside the hinge where the latch side has no wall to take it
    let tile = -1;
    let latchHigh = L.hingeLow;
    for (const high of [L.hingeLow, !L.hingeLow]) {
      const q0 = F.w(high ? A + 0.5 : -0.5, side === 0 ? -0.5 : 1.5, 0);
      const x = Math.floor(q0[0]);
      const y = Math.floor(q0[1]);
      const i = idx(x, y);
      if (fl.tile[i] !== T_WALL && fl.tile[i] !== T_DOOR && fl.tile[idx(x + dir[0], y + dir[1])] === T_WALL) {
        tile = i;
        latchHigh = high;
        break;
      }
    }
    if (tile < 0) continue;
    const key = `${tile}:${dir[0]},${dir[1]}`;
    const light = lightOf(tile);
    const b = side === 0 ? -0.012 : 1.012;
    const quad = (a0: number, a1: number, z0: number, z1: number): V3[] => [F.w(a0, b, z0), F.w(a1, b, z0), F.w(a1, b, z1), F.w(a0, b, z1)];
    const r0 = latchHigh ? A + 0.1 : -0.22;
    const faces: Face[] = [];
    if (L.style === "lift") {
      faces.push({ pts: quad(r0, r0 + 0.1, 1.0, 1.28), rgb: [150, 154, 158], light, shade: 1 });
      faces.push({ pts: quad(r0 + 0.03, r0 + 0.07, 1.12, 1.16), rgb: [255, 176, 80], light, shade: 1, emit: [255, 176, 80], glow: 0.5 });
    } else {
      faces.push({ pts: quad(r0, r0 + 0.12, 1.1, 1.32), rgb: [36, 38, 42], light, shade: 1 });
      faces.push({ pts: quad(r0 + 0.035, r0 + 0.085, 1.25, 1.29), rgb: [255, 80, 70], light, shade: 1, door: d.index, part: "led" });
    }
    const list = into.get(key);
    if (list) list.push(...faces);
    else into.set(key, faces);
  }
}
