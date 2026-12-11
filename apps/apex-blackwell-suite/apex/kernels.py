"""PTX source for the built-in CUDA workloads, plus the exact expected results.

The kernels are written in PTX (NVIDIA's virtual ISA) so they run through the
CUDA *driver* API that ships with every NVIDIA display driver (nvcuda.dll).
No CUDA Toolkit, compiler or runtime DLL is needed on the laptop: the driver
JIT-compiles this PTX for the GPU it finds (sm_120 for Blackwell).

Every kernel is self-verifying:

* ``fma_chain`` runs eight independent FP32 FMA chains per thread. The inputs
  are multiples of 0.25 and every intermediate stays below 2**22, so every
  operation is exact in FP32. Each thread computes the expected sum separately
  and counts a mismatch on the GPU; the host can also re-check the output
  against :func:`fma_expected`. Any difference is a hardware or stability error.
* ``write_pattern`` / ``read_verify`` fill VRAM with a position-dependent hash
  and read it back, counting mismatches on the GPU. A memory overclock that
  corrupts data shows up as a non-zero error count, not just a slower number.
"""

from __future__ import annotations

FMA_CHAINS = 8          # independent dependency chains per thread
FMA_UNROLL = 8          # FMAs per chain per loop trip
HASH_MUL = 2654435761   # Knuth multiplicative hash constant (fits in u32)


def _fma_max_iters(b: float = 0.5) -> int:
    """Largest loop-trip count that keeps every FP32 value exact.

    Values are multiples of 0.25, which FP32 represents exactly below 2**22.
    The largest value is the final sum of all chains:
    FMA_CHAINS * (x0_max + chain_max + iters * FMA_UNROLL * b) with
    x0_max = 1023 * 0.25 and chain_max = FMA_CHAINS - 1.
    """
    x_start_max = 1023 * 0.25 + (FMA_CHAINS - 1)
    return int(((2**22 - 1) / FMA_CHAINS - x_start_max) / (FMA_UNROLL * b))


FMA_MAX_ITERS = _fma_max_iters()


def _f32_hex(value: float) -> str:
    import struct

    return "0f%08X" % struct.unpack("<I", struct.pack("<f", value))[0]


def build_ptx() -> str:
    """Return the PTX module text containing all benchmark kernels."""
    lines: list[str] = [
        "// APEX Blackwell Engineering Suite - built-in workloads (generated)",
        ".version 7.0",
        ".target sm_52",
        ".address_size 64",
        "",
    ]
    lines += _fma_chain()
    lines += _write_pattern()
    lines += _read_verify()
    lines += _copy()
    return "\n".join(lines) + "\n"


def _fma_chain() -> list[str]:
    """FMA chains that check their own result and count mismatches on the GPU.

    Every value is a multiple of 0.25 below 2**22, so FP32 arithmetic is exact
    and the expected sum ``CHAINS*x0 + sum(c) + CHAINS*UNROLL*iters*b`` can be
    computed independently inside the kernel. Valid for a == 1.0 only.
    """
    n = FMA_CHAINS
    f = [f"%f{i}" for i in range(n)]
    a, b = f"%f{n}", f"%f{n + 1}"
    acc, x0, exp, tmp = f"%f{n + 2}", f"%f{n + 3}", f"%f{n + 4}", f"%f{n + 5}"
    body = [
        ".visible .entry fma_chain(",
        "    .param .u64 p_out,",
        "    .param .u32 p_iters,",
        "    .param .f32 p_a,",
        "    .param .f32 p_b,",
        "    .param .u64 p_err",
        ")",
        "{",
        "    .reg .pred %p<3>;",
        "    .reg .b32 %r<12>;",
        f"    .reg .f32 %f<{n + 8}>;",
        "    .reg .b64 %rd<8>;",
        "",
        "    ld.param.u64 %rd1, [p_out];",
        "    ld.param.u32 %r1, [p_iters];",
        f"    ld.param.f32 {a}, [p_a];",
        f"    ld.param.f32 {b}, [p_b];",
        "    ld.param.u64 %rd5, [p_err];",
        "    mov.u32 %r2, %ctaid.x;",
        "    mov.u32 %r3, %ntid.x;",
        "    mov.u32 %r4, %tid.x;",
        "    mad.lo.u32 %r5, %r2, %r3, %r4;",
        "    and.b32 %r6, %r5, 1023;",
        f"    cvt.rn.f32.u32 {x0}, %r6;",
        f"    mul.rn.f32 {x0}, {x0}, {_f32_hex(0.25)};",
        f"    mov.f32 %f0, {x0};",
    ]
    for c in range(1, n):
        body.append(f"    add.rn.f32 {f[c]}, {x0}, {_f32_hex(float(c))};")
    body += [
        "    mov.u32 %r7, 0;",
        "FMA_LOOP:",
        "    setp.ge.u32 %p1, %r7, %r1;",
        "    @%p1 bra FMA_DONE;",
    ]
    for _ in range(FMA_UNROLL):
        for c in range(n):
            body.append(f"    fma.rn.f32 {f[c]}, {f[c]}, {a}, {b};")
    body += [
        "    add.u32 %r7, %r7, 1;",
        "    bra FMA_LOOP;",
        "FMA_DONE:",
        f"    mov.f32 {acc}, %f0;",
    ]
    for c in range(1, n):
        body.append(f"    add.rn.f32 {acc}, {acc}, {f[c]};")
    body += [
        "    // expected = n*x0 + n*(n-1)/2 + n*UNROLL*iters*b  (all exact)",
        f"    cvt.rn.f32.u32 {tmp}, %r1;",
        f"    mul.rn.f32 {tmp}, {tmp}, {b};",
        f"    mul.rn.f32 {tmp}, {tmp}, {_f32_hex(float(n * FMA_UNROLL))};",
        f"    mul.rn.f32 {exp}, {x0}, {_f32_hex(float(n))};",
        f"    add.rn.f32 {exp}, {exp}, {_f32_hex(float(n * (n - 1) // 2))};",
        f"    add.rn.f32 {exp}, {exp}, {tmp};",
        f"    setp.neu.f32 %p2, {acc}, {exp};",
        "    @!%p2 bra FMA_STORE;",
        "    cvta.to.global.u64 %rd6, %rd5;",
        "    atom.global.add.u32 %r8, [%rd6], 1;",
        "FMA_STORE:",
        "    cvta.to.global.u64 %rd2, %rd1;",
        "    mul.wide.u32 %rd3, %r5, 4;",
        "    add.u64 %rd4, %rd2, %rd3;",
        f"    st.global.f32 [%rd4], {acc};",
        "    ret;",
        "}",
        "",
    ]
    return body


