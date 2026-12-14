// "What's new": dated notes about what changed in the game, newest first.
// Add an entry at the top for each round of changes. `date` is the day it
// shipped (YYYY-MM-DD, UTC); the panel marks entries newer than the player's
// last visit. Keep each one to what a player will notice.

export interface NewsItem {
  id: string;
  date: string;
  title: string;
  /** one or two sentences */
  summary: string;
  /** optional short list of specifics */
  points?: string[];
}

export const NEWS: NewsItem[] = [
  {
    id: "the-scanner",
    date: "2026-12-14",
    title: "You can hear them now",
    summary: "The crew has always talked on the radio. The desk now has a scanner.",
    points: [
      "Tag an intruder and what they say comes through over the main monitor: the plan changing, a door that held, a diversion being called. Anyone you have not tagged is only noise.",
      "The top bar reads the crew: Unaware, Wary, Onto you. Locked doors, lights and alarms tip them off, and once they are sure they go to ground or go loud.",
      "A bonus for the quiet win: someone in custody and a crew that never worked out anyone was watching.",
    ],
  },
  {
    id: "daily-shift",
    date: "2026-12-14",
    title: "The Daily Shift",
    summary: "One night a day, the same for everyone, with its own leaderboard and a streak to keep.",
    points: [
      "Daily Shift: a new night at midnight UTC. Play it on consecutive days to build a streak; your best score of the day goes on that day's board.",
      "Share a result: the debrief has a button that copies your night as a few lines to paste to a friend.",
      "The title screen leads with the one thing to do next: your first shift, or the next night of the campaign.",
      "First Night's training is a strip across the top of the desk that names one action at a time and lights up the control it is done with.",
    ],
  },
  {
    id: "real-people",
    date: "2026-12-14",
    title: "Real people on the cameras",
    summary: "The feeds are drawn by a new 3D engine, and the people on them are no longer built from boxes.",
    points: [
      "Burglars, cleaners, IT staff, managers and police are modelled, textured, rigged characters that walk, run, sneak and crouch over their work.",
      "Real cars and vans in the car parks and loading bays.",
      "The morning paper: the debrief opens with a front page reporting your night, led by a still from your cameras, and keeps the stills taken at each tag, arrest and breach.",
      "A 3D engine for the feeds: light per pixel from the ceiling lamps, cast shadows, polished floors that mirror the room, lens and grain. It needs graphics acceleration; without it the game keeps the earlier picture.",
      "A new title screen with the building's cameras as its backdrop.",
      "The shift's beats are called out on the desk: tags, arrests, the vault, police on site. The desk lights up when an alarm sounds.",
      "Digital zoom on the main monitor (Z or the mouse wheel), and rain on the outdoor cameras in a storm.",
    ],
  },
  {
    id: "accounts-and-more",
    date: "2026-12-10",
    title: "Accounts, leaderboards and more to defend",
    summary: "Your progress can now follow you between devices, and the game has more to play.",
    points: [
      "Accounts: sign up with a username and password (no email) and your save syncs to the cloud, so you can pick up on another device.",
      "Leaderboards: best score per campaign night, deepest Endless night and career XP.",
      "New buildings to defend, each with its own layout and weak points.",
      "A pre-shift planner: set door modes and place equipment before the night starts.",
      "Smarter crews that adapt to the building and to how you play.",
    ],
  },
  {
    id: "service-record",
    date: "2026-12-09",
    title: "A lit building, new faces and your service record",
    summary: "The CCTV feeds look different, and the game now keeps your history.",
    points: [
      "Light on the feeds comes from the ceiling fixtures themselves: brightest under a lamp, darker in the corners, with a blue dark outside it.",
      "People are rebuilt from rounded, tapering shapes, with kit that stays readable in shadow.",
      "The title screen shows a live night: the crew AI working the building against a scripted operator.",
      "Service record: 29 commendations and career totals across the desk, the crew and online play.",
    ],
  },
  {
    id: "follow-and-doors",
    date: "2026-12-03",
    title: "Follow an intruder, and doors that move",
    summary: "Select a tagged intruder and press Follow: the main monitor cuts to whichever camera has them.",
    points: ["Every door is a 3D model that swings, slides, rolls or rises as the building's systems say it is.", "People, robots and props on the feeds are 3D too."],
  },
  {
    id: "night-replay",
    date: "2026-12-03",
    title: "Replay every night",
    summary: "After each night the debrief replays it on the floor plan: where everyone really was, and what you did.",
    points: ["Play at 4×, 8× or 16×, scrub, and jump to key moments.", "The music adapts to how the night is going.", "Alerts no longer cover the main monitor."],
  },
  {
    id: "opening-night",
    date: "2026-12-02",
    title: "REVERSE-HEIST opens",
    summary: "Eight campaign nights, Endless Night, and online play against a human crew.",
    points: [
      "Campaign: eight night shifts, each adding systems and a smarter crew.",
      "Endless Night: bigger crews every night, and they remember how you play.",
      "Multiplayer: operator against a human crew, with room codes and invite links.",
      "Crew practice: play the heist side offline against an automated operator.",
    ],
  },
];

/** The newest entry's date: what "seen" is recorded as. */
export const NEWEST = NEWS[0]?.date ?? "";
