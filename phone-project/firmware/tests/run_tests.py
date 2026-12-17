#!/usr/bin/env python3
"""Secure-boot test suite.

 1. Python reference verifier against the RFC 8554 Appendix F vectors.
 2. The ROM's C verifier, compiled for the host, against the same vectors,
    tampered copies, and a signature made by our own signer.
 3. The real ROM image (RV64) in QEMU `virt`: a correctly signed image must
    boot its payload; a modified payload, a modified signature, an image signed
    with another key, a rolled-back version and a bad load address must all be
    refused before any payload code runs.

Usage: run_tests.py [--out verification/results/secure_boot.json]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FW = HERE.parent
ROOT = FW.parent
sys.path.insert(0, str(FW / "tools"))
import lms  # noqa: E402
import mkimage  # noqa: E402

CC = "riscv64-unknown-elf-gcc"
CFLAGS = ["-march=rv64imac_zicsr", "-mabi=lp64", "-mcmodel=medany", "-O2", "-ffreestanding", "-nostdlib", "-nostartfiles",
          "-fno-builtin", "-Wall", "-Wextra", "-Werror"]


def sh(cmd, **kw):
    return subprocess.run([str(c) for c in cmd], capture_output=True, text=True, **kw)


def must(cmd, **kw):
    p = sh(cmd, **kw)
    if p.returncode != 0:
        raise SystemExit(f"command failed: {' '.join(map(str, cmd))}\n{p.stdout}{p.stderr}")
    return p


def qemu(rom: Path, image: Path) -> tuple[int, str]:
    try:
        p = sh(["qemu-system-riscv64", "-machine", "virt", "-cpu", "rv64", "-m", "256M", "-nographic", "-monitor", "none",
                "-bios", rom, "-device", f"loader,file={image},addr=0x80200000"], timeout=120)
        return p.returncode, p.stdout
    except subprocess.TimeoutExpired as e:
        return -1, (e.stdout or b"").decode(errors="replace") + "\n[timeout]"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/secure_boot.json"))
    ap.add_argument("--build", default=str(ROOT / "build/firmware"))
    args = ap.parse_args()
    b = Path(args.build)
    b.mkdir(parents=True, exist_ok=True)
    results, ok = [], True

    def record(group, name, passed, detail=""):
        nonlocal ok
        ok &= bool(passed)
        results.append({"group": group, "test": name, "pass": bool(passed), "detail": detail})
        print(f"[{'PASS' if passed else 'FAIL'}] {group}: {name} {detail}")

    # ---- 1. reference verifier vs RFC vectors
    vectors = json.loads((HERE / "rfc8554_vectors.json").read_text())
    for v in vectors:
        pub, msg, sig = (bytes.fromhex(v[k]) for k in ("public_key", "message", "signature"))
        record("python-reference", v["name"] + " verifies", lms.hss_verify(pub, msg, sig))
        record("python-reference", v["name"] + " rejects a modified message", not lms.hss_verify(pub, msg + b"x", sig))

    # ---- 2. ROM C code on the host
    must(["gcc", "-O2", "-Wall", "-Wextra", "-Werror", "-o", b / "host_test", HERE / "host_test.c", FW / "bootrom/lms.c", FW / "bootrom/sha256.c"])
    sha = must([b / "host_test", "--sha"]).stdout.strip()
    record("rom-c-on-host", "SHA-256(\"abc\") matches FIPS 180-4", sha == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", sha[:16])

    def c_verify(pub, msg, sig) -> bool:
        for n, d in (("p", pub), ("m", msg), ("s", sig)):
            (b / f"{n}.bin").write_bytes(d)
        return must([b / "host_test", b / "p.bin", b / "m.bin", b / "s.bin"]).stdout.strip() == "VALID"

    for v in vectors:
        pub, msg, sig = (bytes.fromhex(v[k]) for k in ("public_key", "message", "signature"))
        record("rom-c-on-host", v["name"] + " verifies", c_verify(pub, msg, sig))
        flips = [0, 5, 40, 500, len(sig) // 2, len(sig) - 1]
        rejected = all(not c_verify(pub, msg, sig[:i] + bytes([sig[i] ^ 0x01]) + sig[i + 1:]) for i in flips)
        record("rom-c-on-host", v["name"] + f" rejects {len(flips)} single-bit signature corruptions", rejected)
        record("rom-c-on-host", v["name"] + " rejects a truncated signature", not c_verify(pub, msg, sig[:-1]))
        record("rom-c-on-host", v["name"] + " rejects a modified message", not c_verify(pub, msg[:-1] + bytes([msg[-1] ^ 1]), sig))
    key = lms.keygen(seed=hashlib.sha256(b"strata test root key").digest(), ident=b"STRATA-TEST-ROOT")
    other = lms.keygen(seed=hashlib.sha256(b"some other key").digest(), ident=b"NOT-THE-ROOT-KEY")
    own = lms.sign(key, b"cross-check between signer and ROM verifier")
    record("rom-c-on-host", "accepts a signature from tools/lms.py", c_verify(bytes.fromhex(key["hss_public_key"]), b"cross-check between signer and ROM verifier", own))

    # ---- 3. the ROM in QEMU
    pub = bytes.fromhex(key["hss_public_key"])
    rows = ",\n    ".join(", ".join(f"0x{x:02x}" for x in pub[i:i + 12]) for i in range(0, len(pub), 12))
    (b / "rootkey.h").write_text(f"static const unsigned char ROOT_HSS_PUBLIC_KEY[{len(pub)}] = {{\n    {rows}\n}};\n")
    must([CC, *CFLAGS, f"-I{b}", "-T", FW / "bootrom/link.ld", "-o", b / "bootrom.elf",
          FW / "bootrom/start.S", FW / "bootrom/boot.c", FW / "bootrom/lms.c", FW / "bootrom/sha256.c"])
    must([CC, *CFLAGS, "-T", FW / "payload/link.ld", "-o", b / "payload.elf", FW / "payload/start.S", FW / "payload/main.c"])
    must(["riscv64-unknown-elf-objcopy", "-O", "binary", b / "payload.elf", b / "payload.bin"])
    size = must(["riscv64-unknown-elf-size", b / "bootrom.elf"]).stdout.splitlines()[-1].split()
    rom_bytes = int(size[0]) + int(size[1])
    payload = (b / "payload.bin").read_bytes()
    good = mkimage.build_image(key, payload, 3, 0x80400000, 0x80400000)

    def variant(name, blob, expect_boot, expect_text):
        (b / f"{name}.img").write_bytes(blob)
        rc, out = qemu(b / "bootrom.elf", b / f"{name}.img")
        booted = "STAGE2: running verified second stage" in out
        passed = (booted == expect_boot) and (expect_text in out) and ((rc == 0) == expect_boot)
        record("rom-in-qemu", name, passed, f"(exit {rc}; {'booted' if booted else 'refused: ' + expect_text if expect_text in out else 'unexpected output'})")
        return out

    log = variant("good image boots", good, True, "ROM: signature valid")
    payload_off = len(good) - len(payload)
    bad_payload = bytearray(good); bad_payload[payload_off + 8] ^= 0x04
    variant("one flipped payload bit is refused", bytes(bad_payload), False, "payload hash does not match")
    bad_sig = bytearray(good); bad_sig[64 + 8 + 200] ^= 0x01
    variant("one flipped signature bit is refused", bytes(bad_sig), False, "signature does not verify")
    bad_hdr = bytearray(good); bad_hdr[24] ^= 0x10                       # entry address inside the signed header
    variant("modified header (entry address) is refused", bytes(bad_hdr), False, "REFUSED")
    variant("image signed with another key is refused", mkimage.build_image(other, payload, 3, 0x80400000, 0x80400000), False, "signature does not verify")
    variant("correctly signed older version is refused (anti-rollback)", mkimage.build_image(key, payload, 2, 0x80400000, 0x80400000), False, "anti-rollback")
    variant("correctly signed image aimed at the ROM's own memory is refused", mkimage.build_image(key, payload, 3, 0x80000000, 0x80000000), False, "outside the allowed window")
    variant("empty image slot is refused", b"\0" * 4096, False, "no valid image header")

    summary = {"all_pass": ok, "passed": sum(r["pass"] for r in results), "total": len(results),
               "rom_text_and_data_bytes": rom_bytes, "signature_bytes": len(own),
               "qemu": must(["qemu-system-riscv64", "--version"]).stdout.splitlines()[0],
               "good_boot_console": [l for l in log.splitlines() if l.strip()], "tests": results}
    Path(args.out).write_text(json.dumps(summary, indent=2))
    print(f"{summary['passed']}/{summary['total']} passed; ROM size {rom_bytes} bytes ->", args.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
