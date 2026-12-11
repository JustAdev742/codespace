"""Local AI optimiser: find the fastest llama.cpp / Ollama configuration that fits.

Most of the difference between a fast and a slow local model on an 8 GB GPU is not
clocks, it is *where the bytes live*. A model whose weights and KV cache fit in VRAM
generates tokens at VRAM speed (384 GB/s on the RTX 5050 Laptop); every layer that
spills to system RAM is read at DDR5 speed (45-90 GB/s). This module:

1. reads a GGUF file's header (no weights are loaded): architecture, layer count,
   attention geometry, experts, and the exact size of every tensor;
2. plans the memory: for a context length and KV-cache type, what goes on the GPU
   and the CPU for full offload, partial offload (``-ngl``) or MoE expert offload
   (``--n-cpu-moe``), and whether it fits;
3. estimates generation speed with a bandwidth model (bytes read per token divided by
   effective bandwidth). Prompt processing is compute-bound and is *not* estimated:
   it is measured;
4. sweeps real configurations with ``llama-bench`` and keeps the measured best per
   model (the evidence the profiles use), with launch commands for llama-server
   and Ollama.

Estimates are labelled as estimates. Only the sweep produces results.
"""

from __future__ import annotations

import datetime as dt
import json
import math
import os
import struct
import subprocess
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

GGUF_MAGIC = 0x46554747  # "GGUF" little-endian
MIB = 1024 * 1024

# ggml type id -> (name, elements per block, bytes per block). From ggml's type traits.
GGML_TYPES: dict[int, tuple[str, int, int]] = {
    0: ("F32", 1, 4), 1: ("F16", 1, 2), 2: ("Q4_0", 32, 18), 3: ("Q4_1", 32, 20),
    6: ("Q5_0", 32, 22), 7: ("Q5_1", 32, 24), 8: ("Q8_0", 32, 34), 9: ("Q8_1", 32, 36),
    10: ("Q2_K", 256, 84), 11: ("Q3_K", 256, 110), 12: ("Q4_K", 256, 144), 13: ("Q5_K", 256, 176),
    14: ("Q6_K", 256, 210), 15: ("Q8_K", 256, 292), 16: ("IQ2_XXS", 256, 66), 17: ("IQ2_XS", 256, 74),
    18: ("IQ3_XXS", 256, 98), 19: ("IQ1_S", 256, 50), 20: ("IQ4_NL", 32, 18), 21: ("IQ3_S", 256, 110),
    22: ("IQ2_S", 256, 82), 23: ("IQ4_XS", 256, 136), 24: ("I8", 1, 1), 25: ("I16", 1, 2),
    26: ("I32", 1, 4), 27: ("I64", 1, 8), 28: ("F64", 1, 8), 29: ("IQ1_M", 256, 56),
    30: ("BF16", 1, 2), 34: ("TQ1_0", 256, 54), 35: ("TQ2_0", 256, 66), 39: ("MXFP4", 32, 17),
}
# KV cache element types accepted by llama.cpp's -ctk/-ctv, bytes per element.
KV_BYTES = {"f32": 4.0, "f16": 2.0, "bf16": 2.0, "q8_0": 34 / 32, "q5_1": 24 / 32, "q5_0": 22 / 32,
            "q4_1": 20 / 32, "q4_0": 18 / 32, "iq4_nl": 18 / 32}

# metadata value types
_T_U8, _T_I8, _T_U16, _T_I16, _T_U32, _T_I32, _T_F32, _T_BOOL, _T_STR, _T_ARR, _T_U64, _T_I64, _T_F64 = range(13)
_SCALAR = {_T_U8: "<B", _T_I8: "<b", _T_U16: "<H", _T_I16: "<h", _T_U32: "<I", _T_I32: "<i",
           _T_F32: "<f", _T_BOOL: "<?", _T_U64: "<Q", _T_I64: "<q", _T_F64: "<d"}
_KEEP_ARRAY = 8192  # numeric arrays up to this length are kept (per-layer head counts)


class GgufError(ValueError):
    pass


# ------------------------------------------------------------------ GGUF reader
class _Reader:
    def __init__(self, f):
        self.f = f

    def take(self, n: int) -> bytes:
        b = self.f.read(n)
        if len(b) != n:
            raise GgufError("unexpected end of file in header")
        return b

    def scalar(self, t: int):
        fmt = _SCALAR[t]
        return struct.unpack(fmt, self.take(struct.calcsize(fmt)))[0]

    def string(self) -> str:
        n = self.scalar(_T_U64)
        if n > 1 << 24:
            raise GgufError(f"implausible string length {n}")
        return self.take(n).decode("utf-8", errors="replace")

    def value(self, t: int):
        if t in _SCALAR:
            return self.scalar(t)
        if t == _T_STR:
            return self.string()
        if t == _T_ARR:
            et, n = self.scalar(_T_U32), self.scalar(_T_U64)
            if et == _T_STR:
                for _ in range(n):           # tokenizer vocabularies: count, don't keep
                    self.f.seek(self.scalar(_T_U64), os.SEEK_CUR)
                return {"array_of": "string", "len": n}
            if et == _T_ARR:
                raise GgufError("nested arrays are not supported")
            size = struct.calcsize(_SCALAR[et])
            if n <= _KEEP_ARRAY:
                fmt = "<" + _SCALAR[et][1] * n
                return list(struct.unpack(fmt, self.take(size * n)))
            self.f.seek(size * n, os.SEEK_CUR)
            return {"array_of": "number", "len": n}
        raise GgufError(f"unknown metadata type {t}")


