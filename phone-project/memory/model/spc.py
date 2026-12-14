#!/usr/bin/env python3
"""SPC — Strata Page Compressor: bit-exact golden model of memory/rtl/spc_*.sv.

A WKdm-class word-pattern compressor (Wilson & Kaplan, 1999; the family Apple's
compressed memory uses). This is an implementation of a known technique chosen
because it is cheap in hardware: one 32-bit word per clock, a 16-entry
dictionary, no history window. It is NOT claimed as an invention.

Format (per 32-bit little-endian word w of the page, in order):
    idx = fold4(w >> 10)                      4-bit direct-mapped dictionary index
    tag 00  ZERO     w == 0                    no payload            ( 2 bits)
    tag 01  EXACT    dict[idx] == w            idx                   ( 6 bits)
    tag 10  PARTIAL  dict[idx]>>10 == w>>10    idx, w[9:0]           (16 bits)
    tag 11  MISS     otherwise                 w[31:0]               (34 bits)
PARTIAL and MISS write w into dict[idx]. The dictionary starts as all zeros at
each page. Fields are emitted LSB-first into a bitstream (tag first), which is
packed LSB-first into 32-bit output words; the last word is zero-padded.
A page whose stream would exceed RAW_LIMIT_WORDS is stored raw instead.
"""
from __future__ import annotations

import struct

PAGE_WORDS = 1024
RAW_LIMIT_WORDS = 896  # store raw unless at least 12.5% is saved

TAG_ZERO, TAG_EXACT, TAG_PARTIAL, TAG_MISS = 0, 1, 2, 3


def fold4(h: int) -> int:
    """XOR-fold the upper 22 bits of a word into a 4-bit index."""
    return (h ^ (h >> 4) ^ (h >> 8) ^ (h >> 12) ^ (h >> 16) ^ (h >> 20)) & 0xF


def compress_words(words: list[int]) -> tuple[list[int], int, list[int]]:
    """Return (output 32-bit words, total bits, per-tag counts)."""
    d = [0] * 16
    acc = 0
    nbits = 0
    counts = [0, 0, 0, 0]
    for w in words:
        hi = w >> 10
        idx = fold4(hi)
        if w == 0:
            field, flen, tag = TAG_ZERO, 2, TAG_ZERO
        elif d[idx] == w:
            field, flen, tag = TAG_EXACT | (idx << 2), 6, TAG_EXACT
        elif (d[idx] >> 10) == hi:
            field, flen, tag = TAG_PARTIAL | (idx << 2) | ((w & 0x3FF) << 6), 16, TAG_PARTIAL
            d[idx] = w
        else:
            field, flen, tag = TAG_MISS | (w << 2), 34, TAG_MISS
            d[idx] = w
        counts[tag] += 1
        acc |= field << nbits
        nbits += flen
    out = []
    total = nbits
    while nbits > 0:
        out.append(acc & 0xFFFFFFFF)
        acc >>= 32
        nbits -= 32
    return out, total, counts


def decompress_words(stream: list[int], n_words: int = PAGE_WORDS) -> list[int]:
    d = [0] * 16
    acc = 0
    have = 0
    pos = 0
    out = []
    for _ in range(n_words):
        while have < 34 and pos < len(stream):
            acc |= stream[pos] << have
            have += 32
            pos += 1
        tag = acc & 3
        if tag == TAG_ZERO:
            w, flen = 0, 2
        elif tag == TAG_EXACT:
            w, flen = d[(acc >> 2) & 0xF], 6
        elif tag == TAG_PARTIAL:
            idx = (acc >> 2) & 0xF
            w = ((d[idx] >> 10) << 10) | ((acc >> 6) & 0x3FF)
            d[idx] = w
            flen = 16
        else:
            w = (acc >> 2) & 0xFFFFFFFF
            d[fold4(w >> 10)] = w
            flen = 34
        acc >>= flen
        have -= flen
        out.append(w)
    return out


def compress_page(page: bytes) -> tuple[bytes, bool]:
    """Compress one 4096-byte page. Returns (payload, is_raw)."""
    assert len(page) == PAGE_WORDS * 4
    words = list(struct.unpack(f"<{PAGE_WORDS}I", page))
    out, _, _ = compress_words(words)
    if len(out) > RAW_LIMIT_WORDS:
        return page, True
    return struct.pack(f"<{len(out)}I", *out), False


def decompress_page(payload: bytes, is_raw: bool) -> bytes:
    if is_raw:
        return payload
    stream = list(struct.unpack(f"<{len(payload) // 4}I", payload))
    return struct.pack(f"<{PAGE_WORDS}I", *decompress_words(stream))


if __name__ == "__main__":
    import os
    import random

    random.seed(1)
    for trial in range(200):
        kind = trial % 4
        if kind == 0:
            page = bytes(4096)
        elif kind == 1:
            page = os.urandom(4096)
        elif kind == 2:  # pointer-like words sharing high bits
            base = random.getrandbits(32) & ~0x3FF
            page = b"".join(struct.pack("<I", (base + random.randrange(1024)) if random.random() < 0.7 else 0)
                            for _ in range(PAGE_WORDS))
        else:  # small integers and repeats
            vals = [random.randrange(64) for _ in range(8)]
            page = b"".join(struct.pack("<I", random.choice(vals)) for _ in range(PAGE_WORDS))
        payload, raw = compress_page(page)
        assert decompress_page(payload, raw) == page, f"round-trip failed on trial {trial}"
    print("spc.py self-test: 200 round-trips OK")
