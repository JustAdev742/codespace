// Prop models for the CCTV feeds: desks with chairs and monitors, shelving
// with stock, cars with wheels and glass, the vault's cash pallets. Each is
// built in its own frame (see mesh.ts) facing into its room, inside the
// footprint the simulation gives it (cars and vans overhang theirs a little,
// into their parking bays). Long runs are cut into tile-sized modules, so a
// person walking along a counter or between two shelves sorts against the
// part they are actually next to.

import { idx, T_WALL, type GameMap, type MapProp } from "../../sim/map/build";
import type { FloorId } from "../../sim/types";
import { Frame, hash, lighten, Mesh, type Deco, type Model, type RGB, type Side } from "./mesh";

export interface PropOut {
  models: Model[];
  /** contact shadows: x0, y0, x1, y1, darkness, light group */
  shadows: number[];
  /** painted floor lines (parking bays) */
  paint: number[];
}

const DARK: RGB = [30, 31, 34];
const STEEL: RGB = [118, 122, 126];
const CHROME: RGB = [150, 152, 156];
const WOOD: RGB = [98, 77, 60];
const WOOD_TOP: RGB = [132, 104, 78];
const FABRIC: RGB = [42, 44, 54];
const SCREEN: RGB = [110, 160, 205];
const FEED_SCREEN: RGB = [130, 190, 150];
const STONE: RGB = [178, 172, 158];
const FEEDS: RGB[] = [
  [96, 140, 116],
  [120, 168, 140],
  [84, 122, 104],
  [110, 150, 136],
  [128, 176, 146],
  [92, 132, 120],
];
const GLASS_DARK: RGB = [22, 28, 36];
const TYRE: RGB = [22, 22, 24];

const CAR_PAINT: RGB[] = [
  [70, 86, 110],
  [122, 40, 38],
  [180, 180, 176],
  [40, 42, 46],
  [86, 96, 80],
  [150, 130, 96],
];

const STOCK: RGB[] = [
  [150, 118, 80],
  [176, 172, 160],
  [62, 78, 112],
  [112, 114, 118],
  [72, 98, 82],
  [140, 110, 76],
];

/**
 * Which side of a prop faces into its room (screens, seats, drawer fronts):
 * one of its long sides when it has them, preferring a side with no wall
 * against it and its back to one, then the side towards the middle of the room.
 */
export function frontOf(map: GameMap, p: MapProp): [number, number] {
  const d = p.def;
  const fl = map.floors[p.floor];
  const room = p.room >= 0 ? map.rooms[p.room] : null;
  const rx = room ? room.cx - (d.x + d.w / 2) : 0;
  const ry = room ? room.cy - (d.y + d.h / 2) : 1;
  const solid = (x: number, y: number) => x < 0 || y < 0 || x >= map.W || y >= map.H || fl.tile[idx(x, y)] === T_WALL || fl.tile[idx(x, y)] === 0;
  const walls = (dx: number, dy: number) => {
    let n = 0;
    if (dx) for (let y = d.y; y < d.y + d.h; y++) n += solid(dx < 0 ? d.x - 1 : d.x + d.w, y) ? 1 : 0;
    else for (let x = d.x; x < d.x + d.w; x++) n += solid(x, dy < 0 ? d.y - 1 : d.y + d.h) ? 1 : 0;
    return n / (dx ? d.h : d.w);
  };
  const sides: [number, number][] = d.w > d.h ? [[0, -1], [0, 1]] : d.h > d.w ? [[-1, 0], [1, 0]] : [[0, -1], [0, 1], [-1, 0], [1, 0]];
  let best = sides[0];
  let score = -Infinity;
  for (const s of sides) {
    const v = -walls(s[0], s[1]) * 10 + walls(-s[0], -s[1]) * 5 + s[0] * rx + s[1] * ry;
    if (v > score) {
      score = v;
      best = s;
    }
  }
  return best;
}

/** Inner end faces of a run of modules are never seen. */
function ends(k: number, n: number): Side[] {
  const s: Side[] = [];
  if (k > 0) s.push("left");
  if (k < n - 1) s.push("right");
  return s;
}

