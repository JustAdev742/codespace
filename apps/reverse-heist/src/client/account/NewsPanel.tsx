// "What's new" on the title screen: dated notes from news.ts, with the ones
// added since the player's last visit marked. "Last visit" is the newest date
// seen, kept in this browser only.

import { useEffect, useState } from "react";
import { load } from "../lib/store";
import { hasProgress } from "./merge";
import { NEWEST, NEWS, type NewsItem } from "./news";
import "./account.css";

const SEEN_KEY = "reverse-heist/news-seen/v1";
const SHOWN = 3;
const WEEK = 7 * 86_400_000;

const day = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** The newest date this browser has already shown, or null if it has never shown the panel. */
function readSeen(): string | null {
  try {
    const v = localStorage.getItem(SEEN_KEY);
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Entries to mark as new: those after the last visit. With no visit on record, the latest week of notes. */
export function unreadSince(seen: string | null, items: NewsItem[] = NEWS): Set<string> {
  if (!items.length) return new Set();
  if (seen) return new Set(items.filter((n) => n.date > seen).map((n) => n.id));
  const newest = Math.max(...items.map((n) => day(n.date)));
  return new Set(items.filter((n) => newest - day(n.date) < WEEK).map((n) => n.id));
}

const fmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * As a `drawer` (the title screen) the notes stay folded behind their newest headline and open
 * above it; otherwise the panel lists them outright.
 */
export function NewsPanel({ drawer = false }: { drawer?: boolean }) {
  // decided once, so the marks stay on screen for the whole visit and clear on the next one
  const [unread] = useState(() => {
    const seen = readSeen();
    // a brand-new player has nothing to catch up on
    if (!seen && !hasProgress(load())) return new Set<string>();
    return unreadSince(seen);
  });
  const [open, setOpen] = useState(false);
  const [unfolded, setUnfolded] = useState(!drawer);
  useEffect(() => {
    try {
      localStorage.setItem(SEEN_KEY, NEWEST);
    } catch {
      /* private mode: the marks simply come back next time */
    }
  }, []);

  if (!NEWS.length) return null;
  const shown = open ? NEWS : NEWS.slice(0, Math.max(SHOWN, unread.size));
  const hidden = NEWS.length - shown.length;
  return (
    <section
      className={`panel news${drawer ? " drawer" : ""}`}
      aria-labelledby="news-title"
      onKeyDown={(e) => {
        if (drawer && unfolded && e.key === "Escape") setUnfolded(false);
      }}
    >
      <div className="panel-head">
        <h2 id="news-title">
          What's new
          {unread.size > 0 && <span className="news-unread">{unread.size} new</span>}
        </h2>
        {drawer && (
          <button
            type="button"
            className="key sm ghost news-toggle"
            aria-expanded={unfolded}
            aria-controls="news-body"
            aria-label={unfolded ? "Close what's new" : `What's new: ${NEWS[0].title}`}
            onClick={() => setUnfolded(!unfolded)}
          >
            <span className="news-headline">{unfolded ? "Close" : NEWS[0].title}</span>
            <span aria-hidden="true">{unfolded ? "×" : "↑"}</span>
          </button>
        )}
      </div>
      {unfolded && (
        <div id="news-body" className="news-body">
          <ul className="news-list">
            {shown.map((n) => {
              const isNew = unread.has(n.id);
              return (
                <li key={n.id} className={`news-item${isNew ? " unread" : ""}`}>
                  <div className="news-meta">
                    <time dateTime={n.date}>{fmt.format(day(n.date))}</time>
                    {isNew && <span className="news-new">New</span>}
                  </div>
                  <h3>{n.title}</h3>
                  <p>{n.summary}</p>
                  {n.points && (
                    <ul>
                      {n.points.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          {(hidden > 0 || open) && NEWS.length > SHOWN && (
            <button type="button" className="key sm ghost news-more" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? "Show fewer" : `Show ${hidden} older update${hidden === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
