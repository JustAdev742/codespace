// The operator's workstation: CCTV wall, schematic, inspector, control deck,
// log and objectives. It drives any OpSource, local or networked.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { getMap } from "../../sim/map/build";
import type { OpCommand, OpResult } from "../../sim/operator";
import type { SimEvent } from "../../sim/state";
import type { CameraMode, FloorId } from "../../sim/types";
import type { OpView } from "../../sim/views";
import type { MatchResult } from "../../sim/scoring";
import type { OperatorProfile } from "../../sim/crew/memory";
import { MomentBanner, deskMood, feedForMoment, type Moment } from "./moments";
import { crewRead, heldRead } from "./Intercept";
import { addStill, beginReel, sealReel } from "../lib/evidence";
import { MAP_LIST } from "../../sim/maps";
import { audio } from "../lib/audio";
import { opTension } from "../lib/tension";
import type { Settings } from "../lib/store";
import type { Pick } from "../render/schematic";
import { Dialog, Key, Led, Seg, fmtTime, useMedia } from "../ui/common";
import { ControlDeck, type DeckTab } from "./ControlDeck";
import { FeedLoop } from "./feeds";
import { FeedWall } from "./FeedWall";
import { followMemory, followStep } from "./follow";
import { Guide, coachStep } from "./Guide";
import { Inspector } from "./Inspector";
import { LogPanel, ObjectivesPanel } from "./LogPanel";
import { MapPanel } from "./MapPanel";
import { pickFloor } from "./names";
import { defaultFeeds } from "../screens/prepLogic";
import type { OpSource } from "./source";
import { useView } from "./useView";

export interface WorkstationProps {
  source: OpSource;
  settings: Settings;
  onSettings: (s: Partial<Settings>) => void;
  title: string;
  subtitle?: string;
  tutorial: boolean;
  initialFeeds?: string[];
  onEnd: (r: MatchResult, memory: OperatorProfile | null) => void;
  onQuit: () => void;
  onRestart?: () => void;
}

type MobileTab = "cams" | "map" | "controls" | "log";
interface Toast {
  id: number;
  text: string;
  kind: "alert" | "notice" | "deny";
  /** how many times the same message arrived while it was showing */
  n: number;
  /** the event behind an alert, to jump to its camera */
  ev?: SimEvent;
}

const DEFAULT_FEEDS = ["C01", "C02", "C03", "C09", "C17", "C20", "C21", "C13", "C25"];
const LAYOUTS: Record<string, { wall: number; deck: number }> = {
  wall: { wall: 0.7, deck: 0.26 },
  balanced: { wall: 0.58, deck: 0.32 },
  console: { wall: 0.5, deck: 0.44 },
};

let toastSeq = 1;