export function buildPropModel(map: GameMap, f: FloorId, p: MapProp, li: number, out: PropOut) {
  const d = p.def;
  const fr = frontOf(map, p);
  const H = p.spec.height;
  const roomId = p.room >= 0 ? map.rooms[p.room].id : "";
  const mesh = (F: Frame) => new Mesh(F, li, out.shadows);
  const push = (m: Mesh) => out.models.push(m.model());
  const F = new Frame(d.x, d.y, d.w, d.h, fr);
  switch (d.type) {
    case "desk":
      return officeDesk(F, li, out, H);
    case "reception":
      return receptionDesk(F, li, out, H);
    case "console":
      return consoleDesk(F, li, out, H);
    case "checkpoint":
      return checkpoint(F, li, out, H);
    case "shelf":
      return shelving(F, li, out, d.x * 7 + d.y);
    case "lockers":
      return lockers(F, li, out);
    case "cabinet":
      return cabinets(F, li, out, H);
    case "deposit":
      return depositWall(F, li, out, H);
    case "rack":
    case "nvr":
    case "telecom":
    case "datacore":
      return racks(F, li, out, H, d.type);
    case "atm":
      return atm(F, li, out);
    case "kiosk":
      return kiosk(F, li, out);
    case "plant": {
      const m = mesh(F);
      const c = F.A / 2;
      m.cyl("z", c, F.B / 2, 0, 0.42, 0.19, 0.24, 8, f === 0 ? [62, 64, 68] : [118, 74, 54], { caps: [false, true], capRgb: [40, 32, 26] });
      const k = hash(d.x, d.y);
      const leaf: RGB = [52 + k * 14, 92 + k * 12, 58];
      m.ball(c, F.B / 2, 0.78, 0.3, leaf, { lay: 0.42 });
      m.ball(c - 0.12 + k * 0.08, F.B / 2 + 0.1, 1.02, 0.24, lighten(leaf, 1.08), { lay: 0.42 });
      m.ball(c + 0.12, F.B / 2 - 0.08, 0.96, 0.22, lighten(leaf, 0.94), { lay: 0.42 });
      m.shadow(c - 0.28, c + 0.28, F.B / 2 - 0.28, F.B / 2 + 0.28, 0.7);
      return push(m);
    }
    case "bench":
      return bench(F, li, out, f === 0 && roomId !== "vault_entry");
    case "sofa":
      return sofa(F, li, out);
    case "safe": {
      const m = mesh(F);
      const body: RGB = [60, 68, 64];
      const b = m.box(0.14, 0.86, 0.14, 0.86, 0.07, 1.0, body, { topRgb: lighten(body, 1.05) });
      for (const a of [0.16, 0.78]) for (const bb of [0.16, 0.78]) m.box(a, a + 0.06, bb, bb + 0.06, 0, 0.07, DARK, { fine: true, skip: ["top"] });
      m.decal(b.front, 0.07, 0.93, 0.06, 0.94, lighten(body, 1.1), { deco: { dial: true, col: "rgba(210,205,190,0.55)" } });
      m.decal(b.front, 0.02, 0.05, 0.2, 0.32, DARK, { fine: true });
      m.decal(b.front, 0.02, 0.05, 0.68, 0.8, DARK, { fine: true });
      m.box(0.66, 0.7, 0.08, 0.14, 0.42, 0.62, CHROME, { fine: true });
      m.shadow(0.1, 0.9, 0.1, 0.9, 0.9);
      return push(m);
    }
    case "loot":
      return cashPallet(F, li, out, d.x * 13 + d.y);
    case "generator":
      return generator(F, li, out);
    case "tank": {
      const T = F;
      const m = mesh(T);
      const r = 0.4;
      for (const a of [0.36, T.A - 0.5]) m.box(a, a + 0.14, 0.14, T.B - 0.14, 0, 0.42, DARK);
      const tank = m.cyl("a", T.B / 2, 0.7, 0.12, T.A - 0.12, r, r, 10, [116, 54, 44], { lay: 0.3, capRgb: [104, 48, 40] });
      // steel hoops near each end, and a hazard placard on the side facing the room
      const len = T.A - 0.24;
      for (const f of tank.ring)
        for (const at of [0.22, len - 0.28]) m.decal(f, 0, 1, at / len, (at + 0.06) / len, [60, 40, 36], { fine: true });
      m.decal(tank.ring[7], 0, 1, 0.45, 0.55, [214, 184, 40], { fine: true });
      m.cyl("z", T.A * 0.3, T.B / 2, 1.08, 1.2, 0.06, 0.06, 6, CHROME, { lay: 1.0, fine: true, caps: [false, true] });
      m.shadow(0.12, T.A - 0.12, 0.2, T.B - 0.2, 0.8);
      return push(m);
    }
    case "panel":
      return switchgear(F, li, out, H);
    case "pillar": {
      const m = mesh(F);
      if (roomId === "parking") {
        const s = m.box(0.15, 0.85, 0.15, 0.85, 0, 3.0, [138, 138, 132], { skip: ["top"] });
        for (const side of ["front", "back", "left", "right"] as const)
          m.decal(s[side], 0, 1, 0, 0.2, [196, 164, 44], { deco: { stripes: true, col: "rgba(18,18,18,0.85)" } });
      } else {
        const stone: RGB = [172, 166, 152];
        m.box(0.1, 0.9, 0.1, 0.9, 0, 0.16, lighten(stone, 0.72));
        m.box(0.2, 0.8, 0.2, 0.8, 0.16, 2.74, stone, { deco: { v: 4, col: "rgba(0,0,0,0.1)" }, skip: ["top"] });
        m.box(0.13, 0.87, 0.13, 0.87, 2.74, 3.0, lighten(stone, 0.9), { skip: ["top"], deco: { h: [0.4], col: "rgba(0,0,0,0.2)" } });
      }
      m.shadow(0.1, 0.9, 0.1, 0.9, 0.6);
      return push(m);
    }
    case "car":
    case "van":
      return vehicle(p, li, out, fr);
    default: {
      if (H <= 0) return;
      const m = mesh(F);
      m.box(0.06, F.A - 0.06, 0.06, F.B - 0.06, 0, H, STEEL);
      return push(m);
    }
  }
}

// ------------------------------------------------------------------ seating
/** A swivel chair at (ac, bc) in F, facing +b (towards a desk) or -b. */
function chair(F: Frame, li: number, out: PropOut, ac: number, bc: number, facing: 1 | -1, rgb: RGB = FABRIC, arms = true) {
  const m = new Mesh(F, li, out.shadows);
  const mb = (b: number) => (facing > 0 ? bc + b : bc - b);
  const span = (b0: number, b1: number): [number, number] => {
    const x = mb(b0);
    const y = mb(b1);
    return x < y ? [x, y] : [y, x];
  };
  m.box(ac - 0.25, ac + 0.25, bc - 0.03, bc + 0.03, 0.03, 0.07, DARK, { skip: ["left", "right"] });
  m.box(ac - 0.03, ac + 0.03, bc - 0.25, bc + 0.25, 0.03, 0.07, DARK, { skip: ["front", "back"] });
  m.box(ac - 0.025, ac + 0.025, bc - 0.025, bc + 0.025, 0.07, 0.42, [80, 82, 86], { lay: 0.07, skip: ["top"] });
  m.box(ac - 0.23, ac + 0.23, bc - 0.22, bc + 0.22, 0.42, 0.5, rgb, { lay: 0.42, topRgb: lighten(rgb, 1.12) });
  const [s0, s1] = span(-0.21, -0.16);
  m.box(ac - 0.03, ac + 0.03, s0, s1, 0.5, 0.6, DARK, { lay: 0.46, fine: true });
  // the backrest leans back a little
  m.extrude(
    [
      [mb(-0.2), 0.58],
      [mb(-0.13), 0.58],
      [mb(-0.2), 1.0],
      [mb(-0.27), 1.0],
    ],
    ac - 0.21,
    ac + 0.21,
    rgb,
    { lay: 0.46 },
  );
  if (arms)
    for (const s of [-1, 1]) {
      const a = ac + s * 0.235;
      const [p0, p1] = span(-0.04, 0.0);
      m.box(a - 0.018, a + 0.018, p0, p1, 0.5, 0.62, DARK, { lay: 0.46, fine: true, skip: ["top"] });
      const [q0, q1] = span(-0.14, 0.1);
      m.box(a - 0.03, a + 0.03, q0, q1, 0.62, 0.66, DARK, { lay: 0.5, fine: true });
    }
  m.shadow(ac - 0.27, ac + 0.27, bc - 0.27, bc + 0.27, 0.55);
  out.models.push(m.model());
}

