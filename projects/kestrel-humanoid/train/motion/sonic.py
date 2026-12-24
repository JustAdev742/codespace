"""SONIC: NVIDIA's whole-body tracking policy for the Unitree G1, run with onnxruntime on a plain CPU.

MotionBricks (bricks.py) says how the body should move; it knows nothing about balance, weight or contact. SONIC is the
other half: 50 times a second it looks at the robot's own state and the next second of the wanted motion, and gives
joint targets that make a G1 with real mass and real motors follow it without falling. One network does walking,
crouching, kneeling, reaching and dancing; nothing is trained per movement.

The networks are NVIDIA's (GEAR-SONIC, nvidia/GEAR-SONIC on Hugging Face, NVIDIA Open Model License), fetched by
fetch_bricks.py into a folder git ignores. This file is our own runner; the observation layout, joint order, gains and
action scale follow NVIDIA's C++ deployment code (GR00T-WholeBodyControl, gear_sonic_deploy, Apache-2.0).

This is the default release, not the newer v1.1: on this body in MuJoCo it shook less (9 % of the leg motion above 5 Hz
at a 0.5 m/s walk; v1.1 fell), took shoves that felled v1.1, and is three times cheaper (4 ms a step on one core).

What the tracker sees and does not see matters to whoever drives it: it follows joint angles and the pelvis
orientation relative to its own pelvis. It is never told where the robot is in the room. Position has to be
closed outside, which is what bricks.Stream does.
"""
from __future__ import annotations

from collections import deque
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
MODELS = HERE.parent / "models" / "bricks"          # git-ignored; fetch_bricks.py fills it
RATE = 50.0                                         # control rate, Hz
AHEAD, AHEAD_STEP = 10, 5                           # the encoder reads 10 reference frames, 5 control steps apart

# the 29 joints in MuJoCo (Unitree) order; every array that enters or leaves this file uses it
JOINTS = [f"{s}_{j}_joint" for s in ("left", "right")
          for j in ("hip_pitch", "hip_roll", "hip_yaw", "knee", "ankle_pitch", "ankle_roll")] + \
         ["waist_yaw_joint", "waist_roll_joint", "waist_pitch_joint"] + \
         [f"{s}_{j}_joint" for s in ("left", "right")
          for j in ("shoulder_pitch", "shoulder_roll", "shoulder_yaw", "elbow", "wrist_roll", "wrist_pitch",
                    "wrist_yaw")]
LEGS, WAIST, L_ARM, R_ARM = slice(0, 12), slice(12, 15), slice(15, 22), slice(22, 29)

# the policy's own (IsaacLab) order: entry i is the MuJoCo index of the policy's joint i
TO_POLICY = np.array([0, 6, 12, 1, 7, 13, 2, 8, 14, 3, 9, 15, 22, 4, 10, 16, 23, 5, 11, 17, 24, 18, 25, 19, 26, 20, 27,
                      21, 28])
FROM_POLICY = np.argsort(TO_POLICY)

# standing pose the policy's joint angles are measured from
DEFAULT = np.array([-0.312, 0, 0, 0.669, -0.363, 0] * 2 + [0, 0, 0] +
                   [0.2, 0.2, 0, 0.6, 0, 0, 0] + [0.2, -0.2, 0, 0.6, 0, 0, 0])

# motor by motor: rotor inertia (armature), torque limit; gains are a 10 Hz second-order response of that inertia
_M = {"5020": (0.003609725, 25.0), "14": (0.010177520, 88.0), "22": (0.025101925, 139.0), "4010": (0.00425, 5.0)}
_LEG = ["22", "22", "14", "22", "5020", "5020"]
_ARM = ["5020"] * 5 + ["4010"] * 2
_MOTORS = _LEG * 2 + ["14", "5020", "5020"] + _ARM * 2
_TWIN = np.array([1, 1, 1, 1, 2, 2] * 2 + [1, 2, 2] + [1] * 14, float)      # ankles, waist roll/pitch: two motors
_W = 10 * 2 * np.pi
ARMATURE = np.array([_M[m][0] for m in _MOTORS]) * _TWIN
KP = ARMATURE * _W ** 2
KD = 4.0 * ARMATURE * _W
_TORQUE = np.array([_M[m][1] for m in _MOTORS])
ACTION_SCALE = 0.25 * _TORQUE / (np.array([_M[m][0] for m in _MOTORS]) * _W ** 2)


