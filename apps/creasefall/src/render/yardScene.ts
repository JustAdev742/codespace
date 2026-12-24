import { hypot } from '../core/math.ts';
import { Group, Matrix4, Mesh, Vector3 } from 'three/webgpu';
import { Rng } from '../core/rng.ts';
import { GROUND, YARD, yardHeight, yardWear } from '../sim/yard.ts';
import type { Level } from '../sim/types.ts';
import { makeGround } from './ground.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { PaperWorld } from './paper.ts';
import type { Scorch } from './scorch.ts';
import { drawPiece } from './pieces.ts';
import { bunting, lantern, makeScenery, staticMesh } from './scenery.ts';
import type { Placement, SceneryPlan } from './scenery.ts';

const CHUNK = 40;
const WHEELS = [[-19.5, 21, 2.2], [19.5, 3, 2.4], [-18, -13, 2.6], [18.6, -27, 2.4], [-20, -44, 2.6], [20, -60, 2.8]] as const;

/** Everything in the Proof Yard that does not move by itself. */
export function makeYardScene(level: Level, world: PaperWorld, scorch: Scorch): Group {
  const group = new Group();
  group.add(makeGround(level, world, yardWear, scorch));

  const chunks = new Map<string, PaperMesh>();
  const vellum = new PaperMesh();
  level.pieces.forEach((p, i) => {
    if (p.look === 'vellum') { drawPiece(vellum, p, i); return; }
    const id = `${Math.floor(p.x / CHUNK)},${Math.floor(p.z / CHUNK)}`;
    let m = chunks.get(id);
    if (!m) { m = new PaperMesh(); chunks.set(id, m); }
    drawPiece(m, p, i);
  });
  const solid = paperMaterial(world, { peep: true });
  for (const m of chunks.values()) if (m.count > 0) group.add(staticMesh(m, solid, 'pieces'));

  const clear = paperMaterial(world) as ReturnType<typeof paperMaterial> & { transparent: boolean; opacity: number; depthWrite: boolean };
  clear.transparent = true;
  clear.opacity = 0.55;
  for (let i = 0; i < vellum.trait.length; i += 4) vellum.trait[i] = 1;
  const sheet = staticMesh(vellum, clear, 'vellum');
  sheet.castShadow = false;
  group.add(sheet);

  const props = new PaperMesh();
  dress(props);
  group.add(staticMesh(props, paperMaterial(world, { double: true, peep: true }), 'props'));

  const print = new PaperMesh();
  printGround(print);
  const ink = new Mesh(print.build(), paperMaterial(world, { creaseWidth: 0.001 }));
  ink.receiveShadow = true;
  ink.name = 'print';
  group.add(ink);

  group.add(makeScenery(planScenery(level), world, scorch));
  return group;
}

const flat = (x: number, z: number, ry = 0): Matrix4 =>
  new Matrix4().makeRotationY(ry).multiply(new Matrix4().makeRotationX(-Math.PI / 2)).setPosition(x, GROUND + 0.022, z);

