"""Whole-body poses for the G1 from what the body should achieve, not from joint angles.

    p = Poser().solve(start, feet=..., right=point, right_rot=R, height=0.6, com=True)

Gives a full pose (36 numbers, see bricks.py) with both feet flat where they are told to be, the centre of mass over
them, the hands on their points, and everything else as close to a relaxed stance as that allows. All 29 joints take
part, so a low shelf is reached by bending knees and waist together and a sideways one by turning the waist, without
anybody listing crouches or arm swings. The result is a target for MotionBricks (bricks.py) or for a direct blend.

Damped least squares on MuJoCo's own Jacobians; about 5 ms per solve.
"""
from __future__ import annotations

import numpy as np

from . import bricks as B
from . import g1 as G
from . import sonic as S

HAND = np.array([0.15, 0.0, -0.02])                 # the hook point, in the wrist-yaw link's frame
SOLE = np.array([0.035, 0.0, -0.035])               # the middle of the sole, in the ankle-roll link's frame
ARMS = {"left": S.L_ARM, "right": S.R_ARM}


def rot_err(R_des, R):
    """Rotation vector (world) from R to R_des."""
    E = R_des @ R.T
    v = 0.5 * np.array([E[2, 1] - E[1, 2], E[0, 2] - E[2, 0], E[1, 0] - E[0, 1]])
    s, c = np.linalg.norm(v), 0.5 * (np.trace(E) - 1)
    if s < 1e-6:
        return v if c > 0 else np.array([np.pi, 0, 0])
    return v / s * np.arctan2(s, c)


def Rz(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


def Ry(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1.0, 0], [-s, 0, c]])


def Rx(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[1.0, 0, 0], [0, c, -s], [0, s, c]])


KNEE = 0.12                                         # rad, the straightest a knee is planned
LOOSE = 2.0                                         # what is left of the 15 with which a sole is kept level, in the air