def _grid_stride_prologue() -> list[str]:
    # %rd4 = global index, %rd6 = grid stride (both in units of uint4).
    return [
        "    mov.u32 %r2, %ctaid.x;",
        "    mov.u32 %r3, %ntid.x;",
        "    mov.u32 %r4, %tid.x;",
        "    mov.u32 %r5, %nctaid.x;",
        "    mul.wide.u32 %rd4, %r2, %r3;",
        "    cvt.u64.u32 %rd5, %r4;",
        "    add.u64 %rd4, %rd4, %rd5;",
        "    mul.wide.u32 %rd6, %r5, %r3;",
    ]


def _hash4(dst: list[str], seed: str) -> list[str]:
    """Expected words for element e0=4*idx .. e0+3: (e*K) xor seed."""
    d0, d1, d2, d3 = dst
    return [
        "    cvt.u32.u64 %r11, %rd4;",
        "    shl.b32 %r11, %r11, 2;",
        f"    mul.lo.u32 {d0}, %r11, {HASH_MUL};",
        f"    add.u32 {d1}, {d0}, {HASH_MUL};",
        f"    add.u32 {d2}, {d1}, {HASH_MUL};",
        f"    add.u32 {d3}, {d2}, {HASH_MUL};",
        f"    xor.b32 {d0}, {d0}, {seed};",
        f"    xor.b32 {d1}, {d1}, {seed};",
        f"    xor.b32 {d2}, {d2}, {seed};",
        f"    xor.b32 {d3}, {d3}, {seed};",
    ]


def _write_pattern() -> list[str]:
    return [
        ".visible .entry write_pattern(",
        "    .param .u64 p_buf,",
        "    .param .u64 p_n4,",
        "    .param .u32 p_seed",
        ")",
        "{",
        "    .reg .pred %p<2>;",
        "    .reg .b32 %r<24>;",
        "    .reg .b64 %rd<12>;",
        "    ld.param.u64 %rd1, [p_buf];",
        "    cvta.to.global.u64 %rd1, %rd1;",
        "    ld.param.u64 %rd2, [p_n4];",
        "    ld.param.u32 %r1, [p_seed];",
        *_grid_stride_prologue(),
        "WP_LOOP:",
        "    setp.ge.u64 %p1, %rd4, %rd2;",
        "    @%p1 bra WP_DONE;",
        *_hash4(["%r12", "%r13", "%r14", "%r15"], "%r1"),
        "    shl.b64 %rd7, %rd4, 4;",
        "    add.u64 %rd8, %rd1, %rd7;",
        "    st.global.v4.u32 [%rd8], {%r12, %r13, %r14, %r15};",
        "    add.u64 %rd4, %rd4, %rd6;",
        "    bra WP_LOOP;",
        "WP_DONE:",
        "    ret;",
        "}",
        "",
    ]


