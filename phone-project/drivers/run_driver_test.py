#!/usr/bin/env python3
"""Test the Linux driver (drivers/linux/strata_wp.c) against the RTL it drives.

   Linux 6.17 (RV64) in QEMU                         a second process
   ┌────────────────────────────────┐                ┌─────────────────────────────┐
   │ /init = drivers/test/wp_test.c │                │ rtl_server: Verilator build │
   │   ioctl / pread                │                │ of soc/rtl/strata_periph.v  │
   │ strata_wp.ko                   │  UNIX socket   │ (flash image, carousel,     │
   │   readl / writel / interrupt ──┼── strata-cosim ┼─ Lamina engine, results)    │
   └────────────────────────────────┘   QEMU device  └─────────────────────────────┘

The flash image and the expected results come from the Python golden model, as in the
prototype SoC test (soc/run_proto.py). Needs a kernel tree built with
drivers/cosim/build_kernel.sh and a QEMU built with drivers/cosim/build_qemu.sh.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "soc"))
import run_proto  # noqa: E402

RTL = ["soc/rtl/strata_periph.v", "soc/rtl/flash_emulator.v", "memory/rtl/strata_fifo.v", "memory/rtl/strata_carousel.v",
       "npu/rtl/lamina_dot64.sv", "npu/rtl/lamina_gemv.sv", "memory/rtl/strata_trit_unpack.v", "npu/rtl/lamina_scale.v"]
CROSS = "riscv64-linux-gnu-"
# Faults planted in a copy of the driver, one at a time, to check that the test notices.
MUTATIONS = [
    ("the scale register is not set when low planes are skipped",
     "wp_wr(wp, WP_NPU + NPU_TRUNC, nmag - s->planes);", "wp_wr(wp, WP_NPU + NPU_TRUNC, 0);"),
    ("activation words are written to the wrong positions",
     "a->lane << 16 | (i / 64) << 8 | (i % 64) / 4);", "a->lane << 16 | (i / 64) << 8 | ((i % 64) / 4 ^ 1));"),
    ("the completion interrupt is never enabled",
     "wp_wr(wp, WP_SYS + SYS_IRQ_EN, irqs);", "wp_wr(wp, WP_SYS + SYS_IRQ_EN, irqs & ~SYS_IRQ_SWEEP);"),
    ("results are read one word off",
     "RESULT_WORD(first + i)", "RESULT_WORD(first + i + 1)"),
    ("scrub acknowledgements go to the wrong tracks",
     "wp_wr(wp, WP_CAR + CAR_SCRUB, s->ack_mask);", "wp_wr(wp, WP_CAR + CAR_SCRUB, s->ack_mask >> 1);"),
    # rev B ternary sweeps
    ("ternary: the scale banks are not alternated between row blocks",
     "strata_wp_load_scales(wp, sc + b * rows * groups, groups, (wp->scale_bank + b) & 1);",
     "strata_wp_load_scales(wp, sc + b * rows * groups, groups, wp->scale_bank);"),
    ("ternary: the bank order is not carried from one sweep to the next",
     "wp->scale_bank = (wp->scale_bank + t->blocks) & 1;", ""),
    ("ternary: neighbouring rows' scales are swapped",
     "wp_wr(wp, WP_NPU + NPU_SCALE_DATA(k), w);", "wp_wr(wp, WP_NPU + NPU_SCALE_DATA(k), w >> 16 | w << 16);"),
    ("ternary: the engine is left in ternary mode for bit-plane sweeps",
     "wp_wr(wp, WP_NPU + NPU_MODE, 0);", ""),
    ("ternary: bit-plane sweeps do not restore the carousel's layer registers",
     "strata_wp_program_layer(wp);", ""),
    # sweeps of more row blocks than scale banks
    ("refill: the bank-free interrupt is not enabled",
     "t->blocks > 2 ? SYS_IRQ_SWEEP | SYS_IRQ_BANK : SYS_IRQ_SWEEP", "SYS_IRQ_SWEEP"),
    ("refill: the driver does not wait for the bank to be free",
     "ret = strata_wp_wait_bank(wp, bank, deadline);", "ret = 0;"),
    ("refill: the third row block's scales go to the other bank",
     "bank = (wp->scale_bank + b) & 1;        /* the one block b - 2 took */", "bank = (wp->scale_bank + b + 1) & 1;"),
    # recovery
    ("recovery: a sweep given up on is not aborted",
     "	if (wp->can_abort)\n		strata_wp_abort(wp);\n	return ret;", "	return ret;"),
    ("recovery: the driver keeps its bank order after an abort",
     "	wp->scale_bank = 0;\n	wp->valid_words = 0;\n	wp->aborts++;", "	wp->valid_words = 0;\n	wp->aborts++;"),
    ("recovery: scale errors are left in the hardware",
     "strata_wp_abort(wp);           /* the error flags stay set until the scale stage is reset */", ""),
    ("recovery: the hardware is not reset when the driver binds",
     "if (wp->can_abort) {                            /* a known state, whatever used the block before */", "if (0) {"),
]


def sh(cmd, **kw) -> str:
    p = subprocess.run([str(c) for c in cmd], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, **kw)
    if p.returncode:
        print(p.stdout[-3000:])
        raise SystemExit(f"failed: {' '.join(str(c) for c in cmd)[:200]}")
    return p.stdout


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--linux", required=True, help="kernel tree built by drivers/cosim/build_kernel.sh")
    ap.add_argument("--qemu", required=True, help="qemu-system-riscv64 built by drivers/cosim/build_qemu.sh")
    ap.add_argument("--work", default=str(ROOT / "build/driver"))
    ap.add_argument("--out", default=str(ROOT / "verification/results/linux_driver.json"))
    ap.add_argument("--timeout", type=int, default=180)
    ap.add_argument("--no-mutations", action="store_true")
    a = ap.parse_args()
    linux, qemu, work = Path(a.linux).resolve(), Path(a.qemu).resolve(), Path(a.work).resolve()
    work.mkdir(parents=True, exist_ok=True)

    info = run_proto.generate(work, ternary=True)         # flash.hex, vectors.h, soc_params.vh, with the ternary sweeps

    # 1. the RTL server
    sh(["verilator", "--cc", "--exe", "--build", "-O2", "-Wno-fatal", "--top-module", "cosim_top", f"-I{work}",
        "--Mdir", work / "obj", "-o", "rtl_server", "-CFLAGS", "-O2",
        HERE / "cosim/cosim_top.v", *[ROOT / r for r in RTL], HERE / "cosim/rtl_server.cpp"], cwd=work)

    # 2. the test program, static
    sh([CROSS + "gcc", "-static", "-O2", "-Wall", "-Wextra", "-Werror", f"-I{work}", f"-I{HERE / 'include'}",
        "-o", work / "init", HERE / "test/wp_test.c"])

    def build_and_boot(tag: str, source: str):
        """Build the module from `source`, pack it with the test program, boot it against the RTL."""
        mod = work / f"module_{tag}"
        mod.mkdir(exist_ok=True)
        (mod / "strata_wp.c").write_text(source)
        shutil.copy(HERE / "linux/Kbuild", mod / "Kbuild")
        out = sh(["make", "-C", linux, f"M={mod}", "ARCH=riscv", f"CROSS_COMPILE={CROSS}", f"STRATA_INC={HERE / 'include'}", "W=1", "modules"])
        (work / "initramfs.list").write_text(
            f"dir /dev 755 0 0\nnod /dev/console 600 0 0 c 5 1\nfile /init {work / 'init'} 755 0 0\n"
            f"file /strata_wp.ko {mod / 'strata_wp.ko'} 644 0 0\n")
        with open(work / "initramfs.cpio", "wb") as f:
            subprocess.run([str(linux / "usr/gen_init_cpio"), str(work / "initramfs.list")], stdout=f, check=True)
        sock = work / "rtl.sock"
        server = subprocess.Popen([str(work / "obj/rtl_server"), str(sock)], cwd=work, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        for _ in range(100):
            if sock.exists():
                break
            time.sleep(0.05)
        t0 = time.time()
        cmd = [str(qemu), "-L", str(qemu.parent / "pc-bios"), "-machine", "virt", "-cpu", "rv64", "-smp", "1", "-m", "256M",
               "-nographic", "-no-reboot", "-kernel", str(linux / "arch/riscv/boot/Image"), "-initrd", str(work / "initramfs.cpio"),
               "-append", "console=ttyS0 panic=-1", "-chardev", f"socket,id=strata,path={sock}"]
        try:
            q = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=a.timeout, stdin=subprocess.DEVNULL)
            console, rc = q.stdout, q.returncode
        except subprocess.TimeoutExpired as e:
            console, rc = (e.stdout or b"").decode(errors="replace") if isinstance(e.stdout, bytes) else (e.stdout or ""), -1
        try:
            stats = json.loads(server.communicate(timeout=10)[0].strip().splitlines()[-1])
        except Exception:
            server.kill()
            stats = {}
        (work / f"console_{tag}.log").write_text(console)
        checks = [{"result": m.group(1), "what": m.group(2).strip()} for m in re.finditer(r"^  (ok|FAIL)\s+(.*)$", console, re.M)]
        ok = rc == 0 and "DRIVER TEST PASS" in console and bool(checks) and all(c["result"] == "ok" for c in checks)
        return ok, checks, console, rc, stats, [l for l in out.splitlines() if "warning:" in l], round(time.time() - t0, 1)

    driver_src = (HERE / "linux/strata_wp.c").read_text()
    ok, checks, console, rc, stats, warnings, secs = build_and_boot("real", driver_src)

    # 3. the same test against drivers with one fault planted each: every one must fail
    planted = []
    if not a.no_mutations:
        for what, old, new in MUTATIONS:
            assert driver_src.count(old) == 1, old
            m_ok, m_checks, *_ = build_and_boot("mutant", driver_src.replace(old, new))
            planted.append({"fault": what, "caught": not m_ok, "failing_checks": [c["what"] for c in m_checks if c["result"] != "ok"]})
            print(f"planted fault ({what}): {'caught' if not m_ok else 'NOT CAUGHT'}")
        ok = ok and all(m["caught"] for m in planted)

    ver = re.search(r"Linux version (\S+)", console)
    probe = re.search(r"strata-wp \S+: (.*)", console)
    res = {
        "what": "Linux driver strata_wp.ko running in QEMU against a Verilator build of soc/rtl/strata_periph.v",
        "note": "Co-simulation: real kernel, real driver, real RTL; the processor and the bus between them are QEMU's. No hardware.",
        "linux": ver.group(1) if ver else None,
        "qemu": sh([qemu, "--version"]).splitlines()[0],
        "verilator": sh(["verilator", "--version"]).strip(),
        "configuration": info,
        "module_build_warnings": warnings,
        "driver_probe_message": probe.group(1) if probe else None,
        "checks": checks,
        "planted_faults": planted,
        "rtl_server": stats,
        "qemu_exit": rc, "seconds": secs,
        "all_pass": bool(ok),
    }
    Path(a.out).write_text(json.dumps(res, indent=2) + "\n")
    print("\n".join(l for l in console.splitlines() if l.startswith("  ") or "DRIVER TEST" in l or "strata" in l.lower()))
    print(json.dumps(stats))
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", a.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