function bench(F: Frame, li: number, out: PropOut, leather: boolean) {
  const m = new Mesh(F, li, out.shadows);
  const A = F.A;
  const B = F.B;
  const seat: RGB = leather ? [88, 58, 46] : [98, 102, 106];
  m.box(0.08, A - 0.08, 0.26, B - 0.26, 0.33, 0.45, seat, {
    lay: 0.33,
    topRgb: lighten(seat, 1.08),
    decos: leather ? { front: { v: 3, col: "rgba(0,0,0,0.3)" }, back: { v: 3, col: "rgba(0,0,0,0.3)" } } : { top: { h: [0.2, 0.4, 0.6, 0.8], col: "rgba(0,0,0,0.35)" } },
  });
  for (const a of [0.24, A - 0.3]) m.box(a, a + 0.06, 0.3, B - 0.3, 0, 0.33, CHROME, { skip: ["top"] });
  m.box(0.3, A - 0.3, B / 2 - 0.025, B / 2 + 0.025, 0.1, 0.14, CHROME, { fine: true, skip: ["left", "right"] });
  m.shadow(0.12, A - 0.12, 0.28, B - 0.28, 0.6);
  out.models.push(m.model());
}

function sofa(F: Frame, li: number, out: PropOut) {
  const m = new Mesh(F, li, out.shadows);
  const A = F.A;
  const B = F.B;
  const hide: RGB = [100, 54, 48];
  m.box(0.14, A - 0.14, 0.16, B - 0.12, 0, 0.1, DARK, { skip: ["top"] });
  m.box(0.06, A - 0.06, 0.1, B - 0.08, 0.1, 0.38, hide, { lay: 0.1, skip: ["top"] });
  // seat cushions, a backrest that leans back, rolled arms
  const mid = A / 2;
  m.box(0.25, mid - 0.01, 0.1, B - 0.32, 0.38, 0.49, lighten(hide, 1.08), { lay: 0.38 });
  m.box(mid + 0.01, A - 0.25, 0.1, B - 0.32, 0.38, 0.49, lighten(hide, 1.08), { lay: 0.38 });
  m.extrude(
    [
      [B - 0.32, 0.38],
      [B - 0.08, 0.38],
      [B - 0.07, 0.8],
      [B - 0.24, 0.8],
    ],
    0.24,
    A - 0.24,
    lighten(hide, 0.92),
    { lay: 0.38 },
  );
  for (const [a0, a1] of [
    [0.06, 0.25],
    [A - 0.25, A - 0.06],
  ])
    m.box(a0, a1, 0.1, B - 0.08, 0.38, 0.62, hide, { lay: 0.38, topRgb: lighten(hide, 1.1) });
  m.shadow(0.08, A - 0.08, 0.1, B - 0.08, 0.7);
  out.models.push(m.model());
}

// ------------------------------------------------------------------ desks
function monitor(m: Mesh, ac: number, bc: number, H: number, scr: RGB, w = 0.27) {
  m.box(ac - 0.1, ac + 0.1, bc - 0.05, bc + 0.09, H, H + 0.015, DARK, { lay: H, fine: true, skip: ["left", "right", "front", "back"] });
  m.box(ac - 0.025, ac + 0.025, bc + 0.02, bc + 0.05, H + 0.015, H + 0.16, DARK, { lay: H, fine: true, skip: ["top"] });
  const s = m.box(ac - w, ac + w, bc - 0.02, bc + 0.02, H + 0.12, H + 0.44, [26, 28, 32], { lay: H, heat: 0.3 });
  m.decal(s.front, 0.04, 0.96, 0.07, 0.93, scr, { emit: scr, glow: 1.4 });
}

function keyboard(m: Mesh, ac: number, b: number, H: number) {
  m.box(ac - 0.21, ac + 0.21, b, b + 0.15, H, H + 0.02, [40, 42, 46], { lay: H, fine: true, skip: ["left", "right", "back"] });
}

function officeDesk(F: Frame, li: number, out: PropOut, H: number) {
  const m = new Mesh(F, li, out.shadows);
  const A = F.A;
  const B = F.B;
  const i = 0.06;
  const top = m.box(i, A - i, i, B - i, H - 0.04, H, WOOD_TOP, { lay: H - 0.04, topRgb: WOOD_TOP });
  // drawer pedestal on the right, legs on the left, a modesty panel at the back
  m.box(A - i - 0.46, A - i - 0.03, i + 0.04, B - i - 0.03, 0.02, H - 0.04, WOOD, { decos: { front: { h: [0.36, 0.68], knobs: "pull", col: "rgba(0,0,0,0.4)" } } });
  for (const b of [i + 0.04, B - i - 0.1]) m.box(i + 0.03, i + 0.09, b, b + 0.06, 0, H - 0.04, WOOD, { skip: ["top"] });
  m.box(i + 0.09, A - i - 0.46, B - i - 0.07, B - i - 0.04, 0.24, H - 0.04, WOOD, { skip: ["left", "right"] });
  const ac = A * 0.42;
  monitor(m, ac, B - i - 0.24, H, SCREEN);
  keyboard(m, ac, i + 0.1, H);
  m.decal(top.top, 0.72, 0.86, 0.12, 0.5, [196, 194, 186], { fine: true });
  m.decal(top.top, 0.08, 0.2, 0.25, 0.6, [182, 186, 196], { fine: true });
  m.shadow(i, A - i, i, B - i, 0.55);
  out.models.push(m.model());
  chair(F, li, out, ac, -0.3, 1);
}

/** Desks longer than two tiles go in segments; returns [a0, a1, first, last] for each. */
function segments(A: number, size: number): [number, number, boolean, boolean][] {
  const n = Math.max(1, Math.round(A / size));
  const out: [number, number, boolean, boolean][] = [];
  for (let k = 0; k < n; k++) out.push([(k * A) / n, ((k + 1) * A) / n, k === 0, k === n - 1]);
  return out;
}

function receptionDesk(F: Frame, li: number, out: PropOut, H: number) {
  const B = F.B;
  const panel: RGB = [92, 70, 56];
  for (const [a0, a1, first, last] of segments(F.A, 2)) {
    const m = new Mesh(F, li, out.shadows);
    const skip: Side[] = [];
    if (!first) skip.push("left");
    if (!last) skip.push("right");
    const s0 = first ? 0.06 : a0;
    const s1 = last ? F.A - 0.06 : a1;
    // the staff side: a work surface at desk height, pedestals at the ends
    m.box(s0, s1, 0.06, B - 0.32, 0.72, 0.76, WOOD_TOP, { lay: 0.72, skip, topRgb: WOOD_TOP });
    if (first) m.box(0.08, 0.5, 0.1, B - 0.34, 0, 0.72, WOOD, { decos: { front: { h: [0.36, 0.68], knobs: "pull", col: "rgba(0,0,0,0.4)" } } });
    if (last) m.box(F.A - 0.5, F.A - 0.08, 0.1, B - 0.34, 0, 0.72, WOOD, { decos: { front: { h: [0.36, 0.68], knobs: "pull", col: "rgba(0,0,0,0.4)" } } });
    // the visitors' side: a raised panel with a stone ledge
    m.box(s0, s1, B - 0.34, B - 0.06, 0, H - 0.04, panel, { skip, decos: { back: { v: 2, h: [0.12], col: "rgba(0,0,0,0.3)" } } });
    m.box(first ? 0.02 : a0, last ? F.A - 0.02 : a1, B - 0.4, B + 0.04, H - 0.04, H, STONE, { lay: H - 0.04, skip });
    const mid = (a0 + a1) / 2;
    monitor(m, mid, B - 0.48, 0.76, SCREEN);
    keyboard(m, mid, 0.12, 0.76);
    m.shadow(s0, s1, 0.06, B - 0.06, 0.6);
    out.models.push(m.model());
    chair(F, li, out, mid, -0.3, 1);
  }
}

