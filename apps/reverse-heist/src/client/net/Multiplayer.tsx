// Online play: create or join a room by code, pick a seat (the operator's desk
// or a crew role), ready up and play. The server runs the match; this screen
// only shows the room and hands the right view to the workstation or the
// crew screen. Crew practice runs the crew side offline against the AI desk.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Connection, SEPARATE_SERVER, serverUrl, type ConnStatus } from "./conn";
import { RemoteCrewSource, RemoteOpSource } from "./remote";
import type { RoomInfo, Seat } from "../../net/protocol";
import { DEFAULT_ROOM, ROLE_INFO, crewRolesFor, type RoomSettings } from "../../sim/missions";
import { MAP_LIST, getMapInfo } from "../../sim/maps";
import { setActiveMap } from "../../sim/map/build";
import { DIFFICULTIES, type CrewRole, type Difficulty } from "../../sim/types";
import type { MatchResult } from "../../sim/scoring";
import { load, recordResult, update, type Settings } from "../lib/store";
import { useSave } from "../lib/useSave";
import { Key, Led, Seg, fmtTime } from "../ui/common";
import { Workstation } from "../game/Workstation";
import { CrewScreen } from "../crew/CrewScreen";
import { LocalCrewMatch } from "../crew/source";
import { Results } from "../screens/Results";
import { ROLE_COLOR } from "../render/tactical";
import { DIFF_TEXT } from "../screens/Campaign";

type Match =
  | { role: "operator"; title: string; source: RemoteOpSource; key: number }
  | { role: "crew"; title: string; source: RemoteCrewSource; key: number };

const SEAT_TEXT: Record<"operator", { title: string; blurb: string }> = {
  operator: { title: "Security operator", blurb: "The night desk: cameras, doors, power, alarms and the police line. One player against the crew." },
};

function seatInfo(s: Seat) {
  return s === "operator" ? SEAT_TEXT.operator : ROLE_INFO[s];
}

function inviteLink(code: string) {
  const u = new URL(window.location.href);
  u.search = "";
  u.hash = "";
  u.searchParams.set("room", code);
  return u.toString();
}