def qmul(a, b):
    aw, ax, ay, az = np.moveaxis(np.asarray(a, float), -1, 0)
    bw, bx, by, bz = np.moveaxis(np.asarray(b, float), -1, 0)
    return np.stack([aw * bw - ax * bx - ay * by - az * bz, aw * bx + ax * bw + ay * bz - az * by,
                     aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw], -1)


def qconj(q):
    return np.asarray(q, float) * np.array([1.0, -1, -1, -1])


def six(q):
    """First two columns of the rotation matrix, row by row, for wxyz quaternions (..., 4) -> (..., 6)."""
    w, x, y, z = np.moveaxis(np.asarray(q, float), -1, 0)
    return np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z),
                     2 * (x * z - w * y), 2 * (y * z + w * x)], -1)


def session(path, threads=1):
    """An onnxruntime CPU session that does not spin its threads between calls."""
    import onnxruntime as ort
    o = ort.SessionOptions()
    o.intra_op_num_threads = threads
    o.inter_op_num_threads = 1
    o.log_severity_level = 3
    o.enable_cpu_mem_arena = False                  # no hoard of freed memory: 0.2 GB less for MotionBricks, no slower
    o.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return ort.InferenceSession(str(path), o, providers=["CPUExecutionProvider"])


class Sonic:
    """The tracker. Call act() at 50 Hz; it returns joint position targets (29, MuJoCo order) for the PD motors."""
    H = 10                                          # frames of its own history it reads
    N_ENC = 1762

    def __init__(self, folder=MODELS, threads=1):
        folder = Path(folder)
        self.enc = session(folder / "sonic_encoder.onnx", threads)
        self.dec = session(folder / "sonic_decoder.onnx", threads)
        assert self.enc.get_inputs()[0].shape[1] == self.N_ENC, "not SONIC's default release"
        self.reset()

    def reset(self):
        self.hist = None
        self.action = np.zeros(29)

    @staticmethod
    def tune(m, qvel_adr, actuators):
        """Give a MuJoCo model's 29 joints and position actuators the motors SONIC was trained with."""
        m.dof_armature[qvel_adr], m.dof_damping[qvel_adr], m.dof_frictionloss[qvel_adr] = ARMATURE, 0.0, 0.0
        m.actuator_gainprm[actuators, 0] = KP
        m.actuator_biasprm[actuators, 1], m.actuator_biasprm[actuators, 2] = -KP, -KD

    def act(self, q, dq, quat, gyro, ref_q, ref_dq, ref_quat):
        """q, dq: joint state (29). quat: pelvis wxyz. gyro: pelvis angular velocity in its own frame.
        ref_q, ref_dq (10, 29), ref_quat (10, 4): the wanted motion now and at 0.1 s steps ahead."""
        g = np.array([0.0, 0.0, -1.0])
        w, v = quat[0], np.asarray(quat[1:4])
        grav = g * (2 * w * w - 1) - 2 * w * np.cross(v, g) + 2 * v * (v @ g)       # gravity in the pelvis frame
        now = (np.asarray(gyro, float), (np.asarray(q) - DEFAULT)[TO_POLICY], np.asarray(dq)[TO_POLICY], self.action,
               grav)
        if self.hist is None:
            self.hist = deque([now] * self.H, maxlen=self.H)
        else:
            self.hist.append(now)

        e = np.zeros(self.N_ENC, np.float32)        # mode 0 (robot motion): the teleop and human-body parts stay 0
        e[4:294] = np.asarray(ref_q)[:, TO_POLICY].ravel()
        e[294:584] = np.asarray(ref_dq)[:, TO_POLICY].ravel()
        e[601:661] = six(qmul(qconj(quat), ref_quat)).ravel()
        token = self.enc.run(None, {"obs_dict": e[None]})[0][0]

        d = np.concatenate([token] + [np.concatenate([h[k] for h in self.hist]) for k in range(5)]).astype(np.float32)
        self.action = self.dec.run(None, {"obs_dict": d[None]})[0][0].astype(float)
        return DEFAULT + self.action[FROM_POLICY] * ACTION_SCALE
