#!/usr/bin/env python3
"""Simulate the generated XiangShan core (XSTop, MinimalConfig) with Verilator.

The bench (gen_tb.py) wires the core's AXI memory port to a behavioural RAM and its
peripheral port to a console/exit block and to the Strata weight-path peripheral
(soc/rtl/strata_periph.v: flash emulator -> carousel -> Lamina NPU). Two programs run:

  hello   arithmetic and a recursive call, checked in the program itself
  strata  the prototype SoC's firmware (soc/firmware/main.c), unchanged apart from
          addresses: it drives the carousel and the NPU and checks every result
          against the Python golden model

Needs the elaborated RTL (cpu/elaborate-xiangshan.sh) and its memory models
(XiangShan's scripts/gen_sep_mem.sh). The Verilator build is large; see --jobs.

Usage: run_xs_sim.py --xs-rtl /path/to/XiangShan/build/rtl [--work DIR] [--skip-build]
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "soc"))
import run_proto  # noqa: E402

CC = "riscv64-unknown-elf-gcc"
CFLAGS = ["-march=rv64imac_zicsr", "-mabi=lp64", "-mcmodel=medany", "-O2", "-ffreestanding", "-nostdlib", "-nostartfiles",
          "-fno-builtin", "-Wall", "-Wextra", "-Werror"]
XS_ADDR = ["-DUART_DATA=0x40600000u", "-DUART_STAT=0x40600004u", "-DFINISH=0x40600008u",
           "-DCAR=0x41000000u", "-DNPU=0x41010000u", "-DRESULTS=0x41020000u", "-DSYS=0x41030000u"]
STRATA_RTL = ["soc/rtl/strata_periph.v", "soc/rtl/flash_emulator.v", "memory/rtl/strata_fifo.v", "memory/rtl/strata_carousel.v",
              "npu/rtl/lamina_dot64.sv", "npu/rtl/lamina_gemv.sv"]


def sh(cmd, cwd=None, log=None):
    t = time.time()
    p = subprocess.run([str(c) for c in cmd], cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if log:
        Path(log).write_text(p.stdout)
    return p.returncode, p.stdout, round(time.time() - t, 1)


def program_hex(elf: Path, out: Path) -> int:
    """ELF -> one 256-bit little-endian word per line, as axi_ram256 reads it."""
    binf = elf.with_suffix(".bin")
    rc, o, _ = sh(["riscv64-unknown-elf-objcopy", "-O", "binary", elf, binf])
    assert rc == 0, o
    blob = binf.read_bytes()
    blob += b"\0" * (-len(blob) % 32)
    out.write_text("".join(blob[i:i + 32][::-1].hex() + "\n" for i in range(0, len(blob), 32)))
    return len(blob)


def build(xs_rtl: Path, work: Path, jobs: int) -> dict:
    rc, o, _ = sh([sys.executable, HERE / "gen_tb.py", xs_rtl / "XSTop.sv", work / "xs_tb.sv"])
    assert rc == 0, o
    srcs = sorted(xs_rtl.glob("*.sv")) + sorted(xs_rtl.glob("*.v"))
    cmd = ["verilator", "--cc", "--exe", "--top-module", "xs_tb", "--Mdir", work / "obj", "+define+SYNTHESIS", "+define+XS_TB_STRATA",
           f"-I{work}", "--no-timing", "-Wno-fatal", "-Wno-lint", "-Wno-style", "-Wno-UNOPTFLAT", "-Wno-LATCH", "-Wno-COMBDLY",
           "--x-assign", "fast", "--x-initial", "fast", "--noassert", "-O3",
           "--output-split", "30000", "--output-split-cfuncs", "30000", "-CFLAGS", "-fno-var-tracking",
           *srcs, HERE / "axi_ram256.sv", HERE / "axi_periph64.sv", *[ROOT / r for r in STRATA_RTL], work / "xs_tb.sv",
           HERE / "sim_main.cpp"]
    rc, o, t_v = sh(cmd, log=work / "verilator.log")
    if rc != 0:
        return {"verilate": "FAILED", "detail": o[-1500:], "seconds": t_v}
    rc, o, t_c = sh(["make", "-C", work / "obj", "-f", "Vxs_tb.mk", f"-j{jobs}", "OPT_FAST=-O1", "OPT_SLOW=-O0"], log=work / "make.log")
    if rc != 0:
        return {"verilate": "ok", "compile": "FAILED", "detail": o[-1500:], "verilate_seconds": t_v, "compile_seconds": t_c}
    return {"verilate": "ok", "compile": "ok", "rtl_files": len(srcs), "verilate_seconds": t_v, "compile_seconds": t_c}


def run(work: Path, name: str, max_cycles: int) -> dict:
    d = work / name
    rc, o, secs = sh([work / "obj/Vxs_tb", f"+max-cycles={max_cycles}"], cwd=d, log=d / "run.log")
    last = [l for l in o.splitlines() if l.startswith("TB_RESULT")]
    res = last[-1].split(" ", 1)[1] if last else "FAIL no result line"
    cyc = int(res.rsplit("cycles=", 1)[1]) if "cycles=" in res else 0
    return {"result": "PASS" if rc == 0 and res.startswith("PASS") else "FAIL", "detail": res, "cycles": cyc, "seconds": secs,
            "simulated_cycles_per_second": round(cyc / secs) if secs else None,
            "console": [l for l in o.splitlines() if l and not l.startswith("TB_RESULT")][:20]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--xs-rtl", required=True)
    ap.add_argument("--work", default=str(ROOT / "build/xs_sim"))
    ap.add_argument("--out", default=str(ROOT / "verification/results/xiangshan_sim.json"))
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--skip-build", action="store_true")
    ap.add_argument("--max-cycles", type=int, default=4000000)
    a = ap.parse_args()
    work = Path(a.work).resolve()
    (work / "hello").mkdir(parents=True, exist_ok=True)
    (work / "strata").mkdir(parents=True, exist_ok=True)

    info = run_proto.generate(work / "strata")            # flash.hex, vectors.h, soc_params.vh (and the RV32 firmware, unused here)
    (work / "soc_params.vh").write_text((work / "strata/soc_params.vh").read_text())
    for d in ("hello",):                                  # the engine is in the model either way; give it its flash image
        (work / d / "flash.hex").write_text((work / "strata/flash.hex").read_text())
    fw = HERE / "fw"
    for name, srcs, extra in (("hello", [fw / "hello.c"], []),
                              ("strata", [ROOT / "soc/firmware/main.c"], [f"-I{work / 'strata'}", f"-I{ROOT / 'drivers/include'}", *XS_ADDR])):
        elf = work / name / "program.elf"
        rc, o, _ = sh([CC, *CFLAGS, *extra, "-T", fw / "link.ld", "-o", elf, fw / "start.S", *srcs])
        assert rc == 0, o
        program_hex(elf, work / name / "program.hex")

    res = {"core": "XiangShan kunminghu-v2 f2145ad, MinimalConfig, 1 core, generated XSTop", "strata_config": info}
    if not a.skip_build:
        res["build"] = build(Path(a.xs_rtl), work, a.jobs)
        if res["build"].get("compile") != "ok":
            res["all_pass"] = False
            Path(a.out).write_text(json.dumps(res, indent=2))
            print(json.dumps(res["build"], indent=1)[:2000])
            sys.exit(1)
        (work / "build.json").write_text(json.dumps(res["build"]))
    elif (work / "build.json").exists():
        res["build"] = json.loads((work / "build.json").read_text())      # record of the build being reused
    res["runs"] = {n: run(work, n, a.max_cycles) for n in ("hello", "strata")}
    for n, r in res["runs"].items():
        print(f"{n:7s} {r['result']} {r['detail']} ({r['seconds']} s, {r['simulated_cycles_per_second']} cycles/s)")
        print("\n".join("    " + l for l in r["console"]))
    res["all_pass"] = all(r["result"] == "PASS" for r in res["runs"].values())
    Path(a.out).write_text(json.dumps(res, indent=2))
    print("ALL PASS" if res["all_pass"] else "FAILURES PRESENT", "->", a.out)
    sys.exit(0 if res["all_pass"] else 1)


if __name__ == "__main__":
    main()