function consoleDesk(F: Frame, li: number, out: PropOut, H: number) {
  const B = F.B;
  const laminate: RGB = [62, 64, 70];
  for (const [a0, a1, first, last] of segments(F.A, 2)) {
    const m = new Mesh(F, li, out.shadows);
    const skip: Side[] = [];
    if (!first) skip.push("left");
    if (!last) skip.push("right");
    const s0 = first ? 0.06 : a0;
    const s1 = last ? F.A - 0.06 : a1;
    m.box(s0, s1, 0.06, B - 0.06, H - 0.05, H, laminate, { lay: H - 0.05, skip, topRgb: lighten(laminate, 1.1) });
    m.box(s0 + 0.02, s1 - 0.02, B - 0.16, B - 0.1, 0.1, H - 0.05, DARK, { skip: [...skip, "top"] });
    if (first) m.box(0.08, 0.5, 0.1, B - 0.16, 0, H - 0.05, laminate, { decos: { front: { h: [0.5], knobs: "pull", col: "rgba(0,0,0,0.4)" } } });
    if (last) m.box(F.A - 0.5, F.A - 0.08, 0.1, B - 0.16, 0, H - 0.05, laminate, { decos: { front: { h: [0.5], knobs: "pull", col: "rgba(0,0,0,0.4)" } } });
    // a video wall on a riser at the back: two rows of camera monitors
    const riser = m.box(s0 + 0.04, s1 - 0.04, B - 0.24, B - 0.14, H, H + 0.96, DARK, { lay: H, skip, heat: 0.3 });
    const segW = (s1 - s0 - 0.08) / 2;
    let q = Math.round(a0);
    for (let k = 0; k < 2; k++)
      for (const [v0, v1] of [
        [0.06, 0.46],
        [0.54, 0.94],
      ]) {
        const u0 = (k * segW + 0.04) / (segW * 2);
        const u1 = ((k + 1) * segW - 0.04) / (segW * 2);
        // each monitor shows a different camera: a little brighter or dimmer, warmer or cooler
        const tone = FEEDS[q++ % FEEDS.length];
        m.decal(riser.front, u0, u1, v0, v1, tone, { emit: tone, glow: 0.55 });
      }
    m.decal(riser.top, 0.1, 0.9, 0.3, 0.7, [24, 26, 30], { fine: true });
    const mid = (a0 + a1) / 2;
    keyboard(m, mid, 0.14, H);
    m.shadow(s0, s1, 0.06, B - 0.06, 0.6);
    out.models.push(m.model());
    chair(F, li, out, mid, -0.3, 1);
  }
}

function checkpoint(F: Frame, li: number, out: PropOut, H: number) {
  const B = F.B;
  const steel: RGB = [92, 96, 102];
  for (const [a0, a1, first, last] of segments(F.A, 1.5)) {
    const m = new Mesh(F, li, out.shadows);
    const skip: Side[] = [];
    if (!first) skip.push("left");
    if (!last) skip.push("right");
    const s0 = first ? 0.06 : a0;
    const s1 = last ? F.A - 0.06 : a1;
    m.box(s0, s1, 0.3, B - 0.08, 0, H - 0.05, steel, { skip, decos: { front: { v: 2, h: [0.1], col: "rgba(0,0,0,0.3)" } } });
    m.box(first ? 0.02 : a0, last ? F.A - 0.02 : a1, 0.24, B - 0.04, H - 0.05, H, DARK, { lay: H - 0.05, skip });
    m.poly(
      [
        [s0, 0.62, H],
        [s1, 0.62, H],
        [s1, 0.62, H + 0.72],
        [s0, 0.62, H + 0.72],
      ],
      [150, 190, 200],
      { glass: true, lay: H },
    );
    m.box(s0, s1, 0.6, 0.64, H + 0.72, H + 0.76, CHROME, { lay: H, skip, fine: true });
    if (first) monitor(m, (a0 + a1) / 2, 0.82, H, SCREEN, 0.2);
    m.shadow(s0, s1, 0.3, B - 0.06, 0.6);
    out.models.push(m.model());
  }
}

// ------------------------------------------------------------------ storage
function shelving(F: Frame, li: number, out: PropOut, seed: number) {
  const n = Math.max(1, Math.round(F.A));
  const B = F.B;
  const levels = [0.1, 0.56, 1.02, 1.48, 1.94];
  for (let k = 0; k < n; k++) {
    const a0 = (k * F.A) / n;
    const a1 = ((k + 1) * F.A) / n;
    // two halves either side of the spine, so each sorts against its own aisle
    for (const side of [0, 1]) {
      const m = new Mesh(F, li, out.shadows);
      const o0 = side === 0 ? 0.08 : B / 2 + 0.02;
      const o1 = side === 0 ? B / 2 - 0.02 : B - 0.08;
      const outer: Side = side === 0 ? "front" : "back";
      const inner: Side = side === 0 ? "back" : "front";
      const ob = side === 0 ? o0 : o1 - 0.04;
      m.box(a0 + 0.02, a0 + 0.06, ob, ob + 0.04, 0, 2.02, DARK, { fine: true, skip: ["top"] });
      if (k === n - 1) m.box(a1 - 0.06, a1 - 0.02, ob, ob + 0.04, 0, 2.02, DARK, { fine: true, skip: ["top"] });
      const spineB = side === 0 ? B / 2 - 0.02 : B / 2 + 0.02;
      m.poly(
        [
          [a0 + 0.04, spineB, 0.1],
          [a1 - 0.04, spineB, 0.1],
          [a1 - 0.04, spineB, 1.96],
          [a0 + 0.04, spineB, 1.96],
        ],
        [54, 56, 60],
        {},
        [(a0 + a1) / 2, B / 2, 1],
      );
      for (const z of levels) m.box(a0 + 0.03, a1 - 0.03, o0, o1, z, z + 0.03, STEEL, { lay: z, skip: ["left", "right", inner] });
      for (let l = 0; l < 4; l++) {
        const r = hash(seed + k * 3.1 + side * 7.7, l * 1.9 + 0.3);
        if (r < 0.12) continue;
        const z = levels[l] + 0.03;
        const s0 = a0 + 0.1 + r * 0.1;
        const s1 = a1 - 0.08 - hash(seed + l, k + side) * 0.18;
        const h = 0.24 + hash(seed * 0.7 + l, k * 1.3 + side) * 0.15;
        const rgb = STOCK[Math.floor(hash(seed + l * 5.3, k + side * 2.1) * STOCK.length)];
        m.box(s0, s1, side === 0 ? 0.1 : B / 2 + 0.06, side === 0 ? B / 2 - 0.06 : B - 0.1, z, z + h, rgb, {
          lay: z,
          skip: [inner],
          decos: { [outer]: { v: 2 + Math.floor(r * 4), col: "rgba(0,0,0,0.32)" } },
        });
      }
      m.shadow(a0 + 0.02, a1 - 0.02, side === 0 ? 0.06 : B / 2, side === 0 ? B / 2 : B - 0.06, 0.5);
      out.models.push(m.model());
    }
  }
}

