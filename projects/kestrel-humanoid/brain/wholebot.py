"""The robot at home with its whole body: HouseBot's skills on MotionBricks and SONIC (train/motion/body.py).

HouseBot works a body with a walking policy, balanced crouches and an arm that swings in one plane, so its skills are
full of how: where to stand for that arm, which crouch, when the feet have settled. Here a skill says what: this hand
to that point, the load level, stand on this mark. The body works out the rest with all 29 joints: it bends for the
floor, turns the waist for something at its side, pours by turning its wrist.

Everything else (seeing, remembering, planning paths, talking, the safety supervisor) is HouseBot's. Every walking
speed, also the ones the body chooses itself to step onto a mark, goes through the supervisor (guard).
"""
from __future__ import annotations

import math

import mujoco
import numpy as np

import env as E
import house as HS
import housebot as HB
import objects3d as O3
import pouring as PO
import skills as SK
from motion import sonic as S

HOOK = np.array(SK.HOOK)
LIP_UP = 0.045                                      # pouring: the container's lip this far above the opening
LITRES_A_DROP = PO.DROP_L
OTHERS = np.delete(np.arange(29), S.R_ARM)
ASIDE = np.array([0.6, 0.2, 0.0, 0.6, 0.0, 0.0, 0.0])  # the left arm out of the way: the hand beside the hip, not ahead of it


def Rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


def about(axis, a):
    """Rotation by a about a unit axis (world)."""
    K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


