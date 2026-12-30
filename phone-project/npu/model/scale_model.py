#!/usr/bin/env python3
"""Golden model for npu/rtl/lamina_scale.v: FP16 group scales applied to Lamina's partial sums.

y[r][l] = sum_g s[r][g] * P[r][l][g], accumulated exactly in units of 2^-24 and rounded once to
FP32 (round to nearest, ties to even). Everything here is Python integers; the self-test checks
the rounding against two independent references (numpy's float64 -> float32 conversion where
that is a single rounding, and an exact Fraction search otherwise) and the FP16 decomposition
against Python's own float16 decoding.

Usage: scale_model.py            run the self-test
"""
from __future__ import annotations

import struct
import sys
from fractions import Fraction

import numpy as np

QNAN = 0x7FC00000


def fp16_parts(bits: int) -> tuple[int, int, int, bool]:
    """(sign, m, sh, finite) with value = (-1)^sign * m * 2^(sh - 24)."""
    sign, e, f = (bits >> 15) & 1, (bits >> 10) & 0x1F, bits & 0x3FF
    if e == 31:
        return sign, 0, 0, False
    if e == 0:
        return sign, f, 0, True
    return sign, 1024 + f, e - 1, True


def term(p: int, bits: int) -> int:
    """p * scale in units of 2^-24 (exact integer)."""
    sign, m, sh, _ = fp16_parts(bits)
    t = p * m << sh
    return -t if sign else t


def fp32_round(acc: int) -> int:
    """FP32 bit pattern of acc * 2^-24, one rounding, nearest-even. Exact zero -> +0."""
    if acc == 0:
        return 0
    sign = 1 if acc < 0 else 0
    mag = -acc if sign else acc
    q = mag.bit_length() - 1                     # position of the leading one
    exp = q - 24 + 127
    if q <= 23:
        mant = mag << (23 - q)
    else:
        sh = q - 23
        mant = mag >> sh
        guard = (mag >> (sh - 1)) & 1
        sticky = (mag & ((1 << (sh - 1)) - 1)) != 0
        if guard and (sticky or (mant & 1)):
            mant += 1
            if mant == 1 << 24:
                mant >>= 1
                exp += 1
    assert 0 < exp < 255, "outside the FP32 range the stage can produce"
    return (sign << 31) | (exp << 23) | (mant & 0x7FFFFF)


def block_outputs(psums: np.ndarray, scales: np.ndarray, lanes: int) -> list[int]:
    """psums: groups x items (item = r*lanes + l), int; scales: groups x rows, FP16 bit patterns.
    Returns the FP32 bit pattern per item; a row that met a non-finite scale gives QNAN."""
    groups, items = psums.shape
    out = []
    for i in range(items):
        r = i // lanes
        if any(not fp16_parts(int(scales[g, r]))[3] for g in range(groups)):
            out.append(QNAN)
            continue
        out.append(fp32_round(sum(term(int(psums[g, i]), int(scales[g, r])) for g in range(groups))))
    return out


# ---------------------------------------------------------------- independent references
def f32_bits(x: np.float32) -> int:
    return struct.unpack("<I", struct.pack("<f", float(x)))[0]


def nearest_f32_exact(v: Fraction) -> int:
    """Correctly rounded FP32 of an exact rational (finite, in range), by neighbour search."""
    if v == 0:
        return 0
    c = np.float32(float(v))                     # within one ulp of the answer
    cands = {f32_bits(c), f32_bits(np.nextafter(c, np.float32(np.inf))), f32_bits(np.nextafter(c, np.float32(-np.inf)))}
    best = None
    for b in cands:
        x = Fraction(float(struct.unpack("<f", struct.pack("<I", b))[0]))
        d = abs(x - v)
        key = (d, b & 1)                         # ties go to the even mantissa
        if best is None or key < best[0]:
            best = (key, b)
    return best[1]


def self_test(n: int = 20000, seed: int = 7) -> dict:
    rng = np.random.default_rng(seed)
    # 1. FP16 decomposition against numpy's decoding, every finite pattern
    for bits in range(1 << 16):
        s, m, sh, fin = fp16_parts(bits)
        val = np.array([bits], np.uint16).view(np.float16)[0]
        if fin:
            assert Fraction(float(val)) == (-1) ** s * Fraction(m * 2 ** sh, 2 ** 24), hex(bits)
        else:
            assert not np.isfinite(val), hex(bits)
    # 2. rounding: single-rounding numpy path for |acc| < 2^53, exact search beyond
    small = big = 0
    for _ in range(n):
        width = int(rng.integers(1, 80))
        acc = int(rng.integers(0, 1 << 62)) >> max(0, 62 - width)
        if width > 62:
            acc = (acc << (width - 62)) | int(rng.integers(0, 1 << (width - 62)))
        if rng.random() < 0.5:
            acc = -acc
        got = fp32_round(acc)
        if abs(acc) < 1 << 53:
            ref = f32_bits(np.float32(np.float64(acc) * 2.0 ** -24))
            small += 1
        else:
            ref = nearest_f32_exact(Fraction(acc, 1 << 24))
            big += 1
        assert got == ref, (acc, hex(got), hex(ref))
    # 3. hand-made edges: ties both ways, carry into the exponent, smallest unit
    one = 1 << 24                                # 1.0 in accumulator units
    edges = [(((1 << 24) + 1) * one, 0x4B800000),   # tie, rounds down to the even 2^24
             (((1 << 24) + 3) * one, 0x4B800002),   # tie, rounds up to the even 2^24 + 4
             (((1 << 25) - 1) * one, 0x4C000000),   # rounds up and carries into the exponent
             (1, 0x33800000), (-1, 0xB3800000)]     # +-2^-24, the smallest unit
    for acc, want in edges:
        assert fp32_round(acc) == want, (acc, hex(fp32_round(acc)), hex(want))
    return {"fp16_patterns_checked": 1 << 16, "roundings_vs_numpy": small, "roundings_vs_exact_search": big,
            "edge_cases": len(edges)}


if __name__ == "__main__":
    print(self_test())
    print("scale_model self-test PASS")
    sys.exit(0)
