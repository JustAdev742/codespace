// A small static blueprint of a building: walls, rooms tinted by how much they
// matter, the way in and the target. Drawn once on a canvas; decorative.

import { useEffect, useRef } from "react";
import { getMap } from "../../sim/map/build";
import { wallSegments } from "../render/schematic";
import type { FloorId } from "../../sim/types";

const W = 520;
const H = 310;

export function PlanThumb({ mapId, className = "plan-thumb" }: { mapId: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const map = getMap(mapId);
    // the floor that holds what the crew is after
    const loot = map.interacts.find((x) => x.kind === "loot");
    const f: FloorId = loot ? loot.floor : 0;
    const pad = 10;
    const S = Math.min((W - pad * 2) / map.W, (H - pad * 2) / map.H);
    const ox = (W - map.W * S) / 2;
    const oy = (H - map.H * S) / 2;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#0e1214";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(232,226,208,0.05)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= map.W; x += 4) {
      ctx.moveTo(ox + x * S, oy);
      ctx.lineTo(ox + x * S, oy + map.H * S);
    }
    for (let y = 0; y <= map.H; y += 4) {
      ctx.moveTo(ox, oy + y * S);
      ctx.lineTo(ox + map.W * S, oy + y * S);
    }
    ctx.stroke();
    for (const r of map.rooms) {
      if (r.floor !== f) continue;
      const [x0, y0, x1, y1] = r.def.rect;
      const lv = r.def.level;
      ctx.fillStyle = lv >= 3 ? "rgba(255,181,71,0.2)" : lv === 2 ? "rgba(255,181,71,0.1)" : `rgba(232,226,208,${0.035 + lv * 0.02})`;
      ctx.fillRect(ox + x0 * S, oy + y0 * S, (x1 - x0 + 1) * S, (y1 - y0 + 1) * S);
    }
    ctx.strokeStyle = "rgba(232,226,208,0.78)";
    ctx.lineWidth = Math.max(1.4, S * 0.2);
    ctx.lineCap = "square";
    ctx.beginPath();
    for (const s of wallSegments(map, f)) {
      ctx.moveTo(ox + s.x0 * S, oy + s.y0 * S);
      ctx.lineTo(ox + s.x1 * S, oy + s.y1 * S);
    }
    ctx.stroke();
    // doors that lead in from outside
    ctx.fillStyle = "#ffb547";
    for (const e of map.entries) {
      if (e.floor !== f) continue;
      const d = map.doorById.get(e.door);
      if (d) ctx.fillRect(ox + d.cx * S - S * 0.9, oy + d.cy * S - S * 0.9, S * 1.8, S * 1.8);
    }
    if (loot) {
      ctx.strokeStyle = "#ffb547";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(ox + loot.cx * S, oy + loot.cy * S, S * 1.6, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [mapId]);
  return <canvas ref={ref} className={className} width={W} height={H} aria-hidden="true" />;
}

/** A row of five small blocks, `n` of them filled: a rating drawn with shapes, not glyphs, so it has no text to fail contrast. */
export function Pips({ n, of = 5, label }: { n: number; of?: number; label: string }) {
  return (
    <span className="pips-n" role="img" aria-label={`${label} ${n} of ${of}`}>
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={i < n ? "on" : ""} />
      ))}
    </span>
  );
}