@dataclass
class Tensor:
    name: str
    dims: list[int]
    ggml_type: int
    offset: int
    nbytes: int = 0

    @property
    def elements(self) -> int:
        return math.prod(self.dims) if self.dims else 1

    @property
    def layer(self) -> int | None:
        if self.name.startswith("blk."):
            try:
                return int(self.name.split(".")[1])
            except (IndexError, ValueError):
                return None
        return None


@dataclass
class GgufModel:
    path: str
    version: int
    metadata: dict
    tensors: list[Tensor]
    data_offset: int
    file_size: int
    warnings: list[str] = field(default_factory=list)

    # ---- metadata helpers
    def _m(self, key, default=None):
        return self.metadata.get(f"{self.arch}.{key}", default)

    @property
    def arch(self) -> str:
        return str(self.metadata.get("general.architecture", "unknown"))

    @property
    def name(self) -> str:
        return str(self.metadata.get("general.name") or Path(self.path).stem)

    @property
    def n_layer(self) -> int:
        v = self._m("block_count")
        if v is None:
            layers = [t.layer for t in self.tensors if t.layer is not None]
            return max(layers) + 1 if layers else 0
        return int(v)

    @property
    def n_ctx_train(self) -> int | None:
        v = self._m("context_length")
        return int(v) if v is not None else None

    @property
    def n_embd(self) -> int:
        return int(self._m("embedding_length", 0))

    @property
    def n_head(self) -> int:
        v = self._m("attention.head_count", 0)
        return int(max(v) if isinstance(v, list) else v)

    def n_head_kv(self, layer: int) -> int:
        v = self._m("attention.head_count_kv", self._m("attention.head_count", 0))
        if isinstance(v, list):
            return int(v[layer]) if layer < len(v) else int(v[-1])
        return int(v)

    @property
    def head_dim_k(self) -> int:
        v = self._m("attention.key_length")
        return int(v) if v else (self.n_embd // self.n_head if self.n_head else 0)

    @property
    def head_dim_v(self) -> int:
        v = self._m("attention.value_length")
        return int(v) if v else (self.n_embd // self.n_head if self.n_head else 0)

    @property
    def n_expert(self) -> int:
        return int(self._m("expert_count", 0) or 0)

    @property
    def n_expert_used(self) -> int:
        return int(self._m("expert_used_count", 0) or 0)

    @property
    def n_vocab(self) -> int:
        tok = self.metadata.get("tokenizer.ggml.tokens")
        if isinstance(tok, dict):
            return int(tok["len"])
        if isinstance(tok, list):
            return len(tok)
        v = self._m("vocab_size")
        if v:
            return int(v)
        emb = next((t for t in self.tensors if t.name == "token_embd.weight"), None)
        return int(emb.dims[1]) if emb and len(emb.dims) > 1 else 0

    @property
    def sliding_window(self) -> int | None:
        v = self._m("attention.sliding_window")
        return int(v) if v else None

    # ---- sizes
    @property
    def total_bytes(self) -> int:
        return sum(t.nbytes for t in self.tensors)

    @property
    def params(self) -> int:
        return sum(t.elements for t in self.tensors)

    def layer_bytes(self) -> list[int]:
        out = [0] * self.n_layer
        for t in self.tensors:
            if t.layer is not None and t.layer < len(out):
                out[t.layer] += t.nbytes
        return out

    def expert_bytes(self) -> list[int]:
        """Routed-expert weights per layer (what --n-cpu-moe keeps on the CPU)."""
        out = [0] * self.n_layer
        for t in self.tensors:
            if t.layer is not None and t.layer < len(out) and "_exps" in t.name:
                out[t.layer] += t.nbytes
        return out

    def named_bytes(self, prefix: str) -> int:
        return sum(t.nbytes for t in self.tensors if t.name.startswith(prefix))

    @property
    def output_bytes(self) -> int:
        """lm_head + final norm: on the GPU only when every layer is offloaded. Models
        with tied embeddings have no output.weight and reuse token_embd."""
        out = self.named_bytes("output.") + self.named_bytes("output_norm")
        return out

    @property
    def embd_bytes(self) -> int:
        return self.named_bytes("token_embd")

    @property
    def quant(self) -> str:
        counts: dict[str, int] = {}
        for t in self.tensors:
            if len(t.dims) >= 2:
                nm = GGML_TYPES.get(t.ggml_type, (f"type{t.ggml_type}",))[0]
                counts[nm] = counts.get(nm, 0) + t.nbytes
        return max(counts, key=counts.get) if counts else "?"

    @property
    def bits_per_weight(self) -> float:
        return self.total_bytes * 8 / self.params if self.params else 0.0

    def kv_bytes_per_token(self, cache_k: str = "f16", cache_v: str = "f16", layers=None) -> float:
        """K+V bytes stored per token of context for the given layers (default all)."""
        kb, vb = KV_BYTES[cache_k], KV_BYTES[cache_v]
        idx = range(self.n_layer) if layers is None else layers
        return sum(self.n_head_kv(i) * (self.head_dim_k * kb + self.head_dim_v * vb) for i in idx)

    def summary(self) -> dict:
        return {"file": Path(self.path).name, "name": self.name, "arch": self.arch,
                "params_b": round(self.params / 1e9, 2), "size_gib": round(self.total_bytes / 2**30, 2),
                "quant": self.quant, "bits_per_weight": round(self.bits_per_weight, 2),
                "n_layer": self.n_layer, "n_ctx_train": self.n_ctx_train, "n_embd": self.n_embd,
                "n_head": self.n_head, "n_head_kv": self.n_head_kv(0), "head_dim": self.head_dim_k,
                "n_vocab": self.n_vocab, "experts": self.n_expert, "experts_used": self.n_expert_used,
                "sliding_window": self.sliding_window,
                "kv_mib_per_1k_tokens_f16": round(self.kv_bytes_per_token() * 1024 / MIB, 1),
                "warnings": self.warnings}


def read_gguf(path) -> GgufModel:
    path = Path(path)
    size = path.stat().st_size
    with open(path, "rb") as f:
        r = _Reader(f)
        if r.scalar(_T_U32) != GGUF_MAGIC:
            raise GgufError(f"{path.name} is not a GGUF file")
        version = r.scalar(_T_U32)
        if version < 2:
            raise GgufError(f"GGUF v{version} is too old (v2+ needed)")
        n_tensors, n_kv = r.scalar(_T_U64), r.scalar(_T_U64)
        if n_tensors > 1 << 20 or n_kv > 1 << 20:
            raise GgufError("implausible header counts")
        meta = {}
        for _ in range(n_kv):
            key = r.string()
            meta[key] = r.value(r.scalar(_T_U32))
        tensors = []
        for _ in range(n_tensors):
            name = r.string()
            nd = r.scalar(_T_U32)
            if nd > 8:
                raise GgufError(f"tensor {name}: {nd} dimensions")
            dims = [r.scalar(_T_U64) for _ in range(nd)]
            tensors.append(Tensor(name, dims, r.scalar(_T_U32), r.scalar(_T_U64)))
        align = int(meta.get("general.alignment", 32) or 32)
        pos = f.tell()
        data_offset = (pos + align - 1) // align * align
    model = GgufModel(str(path), version, meta, tensors, data_offset, size)
    _size_tensors(model)
    return model


def _size_tensors(m: GgufModel) -> None:
    """Size from the type table; the offsets cross-check it (and size unknown types)."""
    order = sorted(m.tensors, key=lambda t: t.offset)
    data_len = m.file_size - m.data_offset
    for i, t in enumerate(order):
        nxt = order[i + 1].offset if i + 1 < len(order) else data_len
        span = nxt - t.offset
        if t.ggml_type in GGML_TYPES:
            _, blk, bts = GGML_TYPES[t.ggml_type]
            t.nbytes = (t.elements + blk - 1) // blk * bts
            if i + 1 < len(order) and not (t.nbytes <= span < t.nbytes + 1024):
                m.warnings.append(f"{t.name}: offsets imply {span} bytes, type table {t.nbytes}")
        else:
            t.nbytes = max(span, 0)
            m.warnings.append(f"{t.name}: unknown ggml type {t.ggml_type}, size taken from offsets")
    if order:
        last = order[-1]
        if m.data_offset + last.offset + last.nbytes > m.file_size:
            m.warnings.append("file is shorter than its tensor table says (truncated download?)")
    if len(m.warnings) > 20:
        m.warnings = m.warnings[:20] + [f"... {len(m.warnings) - 20} more"]


# ------------------------------------------------------------------ hardware
@dataclass
class Hardware:
    name: str
    vram_mib: float                  # total
    vram_free_mib: float | None      # measured free, if known
    ram_mib: float
    ram_free_mib: float | None
    gpu_bw_gbps: float               # effective bandwidth for weight streaming
    cpu_bw_gbps: float
    source: str = ""

    def gpu_budget_mib(self, reserve_mib: float) -> float:
        """VRAM llama.cpp can use: free VRAM if measured, else total minus a desktop
        reserve, minus the CUDA context and library workspace (estimated)."""
        base = self.vram_free_mib if self.vram_free_mib is not None else self.vram_mib - 600
        return base - reserve_mib


LAPTOP = Hardware("RTX 5050 Laptop + 16 GB DDR5-5600 (spec)", 8151, None, 16 * 1024, None,
                  384 * 0.80, 44.8 * 0.60, "spec sheet; 80% of VRAM / 60% of single-channel DDR5 peak")
DESKTOP = Hardware("RX 6700 XT + 32 GB DDR4-3200 (spec)", 12272, None, 32 * 1024, None,
                   384 * 0.85, 51.2 * 0.60, "spec sheet; the scoreboard's 88 t/s on a 3.83 GB model implies ~88%")


def detect_hardware(backend=None, ram_channels: int | None = None, mts: int | None = None,
                    gpu_bw_measured: float | None = None) -> Hardware:
    """This machine: VRAM from NVML when present, RAM from the OS. Bandwidth from a
    measurement when given (``apex bench`` / ``apex membench``), else the spec sheet."""
    vram = vram_free = None
    name = "this machine"
    if backend is not None:
        try:
            ident = backend.identity()
            vram = ident.get("memory_total_mib")
            name = ident.get("name") or name
            s = backend.sample()
            if vram and s.mem_used_mib is not None:
                vram_free = vram - s.mem_used_mib
        except Exception:  # noqa: BLE001 - no NVIDIA GPU
            pass
    ram, ram_free = _ram_mib()
    src = []
    if gpu_bw_measured:
        gbw = gpu_bw_measured * 0.95
        src.append(f"GPU bandwidth measured {gpu_bw_measured:.0f} GB/s")
    else:
        gbw = 384 * 0.80
        src.append("GPU bandwidth: 80% of 384 GB/s (spec)")
    ch = ram_channels or 1
    cbw = (mts or 5600) * 8 * ch / 1000 * 0.60
    src.append(f"CPU bandwidth: 60% of {ch}-channel DDR {mts or 5600} peak")
    return Hardware(name, float(vram or 0), vram_free, ram or 0, ram_free, gbw, cbw, "; ".join(src))


def _ram_mib() -> tuple[float | None, float | None]:
    try:
        if os.name == "nt":
            import ctypes

            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_uint32), ("dwMemoryLoad", ctypes.c_uint32),
                            ("ullTotalPhys", ctypes.c_uint64), ("ullAvailPhys", ctypes.c_uint64),
                            ("ullTotalPageFile", ctypes.c_uint64), ("ullAvailPageFile", ctypes.c_uint64),
                            ("ullTotalVirtual", ctypes.c_uint64), ("ullAvailVirtual", ctypes.c_uint64),
                            ("ullAvailExtendedVirtual", ctypes.c_uint64)]
            ms = MS()
            ms.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms))
            return ms.ullTotalPhys / MIB, ms.ullAvailPhys / MIB
        info = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            k, v = line.split(":", 1)
            info[k] = float(v.split()[0]) / 1024
        return info.get("MemTotal"), info.get("MemAvailable")
    except Exception:  # noqa: BLE001
        return None, None


