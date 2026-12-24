"""One careful step after another: stairs, doorsteps, anything a foot can be put on.

MotionBricks plans on a flat floor and SONIC (sonic.py) feels only joints and tilt, so a flight of stairs is beyond the
two of them: the tracker keeps walking as if the tread were not there. This is the other way to climb, the one people use
in the dark: the weight goes over one foot and settles, the other foot goes to its place, and only what is really there
decides when the next thing happens. The body is balanced at every moment, so it may stop anywhere.

How: a reference (feet, weight, an upright back) is solved into joint angles 50 times a second (pose.py). The push that
keeps the real weight on the reference is shared out over the soles that stand, inside what friction and the edges of the
feet allow (a non-negative least squares problem, as in Ott et al. 2011), and the joints get the torques that make it,
on top of soft springs towards the reference. Nothing is trained; it needs numpy, scipy and MuJoCo's Jacobians.
"""
from __future__ import annotations

import math

import numpy as np
from scipy.optimize import nnls

from . import sonic as S
from .pose import SOLE, Rz, rot_err

DT = 1.0 / S.RATE
G = 9.81
MU = 0.5                                            # friction it counts on (a wooden floor has 0.7 and more)
CORNERS = np.array([[0.11, 0.022, -0.035], [0.11, -0.022, -0.035], [-0.045, 0.027, -0.035], [-0.045, -0.027, -0.035]])
SIDES = ("left", "right")
ARMS = np.arange(15, 29)                            # they stay as they are: left free, the solver throws them about as
#                                                     counterweights, and what they carry with them