function lockers(F: Frame, li: number, out: PropOut) {
  const n = Math.max(1, Math.round(F.A));
  const B = F.B;
  const paint: RGB = [92, 102, 112];
  for (let k = 0; k < n; k++) {
    const a0 = (k * F.A) / n;
    const a1 = ((k + 1) * F.A) / n;
    const skip = ends(k, n);
    const m = new Mesh(F, li, out.shadows);
    m.box(a0 + 0.01, a1 - 0.01, B - 0.48, B - 0.06, 0, 0.1, DARK, { skip: [...skip, "top"] });
    const body = m.box(a0 + 0.01, a1 - 0.01, B - 0.52, B - 0.04, 0.1, 1.86, paint, { skip, decos: { front: { v: 2, h: [0.5], knobs: "bar", col: "rgba(0,0,0,0.45)" } } });
    // vent slots at the top of each door
    for (const [u0, u1] of [
      [0.1, 0.4],
      [0.6, 0.9],
    ])
      for (const v of [0.9, 0.4]) m.decal(body.front, u0, u1, v, v + 0.03, lighten(paint, 0.55), { fine: true });
    // a changing bench along the front, one run across the modules
    m.box(k === 0 ? a0 + 0.04 : a0, k === n - 1 ? a1 - 0.04 : a1, 0.14, 0.42, 0.36, 0.42, WOOD_TOP, { lay: 0.36, skip, topRgb: WOOD_TOP });
    m.box(a0 + 0.1, a0 + 0.14, 0.2, 0.36, 0, 0.36, DARK, { fine: true, skip: ["top"] });
    if (k === n - 1) m.box(a1 - 0.14, a1 - 0.1, 0.2, 0.36, 0, 0.36, DARK, { fine: true, skip: ["top"] });
    m.shadow(a0, a1, B - 0.52, B - 0.04, 0.6);
    out.models.push(m.model());
  }
}

function cabinets(F: Frame, li: number, out: PropOut, H: number) {
  const n = Math.max(1, Math.round(F.A));
  const B = F.B;
  const grey: RGB = [100, 104, 108];
  for (let k = 0; k < n; k++) {
    const a0 = (k * F.A) / n;
    const a1 = ((k + 1) * F.A) / n;
    const m = new Mesh(F, li, out.shadows);
    m.box(a0 + 0.08, a1 - 0.08, B - 0.6, B - 0.1, 0, 0.06, DARK, { skip: ["top"] });
    m.box(a0 + 0.04, a1 - 0.04, B - 0.66, B - 0.06, 0.06, H, grey, { topRgb: lighten(grey, 1.08), decos: { front: { h: [0.25, 0.5, 0.75], knobs: "pull", col: "rgba(0,0,0,0.42)" } } });
    m.shadow(a0 + 0.02, a1 - 0.02, B - 0.68, B - 0.04, 0.6);
    out.models.push(m.model());
  }
}

function depositWall(F: Frame, li: number, out: PropOut, H: number) {
  const n = Math.max(1, Math.round(F.A));
  const B = F.B;
  const brass: RGB = [152, 140, 108];
  for (let k = 0; k < n; k++) {
    const a0 = (k * F.A) / n;
    const a1 = ((k + 1) * F.A) / n;
    const skip = ends(k, n);
    const m = new Mesh(F, li, out.shadows);
    m.box(a0, a1, 0.2, B - 0.04, 0, 0.12, DARK, { skip: [...skip, "top"] });
    m.box(a0, a1, 0.14, B - 0.04, 0.12, H - 0.1, brass, {
      skip,
      decos: { front: { h: [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875], v: 3, knobs: "key", col: "rgba(40,30,10,0.5)" } },
    });
    m.box(a0, a1, 0.1, B - 0.02, H - 0.1, H, [80, 74, 60], { skip, lay: H - 0.1 });
    m.shadow(a0, a1, 0.1, B - 0.02, 0.5);
    out.models.push(m.model());
  }
}

function cashPallet(F: Frame, li: number, out: PropOut, seed: number) {
  const m = new Mesh(F, li, out.shadows);
  m.box(0.06, 0.94, 0.06, 0.94, 0, 0.13, [124, 98, 66], { decos: { front: { v: 5, col: "rgba(0,0,0,0.4)" }, back: { v: 5, col: "rgba(0,0,0,0.4)" }, left: { v: 5, col: "rgba(0,0,0,0.4)" }, right: { v: 5, col: "rgba(0,0,0,0.4)" } } });
  // shrink-wrapped stacks of notes, banded
  const cash: RGB = [102, 124, 92];
  const spots: [number, number][] = [
    [0.08, 0.08],
    [0.51, 0.08],
    [0.08, 0.51],
    [0.51, 0.51],
  ];
  spots.forEach(([a, b], i) => {
    const h = 0.42 + hash(seed + i, i * 2.3) * 0.38;
    m.box(a, a + 0.41, b, b + 0.41, 0.13, 0.13 + h, cash, { lay: 0.13, gloss: true, topRgb: lighten(cash, 1.15), deco: { h: [0.2, 0.45, 0.7], v: 2, col: "rgba(235,228,200,0.4)" } });
  });
  m.shadow(0.04, 0.96, 0.04, 0.96, 0.8);
  out.models.push(m.model());
}

