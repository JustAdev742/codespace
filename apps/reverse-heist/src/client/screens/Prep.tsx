// The planner: a full-screen pre-shift stage on the building's floor plan.
// The operator builds their camera wall, sets how the doors start, spends the
// prep budget on equipment and reads the intel, then starts the night with the
// plan. Every action goes through one history, so Undo, Reset and Auto-plan can
// all be taken back.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import type { MatchConfig } from "../../sim/config";
import { setActiveMap, T_COUNTER, T_FLOOR, type GameMap, type MapDoor } from "../../sim/map/build";
import { DEFAULT_MAP, getMapInfo } from "../../sim/maps";
import { CREW_NAMES, ROLE_INFO, missionById } from "../../sim/missions";
import { DEPLOY_CATALOG, checkPrep, prepLimits, type DeployKind, type PrepPlan } from "../../sim/prep";
import { FLOOR_NAMES, type DoorMode, type FloorId } from "../../sim/types";
import { Schematic, type PlanLayer, type PlanPick, type PlanSite } from "../render/schematic";
import { audio } from "../lib/audio";
import { useSave } from "../lib/useSave";
import { Key, Led, Meter, Seg, fmtTime, useMedia } from "../ui/common";
import {
  WALL_SIZES,
  autoPlan,
  camTiles,
  controllableDoors,
  coverage,
  emptyDraft,
  isWayIn,
  loadPlan,
  lockdownCount,
  modeOf,
  nearestSite,
  reinforceable,
  savePlan,
  siteInRoom,
  siteOk,
  spent,
  staffRooms,
  targetRoom,
  toPlan,
  whereIs,
  type Draft,
  type Site,
  type WallSize,
} from "./prepLogic";
import "./prep.css";

type Tab = "cameras" | "doors" | "equipment" | "intel";
const TABS: { id: Tab; label: string }[] = [
  { id: "cameras", label: "Cameras" },
  { id: "doors", label: "Doors" },
  { id: "equipment", label: "Equipment" },
  { id: "intel", label: "Intel" },
];

export interface PrepContext {
  title: string;
  kicker: string;
  /** the key this night's plan is remembered under */
  key: string;
  intel: string[];
}

/** The words around a night: its name, where it is and the intelligence on the crew. */
export function prepContext(
  p: { kind: "campaign"; missionId: string } | { kind: "endless"; night: number } | { kind: "quick"; mapId: string },
  cfg: MatchConfig,
): PrepContext {
  const info = getMapInfo(cfg.mapId ?? DEFAULT_MAP);
  if (p.kind === "campaign") {
    const m = missionById(p.missionId);
    return { title: cfg.title, kicker: `NIGHT ${String((m?.index ?? 0) + 1).padStart(2, "0")} · ${info.name.toUpperCase()}`, key: `campaign:${p.missionId}`, intel: m?.intel ?? [] };
  }
  const lines = [`${cfg.crew.length}-person crew${cfg.memory ? ", and it has studied how you play: it plans around your habits" : ""}.`];
  return p.kind === "endless"
    ? { title: cfg.title, kicker: `ENDLESS NIGHT ${p.night} · ${info.name.toUpperCase()}`, key: "endless", intel: lines }
    : { title: cfg.title, kicker: `QUICK PLAY · ${info.name.toUpperCase()}`, key: `quick:${p.mapId}`, intel: lines };
}

interface Hist {
  draft: Draft;
  past: Draft[];
}

export interface PrepProps {
  cfg: MatchConfig;
  title: string;
  kicker: string;
  memoryKey: string;
  intel: string[];
  onBack: () => void;
  onStart: (plan: PrepPlan) => void;
}

