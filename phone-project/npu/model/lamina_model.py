#!/usr/bin/env python3
"""Golden model and test-vector generator for npu/rtl/lamina_gemv.sv.

The reference is deliberately written as plain integer linear algebra, not as a
re-implementation of the RTL's bit-serial loop, so that a shared mistake in the
plane arithmetic cannot hide.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

OP_SIGN, OP_MAG, OP_MAG_LAST, OP_COMMIT = 0, 1, 2, 3


def gemv_ref(q: np.ndarray, x: np.ndarray, nmag: int, k: int) -> np.ndarray:
    """y[r, l] = sum_c trunc_k(q[r, c]) * x[l, c], keeping the top k of nmag magnitude bits."""
    sh = nmag - k
    qt = np.sign(q).astype(np.int64) * ((np.abs(q).astype(np.int64) >> sh) << sh)
    return qt @ x.astype(np.int64).T


def stream_entries(q: np.ndarray, rows: int, nmag: int, k: int) -> list[tuple[int, int]]:
    """Build the (op, data) word-set stream for all row blocks of q."""
    total_rows, cols = q.shape
    assert total_rows % rows == 0 and cols % 64 == 0
    mag = np.abs(q).astype(np.uint8)
    sgn = (q < 0).astype(np.uint8)
    out: list[tuple[int, int]] = []

    def pack(bits_rc: np.ndarray) -> int:
        # bits_rc: (rows, 64) of 0/1 -> integer with row r at bits [r*64 +: 64], column j at bit j
        v = 0
        for r in range(rows):
            word = int(np.packbits(bits_rc[r], bitorder="little").view("<u8")[0])
            v |= word << (r * 64)
        return v

    for b in range(total_rows // rows):
        rs = slice(b * rows, (b + 1) * rows)
        for c in range(cols // 64):
            cs = slice(c * 64, (c + 1) * 64)
            out.append((OP_SIGN, pack(sgn[rs, cs])))
            for i in range(k):
                bit = nmag - 1 - i
                op = OP_MAG_LAST if i == k - 1 else OP_MAG
                out.append((op, pack((mag[rs, cs] >> bit) & 1)))
        out.append((OP_COMMIT, 0))
    return out


def write_vectors(out_dir: Path, q: np.ndarray, x: np.ndarray, rows: int, nmag: int, k: int,
                  chunks: int | None = None) -> dict:
    """Write act.mem, stream.mem, expect.mem and vectors.vh for the testbench."""
    out_dir.mkdir(parents=True, exist_ok=True)
    lanes, cols = x.shape
    n_chunks = cols // 64
    chunks = chunks or max(2, 1 << (n_chunks - 1).bit_length())
    chunk_aw = max(1, (chunks - 1).bit_length())
    lane_aw = max(1, (lanes - 1).bit_length())

    # activations: [lane][chunk][16 words], word = 4 activations little-endian
    act = np.zeros((lanes, chunks, 64), dtype=np.int8)
    act[:, :n_chunks, :] = x.reshape(lanes, n_chunks, 64)
    words = act.reshape(-1, 4).astype(np.uint8)
    with open(out_dir / "act.mem", "w") as f:
        for w in words:
            f.write(f"{int(w[0]) | int(w[1]) << 8 | int(w[2]) << 16 | int(w[3]) << 24:08x}\n")

    entries = stream_entries(q, rows, nmag, k)
    digits = (rows * 64 + 2 + 3) // 4
    with open(out_dir / "stream.mem", "w") as f:
        for op, data in entries:
            f.write(f"{(op << (rows * 64)) | data:0{digits}x}\n")

    y = gemv_ref(q, x, nmag, k)  # (total_rows, lanes)
    n_blocks = q.shape[0] // rows
    with open(out_dir / "expect.mem", "w") as f:
        for b in range(n_blocks):
            for r in range(rows):
                for l in range(lanes):
                    f.write(f"{int(y[b * rows + r, l]) & 0xFFFFFFFF:08x}\n")

    (out_dir / "vectors.vh").write_text(
        f"`define TB_ROWS {rows}\n`define TB_LANES {lanes}\n`define TB_CHUNKS {chunks}\n"
        f"`define TB_CHUNK_AW {chunk_aw}\n`define TB_LANE_AW {lane_aw}\n"
        f"`define TB_TRUNC_SHIFT {nmag - k}\n`define TB_N_ACT {lanes * chunks * 16}\n"
        f"`define TB_N_STREAM {len(entries)}\n`define TB_N_BLOCKS {n_blocks}\n"
        f"`define TB_N_EXPECT {n_blocks * rows * lanes}\n")
    plane_words = sum(1 for op, _ in entries if op != OP_COMMIT)
    return {"rows": rows, "lanes": lanes, "cols": cols, "nmag": nmag, "k": k,
            "row_blocks": n_blocks, "plane_word_sets": plane_words,
            "weight_bits_streamed": plane_words * rows * 64,
            "max_abs_result": int(np.abs(y).max())}
