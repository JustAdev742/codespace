import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { BALANCE, PLACES } from '../config/balance.ts';
import { clamp, clamp01, smoothstep } from '../core/math.ts';
import { makeNoise2 } from '../core/rng.ts';
import { Nav } from '../sim/bots/nav.ts';
import { CORRUGATE, HARBOR, INDEX, LANDMARKS, LANTERNS, LIGHTHOUSE, QUARRY, ROADS, SITES, TERRACES, HILLS, turn } from '../sim/island/plan.ts';
import type { PlaceId } from '../config/balance.ts';
import type { Fire } from '../sim/fire.ts';
import type { Level } from '../sim/types.ts';
import { makeGround, shadeOnly } from './ground.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { PaperMesh } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { PaperWorld } from './paper.ts';
import { drawPiece } from './pieces.ts';
import { GrassField, Undergrowth, boatShape, craneShape, lanternString, makeBirds, makePlants, nestShape } from './plants.ts';
import type { GrassAt } from './plants.ts';
import { fanTree, pine, rock, staticMesh } from './scenery.ts';
import { Scorch } from './scorch.ts';

/** Side of the squares that ground and buildings are drawn in. */
const CHUNK = 135;
const edge = makeNoise2(6161);

/** Each place lies on paper of its own colour, which is what tells them apart from the air. */
const SOILS: Record<PlaceId, readonly [Rgb, Rgb] | null> = {
  harbor: [PAPER.cream, PAPER.oat],
  index: [mixRgb(PAPER.mist, PAPER.cream, 0.45), mixRgb(PAPER.dusk, PAPER.mist, 0.55)],
  orchard: [mixRgb(PAPER.butter, PAPER.salmon, 0.35), PAPER.salmon],
  marsh: [mixRgb(PAPER.mist, PAPER.oat, 0.4), mixRgb(PAPER.mist, PAPER.dusk, 0.3)],
  lanterns: [mixRgb(PAPER.butter, PAPER.cream, 0.4), mixRgb(PAPER.salmon, PAPER.butter, 0.4)],
  quarry: [mixRgb(PAPER.foil, PAPER.milk, 0.35), mixRgb(PAPER.foil, PAPER.dusk, 0.25)],
  corrugate: [mixRgb(PAPER.kraft, PAPER.oat, 0.5), PAPER.kraft],
  roost: [PAPER.milk, PAPER.cream],
  wilds: null,
};

const SCRAPS: Partial<Record<PlaceId, Rgb>> = { orchard: PAPER.salmon, quarry: PAPER.foil, corrugate: PAPER.kraft, lanterns: PAPER.butter, marsh: PAPER.dusk };

function soil(x: number, y: number, z: number, level: number, g: number, h: number): Rgb {
  let c = mixRgb(PAPER.coral, PAPER.salmon, g * 0.9);
  c = mixRgb(c, PAPER.oat, h * 0.28);
  for (const l of LANDMARKS) {
    const s = SOILS[l.id];
    if (!s) continue;
    const d = Math.hypot(x - l.x, z - l.z) + edge(x / 22, z / 22) * 13;
    // The peak keeps coral flanks and wears its white only on top.
    const k = l.id === 'roost' ? smoothstep(26, 46, y + edge(x / 9, z / 9) * 4) : smoothstep(l.radius + 6, l.radius - 14, d);
    if (k > 0) c = mixRgb(c, mixRgb(s[0], s[1], h * 0.8 + g * 0.2), k * 0.92);
  }
  // Cut banks show the darker core of the sheet.
  c = mixRgb(c, Math.hypot(x - INDEX.x, z - INDEX.z) < 90 || Math.hypot(x - QUARRY.x, z - QUARRY.z) < 74 ? PAPER.dusk : PAPER.brick, clamp01(Math.max(0, 0.86 - level) * 1.9));
  return mixRgb(c, mixRgb(PAPER.oat, PAPER.cream, h * 0.6), clamp01((2.0 - y) / 0.8));
}

