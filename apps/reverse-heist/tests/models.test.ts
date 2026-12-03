// The CCTV models: props, doors and people are built from flat faces with
// outward normals, sit where the simulation says they are, and face the right way.

import { describe, expect, it } from "vitest";
import { getMap, idx, T_COUNTER, T_OUTDOOR, T_WALL } from "../src/sim/map/build";
import { buildPropModel, counterModel, frontOf, type PropOut } from "../src/client/render/props";
import { centroid, Frame, Mesh, type Face, type Model } from "../src/client/render/mesh";
import { buildFigure, type FigureSpec } from "../src/client/render/figures";
import { buildDoor, doorFixtures, doorLayout, shownOpen, type WallSide } from "../src/client/render/doors";

const map = getMap();

function allFaces(m: Model): Face[] {
  const out: Face[] = [];
  for (const f of m.faces) {
    out.push(f);
    if (f.decals) out.push(...f.decals);
  }
  return out;
}

function build() {
  const per: { prop: (typeof map.props)[number]; out: PropOut }[] = [];
  for (const p of map.props) {
    if (p.def.type === "stairs" || p.def.type === "pull") continue;
    const out: PropOut = { models: [], shadows: [], paint: [] };
    buildPropModel(map, p.floor, p, 0, out);
    per.push({ prop: p, out });
  }
  return per;
}

describe("prop models", () => {
  const built = build();

  it("builds every prop as finite geometry with unit outward normals", () => {
    expect(built.length).toBeGreaterThan(50);
    let faces = 0;
    for (const { prop, out } of built) {
      expect(out.models.length, prop.def.type).toBeGreaterThan(0);
      for (const m of out.models) {
        expect(Number.isFinite(m.x + m.y + m.zc + m.r), prop.def.type).toBe(true);
        for (const f of allFaces(m)) {
          faces++;
          for (const q of f.pts) expect(Number.isFinite(q[0] + q[1] + q[2]), prop.def.type).toBe(true);
          if (f.nrm) expect(Math.hypot(...f.nrm)).toBeCloseTo(1, 5);
        }
      }
    }
    expect(faces).toBeGreaterThan(2000);
  });

  it("points every face of a primitive away from its middle, whichever way the frame faces", () => {
    const fronts: [number, number][] = [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ];
    for (const fr of fronts) {
      const F = new Frame(3, 4, 2, 1, fr);
      const m = new Mesh(F, 0, []);
      const solids: [Face[], [number, number, number]][] = [];
      const box = m.box(0.2, 1.4, 0.1, 0.7, 0.6, 1.2, [100, 100, 100]);
      solids.push([Object.values(box).filter((f): f is Face => !!f), F.w(0.8, 0.4, 0.9)]);
      const ex = m.extrude(
        [
          [0.1, 0.2],
          [0.1, 0.5],
          [0.6, 0.7],
          [0.9, 0.2],
        ],
        0.3,
        1.1,
        [100, 100, 100],
        { inset: [0, 0.05, 0.1, 0] },
      );
      solids.push([[ex.left, ex.right, ...ex.strips.filter((f): f is Face => !!f)], F.w(0.7, 0.42, 0.4)]);
      const cyl = m.cyl("a", 0.5, 0.6, 0.2, 1.6, 0.3, 0.3, 10, [100, 100, 100]);
      solids.push([[...cyl.ring, cyl.cap0!, cyl.cap1!], F.w(0.9, 0.5, 0.6)]);
      for (const [faces, c] of solids)
        for (const f of faces) {
          const fc = centroid(f.pts);
          const dot = (fc[0] - c[0]) * f.nrm![0] + (fc[1] - c[1]) * f.nrm![1] + (fc[2] - c[2]) * f.nrm![2];
          expect(dot, `front ${fr}`).toBeGreaterThan(0);
        }
      // the frame keeps the footprint: every corner lands inside it
      for (const [a, b] of [
        [0, 0],
        [F.A, 0],
        [0, F.B],
        [F.A, F.B],
      ]) {
        const q = F.w(a, b, 0);
        expect(q[0]).toBeGreaterThanOrEqual(3 - 1e-9);
        expect(q[0]).toBeLessThanOrEqual(5 + 1e-9);
        expect(q[1]).toBeGreaterThanOrEqual(4 - 1e-9);
        expect(q[1]).toBeLessThanOrEqual(5 + 1e-9);
      }
      // b = 0 is the front edge
      const front = F.w(F.A / 2, 0, 0);
      expect(front[0] * fr[0] + front[1] * fr[1]).toBeCloseTo(fr[0] > 0 ? 5 : fr[0] < 0 ? -3 : fr[1] > 0 ? 5 : -4, 6);
    }
  });

  it("keeps furniture in its footprint, give or take a chair pulled up to it", () => {
    for (const { prop, out } of built) {
      const d = prop.def;
      const slack = d.type === "car" || d.type === "van" ? 0.16 : ["desk", "reception", "console"].includes(d.type) ? 0.62 : 0.05;
      for (const m of out.models)
        for (const f of allFaces(m))
          for (const q of f.pts) {
            expect(q[0], `${d.type} at ${d.x},${d.y}`).toBeGreaterThanOrEqual(d.x - slack - 0.08);
            expect(q[0], `${d.type} at ${d.x},${d.y}`).toBeLessThanOrEqual(d.x + d.w + slack + 0.08);
            expect(q[1], `${d.type} at ${d.x},${d.y}`).toBeGreaterThanOrEqual(d.y - slack - 0.08);
            expect(q[1], `${d.type} at ${d.x},${d.y}`).toBeLessThanOrEqual(d.y + d.h + slack + 0.08);
            expect(q[2]).toBeGreaterThanOrEqual(-1e-9);
          }
    }
  });

  it("turns a long side of every oblong prop to the room, and backs square ones onto a wall", () => {
    for (const p of map.props) {
      const d = p.def;
      const [fx, fy] = frontOf(map, p);
      if (d.w > d.h) expect(fx, `${d.type} at ${d.x},${d.y}`).toBe(0);
      if (d.h > d.w) expect(fy, `${d.type} at ${d.x},${d.y}`).toBe(0);
    }
    // the cash machines stand against the wall and face the vestibule
    for (const p of map.props.filter((q) => q.def.type === "atm")) {
      const [fx, fy] = frontOf(map, p);
      const behind = map.floors[p.floor].tile[idx(p.def.x - fx, p.def.y - fy)];
      expect(behind, `atm at ${p.def.x},${p.def.y}`).not.toBe(map.floors[p.floor].tile[idx(p.def.x + fx, p.def.y + fy)]);
    }
  });

  it("splits long runs into modules so people sort against the part beside them", () => {
    const deposit = built.find((b) => b.prop.def.type === "deposit")!;
    expect(deposit.out.models.length).toBe(Math.max(deposit.prop.def.w, deposit.prop.def.h));
    const shelf = built.find((b) => b.prop.def.type === "shelf")!;
    expect(shelf.out.models.length).toBe(2 * Math.max(shelf.prop.def.w, shelf.prop.def.h));
  });

  it("builds the teller counter as joined tiles with a glass screen", () => {
    const fl = map.floors[0];
    const out: PropOut = { models: [], shadows: [], paint: [] };
    let tiles = 0;
    for (let y = 0; y < map.H; y++)
      for (let x = 0; x < map.W; x++)
        if (fl.tile[idx(x, y)] === T_COUNTER) {
          tiles++;
          const at = (cx: number, cy: number) => fl.tile[idx(cx, cy)] === T_COUNTER;
          counterModel(x, y, at(x, y - 1) || at(x, y + 1), at(x, y - 1), at(x, y + 1), 0, out);
        }
    expect(tiles).toBeGreaterThan(0);
    expect(out.models.length).toBe(tiles);
    for (const m of out.models) expect(m.faces.some((f) => f.glass)).toBe(true);
  });
});

