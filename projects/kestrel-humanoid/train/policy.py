"""Trained walking and stand-up policies without PyTorch.

    act = load("runs/s1run/policy.pt")      # or policy.npz
    offsets = act(observations)             # (n, obs) float32 -> (n, joints) float32

The policies are small networks (three hidden layers, ELU) that were exported as TorchScript. PyTorch 2.16 dropped the
function that reads those files, and running a robot should not depend on a training library anyway: a TorchScript file is
a zip of plain arrays, read here directly. New policies are saved as .npz (save).
"""
from __future__ import annotations

import pickle
import zipfile
from pathlib import Path

import numpy as np

KINDS = {"FloatStorage": np.float32, "DoubleStorage": np.float64, "LongStorage": np.int64, "HalfStorage": np.float16}


class _Module(dict):
    """Whatever class a pickled network part had: only its contents matter."""
    def __setstate__(self, state):
        self.update(state)


class _Reader(pickle.Unpickler):
    """Reads the arrays of a TorchScript archive and nothing else: no class or function of the file is ever run."""

    def __init__(self, z, root):
        super().__init__(z.open(root + "data.pkl"))
        self.z, self.root = z, root

    def find_class(self, module, name):
        if module.startswith("__torch__"):
            return type("Part", (_Module,), {})
        if module == "torch._utils" and name in ("_rebuild_tensor_v2", "_rebuild_tensor"):
            return self.tensor
        if module == "collections" and name == "OrderedDict":
            return dict
        if module == "torch" and name in KINDS:
            return KINDS[name]
        raise pickle.UnpicklingError(f"{module}.{name} has no place in a policy file")

    def persistent_load(self, pid):
        _, kind, key, *_ = pid
        return np.frombuffer(self.z.read(f"{self.root}data/{key}"), kind)

    @staticmethod
    def tensor(storage, offset, size, stride, *_):
        s = [k * storage.itemsize for k in stride]
        return np.lib.stride_tricks.as_strided(storage[offset:], size, s).copy()


def arrays(path):
    """{mean, std, w0, b0, w1, b1, ...} of a saved policy."""
    path = Path(path)
    if path.suffix == ".npz":
        with np.load(path) as f:
            return {k: f[k] for k in f.files}
    with zipfile.ZipFile(path) as z:
        root = next(n for n in z.namelist() if n.endswith("/data.pkl"))[:-len("data.pkl")]
        net = _Reader(z, root).load()
    norm = net.get("norm", net)                     # the trainers in motion/ keep the scaling in a part of its own
    std = norm["std"] if "std" in norm else np.sqrt(norm["var"] + norm.get("eps", 1e-5))
    out = {"mean": norm["mean"], "std": std}
    layers = [v for k, v in sorted(((int(k), v) for k, v in net["actor"].items() if k.isdigit())) if "weight" in v]
    for i, v in enumerate(layers):
        out[f"w{i}"], out[f"b{i}"] = v["weight"], v["bias"]
    return out


def load(path):
    a = arrays(path)
    mean, std = a["mean"].astype(np.float32), a["std"].astype(np.float32)
    net = [(a[f"w{i}"].astype(np.float32).T, a[f"b{i}"].astype(np.float32)) for i in range(sum(k[0] == "w" for k in a))]

    def act(obs):
        x = np.clip((np.asarray(obs, np.float32) - mean) / std, -5.0, 5.0)
        for w, b in net[:-1]:
            x = x @ w + b
            x = np.where(x > 0, x, np.expm1(np.minimum(x, 0)))          # ELU
        w, b = net[-1]
        return x @ w + b
    return act


def save(path, mean, std, layers):
    """layers: [(weight (out, in), bias), ...]"""
    np.savez(path, mean=mean, std=std, **{f"w{i}": w for i, (w, _) in enumerate(layers)}, **{f"b{i}": b for i, (_, b) in enumerate(layers)})


def find(folder):
    """The policy of a run: policy.npz if there is one, else policy.pt."""
    f = Path(folder)
    return f / "policy.npz" if (f / "policy.npz").exists() else f / "policy.pt"