export function Multiplayer({ onBack }: { onBack: () => void }) {
  const save = useSave();
  const settings = save.settings;
  const onSettings = useCallback((patch: Partial<Settings>) => update((d) => void Object.assign(d.settings, patch)), []);
  const [conn, setConn] = useState<Connection | null>(null);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [you, setYou] = useState<string | null>(null);
  const [match, setMatch] = useState<Match | null>(null);
  const [result, setResult] = useState<{ result: MatchResult; role: "operator" | "crew" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [practice, setPractice] = useState<{ source: LocalCrewMatch; role: CrewRole; settings: RoomSettings } | null>(null);
  const [practiceResult, setPracticeResult] = useState<MatchResult | null>(null);
  const [everOpen, setEverOpen] = useState(false);
  const recorded = useRef(false);
  const matchRef = useRef<Match | null>(null);
  matchRef.current = match;

  // one connection for as long as this screen is open
  useEffect(() => {
    const c = new Connection(serverUrl(), () => load().multiplayer.token);
    setConn(c);
    const offStatus = c.onStatus((s) => {
      setStatus(s);
      if (s === "open") setEverOpen(true);
    });
    const off = c.on((m) => {
      switch (m.t) {
        case "welcome":
          setYou(m.you);
          update((d) => void (d.multiplayer.token = m.token));
          break;
        case "room":
          setRoom(m.room);
          if (!m.room) {
            setMatch((cur) => {
              cur?.source.dispose();
              return null;
            });
            setResult(null);
            update((d) => {
              d.multiplayer.token = null;
              d.multiplayer.lastRoom = null;
            });
          } else {
            update((d) => void (d.multiplayer.lastRoom = m.room!.code));
            if (m.room.phase === "lobby" || m.room.phase === "countdown") {
              // back in the lobby (rematch): the old match is over
              setMatch((cur) => {
                cur?.source.dispose();
                return null;
              });
              setResult(null);
              recorded.current = false;
            }
          }
          break;
        case "start": {
          // the renderers draw the building the room plays in, so name it before anything is drawn
          setActiveMap(m.map);
          setError(null);
          setResult(null);
          recorded.current = false;
          const source = m.role === "operator" ? new RemoteOpSource(c) : new RemoteCrewSource(c);
          setMatch((cur) => {
            cur?.source.dispose();
            return { role: m.role, title: m.title, source, key: Date.now() } as Match;
          });
          break;
        }
        case "result":
          // the match screens show their own end card first, then hand over
          if (!matchRef.current) setResult({ result: m.result, role: m.role });
          break;
        case "error":
          setError(m.message);
          break;
      }
    });
    return () => {
      off();
      offStatus();
      c.close();
    };
  }, []);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 6000);
    return () => window.clearTimeout(t);
  }, [error]);

  const leave = () => {
    conn?.send({ t: "leave" });
    setMatch((cur) => {
      cur?.source.dispose();
      return null;
    });
    setResult(null);
  };

  const finished = (r: MatchResult, role: "operator" | "crew") => {
    if (role === "operator" && !recorded.current) {
      recorded.current = true;
      recordResult(r, { mode: "multiplayer" });
    }
    setMatch((cur) => {
      cur?.source.dispose();
      return null;
    });
    setResult({ result: r, role });
  };

  // ------------------------------------------------------------ crew practice (offline)
  if (practice) {
    return (
      <CrewScreen
        key={practice.source.sim.cfg.seed}
        source={practice.source}
        settings={settings}
        onSettings={onSettings}
        title="Crew practice"
        subtitle={`${ROLE_INFO[practice.role].title} · ${practice.settings.difficulty}`}
        quitLabel="Abandon practice"
        onQuit={() => {
          practice.source.dispose();
          setPractice(null);
        }}
        onEnd={(r) => {
          practice.source.dispose();
          setPractice(null);
          setPracticeResult(r);
        }}
      />
    );
  }
  if (practiceResult) {
    return (
      <Results
        result={practiceResult}
        granted={[]}
        perspective="crew"
        onMenu={() => setPracticeResult(null)}
        menuLabel="Back to multiplayer"
      />
    );
  }

  // ------------------------------------------------------------ seat taken over elsewhere
  if (status === "replaced" && conn) {
    return (
      <main className="screen">
        <div className="screen-inner">
          <Key className="back" variant="ghost" onClick={onBack}>
            ← Menu
          </Key>
          <h1 className="title">Multiplayer</h1>
          <section className="panel mp-card" style={{ maxWidth: 560 }}>
            <h2>Playing somewhere else</h2>
            <p style={{ margin: 0 }}>
              Your seat{room ? ` in room ${room.code}` : ""} is now open in another tab or on another device. Only one place can hold it at a time.
            </p>
            <Key variant="primary" onClick={() => conn.resume()}>
              Play here instead
            </Key>
          </section>
        </div>
      </main>
    );
  }

  // ------------------------------------------------------------ in a match
  if (match && conn) {
    if (match.role === "operator")
      return (
        <Workstation
          key={match.key}
          source={match.source}
          settings={settings}
          onSettings={onSettings}
          title={match.title}
          subtitle={`Room ${room?.code ?? ""} · live`}
          tutorial={false}
          onEnd={(r) => finished(r, "operator")}
          onQuit={leave}
        />
      );
    return (
      <CrewScreen
        key={match.key}
        source={match.source}
        settings={settings}
        onSettings={onSettings}
        title={match.title}
        subtitle={`Room ${room?.code ?? ""}`}
        quitLabel="Leave match"
        onQuit={leave}
        onEnd={(r) => finished(r, "crew")}
      />
    );
  }

  const me = room?.players.find((p) => p.id === you) ?? null;
  const host = !!me?.host;

  if (result && room) {
    return (
      <Results
        result={result.result}
        granted={[]}
        perspective={result.role}
        onNext={host ? () => conn?.send({ t: "lobby" }) : undefined}
        nextLabel="Back to the lobby"
        onMenu={leave}
        menuLabel="Leave room"
        note={host ? undefined : "Waiting for the host to open the lobby for a rematch."}
      />
    );
  }

  return (
    <main className="screen">
      <div className="screen-inner">
        <Key className="back" variant="ghost" onClick={room ? leave : onBack}>
          {room ? "← Leave room" : "← Menu"}
        </Key>
        <h1 className="title">Multiplayer</h1>
        <ConnLine status={status} everOpen={everOpen} rtt={conn?.rtt ?? 0} />
        {error && (
          <div className="toast deny inline-toast" role="alert">
            {error}
          </div>
        )}
        {room ? (
          <Room room={room} you={you} conn={conn!} />
        ) : (
          <Entry
            online={status === "open"}
            onCreate={(name, s) => conn?.send({ t: "create", name, settings: s })}
            onJoin={(name, code) => conn?.send({ t: "join", name, code })}
            onPractice={(role, s) => {
              const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0 || 1;
              setPractice({ source: new LocalCrewMatch(s, role, seed), role, settings: s });
            }}
          />
        )}
      </div>
    </main>
  );
}

