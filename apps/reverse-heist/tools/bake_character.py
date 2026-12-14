#!/usr/bin/env python3
"""Bake a rigged, animated character (glTF binary) into the compact file the game's 3D engine loads.

    python3 tools/bake_character.py OUT.rhc BASE.glb name=CLIP.glb [name!=CLIP.glb ...] [--height 1.78] [--texture 1024]
    python3 tools/bake_character.py OUT.rhc PROP.glb [--length 1] [--yaw 0] [--texture 1024]

A model with no skeleton is baked as a prop: one joint that never moves, the model's length laid
along X and scaled to --length, turned --yaw degrees about the vertical, standing on the floor.

BASE.glb holds the skinned mesh and its texture. Each CLIP.glb holds the same skeleton with one
animation (a file may be the base file itself); a clip named with a trailing "!" plays once
instead of looping. A clip may come from another character rigged on the same skeleton: it is
carried over joint by joint, so one set of clips serves the whole cast. The engine does no skeleton maths: every clip is
sampled here into one skinning matrix per joint per frame, in the game's own axes (X forward,
Y left, Z up, metres, feet on the floor), so drawing a character is a lookup, a blend and a
matrix palette.

File layout (little endian):
    "RHC1", u32 header length, header JSON, then 4-byte-aligned sections the header points at:
      vertices  28 bytes each: position f32 x3, normal i8 x3 + pad, uv u16 x2, joints u8 x4, weights u8 x4
      indices   u16 x3 per triangle
      clips     f32 x12 per joint per frame: the rows of a 3x4 matrix
      texture   JPEG
"""
from __future__ import annotations

import io
import json
import struct
import sys

import numpy as np
from PIL import Image

FPS = 15
MAX_JOINTS = 64

COMPONENT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class Glb:
    def __init__(self, path: str):
        data = open(path, "rb").read()
        magic, version, _length = struct.unpack_from("<4sII", data, 0)
        if magic != b"glTF" or version != 2:
            raise SystemExit(f"{path}: not a glTF 2 binary file")
        at = 12
        self.json: dict = {}
        self.bin = b""
        while at < len(data):
            size, kind = struct.unpack_from("<I4s", data, at)
            body = data[at + 8 : at + 8 + size]
            if kind == b"JSON":
                self.json = json.loads(body)
            elif kind == b"BIN\x00":
                self.bin = body
            at += 8 + size
        self.path = path
        self.nodes = self.json.get("nodes", [])
        self.parent = [-1] * len(self.nodes)
        for i, n in enumerate(self.nodes):
            for c in n.get("children", []):
                self.parent[c] = i

    def view(self, index: int) -> bytes:
        v = self.json["bufferViews"][index]
        start = v.get("byteOffset", 0)
        return self.bin[start : start + v["byteLength"]]

    def accessor(self, index: int) -> np.ndarray:
        a = self.json["accessors"][index]
        dtype = np.dtype(COMPONENT[a["componentType"]])
        width = WIDTH[a["type"]]
        count = a["count"]
        if "bufferView" not in a:
            return np.zeros((count, width), dtype=np.float32)
        v = self.json["bufferViews"][a["bufferView"]]
        start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = v.get("byteStride", 0) or dtype.itemsize * width
        if stride == dtype.itemsize * width:
            out = np.frombuffer(self.bin, dtype=dtype, count=count * width, offset=start).reshape(count, width)
        else:
            raw = np.frombuffer(self.bin, dtype=np.uint8, count=stride * (count - 1) + dtype.itemsize * width, offset=start)
            idx = (np.arange(count)[:, None] * stride + np.arange(dtype.itemsize * width)[None, :]).ravel()
            out = raw[idx].view(dtype).reshape(count, width)
        out = out.astype(np.float64) if dtype == np.float32 else out.copy()
        if a.get("normalized") and dtype != np.float32:
            out = out.astype(np.float64) / np.iinfo(dtype).max
        return out

    def rest(self, i: int):
        """A node's own translation, rotation (x, y, z, w) and scale."""
        n = self.nodes[i]
        if "matrix" in n:
            m = np.array(n["matrix"], dtype=np.float64).reshape(4, 4).T
            t = m[:3, 3].copy()
            s = np.linalg.norm(m[:3, :3], axis=0)
            return t, quat_from_matrix(m[:3, :3] / s), s
        return (
            np.array(n.get("translation", [0, 0, 0]), dtype=np.float64),
            np.array(n.get("rotation", [0, 0, 0, 1]), dtype=np.float64),
            np.array(n.get("scale", [1, 1, 1]), dtype=np.float64),
        )

    def globals(self, local: list[np.ndarray]) -> list[np.ndarray]:
        out: list[np.ndarray | None] = [None] * len(self.nodes)

        def solve(i: int) -> np.ndarray:
            if out[i] is None:
                p = self.parent[i]
                out[i] = local[i] if p < 0 else solve(p) @ local[i]
            return out[i]  # type: ignore[return-value]

        return [solve(i) for i in range(len(self.nodes))]


