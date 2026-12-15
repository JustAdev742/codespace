// The title screen: the building's cameras fill the screen with a live heist,
// and over them the game's name and the way into every mode. Everything that moves is subtle and switches off
// with the reduced-motion setting.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { MISSIONS } from "../../sim/missions";
import { MAP_LIST } from "../../sim/maps";
import { dailyFor, msToNextDaily, utcDate } from "../../sim/daily";
import { liveStreak, readDaily } from "../lib/daily";
import { AttractMonitor, pickBuilding } from "./AttractMonitor";
import { AccountChip } from "../account/AccountChip";
import { NewsPanel } from "../account/NewsPanel";
import { levelOf, missionUnlocked } from "../lib/store";
import { COMMENDATIONS } from "../lib/commendations";
import { useSave } from "../lib/useSave";
import { audio } from "../lib/audio";
import { Meter } from "../ui/common";
import "./front.css";

export type MenuTarget = "campaign" | "quickplay" | "endless" | "multiplayer" | "record" | "leaderboard" | "howto" | "settings" | "account";

interface Item {
  id: string;
  title: string;
  sub: string;
  extra?: string;
  /** what choosing it does; a plain screen change when left out */
  run?: () => void;
  locked?: boolean;
}

const untilNext = (ms: number) => {
  const m = Math.ceil(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

export function Menu({ go, onNight, onDaily }: { go: (t: MenuTarget) => void; onNight: (missionId: string, straightIn: boolean) => void; onDaily: () => void }) {
  const save = useSave();
  const lv = levelOf(save.profile.xp);
  // a different building behind the title each visit
  const building = useMemo(() => pickBuilding(), []);
  const nav = useRef<HTMLElement>(null);

  const done = Object.values(save.campaign).filter((m) => m.completed).length;
  const buildings = new Set(MISSIONS.map((m) => m.mapId ?? "meridian")).size;
  const next = MISSIONS.find((m) => missionUnlocked(save, m.index) && !save.campaign[m.id]?.completed);
  // one obvious thing to do next: a first shift for someone new, the next night for someone
  // part-way through, and after that today's Daily Shift carries the top of the list
  const fresh = done === 0 && save.profile.matches === 0;
  const lead: Item = fresh
    ? { id: "first", title: "Start your first shift", sub: "Two people at the front doors. You learn the desk as you go: about six minutes.", run: () => onNight(MISSIONS[0].id, true) }
    : next
      ? { id: "continue", title: "Continue", sub: `Night ${next.index + 1}: ${next.title}.`, extra: `${done}/${MISSIONS.length}`, run: () => onNight(next.id, false) }
      : { id: "replay", title: "Every night cleared", sub: "Replay any night for a better rating.", extra: `${done}/${MISSIONS.length}`, run: () => go("campaign") };

  // today's night, the same for everyone; the clock is read once a minute for the countdown
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const today = dailyFor(utcDate(now));
  const record = useMemo(() => readDaily(), []);
  const mine = record.results[today.date];
  const streak = liveStreak(record, today.date);
  const where = MAP_LIST.find((m) => m.id === today.settings.mapId)?.name ?? "";
  const daily: Item = {
    id: "daily",
    title: "Daily Shift",
    sub: fresh
      ? "One night a day, the same for everyone. Opens after your first shift."
      : mine
        ? `Done today: ${mine.rating}, ${mine.score} points. A new night in ${untilNext(msToNextDaily(now))}.`
        : `Today: ${where}, ${today.settings.crewSize} intruders. The same night for everyone.`,
    extra: streak > 1 ? `${streak}-day streak` : `#${today.number}`,
    run: onDaily,
    locked: fresh,
  };

  const play: Item[] = [
    { id: "campaign", title: "Campaign", sub: `All ${MISSIONS.length} nights${buildings > 1 ? ` in ${buildings} buildings` : ""}: pick any you have unlocked.` },
    { id: "quickplay", title: "Quick Play", sub: "One night in any building, with the rules you choose." },
    { id: "endless", title: "Endless Night", sub: "Every night a bigger crew that remembers how you play.", extra: save.endless.best ? `Best ${save.endless.best}` : undefined },
    { id: "multiplayer", title: "Multiplayer", sub: "Operator against a human crew, on any device." },
  ];
  const desk: Item[] = [
    { id: "record", title: "Service record", sub: "Rank, career totals, commendations.", extra: `${Object.keys(save.commendations).length}/${COMMENDATIONS.length}` },
    { id: "leaderboard", title: "Leaderboards", sub: "How your shifts rank." },
    { id: "howto", title: "Operator manual", sub: "The building, the crew, the controls." },
    { id: "settings", title: "Settings", sub: "Sound, display, save data." },
    // a page of its own beside the game, so the video can be saved or shared
    { id: "trailer", title: "The trailer", sub: "Real nights, as the cameras saw them. Watch it or download it.", run: () => window.location.assign(`${import.meta.env.BASE_URL}trailer/`) },
  ];

  // arrow keys move between the modes; Tab and Enter work as usual
  const onKey = (e: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const els = [...(nav.current?.querySelectorAll<HTMLElement>(".menu-item") ?? [])];
    if (!els.length) return;
    const at = els.indexOf(document.activeElement as HTMLElement);
    let to = at;
    if (e.key === "Home") to = 0;
    else if (e.key === "End") to = els.length - 1;
    else if (e.key === "ArrowDown" || e.key === "ArrowRight") to = at < 0 ? 0 : Math.min(els.length - 1, at + 1);
    else to = at < 0 ? els.length - 1 : Math.max(0, at - 1);
    if (to === at && at >= 0) return;
    e.preventDefault();
    els[to].focus();
  };

  const row = (it: Item, i: number, kind: "lead" | "main" | "mode" | "compact") => (
    <button
      key={it.id}
      type="button"
      className={`menu-item ${kind} reveal`}
      style={{ ["--i" as string]: i + 3 }}
      disabled={it.locked}
      onClick={() => {
        audio.unlock();
        audio.play("key");
        if (it.run) it.run();
        else go(it.id as MenuTarget);
      }}
    >
      <span className="num" aria-hidden="true">
        {String(i + 1).padStart(2, "0")}
      </span>
      <span className="body">
        <strong>{it.title}</strong>
        <span className="sub">{it.sub}</span>
      </span>
      {it.extra ? <span className="chip">{it.extra}</span> : <span />}
      <span className="go" aria-hidden="true">
        →
      </span>
    </button>
  );

  return (
    <main className="screen title">
      {/* the building's cameras are the backdrop: a crew working it live, behind everything */}
      <div className="title-feed" aria-hidden="true">
        <AttractMonitor crt={save.settings.crt} reducedMotion={save.settings.reducedMotion} building={building} backdrop />
      </div>
      <div className="title-shade" aria-hidden="true" />
      <div className="title-frame" aria-hidden="true" />
      <div className="title-layout">
        <header className="title-top">
          <p className="tag-line reveal" style={{ ["--i" as string]: 0 }}>
            SECURITY CONTROL · NIGHT SHIFT
          </p>
          <div className="menu-top reveal" style={{ ["--i" as string]: 1 }}>
            <div className="profile-strip">
              <div>
                <div className="op-name">{save.profile.name}</div>
                <div className="label">
                  Level {lv.level} · {lv.rank}
                </div>
              </div>
              <Meter value={lv.next ? lv.into / lv.next : 1} label="Experience to next level" color="var(--amber)" />
              <span className="readout dim">{save.profile.xp} XP</span>
            </div>
            <AccountChip onOpen={() => go("account")} />
          </div>
        </header>
        <div className="title-main">
          <h1 className="brand reveal" style={{ ["--i" as string]: 1 }}>
            REVERSE<span className="dash">-</span>
            <br />
            HEIST
          </h1>
          <p className="lede reveal" style={{ ["--i" as string]: 2 }}>
            You are the night operator. They have a plan, a crew and every reason to believe the building is asleep. You have cameras, locks, lights and a
            phone.
          </p>
          <nav aria-label="Main menu" ref={nav} onKeyDown={onKey} className="menu-nav">
            <h2 className="sr-only">Play</h2>
            <div className="menu-list">
              {row(lead, 0, "lead")}
              {row(daily, 1, "main")}
            </div>
            <h2 className="sr-only">More ways to play</h2>
            <div className="menu-list modes">{play.map((it, i) => row(it, i + 2, "mode"))}</div>
            <h2 className="sr-only">Your desk</h2>
            <div className="menu-list desk">{desk.map((it, i) => row(it, i + play.length + 2, "compact"))}</div>
          </nav>
        </div>
        <footer className="title-foot reveal" style={{ ["--i" as string]: 9 }}>
          <NewsPanel drawer />
        </footer>
      </div>
    </main>
  );
}