# ------------------------------------------------------------------ planning
@dataclass
class Plan:
    ctx: int
    cache_k: str
    cache_v: str
    flash_attn: bool
    ngl: int                 # layers on the GPU (n_layer + 1 = everything incl. output)
    n_cpu_moe: int = 0
    gpu_mib: float = 0.0
    cpu_mib: float = 0.0
    budget_mib: float = 0.0
    fits_gpu: bool = False
    fits_ram: bool = True
    full_offload: bool = False
    est_tg: float | None = None
    breakdown: dict = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)

    @property
    def label(self) -> str:
        s = f"ngl={self.ngl} ctx={self.ctx} kv={self.cache_k}/{self.cache_v} fa={'on' if self.flash_attn else 'off'}"
        return s + (f" n-cpu-moe={self.n_cpu_moe}" if self.n_cpu_moe else "")


def _compute_mib(m: GgufModel, ctx: int, fa: bool, output_on_gpu: bool, ubatch: int = 512) -> float:
    """CUDA compute buffer, a deliberately rough estimate (llama.cpp sizes it at load).
    Logits for one micro-batch, a few activation tensors, and without flash attention
    the KQ score matrix for one layer."""
    logits = m.n_vocab * ubatch * 4 if output_on_gpu else 0
    act = ubatch * max(m.n_embd, 1) * 4 * 8
    kq = 0 if fa else ubatch * ctx * max(m.n_head, 1) * 4
    return (logits + act + kq) / MIB + 64


