#!/usr/bin/env python3
"""Collect real anonymous-memory pages from runtime heaps and measure compression.

We spawn our own workload processes (CPython, Node/V8, a JVM and a native C
program) and read THEIR anonymous read-write mappings through /proc/<pid>/mem.
No other process is touched, and page contents are never written to the
repository: only aggregate statistics are saved. A small, fixed sample from the
native workload is exported for the RTL testbench because we generate that
program's data ourselves.

Compared compressors:
  spc   - this project's hardware compressor (memory/model/spc.py, WKdm-class)
  lz4   - what Android zram commonly uses (software)
  zstd  - zram's higher-ratio option (software)

Usage: collect_pages.py [--pages-per-workload N] [--out results.json] [--export-vectors FILE]
"""
from __future__ import annotations

import argparse
import json
import os
import random
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import spc  # noqa: E402

try:
    import lz4.block as lz4b
    import zstandard
except ImportError:  # pragma: no cover
    lz4b = zstandard = None

PAGE = 4096

PY_WORKLOAD = r"""
import json, random, sys, time
random.seed(7)
words = ['alpha','beta','gamma','delta','epsilon','zeta','eta','theta','iota','kappa','lambda','mu']
docs = []
for i in range(60000):
    docs.append({'id': i, 'name': random.choice(words) + str(i % 977), 'tags': random.sample(words, 3),
                 'score': random.random() * 100, 'pos': [random.randint(0, 4095), random.randint(0, 4095)],
                 'text': ' '.join(random.choice(words) for _ in range(12))})
blob = json.dumps(docs[:20000])
back = json.loads(blob)
index = {}
for d in docs:
    index.setdefault(d['name'][:4], []).append(d['id'])
print('READY', flush=True)
time.sleep(600)
"""

NODE_WORKLOAD = r"""
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const words = ['alpha','beta','gamma','delta','epsilon','zeta','eta','theta','iota','kappa'];
const docs = [];
for (let i = 0; i < 300000; i++) {
  docs.push({ id: i, name: words[(rnd()*10)|0] + (i % 977), score: rnd() * 100,
              pos: [ (rnd()*4096)|0, (rnd()*4096)|0 ], text: Array.from({length: 8}, () => words[(rnd()*10)|0]).join(' ') });
}
const m = new Map(); for (const d of docs) { const k = d.name.slice(0,4); if (!m.has(k)) m.set(k, []); m.get(k).push(d.id); }
const f = new Float64Array(2e6); for (let i = 0; i < f.length; i++) f[i] = Math.sin(i * 0.001);
console.log('READY'); setTimeout(() => {}, 600000);
"""

JAVA_WORKLOAD = r"""
import java.util.*;
public class W {
  static class Doc { int id; String name; double score; int[] pos; String text; }
  public static void main(String[] a) throws Exception {
    Random r = new Random(7); String[] words = {"alpha","beta","gamma","delta","epsilon","zeta","eta","theta"};
    ArrayList<Doc> docs = new ArrayList<>(); HashMap<String, ArrayList<Integer>> idx = new HashMap<>();
    for (int i = 0; i < 400000; i++) { Doc d = new Doc(); d.id = i; d.name = words[r.nextInt(8)] + (i % 977);
      d.score = r.nextDouble() * 100; d.pos = new int[]{r.nextInt(4096), r.nextInt(4096)};
      StringBuilder sb = new StringBuilder(); for (int k = 0; k < 8; k++) sb.append(words[r.nextInt(8)]).append(' ');
      d.text = sb.toString(); docs.add(d); idx.computeIfAbsent(d.name.substring(0, 4), x -> new ArrayList<>()).add(i); }
    System.out.println("READY"); System.out.flush(); Thread.sleep(600000);
  }
}
"""

