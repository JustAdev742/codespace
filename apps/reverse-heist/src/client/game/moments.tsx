// The beats of a shift, called out as they happen: an intruder tagged, someone
// in custody, the vault door open, police at the kerb. Each is read off the
// difference between two views of the night, so the same callouts fire in
// single player and online, and a callout can never disagree with the desk.
//
// The banner is decoration over the monitors: the event log and the toast line
// already carry every one of these to assistive technology, so it is hidden
// from it and never takes a click.

import { useEffect, useRef, useState } from "react";
import type { OpView } from "../../sim/views";

export type MomentTone = "good" | "bad" | "warn" | "info";

export interface Moment {
  /** stable within a shift: the same beat is never called twice */
  key: string;
  tone: MomentTone;
  kicker: string;
  title: string;
  detail?: string;
  /** a beat a camera can show: the debrief keeps a still of it */
  shot?: "tag" | "custody" | "vault" | "police";
  /** who it is about, when it is about one person */
  actor?: string;
}

const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;

/** What happened between two views of the same shift, most important first. */
export function momentsBetween(prev: OpView | null, next: OpView): Moment[] {
  // the first view of a shift, a new shift, or the end of one: nothing to call
  if (!prev || next.t < prev.t || next.outcome || prev.title !== next.title) return [];
  const out: Moment[] = [];

  if (!prev.fire.active && next.fire.active) out.push({ key: "fire", tone: "bad", kicker: "Fire alarm", title: "Doors released" });
  if (prev.nvr.up && !next.nvr.up) out.push({ key: `nvr-down-${Math.round(next.t)}`, tone: "bad", kicker: "Recorder down", title: "All feeds lost" });
  if (!prev.nvr.up && next.nvr.up) out.push({ key: `nvr-up-${Math.round(next.t)}`, tone: "good", kicker: "Recorder", title: "Feeds restored" });

  const vault = (v: OpView) => v.doors.some((d) => d.vaultOpen);
  if (!vault(prev) && vault(next)) out.push({ key: "vault", tone: "bad", kicker: "Vault", title: "Vault door open", shot: "vault" });

  if (next.detainedCount > prev.detainedCount)
    out.push({
      key: `detained-${next.detainedCount}`,
      tone: "good",
      kicker: "Detained",
      title: next.detainedCount >= next.crewSize ? "Whole crew in custody" : `${next.detainedCount} of ${next.crewSize} in custody`,
      shot: "custody",
    });

  const known = new Set(prev.tracks.map((t) => t.id));
  for (const t of next.tracks) if (!known.has(t.id)) out.push({ key: `tag-${t.id}`, tone: "good", kicker: "Intruder tagged", title: t.label || "Target", shot: "tag", actor: t.id });

  if (!prev.police.arrived && next.police.arrived) out.push({ key: "police-here", tone: "info", kicker: "Police", title: "Units on site", shot: "police" });
  else if (!prev.police.called && next.police.called)
    out.push({ key: "police-called", tone: "info", kicker: next.police.verified ? "Police dispatched · verified call" : "Police dispatched", title: `ETA ${clock(next.police.arrivesIn)}` });

  for (const a of next.alarms) {
    const was = prev.alarms.find((x) => x.id === a.id);
    if (a.active && was && !was.active) out.push({ key: `alarm-${a.id}-${Math.round(next.t)}`, tone: "warn", kicker: "Alarm sounding", title: a.name });
  }

  for (const o of next.objectives) {
    const was = prev.objectives.find((x) => x.id === o.id);
    if (!was || was.state !== "pending" || o.state === "pending") continue;
    if (o.state === "done") out.push({ key: `obj-${o.id}`, tone: "good", kicker: "Objective complete", title: `+${o.xp} XP`, detail: o.text });
    else if (!o.optional) out.push({ key: `obj-${o.id}`, tone: "bad", kicker: "Objective failed", title: o.text });
  }

  // the crew working out that someone is against them, and what they do about it
  const was = prev.crew?.stance ?? "normal";
  const is = next.crew?.stance ?? "normal";
  if (was === "normal" && is === "burn") out.push({ key: `stance-burn-${Math.round(next.t)}`, tone: "bad", kicker: "The crew knows you are there", title: "Going loud" });
  if (was === "normal" && is === "ground") out.push({ key: `stance-ground-${Math.round(next.t)}`, tone: "warn", kicker: "The crew knows you are there", title: "Lying low" });

  const had = new Set(prev.conditions.map((c) => c.id));
  for (const c of next.conditions) {
    if (had.has(c.id)) continue;
    const cut = c.label.indexOf(":");
    out.push({ key: `cond-${c.id}-${Math.round(next.t)}`, tone: "info", kicker: "Tonight", title: cut > 0 ? c.label.slice(0, cut) : c.label, detail: cut > 0 ? c.label.slice(cut + 1).trim() : undefined });
  }
  return out;
}

