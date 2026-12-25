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

import mujoco
import numpy as np
from scipy.spatial import ConvexHull

from . import bricks as B
from . import sonic as S
from .climb import CORNERS, Climber
from .pose import HAND, Poser, rot_err
from .terrain import Terrain

DT = 1.0 / S.RATE
# walking: 30 walks of 5 s at 0.35 to 0.9 m/s over loose boards with a shove every second. A new plan every 0.3 s, taking
# over at once: 9 falls. Every 0.5 s, fading in over 0.3 s (Stream.fade), partly from the real joint angles: none
REPLAN = 0.5                                        # s between walking plans
LEASH = 0.30                                        # m the walking mark may run ahead of the robot
LENGTH = 9                                          # tokens per walking plan (0.97 s)
REAL = 0.3                                          # how much of the real joint angles goes into where a plan starts
SQUAT = np.array([[0, 3, 4], [6, 9, 10]])           # hip pitch, knee, ankle pitch of the left and the right leg
SEAT = 0.09                                         # pelvis height above the seat it aims for when sitting (it rests 13 cm above)
LEGS, UPPER = np.arange(12), np.arange(12, 29)                           # waist and arms
# Working arms. SONIC's gains leave the arms soft (a shoulder at 14 N m/rad: a kettle pulls it 20 degrees down), which is
# right for swinging them and wrong for pouring. While a hand has something to do its motors are stiffened (Unitree's own
# arm teleoperation uses 80 to 300 and 40 at the wrist) and the torque that carries the arm and what it holds is added up
# front. Tipping a 1.4 kg jug 110 degrees over a still lip, hand 0.65 to 1.15 m up: damping 3 with a correction of 5/s
# rang (8 cm off on average, 15 cm before it even began); these stay 2 to 4 cm off while moving and 1 cm at rest.
ARM_KP = np.array([120.0] * 4 + [60.0] * 3)
ARM_KD = np.array([8.0] * 4 + [4.0] * 3)
EASE = 1.0                                          # 1/s: how fast the lean changes from holding to working
SLIP = 0.14                                         # m the pelvis may be from the plan before the feet must have moved
CORR = 3.0                                          # 1/s: how fast the arm takes out what the hand is off by