C_WORKLOAD = r"""
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <stdint.h>
struct node { struct node *next, *prev; uint32_t key, flags; double val; char name[24]; };
int main(void) {
  srand(7);
  /* linked structures: pointer-rich heap */
  struct node *head = 0;
  for (int i = 0; i < 600000; i++) { struct node *n = malloc(sizeof *n); n->next = head; n->prev = 0;
    if (head) head->prev = n; n->key = i; n->flags = rand() & 7; n->val = (rand() % 1000) / 8.0;
    snprintf(n->name, sizeof n->name, "obj-%d", i % 4099); head = n; }
  /* an RGBA frame with a smooth gradient plus noise in the low bits */
  uint32_t *fb = malloc(1920u * 1080u * 4u);
  for (int y = 0; y < 1080; y++) for (int x = 0; x < 1920; x++)
    fb[y * 1920 + x] = 0xff000000u | ((x * 255 / 1920) << 16) | ((y * 255 / 1080) << 8) | (rand() & 3);
  /* text */
  char *txt = malloc(16u << 20); const char *w[] = {"the ", "quick ", "brown ", "fox ", "jumps ", "over ", "lazy ", "dog "};
  size_t p = 0; while (p < (16u << 20) - 8) { const char *s = w[rand() & 7]; size_t l = strlen(s); memcpy(txt + p, s, l); p += l; }
  /* int32 audio-like samples */
  int32_t *pcm = malloc(4u << 20); for (int i = 0; i < (1 << 20); i++) pcm[i] = (int32_t)(20000.0 * __builtin_sin(i * 0.01)) + (rand() & 15);
  printf("READY\n"); fflush(stdout); sleep(600); return (int)(fb[5] + txt[5] + pcm[5]);
}
"""


def anon_regions(pid: int) -> list[tuple[int, int]]:
    out = []
    with open(f"/proc/{pid}/maps") as f:
        for line in f:
            parts = line.split()
            perms = parts[1]
            name = parts[5] if len(parts) > 5 else ""
            if "rw" not in perms or (name and name != "[heap]"):
                continue
            a, b = (int(x, 16) for x in parts[0].split("-"))
            out.append((a, b))
    return out