/** Printer's marks on the trodden paper: distances, registration crosses, gate outlines. */
function printGround(m: PaperMesh): void {
  const ink = mixRgb(PAPER.slate, PAPER.cream, 0.18);
  const y = GROUND + 0.02;
  const bar = (x0: number, z0: number, x1: number, z1: number, w: number, c: Rgb = ink) => {
    const l = hypot(x1 - x0, z1 - z0);
    const nx = (-(z1 - z0) / l) * w * 0.5, nz = ((x1 - x0) / l) * w * 0.5;
    m.quad([x0 + nx, y, z0 + nz], [x1 + nx, y, z1 + nz], [x1 - nx, y, z1 - nz], [x0 - nx, y, z0 - nz], c);
  };
  for (const d of [10, 25, 50, 75]) {
    const z = YARD.firingLine - d;
    // Dashed, like a fold line on a pattern.
    for (let x = -14; x < 14; x += 1.5) bar(x, z, x + 0.95, z, 0.09);
    m.push(flat(-11.6, z + 0.5)).text(String(d), 1.9, ink).pop();
  }
  for (const [x, z] of [[-11.4, 2], [11.4, 2], [-11.4, 18.8], [11.4, 18.8]] as const) {
    bar(x - 0.9, z, x + 0.9, z, 0.05);
    bar(x, z + 0.9, x, z - 0.9, 0.05);
    const n = 20;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
      bar(x + Math.cos(b) * 0.55, z + Math.sin(b) * 0.55, x + Math.cos(a) * 0.55, z + Math.sin(a) * 0.55, 0.05);
    }
  }
  // The plaza is a proof sheet: the crease pattern of a folded bird, mountains solid and valleys dashed.
  const S = 9.6, cx = 0, cz = 10.4, soft = mixRgb(PAPER.coral, PAPER.cream, 0.3), faint = mixRgb(PAPER.dusk, PAPER.cream, 0.3);
  const on = (u: number, v: number): [number, number] => [cx + u * S, cz + v * S];
  const line = (u0: number, v0: number, u1: number, v1: number, w: number, c: Rgb, dash = false): void => {
    const [x0, z0] = on(u0, v0), [x1, z1] = on(u1, v1);
    if (!dash) { bar(x0, z0, x1, z1, w, c); return; }
    const n = Math.max(1, Math.round(hypot(x1 - x0, z1 - z0) / 0.62));
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 0.6) / n;
      bar(x0 + (x1 - x0) * a, z0 + (z1 - z0) * a, x0 + (x1 - x0) * b, z0 + (z1 - z0) * b, w, c);
    }
  };
  const t8 = Math.SQRT2 - 1;
  for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const) {
    line(0, 0, a, b, 0.07, faint, true);
    // Kites from each corner to the middle of the far sides, meeting on the axes.
    line(a, b, a * t8, 0, 0.09, soft); line(a, b, 0, b * t8, 0.09, soft);
    line(a, b, 0, b * (1 - t8), 0.06, faint, true); line(a, b, a * (1 - t8), 0, 0.06, faint, true);
    m.tri(...wind(at3(on(a * t8, 0)), at3(on(0, 0)), at3(on(0, b * t8))), mixRgb(PAPER.salmon, PAPER.cream, a * b > 0 ? 0.62 : 0.78));
  }
  for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) line(0, 0, u, v, 0.09, soft);
  line(-1, -1, 1, -1, 0.12, ink); line(1, -1, 1, 1, 0.12, ink); line(1, 1, -1, 1, 0.12, ink); line(-1, 1, -1, -1, 0.12, ink);
  // Colour patches along the edge, as on any proof.
  [PAPER.ink, PAPER.slate, PAPER.dusk, PAPER.mist, PAPER.butter, PAPER.salmon, PAPER.coral, PAPER.brick].forEach((c, i) => {
    const x0 = cx - S + 0.5 + i * 1.05, z0 = cz - S - 0.95;
    m.quad([x0, y, z0 + 0.75], [x0 + 0.9, y, z0 + 0.75], [x0 + 0.9, y, z0], [x0, y, z0], c);
  });
  const arrow = (x: number, z: number, ry: number, c: Rgb) => {
    m.push(flat(x, z, ry));
    m.tri([-0.8, 0.1, 0], [0.8, 0.1, 0], [0, 1.2, 0], c);
    m.quad([-0.28, -1.1, 0], [0.28, -1.1, 0], [0.28, 0.1, 0], [-0.28, 0.1, 0], c);
    m.pop();
  };
  arrow(15.4, 12.5, -Math.PI / 2, PAPER.coral);
  m.push(flat(15.6, 14.9)).text('Course', 1.0, PAPER.coral).pop();
  arrow(-14.6, 9, Math.PI / 2, PAPER.coral);
  m.push(flat(-14.6, 11.4)).text('House', 1.0, PAPER.coral).pop();
  arrow(-15.6, -2.2, 0.9, PAPER.coral);
  m.push(flat(-15.8, 0)).text('Folding', 1.0, PAPER.coral).pop();
  // The folding floor shows the squares that pieces snap to.
  const f = YARD.floor, tint = mixRgb(PAPER.salmon, PAPER.cream, 0.72);
  for (let x = f.x0; x < f.x1; x += 4) for (let z = f.z0; z < f.z1; z += 4) {
    if (((x + z) / 4) % 2 !== 0) continue;
    m.quad([x + 0.12, y - 0.006, z + 3.88], [x + 3.88, y - 0.006, z + 3.88], [x + 3.88, y - 0.006, z + 0.12], [x + 0.12, y - 0.006, z + 0.12], tint);
  }
  for (let x = f.x0; x <= f.x1; x += 4) for (let z = f.z0; z < f.z1; z += 1) if (x === f.x0 || x === f.x1) bar(x, z, x, z + 1, 0.1, soft); else bar(x, z + 0.2, x, z + 0.8, 0.06, faint);
  for (let z = f.z0; z <= f.z1; z += 4) for (let x = f.x0; x < f.x1; x += 1) if (z === f.z0 || z === f.z1) bar(x, z, x + 1, z, 0.1, soft); else bar(x + 0.2, z, x + 0.8, z, 0.06, faint);
  arrow(23.4, -28.4, -0.5, PAPER.coral);
  m.push(flat(23.2, -26.2)).text('Straw', 1.0, PAPER.coral).pop();
  arrow(-49.2, -17.4, Math.PI / 2, PAPER.coral);
  m.push(flat(-49.4, -15.2)).text('Jetty', 1.0, PAPER.coral).pop();
  arrow(0, 24.5, Math.PI, PAPER.coral);
  m.push(flat(0, 22.4)).text('Spindle', 1.0, PAPER.coral).pop();
}

