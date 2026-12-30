#!/usr/bin/env python3
"""Boot Linux in QEMU through the Strata verified-boot chain.

  mask ROM  --verifies-->  second-stage loader (the same verifier, rebuilt)  --verifies-->
  one signed image holding OpenSBI, the device tree, the kernel and the initial RAM disk

The kernel, busybox and OpenSBI are unmodified Ubuntu packages (not vendored here; pass the
three .deb files, whose SHA-256 values are pinned below). The machine is QEMU's `virt` with the
RISC-V Advanced Interrupt Architecture (APLIC + IMSIC), the interrupt scheme the S1 uses, and
8 harts. This shows the boot chain and software stack work on an emulated RISC-V platform; it
says nothing about the S1's own peripherals, which have no models or drivers yet.

Usage: boot_linux.py --kernel-deb K.deb --busybox-deb B.deb --opensbi-deb O.deb [--out results.json]
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import struct
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
FW = HERE.parent
ROOT = FW.parent
sys.path.insert(0, str(FW / "tools"))
import lms  # noqa: E402
import mkimage  # noqa: E402
from run_tests import CC, CFLAGS, must  # noqa: E402

PINNED = {"kernel": ("linux-image-6.17.0-38-generic_6.17.0-38.38.1~24.04.1_riscv64.deb", "49a41896fc982b3c487b096e7de6933c942bbfb692ff0d48f7855bd3324a2704"),
          "busybox": ("busybox-static_1.36.1-6ubuntu3.1_riscv64.deb", "71cc910853f67ee183fa3c188583a39bee5df4dbfe31bd0bd6958458f0d73990"),
          "opensbi": ("opensbi_1.7-1~24.04.1_all.deb", "0d4d6b0f49ef244b754d17c562f4ef1432459fa8a984e74b5485e9a00a621f07")}
MACHINE = ["-machine", "virt,aia=aplic-imsic", "-cpu", "max", "-smp", "8", "-m", "2G"]
SBL_ADDR, STAGE3_SLOT, BASE, MAILBOX = 0x80400000, 0x90000000, 0x81000000, 0x80100000
OPENSBI_ADDR, KERNEL_ADDR = BASE + 0x200000, BASE + 0x400000
CMDLINE = "earlycon=sbi console=ttyS0 rdinit=/init"


def cpio(entries) -> bytes:
    out = b""
    for ino, (name, mode, data, rdev) in enumerate(entries + [("TRAILER!!!", 0, b"", (0, 0))], 1):
        n = name.encode() + b"\0"
        out += ("070701" + "".join(f"{v:08X}" for v in (ino, mode, 0, 0, 1, 0, len(data), 0, 0, rdev[0], rdev[1], len(n), 0))).encode() + n
        out += b"\0" * (-len(out) % 4) + data
        out += b"\0" * (-len(out) % 4)
    return out


def kernel_image(vmlinuz: bytes) -> bytes:
    if vmlinuz[4:8] == b"zimg":                              # EFI zboot container: payload offset, size, compression name
        off, size = struct.unpack_from("<II", vmlinuz, 8)
        kind = vmlinuz[0x18:0x38].split(b"\0")[0].decode()
        blob = vmlinuz[off:off + size]
        if kind == "gzip":
            img = gzip.decompress(blob)
        elif kind == "zstd":
            import zstandard
            img = zstandard.ZstdDecompressor().decompressobj().decompress(blob)
        else:
            raise SystemExit(f"unsupported kernel compression {kind}")
    elif vmlinuz[:2] == b"\x1f\x8b":
        img = gzip.decompress(vmlinuz)
    else:
        img = vmlinuz
    if img[0x38:0x3C] != b"RSC\x05":
        raise SystemExit("not a RISC-V kernel Image")
    return img


def run(b: Path, stage3: Path, timeout=900):
    t0 = time.time()
    try:
        p = subprocess.run(["qemu-system-riscv64", *MACHINE, "-nographic", "-monitor", "none", "-bios", str(b / "bootrom.elf"),
                            "-device", f"loader,file={b / 'stage2.img'},addr=0x80200000",
                            "-device", f"loader,file={stage3},addr={STAGE3_SLOT:#x}"], capture_output=True, timeout=timeout)
        return p.returncode, p.stdout.decode(errors="replace"), time.time() - t0
    except subprocess.TimeoutExpired as e:
        return -1, (e.stdout or b"").decode(errors="replace") + "\n[timeout]", time.time() - t0


def main() -> None:
    ap = argparse.ArgumentParser()
    for k in PINNED:
        ap.add_argument(f"--{k}-deb", required=True)
    ap.add_argument("--out", default=str(ROOT / "verification/results/linux_boot.json"))
    ap.add_argument("--build", default=str(ROOT / "build/linux_boot"))
    a = ap.parse_args()
    b = Path(a.build)
    b.mkdir(parents=True, exist_ok=True)
    ex = {}
    for k, (name, digest) in PINNED.items():
        deb = Path(getattr(a, f"{k}_deb"))
        got = hashlib.sha256(deb.read_bytes()).hexdigest()
        if got != digest:
            raise SystemExit(f"{deb.name}: SHA-256 {got} is not the pinned {digest}")
        ex[k] = b / "extract" / k                             # each untrusted archive is unpacked into its own directory
        if not ex[k].exists():
            ex[k].mkdir(parents=True)
            must(["dpkg-deb", "-x", deb, ex[k]])

    # ---- the two verifier stages
    key = lms.keygen(seed=hashlib.sha256(b"strata linux boot demo key").digest(), ident=b"STRATA-TEST-ROOT")
    pub = bytes.fromhex(key["hss_public_key"])
    rows = ",\n    ".join(", ".join(f"0x{x:02x}" for x in pub[i:i + 12]) for i in range(0, len(pub), 12))
    (b / "rootkey.h").write_text(f"static const unsigned char ROOT_HSS_PUBLIC_KEY[{len(pub)}] = {{\n    {rows}\n}};\n")
    src = [FW / "bootrom/start.S", FW / "bootrom/boot.c", FW / "bootrom/lms.c", FW / "bootrom/sha256.c"]
    must([CC, *CFLAGS, f"-I{b}", "-T", FW / "bootrom/link.ld", "-o", b / "bootrom.elf", *src])
    must([CC, *CFLAGS, f"-I{b}", '-DSTAGE_TAG="SBL"', f"-DIMAGE_SLOT_ADDR={STAGE3_SLOT:#x}UL", "-DIMAGE_SLOT_MAX=0x08000000UL",
          f"-DLOAD_WINDOW_LO={BASE:#x}UL", "-DLOAD_WINDOW_HI=0x8F000000UL", "-DMIN_IMAGE_VERSION=1u", f"-Wl,--defsym=_base={SBL_ADDR:#x}",
          "-T", FW / "bootrom/link.ld", "-o", b / "sbl.elf", *src])
    must(["riscv64-unknown-elf-objcopy", "-O", "binary", b / "sbl.elf", b / "sbl.bin"])
    (b / "stage2.img").write_bytes(mkimage.build_image(key, (b / "sbl.bin").read_bytes(), 3, SBL_ADDR, SBL_ADDR))

    # ---- the Linux boot image
    image = kernel_image(next((ex["kernel"] / "boot").glob("vmlinuz-*")).read_bytes())
    mem_size = struct.unpack_from("<Q", image, 16)[0]
    opensbi = next(ex["opensbi"].rglob("riscv64-linux-gnu/opensbi/generic/fw_dynamic.bin")).read_bytes()
    busybox = next(p for p in ex["busybox"].rglob("busybox") if p.is_file()).read_bytes()
    initrd = gzip.compress(cpio([("bin", 0o040755, b"", (0, 0)), ("dev", 0o040755, b"", (0, 0)), ("dev/console", 0o020600, b"", (5, 1)),
                                 ("bin/busybox", 0o100755, busybox, (0, 0)), ("init", 0o100755, (FW / "linux/init").read_bytes(), (0, 0))]), 6)
    dtb_addr = (KERNEL_ADDR + max(mem_size, len(image)) + 0x1FFFFF) & ~0x1FFFFF
    initrd_addr = dtb_addr + 0x100000
    must(["qemu-system-riscv64", *MACHINE[:1], MACHINE[1] + f",dumpdtb={b / 'virt.dtb'}", *MACHINE[2:], "-nographic", "-monitor", "none"])
    must(["fdtput", "-t", "s", b / "virt.dtb", "/chosen", "bootargs", CMDLINE])
    for prop, v in (("linux,initrd-start", initrd_addr), ("linux,initrd-end", initrd_addr + len(initrd))):
        must(["fdtput", "-t", "x", b / "virt.dtb", "/chosen", prop, f"{v >> 32:#x}", f"{v & 0xFFFFFFFF:#x}"])
    must(["dtc", "-q", "-I", "dtb", "-O", "dtb", "-p", "16384", "-o", b / "boot.dtb", b / "virt.dtb"])
    dtb = (b / "boot.dtb").read_bytes()
    must([CC, *CFLAGS, f"-DDTB_ADDR={dtb_addr:#x}", f"-DOPENSBI_ADDR={OPENSBI_ADDR:#x}", f"-DKERNEL_ADDR={KERNEL_ADDR:#x}",
          f"-DMAILBOX_ADDR={MAILBOX:#x}", f"-Wl,-Ttext={BASE:#x}", "-o", b / "tramp.elf", FW / "linux/trampoline.S"])
    must(["riscv64-unknown-elf-objcopy", "-O", "binary", b / "tramp.elf", b / "tramp.bin"])
    payload = bytearray(initrd_addr + len(initrd) - BASE)
    for addr, blob in ((BASE, (b / "tramp.bin").read_bytes()), (OPENSBI_ADDR, opensbi), (KERNEL_ADDR, image), (dtb_addr, dtb), (initrd_addr, initrd)):
        payload[addr - BASE:addr - BASE + len(blob)] = blob
    stage3 = mkimage.build_image(key, bytes(payload), 1, BASE, BASE)
    (b / "stage3.img").write_bytes(stage3)

    rc, out, secs = run(b, b / "stage3.img")
    (b / "console.log").write_text(out)
    lines = [l.rstrip() for l in out.splitlines()]
    pick = lambda *keys: [l for l in lines if any(k in l for k in keys)]
    checks = {"ROM accepts the second-stage loader": "ROM: signature valid" in out and "ROM: payload hash valid" in out,
              "second-stage loader accepts the Linux image": "SBL: signature valid" in out and "SBL: payload hash valid" in out,
              "OpenSBI starts": "OpenSBI v" in out,
              "kernel starts": "Linux version" in out,
              "userspace reached": "STRATA-LINUX: userspace reached" in out,
              "8 harts online": "STRATA-LINUX: harts online 8" in out,
              "clean power-off": rc == 0 and "STRATA-LINUX: done" in out}

    bad = bytearray(stage3)
    bad[len(stage3) - len(payload) + (KERNEL_ADDR - BASE) + 0x100000] ^= 0x01          # one bit, 1 MB into the kernel
    (b / "stage3_bad.img").write_bytes(bad)
    rc2, out2, secs2 = run(b, b / "stage3_bad.img", timeout=300)
    checks["one flipped kernel bit: loader refuses, kernel never starts"] = ("SBL: REFUSED - payload hash does not match" in out2
                                                                              and "Linux version" not in out2 and "OpenSBI v" not in out2)
    res = {"all_pass": all(checks.values()), "checks": checks,
           "machine": " ".join(MACHINE), "qemu": must(["qemu-system-riscv64", "--version"]).stdout.splitlines()[0],
           "packages": {k: v[0] for k, v in PINNED.items()}, "kernel_command_line": CMDLINE,
           "sizes_bytes": {"second_stage_loader": len((b / "sbl.bin").read_bytes()), "opensbi": len(opensbi), "kernel_image": len(image),
                           "kernel_memory": mem_size, "device_tree": len(dtb), "initial_ram_disk": len(initrd), "signed_image": len(stage3)},
           "seconds_to_power_off_emulated_host": round(secs, 1), "exit_code": rc,
           "console_excerpt": pick("ROM:", "SBL:", "OpenSBI v", "Platform Name", "Boot HART ISA", "Linux version", "riscv: ISA", "SBI specification",
                                   "smp: Brought up", "riscv-imsic", "riscv-aplic", "STRATA-LINUX")[:40],
           "tamper_console_excerpt": [l.rstrip() for l in out2.splitlines() if "SBL:" in l or "ROM:" in l]}
    Path(a.out).write_text(json.dumps(res, indent=2) + "\n")
    for k, v in checks.items():
        print(f"[{'PASS' if v else 'FAIL'}] {k}")
    print("\n".join(res["console_excerpt"]))
    print(f"{'ALL PASS' if res['all_pass'] else 'FAILURES PRESENT'} ({secs:.0f} s) -> {a.out}")
    sys.exit(0 if res["all_pass"] else 1)


if __name__ == "__main__":
    main()
