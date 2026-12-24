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
from motion.bricks import yaw_of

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
    EDGE = 0.013                                    # a door strip too: caught with the toes while turning, it trips
    STEP_SPEED = 0.32
    LOOK = 0.9
    SQUARE = True

    def __init__(self, house, **kw):
        self._arms = None
        self.b = house.body
        self.b.load = self._load
        self._took = 0.0
        self.footing = 0                            # how often it had lost its footing when the work at hand began
        super().__init__(house, **kw)
        self.b.guard = self._guard

    # ================================================================== stairs
    def stairs(self, fl, up, **kw):
        """A whole flight is beyond this body for now: on the bench it takes 2 to 6 steps up and falls, and one flight down
        in four ends in a fall. Doorsteps are walked over (train/motion/terrain.py). It says so rather than try."""
        self.say("cant", why="I can't take a whole flight of stairs safely yet")
        return False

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

    def square_up(self, xy, tol=0.015):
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
        x, y, _ = h.robot_pose()
        return math.dist((x, y), xy) < 2.5 * tol

    def turn_to(self, face, tol=0.08, max_s=8.0):
        x, y, yaw = self.h.robot_pose()
        if abs(HB.wrap(face - yaw)) > tol:
            self.align((x, y), face, tol=0.12, max_s=max_s)

    # ================================================================== the hand
    def palm(self, p):
        """How a person's hand comes to a point: along the line from the shoulder, fingers down - steeply near the
        floor, 30 degrees over a worktop, level at head height - so that the wrist stays above what it reaches over."""
        x, y, yaw = self.h.robot_pose()
        sh = np.array([x + 0.1 * math.sin(yaw), y - 0.1 * math.cos(yaw)])
        u = np.asarray(p[:2]) - sh
        to = yaw + float(np.clip(HB.wrap(math.atan2(u[1], u[0]) - yaw), -0.6, 0.6)) if np.linalg.norm(u) > 0.15 else yaw
        down = float(np.interp(p[2] - self.h.floor_z(x, y), [0.2, 0.9, 1.15, 1.35], [0.8, 0.5, 0.3, 0.0]))
        c, s = math.cos(down), math.sin(down)
        return Rz(to) @ np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])

    def firm(self, obj):
        """Does the hand keep it level (a mug by its side handle, anything with water in it) or does it hang?"""
        return obj in O3.FIRM or obj in HS.WATER_CAP

    def _load(self, side):
        """What a hand carries, as its wrist feels it: (kg, where its middle is), taken up over 0.3 s."""
        h = self.h
        if side != "right" or h.holding is None:
            return None
        b = h.obj_body[h.holding]
        kg = float(h.e.m.body_mass[b]) + h.water_w.get(h.holding, 0.0) / 9.81       # (water is a force on it, not mass)
        return kg * min(1.0, (h.t - self._took) / 0.3), h.e.d[0].xipos[b]

    def _attach(self, obj):
        super()._attach(obj)
        self._took = self.h.t
        self.h.e.m.eq_data[self.h.obj_eq[obj], 10] = 1.0 if self.firm(obj) else 0.05

    def level(self):
        """The hand's rotation that has the load upright, turned as it is now (None: it hangs, or there is none)."""
        h, obj = self.h, self.h.holding
        if obj is None or not self.firm(obj):
            return None
        d = h.e.d[0]
        Ro = d.xmat[h.obj_body[obj]].reshape(3, 3)
        return Rz(math.atan2(Ro[1, 0], Ro[0, 0])) @ Ro.T @ d.xmat[h.hand].reshape(3, 3)

    def hand_to(self, p, secs=None, rot="level", tol=0.015, settle=1.2, **kw):
        """The right hand's hook point to a world point, whatever the body has to do for it. Returns how far off it
        ended (m)."""
        p = np.asarray(p, float)
        if self.b.slips != self.footing:            # it had to step meanwhile: nothing is where this reach was planned from
            return 1.0
        rot = self.level() if isinstance(rot, str) else rot
        if rot is None:
            rot = self.palm(p)
            kw.setdefault("rot_w", 2.0)
        up = p[2] - self.h.floor_z(*self.h.robot_pose()[:2])
        if up < 0.6:                                # down there: half a squat, the rest from the hips, as people do (a
            hip = float(np.interp(up, [0.07, 0.2, 0.33, 0.6], [0.41, 0.46, 0.50, 0.66]))      # full squat tips over)
            kw = {**dict(height=hip, up_w=0.05, post_w=0.05, iters=60), **kw}
            settle = max(settle, 2.5)
        if secs is None:
            secs = max(0.5, float(np.linalg.norm(p - self.h.hook_world())) / 0.45)
        self.b.reach(right=p, secs=secs, right_rot=rot, offset=HOOK, **kw)
        self.run(secs)
        t0 = self.h.t
        while self.h.t - t0 < settle and self.b.hands and np.linalg.norm(p - self.h.hook_world()) > tol:
            self.step()
        return float(np.linalg.norm(p - self.h.hook_world()))

    def crest(self, p, skip=()):
        """The height of the highest thing between the body and a point (a worktop, what stands on it)."""
        h = self.h
        m, d = h.e.m, h.e.d[0]
        x, y, _ = h.robot_pose()
        a, b = np.array([x, y]), np.asarray(p[:2], float)
        n = np.linalg.norm(b - a)
        u = (b - a) / max(n, 1e-6)
        side = np.array([-u[1], u[0]])
        ignore = set(h.robot_bodies) | set(skip)
        if h.holding is not None:
            ignore.add(h.obj_body[h.holding])
        gid = np.zeros(1, np.int32)
        best = h.floor_z(x, y)
        for s in np.arange(0.2, n + 0.03, 0.04):
            for w in (-0.06, 0.0, 0.06):
                q = np.array([*(a + s * u + w * side), p[2] + 0.35])
                for _ in range(8):
                    dist = mujoco.mj_ray(m, d, q, np.array([0.0, 0.0, -1.0]), None, 1, -1, gid)
                    if dist < 0:
                        break
                    q[2] -= dist
                    g = int(gid[0])
                    if m.geom_bodyid[g] in ignore or not (m.geom_contype[g] or m.geom_conaffinity[g]):
                        q[2] -= 1e-4
                        continue
                    best = max(best, q[2])
                    break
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
        over = max(p[2] + hover, self.crest(p, skip) + 0.05 + self.drop())
        now = h.hook_world()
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
        R = np.array([[0.95, 0, 0.31], [0, 1, 0], [-0.31, 0, 0.95]]) if R is None else Rz(-h.robot_pose()[2]) @ R
        q = b.poser.solve(b.poser.stand, right=np.array([ahead, -right, up]), right_rot=R, offset=HOOK, freeze=OTHERS)
        if b.mode == "reach":                       # stand up with it first
            x, y, yaw = h.robot_pose()
            g = b.poser.standing(x, y, yaw)
            g[7:][S.R_ARM] = q[7:][S.R_ARM]
            feet = b.planted()
            b.take_arms()
            b.go_to_pose(b.poser.solve(g, feet=feet, like=g[7:]), secs, via="blend")
        b.hold_arm("right", q[7:][S.R_ARM])
        self.run(secs)

    def to_carry(self):
        h, obj = self.h, self.h.holding
        if obj is None:
            return self.arms_down()
        o = HS.OBJECTS[obj]
        wide = o[1][0]
        self.carry_at(float(np.clip(0.20 + wide, 0.28, 0.38)), 0.2, float(np.clip(0.66 + self.drop(), 0.85, 1.05)))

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
            self.back_off(back)
            self.arms_down()
        else:
            self._tuck_then_back(back)
            self.b.hold_arm("left", None)

    def _tuck_then_back(self, back):
        x, y, _ = self.h.robot_pose()
        up = float(np.clip(self.h.hook_world()[2] - self.h.floor_z(x, y), 0.85, 1.25))
        self.carry_at(0.34, 0.18, up, secs=0.8)      # still high, over the worktop
        self.back_off(back)
        self.to_carry()

    # ================================================================== where to stand
    def spot_for(self, xy, up, off=(0.0, 0.0), prefer=None, cost=None):
        """Where to stand to have the hand at xy + off (off in the robot's own frame), `up` above the floor:
        ((x, y), yaw) or None."""
        low = up < 0.55
        load = self._load("right")
        if load is not None and load[0] > 0.9 and not low:     # a full kettle: right up to the worktop. Held out 0.60 m or
            for room in (0.22, 0.17, 0.15):                    # more it takes the weight over the toes 8 times in 10; at
                st = self._spot_for(xy, off, prefer, low, room, cost, ((0.46, 0.12), (0.50, 0.10), (0.42, 0.14)))    # 0.55, 1 in 7
                if st is not None:
                    return st
        for room in (0.27, 0.22, 0.17):                       # as far from the furniture as the arm allows
            st = self._spot_for(xy, off, prefer, low, room, cost)
            if st is not None:
                return st
        return None

    def _spot_for(self, xy, off, prefer, low, room, cost=None, stances=None):
        best = None
        for fwd, right in stances or (((0.42, 0.10), (0.36, 0.12), (0.48, 0.08), (0.30, 0.14)) if low else
                           ((0.54, 0.10), (0.60, 0.08), (0.50, 0.12), (0.44, 0.14), (0.38, 0.16))):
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
            st = self.spot_for(hd[:2], hd[2] - h.floor_z(*hd[:2]), prefer=face)
            if st is None:
                self.say("pick_fail", obj=name, why="there's nowhere to stand next to it")
                return False
            if not self.goto(st[0], face=st[1], stop=0.15, speed=0.6):
                continue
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
        # the hook where the handle will be with the load set down
        now = self.load_offset()
        goal = np.array([spot[0] + now[0], spot[1] + now[1], top + half_h + now[2] + 0.004])
        miss = self.bring(goal, hover=0.08, tol=0.01, settle=1.5)
        self.log(f"  [{h.t:6.1f} s] (placing at {spot[0]:.2f}, {spot[1]:.2f} on the {where}; hand {miss * 100:.0f} cm off)")
        if h.obj_pos(obj)[2] - half_h - top > 0.02:     # not down yet: lower by what is missing
            self.hand_to(h.hook_world() - [0, 0, h.obj_pos(obj)[2] - half_h - top], 0.6, tol=0.01)
        self.run(0.4)
        self.release()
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

    def _clear_hand(self, obj):
        """The open hand off a handle: back out of a side handle, up from one on top."""
        h = self.h
        p = h.hook_world()
        away = np.zeros(3)
        if obj in O3.FIRM:
            u = p[:2] - h.obj_pos(obj)[:2]
            away[:2] = 0.05 * u / max(np.linalg.norm(u), 1e-6)
        self.hand_to(p + away + [0, 0, 0.05], 0.5, rot=None, tol=0.05, settle=0.2)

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
        for inset in (max(0.16, rad + 0.05), rad + 0.03):
            cands = [self._nearest_inside(f, inset)]
            for u in np.linspace(-1, 1, 7):
                for v in (-1, 1):
                    cands += [(fx + u * (fsx / 2 - inset), fy + v * (fsy / 2 - inset)),
                              (fx + v * (fsx / 2 - inset), fy + u * (fsy / 2 - inset))]
            cands = [c for c in cands if all(math.dist(c, q) > rad + 0.12 for q in others)]
            cands.sort(key=lambda c: math.dist(c, (x0, y0)))
            best = None
            for c in cands[:8]:
                st = self.spot_for(c, up, off)
                if st is not None and (best is None or math.dist(st[0], (x0, y0)) < best[0]):
                    best = (math.dist(st[0], (x0, y0)), st, c)
            if best:
                return best[1], best[2]
        return None, None

    def _step_up(self, st, hook_z):
        """Stop short of a surface, raise the load clear of it, step in."""
        h = self.h
        (sx, sy), yaw = st
        up = hook_z - h.floor_z(sx, sy)
        if up > 0.6:
            pre = (sx - 0.35 * math.cos(yaw), sy - 0.35 * math.sin(yaw))
            if not self.goto(pre, face=yaw, stop=0.15, speed=0.5) and math.dist(h.robot_pose()[:2], pre) > 0.45:
                return False
            self.b.hold_arm("left", ASIDE)              # hanging loosely it catches on the front of a worktop
            self.carry_at(0.32, 0.18, float(np.clip(up, 0.85, 1.3)))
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
        st = self.spot_for(xy, z_top + half_h + off[2] - h.floor_z(*xy), off - [0, beside, 0], cost=cost)
        if st is None:
            self.say("cant", why="there's nowhere to stand to reach it")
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

        def side(yaw):
            """How far beside the opening the container's middle has to stay: the mug's own handle may be on that side."""
            if isinstance(dst, int) or dst not in O3.FIRM:
                return beside
            grip = (h.handle_of(dst) - h.obj_pos(dst))[:2]
            return beside + max(0.0, float(grip @ [math.sin(yaw), -math.cos(yaw)]) + 0.03 - r_dst)

        def bottom(yaw):
            """How low the container can hang beside the opening when facing this way: over whatever stands there."""
            b = side(yaw)
            c, z = (xy[0] + b * math.sin(yaw), xy[1] - b * math.cos(yaw)), flat
            for n in HS.OBJECTS:
                q = h.obj_pos(n)
                if n not in (src, dst) and abs(q[2] - base) < 0.4 and math.dist(q[:2], c) < o[1][0] + max(HS.OBJECTS[n][1][:2]) + 0.03:
                    z = max(z, min(z_top + lip_up, q[2] + HS.OBJECTS[n][1][-1] + 0.02))
            return z
        res = False
        for _ in range(3):
            slips = self.b.slips
            ok = self.hold_over(xy, z_top, secs=0.6, near_ok=0.12, need=0.5, beside=side, bottom=bottom,
                                cost=lambda yaw: 15.0 * (bottom(yaw) - flat) + 10.0 * (side(yaw) - beside))
            reach = side(h.robot_pose()[2]) - o[1][0] - 0.02        # how far the mug (or its handle) sticks out on that side
            res = self.tip(src, dst, xy, z_top, litres, r_dst=r_dst, lip_up=lip_up, base=base, reach=reach) if ok else False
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
