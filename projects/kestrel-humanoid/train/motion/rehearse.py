"""Trying a movement in its head before doing it.

    r = Rehearsal(body)
    out = r.play([(1.5, pose), (1.0, pose2)])           # or r.track(poses at 50 Hz)
    out.ok, out.why, out.lean

The robot keeps a private copy of its own body (the same 35 kg, motors and tracker, standing on a bare floor) and runs a
movement there first, from the pose it is in and with what it carries in its hand. That takes about a third of the time the
movement itself takes. What it cannot do on its feet there it does not try for real: it goes slower, or says so.
It knows nothing of furniture: that is what looking (housebot.close_by) is for.
"""
from __future__ import annotations

import copy
import math
from dataclasses import dataclass

import numpy as np

from . import g1 as G
from . import sonic as S

DT = 0.02
TILT = 0.9                  # rad off what the movement itself asks for: past this it is falling (quick leans lag 0.45)
MARGIN = 1.2                # it must also work this much faster: some room for what the copy gets wrong


@dataclass
class Outcome:
    ok: bool
    why: str = ""
    lean: float = 0.0       # the furthest its torso got from the way the movement has it (rad)
    miss: float = 0.0       # how far the hands end from where the movement has them (m)
    secs: float = 0.0


class Rehearsal:
    def __init__(self, body):
        import mujoco
        from .body import Body
        self.mj, self.real = mujoco, body
        self.m = m = mujoco.MjModel.from_xml_string(G.build_xml())
        self.d = mujoco.MjData(m)
        _, self.qa, self.va, *_ = G.joint_info(m)
        S.Sonic.tune(m, self.va, np.arange(29))
        sonic = copy.copy(body.sonic)                       # the same network, its own memory
        sonic.reset()
        self.b = Body(m, self.d, self.qa, self.va, bricks=body.bricks, sonic=sonic)
        self.b.act_id, self.b.hand_body = np.arange(29), {s: m.body(f"{s}_wrist_yaw_link").id for s in ("left", "right")}
        self.hand = {s: m.body(f"{s}_wrist_yaw_link").id for s in ("left", "right")}
        self.up = self.b.poser.body["torso"]

    def _begin(self):
        """Stand as the real robot stands now, on the floor's own height."""
        d, r = self.d, self.real
        self.mj.mj_resetData(self.m, d)
        p = r.pose()
        d.qpos[:7], d.qpos[self.qa] = p[:7], p[7:]
        d.qvel[:6], d.qvel[self.va] = r.d.qvel[:6], r.d.qvel[r.va]
        self.mj.mj_forward(self.m, d)
        self.b.reset()
        self.b.stream.start(r.stream.now)                   # the wanted pose and what the motors add to hold it, too
        self.b.sonic.hist, self.b.sonic.action = copy.copy(r.sonic.hist), r.sonic.action.copy()
        self.b.trim = r.trim.copy()
        self.b.stream.anchor(self.b.pose())
        self.b.corr = {k: v.copy() for k, v in r.corr.items()}
        self.b.stiff = dict(r.stiff)
        self.b.mode = "pose"

    def _run(self, secs):
        d, b, m = self.d, self.b, self.m
        held = {s: (x[0], np.asarray(x[1]) - self.real.d.xpos[self.real.hand_body[s]])
                for s in self.hand if (x := self.real.load(s)) is not None}
        b.load = lambda s: (held[s][0], d.xpos[self.hand[s]] + held[s][1]) if s in held else None
        worst, slips = 0.0, b.slips
        for k in range(int(round(secs / DT))):
            d.xfrc_applied[:] = 0.0
            for s, (kg, off) in held.items():               # the weight in the hand, where it hangs
                f = np.array([0.0, 0.0, -9.81 * kg])
                d.xfrc_applied[self.hand[s], :3], d.xfrc_applied[self.hand[s], 3:] = f, np.cross(off, f)
            d.ctrl[:] = b.act()
            self.mj.mj_step(m, d, 4)
            b.poser.fk(b.stream.now)
            want = b.poser.d.xmat[self.up].reshape(3, 3)[:, 2].copy()
            real = d.xmat[m.body("torso_link").id].reshape(3, 3)[:, 2]
            worst = max(worst, math.acos(float(np.clip(want @ real, -1, 1))))
            if d.qpos[2] < 0.2 or worst > TILT:
                return Outcome(False, "falls", worst, 9.9, (k + 1) * DT)
        miss = max(float(np.linalg.norm(b.poser.hand(b.stream.now, s)[0] - b.hand(s)[0])) for s in ("left", "right"))
        return Outcome(b.slips == slips, "has to step to stay up" if b.slips > slips else "", worst, miss, secs)

    def play(self, keys, after=2.0, margin=MARGIN):
        out = None
        for quick in (1.0, margin) if margin > 1 else (1.0,):
            self._begin()
            self.b.play([(t / quick, p) for t, p in keys])
            r = self._run(sum(t for t, _ in keys) / quick + after)
            if not r.ok:
                return r
            out = out or r
        return out

    def track(self, poses, lead=0.5, after=2.0):
        self._begin()
        self.b.play([(lead, poses[0])])
        self.b.stream.line = np.concatenate([self.b.stream.line, poses])
        out = self._run(lead + len(poses) * DT + after)
        if not out.ok and out.why != "falls":               # a movement with steps in it may well step
            out.ok = True
        return out
