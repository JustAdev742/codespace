"""The G1 as one moving body: MotionBricks decides the movement, SONIC keeps the real robot on it.

    b = Body(m, d, qpos_adr, qvel_adr)
    b.walk(0.6, 0, 0)            # keep calling (or not: it goes on until told otherwise)
    b.stand_at(x, y, yaw)        # small steps onto a mark, then still
    b.reach(right=point)         # the whole body brings the hand there; feet stay
    b.go_to_pose(pose)           # any pose at all: a keyframe for MotionBricks to reach
    d.ctrl[...] = b.act()        # once per 20 ms

Nothing here is a recorded movement. Walking is a standing pose placed where the body should be in a second; a crouch,
a reach or a bow is a pose from pose.py; MotionBricks fills in how to get there.

Heights are measured from the floor under the feet (floor_z), so an upper storey is no different from the ground.
"""
from __future__ import annotations

import math

import numpy as np

from . import bricks as B
from . import sonic as S
from .pose import HAND, Poser

DT = 1.0 / S.RATE
# walking: 30 walks of 5 s at 0.35 to 0.9 m/s over loose boards with a shove every second. A new plan every 0.3 s, taking
# over at once: 9 falls. Every 0.5 s, fading in over 0.3 s (Stream.fade), partly from the real joint angles: none
REPLAN = 0.5                                        # s between walking plans
LEASH = 0.30                                        # m the walking mark may run ahead of the robot
LENGTH = 9                                          # tokens per walking plan (0.97 s)
REAL = 0.3                                          # how much of the real joint angles goes into where a plan starts
LEGS, UPPER = np.arange(12), np.arange(12, 29)                           # waist and arms