/** how long a hosted match server may take to wake from sleep before we call it unreachable */
const WAKE_MS = 75000;

function ConnLine({ status, everOpen, rtt }: { status: ConnStatus; everOpen: boolean; rtt: number }) {
  const [since] = useState(() => Date.now());
  const [, tick] = useState(0);
  // only once the first attempt has failed, so a server that is up shows no flash
  const waking = SEPARATE_SERVER && !everOpen && status === "reconnecting";
  useEffect(() => {
    if (!waking) return;
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [waking]);
  if (waking && Date.now() - since < WAKE_MS)
    return (
      <p className="conn-line">
        <Led color="amber" blink /> Starting the match server…
        <span className="dim" style={{ display: "block", fontSize: 13 }}>
          It sleeps while nobody is playing and can take up to a minute to wake. Crew practice below works without it.
        </span>
      </p>
    );
  if (status === "open")
    return (
      <p className="conn-line">
        <Led color="green" /> Connected to the match server{rtt ? <span className="dim readout"> · {rtt} ms</span> : null}
      </p>
    );
  if (status === "connecting" || status === "replaced")
    return (
      <p className="conn-line">
        <Led color="amber" blink /> Connecting to the match server…
      </p>
    );
  return (
    <p className="conn-line">
      <Led color="red" blink /> {everOpen ? "Connection lost. Reconnecting…" : "Can't reach the match server. Retrying…"}
      <span className="dim" style={{ display: "block", fontSize: 13 }}>
        {SEPARATE_SERVER
          ? "The match server is not answering. Try again later; crew practice below works without it."
          : "Online rooms need the REVERSE-HEIST server (npm start, or npm run dev while developing). Crew practice below works without it."}
      </span>
    </p>
  );
}

// ---------------------------------------------------------------- not in a room
function Entry({
  online,
  onCreate,
  onJoin,
  onPractice,
}: {
  online: boolean;
  onCreate: (name: string, s: RoomSettings) => void;
  onJoin: (name: string, code: string) => void;
  onPractice: (role: CrewRole, s: RoomSettings) => void;
}) {
  const save = useSave();
  const initialCode = new URLSearchParams(window.location.search).get("room")?.toUpperCase().slice(0, 6) ?? "";
  const [name, setName] = useState(save.multiplayer.name || save.profile.name.slice(0, 18));
  const [code, setCode] = useState(initialCode);
  const [s, setS] = useState<RoomSettings>({ ...DEFAULT_ROOM, difficulty: save.settings.difficulty });
  const [role, setRole] = useState<CrewRole>("leader");
  const rememberName = () => update((d) => void (d.multiplayer.name = name.trim().slice(0, 18)));

  const create = (e: FormEvent) => {
    e.preventDefault();
    rememberName();
    onCreate(name, s);
  };
  const join = (e: FormEvent) => {
    e.preventDefault();
    rememberName();
    onJoin(name, code.trim().toUpperCase());
  };
  const roles = crewRolesFor(s.crewSize);

  return (
    <div className="mp-entry">
      <section className="panel mp-card">
        <h2>Your call sign</h2>
        <div className="field">
          <label htmlFor="mp-name">Name shown to other players</label>
          <input id="mp-name" type="text" maxLength={18} value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
        </div>
      </section>

      <form className="panel mp-card" onSubmit={join} aria-labelledby="mp-join-h">
        <h2 id="mp-join-h">Join a room</h2>
        <div className="field">
          <label htmlFor="mp-code">Room code</label>
          <input
            id="mp-code"
            type="text"
            inputMode="text"
            autoCapitalize="characters"
            maxLength={6}
            value={code}
            placeholder="e.g. K7QMV"
            className="code-input"
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
          />
        </div>
        <Key variant="primary" type="submit" disabled={!online || code.length < 4}>
          Join
        </Key>
      </form>

      <form className="panel mp-card" onSubmit={create} aria-labelledby="mp-create-h">
        <h2 id="mp-create-h">Host a room</h2>
        <RoomRules value={s} onChange={setS} editable />
        <Key variant="primary" type="submit" disabled={!online}>
          Create room
        </Key>
      </form>

      <section className="panel mp-card">
        <h2>Crew practice</h2>
        <p className="dim" style={{ marginTop: 0 }}>
          Play one of the crew against the automated security desk, with AI teammates. Runs in your browser, no server needed. Uses the rules from Host a room.
        </p>
        <div className="field">
          <label htmlFor="mp-role">Your role</label>
          <select id="mp-role" value={role} onChange={(e) => setRole(e.target.value as CrewRole)}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_INFO[r].title}
              </option>
            ))}
          </select>
        </div>
        <p className="dim small">{ROLE_INFO[roles.includes(role) ? role : "leader"].blurb}</p>
        <Key onClick={() => onPractice(roles.includes(role) ? role : "leader", s)}>Start practice</Key>
      </section>
    </div>
  );
}