def _read_verify() -> list[str]:
    cmp = []
    for got, exp in (("%r16", "%r12"), ("%r17", "%r13"), ("%r18", "%r14"), ("%r19", "%r15")):
        cmp += [
            f"    setp.ne.u32 %p2, {got}, {exp};",
            "    selp.u32 %r20, 1, 0, %p2;",
            "    add.u32 %r6, %r6, %r20;",
        ]
    return [
        ".visible .entry read_verify(",
        "    .param .u64 p_buf,",
        "    .param .u64 p_n4,",
        "    .param .u32 p_seed,",
        "    .param .u64 p_err",
        ")",
        "{",
        "    .reg .pred %p<4>;",
        "    .reg .b32 %r<24>;",
        "    .reg .b64 %rd<12>;",
        "    ld.param.u64 %rd1, [p_buf];",
        "    cvta.to.global.u64 %rd1, %rd1;",
        "    ld.param.u64 %rd2, [p_n4];",
        "    ld.param.u32 %r1, [p_seed];",
        "    ld.param.u64 %rd3, [p_err];",
        "    cvta.to.global.u64 %rd3, %rd3;",
        *_grid_stride_prologue(),
        "    mov.u32 %r6, 0;",
        "RV_LOOP:",
        "    setp.ge.u64 %p1, %rd4, %rd2;",
        "    @%p1 bra RV_DONE;",
        "    shl.b64 %rd7, %rd4, 4;",
        "    add.u64 %rd8, %rd1, %rd7;",
        "    ld.global.v4.u32 {%r16, %r17, %r18, %r19}, [%rd8];",
        *_hash4(["%r12", "%r13", "%r14", "%r15"], "%r1"),
        *cmp,
        "    add.u64 %rd4, %rd4, %rd6;",
        "    bra RV_LOOP;",
        "RV_DONE:",
        "    setp.eq.u32 %p3, %r6, 0;",
        "    @%p3 bra RV_END;",
        "    atom.global.add.u32 %r21, [%rd3], %r6;",
        "RV_END:",
        "    ret;",
        "}",
        "",
    ]


def _copy() -> list[str]:
    return [
        ".visible .entry copy_v4(",
        "    .param .u64 p_dst,",
        "    .param .u64 p_src,",
        "    .param .u64 p_n4",
        ")",
        "{",
        "    .reg .pred %p<2>;",
        "    .reg .b32 %r<24>;",
        "    .reg .b64 %rd<12>;",
        "    ld.param.u64 %rd1, [p_dst];",
        "    cvta.to.global.u64 %rd1, %rd1;",
        "    ld.param.u64 %rd3, [p_src];",
        "    cvta.to.global.u64 %rd3, %rd3;",
        "    ld.param.u64 %rd2, [p_n4];",
        *_grid_stride_prologue(),
        "CP_LOOP:",
        "    setp.ge.u64 %p1, %rd4, %rd2;",
        "    @%p1 bra CP_DONE;",
        "    shl.b64 %rd7, %rd4, 4;",
        "    add.u64 %rd8, %rd3, %rd7;",
        "    add.u64 %rd9, %rd1, %rd7;",
        "    ld.global.v4.u32 {%r12, %r13, %r14, %r15}, [%rd8];",
        "    st.global.v4.u32 [%rd9], {%r12, %r13, %r14, %r15};",
        "    add.u64 %rd4, %rd4, %rd6;",
        "    bra CP_LOOP;",
        "CP_DONE:",
        "    ret;",
        "}",
        "",
    ]


# --------------------------------------------------------------------------- #
# CPU-side expected values
# --------------------------------------------------------------------------- #

def fma_expected(global_tid: int, iters: int, a: float = 1.0, b: float = 0.5) -> float:
    """Exact output of ``fma_chain`` for one thread (valid while a == 1.0)."""
    if a != 1.0:
        raise ValueError("closed form only holds for a == 1.0")
    if iters > FMA_MAX_ITERS:
        raise ValueError("iters too large for exact FP32 arithmetic")
    x0 = (global_tid & 1023) * 0.25
    per_chain = iters * FMA_UNROLL * b
    return sum(x0 + c + per_chain for c in range(FMA_CHAINS))


def pattern_word(index: int, seed: int) -> int:
    """Expected 32-bit word at element ``index`` after ``write_pattern``."""
    return ((index * HASH_MUL) & 0xFFFFFFFF) ^ (seed & 0xFFFFFFFF)


def fma_flops(threads: int, iters: int) -> int:
    """Floating-point operations performed by one ``fma_chain`` launch."""
    return 2 * FMA_CHAINS * FMA_UNROLL * iters * threads