def evaluate(m: GgufModel, hw: Hardware, ctx: int, cache_k: str, cache_v: str, fa: bool,
             ngl: int, n_cpu_moe: int = 0, reserve_mib: float = 350, fill: float = 0.5) -> Plan:
    if cache_v != "f16" and cache_v not in ("f32", "bf16") and not fa:
        raise ValueError("a quantised V cache needs flash attention in llama.cpp")
    nl = m.n_layer
    ngl = max(0, min(ngl, nl + 1))
    gpu_layers = list(range(nl - min(ngl, nl), nl))       # llama.cpp offloads the last layers
    cpu_layers = [i for i in range(nl) if i not in set(gpu_layers)]
    lb, eb = m.layer_bytes(), m.expert_bytes()
    moe_cpu = set(range(min(n_cpu_moe, nl)))
    w_gpu = sum(lb[i] - (eb[i] if i in moe_cpu else 0) for i in gpu_layers)
    w_cpu = sum(lb[i] for i in cpu_layers) + sum(eb[i] for i in gpu_layers if i in moe_cpu) + m.embd_bytes
    out_gpu = ngl > nl
    if out_gpu:
        w_gpu += m.output_bytes
    else:
        w_cpu += m.output_bytes
    kv_gpu = m.kv_bytes_per_token(cache_k, cache_v, gpu_layers) * ctx
    kv_cpu = m.kv_bytes_per_token(cache_k, cache_v, cpu_layers) * ctx
    comp = _compute_mib(m, ctx, fa, out_gpu) if gpu_layers else 0
    budget = hw.gpu_budget_mib(reserve_mib)
    p = Plan(ctx, cache_k, cache_v, fa, ngl, n_cpu_moe, budget_mib=round(budget))
    p.gpu_mib = round((w_gpu + kv_gpu) / MIB + comp)
    p.cpu_mib = round((w_cpu + kv_cpu) / MIB)
    p.fits_gpu = p.gpu_mib <= budget
    p.full_offload = ngl > nl and n_cpu_moe == 0
    if hw.ram_free_mib is not None:
        p.fits_ram = p.cpu_mib <= hw.ram_free_mib - 1024
    elif hw.ram_mib:
        p.fits_ram = p.cpu_mib <= hw.ram_mib - 4096
    p.breakdown = {"weights_gpu_mib": round(w_gpu / MIB), "kv_gpu_mib": round(kv_gpu / MIB),
                   "compute_gpu_mib_est": round(comp), "weights_cpu_mib": round(w_cpu / MIB),
                   "kv_cpu_mib": round(kv_cpu / MIB)}
    # bandwidth model: active weights + KV at the average fill, per generated token
    frac = (m.n_expert_used / m.n_expert) if m.n_expert else 1.0
    act_gpu = sum((lb[i] - eb[i]) + (0 if i in moe_cpu else eb[i] * frac) for i in gpu_layers)
    act_cpu = sum((lb[i] - eb[i]) + eb[i] * frac for i in cpu_layers) + sum(eb[i] * frac for i in gpu_layers
                                                                            if i in moe_cpu)
    if out_gpu:
        act_gpu += m.output_bytes
    else:
        act_cpu += m.output_bytes
    act_gpu += kv_gpu * fill
    act_cpu += kv_cpu * fill
    t = act_gpu / (hw.gpu_bw_gbps * 1e9) + act_cpu / (hw.cpu_bw_gbps * 1e9)
    p.est_tg = round(1 / t, 1) if t > 0 else None
    if m.sliding_window:
        p.notes.append(f"sliding-window attention ({m.sliding_window}): real KV use is lower than planned")
    if m.n_ctx_train and ctx > m.n_ctx_train:
        p.notes.append(f"context {ctx} exceeds the trained {m.n_ctx_train}")
    if not p.fits_ram:
        p.notes.append("the CPU part does not fit in free RAM: Windows will page and speed collapses")
    if m.arch in ("deepseek2", "deepseek3") or m.metadata.get(f"{m.arch}.attention.kv_lora_rank"):
        p.notes.append("MLA attention: KV estimate is an upper bound")
    return p