def quat_from_matrix(m: np.ndarray) -> np.ndarray:
    t = m[0, 0] + m[1, 1] + m[2, 2]
    if t > 0:
        s = np.sqrt(t + 1.0) * 2
        return np.array([(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, 0.25 * s])
    i = int(np.argmax([m[0, 0], m[1, 1], m[2, 2]]))
    j, k = (i + 1) % 3, (i + 2) % 3
    s = np.sqrt(1.0 + m[i, i] - m[j, j] - m[k, k]) * 2
    q = np.zeros(4)
    q[i] = 0.25 * s
    q[j] = (m[j, i] + m[i, j]) / s
    q[k] = (m[k, i] + m[i, k]) / s
    q[3] = (m[k, j] - m[j, k]) / s
    return q


def trs(t: np.ndarray, q: np.ndarray, s: np.ndarray) -> np.ndarray:
    x, y, z, w = q / (np.linalg.norm(q) or 1.0)
    r = np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ]
    )
    m = np.eye(4)
    m[:3, :3] = r * s[None, :]
    m[:3, 3] = t
    return m


def qmul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    x1, y1, z1, w1 = a
    x2, y2, z2, w2 = b
    return np.array([w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2, w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2, w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2, w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2])


def qinv(q: np.ndarray) -> np.ndarray:
    return np.array([-q[0], -q[1], -q[2], q[3]]) / float(np.dot(q, q))


def slerp(a: np.ndarray, b: np.ndarray, k: float) -> np.ndarray:
    d = float(np.dot(a, b))
    if d < 0:
        b, d = -b, -d
    if d > 0.9995:
        q = a + (b - a) * k
    else:
        th = np.arccos(d)
        q = (np.sin((1 - k) * th) * a + np.sin(k * th) * b) / np.sin(th)
    return q / np.linalg.norm(q)


def sample(times: np.ndarray, values: np.ndarray, t: float, mode: str, rotation: bool) -> np.ndarray:
    if mode == "CUBICSPLINE":
        # in-tangent, value, out-tangent per key: the values alone, joined straight, are close enough at 15 fps
        values = values.reshape(len(times), 3, -1)[:, 1, :]
    if t <= times[0]:
        return values[0]
    if t >= times[-1]:
        return values[-1]
    i = int(np.searchsorted(times, t, side="right")) - 1
    if mode == "STEP":
        return values[i]
    k = (t - times[i]) / (times[i + 1] - times[i])
    return slerp(values[i], values[i + 1], k) if rotation else values[i] + (values[i + 1] - values[i]) * k


def skin_of(g: Glb) -> dict:
    if not g.json.get("skins"):
        raise SystemExit(f"{g.path}: no skin: rig the model first")
    return g.json["skins"][0]


