#!/usr/bin/env python3
"""Download the inputs that this repository uses but does not keep, each checked against the
SHA-256 of the file its committed results were made with.

  python3 verification/fetch.py --list             what can be fetched, sizes, what uses each
  python3 verification/fetch.py linux synth        fetch groups or single items into build/fetch/
  python3 verification/fetch.py --check            ask each server whether the pinned file is still
                                                   there and unchanged, without downloading it

Downloads go through curl, so the usual proxy variables and CA settings apply. A file already in
build/fetch/ with the right hash is not fetched again; an interrupted download resumes. A download
whose hash differs is kept as *.mismatch and the run fails: the file upstream is not the one the
results were made with.

Model files are fetched from a fixed Hugging Face commit, not from `main`, so a later upload to the
same repository cannot change what is downloaded. The Ubuntu packages are tried at the ports
mirror first and at Launchpad second; the mirror drops superseded versions, Launchpad keeps them.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "build" / "fetch"

PORTS = "https://ports.ubuntu.com/ubuntu-ports/pool/main/"
LP = "https://launchpad.net/ubuntu/+archive/primary/+files/"
HF = "https://huggingface.co/"


@dataclass(frozen=True)
class Item:
    name: str
    file: str
    size: int
    sha256: str
    urls: tuple[str, ...]
    used_by: str
    also_at: tuple[str, ...] = ()     # copies other targets may already have downloaded
    executable: bool = False          # made executable once fetched (the mill launcher)


def _ubuntu(name: str, pool: str, file: str, size: int, sha: str) -> Item:
    return Item(name, file, size, sha, (PORTS + pool + file, LP + file), "make linux")


def _hf(name: str, repo: str, rev: str, remote: str, file: str, size: int, sha: str, used_by: str) -> Item:
    return Item(name, file, size, sha, (f"{HF}{repo}/resolve/{rev}/{remote}",), used_by)


ITEMS = [
    _ubuntu("linux-image", "l/linux-riscv-6.17/",
            "linux-image-6.17.0-38-generic_6.17.0-38.38.1~24.04.1_riscv64.deb", 44216512,
            "49a41896fc982b3c487b096e7de6933c942bbfb692ff0d48f7855bd3324a2704"),
    _ubuntu("busybox-static", "b/busybox/", "busybox-static_1.36.1-6ubuntu3.1_riscv64.deb", 977684,
            "71cc910853f67ee183fa3c188583a39bee5df4dbfe31bd0bd6958458f0d73990"),
    _ubuntu("opensbi", "o/opensbi/", "opensbi_1.7-1~24.04.1_all.deb", 214874,
            "0d4d6b0f49ef244b754d17c562f4ef1432459fa8a984e74b5485e9a00a621f07"),
    Item("nangate45", "NangateOpenCellLibrary_typical.lib", 6692032,
         "8d540a4d4cf6d09d27c87ad067857a9c0c2eeb023ab7a56e058cd3113db4e9b1",
         ("https://raw.githubusercontent.com/The-OpenROAD-Project/OpenROAD-flow-scripts/master/"
          "flow/platforms/nangate45/lib/NangateOpenCellLibrary_typical.lib",), "make synth"),
    _hf("smollm2-135m", "bartowski/SmolLM2-135M-Instruct-GGUF", "09816acd5d99df7be770d85ea30822623dab342c",
        "SmolLM2-135M-Instruct-f16.gguf", "smollm2-135m-f16.gguf", 270885952,
        "f535f83ec568d040f88ddc04a199fa6da90923bbb41d4dcaed02caa924d6ef57",
        "make weights, make planes; draft model of the SmolLM2 speculative-decoding runs"),
    _hf("smollm2-360m", "HuggingFaceTB/SmolLM2-360M-Instruct-GGUF", "593b5a2e04c8f3e4ee880263f93e0bd2901ad47f",
        "smollm2-360m-instruct-q8_0.gguf", "smollm2-360m-instruct-q8_0.gguf", 386404992,
        "48ab3034d0dd401fbc721eb1df3217902fee7dab9078992d66431f09b7750201", "make spec, SmolLM2 target"),
    _hf("smollm2-1.7b", "HuggingFaceTB/SmolLM2-1.7B-Instruct-GGUF", "2d4a76a30b4af41ecd395c35725ac11688d4cfe4",
        "smollm2-1.7b-instruct-q4_k_m.gguf", "smollm2-1.7b-instruct-q4_k_m.gguf", 1055609536,
        "decd2598bc2c8ed08c19adc3c8fdd461ee19ed5708679d1c54ef54a5a30d4f33", "make spec, SmolLM2 target"),
    _hf("bonsai-1.7b", "prism-ml/Ternary-Bonsai-1.7B-gguf", "40e40ecfe50bdfab51628042b1f8f4e97f08acd0",
        "Ternary-Bonsai-1.7B-Q2_0_g64.gguf", "Ternary-Bonsai-1.7B-Q2_0_g64.gguf", 490163968,
        "6d0ecb3d9055969b5cde332b6fdb60e67ed3599e9f73e56b977731e1467e5c91", "make spec, draft"),
    _hf("bonsai-8b", "prism-ml/Ternary-Bonsai-8B-gguf", "c2aefbeb4b24469cd11579c3384b990404c17a30",
        "Ternary-Bonsai-8B-Q2_0_g64.gguf", "Ternary-Bonsai-8B-Q2_0_g64.gguf", 2310125920,
        "e17b298d84ee78797916ae5c2ecc8211469cc65cccfe3080cd9a9bb503fbc55e", "make spec, target"),
    Item("freerouting", "freerouting-2.1.0.jar", 66978394,
         "2c07d58f75dac03782664081e7a58b41c25400d871a9fcf166a2ea6fe60d5def",   # the jar the comparison used
         ("https://github.com/freerouting/freerouting/releases/download/v2.1.0/freerouting-2.1.0.jar",),
         "make autoroute"),
    Item("linux-src", "linux-6.17.tar.xz", 153382068,
         "9b607166a1c999d8326098121222feb080a20a3253975fcdfa2de96ba7f757a7",   # kernel.org sha256sums.asc
         ("https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-6.17.tar.xz",), "make driver-deps",
         also_at=("build/dl-linux-6.17/linux-6.17.tar.xz",)),
    Item("qemu-src", "qemu-9.2.0.tar.xz", 135188800,
         "f859f0bc65e1f533d040bbe8c92bcfecee5af2c921a6687c652fb44d089bd894",   # the tarball the build used
         ("https://download.qemu.org/qemu-9.2.0.tar.xz",), "make driver-deps"),
    Item("mill", "mill-dist-0.12.3-assembly.jar", 65455399,
         "336346091edc69b248c306ca51aaccb73d888d8bf525ce45e02df89db449b41d",   # the launcher the elaboration used;
         ("https://repo1.maven.org/maven2/com/lihaoyi/mill-dist/0.12.3/mill-dist-0.12.3-assembly.jar",),  # Maven's SHA-1 9e2bd55d also matches
         "make xiangshan-rtl", executable=True),
]
BY_NAME = {i.name: i for i in ITEMS}
GROUPS = {
    "linux": ["linux-image", "busybox-static", "opensbi"],
    "synth": ["nangate45"],
    "model": ["smollm2-135m"],
    "spec": ["bonsai-1.7b", "bonsai-8b"],
    "spec-smollm2": ["smollm2-135m", "smollm2-360m", "smollm2-1.7b"],
    "driver": ["linux-src", "qemu-src"],
    "autoroute": ["freerouting"],
    "xiangshan": ["mill"],
}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def resolve(names: list[str]) -> list[Item]:
    out: list[Item] = []
    for n in names:
        if n in GROUPS:
            picked = [BY_NAME[m] for m in GROUPS[n]]
        elif n in BY_NAME:
            picked = [BY_NAME[n]]
        else:
            sys.exit(f"unknown group or item: {n} (python3 verification/fetch.py --list)")
        out += [i for i in picked if i not in out]
    return out


def fetch(item: Item) -> bool:
    ok = _fetch(item)
    if ok and item.executable:
        (DEST / item.file).chmod(0o755)
    return ok


def _fetch(item: Item) -> bool:
    dest = DEST / item.file
    if dest.exists() and dest.stat().st_size == item.size and sha256(dest) == item.sha256:
        print(f"ok        {item.file} (already here)")
        return True
    for alt in item.also_at:
        a = ROOT / alt
        if a.exists() and a.stat().st_size == item.size and sha256(a) == item.sha256:
            shutil.copyfile(a, dest)
            print(f"ok        {item.file} (copied from {alt})")
            return True
    part = dest.with_name(dest.name + ".part")
    if part.exists() and part.stat().st_size > item.size:
        part.unlink()
    done = part.exists() and part.stat().st_size == item.size     # finished earlier, not yet checked
    for url in item.urls:
        if done:
            break
        print(f"fetching  {item.file} ({item.size / 1e6:,.1f} MB) from {url.split('/')[2]}", flush=True)
        r = subprocess.run(["curl", "-fL", "--retry", "3", "--retry-delay", "2", "-C", "-",
                            "--progress-bar", "-o", str(part), url])
        if r.returncode == 33:          # the server refused to resume: start again
            part.unlink(missing_ok=True)
            r = subprocess.run(["curl", "-fL", "--retry", "3", "--progress-bar", "-o", str(part), url])
        done = r.returncode == 0
        if not done:
            print(f"          curl exit {r.returncode}" + ("; trying the next source" if url != item.urls[-1] else ""))
    if not done:
        print(f"FAILED    {item.file}: no source delivered it"
              + ("; run again to resume the partial download" if part.exists() else ""))
        return False
    got = sha256(part)
    if got != item.sha256:
        bad = dest.with_name(dest.name + ".mismatch")
        part.replace(bad)
        print(f"MISMATCH  {item.file}: SHA-256 {got}, expected {item.sha256}; kept as {bad.name}")
        return False
    part.replace(dest)
    print(f"ok        {item.file}")
    return True


def head(url: str) -> tuple[str, int | None, str | None]:
    """Final status, size and (for Hugging Face LFS files) SHA-256 of the file a URL leads to.

    Hugging Face states the file's size and SHA-256 in X-Linked-* headers on its redirect; the
    other servers give the size as the final response's Content-Length."""
    r = subprocess.run(["curl", "-sIL", "-m", "60", url], capture_output=True, text=True)
    status, length, linked_size, linked_etag = "no answer", None, None, None
    for line in r.stdout.splitlines():
        low = line.lower()
        if low.startswith("http/"):
            status, length = line.split(" ", 1)[1].strip(), None
        elif low.startswith("content-length:"):
            length = int(line.split(":", 1)[1])
        elif low.startswith("x-linked-size:"):
            linked_size = int(line.split(":", 1)[1])
        elif low.startswith("x-linked-etag:"):
            linked_etag = line.split(":", 1)[1].strip().strip('"')
    return status, linked_size if linked_size is not None else length, linked_etag


