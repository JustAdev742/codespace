"""Vectorised KESTREL K1 locomotion environments (one worker process = M envs sharing a model).

Isaac-Lab-style velocity-tracking task, re-implemented on CPU MuJoCo:
  observations (actor, 124): base angular velocity (IMU), projected gravity, command (vx, vy, wz),
      gait clock (sin, cos), 12 joint positions (rel. default), 12 joint velocities, last action,
      11x7 height scan
  critic adds: base linear velocity, foot friction, motor-strength scale (privileged, 129)
  actions (12): leg joint position offsets x 0.25 rad (clipped to +-8) -> PD position servos at 200 Hz whose force
      limits are the sized actuator peaks (train/model.py)
  rewards: velocity tracking, posture/smoothness/torque penalties, biped feet air time, foot slip,
      joint and actuator-speed limits, termination, and a gait clock (as in unitree_rl_gym / Humanoid-Gym):
      foot contact should follow a 0.8 s alternating phase while a speed is commanded (both feet down at
      zero command), the swing foot should clear the terrain under it by at least 0.08 m, and the legs are drawn
      towards a clock-driven reference swing pose (Humanoid-Gym), which gives the dense signal that lets a
      few hundred CPU environments discover stepping. Without the clock the
      policy settles on standing still, which earns the survival and part of the tracking reward.
  curriculum: terrain row (difficulty) up/down by distance walked; randomisation of friction,
      added mass, motor strength, pushes, action latency and sensor noise
"""
from __future__ import annotations

import os

import numpy as np
import mujoco

import model as KM
import terrain as T

DT_SIM, DECIM = 0.005, 4
DT = DT_SIM * DECIM               # 50 Hz policy
EP_LEN = 1000                     # 20 s
PROMOTE_MIN = 1.5                 # m, curriculum promotion floor for slow commands (see step())
ACTION_SCALE = 0.25
ACTION_CLIP = 8.0                 # x 0.25 = +-2 rad offsets (joint limits still apply); +-4 clipped ankle and knee on 18 cm stairs
OBS_DIM, CRITIC_DIM, ACT_DIM = 124, 129, 12
SCAN_X = np.linspace(-0.4, 0.8, 11)
SCAN_Y = np.linspace(-0.3, 0.3, 7)

# weights follow Isaac Lab's humanoid velocity configs (H1/G1 rough) where a term exists there; every term
# is multiplied by the policy step DT, as Isaac Lab's reward manager does
W = dict(track_lin=1.0, track_ang=0.5, lin_z=-0.2, ang_xy=-0.05, orient=-1.0, torque=-2e-6, dof_acc=-2.5e-7,
         action_rate=-0.01, air_time=0.25, slide=-0.2, hip_dev=-0.2, limits=-1.0, speed_limit=-0.02, termination=-20.0,
         alive=0.15, gait_contact=0.3, swing_height=-10.0, ref_gait=1.0)
# reward schedule (train.py): the reference swing pose teaches stepping, then gives way to velocity tracking
# so the stride can lengthen: ref_gait 1.0 -> 0.3 and track_lin 1.0 -> 1.5, linearly between these step counts
SCHEDULE = dict(start=15e6, end=25e6, ref_gait=(1.0, 0.3), track_lin=(1.0, 1.5))
# standing still (train.py --stand-frac / --stand-weight): how often a command is "stand", and a sharp reward for not
# moving under it; the default (10 %, no term) is what the KESTREL policies were trained with
STAND_FRAC = float(os.environ.get("KESTREL_STAND_FRAC", "0.1"))
CMD_FWD = [float(v) for v in os.environ.get("KESTREL_CMD_FWD", "").split(",") if v]    # m/s, forward commands only: "0.35,0.9"
STAND_W = float(os.environ.get("KESTREL_STAND_W", "0.0"))
# smoother walking: a low-pass on the joint targets in training too (KESTREL_ACTION_SMOOTH, the filter's memory per 20 ms
# step), so the policy learns to walk at full speed through it, and heavier penalties on jerky joints
# (KESTREL_W_ACTION_RATE, KESTREL_W_DOF_ACC). The house runs a policy with the filter it was trained with (WALK_SMOOTH).
ACTION_SMOOTH = float(os.environ.get("KESTREL_ACTION_SMOOTH", "0"))
for _k in ("action_rate", "dof_acc"):
    if os.environ.get(f"KESTREL_W_{_k.upper()}"):
        W[_k] = float(os.environ[f"KESTREL_W_{_k.upper()}"])