def main(argv: list[str]) -> None:
    height = 1.78
    tex_size = 1024
    length = 1.0
    yaw = 0.0
    args = []
    it = iter(argv)
    for a in it:
        if a == "--height":
            height = float(next(it))
        elif a == "--texture":
            tex_size = int(next(it))
        elif a == "--length":
            length = float(next(it))
        elif a == "--yaw":
            yaw = float(next(it))
        else:
            args.append(a)
    if len(args) < 2:
        raise SystemExit(__doc__)
    out_path, base_path, clip_args = args[0], args[1], args[2:]

    base = Glb(base_path)
    if not base.json.get("skins"):
        return bake_prop(base, out_path, length, yaw, tex_size)
    if not clip_args:
        raise SystemExit(__doc__)
    skin = skin_of(base)
    joints: list[int] = skin["joints"]
    names = [base.nodes[j].get("name", f"joint{j}") for j in joints]
    if len(joints) > MAX_JOINTS:
        raise SystemExit(f"{len(joints)} joints: the engine's palette holds {MAX_JOINTS}")

    # ---- the mesh: every primitive drawn with this skin, merged
    pos, nrm, uv, jnt, wgt, idx = [], [], [], [], [], []
    image_index = None
    offset = 0
    for node in base.nodes:
        if "mesh" not in node or node.get("skin", 0) != 0:
            continue
        for prim in base.json["meshes"][node["mesh"]]["primitives"]:
            at = prim["attributes"]
            if "JOINTS_0" not in at:
                continue
            p = base.accessor(at["POSITION"])
            pos.append(p)
            nrm.append(base.accessor(at["NORMAL"]) if "NORMAL" in at else np.tile([0.0, 1.0, 0.0], (len(p), 1)))
            uv.append(base.accessor(at["TEXCOORD_0"]) if "TEXCOORD_0" in at else np.zeros((len(p), 2)))
            jnt.append(base.accessor(at["JOINTS_0"]).astype(np.int64))
            wgt.append(base.accessor(at["WEIGHTS_0"]).astype(np.float64))
            i = base.accessor(prim["indices"]).astype(np.int64).ravel() if "indices" in prim else np.arange(len(p))
            idx.append(i + offset)
            offset += len(p)
            mat = base.json.get("materials", [{}])[prim.get("material", 0)] if base.json.get("materials") else {}
            tex = mat.get("pbrMetallicRoughness", {}).get("baseColorTexture")
            if tex is not None and image_index is None:
                image_index = base.json["textures"][tex["index"]]["source"]
    if not pos:
        raise SystemExit(f"{base_path}: no skinned mesh")
    P = np.concatenate(pos)
    N = np.concatenate(nrm)
    UV = np.concatenate(uv)
    J = np.concatenate(jnt)
    W = np.concatenate(wgt)
    I = np.concatenate(idx)
    if len(P) > 65535:
        raise SystemExit(f"{len(P)} vertices: remesh the model below 65535")
    W = W / np.maximum(W.sum(axis=1, keepdims=True), 1e-9)

    # ---- the game's axes: glTF is Y up with the character facing +Z; the game is Z up, facing +X
    axes = np.array([[0, 0, 1, 0], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1]], dtype=np.float64)

    def palette(g: Glb, local: list[np.ndarray]) -> np.ndarray:
        """Skinning matrices for the base skin's joints, from a file's own skeleton, matched by name."""
        gl = g.globals(local)
        sk = skin_of(g)
        ibm = g.accessor(sk["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1) if "inverseBindMatrices" in sk else np.tile(np.eye(4), (len(sk["joints"]), 1, 1))
        by_name = {g.nodes[j].get("name", f"joint{j}"): k for k, j in enumerate(sk["joints"])}
        out = np.zeros((len(names), 4, 4))
        for k, name in enumerate(names):
            if name not in by_name:
                raise SystemExit(f"{g.path}: no joint named {name}: the clip is from another rig")
            m = by_name[name]
            out[k] = gl[sk["joints"][m]] @ ibm[m]
        return out

    def rest_local(g: Glb) -> list[np.ndarray]:
        return [trs(*g.rest(i)) for i in range(len(g.nodes))]

    def posed(pal: np.ndarray) -> np.ndarray:
        ph = np.concatenate([P, np.ones((len(P), 1))], axis=1)
        out = np.zeros((len(P), 3))
        for c in range(J.shape[1]):
            m = pal[J[:, c]]
            out += W[:, c : c + 1] * np.einsum("nij,nj->ni", m, ph)[:, :3]
        return out

    rest = (axes[:3, :3] @ posed(palette(base, rest_local(base))).T).T
    lo, hi = rest.min(axis=0), rest.max(axis=0)
    scale = height / (hi[2] - lo[2])
    hips = next((k for k, j in enumerate(joints) if base.parent[j] not in joints), 0)
    # the model stands on the floor, centred on its own middle
    fit = np.eye(4)
    fit[:3, :3] *= scale
    fit[:3, 3] = [-(lo[0] + hi[0]) / 2 * scale, -(lo[1] + hi[1]) / 2 * scale, -lo[2] * scale]
    A = fit @ axes
    Ainv = np.linalg.inv(A)

    # ---- clips
    clips = []
    clip_blobs = []
    for spec in clip_args:
        name, path = spec.split("=", 1)
        once = name.endswith("!")
        name = name.rstrip("!")
        g = base if path == base_path else Glb(path)
        anims = g.json.get("animations", [])
        if not anims:
            raise SystemExit(f"{path}: no animation")
        anim = max(anims, key=lambda a: len(a["channels"]))
        tracks = []
        end = 0.0
        for ch in anim["channels"]:
            s = anim["samplers"][ch["sampler"]]
            times = g.accessor(s["input"]).ravel()
            values = g.accessor(s["output"])
            end = max(end, float(times[-1]))
            tracks.append((ch["target"]["node"], ch["target"]["path"], times, values, s.get("interpolation", "LINEAR")))
        # samples spread evenly over the whole clip, its last moment included
        steps = max(1, int(round(end * FPS)))
        frames = steps + 1
        rest_trs = [g.rest(i) for i in range(len(g.nodes))]
        # a clip made on another character of the same skeleton is carried over: each joint turns
        # from its own rest pose by as much as the clip's joint turns from its rest pose, the bones
        # keep this character's lengths, and the hips travel in proportion to how high they stand
        base_rest = [base.rest(i) for i in range(len(base.nodes))]
        by_base = {n.get("name"): i for i, n in enumerate(base.nodes)}
        hips_name = names[hips]
        clip_hips = next((i for i, n in enumerate(g.nodes) if n.get("name") == hips_name), -1)
        borrowed = g is not base and (
            clip_hips < 0
            or len(g.nodes) != len(base.nodes)
            or any(np.abs(rest_trs[i][0] - base_rest[by_base.get(n.get("name"), 0)][0]).max() > 1e-4 for i, n in enumerate(g.nodes) if n.get("name") in by_base)
        )
        if borrowed and clip_hips < 0:
            raise SystemExit(f"{path}: no joint named {hips_name}: the clip is from another kind of rig")
        ratio = 1.0
        if borrowed:
            ratio = float(base.globals(rest_local(base))[joints[hips]][1, 3] / g.globals(rest_local(g))[clip_hips][1, 3])
        mats = np.zeros((frames, len(names), 4, 4))
        for f in range(frames):
            t = end * f / steps
            cur = [list(x) for x in rest_trs]
            for node, path_, times, values, mode in tracks:
                if path_ == "translation":
                    cur[node][0] = sample(times, values, t, mode, False)
                elif path_ == "rotation":
                    cur[node][1] = sample(times, values, t, mode, True)
                elif path_ == "scale":
                    cur[node][2] = sample(times, values, t, mode, False)
            if borrowed:
                loc = [list(x) for x in base_rest]
                for ic, n in enumerate(g.nodes):
                    ib = by_base.get(n.get("name"))
                    if ib is None:
                        continue
                    loc[ib][1] = qmul(qmul(cur[ic][1], qinv(rest_trs[ic][1])), base_rest[ib][1])
                    if ic == clip_hips:
                        loc[ib][0] = base_rest[ib][0] + (cur[ic][0] - rest_trs[ic][0]) * ratio
                pal = palette(base, [trs(*x) for x in loc])
            else:
                pal = palette(g, [trs(*x) for x in cur])
            mats[f] = A @ pal @ Ainv
        # a clip that walks away from where it started is walked on the spot: the game moves the character
        ref = A @ np.append(np.linalg.inv(palette(base, rest_local(base))[hips] @ np.eye(4))[:3, 3] * 0, 1.0)  # origin of the model
        track = np.array([(mats[f, hips] @ ref)[:3] for f in range(frames)])
        drift = track[-1] - track[0]
        drift[2] = 0
        speed = float(np.linalg.norm(drift)) / max(end, 1e-6)
        if speed > 0.15:
            for f in range(frames):
                shift = np.eye(4)
                shift[:3, 3] = -drift * (f / (frames - 1))
                mats[f] = shift @ mats[f]
        else:
            speed = 0.0
        # every clip is played round and round unless it is named with a trailing "!"; a loop whose
        # last frame repeats its first (closer to it than two frames are to each other) keeps one of them
        loop = not once
        step = float(np.median([np.abs(mats[f + 1] - mats[f]).max() for f in range(frames - 1)]))
        seam = float(np.abs(mats[-1] - mats[0]).max())
        if loop and frames > 2 and seam < step:
            mats = mats[:-1]
            frames -= 1
        clips.append({"name": name, "borrowed": bool(borrowed), "fps": round(steps / end, 3), "frames": frames, "loop": loop, "speed": round(speed, 3), "seconds": round(end, 3), "seam": round(seam, 3), "step": round(step, 3)})
        clip_blobs.append(mats[:, :, :3, :].astype("<f4").tobytes())

    # ---- vertices
    Pg = (A[:3, :3] @ P.T).T + A[:3, 3]
    Ng = (axes[:3, :3] @ N.T).T
    Ng /= np.maximum(np.linalg.norm(Ng, axis=1, keepdims=True), 1e-9)
    order = np.argsort(-W, axis=1)[:, :4]
    J4 = np.take_along_axis(J, order, axis=1)
    W4 = np.take_along_axis(W, order, axis=1)
    W4 = W4 / np.maximum(W4.sum(axis=1, keepdims=True), 1e-9)
    w8 = np.round(W4 * 255).astype(np.int64)
    w8[:, 0] += 255 - w8.sum(axis=1)
    vert = np.zeros(len(P), dtype=[("p", "<f4", 3), ("n", "i1", 4), ("uv", "<u2", 2), ("j", "u1", 4), ("w", "u1", 4)])
    vert["p"] = Pg
    vert["n"][:, :3] = np.clip(np.round(Ng * 127), -127, 127)
    vert["uv"] = np.clip(np.round((UV % 1.0 + (UV == 1.0)) * 65535), 0, 65535)
    vert["j"] = J4
    vert["w"] = w8

    # ---- texture
    tex_bytes = b""
    if image_index is not None:
        img = base.json["images"][image_index]
        im = Image.open(io.BytesIO(base.view(img["bufferView"]))).convert("RGB")
        if max(im.size) > tex_size:
            im = im.resize((tex_size, tex_size), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=80, optimize=True)
        tex_bytes = buf.getvalue()

    sections = [("vertices", vert.tobytes()), ("indices", I.astype("<u2").tobytes())]
    sections += [(f"clip{k}", b) for k, b in enumerate(clip_blobs)]
    sections.append(("texture", tex_bytes))
    header = {"version": 1, "vertices": len(P), "triangles": len(I) // 3, "joints": names, "height": height, "clips": clips, "sections": {}}
    # the header's own length depends on the offsets in it: lay it out against a generous fixed size
    pad_to = 4096 + 64 * len(names)
    at = 8 + pad_to
    for name, blob in sections:
        header["sections"][name] = [at, len(blob)]
        at += (len(blob) + 3) & ~3
    head = json.dumps(header, separators=(",", ":")).encode()
    if len(head) > pad_to:
        raise SystemExit("header too large")
    head += b" " * (pad_to - len(head))
    with open(out_path, "wb") as f:
        f.write(b"RHC1" + struct.pack("<I", pad_to) + head)
        for _name, blob in sections:
            f.write(blob + b"\0" * (-len(blob) & 3))
    lo2, hi2 = Pg.min(axis=0), Pg.max(axis=0)
    print(f"{out_path}: {len(P)} vertices, {len(I) // 3} triangles, {len(names)} joints, texture {len(tex_bytes) // 1024} KB, {at // 1024} KB in all")
    print(f"  bind pose spans x {lo2[0]:.2f}..{hi2[0]:.2f}  y {lo2[1]:.2f}..{hi2[1]:.2f}  z {lo2[2]:.2f}..{hi2[2]:.2f}")
    for c in clips:
        print(f"  {c['name']}{' (borrowed)' if c['borrowed'] else ''}: {c['frames']} frames, {c['seconds']} s, {'loops' if c['loop'] else 'plays once'}, seam {c['seam']} against a step of {c['step']}" + (f", walks at {c['speed']} m/s" if c["speed"] else ""))


def write_file(out_path: str, header: dict, sections: list[tuple[str, bytes]]) -> int:
    # the header's own length depends on the offsets in it: lay it out against a generous fixed size
    pad_to = 4096 + 64 * len(header["joints"])
    at = 8 + pad_to
    header["sections"] = {}
    for name, blob in sections:
        header["sections"][name] = [at, len(blob)]
        at += (len(blob) + 3) & ~3
    head = json.dumps(header, separators=(",", ":")).encode()
    if len(head) > pad_to:
        raise SystemExit("header too large")
    head += b" " * (pad_to - len(head))
    with open(out_path, "wb") as f:
        f.write(b"RHC1" + struct.pack("<I", pad_to) + head)
        for _name, blob in sections:
            f.write(blob + b"\0" * (-len(blob) & 3))
    return at


def texture_of(base: Glb, image_index: int | None, tex_size: int) -> bytes:
    if image_index is None:
        return b""
    img = base.json["images"][image_index]
    im = Image.open(io.BytesIO(base.view(img["bufferView"]))).convert("RGB")
    if max(im.size) > tex_size:
        im = im.resize((tex_size, tex_size), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=80, optimize=True)
    return buf.getvalue()


def bake_prop(base: Glb, out_path: str, length: float, yaw: float, tex_size: int) -> None:
    """A model with no skeleton (a car, a van): one joint that never moves, its length along X."""
    gl = base.globals([trs(*base.rest(i)) for i in range(len(base.nodes))])
    pos, nrm, uv, idx = [], [], [], []
    image_index = None
    offset = 0
    for ni, node in enumerate(base.nodes):
        if "mesh" not in node:
            continue
        m = gl[ni]
        for prim in base.json["meshes"][node["mesh"]]["primitives"]:
            at = prim["attributes"]
            p = base.accessor(at["POSITION"])
            pos.append((m[:3, :3] @ p.T).T + m[:3, 3])
            n = base.accessor(at["NORMAL"]) if "NORMAL" in at else np.tile([0.0, 1.0, 0.0], (len(p), 1))
            nrm.append((np.linalg.inv(m[:3, :3]).T @ n.T).T)
            uv.append(base.accessor(at["TEXCOORD_0"]) if "TEXCOORD_0" in at else np.zeros((len(p), 2)))
            i = base.accessor(prim["indices"]).astype(np.int64).ravel() if "indices" in prim else np.arange(len(p))
            idx.append(i + offset)
            offset += len(p)
            mat = base.json.get("materials", [{}])[prim.get("material", 0)] if base.json.get("materials") else {}
            tex = mat.get("pbrMetallicRoughness", {}).get("baseColorTexture")
            if tex is not None and image_index is None:
                image_index = base.json["textures"][tex["index"]]["source"]
    if not pos:
        raise SystemExit(f"{base.path}: no mesh")
    P = np.concatenate(pos)
    N = np.concatenate(nrm)
    UV = np.concatenate(uv)
    I = np.concatenate(idx)
    if len(P) > 65535:
        raise SystemExit(f"{len(P)} vertices: remesh the model below 65535")
    # glTF's Y up and +Z ahead to the game's Z up and +X ahead, then turned about the vertical
    c, sn = np.cos(np.radians(yaw)), np.sin(np.radians(yaw))
    rot = np.array([[c, -sn, 0], [sn, c, 0], [0, 0, 1]]) @ np.array([[0, 0, 1], [1, 0, 0], [0, 1, 0]], dtype=np.float64)
    Pg = (rot @ P.T).T
    Ng = (rot @ N.T).T
    Ng /= np.maximum(np.linalg.norm(Ng, axis=1, keepdims=True), 1e-9)
    lo, hi = Pg.min(axis=0), Pg.max(axis=0)
    k = length / (hi[0] - lo[0])
    Pg = (Pg - [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]) * k
    vert = np.zeros(len(P), dtype=[("p", "<f4", 3), ("n", "i1", 4), ("uv", "<u2", 2), ("j", "u1", 4), ("w", "u1", 4)])
    vert["p"] = Pg
    vert["n"][:, :3] = np.clip(np.round(Ng * 127), -127, 127)
    vert["uv"] = np.clip(np.round((UV % 1.0 + (UV == 1.0)) * 65535), 0, 65535)
    vert["w"][:, 0] = 255
    tex_bytes = texture_of(base, image_index, tex_size)
    still = np.tile(np.eye(4)[:3, :], (1, 1, 1, 1)).astype("<f4").tobytes()
    lo, hi = Pg.min(axis=0), Pg.max(axis=0)
    header = {"version": 1, "vertices": len(P), "triangles": len(I) // 3, "joints": ["root"], "height": round(float(hi[2]), 4), "width": round(float(hi[1] - lo[1]), 4), "clips": [{"name": "rest", "fps": 1, "frames": 1, "loop": True}]}
    size = write_file(out_path, header, [("vertices", vert.tobytes()), ("indices", I.astype("<u2").tobytes()), ("clip0", still), ("texture", tex_bytes)])
    print(f"{out_path}: prop, {len(P)} vertices, {len(I) // 3} triangles, texture {len(tex_bytes) // 1024} KB, {size // 1024} KB in all")
    print(f"  spans x {lo[0]:.2f}..{hi[0]:.2f}  y {lo[1]:.2f}..{hi[1]:.2f}  z {lo[2]:.2f}..{hi[2]:.2f}")


if __name__ == "__main__":
    main(sys.argv[1:])
