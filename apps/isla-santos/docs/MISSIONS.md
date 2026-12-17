# Missions and the GPS

Single-player jobs, the markers that offer them, and the road line that leads the player to
each stop. Online, missions run on the server (docs/BACKEND.md); the client mission system
described here is registered only in offline play.

## Playing a job

- A job is offered by a **yellow glowing cylinder** on the street and a mission blip on the
  minimap and map. Walk into the cylinder, or roll to a stop in it in a car, to take the job.
- The person who gives the job waits beside the cylinder. They turn their head to you as you
  come close, and turn to face you if you stand in front of them.
- A banner names the job, the person who gives it speaks (subtitles at the bottom), and the
  objective line appears once they are done.
- Whoever you meet at a stop is standing there when you arrive.
- The current stop has a lower yellow ring, a pinned blip, and the **mission waypoint**
  (yellow): the GPS draws the way there along the roads on the minimap and the map.
- Hand-overs only count once you have slowed down in the ring (on foot, or a car rolling to a
  stop).
- The time limit counts down at the top right, turning red in its last 30 seconds.
- The job fails if you die or the time runs out. It passes at the last stop: the economy pays
  from the catalogue (base pay, plus a speed bonus that is full at the par time and falls to
  nothing at the time limit) and adds RP. The job then rests for its cooldown before its
  marker comes back.

## How it is built

| Piece | File | What it does |
|---|---|---|
| Runner | `src/client/gameplay/missions/runner.ts` | One attempt as a state machine with no rendering: stops, lines, objectives, time limit, pass and fail. Unit-tested. |
| Jobs | `src/client/gameplay/missions/jobs.ts` | The scripts: who gives the job, what is said, the objective lines. Each stop stands on the catalogue's checkpoint. |
| Catalogue | `src/shared/services/catalogMissions.ts` | Shared with the server: checkpoints, pay, RP, time limit, par time, cooldown, minimum plausible duration. |
| System | `src/client/gameplay/missions/system.ts` | Offers ready jobs (marker and blip), starts one when the player walks in, turns the runner's events into HUD lines, blips, the waypoint, sounds and the payout. |
| Markers | `src/client/gameplay/missions/markers.ts` | The glowing cylinders and rings, placed on the ground under them. |
| Cast | `src/client/gameplay/missions/cast.ts` | The job's people, made with the customisable character system (`src/client/people`), not Meshy: the giver by the start marker, and whoever waits at the current stop. Each is built once the player is within 120 m and the ground there has loaded, stands idle with the walking animator, looks at and turns to a player who comes close, and is let go of beyond 150 m. Someone no longer needed stays until the player has walked away, so nobody vanishes in view. |
| GPS planner | `src/shared/sim/nav/gps.ts` | The road line between two points on the traffic lane graph (A* by travel time), coming round when the target is behind. Unit-tested. |
| GPS system | `src/client/gameplay/gps/system.ts` | Keeps the line from the player to the waypoint (theirs or a mission's), plans again when the player leaves it, trims the part already driven. |
| Map and minimap | `src/client/ui/map/mapModel.ts` | Draw the generated street network (every street, at its real shape and width) once the world is built, the GPS line over it in the waypoint's colour, and the blips. Before the world exists they show the plan's trunk roads. |

The payout goes through `EconomyService.payout`, so the same rules apply offline and online:
a client never sends an amount. Offline the local economy checks the time limit, the
cooldown, the level and that the time taken is physically possible (the distance between the
checkpoints at 60 m/s, plus 3 s a stop).

## The jobs

| Job | Given by | Stops | Pay |
|---|---|---|---|
| Paper Trail | Marisol Vega, at the office tower door on Saltillo Ave, 16 m from where you start | Pacific Trust loading bay (Downtown, 13th St), where Teddy the bank clerk hands over the ledger, then Suds & Sons laundromat (Mission Row, Mission Ave), where Ray takes it | $3,500 + up to 25% speed bonus, 450 RP; 10 min limit, par 200 s |

The other catalogue missions (Harbor Run, Hillside Survey and so on) have no client script
yet, so they are not offered in single-player.

## Tests

- `src/client/gameplay/missions/runner.test.ts`: the runner's order of lines and objectives,
  hand-overs, the time limit, death, abandoning.
- `src/client/gameplay/missions/jobs.test.ts`: on the generated world, every place a job uses
  is outside buildings, within 30 m of a street and on its catalogue checkpoint, and the GPS
  can route between them; each of the job's people stands outside, 1.5 to 6 m from their marker.
- `src/shared/sim/nav/gps.test.ts`: lines stay on the roads, come round when the target is
  behind, and give nothing for a point at sea.
- `tests/e2e/missions.spec.ts` (Playwright, `npm run test:e2e -- missions`): Paper Trail in the
  running game, from its marker on Saltillo Ave to the payout (the GPS line to the bank bay is
  about 1,030 m for 660 m as the crow flies and plans in under 10 ms), then the cooldown and a
  run that times out. Marisol, Teddy and Ray each stand on the ground at their place when the
  player gets there, and the ones left behind have been let go of.

## Not done yet

- The job's people stand and talk in subtitles; nobody hands anything over on screen, and
  there is no voice acting or lip movement.
- The drop-off shop shows whatever sign the city generator gave it, not "Suds & Sons", and the
  bank's loading bay is a bare concrete apron.
- No cutscenes, no wanted level or chase during a job, one job only.

## Debug commands

`window.__ISLA__.call(name, ...)`:

- `missions`: the attempt in progress, the jobs offered, their markers, the job's people
  standing in the world (`cast`, with where they stand) and the results so far.
- `missionStart(id)`, `missionAbandon()`.
- `gps`: the current line (points, length, plans made, time of the last plan).
