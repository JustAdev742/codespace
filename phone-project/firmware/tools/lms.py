#!/usr/bin/env python3
"""LMS / HSS hash-based signatures (RFC 8554), SHA-256, n = 32.

Used two ways:
  * as the reference verifier that firmware/bootrom/lms.c is tested against;
  * as the signing tool for boot images (key generation, signing).

Hash-based signatures rest only on the hash function, so the boot chain stays
sound against quantum attacks on RSA/ECC, and verification is a few thousand
SHA-256 compressions - cheap in a mask ROM (and RVA23's zknh accelerates it).

LMS is STATEFUL: an index q must never sign twice. This file keeps the next
index in the private-key JSON and rewrites it before releasing a signature; a
production signer keeps that state in an HSM.
"""
from __future__ import annotations

import hashlib
import json
import os
import struct
from pathlib import Path

D_PBLC, D_MESG, D_LEAF, D_INTR = b"\x80\x80", b"\x81\x81", b"\x82\x82", b"\x83\x83"
LMOTS = {1: (1, 265, 7), 2: (2, 133, 6), 3: (4, 67, 4), 4: (8, 34, 0)}      # type: (w, p, ls)
LMS_H = {5: 5, 6: 10, 7: 15, 8: 20, 9: 25}                                 # type: height
N = 32


def H(*parts: bytes) -> bytes:
    return hashlib.sha256(b"".join(parts)).digest()


def u32(x: int) -> bytes:
    return struct.pack(">I", x)


def u16(x: int) -> bytes:
    return struct.pack(">H", x)