function RoomRules({ value: s, onChange, editable }: { value: RoomSettings; onChange: (s: RoomSettings) => void; editable: boolean }) {
  if (!editable)
    return (
      <ul className="rules-list">
        <li>
          <span className="label">Building</span> {getMapInfo(s.mapId).name} <span className="dim">· {getMapInfo(s.mapId).place}</span>
        </li>
        <li>
          <span className="label">Security</span> {s.difficulty} <span className="dim">· {DIFF_TEXT[s.difficulty]}</span>
        </li>
        <li>
          <span className="label">Crew</span> {s.crewSize} people
        </li>
        <li>
          <span className="label">Target</span> {s.objective === "vault" ? "Vault cash" : "Data core"}
        </li>
        <li>
          <span className="label">Shift</span> {fmtTime(s.duration)}
        </li>
      </ul>
    );
  return (
    <div className="rules-form">
      <div className="field">
        <label htmlFor="rr-map" className="label">
          Building
        </label>
        <select id="rr-map" value={getMapInfo(s.mapId).id} onChange={(e) => onChange({ ...s, mapId: e.target.value })}>
          {MAP_LIST.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <p className="dim small" style={{ margin: "6px 0 0" }}>
          {getMapInfo(s.mapId).blurb}
        </p>
      </div>
      <div className="field">
        <span className="label" id="rr-diff">
          Security level
        </span>
        <Seg<Difficulty>
          label="Security level"
          value={s.difficulty}
          options={DIFFICULTIES.map((d) => ({ value: d, label: d[0].toUpperCase() + d.slice(1) }))}
          onChange={(d) => onChange({ ...s, difficulty: d })}
        />
      </div>
      <p className="dim small" style={{ margin: "0 0 8px" }}>
        {DIFF_TEXT[s.difficulty]}
      </p>
      <div className="field">
        <span className="label">Crew size</span>
        <Seg<string>
          label="Crew size"
          value={String(s.crewSize)}
          options={[2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))}
          onChange={(n) => onChange({ ...s, crewSize: Number(n) })}
        />
      </div>
      <div className="field">
        <span className="label">Target</span>
        <Seg<"vault" | "datacore">
          label="Target"
          value={s.objective}
          options={[
            { value: "vault", label: "Vault cash" },
            { value: "datacore", label: "Data core" },
          ]}
          onChange={(o) => onChange({ ...s, objective: o })}
        />
      </div>
      <div className="field">
        <span className="label">Shift length</span>
        <Seg<string>
          label="Shift length"
          value={String(s.duration)}
          options={[360, 540, 720].map((n) => ({ value: String(n), label: fmtTime(n) }))}
          onChange={(n) => onChange({ ...s, duration: Number(n) })}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- in a room
function Room({ room, you, conn }: { room: RoomInfo; you: string | null; conn: Connection }) {
  const me = room.players.find((p) => p.id === you) ?? null;
  const host = !!me?.host;
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  const countdownEnds = useRef<number | null>(null);

  // the room message says how long is left; count down locally between messages
  useEffect(() => {
    countdownEnds.current = room.phase === "countdown" && room.startsIn !== null ? performance.now() + room.startsIn : null;
  }, [room]);
  useEffect(() => {
    if (room.phase !== "countdown") return;
    const t = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(t);
  }, [room.phase]);

  const seats: Seat[] = ["operator", ...room.crewSeats];
  const holder = (s: Seat) => room.players.find((p) => p.seat === s);
  const unseated = room.players.filter((p) => !p.seat);
  const others = room.players.filter((p) => p.id !== you && p.connected);
  const waitingOn = others.filter((p) => !p.ready || !p.seat);
  const link = inviteLink(room.code);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const secs = countdownEnds.current !== null ? Math.max(0, Math.ceil((countdownEnds.current - now) / 1000)) : null;

  return (
    <div className="lobby">
      <section className="panel mp-card">
        <h2>Room</h2>
        <div className="room-code" aria-label={`Room code ${room.code.split("").join(" ")}`}>
          {room.code}
        </div>
        <p className="dim small" style={{ margin: "4px 0 10px" }}>
          Others join from Multiplayer with this code, or open the invite link on any device.
        </p>
        <div className="invite">
          <input type="text" readOnly value={link} aria-label="Invite link" onFocus={(e) => e.target.select()} />
          <Key size="sm" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy link"}
          </Key>
        </div>

        <h2 style={{ marginTop: 18 }}>Rules {host ? "" : <span className="dim">(set by the host)</span>}</h2>
        <RoomRules value={room.settings} onChange={(s) => conn.send({ t: "settings", settings: s })} editable={host && room.phase === "lobby"} />
      </section>

      <section className="panel mp-card">
        <h2>Seats</h2>
        <ul className="seat-list">
          {seats.map((s) => {
            const p = holder(s);
            const mine = p && p.id === you;
            const info = seatInfo(s);
            return (
              <li key={s} className={`seat${mine ? " mine" : ""}`}>
                <span className="role-dot" style={{ background: s === "operator" ? "var(--green)" : ROLE_COLOR[s] }} aria-hidden="true" />
                <span style={{ minWidth: 0 }}>
                  <b>{info.title}</b>{" "}
                  {p ? (
                    <span>
                      · {p.name}
                      {p.host && <span className="chip" style={{ marginLeft: 6 }}>Host</span>}
                      {!p.connected && <span className="chip alert" style={{ marginLeft: 6 }}>Away</span>}
                    </span>
                  ) : (
                    <span className="dim">· AI</span>
                  )}
                  <span className="dim small seat-blurb">{info.blurb}</span>
                </span>
                <span className="seat-act">
                  {p ? (
                    <Led color={p.ready || p.host ? "green" : "amber"} label={p.ready || p.host ? "Ready" : "Not ready"} />
                  ) : null}
                  {room.phase === "lobby" &&
                    (mine ? (
                      <Key size="sm" variant="ghost" onClick={() => conn.send({ t: "seat", seat: null })}>
                        Stand up
                      </Key>
                    ) : !p ? (
                      <Key size="sm" onClick={() => conn.send({ t: "seat", seat: s })}>
                        Sit here
                      </Key>
                    ) : null)}
                </span>
              </li>
            );
          })}
        </ul>
        {unseated.length > 0 && (
          <p className="small" style={{ marginBottom: 0 }}>
            <span className="label">Without a seat</span> {unseated.map((p) => p.name).join(", ")}
          </p>
        )}
        <p className="dim small">Empty seats are played by the AI: the crew AI for crew roles, the automated desk for the operator.</p>

        <div className="lobby-actions">
          {room.phase === "countdown" ? (
            <>
              <div className="countdown" role="timer" aria-live="assertive">
                {secs ?? ""}
              </div>
              <p className="dim small" style={{ textAlign: "center", margin: 0 }}>
                Shift starts. Anyone who stands up or drops out cancels it.
              </p>
            </>
          ) : room.phase === "playing" ? (
            <p>Match in progress. Rejoining…</p>
          ) : host ? (
            <>
              <Key variant="primary" size="lg" disabled={!me?.seat || waitingOn.length > 0} onClick={() => conn.send({ t: "start" })}>
                Start match
              </Key>
              <p className="dim small" style={{ margin: 0 }}>
                {!me?.seat
                  ? "Take a seat first."
                  : waitingOn.length
                    ? `Waiting for ${waitingOn.map((p) => p.name).join(", ")} to ${waitingOn.some((p) => !p.seat) ? "sit and " : ""}ready up.`
                    : "Everyone's ready."}
              </p>
            </>
          ) : (
            <>
              <Key
                variant={me?.ready ? undefined : "primary"}
                size="lg"
                pressed={!!me?.ready}
                disabled={!me?.seat}
                onClick={() => conn.send({ t: "ready", ready: !me?.ready })}
              >
                {me?.ready ? "Ready ✓" : "Ready up"}
              </Key>
              <p className="dim small" style={{ margin: 0 }}>
                {me?.seat ? "The host starts the match once everyone is ready." : "Pick a seat, then ready up."}
              </p>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
