"""``apex ai``: local AI optimiser (llama.cpp / Ollama)."""

from __future__ import annotations

import json
from pathlib import Path

from .. import ai
from .common import machine_label, optional_backend, results_dir, state_dir


def _hw(args):
    if args.vram_gb or args.preset:
        base = {"laptop": ai.LAPTOP, "desktop": ai.DESKTOP}.get(args.preset or "laptop")
        hw = ai.Hardware(base.name, base.vram_mib, None, base.ram_mib, None, base.gpu_bw_gbps, base.cpu_bw_gbps,
                         base.source)
        if args.vram_gb:
            hw.vram_mib, hw.name = args.vram_gb * 1024, f"{args.vram_gb:g} GB VRAM (given)"
        if args.ram_gb:
            hw.ram_mib = args.ram_gb * 1024
        return hw
    hw = ai.detect_hardware(optional_backend(args), args.ram_channels, args.mts, args.gpu_bw)
    if not hw.vram_mib:
        hw.vram_mib = ai.LAPTOP.vram_mib
        hw.name += " (no NVIDIA GPU found: assuming 8 GB; pass --vram-gb)"
    if args.ram_gb:
        hw.ram_mib = args.ram_gb * 1024
    return hw


def cmd_inspect(args) -> int:
    m = ai.read_gguf(args.model)
    print(json.dumps(m.summary(), indent=2))
    return 0


def cmd_plan(args) -> int:
    m = ai.read_gguf(args.model)
    hw = _hw(args)
    plans = ai.plan(m, hw, args.ctx, tuple(args.cache.split(",")), args.reserve)
    md = ai.plan_markdown(m, hw, plans, ai.max_context(m, hw, reserve_mib=args.reserve))
    print(md)
    if args.out:
        Path(args.out).mkdir(parents=True, exist_ok=True)
        (Path(args.out) / "plan.md").write_text(md)
    return 0


def cmd_models(args) -> int:
    hw = _hw(args)
    rows = []
    for f in sorted(Path(args.dir).rglob("*.gguf")):
        if "mmproj" in f.name.lower():
            continue
        try:
            m = ai.read_gguf(f)
        except (ai.GgufError, OSError) as e:
            rows.append((f.name, None, str(e)))
            continue
        best = ai.plan(m, hw, args.ctx, reserve_mib=args.reserve)[0]
        rows.append((f.name, (m, best), ""))
    ok = sorted((r for r in rows if r[1]), key=lambda r: (not (r[1][1].fits_gpu and r[1][1].full_offload),
                                                         -(r[1][1].est_tg or 0)))
    print(f"Models in {args.dir} at {args.ctx} tokens of context on {hw.name}:\n")
    print("| Model | Params | Quant | Size GiB | Best config | Fully on GPU | Est. gen t/s |")
    print("|---|---|---|---|---|---|---|")
    for name, (m, p), _ in ok:
        s = m.summary()
        print(f"| {name} | {s['params_b']} B | {s['quant']} | {s['size_gib']} | {p.label} | "
              f"{'yes' if p.full_offload and p.fits_gpu else 'no'} | {p.est_tg} |")
    for name, _, err in (r for r in rows if not r[1]):
        print(f"| {name} | unreadable: {err} | | | | | |")
    print("\nEstimates rank the candidates; `apex ai sweep` measures the ones you care about.")
    return 0


def cmd_sweep(args) -> int:
    m = ai.read_gguf(args.model)
    hw = _hw(args)
    cfgs = ai.sweep_configs(m, hw, args.ctx, args.reserve)
    backend = optional_backend(args)
    runner = ai.simulated_runner(m, hw) if args.simulate else None
    exe = args.exe or "llama-bench"
    if not args.simulate and not args.exe:
        print("Pass --exe with the path to llama-bench (CUDA build on the LOQ, Vulkan/ROCm on the desktop).")
        return 2
    print(f"Sweeping {len(cfgs)} configurations of {Path(args.model).name} with {exe}"
          f"{' (SIMULATED llama-bench)' if args.simulate else ''}. Nothing on the system is changed.")
    out = results_dir(args, "ai-sweep")
    sweep = ai.run_sweep(exe, str(args.model), cfgs, out, depth=args.depth, reps=args.reps, backend=backend,
                         runner=runner)
    sweep["hardware"] = hw.__dict__
    sweep["ctx"] = args.ctx
    sweep["simulated"] = bool(args.simulate)
    (out / "sweep.json").write_text(json.dumps(sweep, indent=2, default=str))
    md = ai.sweep_markdown(sweep, args.objective)
    (out / "sweep.md").write_text(md)
    print("\n" + md)
    from .. import evidence
    evidence.ledger_append(state_dir(args), "ai-sweep", out / "sweep.json",
                           {"model": Path(args.model).name, "simulated": bool(args.simulate),
                            "best": (ai.best_of(sweep, args.objective) or {}).get("config")})
    if not args.simulate:
        ev = ai.record_evidence(state_dir(args), sweep, args.objective, machine_label())
        if ev:
            print(f"\nSaved as evidence for {Path(args.model).name}: the 'ai' profile and launcher use it.")
    print(f"\nResults: {out}")
    return 0


def register(sub) -> None:
    s = sub.add_parser("ai", help="local AI optimiser: GGUF analysis, VRAM/KV planning, llama-bench sweeps")
    a = s.add_subparsers(dest="ai_cmd", required=True)

    def hw_args(p):
        p.add_argument("--ctx", type=int, default=8192, help="context length to plan for")
        p.add_argument("--vram-gb", type=float, help="plan for this much VRAM instead of detecting it")
        p.add_argument("--ram-gb", type=float, help="system RAM to plan with")
        p.add_argument("--preset", choices=["laptop", "desktop"], help="plan for the LOQ or the RX 6700 XT desktop")
        p.add_argument("--ram-channels", type=int, help="1 or 2 (for the CPU bandwidth estimate)")
        p.add_argument("--mts", type=int, help="RAM speed, e.g. 5600")
        p.add_argument("--gpu-bw", type=float, help="measured VRAM bandwidth in GB/s (from apex bench)")
        p.add_argument("--reserve", type=float, default=350, help="MiB kept for the CUDA context (estimate)")
        p.add_argument("--out")

    p = a.add_parser("inspect", help="read a GGUF header: architecture, size, attention, experts")
    p.add_argument("model")
    p.set_defaults(fn=cmd_inspect)
    p = a.add_parser("plan", help="what fits where, and the estimated generation speed")
    p.add_argument("model")
    p.add_argument("--cache", default="f16,q8_0", help="KV cache types to consider")
    hw_args(p)
    p.set_defaults(fn=cmd_plan)
    p = a.add_parser("models", help="rank every GGUF in a folder for this machine")
    p.add_argument("dir")
    hw_args(p)
    p.set_defaults(fn=cmd_models)
    p = a.add_parser("sweep", help="measure the candidate configurations with llama-bench")
    p.add_argument("model")
    p.add_argument("--exe", help="path to llama-bench")
    p.add_argument("--depth", type=int, default=0, help="tokens already in context while measuring (llama-bench -d)")
    p.add_argument("--reps", type=int, default=3)
    p.add_argument("--objective", choices=["tg", "pp", "balanced"], default="tg")
    hw_args(p)
    p.set_defaults(fn=cmd_sweep)