export function Workstation(p: WorkstationProps) {
  const { source, settings } = p;
  const view = useView(source);
  const mobile = useMedia("(max-width: 860px)");
  const opts = useRef(settings);
  opts.current = settings;
  const loop = useMemo(
    () => new FeedLoop(source, () => ({ fps: opts.current.feedFps, crt: opts.current.crt, reducedMotion: opts.current.reducedMotion, lite: !opts.current.postfx })),
    [source],
  );
  useEffect(() => () => loop.stop(), [loop]);

  // the cameras' record of the night, kept for the debrief: a still at each beat a camera can show
  const viewNow = useRef(view);
  viewNow.current = view;
  useEffect(() => {
    const info = MAP_LIST.find((m) => m.id === getMap().id);
    beginReel(info?.name ?? "", info?.place ?? "", info?.target ?? "");
  }, [source]);
  const onMoment = useCallback(
    (m: Moment) => {
      const shot = m.shot;
      if (!shot) return;
      // a moment later: the tag's brackets have closed on the figure and its label is up
      window.setTimeout(() => {
        const v = viewNow.current;
        if (!v || v.outcome) return;
        const map = getMap();
        const feed = feedForMoment(m, v, (id) => map.cameraById.get(id)?.def.name ?? "");
        const s = feed ? loop.still(feed) : null;
        if (s) addStill({ kind: shot, clock: s.clock, camera: s.camera, caption: shot === "vault" ? m.title : `${m.kicker}: ${m.title}`, url: s.url });
      }, 600);
    },
    [loop],
  );

  const [slots, setSlots] = useState<(string | null)[]>(() => {
    // the wall the operator planned, or the usual cameras for this building
    const map = getMap();
    const feeds = p.initialFeeds?.filter((id) => map.cameraById.has(id)) ?? defaultFeeds(map);
    const s: (string | null)[] = [...(feeds.length ? feeds : DEFAULT_FEEDS)].slice(0, 9);
    while (s.length < 9) s.push(null);
    return s;
  });
  const [active, setActive] = useState(0);
  const grid = settings.grid;
  // a planned wall of 4, 6 or 9 cameras sets the wall layout it was planned for
  useEffect(() => {
    const n = p.initialFeeds?.length;
    if ((n === 4 || n === 6 || n === 9) && n !== settings.grid) p.onSettings({ grid: n });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [floor, setFloor] = useState<FloorId>(0);
  const [selected, setSelected] = useState<Pick | null>(null);
  const [targeting, setTargeting] = useState<{ robot: string; order: "goto" | "block" } | null>(null);
  const [tab, setTab] = useState<DeckTab>("doors");
  const [mtab, setMtab] = useState<MobileTab>("cams");
  const [fullscreen, setFullscreen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [menu, setMenu] = useState(false);
  /** the title card over the desk while the screens power on */
  const [intro, setIntro] = useState(true);
  const [help, setHelp] = useState(false);
  const [paused, setPausedState] = useState(source.paused());
  const [ending, setEnding] = useState<MatchResult | null>(null);
  const [split, setSplitState] = useState({ wall: settings.wallSplit, deck: settings.deckSplit });
  const splitRef = useRef(split);
  const setSplit = (fn: typeof split | ((s: typeof split) => typeof split)) => {
    setSplitState((s) => {
      const n = typeof fn === "function" ? fn(s) : fn;
      splitRef.current = n;
      return n;
    });
  };
  const [unread, setUnread] = useState(0);
  const ended = useRef(false);
  const movedSlot = useRef(false);

  // repeats of a message showing already bump its count instead of stacking
  const toastsRef = useRef<Toast[]>([]);
  const toastTimers = useRef(new Map<number, number>());
  const toast = useCallback((text: string, kind: Toast["kind"], ev?: SimEvent) => {
    const list = toastsRef.current;
    const same = list.find((t) => t.text === text && t.kind === kind);
    const id = same ? same.id : toastSeq++;
    const old = toastTimers.current.get(id);
    if (old) window.clearTimeout(old);
    toastTimers.current.set(
      id,
      window.setTimeout(() => {
        toastTimers.current.delete(id);
        toastsRef.current = toastsRef.current.filter((x) => x.id !== id);
        setToasts(toastsRef.current);
      }, kind === "deny" ? 3200 : 5000),
    );
    toastsRef.current = same ? [...list.filter((t) => t.id !== id), { ...same, n: same.n + 1, ev: ev ?? same.ev }] : [...list.slice(-2), { id, text, kind, n: 1, ev }];
    setToasts(toastsRef.current);
  }, []);
  useEffect(() => {
    const timers = toastTimers.current;
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  const act = useCallback(
    (cmd: OpCommand): Promise<OpResult> =>
      source.send(cmd).then((r) => {
        if (!r.ok) {
          audio.play("deny");
          toast(r.error, "deny");
        } else {
          if (cmd.type === "door" || cmd.type === "power" || cmd.type === "generator" || cmd.type === "vent") audio.play("relay");
          if (cmd.type === "tag") audio.play("tag");
          if (r.msg && cmd.type !== "tag") toast(r.msg, "notice");
        }
        return r;
      }),
    [source, toast],
  );

  // keep the simulation informed of what is on screen
  const visible = slots.slice(0, grid);
  const focus = visible[active] ?? null;
  const viewKey = visible.join(",") + "|" + focus;
  useEffect(() => {
    void source.send({ type: "view", cams: visible.filter((x): x is string => !!x), focus });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, source]);
  useEffect(() => {
    if (active >= grid) setActive(0);
  }, [grid, active]);

  // ambience, sirens and per-event sounds
  useEffect(() => {
    audio.ambience(true);
    audio.play("boot");
    // relays as the wall comes on, screen by screen
    const clicks = [0.7, 0.82, 0.94, 1.06, 1.18, 1.3].map((at) => window.setTimeout(() => audio.play("relay"), at * 1000));
    const done = window.setTimeout(() => setIntro(false), 2600);
    return () => {
      clicks.forEach((id) => window.clearTimeout(id));
      window.clearTimeout(done);
      audio.stopAll();
    };
  }, []);
  const lastEvent = useRef(0);
  useEffect(() => {
    const handle = () => {
      const log = source.log();
      const fresh: SimEvent[] = [];
      for (let i = log.length - 1; i >= 0 && log[i].id > lastEvent.current; i--) fresh.unshift(log[i]);
      if (!fresh.length) return;
      lastEvent.current = fresh[fresh.length - 1].id;
      let worst = 0;
      for (const e of fresh) {
        const w = e.sev === "critical" ? 3 : e.sev === "alert" ? 2 : e.sev === "warn" || e.sev === "notice" ? 1 : 0;
        worst = Math.max(worst, w);
        if (e.sev === "critical" || e.sev === "alert") toast(e.text, "alert", e);
        if (e.cat === "comms" || e.cat === "police") audio.play("radio");
        if (e.cat === "camera" && e.sev !== "info") audio.play("static");
      }
      if (worst === 3) audio.play("critical");
      else if (worst === 2) audio.play("alert");
      else if (worst === 1) audio.play("notice");
      if (worst >= 2) setUnread((n) => n + fresh.filter((e) => e.sev === "alert" || e.sev === "critical").length);
    };
    lastEvent.current = source.log().at(-1)?.id ?? 0;
    return source.subscribe(handle);
  }, [source, toast]);
  const latestToast = toasts.at(-1) ?? null;
  // the scanner squelches when a line comes through in clear
  const crewHeld = useRef<ReturnType<typeof heldRead> | null>(null);
  const heard = useRef(-1);
  const newestClear = (view?.radio ?? []).reduce((id, m) => (m.clear && m.id > id ? m.id : id), 0);
  useEffect(() => {
    if (heard.current >= 0 && newestClear > heard.current) audio.play("radio");
    heard.current = Math.max(heard.current, newestClear);
  }, [newestClear]);
  const sirens = !!view?.alarms.some((a) => a.active) || !!view?.fire.active;
  const police = !!view && view.police.called && (view.police.arrived || view.police.arrivesIn < 45);
  useEffect(() => audio.siren(sirens), [sirens]);
  useEffect(() => audio.police(police), [police]);
  // the score follows the night, in steps so it is not re-targeted every tick
  const tension = view && !ending ? (paused ? 0 : Math.round(opTension(view) * 20) / 20) : null;
  useEffect(() => audio.music(tension), [tension]);
  useEffect(() => {
    if (mtab === "log") setUnread(0);
  }, [mtab]);

  // the end of the shift
  useEffect(() => {
    const check = () => {
      const r = source.result();
      if (r && !ended.current) {
        ended.current = true;
        // the last frame of the night, then the reel is closed and handed to the debrief
        const v = viewNow.current;
        const feed = v ? (v.op.focus ?? v.op.viewing[0]) : null;
        const s = feed ? loop.still(feed) : null;
        if (s) addStill({ kind: "end", clock: s.clock, camera: s.camera, caption: r.won ? "End of shift: building secure" : "End of shift: breach", url: s.url });
        sealReel(r);
        setEnding(r);
        audio.siren(false);
        audio.music(null);
        audio.play(r.won ? "win" : "lose");
        window.setTimeout(() => p.onEnd(r, source.memory()), 2600);
      }
    };
    check();
    return source.subscribe(check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const setPaused = useCallback(
    (x: boolean) => {
      if (!source.local) return;
      source.setPaused(x);
      setPausedState(x);
    },
    [source],
  );
  // pause a local game when the tab is hidden
  useEffect(() => {
    if (!source.local) return;
    const on = () => {
      if (document.hidden) setPaused(true);
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [source, setPaused]);

  // --- feed wall operations
  const assign = useCallback(
    (id: string | null) => {
      setSlots((s) => {
        const n = [...s];
        if (id) {
          const at = n.slice(0, grid).indexOf(id);
          if (at >= 0 && at !== active) {
            // swap so a camera is never on the wall twice
            n[at] = n[active];
          }
        }
        n[active] = id;
        return n;
      });
    },
    [active, grid],
  );
  const show = useCallback(
    (id: string) => {
      const at = slots.slice(0, grid).indexOf(id);
      if (at >= 0) setActive(at);
      else assign(id);
      if (mobile) setMtab("cams");
    },
    [slots, grid, assign, mobile],
  );
  const addToWall = useCallback(
    (id: string) => {
      const vis = slots.slice(0, grid);
      if (vis.includes(id)) return;
      const empty = vis.indexOf(null);
      setSlots((s) => {
        const n = [...s];
        n[empty >= 0 ? empty : active] = id;
        return n;
      });
      if (empty < 0) toast(`Replaced slot ${active + 1} with ${id}.`, "notice");
    },
    [slots, grid, active, toast],
  );
  const select = useCallback(
    (pk: Pick | null) => {
      setSelected(pk);
      if (pk && view) {
        const f = pickFloor(pk, view);
        if (f !== null) setFloor(f);
      }
    },
    [view],
  );
  const panFocused = useCallback(
    (feed: string, dir: -1 | 1) => {
      const cv = view?.cams.find((c) => c.id === feed);
      if (!cv) return;
      void act({ type: "pan", cam: feed, yaw: (cv.yaw * 180) / Math.PI + dir * 15 });
    },
    [view, act],
  );
  const setMode = useCallback(
    (feed: string, mode: CameraMode) => {
      void act({ type: "camMode", cam: feed, mode });
    },
    [act],
  );
  const tag = useCallback(
    (feed: string, actor: string) => {
      const a = view?.actors.find((x) => x.id === actor);
      if (a?.tagged) {
        select({ kind: "track", id: actor });
        return;
      }
      if (a && a.kind !== "person") return;
      void act({ type: "tag", feed, actor }).then((r) => {
        if (r.ok) select({ kind: "track", id: actor });
      });
    },
    [view, act, select],
  );
  const startTarget = useCallback(
    (robot: string, order: "goto" | "block") => {
      setTargeting({ robot, order });
      const r = view?.robots.find((x) => x.id === robot);
      if (r) setFloor(r.f);
      if (mobile) setMtab("map");
    },
    [view, mobile],
  );
  const target = useCallback(
    (f: FloorId, x: number, y: number) => {
      if (!targeting) return;
      void act({ type: "robot", robot: targeting.robot, order: targeting.order, f, x, y });
      setTargeting(null);
    },
    [targeting, act],
  );
  const focusEvent = useCallback(
    (e: SimEvent) => {
      if (e.door) select({ kind: "door", id: e.door });
      else if (e.actor && view?.tracks.some((t) => t.id === e.actor)) select({ kind: "track", id: e.actor });
      else if (e.at) {
        setFloor(e.at.f);
        setSelected({ kind: "tile", f: e.at.f, x: e.at.x, y: e.at.y });
      }
      if (e.cam && (getMap().cameraById.has(e.cam) || view?.robots.some((r) => r.id === e.cam))) show(e.cam);
      else if (mobile) setMtab("map");
    },
    [select, show, view, mobile],
  );

  // --- following a tagged intruder from camera to camera
  const [follow, setFollow] = useState<string | null>(null);
  const followMem = useRef(followMemory());
  // the feed the follow last put on the main monitor: anything else means the operator took over
  const followFocus = useRef<string | null>(null);
  const followLabel = useRef("");
  const startFollow = useCallback(
    (id: string | null) => {
      followMem.current = followMemory();
      followFocus.current = focus;
      followLabel.current = (id && view?.tracks.find((t) => t.id === id)?.label) || "";
      setFollow(id);
    },
    [focus, view],
  );
  useEffect(() => {
    if (!follow || !view) return;
    if (focus !== followFocus.current) {
      setFollow(null);
      return;
    }
    if (!view.tracks.some((t) => t.id === follow)) {
      setFollow(null);
      toast(`Follow ended: ${followLabel.current || "the intruder"} is no longer tracked.`, "notice");
      return;
    }
    const wall = visible.filter((x): x is string => !!x);
    const to = followStep(view, follow, focus, wall, followMem.current);
    if (!to) return;
    followMem.current.cutAt = view.t;
    followFocus.current = to;
    const at = wall.indexOf(to);
    if (at >= 0) setActive(visible.indexOf(to));
    else assign(to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, follow]);

  // --- keyboard
  const keyState = useRef({ view, focus, selected, act, panFocused, setMode, grid, menu, help, targeting, fullscreen, paused });
  keyState.current = { view, focus, selected, act, panFocused, setMode, grid, menu, help, targeting, fullscreen, paused };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
      const k = keyState.current;
      if (k.menu || k.help) return;
      const v = k.view;
      const key = e.key;
      if (/^[1-9]$/.test(key)) {
        const i = Number(key) - 1;
        if (i < k.grid) setActive(i);
        return;
      }
      switch (key.toLowerCase()) {
        case "escape":
          if (k.targeting) setTargeting(null);
          else if (k.fullscreen) setFullscreen(false);
          else if (k.selected) setSelected(null);
          else {
            setMenu(true);
            setPaused(true);
          }
          break;
        case " ":
          if (t?.tagName === "BUTTON") return;
          e.preventDefault();
          setPaused(!k.paused);
          break;
        case "f":
          setFullscreen((x) => !x);
          break;
        case "g":
          p.onSettings({ grid: k.grid === 4 ? 6 : k.grid === 6 ? 9 : 4 });
          break;
        case "n":
          if (k.focus && v) k.setMode(k.focus, (v.op.modes[k.focus] ?? "normal") === "nv" ? "normal" : "nv");
          break;
        case "t":
          if (k.focus && v) k.setMode(k.focus, (v.op.modes[k.focus] ?? "normal") === "thermal" ? "normal" : "thermal");
          break;
        case "q":
          if (k.focus) k.panFocused(k.focus, -1);
          break;
        case "e":
          if (k.focus) k.panFocused(k.focus, 1);
          break;
        case "r":
          if (k.focus && getMap().cameraById.has(k.focus)) void k.act({ type: "reboot", cam: k.focus });
          break;
        case "p":
          if (v && !v.police.called) void k.act({ type: "police" });
          break;
        case "v":
          setFloor((f) => (f === 0 ? 1 : 0));
          break;
        case "l":
        case "b":
        case "o":
          if (k.selected?.kind === "door") {
            const mode = key.toLowerCase() === "l" ? "lockdown" : key.toLowerCase() === "b" ? "secure" : "open";
            void k.act({ type: "door", door: k.selected.id, mode });
          }
          break;
        case "[":
          setActive((a) => (a + k.grid - 1) % k.grid);
          break;
        case "]":
          setActive((a) => (a + 1) % k.grid);
          break;
        case "?":
        case "h":
          setHelp(true);
          break;
        default:
          return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p, setPaused]);

  // --- resizable layout
  const body = useRef<HTMLDivElement>(null);
  const dragSplit = (axis: "wall" | "deck") => (e: RPointerEvent<HTMLButtonElement>) => {
    const el = body.current;
    if (!el) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      if (axis === "wall") setSplit((s) => ({ ...s, wall: Math.max(0.35, Math.min(0.75, (ev.clientX - r.left) / r.width)) }));
      else setSplit((s) => ({ ...s, deck: Math.max(0.2, Math.min(0.5, (r.bottom - ev.clientY) / r.height)) }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      p.onSettings({ wallSplit: splitRef.current.wall, deckSplit: splitRef.current.deck });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const keySplit = (axis: "wall" | "deck") => (e: RKeyboardEvent) => {
    const d = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.03 : e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.03 : 0;
    if (!d) return;
    e.preventDefault();
    const next =
      axis === "wall"
        ? { ...split, wall: Math.max(0.35, Math.min(0.75, split.wall + d)) }
        : { ...split, deck: Math.max(0.2, Math.min(0.5, split.deck + d)) };
    setSplit(next);
    p.onSettings({ wallSplit: next.wall, deckSplit: next.deck });
  };
  const layoutName = Object.entries(LAYOUTS).find(([, l]) => Math.abs(l.wall - split.wall) < 0.02 && Math.abs(l.deck - split.deck) < 0.02)?.[0] ?? "";

  if (!view) return <div className="ws" />;
  const v = view;
  const style = { ["--wall"]: `${split.wall * 100}%`, ["--deck"]: `${split.deck * 100}%` } as CSSProperties;
  const showGuide = p.tutorial && settings.hints && !ending;
  if (active !== 0) movedSlot.current = true;
  // the first night's coaching: the step in hand lights the part of the desk it is done with
  const coach = showGuide ? coachStep(v, movedSlot.current) : null;
  const policeText = v.police.arrived ? "On site" : v.police.called ? fmtTime(v.police.arrivesIn) : "Not called";
  // the crew's reading of the desk, held a while so it does not flicker as their suspicion fades
  crewHeld.current = v.crew ? heldRead(crewHeld.current, crewRead(v.crew), v.t) : null;
  const crew = crewHeld.current?.read ?? null;

  return (
    <main
      className={`ws${fullscreen ? " fullscreen-feed" : ""}${settings.reducedMotion ? " reduced-motion" : ""}`}
      data-tab={mtab}
      data-mood={ending ? undefined : deskMood(v) || undefined}
      data-coach={coach?.target}
      style={style}
    >
      <h1 className="sr-only">Security workstation: {p.title}</h1>
      <div className="ws-mood" aria-hidden="true" />
      <MomentBanner view={ending ? null : v} paused={paused || intro} onMoment={onMoment} />
      <header className="topbar">
        <Key size="sm" variant="ghost" onClick={() => (setMenu(true), setPaused(true))} aria-label="Menu (Esc)" title="Menu (Esc)">
          ☰
        </Key>
        <div className="hide-sm" style={{ minWidth: 0 }}>
          <div className="mission-name">{p.title}</div>
          {p.subtitle && <div className="label" style={{ fontSize: 11 }}>{p.subtitle}</div>}
        </div>
        <div className="clock" aria-label={`Time ${v.clock}`}>
          {v.clock}
        </div>
        <div className="tb-group" title="Time until the morning shift arrives. Hold out and the crew must leave.">
          <span className="label">Dawn</span>
          <span className={`tb-val ${v.timeLeft < 60 ? "t-green" : ""}`}>{fmtTime(v.timeLeft)}</span>
        </div>
        <div className="tb-group" title="Overrides: drop a shutter, halt the elevator, jam radios, seal the vault or silence the fire panel. They recharge slowly.">
          <span className="label">Overrides</span>
          <span className="pips" aria-label={`${v.res.overrides} of ${v.res.overrideMax} overrides`}>
            {Array.from({ length: v.res.overrideMax }, (_, i) => (
              <i key={i} className={i < v.res.overrides ? "on" : ""} />
            ))}
          </span>
          {v.res.overrides < v.res.overrideMax && v.res.overrideIn > 0 && <span className="tb-val dim hide-sm">{Math.ceil(v.res.overrideIn)}s</span>}
        </div>
        <div className="tb-group hide-sm" title="Doors in lockdown / mag-lock capacity">
          <span className="label">Locks</span>
          <span className={`tb-val ${v.res.lockUsed >= v.res.lockCap ? "t-red" : ""}`}>
            {v.res.lockUsed}/{v.res.lockCap}
          </span>
        </div>
        <div className="tb-group tb-police" title="Police response">
          <Led color={v.police.called ? "blue" : "off"} blink={v.police.called && !v.police.arrived} />
          <span className="label">Police</span>
          <span className={`tb-val ${v.police.called ? "t-blue" : "dim"}`}>{policeText}</span>
        </div>
        {crew && (
          <div className={`tb-group tb-crew ${crew.tone}`} title="How far the crew believes someone is working against them. Locked doors, lights, alarms and cameras that move all tip them off.">
            <span className="label">Crew</span>
            <span className="tb-bars" aria-hidden="true">
              {[1, 2, 3].map((n) => (
                <i key={n} className={crew.level >= n ? "on" : undefined} />
              ))}
            </span>
            <span className="tb-val">{crew.label}</span>
          </div>
        )}
        {(v.nvr.upsLeft !== null || !v.nvr.up) && (
          <div className="tb-group">
            <Led color="red" blink />
            <span className="label t-red">{v.nvr.up ? `UPS ${Math.ceil(v.nvr.upsLeft ?? 0)}s` : "Recorder down"}</span>
          </div>
        )}
        {/* what is different about tonight right now: a storm, a dead phone line */}
        {(v.conditions ?? []).map((c) => {
          const left = c.until ? Math.max(0, c.until - v.t) : null;
          return (
            <div className="tb-group tb-cond" key={c.id} title={`${c.label}${left !== null ? ` (about ${fmtTime(left)} left)` : ""}`}>
              <Led color="amber" />
              {/* the words before the colon are the name; the rest is on hover */}
              <span className="cond-text">{c.label.split(":")[0]}</span>
              {left !== null && <span className="readout cond-time">{fmtTime(left)}</span>}
            </div>
          );
        })}
        {/* the latest alert lives in the top bar on desktop, clear of the monitors */}
        <div className="tb-alerts" aria-live="polite">
          {!mobile && latestToast && (
            <ToastLine t={latestToast} more={toasts.length - 1} onShow={latestToast.ev ? () => focusEvent(latestToast.ev!) : undefined} />
          )}
        </div>
        {paused && <span className="pause-flag">PAUSED</span>}
        {source.local && (
          <div className="hide-sm">
            <Seg<"1" | "2" | "3">
              label="Simulation speed"
              value={String(source.speed()) as "1" | "2" | "3"}
              onChange={(s) => {
                source.setSpeed(Number(s));
                setPausedState(source.paused());
              }}
              options={[
                { value: "1", label: "1×" },
                { value: "2", label: "2×" },
                { value: "3", label: "3×" },
              ]}
            />
          </div>
        )}
        <div className="hide-sm">
          <Seg
            label="Layout"
            value={layoutName}
            onChange={(name) => {
              const l = LAYOUTS[name];
              setSplit(l);
              p.onSettings({ wallSplit: l.wall, deckSplit: l.deck });
            }}
            options={[
              { value: "wall", label: "Wall" },
              { value: "balanced", label: "Balanced" },
              { value: "console", label: "Console" },
            ]}
          />
        </div>
        {source.local && (
          <Key size="sm" onClick={() => setPaused(!paused)} aria-label={paused ? "Resume (Space)" : "Pause (Space)"} title="Pause (Space)">
            {paused ? "▶" : "❚❚"}
          </Key>
        )}
        <Key size="sm" variant="ghost" className="hide-sm" onClick={() => setHelp(true)} aria-label="Controls help (?)" title="Controls (?)">
          ?
        </Key>
      </header>

      {coach && <Guide view={v} slotsChanged={movedSlot.current} onHide={() => p.onSettings({ hints: false })} />}

      <div className="ws-body" ref={body}>
        {mobile && (
          <div className="toasts ws-toast" aria-live="polite">
            {latestToast && <ToastLine t={latestToast} more={toasts.length - 1} onShow={latestToast.ev ? () => focusEvent(latestToast.ev!) : undefined} />}
          </div>
        )}
        <FeedWall
          view={v}
          loop={loop}
          slots={slots}
          active={active}
          grid={grid}
          fullscreen={fullscreen}
          mobile={mobile}
          onActivate={setActive}
          onAssign={assign}
          onTag={tag}
          onMode={setMode}
          onPan={panFocused}
          onReboot={(id) => void act({ type: "reboot", cam: id })}
          onFullscreen={() => setFullscreen((x) => !x)}
          onGrid={(g) => p.onSettings({ grid: g })}
          onSelectCam={(id) => {
            select({ kind: "cam", id });
            if (mobile) setMtab("map");
          }}
          following={follow ? { label: v.tracks.find((t) => t.id === follow)?.label ?? followLabel.current, live: !!v.tracks.find((t) => t.id === follow)?.live } : null}
          onStopFollow={() => setFollow(null)}
        />
        <button
          type="button"
          className="splitter"
          aria-label="Resize CCTV wall"
          title="Drag to resize"
          style={{ gridColumn: 2, gridRow: 1 }}
          onPointerDown={dragSplit("wall")}
          onKeyDown={keySplit("wall")}
        />
        <div className="right-col">
          <MapPanel
            source={source}
            view={v}
            floor={floor}
            onFloor={setFloor}
            selected={selected}
            onSelect={select}
            onActivate={(pk) => {
              if (pk.kind === "cam" || pk.kind === "robot") show(pk.id);
            }}
            targeting={targeting}
            onTarget={target}
            reducedMotion={settings.reducedMotion}
          />
          <Inspector
            view={v}
            selected={selected}
            act={(c) => void act(c)}
            onShow={show}
            onAddToWall={addToWall}
            onTarget={startTarget}
            onClear={() => setSelected(null)}
            following={follow}
            onFollow={startFollow}
          />
        </div>
        <button
          type="button"
          className="splitter h"
          aria-label="Resize control deck"
          title="Drag to resize"
          style={{ gridColumn: "1 / 4", gridRow: 2 }}
          onPointerDown={dragSplit("deck")}
          onKeyDown={keySplit("deck")}
        />
        <div className="deck">
          <ControlDeck
            view={v}
            tab={tab}
            onTab={setTab}
            act={(c) => void act(c)}
            selected={selected}
            onSelect={(pk) => {
              select(pk);
              if (mobile) setMtab("map");
            }}
            onShow={show}
            onTarget={startTarget}
          />
          <LogPanel events={source.log()} onFocus={focusEvent} />
          <ObjectivesPanel view={v} />
        </div>
      </div>

      <nav className="mobile-nav" role="tablist" aria-label="Workstation sections">
        {(
          [
            ["cams", "CCTV"],
            ["map", "Map"],
            ["controls", "Controls"],
            ["log", "Log"],
          ] as [MobileTab, string][]
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={mtab === id} onClick={() => setMtab(id)}>
            <span aria-hidden="true" style={{ fontSize: 18 }}>
              {id === "cams" ? "▣" : id === "map" ? "⌗" : id === "controls" ? "⚙" : "≡"}
            </span>
            {label}
            {id === "log" && unread > 0 && mtab !== "log" && <span className="badge">{unread > 9 ? "9+" : unread}</span>}
          </button>
        ))}
      </nav>

      {intro && !ending && (
        <div className="shift-card" aria-hidden="true">
          <p className="label">{p.subtitle ?? "Night shift"}</p>
          <p className="name">{p.title}</p>
          <p className="when">
            <span className="readout">{v.clock}</span> · shift start
          </p>
        </div>
      )}

      {ending && (
        <div className="overlay" style={{ background: "rgba(5,6,7,0.6)" }}>
          <div className={`verdict ${ending.won ? "win" : "loss"}`} role="alertdialog" aria-label="Shift over" style={{ maxWidth: 560 }}>
            <Led color={ending.won ? "green" : "red"} />
            <div>
              <p className="big">{ending.won ? "BUILDING SECURE" : "BREACH"}</p>
              <p style={{ margin: 0 }}>{ending.outcome.summary}</p>
            </div>
          </div>
        </div>
      )}

      {menu && (
        <Dialog
          title={source.local ? "Paused" : "Menu"}
          onClose={() => {
            setMenu(false);
            setPaused(false);
          }}
        >
          <p className="dim" style={{ marginTop: 0 }}>
            {p.title} · {v.clock} · {fmtTime(v.timeLeft)} until dawn
          </p>
          <div className="form-grid">
            <label className="switch">
              <input type="checkbox" checked={!settings.muted} onChange={(e) => p.onSettings({ muted: !e.target.checked })} /> Sound
            </label>
            <label className="switch">
              <input type="checkbox" checked={settings.crt} onChange={(e) => p.onSettings({ crt: e.target.checked })} /> CRT scanlines and noise
            </label>
            <label className="switch">
              <input type="checkbox" checked={settings.hints} onChange={(e) => p.onSettings({ hints: e.target.checked })} /> Tutorial hints
            </label>
          </div>
          <div className="actions">
            <Key
              variant="primary"
              onClick={() => {
                setMenu(false);
                setPaused(false);
              }}
            >
              {source.local ? "Resume" : "Back to the desk"}
            </Key>
            {p.onRestart && (
              <Key
                onClick={() => {
                  setMenu(false);
                  p.onRestart!();
                }}
              >
                Restart shift
              </Key>
            )}
            <Key variant="danger" onClick={p.onQuit}>
              {source.local ? "Abandon shift" : "Leave match"}
            </Key>
          </div>
        </Dialog>
      )}
      {help && <HelpDialog onClose={() => setHelp(false)} />}
    </main>
  );
}

function ToastLine({ t, more, onShow }: { t: Toast; more: number; onShow?: () => void }) {
  const body = (
    <>
      <Led color={t.kind === "alert" ? "red" : t.kind === "deny" ? "amber" : "green"} blink={t.kind === "alert"} />
      <span className="tb-alert-text">{t.text}</span>
      {t.n > 1 && <span className="tb-alert-n">×{t.n}</span>}
      {more > 0 && <span className="tb-alert-more">+{more}</span>}
    </>
  );
  return onShow ? (
    <button key={t.id} type="button" className={`tb-alert ${t.kind}`} onClick={onShow} title="Show on camera">
      {body}
    </button>
  ) : (
    <div key={t.id} className={`tb-alert ${t.kind}`}>
      {body}
    </div>
  );
}

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ["Click a person", "Tag them as an intruder (main monitor)"],
    ["1 – 9", "Put a wall slot on the main monitor"],
    ["[  ]", "Previous / next slot"],
    ["N / T", "Infrared / thermal on the main monitor"],
    ["Q / E", "Pan a pan-tilt camera"],
    ["Z / wheel", "Zoom the main monitor; drag the picture to look around"],
    ["R", "Reboot the camera on the main monitor"],
    ["F", "Full-screen monitor"],
    ["G", "Cycle wall layout 2×2 / 3×2 / 3×3"],
    ["V", "Switch schematic floor"],
    ["O / B / L", "Selected door: open / badge / lockdown"],
    ["P", "Call the police"],
    ["Space", "Pause (single player)"],
    ["Esc", "Cancel, close, or open the menu"],
  ];
  return (
    <Dialog title="Controls" onClose={onClose}>
      <div className="keys-table">
        {rows.map(([k, d]) => (
          <div key={k} style={{ display: "contents" }}>
            <span className="kbd">{k}</span>
            <span>{d}</span>
          </div>
        ))}
      </div>
      <p className="dim" style={{ fontSize: 13 }}>
        On a phone: swipe the main monitor to change camera, use the bottom bar to switch between CCTV, the map, the controls and the log.
      </p>
      <div className="actions">
        <Key variant="primary" onClick={onClose}>
          Close
        </Key>
      </div>
    </Dialog>
  );
}

export type { OpView };
