"""Steps and stairs for a walk that was planned on a flat floor.

MotionBricks knows nothing of the floor: it plans as if it were flat for ever. This takes such a plan and bends it onto
the floor that is really there, the way a person's walk bends:

* a foot that would come down across an edge comes down a little earlier or later, wholly on one level;
* a swinging foot goes over the edge in its way, not through it;
* the hips rise and sink between the levels the two feet stand on, and never higher than the lower leg can reach;
* the legs are then solved to put the feet there. Everything above the hips stays as planned.

It works on any floor given as heights over (x, y) - a doorstep, a flight of stairs, a loose board - and leaves a plan
over flat ground untouched. About 3 ms for a second of movement.
"""
from __future__ import annotations

import numpy as np

from . import sonic as S

LEG = {"left": np.arange(6), "right": np.arange(6, 12)}
SOLE = np.array([0.035, 0.0, -0.035])
AHEAD, ASIDE = 0.085, 0.032                         # half the length and width of the sole's contact points
SAME = 0.02                                         # m: heights closer than this are one level. Rugs and door strips are best walked
#                                                     over as if flat (34 doorways: 2 falls; bent onto a 1.5 cm strip, 5 in 29)
RISER = 0.15                                        # m: the most one step goes up or down
MARGINS = (0.03, 0.012, 0.0)                        # m the sole keeps from an edge, if there is room
CLEAR = 0.08                                        # m a swinging foot is told to keep over what it crosses (it stays a few cm lower)


def smooth(x, sigma):
    """Gaussian along time, the ends held."""
    r = int(3 * sigma)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    p = np.pad(x, [(r, r)] + [(0, 0)] * (x.ndim - 1), mode="edge")
    return np.apply_along_axis(lambda v: np.convolve(v, k, "valid"), 0, p)


def ease(u):
    u = np.clip(u, 0.0, 1.0)
    return u * u * (3 - 2 * u)


def mats(q):
    """Rotation matrices of quaternions (n, 4), w first."""
    w, x, y, z = q.T
    return np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
                     2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
                     2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)], -1).reshape(-1, 3, 3)


class Legs:
    """Both legs' kinematics for many poses at once, in the pelvis frame."""

    def __init__(self, poser):
        m = poser.m
        self.chain = {}
        for k, side in enumerate(("left", "right")):
            ids = [m.joint(S.JOINTS[j]).id for j in LEG[side]]
            body = [int(m.jnt_bodyid[j]) for j in ids]
            self.chain[side] = (m.body_pos[body].copy(), mats(m.body_quat[body]), m.jnt_axis[ids].copy())
        self.lo, self.hi = poser.lo[:12], poser.hi[:12]
        # the longest straight line from the hip to the ankle: with the knee almost straight
        q = np.zeros((1, 6))
        q[0, 3] = 0.12
        p, _, _, at = self.fk("left", q)
        self.reach = float(np.linalg.norm(p[0] - at[0, 0]))

    def fk(self, side, q):
        """Ankle position and rotation, and every joint's axis and place: (n, 3), (n, 3, 3), (n, 6, 3), (n, 6, 3)."""
        pos, rot, ax = self.chain[side]
        n = len(q)
        p, R = np.zeros((n, 3)), np.repeat(np.eye(3)[None], n, 0)
        axes, at = np.empty((n, 6, 3)), np.empty((n, 6, 3))
        for j in range(6):
            p = p + R @ pos[j]
            R = R @ rot[j]
            a, c, s = ax[j], np.cos(q[:, j])[:, None, None], np.sin(q[:, j])[:, None, None]
            K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
            axes[:, j], at[:, j] = R @ a, p
            R = R @ (np.eye(3) + s * K + (1 - c) * (K @ K))
        return p, R, axes, at

    def solve(self, side, q, goal, rot, iters=6):
        """Joint angles that bring the ankle to goal (n, 3) turned as rot (n, 3, 3), starting from q. The place counts
        for more than the angle of the foot."""
        lo, hi = self.lo[LEG[side]], self.hi[LEG[side]]
        q = q.copy()
        W = np.array([1, 1, 1, 0.2, 0.2, 0.2])
        for _ in range(iters):
            p, R, axes, at = self.fk(side, q)
            E = rot @ R.transpose(0, 2, 1)
            w = 0.5 * np.stack([E[:, 2, 1] - E[:, 1, 2], E[:, 0, 2] - E[:, 2, 0], E[:, 1, 0] - E[:, 0, 1]], -1)
            e = np.concatenate([np.clip(goal - p, -0.08, 0.08), np.clip(w, -0.4, 0.4)], 1) * W
            J = np.concatenate([np.cross(axes, p[:, None] - at), axes], 2).transpose(0, 2, 1) * W[None, :, None]
            A = J @ J.transpose(0, 2, 1) + 2e-5 * np.eye(6)
            q = np.clip(q + (J.transpose(0, 2, 1) @ np.linalg.solve(A, e[..., None]))[..., 0], lo, hi)
        return q