/**
 * The camera to take a beat's still from: one the desk is watching that shows it (the person
 * tagged, an officer, the vault), the main monitor for choice, and failing that whatever the
 * main monitor is on.
 */
export function feedForMoment(m: Moment, v: OpView, cameraName: (id: string) => string): string | null {
  const viewing = v.op.viewing;
  if (!viewing.length) return null;
  const main = v.op.focus && viewing.includes(v.op.focus) ? v.op.focus : viewing[0];
  let shows: string[] = [];
  if (m.shot === "tag" && m.actor) shows = v.actors.find((a) => a.id === m.actor)?.feeds.filter((f) => viewing.includes(f)) ?? [];
  else if (m.shot === "custody" || m.shot === "police") shows = viewing.filter((f) => v.actors.some((a) => a.kind === "police" && a.feeds.includes(f)));
  else if (m.shot === "vault") shows = viewing.filter((f) => /vault|strongroom|escrow/i.test(cameraName(f)));
  return shows.includes(main) ? main : (shows[0] ?? main);
}

/** The desk's lighting, from what is going on in the building right now. */
export function deskMood(v: OpView): "alarm" | "breach" | "police" | "" {
  if (v.outcome) return "";
  if (v.fire.active || v.alarms.some((a) => a.active)) return "alarm";
  if (v.doors.some((d) => d.vaultOpen) || !v.nvr.up) return "breach";
  if (v.police.arrived) return "police";
  return "";
}

const HOLD_MS = 2700;
const HOLD_BUSY_MS = 1700;
const MAX_QUEUE = 4;

/** Shows the shift's beats one at a time over the monitors. */
export function MomentBanner({ view, paused, onMoment }: { view: OpView | null; paused: boolean; onMoment?: (m: Moment) => void }) {
  const prev = useRef<OpView | null>(null);
  const seen = useRef(new Set<string>());
  const queue = useRef<Moment[]>([]);
  /** the beat on screen, mirrored in a ref so taking the next one off the queue is done once, outside any state updater */
  const showing = useRef<Moment | null>(null);
  const [now, setNow] = useState<Moment | null>(null);
  const [left, setLeft] = useState(0);
  const advance = () => {
    showing.current = queue.current.shift() ?? null;
    setNow(showing.current);
    setLeft(queue.current.length);
  };

  useEffect(() => {
    if (!view) return;
    const before = prev.current;
    prev.current = view;
    // a new shift forgets the last one's beats
    if (before && (view.t < before.t || before.title !== view.title)) {
      seen.current.clear();
      queue.current = [];
      showing.current = null;
      setNow(null);
    }
    const fresh = momentsBetween(before, view).filter((m) => !seen.current.has(m.key));
    if (!fresh.length) return;
    for (const m of fresh) {
      seen.current.add(m.key);
      onMoment?.(m);
    }
    queue.current = [...queue.current, ...fresh].slice(-MAX_QUEUE);
    if (showing.current) setLeft(queue.current.length);
    else advance();
    // onMoment is the desk's own callback: a new one each render must not replay the view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  useEffect(() => {
    if (!now || paused) return;
    const id = window.setTimeout(advance, queue.current.length ? HOLD_BUSY_MS : HOLD_MS);
    return () => window.clearTimeout(id);
  }, [now, paused]);

  if (!now) return null;
  return (
    <div className="moment-layer" aria-hidden="true">
      <div key={now.key} className={`moment ${now.tone}`}>
        <span className="moment-kicker">{now.kicker}</span>
        <span className="moment-title">{now.title}</span>
        {left > 0 ? <span className="moment-more">+{left}</span> : <span />}
        {now.detail && <span className="moment-detail">{now.detail}</span>}
      </div>
    </div>
  );
}
