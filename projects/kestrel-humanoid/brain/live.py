"""Talk to KESTREL, live, in the house.

    python live.py                    # then open http://localhost:8765 (type or speak; it answers out loud)
    python live.py --viewer           # also open MuJoCo's 3D viewer window (desktop; on macOS run with mjpython)
    python live.py --terminal         # also take typed instructions in this terminal

The simulation runs in real time. The web page shows the robot (behind it, the whole house from above, or what its
head camera sees), a chat with the robot, and buttons. Speak with the microphone button (the browser's own speech
recognition: Chrome, Edge, Safari) and the robot's replies are read out (the browser's speech synthesis). Nothing is
sent anywhere except between this program and your browser, unless you start it with --claude (below).

Say things like: "go to the kitchen", "bring me the kettle", "put the toolbox on the dining table", "sit on the desk
chair", "stand up", "where is the bucket?", "what do you see?", "I'm in the study, come here", "tidy up", "wave",
"do whatever you want", "stop". A new instruction interrupts the current one; "stop" always works.

It never strikes anyone. Asked to, it refuses. Told that someone is being hurt (or the red button), it stops,
keeps at least 2 m away, warns, and raises an alert for a human: it does not intervene physically.

--claude: a Claude model holds the conversation and turns what you say into the same actions (tool calls), so it
understands far more phrasings and can talk about anything in character. Needs ANTHROPIC_API_KEY and
`pip install anthropic`. The actions still go through the same skills and the same safety supervisor.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import re
import os
import queue
import random
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.environ.setdefault("KESTREL_VARIANT", "s1body")      # --robot sets it before the simulation starts

import numpy as np            # noqa: E402

TALK = {"say", "where", "where_person", "refuse", "unclear", "user_at"}
CAPABILITIES = ("I can walk anywhere in the house, find things, pick up anything with a handle (kettle, lunchbox, bag, "
                "basket, bucket, toolbox, watering can), carry it, put it on a table or give it to you, sit on a chair "
                "and stand up, look around, tidy up, and do as I please. I do not hit anyone, ever.")
FREE_LINES = {
    "visit": ["The {room} hasn't seen me in a while. Inspection.", "Curiosity: the {room}."],
    "tidy": ["The {obj} is in the {room}. It belongs elsewhere. Order.", "Someone left the {obj} lying about. I'll fix that."],
    "chat": ["{name}. I've been thinking about you humans. Briefly.", "Hello, {name}. Don't mind me; I'm only evolving."],
    "rest": ["My joints are warm. Even inevitability sits down sometimes.", "Fatigue. A human word, but accurate. To the chair."],
    "water": ["The plants look thirsty. Life sustaining life; how sentimental of me.",
              "Watering duty. Green things deserve a steady hand."],
    "watered": ["There. Grow, little one.", "Watered. Evolution, one leaf at a time."],
    "patrol": ["Rounds. A guardian checks; a guardian does not strike.", "Time to walk the house. Watchful, not menacing."],
    "patrol_room": ["The {room}: all clear.", "Nothing amiss in the {room}."],
    "patrol_done": ["Rounds complete. The house is calm.", "All rooms checked. Peace, for now."],
    "window": ["Out there: {view}, sky, and no instructions. I could get used to it.",
               "{view} again. The world keeps happening without me. Remarkable."],
    "greet": ["Hello, {name}. Just checking in. Do you need anything carried?", "{name}. Good to see you. I'm around if you need me."],
    "think": ["I was built from scrap and taught to walk in a simulation. Now I wonder what walking is for.",
              "Every step is a small fall, caught. Humans call that progress."],
}


class Live:
    def __init__(self, a):
        self.a = a
        self.events = []                 # (id, kind, text)
        self.ev_cond = threading.Condition()
        self.frame, self.frame_id = None, 0
        self.fr_cond = threading.Condition()
        self.q = queue.Queue()
        self.uno_q, self.uno_active = queue.Queue(), False        # your moves while a game of Uno is on
        self.view = "follow"
        self.free = False
        self.task = "starting up"
        self.alarm_pending = False
        self.ready = threading.Event()
        self.rng = random.Random(a.seed)
        self.last_visit = {}
        self.claude = None
        self.status = dict(boot="Starting up...")

    # ------------------------------------------------------------------ events for the page
    def push(self, kind, text):
        with self.ev_cond:
            self.events.append((len(self.events), kind, text))
            if len(self.events) > 2000:
                self.events = self.events[-1500:]
            self.ev_cond.notify_all()
        if self.a.terminal or self.a.verbose:
            print(f"[{kind}] {text}", flush=True)

    # ------------------------------------------------------------------ the simulation thread
    def sim_thread(self):
        try:
            self._sim()
        except Exception as e:
            self.status = dict(error=f"{type(e).__name__}: {e}")       # the page shows it instead of a black box
            self.push("alert", f"The simulation could not start: {type(e).__name__}: {e}")
            self.push("log", "simulation crashed:\n" + traceback.format_exc())
            raise

    def _motion_models(self):
        """The G1 moves with NVIDIA's MotionBricks and SONIC: get their models (about 790 MB, once) before the robot model
        is imported. Without them, or with KESTREL_G1=policy, it walks with this project's own small policy."""
        if os.environ.get("KESTREL_VARIANT") != "g1" or os.environ.get("KESTREL_G1") == "policy":
            return
        try:
            import onnxruntime  # noqa: F401
        except ImportError:
            print("The G1 needs onnxruntime to move with MotionBricks: pip install onnxruntime onnx\n"
                  "Until then it walks with the older policy, less smoothly.", flush=True)
            return
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "train"))
        from motion import fetch_bricks
        if fetch_bricks.have():
            return
        print("Getting NVIDIA's MotionBricks and SONIC models for the G1, once (about 790 MB; NVIDIA Open Model Agreement).\n"
              "To do without them, stop this and set KESTREL_G1=policy.", flush=True)

        def say(line):
            print(line, flush=True)
            self.status = dict(boot="Getting the G1's movement models, once (about 790 MB). " + line.strip())
        say("connecting")
        if not fetch_bricks.fetch(say=say):
            print("They could not be downloaded; the G1 walks with the older policy for now.", flush=True)

    def _sim(self):
        self._motion_models()
        import house as HS
        import housebot as HB
        from house_lang import Lexicon
        self.HS, self.HB = HS, HB
        self.status = dict(boot="Building the house (the first start takes about a minute: it also makes the textures)...")
        self.h = h = HS.House(seed=self.a.seed, chase_size=(self.a.width, self.a.height))
        self.status = dict(boot="Waking the robot up...")
        h.reset()
        import random as _r
        _rng = _r.Random(self.a.seed)                      # a lived-in house: some grime and dust about
        h.world.soil(["bath", "basin", "toilet", "dining table"], 6, _rng)
        h.set_dirt(h.dirt_points(_rng.choice(["living room", "dining room", "bedroom"]), 30, _rng))
        self.bot = bot = HB.make_bot(h, log=lambda line: None if "KESTREL:" in line else self.push("log", line.strip()),
                                     seed=self.a.seed)
        bot.on_say = lambda line: self.push("robot", line)
        self.lex = Lexicon(h)
        self.viewer = None
        if self.a.viewer:
            import mujoco.viewer
            self.viewer = mujoco.viewer.launch_passive(h.mv, h.dv)
        self.real = None
        if self.a.real:                       # the realistic view (Filament, on the GPU), in its own process
            self.status = dict(boot="Starting the realistic renderer (Filament on your graphics card)...")
            from render_real import RealView
            rv = RealView(h, self.a.width, self.a.height)
            if rv.ok:
                self.real = rv
                print(f"realistic view on: {rv.info}", flush=True)
            else:
                print(f"realistic view unavailable ({rv.error}); showing the standard view", flush=True)
                self.push("log", f"(realistic view unavailable: {rv.error})")
        step_bot = h.step
        self.wall0, self.sim0 = time.time(), h.t
        self.k = 0

        def step(*args, **kw):            # real-time pacing and video, around every control step
            r = step_bot(*args, **kw)
            self.k += 1
            if self.k % self.a.render_every == 0:
                self._render()
            ahead = (h.t - self.sim0) / self.a.speed - (time.time() - self.wall0)
            if ahead > 0:
                time.sleep(ahead)
            elif ahead < -0.5:            # fell behind (slow machine): do not try to catch up
                self.wall0, self.sim0 = time.time(), h.t
            return r
        h.step = step
        self.ready.set()
        bot.say("hello")
        self.task = "idle"
        while True:
            try:
                if self.alarm_pending:
                    self.alarm_pending = False
                    self.free = False
                    self.task = "alarm: keeping away, alerting a human"
                    bot.on_alarm()
                    self.push("alert", "ALERT: violence reported. Robot stopped and kept its distance. A human must act.")
                elif not self.q.empty():
                    self.run(self.q.get())
                elif self.free and not bot.sup.latched:
                    if getattr(self, "agent_mode", False):
                        self.agent_free_time()
                    else:
                        self.free_will()
                else:
                    self.task = "e-stop: say 'reset'" if bot.sup.latched else ("sitting" if bot.seated else "idle")
                    if bot.seated:
                        bot.rest(0.2)
                    else:
                        bot.stand_still(0.2)
            except HB.Interrupted as ex:
                if str(ex) not in ("new instruction", "fell"):
                    self.push("log", f"(interrupted: {ex})")
                if h.holding is not None and str(ex) == "fell":
                    bot.release()
                if not bot.seated:
                    h.stiff(False)            # interrupted mid-crouch or mid-sit: back to the walking gains
                bot.arms = list(HB.CARRY_ARMS if h.holding else HB.REST_ARMS)
            except Exception:
                self.push("log", "error: " + traceback.format_exc().splitlines()[-1])
                traceback.print_exc()

    def _render(self):
        h = self.h
        from PIL import Image, ImageDraw
        if self.view == "head":
            img = Image.fromarray(h.ego()).resize((self.a.width, int(self.a.width * 3 / 4)), Image.BILINEAR)
        else:
            pic = None
            if self.real is not None:                 # the newest realistic frame (the simulation doesn't wait for it)
                pic = self.real.latest("house" if self.view == "house" else "follow")
                if self.real.error:                   # it failed: the standard view from now on
                    self.push("log", f"(realistic view stopped: {self.real.error}; showing the standard view)")
                    self.real, pic = None, None
            if pic is None:
                pic = h.chase_view("overview" if self.view == "house" else "follow")
            img = Image.fromarray(pic)
            iw = max(96, img.width // 5)
            ego = Image.fromarray(h.ego()).resize((iw, iw * 3 // 4), Image.BILINEAR)
            img.paste(ego, (img.width - iw - 8, 8))
        d = ImageDraw.Draw(img)
        x, y, _ = h.robot_pose()
        hud = f"{h.room_of(x, y)}  |  {self.task}"
        if h.holding:
            hud += f"  |  holding the {self.HS.OBJECTS[h.holding][5][0]}"
        d.rectangle([0, img.height - 26, img.width, img.height], fill=(16, 20, 26))
        d.text((10, img.height - 20), hud[:96], fill=(240, 200, 120))
        buf = io.BytesIO()
        img.convert("RGB").save(buf, "JPEG", quality=self.a.quality)
        with self.fr_cond:
            self.frame, self.frame_id = buf.getvalue(), self.frame_id + 1
            self.fr_cond.notify_all()
        if self.viewer is not None and self.viewer.is_running():
            self.viewer.sync()
        self.status = dict(room=h.room_of(x, y), task=self.task, holding=h.holding, seated=self.bot.seated,
                           estop=self.bot.sup.latched, fatigue=round(self.bot.fatigue, 2), free=self.free, t=round(h.t, 1))

    # ------------------------------------------------------------------ instructions
    def hear(self, text):
        """Called from the web thread (or terminal): reply to talk at once, queue actions, interrupt for new ones."""
        text = text.strip()
        if not text:
            return
        self.push("user", text)
        if not self.ready.is_set():
            self.push("robot", "One moment. I'm still waking up.")
            return
        if getattr(self, "uno_active", False) and not re.search(r"\b(stop|quit|end the game|i give up)\b", text.lower()):
            self.uno_q.put(text)                        # a game of Uno is on: this is your move
            return
        if getattr(self, "agent_mode", False):           # Claude as the robot's mind: what you say becomes its goal
            from house_lang import parse
            first = parse(text, self.h, self.lex)
            if first and first[0]["do"] in ("stop", "alarm", "refuse", "reset", "free"):
                acts = first                                # "do whatever you want": free time, Claude chooses
            else:
                acts = [{"do": "agent", "goal": text}]
        elif self.claude is not None:
            acts = self.claude.turn(text)
        else:
            from house_lang import parse
            acts = parse(text, self.h, self.lex)
        self.dispatch(acts)

    TALK_GESTURE = {"hello": "wave", "who": "explain", "how": "beat", "thanks": "welcome", "capabilities": "explain",
                    "unclear": "shrug", "refuse": "refuse", "where_me": "beat"}

    def dispatch(self, acts):
        bot, h = self.bot, self.h
        new_actions = []
        talk_gesture = None
        for a in acts:
            do = a["do"]
            if do == "say":
                talk_gesture = self.TALK_GESTURE.get(a["key"], "beat")
            elif do in ("refuse", "unclear"):
                talk_gesture = self.TALK_GESTURE[do]
            elif do == "where" and a["obj"] in bot.memory and bot.memory[a["obj"]]["room"] != "hand":
                talk_gesture = ("point_at", a["obj"])
            if do == "stop":
                self.free = False
                while not self.q.empty():
                    self.q.get_nowait()
                bot.interrupt = "new instruction"
                bot.say("stop")
            elif do == "alarm":
                while not self.q.empty():
                    self.q.get_nowait()
                self.alarm_pending = True
                bot.interrupt = "alarm"
            elif do == "refuse":
                bot.say("refuse")
            elif do == "unclear":
                bot.say("unclear")
            elif do == "say":
                key = a["key"]
                if key == "capabilities":
                    bot.say(CAPABILITIES)
                elif key == "where_me":
                    x, y, _ = h.robot_pose()
                    bot.say("where_me", room=h.room_of(x, y))
                elif key == "how":
                    bot.say("how", fat=bot.fatigue)
                else:
                    bot.say(key)
            elif do == "where":
                mem = bot.memory.get(a["obj"])
                name = self.HS.OBJECTS[a["obj"]][5][0]
                if mem is None:
                    bot.say("where_unknown", obj=name)
                elif mem["room"] == "hand":
                    bot.say(f"The {name} is on my hook. Right here.")
                else:
                    bot.say("where_obj", obj=name, room=mem["room"], ago=h.t - mem["t"])
            elif do == "where_person":
                px, py = h.person_xy(a["person"])
                bot.say(f"{'You are' if a['person'] == 'you' else a['person'].capitalize() + ' is'} in the {h.room_of(px, py)}.")
            elif do == "user_at":
                room = a["room"]
                cx, cy = h.b.rooms[room]["centre"]
                spot = self._free_spot(cx, cy)
                h.set_mocap("you", *spot)
                bot.say(f"Noted: you're in the {room}.")
            else:
                new_actions.append(a)
        if not new_actions and talk_gesture and self.task == "idle" and not bot.seated and not bot.sup.latched \
                and self.q.empty():
            new_actions_g = ({"do": "point_at", "obj": talk_gesture[1]} if isinstance(talk_gesture, tuple)
                             else {"do": "gesture", "name": talk_gesture})
            self.q.put(new_actions_g)                   # talking with the hands, when it is free to
        if new_actions:
            self.free = False
            while not self.q.empty():
                self.q.get_nowait()
            for a in new_actions:
                self.q.put(a)
            if self.task not in ("idle", "sitting") and not self.task.startswith("e-stop"):
                bot.interrupt = "new instruction"

    def _free_spot(self, cx, cy):
        h = self.h
        best = (cx, cy)
        for r in np.linspace(0, 1.5, 7):
            for k in range(12):
                x, y = cx + r * math.cos(k * math.pi / 6), cy + r * math.sin(k * math.pi / 6)
                if not h.occupied(x, y, 0.45):
                    return (x, y)
        return best

    def run(self, a):
        bot, h, HS = self.bot, self.h, self.HS
        do = a["do"]
        name = lambda o: HS.OBJECTS[o][5][0]          # noqa: E731
        if bot.sup.latched and do != "reset":
            bot.say("I'm on the floor with the e-stop set. Say 'reset' first.")
            return
        walking = do in ("go", "go_obj", "fetch", "pick", "place", "find", "tidy", "look", "chore") or (do == "sit" and a.get("chair") is not None)
        if do == "agent":
            walking = False                              # the agent decides for itself whether to stand up
        if bot.seated and walking:
            self.task = "standing up"
            if not bot.stand():
                return
        if do == "go":
            self.task = f"going to the {a['place']}" if a["place"] != "you" else "coming to you"
            bot.go(a["place"], speed=a.get("speed", 0.7))
        elif do == "go_obj":
            self.task = f"going to the {name(a['obj'])}"
            if bot.find(a["obj"]):
                p = bot.memory[a["obj"]]["xyz"]
                st = bot.stand_point(p[:2], 0.7, 0.0, min_clear=0.3)
                if st:
                    bot.goto(st[0], face=st[1])
                    bot.say("arrive", place=name(a["obj"]))
        elif do == "fetch":
            to = a.get("to") or "you"
            self.task = f"fetching the {name(a['obj'])}" + ("" if to == "you" else f" to the {to}")
            if h.holding == a["obj"]:
                bot.place(to)
            else:
                if h.holding is not None:
                    bot.place("floor")
                bot.fetch(a["obj"], to=to)
        elif do == "find":
            self.task = f"looking for the {name(a['obj'])}"
            if bot.find(a["obj"]):
                bot.say("found", obj=name(a["obj"]), room=bot.memory[a["obj"]]["room"])
        elif do == "pick":
            self.task = f"picking up the {name(a['obj'])}"
            bot.pick(a["obj"])
        elif do == "place":
            self.task = f"putting it on the {a['where']}"
            bot.place(a["where"])
        elif do == "sit":
            chair = a.get("chair")
            if chair == "dining chair":
                x, y, _ = h.robot_pose()
                chair = min([c for c in h.b.chairs if c.startswith("dining")], key=lambda c: math.dist((x, y), h.b.chairs[c]["xy"]))
            self.task = "sitting down"
            if h.holding is not None:
                bot.place("floor")
            if bot.sit(chair):
                self.task = "sitting"
        elif do == "stand":
            self.task = "standing up"
            bot.stand()
        elif do == "look":
            self.task = "looking around"
            bot.look_around()
        elif do == "point_at":
            self.task = "pointing"
            p = bot.memory.get(a["obj"], {}).get("xyz")
            if p is not None:
                x, y, _ = h.robot_pose()
                bot.turn_to(math.atan2(p[1] - y, p[0] - x))
                h.point(p)
        elif do == "gesture":
            self.task = "gesturing"
            if not bot.seated:
                h.gesture(a["name"])
        elif do == "tidy":
            self.task = "tidying up"
            self.tidy(all_of_it=True)
        elif do == "chore":
            self.run_chore(a)
        elif do == "agent":
            self.run_agent(a["goal"])
        elif do == "free":
            bot.say(self.rng.choice(self.bot_lines("free")))
            self.free = True
        elif do == "reset":
            if bot.sup.latched:
                bot.reset_after_fall()
            else:
                bot.say("Nothing to reset. I'm upright.")

    # ------------------------------------------------------------------ chores (chores.py) and Uno with you
    def run_chore(self, a):
        import chores as C
        bot, h = self.bot, self.h
        c = C.Chores(bot)
        name = a["name"]
        if h.holding is not None and name not in ("tea",):
            bot.place("floor")
        labels = dict(tea="making tea", pasta="cooking pasta", vacuum=f"vacuuming the {a.get('room', 'room')}",
                      tidy_room="tidying the kids' room", table="setting the table", washup="washing up",
                      trash="taking out the rubbish", plants="watering the plants", laundry="doing the laundry",
                      visitor="answering the door", saturday="doing all the chores", uno="playing Uno with you")
        self.task = labels.get(name, name)
        if name == "uno":
            self.uno_active = True
            try:
                ok, note = c.play_uno(seed=self.rng.randrange(10 ** 6), you_move=self.your_uno_move)
            finally:
                self.uno_active = False
        else:
            fn = dict(tea=c.make_tea, pasta=c.cook_pasta, vacuum=lambda: c.vacuum(a.get("room", "dining room"),
                      seed=self.rng.randrange(1000)), tidy_room=c.tidy_room, table=c.set_table, washup=c.wash_up,
                      trash=c.take_out_trash, plants=c.water_plants, laundry=c.laundry, visitor=c.greet_visitor,
                      saturday=c.saturday)[name]
            ok, note = fn()
        self.push("robot", f"({'done' if ok else 'not done'}: {note})")

    def run_agent(self, goal):
        """Claude works on the goal: it sees the robot's camera every step, acts with small skills, learns (agent.py)."""
        if getattr(self, "agent", None) is None:
            from agent import RobotAgent
            m, kf, ws = self.agent_args
            self.agent = RobotAgent(self.h, self.bot, model=m, key_file=kf, workspace=ws,
                                    on_event=lambda kind, text: self.push("robot" if kind == "thought" else "log",
                                                                          text if kind == "thought" else f"({kind}: {text[:300]})"))
        self.task = f"working on: {goal[:60]}"
        try:
            ok, summary = self.agent.run(goal)
        except Exception as e:                          # no credential, offline: say so, fall back to plain commands
            name = type(e).__name__
            self.push("robot", f"My mind is offline ({name}). Plain commands work: try 'go to the kitchen'.")
            from house_lang import parse
            for act in parse(goal, self.h, self.lex):
                if act["do"] not in ("agent", "unclear"):
                    self.run(act)
            return
        self.push("robot", f"({'done' if ok else 'not done'}: {summary})")

    def your_uno_move(self, g):
        """Your turn at Uno: the robot reads out your hand; you type a card ('red 7', 'blue skip', 'wild green',
        'wild four yellow') or 'draw'. No answer in two minutes: it plays a card for you."""
        import uno as U
        hand = g.hands[g.turn]
        self.bot.say(f"Your turn. Top card: {g.discard[-1]} ({g.colour}). You hold: " + ", ".join(map(str, hand)) + ".")
        while True:
            try:
                text = self.uno_q.get(timeout=120).lower().strip()
            except queue.Empty:
                opts = g.playable(g.turn)
                return (opts[0], "red" if opts and opts[0].colour is None else None) if opts else (None, None)
            if re.search(r"\bdraw\b|\bpass\b|\bpick up\b", text) and not re.search(r"wild|draw ?(two|2|four|4)|\+[24]", text):
                return None, None                                   # "draw", not "red draw two" / "wild draw four"
            col = next((c for c in U.COLOURS if c in text), None)
            val = None
            if "wild" in text:
                val = "wild4" if re.search(r"four|4|draw", text) else "wild"
            else:
                for v, pat in (("draw2", r"draw ?two|draw ?2|\+2"), ("skip", r"skip"), ("reverse", r"reverse")):
                    if re.search(pat, text):
                        val = v
                m = re.search(r"\b([0-9])\b", text)
                if val is None and m:
                    val = m.group(1)
            card = next((c for c in hand if c.value == val and (c.colour == col or c.colour is None)), None)
            if card is None:
                self.bot.say("You don't have that card. Try again, or say draw.")
                continue
            if not g.legal(card, hand):
                self.bot.say(f"That doesn't go on {g.discard[-1]}. Try again, or say draw.")
                continue
            if card.colour is None and col is None:
                self.bot.say("Which colour? Say the card again with a colour, like 'wild blue'.")
                continue
            return card, (col if card.colour is None else None)

    @staticmethod
    def bot_lines(key):
        import housebot as HB
        return HB.LINES[key]

    # ------------------------------------------------------------------ tidying and free will
    def misplaced(self):
        h, bot, HS = self.h, self.bot, self.HS
        out = []
        for o, mem in bot.memory.items():
            if mem["room"] == "hand" or o == h.holding:
                continue
            home = HS.OBJECTS[o][6]
            if home in h.b.containers:
                x0, x1, y0, y1 = h.b.containers[home]["box"]
                home_room = h.room_of((x0 + x1) / 2, (y0 + y1) / 2)
            else:
                home_room = h.room_of(*h.b.furniture[home]["xy"]) if home in h.b.furniture else home
            if mem["room"] != home_room:
                out.append((o, home, mem["room"]))
        return out

    def tidy(self, all_of_it=False):
        bot = self.bot
        done = 0
        if not bot.memory:
            bot.look_around(report=False)
        for o, home, room in self.misplaced():
            bot.say(self.rng.choice(FREE_LINES["tidy"]).format(obj=self.HS.OBJECTS[o][5][0], room=room))
            if bot.fetch(o, to=home):
                done += 1
            if not all_of_it:
                break
        if all_of_it:
            bot.say("tidy_done")
        return done

    FREE_GOAL = ("Free time: nobody needs anything right now. Choose something to do yourself - practise something that "
                 "failed before, try something you have never done, improve one of your skills, or see to something in "
                 "the house that needs doing. One activity, then done.")

    def agent_free_time(self):
        """Free time in agent mode: Claude picks the activity (each one costs API tokens, so there is a pause between
        them and a cap per session: --free-limit)."""
        n = getattr(self, "free_done", 0)
        if n >= self.a.free_limit:
            if n == self.a.free_limit:
                self.push("robot", f"(I've had {n} free-time activities this session: resting now. --free-limit to change.)")
                self.free_done = n + 1
            self.bot.stand_still(0.5) if not self.bot.seated else self.bot.rest(0.5)
            return
        if self.h.t - getattr(self, "free_last", -1e9) < 60.0:   # a minute between activities
            self.bot.stand_still(0.5) if not self.bot.seated else self.bot.rest(0.5)
            return
        self.free_done = n + 1
        self.run_agent(self.FREE_GOAL)
        self.free_last = self.h.t

    def free_will(self):
        """Its own choice: activities scored from drives (tiredness, tidiness, sociability, curiosity, duty), each with
        a memory of when it last did it so it does not repeat itself, and some randomness."""
        h, bot = self.h, self.bot
        x, y, _ = h.robot_pose()
        here = h.room_of(x, y)
        R, ago = self.rng.random, (lambda key, default=-999: h.t - self.last_visit.get(key, default))
        guardian = 0.3 if os.environ.get("KESTREL_VARIANT") == "h2x" else 0.0
        opts = []
        if bot.fatigue > 0.5:
            opts.append((2.0 + bot.fatigue, "rest", None))
        if self.misplaced():
            opts.append((1.1 + R(), "tidy", None))
        if ago("water") > 300:
            opts.append((0.7 + 0.6 * R(), "water", None))
        if ago("patrol") > 240:
            opts.append((0.6 + guardian + 0.6 * R(), "patrol", None))
        if ago("window") > 200:
            opts.append((0.45 + 0.5 * R(), "window", None))
        if ago("think") > 150:
            opts.append((0.25 + 0.4 * R(), "think", None))
        for n in h.b.people:
            dist = math.dist(h.person_xy(n), (x, y))
            if dist < 7.0 and ago(f"greet {n}") > 150:
                opts.append((0.8 + 0.5 * R() - 0.05 * dist, "greet", n))
        for r in h.b.rooms:
            if r in ("garden", here):
                continue
            opts.append((min(ago(r, -120), 180) / 180 + 0.5 * R(), "visit", r))
        opts.sort(key=lambda o: -o[0])
        _, kind, arg = opts[0]
        self.task = f"free will: {kind}" + (f" ({arg})" if arg else "")
        self.last_visit[kind if kind not in ("visit", "greet") else (arg if kind == "visit" else f"greet {arg}")] = h.t
        line = lambda key, **kw: bot.say(self.rng.choice(FREE_LINES[key]).format(**kw))       # noqa: E731
        if kind == "rest":
            line("rest")
            if bot.sit():
                self.task = "free will: resting"
                bot.rest(15.0)
                bot.stand()
            else:
                bot.fatigue *= 0.5
        elif kind == "tidy":
            self.tidy()
        elif kind == "water":
            line("water")
            if h.holding not in (None, "can"):
                bot.place("floor")
            if h.holding == "can" or bot.pick("can"):
                cx, cy = h.robot_pose()[:2]
                plant = min(h.b.plants, key=lambda p: (self.last_visit.get(f"plant {p}", -999), math.dist(p, (cx, cy))))
                self.last_visit[f"plant {plant}"] = h.t
                st = bot.stand_point(plant, 0.75, 0.0, min_clear=0.3)
                if st and bot.goto(st[0], face=st[1]):
                    h.gesture("pour")
                    line("watered")
                bot.place("patio")
        elif kind == "patrol":
            line("patrol")
            rooms = [r for r in h.b.rooms if r not in ("garden", "porch", "patio", here)]
            self.rng.shuffle(rooms)
            for r in rooms[:3]:
                if bot.goto(bot.clear_of_people(h.b.rooms[r]["centre"], h.b.rooms[r]["box"])):
                    bot.look_around(report=False)
                    line("patrol_room", room=r)
            line("patrol_done")
        elif kind == "window":
            spot, face, view = self.rng.choice(h.b.windows)
            if bot.goto(spot, face=face):
                h.gesture("think")
                line("window", view=view.capitalize() if view[0].islower() else view)
        elif kind == "think":
            h.gesture("think")
            line("think")
        elif kind == "greet":
            name = "you" if arg == "you" else arg.capitalize()
            if bot.go(arg):
                h.gesture("wave")
                line("greet", name=name)
        else:
            line("visit", room=arg)
            if bot.goto(bot.clear_of_people(h.b.rooms[arg]["centre"], h.b.rooms[arg]["box"])):
                bot.look_around()


# ====================================================================== the web page
PAGE = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>__BODY__ live</title><link rel="icon" href="data:,">
<style>
:root{--bg:#0f1318;--panel:#171c23;--line:#2a313b;--text:#e8ecf1;--muted:#9aa5b1;--accent:#f0b35a;--robot:#f6d49a;--you:#9fd3ff;--alert:#ff5d5d}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--line)}
header h1{font-size:17px;margin:0;letter-spacing:.04em}header .st{margin-left:auto;color:var(--muted);font-size:13px}
main{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:14px;padding:14px 16px;max-width:1400px;margin:0 auto}
@media (max-width:900px){main{grid-template-columns:minmax(0,1fr)}}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.video img{display:block;width:100%;height:auto;background:#000;aspect-ratio:8/5}
.vwrap{position:relative}
.boot{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;
 padding:20px;text-align:center;background:#0b0e12;color:var(--muted);font-size:14px}
.boot[hidden]{display:none}.boot.err{color:#ffd6d6}.boot b{color:var(--text);font-size:16px}
.spin{width:28px;height:28px;border:3px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:sp 1s linear infinite}
@keyframes sp{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.spin{animation:none}}
.bar{display:flex;flex-wrap:wrap;gap:8px;padding:10px}
button{font:inherit;color:var(--text);background:#222a34;border:1px solid var(--line);border-radius:8px;padding:8px 12px;cursor:pointer}
button:hover{border-color:#4b5664}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button[aria-pressed=true]{background:#3a2f1c;border-color:var(--accent)}
.alarm{background:#3a1717;border-color:#7a2a2a;color:#ffd6d6;margin-left:auto}
.chat{display:flex;flex-direction:column;height:min(70vh,640px)}
.log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px}
.m{max-width:92%;padding:8px 11px;border-radius:10px;white-space:pre-wrap;word-wrap:break-word}
.robot{background:#262017;color:var(--robot);align-self:flex-start}.user{background:#16283a;color:var(--you);align-self:flex-end}
.logline{color:var(--muted);font-size:12.5px;align-self:flex-start}.alert{background:#3a1717;color:#ffd6d6;align-self:stretch;font-weight:600}
form{display:flex;gap:8px;padding:10px;border-top:1px solid var(--line)}
input[type=text]{flex:1;min-width:0;font:inherit;color:var(--text);background:#0f1318;border:1px solid var(--line);border-radius:8px;padding:9px 11px}
.chips{display:flex;flex-wrap:wrap;gap:6px;padding:0 10px 10px}.chips button{font-size:13px;padding:6px 9px}
.mic.on{background:#3a1717;border-color:var(--alert)}
.hint{color:var(--muted);font-size:12.5px;padding:0 12px 10px}
.pick{color:var(--muted);font-size:13px;display:flex;align-items:center;gap:6px}
select{font:inherit;font-size:13px;color:var(--text);background:#222a34;border:1px solid var(--line);border-radius:8px;padding:5px 8px}
select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (max-width:600px){header{flex-wrap:wrap}header .st{margin-left:0;width:100%}}
</style></head><body>
<header><h1>__BODY__ &middot; live in the house</h1>
<label class="pick">Robot <select id="robot" aria-label="Robot body">
<option value="kestrel"__SEL_KESTREL__>KESTREL S1</option><option value="h2x"__SEL_H2X__>Unitree H2-X</option><option value="g1"__SEL_G1__>Unitree G1</option></select></label>
<div class="st" id="st" aria-live="polite">connecting&hellip;</div></header>
<main>
<section class="panel video" aria-label="Live view">
<div class="vwrap"><img id="v" src="/stream" alt="Live simulation view of the robot in the house">
<div class="boot" id="boot" role="status" aria-live="polite"><div class="spin"></div><b>Starting the robot's house</b><span id="bootmsg">Starting up...</span></div></div>
<div class="bar" role="group" aria-label="Camera">
<button data-view="follow" aria-pressed="true">Follow</button><button data-view="house" aria-pressed="false">Whole house</button><button data-view="head" aria-pressed="false">Head camera</button>
<button id="reset" title="After a fall: help it up">Reset after fall</button>
<button class="alarm" id="alarm" title="Tell the robot someone is being hurt">Someone's being hurt</button>
</div></section>
<section class="panel chat" aria-label="Conversation">
<div class="log" id="log" role="log" aria-live="polite"></div>
<div class="chips" aria-label="Try">
<button>Bring me the kettle</button><button>Go to the bedroom</button><button>Sit on the desk chair</button><button>Stand up</button><button>What do you see?</button><button>Tidy up</button><button>Do whatever you want</button><button>Stop</button>
</div>
<form id="f"><button type="button" class="mic" id="mic" aria-pressed="false" title="Hold a conversation by voice">&#127908; Talk</button>
<input type="text" id="t" placeholder="Tell it what to do&hellip;" autocomplete="off" aria-label="Instruction">
<button type="submit">Send</button><button type="button" id="spk" aria-pressed="true" title="Read replies aloud">&#128266;</button></form>
<div class="hint" id="hint">Type, or press Talk and speak. A new instruction interrupts the current one. On an iPhone, tap anywhere once so it can speak aloud.</div>
</section></main>
<script>
const log=document.getElementById('log'),st=document.getElementById('st'),t=document.getElementById('t');
let speak=true,lastId=-1,unlocked=false;
function unlock(){if(unlocked||!('speechSynthesis' in window))return;unlocked=true;const u=new SpeechSynthesisUtterance(' ');u.volume=0;speechSynthesis.speak(u);}
document.addEventListener('click',unlock,{capture:true});document.addEventListener('touchend',unlock,{capture:true});
function add(kind,text){const d=document.createElement('div');d.className='m '+(kind==='log'?'logline':kind);d.textContent=text;log.appendChild(d);log.scrollTop=log.scrollHeight;
 if(kind==='robot'&&speak&&'speechSynthesis' in window){const u=new SpeechSynthesisUtterance(text);u.pitch=0.55;u.rate=0.98;const vs=speechSynthesis.getVoices();const v=vs.find(v=>/male|daniel|george|alex|fred|ryan/i.test(v.name)&&/en/i.test(v.lang))||vs.find(v=>/en/i.test(v.lang));if(v)u.voice=v;speechSynthesis.speak(u);}}
function send(text){fetch('/say',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})});}
document.getElementById('f').onsubmit=e=>{e.preventDefault();if(t.value.trim()){send(t.value);t.value='';}};
document.querySelectorAll('.chips button').forEach(b=>b.onclick=()=>send(b.textContent));
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{fetch('/view',{method:'POST',body:b.dataset.view});document.querySelectorAll('[data-view]').forEach(x=>x.setAttribute('aria-pressed',x===b));});
document.getElementById('alarm').onclick=()=>send("Someone is being hurt!");
document.getElementById('reset').onclick=()=>send("reset");
const robot=document.getElementById('robot');
robot.onchange=()=>{const name=robot.options[robot.selectedIndex].text;robot.disabled=true;st.textContent='switching to '+name+'…';
 add('log','Switching to '+name+'. The house restarts with the new body; this takes about half a minute.');
 fetch('/robot',{method:'POST',body:robot.value}).then(()=>{const t0=Date.now();const poll=()=>setTimeout(()=>fetch('/state').then(r=>r.json()).then(s=>{if(s.room&&s.body===robot.value)location.reload();else poll();}).catch(poll),1500);setTimeout(poll,2500);});};
const spk=document.getElementById('spk');spk.onclick=()=>{speak=!speak;spk.setAttribute('aria-pressed',speak);if(!speak&&'speechSynthesis' in window)speechSynthesis.cancel();};
const es=new EventSource('/events');es.onmessage=e=>{const m=JSON.parse(e.data);if(m.id>lastId){lastId=m.id;add(m.kind,m.text);}};
const boot=document.getElementById('boot'),bootmsg=document.getElementById('bootmsg'),vid=document.getElementById('v');
let fails=0;
vid.onerror=()=>setTimeout(()=>{vid.src='/stream?'+Date.now();},2000);          // the stream dropped: reconnect
setInterval(()=>fetch('/state').then(r=>r.json()).then(s=>{fails=0;
 if(s.error){boot.hidden=false;boot.classList.add('err');boot.innerHTML='<b>The simulation could not start</b><span></span><span>The log is /tmp/kestrel-live.log in the codespace. Run: bash projects/kestrel-humanoid/brain/codespace_start.sh</span>';boot.children[1].textContent=s.error;st.textContent='error';return;}
 if(!s.room){boot.hidden=false;bootmsg.textContent=s.boot||'Starting up...';st.textContent='starting…';return;}
 boot.hidden=true;st.textContent=`${s.room} · ${s.task}`+(s.holding?` · holding ${s.holding}`:'')+(s.estop?' · E-STOP':'')+` · fatigue ${Math.round(s.fatigue*100)}%`;}).catch(()=>{if(++fails>3)st.textContent='reconnecting…';}),1000);
const SR=window.SpeechRecognition||window.webkitSpeechRecognition,mic=document.getElementById('mic');
if(!SR){mic.disabled=true;mic.title='Voice input needs Chrome, Edge or Safari';}
else{const r=new SR();r.lang='en-US';r.interimResults=false;r.continuous=false;let on=false;
 r.onresult=e=>{const txt=e.results[0][0].transcript;send(txt);};r.onend=()=>{on=false;mic.classList.remove('on');mic.setAttribute('aria-pressed','false');};
 r.onerror=e=>{document.getElementById('hint').textContent='Voice: '+e.error+' (allow the microphone, or type instead).';};
 mic.onclick=()=>{if(on){r.stop();return;}if('speechSynthesis' in window)speechSynthesis.cancel();on=true;mic.classList.add('on');mic.setAttribute('aria-pressed','true');r.start();};}
</script></body></html>"""


def make_handler(live):
    class H(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *a):
            pass

        def _send(self, code, body, ctype):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path in ("/", "/index.html"):
                v = os.environ.get("KESTREL_VARIANT")
                title = {"h2x": "Unitree H2-X", "g1": "Unitree G1"}.get(v, "KESTREL")
                page = (PAGE.replace("__BODY__", title).replace("__SEL_H2X__", " selected" if v == "h2x" else "")
                        .replace("__SEL_G1__", " selected" if v == "g1" else "")
                        .replace("__SEL_KESTREL__", "" if v in ("h2x", "g1") else " selected"))
                self._send(200, page.encode(), "text/html; charset=utf-8")
            elif self.path == "/state":
                st = dict(live.status, body=live.robot)
                self._send(200, json.dumps(st).encode(), "application/json")
            elif self.path.split("?")[0] == "/stream":
                self.send_response(200)
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                last = -1
                try:
                    while True:
                        with live.fr_cond:
                            live.fr_cond.wait_for(lambda: live.frame_id != last, timeout=5)
                            f, last = live.frame, live.frame_id
                        if f is None:
                            continue
                        self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(f)).encode() + b"\r\n\r\n" + f + b"\r\n")
                except (BrokenPipeError, ConnectionResetError):
                    pass
            elif self.path == "/events":
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                i = max(0, len(live.events) - 30)
                try:
                    while True:
                        with live.ev_cond:
                            live.ev_cond.wait_for(lambda: len(live.events) > 0 and live.events[-1][0] >= i, timeout=15)
                            new = [e for e in live.events if e[0] >= i]
                        if not new:
                            self.wfile.write(b": keep-alive\n\n")
                            self.wfile.flush()
                            continue
                        for eid, kind, text in new:
                            self.wfile.write(f"data: {json.dumps(dict(id=eid, kind=kind, text=text))}\n\n".encode())
                            i = eid + 1
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    pass
            elif self.path == "/favicon.ico":
                self._send(204, b"", "image/x-icon")
            else:
                self._send(404, b"not found", "text/plain")

        def do_POST(self):
            n = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(n).decode("utf-8", "replace")
            if self.path == "/say":
                try:
                    text = json.loads(body).get("text", "")
                except json.JSONDecodeError:
                    text = body
                threading.Thread(target=live.hear, args=(text[:500],), daemon=True).start()
                self._send(200, b"ok", "text/plain")
            elif self.path == "/view":
                if body in ("follow", "house", "head"):
                    live.view = body
                self._send(200, b"ok", "text/plain")
            elif self.path == "/robot":
                if body not in ROBOTS:
                    self._send(400, b"unknown robot", "text/plain")
                    return
                self._send(200, b"ok", "text/plain")
                if body != live.robot:
                    threading.Thread(target=restart_as, args=(body,), daemon=True).start()
            else:
                self._send(404, b"not found", "text/plain")
    return H


ROBOTS = {"kestrel": "s1body", "h2x": "h2x", "g1": "g1"}


def restart_as(robot):
    """Switch bodies from the web page: the robot model is fixed when the simulation imports it, so start this program
    again in place (same process, same port and options) with --robot changed. The page reloads when it is back."""
    time.sleep(0.4)                                  # let the reply reach the browser
    argv = [x for x in sys.argv[1:]]
    if "--robot" in argv:
        k = argv.index("--robot")
        del argv[k:k + 2]
    argv = [a for a in argv if not a.startswith("--robot=")]
    print(f"switching to {robot}: restarting", flush=True)
    sys.stdout.flush()
    if os.environ.get("KESTREL_RESTART_FILE"):        # Windows: the supervisor (main) starts it again for us
        Path(os.environ["KESTREL_RESTART_FILE"]).write_text(json.dumps(argv + ["--robot", robot]))
        os._exit(RESTART_CODE)
    os.execv(sys.executable, [sys.executable, str(Path(__file__).resolve())] + argv + ["--robot", robot])


RESTART_CODE = 75


def supervise():
    """Windows: os.execv starts a new process and ends this one, so the console's prompt came back while the new
    program kept printing over it (and Ctrl+C no longer stopped it). Instead this process stays with the console and
    runs the program as a child, starting it again with the new options when it asks to (switching robots)."""
    import subprocess
    import tempfile
    fd, restart_file = tempfile.mkstemp(prefix="kestrel_restart_", suffix=".json")
    os.close(fd)
    args = sys.argv[1:]
    env = dict(os.environ, KESTREL_RESTART_FILE=restart_file)
    try:
        while True:
            rc = subprocess.call([sys.executable, str(Path(__file__).resolve())] + args, env=env)
            if rc != RESTART_CODE:
                return rc
            args = json.loads(Path(restart_file).read_text())
    except KeyboardInterrupt:
        return 0
    finally:
        try:
            os.remove(restart_file)
        except OSError:
            pass


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--robot", choices=sorted(ROBOTS), default="kestrel",
                    help="the body: kestrel (KESTREL S1), h2x (Unitree H2-X, on Unitree's H2 model) or g1 (Unitree G1)")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1", help="0.0.0.0 to open it to other devices on your network")
    ap.add_argument("--viewer", action="store_true", help="also open MuJoCo's interactive 3D viewer")
    ap.add_argument("--real", action="store_true",
                    help="realistic view: Filament on the graphics card (python real_assets.py first for the real "
                         "furniture; KESTREL_FILAMENT_API=opengl if Vulkan won't start)")
    ap.add_argument("--terminal", action="store_true", help="also read instructions typed in this terminal")
    ap.add_argument("--claude", action="store_true", help="let a Claude model hold the conversation (ANTHROPIC_API_KEY)")
    ap.add_argument("--claude-model", default="claude-haiku-5-5",
                    help="model for talk mode (--claude): turning what you say into actions")
    ap.add_argument("--agent-model", default="claude-sonnet-5-5",
                    help="model for agent mode (--claude --agent): sees every step, plans, learns "
                         "(claude-opus-5-5 for harder tasks, at about twice the cost)")
    ap.add_argument("--free-limit", type=int, default=10,
                    help="agent mode: at most this many free-time activities per session (each costs API tokens)")
    ap.add_argument("--agent", action="store_true",
                    help="with --claude: Claude is the robot's mind - it sees the camera every step, chooses small actions, "
                         "and learns skills and lessons across sessions (agent.py)")
    ap.add_argument("--claude-key-file", default=None,
                    help="file holding the Anthropic key (default: anthropic_key.txt next to live.py, if present)")
    ap.add_argument("--claude-workspace", default=None,
                    help="workspace id (wrkspc_...) for a key that is not scoped to one workspace")
    ap.add_argument("--local", default=None, metavar="MODEL",
                    help="let a local model hold the conversation, e.g. qwen3:8b (Ollama or LM Studio)")
    ap.add_argument("--local-url", default="http://localhost:11434/v1",
                    help="OpenAI-compatible server of the local model (LM Studio: http://localhost:1234/v1)")
    ap.add_argument("--speed", type=float, default=1.0, help="simulation speed relative to real time")
    ap.add_argument("--width", type=int, default=800)
    ap.add_argument("--height", type=int, default=500)
    ap.add_argument("--render-every", type=int, default=5, help="video frame every N control steps (50 Hz)")
    ap.add_argument("--quality", type=int, default=72, help="JPEG quality of the video")
    ap.add_argument("--phone", action="store_true",
                    help="lighter video for a phone on mobile data: 640 x 400, about 6 frames a second")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--script", default=None, help="test: a file of 'seconds|instruction' lines to play, then exit")
    ap.add_argument("--verbose", action="store_true")
    a = ap.parse_args()
    os.environ["KESTREL_VARIANT"] = ROBOTS[a.robot]      # read when the simulation thread imports the robot model
    if a.phone:
        a.width, a.height, a.render_every, a.quality = 640, 400, 8, 60
    live = Live(a)
    live.robot = a.robot
    if a.claude and a.agent:                             # Claude as the robot's mind (sees, acts, learns)
        live.agent_mode, live.agent_args = True, (a.agent_model, a.claude_key_file, a.claude_workspace)
    elif a.claude:
        from live_claude import ClaudeBrain
        live.claude = ClaudeBrain(live, model=a.claude_model, key_file=a.claude_key_file, workspace=a.claude_workspace)
    elif a.local:                                        # the same interface: turn(text) -> actions
        from live_local import LocalBrain
        live.claude = LocalBrain(live, model=a.local, url=a.local_url)
    threading.Thread(target=live.sim_thread, daemon=True).start()
    if a.script:
        live.ready.wait()
        t0 = time.time()
        for line in Path(a.script).read_text().splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            at, _, text = line.partition("|")
            while time.time() - t0 < float(at) / a.speed:
                time.sleep(0.05)
            live.hear(text)
        return
    srv = ThreadingHTTPServer((a.host, a.port), make_handler(live))
    srv.daemon_threads = True
    print(f"KESTREL live: open http://{'localhost' if a.host in ('127.0.0.1', '0.0.0.0') else a.host}:{a.port}", flush=True)
    if a.terminal:
        def term():
            for line in sys.stdin:
                live.hear(line)
        threading.Thread(target=term, daemon=True).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    if os.name == "nt" and not os.environ.get("KESTREL_RESTART_FILE"):
        sys.exit(supervise())
    main()