class WholeBot(HB.HouseBot):
    STEP_SPEED = 0.32
    LOOK = 0.9
    SQUARE = True
    STEP_COST = 10.0                # a careful step takes about 8 s: worth 3 m of walking
    VAC_ROOM = 0.14
    STEP = 0.045                    # m: from this change of level on it steps carefully instead of walking over

    def __init__(self, house, **kw):
        self._arms = None
        self.b = house.body
        self.b.load = self._load
        self._took = 0.0
        self.cleared = -99.0                        # when it last stepped away from an edge to turn round
        self.tipping = False
        self._felt, self._felt_t = 0.0, 0.0         # what of its load something else carries (N), and when it last felt
        self._mine = set(house.robot_bodies)
        self.footing = 0                            # how often it had lost its footing when the work at hand began
        super().__init__(house, **kw)
        self.b.guard = self._guard

    # ================================================================== stairs
    def flight(self, start, end, heading, v):
        """A flight of stairs, one careful step after another (train/motion/climb.py), a foot on every tread."""
        x, y, _ = self.h.robot_pose()
        ux, uy = math.cos(heading), math.sin(heading)
        side = -(x - start[0]) * uy + (y - start[1]) * ux               # keep to the middle
        at = (x + side * uy, y - side * ux)
        if not self.careful(at, heading, math.dist(start, end) + 0.6):
            return False
        return math.dist(self.h.robot_pose()[:2], end) < 0.8

    def over_edge(self, cmd, course, v):
        """A door strip is walked over; anything higher is taken with careful steps."""
        h = self.h
        x, y, yaw = h.robot_pose()
        if abs(HB.wrap(course - yaw)) > 0.6 and h.read(h.edge_dist, x, y) < 0.3 and h.t - self.cleared > 4.0:
            self.cleared = h.t                          # about to turn round right beside an edge: a heel would go over it
            p = self._clear_of_edge(x, y)
            if math.dist(p, (x, y)) > 0.1:
                self.align(p, yaw)
                return 0.0, 0.0, 0.0
        hit = self.edge_across(course)
        if hit is None:
            return self.through(super().over_edge(cmd, course, v), v)
        x, y, yaw = h.robot_pose()
        to, ex, ey = hit
        past = (x - ex) * math.cos(to) + (y - ey) * math.sin(to)
        a, b = h.level(np.array([ex - 0.08 * math.cos(to), ex + 0.08 * math.cos(to)]),
                       np.array([ey - 0.08 * math.sin(to), ey + 0.08 * math.sin(to)]))
        if abs(a - b) < self.STEP or past > 0.05:
            return super().over_edge(cmd, course, v)
        e = self.one_way(HB.wrap(to - yaw))
        if past < -0.5:                                 # come up to it, already turning square
            return min(v, 0.3), 0.0, max(-0.6, min(0.6, 2.0 * e))
        if abs(e) > 0.25:
            return 0.0, 0.0, max(-0.7, min(0.7, 2.0 * e))
        self.stand_still(0.5)
        at, to = self._lane(h.robot_pose()[:2], to)
        x, y, yaw = h.robot_pose()
        if math.dist((x, y), at) > 0.15 or abs(HB.wrap(to - yaw)) > 0.4:
            self.align(at, to)                          # further off than a few careful steps: walk there first
        self.careful(at, to, 0.9)
        self.stepped = h.t
        return 0.0, 0.0, 0.0

    def through(self, cmd, v):
        """A doorway on the way is gone through as people do: lined up with its middle first, then straight, sideways steps
        and not turns keeping it there. (Following the path by turning alone it brushed the frame every other time, and now
        and then caught an arm on it and fell.)"""
        h = self.h
        x, y, yaw = h.robot_pose()
        for wx, wy, to, wide in h.b.ways:
            if math.dist((x, y), (wx, wy)) > 1.1:
                continue
            near = [k for k, p in enumerate(self.ahead) if math.dist(p, (wx, wy)) < wide / 2]
            if not near:
                continue
            (ax, ay), (bx, by) = self.ahead[max(0, near[0] - 3)], self.ahead[min(len(self.ahead) - 1, near[-1] + 3)]
            if (bx - ax) * math.cos(to) + (by - ay) * math.sin(to) < 0:
                to = HB.wrap(to + math.pi)
            c, s = math.cos(to), math.sin(to)
            along, side = (x - wx) * c + (y - wy) * s, -(x - wx) * s + (y - wy) * c
            if along > 0.3 or (bx - wx) * c + (by - wy) * s < 0.1:         # through already, or it stops short of it
                continue
            if along < -0.3 and not (self.clear_line((x, y), (wx, wy)) and self.clear_line((wx - 0.6 * c, wy - 0.6 * s), (wx, wy))):
                continue                                # shoes or a cupboard beside the door: round them, as planned
            e = HB.wrap(to - yaw)
            off = max(abs(side) - 0.05, 0.0) / 0.15 + max(abs(e) - 0.2, 0.0) / 0.4
            go = min(v, 0.4) if along > -0.25 else 0.4 * max(0.0, 1.0 - off) if along > -0.6 else 0.4 * max(0.3, 1.0 - off)
            if -0.45 < along < 0.05 and abs(side) > wide / 2 - 0.24:
                # a shoulder would meet the frame: over to the middle first, and back if there is room behind (a bed was not
                go = -0.2 if h.read(h.static_dist, x - 0.15 * c, y - 0.15 * s) > 0.32 else 0.0      # looked for: it fell on it)
            across = max(-0.2, min(0.2, -1.5 * side))
            return (go * math.cos(e) - across * math.sin(e), go * math.sin(e) + across * math.cos(e),
                    max(-0.7, min(0.7, 1.5 * self.one_way(e))))
        return cmd

    def _square(self, at, heading):
        """The heading straight across the step ahead of a floor point, or None where it is not one straight edge over the
        width of the robot. (Near the corner of the sunken lounge it crossed at a slant, with one toe out over the edge.)"""
        s, k = np.arange(0.0, 1.4, 0.02), np.linspace(-0.2, 0.2, 9)
        for _ in range(3):
            u, n = np.array([math.cos(heading), math.sin(heading)]), np.array([-math.sin(heading), math.cos(heading)])
            p = np.asarray(at, float) + s[None, :, None] * u + k[:, None, None] * n
            cut = np.abs(np.diff(self.h.level(p[..., 0].ravel(), p[..., 1].ravel()).reshape(len(k), len(s)), axis=1)) > self.STEP
            if not cut.any(1).all():
                return None
            d = s[cut.argmax(1)]
            a, b = np.polyfit(k, d, 1)
            heading -= math.atan(a)
        return heading if np.abs(d - a * k - b).max() < 0.03 else None

    def _lane(self, at, heading):
        """Where to stand before a step, and which way to cross it: square to it, straight ahead if there is elbow room on
        both sides, for what it carries too, else beside it. (A thigh against the cabinet next to the step pushed it over.)"""
        h = self.h
        n = np.array([-math.sin(heading), math.cos(heading)])
        s = np.arange(0.0, 1.4, 0.05)
        room = lambda p, grid: min(h.read(grid, *c) for c in p)                                     # noqa: E731
        best = (0.0, np.asarray(at, float), heading)
        load = None if h.holding is None else max(HS.OBJECTS[h.holding][1][:-1])      # carried on the right
        for off in sorted(np.arange(-0.6, 0.61, 0.05), key=abs):
            to = self._square(at + off * n, heading)
            if to is None or abs(HB.wrap(to - heading)) > 1.0:
                continue
            u = np.array([math.cos(to), math.sin(to)])
            p = at + off * n + s[:, None] * u
            edge = np.flatnonzero(np.abs(np.diff(h.level(p[:, 0], p[:, 1]))) > self.STEP)
            if len(edge):
                here = at + off * n + max(0.0, s[edge[0]] - 0.4) * u
                p = p[max(0, edge[0] - 3):edge[0] + 9]          # from just before the step to where it ends up
                free = min(room(p, h.static_dist), 0.5) + min(room(p, h.step_corner), 0.4) - 0.1 * abs(off)
                if load is not None:                # (a vacuum cleaner caught between its thigh and the sofa pushed it over)
                    right = np.array([math.sin(to), -math.cos(to)])
                    free += 3.0 * min(room(p + 0.27 * right, h.static_dist) - load, 0.12)
                if free > best[0] + 0.02:
                    best = (free, here, to)
        return best[1:]

    def balanced(self, heading, inside=0.03):
        """Before careful steps, which keep both feet where they are to begin with: the weight well inside the soles. It
        stopped once with one foot ahead and the rubbish in front of it, on the very edge, and went over the doorstep."""
        for _ in range(3):
            t, was = self.h.t, []
            while self.h.t - t < 1.5:
                was = (was + [self.b.margin()])[-10:]
                if len(was) == 10 and min(was) > inside:
                    return True
                self.step()
            x, y, _ = self.h.robot_pose()                # a small step back, feet side by side
            self.align((x - 0.08 * math.cos(heading), y - 0.08 * math.sin(heading)), heading, tol=0.03)
        return False

    def careful(self, at, heading, length):
        """Step from level to level along a line, up or down, for as far as they follow each other closely. Between two
        steps it can stand and wait, so it does while somebody is close."""
        h, b = self.h, self.b
        u, n = np.array([math.cos(heading), math.sin(heading)]), np.array([-math.sin(heading), math.cos(heading)])
        at = np.asarray(at, float)
        s = np.arange(0.0, length, 0.01)
        z = h.level(at[0] + s * u[0], at[1] + s * u[1])
        cuts = [s[k + 1] for k in np.flatnonzero(np.abs(np.diff(z)) > 0.02)]
        if not cuts:
            return False
        for k in range(1, len(cuts)):                   # a longer landing: walk across it
            if cuts[k] - cuts[k - 1] > 0.6:
                cuts = cuts[:k]
                break
        spot = lambda d, side: at + d * u + side * 0.10 * n                                         # noqa: E731
        z0 = lambda p: float(h.level(p[:1], p[1:])[0])                                              # noqa: E731
        self.balanced(heading)
        # first square to the edge, toes just short of it. The first of these steps also brings the feet together: after a
        # turn on the spot they stand up to 30 cm apart, and an ankle does not reach much further
        feet = dict(zip(("left", "right"), b.planted(True)))
        mid = 0.5 * (feet["left"][0][:2] + feet["right"][0][:2])
        face = feet["left"][1] + 0.5 * HB.wrap(feet["right"][1] - feet["left"][1])
        goal, turn = spot(cuts[0] - 0.15, 0), HB.wrap(heading - face)
        off = max(np.linalg.norm(spot(cuts[0] - 0.15, k) - feet[f][0][:2]) for f, k in (("left", 1), ("right", -1)))
        steps, k, now = [], 0, {f: feet[f][0][:2] for f in feet}
        if off > 0.04 or abs(turn) > 0.06:
            k = max(1, math.ceil(max(math.hypot((goal - mid) @ u / 0.25, (goal - mid) @ n / 0.06), abs(turn) / 0.35)))
        for w in np.arange(1, k + 1) / k if k else ():
            c, a = mid + w * (goal - mid), face + w * turn
            across = np.array([-math.sin(a), math.cos(a)])
            to = {f: c + side * 0.10 * across for f, side in (("left", 1), ("right", -1))}
            wide = {f: abs((to[f] - now[g]) @ across) for f, g in (("left", "right"), ("right", "left"))}
            first = min(wide, key=lambda f: abs(wide[f] - 0.18))    # the foot that leaves them closest to a usual stance
            for f in (first, "right" if first == "left" else "left"):
                steps.append((f, np.array([*to[f], z0(to[f])]), a))
            now = to
        for i, c in enumerate(cuts):                    # a foot on every tread, both on the last
            run = (cuts[i + 1] if i + 1 < len(cuts) else 9.0) - c
            both = (("left", 1), ("right", -1))[::-1 if i % 2 else 1]
            for f, k in both if i + 1 == len(cuts) else both[:1]:
                p = spot(c + min(0.145, run / 2), k)
                steps.append((f, np.array([*p, z0(p)]), heading))
        rise = steps[-1][1][2] - self.h.floor_z(*self.h.robot_pose()[:2])
        long = abs(rise) > 0.04 and self.h.holding is not None and self.drop() > 0.6
        if long:                                        # (a vacuum cleaner by its handle: hanging down it catches on the stairs)
            self.carry_at(0.14 if rise > 0.25 else 0.2, 0.34 if rise > 0.25 else 0.27,
                          min(1.35, self.drop() + min(abs(rise), 0.25) + 0.13))
        b.climb(steps)
        told = 0.0
        while b.mode == "climb":
            near = self.people_near()
            b.climber.pause = bool(near and near[0] < 1.0 and abs(near[1]) < 1.2)
            told += E.DT if b.climber.pause else 0.0
            if b.climber.pause and abs(told - 3.0) < E.DT / 2:
                self.say("person_wait")
            self.step()
        self.run(1.0)
        if long:
            self.to_carry()
        return not b.climber.failed

    # ================================================================== the body
    @property
    def arms(self):
        """Arm angles somebody asked for (a gesture), or None: the movement has them."""
        return self._arms

    @arms.setter
    def arms(self, v):
        if v is None or np.allclose(v, HB.REST_ARMS) or np.allclose(v, HB.CARRY_ARMS):
            if self._arms is not None:
                self.b.hold_arm("left", None)
                if self.h.holding is None:
                    self.b.hold_arm("right", None)
            self._arms = None
        else:
            self._arms = list(v)

    def _guard(self, cmd):
        near = self.people_near()
        vx, vy, wz, note = self.sup.filter(tuple(map(float, cmd)), self.h.robot_pose(), person_dist=near[0] if near else None,
                                           person_bearing=near[1] if near else 0.0)
        self.note = note
        return (0.0, 0.0, 0.0) if self.sup.latched else (vx, vy, wz)

    def run(self, secs):
        """Let the body carry on with what it was told."""
        for _ in range(max(1, int(round(secs / E.DT)))):
            self.step()

    def stand_still(self, secs):
        self.run(secs)

    def rest(self, secs):
        self.run(secs)
        self.fatigue = max(0.0, self.fatigue - secs / 20.0)

    def hold_step(self, anchor):
        return self.step()

    def square_up(self, xy, tol=0.015, z=None, right=None):
        return                                      # the arm reaches sideways: nothing to line up

    def align(self, xy, face, tol=0.04, max_s=12.0):
        """Step onto a mark."""
        h, t0 = self.h, self.h.t
        self.footing = self.b.slips                 # whatever it does next starts from here
        self.b.stand_at(xy[0], xy[1], face, tol=max(0.03, tol))
        while self.b.mode in ("mark", "steps") and h.t - t0 < max_s:
            self.step()
        if self.b.mode in ("mark", "steps"):
            self.b.mode = "walk"
        self.run(0.3)
        if tol <= 0.06:
            self._stance(xy, face)
        x, y, _ = h.robot_pose()
        return math.dist((x, y), xy) < 2.5 * tol

    def _stance(self, xy, face):
        """Feet side by side under it before the hands get to work. (Shuffled onto a mark it can end up with them 40 cm
        apart and the toes 25 degrees out, and then the first reach makes it step.)"""
        b = self.b
        feet = dict(zip(("left", "right"), b.planted(True)))
        mid = 0.5 * (feet["left"][0][:2] + feet["right"][0][:2])
        want = b.feet_for(*(mid + np.clip(np.asarray(xy, float) - mid, -0.08, 0.08)), face)
        off = {k: math.dist(feet[k][0][:2], want[k][0][:2]) + 0.3 * abs(HB.wrap(feet[k][1] - face)) for k in want}
        if max(off.values()) < 0.09 or max(off.values()) > 0.5:
            return
        b.footsteps([(k, *want[k]) for k in sorted(want, key=lambda k: off[k])])
        t0 = self.h.t
        while b.mode == "steps" and self.h.t - t0 < 5.0:
            self.step()
        self.run(0.3)

    def turn_to(self, face, tol=0.08, max_s=8.0):
        x, y, yaw = self.h.robot_pose()
        if abs(HB.wrap(face - yaw)) > tol:
            if abs(HB.wrap(face - yaw)) > 0.4:
                x, y = self._clear_of_edge(x, y)
                if math.dist((x, y), self.h.robot_pose()[:2]) > 0.1:
                    self.align((x, y), yaw)
            self.align((x, y), face, tol=0.12, max_s=max_s)

    def _clear_of_edge(self, x, y, room=0.4):
        """The nearest floor point where it can turn round without a foot coming down on another level."""
        h, z = self.h, self.h.floor_z(x, y)
        if h.read(h.edge_dist, x, y) >= room:
            return x, y
        for r in np.arange(0.1, 0.61, 0.1):
            for a in np.arange(16) * math.pi / 8:
                p = x + r * math.cos(a), y + r * math.sin(a)
                if h.read(h.edge_dist, *p) >= room and abs(h.floor_z(*p) - z) < 0.03 and not h.occupied(*p, 0.3):
                    return p
        return x, y

    # ================================================================== the hand
    def palm(self, p):
        """How a person's hand comes to a point: along the line from the shoulder, fingers down - steeply near the
        floor, 30 degrees over a worktop, level at head height - so that the wrist stays above what it reaches over."""
        x, y, yaw = self.h.robot_pose()
        sh = np.array([x + 0.1 * math.sin(yaw), y - 0.1 * math.cos(yaw)])
        u = np.asarray(p[:2]) - sh
        to = yaw + float(np.clip(HB.wrap(math.atan2(u[1], u[0]) - yaw), -0.6, 0.6)) if np.linalg.norm(u) > 0.15 else yaw
        down = float(np.interp(p[2] - self.h.floor_z(x, y), [0.2, 0.9, 1.15, 1.35], [0.8, 0.5, 0.3, 0.0]))
        if self.seated:                             # over a table, the closer to the body the steeper
            down = max(down, float(np.interp(np.linalg.norm(u), [0.35, 0.5], [1.1, 0.6])))
        c, s = math.cos(down), math.sin(down)
        return Rz(to) @ np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])

    def step(self, *a, **kw):
        if self.h.holding is not None and self.turns(self.h.holding) and not self.tipping:
            self._turn_grip()
        return super().step(*a, **kw)

    def _load(self, side):
        """What a hand carries, as its wrist feels it: (kg, where its middle is), taken up over 0.3 s. What stands on a
        table weighs nothing in the hand (leaning back against it all the same tipped the robot over)."""
        h = self.h
        if side != "right" or h.holding is None:
            return None
        b = h.obj_body[h.holding]
        kg = float(h.e.m.body_mass[b]) + h.water_w.get(h.holding, 0.0) / 9.81       # (water is a force on it, not mass)
        if h.t != self._felt_t:                     # once a control step, smoothed over 0.1 s
            self._felt += min(1.0, (h.t - self._felt_t) / 0.1) * (self._borne(b) - self._felt)
            self._felt_t = h.t
        return max(0.0, kg - self._felt / 9.81) * min(1.0, (h.t - self._took) / 0.3), h.e.d[0].xipos[b]

    def _borne(self, b):
        """How much of a body's weight other things than the robot carry (N)."""
        m, d = self.h.e.m, self.h.e.d[0]
        up, f = 0.0, np.zeros(6)
        for k in range(d.ncon):
            c = d.contact[k]
            b1, b2 = m.geom_bodyid[c.geom1], m.geom_bodyid[c.geom2]
            if b in (b1, b2) and not {b1, b2} & self._mine and c.efc_address >= 0:
                mujoco.mj_contactForce(m, d, k, f)
                up += (1 if b2 == b else -1) * float(f[:3] @ c.frame.reshape(3, 3)[:, 2])
        return max(0.0, up)

    def _attach(self, obj):
        super()._attach(obj)
        self._took = self.h.t

    def level(self):
        """The hand's rotation that has the load upright, turned as it is now (None: it hangs, or there is none)."""
        h, obj = self.h, self.h.holding
        if obj is None or not self.firm(obj):
            return None
        d = h.e.d[0]
        Ro = d.xmat[h.obj_body[obj]].reshape(3, 3)
        return Rz(math.atan2(Ro[1, 0], Ro[0, 0])) @ Ro.T @ d.xmat[h.hand].reshape(3, 3)

    def hand_to(self, p, secs=None, rot="level", tol=0.015, settle=1.2, stop=None, **kw):
        """The right hand's hook point to a world point, whatever the body has to do for it. stop(): end there and then
        (what it holds touched down). Returns how far off it ended (m)."""
        p = np.asarray(p, float)
        if self.b.slips != self.footing:            # it had to step meanwhile: nothing is where this reach was planned from
            return 1.0
        if self.seated:                             # leaning over from the hips, the seat stays under it
            for k, v in dict(hip=self.b.stream.now[:3].copy(), com=False, freeze=OTHERS[OTHERS < 12]).items():
                kw.setdefault(k, v)
        rot = self.level() if isinstance(rot, str) else rot
        full = self.h.holding is not None and self.firm(self.h.holding)
        if rot is None:
            rot = self.palm(p)
            kw.setdefault("rot_w", 2.0)
        elif full:                                  # upright matters more than a centimetre (a pot tipped 40 degrees on
            kw.setdefault("rot_w", 15.0)            # its way up, and the robot slipped on what ran out)
            if self.turns(self.h.holding):
                kw.setdefault("turn_w", 1.0)
        up = p[2] - self.h.floor_z(*self.h.robot_pose()[:2])
        if up < 0.8:                                # down there: half a squat, the rest from the hips, as people do (a
            hip = float(np.interp(up, [0.07, 0.2, 0.33, 0.6, 0.8], [0.41, 0.46, 0.50, 0.66, 0.76]))      # full squat tips over)
            kw = {**dict(height=hip, up_w=0.05, post_w=0.05, iters=60), **kw}
            settle = max(settle, 2.5)
        if secs is None:
            hangs = self.h.holding is not None and not self.firm(self.h.holding)       # (gently, or it swings)
            secs = max(0.5, float(np.linalg.norm(p - self.h.hook_world())) / (0.25 if hangs else 0.45))
        self.b.reach(right=p, secs=secs, right_rot=rot, offset=HOOK, **kw)
        t0 = self.h.t
        while self.h.t - t0 < secs + settle and self.b.hands:
            self.step()
            if stop is not None and stop():         # hold the hand where it is, without pressing on
                self.b.reach(right=self.h.hook_world(), secs=0.2, right_rot=rot, offset=HOOK, **kw)
                self.run(0.2)
                break
            if self.h.t - t0 >= secs and np.linalg.norm(p - self.h.hook_world()) <= tol:
                break
        return float(np.linalg.norm(p - self.h.hook_world()))

    TRAY_FWD = 0.42

    def sit(self, chair=None):
        return super().sit(chair) and (self.seat_off() < 0.08 or self.sit_better())

    def tray_spot(self, x, y, f):
        return self.TRAY_FWD, 0.2, 0.0                      # (its hand gets anywhere on it)

    def seat_off(self):
        """How far it sits from the middle of its chair (m); reaching out, it creeps about a centimetre a time."""
        c = self.h.b.chairs[self.seat_chair]
        u = np.array([math.cos(c["face"]), math.sin(c["face"])])
        d = np.array(self.h.robot_pose()[:2]) - np.array(c["xy"])
        return math.hypot(d @ [-u[1], u[0]], max(0.0, abs(d @ u - 0.11) - 0.06))

    def sit_better(self):
        """Shift back to the middle of the seat, as people do: weight over the feet, across, and down again."""
        h, c = self.h, self.h.b.chairs[self.seat_chair]
        x, y = c["xy"][0] + 0.11 * math.cos(c["face"]), c["xy"][1] + 0.11 * math.sin(c["face"])
        self.run(self.b.sit_on(x, y, c["z"] + SK.SEAT_TOP) + 0.4)
        return h.pelvis_z() < SK.SEAT_TOP + 0.25 and h.upright() > 0.8

    def hand_up(self, up):
        self.move_hand(0.24, up, 1.2, right=0.26)

    def touch(self, p, lift=0.08):
        """The hand down onto a point, seated (leaning over from the hips as far as it takes) or standing where it is, and
        back to how it was. Returns how near it came (m)."""
        b = self.b
        p, was = np.asarray(p, float), b.stream.now.copy()
        self.footing = b.slips
        self.hand_to(p + [0, 0, lift], 0.9, settle=0.6, tol=0.03)
        miss = self.hand_to(p, 0.5, settle=1.0)
        if 0.04 < miss < 0.2:                       # beside it: up again, and as much further as it was off
            off = p - self.h.hook_world()
            self.hand_to(p + off + [0, 0, lift], 0.4, settle=0.2, tol=0.03)
            self.hand_to(p + off, 0.5, settle=0.6)
            miss = min(miss, float(np.linalg.norm(p - self.h.hook_world())))
        self.hand_to(p + [0, 0, lift], 0.5, settle=0.0)
        b.go_to_pose(was, 0.8, via="blend")
        self.run(0.8)
        return miss

    def crest(self, p, skip=()):
        """The height of the highest thing between the body and a point (a worktop, what stands on it)."""
        h = self.h
        x, y, _ = h.robot_pose()
        a, b = np.array([x, y]), np.asarray(p[:2], float)
        n = np.linalg.norm(b - a)
        u = (b - a) / max(n, 1e-6)
        side = np.array([-u[1], u[0]])
        ignore = set(h.robot_bodies) | set(skip)
        if h.holding is not None:
            ignore.add(h.obj_body[h.holding])
        best = h.floor_z(x, y)
        for s in np.arange(0.2, n + 0.03, 0.04):
            for w in (-0.06, 0.0, 0.06):
                best = max(best, self.height_at(*(a + s * u + w * side), p[2] + 0.35, ignore))
        return best

    def drop(self):
        """How far the load reaches below the hook."""
        h = self.h
        if h.holding is None:
            return 0.0
        return float(self.load_offset()[2]) + HS.OBJECTS[h.holding][1][-1]

    def bring(self, p, hover=0.0, skip=(), rot="level", **kw):
        """The hand to a point without sweeping through what is in the way: up beside the body, across above everything,
        down. Returns how far off it ended."""
        h = self.h
        p = np.asarray(p, float)
        x, y, yaw = h.robot_pose()
        obj = h.holding
        sway = 0.0 if obj is None or self.firm(obj) else 0.25 * max(HS.OBJECTS[obj][1][:2])      # a corner of what swings
        now = h.hook_world()
        over = max(p[2] + hover, self.crest(p, skip) + 0.05 + self.drop() + sway)
        if obj is not None:                         # already high enough: go across there, then down
            over = max(over, min(now[2], over + 0.12))
        if over > h.floor_z(x, y) + 0.6 and now[2] < over - 0.03:
            f = np.array([math.cos(yaw), math.sin(yaw)])
            r = np.array([f[1], -f[0]])
            right = float(np.clip((p[:2] - [x, y]) @ r, 0.12, 0.3))
            ahead = max(0.2, min(0.28, float((p[:2] - [x, y]) @ f)))
            self.hand_to([*(np.array([x, y]) + ahead * f + right * r), over], rot=rot, tol=0.05, settle=0.4)
        if over > p[2] + 0.02 or np.linalg.norm(now[:2] - p[:2]) > 0.1:
            self.hand_to([p[0], p[1], over], rot=rot, tol=0.03, settle=0.6)
        return self.hand_to([p[0], p[1], p[2]], rot=rot, **kw) if over > p[2] + 0.005 else \
            float(np.linalg.norm(h.hook_world() - p))

    def carry_at(self, ahead, right, up, secs=1.0):
        """Hold the hand there (from the body, above the floor) from now on, also while walking."""
        b, h = self.b, self.h
        R = self.level()
        dn = float(np.interp(up, [1.1, 1.35], [0.31, 0.0]))
        R = about(np.array([0, 1.0, 0]), dn) if R is None else Rz(-h.robot_pose()[2]) @ R
        w = dict(rot_w=15.0 if h.holding is not None and self.firm(h.holding) else 4.0)
        if h.holding is not None and self.turns(h.holding):
            w["turn_w"] = 1.0
        if h.holding in HS.WATER_CAP and h.water.get(h.holding, 0.0) > 0.03 and b.mode != "reach":     # water in it: slowly,
            x, y, yaw = h.robot_pose()                      # in short stretches, level all the way (raised in one swing of
            p = h.hook_world()                              # the arm, a pot of 0.6 l lost a third of it on the way up)
            c, s = math.cos(yaw), math.sin(yaw)
            at = np.array([(p[0] - x) * c + (p[1] - y) * s, -(p[0] - x) * s + (p[1] - y) * c, p[2] - h.floor_z(x, y)])
            to = np.array([ahead, -right, up])
            n = int(math.ceil(float(np.linalg.norm(to - at)) / 0.04))
            for k in range(1, n):
                q = b.poser.solve(b.poser.stand, right=at + (to - at) * k / n, right_rot=R, offset=HOOK, freeze=OTHERS, **w,
                                  like=b.near(b.pose(), ("right",)))
                b.hold_arm("right", q[7:][S.R_ARM], secs=0.27)
                self.run(0.27)
        now = b.stream.now if b.mode == "reach" else b.pose()
        to = np.array([ahead, -right, up])
        q = b.poser.solve(b.poser.stand, right=to, right_rot=R, offset=HOOK, freeze=OTHERS, **w, like=b.near(now, ("right",)))
        if h.holding is not None and self.firm(h.holding) and h.water.get(h.holding, 0.0) <= 0.03:
            q = self.easy_arm(q, to, R, w)
            secs = max(secs, float(np.abs(q[7:][S.R_ARM] - now[7:][S.R_ARM]).max()) / 1.6)
        if b.mode == "reach":                       # stand up with it first
            x, y, yaw = h.robot_pose()
            g = b.poser.standing(x, y, yaw)
            g[7:][S.R_ARM] = q[7:][S.R_ARM]
            feet = b.planted()
            b.take_arms()
            b.go_to_pose(b.poser.solve(g, feet=feet, like=g[7:]), secs, via="blend")
        b.hold_arm("right", q[7:][S.R_ARM])
        self.run(secs)

    def easy_arm(self, q, to, R, w):
        """The pose q, or the same with the load turned about the vertical to where the arm is not twisted. A mug taken by
        its handle off the floor leaves the wrist against its stops and the shoulder turned in, and with an arm like that
        in front of it the G1 walked badly and could not set the mug down."""
        poser = self.b.poser
        rest = poser.stand[7:][S.R_ARM]

        def strain(p):
            return float(np.abs(p[7:][S.R_ARM] - rest).max())
        best, least = q, strain(q)
        if least < 1.4:
            return q
        for turn in (0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.5, -2.5):
            Rt = Rz(turn) @ R
            p = poser.solve(poser.stand, right=to, right_rot=Rt, offset=HOOK, freeze=OTHERS, **w)
            at, Rp = poser.hand(p, offset=HOOK)
            if np.linalg.norm(at - to) < 0.02 and (Rp.T @ [0, 0, 1.0]) @ (Rt.T @ [0, 0, 1.0]) > 0.995 and strain(p) + 0.1 * abs(turn) < least:
                best, least = p, strain(p) + 0.1 * abs(turn)
        return best

    def to_carry(self):
        obj = self.h.holding
        if obj is None:
            return self.arms_down()
        self.carry_at(self._ahead(obj), 0.2, float(np.clip(0.66 + self.drop(), 0.85, 1.05)))

    def hold_out(self):
        self.carry_at(0.42, 0.12, 0.95)

    def arms_down(self):
        self.b.hold_arm("left", None)
        self.b.hold_arm("right", None)
        if self.b.mode == "reach":
            self.stand_tall()
        self.run(0.6)

    def stand_tall(self):
        """Up from whatever pose it is in, feet where they are."""
        b, h = self.b, self.h
        x, y, yaw = h.robot_pose()
        feet = b.planted()
        b.go_to_pose(b.poser.solve(b.poser.standing(x, y, yaw), feet=feet), 1.0, via="blend")
        self.run(1.2)
        self.crouched = False
        return h.upright() > 0.9

    def retract(self, back=0.3):
        """After working over something: the hand up and clear, a step back, then to rest (or to carry)."""
        h = self.h
        if self.b.slips != self.footing:            # let it get steady on its feet first
            self.run(1.0)
            self.footing = self.b.slips
        p = h.hook_world()
        x, y, _ = h.robot_pose()
        top = self.crest(p) + 0.08 + self.drop()
        if p[2] < top and top > h.floor_z(x, y) + 0.5:
            self.hand_to([p[0], p[1], min(top, h.floor_z(x, y) + 1.35)], tol=0.05, settle=0.3)
        if h.holding is None:
            if top > h.floor_z(x, y) + 0.5 and self.b.mode == "reach":      # the hand stays up until it is away from there: let go as it
                self.b.hold_arm("right", self.b.stream.now[7:][S.R_ARM])    # set off, it swept a pot off the table
            self.back_off(back)
            self.arms_down()
        else:
            self._tuck_then_back(back)
            self.b.hold_arm("left", None)

    def _free(self, back=False, far=1.0):
        """How far it is from the middle of the body to the first thing in front (or behind), over the body's width (m)."""
        h = self.h
        x, y, yaw = h.robot_pose()
        c, s = math.cos(yaw), math.sin(yaw)
        for r in np.arange(0.1, far, 0.05):
            q = -r if back else r
            if any(h.occupied(x + q * c - w * s, y + q * s + w * c, 0.0, static=True) for w in (-0.3, -0.2, 0.0, 0.2)):
                return float(r)
        return far

    def back_off(self, dist, max_s=8.0):
        """Away from what it worked at: as far as asked, and until what it holds can come down in front of it without landing
        on the edge, and its feet can turn without catching on it - if there is that much room behind."""
        obj = self.h.holding
        need = 0.45 if obj is None else self._ahead(obj) + max(HS.OBJECTS[obj][1][:2]) + 0.08
        far = max(dist, need - self._free())
        behind = self._free(back=True)
        if behind < 0.3:                                # an armchair right behind it: stay (it sat down on the arm and fell)
            return self.run(0.5)
        far = float(np.clip(far, 0.0, max(0.1, behind - 0.25)))
        room = self._level_behind(far + 0.45) - 0.45    # (it needs most of that to come to a stand, on two feet)
        if room < 0.05:
            x, y, yaw = self.h.robot_pose()
            to = self._clear_of_edge(x, y, room=0.5)
            if math.dist(to, (x, y)) > 0.05:
                self.align(to, yaw, tol=0.08, max_s=max_s)
            return
        super().back_off(min(far, room), max_s)

    def _level_behind(self, far):
        """How far the floor behind it stays on one level, as wide as it stands."""
        h = self.h
        x, y, yaw = h.robot_pose()
        z = float(h.level(np.array([x]), np.array([y]))[0])
        for k in np.arange(0.05, far + 0.05, 0.05):
            w = np.linspace(-0.22, 0.22, 7)
            at = x - k * math.cos(yaw) - w * math.sin(yaw), y - k * math.sin(yaw) + w * math.cos(yaw)
            if np.abs(h.level(*at) - z).max() > 0.03 or h.wet_dist(*at).min() < 0.0:
                return float(k)
        return far

    def _hangs_free(self):
        """Is what it holds where the hand has it, not propped against something?"""
        h, obj = self.h, self.h.holding
        d, b = h.e.d[0], h.obj_body[obj]
        for k in range(d.ncon):
            c = d.contact[k]
            on = {h.e.m.geom_bodyid[c.geom1], h.e.m.geom_bodyid[c.geom2]}
            if b in on and not (on - {b}) & set(h.robot_bodies):
                return False
        return True

    def _ahead(self, obj):
        """How far in front of the body a load is carried."""
        return float(np.clip(0.20 + HS.OBJECTS[obj][1][0], 0.28, 0.38))

    def _tuck_then_back(self, back):
        x, y, _ = self.h.robot_pose()
        up = float(np.clip(self.h.hook_world()[2] - self.h.floor_z(x, y), 0.85, 1.25))
        self.carry_at(0.34, 0.18, up, secs=0.8)      # still high, over the worktop
        self.back_off(back)
        self.to_carry()
        for _ in range(2):                          # it came down on the edge: up again, further back
            if self.h.holding is None or self._hangs_free():
                break
            self.carry_at(0.34, 0.18, up, secs=0.8)
            super().back_off(max(0.05, min(0.12, self._free(back=True) - 0.2)))
            self.to_carry()

    # ================================================================== where to stand
    def spot_for(self, xy, up, off=(0.0, 0.0), prefer=None, cost=None):
        """Where to stand to have the hand at xy + off (off in the robot's own frame), `up` above the floor:
        ((x, y), yaw) or None."""
        low = up < 0.55
        load = self._load("right")
        if load is not None and load[0] > 0.9 and not low:     # a full kettle: right up to the worktop. Held out 0.60 m or
            for room in (0.22, 0.17, 0.15):                    # more it takes the weight over the toes 8 times in 10; at
                st = self._spot_for(xy, off, prefer, low, room, up, cost, ((0.46, 0.12), (0.50, 0.10), (0.42, 0.14)))    # 0.55, 1 in 7
                if st is not None:
                    return st
        first = None
        for room in (0.27, 0.22, 0.17):                       # as far from the furniture as the arm allows, but not beside
            st = self._spot_for(xy, off, prefer, low, room, up, cost)                                              # a step
            if st is not None and self._level_round(st):
                return st
            first = first or st
        return first

    def _level_round(self, st):
        """Is the floor level where it would stand and where it comes up from? (Shuffling up to the garden bin from beside
        the patio step, it stepped back over the edge and fell.)"""
        (x, y), yaw = st
        return all(self.h.read(self.h.edge_dist, x - b * math.cos(yaw), y - b * math.sin(yaw)) > 0.25 for b in (0.0, 0.2, 0.4))

    def _spot_for(self, xy, off, prefer, low, room, up, cost=None, stances=None):
        best = None
        for fwd, right in stances or (((0.42, 0.10), (0.36, 0.12), (0.48, 0.08), (0.30, 0.14)) if low else
                           ((0.54, 0.10), (0.60, 0.08), (0.50, 0.12), (0.44, 0.14), (0.38, 0.16), (0.32, 0.18))):
            if not low and not self.b.can_reach(fwd, right, up + 0.04, HOOK):       # (it comes down from a little above)
                continue
            st = self.stand_point(xy, fwd - off[0], right + off[1], low=low, prefer_yaw=prefer, min_clear=room, cost=cost)
            if st is None:
                continue
            if prefer is None or abs(HB.wrap(st[1] - prefer)) < 0.6:
                return st
            if best is None or abs(HB.wrap(st[1] - prefer)) < abs(HB.wrap(best[1] - prefer)):
                best = st
        return best

    # ================================================================== picking up
    def pick(self, obj):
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
        for attempt in range(3):
            hd = h.handle_of(obj)
            face = None
            if obj in O3.FIRM:                          # a handle at the side: rather from that side
                u = hd[:2] - h.obj_pos(obj)[:2]
                face = math.atan2(-u[1], -u[0])
            st = self.find_spot(lambda: self.spot_for(hd[:2], hd[2] - h.floor_z(*hd[:2]), prefer=face), hd[:2])
            if st is None:
                self.say("pick_fail", obj=name, why=self.why_no_spot(hd[:2]))
                return False
            up = hd[2] - h.floor_z(*st[0])
            close = up > 0.6 and h.read(h.static_dist, *st[0]) < 0.34       # a worktop right in front: the hand goes up before
            if not self.goto(st[0], face=st[1], stop=0.35 if close else 0.15, speed=0.6):       # it steps up to it, or it
                continue                                                    # jams against the cabinet below
            if close:
                self.carry_at(0.26, 0.24, float(np.clip(up + 0.08, 0.95, 1.2)), secs=0.8)
            self.align(st[0], st[1], tol=0.04)
            ok, why = self._take(obj)
            if ok:
                self.say("picked", obj=name)
                return True
            self.log(f"  [{h.t:6.1f} s] (pick attempt {attempt + 1}: {why})")
            if h.holding is None:
                self.retract(0.15)
        self.say("pick_fail", obj=name, why=why)
        return False

    def _take(self, obj):
        h, d = self.h, self.h.e.d[0]
        b = h.obj_body[obj]
        above = np.array([0, 0, 0.012])
        off = self.bring(h.handle_of(obj) + above, hover=0.10, skip=(b,), rot=None)
        gap = float(np.linalg.norm(h.hook_world() - h.handle_of(obj)))
        if gap > 0.05:                                  # it moved, or the hand is short of it: once more from here
            off = self.hand_to(h.handle_of(obj) + above, rot=None)
            gap = float(np.linalg.norm(h.hook_world() - h.handle_of(obj)))
        if gap > 0.06:
            return False, f"my hand is {gap:.2f} m from the handle ({off:.2f} m short of where I meant it)"
        self._attach(obj)
        z0 = d.xpos[b][2]
        p = h.hook_world()
        if self.firm(obj) and d.xmat[b][8] < 0.7:        # lying on its side: up first, and upright once it stands itself (turned
            self.hand_to(p + [0, 0, 0.14], 1.2, tol=0.04, rot=d.xmat[h.hand].reshape(3, 3).copy(), rot_w=1.0)      # over
        else:                                           # down there, its whole body went over with the wrist)
            self.hand_to(p + [0, 0, 0.14], 1.2, tol=0.04)
        if d.xpos[b][2] < z0 + 0.05:
            self.release()
            return False, "it didn't come up with my hand"
        x, y, _ = h.robot_pose()
        if p[2] - h.floor_z(x, y) > 0.55:
            self._tuck_then_back(0.3)
        else:
            self.to_carry()
        return True, "lifted"

    # ================================================================== putting down
    def turns(self, obj):
        """A handle across the top turns in the fingers; what is held at the side is levelled by the wrist's joints."""
        return obj in HS.WATER_CAP and obj not in O3.FIRM

    def place(self, where):
        """Put what it holds on a surface, in a room, on the floor here ('floor'), or hand it to a person."""
        h = self.h
        if h.holding is None:
            self.say("cant", why="I'm not holding anything")
            return False
        obj = h.holding
        o = HS.OBJECTS[obj]
        name, half_h = o[5][0], o[1][-1]
        if where in ("you", "me") or where in h.b.people:
            return self.hand_over("you" if where == "me" else where)
        if where in h.b.containers:
            return self.drop_into(where)
        if where in h.b.rooms:                          # a room: its first surface, else its floor
            surf = [n for n, f in h.b.furniture.items() if h.room_of(*f["xy"]) == where and f["top"] - h.floor_z(*f["xy"]) > 0.4]
            if not surf:
                return self.goto(h.b.rooms[where]["centre"]) and self.place("floor")
            where = surf[0]
        x, y, yaw = h.robot_pose()
        off = Rz(-yaw) @ self.load_offset()             # from the load's middle to the hook, in the robot's frame
        if where == "floor":
            f = np.array([math.cos(yaw), math.sin(yaw)])
            spot = np.array([x, y]) + 0.38 * f + 0.1 * np.array([f[1], -f[0]])
            top = h.floor_z(*spot)
        else:
            fu = h.b.furniture.get(where)
            if fu is None:
                self.say("cant", why=f"I don't know a '{where}'")
                return False
            top = fu["top"]
            st, spot = self._spot_on(obj, fu, off, top + half_h + off[2] - h.floor_z(*fu["xy"]))
            if st is None:
                self.say("cant", why=f"there's no room to reach the {where}")
                return False
            if not self._step_up(st, top + 2 * half_h + off[2] + 0.06):
                return False
        for attempt in range(3):
            self._calm(obj)
            now = self.load_offset()                    # the hook where the handle will be with the load set down
            goal = np.array([spot[0] + now[0], spot[1] + now[1], top + half_h + now[2] + 0.06])
            self.bring(goal, hover=0.02, tol=0.02, settle=1.0)
            stands = self._lower_onto(obj, spot, top)
            p = h.obj_pos(obj)
            self.log(f"  [{h.t:6.1f} s] (placing at {spot[0]:.2f}, {spot[1]:.2f} on the {where}: {math.dist(p[:2], spot) * 100:.0f} cm off, "
                     f"{math.degrees(self.tilt(obj)):.0f} degrees, {(p[2] - half_h - top) * 100:+.0f} cm)")
            if where == "floor" or attempt == 2 or (stands and self.b.slips == self.footing):
                break
            self.retract(0.1)                           # keep hold of it, pull it in, step up again
            if not self._step_up(st, top + 2 * half_h + self.load_offset()[2] + 0.06):
                return False
        self.release()
        self.run(0.3)
        self._clear_hand(obj)
        self.retract(0.25 if top - h.floor_z(x, y) > 0.4 else 0.15)
        self.stand_still(0.3)
        p = h.obj_pos(obj)
        ok = abs(p[2] - (top + half_h)) < 0.05 and h.e.d[0].xmat[h.obj_body[obj]][8] > 0.9
        if where == "floor":
            ok = p[2] - top < 0.3
        self.say("placed", obj=name, place=where) if ok else self.say("cant", why=f"the {name} fell over")
        self.memory[obj] = dict(xyz=p, t=h.t, room=h.room_of(p[0], p[1]))
        return ok

    def tilt(self, obj):
        """How far a thing leans from upright (rad)."""
        return math.acos(float(np.clip(self.h.e.d[0].xmat[self.h.obj_body[obj]][8], -1, 1)))

    def _calm(self, obj, max_s=2.0):
        """Wait for a load that hangs from the hand to stop swinging."""
        h = self.h
        t0, still = h.t, 0.0
        while h.t - t0 < max_s and still < 0.3:
            self.step()
            still = still + E.DT if np.linalg.norm(h.e.d[0].cvel[h.obj_body[obj]][:3]) < 0.4 else 0.0

    def _lower_onto(self, obj, spot, top):
        """Lower the load slowly until the surface takes its weight, as people do: no further, for an arm that goes on
        pressing pushes the robot over backwards (60 N at 0.45 m). True if it stands there, or will when it is let go."""
        h = self.h
        size = HS.OBJECTS[obj][1]
        half_h = size[-1]
        weight = 9.81 * h.mass_of(obj)
        tips = math.atan2(min(size[:2]), half_h)        # leaning more than this it falls over
        for k in range(3):
            off = np.asarray(spot) - h.obj_pos(obj)[:2]
            gap = h.obj_pos(obj)[2] - half_h - top
            down = h.hook_world() + [*off, -gap - 0.015]
            self.hand_to(down, max(0.5, (gap + 0.015) / 0.12, float(np.linalg.norm(off)) / 0.15), tol=0.004, settle=0.6,
                         stop=lambda: self._felt > 0.6 * weight)
            gap = h.obj_pos(obj)[2] - half_h - top
            if self.tilt(obj) < 0.5 * tips and gap < 0.03 and math.dist(h.obj_pos(obj)[:2], spot) < 0.12:
                return True
            if self.b.slips != self.footing or not self.b.hands:
                return False
            self.hand_to(h.hook_world() + [0, 0, 0.06], 0.6, tol=0.03, settle=0.3)
            self._calm(obj)
        return False

    def _clear_hand(self, obj):
        """The open hand off a handle: back out of a side handle, up from one on top."""
        h = self.h
        p = h.hook_world()
        away = np.zeros(3)
        if obj in O3.FIRM:
            u = p[:2] - h.obj_pos(obj)[:2]
            away[:2] = 0.05 * u / max(np.linalg.norm(u), 1e-6)
        turned = h.e.d[0].xmat[h.hand].reshape(3, 3).copy()         # as it is: turning in the handle knocks the thing over
        if obj in O3.FIRM:
            self.hand_to(p + away, 0.4, rot=turned, tol=0.03, settle=0.2)
        self.hand_to(p + away + [0, 0, 0.09], 0.6, rot=turned, tol=0.04, settle=0.3)

    def _spot_on(self, obj, f, off, up):
        """Where on a surface, and where to stand for it."""
        h = self.h
        (fx, fy), (fsx, fsy) = f["xy"], f["size"]
        o = HS.OBJECTS[obj]
        rad = max(0.06, o[1][0] * (1.0 if o[0] != "box" else 0.7) + 0.01)
        if max(fsx, fsy) <= 0.7:                        # a small spot (sink, hob, trivet): its middle, nothing else
            return self.spot_for((fx, fy), up, off), (fx, fy)
        others = [h.obj_pos(q)[:2] for q in HS.OBJECTS if q != obj and abs(h.obj_pos(q)[2] - f["top"]) < 0.4]
        x0, y0, _ = h.robot_pose()
        for inset in (max(0.22, rad + 0.11), max(0.16, rad + 0.05), rad + 0.03):
            cands = [self._nearest_inside(f, inset)]
            for u in np.linspace(-1, 1, 7):
                for v in (-1, 1):
                    cands += [(fx + u * (fsx / 2 - inset), fy + v * (fsy / 2 - inset)),
                              (fx + v * (fsx / 2 - inset), fy + u * (fsy / 2 - inset))]
            cands = [c for c in cands if all(math.dist(c, q) > rad + 0.12 for q in others) and self.bare(c, rad, f["top"], obj)]
            edge = lambda c: min(fsx / 2 - abs(c[0] - fx), fsy / 2 - abs(c[1] - fy)) - rad              # noqa: E731
            cands.sort(key=lambda c: math.dist(c, (x0, y0)) + 3.0 * max(0.0, 0.10 - edge(c)))      # not on the very edge
            best = None
            for c in cands[:8]:
                st = self.spot_for(c, up, off)
                far = math.dist(st[0], (x0, y0)) + 3.0 * max(0.0, 0.10 - edge(c)) if st is not None else 0.0
                if st is not None and (best is None or far < best[0]):
                    best = (far, st, c)
            if best:
                return best[1], best[2]
        return None, None

    def _load_room(self, pose):
        """How far what it carries (or its hand) is from the furniture, standing there (m)."""
        h, (x, y, yaw) = self.h, pose
        obj = h.holding
        ahead, r = (0.3, 0.05) if obj is None else (self._ahead(obj), max(HS.OBJECTS[obj][1][:2 if len(HS.OBJECTS[obj][1]) > 2 else 1]))
        side = 0.2
        if obj is not None and self.b.mode != "reach":      # where it really hangs from the hand
            c, s = math.cos(h.robot_pose()[2]), math.sin(h.robot_pose()[2])
            d = h.obj_pos(obj)[:2] - np.array(h.robot_pose()[:2])
            ahead, side = max(ahead, c * d[0] + s * d[1]), s * d[0] - c * d[1]
        at = x + ahead * math.cos(yaw) + side * math.sin(yaw), y + ahead * math.sin(yaw) - side * math.cos(yaw)
        return float(h.read(h.static_dist, *at)) - r

    def _short_of(self, xy, yaw):
        """Where to stop before stepping up to xy, for raising the load: with room round it."""
        best = None
        for back in np.arange(0.35, 0.81, 0.05):
            p = (xy[0] - back * math.cos(yaw), xy[1] - back * math.sin(yaw))
            if best is not None and (self.h.occupied(*p, 0.28) or abs(self.h.floor_z(*p) - self.h.floor_z(*xy)) > 0.03):
                break
            room = min(self._load_room((*p, yaw)), 0.08) - max(0.0, 0.3 - self.h.read(self.h.edge_dist, *p))    # (no step there)
            if best is None or room > best[0] + 0.005:
                best = (room, p)
        return best[1]

    def _step_up(self, st, hook_z):
        """Stop short of a surface, raise the load clear of it, step in."""
        h = self.h
        (sx, sy), yaw = st
        up = hook_z - h.floor_z(sx, sy)
        if up > 0.6:
            pre = self._short_of((sx, sy), yaw)
            if not self.goto(pre, face=yaw, stop=0.15, speed=0.5) and math.dist(h.robot_pose()[:2], pre) > 0.45:
                return False
            if self._load_room(h.robot_pose()) < 0.02:      # still against the units: raised here, it catches under the
                self.align(pre, yaw, tol=0.06)              # edge of the worktop and tips over
            self.b.hold_arm("left", ASIDE)              # hanging loosely it catches on the front of a worktop
            while up > 1.3 and not self.b.can_reach(0.32, 0.18, up, HOOK):
                up -= 0.03
            self.carry_at(0.32, 0.18, max(up, 0.85))
        elif not self.goto((sx, sy), face=yaw, stop=0.15, speed=0.5) and math.dist(h.robot_pose()[:2], (sx, sy)) > 0.4:
            return False
        self.align((sx, sy), yaw, tol=0.06 if up > 0.6 else 0.04)      # the reach starts from wherever it ends up standing
        return True

    # ================================================================== working over things
    def hold_over(self, xy, z_top, secs=2.0, clear=0.06, near_ok=0.10, need=0.75, beside=0.0, bottom=None, cost=None):
        """Hold what it carries over a point, its bottom just above z_top - or `beside` it on the right, its bottom at
        height `bottom` (a number, or worked out from the way it faces). True if it was held there, steady, for most of secs."""
        h, obj = self.h, self.h.holding
        if obj is None:
            return False
        half_h = HS.OBJECTS[obj][1][-1]
        low = bottom if callable(bottom) else lambda yaw: z_top + clear if bottom is None else bottom
        aside = beside if callable(beside) else lambda yaw: beside
        off = Rz(-h.robot_pose()[2]) @ self.load_offset()
        beside = aside(h.robot_pose()[2])
        st = self.find_spot(lambda: self.spot_for(xy, z_top + half_h + off[2] - h.floor_z(*xy), off - [0, beside, 0], cost=cost), xy)
        if st is None:
            self.say("cant", why=self.why_no_spot(xy))
            return False
        bottom = low(st[1])
        hook_z = bottom + half_h + off[2]
        if not self._step_up(st, hook_z + 0.05):
            return False
        yaw = h.robot_pose()[2]
        beside = aside(yaw)
        c = np.array([xy[0] + beside * math.sin(yaw), xy[1] - beside * math.cos(yaw), bottom + half_h])
        goal = c + self.load_offset()
        miss = self.bring(goal, hover=0.05)
        for _ in range(3):                              # a hanging load swings, and hangs a little beside its handle
            e = c - h.obj_pos(obj)
            if np.linalg.norm(e) < 0.02:
                break
            goal = goal + np.clip(e, -0.05, 0.05)
            miss = self.hand_to(goal, 0.6, settle=0.5)
        if math.dist(h.obj_pos(obj)[:2], c[:2]) > max(0.12, near_ok):
            self.log(f"  [{h.t:6.1f} s] (the hand stays {miss:.2f} m short, {hook_z - h.floor_z(*xy):.2f} m up)")
            self.say("cant", why="I can't reach over it")
            return False
        held, away = 0.0, 0.0
        for k in range(int(secs / E.DT)):
            if self.b.slips != self.footing:
                self.log(f"  [{h.t:6.1f} s] (lost my footing holding it out)")
                return False
            self.step()
            p = h.obj_pos(obj)
            away = max(away, math.dist(p[:2], c[:2]))
            held += E.DT * (math.dist(p[:2], c[:2]) < near_ok and p[2] > c[2] - clear - 0.01)
        if held < need * secs:
            self.log(f"  [{h.t:6.1f} s] (held over the target {held:.1f} of {secs:.1f} s; up to {away:.2f} m off, "
                     f"{p[2] - c[2]:+.2f} m high)")
        return held >= need * secs

    def pour(self, dst, litres=None):
        """Pour what it holds into dst (an object, or plant number dst), as people do: bring the container beside it,
        its lip just above the opening, and tip it over that lip by turning the wrist (tip). Water is real drops
        (pouring.py): what misses is spilled."""
        h = self.h
        src = h.holding
        o = HS.OBJECTS[src]
        if isinstance(dst, int):
            xy = h.b.plants[dst]
            z_top, r_dst, base, label = h.floor_z(*xy) + 0.36, 0.13, h.floor_z(*xy), f"plant {dst + 1}"
        else:
            p, q = h.obj_pos(dst), HS.OBJECTS[dst]
            xy = (p[0], p[1])
            z_top, r_dst, base, label = p[2] + q[1][-1], q[1][0], p[2] - q[1][-1], q[5][0]
        beside = o[1][0] + r_dst + 0.02
        lip_up = 0.12 if isinstance(dst, int) else LIP_UP       # a pot of earth is wide: no need to stoop to it
        flat = max(base + 0.04, z_top + lip_up - 2 * o[1][-1])
        if isinstance(dst, int):                                # ... nor to hang the can beside it: it is held over the pot
            beside, base = o[1][0] + 0.06, z_top                # and comes down as it tips. (From beside it, the hand has to
            flat = z_top + 0.04                                 # cross in front of the body: it twisted until it fell)

        def side(yaw):
            """How far beside the opening the container's middle has to stay: the mug's own handle may be on that side."""
            if isinstance(dst, int) or dst not in O3.FIRM:
                return beside
            grip = (h.handle_of(dst) - h.obj_pos(dst))[:2]
            return beside + max(0.0, float(grip @ [math.sin(yaw), -math.cos(yaw)]) + 0.03 - r_dst)

        ignore = set(h.robot_bodies) | {h.obj_body[n] for n in (src, dst) if not isinstance(n, int)}
        seen = {}

        def under(yaw):
            """The top of what the container would hang over beside the opening when facing this way (a plate's handle
            stands 10 cm up in its middle), or of the surface there."""
            k = round(yaw, 2)
            if k not in seen:
                b, r = side(yaw), o[1][0] + 0.03
                c = xy[0] + b * math.sin(yaw), xy[1] - b * math.cos(yaw)
                pts = [c] + [(c[0] + q * r * math.cos(a), c[1] + q * r * math.sin(a))
                             for q in (0.25, 0.5, 0.75, 1.0) for a in np.arange(12) * math.pi / 6]
                seen[k] = max(base, max(self.height_at(*q, z_top + 0.3, ignore) for q in pts))
            return seen[k]

        def bottom(yaw):
            """How low the container can hang there."""
            top = under(yaw)
            return flat if top < base + 0.005 else max(flat, top + 0.02)
        res = False
        for _ in range(3):
            slips = self.b.slips
            seen.clear()
            ok = self.hold_over(xy, z_top, secs=0.6, near_ok=0.12, need=0.5, beside=side, bottom=bottom,
                                cost=lambda yaw: 40.0 * (bottom(yaw) - flat) + 10.0 * (side(yaw) - beside))
            reach = side(h.robot_pose()[2]) - o[1][0] - 0.02        # how far the mug (or its handle) sticks out on that side
            to, floor = xy, max(base, under(h.robot_pose()[2]))      # (tipped over a plate standing there, it caught on it)
            if isinstance(dst, int):                            # on the near half of the earth
                yaw, r_dst, reach = h.robot_pose()[2], 0.0, 0.0
                to = (xy[0] + 0.05 * math.sin(yaw), xy[1] - 0.05 * math.cos(yaw))
            res = self.tip(src, dst, to, z_top, litres, r_dst=r_dst, lip_up=lip_up, base=floor, reach=reach) if ok else False
            self.retract()
            if res or self.b.slips == slips or h.water.get(src, 1.0) < 0.05:
                break
            self.log(f"  [{h.t:6.1f} s] (lost my footing while pouring: again)")
        if not res:
            self.say("cant", why=f"I couldn't pour into the {label}")
        return res

    def _lift_under(self, hook, anchor):
        self.hand_to(hook + [0, 0, -0.01], 0.6)
        self.hand_to(hook + [0, 0, 0.08], 0.8)

    def _rub(self, hook, fwd, anchor, secs=5.0):
        rot = self.level()
        t0 = self.h.t
        while self.h.t - t0 < secs:
            ph = 2 * math.pi * (self.h.t - t0) / 1.2
            self.b.track("right", hook + 0.07 * math.sin(ph) * fwd + [0, 0, -0.008], rot, 0.1)
            self.run(0.1)

    def tip(self, src, dst, xy, z_top, litres=None, max_s=25.0, r_dst=0.045, lip_up=LIP_UP, base=None, reach=None):
        """Tip the held container over its lip: the wrist rolls towards the body's middle while the hand moves so that
        the lip stays just above the opening (coming in over it as the container's side leans out of the way), watch
        where the stream lands and steer it in, and turn it back when enough is in. The container's lower edge swings
        down before it swings up: it stays clear of the surface (at height base) and of the mug's side and handle, which
        reach that far out from the opening's middle. True if the water (or food) went in."""
        h, liq = self.h, self.h.liquid
        m, d = h.e.m, h.e.d[0]
        eq = h.obj_eq[src]
        has_water = h.water.get(src, 0.0) >= 0.01
        if litres is None:
            litres = 0.2 if isinstance(dst, int) else 0.25
            if not isinstance(dst, int) and dst in h.water:
                litres = min(litres, max(0.0, h.water_cap(dst) - h.water[dst]))
        litres = min(litres, h.water.get(src, 0.0))
        yaw = h.robot_pose()[2]
        fwd = np.array([math.cos(yaw), math.sin(yaw), 0.0])
        left = np.array([-fwd[1], fwd[0], 0.0])
        R0 = d.xmat[h.hand].reshape(3, 3).copy()
        ts0 = float(m.eq_data[eq, 10])
        m.eq_data[eq, 10] = 1.0                             # the fingers close on the handle: no swinging in the hand
        liq.take()
        got = miss = phi = q_s = 0.0
        food, t0, fix = None, h.t, np.zeros(2)
        LOOK = 0.12
        box, body = HS.OBJECTS[src][1], h.obj_body[src]
        u = d.xmat[body].reshape(3, 3).T @ left              # the lip it will pour over, a fixed point of the container
        u = np.array([*(box[0] * u[:2] / max(np.linalg.norm(u[:2]), 1e-6)), box[-1]])
        lip_at = lambda: d.xpos[body] + d.xmat[body].reshape(3, 3) @ u      # noqa: E731
        L, adj = lip_at(), np.zeros(3)
        rim = np.array([[box[0] * math.cos(a), box[0] * math.sin(a), -box[-1]] for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)])
        below = lambda: float((d.xmat[body].reshape(3, 3) @ rim.T)[2].min() - (d.xmat[body].reshape(3, 3) @ u)[2])     # noqa: E731
        base = z_top - 0.3 if base is None else base
        reach = r_dst if reach is None else max(r_dst, reach)
        hang = h.hook_world()[2] - d.xpos[body][2]          # how far under the hand its middle hangs, upright
        slips = self.b.slips
        liq.aim_z, liq.cross = z_top, []
        self.tipping = True
        self.b.kw.pop("turn_w", None)                       # ... nor turning in the fingers
        in_air = lambda: liq.flying() * LITRES_A_DROP      # noqa: E731
        try:
            while h.t - t0 < max_s and self.b.slips == slips:
                into, sp = liq.take()
                got += into.get(dst, 0.0)
                miss += sum(sp.values()) + sum(v for k, v in into.items() if k != dst)
                if has_water and (got + 0.8 * in_air() >= litres - 1e-6 or h.water.get(src, 0.0) < 0.004):
                    break
                _, _, tilt, spill, _ = liq.geometry(src, toward=left)
                lip, out = lip_at(), left
                q, _, _ = liq.flow(src)
                q_s += (q - q_s) * 0.5
                if not has_water:
                    if tilt >= math.radians(55) and food is None:
                        food = h.world.pour(src, dst, water=False)
                    if food is not None and h.t - t0 > 1.0:
                        break
                    rate = math.radians(30)
                elif spill - tilt < math.radians(12) and math.dist(lip[:2], L[:2]) > 0.035 and q < 0.02:
                    rate = 0.0                          # wait for the lip to be over the opening before anything runs
                elif q_s < 0.02:
                    rate = math.radians(30 if spill - tilt > math.radians(12) else 10)
                elif q_s < 0.06:
                    rate = math.radians(6)
                else:
                    rate = -math.radians(10) if q_s > 0.14 else 0.0
                dphi = float(np.clip(phi + rate * LOOK, 0.0, math.radians(130))) - phi
                phi += dphi
                if not isinstance(dst, int):                # where the opening is now
                    xy = h.obj_pos(dst)[:2]
                xy = np.asarray(xy, float)
                if len(liq.cross) >= 3:                     # where the stream really went since the last look
                    fix += np.clip(0.3 * (xy - np.mean(liq.cross, axis=0)), -0.012, 0.012)
                liq.cross = []
                fall = liq.landing(lip, out, max(q, 0.04), z_top) - lip[:2]
                # upright, the container's side is under its lip: it may only come over the opening as it leans
                high = max(lip_up, base + 0.03 - below() - z_top)       # the lip's height over the opening
                t = math.tan(min(tilt, 1.4))
                clear = max(0.0, r_dst + 0.02 - high * t, reach + 0.02 - (high + 0.02) * t)
                want = xy - fall + fix
                over = float((want - xy) @ left[:2])        # how far left of the opening's middle the lip would be
                want = want + left[:2] * (min(over, -clear) - over)
                L += np.clip(np.array([*want, z_top + high]) - L, -0.014, 0.014)
                adj = np.clip(adj + 0.12 * np.clip(L - lip, -0.05, 0.05), -0.12, 0.12)      # where the lip really is
                goal = L + adj - about(-fwd, dphi) @ (lip - h.hook_world())
                if getattr(self, "debug", False) and round((h.t - t0) / LOOK) % 6 == 0:
                    self.log(f"  (pour t={h.t - t0:.1f}: wrist {math.degrees(phi):.0f}, tilt {math.degrees(tilt):.0f} of "
                             f"{math.degrees(spill):.0f}, q {q:.2f}, lip {np.round(100 * (lip - [*xy, z_top])).astype(int)} cm, "
                             f"in {got:.2f}, missed {miss:.2f}; {self._wrist(R0, fwd)})")
                self.b.track("right", goal, about(-fwd, phi) @ R0, LOOK)
                self.run(LOOK)
            hold = h.hook_world() + [0, 0, 0.02]
            hold[2] = max(hold[2], base + 0.05 + box[-1] + hang)       # upright it hangs lower than tipped
            n = max(2, int(phi / math.radians(12)))
            for k in range(n):                              # turn it back, up and off to the side
                self.b.track("right", hold - 0.06 * left * (k + 1) / n, about(-fwd, phi * (1 - (k + 1) / n)) @ R0, 0.1)
                self.run(0.1)
            self.run(0.6)
            into, sp = liq.take()
            got += into.get(dst, 0.0)
            miss += sum(sp.values()) + sum(v for k, v in into.items() if k != dst)
        finally:
            m.eq_data[eq, 10] = ts0
            self.tipping = False
            liq.aim_z, liq.cross = None, []
        what = []
        if got > 0:
            what.append(f"{got:.2f} l of water into the {dst if not isinstance(dst, int) else f'plant {dst + 1}'}")
        if food:
            what.append(food)
        self.log(f"  [{h.t:6.1f} s] (poured: {', '.join(what) or 'nothing went in'}"
                 + (f"; {miss:.2f} l missed and spilled" if miss > 0.005 else "") + ")")
        if isinstance(dst, int):
            return dst in h.watered
        h.poured(src, dst, "; ".join(what) or None)
        return (got >= 0.6 * litres) if has_water else bool(food)

    def _wrist(self, R0, fwd):
        """How far the hand is rolled: planned, real, and the load (for the log)."""
        b, h = self.b, self.h
        roll = lambda R: math.degrees(math.atan2(*[-(np.cross(fwd, [0, 0, 1]) @ (R @ R0.T)[:, 2]), (R @ R0.T)[2, 2]]))   # noqa: E731
        return (f"rolled {roll(b.poser.hand(b.stream.line[-1])[1]):.0f} planned, "
                f"{roll(h.e.d[0].xmat[h.hand].reshape(3, 3)):.0f} real, joints "
                f"{np.round((b.stream.now[7:] - b.pose()[7:])[S.R_ARM], 2)}")

    def press(self, name):
        """Press a switch or button with the hand."""
        h = self.h
        c = h.b.controls[name]
        p = np.array(c["pos"], float)
        if h.holding is not None:
            self.say("cant", why=f"my hand is holding the {HS.OBJECTS[h.holding][5][0]}")
            return False
        st = self.spot_for(p[:2], p[2] - h.floor_z(*p[:2]), prefer=c["face"])
        if st is None or (not self.goto(st[0], face=st[1], stop=0.15, speed=0.5)
                          and math.dist(h.robot_pose()[:2], st[0]) > 0.4):
            self.say("cant", why=f"I couldn't get to the {c['words'][0]}")
            return False
        self.align(st[0], st[1], tol=0.04)
        self.bring(p + [0, 0, 0.06], rot=None)
        pressed = self.hand_to(p + [0, 0, -0.004], 0.5, rot=None, tol=0.02, settle=1.0) < 0.045
        if pressed:
            h.press(name)
        self.run(0.2)
        self.retract(0.15)
        if pressed:
            self.log(f"  [{h.t:6.1f} s] (pressed the {c['words'][0]}: {h.events[-1][1] if h.events else ''})")
        else:
            self.say("cant", why=f"I missed the {c['words'][0]}")
        return pressed

    def vac_pose(self):
        """The hand low and forward, so the vacuum's head runs on the floor ahead."""
        self.carry_at(0.42, 0.2, 0.90)

    # ------------------------------------------------------------- the body's low-level moves (for the agent to compose)
    def move_hand(self, ahead, up, secs=1.5, right=HB.REACH_RIGHT):
        h = self.h
        self.footing = self.b.slips
        x, y, yaw = h.robot_pose()
        p = np.array([x + ahead * math.cos(yaw) + right * math.sin(yaw), y + ahead * math.sin(yaw) - right * math.cos(yaw),
                      h.floor_under(x, y) + up])
        return self.hand_to(p, max(0.5, secs)), h.hook_world()

    def crouch(self, reach_height):
        """Down until something reach_height above the floor is easy to reach."""
        b, h = self.b, self.h
        hip = float(np.interp(reach_height, [0.1, 0.4, 0.8], [0.45, 0.58, 0.74]))
        b.go_to_pose(b.poser.solve(b.pose(), feet=b.planted(), height=hip, lean=float(np.interp(hip, [0.45, 0.74], [0.6, 0.05]))),
                     1.6, via="blend")
        self.run(1.8)
        self.crouched = True
        return h.upright() > 0.5 and not self.sup.latched

    def rise(self):
        return self.stand_tall()

    def reset_after_fall(self):
        self.b.limp = False
        return super().reset_after_fall()