def coef(s: bytes, i: int, w: int) -> int:
    return (s[(i * w) // 8] >> (8 - (w * (i % (8 // w)) + w))) & ((1 << w) - 1)


def checksum(q: bytes, w: int, ls: int) -> bytes:
    return u16((sum((1 << w) - 1 - coef(q, i, w) for i in range(N * 8 // w)) << ls) & 0xFFFF)


# ------------------------------------------------------------------ verification
def lms_sig_len(sig: bytes) -> int:
    ots = struct.unpack(">I", sig[4:8])[0]
    if ots not in LMOTS:
        raise ValueError("unknown LM-OTS type")
    p = LMOTS[ots][1]
    lms = struct.unpack(">I", sig[8 + N + p * N: 12 + N + p * N])[0]
    if lms not in LMS_H:
        raise ValueError("unknown LMS type")
    return 12 + N + p * N + LMS_H[lms] * N


def lms_verify(pub: bytes, msg: bytes, sig: bytes) -> bool:
    try:
        lms_type, ots_type = struct.unpack(">II", pub[:8])
        ident, t1 = pub[8:24], pub[24:56]
        if len(pub) != 56 or lms_type not in LMS_H or ots_type not in LMOTS or len(sig) != lms_sig_len(sig):
            return False
        w, p, ls = LMOTS[ots_type]
        h = LMS_H[lms_type]
        q = struct.unpack(">I", sig[:4])[0]
        if struct.unpack(">I", sig[4:8])[0] != ots_type or q >= (1 << h):
            return False
        c = sig[8:8 + N]
        y = [sig[8 + N + i * N: 8 + N + (i + 1) * N] for i in range(p)]
        off = 8 + N + p * N
        if struct.unpack(">I", sig[off:off + 4])[0] != lms_type:
            return False
        path = [sig[off + 4 + i * N: off + 4 + (i + 1) * N] for i in range(h)]
        qd = H(ident, u32(q), D_MESG, c, msg)
        qc = qd + checksum(qd, w, ls)
        z = []
        for i in range(p):
            tmp = y[i]
            for j in range(coef(qc, i, w), (1 << w) - 1):
                tmp = H(ident, u32(q), u16(i), bytes([j]), tmp)
            z.append(tmp)
        kc = H(ident, u32(q), D_PBLC, *z)
        node = (1 << h) + q
        tmp = H(ident, u32(node), D_LEAF, kc)
        for i in range(h):
            tmp = H(ident, u32(node // 2), D_INTR, path[i], tmp) if node & 1 else H(ident, u32(node // 2), D_INTR, tmp, path[i])
            node //= 2
        return tmp == t1
    except (ValueError, struct.error, IndexError):
        return False


def hss_verify(pub: bytes, msg: bytes, sig: bytes) -> bool:
    try:
        levels = struct.unpack(">I", pub[:4])[0]
        key = pub[4:]
        nspk = struct.unpack(">I", sig[:4])[0]
        if not 1 <= levels <= 8 or nspk + 1 != levels or len(key) != 56:
            return False
        pos = 4
        for _ in range(nspk):
            n = lms_sig_len(sig[pos:])
            s, nxt = sig[pos:pos + n], sig[pos + n:pos + n + 56]
            if not lms_verify(key, nxt, s):
                return False
            key, pos = nxt, pos + n + 56
        return lms_verify(key, msg, sig[pos:])
    except (ValueError, struct.error, IndexError):
        return False


# ------------------------------------------------------------------ key generation and signing (single level)
def _ots_priv(ident: bytes, q: int, i: int, seed: bytes) -> bytes:
    return H(ident, u32(q), u16(i), b"\xff", seed)          # RFC 8554 Appendix A


def _ots_pub(ident: bytes, q: int, seed: bytes, w: int, p: int) -> bytes:
    z = []
    for i in range(p):
        tmp = _ots_priv(ident, q, i, seed)
        for j in range((1 << w) - 1):
            tmp = H(ident, u32(q), u16(i), bytes([j]), tmp)
        z.append(tmp)
    return H(ident, u32(q), D_PBLC, *z)


def keygen(lms_type: int = 5, ots_type: int = 4, seed: bytes | None = None, ident: bytes | None = None) -> dict:
    seed = seed or os.urandom(32)
    ident = ident or os.urandom(16)
    w, p, _ = LMOTS[ots_type]
    h = LMS_H[lms_type]
    tree = [b""] * (2 << h)
    for q in range(1 << h):
        tree[(1 << h) + q] = H(ident, u32((1 << h) + q), D_LEAF, _ots_pub(ident, q, seed, w, p))
    for r in range((1 << h) - 1, 0, -1):
        tree[r] = H(ident, u32(r), D_INTR, tree[2 * r], tree[2 * r + 1])
    return {"lms_type": lms_type, "ots_type": ots_type, "seed": seed.hex(), "I": ident.hex(), "next_q": 0,
            "tree": [t.hex() for t in tree[1:]],
            "hss_public_key": (u32(1) + u32(lms_type) + u32(ots_type) + ident + tree[1]).hex()}


def sign(key: dict, msg: bytes, key_path: Path | None = None) -> bytes:
    """Return an HSS (L = 1) signature. Advances and persists the index before returning."""
    lms_type, ots_type = key["lms_type"], key["ots_type"]
    w, p, ls = LMOTS[ots_type]
    h = LMS_H[lms_type]
    q = key["next_q"]
    if q >= (1 << h):
        raise RuntimeError("LMS key exhausted")
    key["next_q"] = q + 1
    if key_path:
        key_path.write_text(json.dumps(key))                 # state is saved before the signature leaves
    seed, ident = bytes.fromhex(key["seed"]), bytes.fromhex(key["I"])
    c = H(b"C", seed, u32(q), msg)                           # deterministic randomiser
    qd = H(ident, u32(q), D_MESG, c, msg)
    qc = qd + checksum(qd, w, ls)
    y = []
    for i in range(p):
        tmp = _ots_priv(ident, q, i, seed)
        for j in range(coef(qc, i, w)):
            tmp = H(ident, u32(q), u16(i), bytes([j]), tmp)
        y.append(tmp)
    tree = [b""] + [bytes.fromhex(t) for t in key["tree"]]
    node = (1 << h) + q
    path = []
    while node > 1:
        path.append(tree[node ^ 1])
        node //= 2
    return u32(0) + u32(q) + u32(ots_type) + c + b"".join(y) + u32(lms_type) + b"".join(path)