def plan(m: GgufModel, hw: Hardware, ctx: int = 8192, cache_types=("f16", "q8_0"),
         reserve_mib: float = 350) -> list[Plan]:
    """Candidate configurations, best first: full offload > MoE expert offload > partial
    offload, each with the cheapest KV type that fits (f16 preferred: no quality cost)."""
    out: list[Plan] = []
    nl = m.n_layer
    fa = True   # needed for a quantised V cache, and the faster default on CUDA; the sweep tries it off
    for ct in cache_types:
        full = evaluate(m, hw, ctx, ct, ct, fa, nl + 1, 0, reserve_mib)
        out.append(full)
        if full.fits_gpu:
            continue
        if m.n_expert:
            for n in range(1, nl + 1):
                p = evaluate(m, hw, ctx, ct, ct, fa, nl + 1, n, reserve_mib)
                if p.fits_gpu:
                    p.notes.append(f"experts of the first {n} layers on the CPU (attention stays on the GPU)")
                    out.append(p)
                    break
        for ngl in range(nl, -1, -1):
            p = evaluate(m, hw, ctx, ct, ct, fa, ngl, 0, reserve_mib)
            if p.fits_gpu:
                p.notes.append(f"{nl - ngl} of {nl} layers run on the CPU")
                out.append(p)
                break

    kv_rank = {"f32": 0, "f16": 0, "bf16": 0, "q8_0": 1}

    def rank(p: Plan):
        # What fits first; then full offload (the big win); then the least lossy KV cache
        # (q8_0 saves a few % of bandwidth but is not free in quality); then speed.
        return (not p.fits_ram, not p.fits_gpu, not p.full_offload, kv_rank.get(p.cache_k, 2), -(p.est_tg or 0))
    out.sort(key=rank)
    seen, uniq = set(), []
    for p in out:
        if p.label not in seen:
            seen.add(p.label)
            uniq.append(p)
    return uniq