export function Prep(p: PrepProps) {
  const { cfg } = p;
  const save = useSave();
  const phone = useMedia("(max-width: 860px)");
  // the planner draws this night's building, whichever one the title screen last showed
  const sch = useMemo(() => {
    setActiveMap(cfg.mapId);
    return new Schematic();
  }, [cfg.mapId]);
  const map: GameMap = sch.map;
  const info = getMapInfo(cfg.mapId ?? DEFAULT_MAP);
  const limits = useMemo(() => prepLimits(cfg), [cfg]);

  const [h, setH] = useState<Hist>(() => ({ draft: loadPlan(p.memoryKey, map, cfg, limits) ?? emptyDraft(map, cfg), past: [] }));
  const draft = h.draft;
  const commit = useCallback((fn: (d: Draft) => Draft) => setH((s) => ({ draft: fn(s.draft), past: [...s.past.slice(-40), s.draft] })), []);
  const undo = useCallback(() => setH((s) => (s.past.length ? { draft: s.past[s.past.length - 1], past: s.past.slice(0, -1) } : s)), []);
  useEffect(() => savePlan(p.memoryKey, draft), [p.memoryKey, draft]);

  const [tab, setTab] = useState<Tab>("cameras");
  const [floor, setFloor] = useState<FloorId>(() => (map.cameraById.get(draft.wall[0] ?? "")?.floor ?? 0) as FloorId);
  const [tool, setTool] = useState<DeployKind | null>(null);
  const [hoverCam, setHoverCam] = useState<string | null>(null);
  const [hoverDoor, setHoverDoor] = useState<string | null>(null);
  const [hoverDeploy, setHoverDeploy] = useState<number | null>(null);
  const [hoverEntry, setHoverEntry] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; kind: "info" | "deny" } | null>(null);
  const noteTimer = useRef(0);
  const say = useCallback((text: string, kind: "info" | "deny" = "info") => {
    setNote({ text, kind });
    window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => setNote(null), 4200);
    if (kind === "deny") audio.play("deny");
  }, []);
  useEffect(() => () => window.clearTimeout(noteTimer.current), []);

  // --- derived
  const cov = useMemo(() => coverage(map, cfg, draft.wall), [map, cfg, draft.wall]);
  const plan = useMemo(() => toPlan(draft, map), [draft, map]);
  const check = useMemo(() => checkPrep(plan, limits), [plan, limits]);
  const used = spent(draft);
  const locks = lockdownCount(draft);
  const doors = useMemo(() => controllableDoors(map), [map]);
  const staff = useMemo(() => staffRooms(cfg), [cfg]);
  const tr = targetRoom(map, cfg);
  const target = useMemo(() => {
    const kind = cfg.objective.kind === "datacore" ? "datacore" : "loot";
    const it = map.interacts.find((x) => x.kind === kind);
    return it ? { f: it.floor, x: it.cx, y: it.cy, kind: cfg.objective.kind } : null;
  }, [map, cfg]);
  const gains = useMemo(() => {
    // how much more of the building each camera would put on the wall
    const seen = new Set<string>();
    for (const id of draft.wall) {
      const c = map.cameraById.get(id);
      if (c) for (const i of camTiles(map, id)) seen.add(`${c.floor}:${i}`);
    }
    const out = new Map<string, number>();
    let indoor = 0;
    for (const f of [0, 1] as const) {
      const fl = map.floors[f];
      for (let i = 0; i < fl.tile.length; i++) if (fl.room[i] >= 0 && (fl.tile[i] === T_FLOOR || fl.tile[i] === T_COUNTER)) indoor++;
    }
    for (const c of map.cameras) {
      let n = 0;
      for (const i of camTiles(map, c.id)) if (!seen.has(`${c.floor}:${i}`) && map.floors[c.floor].room[i] >= 0) n++;
      out.set(c.id, indoor ? n / indoor : 0);
    }
    return out;
  }, [map, draft.wall]);

  // --- changes
  const toggleCam = (id: string) => {
    if (draft.wall.includes(id)) {
      commit((d) => ({ ...d, wall: d.wall.filter((x) => x !== id) }));
      audio.play("click");
    } else if (draft.wall.length >= draft.size) {
      say(`The wall is full at ${draft.size} cameras. Remove one, or choose a bigger wall.`, "deny");
    } else {
      commit((d) => ({ ...d, wall: [...d.wall, id] }));
      audio.play("click");
    }
  };
  const makeMain = (id: string) => commit((d) => ({ ...d, wall: [id, ...d.wall.filter((x) => x !== id)] }));
  const setSize = (n: WallSize) => {
    if (n === draft.size) return;
    if (draft.wall.length > n) say(`The wall now holds ${n} cameras: the last ${draft.wall.length - n} came off. Undo brings them back.`);
    commit((d) => ({ ...d, size: n, wall: d.wall.slice(0, n) }));
  };
  const setMode = (door: MapDoor, mode: DoorMode) => {
    const now = modeOf(draft, door);
    if (now === mode) return;
    if (mode === "lockdown" && locks >= limits.lockdowns) {
      say(`Only ${limits.lockdowns} doors can start in lockdown. Open or badge another door first.`, "deny");
      return;
    }
    commit((d) => {
      const doorsNow = { ...d.doors };
      if (mode === door.def.mode) delete doorsNow[door.id];
      else doorsNow[door.id] = mode;
      return { ...d, doors: doorsNow };
    });
  };
  const cycleDoor = (door: MapDoor) => {
    const order: DoorMode[] = ["open", "secure", "lockdown"];
    const now = modeOf(draft, door);
    let next = order[(order.indexOf(now) + 1) % 3];
    if (next === "lockdown" && locks >= limits.lockdowns) next = "open";
    setMode(door, next);
  };
  const deployDenied = (kind: DeployKind): string | null => {
    const item = DEPLOY_CATALOG.find((c) => c.kind === kind)!;
    const have = draft.deploy.filter((d) => d.kind === kind).length;
    if (limits.budget === 0) return "No equipment budget on training nights.";
    if (have >= item.max) return `You have all ${item.max} ${item.name.toLowerCase()}s placed.`;
    if (used + item.cost > limits.budget) return `Not enough prep points: ${item.name.toLowerCase()} costs ${item.cost}, ${limits.budget - used} left.`;
    return null;
  };
  const place = (kind: DeployKind, site: Site) => {
    const denied = deployDenied(kind);
    if (denied) return say(denied, "deny");
    if (!siteOk(map, draft.deploy, kind, site)) return say("That spot is not available for this equipment.", "deny");
    commit((d) => ({ ...d, deploy: [...d.deploy, { kind, f: site.f, x: site.x, y: site.y, ...(site.door ? { door: site.door } : {}) }] }));
    audio.play("relay");
    setFloor(site.f);
    // stay in placing mode while there is more to place
    const item = DEPLOY_CATALOG.find((c) => c.kind === kind)!;
    if (draft.deploy.filter((d) => d.kind === kind).length + 1 >= item.max || used + 2 * item.cost > limits.budget) setTool(null);
  };
  const removeDeploy = (i: number) => {
    commit((d) => ({ ...d, deploy: d.deploy.filter((_, k) => k !== i) }));
    setHoverDeploy(null);
    audio.play("click");
  };
  const reset = () => {
    commit(() => emptyDraft(map, cfg));
    setTool(null);
    say("Back to the usual desk: no equipment, doors as the building has them.");
  };
  const auto = () => {
    commit(() => autoPlan(map, cfg, limits));
    setTool(null);
    setFloor((target?.f ?? 0) as FloorId);
    say("Auto-plan: cameras on the likely ways in and the target, locks on the deepest doors, equipment on the approach.");
  };

  // --- keyboard
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && tool) {
        setTool(null);
        e.stopPropagation();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, undo]);

  const changeTab = (t: Tab) => {
    setTab(t);
    setTool(null);
    setHoverCam(null);
    setHoverDoor(null);
    setHoverDeploy(null);
  };
  const tabKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    let n = i;
    if (e.key === "ArrowRight") n = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") n = (i + TABS.length - 1) % TABS.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = TABS.length - 1;
    else return;
    e.preventDefault();
    changeTab(TABS[n].id);
    document.getElementById(`prep-tab-${TABS[n].id}`)?.focus();
  };

  // --- the plan canvas
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ghost = useRef<{ kind: DeployKind; site: Site; ok: boolean } | null>(null);
  const live = useRef({ draft, cov, tab, floor, tool, hoverCam, hoverDoor, hoverDeploy, hoverEntry, target, reduced: save.settings.reducedMotion });
  live.current = { draft, cov, tab, floor, tool, hoverCam, hoverDoor, hoverDeploy, hoverEntry, target, reduced: save.settings.reducedMotion };
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean; pinch: number | null; zoom: number } | null>(null);
  const [cursor, setCursor] = useState("grab");

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 40) return;
      last = now;
      const c = canvas.current;
      if (!c) return;
      const w = c.clientWidth;
      const hh = c.clientHeight;
      if (w < 4 || hh < 4) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(hh * dpr);
      }
      const ctx = c.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sch.layout(w, hh);
      const o = live.current;
      const siteFn = o.tool ? (s: PlanSite) => siteOk(map, o.draft.deploy, o.tool!, s) : null;
      sch.renderPlan(ctx, {
        floor: o.floor,
        layer: o.tab as PlanLayer,
        wall: o.draft.wall,
        hoverCam: o.hoverCam,
        camTiles: (id) => camTiles(map, id),
        coverage: o.cov,
        doorMode: (d) => modeOf(o.draft, d),
        canSet: (d) => doors.includes(d),
        hoverDoor: o.hoverDoor,
        deploys: o.draft.deploy,
        hoverDeploy: o.hoverDeploy,
        tool: o.tool,
        siteOk: siteFn,
        ghost: ghost.current,
        entries: o.cov.entries,
        hoverEntry: o.hoverEntry,
        target: o.target,
        time: now / 1000,
        reducedMotion: o.reduced,
      });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [sch, map, doors]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const zoomBy = (k: number, ax?: number, ay?: number) => {
    const c = canvas.current!;
    sch.setZoom(sch.zoom * k, ax ?? c.clientWidth / 2, ay ?? c.clientHeight / 2);
  };
  useEffect(() => {
    const c = canvas.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const [x, y] = local(e);
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, x, y);
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sch]);

  const hitOpts = () => ({ wall: draft.wall, deploys: draft.deploy, entries: cov.entries });
  const hit = (x: number, y: number): PlanPick => sch.planHit(tab as PlanLayer, floor, x, y, hitOpts());

  const onMove = (x: number, y: number, touch: boolean) => {
    if (tab === "equipment" && tool) {
      const [wx, wy] = sch.toWorld(x, y);
      const site = nearestSite(map, draft.deploy, tool, floor, wx, wy);
      ghost.current = site ? { kind: tool, site, ok: true } : null;
      setCursor(site ? "copy" : "not-allowed");
      return;
    }
    ghost.current = null;
    if (touch) return;
    const pk = hit(x, y);
    const cam = pk.kind === "cam" ? pk.id : null;
    const door = pk.kind === "door" ? pk.id : null;
    const dep = pk.kind === "deploy" ? pk.i : null;
    const ent = pk.kind === "entry" ? pk.id : null;
    if (cam !== hoverCam) setHoverCam(cam);
    if (door !== hoverDoor) setHoverDoor(door);
    if (dep !== hoverDeploy) setHoverDeploy(dep);
    if (ent !== hoverEntry) setHoverEntry(ent);
    setCursor(pk.kind === "tile" ? "grab" : "pointer");
  };

  const onClickPlan = (x: number, y: number) => {
    if (tab === "equipment" && tool) {
      const [wx, wy] = sch.toWorld(x, y);
      const site = nearestSite(map, draft.deploy, tool, floor, wx, wy, phone ? 2.2 : 1.6);
      if (site) place(tool, site);
      else say("That is not a place this can go. Highlighted spots are valid.", "deny");
      return;
    }
    const pk = hit(x, y);
    if (pk.kind === "cam" && tab === "cameras") toggleCam(pk.id);
    else if (pk.kind === "door" && tab === "doors") {
      const d = map.doorById.get(pk.id);
      if (d && doors.includes(d)) cycleDoor(d);
      else if (d) say(`${d.def.name} cannot be set from here.`);
    } else if (pk.kind === "deploy" && tab === "equipment") removeDeploy(pk.i);
    else if (pk.kind === "entry" && tab === "intel") setHoverEntry((e) => (e === pk.id ? null : pk.id));
  };

  // --- plan summary text for the canvas
  const planLabel = `Floor plan of ${info.name}, ${FLOOR_NAMES[floor]} floor. ${draft.wall.length} cameras on the wall, ${draft.deploy.length} pieces of equipment placed, ${locks} doors starting in lockdown. The same choices are in the panel beside the plan.`;

  const startPlan = () => p.onStart(plan);
  const startKey = (
    <Key variant="primary" size="lg" onClick={startPlan} disabled={!check.ok} className="prep-start">
      Start shift
    </Key>
  );

  // how much of the current step sits on each floor, so nothing hides on the floor you are not looking at
  const floorCount = (f: FloorId): number =>
    tab === "cameras"
      ? draft.wall.filter((id) => map.cameraById.get(id)?.floor === f).length
      : tab === "doors"
        ? doors.filter((d) => d.floor === f && modeOf(draft, d) === "lockdown").length
        : tab === "equipment"
          ? draft.deploy.filter((d) => d.f === f).length
          : cov.entries.filter((e) => e.likely && e.floor === f).length;
  const floorLabel = (f: FloorId) => (
    <>
      {f === 0 ? "L0" : "B1"} {FLOOR_NAMES[f]}
      {floorCount(f) > 0 && (
        <span className="cnt" aria-label={`${floorCount(f)} on this floor`}>
          {floorCount(f)}
        </span>
      )}
    </>
  );
  const planButtons = (
    <>
      <Key size="sm" onClick={undo} disabled={!h.past.length} title="Undo (Ctrl+Z)">
        Undo
      </Key>
      <Key size="sm" onClick={reset} title="Back to the usual desk">
        Reset
      </Key>
      <Key size="sm" onClick={auto} title="Build a sensible plan for this night">
        Auto-plan
      </Key>
    </>
  );
  const idleSlots = draft.size - draft.wall.length;
  const likelyEntries = cov.entries.filter((e) => e.likely);

  return (
    <main className="prep">
      <header className="prep-head">
        <Key variant="ghost" size="sm" className="prep-back" onClick={p.onBack}>
          ← Back
        </Key>
        <div className="prep-title">
          <p className="prep-kicker">{p.kicker}</p>
          <h1>
            Plan the shift
            <span className="dim">
              <span className="sep"> · </span>
              {p.title}
            </span>
          </h1>
        </div>
        <div className="prep-stats" role="group" aria-label="Plan summary">
          <span className="ps">
            <span className="label">Coverage</span>
            <b className="readout">{Math.round(cov.pct * 100)}%</b>
          </span>
          <span className="ps">
            <span className="label">Points</span>
            <b className={`readout ${used > limits.budget ? "t-red" : ""}`}>
              {used}/{limits.budget}
            </b>
          </span>
          <span className="ps">
            <span className="label">Locks</span>
            <b className="readout">
              {locks}/{limits.lockdowns}
            </b>
          </span>
        </div>
        {!phone && (
          <div className="prep-actions">
            {planButtons}
            {startKey}
          </div>
        )}
      </header>

      <div className="prep-body">
        <section className="prep-stage" aria-label="Floor plan">
          <div className="stage-bar">
            <Seg<"0" | "1">
              label="Floor"
              value={String(floor) as "0" | "1"}
              onChange={(f) => setFloor(Number(f) as FloorId)}
              options={[
                { value: "0", label: floorLabel(0) },
                { value: "1", label: floorLabel(1) },
              ]}
            />
            <div className="zoom" role="group" aria-label="Zoom">
              <Key size="sm" variant="ghost" onClick={() => zoomBy(1 / 1.3)} aria-label="Zoom out" sfx="click">
                −
              </Key>
              <Key size="sm" variant="ghost" onClick={() => zoomBy(1.3)} aria-label="Zoom in" sfx="click">
                +
              </Key>
            </div>
          </div>
          <div className="stage-wrap" ref={wrap}>
            <canvas
              ref={canvas}
              role="img"
              aria-label={planLabel}
              style={{ cursor }}
              onPointerDown={(e) => {
                const [x, y] = local(e);
                pointers.current.set(e.pointerId, { x, y });
                (e.target as HTMLElement).setPointerCapture(e.pointerId);
                if (pointers.current.size === 2) {
                  const [a, b] = [...pointers.current.values()];
                  if (drag.current) {
                    drag.current.pinch = Math.hypot(a.x - b.x, a.y - b.y);
                    drag.current.zoom = sch.zoom;
                  }
                  return;
                }
                drag.current = { x, y, px: sch.panX, py: sch.panY, moved: false, pinch: null, zoom: sch.zoom };
                if (e.pointerType !== "mouse") onMove(x, y, true);
              }}
              onPointerMove={(e: RPointerEvent) => {
                const [x, y] = local(e);
                if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x, y });
                const d = drag.current;
                if (d && pointers.current.size === 2 && d.pinch) {
                  const [a, b] = [...pointers.current.values()];
                  sch.setZoom(d.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / d.pinch), (a.x + b.x) / 2, (a.y + b.y) / 2);
                  d.moved = true;
                  return;
                }
                if (d && pointers.current.size === 1) {
                  if (Math.hypot(x - d.x, y - d.y) > 6) d.moved = true;
                  if (d.moved) {
                    sch.panX = d.px + (x - d.x);
                    sch.panY = d.py + (y - d.y);
                    return;
                  }
                }
                if (e.pointerType === "mouse" || tool) onMove(x, y, e.pointerType !== "mouse");
              }}
              onPointerUp={(e) => {
                const [x, y] = local(e);
                pointers.current.delete(e.pointerId);
                const d = drag.current;
                if (pointers.current.size > 0) return;
                drag.current = null;
                if (!d || d.moved) return;
                onClickPlan(x, y);
              }}
              onPointerCancel={(e) => {
                pointers.current.delete(e.pointerId);
                drag.current = null;
              }}
              onPointerLeave={() => {
                ghost.current = null;
                setHoverCam(null);
                setHoverDoor(null);
                setHoverDeploy(null);
              }}
            />
            {(note || tool) && (
              <div className={`stage-note ${note?.kind === "deny" ? "deny" : ""}`} role="status">
                {note ? note.text : `Placing ${DEPLOY_CATALOG.find((c) => c.kind === tool)!.name.toLowerCase()}: pick a highlighted spot. Esc to stop.`}
              </div>
            )}
          </div>
          <Legend tab={tab} />
          {phone && <div className="stage-actions">{planButtons}</div>}
        </section>

        <aside className="prep-side" aria-label="Plan controls">
          <div className="prep-tabs" role="tablist" aria-label="Planning steps" onKeyDown={tabKey}>
            {TABS.map((t) => {
              const sub =
                t.id === "cameras"
                  ? `${draft.wall.length}/${draft.size}`
                  : t.id === "doors"
                    ? `${locks} locked`
                    : t.id === "equipment"
                      ? `${used}/${limits.budget}`
                      : `${likelyEntries.length} ${likelyEntries.length === 1 ? "way" : "ways"} in`;
              return (
                <button
                  key={t.id}
                  id={`prep-tab-${t.id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  aria-controls="prep-panel"
                  tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => {
                    audio.play("click");
                    changeTab(t.id);
                  }}
                >
                  <span className="tl">{t.label}</span>
                  <span className="ts">{sub}</span>
                </button>
              );
            })}
          </div>
          <div className="prep-panel" id="prep-panel" role="tabpanel" aria-labelledby={`prep-tab-${tab}`}>
            {tab === "cameras" && (
              <CamerasPanel
                map={map}
                draft={draft}
                cov={cov}
                gains={gains}
                bandwidth={cfg.operator.bandwidth}
                idle={idleSlots}
                tr={tr}
                onSize={setSize}
                onToggle={toggleCam}
                onMain={makeMain}
                onHover={setHoverCam}
                onShow={(f) => setFloor(f)}
              />
            )}
            {tab === "doors" && (
              <DoorsPanel
                map={map}
                doors={doors}
                draft={draft}
                limits={limits.lockdowns}
                locks={locks}
                staff={staff}
                staffNames={cfg.employees.map((e) => e.name)}
                onMode={setMode}
                onHover={setHoverDoor}
                onShow={(f) => setFloor(f)}
              />
            )}
            {tab === "equipment" && (
              <EquipmentPanel
                map={map}
                draft={draft}
                limits={limits.budget}
                used={used}
                tool={tool}
                tutorial={cfg.tutorial}
                onTool={(k) => {
                  const denied = deployDenied(k);
                  if (denied) return say(denied, "deny");
                  setNote(null);
                  setTool((t) => (t === k ? null : k));
                }}
                onPlaceIn={(kind, site) => place(kind, site)}
                onRemove={removeDeploy}
                onHover={setHoverDeploy}
                onShow={(f) => setFloor(f)}
              />
            )}
            {tab === "intel" && (
              <IntelPanel
                cfg={cfg}
                intel={p.intel}
                cov={cov}
                info={info}
                hoverEntry={hoverEntry}
                onEntry={setHoverEntry}
                onShow={(f) => setFloor(f)}
                tr={tr}
              />
            )}
          </div>
        </aside>
      </div>

      <footer className="prep-foot">
        <p className={`prep-check ${check.ok ? "" : "bad"}`} role="status" aria-live="polite">
          {check.ok ? (
            <>
              <Led color="green" /> Plan is valid.{" "}
              {idleSlots > 0 ? `${idleSlots} empty wall ${idleSlots === 1 ? "slot" : "slots"} will take the usual cameras.` : `${draft.wall.length} cameras, ${locks} locked doors, ${draft.deploy.length} pieces of equipment.`}
            </>
          ) : (
            <>
              <Led color="red" /> {check.errors.join(" ")}
            </>
          )}
        </p>
        {phone && startKey}
      </footer>
    </main>
  );
}

// ---------------------------------------------------------------- legend

function Legend({ tab }: { tab: Tab }) {
  const items: { color: string; text: string; shape?: "ring" | "dash" }[] =
    tab === "cameras"
      ? [
          { color: "var(--green)", text: "On the wall (number = slot)" },
          { color: "rgba(140,240,160,0.35)", text: "Seen by the wall" },
          { color: "var(--paper)", text: "Spare camera", shape: "ring" },
        ]
      : tab === "doors"
        ? [
            { color: "var(--green)", text: "Open (O)" },
            { color: "var(--amber)", text: "Badge (B)" },
            { color: "var(--red)", text: "Lockdown (L)" },
          ]
        : tab === "equipment"
          ? [
              { color: "var(--paper)", text: "Sensor (diamond), mat (hatched), decoy (dashed), plate (on a door)", shape: "ring" },
              { color: "rgba(255,181,71,0.4)", text: "Valid spot for the equipment in hand" },
            ]
          : [
              { color: "var(--amber)", text: "Likely way in" },
              { color: "var(--paper)", text: "Other way in", shape: "dash" },
              { color: "var(--amber)", text: "Target ($ vault, D data core)", shape: "ring" },
            ];
  return (
    <ul className="stage-legend" aria-label="Legend">
      {items.map((it) => (
        <li key={it.text}>
          <i className={`sw ${it.shape ?? ""}`} style={{ ["--c" as string]: it.color }} aria-hidden="true" />
          {it.text}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- cameras

function CamerasPanel(p: {
  map: GameMap;
  draft: Draft;
  cov: ReturnType<typeof coverage>;
  gains: Map<string, number>;
  bandwidth: number;
  idle: number;
  tr: number;
  onSize: (n: WallSize) => void;
  onToggle: (id: string) => void;
  onMain: (id: string) => void;
  onHover: (id: string | null) => void;
  onShow: (f: FloorId) => void;
}) {
  const { map, draft, cov } = p;
  const slots = Array.from({ length: draft.size }, (_, i) => draft.wall[i] ?? null);
  const likely = cov.entries.filter((e) => e.likely);
  const watched = likely.filter((e) => e.watchedBy).length;
  return (
    <>
      <h2>Camera wall</h2>
      <p className="muted">Pick the cameras on your wall for the start of the shift. Click a camera on the plan or choose from the list. Slot 1 is the main monitor.</p>
      <div className="row-between">
        <Seg<"4" | "6" | "9">
          label="Wall size"
          value={String(draft.size) as "4" | "6" | "9"}
          onChange={(v) => p.onSize(Number(v) as WallSize)}
          options={WALL_SIZES.map((n) => ({ value: String(n) as "4" | "6" | "9", label: `${n} feeds` }))}
        />
      </div>
      <p className={`muted small ${draft.size > p.bandwidth ? "t-amber" : ""}`}>
        {draft.size > p.bandwidth
          ? `Your bandwidth carries ${p.bandwidth} feeds at full quality. A wall of ${draft.size} softens every picture.`
          : `Your bandwidth carries ${p.bandwidth} feeds at full quality.`}
      </p>

      <section className="cov" aria-label="Coverage">
        <div className="cov-top">
          <span className="label">Building covered</span>
          <b className="readout big">{Math.round(cov.pct * 100)}%</b>
        </div>
        <Meter value={cov.pct} label="Share of the building the wall sees" color="var(--green)" />
        <ul className="checks">
          <li>
            <Led color={likely.length === 0 ? "off" : watched === likely.length ? "green" : watched ? "amber" : "red"} />
            <span>
              {likely.length ? `Likely ways in watched: ${watched} of ${likely.length}.` : "No way in is known for tonight."}
            </span>
          </li>
          <li>
            <Led color={p.tr < 0 ? "off" : cov.targetSeen ? "green" : "red"} />
            <span>{p.tr < 0 ? "Target not found." : cov.targetSeen ? "The target room is on camera." : "Nothing on the wall sees the target room."}</span>
          </li>
          {cov.blind.length > 0 && (
            <li>
              <Led color="amber" />
              <span>
                Blind: {cov.blind.slice(0, 4).map((r) => r.name).join(", ")}
                {cov.blind.length > 4 ? ` and ${cov.blind.length - 4} more` : ""}.
              </span>
            </li>
          )}
        </ul>
      </section>

      <h3>On the wall</h3>
      <ol className="slots">
        {slots.map((id, i) => {
          const c = id ? map.cameraById.get(id) : null;
          return (
            <li key={i} className={c ? "" : "empty"} onMouseEnter={() => p.onHover(id)} onMouseLeave={() => p.onHover(null)}>
              <span className="n">{i + 1}</span>
              {c ? (
                <>
                  <span className="nm">
                    <b>{c.id}</b> {c.def.name}
                    {c.def.ptz && <span className="chip">PTZ</span>}
                  </span>
                  <span className="acts">
                    {i > 0 && (
                      <Key size="sm" variant="ghost" onClick={() => p.onMain(c.id)} aria-label={`Make ${c.id} the main monitor`} sfx="click">
                        Main
                      </Key>
                    )}
                    <Key size="sm" variant="ghost" onClick={() => p.onToggle(c.id)} aria-label={`Remove ${c.id} from the wall`} sfx={null}>
                      Remove
                    </Key>
                  </span>
                </>
              ) : (
                <span className="nm dim">Empty slot: takes the usual camera at the start</span>
              )}
            </li>
          );
        })}
      </ol>

      <h3>All cameras</h3>
      {([0, 1] as const).map((f) => (
        <div key={f} className="cam-group">
          <p className="label">{FLOOR_NAMES[f]} floor</p>
          <ul className="cam-pool">
            {map.cameras
              .filter((c) => c.floor === f)
              .map((c) => {
                const on = draft.wall.includes(c.id);
                const gain = p.gains.get(c.id) ?? 0;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={`pool-cam ${on ? "on" : ""}`}
                      aria-pressed={on}
                      onClick={() => {
                        p.onToggle(c.id);
                        p.onShow(c.floor);
                      }}
                      onMouseEnter={() => p.onHover(c.id)}
                      onMouseLeave={() => p.onHover(null)}
                      onFocus={() => p.onHover(c.id)}
                      onBlur={() => p.onHover(null)}
                    >
                      <span className="id">{c.id}</span>
                      <span className="nm">{c.def.name}</span>
                      <span className="gain">{on ? `slot ${draft.wall.indexOf(c.id) + 1}` : gain >= 0.005 ? `+${Math.round(gain * 100)}%` : "no new"}</span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- doors

function DoorsPanel(p: {
  map: GameMap;
  doors: MapDoor[];
  draft: Draft;
  limits: number;
  locks: number;
  staff: Set<string>;
  staffNames: string[];
  onMode: (d: MapDoor, m: DoorMode) => void;
  onHover: (id: string | null) => void;
  onShow: (f: FloorId) => void;
}) {
  const { map, draft } = p;
  const ways = p.doors.filter(isWayIn);
  const inside = p.doors.filter((d) => !isWayIn(d));
  // staff are only shut in when the room beyond the door is one they walk through
  const level = (r: number) => (r >= 0 ? map.rooms[r].def.level : -1);
  const trapped = p.doors.filter((d) => {
    if (modeOf(draft, d) !== "lockdown") return false;
    const deep = level(d.sides[0]) >= level(d.sides[1]) ? d.sides[0] : d.sides[1];
    return deep >= 0 && p.staff.has(map.rooms[deep].id);
  });
  const row = (d: MapDoor) => {
    const mode = modeOf(draft, d);
    return (
      <li key={d.id} className="door-row" onMouseEnter={() => p.onHover(d.id)} onMouseLeave={() => p.onHover(null)}>
        <span className="nm">
          {d.def.name}
          {mode !== d.def.mode && <span className="chip">changed</span>}
        </span>
        <Seg<DoorMode>
          label={`${d.def.name} starting mode`}
          value={mode}
          onChange={(m) => {
            p.onMode(d, m);
            p.onShow(d.floor);
          }}
          options={[
            { value: "open", label: "Open" },
            { value: "secure", label: "Badge" },
            { value: "lockdown", label: "Lock" },
          ]}
        />
      </li>
    );
  };
  return (
    <>
      <h2>Starting door modes</h2>
      <p className="muted">
        Open lets anyone through. Badge needs a staff badge. Lockdown stops everyone, including your own staff, and draws on the mag-lock capacity. You can change any door during the shift. Click a door on the plan to cycle it.
      </p>
      <section className="cov" aria-label="Lock capacity">
        <div className="cov-top">
          <span className="label">Lockdowns used</span>
          <b className="readout big">
            {p.locks}/{p.limits}
          </b>
        </div>
        <Meter value={p.limits ? p.locks / p.limits : 0} label="Lockdown capacity used" color="var(--red)" />
      </section>
      {trapped.length > 0 && (
        <p className="warn" role="note">
          <Led color="amber" /> {p.staffNames.join(" and ")} walk their rounds through the rooms behind {trapped.map((d) => d.def.name).slice(0, 3).join(", ")}. A lockdown there can trap them, and that counts against you.
        </p>
      )}
      <h3>Ways in</h3>
      <ul className="door-list">{ways.map(row)}</ul>
      {([0, 1] as const).map((f) => (
        <div key={f}>
          <h3>{FLOOR_NAMES[f]} floor</h3>
          <ul className="door-list">{inside.filter((d) => d.floor === f).map(row)}</ul>
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- equipment

function DeployGlyph({ kind }: { kind: DeployKind }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.6 } as const;
  return (
    <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
      {kind === "sensor" && (
        <>
          <path d="M12 3 21 12 12 21 3 12Z" {...common} />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
        </>
      )}
      {kind === "mat" && (
        <>
          <rect x="4" y="4" width="16" height="16" {...common} />
          <path d="M4 12 12 4M4 20 20 4M12 20 20 12" {...common} strokeWidth={1} />
        </>
      )}
      {kind === "decoy" && (
        <>
          <circle cx="9" cy="12" r="4" {...common} strokeDasharray="2.5 2.5" />
          <path d="M13 12 22 7M13 12 22 17" {...common} strokeDasharray="2.5 2.5" strokeWidth={1.2} />
        </>
      )}
      {kind === "reinforce" && (
        <>
          <path d="M3 12h18" stroke="currentColor" strokeWidth="5" opacity="0.4" />
          <rect x="3" y="7" width="18" height="10" {...common} />
          <path d="M12 9.5v5M9.5 12h5" {...common} />
        </>
      )}
    </svg>
  );
}

function EquipmentPanel(p: {
  map: GameMap;
  draft: Draft;
  limits: number;
  used: number;
  tool: DeployKind | null;
  tutorial: boolean;
  onTool: (k: DeployKind) => void;
  onPlaceIn: (kind: DeployKind, site: Site) => void;
  onRemove: (i: number) => void;
  onHover: (i: number | null) => void;
  onShow: (f: FloorId) => void;
}) {
  const { map, draft } = p;
  const [pick, setPick] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <h2>Equipment</h2>
      <p className="muted">
        {p.limits === 0
          ? "Training nights come with no equipment budget. Plan the wall and the doors, and learn the desk first."
          : "Spend your prep points before the doors open. Choose a piece, then click a highlighted spot on the plan, or pick a place from its list."}
      </p>
      <section className="cov" aria-label="Prep points">
        <div className="cov-top">
          <span className="label">Prep points</span>
          <b className="readout big">
            {p.used}/{p.limits}
          </b>
        </div>
        <Meter value={p.limits ? p.used / p.limits : 0} label="Prep points spent" color="var(--amber)" />
      </section>
      <ul className="deploy-cards">
        {DEPLOY_CATALOG.map((item) => {
          const have = draft.deploy.filter((d) => d.kind === item.kind).length;
          const full = have >= item.max;
          const broke = p.used + item.cost > p.limits;
          const opts =
            item.place === "door"
              ? reinforceable(map)
                  .filter((d) => !draft.deploy.some((x) => x.kind === "reinforce" && x.door === d.id))
                  .map((d) => ({ value: d.id, label: d.def.name, f: d.floor }))
              : map.rooms
                  .filter((r) => siteInRoom(map, draft.deploy, item.kind, r))
                  .map((r) => ({ value: r.id, label: `${r.name} (${r.floor === 0 ? "ground" : "basement"})`, f: r.floor }));
          const chosen = pick[item.kind] ?? "";
          return (
            <li key={item.kind} className={`deploy-card ${p.tool === item.kind ? "active" : ""}`}>
              <div className="dc-head">
                <span className="dc-glyph">
                  <DeployGlyph kind={item.kind} />
                </span>
                <div>
                  <b>{item.name}</b>
                  <span className="dc-meta">
                    {item.cost} {item.cost === 1 ? "point" : "points"} · {have}/{item.max} placed
                  </span>
                </div>
              </div>
              <p>{item.text}</p>
              <div className="dc-acts">
                <Key size="sm" pressed={p.tool === item.kind} disabled={full || broke || p.limits === 0} onClick={() => p.onTool(item.kind)} sfx="click">
                  {p.tool === item.kind ? "Placing: click the plan" : item.place === "door" ? "Choose a door on the plan" : item.place === "wall" ? "Place on a wall" : "Place on the floor"}
                </Key>
              </div>
              {(full || broke) && p.limits > 0 && (
                <p className="dc-note">{full ? `All ${item.max} are placed. Remove one to move it.` : `Needs ${item.cost} points, ${Math.max(0, p.limits - p.used)} left. Remove something to free some.`}</p>
              )}
              {!full && !broke && p.limits > 0 && opts.length > 0 && (
                <div className="dc-pick">
                  <label className="sr-only" htmlFor={`pick-${item.kind}`}>
                    {item.name}: {item.place === "door" ? "door" : "room"}
                  </label>
                  <select id={`pick-${item.kind}`} className="text-input" value={chosen} onChange={(e) => setPick((s) => ({ ...s, [item.kind]: e.target.value }))}>
                    <option value="">{item.place === "door" ? "or pick a door…" : "or pick a room…"}</option>
                    {opts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <Key
                    size="sm"
                    disabled={!chosen}
                    onClick={() => {
                      const o = opts.find((x) => x.value === chosen);
                      if (!o) return;
                      let site: Site | null = null;
                      if (item.place === "door") {
                        const d = map.doorById.get(chosen);
                        if (d) site = { f: d.floor, x: d.def.tiles[0][0], y: d.def.tiles[0][1], door: d.id };
                      } else {
                        const r = map.roomById.get(chosen);
                        if (r) site = siteInRoom(map, draft.deploy, item.kind, r);
                      }
                      if (!site) {
                        setErr("No free spot there.");
                        return;
                      }
                      setErr(null);
                      p.onPlaceIn(item.kind, site);
                      p.onShow(o.f);
                      setPick((s) => ({ ...s, [item.kind]: "" }));
                    }}
                  >
                    Add
                  </Key>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {err && (
        <p className="warn" role="alert">
          {err}
        </p>
      )}
      <h3>Placed</h3>
      {draft.deploy.length === 0 ? (
        <p className="muted small">Nothing placed yet.</p>
      ) : (
        <ul className="placed">
          {draft.deploy.map((d, i) => {
            const item = DEPLOY_CATALOG.find((c) => c.kind === d.kind)!;
            return (
              <li key={i} onMouseEnter={() => p.onHover(i)} onMouseLeave={() => p.onHover(null)}>
                <span className="dc-glyph sm">
                  <DeployGlyph kind={d.kind} />
                </span>
                <span className="nm">
                  <b>{item.name}</b>
                  <span className="dim"> · {whereIs(map, d)}</span>
                </span>
                <Key size="sm" variant="ghost" onClick={() => p.onRemove(i)} aria-label={`Remove ${item.name}, ${whereIs(map, d)}`} sfx={null}>
                  Remove
                </Key>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

// ---------------------------------------------------------------- intel

function IntelPanel(p: {
  cfg: MatchConfig;
  intel: string[];
  cov: ReturnType<typeof coverage>;
  info: ReturnType<typeof getMapInfo>;
  hoverEntry: string | null;
  tr: number;
  onEntry: (id: string | null) => void;
  onShow: (f: FloorId) => void;
}) {
  const { cfg, cov } = p;
  const ways = [...cov.entries].sort((a, b) => Number(b.likely) - Number(a.likely));
  return (
    <>
      <h2>Intelligence</h2>
      {p.intel.length > 0 ? (
        <ul className="intel">
          {p.intel.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">No intelligence on tonight&apos;s crew.</p>
      )}
      <h3>Expected crew</h3>
      <ul className="crew-list">
        {cfg.crew.map((c, i) => (
          <li key={i}>
            <b>{ROLE_INFO[c.role].title}</b> <span className="dim">({CREW_NAMES[c.role]})</span>
            <span className="muted small"> {ROLE_INFO[c.role].blurb}</span>
          </li>
        ))}
      </ul>
      <h3>Ways in</h3>
      <ul className="entries">
        {ways.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              className={`entry ${p.hoverEntry === e.id ? "on" : ""}`}
              aria-pressed={p.hoverEntry === e.id}
              onClick={() => {
                p.onEntry(p.hoverEntry === e.id ? null : e.id);
                p.onShow(e.floor);
              }}
              onMouseEnter={() => p.onEntry(e.id)}
              onMouseLeave={() => p.onEntry(null)}
            >
              <Led color={e.likely ? "amber" : "off"} />
              <span className="nm">
                <b>{e.name}</b>
                <span className="dim">
                  {" "}
                  · {e.likely ? "likely tonight" : "not expected"} · {e.watchedBy ? `watched by ${e.watchedBy}` : "no camera on the wall"}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <h3>The shift</h3>
      <ul className="intel">
        <li>
          Target: {cfg.objective.kind === "datacore" ? "the data core" : `${cfg.objective.lootTarget} ${cfg.objective.lootTarget === 1 ? "bag" : "bags"} from ${p.info.target}`}.
        </li>
        <li>Shift length {fmtTime(cfg.duration)}. The morning staff arrive at the end of it.</li>
        <li>Police response about {Math.round(cfg.operator.policeEta)} s once called.</li>
        {cfg.entries.length > 0 && <li>The crew has studied {Math.round(cfg.ai.intel * 100)}% of your cameras.</li>}
      </ul>
      <p className="muted small">The planner never shows where the crew actually goes: that is decided when the doors open.</p>
    </>
  );
}