describe("figures", () => {
  const spec = (over: Partial<FigureSpec>): FigureSpec => ({ id: "p1", kind: "person", look: "crew", x: 5, y: 5, facing: 0.7, moving: false, running: false, busy: null, flashlight: false, ...over });
  const poses: Partial<FigureSpec>[] = [
    {},
    { moving: true },
    { moving: true, running: true },
    { moving: true, crouch: true },
    { busy: "crackVault" },
    { busy: "hack" },
    { busy: "sprayCam" },
    { busy: "hide" },
    { loot: 2 },
    { flashlight: true, moving: true },
    { kind: "police", look: "police" },
    { look: "staff_cleaner" },
    { kind: "robot", look: "robot" },
  ];

  it("stands every pose on the floor, upright and finite, with outward normals", () => {
    for (const pose of poses)
      for (const t of [0, 0.37, 1.9]) {
        const fig = buildFigure(spec(pose), t, 1);
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const part of fig.parts) {
          expect(Math.hypot(...part.n), JSON.stringify(pose)).toBeCloseTo(1, 4);
          for (const q of part.pts) {
            expect(Number.isFinite(q[0] + q[1] + q[2])).toBe(true);
            minZ = Math.min(minZ, q[2]);
            maxZ = Math.max(maxZ, q[2]);
            expect(Math.hypot(q[0] - 5, q[1] - 5), JSON.stringify(pose)).toBeLessThan(1.3);
          }
        }
        expect(minZ, JSON.stringify(pose)).toBeGreaterThan(-0.02);
        expect(minZ, JSON.stringify(pose)).toBeLessThan(0.08);
        const tall = pose.kind === "robot" ? 0.4 : pose.busy === "crackVault" || pose.busy === "hide" || pose.crouch ? 0.9 : 1.55;
        expect(maxZ, JSON.stringify(pose)).toBeGreaterThan(tall);
      }
  });

  it("keeps the torch in hand only when the hands are free", () => {
    expect(buildFigure(spec({ flashlight: true }), 0, 1).torch).not.toBeNull();
    expect(buildFigure(spec({ flashlight: true, loot: 1 }), 0, 1).torch).toBeNull();
  });

  it("drops fine detail at the low level of detail", () => {
    const hi = buildFigure(spec({}), 0, 1).parts.length;
    const lo = buildFigure(spec({}), 0, 0).parts.length;
    expect(lo).toBeLessThanOrEqual(hi);
  });
});

