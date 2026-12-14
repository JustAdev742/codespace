// The CCTV wall: one large monitor plus a grid of smaller feeds. Every picture
// is drawn from the simulation, so what is on screen is what the cameras see.

import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Intercept } from "./Intercept";
import { getMap } from "../../sim/map/build";
import { FLOOR_CODES, type CameraMode } from "../../sim/types";
import type { OpView } from "../../sim/views";
import { Key, Led, Seg } from "../ui/common";
import { hitAt, feedStatus, ZOOM_MAX, type FeedLoop, type FeedSurface } from "./feeds";

const STATUS_TEXT: Record<string, string> = {
  ok: "Live",
  interference: "Interference",
  obscured: "Obscured",
  rebooting: "Rebooting",
  offline: "No signal",
};

function FeedCanvas({
  loop,
  feed,
  large,
  onPick,
  onSwipe,
  label,
  zoom = 1,
  onZoom,
}: {
  loop: FeedLoop;
  feed: string | null;
  large: boolean;
  onPick?: (actor: string | null, x: number, y: number) => void;
  onSwipe?: (dir: -1 | 1) => void;
  label: string;
  /** digital zoom of this picture (main monitor), and how the wheel asks to change it */
  zoom?: number;
  onZoom?: (z: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const surface = useRef<FeedSurface | null>(null);
  const down = useRef<{ x: number; y: number; id: number; lx: number; ly: number; panned: boolean } | null>(null);
  const [hovering, setHovering] = useState(false);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;

  // the zoom level lives with the monitor's controls; where it looks lives with the picture
  useEffect(() => {
    const s = surface.current;
    if (!s) return;
    s.zoom = zoom;
    if (zoom <= 1.001) {
      s.panX = 0;
      s.panY = 0;
    }
    s.lastDraw = 0;
  }, [zoom]);

  // the wheel zooms; it has to be a non-passive listener to keep the page from scrolling under it
  useEffect(() => {
    const c = ref.current;
    if (!c || !onZoom) return;
    const wheel = (e: WheelEvent) => {
      if (!onZoomRef.current || e.ctrlKey) return;
      e.preventDefault();
      const z = Math.max(1, Math.min(ZOOM_MAX, zoomRef.current * (e.deltaY < 0 ? 1.25 : 0.8)));
      onZoomRef.current(z < 1.05 ? 1 : Math.round(z * 100) / 100);
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!onZoom]);

  useEffect(() => {
    const s: FeedSurface = { canvas: ref.current!, feed, large, hover: null, hits: [], lastDraw: 0, switchedAt: performance.now(), zoom: zoomRef.current, panX: 0, panY: 0 };
    surface.current = s;
    return loop.add(s);
    // the surface is created once; feed changes are applied below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loop, large]);

  useEffect(() => {
    const s = surface.current;
    if (s && s.feed !== feed) {
      s.feed = feed;
      s.switchedAt = performance.now();
      s.lastDraw = 0;
    }
  }, [feed]);

  if (!onPick) return <canvas ref={ref} aria-hidden="true" />;

  const local = (e: RPointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={label}
      onPointerDown={(e) => {
        down.current = { x: e.clientX, y: e.clientY, id: e.pointerId, lx: e.clientX, ly: e.clientY, panned: false };
        if (zoom > 1.001) e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (!d) return;
        // a drag that looked around the zoomed picture is not a click on someone
        if (d.panned) return;
        const dx = e.clientX - d.x;
        if (onSwipe && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(e.clientY - d.y) * 1.5) {
          onSwipe(dx < 0 ? 1 : -1);
          return;
        }
        const [x, y] = local(e);
        const s = surface.current;
        onPick(s ? hitAt(s, x, y) : null, x, y);
      }}
      onPointerMove={(e) => {
        const s = surface.current;
        if (!s) return;
        const d = down.current;
        if (d && zoom > 1.001) {
          // zoomed in: dragging moves the view within the camera's full picture
          if (!d.panned && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) d.panned = true;
          if (d.panned) {
            const r = e.currentTarget.getBoundingClientRect();
            const k = 2 / (zoom - 1);
            s.panX = Math.max(-1, Math.min(1, (s.panX ?? 0) - ((e.clientX - d.lx) / Math.max(1, r.width)) * k));
            s.panY = Math.max(-1, Math.min(1, (s.panY ?? 0) - ((e.clientY - d.ly) / Math.max(1, r.height)) * k));
            s.lastDraw = 0;
          }
          d.lx = e.clientX;
          d.ly = e.clientY;
          return;
        }
        if (e.pointerType !== "mouse") return;
        const [x, y] = local(e);
        const id = hitAt(s, x, y);
        if (id !== s.hover) {
          s.hover = id;
          setHovering(!!id);
        }
      }}
      onPointerLeave={() => {
        if (surface.current) surface.current.hover = null;
        setHovering(false);
      }}
      style={{ cursor: hovering ? "pointer" : zoom > 1.001 ? "grab" : undefined, touchAction: zoom > 1.001 ? "none" : undefined }}
    />
  );
}

export interface FeedWallProps {
  view: OpView;
  loop: FeedLoop;
  slots: (string | null)[];
  active: number;
  grid: 4 | 6 | 9;
  fullscreen: boolean;
  mobile: boolean;
  onActivate: (i: number) => void;
  onAssign: (id: string | null) => void;
  onTag: (feed: string, actor: string) => void;
  onMode: (feed: string, mode: CameraMode) => void;
  onPan: (feed: string, dir: -1 | 1) => void;
  onReboot: (feed: string) => void;
  onFullscreen: () => void;
  onGrid: (g: 4 | 6 | 9) => void;
  onSelectCam: (id: string) => void;
  /** the tagged intruder the main monitor is following */
  following: { label: string; live: boolean } | null;
  onStopFollow: () => void;
}

export function FeedWall(p: FeedWallProps) {
  const { view: v } = p;
  const map = getMap();
  const feed = p.slots[p.active] ?? null;
  // digital zoom of the main monitor: back to the full picture whenever the camera changes
  const [zoom, setZoom] = useState(1);
  useEffect(() => setZoom(1), [feed]);
  const cycleZoom = () => setZoom((z) => (z < 1.5 ? 2 : z < 2.5 ? ZOOM_MAX : 1));
  const zoomText = `${Number.isInteger(zoom) ? zoom : zoom.toFixed(1)}×`;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      cycleZoom();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const cam = feed ? map.cameraById.get(feed) : undefined;
  const robot = feed ? v.robots.find((r) => r.id === feed) : undefined;
  const status = feed ? feedStatus(feed, v) : "offline";
  const mode: CameraMode = feed ? (v.op.modes[feed] ?? "normal") : "normal";
  const canPan = !!cam?.def.ptz && v.systems.includes("ptz") && status !== "offline";
  const visible = p.slots.slice(0, p.grid);
  const filled = visible.filter(Boolean).length;
  const onFeed = feed ? v.actors.filter((a) => a.feeds.includes(feed) && a.kind === "person") : [];

  return (
    <section className="wall" aria-label="CCTV wall">
      <div className="main-monitor">
        <div className="feed-canvas clickable">
          <FeedCanvas
            loop={p.loop}
            feed={feed}
            large
            label={feed ? `Main monitor: ${feed}. ${onFeed.length} people in view. Click a person to tag them.` : "Main monitor: no feed"}
            onPick={(actor) => {
              if (feed && actor) p.onTag(feed, actor);
            }}
            onSwipe={(dir) => {
              // zoomed in, a drag looks around the picture instead of changing camera
              if (zoom > 1.001) return;
              const n = visible.length;
              p.onActivate((p.active + dir + n) % n);
            }}
            zoom={zoom}
            onZoom={feed ? setZoom : undefined}
          />
          {p.following && (
            <button type="button" className="follow-badge" onClick={p.onStopFollow} title="Stop following. The monitor stays where it is.">
              <Led color={p.following.live ? "red" : "amber"} blink={p.following.live} />
              {p.following.live ? "Following" : "Searching for"} {p.following.label}
              <span aria-hidden="true" className="x">
                ✕
              </span>
              <span className="sr-only">: stop following</span>
            </button>
          )}
          <Intercept lines={v.radio ?? []} />
        </div>
        <div className="monitor-bar">
          <label className="sr-only" htmlFor="feed-pick">
            Camera on main monitor
          </label>
          <select
            id="feed-pick"
            className="text-input"
            style={{ width: "auto", minHeight: 32, padding: "4px 8px", maxWidth: 230 }}
            value={feed ?? ""}
            onChange={(e) => {
              p.onAssign(e.target.value || null);
              // hand the keyboard back to the workstation shortcuts
              e.target.blur();
            }}
          >
            <option value="">Empty slot</option>
            {([0, 1] as const).map((f) => (
              <optgroup key={f} label={f === 0 ? "Ground floor (L0)" : "Basement (B1)"}>
                {map.cameras
                  .filter((c) => c.floor === f)
                  .map((c) => {
                    const st = feedStatus(c.id, v);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.id} {c.def.name}
                        {st !== "ok" ? ` (${STATUS_TEXT[st]})` : ""}
                      </option>
                    );
                  })}
              </optgroup>
            ))}
            {v.systems.includes("robots") && v.robots.length > 0 && (
              <optgroup label="Robot cameras">
                {v.robots.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({FLOOR_CODES[r.f]}){r.status !== "active" ? " (offline)" : ""}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <Seg<CameraMode>
            label="Camera mode"
            value={mode}
            onChange={(m) => feed && p.onMode(feed, m)}
            options={[
              { value: "normal", label: "Day", disabled: !feed },
              { value: "nv", label: "IR", disabled: !feed || !v.loadout.nightvision, title: "Infrared night vision (N)" },
              {
                value: "thermal",
                label: "Thermal",
                disabled: !feed || !v.loadout.thermal,
                title: v.loadout.thermal ? "Thermal imaging (T)" : "Unlocks in the campaign",
              },
            ]}
          />
          {canPan && (
            <>
              <Key size="sm" aria-label="Pan left (Q)" title="Pan left (Q)" onClick={() => p.onPan(feed!, -1)}>
                ◀
              </Key>
              <Key size="sm" aria-label="Pan right (E)" title="Pan right (E)" onClick={() => p.onPan(feed!, 1)}>
                ▶
              </Key>
            </>
          )}
          {cam && (
            <Key
              size="sm"
              disabled={status === "rebooting" || v.res.maintenance <= 0}
              title={`Power-cycle the camera (R). Clears interference and hidden loops. ${v.res.maintenance} left tonight.`}
              onClick={() => p.onReboot(feed!)}
            >
              Reboot <span className="readout dim">{v.res.maintenance}</span>
            </Key>
          )}
          {cam && (
            <Key size="sm" variant="ghost" onClick={() => p.onSelectCam(cam.id)} title="Show this camera on the map">
              Locate
            </Key>
          )}
          {feed && (
            <Key
              size="sm"
              variant="ghost"
              pressed={zoom > 1.001}
              onClick={cycleZoom}
              aria-label={`Digital zoom, now ${zoomText}. Press to change (Z)`}
              title="Digital zoom (Z, or the mouse wheel). Drag the picture to look around."
            >
              Zoom <span className="readout dim">{zoomText}</span>
            </Key>
          )}
          <span className="tb-spacer" />
          <span className="chip" title="Feed status">
            <span className={`led ${status === "ok" ? "green" : status === "interference" ? "amber" : "red"}`} />
            {robot ? "Robot cam" : STATUS_TEXT[status]}
          </span>
          {!p.mobile && (
            <Key size="sm" variant="ghost" pressed={p.fullscreen} onClick={p.onFullscreen} title="Full-screen monitor (F)">
              {p.fullscreen ? "Exit full" : "Full"}
            </Key>
          )}
        </div>
      </div>
      <div className="wall-foot">
        <div className="thumbs-head">
          <span className="label">
            Wall {filled}/{visible.length}
          </span>
          <span className="label" title="Bandwidth used by open feeds. Over the limit, every picture degrades.">
            Bandwidth{" "}
            <span className={`readout ${v.res.bandwidthUse > v.res.bandwidth ? "t-red" : "t-green"}`}>
              {v.res.bandwidthUse.toFixed(1)}/{v.res.bandwidth}
            </span>
          </span>
          <Seg<"4" | "6" | "9">
            label="Wall layout"
            value={String(p.grid) as "4" | "6" | "9"}
            onChange={(g) => p.onGrid(Number(g) as 4 | 6 | 9)}
            options={[
              { value: "4", label: "2×2", title: "Four feeds: sharper pictures" },
              { value: "6", label: "3×2" },
              { value: "9", label: "3×3", title: "Nine feeds: more coverage, lower quality" },
            ]}
          />
        </div>
        <div className="thumbs" style={{ ["--cols" as string]: p.mobile ? 3 : p.grid === 4 ? 4 : p.grid === 6 ? 6 : 9 }}>
          {visible.map((id, i) => (
            <button
              key={i}
              type="button"
              className={`thumb${id ? "" : " empty"}`}
              aria-current={i === p.active}
              aria-label={`Slot ${i + 1}: ${id ?? "empty"}${id ? `, ${STATUS_TEXT[feedStatus(id, v)]}` : ""}`}
              onClick={() => p.onActivate(i)}
            >
              {id ? <FeedCanvas loop={p.loop} feed={id} large={false} label="" /> : <span>+ Slot {i + 1}</span>}
              <span className="slot-n">{i + 1}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
