// The crew's side of the job: a tactical map of what the crew knows, the
// team, the radio and the actions in reach. Everything on it comes from the
// crew view, so a player sees only what their character's crew has seen.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { CrewSource } from "./source";
import { Tactical, ROLE_COLOR } from "../render/tactical";
import type { CrewMemberView, CrewView } from "../../sim/views";
import type { CrewCommand } from "../../sim/crewcmd";
import type { MatchResult } from "../../sim/scoring";
import { FLOOR_NAMES, type FloorId, type MoveMode } from "../../sim/types";
import { ROLE_INFO } from "../../sim/missions";
import { Dialog, Key, Led, Meter, Seg, fmtTime, useMedia } from "../ui/common";
import { audio } from "../lib/audio";
import { crewTension } from "../lib/tension";
import type { Settings } from "../lib/store";
import "./crew.css";

const PHASE: Record<string, string> = {
  staging: "Staging",
  prep: "Prep",
  objective: "On target",
  extract: "Extracting",
  abort: "Abort",
};
/** the job as the top bar steps through it */
const PHASE_STEPS = ["staging", "prep", "objective", "extract"] as const;

const ROLE_LETTER: Record<string, string> = { leader: "L", technician: "T", scout: "S", infiltrator: "I", distractor: "D" };

const LEGEND: { swatch: string; label: string }[] = [
  { swatch: "door open", label: "Door unlocked" },
  { swatch: "door badge", label: "Needs a badge" },
  { swatch: "door lock", label: "Locked down" },
  { swatch: "door unknown", label: "Not checked yet" },
  { swatch: "cone hot", label: "Camera" },
  { swatch: "cone idle", label: "Camera nobody is watching" },
  { swatch: "cone loop", label: "Looped camera" },
  { swatch: "fog", label: "Out of the crew's sight" },
];

const PINGS = ["Go here", "Wait", "Camera", "Danger", "Need help", "Door"] as const;
const PHRASES = ["On my way", "In position", "Camera on me", "Door's locked", "Got the bags", "Abort, get out"];

const STATUS: Record<string, string> = {
  staging: "staging",
  active: "inside",
  apprehended: "caught",
  escaped: "out",
};

const EQUIP: Record<string, string> = {
  nv: "Night vision",
  flashlight: "Flashlight",
  drill: "Vault drill",
  loop: "Camera loopers",
  tap: "Network tap",
  noisemaker: "Noisemakers",
  badge: "Badge cloner",
  detector: "Lens detector",
  scanner: "Police scanner",
};

interface Toast {
  id: number;
  text: string;
  kind: "deny" | "info";
}

interface Props {
  source: CrewSource;
  settings: Settings;
  onSettings: (s: Partial<Settings>) => void;
  title: string;
  subtitle?: string;
  quitLabel: string;
  onQuit: () => void;
  onEnd: (r: MatchResult) => void;
}