describe("doors", () => {
  const wall = (): WallSide => ({ rgb: [100, 100, 100], h: 3, shade: 1, light: 0 });

  it("builds every door shut and open, in its opening, from sound faces", () => {
    for (const d of map.doors) {
      const out: Model[] = [];
      buildDoor(map, d, wall, 0, out);
      expect(out.filter((m) => m.when === 0).length, d.id).toBe(1);
      expect(out.filter((m) => m.when === 1).length, d.id).toBeGreaterThanOrEqual(1);
      for (const m of out) {
        expect(m.door, d.id).toBe(d.index);
        for (const f of allFaces(m)) {
          if (f.nrm) expect(Math.hypot(...f.nrm), d.id).toBeCloseTo(1, 5);
          for (const q of f.pts) {
            expect(Number.isFinite(q[0] + q[1] + q[2]), d.id).toBe(true);
            // nothing strays further than the garage door lifted under the ceiling
            expect(Math.hypot(q[0] - d.cx, q[1] - d.cy), d.id).toBeLessThan(3.6);
            expect(q[2]).toBeGreaterThanOrEqual(-1e-9);
          }
        }
      }
    }
  });

  it("opens exits to the street, lift doors to the landing and the vault door into its antechamber", () => {
    for (const d of map.doors) {
      const L = doorLayout(map, d);
      const fl = map.floors[d.floor];
      const room = (i: number) => (fl.room[i] >= 0 ? map.rooms[fl.room[i]].id : "outdoors");
      expect(fl.tile[L.frontTile], d.id).not.toBe(T_WALL);
      expect(fl.tile[L.backTile], d.id).not.toBe(T_WALL);
      expect(L.frontTile, d.id).not.toBe(L.backTile);
      if (d.def.kind === "exterior" || d.def.kind === "garage") expect(fl.tile[L.frontTile], d.id).toBe(T_OUTDOOR);
      if (L.style === "lift") expect(room(L.frontTile).startsWith("elev"), d.id).toBe(false);
      if (L.style === "vault") expect(room(L.frontTile), d.id).not.toBe("vault");
    }
  });

  it("puts the pane of a glass door on screen while it is shut", () => {
    const glass = map.doors.filter((d) => d.def.glass);
    expect(glass.length).toBeGreaterThan(0);
    for (const d of glass) {
      const out: Model[] = [];
      buildDoor(map, d, wall, 0, out);
      const shut = out.find((m) => m.when === 0)!;
      expect(shut.faces.some((f) => f.glass && f.door === d.index), d.id).toBe(true);
      expect(out.filter((m) => m.when === 1).every((m) => !m.faces.some((f) => f.glass)), d.id).toBe(true);
    }
  });

  it("mounts a card reader with a lock LED on the wall beside access-controlled doors", () => {
    const fx = new Map<string, Face[]>();
    for (const d of map.doors) doorFixtures(map, d, () => 0, fx);
    const withLed = new Set<number>();
    for (const [key, faces] of fx) {
      const [tile, dir] = key.split(":");
      const [dx, dy] = dir.split(",").map(Number);
      const i = Number(tile);
      const x = i % map.W;
      const y = Math.floor(i / map.W);
      for (const f of faces) if (f.part === "led") withLed.add(f.door!);
      // the decal belongs on the face between an open tile and a wall
      const fl = map.floors[map.doors[faces.find((f) => f.door !== undefined)?.door ?? 0].floor];
      if (faces.some((f) => f.part === "led")) {
        expect(fl.tile[i], key).not.toBe(T_WALL);
        expect(fl.tile[idx(x + dx, y + dy)], key).toBe(T_WALL);
      }
    }
    const access = map.doors.filter((d) => ["swing", "slide"].includes(doorLayout(map, d).style));
    // every one has a wall beside it on one side or the other
    for (const d of access) expect(withLed.has(d.index), d.id).toBe(true);
  });

  it("draws the open build of a door that is open, a shutter that is up and a vault door swung", () => {
    const base = { mode: "secure", locked: true, forced: false, open: false, down: false, moving: false, vaultOpen: false, closing: false, powered: true, released: false } as const;
    const by = (id: string) => map.doorById.get(id)!.index;
    expect(shownOpen(map, by("d_main"), { ...base })).toBe(false);
    expect(shownOpen(map, by("d_main"), { ...base, open: true })).toBe(true);
    expect(shownOpen(map, by("v_vault"), { ...base, open: true })).toBe(false);
    expect(shownOpen(map, by("v_vault"), { ...base, vaultOpen: true })).toBe(true);
    expect(shownOpen(map, by("s_hall"), { ...base })).toBe(true);
    expect(shownOpen(map, by("s_hall"), { ...base, down: true })).toBe(false);
    expect(shownOpen(map, by("s_hall"), { ...base, moving: true })).toBe(false);
  });
});
