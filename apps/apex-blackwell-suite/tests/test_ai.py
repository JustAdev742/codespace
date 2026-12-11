import json
import struct

import pytest

from apex import ai

Q4_K, F32, Q8_0 = 12, 0, 8


def _s(b: bytearray, text: str):
    raw = text.encode()
    b += struct.pack("<Q", len(raw)) + raw


def write_gguf(path, meta: dict, tensors: list[tuple[str, list[int], int]], sparse=True):
    """Minimal GGUF v3 writer. Data is a sparse hole of the right size."""
    b = bytearray(struct.pack("<IIQQ", ai.GGUF_MAGIC, 3, len(tensors), len(meta)))
    for k, v in meta.items():
        _s(b, k)
        if isinstance(v, str):
            b += struct.pack("<I", 8)
            _s(b, v)
        elif isinstance(v, float):
            b += struct.pack("<If", 6, v)
        elif isinstance(v, list) and v and isinstance(v[0], str):
            b += struct.pack("<IIQ", 9, 8, len(v))
            for x in v:
                _s(b, x)
        elif isinstance(v, list):
            b += struct.pack("<IIQ", 9, 4, len(v)) + struct.pack("<" + "I" * len(v), *v)
        else:
            b += struct.pack("<II", 4, v)
    off = 0
    for name, dims, t in tensors:
        _s(b, name)
        b += struct.pack("<I", len(dims)) + struct.pack("<" + "Q" * len(dims), *dims)
        b += struct.pack("<IQ", t, off)
        _, blk, bts = ai.GGML_TYPES[t]
        n = 1
        for d in dims:
            n *= d
        off += ((n + blk - 1) // blk * bts + 31) // 32 * 32
    pad = (-len(b)) % 32
    b += b"\0" * pad
    with open(path, "wb") as f:
        f.write(b)
        f.truncate(len(b) + off)
    return path


def llama8b(path, n_layer=32, expert=False):
    meta = {"general.architecture": "llama", "general.name": "Test-8B", "llama.block_count": n_layer,
            "llama.context_length": 131072, "llama.embedding_length": 4096, "llama.attention.head_count": 32,
            "llama.attention.head_count_kv": 8, "tokenizer.ggml.tokens": ["a", "b", "c"], "llama.vocab_size": 128256}
    t = [("token_embd.weight", [4096, 128256], Q4_K), ("output_norm.weight", [4096], F32),
         ("output.weight", [4096, 128256], Q8_0)]
    for i in range(n_layer):
        p = f"blk.{i}."
        t += [(p + "attn_norm.weight", [4096], F32), (p + "attn_q.weight", [4096, 4096], Q4_K),
              (p + "attn_k.weight", [4096, 1024], Q4_K), (p + "attn_v.weight", [4096, 1024], Q4_K),
              (p + "attn_output.weight", [4096, 4096], Q4_K), (p + "ffn_norm.weight", [4096], F32)]
        if expert:
            t += [(p + "ffn_gate_inp.weight", [4096, 8], F32),
                  (p + "ffn_gate_exps.weight", [4096, 14336, 8], Q4_K),
                  (p + "ffn_up_exps.weight", [4096, 14336, 8], Q4_K),
                  (p + "ffn_down_exps.weight", [14336, 4096, 8], Q4_K)]
        else:
            t += [(p + "ffn_gate.weight", [4096, 14336], Q4_K), (p + "ffn_up.weight", [4096, 14336], Q4_K),
                  (p + "ffn_down.weight", [14336, 4096], Q4_K)]
    if expert:
        meta.update({"llama.expert_count": 8, "llama.expert_used_count": 2})
    return write_gguf(path, meta, t)


HW = ai.Hardware("test 8 GB", 8151, None, 16384, 12000, 384 * 0.8, 44.8 * 0.6)


def test_read_gguf_geometry(tmp_path):
    m = ai.read_gguf(llama8b(tmp_path / "m.gguf"))
    assert m.arch == "llama" and m.n_layer == 32 and m.n_head_kv(0) == 8 and m.head_dim_k == 128
    assert m.n_vocab == 3                     # the tokenizer array wins over vocab_size
    assert 7.9 < m.params / 1e9 < 8.2
    assert m.quant == "Q4_K" and 4.4 < m.bits_per_weight < 4.8
    assert not m.warnings                     # offsets agree with the type table
    # 32 layers x 8 kv heads x (128 + 128) x 2 bytes = 128 KiB per token
    assert m.kv_bytes_per_token() == 32 * 8 * 256 * 2
    assert m.kv_bytes_per_token("q8_0", "q8_0") == pytest.approx(32 * 8 * 256 * 34 / 32)


def test_rejects_non_gguf_and_truncation(tmp_path):
    bad = tmp_path / "x.gguf"
    bad.write_bytes(b"NOPE" + b"\0" * 60)
    with pytest.raises(ai.GgufError):
        ai.read_gguf(bad)
    p = llama8b(tmp_path / "t.gguf", n_layer=2)
    with open(p, "r+b") as f:
        f.truncate(p.stat().st_size // 2)
    assert any("shorter" in w for w in ai.read_gguf(p).warnings)


def test_plan_full_offload_and_context_limit(tmp_path):
    m = ai.read_gguf(llama8b(tmp_path / "m.gguf"))
    best = ai.plan(m, HW, ctx=8192)[0]
    assert best.full_offload and best.fits_gpu and best.cache_k == "f16"
    # ~4.5 GB of weights read per token at 307 GB/s effective -> roughly 60-70 t/s
    assert 50 < best.est_tg < 80
    big = ai.plan(m, HW, ctx=32768)
    assert not big[-1].fits_gpu or big[0].cache_k == "q8_0" or not big[0].full_offload
    mc = ai.max_context(m, HW)
    assert 16384 <= mc < 65536 and mc % 1024 == 0
    assert ai.evaluate(m, HW, mc, "q8_0", "q8_0", True, 33).fits_gpu
    assert not ai.evaluate(m, HW, mc + 1024, "q8_0", "q8_0", True, 33).fits_gpu


def test_partial_offload_is_slower_and_quantised_v_needs_fa(tmp_path):
    m = ai.read_gguf(llama8b(tmp_path / "m.gguf"))
    full = ai.evaluate(m, HW, 4096, "f16", "f16", True, 33)
    half = ai.evaluate(m, HW, 4096, "f16", "f16", True, 16)
    assert half.gpu_mib < full.gpu_mib and half.cpu_mib > full.cpu_mib
    assert half.est_tg < full.est_tg / 2      # the CPU half dominates the time per token
    with pytest.raises(ValueError):
        ai.evaluate(m, HW, 4096, "q8_0", "q8_0", False, 33)


def test_moe_prefers_expert_offload(tmp_path):
    m = ai.read_gguf(llama8b(tmp_path / "moe.gguf", n_layer=16, expert=True))
    assert m.n_expert == 8 and sum(m.expert_bytes()) > 0.8 * sum(m.layer_bytes())
    plans = ai.plan(m, HW, ctx=8192)
    best = plans[0]
    assert best.fits_gpu and best.n_cpu_moe > 0 and best.ngl == m.n_layer + 1
    # expert offload beats dropping whole layers: attention and shared weights stay on the GPU
    layer_plan = next(p for p in plans if p.n_cpu_moe == 0 and p.fits_gpu)
    assert best.est_tg > layer_plan.est_tg
    cmd = ai.server_command("moe.gguf", best)
    assert "--n-cpu-moe" in cmd and "-fa" in cmd


def test_plan_markdown_and_ollama(tmp_path):
    m = ai.read_gguf(llama8b(tmp_path / "m.gguf"))
    plans = ai.plan(m, HW, ctx=8192)
    md = ai.plan_markdown(m, HW, plans, ai.max_context(m, HW))
    assert "Recommended start" in md and "llama-server" in md and "estimate" in md
    o = ai.ollama_settings(plans[0])
    assert "PARAMETER num_ctx 8192" in o["modelfile"] and o["env"]["OLLAMA_FLASH_ATTENTION"] == "1"


def fake_llama_bench(max_gpu_layers):
    """Stands in for llama-bench: OOM above a layer count, faster with more layers."""
    calls = []

    def runner(cmd, timeout):
        calls.append(cmd)
        ngl = int(cmd[cmd.index("-ngl") + 1])
        fa = cmd[cmd.index("-fa") + 1] == "1"
        if ngl > max_gpu_layers:
            return 1, "", "ggml_backend_cuda_buffer_type_alloc_buffer: allocating 7000 MiB on device 0: cudaMalloc failed: out of memory"
        tg = 20 + ngl * 1.5 + (2 if fa else 0)
        rows = [{"n_prompt": 512, "n_gen": 0, "avg_ts": 900.0 + ngl, "stddev_ts": 5.0},
                {"n_prompt": 0, "n_gen": 128, "avg_ts": tg, "stddev_ts": 0.3}]
        return 0, "log line\n" + json.dumps(rows), ""
    return runner, calls


def test_sweep_keeps_failures_and_picks_measured_best(tmp_path):
    m = ai.read_gguf(llama8b(tmp_path / "m.gguf"))
    cfgs = ai.sweep_configs(m, HW, ctx=32768)
    assert len(cfgs) >= 3
    assert all(c["flash_attn"] for c in cfgs if c["cache_v"] != "f16")
    runner, calls = fake_llama_bench(max_gpu_layers=30)
    sweep = ai.run_sweep("llama-bench", str(m.path), cfgs, tmp_path / "out", runner=runner, log=lambda *_: None)
    fails = [r for r in sweep["results"] if not r["ok"]]
    oks = [r for r in sweep["results"] if r["ok"]]
    assert oks and all("out of memory" in r["error"] for r in fails)
    best = ai.best_of(sweep, "tg")
    assert best["config"]["ngl"] <= 30 and best["tg"] == max(r["tg"] for r in oks)
    assert "-ngl" in calls[0] and "-o" in calls[0]
    md = ai.sweep_markdown(sweep, "tg")
    assert "**best**" in md and "<your context>" in md
    ev = ai.record_evidence(tmp_path, sweep, "tg", "test")
    assert json.loads((tmp_path / ai.AI_EVIDENCE).read_text())["m.gguf"]["tg"] == ev["tg"]


def test_bench_command_flags():
    cmd = ai.bench_command("lb", "m.gguf", {"ngl": 99, "cache_k": "q8_0", "cache_v": "q8_0", "flash_attn": True,
                                            "n_cpu_moe": 4}, depth=4096)
    assert cmd[cmd.index("-d") + 1] == "4096" and cmd[cmd.index("-ncmoe") + 1] == "4"
    assert cmd[cmd.index("-ctk") + 1] == "q8_0" and cmd[cmd.index("-fa") + 1] == "1"


def test_cli_ai_commands(tmp_path, capsys):
    from apex.cli import main
    from apex import evidence
    m = llama8b(tmp_path / "m.gguf")
    st = str(tmp_path / "st")
    base = ["--simulate", "--state-dir", st]
    assert main(base + ["ai", "inspect", str(m)]) == 0
    assert '"arch": "llama"' in capsys.readouterr().out
    assert main(base + ["ai", "plan", str(m), "--ctx", "16384"]) == 0
    assert "Recommended start" in capsys.readouterr().out
    assert main(base + ["ai", "models", str(tmp_path), "--preset", "desktop"]) == 0
    assert "m.gguf" in capsys.readouterr().out
    assert main(base + ["ai", "sweep", str(m), "--out", str(tmp_path / "sw")]) == 0
    sweep = json.loads((tmp_path / "sw" / "sweep.json").read_text())
    assert sweep["simulated"] and any(r["ok"] for r in sweep["results"])
    assert [e["kind"] for e in evidence.ledger(tmp_path / "st")] == ["ai-sweep"]
    assert not (tmp_path / "st" / ai.AI_EVIDENCE).exists()     # simulated sweeps are never evidence
