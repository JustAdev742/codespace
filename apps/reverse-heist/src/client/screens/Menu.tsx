import { useEffect, useRef } from "react";
import { Sim } from "../../sim/sim";
import { testConfig } from "../../sim/missions";
import { operatorView } from "../../sim/views";
import { getMap } from "../../sim/map/build";
import { cameraRig, renderFeed } from "../render/cctv";
import { levelOf } from "../lib/store";
import { useSave } from "../lib/useSave";
import { audio } from "../lib/audio";
import { Meter } from "../ui/common";

/** An idle banking-hall camera, slowly panning, for the title screen. */
function MenuMonitor({ crt, reducedMotion }: { crt: boolean; reducedMotion: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const sim = new Sim(testConfig({ crew: [], crewDelay: 9999 }));
    for (let i = 0; i < 5; i++) sim.step();
    const v = operatorView(sim);
    const map = getMap();
    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 80) return;
      last = now;
      const c = ref.current;
      if (!c) return;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const sweep = reducedMotion ? 0 : Math.sin(now / 6000) * 0.45;
      const rig = cameraRig(map, "C03", (140 * Math.PI) / 180 + sweep)!;
      renderFeed(c.getContext("2d")!, w, h, {
        id: "C03",
        cam: rig,
        mode: "normal",
        status: "ok",
        lights: v.lights,
        doors: v.doors,
        actors: [],
        title: "C03  BANKING HALL EAST",
        clock: v.clock,
        motion: false,
        quality: 1,
        large: true,
        time: now / 1000,
        crt,
        hover: null,
      });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [crt, reducedMotion]);
  return <canvas ref={ref} aria-hidden="true" />;
}

export type MenuTarget = "campaign" | "endless" | "multiplayer" | "howto" | "settings";

export function Menu({ go }: { go: (t: MenuTarget) => void }) {
  const save = useSave();
  const lv = levelOf(save.profile.xp);
  const done = Object.values(save.campaign).filter((m) => m.completed).length;
  const items: { id: MenuTarget; num: string; title: string; sub: string; extra?: string }[] = [
    { id: "campaign", num: "01", title: "Campaign", sub: "Eight night shifts at the Exchange Street branch.", extra: `${done}/8` },
    {
      id: "endless",
      num: "02",
      title: "Endless Night",
      sub: "Every night a bigger crew that remembers how you play.",
      extra: save.endless.best ? `Best ${save.endless.best}` : undefined,
    },
    { id: "multiplayer", num: "03", title: "Multiplayer", sub: "Operator against a human crew, on any device." },
    { id: "howto", num: "04", title: "Operator manual", sub: "How the building, the crew and the controls work." },
    { id: "settings", num: "05", title: "Settings", sub: "Sound, display, difficulty and save data." },
  ];
  return (
    <main className="screen">
      <div className="screen-inner menu">
        <div className="menu-hero">
          <p className="tag-line">EXCHANGE ST. BRANCH · SECURITY CONTROL · 02:17</p>
          <h1 className="brand">
            REVERSE<span className="dash">-</span>
            <br />
            HEIST
          </h1>
          <p className="lede" style={{ marginTop: 14 }}>
            You are the night operator. They have a plan, a crew and every reason to believe the building is asleep. You have cameras, locks, lights and a
            phone.
          </p>
          <div className="monitor">
            <MenuMonitor crt={save.settings.crt} reducedMotion={save.settings.reducedMotion} />
          </div>
        </div>
        <nav aria-label="Main menu">
          <div className="profile-strip">
            <div>
              <div style={{ fontFamily: "var(--font-label)", fontWeight: 600, fontSize: 18 }}>{save.profile.name}</div>
              <div className="label">
                Level {lv.level} · {lv.rank}
              </div>
            </div>
            <Meter value={lv.next ? lv.into / lv.next : 1} label="Experience to next level" color="var(--amber)" />
            <span className="readout dim">{save.profile.xp} XP</span>
          </div>
          <div className="menu-list">
            {items.map((it) => (
              <button
                key={it.id}
                type="button"
                className="menu-item"
                onClick={() => {
                  audio.unlock();
                  audio.play("key");
                  go(it.id);
                }}
              >
                <span className="num">{it.num}</span>
                <span>
                  <strong>{it.title}</strong>
                  <span className="sub">{it.sub}</span>
                </span>
                {it.extra ? <span className="chip">{it.extra}</span> : <span />}
              </button>
            ))}
          </div>
        </nav>
      </div>
    </main>
  );
}
