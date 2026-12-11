import re
import shutil
import struct
import subprocess

import pytest

from lbes import kernels


def f32(x: float) -> float:
    return struct.unpack("<f", struct.pack("<f", x))[0]


def simulate_thread(tid: int, iters: int, b: float = 0.5) -> float:
    """Run the kernel's arithmetic in FP32 on the CPU, step by step."""
    x0 = f32((tid & 1023) * 0.25)
    chains = [f32(x0 + c) for c in range(kernels.FMA_CHAINS)]
    for _ in range(iters):
        for _ in range(kernels.FMA_UNROLL):
            chains = [f32(f32(x * 1.0) + b) for x in chains]
    acc = 0.0
    for x in chains:
        acc = f32(acc + x)
    return acc


@pytest.mark.parametrize("tid,iters", [(0, 1), (5, 3), (1023, 7), (2047, 2)])
def test_fma_expected_matches_fp32_simulation(tid, iters):
    assert kernels.fma_expected(tid, iters) == simulate_thread(tid, iters)


def test_fma_max_iters_keeps_values_exact():
    top = kernels.fma_expected(1023, kernels.FMA_MAX_ITERS)
    assert top < 2**22
    assert f32(top) == top
    with pytest.raises(ValueError):
        kernels.fma_expected(0, kernels.FMA_MAX_ITERS + 1)


def test_ptx_structure():
    ptx = kernels.build_ptx()
    entries = re.findall(r"\.visible \.entry (\w+)", ptx)
    assert entries == ["fma_chain", "write_pattern", "read_verify", "copy_v4"]
    body = ptx.split(".visible .entry fma_chain", 1)[1].split(".visible .entry", 1)[0]
    assert body.count("fma.rn.f32") == kernels.FMA_CHAINS * kernels.FMA_UNROLL


def test_pattern_word():
    assert kernels.pattern_word(0, 0x1234) == 0x1234
    assert kernels.pattern_word(1, 0) == kernels.HASH_MUL & 0xFFFFFFFF
    assert kernels.pattern_word(2**32 + 1, 0) == kernels.pattern_word(1, 0)


@pytest.mark.skipif(not shutil.which("ptxas"), reason="ptxas (CUDA toolkit) not on PATH")
@pytest.mark.parametrize("arch", ["sm_52", "sm_89", "sm_120"])
def test_ptx_assembles(tmp_path, arch):
    src = tmp_path / "k.ptx"
    src.write_text(kernels.build_ptx())
    r = subprocess.run(["ptxas", f"-arch={arch}", str(src), "-o", str(tmp_path / "k.cubin")],
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
