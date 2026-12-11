import { describe, expect, it } from "vitest";
import { MAP_LIST, DEFAULT_MAP, getMapInfo } from "../src/sim/maps";
import { getMap, hasMap, idx, mapSource, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR, T_WALL, MAP_SOURCES, type GameMap } from "../src/sim/map/build";
import { GRID_H, GRID_W } from "../src/sim/map/defs";
import { Navigator } from "../src/sim/nav";
import { DEG, inCone, losClear } from "../src/sim/geom";
import { Sim } from "../src/sim/sim";
import { OperatorBot } from "../src/sim/opbot";
import { MISSIONS, campaignConfig, endlessConfig, endlessMap, endlessNight, entriesFor, multiplayerConfig, skirmishConfig, staffFor, crewRolesFor, DEFAULT_ROOM } from "../src/sim/missions";
import { cleanSettings } from "../src/net/protocol";
import { computeResult } from "../src/sim/scoring";
import { Room, type Client } from "../src/server/room";
import type { ServerMsg } from "../src/net/protocol";

const IDS = MAP_LIST.map((m) => m.id);
const free = { door: () => 0, portal: () => 0, vent: () => Infinity };

function tileIn(map: GameMap, room: GameMap["rooms"][number]): number {
  return room.tiles.find((i) => !map.floors[room.floor].solid[i])!;
}

describe("the building list", () => {
  it("has the bank first and three buildings in all", () => {
    expect(IDS[0]).toBe(DEFAULT_MAP);
    expect(IDS).toEqual(["meridian", "ashcombe", "northgate"]);
    expect(MAP_SOURCES.map((s) => s.id)).toEqual(IDS);
    for (const id of IDS) expect(hasMap(id)).toBe(true);
    expect(hasMap("nowhere")).toBe(false);
    expect(getMapInfo("nowhere").id).toBe(DEFAULT_MAP);
    expect(getMap("nowhere").id).toBe(DEFAULT_MAP);
  });

  it("describes every building honestly", () => {
    for (const m of MAP_LIST) {
      expect(m.name.length).toBeGreaterThan(5);
      expect(m.blurb.length).toBeGreaterThan(60);
      expect(m.blurb).not.toMatch(/\b(?:amazing|incredible|stunning|epic)\b/i);
      expect(m.complexity).toBeGreaterThanOrEqual(1);
      expect(m.complexity).toBeLessThanOrEqual(5);
    }
  });
});