def turn(R, to, w):
    """R (n, 3, 3) turned the share w (n,) of the way towards `to`."""
    E = to @ R.transpose(0, 2, 1)
    v = np.stack([E[:, 2, 1] - E[:, 1, 2], E[:, 0, 2] - E[:, 2, 0], E[:, 1, 0] - E[:, 0, 1]], -1)
    s = np.linalg.norm(v, axis=1)
    a = np.arctan2(s, np.trace(E, axis1=1, axis2=2) - 1) * w
    k = v / np.maximum(s, 1e-9)[:, None]
    K = np.zeros_like(R)
    K[:, 0, 1], K[:, 0, 2], K[:, 1, 0] = -k[:, 2], k[:, 1], k[:, 2]
    K[:, 1, 2], K[:, 2, 0], K[:, 2, 1] = -k[:, 0], -k[:, 1], k[:, 0]
    return (np.eye(3) + np.sin(a)[:, None, None] * K + (1 - np.cos(a))[:, None, None] * (K @ K)) @ R


def runs(b):
    """[(first, last)] of the stretches where b holds."""
    d = np.flatnonzero(np.diff(np.r_[0, b.astype(int), 0]))
    return list(zip(d[::2], d[1::2] - 1))


class Terrain:
    def __init__(self, poser, heights):
        """heights(xs, ys): floor heights for arrays of points."""
        self.legs, self.heights = Legs(poser), heights

    def under(self, x, y, yaw, margin=0.0):
        """Floor heights under a sole: (n points, 9)."""
        f, s = np.meshgrid([-AHEAD - margin, 0.0, AHEAD + margin], [-ASIDE - margin / 2, 0.0, ASIDE + margin / 2])
        f, s = f.ravel(), s.ravel()
        x, y, yaw = (np.atleast_1d(np.asarray(v, float))[:, None] for v in (x, y, yaw))
        c, n = np.cos(yaw), np.sin(yaw)
        X, Y = x + c * f - n * s, y + n * f + c * s
        return self.heights(X.ravel(), Y.ravel()).reshape(X.shape)

    def footfall(self, x, y, yaw, down, level=None):
        """(dx, dy, height): how to move a footfall so that the whole sole is on one level. down: the way goes down
        (then rather a little further on, past the edge). level: the height it was told to come down on, if any."""
        k = np.arange(-22, 23) * 0.01 if level is not None else np.arange(-15, 16) * 0.01
        k = k[np.argsort(np.abs(k - (0.02 if down else 0.0)), kind="stable")]
        for margin in MARGINS:
            for along in (True, False):
                g = k if along else k[np.abs(k) <= 0.10]
                dx, dy = (g * np.cos(yaw), g * np.sin(yaw)) if along else (-g * np.sin(yaw), g * np.cos(yaw))
                h = self.under(x + dx, y + dy, np.full(len(g), yaw), margin)
                ok = np.flatnonzero((np.ptp(h, axis=1) < SAME) & (level is None or np.abs(h.mean(1) - level) < SAME))
                if len(ok):
                    return float(dx[ok[0]]), float(dy[ok[0]]), float(h[ok[0]].mean())
        if level is not None:
            return self.footfall(x, y, yaw, down)
        return 0.0, 0.0, float(np.max(self.under(x, y, yaw)))

    def bend(self, line, real=None, was=None, landing=None):
        """Leg angles for the poses `line` (n, 36) (50 Hz, heights over a flat floor) on the real floor, and what moved.
        real: heights of the floor under the feet as they stand now (left, right); was: `moved` at the first pose from
        the last call, to go on from; landing: {side: (x, y, height)} where a foot was told to come down last time - one
        that is in the air keeps to that level. Returns (None, None, {}) on flat ground."""
        landing = landing or {}
        aims = {}
        n = len(line)
        R = mats(line[:, 3:7])
        P = line[:, :3]
        hip = self.heights(P[:, 0], P[:, 1])
        feet = {}
        for side in ("left", "right"):
            p, Rf, _, at = self.legs.fk(side, line[:, 7:][:, LEG[side]])
            sole = P + np.einsum("nij,nj->ni", R, p + Rf @ SOLE)
            fwd = np.einsum("nij,nj->ni", R, Rf[:, :, 0])
            feet[side] = dict(p=p, R=Rf, hip=at[:, 0], sole=sole, yaw=np.arctan2(fwd[:, 1], fwd[:, 0]))
        flat = max(np.ptp(np.concatenate([hip] + [self.under(f["sole"][:, 0], f["sole"][:, 1], f["yaw"], 0.05).ravel()
                                                  for f in feet.values()])), 0.0) < SAME
        if flat and (was is None or max(np.abs(was[[0, 1, 3, 4, 5, 7, 8, 9]]).max(), np.abs(was[[2, 6]] - was[10]).max()) < 0.004):
            return None, None, {}
        M = np.zeros((n, 14))                       # left foot dx dy level lift, right foot the same, hips dx dy level,
        #                                             how much each foot is crossing an edge (0..1), and climbing (0 or 1)
        stand, level_foot = {}, {}
        ahead = np.concatenate([hip[len(hip) // 3:]] + [self.heights(f["sole"][-n // 2:, 0], f["sole"][-n // 2:, 1]) for f in feet.values()])
        rising = ahead.max() > (min(real) if real is not None else hip[0]) + SAME and ahead[-1] > ahead.min() - SAME
        ground, falls = {}, {"left": [], "right": []}
        for side, f in feet.items():
            s = f["sole"]
            v = np.linalg.norm(np.gradient(s[:, :2], axis=0), axis=1) * S.RATE if n > 2 else np.zeros(n)
            on = (s[:, 2] < 0.035) & (v < 0.45)
            for a, b in runs(~on):                  # a flicker is no step
                if b - a < 3 and a > 0 and b < n - 1:
                    on[a:b + 1] = True
            for a, b in runs(on):
                if b - a < 2 and a > 0 and b < n - 1:
                    on[a:b + 1] = False
            ground[side] = on
        # the footfalls of both feet in their order: each at most one riser above or below where the other one stands (a
        # stride on the flat is longer than a tread, and would take two at once)
        order = [(a, b, side) for side, on in ground.items() for a, b in runs(on)]
        for side, on in ground.items():             # still in the air at the end of the plan: as if it came down there
            if not on[-1]:
                order.append((n - 1, n - 1, side))
        at = {side: (float(was[4 * k + 2]) if was is not None else float(hip[0])) for k, side in enumerate(feet)}
        if real is not None:
            at = {side: (real[k] if ground[side][0] else at[side]) for k, side in enumerate(feet)}
        for a, b, side in sorted(order):
            k, f, other = (0, feet["left"], "right") if side == "left" else (1, feet["right"], "left")
            if a == 0 and real is not None:         # it stands there already
                falls[side].append((a, b, *(was[4 * k:4 * k + 2] if was is not None else (0.0, 0.0)), real[k]))
                continue
            c = (a + b) // 2
            x, y, yaw = f["sole"][c, 0], f["sole"][c, 1], f["yaw"][c]
            here = float(self.heights(np.array([x]), np.array([y]))[0])
            d = self.footfall(x, y, yaw, here < at[other] - SAME)
            if side in landing and side not in aims and not ground[side][0]:
                if abs(d[2] - landing[side][2]) > SAME:         # in the air it does not change its mind about where to
                    d = self.footfall(x, y, yaw, False, landing[side][2])
            elif abs(d[2] - at[other]) > RISER:
                z = self.heights(x + np.arange(-30, 31) * 0.01 * np.cos(yaw), y + np.arange(-30, 31) * 0.01 * np.sin(yaw))
                z = z[np.abs(z - at[other]) <= RISER]
                if len(z):
                    d = self.footfall(x, y, yaw, False, float(z.max() if d[2] > at[other] else z.min()))
            falls[side].append((a, b, *d))
            at[side] = d[2]
            if side not in aims:
                aims[side] = (x + d[0], y + d[1], d[2])
        for k, side in enumerate(("left", "right")):
            f, on, s, falls_ = feet[side], ground[side], feet[side]["sole"], falls[side]
            if falls_[0][0] > 0:                    # in the air at the start: it goes on from where it was
                falls_.insert(0, (0, 0, *(was[4 * k:4 * k + 3] if was is not None else (0.0, 0.0, hip[0]))))
            t = np.arange(n)
            level_foot[side] = np.zeros(n)
            for (a, b, dx, dy, z) in falls_:
                M[a:b + 1, 4 * k:4 * k + 3] = dx, dy, z
            for (a0, b0, x0, y0, z0), (a1, b1, x1, y1, z1) in zip(falls_[:-1], falls_[1:]):
                i = t[b0 + 1:a1]
                if not len(i):
                    continue
                u = (i - b0) / (a1 - b0)
                w = ease(u)
                M[i, 4 * k], M[i, 4 * k + 1] = x0 + (x1 - x0) * w, y0 + (y1 - y0) * w
                M[i, 4 * k + 2] = z0 + (z1 - z0) * (ease(u / 0.6) if z1 > z0 else ease((u - 0.35) / 0.65))
                # over whatever is in the way
                X, Y = s[i, 0] + M[i, 4 * k], s[i, 1] + M[i, 4 * k + 1]
                need = self.under(X, Y, f["yaw"][i], 0.05).max(1) + CLEAR * np.minimum(1.0, 5 * np.minimum(u, 1 - u))
                lift = np.maximum(0.0, need - (s[i, 2] + M[i, 4 * k + 2]))
                if a0 == 0 and b0 == 0 and was is not None:         # part of this step was taken already
                    u = np.maximum(u, 0.3)
                if rising:                          # (going down, toes first is right)
                    level_foot[side][i] = np.minimum(1.0, np.minimum(u / 0.25, (1 - u) / 0.15))
                if lift.max() > 0:
                    e = np.pad(lift, 3, mode="constant")
                    e = np.max([np.roll(e, r) for r in range(-2, 3)], axis=0)
                    e = np.convolve(e, np.ones(5) / 5, "same")[3:-3]
                    M[i, 4 * k + 3] = np.maximum(e * np.minimum(1.0, 6 * (1 - u)), 0.0)
            near = on.copy()                        # standing, or about to
            for a, b in runs(on):
                near[max(0, a - 6):b + 1] = True
            stand[side] = near
        L, Q = M[:, 0:4], M[:, 4:8]
        dist = [np.linalg.norm(feet[s]["sole"][:, :2] + M[:, 4 * k:4 * k + 2] - P[:, :2], axis=1) + 0.05
                for k, s in enumerate(("left", "right"))]
        M[:, 8:10] = smooth(0.5 * (L[:, :2] + Q[:, :2]), 6)
        level = (L[:, 2] * dist[1] + Q[:, 2] * dist[0]) / (dist[0] + dist[1])
        for _ in range(2):                          # no higher than each standing leg can reach
            top = np.full(n, np.inf)
            for k, side in enumerate(("left", "right")):
                f = feet[side]
                d = np.einsum("nij,nj->ni", R, f["p"] - f["hip"])        # hip to ankle in the world, as planned
                h = np.linalg.norm(d[:, :2] + M[:, 4 * k:4 * k + 2] - M[:, 8:10], axis=1)
                far = max(self.legs.reach, 0.0)
                up = np.sqrt(np.maximum(far ** 2 - h ** 2, 0.05))       # hip over ankle at most
                room = up + d[:, 2] + M[:, 4 * k + 2] + M[:, 4 * k + 3]
                top = np.where(stand[side], np.minimum(top, room), top)
            over = np.pad(np.maximum(0.0, level - top), 4, mode="edge")
            over = np.max([over[4 + r:4 + r + n] for r in range(-4, 5)], axis=0)
            level = smooth(level - over, 4)
        M[:, 10] = level
        M[:, 11], M[:, 12], M[:, 13] = level_foot["left"], level_foot["right"], float(rising)
        if was is not None:                         # go on from where the last plan had got to
            fade = 1 - ease(np.arange(n) / 12)[:, None]
            M += (was - M[0]) * fade
        q = np.empty((n, 12))
        for k, side in enumerate(("left", "right")):
            f = feet[side]
            move = np.stack([M[:, 4 * k] - M[:, 8], M[:, 4 * k + 1] - M[:, 9], M[:, 4 * k + 2] + M[:, 4 * k + 3] - M[:, 10]], 1)
            # over an edge a foot goes level, its toes a little up: a walking foot swings toes down and would catch
            c, s, up = np.cos(f["yaw"]), np.sin(f["yaw"]), 0.10
            z, o = np.zeros(n), np.ones(n)
            flat_foot = np.stack([c * np.cos(up), -s, -c * np.sin(up), s * np.cos(up), c, -s * np.sin(up), o * np.sin(up), z, o * np.cos(up)],
                                 -1).reshape(-1, 3, 3)
            rot = turn(f["R"], R.transpose(0, 2, 1) @ flat_foot, M[:, 11 + k])
            goal = f["p"] + (f["R"] - rot) @ SOLE + np.einsum("nji,nj->ni", R, move)
            q[:, LEG[side]] = self.legs.solve(side, line[:, 7:][:, LEG[side]], goal, rot)
        return q, M, aims
