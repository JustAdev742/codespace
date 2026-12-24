"""MotionBricks: NVIDIA's motion generator for the Unitree G1, run on a plain CPU, as an endless stream of motion.

The network (MotionBricks, SIGGRAPH 2026; trained on about 700 hours of motion capture) does one thing: given the last
four poses and one to four poses to reach, it fills in 0.6 to 1.9 s of natural whole-body movement between them. It has
no list of tricks. Walking, crouching to a drawer, turning round with a tray or sitting down are the same call with a
different target pose, so whoever chooses the targets (Claude, a path follower, a hand that must reach a mug) decides
what the body does. NVIDIA runs it with TensorRT on an RTX card; onnxruntime runs the same file on a CPU in 0.05 to
0.15 s per call, which is still many times faster than the movement it makes.

  Bricks   one call: context poses and target poses in, motion out. The steps around the network (turning the last
           context pose to face +x, smoothing the root, making the ends meet the given poses exactly) follow NVIDIA's
           engine (github.com/NVlabs/motionbricks, Apache-2.0).
  Stream   the wanted motion as a 50 Hz timeline that sonic.py follows. Every plan starts from what is already playing,
           so movements chain without a jump, and is first moved to where the robot really stands: the tracker does not
           know its position, so this is what keeps the robot on its path.

A pose is 36 numbers, as in MuJoCo: pelvis x y z, quaternion w x y z, then the 29 joints of sonic.JOINTS.
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np

from . import fetch_bricks
from . import sonic as S

FPS = 30.0
MIN_TOKENS, MAX_TOKENS = 6, 16                      # one token is four frames
EDGE = 3                                            # raw frames before the last context and after the first target pose
ROOT_FILTER = np.array([-0.0465, 0.0639, 0.2827, 0.3998, 0.2827, 0.0639, -0.0465])     # keeps gait, drops > 8 Hz
FADE_S = 0.3                                        # joint corrections at the ends fade over this
STAND_Z = 0.756                                     # soles flat on the floor in the default joint pose
STAND = np.concatenate([[0, 0, STAND_Z, 1, 0, 0, 0], S.DEFAULT])


def yaw_dir(yaw, ahead, left):
    """A direction given from the body (ahead, left), on the floor."""
    c, s = np.cos(yaw), np.sin(yaw)
    return np.array([c * ahead - s * left, s * ahead + c * left])


def seconds(tokens):
    """How long a generation of this many tokens lasts, from the last context pose to the first target pose."""
    return (4 * tokens - 2 * EDGE - 1) / FPS


def tokens_for(secs):
    """The token count whose movement lasts closest to `secs`."""
    return int(np.clip(round((secs * FPS + 2 * EDGE + 1) / 4), MIN_TOKENS, MAX_TOKENS))


def yaw_of(q):
    """Heading of wxyz quaternions (..., 4): where the pelvis' forward axis points on the floor."""
    w, x, y, z = np.moveaxis(np.asarray(q, float), -1, 0)
    return np.arctan2(2 * (x * y + w * z), 1 - 2 * (y * y + z * z))


def yaw_quat(a):
    a = np.asarray(a, float) / 2
    return np.stack([np.cos(a), np.zeros_like(a), np.zeros_like(a), np.sin(a)], -1)


def wrap(a):
    return (np.asarray(a) + np.pi) % (2 * np.pi) - np.pi


def move(poses, about, turn, to):
    """Rigidly move poses on the floor: turn by `turn` about the point `about`, which then lands on `to`."""
    p = np.array(poses, float)
    c, s = math.cos(turn), math.sin(turn)
    d = p[..., :2] - about
    p[..., 0], p[..., 1] = to[0] + c * d[..., 0] - s * d[..., 1], to[1] + s * d[..., 0] + c * d[..., 1]
    p[..., 3:7] = S.qmul(yaw_quat(turn), p[..., 3:7])
    return p


def slerp(a, b, t):
    """Between wxyz quaternions, for small angles (neighbouring frames): normalised blend on the short side."""
    b = np.where((a * b).sum(-1, keepdims=True) < 0, -b, b)
    q = a * (1 - t) + b * t
    return q / np.linalg.norm(q, axis=-1, keepdims=True)