const at3 = ([x, z]: [number, number]): P3 => [x, GROUND + 0.016, z];

/** Puts a triangle on the floor the right way up. */
const wind = (a: P3, b: P3, c: P3): [P3, P3, P3] =>
  (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0 ? [a, b, c] : [a, c, b];

function dress(m: PaperMesh): void {
  const y = GROUND;
  // The gateway to the range: two rolled posts and a hung name.
  for (const x of [-13.4, 13.4]) {
    m.at(x, y, -6.4, 0, () => m.tube([{ y: -0.2, rx: 0.3 }, { y: 6.9, rx: 0.22 }], 7, (_, i) => shade(PAPER.umber, i % 2 ? 1.05 : 0.95), {}, false));
  }
  m.push(new Matrix4().makeTranslation(0, y + 5.0, -6.4));
  m.text('Practice Yard', 1.3, PAPER.slate, 0.24, 'centre', PAPER.coral);
  m.pop();
  m.sheet([[-13.4, y + 6.82, -6.4], [13.4, y + 6.82, -6.4], [13.4, y + 6.9, -6.4], [-13.4, y + 6.9, -6.4]], PAPER.slate, PAPER.slate);
  for (const x of [-5.9, -2, 2, 5.9]) {
    m.sheet([[x - 0.02, y + 6.4, -6.4], [x + 0.02, y + 6.4, -6.4], [x + 0.02, y + 6.85, -6.4], [x - 0.02, y + 6.85, -6.4]], PAPER.slate, PAPER.slate);
  }
  const mix3 = [PAPER.coral, PAPER.milk, PAPER.mist, PAPER.butter];
  // Plaza poles, bunting and lanterns.
  const poles: Array<[number, number]> = [[-13.4, -6.4], [-16.2, 6], [-13, 20], [13, 20], [16.2, 6], [13.4, -6.4]];
  for (const [x, z] of poles.slice(1, 5)) {
    m.at(x, y, z, 0, () => m.tube([{ y: -0.2, rx: 0.13 }, { y: 5.2, rx: 0.09 }], 6, () => PAPER.umber, {}, false));
  }
  for (const [x, z, h] of WHEELS) {
    m.at(x, yardHeight(x, z), z - 0.12, 0, () => m.tube([{ y: -0.3, rx: 0.06 }, { y: h + 0.1, rx: 0.045 }], 5, () => PAPER.umber, {}, false));
  }
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i]!, b = poles[i + 1]!;
    const ya = i === 0 ? y + 6.2 : y + 5.1, yb = i === poles.length - 2 ? y + 6.2 : y + 5.1;
    if (i === 2) continue;
    bunting(m, [a[0], ya, a[1]], [b[0], yb, b[1]], 1.0, 9, mix3);
  }
  for (const [x, z] of poles.slice(1, 5)) {
    m.sheet([[x, y + 4.7, z - 0.02], [x * 0.94, y + 4.7, z - 0.02], [x * 0.94, y + 4.76, z - 0.02], [x, y + 4.76, z - 0.02]], PAPER.umber, PAPER.umber);
    lantern(m, x * 0.94, y + 4.1, z, 1.25, PAPER.butter);
  }
  for (const [x, z] of [[-34.9, 5.2], [-34.9, 13.4], [-46.8, 2.6]] as const) lantern(m, x, y + 2.7, z, 0.9, PAPER.butter);

  // The arm that holds the high ring, and the stands beside the folding floor.
  const r = YARD.ring, top = y + r.h + 2.6;
  m.sheet([[r.x - 0.05, top, r.z - 3.4], [r.x - 0.05, top, r.z + 0.3], [r.x - 0.05, top + 0.12, r.z + 0.3], [r.x - 0.05, top + 0.12, r.z - 3.4]], PAPER.umber, PAPER.umber);
  m.sheet([[r.x - 0.02, y + r.h + 1.7, r.z], [r.x + 0.02, y + r.h + 1.7, r.z], [r.x + 0.02, top, r.z], [r.x - 0.02, top, r.z]], PAPER.slate, PAPER.slate);
  bunting(m, [r.x, top, r.z - 3.2], [YARD.climbStand.x, y + 1.2, YARD.climbStand.z], 1.2, 16, mix3);
  m.push(new Matrix4().makeTranslation(YARD.climbStand.x, y + 0.92, YARD.climbStand.z));
  m.tube([{ y: 0, rx: 0.2 }, { y: 0.04, rx: 0.2 }], 10, () => PAPER.slate, {}, false);
  m.tube([{ y: 0.05, rx: 0.17 }, { y: 0.12, rx: 0.16 }, { y: 0.19, rx: 0.08 }], 10, () => PAPER.coral, { gloss: 0.9 });
  m.pop();
  // A bin of crumpled paper.
  m.push(new Matrix4().makeTranslation(YARD.clearStand.x, y + 0.92, YARD.clearStand.z));
  m.tube([{ y: 0, rx: 0.15 }, { y: 0.34, rx: 0.22 }], 8, (_, i) => shade(PAPER.slate, i % 2 ? 1.1 : 0.95), {}, false, false);
  m.tube([{ y: 0.2, rx: 0.08 }, { y: 0.32, rx: 0.17 }, { y: 0.42, rx: 0.1 }, { y: 0.46, rx: 0.02 }], 6, (_, i) => shade(PAPER.milk, i % 2 ? 1 : 0.9));
  m.pop();
  // The desk bell.
  m.push(new Matrix4().makeTranslation(YARD.bell.x, y + 0.92, YARD.bell.z));
  m.tube([{ y: 0, rx: 0.2 }, { y: 0.04, rx: 0.2 }], 10, () => PAPER.slate, {}, false);
  m.tube([{ y: 0.05, rx: 0.17 }, { y: 0.12, rx: 0.16 }, { y: 0.19, rx: 0.08 }], 10, () => PAPER.butter, { gloss: 0.9 });
  m.tube([{ y: 0.19, rx: 0.025 }, { y: 0.25, rx: 0.025 }], 6, () => PAPER.slate, {}, false);
  m.pop();
  // Five sheets of stock, fanned.
  const stocks = [PAPER.oat, PAPER.kraft, PAPER.cream, PAPER.mist, PAPER.butter];
  stocks.forEach((c, i) => {
    m.push(new Matrix4().makeRotationY(0.5 - i * 0.24).setPosition(YARD.stock.x, y + 0.86 + i * 0.03, YARD.stock.z));
    m.box(0, 0, -0.04, 0.42, 0.025, 0.58, c, { gloss: i === 4 ? 0.8 : 0 });
    m.pop();
  });
  // A folded glove marks the sparring stand.
  m.push(new Matrix4().makeTranslation(YARD.sparStand.x, y + 0.92, YARD.sparStand.z));
  m.tube([{ y: 0, rx: 0.13 }, { y: 0.1, rx: 0.2 }, { y: 0.26, rx: 0.22 }, { y: 0.38, rx: 0.12 }], 7, (r) => shade(PAPER.coral, r % 2 ? 1.05 : 0.95));
  m.pop();

  // A box of matches with one sticking out.
  m.push(new Matrix4().makeRotationY(0.35).setPosition(YARD.matchStand.x, y + 0.98, YARD.matchStand.z));
  m.box(0, 0.09, 0, 0.5, 0.18, 0.32, PAPER.butter);
  m.box(0, 0.09, 0.161, 0.5, 0.12, 0.004, PAPER.umber);
  m.box(0.29, 0.085, 0, 0.12, 0.13, 0.27, PAPER.milk);
  for (const [x, z, r] of [[0.36, -0.06, 0.1], [0.38, 0.05, -0.16]] as const) {
    m.push(new Matrix4().makeRotationY(r).setPosition(x, 0.17, z));
    m.box(0.1, 0, 0, 0.4, 0.025, 0.025, PAPER.oat);
    m.box(0.31, 0, 0, 0.06, 0.05, 0.05, PAPER.brick);
    m.pop();
  }
  m.pop();
  // The tide bell hangs from a small gallows.
  m.push(new Matrix4().makeRotationY(Math.PI / 2).setPosition(YARD.tideStand.x, y + 0.98, YARD.tideStand.z));
  for (const x of [-0.3, 0.3]) m.box(x, 0.4, 0, 0.05, 0.8, 0.05, PAPER.umber);
  m.box(0, 0.8, 0, 0.72, 0.06, 0.07, PAPER.umber);
  m.tube([{ y: 0.3, rx: 0.2 }, { y: 0.36, rx: 0.17 }, { y: 0.55, rx: 0.11 }, { y: 0.66, rx: 0.05 }], 8, (_, i) => shade(PAPER.dusk, i % 2 ? 1.08 : 0.94), { gloss: 0.8 }, false);
  m.box(0, 0.25, 0, 0.05, 0.12, 0.05, PAPER.butter);
  m.pop();

  boat(m, 46, 63, 2.4, 0.7);
  boat(m, -73, 14, 1.8, 2.2);
}