def ease(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


class Climber:
    TRACK = 2.5                                     # how hard the point where it would come to rest is steered
    KP, KD = 50.0, 14.0                             # the weight's height: 1/s2, 1/s
    KR, DR = np.array([160.0, 160.0, 20.0]), np.array([12.0, 12.0, 1.5])    # the back: N m/rad, N m s/rad
    BACK = 6.0                                      # how much an upright back counts, 1/m, against the push on the weight
    NEAR, SETTLE, STILL = 0.012, 0.012, 0.15        # a foot is lifted when the plan is this near (m) the other one's middle, and
                                                    # the weight would come to rest this near it, and is this slow (m/s)
    RISE, SINK = 0.25, 0.25                         # m/s the hips go up and down, at most
    UPRIGHT = 3.0                                   # how much it minds leaning (pose.py)
    TALL = 0.02                                     # m it stands lower than straight up
    TIP = 0.35                                      # rad the toes hang while a foot comes off a higher step: held flat behind
                                                    # and above the body it has no ankle left, and the hip hitches up 30 degrees
    CLEAR = 0.05                                    # m a foot passes over the higher of the two treads
    START, SHIFT, STOP = 0.015, 0.30, 6.0           # the weight from foot to foot: pushed off from this far (m) outside the
                                                    # middle of a sole, m/s at most, and slower by this much per m to go (1/s)
    HOLD = 0.0                                      # s a foot waits in the air
    LIFT, ACROSS, LOWER = 0.35, 0.70, 0.35          # m/s: a foot on its way
    GAIN = 200.0                                    # N m/rad at hip and knee, 60 at the ankle

    def __init__(self, body):
        self.b, self.P = body, body.poser
        m = body.m
        root = m.body_rootid[m.jnt_bodyid[m.dof_jntid[body.va[0]]]]
        self.mass = float(m.body_subtreemass[root])
        self.legs = {"left": np.arange(0, 6), "right": np.arange(6, 12)}
        self.sole = {s: int(m.jnt_bodyid[m.dof_jntid[body.va[i[-1]]]]) for s, i in self.legs.items()}
        self.queue = []
        self.pause = False                          # somebody in the way: both feet stay down until this is off

    # ------------------------------------------------------------------------------------------- the plan
    def start(self, steps, arms=None):
        """steps: [(side, sole xyz in the world, yaw)]. arms: their 14 angles meanwhile (default: as they are)."""
        self.queue = [(s, np.asarray(p, float), float(y)) for s, p, y in steps]
        q = self.real()
        if arms is not None:
            q[22:] = arms
        self.ref = self.P.solve(q, feet=self.P.feet(q), like=self.like(q), freeze=ARMS)
        self.feet = {s: (p.copy(), y) for s, (p, y) in zip(SIDES, self.P.feet(q))}      # where they stand, or should be
        self.loose = {"left": 0.0, "right": 0.0}    # a foot in the air need not be level: far out to one side, or lifted two
        #                                             treads, the ankle cannot do it, and the hips hitched 30 degrees instead
        self.firm = {"left": 0.3, "right": 0.3}     # s it has stood
        self.tip = {"left": 0.0, "right": 0.0}      # rad, toes down
        self.up = {"left": 0.0, "right": 0.0}       # 1: this foot is in the air
        self.com = self.P.com(q)[:2].copy()
        self.rest, self.vrest = self.com.copy(), np.zeros(2)    # where the weight would come to rest (reference)
        self.was, self.cz = self.ref[7:].copy(), None
        self.phase, self.t, self.total = None, 0.0, 0.0
        self.failed = self.pause = False
        self.gains()
        self._next()

    def like(self, q):
        """A relaxed stance with the arms as they are (they may be carrying something)."""
        a = self.P.stand[7:].copy()
        a[15:] = q[7:][15:]
        return a

    def real(self):
        """The robot as it is: 36 numbers, height in the world."""
        d = self.b.d
        return np.concatenate([d.qpos[:7], d.qpos[self.b.qa] + self.b.zero])

    def gains(self, w=1.0):
        """Stiffer legs and waist while climbing (w = 1), SONIC's own (w = 0) afterwards."""
        m, a, g = self.b.m, self.b.act_id[:15], self.GAIN
        kp = np.array([g, g, g, g, 60.0, 60.0, g, g, g, g, 60.0, 60.0, 150.0, 150.0, 150.0])
        kd = np.array([4.0, 4.0, 4.0, 4.0, 2.0, 2.0, 4.0, 4.0, 4.0, 4.0, 2.0, 2.0, 6.0, 6.0, 6.0])
        self.kp, self.kd = np.concatenate([kp, S.KP[15:]]), np.concatenate([kd, S.KD[15:]])
        kp, kd = w * kp + (1 - w) * S.KP[:15], w * kd + (1 - w) * S.KD[:15]
        m.actuator_gainprm[a, 0], m.actuator_biasprm[a, 1], m.actuator_biasprm[a, 2] = kp, -kp, -kd
        return kp

    def _next(self):
        """The weight to the foot that stays, or between both when there is nothing left to do."""
        self.t = 0.0
        self.c0 = self.rest.copy()
        self.phase = "end"
        if self.queue:
            self.phase, self.side = "shift", self.queue[0][0]
            self.stay = "right" if self.side == "left" else "left"
        self.there = 0.0

    def _over(self):
        """Where the weight goes: over the foot that stays (a little inside its middle), or between both."""
        f = self.feet
        if self.phase == "end":
            return 0.5 * (f["left"][0][:2] + f["right"][0][:2])
        p, y = f[self.stay]
        return p[:2] + 0.004 * np.array([-math.sin(y), math.cos(y)]) * (1 if self.stay == "right" else -1)

    def _lift(self):
        """The foot goes up, across and down, one running into the next."""
        side, to, yaw = self.queue.pop(0)
        self.phase, self.t = "swing", 0.0
        self.p0, self.y0 = self.feet[side][0].copy(), self.feet[side][1]
        self.p1, self.y1 = to, self.y0 + (yaw - self.y0 + math.pi) % (2 * math.pi) - math.pi
        self.up[side] = 1.0
        self.hang = self.TIP if self.p0[2] - self.feet[self.stay][0][2] > 0.03 else 0.0
        self.top = max(self.p0[2], to[2]) + max(self.CLEAR, 0.03 + 0.095 * math.sin(self.hang))
        up, down = self.top - self.p0[2], self.top - to[2]
        self.tu, self.td = max(0.3, 1.5 * up / self.LIFT), max(0.35, 1.5 * down / self.LOWER)
        self.ta = max(0.3, 1.5 * float(np.linalg.norm(to[:2] - self.p0[:2])) / self.ACROSS)
        self.a0 = 0.7 * self.tu + self.HOLD
        self.d0 = self.a0 + (0.9 if self.p0[2] - to[2] > 0.02 else 0.8) * self.ta      # going down, the heel clears the edge first
        self.T = self.d0 + self.td

    def _advance(self, c, v):
        """Move the reference on by one control step; c, v: where the weight really is and goes."""
        self.t += DT
        self.total += DT
        old = self.rest.copy()
        real = dict(zip(SIDES, self.P.feet(self.q)))
        for s in SIDES:                             # a foot that stands is where it is
            if not self.up[s] and self.firm[s] > 0.2:
                p, y = self.feet[s]
                self.feet[s] = (p + 2.0 * DT * (real[s][0] - p), y + 2.0 * DT * ((real[s][1] - y + math.pi) % (2 * math.pi) - math.pi))
        to = self._over() if self.phase in ("shift", "end") else None
        if to is not None:
            # A sole is 5 cm wide, so it can only start the weight off gently, and the push follows what is asked a tenth of
            # a second late, so it has to be stopped gently too. A plan that asked for more was left behind, then overtaken.
            left, gone = to - self.rest, float(np.linalg.norm(self.rest - self.c0))
            far = float(np.linalg.norm(left))
            lag = float((self.rest - c[:2] - v[:2] / self.om) @ left) / max(far, 1e-6)
            fast = min(self.om * (gone + self.START), self.SHIFT, self.STOP * far) * min(1.0, max(0.0, 2.0 - lag / 0.015))
            self.rest = self.rest + left / max(far, 1e-6) * min(fast * DT, far)
            self.there = self.there + DT if far < 0.006 else 0.0
            off = Rz(self.feet[self.stay][1])[:2, :2].T @ (c[:2] + v[:2] / self.om - to)
            there = abs(off[0]) < 0.03 and abs(off[1]) < self.SETTLE and np.linalg.norm(v[:2]) < self.STILL
            if far < self.NEAR and (there or self.there > 3.0):
                if self.phase == "end":
                    self.phase = "done"
                elif not self.pause:
                    self._lift()
        elif self.phase == "swing":
            s, t = self.side, self.t
            self.rest = self._over()
            a = ease((t - self.a0) / self.ta)
            z = self.p0[2] + (self.top - self.p0[2]) * ease(t / self.tu) + (self.p1[2] - self.top) * ease((t - self.d0) / self.td)
            self.feet[s] = (np.array([*(self.p0[:2] + (self.p1[:2] - self.p0[:2]) * a), z]), self.y0 + (self.y1 - self.y0) * a)
            self.loose[s] = ease(t / 0.2) * ease((self.d0 + 0.5 * self.td - t) / 0.4)       # level again to land
            self.tip[s] = self.hang * ease(t / self.tu) * ease((self.d0 + 0.7 * self.td - t) / (0.6 * self.td))
            if t > self.T + 0.8:                    # no floor where one should be
                self.failed = True
            elif t > self.T:                        # further down, slowly, until it stands
                self.feet[s] = (self.feet[s][0] - [0, 0, 0.06 * (t - self.T)], self.y1)
            if t > self.d0 + 0.4 * self.td and self.touching(s) and real[s][0][2] < self.p1[2] + 0.02:
                self.up[s] = self.tip[s] = self.loose[s] = 0.0
                self.feet[s] = (np.array([*real[s][0][:2], self.p1[2]]), real[s][1])
                self._next()
        self.vrest = (self.rest - old) / DT
        self.com = self.com + self.om * DT * (self.rest - self.com)

    def touching(self, side):
        """Does that sole stand on something?"""
        m, d = self.b.m, self.b.d
        for k in range(d.ncon):
            c = d.contact[k]
            if self.sole[side] in (m.geom_bodyid[c.geom1], m.geom_bodyid[c.geom2]) and c.efc_address >= 0 and c.dist < 0.001:
                return True
        return False

    # ------------------------------------------------------------------------------------------- the control
    def act(self):
        """Joint targets (29, Unitree's zero) for the next 20 ms."""
        b, P, mj = self.b, self.P, self.P.mj
        m, d = P.m, P.d
        self.q = q = self.real()
        qd = np.zeros(m.nv)
        qd[:6], qd[P.va] = b.d.qvel[:6], b.d.qvel[b.va]
        P.fk(q)
        jp, jr = np.zeros((3, m.nv)), np.zeros((3, m.nv))
        mj.mj_jacSubtreeCom(m, d, jp, P.body["pelvis"])
        c, v = d.subtree_com[P.body["pelvis"]].copy(), jp @ qd
        mass = self.mass
        for s in SIDES:                             # what the hands carry belongs to the weight
            load = b.load(s)
            if load is not None:
                c = (c * mass + load[0] * np.asarray(load[1])) / (mass + load[0])
                mass += load[0]
        _, Rp = P.frame("pelvis")
        w = Rp @ qd[3:6]
        low = np.mean([self.feet[s][0][2] for s in SIDES if not self.up[s]])
        self.om = math.sqrt(G / max(0.4, c[2] - low))
        self._advance(c, v)
        lean = np.clip(c[:2] - P.com(q)[:2], -0.06, 0.06)
        feet = [(*self.feet[s], self.tip[s]) for s in SIDES]
        ground = min(f[0][2] for f in feet)
        under = min(ground, self.p1[2]) if self.phase == "swing" else ground        # stepping down, the hips go first: a leg
        tall = min(self.ref[2] + self.RISE * DT, max(self.ref[2] - self.SINK * DT,  # that has to reach for the tread misses it
                                                     under + P.stand[2] - self.TALL)) - ground
        ref = self.ref = P.solve(self.ref, feet=feet, com=self.com - lean, like=self.like(self.ref), height=tall, up_w=self.UPRIGHT, iters=4,
                                 freeze=ARMS, loose=[self.loose[s] for s in SIDES])
        cz = P.com(ref)[2]
        vz = min(0.4, max(-0.4, (cz - (cz if self.cz is None else self.cz)) / DT))
        self.cz = cz
        Rr, sole = P.frame("pelvis")[1], {s: P.frame(s + "_foot")[1] for s in SIDES}
        dq = np.clip((ref[7:] - self.was) / DT, -4, 4)
        self.was = ref[7:].copy()
        # the push on the weight, and the turn that keeps the back upright
        P.fk(q)
        # sideways the weight is a pendulum on its feet: what counts is where it would come to rest, c + v / om. Steering
        # that asks the soles only for what they can give; steering the weight itself threw it over the edge of a foot
        rest = c[:2] + v[:2] / self.om
        press = rest - self.vrest / self.om + self.TRACK * (rest - self.rest)       # where on the floor to push
        F = mass * np.array([*(self.om ** 2 * (c[:2] - press)), G + np.clip(self.KP * (cz - c[2]) - self.KD * (v[2] - vz), -4, 4)])
        T = self.KR * rot_err(Rr, Rp) - self.DR * w
        cols, where = [], []
        for s in SIDES:
            if self.up[s]:                          # (one that has come down pushes at once, felt or not: that keeps it down)
                continue
            x, R = P.frame(s + "_foot")
            for k in CORNERS:
                p = x + R @ k
                mj.mj_jac(m, d, jp, None, p, P.body[s + "_foot"])
                for e in ((MU, 0, 1), (-MU, 0, 1), (0, MU, 1), (0, -MU, 1)):
                    e = np.array(e, float)
                    cols.append(np.concatenate([e, self.BACK * np.cross(p - c, e)]))
                    where.append(jp.T @ e)
        A = np.array(cols).T
        n = A.shape[1]
        f, _ = nnls(np.concatenate([A, 0.02 * np.eye(n)]), np.concatenate([F, self.BACK * T, np.zeros(n)]))
        tau = b.d.qfrc_bias[b.va] - (np.array(where).T @ f)[P.va]
        self.push = f
        want = ref[7:].copy()
        for s in SIDES:                             # the foot in the air goes to its place in the room, whatever the hips do;
            self.firm[s] = 0.0 if self.up[s] else self.firm[s] + (DT if self.touching(s) else -DT)      # and so does one that
            self.firm[s] = min(0.3, max(0.0, self.firm[s]))                                             # bounced off again
            i = self.legs[s]
            if self.up[s] or self.firm[s] < 0.15:   # From the plan's own knee and hip, inside the joints' limits: stepping on
                x = q.copy()                        # from where the leg happened to be can wind a hip up to its stop
                x[7:][i] = ref[7:][i]
                for _ in range(4):
                    P.fk(x)
                    o, R = P.frame(s + "_foot")
                    p = o + R @ SOLE
                    mj.mj_jac(m, d, jp, jr, p, P.body[s + "_foot"])
                    J = np.concatenate([jp[:, P.va[i]], 0.3 * jr[:, P.va[i]]])
                    e = np.concatenate([np.clip(self.feet[s][0] - p, -0.08, 0.08), 0.3 * np.clip(rot_err(sole[s], R), -0.4, 0.4)])
                    go = np.ones(6, bool)           # a joint at its limit stays there and the others do the work
                    for _ in range(3):
                        dv = np.zeros(6)
                        dv[go] = np.linalg.solve(J[:, go].T @ J[:, go] + 1e-3 * np.eye(int(go.sum())), J[:, go].T @ e)
                        at = go & (((x[7:][i] <= P.lo[i] + 1e-6) & (dv < 0)) | ((x[7:][i] >= P.hi[i] - 1e-6) & (dv > 0)))
                        if not at.any():
                            break
                        go &= ~at
                    x[7:][i] = np.clip(x[7:][i] + dv, P.lo[i], P.hi[i])
                want[i] = q[7:][i] + np.clip(x[7:][i] - q[7:][i], -0.5, 0.5)
        out = want + (tau + self.kd * dq) / self.kp
        if Rp[2, 2] < 0.7:
            self.failed = True
        return out

    @property
    def done(self):
        return self.phase == "done"
