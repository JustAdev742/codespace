# MotionBricks and SONIC: how the G1 moves in the house

The G1 in the house (`brain/live.py --robot g1`) moves with two of NVIDIA's published networks, both on an ordinary CPU:

| Part | What it does | File |
|---|---|---|
| [MotionBricks](https://github.com/NVlabs/motionbricks) | plans the next second or so of whole-body movement: walking to a command, to a mark, through a pose, reaching | `bricks.py` |
| [SONIC](https://huggingface.co/nvidia/GEAR-SONIC) | the tracker: 50 times a second, joint targets that keep the real, falling-over robot on that plan | `sonic.py` |
| Terrain | MotionBricks plans for a flat floor; this bends its plan onto door strips and rugs | `terrain.py` |
| Climbing | stairs and steps, one balanced step after another, without either network (nothing trained: least squares on the forces under the feet) | `climb.py` |
| Poses | a whole-body pose from what it should achieve: feet here, a hand there, balanced; about 5 ms | `pose.py` |
| Rehearsal | tries a movement on a private copy of the body before doing it for real | `rehearse.py` |
| Body | one interface over all of it: `walk`, `stand_at` a mark, `reach` and `track` a hand, `sit_on`, `footsteps`, `follow` any 29-joint movement, leaning against a load | `body.py` |
| Download | the models, once, checked by SHA-256, with the weights moved beside the model so it takes half the memory | `fetch_bricks.py` |

A plan takes 75 to 130 ms on one or two CPU threads, a tracker step 4 ms; the whole house with both networks takes 2.1 GB of
memory. No GPU is used.

```bash
pip install onnxruntime onnx
python -m motion.fetch_bricks       # from train/, about 790 MB; live.py --robot g1 does it by itself the first time
```

`KESTREL_G1=policy` goes back to the older small walking policy (`runs/g1b`), which is also what runs without the models.

**Licences.** MotionBricks' code is Apache-2.0; both sets of weights are under the NVIDIA Open Model Agreement. They are
downloaded from NVIDIA and never committed here. The motion samples bundled with MotionBricks are for evaluation only and
are not used. Fighting styles are left out on purpose.

**Stairs and steps, measured.** MotionBricks plans for flat floors, and SONIC feels only joints and tilt, so for a change
of level over 4.5 cm the robot switches to `climb.py`: it stands square to the step, shifts its weight, moves one foot,
and goes on only when that foot really stands. On a test bench, with random sideways nudges on the way:

| Steps | Up | Down |
|---|---|---|
| A flight of 12, 10 cm each (the house's stairs) | 4 of 4 | 4 of 4 |
| 2 of 7 cm (a doorstep) | 12 of 12 | 12 of 12 |
| 14 cm (the sunken lounge) | 11 of 12 | 12 of 12 |
| 3 of 10 cm, nudges half as hard again | 9 of 12 | 8 of 12 |

It is slow (a flight of 12 takes about 50 s), and a real shove on the stairs still brings it down: a sole is only 5 cm
wide, and it does not yet step to catch itself there. Steps of 18 cm, as in many real houses, are too high for it (0 of
6 up, with an earlier version).

# Moving without training (works now, on an ordinary PC)

The G1 does what it is told - walk anywhere, turn, wave, bow, point, reach, crouch, walk tired or proud, wave while
walking - smoothly and physically balanced, with **no training**: no GPU, no server, no weeks. It starts in seconds.

![the G1 moving without training](../../media/g1_moves_without_training.png)
Video: [`media/g1_moves_without_training.mp4`](../../media/g1_moves_without_training.mp4) (39.5 s, no falls).

On Windows: double-click `train/run_mover.bat` (or `run_mover.bat --claude`, or `run_mover.bat --local qwen3:8b`).
On Linux / macOS: `train/run_mover.sh`. The first run installs the packages, downloads the Bandai Namco motion dataset
and builds the motion library (about 10 minutes); a 3D window then shows the robot and you type in the terminal:
`walk`, `walk fast`, `turn left`, `stop`, `wave`, `bow`, `point`, `reach up`, `pick up`, `crouch`, `look left`,
`walk and wave`, `style tired`, `free` (it does whatever it likes), `list`. With `--claude` or `--local` you just talk
to it, and the language model turns what you say into moves, composing new ones from the parts below.

How it works (`mover.py`, all of it running live on one CPU core):

| Part | What it does | File |
|---|---|---|
| Brain | you, Claude, a local model or free will: chooses *what* to do | `live_mover.py` |
| Motion matching | finds the best frame in 1.3 h of human motion capture for the intent, ten times a second, and blends every switch away (inertialization). It searches with the robot's own feet, so the human arm swing stays in step with the robot's legs, as in people | `matching.py` |
| Walker | plans footsteps and a balanced centre-of-mass path (ZMP preview control) for any walking command, and moves a footstep to catch itself if it drifts | `walker.py` |
| Whole-body controller | turns all of it into 29 joint torques every 2 ms: balance first (centre of mass, feet, body spin), then hands, then the human style | `wbc.py` |
| Layers | an action for the arms only (wave while walking), hand targets, crouch, lean, look - combinable | `mover.py` |

Tested in MuJoCo, on the G1's real masses and torque limits:
- the scripted demo above, with no falls;
- walking from 0.15 to 0.35 m/s, backward, sideways, and turning on the spot and while walking;
- hands reaching their targets within 1–2.5 cm;
- a soak test (`soak_mover.py`): random intents, styles and layers, a new one every 1.5–6 s, for hours.

The soak results, step by step:

| Version | Falls |
|---|---|
| First version | 24 per hour |
| Final version, turning limited to 0.3 rad/s | 3 in 160 robot-minutes and 2,560 intents (about one per 850) |
| Standing actions only (gestures, reaching, crouching, leaning, looking) | 0 in 20 minutes |

The tests found and fixed these problems:
- arm swing out of step with the legs, which spun the robot on its standing foot;
- jumpy joint-speed targets;
- a QP that could become infeasible;
- walking clips of the wrong direction;
- gestures and posture changes starting before the robot had settled;
- commands that were too fast or too combined.

The live program stands the robot back up if it falls.

Limits, honestly:
- It walks at up to 0.35 m/s and turns at up to 0.3 rad/s. Faster walking works when it goes straight, but falls too
  often under random changes of command.
- It does not run, jump or climb, and it only walks on flat ground.
- Its actions come from the dataset (12 kinds of gesture in about 17 styles, plus walking in every direction and
  turning), plus whatever the layers can compose.
- It is a simulation. A real G1 would also need state estimation and Unitree's low-level interface.

The library is built from the Bandai Namco Research Motiondataset (CC BY-NC 4.0: non-commercial use, with
attribution). `python -m motion.library` builds one from AMASS and other datasets too. More data means more kinds of
movement, with no training.

Files: `mover.py` (the three combined), `live_mover.py` (live program), `demo_mover.py` (scripted run, video),
`soak_mover.py` (long random test), `build_bandai.py` (dataset download and library), `matching.py`, `walker.py`, `wbc.py`, `player.py`.

---

# Any movement, described in words: the text-to-motion generator

The motion library above can only play back what was captured. `generator.py` makes new movement from a description:
"a person dances happily", "stretch both arms up high", "beckon someone over", anything. It is a small diffusion model
(the method behind today's image and motion generators): a transformer of 4.2 million parameters that learned from
12.2 hours of human motion capture, retargeted onto the G1's 29 joints. That is 1,215 captioned clips from Bandai
Namco and 2,064 described clips from the CMU motion capture database; fighting clips are left out, and so are 95
clips whose motion contradicts their description. Text is read with a small sentence-embedding model
(all-MiniLM-L6-v2).

```bash
python -m motion.build_cmu                                   # CMU clips + descriptions (once)
python -m motion.generator train --libs runs/motion/bandai_library.npz runs/motion/cmu_library.npz \
    --captions runs/motion/cmu_captions.json --out runs/motion/generator --hours 6
python -m motion.generator sample --ckpt runs/motion/generator/model.pt --text "a person dances happily"
```

It trains on a CPU: a few hours on an ordinary desktop, no GPU or server. Once `runs/motion/generator/model.pt`
exists, the live program uses it by itself. Type "do a little dance" (anything that isn't a library action goes to
the generator), or let Claude ask for it. It can also continue smoothly from what the robot is doing, and keep the legs
the walker planned while it makes the arms. Descriptions of striking or hurting are refused.

**Claude sees the G1.** With `live_mover.py --claude`, after the moves Claude asked for are done, it gets a picture of
the robot and a report: did it stay up, how far it went and turned, how low it got. It can adjust and try again, up
to three times on its own per request. Moves that worked can be saved under a name and replayed, and it keeps notes
on how this body moves (`runs/motion/g1_memory.json`, which is personal and gitignored). What people ask for is kept
there too, so practice can work on it.

**The generator learns from practice** (`practice.py`). It makes a motion for a description, plays it on the simulated
G1 through the balance controller, and scores it: did it stay up, did the body follow. The motions the body did well
are saved, as the joint angles the robot actually reached, which are possible for this body. Fine-tuning on them
(`--upweight practice=5`) teaches the generator what this body can do. Practice again afterwards, and the success
rate shows what it learned.

**The house robot uses it too** (`brain/express.py`, the agent's `move_body` tool). KESTREL S1's arms follow the
forward-and-back swing and the elbow bend of the generated movement. It has no shoulder roll and no wrists, so it
shows a simplified version.

**Results** (`models/generator.pt`, 8.5 MB, ships with the code; trained 5.5 h on 4 CPU cores to step 53,012 on
3,279 captioned clips, 12.2 h of motion: Bandai Namco and CMU). Asked in words it never saw in training (13
descriptions, 6 tries each), a classifier trained on real motion recognises the generated movement as the action
asked for 51 % of the time (40 of 78); it recognises real held-out clips 96 % of the time, and chance is 9 %. It is
good at waving with the left or both hands (6/6), bowing (9/12), showing the way (5/6) and walking (6/6), weak at
"say hi with the right hand", "wave goodbye", "come here" and "hand up like asking a question" (0/6 each: it makes a
related arm movement, recognised as a different gesture). All 17 motions tried in physics on the G1 were done
without falling. In practice (the G1 playing each motion through its balance controller), 94 of 100 performed well.

Fine-tuning on the practice clips for 45 minutes, as described above, did not help this time: recognition 56 % (44 of
78, within the noise of 78 samples), variety down from 0.185 to 0.161 rad, and practice down to 86 of 100. So the
model before that fine-tune is the one that ships; the run is in `../runs/motion/` when you train it yourself.

# Motion training: every dataset at once, one whole-body G1 controller

This folder is the program for `../MOTION_PLAN.md`: it reads AMASS, Bandai Namco, Nymeria and other mocap,
retargets it all onto the Unitree G1 (all 29 joints), and trains one controller that can copy those motions, using the
plan's six ideas. Striking motions (punches, kicks, bat swings, shoves) are always excluded: the robot must never
learn to strike anyone.

| Idea | Where |
|---|---|
| 1. Keep every clip, sample by novelty | `cluster.py` (window features, k-means, inverse-density weights) |
| 2. Retarget in one batch; make hard clips feasible instead of dropping them | `retarget.py` (differentiable IK in PyTorch), `feasible.py` (speed time-stretch, ground contact, smoothing, difficulty) |
| 3. Specialists in parallel, distilled into one | `trainers.py specialist` (one per motion family, one per GPU) and `trainers.py distill` (DAgger) |
| 4. Warm start from the data | `trainers.py warmstart` (behaviour cloning of feed-forward targets on reference states) |
| 5. Short windows, focus on failures | `track_env.py` (3 s episodes starting anywhere, reference-state start) and the failure-weighted sampling in `trainers.py` |
| 6. Lean simulation, massively parallel | `g1.py` (feet-only contact, no meshes, 50 Hz control), `vec.py` (simulation on every CPU core, learning on the GPUs) |

What it has been tested on: synthetic clips (`make_test_data.py`) and a synthetic AMASS-format clip with a stand-in
body model. Every stage runs end to end without errors (`train_all.py --smoke`), resumes after a stop, and the combat
filter catches a disguised punch while letting harmless motions through. It has **not** yet been trained at full
scale; the first real run will be the test of how well the methods work together.

## On the GPU machine

1. Get the code: download https://github.com/JustAdev742/codespace/archive/refs/heads/claude/dreamy-carson-f16476.zip
   (or `git clone -b claude/dreamy-carson-f16476 https://github.com/JustAdev742/codespace`). Once downloaded, it
   runs without internet; only the datasets have to be fetched.
2. `bash projects/kestrel-humanoid/train/motion/setup_gpu_machine.sh` installs PyTorch (CUDA 12.8, for RTX 50-series),
   MuJoCo and NumPy, prints the GPUs it sees, and runs the 2-minute smoke test.
3. Put the datasets on the machine, for example:
   * `/data/AMASS/<subset>/...` (SMPL+H G `.npz` files, unpacked) and `/data/smplh/{male,female,neutral}/model.npz`
     (the Extended SMPL+H model from mano.is.tue.mpg.de);
   * `/data/bandai/...` (`.bvh` from the Bandai Namco Research Motiondataset);
   * `/data/nymeria/...` (body motion as `.mvnx`; another format needs one more reader in `formats.py`).
4. Run, inside the venv (`. projects/kestrel-humanoid/train/.venv-motion/bin/activate`):

   ```bash
   cd projects/kestrel-humanoid/train
   python -m motion.train_all --data /data/AMASS /data/bandai /data/nymeria --smplh /data/smplh --out runs/motion --hours 22
   ```

   It uses every visible GPU (one specialist each) and every CPU core but two for the simulation. Running the same
   command again resumes where it stopped. Progress: `runs/motion/spec*/log.csv` and `train.log`, `runs/motion/distill.log`.
   Results: `runs/motion/final/policy.npz` (the controller) and `runs/motion/eval.json` (success on held-out clips).

To check a long run before paying for it: `--smoke` runs every stage for a few iterations on whatever data is given.
Preparing the library alone (`python -m motion.library --data ... --smplh ... --out runs/motion/library.npz`) is CPU work
and can be done at home first; copy `library.npz` to the GPU machine and `train_all.py` skips that stage.

## Files

`formats.py` readers -> `safety.py` combat filter -> `retarget.py` -> `feasible.py` -> `cluster.py` -> `library.py`
(the training library) -> `track_env.py` + `vec.py` (simulation) -> `trainers.py` (warm start, specialists,
distillation, evaluation) -> `train_all.py` (all stages, one command).