/** The classic folded boat, moored in the ink. */
function boat(m: PaperMesh, x: number, z: number, s: number, ry: number): void {
  m.push(new Matrix4().makeRotationY(ry).scale(new Vector3(s, s, s)).setPosition(x, 0.1, z));
  const bow: P3 = [0, 1.25, 2.6], stern: P3 = [0, 1.25, -2.6], l: P3 = [-1.1, 0.75, 0], r: P3 = [1.1, 0.75, 0];
  const kf: P3 = [0, -0.3, 1.1], kb: P3 = [0, -0.3, -1.1], peak: P3 = [0, 2.3, 0];
  const c = PAPER.milk, d = PAPER.cream;
  m.sheet([bow, l, kf], c, d).sheet([l, kb, kf], d, d).sheet([l, stern, kb], c, d);
  m.sheet([r, bow, kf], c, d).sheet([kb, r, kf], d, d).sheet([stern, r, kb], c, d);
  m.sheet([l, [0, 0.6, 1.3], peak], PAPER.salmon, PAPER.salmon, { thin: 0.6 }).sheet([[0, 0.6, 1.3], r, peak], PAPER.coral, PAPER.coral, { thin: 0.6 });
  m.sheet([r, [0, 0.6, -1.3], peak], PAPER.salmon, PAPER.salmon, { thin: 0.6 }).sheet([[0, 0.6, -1.3], l, peak], PAPER.coral, PAPER.coral, { thin: 0.6 });
  m.pop();
}

