"""Reference model of the Tier W ternary stream: base-3 packing and the Lamina plane layout.

Code: five trits per byte, least significant digit first, digit = trit + 1:
    byte = d0 + 3*d1 + 9*d2 + 27*d3 + 81*d4,   d in {0,1,2},   byte in 0..242
Values 243..255 never occur in a valid stream; the unpacker counts them as errors.
Five trits per byte is 1.6 bits per weight, 0.9% above log2(3) = 1.585. The same code is used
by llama.cpp's TQ1_0 and by TerEffic (prior art); what this project adds is where it is
decoded (between the flash streamer and the NPU) and the fixed-rate layout below.

Stream layout for a block of ROWS rows x K inputs (K a multiple of 64): the trit sequence is
    for chunk c: for row r: for i in 0..63: t[r, 64*c + i]
packed five at a time into bytes, with no padding between chunks or row blocks. Each chunk
becomes two Lamina beats: the sign plane (bit r*64+i set for t = -1) and the non-zero plane.
"""
from __future__ import annotations

import numpy as np

POW3 = np.array([1, 3, 9, 27, 81], dtype=np.int32)


def pack_base3(t: np.ndarray) -> np.ndarray:
    t = np.asarray(t, dtype=np.int8).ravel()
    if np.any((t < -1) | (t > 1)):
        raise ValueError("not ternary")
    pad = (-t.size) % 5
    d = np.concatenate([t, np.zeros(pad, np.int8)]).astype(np.int32).reshape(-1, 5) + 1
    return (d @ POW3).astype(np.uint8)


def unpack_base3(b: np.ndarray, n: int) -> np.ndarray:
    v = np.asarray(b, dtype=np.int32)
    if np.any(v > 242):
        raise ValueError("byte outside the base-3 code")
    d = np.stack([(v // p) % 3 for p in POW3], axis=1)
    return (d.ravel()[:n] - 1).astype(np.int8)


def div3_hw(v: int) -> int:
    """Quotient by 3 as the RTL computes it: a constant multiply and a shift."""
    return (v * 171) >> 9


def check_div3() -> None:
    for v in range(256):
        assert div3_hw(v) == v // 3, v


def stream_order(block: np.ndarray) -> np.ndarray:
    """Trits of a ROWS x K block in stream order (chunk, row, column within the chunk)."""
    rows, k = block.shape
    assert k % 64 == 0
    return block.reshape(rows, k // 64, 64).transpose(1, 0, 2).ravel()


def planes(block: np.ndarray) -> list[tuple[int, int]]:
    """(sign word, non-zero word) per chunk as integers, bit r*64+i = row r, column i."""
    rows, k = block.shape
    out = []
    for c in range(k // 64):
        sub = block[:, 64 * c:64 * c + 64]
        sgn = nz = 0
        for r in range(rows):
            for i in range(64):
                if sub[r, i] < 0:
                    sgn |= 1 << (r * 64 + i)
                if sub[r, i] != 0:
                    nz |= 1 << (r * 64 + i)
        out.append((sgn, nz))
    return out


if __name__ == "__main__":
    check_div3()
    rng = np.random.default_rng(1)
    t = rng.integers(-1, 2, size=10007).astype(np.int8)
    assert np.array_equal(unpack_base3(pack_base3(t), t.size), t)
    print("div-by-3 multiply exact for 0..255; base-3 round trip exact")
