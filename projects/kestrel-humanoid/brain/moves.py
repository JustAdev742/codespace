"""Movements of the whole body for the robot that has one (the G1 on MotionBricks and SONIC, train/motion/body.py).

Two ways to make a movement nobody wrote beforehand:

    from moves import described, composed
    described(bot, "stretch both arms up", seconds=4)        # words: the motion generator makes it, all 29 joints
    composed(bot, [dict(seconds=1.0, left=[0.35, 0.2, 1.2], right=[0.35, -0.2, 1.2], lean=10),
                   dict(seconds=0.8, height=0.55, turn=30)])                 # Claude works out the poses itself

Either way SONIC keeps the body on its feet while it moves. Before starting, the robot looks whether its arms have room
and nobody is within their reach, and goes through the movement in its head (train/motion/rehearse.py): if it would lose
its balance it goes slower, and if that does not help it says so and stays standing. It makes no striking movements (the
generator refuses them, and a hand composed to move fast is slowed down).

How good the foresight is: of 33 random movements of 1 to 3 key poses (crouches down to 0.45 m, leans up to 50 degrees,
hands anywhere from the floor to the head), 9 made the house robot step or fall. The rehearsal called 8 of those and none
of the 24 others; the one it missed was a step, not a fall.
"""
from __future__ import annotations

import math

import numpy as np

from motion import bricks as B

ROOM, PERSON = 0.45, 1.3            # m: free space round the robot for its arms; nobody closer than this
HAND_SPEED = 1.2                    # m/s: the fastest a composed movement may take a hand
REACH = dict(ahead=(-0.15, 0.62), side=(-0.65, 0.65), up=(0.05, 1.75))


SLOWER = (1.0, 1.6, 2.5)            # how many times slower it tries when a movement would topple it


def _rehearsal(body):
    """The robot's private copy of its own body, made the first time it is needed."""
    if getattr(body, "rehearsal", None) is None:
        from motion.rehearse import Rehearsal
        body.rehearsal = Rehearsal(body)
    return body.rehearsal


def _room(bot, travel=0.0, walls=True):
    """None if there is room to swing the arms here, else why not. walls: furniture counts, not only people."""
    h = bot.h
    x, y, _ = h.robot_pose()
    for n in h.b.people:
        if math.dist((x, y), h.person_xy(n)) < PERSON + travel:
            who = "you are" if n == "you" else f"{n.capitalize()} is"
            return f"{who} too close for me to swing my arms: I'd step back first"
    if walls and h.occupied(x, y, ROOM + travel, static=True):
        return "there isn't enough room for my arms here: I'd move into the open first"
    return None


def _ground(poser, track):
    """Set every pose of a movement on the floor: its lower foot at height 0, smoothly."""
    low = np.array([min(f[0][2] for f in poser.feet(p)) for p in track[::3]])
    low = np.interp(np.arange(len(track)), np.arange(0, len(track), 3), low)
    k = np.ones(9) / 9
    track[:, 2] -= np.convolve(np.pad(low, 4, mode="edge"), k, "valid")
    return track


def _planted(body, track):
    """The same movement with the feet where they stand: hips, waist and arms move, the legs follow."""
    P, feet = body.poser, body.planted()
    flat = [(np.array([*f[0][:2], 0.0]), f[1]) for f in feet]
    ks = np.unique(np.r_[np.arange(0, len(track), 5), len(track) - 1])
    x, y, yaw = body.where()
    out, p = [], P.standing(x, y, yaw)
    for k in ks:                                    # 10 poses a second, the rest in between
        up = P.solve(p, feet=flat, height=float(np.clip(track[k, 2], 0.45, P.stand[2])), like=np.r_[p[7:19], track[k, 19:]],
                     post_w=1.5, up_w=0.5, iters=12)
        p = up.copy()
        p[7 + 12:] = track[k, 7 + 12:]              # the upper body exactly as made
        out.append(p.copy())
    out = np.array(out)
    t = np.arange(len(track))
    full = np.stack([np.interp(t, ks, out[:, j]) for j in range(out.shape[1])], 1)
    full[:, 3:7] /= np.linalg.norm(full[:, 3:7], axis=1, keepdims=True)
    return full