def max_context(m: GgufModel, hw: Hardware, cache: str = "q8_0", reserve_mib: float = 350,
                limit: int | None = None) -> int:
    """Largest context (multiple of 1024) that still fully offloads."""
    hi = limit or m.n_ctx_train or 131072
    lo, best = 1, 0
    hi_k = hi // 1024
    while lo <= hi_k:
        mid = (lo + hi_k) // 2
        if evaluate(m, hw, mid * 1024, cache, cache, True, m.n_layer + 1, 0, reserve_mib).fits_gpu:
            best, lo = mid * 1024, mid + 1
        else:
            hi_k = mid - 1
    return best


# ------------------------------------------------------------------ commands
def server_command(model_path: str, p: Plan, exe: str = "llama-server") -> list[str]:
    cmd = [exe, "-m", model_path, "-ngl", str(p.ngl), "-c", str(p.ctx), "-fa", "on" if p.flash_attn else "off"]
    if p.cache_k != "f16":
        cmd += ["-ctk", p.cache_k]
    if p.cache_v != "f16":
        cmd += ["-ctv", p.cache_v]
    if p.n_cpu_moe:
        cmd += ["--n-cpu-moe", str(p.n_cpu_moe)]
    return cmd


def ollama_settings(p: Plan) -> dict:
    """Ollama equivalents: Modelfile parameters plus server environment variables."""
    env = {"OLLAMA_FLASH_ATTENTION": "1" if p.flash_attn else "0"}
    if p.cache_k != "f16":
        env["OLLAMA_KV_CACHE_TYPE"] = p.cache_k
    return {"modelfile": [f"PARAMETER num_ctx {p.ctx}", f"PARAMETER num_gpu {p.ngl}"], "env": env,
            "note": "Ollama has no --n-cpu-moe equivalent; for MoE spill prefer llama-server."
            if p.n_cpu_moe else ""}


def plan_markdown(m: GgufModel, hw: Hardware, plans: list[Plan], maxctx: int | None = None) -> str:
    s = m.summary()
    lines = [f"# AI plan: {s['name']}", "",
             f"{s['file']}: {s['arch']}, {s['params_b']} B parameters, {s['quant']} "
             f"({s['bits_per_weight']} bits/weight), {s['size_gib']} GiB, {s['n_layer']} layers, "
             f"trained context {s['n_ctx_train']}" + (f", MoE {s['experts_used']}/{s['experts']} experts"
                                                       if s["experts"] else "") + ".",
             f"KV cache: {s['kv_mib_per_1k_tokens_f16']} MiB per 1k tokens at f16.", "",
             f"Hardware: {hw.name}. Bandwidth assumptions: {hw.source}.", ""]
    if maxctx is not None:
        lines += [f"Largest context that fully offloads with a q8_0 KV cache: **{maxctx}** tokens.", ""]
    lines += ["| Config | GPU MiB / budget | CPU MiB | Fits | Est. generation t/s | Notes |", "|---|---|---|---|---|---|"]
    for p in plans:
        fit = "yes" if p.fits_gpu and p.fits_ram else ("RAM short" if not p.fits_ram else "no")
        lines.append(f"| {p.label} | {p.gpu_mib:.0f} / {p.budget_mib:.0f} | {p.cpu_mib:.0f} | {fit} | "
                     f"{p.est_tg if p.est_tg is not None else '-'} | {'; '.join(p.notes)} |")
    best = next((p for p in plans if p.fits_gpu and p.fits_ram), None)
    if best:
        lines += ["", "Recommended start (verify with `apex ai sweep`):", "", "```bash",
                  " ".join(server_command(m.path, best)), "```"]
        o = ollama_settings(best)
        lines += ["", "Ollama: " + "; ".join(o["modelfile"]) + "; env " +
                  ", ".join(f"{k}={v}" for k, v in o["env"].items()) + (f". {o['note']}" if o["note"] else "")]
    lines += ["", "Generation speed is a bandwidth estimate (bytes read per token / effective bandwidth). "
              "Prompt processing is compute-bound and is only measured, never estimated."]
    return "\n".join(lines)


# ------------------------------------------------------------------ sweep
@dataclass
class SweepResult:
    config: dict
    ok: bool
    pp: float | None = None
    tg: float | None = None
    pp_sd: float | None = None
    tg_sd: float | None = None
    vram_peak_mib: float | None = None
    seconds: float = 0.0
    error: str | None = None
    command: list[str] = field(default_factory=list)


def bench_command(exe: str, model: str, cfg: dict, n_prompt=512, n_gen=128, depth=0, reps=3) -> list[str]:
    cmd = [exe, "-m", model, "-ngl", str(cfg["ngl"]), "-fa", "1" if cfg["flash_attn"] else "0",
           "-ctk", cfg["cache_k"], "-ctv", cfg["cache_v"], "-p", str(n_prompt), "-n", str(n_gen),
           "-r", str(reps), "-o", "json"]
    if depth:
        cmd += ["-d", str(depth)]
    if cfg.get("n_cpu_moe"):
        cmd += ["-ncmoe", str(cfg["n_cpu_moe"])]
    if cfg.get("ubatch"):
        cmd += ["-ub", str(cfg["ubatch"])]
    return cmd


