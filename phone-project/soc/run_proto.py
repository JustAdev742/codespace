#!/usr/bin/env python3
"""Build and run the Strata prototype SoC.

Generates the flash image (bit-plane tracks of a real weight slice) and the
firmware's expected results from the Python golden model, compiles the RV32
firmware, and runs the whole SoC in Verilator and Icarus. By default the SoC is
built with the rev B ternary path (TERNARY = 1) and the firmware also runs ternary
sweeps: a real Ternary-Bonsai-8B slice packed five trits per byte, striped across
the flash tracks, unpacked, multiplied in Lamina's scale-group mode and scaled to
FP32 by the FP16 group-scale stage, checked bit for bit. The firmware also aborts
sweeps that cannot finish and refills the scale banks during sweeps of more than two
row blocks; the planted bugs in those paths must each make it report a failure. With --fpga it also
synthesises, places and routes the design for a Lattice ECP5-85F with the open
Yosys/nextpnr flow and reports utilisation and timing. No bitstream has been
loaded onto a physical board.

Usage: run_proto.py [--fpga] [--no-ternary] [--out verification/results/prototype_soc.json]
"""
from __future__ import annotations

import argparse
import json
from fractions import Fraction
import os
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
sys.path.insert(0, str(ROOT / "memory/ternary"))
import lamina_model as lm  # noqa: E402
import scale_model as sm  # noqa: E402
import simlib  # noqa: E402
import trit_pack as tp  # noqa: E402
from run_carousel_tb import track_images  # noqa: E402

RTL = [ROOT / "third_party/picorv32/picorv32.v", ROOT / "soc/rtl/strata_proto_soc.v", ROOT / "soc/rtl/strata_periph.v",
       ROOT / "soc/rtl/flash_emulator.v",
       ROOT / "memory/rtl/strata_fifo.v", ROOT / "memory/rtl/strata_carousel.v",
       ROOT / "npu/rtl/lamina_dot64.sv", ROOT / "npu/rtl/lamina_gemv.sv",
       ROOT / "memory/rtl/strata_trit_unpack.v", ROOT / "npu/rtl/lamina_scale.v"]
ROWS, LANES, CHUNKS, NMAG, PAGE_BEATS, NPAGES_MIN, BASE0 = 4, 2, 16, 3, 8, 16, 2
NPAGES = NPAGES_MIN                         # set per configuration in generate()
OTHER_CONFIGS = [(1, 2), (2, 1), (8, 2), (4, 4)]   # rows x lanes also simulated on a default run
CC = "riscv64-unknown-elf-gcc"
# rev B ternary sweeps: a Ternary-Bonsai-8B slice of 8 weight rows x 2048 inputs, taken as 16 rows of
# 1024 inputs (each row's two halves, with their own FP16 scales: one per row and 128 inputs), two
# passes with different activations (made by the firmware's xorshift32)
T_ROWS, T_CHUNKS, T_GROUP, T_PASSES, T_SEED = 16, 16, 2, 2, 0x2545F491
TERNARY = True                              # this script's own runs; other callers of generate() default to False
FW_WORDS_MAX = 3584                         # 14 KiB of the 16 KiB RAM; the rest is stack


def firmware_acts(lanes: int, chunks: int, seed: int, passes: int) -> list[np.ndarray]:
    """The firmware's ternary activations: xorshift32, top byte as int8, drawn lane by lane, input by input."""
    s, out = seed, []
    for _ in range(passes):
        x = np.zeros((lanes, chunks * 64), np.int8)
        for lane in range(lanes):
            for i in range(chunks * 64):
                s ^= (s << 13) & 0xFFFFFFFF
                s ^= s >> 17
                s ^= (s << 5) & 0xFFFFFFFF
                b = s >> 24
                x[lane, i] = b - 256 if b >= 128 else b
        out.append(x)
    return out