// ------------------------------------------------------------------ machines
function racks(F: Frame, li: number, out: PropOut, H: number, type: string) {
  const n = Math.max(1, Math.round(F.A));
  const B = F.B;
  for (let k = 0; k < n; k++) {
    const a0 = (k * F.A) / n;
    const a1 = ((k + 1) * F.A) / n;
    const m = new Mesh(F, li, out.shadows);
    m.box(a0 + 0.06, a1 - 0.06, 0.12, B - 0.12, 0, 0.06, DARK, { skip: ["top"] });
    if (type === "datacore") {
      const body = m.box(0.12, F.A - 0.12, 0.12, B - 0.12, 0.06, H, [34, 46, 58], { heat: 0.42, topRgb: [40, 54, 66] });
      const cyan: RGB = [80, 220, 255];
      for (const s of ["front", "back", "left", "right"] as const) {
        m.decal(body[s], 0.08, 0.14, 0.06, 0.94, cyan, { emit: cyan, glow: 0.5 });
        m.decal(body[s], 0.86, 0.92, 0.06, 0.94, cyan, { emit: cyan, glow: 0.5 });
      }
      m.decal(body.front, 0.24, 0.76, 0.18, 0.82, [18, 22, 28], { deco: { leds: 4 } });
      m.decal(body.top, 0.3, 0.7, 0.3, 0.7, cyan, { emit: cyan, glow: 0.6, blink: 0.3 });
    } else {
      const body = m.box(a0 + 0.03, a1 - 0.03, 0.08, B - 0.08, 0.06, H, [34, 38, 44], { heat: 0.3, topRgb: [40, 44, 50] });
      const rows = type === "telecom" ? 5 : 7;
      m.decal(body.front, 0.07, 0.93, 0.03, 0.97, [20, 22, 26], { deco: { leds: rows } });
      if (type !== "telecom") m.decal(body.back, 0.07, 0.93, 0.03, 0.97, [20, 22, 26], { deco: { leds: rows } });
      if (type === "nvr" && k === 0) m.decal(body.front, 0.2, 0.8, 0.8, 0.9, FEED_SCREEN, { emit: FEED_SCREEN, glow: 0.6 });
      m.decal(body.top, 0.2, 0.8, 0.2, 0.8, [26, 28, 32], { fine: true, deco: { h: [0.2, 0.35, 0.5, 0.65, 0.8], col: "rgba(0,0,0,0.5)" } });
    }
    m.shadow(a0 + 0.04, a1 - 0.04, 0.06, B - 0.06, 0.6);
    out.models.push(m.model());
  }
}

function switchgear(F: Frame, li: number, out: PropOut, H: number) {
  const n = Math.max(1, Math.round(F.A));
  const B = F.B;
  const grey: RGB = [118, 122, 108];
  for (let k = 0; k < n; k++) {
    const a0 = (k * F.A) / n;
    const a1 = ((k + 1) * F.A) / n;
    const skip = ends(k, n);
    const m = new Mesh(F, li, out.shadows);
    m.box(a0 + 0.02, a1 - 0.02, B - 0.5, B - 0.08, 0, 0.08, DARK, { skip: [...skip, "top"] });
    const body = m.box(a0 + 0.01, a1 - 0.01, B - 0.56, B - 0.04, 0.08, H, grey, { skip, decos: { front: { knobs: "bar", h: [0.06, 0.94], col: "rgba(0,0,0,0.4)" } } });
    m.decal(body.front, 0.28, 0.72, 0.68, 0.8, [176, 182, 166], { fine: true, deco: { v: 3, col: "rgba(0,0,0,0.5)" } });
    m.decal(body.front, 0.4, 0.6, 0.5, 0.58, [210, 182, 40], { fine: true });
    const lamps: RGB[] = [
      [80, 230, 120],
      [80, 230, 120],
      [255, 90, 60],
    ];
    lamps.forEach((c, i) => m.decal(body.front, 0.25 + i * 0.2, 0.33 + i * 0.2, 0.86, 0.9, c, { emit: c, glow: 0.7, blink: i === 2 && k === 1 ? 0.2 : undefined }));
    m.shadow(a0, a1, B - 0.56, B - 0.04, 0.6);
    out.models.push(m.model());
  }
}

function generator(F: Frame, li: number, out: PropOut) {
  const m = new Mesh(F, li, out.shadows);
  const A = F.A;
  const B = F.B;
  const yellow: RGB = [168, 144, 52];
  const louvres: Deco = { h: [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7], col: "rgba(0,0,0,0.38)" };
  m.box(0.1, A - 0.1, 0.1, B - 0.1, 0, 0.16, [50, 52, 54], { topRgb: [60, 62, 64] });
  const body = m.box(0.22, A - 0.22, 0.26, B - 0.26, 0.16, 1.5, yellow, {
    lay: 0.16,
    decos: { left: louvres, back: louvres, front: { h: [0.08, 0.92], v: 3, col: "rgba(0,0,0,0.3)" }, right: { h: [0.08, 0.92], col: "rgba(0,0,0,0.3)" } },
  });
  m.decal(body.right, 0.12, 0.88, 0.16, 0.84, [36, 38, 40], { deco: { h: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], col: "rgba(130,130,120,0.35)" } });
  m.decal(body.front, 0.72, 0.84, 0.62, 0.72, [214, 184, 40], { fine: true, deco: { stripes: true, col: "rgba(20,20,20,0.8)" } });
  m.box(0.16, A - 0.16, 0.2, B - 0.2, 1.5, 1.58, lighten(yellow, 0.84), { lay: 1.5 });
  m.cyl("z", A - 0.7, B - 0.75, 1.58, 2.3, 0.08, 0.08, 8, [58, 56, 54], { lay: 1.58, caps: [false, true], capRgb: [16, 16, 16] });
  // control panel with a status lamp at the front
  const cp = m.box(0.5, 1.12, 0.14, 0.26, 0.72, 1.32, [92, 96, 92], { lay: 0.16 });
  m.decal(cp.front, 0.12, 0.6, 0.45, 0.85, [120, 200, 140], { emit: [120, 200, 140], glow: 0.4 });
  m.decal(cp.front, 0.7, 0.86, 0.6, 0.76, [255, 180, 60], { emit: [255, 180, 60], glow: 0.8, blink: 0.5 });
  m.decal(cp.front, 0.7, 0.86, 0.2, 0.36, [200, 40, 36], { fine: true });
  m.shadow(0.1, A - 0.1, 0.1, B - 0.1, 0.8);
  out.models.push(m.model());
}