if STAND_W:
    W["stand"] = STAND_W
PROGRESS_W = float(os.environ.get("KESTREL_PROGRESS", "0"))
if PROGRESS_W:
    W["progress"] = PROGRESS_W
AIR_T = 0.4                       # biped air-time reward saturates at 0.4 s (Isaac Lab threshold)
GAIT_PERIOD, STANCE = KM.GAIT["period"], KM.GAIT["stance"]   # s; fraction of the period each foot is down (K1/S1 0.8 s, 0.55)
# reference swing pose from the gait clock (Humanoid-Gym's joint_pos term): offsets from the default stance at
# mid-swing for hip pitch, knee, ankle pitch. Hip -a, knee +2a, ankle -a keeps the sole level and lifts it ~8 cm.
LIFT = float(os.environ.get("KESTREL_LIFT", "1"))        # how high it is taught to lift its feet (1 = 8 cm; more for steps)
REF_SWING = np.array([-0.25, 0.50, -0.25]) * LIFT
SWING_CLEAR = 0.08 * LIFT         # m, minimum sole clearance above the terrain under the swing foot
# (-10 x 0.08^2 = 0.064 < 0.3: a barely lifted foot already gains reward, so stepping can be found by
#  small exploratory lifts; with 0.10 m and -20 a small lift cost more than it earned. The contact term is
#  0.3 per foot instead of unitree_rl_gym's 0.18 so stepping clearly beats standing with few samples)


def quat_rotate_inv(q, v):
    """Rotate vectors v (N,3) by the inverse of unit quaternions q (N,4, w first)."""
    w, x, y, z = q[:, 0:1], q[:, 1:2], q[:, 2:3], q[:, 3:4]
    qv = np.concatenate([x, y, z], 1)
    t = 2.0 * np.cross(qv, v)
    return v - w * t + np.cross(qv, t)


def yaw_of(q):
    w, x, y, z = q[:, 0], q[:, 1], q[:, 2], q[:, 3]
    return np.arctan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))


