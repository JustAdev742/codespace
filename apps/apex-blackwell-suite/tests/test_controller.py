import json

import pytest

from lbes.backend import BackendError
from lbes.controller import Controller, Profile, ProfileRejected, SafetyLimits


def test_validate_caps_and_expert(backend, controller):
    caps = backend.capabilities()
    assert controller.validate(Profile("ok", core_offset_mhz=200, mem_offset_mhz=1000), caps) == []
    probs = controller.validate(Profile("hot", core_offset_mhz=400), caps)
    assert probs and "safety cap" in probs[0]
    expert = Controller(backend, controller.state_dir, SafetyLimits(expert=True), log=lambda *_: None)
    assert expert.validate(Profile("hot", core_offset_mhz=400), caps) == []
    assert expert.validate(Profile("way", core_offset_mhz=1500), caps)  # beyond driver range


def test_power_limit_fixed_is_rejected(backend, controller):
    probs = controller.validate(Profile("pl", power_limit_w=140), backend.capabilities())
    assert probs and "fixed" in probs[0]


def test_clock_cap_bounds(backend, controller):
    caps = backend.capabilities()
    assert controller.validate(Profile("c", gpu_clock_max_mhz=500), caps)
    assert controller.validate(Profile("c", gpu_clock_max_mhz=99999), caps)
    assert controller.validate(Profile("c", gpu_clock_max_mhz=2400), caps) == []


def test_apply_snapshot_marker_and_restore(backend, controller):
    rep = controller.apply(Profile("p", core_offset_mhz=100, mem_offset_mhz=500))
    assert rep.readback["core_offset_mhz"] == 100 and rep.readback["mem_offset_mhz"] == 500
    assert controller.stock_path.exists() and controller.marker_path.exists()
    assert json.loads(controller.stock_path.read_text())["state"]["core_offset_mhz"] == 0
    controller.restore()
    st = backend.state()
    assert (st.core_offset_mhz, st.mem_offset_mhz) == (0, 0)
    assert not controller.marker_path.exists()


def test_offsets_are_relative_to_stock(gpu, backend, tmp_path):
    gpu.core_offset = 30           # e.g. a vendor tool left an offset in place
    ctl = Controller(backend, tmp_path / "s", log=lambda *_: None)
    ctl.apply(Profile("p", core_offset_mhz=50))
    assert backend.state().core_offset_mhz == 80
    ctl.restore()
    assert backend.state().core_offset_mhz == 30


def test_recover_after_crash(backend, controller):
    controller.apply(Profile("p", core_offset_mhz=120))
    fresh = Controller(backend, controller.state_dir, log=lambda *_: None)   # "next run"
    assert fresh.recover_if_needed() is True
    assert backend.state().core_offset_mhz == 0
    assert fresh.recover_if_needed() is False


def test_failed_write_restores(gpu, controller):
    controller.apply(Profile("p", core_offset_mhz=50))
    controller.restore()
    gpu.fail_writes = True
    with pytest.raises(BackendError):
        controller.apply(Profile("p", core_offset_mhz=60))
    gpu.fail_writes = False
    controller.restore()
    assert gpu.core_offset == 0


def test_session_restores_on_exception(backend, controller):
    with pytest.raises(RuntimeError):
        with controller.session():
            controller.apply(Profile("p", mem_offset_mhz=700))
            raise RuntimeError("boom")
    assert backend.state().mem_offset_mhz == 0


def test_rejected_profile_changes_nothing(backend, controller):
    with pytest.raises(ProfileRejected):
        controller.apply(Profile("bad", core_offset_mhz=900))
    assert backend.state().core_offset_mhz == 0
    assert not controller.marker_path.exists()