function atm(F: Frame, li: number, out: PropOut) {
  const m = new Mesh(F, li, out.shadows);
  const body: RGB = [72, 80, 88];
  const b = m.box(0.18, 0.82, 0.26, 0.92, 0, 1.46, body, { heat: 0.18 });
  const teal: RGB = [70, 200, 180];
  m.decal(b.front, 0.15, 0.85, 0.74, 0.94, [20, 24, 28]);
  m.decal(b.front, 0.2, 0.8, 0.76, 0.92, [90, 200, 170], { emit: [90, 200, 170], glow: 1.3 });
  m.decal(b.front, 0.3, 0.7, 0.42, 0.47, [16, 18, 20], { fine: true });
  m.decal(b.front, 0.86, 0.94, 0.8, 0.83, [90, 230, 120], { emit: [90, 230, 120], glow: 0.5, blink: 0.4, fine: true });
  // header sign, then the sloped keypad shelf jutting out at elbow height
  const head = m.box(0.16, 0.84, 0.22, 0.92, 1.46, 1.62, [44, 50, 58], { lay: 1.46 });
  m.decal(head.front, 0.06, 0.94, 0.18, 0.82, teal, { emit: teal, glow: 1.1 });
  const shelf = m.extrude(
    [
      [0.26, 0.92],
      [0.08, 0.96],
      [0.08, 1.0],
      [0.26, 1.04],
    ],
    0.22,
    0.78,
    [58, 64, 70],
    { strip: (i) => (i === 3 ? null : {}) },
  );
  m.decal(shelf.strips[2], 0.3, 0.7, 0.15, 0.85, [32, 34, 38], { fine: true, deco: { v: 3, h: [0.33, 0.66], col: "rgba(200,200,200,0.35)" } });
  m.shadow(0.14, 0.86, 0.22, 0.94, 0.7);
  out.models.push(m.model());
}

function kiosk(F: Frame, li: number, out: PropOut) {
  const m = new Mesh(F, li, out.shadows);
  const A = F.A;
  const body: RGB = [78, 82, 90];
  m.box(0.3, A - 0.3, 0.34, 0.66, 0, 0.82, body, { decos: { front: { v: 2, col: "rgba(0,0,0,0.3)" } } });
  m.box(0.2, A - 0.2, 0.26, 0.74, 0, 0.05, DARK, { skip: ["top"] });
  const top = m.extrude(
    [
      [0.1, 0.82],
      [0.9, 0.95],
      [0.9, 1.0],
      [0.1, 0.87],
    ],
    0.1,
    A - 0.1,
    [60, 64, 70],
    { lay: 0.82 },
  );
  const n = Math.max(1, Math.round(A));
  for (let k = 0; k < n; k++) {
    const u0 = (k + 0.12) / n;
    const u1 = (k + 0.88) / n;
    m.decal(top.strips[2], u0, u1, 0.2, 0.8, SCREEN, { emit: SCREEN, glow: 1.1 });
  }
  m.shadow(0.2, A - 0.2, 0.2, 0.8, 0.6);
  out.models.push(m.model());
}