def sample(frames, rate, t):
    """Poses at times t (s) of an evenly sampled motion, clamped at both ends."""
    f = np.clip(np.asarray(t, float) * rate, 0, len(frames) - 1)
    i = np.minimum(f.astype(int), max(len(frames) - 2, 0))
    j = np.minimum(i + 1, len(frames) - 1)
    w = (f - i)[..., None]
    out = frames[i] * (1 - w) + frames[j] * w
    out[..., 3:7] = slerp(frames[i][..., 3:7], frames[j][..., 3:7], w)
    return out


def _fade(x):
    """1 at 0, 0 at 1 and beyond, flat at both ends (quadratic ease in and out)."""
    x = np.clip(x, 0.0, 1.0)
    return np.where(x < 0.5, 1 - 2 * x * x, 2 * (1 - x) ** 2)


class Bricks:
    def __init__(self, folder=S.MODELS, threads=2):
        self.net = S.session(fetch_bricks.model(folder), threads)

    def generate(self, context, target, tokens=range(8, 15)):
        """Motion from context[-1] to target[0] at 30 Hz, both ends included, with foot contacts (heel and toe of the
        left, then the right foot, 0 to 1). context: (4, 36) at 30 Hz; target: (1 to 4, 36); tokens: the lengths the
        network may choose from."""
        context, target = np.asarray(context, float), np.atleast_2d(np.asarray(target, float))
        n = len(target)
        assert context.shape == (4, 36) and 1 <= n <= 4, (context.shape, target.shape)
        org, yaw = context[-1, :2].copy(), float(yaw_of(context[-1, 3:7]))
        poses = np.concatenate([context, target, np.repeat(target[-1:], 4 - n, 0)])
        x = move(poses, org, -yaw, (0.0, 0.0))
        x[:, 3:7] = x[:, [4, 5, 6, 3]]                              # the network wants the quaternion as x y z w
        given = np.arange(8) < 4 + n
        vel = given & (np.arange(8) != 3) & (np.arange(8) != 3 + n)  # no velocity at the last pose of either group
        allow = np.isin(np.arange(MIN_TOKENS, MAX_TOKENS + 1), list(tokens))
        assert allow.any(), "tokens must be 6 to 16"
        i32 = lambda a: a.astype(np.int32)[None]                    # noqa: E731
        q, count, feet = self.net.run(["pred_qpos", "pred_num_tokens", "pred_foot_contacts"], {
            "context_qpos": x[None, :4].astype(np.float32), "target_qpos": x[None, 4:].astype(np.float32),
            "has_global_root_values": i32(given), "has_local_root_values": i32(vel), "has_local_poses": i32(given),
            "allowed_pred_num_tokens": i32(allow)})
        raw = q[0, :4 * int(count[0])].astype(float)
        r = len(ROOT_FILTER) // 2
        pad = np.concatenate([raw[:1, :3].repeat(r, 0), raw[:, :3], raw[-1:, :3].repeat(r, 0)])
        raw[:, :3] = np.stack([np.convolve(pad[:, k], ROOT_FILTER, "valid") for k in range(3)], 1)
        raw[:, 3:7] = raw[:, [6, 3, 4, 5]]
        out = move(raw[EDGE:len(raw) - EDGE], (0.0, 0.0), yaw, org)
        self._meet(out, context[-1], target[0])
        return out, np.clip(feet[0, EDGE:len(raw) - EDGE], 0, 1)

    @staticmethod
    def _meet(out, first, last):
        """Take the small error at both ends out: the root over the whole motion, the joints near the ends."""
        F = len(out)
        w = np.linspace(0, 1, F)[:, None]
        d0, d1 = first[:3] - out[0, :3], last[:3] - out[-1, :3]
        r0, r1 = S.qmul(first[3:7], S.qconj(out[0, 3:7])), S.qmul(last[3:7], S.qconj(out[-1, 3:7]))
        j0, j1 = first[7:] - out[0, 7:], last[7:] - out[-1, 7:]
        out[:, :3] += d0 * (1 - w) + d1 * w
        fix = slerp(np.where(r0[0] < 0, -r0, r0)[None].repeat(F, 0), np.where(r1[0] < 0, -r1, r1)[None].repeat(F, 0), w)
        out[:, 3:7] = S.qmul(fix, out[:, 3:7])
        span = min(FADE_S * FPS, 0.5 * (F - 1))
        k = np.arange(F)
        out[:, 7:] += j0 * _fade(k / span)[:, None] + j1 * _fade((F - 1 - k) / span)[:, None]