def described(bot, text, seconds=4.0, seed=None, feet="auto"):
    """Do a movement described in words. feet: 'free' (as made, steps and all), 'still' (feet planted) or 'auto' (free if it
    stays within the room there is). Returns (ok, what happened)."""
    from express import generator
    h, body = bot.h, bot.b
    if h.holding is not None:
        return False, "my hand is holding something: put it down first"
    if bot.seated:
        return False, "I'm sitting: I'd stand up first"
    why = _room(bot)
    if why:
        return False, why
    try:
        g = generator()
        from motion.generator import FPS, features_to_motion, upsample
        f = g.generate(text, float(np.clip(seconds, 1.6, 8.0)), seed=seed)
    except (ValueError, FileNotFoundError) as e:
        return False, str(e)
    q, pos, quat = features_to_motion(f)
    track = upsample(np.concatenate([pos, quat, q], 1), FPS, 50)
    track[:, 3:7] /= np.linalg.norm(track[:, 3:7], axis=1, keepdims=True)
    track[:, 7:] = np.clip(track[:, 7:], body.poser.lo, body.poser.hi)
    travel = float(np.linalg.norm(track[:, :2] - track[0, :2], axis=1).max())
    if feet == "auto":
        feet = "free" if travel < 1.5 and _room(bot, travel) is None else "still"
    x, y, yaw = body.where()
    here = lambda tr: B.move(tr, tr[0, :2].copy(), yaw - float(B.yaw_of(tr[0, 3:7])), (x, y))       # noqa: E731
    ways = ([("free", here(_ground(body.poser, track)))] if feet == "free" else []) + [("still", None)]
    for feet, tr in ways:                           # as made if it can, else with its feet planted
        tr = _planted(body, track) if tr is None else tr
        r = _rehearsal(body).track(tr)
        if r.ok:
            break
    else:
        return False, f"I went through '{text}' in my head and lost my balance: something calmer, or closer to standing"
    body.stream.anchor(body.pose())
    body.take_arms()
    body.play([(0.5, tr[0])])
    body.stream.line = np.concatenate([body.stream.line, tr])
    body.mode = "pose"
    secs, track = 0.5 + len(tr) / 50, tr
    bot.run(secs)
    bot.stand_tall()
    if bot.sup.latched:
        return False, "I lost my balance doing it"
    return True, f"did '{text}' with my whole body ({len(track) / 50:.1f} s{', feet planted' if feet == 'still' else ''})"


def composed(bot, keys):
    """Do a movement given as key poses, each reached in turn from the one before, the feet planted. A key pose:
    seconds; left, right: [ahead, left, up] of that hand in metres (up from the floor, ahead and left of the body's middle);
    height: hips above the floor (0.45 deep crouch .. 0.79 standing); lean: degrees forward; turn: degrees the chest
    turns left. What a key pose leaves out goes back to standing. Returns (ok, what happened)."""
    body, P = bot.b, bot.b.poser
    if bot.seated:
        return False, "I'm sitting: I'd stand up first"
    if not keys or len(keys) > 24:
        return False, "give 1 to 24 key poses"
    why = _room(bot, walls=False)                  # working at a worktop or wiping a wall is what this is for: see close_by
    if why:
        return False, why
    x, y, yaw = body.where()
    feet = [(np.array([*f[0][:2], 0.0]), f[1]) for f in body.planted()]
    c, s = math.cos(yaw), math.sin(yaw)
    p, timed, notes = body.pose(), [], []
    hands = {k: P.hand(p, k)[0] for k in ("left", "right")}
    for i, key in enumerate(keys):
        unknown = set(key) - {"seconds", "left", "right", "height", "lean", "turn"}
        if unknown:
            return False, f"key pose {i + 1}: I don't know {', '.join(sorted(unknown))}"
        goal = {}
        for k in ("left", "right"):
            if key.get(k) is not None:
                a, b, u = (float(np.clip(v, *lim)) for v, lim in zip(key[k], REACH.values()))
                goal[k] = np.array([x + a * c - b * s, y + a * s + b * c, u])
        lean = None if key.get("lean") is None else math.radians(float(np.clip(key["lean"], -15, 60)))
        face = None if key.get("turn") is None else yaw + math.radians(float(np.clip(key["turn"], -70, 70)))
        height = None if key.get("height") is None else float(np.clip(key["height"], 0.45, P.stand[2]))
        q = P.solve(P.standing(x, y, yaw) if not timed else timed[-1][1], feet=feet, height=height, lean=lean, face=face,
                    iters=60, **goal)
        secs = float(np.clip(key.get("seconds", 1.0), 0.3, 10.0))
        for k in ("left", "right"):
            to = P.hand(q, k)[0]
            secs = max(secs, 1.5 * float(np.linalg.norm(to - hands[k])) / HAND_SPEED)       # (1.5: it starts and stops gently)
            hands[k] = to
            if k in goal and np.linalg.norm(to - goal[k]) > 0.04:
                notes.append(f"pose {i + 1}: my {k} hand stops {np.linalg.norm(to - goal[k]):.2f} m short")
        timed.append((secs, q))
    for slow in SLOWER:
        r = _rehearsal(body).play([(t * slow, q) for t, q in timed])
        if r.ok:
            timed = [(t * slow, q) for t, q in timed]
            break
    else:
        return False, (f"I went through it in my head and it {r.why}, even slowly: keep the hips higher, lean less, or bring "
                       f"the hands closer to the body")
    body.stream.anchor(body.pose())
    body.take_arms()
    body.play(timed)
    body.mode = "pose"
    bot.run(sum(t for t, _ in timed) + 0.3)
    if bot.sup.latched:
        return False, "I lost my balance doing it"
    return True, f"did it in {sum(t for t, _ in timed):.1f} s" + ("; " + "; ".join(notes) if notes else "") + ". I'm holding the last pose"
