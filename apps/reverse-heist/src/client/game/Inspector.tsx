// Contextual controls for whatever is selected on the map.

import type { ReactNode } from "react";
import { getMap } from "../../sim/map/build";
import type { OpCommand } from "../../sim/operator";
import { FLOOR_CODES, type DoorMode } from "../../sim/types";
import type { OpView } from "../../sim/views";
import type { Pick } from "../render/schematic";
import { Key, Led, Meter, Seg, fmtTime, type LedColor } from "../ui/common";
import { pickName } from "./names";

export interface InspectorProps {
  view: OpView;
  selected: Pick | null;
  act: (cmd: OpCommand) => void;
  onShow: (feed: string) => void;
  onAddToWall: (feed: string) => void;
  onTarget: (robot: string, order: "goto" | "block") => void;
  onClear: () => void;
  /** the intruder the main monitor is following, if any */
  following: string | null;
  onFollow: (id: string | null) => void;
}

export function doorLed(d: OpView["doors"][number], kind: string): { color: LedColor; text: string } {
  if (d.forced) return { color: "red", text: "Forced" };
  if (d.released) return { color: "violet", text: "Released" };
  if (!d.powered) return { color: "off", text: "No power" };
  if (kind === "shutter") return d.down ? { color: "red", text: d.moving ? "Dropping" : "Down" } : { color: "green", text: d.moving ? "Rising" : "Up" };
  if (kind === "vault") return d.vaultOpen ? { color: "red", text: d.closing ? "Time lock engaging" : "Open" } : { color: "green", text: "Sealed" };
  if (d.mode === "lockdown") return { color: "red", text: d.open ? "Lockdown (held open)" : "Lockdown" };
  if (d.mode === "secure") return { color: "amber", text: d.open ? "Badge (open)" : "Badge only" };
  return { color: "green", text: d.open ? "Open" : "Unlocked" };
}

function DoorControls({ v, id, act }: { v: OpView; id: string; act: InspectorProps["act"] }) {
  const map = getMap();
  const d = map.doorById.get(id)!;
  const dv = v.doors[d.index];
  const kind = d.def.kind;
  const st = doorLed(dv, kind);
  const has = (s: string) => v.systems.includes(s as never);
  return (
    <>
      <p className="hint">
        <Led color={st.color} /> {st.text} · {FLOOR_CODES[d.floor]} · {kind === "exterior" ? "exterior door" : kind}
      </p>
      <div className="row">
        {kind === "shutter" ? (
          has("shutters") ? (
            <>
              <Key size="sm" variant="danger" disabled={dv.down} onClick={() => act({ type: "shutter", door: id, down: true })} sfx="shutter">
                Drop shutter (1 override)
              </Key>
              <Key size="sm" disabled={!dv.down} onClick={() => act({ type: "shutter", door: id, down: false })}>
                Raise
              </Key>
            </>
          ) : (
            <span className="hint">Shutter controls are not available on this shift.</span>
          )
        ) : kind === "vault" ? (
          has("vaultlock") ? (
            <Key size="sm" variant="danger" disabled={!dv.vaultOpen || dv.closing} onClick={() => act({ type: "vaultLock" })}>
              Engage time lock (1 override)
            </Key>
          ) : (
            <span className="hint">The vault is on its own time lock. You cannot drive it tonight.</span>
          )
        ) : (
          <Seg<DoorMode>
            label={`${d.def.name} lock mode`}
            value={dv.mode}
            onChange={(m) => act({ type: "door", door: id, mode: m })}
            options={[
              { value: "open", label: "Open", disabled: dv.forced },
              { value: "secure", label: "Badge", disabled: dv.forced },
              { value: "lockdown", label: "Lockdown", disabled: dv.forced, title: "No badge opens it. Uses mag-lock capacity." },
            ]}
          />
        )}
      </div>
    </>
  );
}