def check(items: list[Item]) -> bool:
    good = True
    for item in items:
        verdicts, ok = [], False
        for url in item.urls:
            host = url.split("/")[2]
            status, size, etag = head(url)
            if not status.startswith("200"):
                verdicts.append(f"{host}: {status}")
            elif size != item.size or (etag and len(etag) == 64 and etag != item.sha256):
                verdicts.append(f"{host}: CHANGED (size {size}, expected {item.size})")
            else:
                verdicts.append(f"{host}: " + ("size and SHA-256 match" if etag == item.sha256 else "size matches"))
                ok = True
                break
        good &= ok
        print(f"{'ok' if ok else 'PROBLEM':8}  {item.name:15} {'; '.join(verdicts)}")
    return good


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("what", nargs="*", help="groups or items to fetch")
    ap.add_argument("--list", action="store_true", help="list groups and items")
    ap.add_argument("--check", action="store_true", help="check the servers instead of downloading")
    a = ap.parse_args()
    if a.list or (not a.what and not a.check):
        for g, names in GROUPS.items():
            total = sum(BY_NAME[n].size for n in names)
            print(f"{g} ({total / 1e9:.2f} GB)" if total >= 1e9 else f"{g} ({total / 1e6:.0f} MB)")
            for n in names:
                i = BY_NAME[n]
                print(f"    {n:15} {i.size / 1e6:9,.1f} MB  {i.file}\n    {'':15} {'':12} used by {i.used_by}")
        print(f"\nFiles go to {DEST.relative_to(ROOT)}/. Example: python3 verification/fetch.py linux synth")
        return
    items = resolve(a.what) if a.what else ITEMS
    if a.check:
        sys.exit(0 if check(items) else 1)
    DEST.mkdir(parents=True, exist_ok=True)
    results = [fetch(i) for i in items]
    if not all(results):
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:             # output piped into head and the like: stop quietly
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
        sys.exit(1)