/** How trodden the ground is, per square of the fire grid: tracks, yards and the space round each stop. */
function treadMap(fire: Fire): (x: number, z: number) => number {
  const cell = BALANCE.fire.cell, map = new Float32Array(fire.cols * fire.rows);
  const stamp = (x0: number, z0: number, x1: number, z1: number, at: (x: number, z: number) => number): void => {
    const c0 = Math.max(0, Math.floor((x0 - fire.x0) / cell)), c1 = Math.min(fire.cols - 1, Math.ceil((x1 - fire.x0) / cell));
    const r0 = Math.max(0, Math.floor((z0 - fire.z0) / cell)), r1 = Math.min(fire.rows - 1, Math.ceil((z1 - fire.z0) / cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const i = r * fire.cols + c; map[i] = Math.max(map[i]!, at(fire.x0 + (c + 0.5) * cell, fire.z0 + (r + 0.5) * cell)); }
  };
  for (const road of ROADS) for (let i = 1; i < road.length; i++) {
    const [ax, az] = road[i - 1]!, [bx, bz] = road[i]!, dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    stamp(Math.min(ax, bx) - 8, Math.min(az, bz) - 8, Math.max(ax, bx) + 8, Math.max(az, bz) + 8, (x, z) => {
      const t = clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1);
      return clamp01(1 - (Math.hypot(x - ax - dx * t, z - az - dz * t) - 1) / 4.4);
    });
  }
  const yard = (cx: number, cz: number, ry: number, w: number, d: number, soft: number): void => {
    const r = Math.hypot(w, d) + soft;
    stamp(cx - r, cz - r, cx + r, cz + r, (x, z) => { const [u, v] = turn(x - cx, z - cz, -ry); return clamp01(1 - Math.max(Math.abs(u) - w, Math.abs(v) - d) / soft); });
  };
  yard(HARBOR.x, HARBOR.z, HARBOR.ry, 66, 40, 9); yard(CORRUGATE.x, CORRUGATE.z, CORRUGATE.ry, 48, 42, 9); yard(LANTERNS.x, LANTERNS.z, LANTERNS.ry, 7, 46, 6); yard(INDEX.x, INDEX.z, INDEX.ry, 9, 76, 6);
  yard(QUARRY.x, QUARRY.z, 0, 15, 15, 10); yard(LIGHTHOUSE.x, LIGHTHOUSE.z, 0, 11, 11, 5);
  for (const s of SITES) yard(s.x, s.z, 0, 5, 5, 6);
  const top = HILLS[0]!;
  for (const t of TERRACES) yard(top.x + Math.cos(t.angle) * t.r, top.z + Math.sin(t.angle) * t.r, 0, 5, 5, 5);
  yard(top.x, top.z, 0, 8, 8, 5);
  return (x, z) => map[Math.floor((z - fire.z0) / cell) * fire.cols + Math.floor((x - fire.x0) / cell)] ?? 0;
}

export interface IslandScene { group: Group; grass: GrassField; undergrowth: Undergrowth; scorch: Scorch }