describe.each(IDS)("building %s", (id) => {
  const map = getMap(id);
  const src = mapSource(id);
  const nav = new Navigator(map);

  it("builds on the shared grid with two floors and every shared zone", () => {
    expect(map.id).toBe(id);
    expect(map.W).toBe(GRID_W);
    expect(map.H).toBe(GRID_H);
    expect(map.floors).toHaveLength(2);
    expect(map.rooms.length).toBeGreaterThanOrEqual(20);
    expect(map.doors.length).toBeGreaterThanOrEqual(30);
    expect(map.cameras.length).toBeGreaterThanOrEqual(24);
    const zones = new Set(map.rooms.map((r) => r.def.zone));
    expect([...zones].sort()).toEqual(["B1C", "B1S", "L0E", "L0W"]);
    const alarms = new Set(map.rooms.map((r) => r.def.alarm));
    expect([...alarms].sort()).toEqual(["core", "lobby", "offices", "parking", "service_b1", "service_l0", "staff", "vault"]);
    expect(map.liftZones.length).toBeGreaterThan(0);
    expect(Object.keys(map.zoneName.power)).toHaveLength(4);
    expect(Object.keys(map.zoneName.alarm)).toHaveLength(8);
  });

  it("keeps rooms inside the shell and apart, with a light group on every tile", () => {
    const [x1, y1, x2, y2] = src.shell;
    const seen = [new Set<number>(), new Set<number>()];
    for (const r of src.rooms) {
      const [a, b, c, d] = r.rect;
      expect(a >= x1 && b >= y1 && c <= x2 && d <= y2, `${r.id} inside the shell`).toBe(true);
      for (let y = b; y <= d; y++)
        for (let x = a; x <= c; x++) {
          expect(seen[r.floor].has(idx(x, y)), `${r.id} overlaps another room at ${x},${y}`).toBe(false);
          seen[r.floor].add(idx(x, y));
        }
    }
    expect(new Set(src.rooms.map((r) => r.id)).size).toBe(src.rooms.length);
    expect(new Set(map.lights.map((l) => l.id)).size).toBe(map.lights.length);
    for (const r of map.rooms)
      for (const i of r.tiles) {
        const g = map.floors[r.floor].light[i];
        expect(g, `${r.id} tile ${i} has a light`).toBeGreaterThanOrEqual(0);
        expect(map.lights[g].room, `${r.id} tile ${i} is lit by its own room`).toBe(r.index);
      }
  });

  it("makes every door join two different places through a wall, with free tiles either side", () => {
    expect(new Set(src.doors.map((d) => d.id)).size).toBe(src.doors.length);
    for (const d of map.doors) {
      const fl = map.floors[d.floor];
      const [a, b] = d.sides;
      // a shutter may cut one long corridor in two; every other door joins two different places
      if (d.def.kind !== "shutter") expect(a, `${d.id} joins two different places`).not.toBe(b);
      expect(a >= 0 || b >= 0, `${d.id} is not outside on both sides`).toBe(true);
      for (const i of d.tiles) {
        const x = i % GRID_W;
        const y = Math.floor(i / GRID_W);
        const across = d.horizontal
          ? [
              [x, y - 1],
              [x, y + 1],
            ]
          : [
              [x - 1, y],
              [x + 1, y],
            ];
        for (const [nx, ny] of across) {
          const t = fl.tile[idx(nx, ny)];
          expect([T_FLOOR, T_OUTDOOR, T_DOOR], `${d.id} at ${x},${y} opens onto ${nx},${ny}`).toContain(t);
          expect(fl.solid[idx(nx, ny)], `${d.id} at ${x},${y} is not blocked at ${nx},${ny}`).toBe(0);
        }
        const along = d.horizontal
          ? [
              [x - 1, y],
              [x + 1, y],
            ]
          : [
              [x, y - 1],
              [x, y + 1],
            ];
        for (const [nx, ny] of along) expect([T_WALL, T_DOOR, T_COUNTER], `${d.id} sits in a wall line`).toContain(fl.tile[idx(nx, ny)]);
      }
    }
    for (const e of map.entries) {
      const d = map.doorById.get(e.door);
      expect(d, `entry ${e.id} has its door`).toBeTruthy();
      expect(d!.sides.some((s) => s < 0), `entry ${e.id} opens to the outside`).toBe(true);
      expect(map.floors[e.floor].tile[idx(e.spawn[0], e.spawn[1])]).toBe(T_OUTDOOR);
    }
  });

  it("places furniture inside one room each, never on top of each other", () => {
    src.props.forEach((p, n) => {
      const fl = map.floors[p.floor];
      let room = -2;
      for (let y = p.y; y < p.y + p.h; y++)
        for (let x = p.x; x < p.x + p.w; x++) {
          expect([T_FLOOR, T_OUTDOOR], `${p.type} at ${p.x},${p.y} stands on floor`).toContain(fl.tile[idx(x, y)]);
          if (room === -2) room = fl.room[idx(x, y)];
          expect(fl.room[idx(x, y)], `${p.type} at ${p.x},${p.y} stays in one room`).toBe(room);
          for (let q = 0; q < n; q++) {
            const o = src.props[q];
            const inside = o.floor === p.floor && x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h;
            expect(inside, `${p.type} at ${p.x},${p.y} overlaps ${o.type} at ${o.x},${o.y}`).toBe(false);
          }
        }
    });
  });

  it("puts every camera on a free tile where it sees some floor", () => {
    expect(new Set(map.cameras.map((c) => c.id)).size).toBe(map.cameras.length);
    for (const c of map.cameras) {
      const fl = map.floors[c.floor];
      const i = idx(Math.floor(c.x), Math.floor(c.y));
      expect(Math.floor(c.x) >= 0 && Math.floor(c.x) < GRID_W && Math.floor(c.y) >= 0 && Math.floor(c.y) < GRID_H, `${c.id} is on the map`).toBe(true);
      expect([T_FLOOR, T_OUTDOOR], `${c.id} stands on floor`).toContain(fl.tile[i]);
      expect(fl.solid[i], `${c.id} is not inside furniture`).toBe(0);
      expect(!!c.def.outdoor, `${c.id} outdoor flag`).toBe(fl.tile[i] === T_OUTDOOR);
      const room = fl.room[i] >= 0 ? map.rooms[fl.room[i]] : null;
      let seen = 0;
      for (let y = Math.max(0, Math.floor(c.y - c.def.range)); y <= Math.min(GRID_H - 1, Math.ceil(c.y + c.def.range)); y++)
        for (let x = Math.max(0, Math.floor(c.x - c.def.range)); x <= Math.min(GRID_W - 1, Math.ceil(c.x + c.def.range)); x++) {
          const k = idx(x, y);
          if (!(fl.tile[k] === T_FLOOR || fl.tile[k] === T_OUTDOOR) || fl.solid[k]) continue;
          if (!inCone(c.x, c.y, c.def.yaw * DEG, c.def.fov * DEG, c.def.range, x + 0.5, y + 0.5)) continue;
          if (losClear(map, c.floor, c.x, c.y, x + 0.5, y + 0.5, (d) => !map.doors[d].def.glass)) seen++;
        }
      expect(seen, `${c.id} ${c.def.name} sees floor`).toBeGreaterThanOrEqual(Math.min(10, (room?.tiles.length ?? 99) - 2));
    }
  });

  it("lets the navigator reach every room, every interactive object and every entry from every entry", () => {
    for (const e of map.entries) {
      for (const r of map.rooms) {
        const t = tileIn(map, r);
        expect(nav.find(e.floor, e.spawn[0], e.spawn[1], r.floor, t % GRID_W, Math.floor(t / GRID_W), free), `${r.id} from ${e.id}`).toBeTruthy();
      }
      for (const it of map.interacts) {
        const ok = it.access.some((a) => nav.find(e.floor, e.spawn[0], e.spawn[1], it.floor, a % GRID_W, Math.floor(a / GRID_W), free));
        expect(ok, `${it.id} from ${e.id}`).toBe(true);
      }
      for (const o of map.entries) {
        expect(nav.find(e.floor, e.spawn[0], e.spawn[1], o.floor, o.spawn[0], o.spawn[1], free), `${o.id} from ${e.id}`).toBeTruthy();
      }
    }
    // portals, vents and robot docks stand on free tiles
    for (const p of map.portals) for (const f of [0, 1] as const) expect(map.floors[f].solid[idx(p.x, p.y)], `${p.id} on floor ${f}`).toBe(0);
    for (const v of map.vents) for (const end of [v.a, v.b]) expect(map.floors[end.f].solid[idx(end.x, end.y)], `${v.id} end`).toBe(0);
    for (const d of map.docks) for (const [x, y] of [[d.x, d.y], ...d.route]) expect(map.floors[d.floor].solid[idx(x, y)], `${d.id} stop ${x},${y}`).toBe(0);
  });

  it("gives every way in a route to both objectives", () => {
    const vault = map.doorById.get(map.vault.door)!;
    expect(vault.def.kind).toBe("vault");
    expect(vault.tiles).toHaveLength(2);
    expect(vault.sides.map((s) => map.rooms[s].id)).toContain(map.vault.room);
    const core = map.interactById.get("datacore")!;
    const loot = map.interacts.filter((i) => i.kind === "loot");
    expect(loot.length).toBeGreaterThanOrEqual(4);
    for (const l of loot) expect(map.rooms[l.room].id).toBe(map.vault.room);
    for (const e of map.entries) {
      const door = vault.tiles[0];
      const tile = loot[0].access[0];
      expect(nav.find(e.floor, e.spawn[0], e.spawn[1], 1, door % GRID_W, Math.floor(door / GRID_W), free), `${e.id} to the vault door`).toBeTruthy();
      expect(nav.find(e.floor, e.spawn[0], e.spawn[1], 1, tile % GRID_W, Math.floor(tile / GRID_W), free), `${e.id} to the loot`).toBeTruthy();
      expect(
        core.access.some((a) => nav.find(e.floor, e.spawn[0], e.spawn[1], core.floor, a % GRID_W, Math.floor(a / GRID_W), free)),
        `${e.id} to the data core`,
      ).toBe(true);
    }
    // everything the crew plan reads exists exactly once
    for (const k of ["panel", "generator", "nvr", "telecom", "safe", "datacore"]) expect(map.interacts.filter((i) => i.kind === k), k).toHaveLength(1);
    expect(map.interacts.filter((i) => i.kind === "pull").length).toBeGreaterThanOrEqual(2);
  });

  it("names real cameras, rooms and doors in its plans, and covers every camera between choke and rotation", () => {
    const cams = new Set(map.cameras.map((c) => c.id));
    for (const [name, list] of [
      ["choke", map.choke],
      ["rotation", map.rotation],
      ["showcase", map.showcase],
      ["deskFeeds", map.deskFeeds],
    ] as const)
      for (const c of list) expect(cams.has(c), `${name}: ${c}`).toBe(true);
    expect(new Set([...map.choke, ...map.rotation])).toEqual(cams);
    expect(map.choke.length + map.rotation.length).toBe(cams.size);
    expect(new Set(map.deskFeeds).size).toBe(map.deskFeeds.length);
    expect(map.doors.some((d) => d.def.kind === "shutter"), "has a shutter to drop").toBe(true);
    for (const r of [...map.dark, ...map.sensors.map((s) => s.room)]) expect(map.roomById.has(r), r).toBe(true);
    expect(map.staff).toHaveLength(2);
    for (const e of map.staff) for (const st of e.route) expect(map.roomById.has(st.room), `${e.id}: ${st.room}`).toBe(true);
    expect(map.staff.map((e) => e.badge)).toEqual(["B-1184", "B-2207"]);
    for (const [x, y] of map.police.spawn) expect(map.floors[0].tile[idx(x, y)]).toBe(T_OUTDOOR);
    // the lift and the recorder sit in zones that exist
    for (const z of [...map.liftZones, map.nvrZone, map.vault.zone]) expect(["L0W", "L0E", "B1C", "B1S"]).toContain(z);
  });

  it("plays a whole night to an outcome with nobody at the desk, and the crew wins it", () => {
    for (const objective of ["vault", "datacore"] as const) {
      let crewWins = 0;
      for (const seed of [11, 29, 47]) {
        const sim = new Sim(skirmishConfig({ mapId: id, difficulty: "operator", crewSize: 3, objective, duration: 480, events: false }, seed));
        let steps = 0;
        while (!sim.outcome && steps++ < 4900) sim.step();
        expect(sim.outcome, `${id} ${objective} seed ${seed} ends`).toBeTruthy();
        expect(computeResult(sim).duration).toBeGreaterThan(30);
        if (sim.outcome!.winner === "crew") crewWins++;
      }
      expect(crewWins, `${id} ${objective}: an absent desk loses`).toBeGreaterThanOrEqual(2);
    }
  }, 120_000);

  it("lets a strong scripted desk win some nights", () => {
    // the cash night is the one a desk can win; the data core is a quicker job and may beat it
    let wins = 0;
    for (let n = 0; n < 8 && wins === 0; n++) {
      const seed = 1000 + n * 17;
      const sim = new Sim(skirmishConfig({ mapId: id, difficulty: "operator", crewSize: 3, objective: "vault", duration: 480, events: false }, seed));
      const bot = new OperatorBot(sim, 0.9, seed + 99);
      let steps = 0;
      while (!sim.outcome && steps++ < 4900) {
        bot.tick();
        sim.step();
      }
      expect(sim.outcome, `${id} vault seed ${seed} ends`).toBeTruthy();
      if (sim.outcome!.winner === "security") wins++;
    }
    expect(wins, `${id}: a strong desk wins the vault night sometimes`).toBeGreaterThanOrEqual(1);
    for (const seed of [1000, 1017]) {
      const sim = new Sim(skirmishConfig({ mapId: id, difficulty: "operator", crewSize: 3, objective: "datacore", duration: 480, events: false }, seed));
      const bot = new OperatorBot(sim, 0.9, seed + 99);
      let steps = 0;
      while (!sim.outcome && steps++ < 4900) {
        bot.tick();
        sim.step();
      }
      expect(sim.outcome, `${id} data core seed ${seed} ends`).toBeTruthy();
    }
  }, 240_000);
});