def sample_pages(pid: int, n: int, rng: random.Random) -> list[bytes]:
    """Sample n resident anonymous pages using pagemap to skip never-touched ones."""
    regions = anon_regions(pid)
    candidates = []
    with open(f"/proc/{pid}/pagemap", "rb") as pm:
        for a, b in regions:
            npages = (b - a) // PAGE
            pm.seek((a // PAGE) * 8)
            raw = pm.read(npages * 8)
            for i in range(len(raw) // 8):
                entry = struct.unpack_from("<Q", raw, i * 8)[0]
                if entry >> 63 & 1:  # present
                    candidates.append(a + i * PAGE)
    rng.shuffle(candidates)
    pages = []
    with open(f"/proc/{pid}/mem", "rb", buffering=0) as mem:
        for addr in candidates:
            if len(pages) >= n:
                break
            try:
                mem.seek(addr)
                data = mem.read(PAGE)
            except OSError:
                continue
            if len(data) == PAGE:
                pages.append(data)
    return pages


def spawn(kind: str, tmp: Path) -> subprocess.Popen:
    if kind == "cpython":
        cmd = [sys.executable, "-c", PY_WORKLOAD]
    elif kind == "node-v8":
        cmd = ["node", "-e", NODE_WORKLOAD]
    elif kind == "jvm":
        (tmp / "W.java").write_text(JAVA_WORKLOAD)
        subprocess.run(["javac", "-d", str(tmp), str(tmp / "W.java")], check=True, capture_output=True)
        cmd = ["java", "-Xmx512m", "-cp", str(tmp), "W"]
    elif kind == "native-c":
        (tmp / "w.c").write_text(C_WORKLOAD)
        subprocess.run(["gcc", "-O1", "-o", str(tmp / "w"), str(tmp / "w.c"), "-lm"], check=True, capture_output=True)
        cmd = [str(tmp / "w")]
    else:
        raise ValueError(kind)
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    deadline = time.time() + 120
    while time.time() < deadline:
        line = p.stdout.readline()
        if "READY" in line:
            return p
        if p.poll() is not None:
            break
    p.kill()
    raise RuntimeError(f"workload {kind} did not start")


def measure(pages: list[bytes]) -> dict:
    n = len(pages)
    zero = sum(1 for p in pages if p.count(0) == PAGE)
    res = {"pages": n, "zero_pages": zero}
    nz = [p for p in pages if p.count(0) != PAGE]
    cctx = zstandard.ZstdCompressor(level=3) if zstandard else None

    def total(fn, plist):
        return sum(min(PAGE, fn(p)) for p in plist)  # a page that does not shrink is stored raw

    sizes = {
        "spc": lambda p: len(spc.compress_page(p)[0]),
    }
    if lz4b:
        sizes["lz4"] = lambda p: len(lz4b.compress(p, store_size=False))
        sizes["zstd3"] = lambda p: len(cctx.compress(p))
    for name, fn in sizes.items():
        t_all = total(fn, pages)
        t_nz = total(fn, nz) if nz else 0
        res[name] = {
            "ratio_all_pages": n * PAGE / t_all if t_all else float("inf"),
            "ratio_nonzero_pages": len(nz) * PAGE / t_nz if t_nz else float("nan"),
        }
    # tag mix and incompressible fraction for SPC
    tags = [0, 0, 0, 0]
    raw = 0
    for p in nz:
        words = list(struct.unpack("<1024I", p))
        _, _, c = spc.compress_words(words)
        for i in range(4):
            tags[i] += c[i]
        raw += spc.compress_page(p)[1]
    tot = sum(tags) or 1
    res["spc_tag_mix_nonzero_pages"] = {k: tags[i] / tot for i, k in enumerate(["zero", "exact", "partial", "miss"])}
    res["spc_stored_raw_fraction"] = raw / max(1, len(nz))
    # every page must round-trip
    for p in pages[:2000]:
        payload, is_raw = spc.compress_page(p)
        assert spc.decompress_page(payload, is_raw) == p
    return res


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pages-per-workload", type=int, default=8000)
    ap.add_argument("--out")
    ap.add_argument("--export-vectors")
    args = ap.parse_args()
    rng = random.Random(1234)
    results = {"page_bytes": PAGE, "workloads": {}}
    tmp = Path(tempfile.mkdtemp(prefix="spcwl-"))
    all_pages: list[bytes] = []
    try:
        for kind in ["cpython", "node-v8", "jvm", "native-c"]:
            try:
                p = spawn(kind, tmp)
            except Exception as e:  # noqa: BLE001
                results["workloads"][kind] = {"error": str(e)}
                continue
            try:
                pages = sample_pages(p.pid, args.pages_per_workload, rng)
            finally:
                p.send_signal(signal.SIGKILL)
                p.wait()
            results["workloads"][kind] = measure(pages)
            all_pages += pages
            if kind == "native-c" and args.export_vectors:
                nz = [pg for pg in pages if pg.count(0) != PAGE][:6]
                Path(args.export_vectors).parent.mkdir(parents=True, exist_ok=True)
                with open(args.export_vectors, "wb") as f:
                    for pg in nz:
                        f.write(pg)
        results["all_workloads"] = measure(all_pages)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    hdr = f"{'workload':10s} {'pages':>6s} {'zero%':>6s} | {'spc':>6s} {'lz4':>6s} {'zstd3':>6s}  (ratio, all pages) | spc non-zero pages / raw%"
    print(hdr)
    for k, r in list(results["workloads"].items()) + [("ALL", results["all_workloads"])]:
        if "error" in r:
            print(f"{k:10s} ERROR {r['error']}")
            continue
        g = lambda n: r.get(n, {}).get("ratio_all_pages", float('nan'))  # noqa: E731
        print(f"{k:10s} {r['pages']:6d} {100 * r['zero_pages'] / r['pages']:6.1f} | {g('spc'):6.2f} {g('lz4'):6.2f} {g('zstd3'):6.2f}"
              f"                     | {r['spc']['ratio_nonzero_pages']:5.2f} / {100 * r['spc_stored_raw_fraction']:.1f}%")
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(json.dumps(results, indent=2))
        print("wrote", args.out)


if __name__ == "__main__":
    main()