class Stream:
    """The wanted motion: a 50 Hz timeline of poses with a cursor. step() moves on by one control step."""
    PAST = 8                                        # control steps kept behind the cursor (the context needs 5)

    def __init__(self, bricks, pose=STAND):
        self.b = bricks
        self.fade = 15                              # control steps over which a new plan takes over
        self.start(pose)

    def start(self, pose):
        self.line = np.repeat(np.asarray(pose, float)[None], self.PAST + 2, 0)
        self.i = self.PAST
        self.feet = None
        self.bent = self.moved = None               # on uneven floor: leg angles for every pose of the line, and what
        #                                             they moved (terrain.py). The line itself stays as for a flat floor

    @property
    def now(self):
        return self._legs(self.line[self.i], self.i)

    @property
    def last(self):
        return self._legs(self.line[-1], -1)

    def _legs(self, pose, i):
        if self.bent is None:
            return pose
        pose = pose.copy()
        pose[7:19] = self.bent[i]
        return pose

    def bake(self):
        """Make the bent legs part of the line: from here on somebody else says where the feet are."""
        if self.bent is not None:
            self.line = self.line.copy()
            self.line[:, 7:19] = self.bent
            self.bent = self.moved = None

    @property
    def left(self):
        """Seconds of motion left to play."""
        return (len(self.line) - 1 - self.i) / S.RATE

    def step(self):
        if self.i < len(self.line) - 1:
            self.i += 1
        else:                                       # nothing planned: hold the last pose
            self.line = np.concatenate([self.line[1:], self.line[-1:]])
            if self.bent is not None:
                self.bent = np.concatenate([self.bent[1:], self.bent[-1:]])
                self.moved = np.concatenate([self.moved[1:], self.moved[-1:]])

    def anchor(self, pose):
        """Move the whole timeline on the floor so that the present wanted pose stands where the robot stands."""
        now = self.now
        self.line = move(self.line, now[:2].copy(), float(wrap(yaw_of(pose[3:7]) - yaw_of(now[3:7]))), pose[:2])

    def plan(self, target, tokens=range(8, 15), lead=2):
        """Generate towards target poses, starting `lead` control steps from now, and splice it into the timeline."""
        k = self.i + lead
        ctx = sample(self.line, S.RATE, k / S.RATE - np.arange(3, -1, -1) / FPS)
        frames, feet = self.b.generate(ctx, target, tokens)
        T = (len(frames) - 1) / FPS
        new = sample(frames, FPS, np.arange(int(round(T * S.RATE)) + 1) / S.RATE)
        n = min(self.fade, len(new) - 1, max(0, len(self.line) - k))        # fade from the old plan into the new one
        if n > 1:
            w = (np.arange(n) / n)[:, None]
            old = self.line[k:k + n]
            mix = old * (1 - w) + new[:n] * w
            mix[:, 3:7] = slerp(old[:, 3:7], new[:n, 3:7], w)
            new[:n] = mix
        pad = np.repeat(self.line[-1:], max(0, k + 1 - len(self.line)), 0)
        a = max(0, self.i - self.PAST)
        self.line = np.concatenate([self.line[a:k], pad[:max(0, k - len(self.line))], new])
        self.i -= a
        self.bent = self.moved = None               # whoever plans over uneven floor bends the new plan too (Body._bend)
        return T

    def reference(self):
        """What the tracker reads: joints, joint speeds and pelvis orientation now and in 0.1 s steps ahead."""
        k = np.minimum(self.i + np.arange(S.AHEAD) * S.AHEAD_STEP, len(self.line) - 1)
        nxt = np.minimum(k + 1, len(self.line) - 1)
        prv = np.where(nxt > k, k, np.maximum(k - 1, 0))
        done = k >= len(self.line) - 1              # past the end the robot is meant to hold still
        q = self.line[:, 7:]
        if self.bent is not None:
            q = np.concatenate([self.bent, q[:, 12:]], 1)
        return q[k], (q[nxt] - q[prv]) * S.RATE * ~done[:, None], self.line[k, 3:7]
