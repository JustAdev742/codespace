"""Download NVIDIA's MotionBricks and SONIC models for the G1 (about 790 MB), once, into train/models/bricks/.

    python -m motion.fetch_bricks          (from train/)

The files are NVIDIA's, under the NVIDIA Open Model Agreement; git ignores the folder, so they are never committed here.
Each one is checked against its SHA-256 before it is put in place, so a cut-off download is never used.

  bricks_g1.onnx        MotionBricks for the Unitree G1 (github.com/NVlabs/motionbricks v0.2.0): poses in, motion out
  sonic_encoder.onnx    SONIC, default release (huggingface.co/nvidia/GEAR-SONIC): reads the wanted motion
  sonic_decoder.onnx    SONIC: reads the robot, gives joint targets
"""
from __future__ import annotations

import hashlib
import sys
import time
import urllib.request
from pathlib import Path

MODELS = Path(__file__).resolve().parent.parent / "models" / "bricks"
GIT = "https://media.githubusercontent.com/media/NVlabs/motionbricks/54fc563/motionbricks/assets/onnx/unitree_g1/"
HF = "https://huggingface.co/nvidia/GEAR-SONIC/resolve/main/"
FILES = {
    "bricks_g1.onnx": (GIT + "mmm_v6_g1_fp32.onnx", "79258d3613988b74ab84a530352ea600bbe78a1048584f059e231e44641cea16"),
    "sonic_encoder.onnx": (HF + "model_encoder.onnx", "013ab0287236aa2721e13f1e936d699db982302d0de0bfcdae76d5c3245362d3"),
    "sonic_decoder.onnx": (HF + "model_decoder.onnx", "c7241a123eaa36b5d64bad19540efde93cac1ad443bd4572fd12ca99898118ed"),
}


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while b := f.read(1 << 20):
            h.update(b)
    return h.hexdigest()


def have(folder=MODELS):
    """True if every model is in place (they were checked when they were downloaded)."""
    return all((Path(folder) / n).exists() for n in FILES)


def fetch(folder=MODELS, say=print):
    """Get whatever is missing. Returns True if everything is there afterwards."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for name, (url, want) in FILES.items():
        out = folder / name
        if out.exists():
            continue
        part = out.with_suffix(".part")
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "curl/8"}),
                                            timeout=60) as r, open(part, "wb") as f:
                    total, got, t0 = int(r.headers.get("Content-Length") or 0), 0, time.time()
                    while b := r.read(1 << 20):
                        f.write(b)
                        got += len(b)
                        if time.time() - t0 > 5:
                            t0 = time.time()
                            say(f"  {name}: {got >> 20} of {total >> 20} MB")
                if sha(part) != want:
                    raise OSError("the file does not match its checksum")
                part.replace(out)
                say(f"  {name} ready")
                break
            except OSError as e:                     # URLError, timeouts and cut connections are all OSError
                say(f"  {name}: {e}; {'trying again' if attempt < 3 else 'giving up'}")
                time.sleep(2 ** attempt * 2)
        part.unlink(missing_ok=True)
    return have(folder)


if __name__ == "__main__":
    print("MotionBricks and SONIC models ->", MODELS)
    sys.exit(0 if fetch() else 1)