def ease(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * x * (10 - 15 * x + 6 * x * x)


class Body:
    def __init__(self, m, d, qpos_adr, qvel_adr, floor_z=lambda x, y: 0.0, zero=None, bricks=None, sonic=None,
                 heights=None):
        """zero: what to add to the simulation's joint angles to get Unitree's (the house's elbows count from straight)."""
        self.m, self.d, self.qa, self.va, self.floor_z = m, d, np.asarray(qpos_adr), np.asarray(qvel_adr), floor_z
        self.zero = np.zeros(29) if zero is None else np.asarray(zero, float)
        self.leg_gain = 0.8
        # leaning away from what a hand holds, times what would balance it on stiff legs. These give: 1.6 kg swung out took
        # the weight over the toes in 10 reaches of 27, with 2.5 times in none. While the hand works (track: tipping a jug)
        # any more than 1 fights the wrist, and so does correcting for where the weight really is
        self.brace, self.brace_work, self.brace_now = 2.5, 1.0, 2.5
        self.steady = 0.25                          # 1/s: how fast a held reach is leaned against the weight creeping away
        self.push = 0.8                             # and the standing leg while it lifts the body up a step
        self.lift = 0.6                             # how hard hip and knee are helped to follow while a foot crosses an edge
        self.load = lambda side: None               # what that hand carries: (kg, where its middle is), or None
        self.act_id = None                          # the 29 position actuators, to stiffen the arms (else they stay soft)
        self.guard = None                           # the safety supervisor: a walking speed in, the allowed one out
        self.poser = Poser()
        self.known = {}                             # can_reach's answers
        self.terrain = Terrain(self.poser, heights or (lambda xs, ys: np.array([floor_z(x, y) for x, y in zip(xs, ys)])))
        self.bricks = bricks or B.Bricks()
        self.sonic = sonic or S.Sonic()
        self.stream = B.Stream(self.bricks, self.poser.stand)
        self.climber = Climber(self)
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
        self.corr = {"left": np.zeros(7), "right": np.zeros(7)}     # what the arm adds to bring the hand home
        self.stiff = {"left": 0.0, "right": 0.0}    # 0 SONIC's own soft arm .. 1 a working arm
        self.aims = {}                              # on uneven floor: where each foot is to come down next
        self.miss, self.landing = {}, None          # how far each foot's last step landed off, the step being taken
        self.handing = None                         # s since a climb ended, while SONIC takes over from it
        if self.act_id is not None:
            self.climber.gains(0.0)
        self.slips = 0                              # times it had to step to stay up while its feet were meant to stay
        self.seated = False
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
            self._level()
            self.mode, self.mark, self.wait = "walk", np.array(self.where()), 0.0
        self.cmd = c

    def stand_at(self, x, y, yaw, tol=0.04, tol_yaw=0.07):
        """Step onto a mark and stand still there."""
        if self.mode != "walk":
            self._level()
            self.mark, self.wait = np.array(self.where()), 0.0
        self.mode, self.goal_mark, self.tol = "mark", np.array([x, y, yaw], float), (tol, tol_yaw)
        self.halting, self.tries, self.since = False, 0, 0.0
        self.miss, self.landing = {}, None

    def go_to_pose(self, pose, secs=None, tokens=None, via="bricks"):
        """Move to a full pose (heights above this floor). via="blend" keeps to the straight way there: for hands near
        things, where the shape of the path matters."""
        pose = np.asarray(pose, float)
        self.mode = "pose"
        self.goal = pose
        self.stream.bake()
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
        if self.mode != "reach":
            self.stream.anchor(self.pose())
        self.hands = {s: np.asarray(p, float) for s, p in (("left", left), ("right", right)) if p is not None}
        self.fix = {s: np.zeros(3) for s in self.hands}
        kw.setdefault("like", self.near(self.stream.last, self.hands))
        self.kw = kw
        self.sway, self.brace_now = np.zeros(2), self.brace
        q, miss = self._reach_pose()
        self.go_to_pose(q, secs, via=via)
        self.mode, self.wait = "reach", secs + 0.2
        return q, miss

    def near(self, pose, sides=("left", "right")):
        """The posture a reach leans towards: relaxed standing, the reaching arms half way to how they are now. With plain
        standing the solver liked quite another way to hold the arm (1 cm further turned the shoulder 2 rad and swung the
        hand 0.3 m out and back)."""
        like = self.poser.stand[7:].copy()
        for side in sides:
            like[self.arm(side)] = 0.5 * (like[self.arm(side)] + pose[7:][self.arm(side)])
        return like

    def can_reach(self, ahead, right, up, offset=HAND):
        """Can the right hand get to a point from a stand (metres from the middle of the body, height above the floor)?"""
        k = (round(ahead, 2), round(right, 2), round(up, 2))
        if k not in self.known:
            P = self.poser
            feet = [(np.array([*f[0][:2], 0.0]), f[1]) for f in P.feet(P.stand)]
            to = np.array([k[0], -k[1], k[2]])
            self.known[k] = P.miss(P.solve(P.stand, feet=feet, right=to, offset=offset), "right", to, offset) < 0.015
        return self.known[k]

    def _reach_pose(self, **more):
        g = np.array([0, 0, self.ground()])
        goals = {s: p + self.fix[s] - g for s, p in self.hands.items()}
        kw = {**self.kw, **more}
        if kw.get("com", True) is True:             # what the hands hold weighs too: lean away from it
            mid = np.mean([f[0][:2] for f in kw["feet"]], axis=0)
            for s in ("left", "right"):
                load = self.load(s)
                if load is not None:
                    kw["com"] = mid - self.brace_now * load[0] / 35.0 * (np.asarray(load[1])[:2] - mid)
            kw["com"] = (mid if kw.get("com", True) is True else kw["com"]) + self.sway
        q = self.poser.solve(self.stream.last, **goals, **kw)
        off = self.kw.get("offset", HAND)
        return q, max([self.poser.miss(q, s, p, off) for s, p in goals.items()] or [0.0])

    def _balance(self, dt):
        """The weight creeps off the middle of the feet while an arm works (it pushes back on the body, 3 cm a second with a
        full kettle held out) until the robot has to step: lean the plan against what is really off. Returns how much that is."""
        if self.kw.get("com", True) is not True:
            return 0.0
        e = np.mean([f[0][:2] for f in self.kw["feet"]], axis=0) - self.weight()
        self.sway = np.clip(self.sway + self.steady * dt * e, -0.05, 0.05)
        return float(np.linalg.norm(e))

    def hand_error(self):
        """How far the hands really are from where they were told to be (m)."""
        off = self.kw.get("offset", HAND)
        return max(float(np.linalg.norm(p - self.hand(s, off)[0])) for s, p in self.hands.items()) if self.hands else 0.0

    def track(self, side, point, rot=None, secs=0.2):
        """While reaching: move that hand's goal a little (steering a stream, rubbing, following something). Call it
        every secs or so."""
        if side not in self.hands:                  # it slipped meanwhile
            return 1.0
        self.hands[side] = np.asarray(point, float)
        if rot is not None:
            self.kw[side + "_rot"] = rot
        if self.act_id is None:
            e = self.hands[side] - self.hand(side, self.kw.get("offset", HAND))[0]
            self.fix[side] = np.clip(self.fix[side] + 0.25 * np.clip(e, -0.03, 0.03), -0.15, 0.15)
        self.brace_now += float(np.clip(self.brace_work - self.brace_now, -EASE * secs, EASE * secs))
        self.sway *= max(0.0, 1 - secs)
        q, miss = self._reach_pose(iters=25)        # the whole body, always: with legs and waist held still, tipping a
        # 1.4 kg jug at arm's length made it step in 2 pours of 4; leaning against the load as it moves, in none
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
            if self.act_id is None or np.linalg.norm(e) > 0.025:
                self.fix[s] = np.clip(self.fix[s] + 0.5 * e, -0.15, 0.15)
        slow = self.act_id is not None              # a working arm does this itself, every 20 ms (_work_arms). The body only
        self.wait = 0.6 if slow else 0.3            # helps where the arm runs out, near the floor
        if self._balance(self.wait) > 0.015 or worst > (0.025 if slow else 0.004):
            q, _ = self._reach_pose()
            self.go_to_pose(q, 0.4 if slow else 0.3, via="blend")
            self.mode = "reach"

    def footsteps(self, steps, shift=0.35, swing=0.50, clear=0.12, settle=0.5, **kw):
        """Place feet one after another: steps = [(side, (x, y, z), yaw), ...] in the world. The weight moves over the
        standing foot before the other one lifts, so any step a leg can reach is safe: a shuffle of two centimetres, a
        stair, over a cable. Each step is planned from where the feet really are when it begins."""
        self.queue = [(side, np.asarray(to, float), float(yaw)) for side, to, yaw in steps]
        self.pace = (shift, swing, clear, settle, kw)
        self.mode, self.wait, self.after = "steps", 0.0, None

    def climb(self, steps):
        """Careful steps onto treads of any height a leg can reach: [(side, sole xyz in the world, yaw)] (climb.py)."""
        self.held = {s: a["to"].copy() for s, a in self.arms.items() if a["on"] and "to" in a}
        self.take_arms()
        self.climber.start(steps, self.stream.now[22:])
        self.mode, self.handing = "climb", None

    def _climb(self):
        """One control step of it; at the end SONIC takes over again, standing."""
        out = self.climber.act()
        self._work_arms(out, self.climber.ref[7:], np.zeros(29), self.climber.q[7:])
        if self.climber.done or self.climber.failed:
            self.handing = 0.0
            self.sonic.reset()
            self.trim[:] = 0.0
            p = self.pose()
            self.stream.start(p)
            self.play([(0.9, self.poser.solve(p, feet=self.planted()))])
            self.mode, self.wait = "pose", 0.9
            for s, a in self.held.items():          # what an arm was told to hold it goes on holding
                self.arms[s] = dict(goal=p[7:][self.arm(s)].copy(), to=a, w=1.0, on=True)
        return out - self.zero

    def _hand_over(self, out):
        """The step after a climb: SONIC looks on for a moment, then takes the weight over little by little (the torques
        are mixed, so the stiffness changes with them). Switched at once it stumbled, now and then into a fall."""
        self.handing += DT
        w = 1.0 - ease((self.handing - 0.3) / 0.5)
        mine = self.climber.act()[:15]
        kp = self.climber.gains(w)
        out[:15] = (w * self.climber.kp[:15] * mine + (1 - w) * S.KP[:15] * out[:15]) / kp
        if w <= 0.0:
            self.handing = None

    def _next_step(self):
        shift, swing, clear, settle, kw = self.pace
        g = np.array([0, 0, self.ground()])
        f = {k: (p - g, y) for k, (p, y) in zip(("left", "right"), self.planted(True))}
        both = lambda: [f["left"], f["right"]]                              # noqa: E731
        if self.landing is not None:
            s, xy, y = self.landing
            e = np.array([*(xy - f[s][0][:2]), float(B.wrap(y - f[s][1]))])
            self.miss[s] = np.clip(self.miss.get(s, 0.0) + 0.8 * e, [-0.08, -0.08, -0.5], [0.08, 0.08, 0.5])
            self.landing = None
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
        self.landing = (side, to[:2].copy(), yaw)
        e = self.miss.get(side)
        if e is not None:                           # the last step with this foot landed beside its mark: aim off by that
            to, yaw = to + [*e[:2], 0.0], yaw + e[2]
        to = to - g
        other = "right" if side == "left" else "left"
        st, sy = f[other]
        inward = np.array([-math.sin(sy), math.cos(sy)]) * (0.012 if other == "right" else -0.012)
        # the plan does not know of an arm held out or a kettle in the hand: put the weight that is really there over the
        # foot. (Once: correcting it again while on one leg overshot, and the robot ended 30 cm from its mark)
        lean = np.clip(self.weight() - self.poser.com(last)[:2], -0.05, 0.05)
        over = st[:2] + inward - lean
        k0 = self.poser.solve(last, feet=both(), com=over, **kw)
        p0, y0 = f[side]
        f[side] = (np.array([*(0.5 * (p0[:2] + to[:2])), max(p0[2], to[2]) + clear]), y0 + 0.5 * float(B.wrap(yaw - y0)))
        k1 = self.poser.solve(k0, feet=both(), com=over, **kw)
        f[side] = (to, yaw)
        k2 = self.poser.solve(k1, feet=both(), com=0.6 * over + 0.4 * (to[:2] - lean), **kw)
        self.play([(shift, k0), (swing / 2, k1), (swing / 2, k2)])
        self.wait = shift + swing

    def weight(self):
        """Where the weight really is over the floor, with what the hands hold."""
        c, w = self.poser.com(self.pose())[:2] * 35.0, 35.0
        for s in ("left", "right"):
            load = self.load(s)
            if load is not None:
                c, w = c + load[0] * np.asarray(load[1])[:2], w + load[0]
        return c / w

    def margin(self):
        """How far (m) the place where the weight would come to rest is inside what the soles touch the floor with (below
        0: outside, it is going over). A foot on its toes, heel up, only counts with its toes."""
        c = self.weight() + self.d.qvel[:2] / 3.6                    # (3.6 1/s: a pendulum of the hips' height)
        self.poser.fk(self.pose())
        p = []
        for side in ("left_foot", "right_foot"):
            o, R = self.poser.frame(side)
            k = o + CORNERS @ R.T
            p.append(k[k[:, 2] < k[:, 2].min() + 0.012])
        p = np.concatenate(p)[:, :2]
        if len(p) < 3:
            return -1.0
        a = p[ConvexHull(p, qhull_options="QJ").vertices]            # (anticlockwise)
        e = np.roll(a, -1, 0) - a
        return float(np.min((e[:, 0] * (c[1] - a[:, 1]) - e[:, 1] * (c[0] - a[:, 0])) / np.linalg.norm(e, axis=1)))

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

    def sit_on(self, x, y, top):
        """Down onto a seat (its height `top` in the world) with the pelvis over (x, y) and the feet where they are:
        hips back and torso forward with the weight over the feet, down the last bit onto the seat, then upright."""
        P, f = self.poser, self.planted()
        mid = 0.5 * (f[0][0][:2] + f[1][0][:2])
        hip = np.array([x, y, top - self.ground() + SEAT])
        ahead = (mid - hip[:2]) / max(np.linalg.norm(mid - hip[:2]), 1e-6)
        self.stream.anchor(self.pose())
        self.take_arms()
        k1 = P.solve(self.stream.now, feet=f, height=0.5 * (P.stand[2] + hip[2]) + 0.02, lean=0.5, com=mid - 0.01 * ahead, iters=60)
        k2 = P.solve(k1, feet=f, hip=hip + [*(0.03 * ahead), 0.03], lean=0.75, com=False, iters=60)
        k3 = P.solve(k2, feet=f, hip=hip, lean=0.4, com=False, iters=60)
        k4 = P.solve(k3, feet=f, hip=hip, lean=0.05, com=False, iters=60)
        self.play([(1.2, k1), (0.9, k2), (0.5, k3), (0.9, k4)])
        self.mode, self.seated = "pose", True
        return 3.5

    def stand_from_seat(self):
        """Torso forward until the weight is over the feet, then up."""
        P, f = self.poser, self.planted()
        mid = 0.5 * (f[0][0][:2] + f[1][0][:2])
        p = self.pose()
        self.stream.anchor(p)
        self.take_arms()
        k1 = P.solve(self.stream.now, feet=f, hip=p[:3], lean=0.9, com=False, iters=60)
        k2 = P.solve(k1, feet=f, height=p[2] + 0.04, lean=0.7, com=mid, iters=60)
        k3 = P.solve(P.standing(*mid, 0.5 * (f[0][1] + f[1][1])), feet=f, iters=60)
        self.play([(0.8, k1), (0.5, k2), (1.1, k3)])
        self.mode, self.seated = "pose", False
        return 2.4

    def play(self, keys, smooth=True):
        """Put keyframes [(seconds, pose), ...] on the timeline, one after another; smooth: coming to rest at each."""
        s = self.stream
        s.bake()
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

    def hold_arm(self, side, angles, secs=None):
        """Keep an arm at these 7 angles whatever the body does (carrying); None gives it back to the movement. secs: how
        long to take getting there (else as fast as 2.5 rad/s takes it)."""
        a = self.arms.setdefault(side, dict(goal=self.stream.now[7:][self.arm(side)].copy(), w=0.0, on=False))
        if angles is not None and a["w"] <= 0:
            a["goal"] = self.stream.now[7:][self.arm(side)].copy()
        a["on"] = angles is not None
        if angles is not None:
            a["to"] = np.asarray(angles, float)
            a["rate"] = 2.5 if secs is None else min(2.5, float(np.abs(a["to"] - a["goal"]).max()) / max(secs, DT))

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
        v = math.hypot(c[0], c[1])
        if v > 0.05:                                # ahead by no more than its speed is worth: a mark left far ahead by a
            u = B.yaw_dir(yaw, c[0] / v, c[1] / v)          # slow turn made it lunge at 1 m/s when told 0.3
            room = 0.05 + 0.15 * abs(c[1]) / v + 0.4 * v    # (a sidestep needs a mark farther off, or it stays where it is)
            lead = lead - max(0.0, lead @ u - room) * u
        n = np.linalg.norm(lead)
        self.mark[:2] = [x, y] + lead * min(1.0, LEASH / max(n, 1e-6))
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
        self._plan(tg, [T])

    def _plan(self, target, tokens):
        """A new stretch of walking, bent onto the floor that is there (terrain.py)."""
        st = self.stream
        was = None if st.moved is None else st.moved[st.i].copy()
        T = st.plan(target, tokens)
        self._bend(was)
        return T

    def _bend(self, was):
        st = self.stream
        q = self.d.qpos
        real = []
        for p, yaw in self.poser.feet(np.concatenate([q[:7], q[self.qa] + self.zero])):
            h = self.terrain.under(p[0], p[1], yaw)[0]
            real.append(float(h[np.argmin(np.abs(h - p[2]))]))      # the level each sole is on, or nearest to
        legs, moved, self.aims = self.terrain.bend(st.line[st.i:], real, was, self.aims)
        if legs is not None:
            st.bent, st.moved = np.concatenate([st.line[:st.i, 7:19], legs]), np.concatenate([np.repeat(moved[:1], st.i, 0), moved])
        else:
            st.bent = st.moved = None

    def _reaim(self):
        """On steps, between plans: the tracker does not know when the body has fallen behind (it climbs slower than it
        walks), and then the feet come down short. Every 0.1 s the plan is laid where the body is and the legs are solved
        again for the same footfalls."""
        st = self.stream
        was = st.moved[st.i].copy()
        now, (x, y, _) = st.line[st.i], self.where()
        st.line = B.move(st.line, now[:2].copy(), 0.0, (x, y))
        self._bend(was)

    def _level(self):
        """Before walking off from a stance with the feet on two levels: the same stance as if the floor were flat, and
        what is moved to get from there to the real one."""
        st = self.stream
        if st.bent is not None:
            return
        f = self.planted(True)
        z = [p[2] for p, _ in f]
        if abs(z[0] - z[1]) < 0.012:
            return
        now = st.now
        flat = self.poser.solve(now, feet=[(np.array([p[0], p[1], 0.0]), y) for p, y in f], com=False)
        flat[19:] = now[19:]
        st.start(flat)
        level = float(self.d.qpos[2] - flat[2])
        moved = np.array([0, 0, z[0], 0, 0, 0, z[1], 0, 0, 0, level, 0, 0, 0])
        st.bent, st.moved = np.repeat(self.pose()[None, 7:19], len(st.line), 0), np.repeat(moved[None], len(st.line), 0)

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
        self.wait = self._plan(np.repeat(g[None], 4, 0), range(8, 12)) + 0.3

    def act(self):
        """Joint targets (29, the simulation's own zero) for the next 20 ms."""
        if self.limp:
            return self.d.qpos[self.qa].copy()
        self.wait -= DT
        if self.mode == "climb":
            self.k += 1
            return self._climb()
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
        if self.stream.moved is not None and self.mode in ("walk", "mark") and self.k % 5 == 0 and self.stream.left > 0.1:
            self._reaim()
        elif self.mode == "reach" and self.wait <= 0 and self.hands:
            self._servo()
        if self.mode in ("reach", "pose") and not self.seated:
            p = self.pose()
            if math.dist(p[:2], self.stream.now[:2]) > SLIP:        # bumped: the tracker stepped to stay up. What the hands
                self._halt()                                # were doing is off now: stand here, whoever asked must look again
                self.hands, self.mode = {}, "still"
                self.slips += 1
        rq, rdq, rquat = self.stream.reference()
        rq, rdq = rq.copy(), rdq.copy()
        for side, a in self.arms.items():
            a["w"] = float(np.clip(a["w"] + (DT if a["on"] else -DT) / 0.6, 0, 1))
            if "to" in a:
                left = a["to"] - a["goal"]              # all joints in step: each at its own pace, they tipped what it held
                a["goal"] += left * min(1.0, a.get("rate", 2.5) * DT / max(float(np.abs(left).max()), 1e-9))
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
            # the legs: only what lowers both alike (hip, knee, ankle), and only for a crouch, which it leaves 7 cm too
            # high. Correcting every leg joint made a robot holding 1.4 kg at arm's length rock sideways until it stepped
            deep = 0.0 if self.seated else float(np.clip((self.poser.stand[2] - self.stream.now[2] - 0.06) / 0.08, 0.0, 1.0))
            e = (rq[0] - q)[SQUAT].mean(0)
            self.trim[SQUAT] = np.clip(self.trim[SQUAT] + self.leg_gain * deep * DT * e, -0.5, 0.5)
            self.trim[LEGS] *= 1 - (1 - deep) * DT / 0.5
            self.trim[UPPER] = np.clip(self.trim[UPPER] + 2.0 * DT * (rq[0] - q)[UPPER], -0.6, 0.6)
        for side, a in self.arms.items():           # an arm held as told is held as firmly while walking
            if a["on"]:
                i = self.arm(side)
                self.trim[i] = np.clip(self.trim[i] + (2.0 * DT * (rq[0] - q) + DT / 0.5 * self.trim)[i], -0.6, 0.6)
        out = self.sonic.act(q, d.qvel[self.va], d.qpos[3:7], d.qvel[3:6], rq, rdq, rquat) + self.trim
        self._work_arms(out, rq[0], rdq[0], q)
        if self.stream.moved is not None:           # a foot going over an edge: the tracker lets it hang toes down (45
            up = self.stream.moved[self.stream.i, 13]
            for k, w in enumerate(self.stream.moved[self.stream.i, 11:13]):     # degrees, whatever it is shown), which
                a = 6 * k                                                       # catches the edge. Hold it as planned
                out[a + 4] += w * (rq[0, a + 4] - out[a + 4])
                out[[a, a + 3]] += (w * self.lift + (1 - w) * up * self.push) * (rq[0] - q)[[a, a + 3]]
        if self.handing is not None:
            self._hand_over(out)
        self.stream.step()
        self.k += 1
        return out - self.zero

    def _work_arms(self, out, rq, rdq, q):
        """Stiffen the arms that have something to do, and write their targets into out."""
        if self.act_id is None:
            return
        m, d = self.m, self.d
        P = self.poser
        for side in ("left", "right"):
            load = self.load(side)
            busy = load is not None or (self.mode == "reach" and side in self.hands) or self.arms.get(side, {}).get("on", False)
            w = self.stiff[side] = float(np.clip(self.stiff[side] + (DT if busy else -DT) / 0.4, 0.0, 1.0))
            i = self.arm(side)
            kp, kd = (1 - w) * S.KP[i] + w * ARM_KP, (1 - w) * S.KD[i] + w * ARM_KD
            a = self.act_id[i]
            m.actuator_gainprm[a, 0], m.actuator_biasprm[a, 1], m.actuator_biasprm[a, 2] = kp, -kp, -kd
            if w <= 0.0:
                continue
            if self.mode == "reach" and side in self.hands:
                # the plan says where the hand should be in the room at this moment; the arm brings it there from where
                # the body really is, so a swaying hip or a bent knee does not move the hand
                off = self.kw.get("offset", HAND)
                wp, wR = P.hand(np.concatenate([self.stream.now[:7], rq]), side, off)
                wp = wp - self.fix[side]                            # (what the body leans further is not the arm's goal)
                hp, hR = P.hand(self.pose(), side, off)
                jp, jr = np.zeros((3, P.m.nv)), np.zeros((3, P.m.nv))
                mujoco.mj_jac(P.m, P.d, jp, jr, hp, P.body[side])
                J = np.concatenate([jp[:, P.va[i]], 0.2 * jr[:, P.va[i]]])
                e = np.concatenate([np.clip(wp - hp, -0.06, 0.06), 0.2 * np.clip(rot_err(wR, hR), -0.4, 0.4)])
                step = np.linalg.solve(J.T @ J + 0.0025 * np.eye(7), J.T @ e)
                self.corr[side] = np.clip(self.corr[side] + CORR * DT * step, -1.0, 1.0)
            else:
                self.corr[side] *= 1 - DT / 0.5
            tau = d.qfrc_bias[self.va[i]].copy()                    # what the arm's own weight and swing ask for
            if load is not None:
                jac = np.zeros((3, m.nv))
                mujoco.mj_jac(m, d, jac, None, np.asarray(load[1], float), self.hand_body[side])
                tau += jac[2, self.va[i]] * load[0] * 9.81
                j = np.arange(12, 15)                               # and the waist carries it too
                out[j] += w * np.clip(jac[2, self.va[j]] * load[0] * 9.81 / S.KP[j], -0.5, 0.5)
            out[i] = (1 - w) * out[i] + w * (np.clip(rq[i] + self.corr[side], P.lo[i], P.hi[i]) + (tau + kd * rdq[i]) / kp)

    # ------------------------------------------------------------------------------------------- how it went
    @property
    def busy(self):
        return self.mode in ("walk", "mark", "steps", "climb") or self.stream.left > 0

    def hand(self, side="right", offset=HAND):
        """Where a hand's point really is (world) and the hand's rotation."""
        p, R = self.poser.hand(self.pose(), side, offset)
        return p + [0, 0, self.ground()], R

    def upright(self):
        q = self.d.qpos[3:7]
        return float(1 - 2 * (q[1] ** 2 + q[2] ** 2))