class Envs:
    def __init__(self, M=32, seed=0, terrain_seed=0, max_row=None, cmd_scale=None, curriculum=True, randomize=True,
                 cols=None, delay_prob=0.0):
        self.rng = np.random.default_rng(seed)
        self.H = T.make(terrain_seed)
        self.hs = T.HeightSampler(self.H)
        self.m = KM.build_model(self.H)
        # MuJoCo answers a NaN by silently resetting the whole scene to the model's default pose (the robot jumps to the
        # world origin mid-episode, which can even look like a long walk to the curriculum); keep the NaN instead, so the
        # blow-up check in step() handles it
        self.m.opt.disableflags |= int(mujoco.mjtDisableBit.mjDSBL_AUTORESET)
        self.M = M
        self.d = [mujoco.MjData(self.m) for _ in range(M)]
        self.curriculum, self.randomize = curriculum, randomize
        self.max_row = T.ROWS - 1 if max_row is None else max_row
        self.cmd_scale = KM.GAIT["cmd_scale"] if cmd_scale is None else cmd_scale
        self.delay_prob = delay_prob if randomize else 0.0
        self.action_smooth = ACTION_SMOOTH or getattr(KM, "WALK_SMOOTH", 0.0)
        self.cols = list(range(T.COLS)) if cols is None else list(cols)
        m = self.m
        self.qadr = np.array([m.joint(j).qposadr[0] for j in KM.LEG_JOINTS])
        self.vadr = np.array([m.joint(j).dofadr[0] for j in KM.LEG_JOINTS])
        self.default = np.array([KM.DEFAULT[j[2:]] for j in KM.LEG_JOINTS])
        self.lo = np.array([m.joint(j).range[0] for j in KM.LEG_JOINTS])
        self.hi = np.array([m.joint(j).range[1] for j in KM.LEG_JOINTS])
        _, Wn = KM.joint_limits()
        self.w_lim = np.array([Wn[j[2:]] for j in KM.LEG_JOINTS])
        self.arm_src = np.array([KM.LEG_JOINTS.index("r_hip_pitch"), KM.LEG_JOINTS.index("l_hip_pitch")])
        nA = len(KM.ARM_JOINTS)
        self.arm_target = np.zeros((M, nA))     # shoulder L, R, elbow L, R (rad)
        self.whole = None                       # whole-body control (motion/body.py): a function giving every motor's target
        self.arm_external = False               # True: the caller (brain/skills.py) sets arm_target
        self.min_height = 0.55                  # base height below which a robot counts as fallen (sitting: lower)
        self.ep_len = EP_LEN                    # steps per episode (skills: effectively unlimited)
        self.auto_reset = True                  # a fallen robot restarts elsewhere (training); the house keeps it where it fell
        self.nan_resets = 0                     # simulations that blew up and were restarted
        self.good_qpos = [None] * M             # without auto reset: each scene's last finite state (blow-up recovery)
        self.force_fall = np.zeros(M, bool)
        self.arm_mode = np.zeros(M, int)
        self.arm_left = np.zeros(M)
        self.arm_par = np.zeros((M, 4, 3))      # per joint: centre, amplitude, frequency
        self.arm_phase = np.zeros((M, 4))
        self.hand_ids = [mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, f"{s}_hand") for s in "lr"]
        self.hand_mass = [m.body_mass[h] for h in self.hand_ids] if nA == 4 else []
        ts = KM.torque_speed()          # motor torque-speed lines (scrap and fast builds), applied every physics step
        self.ts = None if ts is None else np.array([ts[j[2:]] for j in KM.LEG_JOINTS]).T     # 4 x 12: T, T_V, w0, T_cont
        self.foot_geoms = [[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_GEOM, f"{s}_foot_c{i}") for i in range(4)] for s in "lr"]
        self.sole_site = [mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_SITE, f"{s}_sole") for s in "lr"]
        self.hip_dev_idx = np.array([0, 1, 6, 7])
        self.base_kp = m.actuator_gainprm[:, 0].copy()
        self.base_kv = -m.actuator_biasprm[:, 2].copy()
        self.base_mass = m.body_mass[1]
        self.motor_scale = 1.0
        self.friction = 1.0
        # per-env state
        self.cmd = np.zeros((M, 3))
        self.t = np.zeros(M, int)
        self.last_a = np.zeros((M, ACT_DIM))
        self.prev_a = np.zeros((M, ACT_DIM))
        self.delay = np.zeros(M, bool)
        self.air = np.zeros((M, 2))
        self.stance = np.zeros((M, 2))
        self.contact = np.ones((M, 2), bool)
        self.row = np.zeros(M, int)
        self.col = np.zeros(M, int)
        self.start_xy = np.zeros((M, 2))
        self.push_t = np.zeros(M, int)
        self.cmd_t = np.zeros(M, int)
        self.prev_qvel = np.zeros((M, ACT_DIM))
        self.ep_ret = np.zeros(M)
        self.done_stats = []
        self.term_sum, self.term_n = {}, 0     # per-term reward sums (x DT) since the last stats call
        self.w = dict(W)                       # live weights (train.py anneals some of them)
        for i in range(M):
            self.row[i] = 0 if curriculum else self.rng.integers(0, self.max_row + 1)
            self._reset(i)

    # ------------------------------------------------------------------ randomisation
    def _arm_gen(self):
        """Random upper-body motion for free-arm training: rest, arm swing, gestures, carry and reach poses, each held
        2-6 s. Joints: shoulder L, R (pitch, negative = forward), elbow L, R (negative = bent)."""
        M = self.M
        self.arm_left -= DT
        for i in np.where(self.arm_left <= 0)[0]:
            self.arm_mode[i] = self.rng.integers(0, 5)
            self.arm_left[i] = self.rng.uniform(2.0, 6.0)
            self.arm_par[i, :2] = np.stack([self.rng.uniform(-1.3, 0.2, 2), self.rng.uniform(0, 0.6, 2),
                                            self.rng.uniform(0.3, 1.5, 2)], 1)
            self.arm_par[i, 2:] = np.stack([self.rng.uniform(-1.5, -0.1, 2), self.rng.uniform(0, 0.5, 2),
                                            self.rng.uniform(0.3, 1.5, 2)], 1)
            self.arm_phase[i] = self.rng.uniform(0, 2 * np.pi, 4)
        t = (self.t * DT)[:, None]
        q = np.array([d.qpos[self.qadr[self.arm_src]] for d in self.d]) - self.default[self.arm_src]
        tgt = np.zeros((M, 4))
        mode = self.arm_mode
        tgt[mode == 0] = [0.0, 0.0, -0.2, -0.2]
        sw = mode == 1
        tgt[sw, :2] = 0.9 * q[sw]
        tgt[sw, 2:] = -0.4
        g = mode == 2
        tgt[g] = self.arm_par[g, :, 0] + self.arm_par[g, :, 1] * np.sin(2 * np.pi * self.arm_par[g, :, 2] * t[g] + self.arm_phase[g])
        tgt[mode == 3] = [-0.4, -0.4, -1.4, -1.4]
        tgt[mode == 4] = [-1.3, -1.3, -0.2, -0.2]
        tgt[:, :2] = np.clip(tgt[:, :2], -2.8, 0.9)
        tgt[:, 2:] = np.clip(tgt[:, 2:], -2.1, 0.0)
        self.arm_target = tgt

    def randomize_model(self):
        if not self.randomize:
            return
        m = self.m
        for h, base in zip(self.hand_ids, self.hand_mass):     # free arms: sometimes something in the hand
            m.body_mass[h] = base + (self.rng.uniform(0.0, 2.0) if self.rng.random() < 0.5 else 0.0)
        self.friction = self.rng.uniform(0.4, 1.25)
        for gs in self.foot_geoms:
            for g in gs:
                m.geom_friction[g, 0] = self.friction
        self.motor_scale = self.rng.uniform(0.88, 1.12)
        kp = self.base_kp * self.motor_scale
        m.actuator_gainprm[:, 0] = kp
        m.actuator_biasprm[:, 1] = -kp
        m.actuator_biasprm[:, 2] = -self.base_kv * self.rng.uniform(0.85, 1.15)
        m.body_mass[1] = max(0.3 * self.base_mass, self.base_mass + self.rng.uniform(-3.0, 6.0))   # never massless

    def _resample_cmd(self, i):
        s = self.cmd_scale
        if self.rng.random() < STAND_FRAC:
            self.cmd[i] = 0.0
        elif CMD_FWD:                                   # a walk for one job (stairs at house speeds): straight on, mostly
            self.cmd[i] = [self.rng.uniform(*CMD_FWD), self.rng.uniform(-0.2, 0.2), self.rng.uniform(-0.4, 0.4)]
        else:
            self.cmd[i] = [self.rng.uniform(-0.4, 1.0) * s, self.rng.uniform(-0.3, 0.3) * s, self.rng.uniform(-0.6, 0.6) * s]
        self.cmd_t[i] = 0

    def _reset(self, i):
        d = self.d[i]
        mujoco.mj_resetData(self.m, d)
        self.col[i] = self.cols[self.rng.integers(0, len(self.cols))]
        cx, cy = T.tile_center(self.row[i], self.col[i])
        x, y = cx + self.rng.uniform(-0.4, 0.4), cy + self.rng.uniform(-0.4, 0.4)
        h = self.hs(np.array([x]), np.array([y]))[0]
        yaw = self.rng.uniform(-np.pi, np.pi)
        d.qpos[0:3] = [x, y, h + KM.BASE_Z]
        d.qpos[3:7] = [np.cos(yaw / 2), 0, 0, np.sin(yaw / 2)]
        d.qpos[self.qadr] = self.default + self.rng.uniform(-0.05, 0.05, ACT_DIM)
        d.ctrl[:ACT_DIM] = d.qpos[self.qadr]
        mujoco.mj_forward(self.m, d)
        self.start_xy[i] = [x, y]
        self.t[i] = 0
        self.last_a[i] = 0
        self.prev_a[i] = 0
        if getattr(self, "_smooth_a", None) is not None:
            self._smooth_a[i] = 0
        self.air[i] = 0
        self.stance[i] = 0
        self.contact[i] = True
        self.prev_qvel[i] = 0
        self.push_t[i] = self.rng.integers(300, 500)
        self.delay[i] = self.rng.random() < self.delay_prob     # one-step (20 ms) action latency
        self.ep_ret[i] = 0
        self._resample_cmd(i)

    # ------------------------------------------------------------------ step
    def step(self, actions):
        M = self.M
        actions = np.clip(actions, -ACTION_CLIP, ACTION_CLIP)
        applied = np.where(self.delay[:, None], self.last_a, actions)
        s = getattr(self, "action_smooth", 0.0)                # low-pass on the joint targets (the policy still sees
        if s > 0:                                              # its own actions): a jittery policy walks smoothly
            prev = getattr(self, "_smooth_a", None)
            applied = applied if prev is None else s * prev + (1.0 - s) * applied
            self._smooth_a = applied.copy()
        target = self.default + ACTION_SCALE * applied
        m = self.m
        if KM.ARM_JOINTS and KM.VARIANT in KM.ARM_SWING:   # arm swing from the opposite hip
            g = KM.ARM_SWING[KM.VARIANT]
            for i, d in enumerate(self.d):
                hp = d.qpos[self.qadr[self.arm_src]] - self.default[self.arm_src]
                d.ctrl[ACT_DIM:ACT_DIM + 2] = g * hp
        elif KM.ARM_JOINTS:             # free arms: random upper-body motion in training, the brain's at run time
            if not self.arm_external:
                self._arm_gen()
            for i, d in enumerate(self.d):
                d.ctrl[ACT_DIM:ACT_DIM + 4] = self.arm_target[i]
        if self.whole is not None:
            self.d[0].ctrl[:] = self.whole()
            mujoco.mj_step(m, self.d[0], DECIM)
        elif self.ts is None:
            for i, d in enumerate(self.d):
                d.ctrl[:ACT_DIM] = target[i]
                mujoco.mj_step(m, d, DECIM)
        else:
            self._step_torque_speed(target)
        # a simulation that blew up (NaN): in training, restart that robot and count it as a fall, rather than crash the
        # run; in the house (no auto reset), put the whole scene back to its last good state, at rest, where it was
        for i, d in enumerate(self.d):
            if not (np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all()) or np.abs(d.qvel).max() > 150.0:
                self.nan_resets += 1
                if os.environ.get("KESTREL_DEBUG_BLOWUP") and self.nan_resets <= 5:     # which joint ran away
                    k = int(np.nanargmax(np.abs(np.nan_to_num(d.qvel, nan=1e9))))
                    jn = next((mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, j) for j in range(m.njnt)
                               if m.jnt_dofadr[j] <= k < m.jnt_dofadr[j] + (6 if m.jnt_type[j] == 0 else 3 if m.jnt_type[j] == 1 else 1)), "?")
                    print(f"(env: blow-up: dof {k} of joint {jn}, qvel {d.qvel[k]:.3g}; ncon {d.ncon})", flush=True)
                    jb = m.jnt_bodyid[m.dof_jntid[k]]
                    for c in d.contact[:d.ncon]:
                        b1, b2 = m.geom_bodyid[c.geom1], m.geom_bodyid[c.geom2]
                        if jb in (b1, b2):
                            n1 = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_GEOM, c.geom1) or f"g{c.geom1}({mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, b1)})"
                            n2 = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_GEOM, c.geom2) or f"g{c.geom2}({mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, b2)})"
                            print(f"    contact {n1} - {n2}: dist {c.dist:.4f}", flush=True)
                if self.nan_resets in (1, 10, 100, 1000, 10000):
                    print(f"(env: {self.nan_resets} physics blow-ups reset so far)", flush=True)
                if self.auto_reset or self.good_qpos[i] is None:
                    self._reset(i)
                    self.force_fall[i] = True
                else:
                    d.qpos[:] = self.good_qpos[i]
                    d.qvel[:] = 0.0
                    d.qacc_warmstart[:] = 0.0
                    mujoco.mj_forward(m, d)
            elif not self.auto_reset:
                self.good_qpos[i] = d.qpos.copy()
        self.prev_a = self.last_a.copy()
        self.last_a = actions.copy()
        return self._post()

    def _step_torque_speed(self, target):
        """PD servo force capped every physics step by the motor's torque-speed line (KM.torque_speed): the position
        target is moved so MuJoCo's servo force kp (ctrl - q) - kv qd equals the capped force."""
        m = self.m
        T, TV, w0 = self.ts[:3]
        kp, kv = m.actuator_gainprm[:ACT_DIM, 0], -m.actuator_biasprm[:ACT_DIM, 2]
        for _ in range(DECIM):
            q = np.array([d.qpos[self.qadr] for d in self.d])
            qd = np.array([d.qvel[self.vadr] for d in self.d])
            F = kp * (target - q) - kv * qd
            lim = np.minimum(T, np.clip(TV * (1.0 - np.abs(qd) / w0), 0.0, None))
            F = np.clip(F, -np.where(qd < 0, lim, T), np.where(qd > 0, lim, T))
            ctrl = q + (F + kv * qd) / kp
            for i, d in enumerate(self.d):
                d.ctrl[:ACT_DIM] = ctrl[i]
                mujoco.mj_step(m, d, 1)

    def _gather(self):
        """State of all M envs. Foot contact, position and velocity come from MuJoCo sensors (model.py):
        sensordata = [touch_l, touch_r, pos_l(3), pos_r(3), linvel_l(3), linvel_r(3)]."""
        M = self.M
        qpos = np.empty((M, self.m.nq))
        qvel = np.empty((M, self.m.nv))
        tau = np.empty((M, ACT_DIM))
        sd = np.empty((M, self.m.nsensordata))
        for i, d in enumerate(self.d):
            qpos[i] = d.qpos
            qvel[i] = d.qvel
            tau[i] = d.actuator_force[:ACT_DIM]
            sd[i] = d.sensordata
        touch = sd[:, 0:2] > 1.0
        foot = sd[:, 2:8].reshape(M, 2, 3)
        foot_v = sd[:, 8:14].reshape(M, 2, 3)
        return qpos, qvel, tau, foot, foot_v, touch

    def _post(self):
        M = self.M
        qpos, qvel, tau, foot, foot_v, touch = self._gather()
        quat = qpos[:, 3:7]
        lin_v = quat_rotate_inv(quat, qvel[:, 0:3])
        ang_v = qvel[:, 3:6]                      # free-joint angular velocity is in the body frame
        grav = quat_rotate_inv(quat, np.tile([0, 0, -1.0], (M, 1)))
        q = qpos[:, self.qadr]
        qd = qvel[:, self.vadr]
        qacc = (qd - self.prev_qvel) / DT
        self.prev_qvel = qd.copy()
        terr_base = self.hs(qpos[:, 0], qpos[:, 1])
        h_base = qpos[:, 2] - terr_base
        in_contact = touch                                  # MuJoCo contacts of the foot spheres
        # ---- rewards: raw terms, then r = DT * sum(W[k] * term[k])
        e_lin = np.sum((self.cmd[:, :2] - lin_v[:, :2]) ** 2, 1)
        e_ang = (self.cmd[:, 2] - ang_v[:, 2]) ** 2
        rt = {}
        rt["track_lin"] = np.exp(-e_lin / 0.25)
        rt["track_ang"] = np.exp(-e_ang / 0.25)
        if PROGRESS_W:       # how much of the way it is told to go it goes: told 0.4 m/s, standing still at the edge of a step
            c2 = np.sum(self.cmd[:, :2] ** 2, 1)                            # kept over half of the tracking reward
            rt["progress"] = np.clip(np.sum(lin_v[:, :2] * self.cmd[:, :2], 1) / np.maximum(c2, 1e-6), 0, 1) * (c2 > 0.01)
        if STAND_W:          # told to stand: a few cm/s of creep already costs most of this term (tracking barely notices)
            still = np.all(self.cmd == 0.0, axis=1)
            rt["stand"] = still * np.exp(-(np.sum(lin_v[:, :2] ** 2, 1) + 0.25 * ang_v[:, 2] ** 2) / 0.005)
        rt["lin_z"] = lin_v[:, 2] ** 2
        rt["ang_xy"] = np.sum(ang_v[:, :2] ** 2, 1)
        rt["orient"] = np.sum(grav[:, :2] ** 2, 1)
        rt["torque"] = np.sum(tau ** 2, 1)
        rt["dof_acc"] = np.sum(qacc ** 2, 1)
        rt["action_rate"] = np.sum((self.last_a - self.prev_a) ** 2, 1)
        # biped air time (Isaac Lab feet_air_time_positive_biped): in single stance, reward the smaller of the
        # stance foot's contact time and the swing foot's air time, saturated at AIR_T; only when commanded to move
        self.air = np.where(in_contact, 0.0, self.air + DT)
        self.stance = np.where(in_contact, self.stance + DT, 0.0)
        mode_t = np.where(in_contact, self.stance, self.air)
        single = in_contact.sum(1) == 1
        moving = (np.linalg.norm(self.cmd[:, :2], axis=1) > 0.1) | (np.abs(self.cmd[:, 2]) > 0.2)
        rt["air_time"] = np.clip(np.where(single, mode_t.min(1), 0.0), 0, AIR_T) * moving
        self.contact = in_contact
        # gait clock: desired stance per foot from the phase; both feet down when no speed is commanded
        want = np.where(moving[:, None], self.phase() < STANCE, True)
        rt["gait_contact"] = np.sum(in_contact == want, 1).astype(float)
        clear = foot[:, :, 2] - self.hs(foot[:, :, 0].ravel(), foot[:, :, 1].ravel()).reshape(M, 2)
        # one-sided: only a swing foot LOWER than SWING_CLEAR is penalised. The terrain under the foot is the lower
        # tread until the foot crosses a riser, so a two-sided term punished the 20+ cm lift an 18 cm step needs
        rt["swing_height"] = np.sum(np.clip(SWING_CLEAR - clear, 0, None) ** 2 * ~in_contact, 1) * moving
        dq = np.linalg.norm(q - self.default - self.ref_offsets(moving), axis=1)
        rt["ref_gait"] = np.exp(-2.0 * dq) - 0.2 * np.clip(dq, 0, 0.5)
        rt["slide"] = np.sum(np.linalg.norm(foot_v[:, :, :2], axis=2) * in_contact, 1)
        rt["hip_dev"] = np.sum(np.abs(q[:, self.hip_dev_idx] - self.default[self.hip_dev_idx]), 1)
        span = self.hi - self.lo
        over = np.clip(q - (self.hi - 0.05 * span), 0, None) + np.clip((self.lo + 0.05 * span) - q, 0, None)
        rt["limits"] = np.sum(over, 1)
        rt["speed_limit"] = np.sum(np.clip(np.abs(qd) - 0.9 * self.w_lim, 0, None) ** 2, 1)
        rt["alive"] = np.ones(M)
        fell = (h_base < self.min_height) | (grav[:, 2] > -0.5) | self.force_fall
        self.force_fall[:] = False
        rt["termination"] = fell.astype(float)
        r = np.zeros(M)
        for k, v in rt.items():
            r += self.w[k] * v
            self.term_sum[k] = self.term_sum.get(k, 0.0) + float(self.w[k] * v.sum() * DT)
        self.term_n += M
        r *= DT
        self.t += 1
        timeout = self.t >= self.ep_len
        done = fell | timeout
        self.ep_ret += r
        # pushes and command resampling
        self.push_t -= 1
        self.cmd_t += 1
        for i in np.where(self.push_t <= 0)[0]:
            self.d[i].qvel[0:2] += self.rng.uniform(-0.5, 0.5, 2)
            self.push_t[i] = self.rng.integers(300, 500)
        for i in np.where(self.cmd_t >= 400)[0]:
            self._resample_cmd(i)
        # ---- observations
        obs, critic = self._obs(qpos, lin_v, ang_v, grav, q, qd, terr_base)
        # ---- resets + curriculum
        info = {}
        for i in np.where(done)[0]:
            dist = np.linalg.norm(qpos[i, :2] - self.start_xy[i])
            want = np.linalg.norm(self.cmd[i, :2]) * self.t[i] * DT
            if self.curriculum:
                # promote after 2.4 m, or, when the command could not cover that in the episode (slow robots,
                # small commands), after 80 % of the commanded distance and at least 1.5 m (two stair risers)
                if dist > min(T.TILE / 2 * 0.8, max(PROMOTE_MIN, 0.8 * want)) and not fell[i]:
                    self.row[i] = min(self.row[i] + 1, self.max_row)
                elif dist < 0.4 * want:
                    self.row[i] = max(self.row[i] - 1, 0)
            self.done_stats.append((self.ep_ret[i], self.t[i], float(fell[i]), self.row[i], self.col[i]))
            if self.auto_reset:
                self._reset(i)
        if done.any() and self.auto_reset:
            qpos, qvel, tau, foot, foot_v, touch = self._gather()
            quat = qpos[:, 3:7]
            lin_v = quat_rotate_inv(quat, qvel[:, 0:3])
            grav = quat_rotate_inv(quat, np.tile([0, 0, -1.0], (M, 1)))
            obs, critic = self._obs(qpos, lin_v, qvel[:, 3:6], grav, qpos[:, self.qadr], qvel[:, self.vadr],
                                    self.hs(qpos[:, 0], qpos[:, 1]))
        # never hand the learner a runaway number (a physics blow-up that was not yet NaN)
        obs = np.clip(np.nan_to_num(obs, nan=0.0, posinf=100.0, neginf=-100.0), -100.0, 100.0)
        critic = np.clip(np.nan_to_num(critic, nan=0.0, posinf=100.0, neginf=-100.0), -100.0, 100.0)
        r = np.clip(np.nan_to_num(r, nan=0.0, posinf=0.0, neginf=-10.0), -10.0, 10.0)
        return obs, critic, r.astype(np.float32), done, timeout & ~fell

    def ref_offsets(self, moving):
        """Reference joint offsets (M, 12) from the clock: a sin-shaped hip/knee/ankle flexion during each
        foot's swing (phase >= STANCE), zero in stance and whenever no motion is commanded."""
        ph = self.phase()
        s = np.clip((ph - STANCE) / (1.0 - STANCE), 0.0, 1.0)
        amp = np.where(ph >= STANCE, np.sin(np.pi * s), 0.0) * moving[:, None]     # (M, 2)
        ref = np.zeros((self.M, ACT_DIM))
        ref[:, 2:5] = amp[:, 0:1] * REF_SWING
        ref[:, 8:11] = amp[:, 1:2] * REF_SWING
        return ref

    @staticmethod
    def scheduled_weights(steps):
        a = float(np.clip((steps - SCHEDULE["start"]) / (SCHEDULE["end"] - SCHEDULE["start"]), 0.0, 1.0))
        return {k: v[0] + a * (v[1] - v[0]) for k, v in SCHEDULE.items() if k not in ("start", "end")}

    def phase(self):
        """Gait phase in [0, 1) per foot, (M, 2): left foot, and right foot half a period later."""
        p = (self.t * DT / GAIT_PERIOD) % 1.0
        return np.stack([p, (p + 0.5) % 1.0], 1)

    def _obs(self, qpos, lin_v, ang_v, grav, q, qd, terr_base):
        M = self.M
        p = 2 * np.pi * self.phase()[:, 0:1]
        yaw = yaw_of(qpos[:, 3:7])
        c, s = np.cos(yaw), np.sin(yaw)
        gx, gy = np.meshgrid(SCAN_X, SCAN_Y, indexing="ij")
        gx, gy = gx.ravel(), gy.ravel()
        px = qpos[:, 0:1] + c[:, None] * gx - s[:, None] * gy
        py = qpos[:, 1:2] + s[:, None] * gx + c[:, None] * gy
        heights = self.hs(px.ravel(), py.ravel()).reshape(M, -1)
        scan = np.clip(qpos[:, 2:3] - KM.STAND_Z - heights, -1, 1)
        clean = np.concatenate([ang_v * 0.25, grav, self.cmd * np.array([2.0, 2.0, 0.25]), np.sin(p), np.cos(p),
                                q - self.default, qd * 0.05, self.last_a, scan], 1)
        noise = np.concatenate([self.rng.uniform(-0.05, 0.05, (M, 3)), self.rng.uniform(-0.05, 0.05, (M, 3)), np.zeros((M, 5)),
                                self.rng.uniform(-0.01, 0.01, (M, 12)), self.rng.uniform(-0.075, 0.075, (M, 12)), np.zeros((M, 12)),
                                self.rng.uniform(-0.05, 0.05, (M, scan.shape[1]))], 1)
        obs = clean + noise if self.randomize else clean
        priv = np.concatenate([lin_v * 2.0, np.full((M, 1), self.friction), np.full((M, 1), self.motor_scale)], 1)
        critic = np.concatenate([clean, priv], 1)
        return obs.astype(np.float32), critic.astype(np.float32)

    def observe(self):
        qpos, qvel, tau, foot, foot_v, touch = self._gather()
        quat = qpos[:, 3:7]
        lin_v = quat_rotate_inv(quat, qvel[:, 0:3])
        grav = quat_rotate_inv(quat, np.tile([0, 0, -1.0], (self.M, 1)))
        return self._obs(qpos, lin_v, qvel[:, 3:6], grav, qpos[:, self.qadr], qvel[:, self.vadr], self.hs(qpos[:, 0], qpos[:, 1]))