function planScenery(level: Level): SceneryPlan {
  const rng = new Rng(2024);
  const plan: SceneryPlan = { pines: [], fans: [], rocks: [], grass: [], pinwheels: [] };
  const blocked = (x: number, z: number, r: number): boolean => level.pieces.some((p) => {
    const reach = hypot(p.sx, p.sz) / 2 + r;
    return (p.x - x) ** 2 + (p.z - z) ** 2 < reach * reach;
  });
  const taken: Placement[] = [];
  const spot = (min: number, wearMax: number, yMin: number): { x: number; y: number; z: number } | null => {
    for (let i = 0; i < 40; i++) {
      const x = rng.range(-64, 64), z = rng.range(-104, 62);
      const y = yardHeight(x, z);
      if (y < yMin || yardWear(x, z) > wearMax || blocked(x, z, min * 0.4)) continue;
      // Straw fields stay open: nothing there that ought to burn and does not.
      const f = YARD.field;
      if (level.dryAt(x, z) || (x > f.x0 - 3 && x < f.x1 + 3 && z > f.z0 - 2 && z < f.z1 + 3)) continue;
      if (taken.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < min * min)) continue;
      return { x, y, z };
    }
    return null;
  };
  const treeTints = [PAPER.coral, PAPER.salmon, PAPER.brick, PAPER.coral, mixRgb(PAPER.cream, PAPER.salmon, 0.4), PAPER.mist, PAPER.dusk];
  for (let i = 0; i < 120; i++) {
    const p = spot(3.3, 0.06, 1.0);
    if (!p) continue;
    const item: Placement = { ...p, ry: rng.next() * 6.28, s: rng.range(0.85, 1.75), tint: rng.pick(treeTints) };
    taken.push(item);
    (i % 4 === 3 ? plan.fans : plan.pines).push(item);
  }
  for (let i = 0; i < 46; i++) {
    const p = spot(2, 0.35, 0.2);
    if (!p) continue;
    const item: Placement = { ...p, ry: rng.next() * 6.28, s: rng.range(0.4, 1.25), tint: rng.pick([PAPER.oat, PAPER.cream, PAPER.milk]) };
    taken.push(item);
    plan.rocks.push(item);
  }
  for (let i = 0; i < 9000; i++) {
    const x = rng.range(-64, 64), z = rng.range(-104, 62);
    const y = yardHeight(x, z);
    if (y < 1.15 || yardWear(x, z) > 0.4 + rng.next() * 0.3 || blocked(x, z, 0.1)) continue;
    if (level.dryAt(x, z)) continue;
    plan.grass.push({ x, y: y - 0.03, z, ry: rng.next() * 6.28, s: rng.range(0.7, 1.7), tint: rng.pick([PAPER.salmon, PAPER.coral, PAPER.oat, PAPER.cream]) });
  }
  // Dry grass is tall, pale and thick, so it can be told from the rest at a glance.
  const straw = [PAPER.butter, mixRgb(PAPER.butter, PAPER.kraft, 0.45), PAPER.oat, mixRgb(PAPER.butter, PAPER.milk, 0.4)];
  for (let i = 0; i < 17000; i++) {
    const x = rng.range(-66, 66), z = rng.range(-104, 62);
    if (!level.dryAt(x, z) || blocked(x, z, 0.1)) continue;
    plan.grass.push({ x, y: yardHeight(x, z) - 0.03, z, ry: rng.next() * 6.28, s: rng.range(1.15, 2.3), tint: rng.pick(straw) });
  }
  for (const [x, z] of [[-13.4, -6.4], [13.4, -6.4]] as const) plan.pinwheels.push({ x, y: GROUND + 7.1, z: z + 0.3, ry: 0, s: 1.5, tint: PAPER.milk });
  for (const [x, z, h] of WHEELS) {
    plan.pinwheels.push({ x, y: yardHeight(x, z) + h, z, ry: 0, s: 1.25, tint: PAPER.milk });
  }
  return plan;
}
