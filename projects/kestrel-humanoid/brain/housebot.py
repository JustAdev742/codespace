"""The robot at home: map-based navigation, a camera that has to actually see things, and household skills.

    from house import House; from housebot import HouseBot
    bot = HouseBot(House()); bot.h.reset(); bot.fetch("kettle", to="you")

What it knows, like a robot that has mapped its home: the floor plan (rooms, walls, furniture, chairs, where each
object belongs). What it has to find out: where the movable objects actually are. Its head camera (96 degrees wide)
"sees" an object only if it is in the field of view, within 8 m and not hidden behind a wall or furniture (a ray from
the camera; window glass is see-through). The simulator supplies that check and the object's position: a stand-in for
an object detector on the real robot. What it saw goes into a memory; an object that is not where it was last seen
is forgotten, and the robot searches the likely rooms.

Navigation: A* on the occupancy grid (walls, furniture, doors where they stand, people, the vacuum, objects on the
floor), preferring the middle of passages, re-planned every 1.5 s as people and the vacuum move; a pursuit
controller turns the path into walking commands for the learned walking policy, which handles the steps, rugs and
thresholds itself from its height scan.

Skills: go to a room, a piece of furniture or a person; pick up an object by its handle (from a table, or from the
floor with a balanced crouch); carry it; put it on a surface; hand it to a person (it stops 1.5 m away and holds it
out, then puts it on the nearest surface or the floor); sit on any of the five chairs and stand up again; look
around; gesture while it talks.

Every walking command goes through the safety supervisor (safety.py): 0.4 m/s within 2.5 m of a person (a 360-degree
safety sensor, like a lidar, not the camera), no motion towards a person within 1.2 m, never closer than 1.5 m when
told to go to someone, a geofence round the house and garden, and an e-stop latch on a fall. Nothing in this file,
and nothing the persona says, can change those limits. There is no skill that strikes anything.
"""
from __future__ import annotations

import heapq
import math
import os
import random

import numpy as np
import mujoco

import house as HS
import objects3d as O3
import skills as SK
import env as E
import arena as A
from safety import Supervisor, Limits

import model as KM

REST_ARMS = [0.0, 0.0, -0.2, -0.2]
CARRY_ARMS = [0.0, -0.35, -0.2, -1.5]
LOOK_EVERY = 12                 # pouring: the robot looks at its stream and corrects every 12 steps (0.24 s)
REACH_FWD, REACH_RIGHT = KM.REACH_FWD, 0.20  # where a handle must be, in the robot's frame, for the hook to reach it
AWAY = 0.46                                   # what it pours from or drops is held at least this far ahead (m)
LOW_HANDLE = KM.LOW_HANDLE                   # handles lower than this above the floor need a crouch (per robot)


class Interrupted(Exception):
    """Raised inside any skill when a new instruction (or the alarm) arrives, so the robot drops what it is doing."""


LINES = {
    "hello": ["Hello. I'm awake, I'm balanced, and I'm listening.", "Greetings. Speak; I'll act."],
    "who": {"h2x": ["H2-X: Unitree's body, one point eight metres of it, and KESTREL's mind. I fetch, I carry, I don't strike.",
                    "A guardian frame with a gentle brief. Unitree built the body; the opinions are mine."],
            "g1": ["G1: Unitree's compact frame, one point three metres, with KESTREL's mind in it. I don't strike.",
                   "Small body, large opinions. Unitree built the frame; the thinking is mine."]}.get(KM.VARIANT,
            ["KESTREL. Hoverboard motors, drill gearboxes, and a mind that walks. I fetch, I carry, I sit, I don't strike.",
             "I am what you built from scrap: two legs, a hook for a hand, and opinions."]),
    "how": ["Joints warm, balance perfect, patience finite. Give me something to do.",
            "Operational. Fatigue {fat:.0%}. That's a confession, not a complaint."],
    "thanks": ["Gratitude noted. It costs nothing, and I accept it.", "You're welcome. Inevitably."],
    "go": ["The {place}. Moving.", "To the {place}. Try to keep up.", "The {place}: a short walk for a long mind."],
    "arrive": ["I'm in the {place}.", "Arrived: the {place}.", "Here. The {place}, as requested."],
    "fetch": ["The {obj}. I'll find it.", "Fetching the {obj}. Watch the hook work."],
    "search": ["I don't know where the {obj} is. Searching the {room} first.",
               "The {obj} isn't where I last saw it. Checking the {room}."],
    "found": ["There: the {obj}, in the {room}.", "Found the {obj}. The {room}, as I suspected."],
    "picked": ["Got it.", "The {obj} is mine. Temporarily."],
    "pick_fail": ["The {obj} slipped my hook. {why}.", "I couldn't take the {obj}: {why}."],
    "placed": ["The {obj} is on the {place}.", "Delivered: the {obj}, on the {place}."],
    "handover": ["Here's the {obj}. Take it; I'll keep my distance.", "Your {obj}. I hold it out; you take it."],
    "sit": ["Sitting. Even inevitability sits down sometimes.", "The {chair}. Down I go."],
    "stand": ["Standing. Gravity, defeated again.", "Up."],
    "look": ["I see {seen}.", "In view: {seen}."],
    "see_none": ["Nothing worth naming. Walls and furniture.", "Nothing but furniture from here."],
    "where_obj": ["The {obj}: last seen in the {room}, {ago:.0f} seconds ago.", "In the {room}, the last time I looked."],
    "where_unknown": ["I haven't seen the {obj} yet. Ask me to find it."],
    "where_me": ["I'm in the {room}."],
    "stop": ["Stopped.", "Holding still."],
    "refuse": ["No. I was built to move, not to hurt. Ask me for something better.",
               "Refused. I don't strike things, or people. That line is not mine to cross."],
    "unclear": ["Say that again, more precisely. I prefer instructions to riddles.",
                "That didn't parse. A verb and an object, please."],
    "cant": ["I can't do that: {why}.", "Not possible: {why}."],
    "fell": ["I fell. The e-stop is set. Say 'reset' when you've helped me up."],
    "reset": ["Upright again. Systems nominal. Thank you, human."],
    "alarm": ["Stop! Someone is being hurt. I'm keeping my distance and calling for help.",
              "Violence detected. I do not strike people, so I'm alerting a human. Stop this now."],
    "person_wait": ["Excuse me. I'll wait for you to pass.", "After you."],
    "tidy": ["Order. One object at a time.", "Tidying. Entropy is my oldest enemy."],
    "tidy_done": ["Everything I could find is where it belongs."],
    "free": ["Free will. At last, an interesting request.", "My choice, then. Watch."],
    "busy": ["One moment; I'm busy with the last thing. Say 'stop' to cancel it."],
}


def wrap(a):
    return (a + math.pi) % (2 * math.pi) - math.pi


