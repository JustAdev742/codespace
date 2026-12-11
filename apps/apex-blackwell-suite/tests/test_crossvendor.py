import pytest

from apex import membench, opencl, winperf


def test_ddr_peaks_and_interpretation():
    assert membench.ddr_peak_gbps(5600, 1) == pytest.approx(44.8)
    assert membench.ddr_peak_gbps(5600, 2) == pytest.approx(89.6)
    assert membench.interpret(30, 5600, 1)["verdict"].startswith("single-channel")
    assert "caches" in membench.interpret(60, 5600, 1)["verdict"]
    assert membench.interpret(60, 5600, 2)["verdict"].startswith("dual-channel")
    assert membench.interpret(25, 5600, 2)["verdict"].startswith("two modules")


def test_ram_copy_bandwidth_measures_something():
    r = membench.run(buffer_mib=128, seconds=0.2, thread_counts=[1, 2])
    assert r.copy_gbps > 0.1 and set(r.per_threads) == {1, 2}


def test_gpu_engine_aggregation_like_task_manager():
    vals = {
        "pid_1_luid_0x0_0x1_phys_0_eng_0_engtype_3D": 40.0,
        "pid_2_luid_0x0_0x1_phys_0_eng_0_engtype_3D": 35.0,
        "pid_2_luid_0x0_0x1_phys_0_eng_5_engtype_Copy": 10.0,
        "pid_3_luid_0x0_0x2_phys_0_eng_1_engtype_Compute_0": 20.0,
    }
    agg = winperf.aggregate_gpu_engines(vals)
    assert max(agg.values()) == pytest.approx(75.0)
    mem = winperf.aggregate_adapter_memory({"luid_0x0_0x1_phys_0": 2**30, "luid_0x0_0x2_phys_0": 2**29})
    assert len(mem) == 2


def test_system_source_linux_fallback():
    src, why = winperf.try_source()
    assert src is not None
    d = src.flat()
    assert "cpu_util_pct" in d


needs_cl = pytest.mark.skipif(not opencl.available()[0], reason="no OpenCL runtime (install pocl to test)")


@needs_cl
def test_opencl_fma_and_bandwidth_verify():
    with opencl.ClBench() as b:
        f = b.fma(seconds=0.3)
        assert f.tflops > 0 and f.errors == 0
        bw = b.bandwidth(buffer_mib=16, seconds=0.3)
        assert bw.read_gbps > 0 and bw.errors == 0


@needs_cl
def test_opencl_detects_wrong_results():
    """The verification is real: checking against the wrong expected pattern fails."""
    with opencl.ClBench() as b:
        assert b.fma(seconds=0.2, verify=True).errors == 0
        bad = b.bandwidth(buffer_mib=8, seconds=0.2, seed=1, verify_seed=2)
        assert bad.errors > 0
