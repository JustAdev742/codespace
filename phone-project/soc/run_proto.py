#!/usr/bin/env python3
"""Build and run the Strata prototype SoC.

Generates the flash image (bit-plane tracks of a real weight slice) and the
firmware's expected results from the Python golden model, compiles the RV32
firmware, and runs the whole SoC in Verilator and Icarus. With --fpga it also
synthesises, places and routes the design for a Lattice ECP5-85F with the open
Yosys/nextpnr flow and reports utilisation and timing. No bitstream has been
loaded onto a physical board.

Usage: run_proto.py [--fpga] [--out verification/results/prototype_soc.json]
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "npu/model"))
sys.path.insert(0, str(ROOT / "memory/tb"))
sys.path.insert(0, str(ROOT / "verification"))
import lamina_model as lm  # noqa: E402
import simlib  # noqa: E402
from run_carousel_tb import track_images  # noqa: E402

RTL = [ROOT / "third_party/picorv32/picorv32.v", ROOT / "soc/rtl/strata_proto_soc.v", ROOT / "soc/rtl/strata_periph.v",
       ROOT / "soc/rtl/flash_emulator.v",
       ROOT / "memory/rtl/strata_fifo.v", ROOT / "memory/rtl/strata_carousel.v",
       ROOT / "npu/rtl/lamina_dot64.sv", ROOT / "npu/rtl/lamina_gemv.sv"]
ROWS, LANES, CHUNKS, NMAG, PAGE_BEATS, NPAGES_MIN, BASE0 = 4, 2, 16, 3, 8, 16, 2
NPAGES = NPAGES_MIN                         # set per configuration in generate()
OTHER_CONFIGS = [(1, 2), (2, 1), (8, 2), (4, 4)]   # rows x lanes also simulated on a default run
CC = "riscv64-unknown-elf-gcc"


def must(cmd, cwd=None):
    p = subprocess.run([str(c) for c in cmd], cwd=cwd, capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit(f"command failed: {' '.join(map(str, cmd))}\n{p.stdout[-2000:]}{p.stderr[-2000:]}")
    return p.stdout + p.stderr


def generate(d: Path) -> dict:
    q = np.load(ROOT / "npu/tb/vectors/real_w_codes.npy")            # 16 x 576 4-bit codes, SmolLM2-135M ffn_up slice
    rng = np.random.default_rng(5)
    x = rng.integers(-128, 128, size=(LANES, q.shape[1]), dtype=np.int16).astype(np.int8)
    n_chunks, n_blocks = q.shape[1] // 64, q.shape[0] // ROWS
    tracks = track_images(q, ROWS, NMAG)
    beats = len(tracks[0])
    pages = -(-beats // PAGE_BEATS)
    # The emulated flash must hold every track: track t starts at page BASE0 + t and is `pages` long.
    # Fewer rows per step means more row blocks and a longer track, so the size follows the configuration.
    global NPAGES
    NPAGES = max(NPAGES_MIN, -(-(BASE0 + NMAG + pages) // 8) * 8)
    digits = ROWS * 16
    with open(d / "flash.hex", "w") as f:
        for t, tr in enumerate(tracks):
            img = [int.from_bytes(rng.bytes(ROWS * 8), "little") for _ in range(NPAGES * PAGE_BEATS)]
            img[(BASE0 + t) * PAGE_BEATS:(BASE0 + t) * PAGE_BEATS + beats] = tr
            assert len(img) == NPAGES * PAGE_BEATS, "track image does not fit the emulated flash"
            f.writelines(f"{w:0{digits}x}\n" for w in img)

    def expect(k):
        y = lm.gemv_ref(q, x, NMAG, k)                                # (rows, lanes)
        return [int(y[b * ROWS + r, l]) for b in range(n_blocks) for r in range(ROWS) for l in range(LANES)]

    act = np.zeros((LANES, CHUNKS * 64), dtype=np.int8)
    act[:, :q.shape[1]] = x
    h = [f"#define V_ROWS {ROWS}u", f"#define V_LANES {LANES}u", f"#define V_CHUNKS {n_chunks}u", f"#define V_BLOCKS {n_blocks}u",
         f"#define V_NMAG {NMAG}u", f"#define V_PAGES {pages}u", f"#define V_BASE0 {BASE0}u",
         f"static const signed char v_act[{LANES}][{CHUNKS * 64}] = {{" + ",".join("{" + ",".join(map(str, row)) + "}" for row in act) + "};",
         f"static const int v_expect_full[] = {{{','.join(map(str, expect(NMAG)))}}};",
         f"static const int v_expect_trunc[] = {{{','.join(map(str, expect(NMAG - 1)))}}};"]
    (d / "vectors.h").write_text("\n".join(h) + "\n")
    (d / "soc_params.vh").write_text(
        f"`define SOC_ROWS {ROWS}\n`define SOC_LANES {LANES}\n`define SOC_CHUNKS {CHUNKS}\n`define SOC_CHUNK_AW 4\n"
        f"`define SOC_LANE_AW {max(1, (LANES - 1).bit_length())}\n`define SOC_TRACKS {NMAG + 1}\n`define SOC_PAGE_BEATS {PAGE_BEATS}\n`define SOC_NPAGES {NPAGES}\n")
    fw = ROOT / "soc/firmware"
    must([CC, "-march=rv32im", "-mabi=ilp32", "-O2", "-ffreestanding", "-nostdlib", "-nostartfiles", "-fno-builtin", "-Wall", "-Wextra",
          "-Werror", f"-I{d}", f"-I{ROOT / 'drivers/include'}", "-T", fw / "link.ld", "-o", d / "firmware.elf", fw / "start.S", fw / "main.c"])
    must(["riscv64-unknown-elf-objcopy", "-O", "binary", d / "firmware.elf", d / "firmware.bin"])
    blob = (d / "firmware.bin").read_bytes()
    blob += b"\0" * (-len(blob) % 4)
    words = [int.from_bytes(blob[i:i + 4], "little") for i in range(0, len(blob), 4)]
    (d / "firmware.hex").write_text("\n".join(f"{w:08x}" for w in words + [0] * (4096 - len(words))) + "\n")
    return {"weights": "SmolLM2-135M ffn_up slice, 16 x 576, 4-bit sign-magnitude", "rows": ROWS, "lanes": LANES, "tracks": NMAG + 1,
            "row_blocks": n_blocks, "chunks": n_chunks, "pages_per_track": pages, "flash_pages_per_track": NPAGES,
            "firmware_bytes": len(blob)}


PNR_TIMEOUT = 5400
ROUTER = "router1"                          # nextpnr router; router2 is much faster on the larger arrays


def fpga(d: Path) -> dict:
    f = d / "fpga"
    f.mkdir(exist_ok=True)
    for name in ("firmware.hex", "flash.hex"):
        shutil.copy(d / name, f / name)
    (f / "top.v").write_text(
        "module top(input wire clk, input wire rst_n, output wire uart_txd, output wire done, output wire pass);\n"
        f"  strata_proto_soc #(.ROWS({ROWS}), .LANES({LANES}), .CHUNKS({CHUNKS}), .CHUNK_AW(4), .LANE_AW({max(1, (LANES - 1).bit_length())}), .TRACKS({NMAG + 1}),\n"
        f"    .PAGE_BEATS({PAGE_BEATS}), .NPAGES({NPAGES})) u (.clk(clk), .rst_n(rst_n), .uart_txd(uart_txd),\n"
        "    .dbg_char_valid(), .dbg_char(), .done(done), .pass(pass));\nendmodule\n")
    (f / "top.lpf").write_text('LOCATE COMP "clk" SITE "P3";\nIOBUF PORT "clk" IO_TYPE=LVCMOS33;\nFREQUENCY PORT "clk" 25 MHZ;\n'
                               'LOCATE COMP "rst_n" SITE "P4";\nIOBUF PORT "rst_n" IO_TYPE=LVCMOS33;\n'
                               'LOCATE COMP "uart_txd" SITE "P2";\nIOBUF PORT "uart_txd" IO_TYPE=LVCMOS33;\n'
                               'LOCATE COMP "done" SITE "N2";\nIOBUF PORT "done" IO_TYPE=LVCMOS33;\n'
                               'LOCATE COMP "pass" SITE "N1";\nIOBUF PORT "pass" IO_TYPE=LVCMOS33;\n')
    srcs = " ".join(str(r) for r in RTL)
    must(["yosys", "-q", "-l", "yosys.log", "-p", f"read_verilog -sv {srcs} top.v; synth_ecp5 -top top -json top.json"], cwd=f)
    dev = "Lattice ECP5 LFE5U-85F CABGA381"
    cells = dict(re.findall(r"^\s+(LUT4|TRELLIS_FF|DP16KD|CCU2C)\s+(\d+)$", (f / "yosys.log").read_text(), re.M))
    synth = {k: int(v) for k, v in cells.items()}
    timed_out = False
    with open(f / "nextpnr.log", "w") as lf:
        try:
            rc = subprocess.run(["nextpnr-ecp5", "--85k", "--package", "CABGA381", "--json", "top.json", "--lpf", "top.lpf",
                                 "--textcfg", "top.config", "--freq", "25", "--timing-allow-fail", "--seed", "1", "--router", ROUTER],
                                cwd=f, stdout=lf, stderr=subprocess.STDOUT, timeout=PNR_TIMEOUT).returncode
        except subprocess.TimeoutExpired:
            timed_out, rc = True, -1
    log = (f / "nextpnr.log").read_text()
    util = {k.strip(): f"{a}/{b}" for k, a, b in re.findall(r"Info:\s+(Total LUT4s|Total DFFs|DP16KD):\s+(\d+)/\s*(\d+)", log)}
    if timed_out:
        return {"status": f"place-and-route did not finish within {PNR_TIMEOUT} s and was stopped", "device": dev, "router": ROUTER,
                "synthesis_cells": synth, "utilisation": util}
    if rc != 0:
        return {"status": "place-and-route failed", "device": dev, "router": ROUTER, "synthesis_cells": synth, "utilisation": util,
                "detail": [l for l in log.splitlines() if l.startswith("ERROR")][:2]}
    fmax = re.findall(r"Max frequency for clock\s+'[^']+': ([0-9.]+) MHz", log)
    return {"status": "placed and routed (no bitstream loaded on hardware)", "device": dev, "router": ROUTER, "synthesis_cells": synth,
            "fmax_mhz": float(fmax[-1]) if fmax else None, "target_mhz": 25.0, "utilisation": util}


def main() -> None:
    global ROWS, LANES, PNR_TIMEOUT, ROUTER
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/prototype_soc.json"))
    ap.add_argument("--build", default=str(ROOT / "build/soc"))
    ap.add_argument("--fpga", action="store_true")
    ap.add_argument("--rows", type=int, default=ROWS, help="NPU rows computed per sweep step")
    ap.add_argument("--lanes", type=int, default=LANES, help="NPU lanes (independent activation vectors)")
    ap.add_argument("--pnr-timeout", type=int, default=PNR_TIMEOUT, help="seconds allowed for place-and-route")
    ap.add_argument("--router", default=ROUTER, choices=["router1", "router2"], help="nextpnr routing algorithm")
    ap.add_argument("--no-other-configs", action="store_true", help="simulate only the requested rows x lanes")
    args = ap.parse_args()
    ROWS, LANES, PNR_TIMEOUT, ROUTER = args.rows, args.lanes, args.pnr_timeout, args.router
    d = Path(args.build)
    d.mkdir(parents=True, exist_ok=True)
    info = generate(d)
    sims = simlib.run_two_sims("tb_proto_soc", [ROOT / "soc/tb/tb_proto_soc.v", *RTL], d)
    for name, s in sims.items():
        print(f"{name:10s} {s['result']} {s['detail'][:100]} ({s['seconds']} s)")
    console = subprocess.run(["./obj/sim"], cwd=d, capture_output=True, text=True).stdout
    print(console)
    res = {"all_pass": simlib.both_pass(sims), **info, "simulators": sims,
           "firmware_console": [l for l in console.splitlines() if l and not l.startswith(("TB_RESULT", "- "))]}
    if not args.fpga and not args.no_other_configs:
        # the same firmware and RTL at other array sizes, so the parameterisation is tested and not only the default
        res["other_configurations"] = []
        for r, l in OTHER_CONFIGS:
            ROWS, LANES = r, l
            sub = d / f"cfg_{r}x{l}"
            sub.mkdir(exist_ok=True)
            i2 = generate(sub)
            s2 = simlib.run_two_sims("tb_proto_soc", [ROOT / "soc/tb/tb_proto_soc.v", *RTL], sub)
            ok = simlib.both_pass(s2)
            print(f"rows={r} lanes={l}: " + "  ".join(f"{n}={v['result']}" for n, v in s2.items()))
            res["other_configurations"].append({"rows": r, "lanes": l, "pass": ok, "row_blocks": i2["row_blocks"],
                                                "pages_per_track": i2["pages_per_track"],
                                                "simulators": {n: {"result": v["result"], "detail": v["detail"][:120]} for n, v in s2.items()}})
            res["all_pass"] = res["all_pass"] and ok
        ROWS, LANES = args.rows, args.lanes
    if args.fpga:
        res["fpga"] = fpga(d)
        print("FPGA:", json.dumps(res["fpga"]))
    Path(args.out).write_text(json.dumps(res, indent=2))
    print("ALL PASS" if res["all_pass"] else "FAILURES PRESENT", "->", args.out)
    sys.exit(0 if res["all_pass"] else 1)


if __name__ == "__main__":
    main()
