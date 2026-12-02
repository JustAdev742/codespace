// The schematic floor plan: select doors, cameras, lights, robots and tracked
// intruders; zoom with the wheel or a pinch, drag to pan.

import { useEffect, useRef, useState } from "react";
import { FLOOR_NAMES, type FloorId } from "../../sim/types";
import type { OpView } from "../../sim/views";
import { DOOR_COLORS, Schematic, type Pick } from "../render/schematic";
import { Key, Seg } from "../ui/common";
import { pickName } from "./names";
import type { OpSource } from "./source";

export interface MapPanelProps {
  source: OpSource;
  view: OpView;
  floor: FloorId;
  onFloor: (f: FloorId) => void;
  selected: Pick | null;
  onSelect: (p: Pick | null) => void;
  onActivate: (p: Pick) => void;
  targeting: { robot: string; order: "goto" | "block" } | null;
  onTarget: (f: FloorId, x: number, y: number) => void;
  reducedMotion: boolean;
}

export function MapPanel(p: MapPanelProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sch = useRef(new Schematic());
  const live = useRef(p);
  live.current = p;
  const hover = useRef<Pick | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean; pinch: number | null; zoom: number } | null>(null);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 45) return;
      last = now;
      const c = canvas.current;
      const snap = live.current.source.current();
      if (!c || !snap) return;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (w < 4 || h < 4) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const ctx = c.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const s = sch.current;
      s.layout(w, h);
      const o = live.current;
      s.render(ctx, snap.view, {
        floor: o.floor,
        selected: o.selected,
        hover: hover.current,
        targeting: o.targeting?.robot ?? null,
        time: now / 1000,
        reducedMotion: o.reducedMotion,
      });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const zoomBy = (k: number, ax?: number, ay?: number) => {
    const s = sch.current;
    const c = canvas.current!;
    s.setZoom(s.zoom * k, ax ?? c.clientWidth / 2, ay ?? c.clientHeight / 2);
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
  }, []);

  const v = p.view;
  return (
    <section className="panel map-panel" aria-label="Building schematic">
      <div className="panel-head">
        <h2>Schematic</h2>
        <Seg<"0" | "1">
          label="Floor"
          value={String(p.floor) as "0" | "1"}
          onChange={(f) => p.onFloor(Number(f) as FloorId)}
          options={[
            { value: "0", label: `L0 ${FLOOR_NAMES[0]}` },
            { value: "1", label: `B1 ${FLOOR_NAMES[1]}` },
          ]}
        />
      </div>
      <div className="map-wrap" ref={wrap}>
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Schematic of the ${FLOOR_NAMES[p.floor]} floor. Select doors, cameras, lights and robots. Controls for each are also in the control deck.`}
          style={{ cursor: p.targeting ? "crosshair" : tip ? "pointer" : "grab" }}
          onPointerDown={(e) => {
            const [x, y] = local(e);
            pointers.current.set(e.pointerId, { x, y });
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            const s = sch.current;
            if (pointers.current.size === 2) {
              const [a, b] = [...pointers.current.values()];
              if (drag.current) drag.current.pinch = Math.hypot(a.x - b.x, a.y - b.y);
              if (drag.current) drag.current.zoom = s.zoom;
              return;
            }
            drag.current = { x, y, px: s.panX, py: s.panY, moved: false, pinch: null, zoom: s.zoom };
          }}
          onPointerMove={(e) => {
            const [x, y] = local(e);
            const s = sch.current;
            if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x, y });
            const d = drag.current;
            if (d && pointers.current.size === 2 && d.pinch) {
              const [a, b] = [...pointers.current.values()];
              const dist = Math.hypot(a.x - b.x, a.y - b.y);
              s.setZoom(d.zoom * (dist / d.pinch), (a.x + b.x) / 2, (a.y + b.y) / 2);
              d.moved = true;
              return;
            }
            if (d && pointers.current.size === 1) {
              if (Math.hypot(x - d.x, y - d.y) > 5) d.moved = true;
              if (d.moved) {
                s.panX = d.px + (x - d.x);
                s.panY = d.py + (y - d.y);
              }
              return;
            }
            if (e.pointerType !== "mouse") return;
            const pk = s.hitTest(live.current.view, live.current.floor, x, y);
            hover.current = pk.kind === "tile" ? null : pk;
            setTip(pk.kind === "tile" ? null : { x, y, text: pickName(pk, live.current.view) });
          }}
          onPointerUp={(e) => {
            const [x, y] = local(e);
            pointers.current.delete(e.pointerId);
            const d = drag.current;
            if (pointers.current.size > 0) return;
            drag.current = null;
            if (!d || d.moved) return;
            const s = sch.current;
            if (p.targeting) {
              const [wx, wy] = s.toWorld(x, y);
              p.onTarget(p.floor, wx, wy);
              return;
            }
            const pk = s.hitTest(v, p.floor, x, y);
            p.onSelect(pk);
          }}
          onPointerCancel={(e) => {
            pointers.current.delete(e.pointerId);
            drag.current = null;
          }}
          onPointerLeave={() => {
            hover.current = null;
            setTip(null);
          }}
          onDoubleClick={(e) => {
            const [x, y] = local(e);
            const pk = sch.current.hitTest(v, p.floor, x, y);
            if (pk.kind !== "tile") p.onActivate(pk);
          }}
        />
        {tip && (
          <div className="map-tip" style={{ left: tip.x + 14, top: tip.y + 10 }}>
            {tip.text}
          </div>
        )}
        {p.targeting && (
          <div className="map-banner" role="status">
            {p.targeting.order === "block" ? "Pick where the robot should park and block" : "Pick a destination for the robot"} · Esc to
            cancel
          </div>
        )}
        <div className="map-legend" aria-hidden="true">
          <span>
            <i className="sw" style={{ background: DOOR_COLORS.open }} />
            Open
          </span>
          <span>
            <i className="sw" style={{ background: DOOR_COLORS.secure }} />
            Badge
          </span>
          <span>
            <i className="sw" style={{ background: DOOR_COLORS.lockdown }} />
            Lockdown
          </span>
          <span>
            <i className="sw" style={{ background: DOOR_COLORS.released }} />
            Released
          </span>
        </div>
        <div className="map-zoom">
          <Key size="sm" aria-label="Zoom in" onClick={() => zoomBy(1.3)}>
            +
          </Key>
          <Key size="sm" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.3)}>
            −
          </Key>
        </div>
      </div>
    </section>
  );
}
