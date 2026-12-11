"""Helpers shared by the 3.0 command groups."""

from __future__ import annotations

import datetime as dt
import sys
from pathlib import Path


def state_dir(args) -> Path:
    from ..cli import default_state_dir
    d = Path(args.state_dir) if args.state_dir else default_state_dir(args.simulate)
    d.mkdir(parents=True, exist_ok=True)
    return d


def results_dir(args, command: str) -> Path:
    if getattr(args, "out", None):
        return Path(args.out)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    return Path.cwd() / "apex-results" / f"{command}{'-sim' if args.simulate else ''}-{stamp}"


def optional_backend(args):
    """NVML backend if an NVIDIA GPU answers, the simulator with --simulate, else None
    (the AMD desktop): commands that only *read* hardware work everywhere."""
    if args.simulate:
        from ..sim import SimBackend, SimGpu
        return SimBackend(SimGpu())
    try:
        from ..backend import NvmlBackend
        return NvmlBackend(args.device)
    except Exception as e:  # noqa: BLE001 - BackendError, missing pynvml, no driver
        print(f"[apex] no NVIDIA GPU telemetry ({type(e).__name__}); continuing without it", file=sys.stderr)
        return None


def machine_label() -> str:
    import platform
    return platform.node() or "this machine"
