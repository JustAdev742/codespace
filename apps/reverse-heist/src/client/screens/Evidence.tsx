// The debrief's record of the night: the next morning's front page, written
// from the result and led by a still from the cameras, and the stills
// themselves, each of which opens larger.

import { useState } from "react";
import type { MatchResult } from "../../sim/scoring";
import { frontPage, leadStill, reelFor, type Still } from "../lib/evidence";
import { Dialog, Key } from "../ui/common";
import "./evidence.css";

/** "C01  MAIN ENTRANCE" as a caption reads it */
const cameraName = (title: string) => title.replace(/\s+/g, " ").trim();

const today = () => new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());

export function NightOnCamera({ result }: { result: MatchResult }) {
  const reel = reelFor(result);
  const [open, setOpen] = useState<Still | null>(null);
  if (!reel) return null;
  const page = frontPage(result, reel.building, reel.place, reel.target);
  const lead = leadStill(reel, result.won);
  return (
    <section className="night-on-camera" aria-labelledby="paper-headline">
      <article className="paper">
        <header className="paper-head">
          <span className="paper-name">{page.masthead}</span>
          <span className="paper-date">{today()} · Late edition</span>
        </header>
        <div className={`paper-cols${lead ? "" : " no-photo"}`}>
          <div className="paper-text">
            <h2 id="paper-headline" className="paper-headline">
              {page.headline}
            </h2>
            <p className="paper-deck">{page.deck}</p>
            {page.body.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
          {lead && (
            <figure className="paper-photo">
              <img src={lead.url} alt={`CCTV still. ${lead.caption}.`} />
              <figcaption>
                Security camera {cameraName(lead.camera)}, {lead.clock}. {lead.caption}.
              </figcaption>
            </figure>
          )}
        </div>
      </article>

      {reel.stills.length > 0 && (
        <div className="panel stills">
          <div className="panel-head">
            <h2>From the cameras</h2>
            <span className="dim readout">
              {reel.stills.length} still{reel.stills.length === 1 ? "" : "s"}
            </span>
          </div>
          <ul className="still-list">
            {reel.stills.map((s) => (
              <li key={s.url.length + s.clock + s.caption}>
                <button type="button" className="still" onClick={() => setOpen(s)}>
                  <img src={s.url} alt="" />
                  <span className="still-cap">
                    <span className="sr-only">Enlarge still. </span>
                    <strong>{s.caption}</strong>
                    <span className="still-when">
                      {cameraName(s.camera)} · {s.clock}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open && (
        <Dialog title={open.caption} onClose={() => setOpen(null)} labelledBy="still-title">
          <img className="still-large" src={open.url} alt={`CCTV still from ${cameraName(open.camera)} at ${open.clock}.`} />
          <p className="dim readout">
            {cameraName(open.camera)} · {open.clock}
          </p>
          <div className="actions">
            <Key onClick={() => setOpen(null)}>Close</Key>
          </div>
        </Dialog>
      )}
    </section>
  );
}