def parse_bench_json(out: str) -> tuple[dict, dict]:
    start = out.find("[")
    rows = json.loads(out[start:out.rfind("]") + 1]) if start >= 0 else []
    pp = next((r for r in rows if r.get("n_prompt", 0) > 0 and r.get("n_gen", 0) == 0), {})
    tg = next((r for r in rows if r.get("n_gen", 0) > 0 and r.get("n_prompt", 0) == 0), {})
    return pp, tg


def sweep_configs(m: GgufModel, hw: Hardware, ctx: int, reserve_mib: float = 350) -> list[dict]:
    """The planner's candidates plus their neighbours, so the measured optimum can
    differ from the estimated one: one layer more / fewer at the fit boundary, flash
    attention on/off for f16, and a q8_0 cache."""
    nl = m.n_layer
    cfgs: list[dict] = []

    def add(ngl, ck, fa, moe=0):
        c = {"ngl": max(0, min(ngl, nl + 1)), "cache_k": ck, "cache_v": ck, "flash_attn": fa, "n_cpu_moe": moe}
        if ck != "f16" and not fa:
            return
        if c not in cfgs:
            cfgs.append(c)
    for p in plan(m, hw, ctx, reserve_mib=reserve_mib)[:4]:
        add(p.ngl, p.cache_k, p.flash_attn, p.n_cpu_moe)
        if p.cache_k == "f16":
            add(p.ngl, "f16", not p.flash_attn, p.n_cpu_moe)
        if not p.full_offload:
            if p.n_cpu_moe:
                add(p.ngl, p.cache_k, True, max(0, p.n_cpu_moe - 1))
                add(p.ngl, p.cache_k, True, p.n_cpu_moe + 1)
            else:
                add(p.ngl + 1, p.cache_k, True)
                add(p.ngl - 1, p.cache_k, True)
    return cfgs


def run_sweep(exe: str, model_path: str, cfgs: list[dict], outdir: Path, depth: int = 0, n_prompt: int = 512,
              n_gen: int = 128, reps: int = 3, backend=None, timeout: float = 1800, runner=None,
              log=print) -> dict:
    """Run llama-bench once per configuration. A configuration that fails (out of memory)
    is a result too: it is kept with its error."""
    outdir = Path(outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    runner = runner or _run
    results: list[SweepResult] = []
    for i, cfg in enumerate(cfgs, 1):
        cmd = bench_command(exe, model_path, cfg, n_prompt, n_gen, depth, reps)
        peak = [None]
        stop = _vram_watch(backend, peak)
        t0 = time.perf_counter()
        try:
            code, out, err = runner(cmd, timeout)
        except Exception as e:  # noqa: BLE001
            code, out, err = -1, "", f"{type(e).__name__}: {e}"
        finally:
            stop()
        r = SweepResult(cfg, False, seconds=round(time.perf_counter() - t0, 1), command=cmd, vram_peak_mib=peak[0])
        if code == 0:
            try:
                pp, tg = parse_bench_json(out)
                r.pp, r.pp_sd = pp.get("avg_ts"), pp.get("stddev_ts")
                r.tg, r.tg_sd = tg.get("avg_ts"), tg.get("stddev_ts")
                r.ok = r.tg is not None or r.pp is not None
                if not r.ok:
                    r.error = "no pp/tg rows in llama-bench output"
            except ValueError as e:
                r.error = f"unparseable output: {e}"
        else:
            msg = (err or out).strip()[-500:]
            r.error = ("out of memory: " if "out of memory" in msg.lower() or "alloc" in msg.lower() else "") + \
                f"exit {code}: {msg}"
        log(f"[ai] {i}/{len(cfgs)} {_cfg_label(cfg)}: " +
            (f"pp {r.pp} t/s, tg {r.tg} t/s" if r.ok else f"FAILED {r.error[:120]}"))
        results.append(r)
    return {"model": model_path, "depth": depth, "n_prompt": n_prompt, "n_gen": n_gen, "reps": reps,
            "created": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
            "results": [asdict(x) for x in results]}


def best_of(sweep: dict, objective: str = "tg") -> dict | None:
    ok = [r for r in sweep["results"] if r["ok"]]
    if not ok:
        return None
    if objective == "pp":
        return max(ok, key=lambda r: r["pp"] or 0)
    if objective == "balanced":
        return max(ok, key=lambda r: math.sqrt((r["pp"] or 0) * (r["tg"] or 0)))
    return max(ok, key=lambda r: r["tg"] or 0)


def sweep_markdown(sweep: dict, objective: str) -> str:
    best = best_of(sweep, objective)
    lines = [f"# AI sweep: {Path(sweep['model']).name}", "",
             f"llama-bench, pp{sweep['n_prompt']} / tg{sweep['n_gen']}, context depth {sweep['depth']}, "
             f"{sweep['reps']} repetitions per configuration. Objective: {objective}.", "",
             "| Config | pp t/s | tg t/s | VRAM peak MiB | Result |", "|---|---|---|---|---|"]
    for r in sweep["results"]:
        mark = " **best**" if best is not None and r is best else ""
        lines.append(f"| {_cfg_label(r['config'])} | {_f(r['pp'], r['pp_sd'])} | {_f(r['tg'], r['tg_sd'])} | "
                     f"{r['vram_peak_mib'] or '-'} | {'ok' if r['ok'] else r['error'][:80]}{mark} |")
    if best:
        cfg = best["config"]
        p = Plan(0, cfg["cache_k"], cfg["cache_v"], cfg["flash_attn"], cfg["ngl"], cfg.get("n_cpu_moe", 0))
        cmd = server_command(sweep["model"], p)
        i = cmd.index("-c")
        cmd[i + 1] = "<your context>"
        lines += ["", "Measured best, as a server command:", "", "```bash", " ".join(cmd), "```"]
    else:
        lines += ["", "No configuration ran. Check the errors above (path, build, or every config out of memory)."]
    return "\n".join(lines)


def _f(v, sd):
    if v is None:
        return "-"
    return f"{v:.1f}" + (f" ± {sd:.1f}" if sd else "")


def _cfg_label(c: dict) -> str:
    s = f"ngl={c['ngl']} kv={c['cache_k']}/{c['cache_v']} fa={'on' if c['flash_attn'] else 'off'}"
    return s + (f" n-cpu-moe={c['n_cpu_moe']}" if c.get("n_cpu_moe") else "")


def _run(cmd, timeout):
    flags = 0x08000000 if os.name == "nt" else 0
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, creationflags=flags,
                       encoding="utf-8", errors="replace")
    return p.returncode, p.stdout, p.stderr