function useCrewView(source: CrewSource, minMs = 120): CrewView | null {
  const [view, setView] = useState<CrewView | null>(() => source.view());
  useEffect(() => {
    let last = 0;
    let timer: number | null = null;
    const push = () => {
      timer = null;
      last = performance.now();
      setView(source.view());
    };
    const off = source.subscribe(() => {
      const since = performance.now() - last;
      if (since >= minMs) push();
      else if (timer === null) timer = window.setTimeout(push, minMs - since);
    });
    push();
    return () => {
      off();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [source, minMs]);
  return view;
}

/** Teammates between the last two snapshots, so movement is smooth at any frame rate. */
function blend(cur: CrewView, prev: CrewView | null, alpha: number): CrewView {
  if (!prev || alpha >= 1) return cur;
  const before = new Map(prev.team.map((m) => [m.id, m]));
  return {
    ...cur,
    team: cur.team.map((m) => {
      const p = before.get(m.id);
      if (!p || p.f !== m.f) return m;
      const dx = m.x - p.x;
      const dy = m.y - p.y;
      if (dx * dx + dy * dy > 9) return m;
      return { ...m, x: p.x + dx * alpha, y: p.y + dy * alpha };
    }),
  };
}

function exposureChip(v: CrewView, me: CrewMemberView | undefined) {
  if (!me || me.status !== "active") return null;
  if (v.exposure.exposed) return { hot: true, text: `On camera: ${v.exposure.cams.join(", ")}` };
  if (v.exposure.noise > 0.35) return { hot: true, text: "Making noise" };
  if (v.exposure.light > 0.55) return { hot: false, text: "In the light" };
  if (v.exposure.light < 0.2) return { hot: false, text: "In the dark" };
  return { hot: false, text: "Half light" };
}

export function CrewScreen({ source, settings, onSettings, title, subtitle, quitLabel, onQuit, onEnd }: Props) {
  const v = useCrewView(source);
  const mobile = useMedia("(max-width: 860px)");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tac = useRef(new Tactical());
  const [floor, setFloor] = useState<FloorId>(0);
  const floorRef = useRef<FloorId>(0);
  const [follow, setFollow] = useState(true);
  const followRef = useRef(true);
  const [throwing, setThrowing] = useState(false);
  const throwRef = useRef(false);
  const [target, setTarget] = useState<{ f: FloorId; x: number; y: number } | null>(null);
  const targetRef = useRef<{ f: FloorId; x: number; y: number } | null>(null);
  const [pingAt, setPingAt] = useState<{ sx: number; sy: number; f: FloorId; x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  const [legend, setLegend] = useState(false);
  const [chat, setChat] = useState("");
  const [unread, setUnread] = useState(0);
  const [ending, setEnding] = useState<MatchResult | null>(null);
  const chatRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const toastId = useRef(0);

  const me = v?.team.find((m) => m.id === v.me);
  // the canvas only exists once the first snapshot is in
  const ready = !!me;
  const watching = me && me.status !== "active" && me.status !== "staging" ? v?.team.find((m) => m.status === "active") : undefined;
  const followed = watching ?? me;

  const mobileRef = useRef(mobile);
  mobileRef.current = mobile;
  floorRef.current = floor;
  followRef.current = follow;
  throwRef.current = throwing;
  targetRef.current = target;

  const toast = useCallback((text: string, kind: Toast["kind"] = "deny") => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2600);
  }, []);

  const send = useCallback(
    async (cmd: CrewCommand) => {
      const r = await source.send(cmd);
      if (!r.ok) {
        audio.play("deny");
        toast(r.error);
      }
      return r.ok;
    },
    [source, toast],
  );

  // ------------------------------------------------------------ the map
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const t = tac.current;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const cur = source.view();
      if (!cur) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.max(1, Math.round(rect.width * dpr));
      const H = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      t.layout(rect.width, rect.height);
      const alpha = Math.min(1, (performance.now() - source.at()) / 100);
      const view = blend(cur, source.previous(), alpha);
      const mine = view.team.find((m) => m.id === view.me);
      const focus = mine && mine.status !== "active" && mine.status !== "staging" ? view.team.find((m) => m.status === "active") ?? mine : mine;
      if (followRef.current && focus) {
        if (focus.f !== floorRef.current) {
          floorRef.current = focus.f;
          setFloor(focus.f);
        }
        const k = settings.reducedMotion ? 1 : 0.18;
        t.cx += (focus.x - t.cx) * k;
        t.cy += (focus.y - t.cy) * k;
      }
      const tg = targetRef.current;
      if (tg && mine && mine.f === tg.f && Math.hypot(mine.x - tg.x, mine.y - tg.y) < 1.2) {
        targetRef.current = null;
        setTarget(null);
      }
      const pings = source
        .messages()
        .filter((m) => m.kind === "ping" && m.at && view.t - m.t < 12)
        .map((m) => ({ f: m.at!.f, x: m.at!.x, y: m.at!.y, label: `${m.from}: ${m.text.split(":")[0]}`, age: view.t - m.t }));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      t.render(ctx, view, {
        floor: floorRef.current,
        time: performance.now() / 1000,
        target: targetRef.current,
        throwing: throwRef.current,
        pings,
        reducedMotion: settings.reducedMotion,
        bottomInset: mobileRef.current ? 44 : 0,
      });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [source, settings.reducedMotion, ready]);

  // pointer input: tap to move or throw, drag to pan, pinch or wheel to zoom,
  // long-press or right-click to ping
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const t = tac.current;
    const pts = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number; at: number } | null = null;
    let dragged = false;
    let pinch = 0;
    let longTimer: number | null = null;
    let longFired = false;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const openPing = (sx: number, sy: number) => {
      const [x, y] = t.toWorld(sx, sy);
      setPingAt({ sx, sy, f: floorRef.current, x, y });
    };
    const clearLong = () => {
      if (longTimer !== null) window.clearTimeout(longTimer);
      longTimer = null;
    };
    const down = (e: PointerEvent) => {
      if (e.button === 2) return;
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      pts.set(e.pointerId, p);
      if (pts.size === 1) {
        start = { ...p, at: performance.now() };
        dragged = false;
        longFired = false;
        clearLong();
        longTimer = window.setTimeout(() => {
          if (!dragged && pts.size === 1) {
            longFired = true;
            openPing(p.x, p.y);
          }
        }, 550);
      } else {
        clearLong();
        const [a, b] = [...pts.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
        dragged = true;
      }
    };
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId)!;
      const p = local(e);
      pts.set(e.pointerId, p);
      if (pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0) t.setSpan(t.span * (pinch / d));
        pinch = d;
        return;
      }
      if (start && !dragged && Math.hypot(p.x - start.x, p.y - start.y) > 8) {
        dragged = true;
        clearLong();
      }
      if (dragged) {
        t.cx -= (p.x - prev.x) / t.scale;
        t.cy -= (p.y - prev.y) / t.scale;
        if (followRef.current) setFollow(false);
      }
    };
    const up = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      clearLong();
      if (pts.size > 0) return;
      const p = local(e);
      if (!dragged && !longFired && start) tap(p.x, p.y);
      start = null;
    };
    const cancel = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      clearLong();
      start = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      t.setSpan(t.span * (e.deltaY > 0 ? 1.12 : 1 / 1.12));
    };
    const context = (e: MouseEvent) => {
      e.preventDefault();
      const p = local(e);
      openPing(p.x, p.y);
    };
    const tap = (sx: number, sy: number) => {
      const [x, y] = t.toWorld(sx, sy);
      const f = floorRef.current;
      setPingAt(null);
      if (x < 0 || y < 0 || x >= t.map.W || y >= t.map.H) {
        toast("That's off the site map.");
        return;
      }
      if (throwRef.current) {
        setThrowing(false);
        void send({ type: "act", act: "noise", ref: "noisemaker", arg: `${f},${x.toFixed(2)},${y.toFixed(2)}` });
        return;
      }
      void send({ type: "move", f, x, y }).then((ok) => {
        if (ok) {
          audio.play("click");
          setTarget({ f, x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5 });
        }
      });
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", cancel);
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("contextmenu", context);
    return () => {
      clearLong();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", cancel);
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("contextmenu", context);
    };
  }, [send, toast, ready]);

  // ------------------------------------------------------------ sound and the end
  const lastMsg = useRef(0);
  const wasExposed = useRef(false);
  const lastAlarm = useRef(false);
  useEffect(() => {
    if (!v) return;
    const msgs = source.messages();
    const newest = msgs.length ? msgs[msgs.length - 1].id : 0;
    if (newest > lastMsg.current) {
      const fresh = msgs.filter((m) => m.id > lastMsg.current && m.from !== me?.name);
      if (lastMsg.current && fresh.length) {
        audio.play("radio");
        if (mobile && !sheet) setUnread((n) => n + fresh.length);
      }
      lastMsg.current = newest;
    }
    if (v.exposure.exposed && !wasExposed.current) audio.play("tag");
    wasExposed.current = v.exposure.exposed;
    const alarm = v.alarms.length > 0 || v.sirens || v.fire;
    if (alarm && !lastAlarm.current) audio.play("alert");
    lastAlarm.current = alarm;
    audio.siren(v.alarms.length > 0 || v.fire);
    audio.police(v.sirens || v.policeOnSite);
  }, [v, source, me?.name, mobile, sheet]);

  useEffect(() => () => audio.stopAll(), []);
  const tension = v && !ending ? Math.round(crewTension(v) * 20) / 20 : null;
  useEffect(() => audio.music(tension), [tension]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [v?.msgs, sheet]);

  useEffect(() => {
    const off = source.subscribe(() => {
      const r = source.result();
      if (r && !ending) {
        setEnding(r);
        audio.siren(false);
        audio.police(false);
        audio.music(null);
        audio.play(r.outcome.winner === "crew" ? "win" : "lose");
        window.setTimeout(() => onEnd(r), 2600);
      }
    });
    return off;
  }, [source, ending, onEnd]);

  // ------------------------------------------------------------ commands
  const setMode = (mode: MoveMode) => void send({ type: "mode", mode });
  const toggleLight = () => me && void send({ type: "flashlight", on: !me.flashlight });
  const toggleNv = () => me?.nv && void send({ type: "nv", on: !me.nvOn });
  const startThrow = () => {
    if (!me || (me.equipment.noisemaker ?? 0) <= 0) return toast("No noisemakers left.");
    setThrowing((x) => !x);
  };
  const centre = () => {
    setFollow(true);
    if (followed) setFloor(followed.f);
  };
  const pickFloor = (f: FloorId) => {
    setFloor(f);
    if (followed && followed.f !== f) setFollow(false);
  };
  const sendChat = (text: string) => {
    const s = text.trim();
    if (!s) return;
    void send({ type: "chat", text: s });
  };
  const onChat = (e: FormEvent) => {
    e.preventDefault();
    sendChat(chat);
    setChat("");
  };

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA")) return;
      if (menu || help || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const cur = source.view();
      const mine = cur?.team.find((m) => m.id === cur.me);
      if (k === "escape") {
        if (pingAt) setPingAt(null);
        else if (throwRef.current) setThrowing(false);
        else setMenu(true);
      } else if (k === "1") void send({ type: "mode", mode: "sneak" });
      else if (k === "2") void send({ type: "mode", mode: "walk" });
      else if (k === "3") void send({ type: "mode", mode: "run" });
      else if (k === "x") void send({ type: "stop" });
      else if (k === "c" && mine?.action) void send({ type: "cancel" });
      else if (k === "e" && cur?.actions.length) {
        const a = cur.actions[0];
        void send({ type: "act", act: a.type, ref: a.ref, arg: a.arg });
      } else if (k === "f" && mine) void send({ type: "flashlight", on: !mine.flashlight });
      else if (k === "n" && mine?.nv) void send({ type: "nv", on: !mine.nvOn });
      else if (k === "t") {
        if ((mine?.equipment.noisemaker ?? 0) > 0) setThrowing((x) => !x);
      } else if (k === "h") void send({ type: "act", act: "hide", ref: "self" });
      else if (k === " ") {
        setFollow(true);
      } else if (k === "[" || k === "]") setFloor((f) => (f === 0 ? 1 : 0));
      else if (k === "+" || k === "=") tac.current.setSpan(tac.current.span / 1.15);
      else if (k === "-") tac.current.setSpan(tac.current.span * 1.15);
      else if (k === "enter") {
        e.preventDefault();
        if (mobile) setSheet(true);
        window.setTimeout(() => chatRef.current?.focus(), 0);
        return;
      } else if (k === "?") setHelp(true);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [source, send, menu, help, pingAt, mobile]);

  if (!v || !me) {
    return (
      <main className="crew" aria-busy="true">
        <div className="crew-top">
          <span className="dim">Connecting to the crew radio…</span>
        </div>
      </main>
    );
  }

  const chip = exposureChip(v, me);
  const outOfPlay = me.status === "apprehended" || me.status === "escaped";
  const grouped = groupActions(v.actions);
  const noisemakers = me.equipment.noisemaker ?? 0;
  const obj = v.objective;
  const msgs = source.messages().slice(-80);

  return (
    <main className={`crew${settings.reducedMotion ? " reduced-motion" : ""}`} aria-label="Crew tactical view">
      <h1 className="sr-only">{title}: crew tactical view</h1>
      <header className="crew-top">
        <Key size="sm" variant="ghost" onClick={() => setMenu(true)} aria-label="Menu">
          ☰
        </Key>
        <span className="crew-id">
          <span className="role-badge" style={{ background: ROLE_COLOR[me.role] }} aria-hidden="true">
            {ROLE_LETTER[me.role]}
          </span>
          <span className="crew-id-text">
            <b>{me.name}</b>
            <span className="crew-role hide-sm">{ROLE_INFO[me.role].title}</span>
          </span>
        </span>
        <span className="readout crew-clock" aria-label={`Time ${v.clock}`}>
          {v.clock}
        </span>
        <span className="crew-stat" title="Time until the morning shift arrives">
          <span className="label">Dawn</span>
          <span className={`readout${v.timeLeft < 60 ? " low" : ""}`}>{fmtTime(v.timeLeft)}</span>
        </span>
        <ol className={`crew-phase${v.phase === "abort" ? " abort" : ""}`} aria-label={`Phase: ${PHASE[v.phase] ?? v.phase}`}>
          {v.phase === "abort" ? (
            <li className="now" aria-current="step">
              Abort
            </li>
          ) : (
            PHASE_STEPS.map((p, i) => {
              const at = PHASE_STEPS.indexOf(v.phase as (typeof PHASE_STEPS)[number]);
              return (
                <li key={p} className={i === at ? "now" : i < at ? "done" : ""} aria-current={i === at ? "step" : undefined}>
                  {PHASE[p]}
                </li>
              );
            })
          )}
        </ol>
        <span className="crew-heat" title="How much attention the crew has drawn">
          <span className="label">Heat</span>
          <Meter value={v.heat / 100} color={v.heat > 66 ? "var(--red)" : v.heat > 33 ? "var(--amber)" : "var(--green)"} label={`Heat ${v.heat}%`} />
          <span className="readout crew-heat-n" aria-hidden="true">
            {Math.round(v.heat)}
          </span>
        </span>
        {v.sirens && (
          <span className="chip alert">
            <Led color="blue" blink /> Sirens
          </span>
        )}
        {v.policeOnSite && (
          <span className="chip alert">
            <Led color="blue" blink /> Police inside
          </span>
        )}
        {v.policeEta !== null && !v.policeOnSite && (
          <span className="chip" title="From the police scanner">
            <Led color="blue" /> Police in {fmtTime(v.policeEta)}
          </span>
        )}
        {(v.alarms.length > 0 || v.fire) && (
          <span className="chip alert">
            <Led color="red" blink /> {v.fire ? "Fire alarm" : `Alarm: ${v.alarms.join(", ")}`}
          </span>
        )}
        {v.jammed && (
          <span className="chip alert">
            <Led color="violet" blink /> Radio jammed
          </span>
        )}
        <span className="crew-top-end">
          <Key size="sm" variant="ghost" className="hide-sm" onClick={() => setHelp(true)} aria-label="Controls">
            ?
          </Key>
        </span>
      </header>

      <div className="crew-main">
        <div className="tac">
          <canvas
            ref={canvasRef}
            role="application"
            aria-label={`Tactical map of the ${FLOOR_NAMES[floor]} floor. Tap or click to move there, drag to pan, long-press or right-click to ping the crew.`}
          />
          <div className="tac-tools">
            <Seg<string>
              label="Floor"
              value={String(floor)}
              options={[
                { value: "0", label: `L0 ${FLOOR_NAMES[0]}` },
                { value: "1", label: `B1 ${FLOOR_NAMES[1]}` },
              ]}
              onChange={(f) => pickFloor(Number(f) as FloorId)}
            />
            <Key size="sm" pressed={follow} onClick={centre} title="Keep the map on your character (Space)">
              ◎ Follow
            </Key>
            <Key size="sm" variant="ghost" onClick={() => tac.current.setSpan(tac.current.span / 1.25)} aria-label="Zoom in">
              +
            </Key>
            <Key size="sm" variant="ghost" onClick={() => tac.current.setSpan(tac.current.span * 1.25)} aria-label="Zoom out">
              −
            </Key>
            <Key size="sm" variant="ghost" pressed={legend} onClick={() => setLegend((x) => !x)} title="What the colours on the map mean">
              Key
            </Key>
          </div>
          {legend && (
            <ul className="tac-legend" aria-label="Map key">
              {LEGEND.map((l) => (
                <li key={l.label}>
                  <span className={`sw ${l.swatch}`} aria-hidden="true" />
                  {l.label}
                </li>
              ))}
            </ul>
          )}
          {chip && !(mobile && throwing) && (
            <div className={`tac-stealth${chip.hot ? " hot" : ""}`}>
              <span className="exposure-line" role="status">
                <Led color={chip.hot ? "red" : v.exposure.light > 0.55 ? "amber" : "green"} blink={chip.hot} />
                {chip.text}
              </span>
              <span className="gauge" title="How well lit you are. Cameras and guards see you more easily in the light.">
                <span className="label">Light</span>
                <Meter value={v.exposure.light} color={v.exposure.light > 0.55 ? "var(--amber)" : "var(--green)"} label="How lit you are" />
              </span>
              <span className="gauge" title="How much noise you are making. Running is loud.">
                <span className="label">Noise</span>
                <Meter value={Math.min(1, v.exposure.noise / 0.6)} color={v.exposure.noise > 0.35 ? "var(--red)" : "var(--green)"} label="How loud you are" />
              </span>
            </div>
          )}
          {me.status === "staging" && (
            <div className="tac-banner">Staging outside. The crew moves in together when the planning window ends. Use the radio to agree the plan.</div>
          )}
          {outOfPlay && (
            <div className="tac-banner">
              {me.status === "escaped" ? "You got out. " : "You were caught. "}
              {watching ? `Following ${watching.name}.` : "Watching the building."}
            </div>
          )}
          {throwing && (
            <div className="tac-banner hot">
              Tap a spot you can see within 7.5 m to throw a noisemaker.{" "}
              <button type="button" className="linkish" onClick={() => setThrowing(false)}>
                Cancel
              </button>
            </div>
          )}
          <div className="toasts" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className={`toast ${t.kind}`}>
                {t.text}
              </div>
            ))}
          </div>
          {pingAt && (
            <div className="ping-menu" style={{ left: Math.max(8, pingAt.sx - 80), top: Math.max(8, pingAt.sy - 20) }} role="menu" aria-label="Ping the crew">
              {PINGS.map((label) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void send({ type: "ping", f: pingAt.f, x: pingAt.x, y: pingAt.y, label });
                    setPingAt(null);
                  }}
                >
                  {label}
                </button>
              ))}
              <button type="button" role="menuitem" className="dim" onClick={() => setPingAt(null)}>
                Close
              </button>
            </div>
          )}
        </div>

        <aside className={`crew-side${sheet ? " open" : ""}`} aria-label="Crew">
          {mobile && (
            <button
              type="button"
              className="sheet-handle"
              aria-expanded={sheet}
              onClick={() => {
                setSheet((s) => !s);
                setUnread(0);
              }}
            >
              <span>
                Team · Objective · Radio
                {unread > 0 && <span className="badge">{unread}</span>}
              </span>
              <span aria-hidden="true">{sheet ? "▾" : "▴"}</span>
            </button>
          )}
          <section aria-label="Objective">
            <h2 className="side-h">Objective</h2>
            {obj.kind === "vault" ? (
              <>
                <div className="obj-line">
                  <span>Bags out</span>
                  <b className="readout">
                    {obj.extracted}/{obj.lootTarget}
                  </b>
                </div>
                <div
                  className="bag-pips"
                  role="meter"
                  aria-label="Bags extracted"
                  aria-valuemin={0}
                  aria-valuemax={obj.lootTarget}
                  aria-valuenow={Math.min(obj.lootTarget, obj.extracted)}
                >
                  {Array.from({ length: obj.lootTarget }, (_, i) => (
                    <i key={i} className={i < obj.extracted ? "out" : i < obj.extracted + obj.carried ? "held" : ""} />
                  ))}
                </div>
                <div className="obj-facts">
                  <span>
                    <span className="label">Carried</span> <b className="readout">{obj.carried}</b>
                  </span>
                  <span>
                    <span className="label">Vault</span> <b className={obj.vaultOpen ? "ok" : ""}>{obj.vaultOpen ? "open" : "sealed"}</b>
                  </span>
                  <span>
                    <span className="label">Left</span> <b className="readout">{obj.lootLeft}</b>
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="obj-line">
                  <span>Data out</span>
                  <b className="readout">
                    {obj.extracted}/{obj.lootTarget}
                  </b>
                </div>
                <Meter value={obj.extracted / Math.max(1, obj.lootTarget)} color="var(--amber)" label="Data extracted" />
                <div className="obj-line dim">
                  <span>{v.team.some((m) => m.drive) ? "Drive is with the crew" : "Copy the data core in the server room"}</span>
                </div>
              </>
            )}
          </section>
          <section aria-label="Team">
            <h2 className="side-h">Team</h2>
            <ul className="team-list">
              {v.team.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    className={`team-row${m.id === v.me ? " me" : ""}`}
                    style={{ borderLeftColor: ROLE_COLOR[m.role] }}
                    onClick={() => {
                      setFollow(false);
                      setFloor(m.f);
                      tac.current.cx = m.x;
                      tac.current.cy = m.y;
                    }}
                    title={`Show ${m.name} on the map`}
                  >
                    <span
                      className="role-badge"
                      style={{ background: ROLE_COLOR[m.role], opacity: m.status === "active" || m.status === "staging" ? 1 : 0.4 }}
                      aria-hidden="true"
                    >
                      {ROLE_LETTER[m.role]}
                    </span>
                    <span className="team-name">
                      <span>
                        <b>{m.name}</b> <span className="dim">{ROLE_INFO[m.role].title}</span>
                      </span>
                      <span className="team-task">
                        {m.id === v.me ? "You" : m.controller === "ai" ? `AI · ${m.task || "holding"}` : "Player"}
                        {m.action ? ` · ${m.action.label} ${Math.round(m.action.progress * 100)}%` : ""}
                      </span>
                    </span>
                    <span className="team-state">
                      {m.loot > 0 && <span className="chip carry">${m.loot}</span>}
                      {m.drive && <span className="chip carry">Drive</span>}
                      <span className={`chip st-${m.status}`}>{STATUS[m.status] ?? m.status}</span>
                    </span>
                    {m.action && <span className="team-bar" style={{ width: `${Math.round(m.action.progress * 100)}%` }} aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
            {v.jammed && <p className="dim small">Jammed: you only hear teammates within shouting distance.</p>}
          </section>
          <section aria-label="Your kit">
            <h2 className="side-h">Your kit</h2>
            <ul className="kit">
              {Object.entries(me.equipment)
                .filter(([, n]) => n > 0)
                .map(([id, n]) => (
                  <li key={id}>
                    {EQUIP[id] ?? id}
                    {n > 1 || id === "noisemaker" || id === "loop" ? <span className="readout"> ×{n}</span> : null}
                  </li>
                ))}
              {me.keycard && <li>Stolen keycard</li>}
              {me.badge && <li>Cloned badge: {me.badge}</li>}
              {me.capacity > 0 && (
                <li>
                  Bags <span className="readout">{me.loot}/{me.capacity}</span>
                </li>
              )}
            </ul>
          </section>
          <section className="chat" aria-label="Radio">
            {/* Focusable so the log can be scrolled from the keyboard. */}
            <div ref={logRef} className="chat-log" role="region" aria-label="Radio log" tabIndex={0}>
              <ul aria-live="polite">
                {msgs.length === 0 && <li className="dim">Radio quiet.</li>}
                {msgs.map((m) => {
                  const who = v.team.find((x) => x.name === m.from);
                  return (
                    <li key={m.id} className={`msg ${m.kind}`}>
                      <span className="dim readout">{fmtTime(m.t)}</span> <b style={who && m.kind !== "ping" ? { color: ROLE_COLOR[who.role] } : undefined}>{m.from}</b> {m.text}
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="phrases">
              {PHRASES.map((p) => (
                <button key={p} type="button" className="phrase" onClick={() => sendChat(p)}>
                  {p}
                </button>
              ))}
            </div>
            <form onSubmit={onChat}>
              <label className="sr-only" htmlFor="crew-chat">
                Radio message
              </label>
              <input
                id="crew-chat"
                ref={chatRef}
                type="text"
                maxLength={140}
                value={chat}
                placeholder="Radio the crew…"
                autoComplete="off"
                onChange={(e) => setChat(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") (e.target as HTMLInputElement).blur();
                }}
              />
              <Key size="sm" type="submit" disabled={!chat.trim()}>
                Send
              </Key>
            </form>
          </section>
        </aside>
      </div>

      <footer className="crew-actions" aria-label="Actions">
        <Seg<MoveMode>
          label="Movement"
          value={me.move}
          options={[
            { value: "sneak", label: "Sneak", title: "Quiet and slow (1)" },
            { value: "walk", label: "Walk", title: "Normal pace (2)" },
            { value: "run", label: "Run", title: "Fast and loud (3)" },
          ]}
          onChange={setMode}
        />
        {me.action ? (
          <span className="act-progress" role="status">
            <span>{actionLabel(me.action.label)}</span>
            <Meter value={me.action.progress} color="var(--amber)" label="Action progress" />
            <Key size="sm" variant="danger" onClick={() => void send({ type: "cancel" })} title="Cancel (C)">
              Cancel
            </Key>
          </span>
        ) : (
          <Key size="sm" variant="ghost" disabled={!me.moving} onClick={() => void send({ type: "stop" })} title="Stop where you are (X)">
            Stop
          </Key>
        )}
        <span className="act-list">
          {grouped.map((g, i) =>
            g.items.length === 1 ? (
              <Key
                key={g.type}
                size="sm"
                variant={i === 0 ? "primary" : undefined}
                disabled={!!me.action}
                onClick={() => void send({ type: "act", act: g.items[0].type, ref: g.items[0].ref, arg: g.items[0].arg })}
                title={`${g.items[0].label}, ${Math.round(g.items[0].dur)} s${i === 0 ? " (E)" : ""}`}
              >
                {g.items[0].label} <span className="dim">{Math.round(g.items[0].dur)}s</span>
                {i === 0 && (
                  <span className="kbd-hint hide-sm" aria-hidden="true">
                    E
                  </span>
                )}
              </Key>
            ) : (
              <ActionGroup key={g.type} items={g.items} disabled={!!me.action} onPick={(a) => void send({ type: "act", act: a.type, ref: a.ref, arg: a.arg })} />
            ),
          )}
          {!outOfPlay && me.status === "active" && v.actions.length === 0 && !me.action && (
            <span className="dim small hide-sm">Nothing to do here. Move next to a door, panel, camera or the vault.</span>
          )}
        </span>
        <span className="act-tools">
          <Key size="sm" pressed={me.flashlight} onClick={toggleLight} disabled={outOfPlay} title="Flashlight (F): see in the dark, but cameras see you">
            Light
          </Key>
          {me.nv && (
            <Key size="sm" pressed={me.nvOn} onClick={toggleNv} disabled={outOfPlay} title="Night vision (N)">
              NV
            </Key>
          )}
          {"noisemaker" in me.equipment && (
            <Key size="sm" pressed={throwing} onClick={startThrow} disabled={outOfPlay || noisemakers <= 0} title="Throw a noisemaker (T)">
              Throw ×{noisemakers}
            </Key>
          )}
          <Key size="sm" variant="ghost" onClick={() => void send({ type: "act", act: "hide", ref: "self" })} disabled={me.status !== "active" || !!me.action} title="Hold still in cover (H)">
            Hold still
          </Key>
          {v.canLeave && (me.loot > 0 || me.drive || v.phase === "extract" || v.phase === "abort") && (
            <Key size="sm" variant="danger" onClick={() => void send({ type: "leave" })} title="Leave the area with what you carry">
              Leave area
            </Key>
          )}
        </span>
      </footer>

      {menu && (
        <Dialog title="Menu" onClose={() => setMenu(false)}>
          <p className="dim" style={{ marginTop: 0 }}>
            {title}
            {subtitle ? ` · ${subtitle}` : ""}. The match keeps running while this is open.
          </p>
          <div className="form-grid">
            <label className="switch">
              <input type="checkbox" checked={!settings.muted} onChange={(e) => onSettings({ muted: !e.target.checked })} /> Sound
            </label>
            <label className="switch">
              <input type="checkbox" checked={settings.reducedMotion} onChange={(e) => onSettings({ reducedMotion: e.target.checked })} /> Reduce motion
            </label>
          </div>
          <div className="actions">
            <Key variant="primary" onClick={() => setMenu(false)}>
              Back to the job
            </Key>
            <Key variant="ghost" onClick={() => setHelp(true)}>
              Controls
            </Key>
            <Key variant="danger" onClick={onQuit}>
              {quitLabel}
            </Key>
          </div>
        </Dialog>
      )}
      {help && <CrewHelp onClose={() => setHelp(false)} />}
      {ending && (
        <div className="overlay" style={{ background: "rgba(5,6,7,0.6)" }}>
          <div className={`verdict ${ending.outcome.winner === "crew" ? "win" : "loss"}`} role="alertdialog" aria-label="Job over" style={{ maxWidth: 560 }}>
            <Led color={ending.outcome.winner === "crew" ? "green" : "red"} />
            <div>
              <p className="big">{ending.outcome.winner === "crew" ? "CLEAN GETAWAY" : "JOB BLOWN"}</p>
              <p style={{ margin: 0 }}>{ending.outcome.summary}</p>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

type Act = CrewView["actions"][number];

function actionLabel(type: string): string {
  const map: Record<string, string> = {
    hack: "Hacking",
    breach: "Breaching",
    badge: "Badging",
    crackVault: "Drilling the vault",
    grabLoot: "Bagging cash",
    cutPower: "Cutting power",
    sabotagePanel: "Sabotaging",
    tap: "Tapping the network",
    cutPhone: "Cutting the line",
    crackSafe: "Cracking the safe",
    download: "Copying data",
    pullFire: "Pulling the alarm",
    loopCam: "Looping a camera",
    sprayCam: "Spraying a lens",
    disableRobot: "Tipping the robot",
    sabotageGen: "Sabotaging the generator",
    noise: "Throwing",
    forceHatch: "Forcing the hatch",
    hide: "Holding still",
  };
  return map[type] ?? type;
}

function groupActions(actions: Act[]): { type: string; items: Act[] }[] {
  const out: { type: string; items: Act[] }[] = [];
  for (const a of actions) {
    const g = out.find((x) => x.type === a.type);
    if (g) g.items.push(a);
    else out.push({ type: a.type, items: [a] });
  }
  return out;
}

function ActionGroup({ items, disabled, onPick }: { items: Act[]; disabled: boolean; onPick: (a: Act) => void }) {
  const [i, setI] = useState(0);
  const pick = items[Math.min(i, items.length - 1)];
  const id = `act-${items[0].type}`;
  return (
    <span className="act-group">
      <label className="sr-only" htmlFor={id}>
        {actionLabel(items[0].type)} target
      </label>
      <select id={id} value={Math.min(i, items.length - 1)} onChange={(e) => setI(Number(e.target.value))} disabled={disabled}>
        {items.map((a, k) => (
          <option key={`${a.ref}:${a.arg ?? ""}`} value={k}>
            {a.label} ({Math.round(a.dur)}s)
          </option>
        ))}
      </select>
      <Key size="sm" disabled={disabled} onClick={() => onPick(pick)}>
        Go
      </Key>
    </span>
  );
}

export function CrewHelp({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ["Tap / click", "Move there (your crew's known route)"],
    ["Drag, wheel, pinch", "Pan and zoom the map"],
    ["Long-press / right-click", "Ping the crew: go here, wait, camera, danger…"],
    ["1 · 2 · 3", "Sneak, walk, run"],
    ["E", "Do the first action in reach"],
    ["C", "Cancel the current action"],
    ["X", "Stop"],
    ["F · N", "Flashlight, night vision"],
    ["T", "Throw a noisemaker (then tap a spot)"],
    ["H", "Hold still"],
    ["Space", "Follow your character"],
    ["[ ]", "Switch floor"],
    ["Enter", "Talk on the radio"],
  ];
  return (
    <Dialog title="Crew controls" onClose={onClose}>
      <p className="dim" style={{ marginTop: 0 }}>
        Cameras you know about are drawn as cones. Stay out of them, stay out of the light, and keep quiet: the operator only sees what their cameras and
        sensors see. Grey areas are what the crew cannot see right now.
      </p>
      <div className="keys-table">
        {rows.map(([k, d]) => (
          <div key={k} style={{ display: "contents" }}>
            <span className="kbd">{k}</span>
            <span>{d}</span>
          </div>
        ))}
      </div>
      <div className="actions">
        <Key variant="primary" onClick={onClose}>
          Got it
        </Key>
      </div>
    </Dialog>
  );
}
