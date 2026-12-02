// The control deck: every building system, grouped the way a real security
// console groups them. Systems a mission does not include are shown locked.

import { useState, type ReactNode } from "react";
import { getMap } from "../../sim/map/build";
import type { OpCommand } from "../../sim/operator";
import { FLOOR_CODES, type DoorMode, type SystemId } from "../../sim/types";
import type { OpView } from "../../sim/views";
import type { Pick } from "../render/schematic";
import { Key, Led, Meter, Seg, fmtTime } from "../ui/common";
import { doorLed } from "./Inspector";

export type DeckTab = "doors" | "power" | "alarms" | "robots" | "comms" | "network";

const TABS: { id: DeckTab; label: string; systems: SystemId[] }[] = [
  { id: "doors", label: "Doors", systems: ["doors", "shutters", "elevator", "vaultlock"] },
  { id: "power", label: "Lights & Power", systems: ["lights", "power", "generator"] },
  { id: "alarms", label: "Alarms & Sensors", systems: ["alarms", "sensors", "vents", "fire"] },
  { id: "robots", label: "Robots", systems: ["robots"] },
  { id: "comms", label: "Police & Comms", systems: ["police", "comms"] },
  { id: "network", label: "Network & Badges", systems: ["network", "badges"] },
];

interface DeckProps {
  view: OpView;
  tab: DeckTab;
  onTab: (t: DeckTab) => void;
  act: (cmd: OpCommand) => void;
  selected: Pick | null;
  onSelect: (p: Pick) => void;
  onShow: (feed: string) => void;
  onTarget: (robot: string, order: "goto" | "block") => void;
}

function Locked({ what }: { what: string }) {
  return (
    <div className="locked-sys">
      <div>
        <Led color="off" />
        <p style={{ margin: "6px 0 0" }}>{what} not installed on this shift.</p>
      </div>
    </div>
  );
}

function Ctl({
  led,
  blink,
  name,
  sub,
  children,
  sel,
  onSelect,
}: {
  led: Parameters<typeof Led>[0]["color"];
  blink?: boolean;
  name: string;
  sub?: ReactNode;
  children?: ReactNode;
  sel?: boolean;
  onSelect?: () => void;
}) {
  return (
    <div className={`ctl${sel ? " sel" : ""}`}>
      <Led color={led} blink={blink} />
      <div className="nm">
        {onSelect ? (
          <button type="button" className="linkish" onClick={onSelect} title="Show on the schematic">
            {name}
          </button>
        ) : (
          name
        )}
        {sub && <small>{sub}</small>}
      </div>
      <div className="acts">{children}</div>
    </div>
  );
}