export function Inspector(p: InspectorProps) {
  const v = p.view;
  const sel = p.selected;
  const map = getMap();
  if (!sel || sel.kind === "tile") {
    return (
      <section className="panel inspector" aria-label="Inspector">
        <h3>Nothing selected</h3>
        <p className="hint">Select a door, camera, light, robot or tracked intruder on the schematic. Double-click a camera to put it on the main monitor.</p>
        {sel && sel.kind === "tile" && v.police.called && v.systems.includes("police") && (
          <div className="row">
            <Key size="sm" onClick={() => p.act({ type: "policeTarget", f: sel.f, x: sel.x, y: sel.y })}>
              Direct police here
            </Key>
          </div>
        )}
      </section>
    );
  }
  let body: ReactNode = null;
  switch (sel.kind) {
    case "door":
      body = <DoorControls v={v} id={sel.id} act={p.act} />;
      break;
    case "cam": {
      const c = map.cameraById.get(sel.id)!;
      const cv = v.cams[c.index];
      body = (
        <>
          <p className="hint">
            <Led color={cv.status === "ok" ? "green" : cv.status === "interference" ? "amber" : "red"} /> {cv.status === "ok" ? "Live" : cv.status} ·{" "}
            {c.def.ptz ? "pan-tilt" : "fixed"} · {c.def.range} m range{v.op.viewing.includes(c.id) ? " · on the wall" : ""}
          </p>
          <div className="row">
            <Key size="sm" variant="primary" onClick={() => p.onShow(c.id)}>
              Main monitor
            </Key>
            <Key size="sm" onClick={() => p.onAddToWall(c.id)} disabled={v.op.viewing.includes(c.id)}>
              Add to wall
            </Key>
            <Key size="sm" disabled={cv.status === "rebooting" || v.res.maintenance <= 0} onClick={() => p.act({ type: "reboot", cam: c.id })}>
              Reboot ({v.res.maintenance})
            </Key>
          </div>
        </>
      );
      break;
    }
    case "light": {
      const l = map.lightById.get(sel.id)!;
      const on = v.lightOn[l.index];
      const powered = l.zone ? v.zones.find((z) => z.id === l.zone)?.powered : true;
      body = (
        <>
          <p className="hint">
            <Led color={!powered ? "off" : on ? "amber" : "off"} /> {!powered ? "No power" : on ? "On" : "Off"} · level {Math.round(v.lights[l.index] * 100)}%
            {v.flicker[l.index] ? " · strobing" : ""}
          </p>
          <div className="row">
            <Seg<"on" | "off">
              label={`${l.name} lights`}
              value={on ? "on" : "off"}
              onChange={(x) => p.act({ type: "light", light: l.id, on: x === "on" })}
              options={[
                { value: "on", label: "On" },
                { value: "off", label: "Off" },
              ]}
            />
            <Key size="sm" onClick={() => p.act({ type: "flicker", light: l.id })} title="Strobe the lights: disorients and spoils night vision">
              Strobe
            </Key>
          </div>
        </>
      );
      break;
    }
    case "robot": {
      const r = v.robots.find((x) => x.id === sel.id);
      if (!r) break;
      const live = r.status === "active";
      body = (
        <>
          <p className="hint">
            <Led color={!live ? "red" : r.order === "block" ? "amber" : "green"} /> {live ? r.order : "offline"} · {FLOOR_CODES[r.f]} · battery {r.battery}%
          </p>
          <Meter value={r.battery / 100} label="Battery" color={r.battery < 25 ? "var(--red)" : undefined} />
          <div className="row">
            <Key size="sm" disabled={!live} onClick={() => p.onTarget(r.id, "goto")}>
              Send to…
            </Key>
            <Key size="sm" disabled={!live} onClick={() => p.onTarget(r.id, "block")} title="Park in a doorway or corridor to block it">
              Block…
            </Key>
            <Key size="sm" disabled={!live} onClick={() => p.act({ type: "robot", robot: r.id, order: "horn" })}>
              Horn
            </Key>
            <Key size="sm" disabled={!live} onClick={() => p.act({ type: "robot", robot: r.id, order: "patrol" })}>
              Patrol
            </Key>
            <Key size="sm" disabled={!live} onClick={() => p.act({ type: "robot", robot: r.id, order: "dock" })}>
              Dock
            </Key>
            <Key size="sm" variant="primary" disabled={!live} onClick={() => p.onShow(r.id)}>
              Camera
            </Key>
          </div>
        </>
      );
      break;
    }
    case "track": {
      const t = v.tracks.find((x) => x.id === sel.id);
      if (!t) {
        body = <p className="hint">Track lost.</p>;
        break;
      }
      body = (
        <>
          <p className="hint">
            <Led color={t.live ? "red" : "amber"} blink={t.live} /> {t.live ? "In view now" : `Last seen ${fmtTime(v.t - t.at)} ago`} · {FLOOR_CODES[t.f]}
          </p>
          <div className="row">
            <Key
              size="sm"
              variant="primary"
              pressed={p.following === t.id}
              onClick={() => p.onFollow(p.following === t.id ? null : t.id)}
              title="Keep them on the main monitor, cutting from camera to camera as they move"
            >
              {p.following === t.id ? "Following" : "Follow"}
            </Key>
            {v.systems.includes("police") && (
              <Key size="sm" disabled={!v.police.called} onClick={() => p.act({ type: "policeTarget", f: t.f, x: t.x, y: t.y })}>
                Direct police here
              </Key>
            )}
            <Key size="sm" variant="ghost" onClick={() => p.act({ type: "untag", actor: t.id })}>
              Untag
            </Key>
          </div>
        </>
      );
      break;
    }
    case "sensor": {
      const s = v.sensors.find((x) => x.id === sel.id);
      if (!s) break;
      body = (
        <>
          <p className="hint">
            <Led color={s.armed ? "green" : "off"} /> {s.armed ? "Armed" : "Disarmed"}. Armed sensors log motion in {s.room} even with no camera on it.
          </p>
          <div className="row">
            <Key size="sm" disabled={!v.systems.includes("sensors")} onClick={() => p.act({ type: "sensor", sensor: s.id, armed: !s.armed })}>
              {s.armed ? "Disarm" : "Arm"}
            </Key>
          </div>
        </>
      );
      break;
    }
    case "vent": {
      const vt = v.vents.find((x) => x.id === sel.id);
      if (!vt) break;
      body = (
        <>
          <p className="hint">
            <Led color={vt.open ? "amber" : "green"} /> Damper {vt.open ? "open: the duct is passable" : "closed: the duct is sealed"}
          </p>
          <div className="row">
            <Key size="sm" disabled={!v.systems.includes("vents")} onClick={() => p.act({ type: "vent", vent: vt.id, open: !vt.open })}>
              {vt.open ? "Close damper" : "Open damper"}
            </Key>
          </div>
        </>
      );
      break;
    }
  }
  return (
    <section className="panel inspector" aria-label="Inspector">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <h3>{pickName(sel, v)}</h3>
        <Key size="sm" variant="ghost" onClick={p.onClear} aria-label="Clear selection" sfx="click">
          ✕
        </Key>
      </div>
      {body}
    </section>
  );
}