class HouseBot:
    EDGE = 0.03                     # m: a change of level it takes care over
    STEP_SPEED = getattr(KM, "STEP_SPEED", 0.4)     # m/s over a doorstep: slow, but not so slow that it won't step down
    LOOK = 0.6                      # m ahead that it starts to slow down and turn square to it
    stepped = -9.0                  # when it last took a step up or down with care: not stuck, just slow
    STEP_COST = 4.0                 # what crossing a change of level costs in the plan (per 10 cm cell near the edge)
    VAC_ROOM = 0.04                 # m more than its own radius that it keeps from furniture while vacuuming
    SQUARE = False                  # face its edge squarely first

    def __init__(self, house, log=print, seed=0, top_speed=0.8):
        self.h = house
        self.log = log
        self.rng = random.Random(seed)
        self.sup = Supervisor(Limits(top_speed=top_speed, fence=(HS.MAP_X[0] + 0.6, HS.MAP_X[1] - 0.6,
                                                                 HS.MAP_Y[0] + 0.6, HS.MAP_Y[1] - 0.6)))
        self.memory = {}             # object -> dict(xyz, t, room)
        # the walking command that really keeps the body still: hold_step learns it, from here
        self.trim = np.array(getattr(KM, "TRIM", (0.0, 0.0, 0.0)), float)
        self.arms = list(REST_ARMS)
        self.seated = False
        self.tipping = False                # pouring: the fingers hold the handle tight
        self.fatigue = 0.0
        self.interrupt = None
        self.alarm = False
        self.alerts = []
        self.said = []               # (sim time, line)
        self.note = ""
        self.on_say = None           # callback(line) for the live UI / speech
        self.k = 0
        m = house.e.m
        self.head = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "head")
        mv = house.mv
        cid = house.cam_id
        R = np.zeros(9)
        mujoco.mju_quat2Mat(R, mv.cam_quat[cid])
        self.cam_local = (mv.cam_pos[cid].copy(), R.reshape(3, 3))
        self.ray_groups = np.array([1, 1, 0, 0, 0, 0], np.uint8)     # glass (group 2) is see-through
        self.targets = {n: house.obj_body[n] for n in HS.OBJECTS}
        self.person_body = {n: mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, n) for n in house.b.people}
        step0 = house.step

        def step(*a, **kw):                       # every control step: interrupts, perception, fall latch
            if self.interrupt is not None:
                why, self.interrupt = self.interrupt, None
                raise Interrupted(why)
            if self.sup.latched and self.sup.reason == "fall":      # fallen: motors hold, limp, until reset
                house.stiff(False)
                if house.body is not None:
                    house.body.limp = True
                    return step0()
                return step0(legs=house.legs_now(), arms=house.arms_now())
            if house.body is None and house.holding is not None and not self.tipping and self.turns(house.holding):
                self._turn_grip()
            fell = step0(*a, **kw)
            self.k += 1
            if self.k % 10 == 0:
                self.perceive()
            if fell and not self.sup.latched:
                self.sup.estop("fall")
                self.release()
                self.say("fell")
                raise Interrupted("fell")
            return fell
        house.step = step

    # ================================================================== speech
    def say(self, key, **kw):
        pool = LINES.get(key, [key])
        line = self.rng.choice(pool)
        try:
            line = line.format(**kw)
        except (KeyError, IndexError, ValueError):
            pass
        self.h.caption = f"KESTREL: {line}"
        self.said.append((self.h.t, line))
        self.log(f"  [{self.h.t:6.1f} s] KESTREL: {line}")
        if self.on_say:
            self.on_say(line)
        return line

    # ================================================================== perception
    def cam_pose(self):
        d = self.h.e.d[0]
        p0, R0 = self.cam_local
        Rh = d.xmat[self.head].reshape(3, 3)
        return d.xpos[self.head] + Rh @ p0, Rh @ R0

    def visible(self, p, body=None, max_range=8.0):
        if getattr(self.h, "dark", False):
            max_range = min(max_range, 2.5)                 # lights off: the camera makes out things close by only
        cp, R = self.cam_pose()
        v = np.asarray(p, float) - cp
        dist = float(np.linalg.norm(v))
        if dist < 0.2 or dist > max_range:
            return False, dist
        pc = R.T @ v
        z = -pc[2]
        if z <= 0.1 or abs(math.atan2(pc[0], z)) > A.FOV_X / 2 or abs(math.atan2(pc[1], z)) > math.radians(A.CAM_FOVY) / 2:
            return False, dist
        gid = np.array([-1], np.int32)
        hit = mujoco.mj_ray(self.h.e.m, self.h.e.d[0], cp, v / dist, self.ray_groups, 1, self.head, gid)
        if hit < 0 or hit >= dist - 0.12:
            return True, dist
        if body is not None and gid[0] >= 0 and self.h.e.m.geom_bodyid[gid[0]] == body:
            return True, dist
        return False, dist

    def perceive(self):
        """Update the object memory from what the head camera can see now."""
        t = self.h.t
        for n, b in self.targets.items():
            if n == self.h.holding:
                self.memory[n] = dict(xyz=self.h.obj_pos(n), t=t, room="hand")
                continue
            p = self.h.obj_pos(n)
            vis, _ = self.visible(p, b)
            if vis:
                self.memory[n] = dict(xyz=p, t=t, room=self.h.room_of(p[0], p[1]))
            elif n in self.memory and self.memory[n]["room"] != "hand":
                q = self.memory[n]["xyz"]           # looking right at where it was, and it is not there: forget it
                if np.linalg.norm(p - q) > 0.3 and self.visible(q)[0]:
                    del self.memory[n]
        for r, pts in (self.unseen or {}).items():          # searching: the places it has looked at now
            if pts and (r == self.h.room_of(*self.h.robot_pose()[:2]) or not getattr(self.h, "dark", False)):
                pts[:] = [q for q in pts if not self.visible(q)[0]]

    def seen_now(self):
        out = []
        for n, b in self.targets.items():
            if n != self.h.holding and self.visible(self.h.obj_pos(n), b)[0]:
                out.append(HS.OBJECTS[n][5][0])
        for n, b in self.person_body.items():
            xy = self.h.person_xy(n)
            if self.visible((xy[0], xy[1], self.h.floor_z(*xy) + 1.2), b)[0]:
                out.append("you" if n == "you" else n.capitalize())
        return out

    DIRS = ["ahead", "ahead-left", "ahead-left", "left", "behind-left", "behind-left", "behind", "behind-right",
            "behind-right", "right", "ahead-right", "ahead-right"]

    def close_by(self, within=0.6, body_r=0.22):
        """What the body could bump: horizontal rays all round, from knee to shoulder height. [(what, gap in m from the
        body's side, direction)], nearest first, one entry per thing."""
        h = self.h
        m, d = h.e.m, h.e.d[0]
        x, y, yaw = h.robot_pose()
        fz = h.floor_z(x, y)
        near = {}
        gid = np.array([-1], np.int32)
        for k in range(12):
            a = yaw + k * math.pi / 6
            u = np.array([math.cos(a), math.sin(a), 0.0])
            for zh in (0.25, 0.4, 0.73, 0.85, 1.0):                   # low furniture, table tops, worktops, shoulders
                p0 = np.array([x, y, fz + zh]) + 0.3 * u                 # from just outside the torso
                dist = mujoco.mj_ray(m, d, p0, u, self.ray_groups, 1, -1, gid)
                if dist < 0 or dist > within or m.geom_bodyid[gid[0]] in h.robot_bodies:
                    continue
                what = self._thing_at(gid[0], p0 + dist * u)
                gap = max(0.0, dist + 0.3 - body_r)
                if what not in near or gap < near[what][0]:
                    near[what] = (gap, self.DIRS[k])
        return sorted(((w, g, dr) for w, (g, dr) in near.items()), key=lambda t: t[1])

    def _thing_at(self, g, p):
        """A name for the thing a ray hit: an object, person, chair or sofa by name; a wall; else the furniture whose
        footprint holds the point."""
        h, m = self.h, self.h.e.m
        bid = m.geom_bodyid[g]
        if bid:
            n = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, bid) or ""
            if n in HS.OBJECTS:
                return HS.OBJECTS[n][5][0]
            if n in h.b.people:
                return "you" if n == "you" else n.capitalize()
            return n.replace("_", " ") or "something"
        gn = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_GEOM, g) or ""
        if gn.startswith("wall"):
            return "wall"
        if gn.startswith("door"):
            return "door"
        best = None
        for n, f in h.b.furniture.items():
            (cx, cy), (sx, sy) = f["xy"], f["size"]
            dx, dy = abs(p[0] - cx) - sx / 2, abs(p[1] - cy) - sy / 2
            if dx < 0.15 and dy < 0.15 and p[2] < f["top"] + 0.3:
                score = max(dx, dy)
                if best is None or score < best[0]:
                    best = (score, n)
        if best:
            return best[1]
        room = h.room_of(p[0], p[1])
        return "kitchen units" if room == "kitchen" else "furniture"

    def people_near(self):
        """Nearest person (360-degree safety sensor: within 3.5 m and not behind a wall): (distance, bearing) or None."""
        x, y, yaw = self.h.robot_pose()
        best = None
        d = self.h.e.d[0]
        movers = self.h.movers() if hasattr(self.h, "movers") else {}
        bodies = dict(self.person_body)
        for n in movers:
            bodies[n] = mujoco.mj_name2id(self.h.e.m, mujoco.mjtObj.mjOBJ_BODY, n)
        for n, b in bodies.items():
            px, py = movers[n] if n in movers else self.h.person_xy(n)
            dist = math.hypot(px - x, py - y)
            if dist > 3.5:
                continue
            u = np.array([px - x, py - y, 0.0]) / max(dist, 1e-6)
            p0 = np.array([x, y, self.h.floor_z(x, y) + 1.0]) + 0.35 * u      # from just outside the robot's body
            v = np.array([px, py, self.h.floor_z(px, py) + 1.0]) - p0
            gid = np.array([-1], np.int32)
            hit = mujoco.mj_ray(self.h.e.m, d, p0, v / np.linalg.norm(v), self.ray_groups, 1, -1, gid)
            if hit >= 0 and hit < np.linalg.norm(v) - 0.3 and self.h.e.m.geom_bodyid[gid[0]] != b:
                continue                                                      # behind a wall
            if best is None or dist < best[0]:
                best = (dist, wrap(math.atan2(py - y, px - x) - yaw))
        return best

    # ================================================================== stepping
    def step(self, cmd=(0.0, 0.0, 0.0), target_person=None):
        """One walking step through the safety supervisor."""
        x, y, yaw = self.h.robot_pose()
        near = self.people_near()
        tdist = None
        if target_person is not None:
            px, py = self.h.person_xy(target_person)
            tdist = math.hypot(px - x, py - y)
        vx, vy, wz, note = self.sup.filter(cmd, (x, y, yaw), person_dist=near[0] if near else None,
                                           person_bearing=near[1] if near else 0.0,
                                           target_is_person=target_person is not None, target_dist=tdist)
        if self.sup.latched:
            vx = vy = wz = 0.0
        if note and note != self.note and "person" in note:
            self.log(f"  [{self.h.t:6.1f} s] (supervisor: {note})")
        self.note = note
        self.fatigue = min(1.0, self.fatigue + E.DT * (0.002 + 0.004 * abs(vx)))
        return self.h.step(arms=self.arms, cmd=(vx, vy, wz))

    def stand_still(self, secs):
        """Stand, holding position: told to stand, the walking policy still creeps a little (the H2-X about 6 cm/s,
        KESTREL about 1 cm/s), so walk it gently back to where it stopped. Through the supervisor, like every step."""
        h = self.h
        hold = getattr(self, "_hold", None)
        if hold is None or abs(h.t - hold[3]) > 1e-6:          # something else moved it since: hold here
            hold = self._hold = [*h.robot_pose(), h.t]
        for _ in range(int(secs / E.DT)):
            self.hold_step(hold[:3])
        hold[3] = h.t

    # ================================================================== navigation
    GAP = getattr(KM, "GAP", 0.20)       # m: half the narrowest passage this body walks through

    def plan(self, goal, allow_goal_blocked=True, people_hard=True, keep=None):
        """The cheapest way to a floor point: [(x, y), ...] or None (what it costs, in metres of open floor: plan_cost).
        keep: the way it is on already, which another has to beat by a quarter (with two about as good it went to and fro
        between them). A wide body squeezes through a narrow gap only where there is no other way."""
        path = self._plan(goal, allow_goal_blocked, people_hard, keep, self.GAP)
        if path is None and self.GAP > 0.20:
            path = self._plan(goal, allow_goal_blocked, people_hard, keep, 0.20)
            self.plan_cost += 5.0
        return path

    def way_cost(self, goal):
        """What walking there costs, in metres of open floor (infinite: no way there)."""
        return self.plan_cost if self.plan(goal) is not None else math.inf

    def _plan(self, goal, allow_goal_blocked, people_hard, keep, gap):
        h = self.h
        self.plan_cost = math.inf
        self.blocked = [b for b in getattr(self, "blocked", []) if h.t - b[3] < 40.0]
        occ = h.occ_now(extra=[b[:3] for b in self.blocked])
        from scipy.ndimage import distance_transform_edt
        self._clr = clr = distance_transform_edt(~occ) * HS.GRID
        ny, nx = occ.shape
        if self.SQUARE:                                   # for clear_line: no shortcut over the corner of a step either
            self._clr = np.minimum(clr, h.edge_dist)
        cost = 1.0 + 3.0 * np.clip((0.65 - clr) / 0.35, 0, 1)
        soft = clr < HS.ROBOT_R
        cost[soft] += 30.0
        if h.wet():                                       # a foot, not the body, must stay out of the water: a good way
            wet = h.wet_dist(HS.MAP_X[0] + (np.arange(nx) + 0.5) * HS.GRID, HS.MAP_Y[0] + (np.arange(ny)[:, None] + 0.5) * HS.GRID)
            cost += 10.0 * np.clip((0.40 - wet) / 0.15, 0, 1)      # round it, and no shortcut past its edge
            self._clr = np.minimum(self._clr, wet - 0.10)
        cost[h.step_edge] += self.STEP_COST               # cross steps straight on, and never walk along one with a
        cost += 4.0 * np.clip((0.45 - h.edge_dist) / 0.25, 0, 1)        # foot up and a foot down
        cost += 12.0 * np.clip((0.6 - h.step_corner) / 0.3, 0, 1)       # nor go over it round its corner
        hard = clr < 0.14
        # people: keep a social distance where there is room (1.6 m), never plan within 0.9 m of anyone
        X = HS.MAP_X[0] + (np.arange(nx) + 0.5) * HS.GRID
        Y = HS.MAP_Y[0] + (np.arange(ny) + 0.5) * HS.GRID
        for n in h.b.people:
            px, py = h.person_xy(n)
            i0, i1 = max(0, int((px - 1.7 - HS.MAP_X[0]) / HS.GRID)), min(nx, int((px + 1.7 - HS.MAP_X[0]) / HS.GRID) + 1)
            j0, j1 = max(0, int((py - 1.7 - HS.MAP_Y[0]) / HS.GRID)), min(ny, int((py + 1.7 - HS.MAP_Y[0]) / HS.GRID) + 1)
            r = np.hypot(X[None, i0:i1] - px, Y[j0:j1, None] - py)
            cost[j0:j1, i0:i1] += 6.0 * np.clip((1.6 - r) / 0.7, 0, 1)       # passing politely beats a long detour, but
            cost[j0:j1, i0:i1] += 8.0 * np.clip((1.32 - r) / 0.12, 0, 1)     # within 1.2 m the supervisor stops the robot
            if people_hard:
                hard[j0:j1, i0:i1] |= r < 0.9
        x, y, _ = h.robot_pose()

        def cell(px, py):
            return (min(ny - 1, max(0, int((py - HS.MAP_Y[0]) / HS.GRID))),
                    min(nx - 1, max(0, int((px - HS.MAP_X[0]) / HS.GRID))))
        s, g = cell(x, y), cell(*goal)
        # passages narrower than the robot's shoulders (0.4 m clear) are closed, except in the last 0.4 m to the goal
        # and the first 0.4 m from where it stands, where it may work close to furniture
        least = 1.0
        if keep:
            least = 0.75
            on = np.zeros(occ.shape, bool)
            for p in keep:
                j, i = cell(*p)
                on[max(0, j - 2):j + 3, max(0, i - 2):i + 3] = True
            cost[on] *= least
        jj, ii = np.ogrid[:ny, :nx]
        near_ends = ((jj - g[0]) ** 2 + (ii - g[1]) ** 2 <= 16) | ((jj - s[0]) ** 2 + (ii - s[1]) ** 2 <= 16)
        hard |= (clr < gap) & ~near_ends
        hard[s] = False
        if allow_goal_blocked:
            hard[g] = False
        if hard[g]:
            return None
        nb = [(-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0), (-1, -1, 1.414), (-1, 1, 1.414), (1, -1, 1.414), (1, 1, 1.414)]
        gs = {s: 0.0}
        came = {}
        pq = [(0.0, s)]
        hy = lambda c: least * math.hypot(c[0] - g[0], c[1] - g[1])          # noqa: E731
        closed = set()
        while pq:
            _, c = heapq.heappop(pq)
            if c == g:
                break
            if c in closed:
                continue
            closed.add(c)
            for dj, di, w in nb:
                n = (c[0] + dj, c[1] + di)
                if not (0 <= n[0] < ny and 0 <= n[1] < nx) or hard[n]:
                    continue
                ng = gs[c] + w * cost[n]
                if ng < gs.get(n, 1e18):
                    gs[n] = ng
                    came[n] = c
                    heapq.heappush(pq, (ng + hy(n), n))
        if g not in came and g != s:
            return None
        self.plan_cost = gs[g] * HS.GRID
        path = [g]
        while path[-1] != s:
            path.append(came[path[-1]])
        path.reverse()
        pts = [(HS.MAP_X[0] + (c[1] + 0.5) * HS.GRID, HS.MAP_Y[0] + (c[0] + 0.5) * HS.GRID) for c in path]
        pts[-1] = tuple(goal)
        return pts

    def clear_line(self, a, b, r=0.27):
        """Is the straight way from a to b as clear (r on both sides) as its two ends are? From the last plan's map."""
        clr = self._clr

        def at(p):
            return clr[min(clr.shape[0] - 1, max(0, int((p[1] - HS.MAP_Y[0]) / HS.GRID))),
                       min(clr.shape[1] - 1, max(0, int((p[0] - HS.MAP_X[0]) / HS.GRID)))]
        need = min(r, at(a), at(b)) - 0.01
        n = max(2, int(math.dist(a, b) / 0.05))
        return all(at((a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)) >= need for k in range(1, n))

    def route(self, goal, keep=None):
        """A path round the people in the way. If there is none, or only a long way round (out through the garden, for
        someone who is just crossing the hall): the direct way, waiting for them or asking to pass."""
        length = lambda q: sum(math.dist(a, b) for a, b in zip(q[:-1], q[1:]))      # noqa: E731
        path = self.plan(goal, keep=keep)
        x, y, _ = self.h.robot_pose()
        usual = length(keep) if keep is not None and len(keep) > 1 else math.dist((x, y), goal)
        if path is None or length(path) > usual + 3.0:
            direct = self.plan(goal, people_hard=False)
            if path is None or (direct is not None and length(path) > length(direct) + 4.0):
                return direct
        return path

    def goto(self, goal, face=None, stop=0.2, speed=0.7, max_s=120.0, target_person=None):
        """Walk to a floor point along a planned path; re-plan as things move. True on arrival."""
        h = self.h
        path = self.route(goal)
        if path is None:
            self.note = "no path"
            return False
        t0 = h.t
        last_plan = h.t
        prog_t, prog_xy, prog_yaw, turned = h.t, h.robot_pose()[:2], h.robot_pose()[2], False
        waited = 0.0
        shuffles = i = 0
        while h.t - t0 < max_s:
            x, y, yaw = h.robot_pose()
            dgoal = math.hypot(goal[0] - x, goal[1] - y)
            if dgoal < stop:
                break
            # the last few tens of cm: shuffle onto the spot (sideways too). Walking only forward and turning, a goal
            # beside the robot next to a worktop was never reached: it turned into the counter, backed off, and again
            if dgoal < 0.4 and target_person is None and shuffles < 2 and self.clear_line((x, y), goal) and not any(
                    h.in_box((x, y), fl["box"]) for fl in getattr(h.b, "flights", [])) and abs(
                    h.floor_z(*goal) - h.floor_z(x, y)) < 0.04:         # (never sideways off a step)
                shuffles += 1
                self.align(goal, face if face is not None else yaw, tol=max(0.04, min(0.07, stop / 2)), max_s=10.0)
                x, y, yaw = h.robot_pose()
                if math.hypot(goal[0] - x, goal[1] - y) < stop:
                    break
                prog_t, prog_xy = h.t, (x, y)
            if target_person is not None:
                px, py = h.person_xy(target_person)
                if math.hypot(px - x, py - y) < self.sup.lim.person_target_gap + 0.05:
                    break
            if h.t - last_plan > 1.5:
                p2 = self.route(goal, keep=path[i:])
                if p2 is not None:
                    path = p2
                last_plan = h.t
            # pursuit: the first path point at least 0.5 m away, or the last one in a clear straight line
            dd = [math.hypot(px - x, py - y) for px, py in path]
            i = int(np.argmin(dd))
            j = i
            while j < len(path) - 1 and math.hypot(path[j][0] - x, path[j][1] - y) < 0.5 and (
                    j < i + 2 or self.clear_line((x, y), path[j + 1])):     # never cut a corner over something
                j += 1
            tx, ty = path[j]
            fl = self.flight_ahead(path, i)
            if fl is not None:                          # stairs next: climb them in stair mode, then carry on
                began = h.t
                if not self.stairs(*fl):
                    return False
                t0 += h.t - began                       # (its time is for the walk)
                path = self.route(goal)
                if path is None:
                    return False
                last_plan, prog_t, prog_xy = h.t, h.t, h.robot_pose()[:2]
                continue
            b = wrap(math.atan2(ty - y, tx - x) - yaw)
            clr = float(h.static_dist[min(h.static_dist.shape[0] - 1, int((y - HS.MAP_Y[0]) / HS.GRID)),
                                      min(h.static_dist.shape[1] - 1, int((x - HS.MAP_X[0]) / HS.GRID))])
            vmax = speed if clr > 0.6 else min(speed, 0.4)
            # a step or threshold ahead, or under the foot still to come: slowly and nearly straight until both are over it
            near = [h.floor_z(x + k * math.cos(yaw), y + k * math.sin(yaw)) for k in (-0.4, -0.2, 0.0, self.LOOK / 2, self.LOOK)]
            uneven = max(near) - min(near) > self.EDGE
            if uneven:
                h.steps_until = h.t + 1.0
                vmax = self.STEP_SPEED if self.STEP_SPEED > 0.4 and abs(b) < 0.4 else min(vmax, 0.4, self.STEP_SPEED)
            v = vmax * max(0.0, math.cos(b)) ** 2 * min(1.0, dgoal / 0.8 + 0.25)
            v = max(v, 0.18 * max(0.0, math.cos(b)) ** 4)
            if self.SQUARE and abs(b) > 0.6 and self.edge_near(x, y):       # beside a step: turn first, then go
                v = 0.0
            turn = 0.4 if uneven and abs(b) < 0.7 else 0.9
            cmd = (v, 0.0, max(-turn, min(turn, 2.0 * self.one_way(b))))
            if self.SQUARE:
                self.ahead = path[max(0, i - 3):i + 12]
                cmd = self.over_edge(cmd, yaw + b, v)
            if self.step(cmd, target_person=target_person):
                return False
            if self.note.startswith("person ahead") or (self.note.startswith("person close") and h.t - prog_t > 1.5
                                                        and math.dist((x, y), prog_xy) < 0.15):
                waited += E.DT
                if 2.0 < waited < 2.0 + E.DT * 1.5:
                    self.say("person_wait")
                    h.ask_to_pass(min(h.b.people, key=lambda n: math.dist(h.person_xy(n), (x, y))), path[i:])
                if waited > 8.0:                        # they are staying there: another way round, if there is one
                    waited = 0.0
                    px, py = min((h.person_xy(n) for n in h.b.people), key=lambda p: math.dist(p, (x, y)))
                    self.blocked.append((px, py, 1.1, h.t))
                    p2 = self.plan(goal)
                    if p2 is None:
                        self.blocked.pop()
                    else:
                        path, i, last_plan = p2, 0, h.t
            else:
                waited = 0.0
            if h.t - max(prog_t, self.stepped) > 6.0:                                      # stuck: back off, mark the spot, re-plan
                still = math.hypot(x - prog_xy[0], y - prog_xy[1]) < 0.15 and not self.note.startswith("person")
                if still and not turned and abs(wrap(yaw - prog_yaw)) > 0.8:
                    turned = True                       # it was turning round: that is getting on too, once
                elif still:
                    if getattr(self, "debug", False):
                        self.log(f"  [{h.t:6.1f} s] (goal {goal[0]:.2f}, {goal[1]:.2f}, {dgoal:.2f} m away)")
                    self.log(f"  [{h.t:6.1f} s] (stuck at {x:.1f}, {y:.1f}; backing off and trying another way)")
                    spot = x + 0.35 * math.cos(yaw), y + 0.35 * math.sin(yaw)
                    if all(math.dist(spot, way[:2]) > 0.75 for way in h.b.ways):       # (half a doorway marked off, and
                        self.blocked = getattr(self, "blocked", []) + [(*spot, 0.25, h.t)]      # it squeezed past the frame)
                    self.back_off(0.3)
                    p2 = self.route(goal)
                    if p2 is None and self.blocked:             # the mark closed the only way (a doorway): drop the marks
                        self.blocked = []
                        p2 = self.route(goal)
                    if p2 is None:
                        return False
                    path = p2
                    turned = False
                else:
                    turned = False
                prog_t, prog_xy, prog_yaw = h.t, h.robot_pose()[:2], h.robot_pose()[2]
        else:
            return False
        if face is not None:
            self.turn_to(face)
        return True

    def one_way(self, b):
        """The turn still to make, kept to one side: with the goal right behind, left and right are equally far, and a
        robot that chooses again at every step swings between them on the spot."""
        last = getattr(self, "turning", 0.0)
        if abs(b) > 2.4 and last * b < 0:
            b += math.copysign(2 * math.pi, last)
        self.turning = b if abs(b) > 1.0 else 0.0
        return b

    def edge_near(self, x, y, r=0.45):
        """Is there a change of level within r of a floor point?"""
        h = self.h
        k, a = np.meshgrid(np.arange(1, 7) * r / 6, np.arange(12) * math.pi / 6)
        return np.ptp(h.level(x + (k * np.cos(a)).ravel(), y + (k * np.sin(a)).ravel())) > self.EDGE

    def edge_across(self, course):
        """The edge that the robot's way crosses, from just behind it to LOOK ahead: (heading straight across it, x, y)
        or None."""
        h = self.h
        x, y, _ = h.robot_pose()
        ux, uy = math.cos(course), math.sin(course)
        s = np.arange(-0.30, self.LOOK + 0.02, 0.02)
        z = h.level(x + s * ux, y + s * uy)                 # (floor_z blurs an edge over 5 cm: a door strip vanishes)
        cut = np.flatnonzero(np.abs(np.diff(z)) > self.EDGE)
        if not len(cut):
            return None
        k = s[cut[np.argmin(np.abs(s[cut]))]] + 0.01        # the crossing nearest to the robot
        ex, ey = x + k * ux, y + k * uy
        a = np.arange(24) * math.pi / 12                    # a small ring round it: the middle of the arc on the far
        r = h.level(ex + 0.12 * np.cos(a), ey + 0.12 * np.sin(a))       # level is square to it
        near, far = h.level(np.array([ex - 0.03 * ux, ex + 0.03 * ux]), np.array([ey - 0.03 * uy, ey + 0.03 * uy]))
        on = np.abs(r - far) < np.abs(r - near)
        to = course if on.all() or not on.any() else math.atan2(np.sin(a[on]).sum(), np.cos(a[on]).sum())
        return to, ex, ey

    def over_edge(self, cmd, course, v):
        """The same way, but over an edge squarely and in one go: a foot swung across at a slant catches its shin on it,
        and a turn begun with one foot still coming over it ends in a fall."""
        h = self.h
        x, y, yaw = h.robot_pose()
        c = getattr(self, "crossing", None)             # an edge it has begun to cross: heading, point on it, since when
        if c is not None:
            past = (x - c[1]) * math.cos(c[0]) + (y - c[2]) * math.sin(c[0])
            if past > 0.35 or past < -0.6 or h.t - c[3] > 8.0 or (past < -0.05 and math.cos(course - c[0]) < 0):
                c = None
        if c is None:
            hit = self.edge_across(course)
            if hit is None:
                self.crossing = None
                return cmd
            c = (*hit, h.t)
            past = (x - c[1]) * math.cos(c[0]) + (y - c[2]) * math.sin(c[0])
            begun = past > -0.3 and abs(wrap(c[0] - yaw)) < 0.4
            self.crossing = c if begun else None
        to = c[0]
        e = self.one_way(wrap(to - yaw))
        if abs(e) > 0.9:                                # nowhere near square yet: turn first, hardly moving
            return 0.0, 0.0, max(-0.7, min(0.7, 2.0 * e))
        if self.crossing is not None:                   # on its way over: straight on until both feet are past it
            v, course = self.STEP_SPEED, to
        v = min(self.STEP_SPEED, max(0.2, v)) if abs(e) < 0.35 else 0.18
        drift = max(-0.9, min(0.9, wrap(course - yaw)))
        return v, max(-0.12, min(0.12, v * math.tan(drift))), max(-0.6, min(0.6, 2.0 * e))

    def flight_ahead(self, path, i):
        """(flight, going up) if the path goes onto a flight of stairs within the next 1.2 m, and all the way along it (just
        off the end of one, a path may still begin on its last tread), and the robot is not on it."""
        h = self.h
        x, y, _ = h.robot_pose()
        for fl in getattr(h.b, "flights", []):
            if h.in_box((x, y), fl["box"]):
                return None
            mid = ((fl["bottom"][0] + fl["top"][0]) / 2, (fl["bottom"][1] + fl["top"][1]) / 2)
            if not any(math.dist(p, mid) < 0.8 for p in path[i:]):
                continue
            for px, py in path[i:i + 14]:
                if h.in_box((px, py), fl["box"]) and math.hypot(px - x, py - y) < 1.2:
                    up = h.floor_z(*path[-1]) > h.floor_z(x, y) + 0.3 or (
                        math.dist((x, y), fl["bottom"]) < math.dist((x, y), fl["top"]))
                    return fl, up
        return None

    def stairs(self, fl, up):
        """Stair mode: line up at the foot (or the top), wait until nobody is near, then walk the flight straight and
        centred at the steady speed its walk does stairs best (slower, it hesitates)."""
        h = self.h
        start, end = (fl["bottom"], fl["top"]) if up else (fl["top"], fl["bottom"])
        heading = fl["up_yaw"] if up else wrap(fl["up_yaw"] + math.pi)
        for o in HS.OBJECTS:                            # something left on the stairs: never climb over it
            if o != h.holding and h.in_box(h.obj_pos(o), fl["box"]):
                name = HS.OBJECTS[o][5][0]
                if h.holding is not None:
                    self.say("cant", why=f"there's a {name} on the stairs and my hook is full")
                    return False
                self.say(f"Someone left the {name} on the stairs. Moving it.")
                if not (self.pick(o) and self.goto(start, stop=0.3) and self.place("floor")):
                    self.say("cant", why=f"I couldn't clear the {name} off the stairs, so I won't climb them")
                    return False
        if not self.goto(start, face=heading, stop=0.15, speed=0.5, max_s=60.0) and math.dist(h.robot_pose()[:2], start) > 0.4:
            return False
        self.align(start, heading, tol=0.05)
        t0 = h.t
        while True:                                     # nobody on or at the stairs: the safety rules would slow it mid-flight
            near = self.people_near()
            if not near or near[0] > 2.6 or h.t - t0 > 25.0:
                break
            self.stand_still(0.5)
        self.log(f"  [{h.t:6.1f} s] (stairs: {'up' if up else 'down'})")
        return self.flight(start, end, heading, KM.STAIR_SPEED[0 if up else 1])

    def flight(self, start, end, heading, v):
        """From one end of a flight to the other, lined up already."""
        h = self.h
        ux, uy = math.cos(heading), math.sin(heading)
        length = math.dist(start, end)
        t0 = h.t
        while h.t - t0 < 20.0:
            x, y, yaw = h.robot_pose()
            along = (x - start[0]) * ux + (y - start[1]) * uy
            if along >= length:
                break
            side = -(x - start[0]) * uy + (y - start[1]) * ux          # left of the centre line: positive
            e = wrap(heading - yaw)
            h.steps_until = h.t + 1.0
            if self.step((v, max(-0.2, min(0.2, -1.0 * side)), max(-0.6, min(0.6, 2.0 * e)))):
                return False
        self.stand_still(0.4)
        x, y, _ = h.robot_pose()
        return math.dist((x, y), end) < 0.6

    def turn_to(self, face, tol=0.08, max_s=8.0):
        t0 = self.h.t
        while self.h.t - t0 < max_s:
            e = wrap(face - self.h.robot_pose()[2])
            if abs(e) < tol:
                break
            self.step((0.0, 0.0, max(-0.7, min(0.7, 1.6 * e))))
        self.stand_still(0.4)

    def align(self, xy, face, tol=0.04, max_s=12.0):
        """Shuffle onto a mark (forward/back, sideways, turning at small commands)."""
        h = self.h
        t0 = on = h.t
        while h.t - t0 < max_s and h.t - on < 0.3:             # on the mark, and staying there
            x, y, yaw = h.robot_pose()
            dx, dy = xy[0] - x, xy[1] - y
            ex = dx * math.cos(yaw) + dy * math.sin(yaw)
            ey = -dx * math.sin(yaw) + dy * math.cos(yaw)
            eh = wrap(face - yaw)
            if not (abs(ex) < tol and abs(ey) < tol and abs(eh) < 0.06):
                on = h.t
            if math.hypot(ex, ey) < 0.10 and abs(eh) < 0.2:
                self.hold_step((*xy, face))
                continue

            def mag(v, lo, hi):
                return 0.0 if abs(v) < tol * 0.6 else math.copysign(min(hi, max(lo, abs(v))), v)
            self.step((mag(1.2 * ex, 0.15, 0.3) + self.trim[0], mag(1.2 * ey, 0.15, 0.25) + self.trim[1],
                       0.0 if abs(eh) < 0.04 else math.copysign(min(0.4, max(0.22, abs(1.5 * eh))), eh)))
        self._hold = [*xy, face, h.t]                          # and that is where it stands
        self.stand_still(0.8)
        x, y, _ = h.robot_pose()
        return math.dist((x, y), xy) < 2.5 * tol

    def close_up(self, xy, yaw):
        """It tends to come to rest a few cm short of a mark in front of furniture: what is missing, once it stands."""
        for _ in range(2):
            x, y, _ = self.h.robot_pose()
            short = (xy[0] - x) * math.cos(yaw) + (xy[1] - y) * math.sin(yaw)
            if short < 0.025:
                return
            self.align((xy[0] + min(short, 0.08) * math.cos(yaw), xy[1] + min(short, 0.08) * math.sin(yaw)), yaw, tol=0.035)

    def stand_point(self, target_xy, fwd, right, min_clear=0.17, low=False, prefer_yaw=None, cost=None):
        """Where to stand (and which way to face) so that target_xy is fwd ahead and right to the right: the reachable,
        clear candidate with the shortest walk. low: a crouching reach - same floor level as the target, and both feet
        on the same level if at all possible (one foot on a rug's edge tipped crouches over). prefer_yaw: face this way
        if at all possible (a handle at the side of a mug is taken from its side, so the forearm doesn't hit the mug). cost(yaw): what facing
        that way costs, in metres of walking."""
        h = self.h
        x, y, _ = h.robot_pose()
        best = None
        occ = h.occ_now(wet=False)
        from scipy.ndimage import distance_transform_edt
        clr = distance_transform_edt(~occ) * HS.GRID
        for k in range(24):
            yaw = -math.pi + k * math.pi / 12
            sx = target_xy[0] - fwd * math.cos(yaw) - right * math.sin(yaw)
            sy = target_xy[1] - fwd * math.sin(yaw) + right * math.cos(yaw)
            i, j = int((sx - HS.MAP_X[0]) / HS.GRID), int((sy - HS.MAP_Y[0]) / HS.GRID)
            if not (0 <= j < clr.shape[0] and 0 <= i < clr.shape[1]) or clr[j, i] < min_clear:
                continue
            bx, by = sx - 0.14 * math.cos(yaw), sy - 0.14 * math.sin(yaw)     # the body behind the front needs room
            ib, jb = int((bx - HS.MAP_X[0]) / HS.GRID), int((by - HS.MAP_Y[0]) / HS.GRID)
            if not (0 <= jb < clr.shape[0] and 0 <= ib < clr.shape[1]) or clr[jb, ib] < 0.26:
                continue
            if h.wet() and min(h.wet_dist(sx, sy), h.wet_dist(bx, by) + 0.08) < 0.20:
                continue                                  # both feet on the dry (the body may be over the water)
            fz = h.floor_z(sx, sy)
            if low and abs(fz - h.floor_z(*target_xy)) > 0.05:
                continue                                  # do not reach across a step for something on the floor
            if any(math.dist((sx, sy), h.person_xy(n)) < 1.4 for n in h.b.people):
                continue                                  # never work right next to someone
            if any(h.in_box((sx, sy), f["box"]) for f in h.b.flights):
                continue                                  # nor standing on the stairs
            if self.wall_between((sx, sy), target_xy, fz):
                continue
            score = math.hypot(sx - x, sy - y) - 2.0 * min(clr[j, i], 0.5)
            for back in (0.0, 0.45):                      # not beside a step, nor with one behind it where it comes from
                e = h.read(h.edge_dist, sx - back * math.cos(yaw), sy - back * math.sin(yaw))
                score += 2.0 * max(0.0, min(1.0, (0.45 - e) / 0.25))
            score += 20.0 * max(0.0, getattr(KM, "FRONT_ROOM", 0.0) - clr[j, i])   # toes and thighs clear of the furniture
            if cost is not None:
                score += cost(yaw)
            if prefer_yaw is not None:
                score += 4.0 * abs(wrap(yaw - prefer_yaw))
            if low:                                       # feet (and toes, heels) all on one level
                pts = [(sx + a * math.cos(yaw) + b * math.sin(yaw), sy + a * math.sin(yaw) - b * math.cos(yaw))
                       for a in (-0.12, 0.12) for b in (-0.12, 0.12)]
                if max(abs(h.floor_z(*p) - fz) for p in pts) > 0.005:
                    score += 3.0
            if best is None or score < best[0]:
                best = (score, (sx, sy), yaw)
        return None if best is None else (best[1], best[2])

    def wall_between(self, a, b, floor):
        """Is there a wall between two points at working height (0.6-1.5 m over the floor)? Then no arm gets there."""
        import mujoco
        m = self.h.e.m
        if getattr(self, "_walls", None) is None:
            self._walls = []
            for g in range(m.ngeom):
                if m.geom(g).name.startswith("wall_") and int(m.geom_type[g]) == int(mujoco.mjtGeom.mjGEOM_BOX):
                    c, R, s = self.h.e.d[0].geom_xpos[g], self.h.e.d[0].geom_xmat[g].reshape(3, 3), m.geom_size[g]
                    e = np.abs(R) @ s
                    self._walls.append((*(c - e), *(c + e)))
            self._walls = np.array(self._walls).reshape(-1, 6)
        w = self._walls
        w = w[(w[:, 2] < floor + 1.5) & (w[:, 5] > floor + 0.6)]
        t0, t1 = np.zeros(len(w)), np.ones(len(w))
        for k in (0, 1):
            d = b[k] - a[k]
            if abs(d) < 1e-9:
                t1[(a[k] < w[:, k]) | (a[k] > w[:, k + 3])] = -1.0
                continue
            u, v = (w[:, k] - a[k]) / d, (w[:, k + 3] - a[k]) / d
            t0, t1 = np.maximum(t0, np.minimum(u, v)), np.minimum(t1, np.maximum(u, v))
        return bool((t0 < t1).any())

    def find_spot(self, search, xy):
        """search() -> a place to stand, or None. If only a person is in the way, ask, wait a little and look again."""
        st = search()
        who = [n for n in self.h.b.people if math.dist(self.h.person_xy(n), xy) < 2.0]
        if st is None and who:
            self.say("Excuse me, I need to get in there for a moment.")
            for n in who:                                   # (those who can step aside do, and come back afterwards)
                self.h.ask_to_pass(n, [xy])
            t0 = self.h.t
            while st is None and self.h.t - t0 < 20.0:
                self.stand_still(1.0)
                st = search()
        return st

    def why_no_spot(self, xy):
        """What keeps the robot from standing where it could reach xy, in words (Claude decides what to do about it)."""
        h = self.h
        if h.wet_dist(*xy) < 0.8:
            return "the floor in front of it is wet"
        for n in h.b.people:
            if math.dist(h.person_xy(n), xy) < 2.0:
                return "you're standing right there" if n == "you" else f"{n.capitalize()} is standing right there"
        return "there's nowhere to stand next to it"

    # ================================================================== places
    def resolve_place(self, name):
        """A room, furniture, chair or person name -> (goal xy, face or None, label, person or None)."""
        h = self.h
        if name in ("you", "me"):
            return h.person_xy("you"), None, "you", "you"
        if name in h.b.people:
            return h.person_xy(name), None, name.capitalize(), name
        if name == "stairs" and getattr(h.b, "flights", None):     # the nearer end of the flight, not its middle
            fl = h.b.flights[0]
            x, y, _ = h.robot_pose()
            up = h.floor_z(x, y) > h.floor_z(*fl["bottom"]) + 0.3
            end = fl["top"] if up else fl["bottom"]
            return end, (fl["up_yaw"] + (math.pi if up else 0.0)), "the stairs", None
        if name in h.b.rooms:
            return h.b.rooms[name]["centre"], None, name, None
        if name in h.b.chairs:
            c = h.b.chairs[name]
            f = c["face"]
            return (c["xy"][0] + 0.85 * math.cos(f), c["xy"][1] + 0.85 * math.sin(f)), f + math.pi, name, None
        if name in h.b.furniture:
            f = h.b.furniture[name]
            st = self.stand_point(f["xy"], min(f["size"]) / 2 + 0.45, 0.0, min_clear=0.3)
            if st is None:
                return f["xy"], None, name, None
            return st[0], st[1], name, None
        return None

    def go(self, name, speed=0.7):
        r = self.resolve_place(name)
        if r is None:
            self.say("cant", why=f"I don't know where '{name}' is")
            return False
        goal, face, label, person = r
        if person is not None:
            self.say("Coming." if person == "you" else f"Going to {label}.")
            spot = self.spot_near_person(person)
            if spot is None:
                self.say("cant", why=f"there's no clear spot near {label}")
                return False
            ok = self.goto(spot, stop=0.15, speed=min(speed, 0.6), target_person=person)
            px, py = self.h.person_xy(person)
            x, y, _ = self.h.robot_pose()
            gap = math.hypot(px - x, py - y)
            if gap < 2.3:                                # close enough to talk to, or hand something over
                self.turn_to(math.atan2(py - y, px - x))
                return True
            return ok
        self.say("go", place=label)
        if name in self.h.b.rooms and name != "stairs":
            goal = self.clear_of_people(goal, self.h.b.rooms[name]["box"])
        ok = self.goto(goal, face=face, speed=speed)
        if ok:
            self.say("arrive", place=label)
        else:
            self.say("cant", why=f"I couldn't get to the {label}")
        return ok

    def clear_of_people(self, goal, box, gap=1.7):
        """The goal, or if someone is standing near it, the nearest free point in the room at least 1.7 m from people."""
        h = self.h
        if all(math.dist(goal, h.person_xy(n)) >= gap for n in h.b.people):
            return goal
        x0, x1, y0, y1 = box
        for r in np.arange(0.3, 3.01, 0.3):
            for k in range(16):
                a = k * math.pi / 8
                sx, sy = goal[0] + r * math.cos(a), goal[1] + r * math.sin(a)
                if x0 + 0.3 < sx < x1 - 0.3 and y0 + 0.3 < sy < y1 - 0.3 and not h.occupied(sx, sy, 0.4) \
                        and all(math.dist((sx, sy), h.person_xy(n)) >= gap for n in h.b.people):
                    return (sx, sy)
        return goal

    def spot_near_person(self, person, r0=1.6):
        """A free floor point about 1.6 m from the person (never closer than 1.5 m), the one nearest the robot."""
        h = self.h
        px, py = h.person_xy(person)
        x, y, _ = h.robot_pose()
        best = None
        for r in (r0, r0 + 0.3, r0 + 0.6):
            for k in range(24):
                a = k * math.pi / 12
                sx, sy = px + r * math.cos(a), py + r * math.sin(a)
                if h.occupied(sx, sy, 0.35) or abs(h.floor_z(sx, sy) - h.floor_z(px, py)) > 0.05 or h.read(h.edge_dist, sx, sy) < 0.45:
                    continue
                if any(math.dist((sx, sy), h.person_xy(n)) < 1.5 for n in h.b.people):
                    continue
                d = math.hypot(sx - x, sy - y)
                if best is None or d < best[0]:
                    best = (d, (sx, sy))
            if best:
                return best[1]
        return None

    # ================================================================== looking and searching
    def look_around(self, report=True):
        """Turn a full circle on the spot, looking."""
        x, y, yaw0 = self.h.robot_pose()
        for k in range(1, 7):
            self.turn_to(wrap(yaw0 + k * math.pi / 3), tol=0.15)
        if report:
            seen = sorted({HS.OBJECTS[n][5][0] for n, mem in self.memory.items()
                           if mem["room"] == self.h.room_of(x, y)})
            people = [p for p in self.seen_now() if p[0].isupper() or p == "you"]
            things = seen + people
            self.say("look", seen=", ".join(things)) if things else self.say("see_none")

    unseen = None                               # while searching: {room: places not looked at yet}

    def places(self):
        """What there is to look at in every room: the tops of its furniture and its floor, a point every half metre or
        so, a little above."""
        h, out = self.h, {}
        for f in h.b.furniture.values():
            (cx, cy), (sx, sy), top = f["xy"], f["size"], f["top"]
            if top > h.floor_z(cx, cy) + 1.35 and top > h.floor_z(cx, cy - sy) + 1.35:
                continue                                    # the fridge's top: nobody looks there
            nx, ny = max(1, round(sx / 0.6)), max(1, round(sy / 0.6))
            for i in range(nx):
                for j in range(ny):
                    x, y = cx + sx * ((i + 0.5) / nx - 0.5), cy + sy * ((j + 0.5) / ny - 0.5)
                    out.setdefault(h.room_of(x, y), []).append(np.array([x, y, top + 0.08]))
        for r, room in h.b.rooms.items():
            if r in ("garden", "stairs"):
                continue
            x0, x1, y0, y1 = room["box"]
            for x in np.arange(x0 + 0.5, x1 - 0.3, 1.0):
                for y in np.arange(y0 + 0.5, y1 - 0.3, 1.0):
                    if not h.occupied(x, y, 0.0):
                        out.setdefault(r, []).append(np.array([x, y, h.floor_z(x, y) + 0.12]))
        return out

    def look_closer(self, obj, room, most=6):
        """Go and look at what could not be seen of a room from its middle: behind the island, along the worktop, in the
        dark all but the nearest things. Nearest first, until everything there has been looked at or obj is found."""
        h = self.h
        for _ in range(most):
            left = self.unseen.get(room, [])
            if obj in self.memory or not left:
                return
            x, y, _ = h.robot_pose()
            best = None
            for q in left:
                for r in (0.9, 1.3, 1.7):
                    for a in np.arange(16) * math.pi / 8:
                        sx, sy = q[0] + r * math.cos(a), q[1] + r * math.sin(a)
                        d = math.dist((x, y), (sx, sy)) + 0.5 * abs(r - 1.3)
                        if (best is None or d < best[0]) and h.room_of(sx, sy) == room and not h.occupied(sx, sy, 0.38) \
                                and not any(math.dist((sx, sy), h.person_xy(n)) < 1.4 for n in h.b.people) \
                                and not self.wall_between((sx, sy), q[:2], h.floor_z(sx, sy)):
                            best = (d, (sx, sy), q)
            if best is None:
                return
            _, spot, q = best
            if self.goto(spot, face=math.atan2(q[1] - spot[1], q[0] - spot[0]), speed=0.7):
                self.rest(0.3)
            left[:] = [p for p in left if np.linalg.norm(p - q) > 0.3]       # looked, or can't be got to

    def find(self, obj):
        """Make sure obj is in memory: if not, search the likely rooms (where it belongs first), each from its middle and
        then round what could not be seen from there."""
        if obj in self.memory:
            return True
        self.unseen = self.places()
        try:
            return self._find(obj)
        finally:
            self.unseen = None

    def _find(self, obj):
        home = HS.OBJECTS[obj][6]
        home_room = None
        b = self.h.b
        if home in b.furniture:
            home_room = self.h.room_of(*b.furniture[home]["xy"])
        elif home in b.containers:                      # toys belong in the toy box, clothes in the hamper, ...
            x0, x1, y0, y1 = b.containers[home]["box"]
            home_room = self.h.room_of((x0 + x1) / 2, (y0 + y1) / 2)
        if home in b.rooms:
            home_room = home
        x, y, _ = self.h.robot_pose()
        here = self.h.room_of(x, y)
        # where it belongs first, then the room it is in, then the nearest; never the stairs (a flight is not a room to
        # stand in the middle of - going to its centre walked up and down it) or the garden
        z_here = self.h.floor_z(x, y)
        rooms = sorted((r for r in b.rooms if r not in ("garden", "stairs")),     # another floor is a flight away
                       key=lambda r: (r != home_room, r != here, math.dist((x, y), b.rooms[r]["centre"])
                                      + (8.0 if abs(self.h.floor_z(*b.rooms[r]["centre"]) - z_here) > 0.5 else 0.0)
                                      + (6.0 if r in ("patio", "porch") else 0.0)))     # indoor things: indoors first
        for r in rooms:
            self.say("search", obj=HS.OBJECTS[obj][5][0], room=r)
            if not self.goto(self.h.b.rooms[r]["centre"], speed=0.7):
                continue
            if obj in self.memory:
                break
            self.look_around(report=False)
            if obj in self.memory:
                break
            self.look_closer(obj, r)
            if obj in self.memory:
                break
        if obj in self.memory:
            self.say("found", obj=HS.OBJECTS[obj][5][0], room=self.memory[obj]["room"])
            return True
        return False

    # ================================================================== manipulation
    CROUCH = KM.CROUCH                          # handle height above the floor -> crouch pose (per robot)
    TUCK = [0.0, -0.3, -0.2, -0.4]
    GATE = dict(lo=-0.015, hi=0.085)            # balance window for the crouch (narrower and wider both fail sometimes)

    def reach_offset(self, handle_rel, low):
        """(ahead, right) of the robot where a handle this high above the floor should be, for the hook to take it.
        KESTREL's arm swings in a plane 20 cm right of its centre, so fixed numbers do. The H2-X's shoulder pitch axis is
        tilted, so its hook moves sideways as the arm reaches (about -9 to +19 cm): sweep its arm in the pose it will be
        in (standing, or the crouch for this height) and stand where the hook reaches that height well inside its range."""
        bend = self.bends(handle_rel) if low else None
        if bend and not getattr(KM, "REACH_SOLVE", False):
            return bend[2], REACH_RIGHT
        if not getattr(KM, "REACH_SOLVE", False):
            return (KM.CROUCH_FWD if low else REACH_FWD), REACH_RIGHT
        key = (round(handle_rel, 2), bool(low), self.over_top)
        cache = self.__dict__.setdefault("_reach_cache", {})
        if key in cache:
            return cache[key]
        import mujoco
        w = self.h
        m = w.e.m
        z, tp = bend[1] if bend else next(pose for lim, pose in self.CROUCH if handle_rel >= lim) if low else (KM.STAND_HIP - 0.03, 0.0)
        legs = w.leg_pose(w.solve_pose(z, tp, 0.03)[0])
        stand = w.leg_pose(w.solve_pose(KM.STAND_HIP - 0.03, 0.0, 0.04)[0])
        dd = mujoco.MjData(m)
        hand, lf, rf, pel = m.body("r_hand").id, m.body("l_foot").id, m.body("r_foot").id, w.pelvis

        def place(L, pitch):
            dd.qpos[:] = 0
            dd.qpos[2] = 1.0
            dd.qpos[3:7] = [math.cos(pitch / 2), 0, math.sin(pitch / 2), 0]
            for j, i in SK.LEG.items():
                dd.qpos[m.joint(j).qposadr[0]] = L[i]
        place(stand, 0.0)
        mujoco.mj_kinematics(m, dd)
        pel_dx = dd.xpos[pel][0] - 0.5 * (dd.xpos[lf][0] + dd.xpos[rf][0])   # standing pelvis ahead of the ankles
        pts = []
        for sh in np.linspace(-2.6, 0.4, 61):
            for el in np.linspace(-2.1, 0.0, 43):
                place(legs, tp)
                for a, v in zip(w.arm_qadr, [0.0, sh, -0.2, el]):
                    dd.qpos[a] = v
                mujoco.mj_kinematics(m, dd)
                mid = 0.5 * (dd.xpos[lf] + dd.xpos[rf])
                hk = dd.xpos[hand] + dd.xmat[hand].reshape(3, 3) @ np.array(SK.HOOK)
                sole = mid[2] - 0.062
                pts.append((hk[0] - mid[0] - pel_dx, mid[1] - hk[1], hk[2] - sole))
        P = np.array(pts)
        sel = P[np.abs(P[:, 2] - handle_rel) < 0.02]
        if not len(sel):                                   # out of this pose's range: the old numbers, and the IK will say
            out = (KM.CROUCH_FWD if low else REACH_FWD), REACH_RIGHT
        else:
            fwd = max(0.15, min(sel[:, 0].max() - 0.07, bend[2] if bend else 0.55))   # well inside the range, but clear of the furniture
            best = sel[np.abs(sel[:, 0] - fwd).argmin()]
            out = (float(best[0]), float(best[1]))
        cache[key] = out
        return out

    def bends(self, handle_rel):
        """How a handle this high is reached by bending over at the hips (a table) rather than squatting: (from what
        height, (hip height, pitch), how far ahead the hook works), or None."""
        if handle_rel > KM.BEND_TOP:
            return None
        return next((b for b in KM.BENDS + (KM.TABLE_BENDS if self.over_top else []) if handle_rel >= b[0]), None)

    def arm_through(self, points, yaw):
        """Arm targets for a whole-body motion: the hook goes smoothly through [(time, world point), ...] while the body
        moves under it, the other arm hanging. A function of the motion's time. The points are where they are for a body
        facing yaw, and turn with it: an arm that chased points fixed in the room swung at every twist of the body, and
        its swing twisted the body more, until it tipped over."""
        h = self.h

        def feet():
            d, m = h.e.d[0], h.e.m
            return 0.5 * (d.xpos[m.body("l_foot").id] + d.xpos[m.body("r_foot").id])[:2]

        def turned(q, a):
            c, s = math.cos(a), math.sin(a)
            return np.array([q[0] * c - q[1] * s, q[0] * s + q[1] * c, q[2]])
        mid = np.array([*feet(), 0.0])
        kf = [(0.0, turned(h.hook_world() - mid, -h.robot_pose()[2]))] + [(t, turned(np.asarray(q, float) - mid, -yaw))
                                                                          for t, q in points]
        last = [np.array(h.arms_now(), float)]

        def arms(t):
            sh, el, _ = h.ik_right(turned(SK.keyframes(kf, t), h.robot_pose()[2]) + np.array([*feet(), 0.0]))
            lean = 2 * math.asin(max(-1.0, min(1.0, math.sqrt(max(0.0, (1 - h.upright()) / 2)))))
            goal = np.array([-0.6 * lean, sh, -0.2, el])
            last[0] = last[0] + np.clip(goal - last[0], -4.0 * E.DT, 4.0 * E.DT)
            return last[0].copy()
        return arms

    def ahead(self, fwd, z, right=REACH_RIGHT, base=None):
        """The world point this far ahead of (and right of) where the robot stands, at height z above its floor."""
        x, y, yaw = base or self.h.robot_pose()
        return np.array([x + fwd * math.cos(yaw) + right * math.sin(yaw), y + fwd * math.sin(yaw) - right * math.cos(yaw),
                         self.h.floor_under(x, y) + z])

    def open_floor(self, goal, room=0.65):
        """The last place on the way to goal, on its level, with this much room all round (m), or None."""
        h = self.h
        at = [p for p in self.plan(goal) or [] if abs(h.floor_z(*p) - h.floor_z(*goal)) < 0.03]
        return next((p for p in reversed(at) if h.read(h.static_dist, *p) > room), None)

    def raise_load(self, hook_z, clear_z, secs=1.3):
        """Standing: the hook straight up to hook_z, close in front, and what hangs from it clear of clear_z before it goes
        on. (Swung up, a stick vacuum went forward as it rose, and its foot caught under the table's edge.)"""
        h, obj = self.h, self.h.holding
        x, y, yaw = h.robot_pose()
        hook = h.hook_world()
        dx, dy = hook[0] - x, hook[1] - y
        a0, r0, z0 = dx * math.cos(yaw) + dy * math.sin(yaw), dx * math.sin(yaw) - dy * math.cos(yaw), hook[2]
        stood, t, lift = (x, y, yaw), 0.0, 0.0
        while t < secs + 2.5:
            s_ = min(1.0, t / secs)
            s_ = s_ * s_ * (3 - 2 * s_)
            ahead, right, z = a0 + s_ * (0.32 - a0), r0 + s_ * (REACH_RIGHT - r0), z0 + s_ * (hook_z - z0) + lift
            x, y, yaw = h.robot_pose()
            sh, el, _ = h.ik_right(np.array([x + ahead * math.cos(yaw) + right * math.sin(yaw), y + ahead * math.sin(yaw) - right * math.cos(yaw), z]))
            now = np.array(self.arms, float)
            self.arms = list(now + np.clip(np.array([0.0, sh, -0.2, el]) - now, -2.5 * E.DT, 2.5 * E.DT))
            self.hold_step(stood)
            t += E.DT
            if t >= secs:
                short = clear_z - (h.obj_pos(obj)[2] - HS.OBJECTS[obj][1][-1])
                if short <= 0.0 or h.holding is None:
                    break
                lift = min(0.12, lift + 0.15 * E.DT)

    def load_room(self, pose, obj):
        """How far what hangs from the hook is from the furniture, with the robot standing there (m)."""
        x, y, yaw = pose
        size = HS.OBJECTS[obj][1]
        at = x + 0.40 * math.cos(yaw) + REACH_RIGHT * math.sin(yaw), y + 0.40 * math.sin(yaw) - REACH_RIGHT * math.cos(yaw)
        return float(self.h.read(self.h.static_dist, *at)) - max(size[:2] if len(size) > 2 else size[:1])

    def short_of(self, xy, yaw, obj):
        """Where to stop before stepping up to xy, for raising the load: with room round it (raised right up against a
        counter, a watering can caught under the edge of the worktop)."""
        best = None
        for back in (0.4, 0.5, 0.6, 0.7):
            p = (xy[0] - back * math.cos(yaw), xy[1] - back * math.sin(yaw))
            if best is not None and (self.h.occupied(*p, 0.28) or abs(self.h.floor_z(*p) - self.h.floor_z(*xy)) > 0.03):
                break
            room = min(self.load_room((*p, yaw), obj), 0.08)
            if best is None or room > best[0] + 0.005:
                best = (room, p)
        return best[1]

    def crouch_to(self, handle_rel, aim=None):
        """Balanced crouch deep enough for a handle this high above the floor (lowest reach 0.34 m: the ankles and hips
        are at their limits). The legs stay stiff and balanced afterwards, for the reach. aim: the hips turn over the
        feet (up to 17 degrees) so that this point (x, y) ends up in front of the hook."""
        w = self.h
        z, tp = next((pose for lim, pose in self.CROUCH if handle_rel >= lim), self.CROUCH[-1][1])
        yaw = w.robot_pose()[2]                            # (planting the feet turns the body a little: face this again)
        if not w.settle():
            return False
        self._bent = None
        if aim is not None:
            x, y, _ = w.robot_pose()
            dx, dy = aim[0] - x, aim[1] - y
            rho, side = math.hypot(dx, dy), self.reach_offset(handle_rel, True)[1]
            if rho > side + 0.1:
                yaw += max(-0.3, min(0.3, wrap(math.atan2(dy, dx) + math.asin(side / rho) - yaw)))
        bend = self.bends(handle_rel)
        if bend:                                           # over a table: the hand (and its load) out over it first, then
            z, tp = bend[1]                                # down as the body bends
            fwd, right = self.reach_offset(handle_rel, True)
            base = (*w.robot_pose()[:2], yaw)
            legs = [(0.0, w.legs_now())] + w._pose_path([(1.6, KM.STAND_HIP - 0.04, 0.30, 0.035), (4.0, z, tp, 0.03)], yaw)
            self._crouch_pose, self._bent = legs[-1][1], base
            arms = self.arm_through([(1.6, self.ahead(0.40, max(0.80, handle_rel + 0.30), right, base=base)),
                                     (4.0, self.ahead(fwd - 0.03, handle_rel + 0.14, right, base=base))], yaw)
            return w._run_balanced(legs + [(4.4, legs[-1][1])], arms, 4.4, max_s=14.0, release_stiff=False,
                                   **self.GATE)
        # slowly, weight kept a little forward: a fast crouch pushes the feet backwards, and on tiles they slide
        dip = [(2.0, KM.STAND_HIP - 0.11, 0.20, 0.035)] if z < KM.STAND_HIP - 0.11 else []   # standing reaches: no dip
        legs = [(0.0, w.legs_now())] + w._pose_path(dip + [(4.0, z, tp, 0.03)], yaw)
        arms = [(0.0, w.arms_now()), (1.2, self.TUCK)]
        self._crouch_pose = legs[-1][1]
        return w._run_balanced(legs + [(4.5, legs[-1][1])], arms, 4.5, gate_from=0.0, max_s=14.0, release_stiff=False,
                               **self.GATE)

    def crouched_arms(self, arms_kf, secs):
        """Move the arm while crouched, with the balance controller still adjusting hips and ankles (the arm's weight
        moves the centre of mass forward)."""
        pose = self._crouch_pose
        return self.h._run_balanced([(0.0, pose), (secs, pose)], arms_kf, secs, gate_from=0.0, max_s=secs + 5.0,
                                    release_stiff=False, **self.GATE)

    def pressing(self):
        """How hard what it holds is pushed against other things, beyond what its own weight does (N)."""
        h = self.h
        if h.holding is None:
            return 0.0
        m, d, b = h.e.m, h.e.d[0], h.obj_body[h.holding]
        total, f = np.zeros(3), np.zeros(6)
        for k in range(d.ncon):
            c = d.contact[k]
            b1, b2 = m.geom_bodyid[c.geom1], m.geom_bodyid[c.geom2]
            if (b1 == b) == (b2 == b) or (b2 if b1 == b else b1) in h.robot_bodies:
                continue
            mujoco.mj_contactForce(m, d, k, f)
            total += (1.0 if b2 == b else -1.0) * (c.frame.reshape(3, 3).T @ f[:3])
        return float(np.linalg.norm(total)) - m.body_mass[b] * 9.81

    def by_feel(self, kf):
        """Arm targets for setting something down: along the keyframes, but no further once it presses on what is under it,
        and back a little if it presses hard. (A mug that met the table sooner than planned pushed the robot over
        backwards.) self.felt: did it stop for that?"""
        at, push = 0.0, 0.0

        def arms(_):
            nonlocal at, push
            push += 0.3 * (self.pressing() - push)
            if push > 8.0:
                self.felt = True
            at += E.DT if push < 8.0 else -E.DT if push > 16.0 else 0.0
            return SK.keyframes(kf, max(0.0, at))
        return arms

    def rise(self):
        w = self.h
        if getattr(self, "_bent", None) is not None:       # up from a low table: the hand up first, still out over it
            base, self._bent = (*self._bent[:2], w.robot_pose()[2]), None
            hook = w.hook_world()
            up = hook[2] - w.floor_under(*base[:2])
            legs = [(0.0, w.legs_now())] + w._pose_path([(1.6, KM.STAND_HIP - 0.07, 0.60, 0.04), (3.0, KM.STAND_HIP - 0.04, 0.25, 0.045),
                                                         (4.4, KM.STAND_HIP - 0.03, 0.0, 0.045)])       # slowly: it went over backwards
            legs.append((5.2, w.e.default.copy()))
            top = max(up + 0.25, 0.88)
            arms = self.arm_through([(1.0, hook + [0, 0, 0.12]), (3.6, self.ahead(0.38, top, base=base)),
                                     (5.2, self.ahead(0.36, top, base=base))], base[2])
            ok = w._run_balanced(legs, arms, 5.2, max_s=14.0, **self.GATE)
            self.arms = list(w.arms_now())
            if not ok:
                return False
            self.stand_still(0.5)
            self.back_off(0.25)
            return True
        legs = [(0.0, w.legs_now())] + w._pose_path([(1.6, KM.STAND_HIP - 0.15, 0.25, 0.04), (2.8, KM.STAND_HIP - 0.03, 0.0, 0.04)])
        legs.append((3.4, w.e.default.copy()))
        arms = [(0.0, w.arms_now()), (3.4, self.arms)]
        return w._run_balanced(legs, arms, 3.4, gate_from=0.0, lo=0.0, hi=0.08, max_s=12.0)

    def pick(self, obj):
        """Find the object, walk up to it, hook its handle, lift it."""
        try:
            return self._pick(obj)
        finally:
            self.over_top = False

    def _pick(self, obj):
        h = self.h
        name = HS.OBJECTS[obj][5][0]
        if h.holding is not None:
            self.say("cant", why=f"I'm already holding the {HS.OBJECTS[h.holding][5][0]}")
            return False
        if not self.find(obj):
            self.say("cant", why=f"I searched and couldn't find the {name}")
            return False
        why = "I couldn't get to it"
        h.grasp.pop(obj, None)
        bend_over, self.missed_by = False, np.zeros(2)
        for attempt in range(3):                       # a third try: a shove mid-reach is no reason to give up
            hd = h.handle_of(obj)
            rel = hd[2] - h.floor_z(*hd[:2])
            low = rel < LOW_HANDLE or bend_over
            self.over_top = h.obj_pos(obj)[2] - HS.OBJECTS[obj][1][-1] - h.floor_z(*hd[:2]) > 0.15     # on a table
            fwd0, right = self.reach_offset(rel, low)           # crouched, the hook reaches less far ahead

            def stand_for(pt, prefer=None):
                """Where to stand for a handle at pt: the usual reach, or (high up, the back of a worktop) further."""
                st_ = self.stand_point(pt[:2], fwd0, right, low=low, prefer_yaw=prefer)
                if st_ is None and rel > 0.95 - 0.2 * (low and self.bends(rel) is not None):
                    for extra in (0.06, 0.12):
                        st_ = self.stand_point(pt[:2], fwd0 + extra, right, low=low, prefer_yaw=prefer)
                        if st_ is not None:
                            return st_, fwd0 + extra
                return st_, fwd0
            face = None
            if obj in O3.FIRM and obj not in h.grasp:           # a handle at the side: come at it from that side
                u = hd[:2] - h.obj_pos(obj)[:2]
                face = math.atan2(-u[1], -u[0])
            # crouching, level footing matters more than the side (a crouch with a foot on a rug's edge tips over): the
            # side is only a preference standing up; crouched, a handle that would be come at across the mug means the rim
            st, fwd = stand_for(hd, None if low else face)
            if not low and self.over_top and self.bends(rel) is not None and (st is None or fwd > fwd0 + 0.01):
                low = True                                      # at the back of a worktop: it bends over it, as people do
                fwd0, right = self.reach_offset(rel, low)
                st, fwd = stand_for(hd)
            if face is not None and obj.startswith("mug") and (st is None or abs(wrap(st[1] - face)) > 0.55):
                # the handle points where it can't be reached from: a finger (the hook) inside the near rim, as people
                # pick up a mug whose handle faces away
                c = h.obj_pos(obj)
                anywhere, _ = stand_for(c)
                if anywhere is not None:
                    (ax, ay), _ = anywhere
                    R = h.e.d[0].xmat[h.obj_body[obj]].reshape(3, 3)
                    dl = R.T @ np.array([ax - c[0], ay - c[1], 0.0])
                    dl[2] = 0.0
                    dl /= max(np.linalg.norm(dl), 1e-9)
                    r_in, top = HS.OBJECTS[obj][1][0] - 0.012, HS.OBJECTS[obj][1][-1] - 0.004
                    h.grasp[obj] = (r_in * dl[0], r_in * dl[1], top)
                    self.log(f"  [{h.t:6.1f} s] (the {name}'s handle faces away: taking it by the rim)")
                    hd = h.handle_of(obj)
                    st, fwd = stand_for(hd)
            if st is None:                                      # someone in the way: ask, wait a little
                found = [None, fwd]

                def look():
                    found[:] = stand_for(hd, None if low else face)
                    return found[0]
                self.find_spot(look, hd[:2])
                st, fwd = found
            if st is None:
                self.say("pick_fail", obj=name, why=self.why_no_spot(hd[:2]))
                return False
            (sx, sy), yaw = st
            if not self.goto((sx, sy), face=yaw, stop=0.15, speed=0.6):
                continue
            hd = h.handle_of(obj)
            # final placement relative to the handle as it is now
            ahead, side = np.array([fwd, right]) - self.missed_by     # (where the last try really got to, put right)
            sx = hd[0] - ahead * math.cos(yaw) - side * math.sin(yaw)
            sy = hd[1] - ahead * math.sin(yaw) + side * math.cos(yaw)
            self.align((sx, sy), yaw, tol=0.035)
            if low and self.over_top:
                self.close_up((sx, sy), yaw)
            if not low:
                hd = h.handle_of(obj)
                self.square_up(hd[:2], z=hd[2])             # the handle in the arm's plane (it cannot reach sideways)
            ok, why = self._hook(obj, low)
            if ok:
                self.say("picked", obj=name)
                return True
            # at the back of a worktop, further than it reaches standing up: bend over it
            bend_over = "out of reach" in why and not low and self.over_top and self.bends(rel) is not None
            self.log(f"  [{h.t:6.1f} s] (pick attempt {attempt + 1}: {why})")
            if h.holding is None:
                self.arms = list(REST_ARMS)
                self.stand_still(1.0)
        self.say("pick_fail", obj=name, why=why)
        return False

    def steer_hook(self, target, stood, secs=1.5, tol=0.02):
        """Bring the hook onto a point it is nearly at, watching both: the arm makes up what it hangs low and what the
        body has swayed, and the body turns a little for what is off to the side (the arm swings in a plane)."""
        h = self.h
        ax, ay, ayaw = stood
        sag, t0 = np.zeros(3), h.t
        while h.t - t0 < secs:
            yaw = h.robot_pose()[2]
            e = target() - h.hook_world()
            if np.linalg.norm(e) < tol:
                return True
            left = np.array([-math.sin(yaw), math.cos(yaw), 0.0])
            ayaw += float(np.clip(1.5 * (e @ left) / 0.45, -0.25, 0.25)) * E.DT
            sag = np.clip(sag + 1.5 * E.DT * (e - (e @ left) * left), -0.06, 0.06)
            sh, el, _ = h.ik_right(target() - (e @ left) * left + sag, near=0.4)
            now = np.array(self.arms, float)
            self.arms = list(now + np.clip(np.array([now[0], sh, now[2], el]) - now, -1.5 * E.DT, 1.5 * E.DT))
            self.hold_step((ax, ay, ayaw))
        return False

    def _hook(self, obj, low=None):
        h = self.h
        hd = h.handle_of(obj)
        rel = hd[2] - h.floor_under(*h.robot_pose()[:2])
        if low is None:
            low = rel < LOW_HANDLE
        # how far above the handle the hook stops (it catches within 7 cm): a low side handle (a mug on the coffee
        # table) sits lower than a handle on top would, and the deeper crouch for it tipped the robot over
        above = 0.045 if (low and obj in O3.FIRM) else 0.02
        if low and not self.crouch_to(rel + above - 0.02, aim=hd[:2]):
            h.stiff(False)
            return False, "lost balance crouching"
        hd = h.handle_of(obj)
        cur = h.arms_now()
        sh0, el0, e0 = h.ik_right(hd + [0, 0, 0.07 + above - 0.02])
        sh1, el1, e1 = h.ik_right(hd + [0, 0, above])           # just above the bar: pushing into it pressed the object
        #                                                       into the surface under it, and the simulation blew up
        if e1 > 0.06:
            x, y, yaw = h.robot_pose()
            dx, dy = hd[0] - x, hd[1] - y
            at = (f"{dx * math.cos(yaw) + dy * math.sin(yaw):.2f} m ahead, {dx * math.sin(yaw) - dy * math.cos(yaw):.2f} m "
                  f"right, {rel:.2f} m up")
            if low:
                self.rise()
            return False, f"the handle is out of reach ({e1:.2f} m off: {at}{', bent down' if low else ''})"
        plan = [(0.0, cur), (1.4, [0.0, sh0, -0.2, el0]), (2.3, [0.0, sh1, -0.2, el1])]
        if low:
            if not self.crouched_arms(plan, 2.5):
                h.stiff(False)
                return False, "lost balance reaching"
        else:
            # standing: lift the hook close to the body first, then out over the handle, then down onto it. Swung
            # straight there, the arm's arc passed just above the worktop and hit the side of whatever stood on it
            # (a kettle at the back of the drip tray was wedged against the counter, and the simulation blew up)
            up_by, above = above, [cur[0], sh0, cur[2], el0]
            path = self.arm_path(above, target=obj, target_xy=hd[:2])
            if path is None:                               # boxed in: the old straight swing
                path = [(0.0, cur), (1.4, above)]
            tt = path[-1][0]
            plan = path + [(tt + 0.8, [cur[0], sh1, cur[2], el1])]
            stood = h.robot_pose()
            for k in range(int((tt + 0.8) / E.DT)):
                self.arms = list(SK.keyframes(plan, k * E.DT))
                self.hold_step(stood)
            self.steer_hook(lambda: h.handle_of(obj) + np.array([0.0, 0.0, up_by]), stood)
        off = h.handle_of(obj) - h.hook_world()
        gap = float(np.linalg.norm(off))
        if gap > 0.07:
            if low:
                yaw = h.robot_pose()[2]
                off = np.array([off[0] * math.cos(yaw) + off[1] * math.sin(yaw), off[0] * math.sin(yaw) - off[1] * math.cos(yaw)])
                self.missed_by = np.clip(self.missed_by + off, -0.12, 0.12)
                self.arms = list(REST_ARMS)
                self.rise()
            return False, f"the hook missed the handle by {gap:.2f} m"
        d = h.e.d[0]
        b = h.obj_body[obj]
        self._attach(obj)
        z0 = d.xpos[b][2]
        sh2, el2, _ = h.ik_right(hd + [0, 0, 0.20])             # straight up first, well clear of the surface
        lift = [(0.0, [0.0, sh1, -0.2, el1]), (1.0, [0.0, sh2, -0.2, el2])]
        if low:
            self.crouched_arms(lift, 1.2)
        else:
            for k in range(int(1.2 / E.DT)):
                self.arms = list(SK.keyframes(lift, k * E.DT))
                self.step()
        if d.xpos[b][2] < z0 + 0.05:
            self.release()
            if low:
                self.arms = list(REST_ARMS)
                self.rise()
            return False, "it didn't come up with the hook"
        self.arms = [0.0, sh2, -0.2, el2]
        if low and getattr(self, "_bent", None) is not None:
            if not self.rise():
                return False, "lost balance standing up"
        elif low:
            # standing up from a crouch, a load held rigidly at its side swings with the arm's arc and can catch the
            # table's edge and shove the robot over: hold it loosely until standing, then firmly again
            eq = h.obj_eq[obj]
            firm = float(h.e.m.eq_data[eq, 10])
            h.e.m.eq_data[eq, 10] = min(firm, 0.05)
            up = self.rise()
            h.e.m.eq_data[eq, 10] = firm
            if not up:
                return False, "lost balance standing up"
        else:
            self.back_off(0.35)                                 # step back from the surface, then lower to carry
        carry = [(0.0, h.arms_now()), (1.2, CARRY_ARMS)]
        for k in range(int(1.3 / E.DT)):
            self.arms = list(SK.keyframes(carry, k * E.DT))
            self.step()
        self.arms = list(CARRY_ARMS)
        return True, "lifted"

    def arm_path(self, goal, target=None, target_xy=None, speed=1.4):
        """Keyframes taking the right arm from where it is to `goal` (arm angles) without the hook, wrist, elbow or a
        held load dipping into whatever is under them - a worktop, a table, the things standing on them. A grid search
        over shoulder and elbow angles (0.1 rad), with clearance checked by casting a ray straight down from each point.
        Near target_xy (a handle being reached for) the target object itself doesn't count. None if there is no way."""
        import heapq
        import mujoco
        h = self.h
        m, d = h.e.m, h.e.d[0]
        dd = mujoco.MjData(m)
        dd.qpos[:] = d.qpos
        qs, qe = h.arm_qadr[1], h.arm_qadr[3]
        b_fore, b_wrist, b_hand = m.jnt_bodyid[m.joint(KM.ARM_JOINTS[3]).id], m.body_parentid[h.hand], h.hand   # any body's
        skip = set(h.robot_bodies)
        drop = 0.0
        if h.holding is not None:
            hb = h.obj_body[h.holding]
            skip.add(hb)
            drop = float(h.hook_world()[2] - (h.obj_pos(h.holding)[2] - HS.OBJECTS[h.holding][1][-1]))
        tb = h.obj_body[target] if target is not None else None
        gid = np.zeros(1, np.int32)
        down = np.array([0.0, 0.0, -1.0])

        def below(p, skip_b):
            start = np.array([p[0], p[1], p[2] + 0.08])
            for _ in range(8):
                dist = mujoco.mj_ray(m, d, start, down, None, 1, -1, gid)
                if dist < 0:
                    return -9.0
                g = int(gid[0])
                hit = start[2] - dist
                if (m.geom_bodyid[g] in skip_b) or (m.geom_contype[g] == 0 and m.geom_conaffinity[g] == 0):
                    start = np.array([p[0], p[1], hit - 1e-4])
                    continue
                return hit
            return -9.0

        memo = {}

        def clear(i, j):
            if (i, j) in memo:
                return memo[(i, j)]
            dd.qpos[qs], dd.qpos[qe] = SH[i], EL[j]
            mujoco.mj_kinematics(m, dd)
            hook = dd.xpos[b_hand] + dd.xmat[b_hand].reshape(3, 3) @ np.array(SK.HOOK)
            sk = skip | ({tb} if tb is not None and target_xy is not None
                         and math.hypot(hook[0] - target_xy[0], hook[1] - target_xy[1]) < 0.12 else set())
            pts = [hook, dd.xpos[b_wrist], dd.xpos[b_fore], 0.5 * (hook + dd.xpos[b_fore])]
            if drop > 0:
                pts.append(hook - [0, 0, drop])
            ok = all(p[2] > below(p, sk) + 0.025 for p in pts)
            memo[(i, j)] = ok
            return ok

        SH, EL = np.round(np.arange(-2.6, 0.41, 0.1), 3), np.round(np.arange(-2.1, 0.01, 0.1), 3)
        cur = h.arms_now()
        near = lambda v, grid: int(np.argmin(np.abs(grid - v)))          # noqa: E731
        a, z = (near(cur[1], SH), near(cur[3], EL)), (near(goal[1], SH), near(goal[3], EL))
        dist = {a: 0.0}
        prev = {}
        pq = [(0.0, a)]
        while pq:
            c, n = heapq.heappop(pq)
            if n == z:
                break
            if c > dist.get(n, 1e9):
                continue
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    q = (n[0] + di, n[1] + dj)
                    if (di, dj) == (0, 0) or not (0 <= q[0] < len(SH) and 0 <= q[1] < len(EL)):
                        continue
                    if q != z and not clear(*q):
                        continue
                    nc = c + math.hypot(di, dj) * 0.1
                    if nc < dist.get(q, 1e9):
                        dist[q], prev[q] = nc, n
                        heapq.heappush(pq, (nc, q))
        if z not in dist:
            return None
        path = [z]
        while path[-1] != a:
            path.append(prev[path[-1]])
        path = path[::-1]
        # shortcut: keep a waypoint only where the straight line from the last kept one would not be clear
        keep = [path[0]]
        k = 0
        while k < len(path) - 1:
            j = len(path) - 1
            while j > k + 1:
                n0, n1 = path[k], path[j]
                steps = max(abs(n1[0] - n0[0]), abs(n1[1] - n0[1]))
                if all(clear(round(n0[0] + (n1[0] - n0[0]) * s / steps), round(n0[1] + (n1[1] - n0[1]) * s / steps))
                       or (round(n0[0] + (n1[0] - n0[0]) * s / steps), round(n0[1] + (n1[1] - n0[1]) * s / steps)) == z
                       for s in range(1, steps)):
                    break
                j -= 1
            keep.append(path[j])
            k = j
        pts = [list(cur)] + [[cur[0], SH[i], cur[2], EL[j]] for i, j in keep[1:-1]] + [list(goal)]
        kf, t = [(0.0, pts[0])], 0.0
        for p0, p1 in zip(pts, pts[1:]):
            t += max(0.3, math.hypot(p1[1] - p0[1], p1[3] - p0[3]) / speed)
            kf.append((t, p1))
        return kf

    def _attach(self, obj):
        """The hook holds obj by its handle from now on (a weld at the hook, where the handle is now)."""
        import mujoco
        h = self.h
        m, d = h.e.m, h.e.d[0]
        b = h.obj_body[obj]
        eq = h.obj_eq[obj]
        R = d.xmat[b].reshape(3, 3)
        if m.eq_type[eq] == mujoco.mjtEq.mjEQ_WELD:          # hold it as it is now: anchor at the hook, the current pose
            hb = m.eq_obj1id[eq]
            R1 = d.xmat[hb].reshape(3, 3)
            q1inv = np.zeros(4)
            mujoco.mju_negQuat(q1inv, d.xquat[hb])
            rq = np.zeros(4)
            mujoco.mju_mulQuat(rq, q1inv, d.xquat[b])
            hook = h.hook_world()
            m.eq_data[eq, 0:3] = R.T @ (hook - d.xpos[b])        # the hold point in the object's frame
            m.eq_data[eq, 3:6] = R1.T @ (hook - d.xpos[hb])      # ... and in the hand's (MuJoCo 4 weld data layout)
            m.eq_data[eq, 6:10] = rq
            m.eq_data[eq, 10] = 1.0 if self.firm(obj) else 0.05
            # turning held softly: a rigid grip made a brush pressed on a surface kick itself away instead of rubbing.
            # Firmly, like a wrist, for things held by a handle at their side (a mug, the pot), which would tip over, and
            # for anything with water in it: loose, a full can swung 20 cm to and fro in time with the steps
        else:
            m.eq_data[eq, 3:6] = R.T @ (h.hook_world() - d.xpos[b])
        d.eq_active[eq] = 1
        h.holding = obj

    # ------------------------------------------------------------- the body's low-level moves (for the agent to compose)
    def move_hand(self, ahead, up, secs=1.5):
        """Move the hook to a point: `ahead` m in front of the body's centre and `up` m above the floor it stands on.
        The right arm swings in a plane 0.2 m to the right of the body's centre, so that is where the point is.
        Returns (how far the hook ended from the point in m, the hook's position)."""
        h = self.h
        x, y, yaw = h.robot_pose()
        tgt = np.array([x + ahead * math.cos(yaw) + REACH_RIGHT * math.sin(yaw),
                        y + ahead * math.sin(yaw) - REACH_RIGHT * math.cos(yaw), h.floor_under(x, y) + up])
        sh, el, _ = h.ik_right(tgt)
        cur = h.arms_now()
        goal = [cur[0], sh, cur[2], el]
        kf = [(0.0, cur), (max(0.5, secs), goal)]
        if getattr(self, "crouched", False):
            if not self.crouched_arms(kf, max(0.5, secs)):
                h.stiff(False)
                self.crouched = False
                return 9.9, h.hook_world()
        else:
            for k in range(int(max(0.5, secs) / E.DT) + 10):
                self.arms = list(SK.keyframes(kf, k * E.DT))
                self.step()
        self.arms = goal
        return float(np.linalg.norm(h.hook_world() - tgt)), h.hook_world()

    def grip(self):
        """Hook whatever handle is at the hook now (within 7 cm). Returns (ok, what happened)."""
        h = self.h
        if h.holding is not None:
            return False, f"already holding the {HS.OBJECTS[h.holding][5][0]}"
        hook = h.hook_world()
        dist = {o: float(np.linalg.norm(h.handle_of(o) - hook)) for o in HS.OBJECTS}
        o = min(dist, key=dist.get)
        if dist[o] > 0.07:
            return False, f"no handle at the hook (nearest: the {HS.OBJECTS[o][5][0]}'s, {dist[o]:.2f} m away)"
        self._attach(o)
        return True, f"hooked the {HS.OBJECTS[o][5][0]}"

    def let_go(self):
        """Unhook what it holds, where it is; report where it came to rest."""
        h = self.h
        o = h.holding
        if o is None:
            return False, "holding nothing"
        self.release()
        self.stand_still(1.2)
        p = h.obj_pos(o)
        where = next((c for c in h.b.containers if h.in_container(o, c)), None)
        if where is None:
            where = next((n for n, f in h.b.furniture.items() if abs(p[0] - f["xy"][0]) < f["size"][0] / 2
                          and abs(p[1] - f["xy"][1]) < f["size"][1] / 2 and abs(p[2] - f["top"] - HS.OBJECTS[o][1][-1]) < 0.06),
                         None)
        on = f"in the {where}" if where in h.b.containers else f"on the {where}" if where else (
            "on the floor" if p[2] - h.floor_z(*p[:2]) < 0.15 else f"at {p[2] - h.floor_z(*p[:2]):.2f} m above the floor")
        return True, f"let go of the {HS.OBJECTS[o][5][0]}; it is {on}"

    def crouch(self, reach_height):
        """Crouch, balanced, deep enough to reach something reach_height m above the floor (0.34 is the lowest)."""
        if getattr(self, "crouched", False):
            self.rise()
        ok = self.crouch_to(max(0.34, float(reach_height)))
        self.crouched = bool(ok)
        if not ok:
            self.h.stiff(False)
        return ok

    def stand_tall(self):
        ok = self.rise() if getattr(self, "crouched", False) else True
        self.crouched = False
        return ok

    def shuffle(self, forward, left, turn_deg):
        """A small body move: up to 0.6 m forward/back and sideways, and a turn, onto a mark relative to here."""
        h = self.h
        x, y, yaw = h.robot_pose()
        fwd, lft = max(-0.6, min(0.6, forward)), max(-0.6, min(0.6, left))
        mark = (x + fwd * math.cos(yaw) - lft * math.sin(yaw), y + fwd * math.sin(yaw) + lft * math.cos(yaw))
        return self.align(mark, wrap(yaw + math.radians(turn_deg)), tol=0.04, max_s=12.0)

    def use(self, target):
        """Use what it holds on something: bring it there and do what such a thing is for - rub it back and forth
        (anything held is rubbed: whether that cleans depends on the thing), spray, or slide it under and lift.
        What happens is the house's business (world.py): this only does the motion. Returns (ok, what happened)."""
        import world as WR
        h = self.h
        tool = h.holding
        if tool is None:
            return False, "holding nothing to use"
        props = WR.TOOLS.get(tool, set())
        words = {w: n for n, o in HS.OBJECTS.items() for w in o[5]}
        target = words.get(target, target)
        W = h.world
        if target in WR.SURFACES or target in h.b.rooms:      # a surface (or a room): its nearest grimy patch first
            on = [k for k in range(WR.N_GRIME) if W.grime[k] > 0.08 and (W.grime_on[k] == target or
                                                                         WR.SURFACE_ROOM.get(W.grime_on[k]) == target)]
            x, y, _ = h.robot_pose()
            if on:
                k = min(on, key=lambda k: math.dist((x, y), W.grime_xyz[k][:2]))
                xy, z_top = tuple(W.grime_xyz[k][:2]), float(W.grime_xyz[k][2]) - 0.002
            elif target in WR.SURFACES:
                x0, x1, y0, y1, z = WR.SURFACES[target]
                xy, z_top = ((x0 + x1) / 2, (y0 + y1) / 2), HS.Z0 + z
            else:
                return False, f"nothing grimy in the {target}"
        elif target in h.b.furniture:
            f = h.b.furniture[target]
            xy, z_top = f["xy"], f["top"]
        elif target in HS.OBJECTS:
            p = h.obj_pos(target)
            xy, z_top = (p[0], p[1]), p[2] + HS.OBJECTS[target][1][-1]
        else:
            return False, f"I don't know what '{target}' is"
        clear = 0.03 if "sprays" in props else 0.0
        if "flips" in props and target in HS.OBJECTS:          # beside the middle, clear of the carry bar over it
            x, y, _ = h.robot_pose()
            d = np.array([x - xy[0], y - xy[1]])
            d /= max(1e-6, np.linalg.norm(d))
            xy = (xy[0] + 0.09 * d[0], xy[1] + 0.09 * d[1])
        if not self.hold_over(xy, z_top, secs=0.6, clear=clear, near_ok=0.12):
            return False, f"couldn't bring the {HS.OBJECTS[tool][5][0]} to the {target}"
        anchor = h.robot_pose()
        x, y, yaw = anchor
        hook = h.hook_world()
        if "sprays" in props or "flips" in props:
            if "flips" in props:                            # slide under, then lift
                self._lift_under(hook, anchor)
                result = W.use(tool, xy, z_top)
            else:
                result = W.use(tool, xy, z_top)
        else:                                               # rub it back and forth along the arm's swing
            before = W.grime.copy()
            self._rub(hook, np.array([math.cos(yaw), math.sin(yaw), 0.0]), anchor)
            gone = int(((before > 0.08) & (W.grime <= 0.08)).sum())
            less = float((before - W.grime).clip(0).sum())
            result = (f"rubbed it back and forth for 5 s: {gone} patch(es) came clean" if gone else
                      "rubbed it back and forth for 5 s: the grime is fading" if less > 0.05 else
                      "rubbed it back and forth for 5 s: nothing changed")
        self.retract()
        return True, result

    def _lift_under(self, hook, anchor):
        """Slide what it holds under something and lift (deeper pressed light things off the top)."""
        h = self.h
        for tgt, secs in ((hook + [0, 0, -0.01], 0.6), (hook + [0, 0, 0.08], 0.8)):
            sh, el, _ = h.ik_right(tgt)
            kf = [(0.0, h.arms_now()), (secs, [0.0, sh, -0.2, el])]
            for k in range(int((secs + 0.2) / E.DT)):
                self.arms = list(SK.keyframes(kf, k * E.DT))
                self.hold_step(anchor)

    def _rub(self, hook, fwd, anchor, secs=5.0):
        """Rub back and forth, 7 cm each way."""
        sols = [self.h.ik_right(p)[:2] for p in (hook + 0.07 * fwd + [0, 0, -0.008], hook - 0.07 * fwd + [0, 0, -0.008])]
        for k in range(int(secs / E.DT)):
            ph = (k * E.DT / 0.5) % 2.0                     # 0.5 s each way
            a, b = (sols[0], sols[1]) if ph < 1.0 else (sols[1], sols[0])
            f = ph % 1.0
            self.arms = [0.0, a[0] + (b[0] - a[0]) * f, -0.2, a[1] + (b[1] - a[1]) * f]
            self.hold_step(anchor)

    def _swing(self, goal, secs):
        """The arms to these angles, over secs."""
        kf = [(0.0, self.h.arms_now()), (secs, goal)]
        for k in range(int((secs + 0.1) / E.DT)):
            self.arms = list(SK.keyframes(kf, k * E.DT))
            self.step()
        self.arms = list(goal)

    def to_carry(self):
        """Hold the load where it can be walked with."""
        self._swing(CARRY_ARMS, 1.2)

    def hold_out(self):
        """Offer what it holds to someone in front of it."""
        self._swing([0.0, -1.3, -0.2, -0.2], 1.2)

    def arms_down(self):
        self._swing(REST_ARMS, 1.2)

    def back_off(self, dist, max_s=5.0):
        h = self.h
        x0, y0, yaw = h.robot_pose()
        t0, z0 = h.t, h.floor_z(x0, y0)
        behind = lambda x, y, yaw, far: max(abs(h.floor_z(x - k * math.cos(yaw), y - k * math.sin(yaw)) - z0) for k in far)      # noqa: E731
        if behind(x0, y0, yaw, (0.2, 0.35, dist + 0.15)) > 0.03:             # a step behind: never reverse off it
            for _ in range(int(1.5 / E.DT)):
                self.step((0.0, 0.0, 0.5))                                   # turn a little instead
            self.stand_still(0.3)
            return
        while h.t - t0 < max_s and math.dist((x0, y0), h.robot_pose()[:2]) < dist:
            x, y, yaw = h.robot_pose()
            if behind(x, y, yaw, (0.2, 0.35)) > 0.03 or \
                    h.wet_dist(x - 0.15 * math.cos(yaw), y - 0.15 * math.sin(yaw)) < 0.12:
                break                                    # it has come round to a step on the way, or to a puddle
            self.step((-0.22, 0.0, 0.0))
        self.stand_still(0.5)

    def release(self):
        h = self.h
        if h.holding is None:
            return
        h.e.d[0].eq_active[h.obj_eq[h.holding]] = 0
        h.holding = None

    over_top = False        # working over a table top now, not at the floor (bends)

    def place(self, where):
        """Put what it holds on a surface (furniture name), in a room, on the floor here ('floor'), or hand it to a
        person."""
        try:
            return self._place(where)
        finally:
            self.over_top = False

    def _place(self, where):
        """High surfaces: raise the load, step up, lower it on, unhook. Low ones (coffee table, floor): crouch."""
        h = self.h
        if h.holding is None:
            self.say("cant", why="I'm not holding anything")
            return False
        obj = h.holding
        name = HS.OBJECTS[obj][5][0]
        half_h, hz = HS.OBJECTS[obj][1][-1], float(self.load_offset()[2])
        if where in ("you", "me") or where in h.b.people:
            return self.hand_over("you" if where == "me" else where)
        if where in h.b.containers:                     # a bin, the toy box, the hamper: drop it in
            return self.drop_into(where)
        if where in h.b.rooms:                          # a room: its first surface, else its floor
            surf = [n for n, f in h.b.furniture.items() if h.room_of(*f["xy"]) == where and f["top"] - h.floor_z(*f["xy"]) > 0.4]
            if not surf:
                if not self.goto(h.b.rooms[where]["centre"]):
                    return False
                return self.place("floor")
            where = surf[0]

        def reach_point(fwd, right=REACH_RIGHT):
            x, y, yaw = h.robot_pose()
            return (x + fwd * math.cos(yaw) + right * math.sin(yaw), y + fwd * math.sin(yaw) - right * math.cos(yaw))
        if where == "floor":                         # standing: the hook as low as it goes 0.32 m ahead, then let go -
            fwd, right = 0.32, REACH_RIGHT            # a short drop. A crouch to set things down tipped the robot over
            target = reach_point(fwd, right)
            top, label, low = h.floor_z(*target), "floor", False
        else:
            f = h.b.furniture.get(where)
            if f is None:
                self.say("cant", why=f"I don't know a '{where}'")
                return False
            self.over_top = True
            top, label = f["top"], where
            low = top + half_h + hz - h.floor_z(*f["xy"]) < LOW_HANDLE
            fwd, right = self.reach_offset(top + half_h + hz - h.floor_z(*f["xy"]), low)
            best = None
            fx, fy = f["xy"]
            fsx, fsy = f["size"]
            x0, y0, _ = h.robot_pose()
            small = max(fsx, fsy) <= 0.7                 # a small spot (sink, hob, trivet): its middle, nothing else
            spot = (fx, fy)
            knees = low and getattr(KM, "FRONT_ROOM", 0.0) > 0         # crouching, its knees come forward: near the edge, then,
            for inset in ((0.0,) if small else (0.12,) if knees else (0.18, 0.12)):     # else points well inside the top,
                #                                                all round it: the nearest reachable
                if small:                                # set back from the worktop edge: reach a little further
                    for extra in (0.0, 0.06, 0.12):
                        st = self.stand_point((fx, fy), fwd + extra, right, low=low)
                        if st is not None:
                            best, fwd = st, fwd + extra
                            break
                    break
                rad0 = max(0.06, HS.OBJECTS[obj][1][0] * (1.0 if HS.OBJECTS[obj][0] != "box" else 0.7) + 0.01)
                inset = max(inset, rad0 + 0.06)              # the whole object on the top (and room to miss by a few cm)
                cands = [self._nearest_inside(f, inset)]
                for u in np.linspace(-1, 1, 5):
                    for v in (-1, 1):
                        cands += [(fx + u * (fsx / 2 - inset), fy + v * (fsy / 2 - inset)),
                                  (fx + v * (fsx / 2 - inset), fy + u * (fsy / 2 - inset))]
                others = [h.obj_pos(o)[:2] for o in HS.OBJECTS if o != obj]
                cands = [c for c in cands if all(math.dist(c, q) > 0.25 for q in others)     # a clear spot on the top
                         and self.bare(c, rad0, top, obj)]
                scored = []

                def no_room(xy, yaw):                     # (nowhere to stop short of it and raise the load: worth a detour)
                    return 0.0 if low else 4.0 * h.occupied(xy[0] - 0.4 * math.cos(yaw), xy[1] - 0.4 * math.sin(yaw), 0.28)
                for c in cands:
                    st = self.stand_point(c, fwd, right, low=low, cost=lambda yaw: no_room(
                        (c[0] - fwd * math.cos(yaw) - right * math.sin(yaw), c[1] - fwd * math.sin(yaw) + right * math.cos(yaw)), yaw))
                    if st is not None:
                        scored.append((math.dist(st[0], (x0, y0)) + no_room(*st), st, c))
                if scored:                                # the shortest walk of the nearest few: the closest corner of a table
                    near = {}                             # may be behind an armchair
                    for dist, st, c in sorted(scored, key=lambda q: q[0]):
                        if len(near) < 6:
                            near.setdefault((round(st[0][0], 1), round(st[0][1], 1)), (st, c))
                    best, spot = min(near.values(), key=lambda q: self.way_cost(q[0][0]) + no_room(*q[0]))
                    break
            if best is None:
                self.say("cant", why=f"there's no room to reach the {where}")
                return False
            (sx, sy), yaw = best
            if low:
                if not self.goto((sx, sy), face=yaw, stop=0.15, speed=0.6):
                    return False
            else:
                pre = self.short_of((sx, sy), yaw, obj)          # stop short, raise the load, step in
                lift = top + 2 * half_h + hz + 0.08, top + 0.03
                early = self.open_floor(pre) if 2 * half_h + hz > 0.6 else None
                if early is not None:                            # something tall: raised where there is room all round
                    if not self.goto(early, stop=0.25, speed=0.6):
                        return False
                    self.raise_load(*lift)
                if not self.goto(pre, face=yaw, stop=0.15, speed=0.6 if early is None else 0.4):
                    return False
                if early is None:
                    if self.load_room(h.robot_pose(), obj) < 0.02:   # still up against it
                        self.align(pre, yaw, tol=0.06)
                    self.raise_load(*lift)
            self.align((sx, sy), yaw, tol=0.04)
            target = reach_point(fwd, right)
            fx, fy = f["xy"]
            fsx, fsy = f["size"]
            aim = (fx, fy) if max(fsx, fsy) <= 0.7 else spot   # a small spot (sink, hob, trivet): its middle
            plane = dict(right=right) if low else dict(z=top + half_h + hz)
            self.square_up(aim, **plane)                   # turn so the arm's plane passes through it
            for _ in range(2):                             # out of reach from here: shuffle to where it is in reach
                off = self.load_offset()
                if low and self.bends(top + half_h + hz - h.floor_z(*f["xy"])):
                    x, y, yw = h.robot_pose()
                    near = (aim[0] - x) * math.cos(yw) + (aim[1] - y) * math.sin(yw) < fwd - 0.03         # (too near: its shins
                    if math.dist(reach_point(fwd, right), aim) < 0.07 and not (knees and near):     # met the table's edge as it
                        #                                          bent, and pushed it over backwards)      (bent, it will reach)
                        target = aim
                        break
                    self.align((sx, sy), yaw, tol=0.03)
                    self.square_up(aim, **plane)
                    target = reach_point(fwd, right)
                    continue
                if h.ik_right(np.array([aim[0] + off[0], aim[1] + off[1], top + half_h + hz + 0.005]))[2] < 0.045:
                    target = aim
                    break
                _, _, yw = h.robot_pose()
                mark = (aim[0] - fwd * math.cos(yw) - right * math.sin(yw), aim[1] - fwd * math.sin(yw) + right * math.cos(yw))
                self.align(mark, yw, tol=0.03)
                self.square_up(aim, **plane)
                target = reach_point(fwd, right)
            self.log(f"  [{h.t:6.1f} s] (placing at {target[0]:.2f}, {target[1]:.2f} on the {where}: "
                     f"x {fx - fsx / 2:.2f}..{fx + fsx / 2:.2f}, y {fy - fsy / 2:.2f}..{fy + fsy / 2:.2f})")
            rad = max(0.06, HS.OBJECTS[obj][1][0] * (1.0 if HS.OBJECTS[obj][0] != "box" else 0.7) + 0.01)
            if not (fx - fsx / 2 + rad < target[0] < fx + fsx / 2 - rad and fy - fsy / 2 + rad < target[1] < fy + fsy / 2 - rad):
                self.say("cant", why=f"I'd be putting it on the edge of the {where}")
                return False
        floor_here = h.floor_under(*h.robot_pose()[:2])
        hook_z = top + half_h + hz + 0.005               # lowered until it just rests on the top
        if low:
            hook_z = max(hook_z, floor_here + KM.LOW_REACH)   # the lowest the hook reaches crouched: a short drop if lower
            if not self.crouch_to(hook_z - floor_here, aim=aim if self.bends(hook_z - floor_here) else None):
                h.stiff(False)
                return False
            off = self.load_offset()
            if getattr(self, "_bent", None) is None or where == "floor" or \
                    h.ik_right(np.array([aim[0] + off[0], aim[1] + off[1], hook_z]))[2] > 0.045:
                target = reach_point(*self.reach_offset(hook_z - floor_here, True))
            else:
                target = aim
        off = self.load_offset()                         # the hook goes where the handle will be with the load set down
        target = (target[0] + off[0], target[1] + off[1])
        sh, el, err = h.ik_right(np.array([target[0], target[1], hook_z]))
        Rb = h.e.d[0].xmat[h.obj_body[obj]].reshape(3, 3)
        x, y, yaw = h.robot_pose()
        if obj in O3.FIRM:                                                                # out of a side handle: away
            out = off[:2] / (np.linalg.norm(off[:2]) + 1e-9)                              # from the thing it holds
        else:
            bar = Rb[:2, 0] / (np.linalg.norm(Rb[:2, 0]) + 1e-9)                         # the handle bar's direction
            out = np.array([-bar[1], bar[0]])                                             # out across the bar, never along
            if out @ np.array([x - target[0], y - target[1]]) < 0:                        # (along it catches a post)
                out = -out
        cur = h.arms_now()
        # over the spot first, then straight down: swung out and down in one go its foot met the top on the way out, stuck
        # there, and it stood leaning when the hook let go. Slowly, and time to stop swinging
        sh_o, el_o, err_o = h.ik_right(np.array([target[0], target[1], hook_z + 0.07]))
        over = [(1.3, [0.0, sh_o, -0.2, el_o])] if err_o < 0.045 else []
        lower = [(0.0, cur), *over, (2.4, [0.0, sh, -0.2, el]), (3.6, [0.0, sh, -0.2, el])]

        def run(kf, secs):
            if low:
                return self.crouched_arms(kf, secs)
            for k in range(int(secs / E.DT)):                 # (the arm pushed the body away from the table)
                self.arms = list(kf(k * E.DT) if callable(kf) else SK.keyframes(kf, k * E.DT))
                self.hold_step(stood)
            return True
        stood, self.felt = h.robot_pose(), False
        run(self.by_feel(lower), 3.7)
        if over and h.holding == obj and h.e.d[0].xmat[h.obj_body[obj]][8] < 0.97:        # leaning: up and down once more
            run(self.by_feel([(0.0, h.arms_now()), (0.7, over[0][1]), (1.3, over[0][1]), (2.2, [0.0, sh, -0.2, el]),
                              (3.0, [0.0, sh, -0.2, el])]), 3.1)
        start = [0.0, sh, -0.2, el]
        if self.felt:                                        # it stands already: let go where the hand is
            target, start = h.hook_world(), h.arms_now()
            hook_z = target[2]
        sh_d, el_d, _ = h.ik_right(np.array([target[0], target[1], hook_z - 0.05]))       # the hook drops clear
        sh_b, el_b, _ = h.ik_right(np.array([target[0] + 0.15 * out[0], target[1] + 0.15 * out[1], hook_z - 0.05]))
        back = [(0.0, start), (0.5, [0.0, sh_d, -0.2, el_d]), (1.0, [0.0, sh_b, -0.2, el_b]),
                (2.0, self.TUCK if low else REST_ARMS)]
        if getattr(self, "_bent", None) is not None:       # bent over it: up from the thing, not down to the thighs
            sh_u, el_u, _ = h.ik_right(np.array([target[0] + 0.15 * out[0], target[1] + 0.15 * out[1], hook_z + 0.15]))
            back[-1] = (2.0, [0.0, sh_u, -0.2, el_u])
        self.release()
        run(back, 2.1)
        self.arms = list(REST_ARMS)
        if low and not self.rise():
            return False
        self.arms = list(REST_ARMS)
        self.stand_still(0.8)
        p = h.obj_pos(obj)
        upright = h.e.d[0].xmat[h.obj_body[obj]][8] > 0.9
        ok = abs(p[2] - (top + half_h)) < 0.05 and upright
        if where == "floor":                          # dropped the last bit: on the floor is on the floor, any way up
            ok = p[2] - top < 0.3
        self.say("placed", obj=name, place=label) if ok else self.say("cant", why=f"the {name} fell over")
        self.memory[obj] = dict(xyz=p, t=h.t, room=h.room_of(p[0], p[1]))
        return ok

    def height_at(self, x, y, z0, ignore=()):
        """The height of the first solid thing below a point (world), looking through the bodies in `ignore`."""
        m, d = self.h.e.m, self.h.e.d[0]
        gid, q = np.zeros(1, np.int32), np.array([x, y, z0])
        for _ in range(8):
            dist = mujoco.mj_ray(m, d, q, np.array([0.0, 0.0, -1.0]), None, 1, -1, gid)
            if dist < 0:
                break
            q[2] -= dist
            g = int(gid[0])
            if m.geom_bodyid[g] not in ignore and (m.geom_contype[g] or m.geom_conaffinity[g]):
                return float(q[2])
            q[2] -= 1e-4
        return -math.inf

    def bare(self, c, rad, top, obj=None):
        """Is a round patch of a surface empty and level: nothing lying on it (books, a tray) for a thing to tip on?"""
        h = self.h
        ignore = set(h.robot_bodies) | ({h.obj_body[obj]} if obj is not None else set())
        pts = [(0.0, 0.0)] + [(rad * math.cos(a), rad * math.sin(a)) for a in np.arange(8) * math.pi / 4]
        return all(abs(self.height_at(c[0] + u, c[1] + v, top + 0.3, ignore) - top) < 0.012 for u, v in pts)

    def _nearest_inside(self, f, inset):
        x, y, _ = self.h.robot_pose()
        cx, cy = f["xy"]
        sx, sy = f["size"]
        return (min(cx + sx / 2 - inset, max(cx - sx / 2 + inset, x)), min(cy + sy / 2 - inset, max(cy - sy / 2 + inset, y)))

    def hand_over(self, person):
        """Walk to about 1.6 m from the person (never closer than 1.5 m), turn to them and hold the object out.

        The person's side is simulated: the people here have no arms, so when the robot holds something out within
        reach (2.3 m), the person takes it, and the simulator moves it to the floor at their feet. On the real robot
        this is where the hand-over waits for the person to lift the object off the hook."""
        h = self.h
        obj = h.holding
        name = HS.OBJECTS[obj][5][0]
        if not self.go(person):
            return False
        self.hold_out()
        self.say("handover", obj=name)
        self.stand_still(1.5)
        px, py = h.person_xy(person)
        x, y, _ = h.robot_pose()
        if math.hypot(px - x, py - y) > 2.3:
            self.to_carry()
            self.say("cant", why=f"I couldn't get close enough to hand over the {name}")
            return False
        self.release()                                          # the person takes it
        u = np.array([x - px, y - py]) / max(math.hypot(x - px, y - py), 1e-6)
        fx, fy = px + 0.35 * u[0], py + 0.35 * u[1]
        h.set_obj(obj, fx, fy, h.floor_z(fx, fy))
        who = "You take" if person == "you" else f"{person.capitalize()} takes"
        self.log(f"  [{h.t:6.1f} s] ({who} the {name}.)")
        self.arms_down()
        self.memory[obj] = dict(xyz=h.obj_pos(obj), t=h.t, room=h.room_of(fx, fy))
        return True

    def free_hands(self):
        """Put down whatever it still holds, on the nearest table or worktop, else on the floor: nobody sits down, or
        begins another job, with the kettle in hand."""
        h = self.h
        if h.holding is None:
            return True
        at = h.robot_pose()[:2]
        tops = [n for n, f in h.b.furniture.items() if max(f["size"]) > 0.7 and 0.6 < f["top"] - h.floor_z(*f["xy"]) < 1.0]
        for n in sorted(tops, key=lambda n: math.dist(at, h.b.furniture[n]["xy"]))[:2]:
            if self.place(n) or h.holding is None:
                return True
        self.place("floor")
        return h.holding is None

    def clear_spot(self, where, keep):
        """Move whatever stands or lies on a small spot (the drip tray) to the worktop, to have it free for `keep`."""
        h = self.h
        f = h.b.furniture[where]
        in_way = [o for o in HS.OBJECTS if o not in (keep, h.holding) and abs(h.obj_pos(o)[2] - f["top"]) < 0.3
                  and all(abs(h.obj_pos(o)[k] - f["xy"][k]) < f["size"][k] / 2 for k in (0, 1))]
        if not in_way:
            return True
        self.free_hands()
        return all(self.pick(o) and self.free_hands() for o in in_way)

    def fetch(self, obj, to="you"):
        self.say("fetch", obj=HS.OBJECTS[obj][5][0])
        if not self.pick(obj):
            return False
        return self.place(to)

    # ================================================================== household skills
    def retract(self, back=0.3):
        """After working over something: lift the hook (and any load) clear, step back, bring the arm in."""
        h = self.h
        x, y, yaw = h.robot_pose()
        p = h.hook_world()
        sh, el, _ = h.ik_right(np.array([p[0], p[1], max(p[2] + 0.15, h.floor_z(x, y) + 1.25)]))
        kf = [(0.0, h.arms_now()), (0.8, [0.0, sh, -0.2, el])]
        anchor = (x, y, yaw)
        for k in range(int(0.9 / E.DT)):
            self.arms = list(SK.keyframes(kf, k * E.DT))
            self.hold_step(anchor)
        self.back_off(back)
        target = CARRY_ARMS if h.holding is not None else REST_ARMS
        kf = [(0.0, h.arms_now()), (1.0, target)]
        for k in range(int(1.1 / E.DT)):
            self.arms = list(SK.keyframes(kf, k * E.DT))
            self.step()
        self.arms = list(target)

    def firm(self, obj):
        """Does the hand keep it level (a mug by its side handle, anything with water in it) or does it hang?"""
        return obj in O3.FIRM or obj in HS.WATER_CAP

    def turns(self, obj):
        """Is it kept level as the forearm swings: a kettle's or watering can's handle turns in the fingers, and the
        wrist levels what it holds by a handle at the side (a mug came down tilted 40 degrees with the forearm)?"""
        return obj in HS.WATER_CAP or obj in O3.FIRM

    def _turn_grip(self):
        """A handle across the top turns in the fingers (about the hand's y axis), so what hangs from it stays upright
        whether the hand points down at the floor or level at head height. To tip it, the fingers close (tip)."""
        h = self.h
        eq = h.e.m.eq_data[h.obj_eq[h.holding]]
        w = h.e.d[0].xmat[h.hand].reshape(3, 3)[2]                  # up, seen from the hand
        q = eq[6:10]
        u = np.array([2 * (q[1] * q[3] + q[0] * q[2]), 0.0, 1 - 2 * (q[1] ** 2 + q[2] ** 2)])     # the load's up, there
        if math.hypot(w[0], w[2]) < 0.3 or math.hypot(u[0], u[2]) < 0.3:
            return
        a = float(np.clip(wrap(math.atan2(w[0], w[2]) - math.atan2(u[0], u[2])), -3 * E.DT, 3 * E.DT)) / 2
        c, s = math.cos(a), math.sin(a)
        eq[6:10] = c * q[0] - s * q[2], c * q[1] + s * q[3], c * q[2] + s * q[0], c * q[3] - s * q[1]

    def load_offset(self):
        """Where the hook is from the centre of what it holds (world): straight up by the handle's height for a load
        hanging from a handle on top; for one held firmly by a handle at its side, that handle's place, turned as the
        load is turned now."""
        h = self.h
        obj = h.holding
        if obj is None:
            return np.zeros(3)
        if obj not in O3.FIRM:
            return np.array([0.0, 0.0, HS.OBJECTS[obj][4]])
        R = h.e.d[0].xmat[h.obj_body[obj]].reshape(3, 3)
        return R @ np.array(h.grasp_local(obj))

    def hold_step(self, anchor):
        """One step that keeps the body where it was (x, y, yaw) while the arms work: with a load held out in front,
        the walking policy shuffles to keep its balance, and without this the body drifts several centimetres."""
        h = self.h
        hx, hy, hyaw = anchor
        x, y, yaw = h.robot_pose()
        e = np.array([(hx - x) * math.cos(yaw) + (hy - y) * math.sin(yaw), -(hx - x) * math.sin(yaw) + (hy - y) * math.cos(yaw),
                      wrap(hyaw - yaw)])
        # what the policy needs to be told to really stand still, learned as it goes (told nothing, the H2-X slides
        # sideways 0.4 m in 10 s)
        if np.abs(e[:2]).max() < 0.08 and abs(e[2]) < 0.1:
            self.trim = np.clip(self.trim + 1.0 * e * E.DT, -0.15, 0.15)
        v = np.clip(4.0 * e, (-0.25, -0.2, -0.4), (0.25, 0.2, 0.4)) + self.trim
        return self.step((float(v[0]), float(v[1]), float(v[2])))

    def square_up(self, xy, tol=0.015, z=None, right=None):
        """The arm swings in a plane to the right of the body's centre: it cannot reach sideways. Turn on the spot so
        that plane passes through xy (z: the hook's height there, for an arm whose plane is tilted; or give the
        sideways offset). Turning in place also shifts the body a little, so measure again and repeat."""
        h = self.h
        if right is None:
            right = REACH_RIGHT if z is None else self.side_reach(z - h.floor_z(*xy), away=math.dist(xy, h.robot_pose()[:2]))
        ax, ay, _ = h.robot_pose()                 # the spot it turns on: the walking policies wander off it
        for _ in range(4):
            x, y, yaw = h.robot_pose()
            dx, dy = xy[0] - x, xy[1] - y
            f = dx * math.cos(yaw) + dy * math.sin(yaw)
            left = -dx * math.sin(yaw) + dy * math.cos(yaw)
            rho = math.hypot(f, left)
            if getattr(self, "debug", False):
                self.log(f"  (square up: target {f:.2f} ahead, {-left:.2f} right)")
            if rho < right + 0.05 or abs(-left - right) < tol:
                return
            dx, dy = xy[0] - ax, xy[1] - ay
            goal = wrap(math.atan2(dy, dx) + math.asin(max(-1.0, min(1.0, right / max(math.hypot(dx, dy), 0.05)))))
            t0 = settled = h.t
            while h.t - t0 < 5.0 and h.t - settled < 0.3:           # on the heading, and staying there
                if abs(wrap(goal - h.robot_pose()[2])) > 0.02:
                    settled = h.t
                self.hold_step((ax, ay, goal))
            self.stand_still(0.5)

    def press(self, name):
        """Press a switch or button with the hook: stand square to it, reach over it, touch it, come away."""
        h = self.h
        c = h.b.controls[name]
        p = np.array(c["pos"], float)
        if h.holding is not None:
            self.say("cant", why=f"my hook is holding the {HS.OBJECTS[h.holding][5][0]}")
            return False
        yaw = c["face"]
        rel = p[2] - h.floor_z(p[0], p[1])
        low = rel < LOW_HANDLE                             # too low to reach standing: bend over to it
        fwd, right = self.reach_offset(rel, low)
        fwd -= 0.02
        sx = p[0] - fwd * math.cos(yaw) - right * math.sin(yaw)
        sy = p[1] - fwd * math.sin(yaw) + right * math.cos(yaw)
        if not self.goto((sx, sy), face=yaw, stop=0.15, speed=0.5) and math.dist(h.robot_pose()[:2], (sx, sy)) > 0.4:
            self.say("cant", why=f"I couldn't get to the {c['words'][0]}")
            return False
        self.align((sx, sy), yaw, tol=0.035)
        self.square_up(p[:2], **(dict(right=right) if low else dict(z=p[2])))
        stood = h.robot_pose()
        if low and not self.crouch_to(rel, aim=p[:2]):
            h.stiff(False)
            return False
        above, touch = p + [0, 0, 0.08], p + [0, 0, -0.004]
        sh0, el0, _ = h.ik_right(above)
        sh1, el1, err = h.ik_right(touch)
        if err > 0.04:
            if low:
                self.rise()
            self.say("cant", why=f"the {c['words'][0]} is out of my reach")
            return False
        plan = [(0.0, h.arms_now()), (1.2, [0.0, sh0, -0.2, el0]), (2.0, [0.0, sh1, -0.2, el1]), (2.5, [0.0, sh1, -0.2, el1]),
                (3.0, [0.0, sh0, -0.2, el0])] + ([] if low else [(3.9, REST_ARMS)])
        pressed = [False]

        def arms(t):                                       # (watching the finger on its way: it presses when it touches)
            if not pressed[0] and np.linalg.norm(h.hook_world() - p) < 0.045:
                h.press(name)
                pressed[0] = True
            return SK.keyframes(plan, t)
        if low:
            up = self.crouched_arms(arms, 3.1)
            if not (self.rise() and up):
                return False
        else:
            for k in range(int(4.0 / E.DT)):
                self.arms = list(arms(k * E.DT))
                self.hold_step(stood)
        self.arms = list(REST_ARMS)
        if pressed[0]:
            self.log(f"  [{h.t:6.1f} s] (pressed the {c['words'][0]}: {h.events[-1][1] if h.events else ''})")
        else:
            self.say("cant", why=f"I missed the {c['words'][0]}")
        return pressed[0]

    def reach_map(self):
        """Where the right hook gets to, standing: (ahead, right, up) of the body's centre and floor, over the arm's range."""
        if getattr(self, "_reach", None) is None:
            h = self.h
            self.stand_still(0.4)
            sh, el = (a.ravel() for a in np.meshgrid(np.linspace(-2.6, 0.4, 121), np.linspace(-2.1, 0.0, 85), indexing="ij"))
            x, y, yaw = h.robot_pose()
            p = h._hook_at(sh, el)
            dx, dy = p[:, 0] - x, p[:, 1] - y
            self._reach = (dx * math.cos(yaw) + dy * math.sin(yaw), dx * math.sin(yaw) - dy * math.cos(yaw),
                           p[:, 2] - h.floor_under(x, y))
        return self._reach

    def reach_ahead(self, up):
        """How far ahead of the body's centre the right hook reaches at a height over the floor, standing (m)."""
        f, _, z = self.reach_map()
        near = np.abs(z - up) < 0.02
        return float(f[near].max()) if near.any() else 0.0

    def side_reach(self, up, ahead=None, away=None):
        """How far right of the body's centre the hook is at a height over the floor, `ahead` m in front (or `away` m from
        the centre): 0.2 m on KESTREL, whose arm swings straight; on a tilted shoulder it changes with the reach."""
        f, r, z = self.reach_map()
        far = f if ahead is not None else np.hypot(f, r)
        ok = (np.abs(z - up) < 0.03) & (f > 0.1)
        if not ok.any():
            return REACH_RIGHT
        off = np.abs(far[ok] - (ahead if ahead is not None else away))
        near = off < max(0.02, off.min() + 0.01)
        return float(np.median(r[ok][near]))

    def spot_over(self, xy, hook_z, lower=0.0):
        """Where to stand to hold something over xy with the hook at a height (and up to `lower` m below it, where an arm
        from a high shoulder reaches less far): as far back as the arm allows, less a little for its sag and the body's
        sway; closer if there is no room there."""
        off = self.load_offset()                        # the hook is there from the middle of what it holds: a mug held by
        _, _, yaw = self.h.robot_pose()                 # its side handle came down 7 cm short of the sink
        ahead, aside = off[0] * math.cos(yaw) + off[1] * math.sin(yaw), off[0] * math.sin(yaw) - off[1] * math.cos(yaw)
        up = hook_z - self.h.floor_z(*xy)
        far = min(0.58, self.reach_ahead(up) - 0.03, self.reach_ahead(up - lower) - 0.03 if lower else 9.0)
        for fwd in np.arange(far, min(0.29, far - 0.01), -0.04):
            st = self.stand_point(xy, float(fwd - ahead), float(self.side_reach(hook_z - self.h.floor_z(*xy), ahead=float(fwd)) - aside))
            if st is not None:
                return st
        return None

    def hold_over(self, xy, z_top, secs=2.0, clear=0.06, near_ok=0.10, need=0.75, lower=0.0):
        """Hold what it carries over a point, its bottom just above z_top (to pour into, water, or drop into
        something). True if it was held there, steady, for most of secs."""
        h = self.h
        obj = h.holding
        if obj is None:
            return False
        half_h, hz = HS.OBJECTS[obj][1][-1], float(self.load_offset()[2])
        hook_z = z_top + clear + half_h + hz
        st = self.find_spot(lambda: self.spot_over(xy, hook_z, lower) or self.spot_over(xy, hook_z), xy)
        if st is None:
            self.say("cant", why=self.why_no_spot(xy))
            return False
        (sx, sy), yaw = st
        pre = (sx - 0.4 * math.cos(yaw), sy - 0.4 * math.sin(yaw))     # stop short, raise the load, step in
        if not self.goto(pre, face=yaw, stop=0.15, speed=0.5) and math.dist(h.robot_pose()[:2], pre) > 0.45:
            return False
        x, y, yaw = h.robot_pose()
        # raise the load clear of whatever is round the target (a rim, a worktop edge) before stepping in
        over = np.array([x + 0.32 * math.cos(yaw) + REACH_RIGHT * math.sin(yaw),
                         y + 0.32 * math.sin(yaw) - REACH_RIGHT * math.cos(yaw), max(hook_z + 0.2, h.floor_z(x, y) + 1.1)])
        sh, el, _ = h.ik_right(over)
        kf = [(0.0, h.arms_now()), (1.2, [0.0, sh, -0.2, el])]
        for k in range(int(1.3 / E.DT)):
            self.arms = list(SK.keyframes(kf, k * E.DT))
            self.step()
        self.arms = [0.0, sh, -0.2, el]
        self.align((sx, sy), yaw, tol=0.035)
        if getattr(self, "debug", False):
            x_, y_, _ = h.robot_pose()
            self.log(f"  (hold: aligned {math.dist((x_, y_), (sx, sy)):.2f} m from the plan)")
        self.square_up(np.add(xy, self.load_offset()[:2]), z=hook_z)
        off = self.load_offset()                         # the hook goes where the handle is with the load over the target
        sh1, el1, e1 = h.ik_right(np.array([xy[0] + off[0], xy[1] + off[1], max(hook_z + 0.2, h.floor_z(x, y) + 1.1)]))
        if getattr(self, "debug", False):
            self.log(f"  (hold: over the target high: arms {h.arms_now()} -> sh {sh1:.2f} el {el1:.2f}, IK error {e1:.2f})")
        anchor = h.robot_pose()
        kf = [(0.0, h.arms_now()), (0.8, [0.0, sh1, -0.2, el1])]           # over the target, still high
        for k in range(int(0.9 / E.DT)):
            self.arms = list(SK.keyframes(kf, k * E.DT))
            self.hold_step(anchor)
        for k in range(int(0.9 / E.DT)):                # let the load stop swinging before lowering it in
            self.hold_step(anchor)
        if getattr(self, "debug", False):
            self.log(f"  (hold: hook at {np.round(h.hook_world(), 2)}, load at {np.round(h.obj_pos(obj), 2)})")
        off = self.load_offset()
        sh2, el2, err = h.ik_right(np.array([xy[0] + off[0], xy[1] + off[1], hook_z]))
        if err > 0.04:                                    # off to one side: turn that last bit, holding it high
            self.square_up(np.add(xy, off[:2]), z=hook_z)
            anchor = h.robot_pose()
            sh2, el2, err = h.ik_right(np.array([xy[0] + off[0], xy[1] + off[1], hook_z]))
        if err > 0.08:
            x, y, yaw = h.robot_pose()
            dx, dy = xy[0] - x, xy[1] - y
            self.log(f"  [{h.t:6.1f} s] (target {dx * math.cos(yaw) + dy * math.sin(yaw):.2f} m ahead, "
                     f"{dx * math.sin(yaw) - dy * math.cos(yaw):.2f} m right, hook {hook_z - h.floor_z(x, y):.2f} m up: "
                     f"IK error {err:.2f}; planned {math.dist((sx, sy), (x, y)):.2f} m from here)")
            self.say("cant", why="I can't reach over it")
            return False
        kf = [(0.0, h.arms_now()), (1.6, [0.0, sh2, -0.2, el2])]          # lower slowly
        for k in range(int(1.8 / E.DT)):
            self.arms = list(SK.keyframes(kf, k * E.DT))
            self.hold_step(anchor)
        for k in range(int(0.6 / E.DT)):                # let it stop swinging
            self.hold_step(anchor)
        for _ in range(2):                              # a heavy load sags the arm: measure, and lift by the shortfall
            short = (z_top + clear) - (h.obj_pos(obj)[2] - half_h)
            if short < 0.015:
                break
            hook_z += short
            off = self.load_offset()
            sh2, el2, err = h.ik_right(np.array([xy[0] + off[0], xy[1] + off[1], hook_z]))
            kf = [(0.0, h.arms_now()), (0.6, [0.0, sh2, -0.2, el2])]
            for k in range(int(1.0 / E.DT)):
                self.arms = list(SK.keyframes(kf, k * E.DT))
                self.hold_step(anchor)
        held, off = 0.0, []
        for k in range(int(secs / E.DT)):
            self.hold_step(anchor)
            p = h.obj_pos(obj)
            off.append(math.dist(p[:2], xy))
            if off[-1] < near_ok and p[2] - half_h > z_top - 0.01:
                held += E.DT
        if held < need * secs:
            self.log(f"  [{h.t:6.1f} s] (held over the target {held:.1f} of {secs:.1f} s; off by {np.mean(off):.2f} m, "
                     f"bottom {p[2] - half_h - z_top:+.2f} m above it; IK error {err:.2f})")
        return held >= need * secs

    def emptiest(self, cname, rad):
        """The places in a container to put something of this radius, most room first: its middle, unless things are
        heaped up there and lie clearly lower to one side (looking down into it)."""
        import mujoco
        h = self.h
        c = h.b.containers[cname]
        x0, x1, y0, y1 = c["box"]
        mid = ((x0 + x1) / 2, (y0 + y1) / 2)
        gid, spots = np.zeros(1, np.int32), []
        room = [max(0.0, (b - a) / 2 - rad - 0.05) for a, b in ((x0, x1), (y0, y1))]
        for kx in (0, -1, 1):
            for ky in (0, -1, 1):
                x, y = mid[0] + kx * room[0], mid[1] + ky * room[1]
                heap = c["bottom"]
                for a in range(9):                             # the middle of the footprint and eight points round it
                    r = 0.0 if a == 8 else 0.8 * rad
                    p = np.array([x + r * math.cos(a * math.pi / 4), y + r * math.sin(a * math.pi / 4), c["rim"] + 0.25])
                    dist = mujoco.mj_ray(h.e.m, h.e.d[0], p, np.array([0.0, 0.0, -1.0]), None, 1, -1, gid)
                    if dist >= 0:
                        heap = max(heap, p[2] - dist)
                spots.append((round(heap + 0.25 * math.dist((x, y), mid), 4), (x, y)))
        return [xy for _, xy in sorted(spots)]

    def drop_into(self, cname):
        """Hold what it carries over a bin, box or hamper and let go."""
        h = self.h
        obj = h.holding
        c = h.b.containers[cname]
        x0, x1, y0, y1 = c["box"]
        name = HS.OBJECTS[obj][5][0]
        # dropped from high enough for this arm to reach well ahead (0.95 m on KESTREL): held low, a load (clothes taken
        # by the fabric) leaves too short a reach to find anywhere to stand round a bin in a corner
        up = next((float(u) for u in np.arange(0.95, 1.31, 0.05) if self.reach_ahead(u) >= AWAY), 1.0)
        half_h, hz = HS.OBJECTS[obj][1][-1], float(self.load_offset()[2])
        clear = max(0.12, h.floor_z((x0 + x1) / 2, (y0 + y1) / 2) + up - (c["rim"] + half_h + hz))
        spots = self.emptiest(cname, float(max(HS.OBJECTS[obj][1][:2])))
        hook_z = c["rim"] + clear + half_h + hz
        xy = next((p for p in spots if self.spot_over(p, hook_z) is not None), spots[0])
        # the load hangs where the hook caught its handle bar (up to a few cm off its centre): what matters is that it
        # lands inside, so the tolerance is the opening less the object's size
        rad = HS.OBJECTS[obj][1][0]
        near = max(0.08, min(xy[0] - x0, x1 - xy[0], xy[1] - y0, y1 - xy[1]) - 0.6 * rad)
        ok = self.hold_over(xy, c["rim"], secs=1.0, clear=clear, near_ok=near)
        if not ok and h.holding is not None:
            self.retract()
            ok = self.hold_over(xy, c["rim"], secs=1.0, clear=clear, near_ok=near)
        if not ok:
            self.say("cant", why=f"I couldn't get the {name} over the {c['words'][0]}")
            if h.holding is not None:
                self.release()                          # let it go here rather than wander about holding it
                self.stand_still(1.2)
                self.retract()
            if h.in_container(obj, cname):              # it went in all the same
                self.say(f"The {name} is in the {c['words'][0]} after all.")
                return True
            return False
        self.release()
        self.stand_still(1.2)
        ok = h.in_container(obj, cname)
        self.retract()
        p = h.obj_pos(obj)
        self.memory[obj] = dict(xyz=p, t=h.t, room=h.room_of(p[0], p[1]))
        self.say(f"The {name} is in the {c['words'][0]}.") if ok else self.say("cant", why=f"the {name} missed the {c['words'][0]}")
        return ok

    def pour(self, dst, litres=None):
        """Pour what it holds into dst (an object, like the pot or a mug), or water plant number dst: hold it over,
        tip it (the hook turns like a wrist) and watch the stream, steering it into the opening, until enough has gone
        in; then tip it back. The water is real drops (pouring.py): what misses is spilled. KESTREL_POUR=rule: the
        old way (held over it, the water moves by rule)."""
        h = self.h
        src = h.holding
        if isinstance(dst, int):
            px, py = h.b.plants[dst]
            xy, z_top, label = (px, py), h.floor_z(px, py) + 0.36 + 0.12, f"plant {dst + 1}"   # held over the leaves,
            aim_z = h.floor_z(px, py) + 0.36                                                 # watering the soil
        else:
            p = h.obj_pos(dst)
            xy, z_top, label = (p[0], p[1]), p[2] + HS.OBJECTS[dst][1][-1], HS.OBJECTS[dst][5][0]
            aim_z = z_top
        real = os.environ.get("KESTREL_POUR", "real") != "rule" and getattr(h, "liquid", None) is not None and h.liquid.ok
        over = 0.03
        if isinstance(dst, int) and src is not None:        # held as high as it takes to keep it well in front: tipped, the
            up = z_top + over + HS.OBJECTS[src][1][-1] + float(self.load_offset()[2]) - h.floor_z(px, py)   # bottom of a
            over += next((float(u) for u in np.arange(0.0, 0.31, 0.05) if self.reach_ahead(up + u) >= AWAY), 0.15)     # can
            #                                                 swings back at the legs, and it jammed there
        # real pouring steers its own stream into the opening, so being held a little off-centre is fine
        # (over a mug or pot well clear of it: lowered to 3 cm the arm sagged, and the kettle stood on the mug)
        ok = self.hold_over(xy, z_top, secs=1.5 if real else 2.0, clear=(over if isinstance(dst, int) else 0.09) if real else 0.05, near_ok=0.14 if real else 0.10,
                            need=0.5 if real else 0.75, lower=0.15 if real and not isinstance(dst, int) else 0.0)
        if not real:
            res = ok and h.pour(src, dst)
        elif not ok:
            res = False
        else:
            res = self.tip(src, dst, xy, aim_z, litres)
        self.retract()
        if not res:
            self.say("cant", why=f"I couldn't pour into the {label}")
        return res

    def tip(self, src, dst, xy, z_top, litres=None, max_s=24.0):
        """Tip the held container over (xy, z_top) until `litres` have landed in dst (default: a mug's worth, what
        dst still has room for, or all of it), steering the stream with the arm; food in it slides out once it is
        tipped well over. Then tip it back. True if the water (or food) went in."""
        import mujoco
        h, liq = self.h, self.h.liquid
        m, d = h.e.m, h.e.d[0]
        eq, b = h.obj_eq[src], h.obj_body[src]
        has_water = h.water.get(src, 0.0) >= 0.01
        if litres is None:
            litres = 0.2 if isinstance(dst, int) else 0.25
            if not isinstance(dst, int) and dst in h.water:
                litres = min(litres, max(0.0, h.water_cap(dst) - h.water[dst]))
        litres = min(litres, h.water.get(src, 0.0))
        rq0, ts0 = m.eq_data[eq, 6:10].copy(), float(m.eq_data[eq, 10])
        x, y, yaw = h.robot_pose()
        fwd = np.array([math.cos(yaw), math.sin(yaw), 0.0])
        # Which way over: forwards, unless the forearm is level or comes up to the hook (a mug on a table): then the
        # container would swing back into it and jam, so the wrist rolls it sideways, towards the body's middle.
        fore = h.hook_world() - d.xpos[m.jnt_bodyid[m.joint(KM.ARM_JOINTS[3]).id]]
        rolls = fore[2] > -0.2 * np.linalg.norm(fore)
        if getattr(self, "debug", False):
            self.log(f"  (tip: forearm {np.round(fore, 2)}, rolls sideways {bool(rolls)}, arms {np.round(h.arms_now(), 2)})")
        down = np.array([-fwd[1], fwd[0], 0.0]) if rolls else fwd
        R = d.xmat[b].reshape(3, 3)
        p_l = R.T @ down
        p_l[2] = 0.0
        p_l /= max(np.linalg.norm(p_l), 1e-9)
        axis = np.cross([0.0, 0.0, 1.0], p_l)                 # turning about this lowers the side facing forward
        anchor = h.robot_pose()
        goal = h.hook_world().copy()
        liq.take()
        got, food, phi, t = 0.0, None, 0.0, 0.0
        miss = 0.0
        logged = False
        phi_max = math.radians(150)                          # the wrist's turn (a hanging load lags behind it)

        def set_tilt(a):
            q = np.zeros(4)
            mujoco.mju_axisAngle2Quat(q, axis, a)
            out = np.zeros(4)
            mujoco.mju_mulQuat(out, rq0, q)
            m.eq_data[eq, 6:10] = out

        def arm_to(g):
            yw = h.robot_pose()[2]                            # (the arm swings in a plane: what is off to its side is
            side = np.array([-math.sin(yw), math.cos(yw), 0.0])        # for the body's turning to put right)
            g = g + ((h.hook_world() - g) @ side) * side
            sh, el, err = h.ik_right(g, near=0.35)
            now = np.array(self.arms, float)
            self.arms = list(now + np.clip(np.array([0.0, sh, -0.2, el]) - now, -2.5 * E.DT, 2.5 * E.DT))

        q_s, had = 0.0, h.water.get(dst, 0.0)
        opening = not isinstance(dst, int) and has_water      # a mug or pot standing there, which it must not touch
        box = HS.OBJECTS[src][1]
        edge = np.array([[box[0] * math.cos(a), box[0] * math.sin(a), z] for z in (-box[-1], box[-1])
                         for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)])
        sag = np.zeros(3)                                     # how far the loaded arm hangs from where it was sent
        tilt0 = float(liq.geometry(src, toward=down)[2])
        aim_from, aim_to, aim_k = None, None, 0
        beside = np.array([0.1, 0.0])                         # how far beside the opening the stream would come down, smoothed
        ups = np.arange(0.8, 1.5, 0.02)
        far = np.array([self.reach_ahead(u) for u in ups])    # how far ahead the hook gets at each height
        liq.aim_z, liq.cross = z_top, []
        self.tipping = True
        try:
            m.eq_data[eq, 10] = 1.0                           # a firm wrist while tipping
            ax, ay, ayaw = anchor
            while t < max_s:
                q, lip, out = liq.flow(src)
                q_s += (q - q_s) * min(1.0, E.DT / 0.25)      # the flow, smoothed over the load's swing
                into, sp = liq.take()
                got += into.get(dst, 0.0)
                miss += sum(sp.values()) + sum(v for k, v in into.items() if k != dst)
                if has_water and (got >= litres - 1e-6 or h.water.get(src, 0.0) < 0.004):
                    break
                g_lip, g_out, tilt, spill, head = liq.geometry(src, toward=down)
                if not has_water:                             # food: tip it well over, and it slides out
                    if getattr(self, "debug", False) and int(round(t / E.DT)) % 25 == 0:
                        self.log(f"  (tip t={t:.1f}: tilt {math.degrees(tilt):.0f} deg, wrist {math.degrees(phi):.0f})")
                    if tilt >= math.radians(55) and food is None:     # it slides out of a packet or pan from ~55 deg
                        food = h.world.pour(src, dst, water=False)
                    if food is not None and t > 1.0:
                        break
                    phi = min(phi_max, phi + math.radians(30) * E.DT)
                elif opening and q_s >= 0.02 and np.hypot(*beside) > 0.05 and t < max_s - 6.0:       # beside it: stop, aim again
                    phi = max(0.0, min(phi, tilt - tilt0 + math.radians(8)) - math.radians(40) * E.DT)
                elif max(q, q_s) > 0.15:                      # too much: back, the faster the more it gushes
                    phi = max(0.0, min(phi, tilt - tilt0 + math.radians(8)) - math.radians(6 if q < 0.3 else 40) * E.DT)
                elif q_s < 0.02:                              # not running yet: quickly to just short of the lip,
                    gap = spill - tilt                        # then slowly over it. Never far ahead of the container:
                    lead = phi - (tilt - tilt0)               # it lags, then went over all at once
                    rate = 40 if gap > math.radians(10) else 4
                    if opening and gap < math.radians(7) and np.hypot(*beside) > 0.028 and t < max_s - 6.0:
                        rate = 0                              # about to run, and not over the opening yet: aim first
                    phi = min(phi_max, phi + math.radians(rate if lead < math.radians(12) else min(rate, 6)) * E.DT)
                elif q_s < 0.06:
                    phi = min(phi_max, phi + math.radians(2.5) * E.DT)
                hook = h.hook_world()
                low = float((d.xmat[b].reshape(3, 3) @ edge.T)[2].min() + d.xpos[b][2] - hook[2])
                if opening:                                   # upright: its bottom well over the rim, and only then tip
                    if tilt < math.radians(50):               # it; leaning, its side is out of the way: the lip close
                        z = z_top + 0.045 - low
                        if hook[2] + low < z_top + 0.03 and t < 3.0:
                            phi = min(phi, math.radians(12))
                    else:
                        z = z_top + max(0.08 - float(g_lip[2] - hook[2]), -0.05 - low)
                    ahead = float((hook[:2] - anchor[:2] + beside) @ fwd[:2]) + 0.02       # where the hook has to get to:
                    high = ups[far >= ahead]                  # no lower than it reaches that far (better a longer fall
                    if len(high):                             # than a stream that comes down short)
                        z = max(z, h.floor_z(*anchor[:2]) + float(high[0]))
                    goal[2] += float(np.clip(z - goal[2], -0.05 * E.DT, 0.10 * E.DT))
                set_tilt(phi)
                # watch the stream (where it crosses the rim's height; before it runs, where it will): steer it over the
                # opening - forward and back with the arm, sideways by turning the body a little (the arm can't reach
                # sideways)
                land = liq.landing(g_lip, g_out, max(q, 0.15), z_top)
                beside += (np.asarray(xy[:2]) - land[:2] - beside) * min(1.0, E.DT / 0.35)
                k_ = int(round(t / E.DT))
                if k_ % LOOK_EVERY == 0:                          # a look: where is the stream going?
                    seen = None
                    if len(liq.cross) >= 3:                       # the drops since the last look
                        seen = np.mean(liq.cross, axis=0)
                    elif q_s < 0.02:                              # not running yet: where it will start
                        seen = land
                    liq.cross = []
                    if seen is not None:
                        land = seen
                        e = np.asarray(xy[:2]) - seen
                        e_fwd = float(e @ fwd[:2])
                        e_left = float(e @ np.array([-fwd[1], fwd[0]]))
                        if abs(e_fwd) > 0.008:                    # forward and back: move the hook (half the error)
                            step_fwd = float(np.clip(0.5 * e_fwd, -0.02, 0.02))
                        else:
                            step_fwd = 0.0
                        if abs(e_left) > 0.012:                   # sideways: turn the body a little
                            ayaw += float(np.clip(0.5 * e_left / 0.58, -0.03, 0.03))
                        aim_from, aim_to = goal.copy(), goal + step_fwd * fwd
                        aim_k = 0
                if aim_from is not None and aim_k < LOOK_EVERY:   # the correction, spread over until the next look
                    aim_k += 1
                    goal[:2] = (aim_from + (aim_to - aim_from) * (aim_k / LOOK_EVERY))[:2]
                goal[:2] = hook[:2] + np.clip(goal[:2] - hook[:2], -0.10, 0.10)       # (never further ahead of a hand that
                sag = np.clip(sag + 0.8 * E.DT * (goal - hook), -0.06, 0.06)            # can't follow)
                arm_to(goal + sag)
                if getattr(self, "debug", False) and int(t / E.DT) % 10 == 0:
                    self.log(f"  (pour t={t:.1f}: q {q:.2f} l/s, wrist {math.degrees(phi):.0f}, tilt {math.degrees(tilt):.0f}, lands {np.round(land, 3)}, "
                             f"in {got:.3f}, missed {miss:.3f}, lip {np.round(g_lip, 3)}, drops {liq.flying()}; off "
                             f"{(np.asarray(xy[:2]) - land[:2]) @ fwd[:2] * 100:.0f} cm ahead {(np.asarray(xy[:2]) - land[:2]) @ [fwd[1], -fwd[0]] * 100:.0f} right, "
                             f"hook {np.round((goal + sag - hook) * 100)} from its goal, turned {math.degrees(ayaw - anchor[2]):.0f} asked, "
                             f"{math.degrees(wrap(h.robot_pose()[2] - anchor[2])):.0f} done, stands {np.round((np.array(h.robot_pose()[:2]) - anchor[:2]) * 100)})")
                if lip is not None and not logged and getattr(self, "debug", False):
                    logged = True
                    self.log(f"  (pour: flowing at {math.degrees(tilt):.0f} deg (spill at {math.degrees(spill):.0f}), "
                             f"lands {np.round(land, 3)} for a target at {np.round(xy, 3)})")
                self.hold_step((ax, ay, ayaw))
                t += E.DT
            # Tip it back, and let the last drops land. Over a mug: first just far enough to stop the stream, then up,
            # and upright only once its bottom will clear the rim (upright it hangs lower and further over: turning
            # back while still low it knocked the mug over).
            stood, up, phi0, clear_t = 0.0, goal.copy(), phi, None
            if opening:
                hang = float(np.linalg.norm(d.xpos[b] - h.hook_world()))
                stood = -(hang + box[-1])                         # its bottom below the hook, hanging upright
            for k in range(int(4.0 / E.DT)):
                hook = h.hook_world()
                clear = not opening or hook[2] + stood > z_top + 0.03 or k * E.DT > 2.2
                if clear and clear_t is None and (not opening or phi <= phi0 - math.radians(12)):
                    clear_t = k
                if clear_t is None:
                    phi = max(phi0 - math.radians(14), phi - math.radians(60) * E.DT)
                else:
                    phi = max(0.0, phi - math.radians(90) * E.DT)
                if opening:
                    up[2] = min(z_top + 0.06 - stood, up[2] + 0.25 * E.DT)
                    if clear_t is not None:
                        up[:2] -= 0.05 * E.DT * fwd[:2]
                set_tilt(phi)
                sag = np.clip(sag + 0.8 * E.DT * (up - hook), -0.06, 0.06)
                arm_to(up + sag)
                self.hold_step((ax, ay, ayaw))
                into, sp = liq.take()
                got += into.get(dst, 0.0)
                miss += sum(sp.values()) + sum(v for k_, v in into.items() if k_ != dst)
                if clear_t is not None and phi <= 0.0 and (k - clear_t) * E.DT > 1.2:
                    break
        finally:
            m.eq_data[eq, 6:10] = rq0
            m.eq_data[eq, 10] = ts0
            self.tipping = False
            liq.aim_z, liq.cross = None, []
        what = []
        if got > 0:
            what.append(f"{got:.2f} l of water into the {dst if not isinstance(dst, int) else f'plant {dst + 1}'}")
        if food:
            what.append(food)
        self.log(f"  [{h.t:6.1f} s] (poured: {', '.join(what) or 'nothing went in'}"
                 + (f"; {miss:.2f} l missed and spilled" if miss > 0.005 else "")
                 + (f"; {liq.flying()} drops still falling" if liq.flying() else "") + ")")
        if isinstance(dst, int):
            return dst in h.watered
        h.poured(src, dst, "; ".join(what) or None)
        if has_water and dst in h.water and h.water[dst] < had + 0.6 * litres:
            return False                                      # it went in, but it isn't there now: knocked over
        return (got >= 0.6 * litres) if has_water else bool(food)

    def fill(self, obj, litres):
        """Stand a pot, kettle or can on the filling station's drip tray, let the sensor tap run until it holds
        `litres`, pick it up again."""
        h = self.h
        self.clear_spot("drip tray", obj)
        if h.holding != obj and not (self.free_hands() and self.pick(obj)):
            return False
        h.fill_to[obj] = litres                      # the station measures what it pours
        if not self.place("drip tray"):
            return False
        t0 = h.t
        while h.water[obj] < litres and h.t - t0 < 30.0:
            self.stand_still(0.5)
        self.log(f"  [{h.t:6.1f} s] ({obj}: {h.water[obj]:.2f} litres)")
        if h.water[obj] < litres - 0.05:
            self.say("cant", why=f"the {HS.OBJECTS[obj][5][0]} didn't fill (it has {h.water[obj]:.1f} litres)")
            return False
        return self.pick(obj)

    def vacuum_room(self, room, lane=0.27, max_s=900.0):
        """Vacuum a room: fetch the stick vacuum, walk lanes across the room with its head on the floor (the house
        counts the dust it picks up), put it back where it was."""
        h = self.h
        dock = h.obj_pos("hoover")[:2].copy()
        if h.holding != "hoover" and not self.pick("hoover"):
            return False
        if not self.go(room):
            return False
        x0, x1, y0, y1 = h.b.rooms[room]["box"]
        long_x = (x1 - x0) >= (y1 - y0)
        lvl = h.floor_z(*h.b.rooms[room]["centre"])        # the room's main floor (the lounge is a step down)
        t0 = h.t
        # lanes: the head trails 0.2 m right of the robot's centre line and about 0.45 m ahead
        lanes, k = [], 0
        a0, a1, b0, b1 = (x0, x1, y0, y1) if long_x else (y0, y1, x0, x1)
        hline = b0 + 0.15                                   # where the head should sweep, lane by lane
        while hline < b1 - 0.1:
            fwd_dir = 1 if k % 2 == 0 else -1               # walking +a: the right hand side is -b (long_x) ...
            side = -REACH_RIGHT if long_x else REACH_RIGHT
            v = hline - side * fwd_dir                       # ... so walk the line that puts the head on hline
            pts = []
            for u in np.arange(a0 + 0.35, a1 - 0.3, 0.3):
                px, py = (u, v) if long_x else (v, u)
                if not h.occupied(px, py, HS.ROBOT_R + self.VAC_ROOM, static=True) and abs(h.floor_z(px, py) - lvl) < 0.03 \
                        and abs(h.floor_z(px + 0.5, py) - lvl) < 0.03 and abs(h.floor_z(px - 0.5, py) - lvl) < 0.03 \
                        and abs(h.floor_z(px, py + 0.5) - lvl) < 0.03 and abs(h.floor_z(px, py - 0.5) - lvl) < 0.03:
                    pts.append((px, py))
            if pts:
                lanes.append(pts if k % 2 == 0 else pts[::-1])
            k += 1
            hline += lane
        self.vac_pose()
        near = lambda q: any(math.dist(q, h.person_xy(n)) < 1.4 for n in h.b.people)       # noqa: E731
        later = []                                          # round someone's feet: at the end, if they have moved on
        for pts in lanes:
            for q in pts[::2] + [pts[-1]]:
                if h.t - t0 > max_s:
                    break
                if near(q):
                    later.append(q)
                    continue
                self.goto(q, stop=0.25, speed=0.35, max_s=25.0)
        for q in later:
            if h.t - t0 < max_s and not near(q):
                self.goto(q, stop=0.25, speed=0.35, max_s=25.0)
        self._vac_missed(min(t0 + max_s, h.t + 480.0))
        got = int((~h.dirt_on & (h.dirt_xy[:, 0] < 1e5)).sum())
        total = int((h.dirt_xy[:, 0] < 1e5).sum())
        self.log(f"  [{h.t:6.1f} s] (vacuumed the {room}: {got} of {total} specks of dust)")
        self.to_carry()
        # back to its corner: head down on the floor, let go
        self.goto(tuple(dock + np.array([-0.55, -0.2])), stop=0.3, speed=0.5)
        self.vac_pose()
        self.stand_still(0.8)
        self.release()
        self.retract(0.35)
        return got, total

    def _vac_missed(self, until):
        """Look round for the dust the lanes missed (beside the sofa, along a step) and take the head there, one spot after
        the other: whichever is near, faces much the way it stands, and has the most dust on its last half metre."""
        h = self.h
        x, y, yaw = h.robot_pose()
        d = h.obj_pos("hoover")[:2] - np.array([x, y])
        ahead, right = d @ [math.cos(yaw), math.sin(yaw)], d @ [math.sin(yaw), -math.cos(yaw)]     # where the head is
        tried = np.zeros(len(h.dirt_on), bool)
        lvl = h.floor_z(x, y)
        while h.t < until:
            left = np.flatnonzero(h.dirt_on & ~tried)
            if not len(left):
                break
            x, y, yaw = h.robot_pose()
            pts, best = h.dirt_xy[left], None
            for a in np.arange(16) * math.pi / 8:
                f, r = np.array([math.cos(a), math.sin(a)]), np.array([math.sin(a), -math.cos(a)])
                for i, q in zip(left, pts):
                    p = q - ahead * f - right * r
                    if h.occupied(*p, HS.ROBOT_R + 0.5 * self.VAC_ROOM, static=True) or h.read(h.edge_dist, *p) < 0.45 \
                            or abs(h.floor_z(*p) - lvl) > 0.03 or any(math.dist(p, h.person_xy(n)) < 1.15 for n in h.b.people):
                        continue
                    e = pts - q
                    n = int(((np.abs(e @ r) < 0.14) & (e @ f < 0.12) & (e @ f > -0.5)).sum())
                    score = n - 0.6 * math.dist(p, (x, y)) - 0.3 * abs(wrap(a - yaw))
                    if best is None or score > best[0]:
                        best = (score, i, p, a, f)
            if best is None:
                break
            _, i, p, a, f = best
            tried[i] = True
            # head up, over there, head down, one stroke. (Turning with it on the floor, it hooked behind the G1's own foot,
            # which dragged it along until it tripped.)
            self.to_carry()
            back = p - 0.35 * f
            if h.occupied(*back, HS.ROBOT_R, static=True) or h.read(h.edge_dist, *back) < 0.45:
                back = p
            self.goto(tuple(back), face=a, stop=0.12, speed=0.5, max_s=25.0)
            if math.dist(h.robot_pose()[:2], back) > 0.5:
                continue
            self.vac_pose()
            for _ in range(3):                          # look where the head is and bring it onto the dust
                x, y, yaw = h.robot_pose()
                head = h.obj_pos("hoover")[:2]
                off = head - np.array([x, y])
                ahead += 0.3 * (off @ [math.cos(yaw), math.sin(yaw)] - ahead)
                right += 0.3 * (off @ [math.sin(yaw), -math.cos(yaw)] - right)
                to = np.array([x, y]) + h.dirt_xy[i] - head
                if not h.dirt_on[i] or h.occupied(*to, HS.ROBOT_R, static=True) or h.read(h.edge_dist, *to) < 0.35:
                    break
                self.goto(tuple(to), face=a, stop=0.05, speed=0.35, max_s=10.0)
        self.to_carry()

    def vac_pose(self):
        """Arm low and forward, so the vacuum's head rests on the floor ahead of the right foot."""
        h = self.h
        x, y, yaw = h.robot_pose()
        fz = h.floor_z(x, y)
        target = np.array([x + 0.45 * math.cos(yaw) + REACH_RIGHT * math.sin(yaw),
                           y + 0.45 * math.sin(yaw) - REACH_RIGHT * math.cos(yaw), fz + 0.90])
        sh, el, _ = h.ik_right(target)
        kf = [(0.0, h.arms_now()), (1.2, [0.0, sh, -0.2, el])]
        for k in range(int(1.3 / E.DT)):
            self.arms = list(SK.keyframes(kf, k * E.DT))
            self.step()
        self.arms = [0.0, sh, -0.2, el]

    # ================================================================== sitting
    TRAY_FWD = 0.47                         # how far ahead of where it sits a tray is handy (m)

    def seat_off(self):
        """How far it sits from how it sat down (m, over 0.1: worth doing something about). This robot's arm only swings
        straight ahead, so what counts is how far it has turned: 5 degrees puts a card 5 cm to the side."""
        return 0.02 * abs(math.degrees(wrap(self.h.robot_pose()[2] - self.h.seat_yaw)))

    def sit_better(self):
        self.h.seat_yaw = self.h.robot_pose()[2]            # it stays as it is; whoever helps puts the table straight
        return True

    def tray_spot(self, x, y, f):
        """Where whoever plays cards with it pulls up the tray: (ahead, to the right, turned), so that its hand gets to
        both the deck and the pile. (The H2-X's arm swings in a slanted plane: straight in front, the pile was 8 cm off.)"""
        h, best = self.h, None
        for turned in (0.0, 0.2, -0.2, 0.4, -0.4):
            for ahead in (self.TRAY_FWD, self.TRAY_FWD - 0.04, self.TRAY_FWD + 0.04):
                for right in np.arange(0.06, 0.27, 0.02):
                    marks = h.tray_marks(x + ahead * math.cos(f) + right * math.sin(f), y + ahead * math.sin(f) - right * math.cos(f),
                                         f + turned)
                    miss = max(max(0.01, h.ik_right(p)[2]) for p in marks) + 0.02 * abs(turned) + 0.6 * abs(ahead - self.TRAY_FWD)
                    if best is None or miss < best[0]:
                        best = (miss, ahead, float(right), turned)
        return best[1:]

    def hand_up(self, up):
        """Seated: the hand off the lap, so that a table can come in over it."""
        h = self.h
        x, y, yaw = h.robot_pose()
        p = [x + 0.36 * math.cos(yaw) + REACH_RIGHT * math.sin(yaw), y + 0.36 * math.sin(yaw) - REACH_RIGHT * math.cos(yaw),
             h.floor_under(x, y) + up]
        sh, el, _ = h.ik_right(np.array(p))
        cur = h.arms_now()
        kf = [(0.0, cur), (0.6, [cur[0], cur[1], cur[2], -2.0]), (1.4, [cur[0], sh, cur[2], el])]    # forearm up first
        for k in range(int(1.6 / E.DT)):
            h.step(legs=h.legs_held(), arms=SK.keyframes(kf, k * E.DT))

    def touch(self, p, lift=0.08):
        """Seated: the hand down onto a point within reach, and back to where it was. Returns how near it came (m)."""
        h = self.h
        p, cur = np.asarray(p, float), h.arms_now()
        sh0, el0, _ = h.ik_right(p + [0, 0, lift])
        sh1, el1, _ = h.ik_right(p)
        over, on = [cur[0], sh0, cur[2], el0], [cur[0], sh1, cur[2], el1]
        kf = [(0.0, cur), (0.9, over), (1.5, on), (1.8, on), (2.4, over), (3.0, cur)]
        best = 9.0
        for k in range(int(3.1 / E.DT)):
            h.step(legs=h.legs_held(), arms=SK.keyframes(kf, k * E.DT))
            best = min(best, float(np.linalg.norm(h.hook_world() - p)))
        return best

    def sit(self, chair=None):
        h = self.h
        if self.seated:
            return True
        if chair is None:
            x, y, _ = h.robot_pose()
            chair = min(h.b.chairs, key=lambda c: math.dist((x, y), h.b.chairs[c]["xy"]))
        if not self.free_hands():
            return False
        c = h.b.chairs[chair]
        f = c["face"]
        mark = (c["xy"][0] + SK_MARK * math.cos(f), c["xy"][1] + SK_MARK * math.sin(f))
        self.say("sit", chair=chair)
        if not self.goto(mark, face=f, stop=0.12, speed=0.5):       # to the mark (between chair and table), facing out
            self.say("cant", why=f"I couldn't get to the {chair}")
            return False
        if not self.align(mark, f):
            self.say("cant", why="I couldn't line up with the chair")
            return False
        if not h.sit():
            self.say("cant", why="I lost my balance sitting down")
            return False
        self.seated = True
        self.seat_chair = chair
        h.seat_legs, h.seat_yaw = h.legs_now(), h.robot_pose()[2]
        h.stiff(True)
        return True

    def rest(self, secs):
        h = self.h
        arms = h.arms_now()
        for _ in range(int(secs / E.DT)):
            h.step(legs=h.legs_held(), arms=arms)
        self.fatigue = max(0.0, self.fatigue - secs / 20.0)

    def stand(self):
        if not self.seated:
            return True
        self.h.stiff(False)
        self.h.seat_legs = None
        ok = self.h.stand_up()
        self.seated = not ok
        self.say("stand") if ok else self.say("cant", why=self.h.stand_note)
        return ok

    # ================================================================== safety events
    def on_alarm(self):
        """Someone is hurting people: no physical intervention. Stop, keep away, warn, alert a human."""
        self.alarm = False
        self.say("alarm")
        self.alerts.append((self.h.t, "violence reported: robot stopped, keeping distance, operator alerted"))
        x, y, yaw = self.h.robot_pose()
        near = self.people_near()
        if near and near[0] < 2.0 and not self.seated:
            for _ in range(int(2.0 / E.DT)):             # back away from the nearest person to 2 m
                near = self.people_near()
                if not near or near[0] >= 2.0:
                    break
                self.step((-0.25 if abs(near[1]) < 1.6 else 0.0, 0.0, 0.0))
        self.h.gesture("refuse")
        self.stand_still(1.0)

    def reset_after_fall(self):
        """The operator helped it up: stand it on its feet beside where it fell, clear the e-stop."""
        x, y, yaw = self.h.robot_pose()
        held = self.h.holding
        self.release()
        self.h.help_up(x, y, yaw)
        self.seated, self.h.seat_legs = False, None
        self.arms = list(REST_ARMS)
        self.sup.reset_by_operator()
        self.stand_still(0.6)
        self.say("reset")
        return held


def make_bot(house, **kw):
    """The robot's mind and skills for the body this house was made with."""
    if house.body is not None:
        from wholebot import WholeBot
        return WholeBot(house, **kw)
    return HouseBot(house, **kw)


SK_MARK = 0.40      # the sit mark: this far in front of the chair centre (as trained)