describe("modes use the right building", () => {
  it("builds each night of the campaign in a building that has its entries, staff and rooms", () => {
    expect(MISSIONS.map((m) => m.index)).toEqual(MISSIONS.map((_, i) => i));
    expect(MISSIONS.filter((m) => m.chapter === 2).map((m) => m.mapId)).toEqual(["ashcombe", "ashcombe", "northgate", "northgate"]);
    expect(MISSIONS.length).toBe(12);
    for (const m of MISSIONS) {
      const map = getMap(m.mapId ?? DEFAULT_MAP);
      const cfg = campaignConfig(m.id, { difficulty: "operator", unlocks: [], memory: null, seed: 5 });
      expect(cfg.mapId).toBe(m.mapId);
      for (const e of m.entries) expect(map.entries.map((x) => x.id), `${m.id} entry ${e}`).toContain(e);
      for (const e of m.employees) for (const s of e.route) expect(map.roomById.has(s.room), `${m.id} staff room ${s.room}`).toBe(true);
      if (m.insideStart) expect(map.roomById.has(m.insideStart.room), `${m.id} inside room`).toBe(true);
      for (const ev of m.events) if (ev.target && /^C\d/.test(ev.target)) expect(map.cameraById.has(ev.target), `${m.id} event camera`).toBe(true);
    }
  });

  it("sets up Quick Play on any building, for either target, any crew size", () => {
    for (const mapId of IDS)
      for (const objective of ["vault", "datacore"] as const)
        for (const crewSize of [2, 3, 5]) {
          const cfg = skirmishConfig({ mapId, difficulty: "veteran", crewSize, objective, duration: 600, events: crewSize === 3 }, 7);
          expect(cfg.mode).toBe("skirmish");
          expect(cfg.crew).toHaveLength(crewSize);
          expect(cfg.objective.kind).toBe(objective);
          expect(cfg.randomEvents).toBe(crewSize === 3);
          expect(cfg.entries).toEqual(entriesFor(mapId));
          expect(cfg.employees).toBe(staffFor(mapId));
          expect(cfg.mapId ?? DEFAULT_MAP).toBe(mapId);
        }
    expect(skirmishConfig({ mapId: "nowhere", difficulty: "operator", crewSize: 9, objective: "vault", duration: 5, events: false }, 1).crew).toHaveLength(5);
    expect(skirmishConfig({ mapId: "nowhere", difficulty: "operator", crewSize: 9, objective: "vault", duration: 5, events: false }, 1).duration).toBe(300);
  });

  it("moves Endless Night between buildings, two nights in each, and builds every night", () => {
    const seen = new Set<string>();
    for (const seed of [3, 41, 977]) {
      const order = Array.from({ length: 12 }, (_, i) => endlessMap(i + 1, seed));
      expect(order.slice(0, 2)).toEqual([DEFAULT_MAP, DEFAULT_MAP]);
      expect(order[2]).toBe(order[3]);
      expect(new Set(order.slice(0, 6)).size).toBe(3);
      for (const id of order) seen.add(id);
      for (let night = 1; night <= 7; night++) {
        const n = endlessNight(night, seed);
        expect(n.mapId).toBe(order[night - 1]);
        const cfg = endlessConfig(night, seed, { difficulty: "operator", unlocks: [], memory: null });
        const map = getMap(n.mapId);
        for (const e of n.entries) expect(map.entries.map((x) => x.id)).toContain(e);
        const sim = new Sim(cfg);
        expect(sim.map.id).toBe(n.mapId);
      }
    }
    expect(seen).toEqual(new Set(IDS));
  });

  it("carries the building through online rooms, and refuses a building that does not exist", () => {
    expect(DEFAULT_ROOM.mapId).toBe(DEFAULT_MAP);
    expect(cleanSettings({ mapId: "northgate" }, DEFAULT_ROOM).mapId).toBe("northgate");
    expect(cleanSettings({ mapId: "../../etc/passwd" }, DEFAULT_ROOM).mapId).toBe(DEFAULT_MAP);
    expect(cleanSettings({ mapId: 7 }, { ...DEFAULT_ROOM, mapId: "ashcombe" }).mapId).toBe("ashcombe");
    expect(cleanSettings({ mapId: "x".repeat(500) }, DEFAULT_ROOM).mapId).toBe(DEFAULT_MAP);
    for (const mapId of IDS) {
      const seats = crewRolesFor(4).map((role) => ({ role, player: null }));
      const cfg = multiplayerConfig({ ...DEFAULT_ROOM, mapId }, seats, 3);
      expect(cfg.mapId ?? DEFAULT_MAP).toBe(mapId);
      expect(cfg.entries).toEqual(entriesFor(mapId));
      expect(new Sim(cfg).map.id).toBe(mapId);
    }
    expect(multiplayerConfig({ ...DEFAULT_ROOM, mapId: "nowhere" }, [{ role: "leader", player: null }], 3).mapId).toBeUndefined();
  });

  it("lets only the host pick the building in a room, and starts the match there", () => {
    const sent: ServerMsg[][] = [[], []];
    const client = (n: number): Client => ({ send: (m) => void sent[n].push(JSON.parse(JSON.stringify(m))), close: () => {} });
    let now = 1_000_000;
    const room = new Room("MAPS1", { now: () => now, countdownMs: 1000 });
    const host = room.addPlayer("Host", client(0));
    const guest = room.addPlayer("Guest", client(1));
    room.handle(guest, { t: "settings", settings: { mapId: "northgate" } });
    expect(room.settings.mapId).toBe(DEFAULT_MAP);
    room.handle(host, { t: "settings", settings: { mapId: "nowhere" } });
    expect(room.settings.mapId).toBe(DEFAULT_MAP);
    room.handle(host, { t: "settings", settings: { mapId: "northgate", crewSize: 2 } });
    expect(room.settings.mapId).toBe("northgate");
    expect(room.info().settings.mapId).toBe("northgate");
    room.handle(guest, { t: "ready", ready: true });
    room.handle(host, { t: "start" });
    for (let t = 0; t < 1200; t += 100) {
      now += 100;
      room.tick();
    }
    expect(room.phase).toBe("playing");
    expect(room.sim!.map.id).toBe("northgate");
    for (const msgs of sent) {
      const start = msgs.find((m) => m.t === "start") as Extract<ServerMsg, { t: "start" }>;
      expect(start.map).toBe("northgate");
    }
  });
});