def ease(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * x * (10 - 15 * x + 6 * x * x)


class Body:
    def __init__(self, m, d, qpos_adr, qvel_adr, floor_z=lambda x, y: 0.0, zero=None, bricks=None, sonic=None):
        """zero: what to add to the simulation's joint angles to get Unitree's (the house's elbows count from straight)."""
        self.m, self.d, self.qa, self.va, self.floor_z = m, d, np.asarray(qpos_adr), np.asarray(qvel_adr), floor_z
        self.zero = np.zeros(29) if zero is None else np.asarray(zero, float)
        self.leg_gain = 0.8
        self.guard = None                           # the safety supervisor: a walking speed in, the allowed one out
        self.poser = Poser()
        self.bricks = bricks or B.Bricks()
        self.sonic = sonic or S.Sonic()
        self.stream = B.Stream(self.bricks, self.poser.stand)
        self.reset()

    # ------------------------------------------------------------------------------------------- state
    def pose(self):
        """The robot as it is, in Unitree's joint angles, height above the floor it stands on."""
        q = self.d.qpos
        p = np.concatenate([q[:7], q[self.qa] + self.zero])
        p[2] -= self.floor_z(p[0], p[1])
        return p

    def where(self):
        q = self.d.qpos
        return float(q[0]), float(q[1]), float(B.yaw_of(q[3:7]))

    def reset(self):
        p = self.pose()
        x, y, yaw = self.where()
        self.stream.start(self.poser.standing(x, y, yaw))
        self.sonic.reset()
        self.mode, self.cmd = "still", np.zeros(3)  # still, walk, mark (stepping onto one), pose, reach
        self.mark = np.array([x, y, yaw])
        self.wait = 0.0
        self.arms = {}                              # side -> dict(goal=7 angles, w=0..1, on=bool): arms held as told
        self.trim = np.zeros(29)
        self.hands, self.fix, self.kw, self.tries, self.halting = {}, {}, {}, 0, False
        self.limp = False                           # after a fall: the motors just hold where they are
        self.k = 0
        return p

    # ------------------------------------------------------------------------------------------- what to do
    def walk(self, vx=0.0, vy=0.0, wz=0.0):
        """Walk at this speed (m/s in the body's frame, rad/s)."""
        c = np.array([vx, vy, wz], float)
        if not c.any():
            if self.mode == "walk":
                x, y, yaw = self.where()
                v = self.d.qvel[:2]
                self._halt((x + 0.25 * v[0], y + 0.25 * v[1], yaw + 0.15 * float(self.d.qvel[5])))
                self.mode = "still"
            return
        if self.mode != "walk":
            self.mode, self.mark, self.wait = "walk", np.array(self.where()), 0.0
        self.cmd = c

    def stand_at(self, x, y, yaw, tol=0.04, tol_yaw=0.07):
        """Step onto a mark and stand still there."""
        if self.mode != "walk":
            self.mark, self.wait = np.array(self.where()), 0.0
        self.mode, self.goal_mark, self.tol = "mark", np.array([x, y, yaw], float), (tol, tol_yaw)
        self.halting, self.tries, self.since = False, 0, 0.0

    def go_to_pose(self, pose, secs=None, tokens=None, via="bricks"):
        """Move to a full pose (heights above this floor). via="blend" keeps to the straight way there: for hands near
        things, where the shape of the path matters."""
        pose = np.asarray(pose, float)
        self.mode = "pose"
        self.goal = pose
        if via == "bricks":
            t = [B.tokens_for(secs)] if secs else tokens or range(8, 15)
            return self.stream.plan(np.repeat(pose[None], 4, 0), t)
        self.play([(secs or 1.0, pose)])
        return secs or 1.0

    def reach(self, left=None, right=None, secs=1.2, via="blend", **kw):
        """Bring hands to world points with the feet where they are (see Poser.solve for heights, leans, wrist angles),
        then keep correcting by where the hands really are. Returns the pose it will take and how far the hands will
        miss because the body cannot get there."""
        kw["feet"] = kw.get("feet") or self.planted()
        self.take_arms()
        self.hands = {s: np.asarray(p, float) for s, p in (("left", left), ("right", right)) if p is not None}
        self.fix = {s: np.zeros(3) for s in self.hands}
        self.kw = kw
        q, miss = self._reach_pose()
        self.go_to_pose(q, secs, via=via)
        self.mode, self.wait = "reach", secs + 0.2
        return q, miss

    def _reach_pose(self):
        g = np.array([0, 0, self.ground()])
        goals = {s: p + self.fix[s] - g for s, p in self.hands.items()}
        q = self.poser.solve(self.stream.line[-1], **goals, **self.kw)
        off = self.kw.get("offset", HAND)
        return q, max([self.poser.miss(q, s, p, off) for s, p in goals.items()] or [0.0])

    def hand_error(self):
        """How far the hands really are from where they were told to be (m)."""
        off = self.kw.get("offset", HAND)
        return max(float(np.linalg.norm(p - self.hand(s, off)[0])) for s, p in self.hands.items()) if self.hands else 0.0

    def track(self, side, point, rot=None, secs=0.2):
        """While reaching: move that hand's goal a little (steering a stream, rubbing, following something). Call it
        every secs or so."""
        self.hands[side] = np.asarray(point, float)
        if rot is not None:
            self.kw[side + "_rot"] = rot
        e = self.hands[side] - self.hand(side, self.kw.get("offset", HAND))[0]
        self.fix[side] = np.clip(self.fix[side] + 0.25 * np.clip(e, -0.03, 0.03), -0.15, 0.15)
        q, miss = self._reach_pose()
        self.play([(secs, q)], smooth=False)
        self.mode, self.wait = "reach", secs + 0.3
        return miss

    def _servo(self):
        """Every 0.3 s: aim beside the point by what the hand misses it."""
        off = self.kw.get("offset", HAND)
        worst = 0.0
        for s, p in self.hands.items():
            e = p - self.hand(s, off)[0]
            worst = max(worst, float(np.linalg.norm(e)))
            self.fix[s] = np.clip(self.fix[s] + 0.5 * e, -0.15, 0.15)
        self.wait = 0.3
        if worst > 0.004:
            q, _ = self._reach_pose()
            self.go_to_pose(q, 0.3, via="blend")
            self.mode = "reach"

    def footsteps(self, steps, shift=0.35, swing=0.50, clear=0.12, settle=0.5, **kw):
        """Place feet one after another: steps = [(side, (x, y, z), yaw), ...] in the world. The weight moves over the
        standing foot before the other one lifts, so any step a leg can reach is safe: a shuffle of two centimetres, a
        stair, over a cable. Each step is planned from where the feet really are when it begins."""
        self.queue = [(side, np.asarray(to, float), float(yaw)) for side, to, yaw in steps]
        self.pace = (shift, swing, clear, settle, kw)
        self.mode, self.wait, self.after = "steps", 0.0, None

    def _next_step(self):
        shift, swing, clear, settle, kw = self.pace
        g = np.array([0, 0, self.ground()])
        f = {k: (p - g, y) for k, (p, y) in zip(("left", "right"), self.planted(True))}
        both = lambda: [f["left"], f["right"]]                              # noqa: E731
        self.stream.anchor(self.pose())
        last = self.stream.now
        if not self.queue:
            self.play([(settle, self.poser.solve(last, feet=both(), **kw))])
            self.mode, self.wait = "pose", settle
            if self.after:                          # stepping onto a mark: look again when it has settled
                (self.goal_mark, self.tries), self.after = self.after, None
                self.mode, self.halting, self.wait = "mark", True, settle + 0.2
            return
        side, to, yaw = self.queue.pop(0)
        to = to - g
        other = "right" if side == "left" else "left"
        st, sy = f[other]
        inward = np.array([-math.sin(sy), math.cos(sy)]) * (0.012 if other == "right" else -0.012)
        over = st[:2] + inward
        k0 = self.poser.solve(last, feet=both(), com=over, **kw)
        p0, y0 = f[side]
        f[side] = (np.array([*(0.5 * (p0[:2] + to[:2])), max(p0[2], to[2]) + clear]), y0 + 0.5 * float(B.wrap(yaw - y0)))
        k1 = self.poser.solve(k0, feet=both(), com=over, **kw)
        f[side] = (to, yaw)
        k2 = self.poser.solve(k1, feet=both(), com=0.6 * over + 0.4 * to[:2], **kw)
        self.play([(shift, k0), (swing / 2, k1), (swing / 2, k2)])
        self.wait = shift + swing

    def feet_for(self, x, y, yaw):
        """Where the soles are when standing on a mark: {side: (xyz, yaw)}."""
        f = self.poser.feet(self.poser.standing(x, y, yaw))
        return {k: (np.array([p[0], p[1], self.floor_z(p[0], p[1])]), yaw) for k, (p, _) in zip(("left", "right"), f)}

    def follow(self, track, lead=0.5):
        """Do a whole movement (poses at 50 Hz, heights above this floor), from here: it is moved to where the robot
        stands and faces, eased into over `lead` s."""
        track = np.asarray(track, float).copy()
        x, y, yaw = self.where()
        track = B.move(track, track[0, :2].copy(), yaw - float(B.yaw_of(track[0, 3:7])), (x, y))
        self.take_arms()
        self.play([(lead, track[0])])
        self.stream.line = np.concatenate([self.stream.line, track])
        self.mode = "pose"
        return lead + len(track) * DT

    def play(self, keys, smooth=True):
        """Put keyframes [(seconds, pose), ...] on the timeline, one after another; smooth: coming to rest at each."""
        s = self.stream
        a, new = s.now.copy(), []
        for secs, g in keys:
            n = max(2, int(round(secs * S.RATE)))
            w = np.arange(1, n + 1)[:, None] / n
            w = ease(w) if smooth else w
            x = a * (1 - w) + g * w
            x[:, 3:7] = B.slerp(np.repeat(a[None, 3:7], n, 0), np.repeat(g[None, 3:7], n, 0), w)
            new.append(x)
            a = g
        s.line = np.concatenate([s.line[max(0, s.i - s.PAST):s.i + 1]] + new)
        s.i = min(s.i, s.PAST)

    def planted(self, world=False):
        """The soles where they really are, flat on the floor under each foot (heights from the floor under the body, or
        in the world)."""
        g = self.ground()
        return [(np.array([p[0], p[1], self.floor_z(p[0], p[1]) - (0.0 if world else g)]), yaw)
                for p, yaw in self.poser.feet(self.pose())]

    def ground(self):
        return float(self.floor_z(self.d.qpos[0], self.d.qpos[1]))

    def hold_arm(self, side, angles):
        """Keep an arm at these 7 angles whatever the body does (carrying); None gives it back to the movement."""
        a = self.arms.setdefault(side, dict(goal=self.stream.now[7:][self.arm(side)].copy(), w=0.0, on=False))
        if angles is not None and a["w"] <= 0:
            a["goal"] = self.stream.now[7:][self.arm(side)].copy()
        a["on"] = angles is not None
        if angles is not None:
            a["to"] = np.asarray(angles, float)

    def take_arms(self):
        """Arms held as told go over to the movement, from exactly where they are."""
        st = self.stream
        for side, a in self.arms.items():
            if a["w"] > 0:
                w = ease(a["w"])
                line = st.line[:, 7:][:, self.arm(side)]        # (a view)
                line[:] = line * (1 - w) + a["goal"] * w
                a["w"], a["on"] = 0.0, False

    @staticmethod
    def arm(side):
        return S.L_ARM if side == "left" else S.R_ARM

    # ------------------------------------------------------------------------------------------- every 20 ms
    def _steer(self):
        p = self.pose()
        T = LENGTH
        H = B.seconds(T)
        t = H + np.arange(4) / B.FPS
        x, y, yaw = p[0], p[1], float(B.yaw_of(p[3:7]))
        c = self.cmd
        lead = self.mark[:2] - [x, y]
        n = np.linalg.norm(lead)
        if n > LEASH:
            self.mark[:2] = [x, y] + lead / n * LEASH
        self.mark[2] = yaw + np.clip(B.wrap(self.mark[2] - yaw), -0.35, 0.35)
        ye = self.mark[2] + 0.7 * c[2] * H
        ye = yaw + np.clip(B.wrap(ye - yaw), -1.3, 1.3)
        ym = yaw + 0.5 * B.wrap(ye - yaw)
        tg = np.repeat(self.poser.stand[None], 4, 0)
        tg[:, 0] = self.mark[0] + (math.cos(ym) * c[0] - math.sin(ym) * c[1]) * t
        tg[:, 1] = self.mark[1] + (math.sin(ym) * c[0] + math.cos(ym) * c[1]) * t
        tg[:, 3:7] = B.yaw_quat(np.full(4, ye))
        self.stream.anchor(p)
        st = self.stream
        fade = np.clip(1 - np.arange(len(st.line) - st.i) / 25, 0, 1)[:, None]
        st.line[st.i:, 7:] += REAL * (p[7:] - st.now[7:]) * fade
        self.stream.plan(tg, [T])

    def _to_mark(self):
        """Walk onto the mark under feedback and aim the stop at it. Below about 0.15 m/s a planned step is so small that
        it slides the feet, which a real floor does not allow, so it never asks for less than that."""
        x, y, yaw = self.where()
        dx, dy = self.goal_mark[0] - x, self.goal_mark[1] - y
        off, turn = math.hypot(dx, dy), float(B.wrap(self.goal_mark[2] - yaw))
        if self.halting:
            if self.wait > 0:
                return
            if (off < self.tol[0] and abs(turn) < self.tol[1]) or self.tries >= 3:
                self.mode = "still"
                return
            if self.guard is not None and not np.any(self.guard((0.2, 0.0, 0.0))):
                self.wait = 0.3                     # someone is too close: wait
                return
            if off < 0.25 and abs(turn) < 0.5:      # near: place the feet
                f = self.feet_for(*self.goal_mark)
                c, s = math.cos(yaw), math.sin(yaw)
                first = "left" if -s * dx + c * dy > 0 else "right"
                goal, tries = self.goal_mark, self.tries + 1
                self.footsteps([(k, *f[k]) for k in (first, "right" if first == "left" else "left")])
                self.after = (goal, tries)
                return
            self.halting = False
            self.mark = np.array([x, y, yaw])
            self.since = 0.0
        if self.since > 0.5 and off < 0.12 and abs(turn) < 0.25:
            self._halt(self.goal_mark)
            self.halting, self.tries = True, self.tries + 1
            return
        if off > 0.8 and abs(turn) > 0.3:           # far away: face the way first, turn to the mark's heading there
            turn = float(B.wrap(math.atan2(dy, dx) - yaw))
            self.cmd = np.array([0.6 * max(0.0, math.cos(turn)) ** 2, 0.0, np.clip(1.6 * turn, -0.9, 0.9)])
            return
        c, s = math.cos(yaw), math.sin(yaw)
        e = np.array([c * dx + s * dy, -s * dx + c * dy])
        speed = 0.0 if off < 0.04 else np.clip(1.0 * off, 0.2, 0.7)
        w = np.clip(1.5 * turn, -0.9, 0.9)
        self.cmd = np.array([*(e / max(off, 1e-6) * speed), math.copysign(max(abs(w), 0.25), w) if abs(turn) > 0.06 else 0.0])

    def _halt(self, at=None):
        """Bring the feet together under the body and stand."""
        p = self.pose()
        x, y, yaw = self.where()
        v = self.d.qvel[:2]
        g = self.poser.standing(*(at if at is not None else (x + 0.2 * v[0], y + 0.2 * v[1], yaw)))
        self.stream.anchor(p)
        self.wait = self.stream.plan(np.repeat(g[None], 4, 0), range(8, 12)) + 0.3

    def act(self):
        """Joint targets (29, the simulation's own zero) for the next 20 ms."""
        if self.limp:
            return self.d.qpos[self.qa].copy()
        self.wait -= DT
        if self.mode == "mark":
            self.since += DT
            self._to_mark()
            if self.guard is not None and self.mode == "mark" and not self.halting:
                self.cmd = np.array(self.guard(self.cmd), float)
        if self.mode == "walk" or (self.mode == "mark" and not self.halting):
            yaw = self.where()[2]
            c, s = math.cos(yaw), math.sin(yaw)
            self.mark += np.array([c * self.cmd[0] - s * self.cmd[1], s * self.cmd[0] + c * self.cmd[1], self.cmd[2]]) * DT
            if self.wait <= 0:
                self._steer()
                self.wait = REPLAN
        elif self.mode == "steps" and self.wait <= 0:
            self._next_step()
        elif self.mode == "reach" and self.wait <= 0 and self.hands:
            self._servo()
        rq, rdq, rquat = self.stream.reference()
        rq, rdq = rq.copy(), rdq.copy()
        for side, a in self.arms.items():
            a["w"] = float(np.clip(a["w"] + (DT if a["on"] else -DT) / 0.6, 0, 1))
            if "to" in a:
                a["goal"] += np.clip(a["to"] - a["goal"], -2.5 * DT, 2.5 * DT)
            w, i = ease(a["w"]), self.arm(side)
            rq[:, i] = rq[:, i] * (1 - w) + a["goal"] * w
            rdq[:, i] *= 1 - w
        d = self.d
        q = d.qpos[self.qa] + self.zero
        # the tracker is trained to move like the reference, not to hit it: gravity leaves the arms and waist a few
        # degrees low. An integral on what is missing takes that out; it leaks away while walking
        if self.mode in ("walk", "mark", "steps"):
            self.trim[UPPER] *= 1 - DT / 0.5
            self.trim[LEGS] *= 1 - DT / 0.3
        else:
            self.trim[LEGS] = np.clip(self.trim[LEGS] + self.leg_gain * DT * (rq[0] - q)[LEGS], -0.5, 0.5)
            self.trim[UPPER] = np.clip(self.trim[UPPER] + 2.0 * DT * (rq[0] - q)[UPPER], -0.6, 0.6)
        for side, a in self.arms.items():           # an arm held as told is held as firmly while walking
            if a["on"]:
                i = self.arm(side)
                self.trim[i] = np.clip(self.trim[i] + (2.0 * DT * (rq[0] - q) + DT / 0.5 * self.trim)[i], -0.6, 0.6)
        out = self.sonic.act(q, d.qvel[self.va], d.qpos[3:7], d.qvel[3:6], rq, rdq, rquat) + self.trim
        self.stream.step()
        self.k += 1
        return out - self.zero

    # ------------------------------------------------------------------------------------------- how it went
    @property
    def busy(self):
        return self.mode in ("walk", "mark", "steps") or self.stream.left > 0

    def hand(self, side="right", offset=HAND):
        """Where a hand's point really is (world) and the hand's rotation."""
        p, R = self.poser.hand(self.pose(), side, offset)
        return p + [0, 0, self.ground()], R

    def upright(self):
        q = self.d.qpos[3:7]
        return float(1 - 2 * (q[1] ** 2 + q[2] ** 2))
