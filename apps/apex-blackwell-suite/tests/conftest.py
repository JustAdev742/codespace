import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from lbes.controller import Controller, SafetyLimits  # noqa: E402
from lbes.sim import SimBackend, SimBench, SimGpu  # noqa: E402


@pytest.fixture
def gpu():
    return SimGpu()


@pytest.fixture
def backend(gpu):
    return SimBackend(gpu)


@pytest.fixture
def bench_factory(gpu):
    return lambda: SimBench(gpu)


@pytest.fixture
def controller(backend, tmp_path):
    return Controller(backend, tmp_path / "state", SafetyLimits(), log=lambda *_: None)
