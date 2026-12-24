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
import skills as SK
from motion import sonic as S
from motion.bricks import yaw_of

HOOK = np.array(SK.HOOK)
OTHERS = np.delete(np.arange(29), S.R_ARM)


def Rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


def about(axis, a):
    """Rotation by a about a unit axis (world)."""
    K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


class WholeBot(HB.HouseBot):
    def __init__(self, house, **kw):
        self._arms = None
        self.b = house.body
        super().__init__(house, **kw)
        self.b.guard = self._guard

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

    def level(self):
        """The hand's rotation that has the load upright, turned as it is now (None: it hangs, or there is none)."""
        h, obj = self.h, self.h.holding
        if obj is None or obj not in O3.FIRM:
            return None
        d = h.e.d[0]
        Ro = d.xmat[h.obj_body[obj]].reshape(3, 3)
        return Rz(math.atan2(Ro[1, 0], Ro[0, 0])) @ Ro.T @ d.xmat[h.hand].reshape(3, 3)

    def hand_to(self, p, secs=None, rot="level", tol=0.015, settle=1.2, **kw):
        """The right hand's hook point to a world point, whatever the body has to do for it. Returns how far off it
        ended (m)."""
        p = np.asarray(p, float)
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
        while self.h.t - t0 < settle and np.linalg.norm(p - self.h.hook_world()) > tol:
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
        if R is not None:
            R = Rz(-h.robot_pose()[2]) @ R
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
        self.carry_at(float(np.clip(0.18 + wide, 0.26, 0.36)), 0.2, float(np.clip(0.5 + self.drop(), 0.82, 1.0)))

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

    def _tuck_then_back(self, back):
        x, y, _ = self.h.robot_pose()
        up = float(np.clip(self.h.hook_world()[2] - self.h.floor_z(x, y), 0.85, 1.25))
        self.carry_at(0.34, 0.18, up, secs=0.8)      # still high, over the worktop
        self.back_off(back)
        self.to_carry()

    # ================================================================== where to stand
    def spot_for(self, xy, up, off=(0.0, 0.0), prefer=None):
        """Where to stand to have the hand at xy + off (off in the robot's own frame), `up` above the floor:
        ((x, y), yaw) or None."""
        low = up < 0.55
        best = None
        for fwd, right in (((0.42, 0.10), (0.36, 0.12), (0.48, 0.08), (0.30, 0.14)) if low else
                           ((0.50, 0.12), (0.44, 0.14), (0.56, 0.10), (0.38, 0.16))):
            st = self.stand_point(xy, fwd - off[0], right + off[1], low=low, prefer_yaw=prefer, min_clear=0.22)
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
            self.carry_at(0.30, 0.18, float(np.clip(up, 0.85, 1.3)))
        elif not self.goto((sx, sy), face=yaw, stop=0.15, speed=0.5) and math.dist(h.robot_pose()[:2], (sx, sy)) > 0.4:
            return False
        self.align((sx, sy), yaw, tol=0.04)
        return True

    # ================================================================== working over things
    def hold_over(self, xy, z_top, secs=2.0, clear=0.06, near_ok=0.10, need=0.75):
        """Hold what it carries over a point, its bottom just above z_top. True if it was held there, steady, for most
        of secs."""
        h, obj = self.h, self.h.holding
        if obj is None:
            return False
        half_h = HS.OBJECTS[obj][1][-1]
        off = Rz(-h.robot_pose()[2]) @ self.load_offset()
        hook_z = z_top + clear + half_h + off[2]
        st = self.spot_for(xy, hook_z - h.floor_z(*xy), off)
        if st is None:
            self.say("cant", why="there's nowhere to stand to reach it")
            return False
        if not self._step_up(st, hook_z + 0.05):
            return False
        now = self.load_offset()
        goal = np.array([xy[0] + now[0], xy[1] + now[1], hook_z])
        miss = self.bring(goal, hover=0.05)
        if miss > 0.10:
            self.say("cant", why="I can't reach over it")
            return False
        for _ in range(3):                              # a hanging load swings, and hangs a little beside its handle
            e = np.array([*xy, z_top + clear + half_h]) - h.obj_pos(obj)
            if np.linalg.norm(e) < 0.02:
                break
            goal = goal + np.clip(e, -0.05, 0.05)
            self.hand_to(goal, 0.6, settle=0.5)
        held, away = 0.0, 0.0
        n = int(secs / E.DT)
        for k in range(n):
            self.step()
            p = h.obj_pos(obj)
            away = max(away, math.dist(p[:2], xy))
            held += E.DT * (math.dist(p[:2], xy) < near_ok and p[2] - half_h > z_top - 0.01)
        if held < need * secs:
            self.log(f"  [{h.t:6.1f} s] (held over the target {held:.1f} of {secs:.1f} s; up to {away:.2f} m off, "
                     f"bottom {p[2] - half_h - z_top:+.2f} m above it)")
        return held >= need * secs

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

    def tip(self, src, dst, xy, z_top, litres=None, max_s=18.0):
        """Pour: turn the wrist (roll the forearm, as people do) so the side towards the body's middle goes down, keep
        the lip where it is while it turns, watch where the stream lands and steer it in; then turn it back. True if the
        water (or food) went in."""
        h, liq = self.h, self.h.liquid
        m, d = h.e.m, h.e.d[0]
        eq, b = h.obj_eq[src], h.obj_body[src]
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
        goal = h.hook_world().copy()
        ts0 = float(m.eq_data[eq, 10])
        m.eq_data[eq, 10] = 1.0                             # the fingers close on the handle: no swinging in the hand
        liq.take()
        got = miss = phi = q_s = 0.0
        food, t0 = None, h.t
        LOOK = 0.12
        # lip over the opening before it starts: aim where the stream will land
        liq.aim_z, liq.cross = z_top, []
        count = lambda: liq.take()                          # noqa: E731
        try:
            while h.t - t0 < max_s:
                into, sp = count()
                got += into.get(dst, 0.0)
                miss += sum(sp.values()) + sum(v for k, v in into.items() if k != dst)
                if has_water and (got + 0.6 * liq.flying() * 0.0 >= litres - 1e-6 or h.water.get(src, 0.0) < 0.004):
                    break
                lip, out, tilt, spill, _ = liq.geometry(src, toward=left)
                q, _, _ = liq.flow(src)
                q_s += (q - q_s) * 0.5
                rate = 0.0
                if not has_water:
                    if tilt >= math.radians(55) and food is None:
                        food = h.world.pour(src, dst, water=False)
                    if food is not None and h.t - t0 > 1.0:
                        break
                    rate = math.radians(40)
                elif q_s < 0.02:
                    rate = math.radians(40 if spill - tilt > math.radians(12) else 8)
                elif q_s < 0.06:
                    rate = math.radians(5)
                elif q_s > 0.14:
                    rate = -math.radians(10)
                dphi = float(np.clip(phi + rate * LOOK, 0.0, math.radians(125))) - phi
                phi += dphi
                # turning moves the lip about the hand: move the hand the other way, so the lip stays
                goal -= np.cross(-fwd, lip - h.hook_world()) * dphi
                seen = np.mean(liq.cross, axis=0) if len(liq.cross) >= 3 else liq.landing(lip, out, max(q, 0.05), z_top) \
                    if q_s < 0.02 else None
                liq.cross = []
                if seen is not None:
                    e = np.asarray(xy[:2]) - seen
                    goal[:2] += np.clip(0.35 * e, -0.02, 0.02)
                goal[2] += np.clip(z_top + 0.035 - lip[2], -0.01, 0.01)          # the lip just above the opening
                if getattr(self, "debug", False) and int((h.t - t0) / LOOK) % 5 == 0:
                    self.log(f"  (pour t={h.t - t0:.1f}: wrist {math.degrees(phi):.0f}, tilt {math.degrees(tilt):.0f} of "
                             f"{math.degrees(spill):.0f}, q {q:.2f}, lands {None if seen is None else np.round(seen - xy[:2], 3)}, "
                             f"lip {lip[2] - z_top:+.3f} up, in {got:.2f}, missed {miss:.2f})")
                self.b.track("right", goal, about(-fwd, phi) @ R0, LOOK)
                self.run(LOOK)
            n = max(2, int(phi / math.radians(12)))
            for k in range(n):                              # turn it back
                a = phi * (1 - (k + 1) / n)
                self.b.track("right", goal + [0, 0, 0.02], about(-fwd, a) @ R0, 0.1)
                self.run(0.1)
            self.run(0.6)
            into, sp = count()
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