/** The whole archipelago, ready to be drawn. Built once and used for every match. */
export function makeIslandScene(level: Level, world: PaperWorld, fire: Fire): IslandScene {
  const group = new Group(), tread = treadMap(fire), scorch = new Scorch(fire, tread);
  group.add(makeGround(level, world, () => 0, scorch, { chunk: CHUNK, shade: CHUNK * 2, colour: soil }));

  const chunks = new Map<string, PaperMesh>(), vellum = new PaperMesh();
  const chunkAt = (x: number, z: number): PaperMesh => {
    const id = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let m = chunks.get(id);
    if (!m) { m = new PaperMesh(); chunks.set(id, m); }
    return m;
  };
  level.pieces.forEach((p, i) => drawPiece(p.look === 'vellum' ? vellum : chunkAt(p.x, p.z), p, i));
  for (const p of level.props ?? []) {
    const m = chunkAt(p.x, p.z);
    m.push(new Matrix4().makeRotationY(p.ry).multiply(new Matrix4().makeScale(p.s, p.s, p.s)).setPosition(p.x, p.y, p.z));
    if (p.kind === 'boat') boatShape(m);
    else if (p.kind === 'crane') craneShape(m);
    else if (p.kind === 'nest') nestShape(m);
    else if (p.kind === 'string') lanternString(m, p.tint);
    else if (p.kind === 'sign') {
      const place = LANDMARKS[p.tint]!.id, name = PLACES[place].name;
      for (const s of [0, Math.PI]) m.at(0, 0, 0, s, () => m.at(0, 0.45, 0.135, 0, () => m.text(name, Math.min(0.82, 8.4 / name.length), PAPER.slate)));
    }
    m.pop();
  }
  // The keeper's cap over the lantern.
  const lamp = chunkAt(LIGHTHOUSE.x, LIGHTHOUSE.z), cap = LIGHTHOUSE.lamp - 3.7;
  lamp.at(LIGHTHOUSE.x, cap, LIGHTHOUSE.z, 0, () => lamp.tube([{ y: 0, rx: 5.4 }, { y: 0.5, rx: 4.3 }, { y: 2.5, rx: 0.4 }, { y: 3.3, rx: 0.02 }], 12, (r, i) => shade(PAPER.brick, (i % 2 ? 1.06 : 0.92) - r * 0.02), { thin: 0.2 }, false));

  const solid = paperMaterial(world, { peep: true });
  const shades = new Map<string, number[][]>();
  for (const [id, m] of chunks) {
    if (m.count === 0) continue;
    const mesh = staticMesh(m, solid, 'pieces'), [x, z] = id.split(',').map((n) => Math.floor(Number(n) / 2)), four = `${x},${z}`;
    mesh.castShadow = false;
    group.add(mesh);
    shades.set(four, [...(shades.get(four) ?? []), m.position]);
  }
  // Four squares throw their shadows together, which costs a quarter of the draw calls.
  const dark = new MeshBasicNodeMaterial();
  for (const parts of shades.values()) {
    const geometry = new BufferGeometry(), all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    geometry.setAttribute('position', new BufferAttribute(all, 3));
    geometry.computeBoundingSphere();
    group.add(shadeOnly(new Mesh(geometry, dark)));
  }
  if (vellum.count > 0) {
    const clear = paperMaterial(world) as ReturnType<typeof paperMaterial> & { transparent: boolean; opacity: number; depthWrite: boolean };
    clear.transparent = true;
    clear.opacity = 0.55;
    for (let i = 0; i < vellum.trait.length; i += 4) vellum.trait[i] = 1;
    const sheet = staticMesh(vellum, clear, 'vellum');
    sheet.castShadow = false;
    group.add(sheet);
  }
  group.add(makePlants(level, world, scorch, { pine: (m) => pine(m, 4, 7), fan: fanTree, rock }));

  const nav = Nav.of(level);
  const growth: GrassAt = (x, z) => {
    const h = level.heightAt(x, z);
    if (h < 1.5 || h > 56 || nav.solid(x, z) || nav.floor(x, z) > h + 0.04 || tread(x, z) > 0.36) return 0;
    return level.dryAt(x, z) ? 2 : 1;
  };
  const grass = new GrassField(level, world, scorch, growth);
  // Every place drops its own kind of scrap.
  const undergrowth = new Undergrowth(level, world, scorch, growth, (x, z) => {
    const h = level.heightAt(x, z);
    if (h < 1.2 || nav.solid(x, z) || nav.floor(x, z) > h + 0.04) return null;
    const place = LANDMARKS.find((l) => Math.hypot(x - l.x, z - l.z) < l.radius)?.id;
    return place ? SCRAPS[place] ?? PAPER.milk : PAPER.milk;
  });
  group.add(grass.group, undergrowth.group, makeBirds(world, LANDMARKS.map((l) => ({ x: l.x, y: level.heightAt(l.x, l.z) + (l.id === 'roost' ? 16 : 30), z: l.z, r: l.id === 'roost' ? 17 : 24 }))));
  return { group, grass, undergrowth, scorch };
}
