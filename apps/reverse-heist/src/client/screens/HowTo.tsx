import { ROLE_INFO } from "../../sim/missions";
import { MAP_LIST } from "../../sim/maps";
import { DEPLOY_CATALOG } from "../../sim/prep";
import { CREW_ROLES } from "../../sim/types";
import { Key } from "../ui/common";

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "The job",
    body: [
      "A crew wants what is in the vault (or, some nights, the data core in the server room). They win if they carry it out of the building. You win if they never get it out: catch them, scare them off, or hold until the morning shift arrives at dawn.",
      "Only the police can detain anyone. Your job is to see the crew, slow them down, and send the police to the right place.",
    ],
  },
  {
    title: "Seeing",
    body: [
      "The wall shows the cameras you choose. A person is only identified when a camera you are watching sees them long enough; the main monitor identifies fastest. More feeds means wider coverage but every picture is worse, and going over the bandwidth limit degrades them all.",
      "Click a person on the main monitor to tag them. Tag staff by mistake and it counts against you. Tagged intruders are tracked on the schematic while any camera can see them. Select one and press Follow to keep them on the main monitor: it cuts to whichever feed has them and, when they slip out of view, tries the cameras ahead of them.",
      "Darkness hides people from normal cameras: use infrared (N) in dark rooms, or thermal (T) once unlocked. Strobing a light spoils infrared.",
      "Feeds can lie. A technician can loop a camera so it replays an empty room; looped feeds look healthy. Rebooting a camera or the recorder clears loops.",
    ],
  },
  {
    title: "Listening",
    body: [
      "The crew talks on the radio all night, and the desk has a scanner. What a tagged intruder says comes through in clear over the main monitor; anyone you have not tagged is only noise. Tag people early and you hear the plan change, a door that held, a diversion being called.",
      "The Crew reading in the top bar is how far they believe someone is working against them. Locked doors, lights, alarms and cameras that move all tip them off. Once they are sure, they either go to ground and wait you out or drop the careful plan and go straight in. Staying quiet until the police are close is a way to play; so is shutting the building in their faces.",
    ],
  },
  {
    title: "Slowing them down",
    body: [
      "Doors have three modes: Open, Badge (staff badges open it) and Lockdown (nothing opens it). Lockdowns draw on limited mag-lock capacity. A cut power zone releases its mag-locks, and a fire alarm releases all of them.",
      "Crews can hack, drill and force doors, so a lock buys time rather than safety. Lock the door they are about to reach, not every door.",
      "Shutters, the elevator stop, the vault time lock, the fire override and the radio jammer cost override charges, which recharge slowly.",
      "Cleaning robots can be sent anywhere on their floor, parked in a doorway to block it, or used as a moving camera. Alarms make noise; crews take them seriously only if your alarms usually mean something.",
    ],
  },
  {
    title: "Police",
    body: [
      "Call the police once you are sure. A call made after tagging an intruder is verified and answered faster; an unverified call takes half as long again. Dispatch needs a phone line or the backup radio.",
      "Direct the police to a tracked intruder or a spot on the map. Officers detain anyone in the crew they catch.",
      "Crews listen for sirens. Some carry a police scanner. If they think they cannot finish before the police arrive, they run, with or without the money.",
    ],
  },
  {
    title: "Planning the shift",
    body: [
      "Before a night you can open the planner: the building's floor plan with four steps. Cameras: choose the 4, 6 or 9 feeds on your wall when the shift starts, and see how much of the building they cover and whether the likely ways in are watched. Doors: set how each door starts, open, badge or lockdown. Equipment: spend your prep points. Intel: the briefing's intelligence, the crew you expect and the ways in they may use.",
      "Auto-plan builds a sensible plan for the night and Reset returns to the usual desk. Everything can be undone. The planner remembers your last plan for each night. It is optional: Start shift on the briefing goes straight in, and every setting can be changed once the shift is running.",
      "More prep points on easier difficulties, fewer on harder ones, none on the training night. A lockdown at the start counts against the same mag-lock capacity as one during the shift, and staff you lock in count against you.",
    ],
  },
  {
    title: "Crews remember",
    body: [
      "Crews keep notes between shifts: which cameras you watch, how quickly you react, which tricks you rely on and whether your alarms are bluffs. Later crews plan around those notes. Change your habits.",
    ],
  },
];

export function HowTo({ onBack }: { onBack: () => void }) {
  return (
    <main className="screen">
      <div className="screen-inner" style={{ maxWidth: 860 }}>
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Menu
        </Key>
        <h1 className="title">Operator manual</h1>
        <p className="lede">Night security. Read once; the building will teach you the rest.</p>
        {SECTIONS.map((s) => (
          <section key={s.title} style={{ marginBottom: 22 }}>
            <h2 className="label" style={{ fontSize: 15, color: "var(--amber)" }}>
              {s.title}
            </h2>
            {s.body.map((p, i) => (
              <p key={i} style={{ maxWidth: "68ch", color: "var(--text-2)" }}>
                {p}
              </p>
            ))}
          </section>
        ))}
        <section style={{ marginBottom: 22 }}>
          <h2 className="label" style={{ fontSize: 15, color: "var(--amber)" }}>
            Equipment you can install
          </h2>
          <p style={{ maxWidth: "68ch", color: "var(--text-2)" }}>
            Each piece costs prep points. Sensors and mats raise motion in the room they watch and die with their power zone. Crews that find a decoy plan around it.
          </p>
          <div className="stat-grid">
            {DEPLOY_CATALOG.map((d) => (
              <div key={d.kind} className="stat">
                <strong style={{ fontFamily: "var(--font-label)", fontSize: 17 }}>{d.name}</strong>
                <span className="dim" style={{ fontSize: 12, marginLeft: 8 }}>
                  {d.cost} {d.cost === 1 ? "point" : "points"}, up to {d.max}
                </span>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--text-2)" }}>{d.text}</p>
              </div>
            ))}
          </div>
        </section>
        <section style={{ marginBottom: 22 }}>
          <h2 className="label" style={{ fontSize: 15, color: "var(--amber)" }}>
            The buildings
          </h2>
          <p style={{ maxWidth: "68ch", color: "var(--text-2)" }}>
            The campaign visits each building in turn. Quick Play lets you pick any of them. Every building has its own ways in, its own blind spots and its own target, so a wall that works in one will not work in the next.
          </p>
          <div className="stat-grid">
            {MAP_LIST.map((m) => (
              <div key={m.id} className="stat">
                <strong style={{ fontFamily: "var(--font-label)", fontSize: 17 }}>{m.name}</strong>
                <span className="dim" style={{ display: "block", fontSize: 12 }}>
                  {m.place} · target: {m.target}
                </span>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--text-2)" }}>{m.blurb}</p>
              </div>
            ))}
          </div>
        </section>
        <section>
          <h2 className="label" style={{ fontSize: 15, color: "var(--amber)" }}>
            Who you are up against
          </h2>
          <div className="stat-grid">
            {CREW_ROLES.map((r) => (
              <div key={r} className="stat">
                <strong style={{ fontFamily: "var(--font-label)", fontSize: 17 }}>{ROLE_INFO[r].title}</strong>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--text-2)" }}>{ROLE_INFO[r].blurb}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