// ------------------------------------------------------------------ vehicles
function vehicle(p: MapProp, li: number, out: PropOut, fr: [number, number]) {
  const d = p.def;
  const van = d.type === "van";
  const alongY = d.h >= d.w;
  const len = alongY ? d.h : d.w;
  const wid = alongY ? d.w : d.h;
  // cars overhang their tile a touch into the bay; vans sit inside theirs
  const L = van ? Math.max(2.3, len) : len + 0.2;
  const W = van ? Math.min(1.6, wid - 0.4) : wid + 0.1;
  const cx = d.x + d.w / 2;
  const cy = d.y + d.h / 2;
  const x = alongY ? cx - W / 2 : cx - L / 2;
  const y = alongY ? cy - L / 2 : cy - W / 2;
  // nose towards the aisle or the wall, varying from bay to bay
  const k = hash(d.x * 3.7, d.y * 1.3);
  let s = alongY ? fr[1] || 1 : fr[0] || 1;
  if (!van && k > 0.5) s = -s;
  const F = new Frame(x, y, alongY ? W : L, alongY ? L : W, alongY ? [0, s] : [s, 0]);
  const m = new Mesh(F, li, out.shadows);
  const paint = van ? ([206, 206, 200] as RGB) : CAR_PAINT[Math.floor(hash(d.x, d.y) * CAR_PAINT.length)];
  const R = van ? 0.26 : 0.2;
  const wheelsAt = van ? [0.56, L - 0.58] : [0.45, L - 0.46];

  // underbody between the wheels, so the car does not float
  m.box(0.1, W - 0.1, 0.24, L - 0.24, 0.06, R, DARK, { skip: ["top"] });

  const profile: [number, number][] = van
    ? [
        [0, 0.24],
        [0, 0.66],
        [0.06, 0.76],
        [0.36, 0.92],
        [0.68, 1.56],
        [0.84, 1.74],
        [L - 0.05, 1.76],
        [L, 1.7],
        [L, 0.24],
      ]
    : [
        [0, 0.2],
        [0, 0.5],
        [0.09, 0.6],
        [0.72, 0.69],
        [L - 0.42, 0.71],
        [L - 0.06, 0.67],
        [L, 0.56],
        [L, 0.2],
      ];
  const n = profile.length;
  const windshield = van ? 3 : -1;
  const body = m.extrude(profile, 0, W, paint, {
    strip: (i) => (i === n - 1 ? null : i === windshield ? { rgb: GLASS_DARK, gloss: true } : {}),
  });
  const front = body.strips[0];
  const rear = body.strips[n - 2];
  const nose = body.strips[1];

  // lights, grille, plates (lights are off: the cars are parked)
  const lamp: RGB = [196, 198, 190];
  const tail: RGB = [150, 26, 24];
  if (van) {
    m.decal(front, 0.06, 0.24, 0.6, 0.86, lamp, { gloss: true });
    m.decal(front, 0.76, 0.94, 0.6, 0.86, lamp, { gloss: true });
    m.decal(front, 0.3, 0.7, 0.56, 0.9, [28, 30, 32]);
  } else {
    m.decal(nose, 0.06, 0.28, 0.12, 0.88, lamp, { gloss: true });
    m.decal(nose, 0.72, 0.94, 0.12, 0.88, lamp, { gloss: true });
    m.decal(front, 0.3, 0.7, 0.58, 0.92, [26, 28, 30]);
  }
  m.decal(front, 0, 1, 0, 0.22, [36, 37, 40]);
  m.decal(front, 0.4, 0.6, 0.26, 0.5, [206, 204, 192], { fine: true });
  // the rear face runs top to bottom
  m.decal(rear, 0.04, 0.2, 0.06, van ? 0.5 : 0.34, tail, { gloss: true });
  m.decal(rear, 0.8, 0.96, 0.06, van ? 0.5 : 0.34, tail, { gloss: true });
  m.decal(rear, 0.4, 0.6, van ? 0.6 : 0.42, van ? 0.72 : 0.66, [206, 204, 192], { fine: true });
  m.decal(rear, 0, 1, 0.8, 1, [36, 37, 40]);
  if (van) {
    m.decal(rear, 0.06, 0.46, 0.06, 0.3, GLASS_DARK, { gloss: true });
    m.decal(rear, 0.54, 0.94, 0.06, 0.3, GLASS_DARK, { gloss: true });
    m.decal(rear, 0.497, 0.503, 0.04, 0.8, [40, 40, 42], { fine: true });
  }

  // both flanks: wheel arches, tyres, hubs, door shut-lines, side windows on the van
  const oct = (a: number, b: number, z: number, r: number, from = 0, to = Math.PI * 2, steps = 8) => {
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      if (to - from >= Math.PI * 2 - 1e-6 && i === steps) break;
      const t = from + ((to - from) * i) / steps;
      pts.push([a, b + Math.cos(t) * r, z + Math.sin(t) * r]);
    }
    return pts;
  };
  for (const [side, a] of [
    [body.left, 0],
    [body.right, W],
  ] as const) {
    for (const b of wheelsAt) {
      m.decalPoly(side, oct(a, b, R, R + 0.05, 0, Math.PI, 6), [16, 16, 18]);
      m.decalPoly(side, oct(a, b, R, R), TYRE);
      m.decalPoly(side, oct(a, b, R, R * 0.5), [112, 114, 118], { fine: true });
    }
    const line: RGB = lighten(paint, 0.6);
    const seams = van ? [0.42, 1.12, Math.min(L - 0.3, 1.98)] : [0.74, 1.36];
    for (const b of seams) m.decalPoly(side, [[a, b - 0.006, R + 0.08], [a, b + 0.006, R + 0.08], [a, b + 0.006, van ? 1.6 : 0.68], [a, b - 0.006, van ? 1.6 : 0.68]], line, { fine: true });
    m.decalPoly(side, [[a, wheelsAt[0] + R + 0.08, R], [a, wheelsAt[1] - R - 0.08, R], [a, wheelsAt[1] - R - 0.08, R + 0.07], [a, wheelsAt[0] + R + 0.08, R + 0.07]], lighten(paint, 0.55), { fine: true });
    if (van) {
      m.decalPoly(side, [[a, 0.5, 1.02], [a, 1.04, 1.02], [a, 1.04, 1.5], [a, 0.74, 1.5]], GLASS_DARK, { gloss: true });
      m.decalPoly(side, [[a, 1.2, 1.12], [a, 1.9, 1.12], [a, 1.9, 1.5], [a, 1.2, 1.5]], GLASS_DARK, { gloss: true, fine: true });
    }
  }

  if (!van) {
    // the glasshouse sits on the body, narrower at the roof
    const cab = m.extrude(
      [
        [0.72, 0.69],
        [1.12, 1.06],
        [L - 0.62, 1.08],
        [L - 0.38, 0.71],
      ],
      0,
      W,
      GLASS_DARK,
      {
        lay: 0.69,
        gloss: true,
        inset: [0.07, 0.17, 0.17, 0.08],
        strip: (i) => (i === 3 ? null : i === 1 ? { rgb: paint, gloss: false } : {}),
      },
    );
    // B-pillars: the left side's quad runs from the rear pillar, the right side's from the front
    m.decal(cab.left, 0, 1, 0.45, 0.51, paint, { gloss: false });
    m.decal(cab.right, 0, 1, 0.49, 0.55, paint, { gloss: false });
    for (const a of [-0.07, W]) m.box(a, a + 0.07, 0.78, 0.9, 0.68, 0.77, paint, { fine: true, lay: 0.6 });
  }

  m.shadow(0.02, W - 0.02, 0.06, L - 0.06, 1);
  const built = m.model();
  built.stand = { kind: van ? "van" : "car", x: cx, y: cy, dx: alongY ? 0 : s, dy: alongY ? s : 0, len: L, wid: W, tall: van ? 1.76 : 0, pick: hash(d.x * 1.9, d.y * 5.3), paint };
  out.models.push(built);

  // bay lines either side
  if (!van) {
    if (alongY) out.paint.push(d.x - 0.15, d.y - 0.1, d.x - 0.15, d.y + d.h + 0.1, d.x + d.w + 0.15, d.y - 0.1, d.x + d.w + 0.15, d.y + d.h + 0.1);
    else out.paint.push(d.x - 0.1, d.y - 0.15, d.x + d.w + 0.1, d.y - 0.15, d.x - 0.1, d.y + d.h + 0.15, d.x + d.w + 0.1, d.y + d.h + 0.15);
  }
}

// ------------------------------------------------------------------ counters
/** One tile of the teller counter: panelled front, stone top, a glass screen along its run. */
export function counterModel(x: number, y: number, alongY: boolean, prev: boolean, next: boolean, li: number, out: PropOut): void {
  const F = new Frame(x, y, 1, 1, alongY ? [-1, 0] : [0, 1]);
  const m = new Mesh(F, li, out.shadows);
  const skip: Side[] = [];
  if (prev) skip.push("left");
  if (next) skip.push("right");
  m.box(prev ? 0 : 0.06, next ? 1 : 0.94, 0.2, 0.8, 0, 0.1, DARK, { skip: [...skip, "top"] });
  m.box(prev ? 0 : 0.04, next ? 1 : 0.96, 0.14, 0.86, 0.1, 1.0, [96, 74, 58], { skip, decos: { front: { v: 2, h: [0.1, 0.9], col: "rgba(0,0,0,0.3)" }, back: { v: 2, h: [0.1, 0.9], col: "rgba(0,0,0,0.3)" } } });
  m.box(0, 1, 0.06, 0.94, 1.0, 1.06, STONE, { lay: 1.0, skip });
  m.poly(
    [
      [0, 0.5, 1.06],
      [1, 0.5, 1.06],
      [1, 0.5, 2.0],
      [0, 0.5, 2.0],
    ],
    [150, 190, 200],
    { glass: true, lay: 1.06 },
  );
  m.box(0, 1, 0.48, 0.52, 1.98, 2.02, CHROME, { lay: 1.06, skip, fine: true });
  if (!prev) m.box(0, 0.04, 0.47, 0.53, 1.06, 1.98, CHROME, { lay: 1.06, fine: true, skip: ["top"] });
  m.shadow(0, 1, 0.1, 0.9, 0.5);
  out.models.push(m.model());
}