class Poser:
    def __init__(self):
        import mujoco
        self.mj = mujoco
        self.m = m = mujoco.MjModel.from_xml_string(G.build_xml())
        self.d = mujoco.MjData(m)
        names, self.qa, self.va, self.rng, _ = G.joint_info(m)
        assert names == S.JOINTS
        self.body = {k: m.body(v).id for k, v in dict(
            left_foot="left_ankle_roll_link", right_foot="right_ankle_roll_link", left="left_wrist_yaw_link",
            right="right_wrist_yaw_link", pelvis="pelvis", torso="torso_link").items()}
        self.lo, self.hi = self.rng[:, 0] + 0.03, self.rng[:, 1] - 0.03
        self.lo[[3, 9]] = KNEE                      # never quite straight: from there a leg gets longer first when it bends,
        #                                             so the solver never bent it and swung the hip out instead
        self.stand = self._stand()

    # ------------------------------------------------------------------------------------------- forward kinematics
    def fk(self, pose):
        self.d.qpos[:7], self.d.qpos[self.qa] = pose[:7], pose[7:]
        self.mj.mj_kinematics(self.m, self.d)
        self.mj.mj_comPos(self.m, self.d)

    def frame(self, name):
        b = self.body[name]
        return self.d.xpos[b].copy(), self.d.xmat[b].reshape(3, 3).copy()

    def hand(self, pose, side="right", offset=HAND):
        """World position of a hand's point and the hand's rotation matrix."""
        self.fk(pose)
        p, R = self.frame(side)
        return p + R @ offset, R

    def feet(self, pose):
        """[(sole xyz, yaw)] left, right."""
        self.fk(pose)
        out = []
        for s in ("left_foot", "right_foot"):
            p, R = self.frame(s)
            out.append((p + R @ SOLE, float(np.arctan2(R[1, 0], R[0, 0]))))
        return out

    def com(self, pose):
        self.fk(pose)
        return self.d.subtree_com[self.body["pelvis"]].copy()

    def _stand(self):
        """The relaxed stance, soles flat on z = 0, pelvis over the origin."""
        p = B.STAND.copy()
        for _ in range(3):
            f = self.feet(p)
            p[2] -= 0.5 * (f[0][0][2] + f[1][0][2])
        return p

    def standing(self, x, y, yaw, z=0.0):
        p = B.move(self.stand, (0.0, 0.0), yaw, (x, y))
        p[2] += z
        return p

    # ------------------------------------------------------------------------------------------- the solver
    def solve(self, start, feet=None, left=None, right=None, left_rot=None, right_rot=None, height=None, lean=None,
              face=None, hip=None, com=True, offset=HAND, like=None, iters=40, freeze=(), hand_w=30.0, rot_w=4.0, post_w=0.35, tall_w=0.8, up_w=1.0,
              loose=(0.0, 0.0), turn_w=None):
        """start: pose to begin from. feet: [(sole xyz, yaw)] (default: where start has them; a third
        number tips the toes down, rad). left/right: world points
        for the hand points; *_rot: rotation matrices for the hands. height: pelvis height above the soles; lean: torso
        pitch (rad, forward); face: torso heading. com: True for the weight over the middle of the feet, a floor point to
        put it there, False to let it be. hip: a point for the pelvis (sitting: on the seat). freeze: joint indices to leave as they are.
        turn_w: how firmly the right hand keeps its turn about its own y axis, the line across the palm (default: rot_w).
        A handle held across the top turns in the fingers, so little: the arm may point down or ahead as suits it.
        loose: how little it matters (0..1) whether each sole is level; a foot in the air need not be."""
        mj, m, d = self.mj, self.m, self.d
        p = np.array(start, float)
        feet = self.feet(p) if feet is None else feet
        like = self.stand[7:] if like is None else like
        mid = 0.5 * (feet[0][0][:2] + feet[1][0][:2])
        yaw = float(np.arctan2(*(np.sin([feet[0][1], feet[1][1]]).sum(), np.cos([feet[0][1], feet[1][1]]).sum())))
        ground = min(feet[0][0][2], feet[1][0][2])
        nv = m.nv
        reg = np.full(nv, 0.05)                      # how reluctantly each degree of freedom moves
        reg[self.va[S.WAIST]] = 0.08
        jp, jr = np.zeros((3, nv)), np.zeros((3, nv))
        hold = self.va[list(freeze)] if len(freeze) else None
        for it in range(iters):
            self.fk(p)
            firm = hand_w * (1 if it < 0.5 * iters else 4)     # first a good pose, then exactly there
            rows, errs = [], []

            def add(J, e, w):
                rows.append(w * J)
                errs.append(w * np.atleast_1d(e))
            for k, name in enumerate(("left_foot", "right_foot")):
                x, R = self.frame(name)
                pt = x + R @ SOLE
                mj.mj_jac(m, d, jp, jr, pt, self.body[name])
                add(jp.copy(), np.clip(feet[k][0] - pt, -0.1, 0.1), 40.0)
                flat = Rz(feet[k][1]) if len(feet[k]) < 3 else Rz(feet[k][1]) @ Ry(feet[k][2])
                level = 15.0 * np.eye(3) - loose[k] * (15.0 - LOOSE) * (np.eye(3) - np.outer(R[:, 2], R[:, 2]))
                add(level @ jr, level @ np.clip(rot_err(flat, R), -0.3, 0.3), 1.0)
            for side, tgt, rot in (("left", left, left_rot), ("right", right, right_rot)):
                x, R = self.frame(side)
                if tgt is not None:
                    pt = x + R @ offset
                    mj.mj_jac(m, d, jp, jr, pt, self.body[side])
                    e = np.asarray(tgt) - pt
                    n = np.linalg.norm(e)
                    add(jp.copy(), e * min(1.0, 0.12 / max(n, 1e-9)), firm)
                if rot is not None:
                    mj.mj_jac(m, d, jp, jr, x, self.body[side])
                    if side == "right" and turn_w is not None:
                        W = rot_w * np.eye(3) + (turn_w - rot_w) * np.outer(R[:, 1], R[:, 1])
                        add(W @ jr, W @ np.clip(rot_err(rot, R), -0.4, 0.4), 1.0)
                    else:
                        add(jr.copy(), np.clip(rot_err(rot, R), -0.4, 0.4), rot_w)
            if com is not False:
                over = mid if com is True else np.asarray(com, float)
                mj.mj_jacSubtreeCom(m, d, jp, self.body["pelvis"])
                c = d.subtree_com[self.body["pelvis"]]
                add(jp[:2].copy(), np.clip(over - c[:2], -0.08, 0.08), 20.0)
            x, R = self.frame("pelvis")
            mj.mj_jacBody(m, d, jp, jr, self.body["pelvis"])
            if hip is not None:
                add(jp.copy(), np.clip(np.asarray(hip) - x, -0.08, 0.08), 20.0)
            elif height is not None:
                add(jp[2:3].copy(), np.clip(ground + height - x[2], -0.08, 0.08), 12.0)
            else:                                     # as tall as the rest allows
                add(jp[2:3].copy(), np.clip(ground + self.stand[2] - x[2], -0.08, 0.08), tall_w)
            add(jr.copy(), np.clip(rot_err(Rz(yaw), R), -0.3, 0.3), up_w)
            xt, Rt = self.frame("torso")
            mj.mj_jacBody(m, d, jp, jr, self.body["torso"])
            want = Rz(yaw if face is None else face) @ Ry(lean or 0.0)
            add(jr.copy(), np.clip(rot_err(want, Rt), -0.3, 0.3), up_w if lean is None and face is None else 8.0)
            post = np.zeros((29, nv))
            post[np.arange(29), self.va] = 1.0
            add(post, like - p[7:], post_w)
            J, e = np.concatenate(rows), np.concatenate(errs)
            H = J.T @ J + np.diag(reg)
            g = J.T @ e
            if hold is not None:
                H[hold], H[:, hold], g[hold] = 0, 0, 0
                H[hold, hold] = 1.0
            dv = np.linalg.solve(H, g)
            for _ in range(3):                        # a joint at its limit stays there and the others do the work
                j = p[7:]
                stop = self.va[((j <= self.lo + 1e-6) & (dv[self.va] < 0)) | ((j >= self.hi - 1e-6) & (dv[self.va] > 0))]
                if np.abs(dv[stop]).max(initial=0.0) < 1e-9:
                    break
                H[stop], H[:, stop], g[stop] = 0, 0, 0
                H[stop, stop] = 1.0
                dv = np.linalg.solve(H, g)
            dv *= min(1.0, 0.35 / max(np.abs(dv).max(), 1e-9))
            q = d.qpos.copy()
            mj.mj_integratePos(m, q, dv, 1.0)
            p[:7], p[7:] = q[:7], np.clip(q[self.qa], self.lo, self.hi)
            if np.abs(dv).max() < 2e-4 and firm > hand_w:
                break
        return p

    def miss(self, pose, side, point, offset=HAND):
        return float(np.linalg.norm(self.hand(pose, side, offset)[0] - np.asarray(point)))