function DoorsTab({ v, act, selected, onSelect }: DeckProps & { v: OpView }) {
  const map = getMap();
  const has = (s: SystemId) => v.systems.includes(s);
  const [floor, setFloor] = useState<"all" | "0" | "1">("all");
  const doors = map.doors.filter((d) => floor === "all" || String(d.floor) === floor);
  return (
    <div className="scroll">
      <div className="deck-section" style={{ paddingBottom: 0 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <Seg<"all" | "0" | "1">
            label="Floor filter"
            value={floor}
            onChange={setFloor}
            options={[
              { value: "all", label: "All" },
              { value: "0", label: "L0" },
              { value: "1", label: "B1" },
            ]}
          />
          <span className="label">
            Lockdowns <span className={`readout ${v.res.lockUsed >= v.res.lockCap ? "t-red" : "t-amber"}`}>{v.res.lockUsed}</span>/{v.res.lockCap}
          </span>
          {has("elevator") && (
            <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <span className="label">Elevator</span>
              <Key size="sm" pressed={v.elevator.locked} onClick={() => act({ type: "elevator", locked: !v.elevator.locked })}>
                {v.elevator.locked ? "Out of service" : "In service"}
              </Key>
              <Key
                size="sm"
                variant={v.elevator.halted ? undefined : "danger"}
                pressed={v.elevator.halted}
                onClick={() => act({ type: "elevator", halted: !v.elevator.halted })}
                title="Emergency stop. Costs 1 override."
              >
                {v.elevator.halted ? "Release car" : "E-stop"}
              </Key>
            </span>
          )}
        </div>
      </div>
      {!has("doors") ? (
        <Locked what="Door control" />
      ) : (
        <div className="ctl-grid">
          {doors.map((d) => {
            const dv = v.doors[d.index];
            const st = doorLed(dv, d.def.kind);
            const isSel = selected?.kind === "door" && selected.id === d.id;
            let ctl: ReactNode;
            if (d.def.kind === "shutter") {
              ctl = has("shutters") ? (
                <Key
                  size="sm"
                  variant={dv.down ? undefined : "danger"}
                  sfx="shutter"
                  onClick={() => act({ type: "shutter", door: d.id, down: !dv.down })}
                  title={dv.down ? "Raise" : "Drop (1 override)"}
                >
                  {dv.down ? "Raise" : "Drop"}
                </Key>
              ) : (
                <span className="dim">locked</span>
              );
            } else if (d.def.kind === "vault") {
              ctl = has("vaultlock") ? (
                <Key size="sm" variant="danger" disabled={!dv.vaultOpen || dv.closing} onClick={() => act({ type: "vaultLock" })} title="1 override">
                  Time lock
                </Key>
              ) : (
                <span className="dim">time lock</span>
              );
            } else {
              ctl = (
                <Seg<DoorMode>
                  label={`${d.def.name} mode`}
                  value={dv.mode}
                  onChange={(m) => act({ type: "door", door: d.id, mode: m })}
                  options={[
                    { value: "open", label: "O", title: "Open", disabled: dv.forced },
                    { value: "secure", label: "B", title: "Badge", disabled: dv.forced },
                    { value: "lockdown", label: "L", title: "Lockdown", disabled: dv.forced },
                  ]}
                />
              );
            }
            return (
              <Ctl
                key={d.id}
                led={st.color}
                blink={dv.forced}
                name={d.def.name}
                sub={`${FLOOR_CODES[d.floor]} · ${st.text}`}
                sel={isSel}
                onSelect={() => onSelect({ kind: "door", id: d.id })}
              >
                {ctl}
              </Ctl>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PowerTab({ v, act, selected, onSelect }: DeckProps & { v: OpView }) {
  const map = getMap();
  const has = (s: SystemId) => v.systems.includes(s);
  const lights = map.lights.filter((l) => l.fixedLevel === null);
  return (
    <div className="scroll">
      <div className="deck-section">
        <h4>Power distribution</h4>
        <div className="ctl-grid" style={{ padding: 0 }}>
          {v.zones.map((z) => (
            <Ctl
              key={z.id}
              led={z.powered ? (z.grid ? "green" : "amber") : "red"}
              blink={z.brownout || z.restoring}
              name={`${z.id} ${z.name}`}
              sub={z.brownout ? "Brownout" : z.restoring ? "Restoring…" : z.grid ? "Mains" : z.powered ? "Generator" : "Dead"}
            >
              {has("power") ? (
                <Key
                  size="sm"
                  disabled={z.restoring}
                  variant={z.grid ? "danger" : "primary"}
                  sfx="relay"
                  onClick={() => act({ type: "power", zone: z.id, on: !z.grid })}
                  title={z.grid ? "Cut mains. Mag-locks in the zone release!" : "Reset the breaker"}
                >
                  {z.grid ? "Cut" : "Restore"}
                </Key>
              ) : (
                <span className="dim">locked</span>
              )}
            </Ctl>
          ))}
        </div>
        {has("generator") && (
          <div className="ctl" style={{ gridTemplateColumns: "10px 1fr auto" }}>
            <Led color={v.gen.state === "running" ? "green" : v.gen.state === "starting" ? "amber" : "off"} blink={v.gen.state === "starting"} />
            <div className="nm">
              Backup generator
              <small>
                {v.gen.state} · fuel {Math.round(v.gen.fuel)}%
              </small>
              <Meter value={v.gen.fuel / 100} label="Generator fuel" />
            </div>
            <Key size="sm" sfx="relay" onClick={() => act({ type: "generator", on: v.gen.state === "off" })}>
              {v.gen.state === "off" ? "Start" : "Stop"}
            </Key>
          </div>
        )}
      </div>
      <div className="deck-section">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h4>Lighting</h4>
          <Key size="sm" pressed={v.emergencyLights} onClick={() => act({ type: "emergencyLights", on: !v.emergencyLights })} title="Battery emergency lighting in every corridor">
            Emergency lights {v.emergencyLights ? "on" : "off"}
          </Key>
        </div>
        <div className="ctl-grid" style={{ padding: 0 }}>
          {lights.map((l) => {
            const on = v.lightOn[l.index];
            const isSel = selected?.kind === "light" && selected.id === l.id;
            return (
              <Ctl
                key={l.id}
                led={on && v.lights[l.index] > 0.05 ? "amber" : "off"}
                blink={v.flicker[l.index]}
                name={l.name}
                sub={`${FLOOR_CODES[l.floor]} · ${Math.round(v.lights[l.index] * 100)}%`}
                sel={isSel}
                onSelect={() => onSelect({ kind: "light", id: l.id })}
              >
                <Key size="sm" pressed={on} sfx="click" onClick={() => act({ type: "light", light: l.id, on: !on })}>
                  {on ? "On" : "Off"}
                </Key>
                <Key size="sm" variant="ghost" onClick={() => act({ type: "flicker", light: l.id })} title="Strobe">
                  ⚡
                </Key>
              </Ctl>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function AlarmsTab({ v, act, onSelect }: DeckProps & { v: OpView }) {
  const has = (s: SystemId) => v.systems.includes(s);
  return (
    <div className="scroll">
      {has("fire") && (
        <div className="deck-section">
          <h4>Fire panel</h4>
          <div className="ctl">
            <Led color={v.fire.active ? "red" : "green"} blink={v.fire.active} />
            <div className="nm">
              {v.fire.active ? "FIRE ALARM ACTIVE" : "Normal"}
              <small>
                {v.fire.active
                  ? `All mag-locks released by fire code · ${fmtTime(v.fire.left)} left${v.fire.canOverride ? "" : " · verifying…"}`
                  : "A fire alarm releases every mag-lock and lifts shutters."}
              </small>
            </div>
            <Key size="sm" variant="danger" disabled={!v.fire.canOverride} onClick={() => act({ type: "fireOverride" })} title="1 override">
              Override
            </Key>
          </div>
        </div>
      )}
      <div className="deck-section">
        <h4>Zone sirens</h4>
        {!has("alarms") ? (
          <Locked what="Zone alarms" />
        ) : (
          <div className="ctl-grid" style={{ padding: 0 }}>
            {v.alarms.map((a) => (
              <Ctl
                key={a.id}
                led={a.active ? "red" : a.readyIn > 0 ? "amber" : "green"}
                blink={a.active}
                name={a.name}
                sub={a.active ? "Sounding" : a.readyIn > 0 ? `Cooling ${Math.ceil(a.readyIn)} s` : "Ready"}
              >
                <Key size="sm" variant="danger" disabled={a.active || a.readyIn > 0} onClick={() => act({ type: "alarm", zone: a.id })}>
                  Sound
                </Key>
              </Ctl>
            ))}
          </div>
        )}
      </div>
      {has("sensors") && (
        <div className="deck-section">
          <h4>Motion sensors</h4>
          <div className="ctl-grid" style={{ padding: 0 }}>
            {v.sensors.map((s) => (
              <Ctl key={s.id} led={s.armed ? "green" : "off"} name={s.room} sub={s.armed ? "Armed" : "Disarmed"} onSelect={() => onSelect({ kind: "sensor", id: s.id })}>
                <Key size="sm" pressed={s.armed} sfx="click" onClick={() => act({ type: "sensor", sensor: s.id, armed: !s.armed })}>
                  {s.armed ? "Armed" : "Arm"}
                </Key>
              </Ctl>
            ))}
          </div>
        </div>
      )}
      {has("vents") && (
        <div className="deck-section">
          <h4>Vent dampers</h4>
          <div className="ctl-grid" style={{ padding: 0 }}>
            {v.vents.map((vt) => (
              <Ctl key={vt.id} led={vt.open ? "amber" : "green"} name={vt.name} sub={vt.open ? "Open" : "Sealed"} onSelect={() => onSelect({ kind: "vent", id: vt.id })}>
                <Key size="sm" sfx="relay" onClick={() => act({ type: "vent", vent: vt.id, open: !vt.open })}>
                  {vt.open ? "Seal" : "Open"}
                </Key>
              </Ctl>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function RobotsTab({ v, act, onSelect, onShow, onTarget }: DeckProps & { v: OpView }) {
  if (!v.systems.includes("robots")) return <Locked what="Robot control" />;
  return (
    <div className="scroll">
      <div className="ctl-grid">
        {v.robots.map((r) => {
          const live = r.status === "active";
          return (
            <div key={r.id} className="ctl" style={{ gridTemplateColumns: "10px 1fr", alignItems: "start" }}>
              <Led color={!live ? "red" : r.order === "block" ? "amber" : "green"} />
              <div className="nm" style={{ whiteSpace: "normal" }}>
                <button type="button" className="linkish" onClick={() => onSelect({ kind: "robot", id: r.id })}>
                  {r.name}
                </button>
                <small>
                  {live ? r.order : "offline"} · {FLOOR_CODES[r.f]} · battery {r.battery}%
                </small>
                <div className="row" style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
                  <Key size="sm" disabled={!live} onClick={() => onTarget(r.id, "goto")}>
                    Send…
                  </Key>
                  <Key size="sm" disabled={!live} onClick={() => onTarget(r.id, "block")}>
                    Block…
                  </Key>
                  <Key size="sm" disabled={!live} onClick={() => act({ type: "robot", robot: r.id, order: "horn" })}>
                    Horn
                  </Key>
                  <Key size="sm" disabled={!live} onClick={() => act({ type: "robot", robot: r.id, order: "dock" })}>
                    Dock
                  </Key>
                  <Key size="sm" variant="primary" disabled={!live} onClick={() => onShow(r.id)}>
                    Cam
                  </Key>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CommsTab({ v, act }: DeckProps & { v: OpView }) {
  const has = (s: SystemId) => v.systems.includes(s);
  const tagged = v.tracks.length + v.detainedCount;
  const line = v.comms.phone || v.comms.radio === "online";
  return (
    <div className="scroll">
      <div className="deck-section">
        <h4>Police dispatch</h4>
        <div className="ctl" style={{ minHeight: 56 }}>
          <Led color={v.police.arrived ? "blue" : v.police.called ? "blue" : "off"} blink={v.police.called && !v.police.arrived} />
          <div className="nm" style={{ whiteSpace: "normal" }}>
            {v.police.arrived
              ? "Police on site"
              : v.police.called
                ? `${v.police.verified ? "Verified" : "Unverified"} call · ETA ${fmtTime(v.police.arrivesIn)}`
                : "Not called"}
            <small>
              {v.police.called
                ? v.police.target
                  ? `Directed to ${FLOOR_CODES[v.police.target.f]} ${Math.round(v.police.target.x)},${Math.round(v.police.target.y)}. Select a track or a spot on the map to redirect.`
                  : "Select a track or map spot to direct them."
                : tagged > 0
                  ? `${tagged} intruder${tagged > 1 ? "s" : ""} tagged: the call will be verified (faster response).`
                  : "No intruder tagged yet: an unverified call is answered half as fast."}
            </small>
          </div>
          {has("police") && !v.police.called && (
            <Key variant="danger" disabled={!line} onClick={() => act({ type: "police" })} title="Call the police (P)">
              Call police
            </Key>
          )}
        </div>
      </div>
      {has("comms") && (
        <div className="deck-section">
          <h4>Communications</h4>
          <div className="ctl-grid" style={{ padding: 0 }}>
            <Ctl led={v.comms.phone ? "green" : "red"} name="Phone line" sub={v.comms.phone ? "Dial tone" : "Dead: line cut or faulty"} />
            <Ctl
              led={v.comms.radio === "online" ? "green" : v.comms.radio === "starting" ? "amber" : "off"}
              blink={v.comms.radio === "starting"}
              name="Backup radio"
              sub={v.comms.radio === "starting" ? `Warming up ${Math.ceil(v.comms.radioIn)} s` : v.comms.radio}
            >
              <Key size="sm" disabled={v.comms.radio !== "standby"} onClick={() => act({ type: "radio" })}>
                Power up
              </Key>
            </Ctl>
            <Ctl
              led={v.comms.jamming > 0 ? "violet" : v.loadout.jammer ? "green" : "off"}
              blink={v.comms.jamming > 0}
              name="Crew radio jammer"
              sub={
                !v.loadout.jammer
                  ? "Unlocks in the campaign"
                  : v.comms.jamming > 0
                    ? `Jamming ${Math.ceil(v.comms.jamming)} s`
                    : v.comms.jamReadyIn > 0
                      ? `Recharging ${Math.ceil(v.comms.jamReadyIn)} s`
                      : "Ready · 1 override"
              }
            >
              <Key size="sm" variant="danger" disabled={!v.loadout.jammer || v.comms.jamReadyIn > 0 || v.comms.jamming > 0} onClick={() => act({ type: "jam" })}>
                Jam
              </Key>
            </Ctl>
          </div>
        </div>
      )}
      {!has("police") && !has("comms") && <Locked what="Dispatch" />}
    </div>
  );
}

function NetworkTab({ v, act }: DeckProps & { v: OpView }) {
  const has = (s: SystemId) => v.systems.includes(s);
  if (!has("network") && !has("badges")) return <Locked what="Network and badge control" />;
  return (
    <div className="scroll">
      {has("network") && (
        <div className="deck-section">
          <h4>CCTV recorder</h4>
          <div className="ctl">
            <Led color={v.nvr.rebooting ? "amber" : v.nvr.up ? (v.nvr.upsLeft !== null ? "amber" : "green") : "red"} blink={v.nvr.rebooting || v.nvr.upsLeft !== null} />
            <div className="nm" style={{ whiteSpace: "normal" }}>
              {v.nvr.rebooting ? "Rebooting: every feed is down" : v.nvr.up ? "Recording" : "Recorder down"}
              <small>
                {v.nvr.upsLeft !== null
                  ? `On UPS battery: ${Math.ceil(v.nvr.upsLeft)} s left`
                  : "Rebooting the recorder clears any looped feeds, but blacks out every camera for a few seconds."}
              </small>
            </div>
            <Key size="sm" disabled={v.nvr.rebooting} onClick={() => act({ type: "nvrReboot" })}>
              Reboot NVR
            </Key>
          </div>
        </div>
      )}
      {has("badges") && (
        <div className="deck-section">
          <h4>Badge access</h4>
          <div className="ctl-grid" style={{ padding: 0 }}>
            {v.badges.map((b) => (
              <Ctl
                key={b.id}
                led={b.revoked ? "red" : b.lastDoor && v.t - b.lastAt < 60 ? "amber" : "green"}
                name={`${b.id} ${b.owner}`}
                sub={b.revoked ? "Revoked" : b.lastDoor ? `${b.lastDoor} · ${fmtTime(v.t - b.lastAt)} ago` : b.title}
              >
                <Key size="sm" variant={b.revoked ? undefined : "danger"} onClick={() => act({ type: "badge", badge: b.id, revoked: !b.revoked })}>
                  {b.revoked ? "Restore" : "Revoke"}
                </Key>
              </Ctl>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ControlDeck(p: DeckProps) {
  const v = p.view;
  const avail = (t: (typeof TABS)[number]) => t.systems.some((s) => v.systems.includes(s));
  const alerts: Partial<Record<DeckTab, boolean>> = {
    alarms: v.fire.active,
    comms: !v.comms.phone && v.comms.radio !== "online" && v.systems.includes("comms"),
    network: !v.nvr.up || v.nvr.upsLeft !== null,
    power: v.zones.some((z) => !z.powered || z.brownout),
    doors: v.doors.some((d) => d.forced || d.released),
  };
  return (
    <section className="panel ctl-col" aria-label="Control deck">
      <div className="panel-head" style={{ paddingBottom: 0, borderBottom: "1px solid var(--line-soft)" }}>
        <div className="tabs" role="tablist" aria-label="Systems">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={p.tab === t.id}
              aria-controls={`deck-${t.id}`}
              onClick={() => p.onTab(t.id)}
              className={avail(t) ? undefined : "na"}
              title={avail(t) ? undefined : "Not installed on this shift"}
            >
              {alerts[t.id] && <Led color="red" blink />}
              {t.label}
              {!avail(t) && <span className="sr-only"> (not installed)</span>}
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" id={`deck-${p.tab}`} aria-labelledby={`tab-${p.tab}`} className="deck-panel">
        {p.tab === "doors" && <DoorsTab {...p} v={v} />}
        {p.tab === "power" && <PowerTab {...p} v={v} />}
        {p.tab === "alarms" && <AlarmsTab {...p} v={v} />}
        {p.tab === "robots" && <RobotsTab {...p} v={v} />}
        {p.tab === "comms" && <CommsTab {...p} v={v} />}
        {p.tab === "network" && <NetworkTab {...p} v={v} />}
      </div>
    </section>
  );
}