def _vram_watch(backend, peak):
    """Poll NVML used VRAM in a thread while llama-bench runs; returns a stop function."""
    if backend is None:
        return lambda: None
    import threading
    stop = threading.Event()

    def loop():
        while not stop.is_set():
            try:
                u = backend.sample().mem_used_mib
                if u is not None and (peak[0] is None or u > peak[0]):
                    peak[0] = u
            except Exception:  # noqa: BLE001
                return
            stop.wait(0.25)
    th = threading.Thread(target=loop, daemon=True)
    th.start()

    def end():
        stop.set()
        th.join(timeout=2)
    return end


# ------------------------------------------------------------------ evidence
AI_EVIDENCE = "ai_evidence.json"


def record_evidence(state_dir: Path, sweep: dict, objective: str, machine: str) -> dict | None:
    """Keep the measured best per model file: what the AI profile and launcher use."""
    best = best_of(sweep, objective)
    if not best:
        return None
    p = Path(state_dir) / AI_EVIDENCE
    try:
        data = json.loads(p.read_text())
    except (OSError, ValueError):
        data = {}
    key = Path(sweep["model"]).name
    data[key] = {"machine": machine, "objective": objective, "config": best["config"], "pp": best["pp"],
                 "tg": best["tg"], "depth": sweep["depth"], "measured": sweep["created"],
                 "model_path": sweep["model"], "ctx": sweep.get("ctx")}
    p.write_text(json.dumps(data, indent=2))
    return data[key]


def simulated_runner(model: GgufModel, hw: Hardware):
    """For --simulate and tests: answers like llama-bench from the planner's own model.
    Out of memory when the plan does not fit; tg from the bandwidth estimate with a
    small flash-attention effect. It proves the plumbing, not the numbers."""
    def runner(cmd, timeout):
        g = lambda flag, d=None: cmd[cmd.index(flag) + 1] if flag in cmd else d  # noqa: E731
        fa = g("-fa") == "1"
        ck, cv = g("-ctk", "f16"), g("-ctv", "f16")
        if cv != "f16" and not fa:
            return 1, "", "V cache quantization requires flash_attn"
        depth = int(g("-d", 0) or 0)
        p = evaluate(model, hw, max(depth + 640, 4096), ck, cv, fa, int(g("-ngl")), int(g("-ncmoe", 0) or 0))
        if not p.fits_gpu:
            return 1, "", f"cudaMalloc failed: out of memory (needs {p.gpu_mib} MiB, budget {p.budget_mib})"
        tg = (p.est_tg or 1) * (1.03 if fa else 1.0)
        pp = 25 * (p.est_tg or 1) * (1.1 if fa else 1.0) * (1 if p.full_offload else 0.4)
        rows = [{"n_prompt": int(g("-p")), "n_gen": 0, "avg_ts": round(pp, 2), "stddev_ts": round(pp * 0.01, 2)},
                {"n_prompt": 0, "n_gen": int(g("-n")), "avg_ts": round(tg, 2), "stddev_ts": round(tg * 0.01, 2)}]
        return 0, json.dumps(rows), ""
    return runner