def ternary_sweeps(first_page: int, rng: np.random.Generator) -> dict:
    """Flash placement, scales and expected FP32 results of the ternary sweeps for the current ROWS x LANES.

    The scale stage has two banks, used in turn by the row blocks. With more than two row blocks
    the first sweep takes three (banks 0, 1, 0: the firmware refills bank 0 while the sweep runs,
    and the next sweep begins on bank 1) and the second takes the rest; with two, each is a sweep
    of its own. A sweep's packed stream is cut into carousel beats of ROWS*8 bytes, GEAR of which
    make one 64-byte unpacker beat (first beat = lowest bytes), and dealt round-robin to the
    tracks in the order the carousel reads them; the last round is padded with random beats,
    which the hardware must drain without decoding."""
    z = np.load(ROOT / "memory/ternary/sample_trits_bonsai8b.npz")
    half, ngroups = T_CHUNKS * 64, T_CHUNKS // T_GROUP
    t = np.concatenate([z["trits"][:, :half], z["trits"][:, half:2 * half]]).astype(np.int8)
    sc = np.concatenate([z["scales_f16"][:, :ngroups], z["scales_f16"][:, ngroups:2 * ngroups]]).astype(np.uint16)
    assert t.shape == (T_ROWS, half) and sc.shape == (T_ROWS, ngroups), "the sample does not hold the rows the test wants"
    n_blocks, ntr, bw_bytes = T_ROWS // ROWS, NMAG + 1, ROWS * 8
    gear = 1 if bw_bytes >= 64 else 64 // bw_bytes
    assert gear * bw_bytes == 64 and T_ROWS % ROWS == 0, "ternary path needs power-of-two ROWS <= 8"
    sweeps, page, b0 = [], first_page, 0
    for nb in ([3, n_blocks - 3] if n_blocks > 3 else [1] * n_blocks):
        blks, b0 = list(range(b0, b0 + nb)), b0 + nb
        seq = np.concatenate([tp.stream_order(t[b * ROWS:(b + 1) * ROWS]) for b in blks])
        n_in = -(-seq.size // 320)
        packed = tp.pack_base3(np.concatenate([seq, np.zeros(n_in * 320 - seq.size, np.int8)]))
        car = [int.from_bytes(packed[i * bw_bytes:(i + 1) * bw_bytes].tobytes(), "little") for i in range(n_in * gear)]
        per = -(-len(car) // ntr)
        car += [int.from_bytes(rng.bytes(bw_bytes), "little") for _ in range(per * ntr - len(car))]
        npg = -(-per // PAGE_BEATS)
        sweeps.append({"blocks": len(blks), "beats": per, "pages": npg, "base": page, "padding_beats": per * ntr - n_in * gear,
                       "tracks": [car[k::ntr] for k in range(ntr)], "packed_bytes": int(packed.size)})
        page += npg
    expect = []
    for x in firmware_acts(LANES, T_CHUNKS, T_SEED, T_PASSES):
        e = []
        for b in range(n_blocks):
            blk = t[b * ROWS:(b + 1) * ROWS].astype(np.int64)
            ps = np.stack([(blk[:, 128 * g:128 * (g + 1)] @ x[:, 128 * g:128 * (g + 1)].astype(np.int64).T).reshape(-1)
                           for g in range(ngroups)])
            out = sm.block_outputs(ps, sc[b * ROWS:(b + 1) * ROWS].T, LANES)
            for r in range(ROWS):           # independent reference: the exact rational result, correctly rounded
                for lane in range(LANES):
                    exact = sum((Fraction(float(np.array([sc[b * ROWS + r, g]], np.uint16).view(np.float16)[0])) *
                                 int(ps[g, r * LANES + lane]) for g in range(ngroups)), Fraction(0))
                    assert sm.nearest_f32_exact(exact) == out[r * LANES + lane], (b, r, lane)
            e += out
        expect.append(e)
    return {"sweeps": sweeps, "end_page": page, "scales": sc, "ngroups": ngroups, "expect": expect}


def must(cmd, cwd=None):
    p = subprocess.run([str(c) for c in cmd], cwd=cwd, capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit(f"command failed: {' '.join(map(str, cmd))}\n{p.stdout[-2000:]}{p.stderr[-2000:]}")
    return p.stdout + p.stderr


def generate(d: Path, ternary: bool = False) -> dict:
    q = np.load(ROOT / "npu/tb/vectors/real_w_codes.npy")            # 16 x 576 4-bit codes, SmolLM2-135M ffn_up slice
    rng = np.random.default_rng(5)
    x = rng.integers(-128, 128, size=(LANES, q.shape[1]), dtype=np.int16).astype(np.int8)
    n_chunks, n_blocks = q.shape[1] // 64, q.shape[0] // ROWS
    tracks = track_images(q, ROWS, NMAG)
    beats = len(tracks[0])
    pages = -(-beats // PAGE_BEATS)
    # The emulated flash must hold every track: track t starts at page BASE0 + t and is `pages` long.
    # Fewer rows per step means more row blocks and a longer track, so the size follows the configuration.
    # The ternary sweeps' extents follow the bit-plane region in every track.
    global NPAGES
    tern = ternary_sweeps(BASE0 + NMAG + pages, rng) if ternary else None
    NPAGES = max(NPAGES_MIN, -(-(tern["end_page"] if tern else BASE0 + NMAG + pages) // 8) * 8)
    digits = ROWS * 16
    with open(d / "flash.hex", "w") as f:
        for t, tr in enumerate(tracks):
            img = [int.from_bytes(rng.bytes(ROWS * 8), "little") for _ in range(NPAGES * PAGE_BEATS)]
            img[(BASE0 + t) * PAGE_BEATS:(BASE0 + t) * PAGE_BEATS + beats] = tr
            for sw in (tern["sweeps"] if tern else []):
                img[sw["base"] * PAGE_BEATS:sw["base"] * PAGE_BEATS + sw["beats"]] = sw["tracks"][t]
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
    if tern:
        sw, c = tern["sweeps"], lambda v: ",".join(f"{int(a)}u" for a in v)
        h += ["#define V_TERNARY 1", f"#define V_T_SEED {T_SEED}u", f"#define V_T_PASSES {T_PASSES}u", f"#define V_T_CHUNKS {T_CHUNKS}u",
              f"#define V_T_GROUP {T_GROUP}u", f"#define V_T_NGROUPS {tern['ngroups']}u", f"#define V_T_ROWS {T_ROWS}u",
              f"#define V_T_SWEEPS {len(sw)}u",
              "static const unsigned short v_t_scales[V_T_ROWS][V_T_NGROUPS] = {" +
              ",".join("{" + c(row) + "}" for row in tern["scales"]) + "};",
              f"static const unsigned v_t_sweep_blocks[] = {{{c(s['blocks'] for s in sw)}}};",
              f"static const unsigned v_t_sweep_beats[] = {{{c(s['beats'] for s in sw)}}};",
              f"static const unsigned v_t_sweep_pages[] = {{{c(s['pages'] for s in sw)}}};",
              f"static const unsigned v_t_sweep_base[] = {{{c(s['base'] for s in sw)}}};",
              "static const unsigned v_t_expect[V_T_PASSES][V_T_ROWS * V_LANES] = {" +
              ",".join("{" + c(e) + "}" for e in tern["expect"]) + "};"]
    (d / "vectors.h").write_text("\n".join(h) + "\n")
    (d / "soc_params.vh").write_text(
        f"`define SOC_ROWS {ROWS}\n`define SOC_LANES {LANES}\n`define SOC_CHUNKS {CHUNKS}\n`define SOC_CHUNK_AW 4\n"
        f"`define SOC_LANE_AW {max(1, (LANES - 1).bit_length())}\n`define SOC_TRACKS {NMAG + 1}\n`define SOC_PAGE_BEATS {PAGE_BEATS}\n`define SOC_NPAGES {NPAGES}\n"
        f"`define SOC_TERNARY {1 if tern else 0}\n")
    fw = ROOT / "soc/firmware"
    must([CC, "-march=rv32im", "-mabi=ilp32", "-O2", "-ffreestanding", "-nostdlib", "-nostartfiles", "-fno-builtin", "-Wall", "-Wextra",
          "-Werror", f"-I{d}", f"-I{ROOT / 'drivers/include'}", "-T", fw / "link.ld", "-o", d / "firmware.elf", fw / "start.S", fw / "main.c"])
    must(["riscv64-unknown-elf-objcopy", "-O", "binary", d / "firmware.elf", d / "firmware.bin"])
    blob = (d / "firmware.bin").read_bytes()
    blob += b"\0" * (-len(blob) % 4)
    words = [int.from_bytes(blob[i:i + 4], "little") for i in range(0, len(blob), 4)]
    assert len(words) <= FW_WORDS_MAX, f"firmware is {len(words)} words; the RAM leaves room for {FW_WORDS_MAX} beside the stack"
    (d / "firmware.hex").write_text("\n".join(f"{w:08x}" for w in words + [0] * (4096 - len(words))) + "\n")
    return {"weights": "SmolLM2-135M ffn_up slice, 16 x 576, 4-bit sign-magnitude", "rows": ROWS, "lanes": LANES, "tracks": NMAG + 1,
            "row_blocks": n_blocks, "chunks": n_chunks, "pages_per_track": pages, "flash_pages_per_track": NPAGES,
            "firmware_bytes": len(blob),
            **({"ternary": {"weights": "Ternary-Bonsai-8B slice, 8 weight rows x 2048 inputs taken as 16 rows of 1024, one FP16 scale "
                                       "per row and 128 inputs, packed 5 trits per byte",
                            "row_blocks": T_ROWS // ROWS, "sweeps_per_pass": len(tern["sweeps"]), "passes": T_PASSES,
                            "row_blocks_per_sweep": [s["blocks"] for s in tern["sweeps"]],
                            "packed_bytes_per_pass": sum(s["packed_bytes"] for s in tern["sweeps"]),
                            "carousel_beats_per_track": [s["beats"] for s in tern["sweeps"]],
                            "padding_beats": [s["padding_beats"] for s in tern["sweeps"]],
                            "first_page": tern["sweeps"][0]["base"], "flash_pages": NPAGES}} if tern else {})}


# Planted bugs in the ternary path, the row-block gate and the abort (default 4 x 2 build, where the
# gearbox joins two carousel beats and the first ternary sweep has three row blocks). Each must make
# the firmware report a failure.
RTL_MUTANTS = [
    ("strata_periph.v", "assign u_in_data   = {s_data, gbuf};", "assign u_in_data   = {gbuf, s_data};"),       # beat order
    ("strata_periph.v", ".sc_bank(sc_bank)", ".sc_bank(1'b0)"),                                                   # scale bank select
    ("strata_periph.v", ".cfg_group_chunks(tmode ? grp_chunks : 8'd0)", ".cfg_group_chunks(8'd0)"),             # no group mode
    ("strata_periph.v", "wire [RES_AW-1:0]  w_row = tmode ? zrow : (res_wp >> MB);",
     "wire [RES_AW-1:0]  w_row = tmode ? (zrow >> 1) : (res_wp >> MB);"),                                       # result rows
    ("strata_periph.v", "assign gate_hold = tmode && !in_block && !sc_token[in_bank];", "assign gate_hold = 1'b0;"),   # no row-block gate
    ("strata_periph.v", "if (!in_block) sc_token[in_bank] <= 1'b0;", ""),                                        # a publish is good for ever
    ("strata_periph.v", "if (t_op == 2'd3) in_bank <= ~in_bank;", ""),                                           # the gate never changes bank
    ("strata_periph.v", "if (|(sc_busy_q & ~t_sc_busy)) bank_evt <= 1'b1;", ""),                                 # no bank-free event
    ("strata_periph.v", "if (addr[7:0] == 8'h00 && !abort_busy && !sweep_run) begin",
     "if (addr[7:0] == 8'h00 && !abort_busy) begin"),                                                             # a start restarts a running sweep
    ("strata_periph.v", "else        begin dp_rst_n <= !(car_abort || car_aborting);", "else        begin dp_rst_n <= 1'b1;"),   # abort leaves the engine as it was
    ("strata_periph.v", "cap_left <= 8'd0; res_blocks <= 16'd0; res_wp <= {RES_AW{1'b0}}; zrow <= {RES_AW{1'b0}};",
     "cap_left <= 8'd0; res_wp <= {RES_AW{1'b0}}; zrow <= {RES_AW{1'b0}};"),                                      # abort keeps the result count
    ("strata_periph.v", "car_done_sticky <= 1'b0; sweep_run <= 1'b0; sweep_evt <= 1'b0; bank_evt <= 1'b0;",
     "car_done_sticky <= 1'b0; sweep_evt <= 1'b0; bank_evt <= 1'b0;"),                                            # abort leaves the sweep "running"
    ("strata_carousel.v", "else if (busy && abort) begin", "else if (1'b0) begin"),                               # the carousel ignores abort
]


def mutations(d: Path, info: dict) -> list[dict]:
    """RTL mutants in Icarus, then two corrupted flash images on the built Verilator model."""
    res = simlib.mutation_check("tb_proto_soc", [ROOT / "soc/tb/tb_proto_soc.v"], RTL, d, RTL_MUTANTS, jobs=len(os.sched_getaffinity(0)))
    lines = (d / "flash.hex").read_text().split()
    first = info["ternary"]["first_page"] * PAGE_BEATS            # track 0, first ternary beat
    w = int(lines[first], 16)
    for name, byte in (("a valid code word changed to another", ((w & 0xFF) + 1) % 243),
                       ("a byte that is not a base-3 code word", 247)):
        m = d / f"flash_mutant_{byte}"
        m.mkdir(exist_ok=True)
        bad = list(lines)
        bad[first] = f"{(w & ~0xFF) | byte:0{ROWS * 16}x}"
        (m / "flash.hex").write_text("\n".join(bad) + "\n")
        shutil.copy(d / "firmware.hex", m / "firmware.hex")
        out = subprocess.run([str(d / "obj/sim")], cwd=m, capture_output=True, text=True, timeout=600).stdout
        v = re.search(r"TB_RESULT (\w+)", out)
        res.append({"file": "flash.hex", "from": f"byte 0 of the first ternary beat ({w & 0xFF})", "to": f"{byte}: {name}",
                    "tb_result": v.group(1) if v else "ERROR", "killed": not v or v.group(1) != "PASS",
                    "detail": " | ".join(l for l in out.splitlines() if l.startswith(("ternary pass", "scale stage")))})
    return res


PNR_TIMEOUT = 5400
ROUTER = "router1"                          # nextpnr router; router2 is much faster on the larger arrays


def fpga(d: Path, ternary: bool) -> dict:
    f = d / "fpga"
    f.mkdir(exist_ok=True)
    for name in ("firmware.hex", "flash.hex"):
        shutil.copy(d / name, f / name)
    (f / "top.v").write_text(
        "module top(input wire clk, input wire rst_n, output wire uart_txd, output wire done, output wire pass);\n"
        f"  strata_proto_soc #(.ROWS({ROWS}), .LANES({LANES}), .CHUNKS({CHUNKS}), .CHUNK_AW(4), .LANE_AW({max(1, (LANES - 1).bit_length())}), .TRACKS({NMAG + 1}),\n"
        f"    .PAGE_BEATS({PAGE_BEATS}), .NPAGES({NPAGES}), .TERNARY({1 if ternary else 0})) u (.clk(clk), .rst_n(rst_n), .uart_txd(uart_txd),\n"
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
    util = {k.strip(): f"{a}/{b}" for k, a, b in re.findall(r"Info:\s+(Total LUT4s|Total DFFs|DP16KD|TRELLIS_COMB|MULT18X18D):\s+(\d+)/\s*(\d+)", log)}
    if timed_out:
        return {"status": f"place-and-route did not finish within {PNR_TIMEOUT} s and was stopped", "device": dev, "router": ROUTER,
                "ternary_path": ternary, "synthesis_cells": synth, "utilisation": util}
    if rc != 0:
        return {"status": "place-and-route failed", "device": dev, "router": ROUTER, "ternary_path": ternary, "synthesis_cells": synth, "utilisation": util,
                "detail": [l for l in log.splitlines() if l.startswith("ERROR")][:2]}
    fmax = re.findall(r"Max frequency for clock\s+'[^']+': ([0-9.]+) MHz", log)
    return {"status": "placed and routed (no bitstream loaded on hardware)", "device": dev, "router": ROUTER, "ternary_path": ternary, "synthesis_cells": synth,
            "fmax_mhz": float(fmax[-1]) if fmax else None, "target_mhz": 25.0, "utilisation": util}


def main() -> None:
    global ROWS, LANES, PNR_TIMEOUT, ROUTER, TERNARY
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/prototype_soc.json"))
    ap.add_argument("--build", default=str(ROOT / "build/soc"))
    ap.add_argument("--fpga", action="store_true")
    ap.add_argument("--rows", type=int, default=ROWS, help="NPU rows computed per sweep step")
    ap.add_argument("--lanes", type=int, default=LANES, help="NPU lanes (independent activation vectors)")
    ap.add_argument("--pnr-timeout", type=int, default=PNR_TIMEOUT, help="seconds allowed for place-and-route")
    ap.add_argument("--router", default=ROUTER, choices=["router1", "router2"], help="nextpnr routing algorithm")
    ap.add_argument("--no-other-configs", action="store_true", help="simulate only the requested rows x lanes")
    ap.add_argument("--no-ternary", action="store_true", help="build without the rev B ternary path (TERNARY = 0)")
    ap.add_argument("--no-mutations", action="store_true", help="skip the planted-bug checks of the ternary path")
    args = ap.parse_args()
    ROWS, LANES, PNR_TIMEOUT, ROUTER = args.rows, args.lanes, args.pnr_timeout, args.router
    TERNARY = not args.no_ternary
    d = Path(args.build).resolve()
    d.mkdir(parents=True, exist_ok=True)
    info = generate(d, TERNARY)
    sims = simlib.run_two_sims("tb_proto_soc", [ROOT / "soc/tb/tb_proto_soc.v", *RTL], d)
    for name, s in sims.items():
        print(f"{name:10s} {s['result']} {s['detail'][:100]} ({s['seconds']} s)")
    console = subprocess.run(["./obj/sim"], cwd=d, capture_output=True, text=True).stdout
    print(console)
    res = {"all_pass": simlib.both_pass(sims), **info, "simulators": sims,
           "firmware_console": [l for l in console.splitlines() if l and not l.startswith(("TB_RESULT", "- "))]}
    if TERNARY and not args.fpga and not args.no_mutations and (ROWS, LANES) == (4, 2):
        res["mutations"] = mutations(d, info)
        killed = sum(m["killed"] for m in res["mutations"])
        print(f"planted bugs caught: {killed}/{len(res['mutations'])}")
        for m in res["mutations"]:
            what = m["to"][:70] if m["to"] else "removed: " + m["from"][:60]
            print(f"  {'caught' if m['killed'] else 'MISSED'}: {m['file']}: {what}")
        res["all_pass"] = res["all_pass"] and killed == len(res["mutations"])
    if not args.fpga and not args.no_other_configs:
        # the same firmware and RTL at other array sizes, so the parameterisation is tested and not only the default
        res["other_configurations"] = []
        for r, l in OTHER_CONFIGS:
            ROWS, LANES = r, l
            sub = d / f"cfg_{r}x{l}"
            sub.mkdir(exist_ok=True)
            i2 = generate(sub, TERNARY)
            s2 = simlib.run_two_sims("tb_proto_soc", [ROOT / "soc/tb/tb_proto_soc.v", *RTL], sub)
            ok = simlib.both_pass(s2)
            print(f"rows={r} lanes={l}: " + "  ".join(f"{n}={v['result']}" for n, v in s2.items()))
            res["other_configurations"].append({"rows": r, "lanes": l, "pass": ok, "row_blocks": i2["row_blocks"],
                                                "pages_per_track": i2["pages_per_track"],
                                                "simulators": {n: {"result": v["result"], "detail": v["detail"][:120]} for n, v in s2.items()}})
            res["all_pass"] = res["all_pass"] and ok
        ROWS, LANES = args.rows, args.lanes
    if args.fpga:
        res["fpga"] = fpga(d, TERNARY)
        print("FPGA:", json.dumps(res["fpga"]))
    Path(args.out).write_text(json.dumps(res, indent=2))
    print("ALL PASS" if res["all_pass"] else "FAILURES PRESENT", "->", args.out)
    sys.exit(0 if res["all_pass"] else 1)


if __name__ == "__main__":
    main()
