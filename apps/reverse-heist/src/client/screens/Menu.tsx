// The title screen: the building's cameras fill the screen with a live heist,
// and over them the game's name and the way into every mode. Everything that moves is subtle and switches off
// with the reduced-motion setting.

import { useMemo, useRef, type KeyboardEvent } from "react";
import { MISSIONS } from "../../sim/missions";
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
  id: MenuTarget;
  title: string;
  sub: string;
  extra?: string;
}

export function Menu({ go }: { go: (t: MenuTarget) => void }) {
  const save = useSave();
  const lv = levelOf(save.profile.xp);
  // a different building behind the title each visit
  const building = useMemo(() => pickBuilding(), []);
  const nav = useRef<HTMLElement>(null);

  const done = Object.values(save.campaign).filter((m) => m.completed).length;
  const buildings = new Set(MISSIONS.map((m) => m.mapId ?? "meridian")).size;
  const next = MISSIONS.find((m) => missionUnlocked(save, m.index) && !save.campaign[m.id]?.completed);
  const campaignSub =
    done > 0 && next
      ? `Next: night ${next.index + 1}, ${next.title}.`
      : `${MISSIONS.length} night shifts${buildings > 1 ? ` in ${buildings} buildings` : ""}. Each brings a crew that has done its homework.`;

  const play: Item[] = [
    { id: "campaign", title: "Campaign", sub: campaignSub, extra: `${done}/${MISSIONS.length}` },
    { id: "quickplay", title: "Quick Play", sub: "One night in any building, with the rules you choose." },
    { id: "endless", title: "Endless Night", sub: "Every night a bigger crew that remembers how you play.", extra: save.endless.best ? `Best ${save.endless.best}` : undefined },
    { id: "multiplayer", title: "Multiplayer", sub: "Operator against a human crew, on any device." },
  ];
  const desk: Item[] = [
    { id: "record", title: "Service record", sub: "Rank, career totals, commendations.", extra: `${Object.keys(save.commendations).length}/${COMMENDATIONS.length}` },
    { id: "leaderboard", title: "Leaderboards", sub: "How your shifts rank." },
    { id: "howto", title: "Operator manual", sub: "The building, the crew, the controls." },
    { id: "settings", title: "Settings", sub: "Sound, display, save data." },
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

  const row = (it: Item, i: number, kind: "lead" | "main" | "compact") => (
    <button
      key={it.id}
      type="button"
      className={`menu-item ${kind} reveal`}
      style={{ ["--i" as string]: i + 3 }}
      onClick={() => {
        audio.unlock();
        audio.play("key");
        go(it.id);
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
            <div className="menu-list">{play.map((it, i) => row(it, i, i === 0 ? "lead" : "main"))}</div>
            <h2 className="sr-only">Your desk</h2>
            <div className="menu-list desk">{desk.map((it, i) => row(it, i + play.length, "compact"))}</div>
          </nav>
        </div>
        <footer className="title-foot reveal" style={{ ["--i" as string]: 9 }}>
          <NewsPanel drawer />
        </footer>
      </div>
    </main>
  );
}
