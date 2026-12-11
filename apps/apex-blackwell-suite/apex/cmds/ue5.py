"""``apex ue5``: Unreal Engine 5 pipeline optimiser."""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path

from .. import evidence, ue5
from .common import machine_label, optional_backend, results_dir, state_dir


def _machine(args):
    if getattr(args, "preset", None):
        return {"laptop": ue5.LAPTOP, "desktop": ue5.DESKTOP}[args.preset]
    m = ue5.detect_machine(optional_backend(args), getattr(args, "ram_channels", None))
    return m


def _context(args) -> ue5.Context:
    return ue5.gather(Path(args.project), args.engine, _machine(args),
                      measure_ddc=not getattr(args, "no_ddc_size", False))


def cmd_discover(args) -> int:
    engines = ue5.find_engines(extra=[args.engine] if args.engine else ())
    print("Engines found:" if engines else "No Unreal Engine install found (pass --engine).")
    for e in engines:
        print(f"  {e.version:<8} {e.source:<12} {e.root}{'' if e.as_dict()['editor_found'] else '  (no editor binary)'}")
    if not args.project:
        return 0
    c = _context(args)
    p = c.project
    print(f"\nProject {p.name}: {p.path}")
    print(f"  {'C++' if p.cpp else 'Blueprint-only'}, engine association '{p.association}' -> "
          + (f"{c.engine.version} at {c.engine.root}" if c.engine else "NOT FOUND"))
    print(f"  content: {p.content_files:,} files, {p.content_gb} GB, {p.maps} maps"
          + (f", World Partition ({p.external_actor_files:,} external actors)" if p.world_partition else ""))
    if p.plugins_enabled:
        print(f"  plugins enabled in .uproject: {', '.join(p.plugins_enabled[:12])}"
              + (" ..." if len(p.plugins_enabled) > 12 else ""))
    for what, info in c.locations.items():
        print(f"  {what}: {info.get('path')} - {info.get('free_gb', '?')} GB free of {info.get('total_gb', '?')}"
              f"{', ' + info['filesystem'] if info.get('filesystem') else ''}"
              f"{', ONEDRIVE' if info.get('onedrive') else ''}")
    print(f"  local DDC: {c.ddc.get('path', '?')} ({c.ddc.get('how', '?')})"
          + (f", {c.ddc['size_gb']} GB" if "size_gb" in c.ddc else ""))
    pred = ue5.predict_shader_workers(c.engine_cfg, c.machine.threads)
    print(f"  shader workers (predicted): {pred['workers']} on {c.machine.threads} threads - {pred['rule']}")
    if c.ubt["files"]:
        print(f"  BuildConfiguration.xml: {', '.join(f['file'] for f in c.ubt['files'])}")
    return 0


def cmd_audit(args) -> int:
    c = _context(args)
    findings = ue5.audit(c)
    md = ue5.audit_markdown(c, findings)
    print(md)
    out = results_dir(args, "ue5-audit")
    out.mkdir(parents=True, exist_ok=True)
    (out / "audit.md").write_text(md, encoding="utf-8")
    (out / "audit.json").write_text(json.dumps({
        "project": c.project.as_dict(), "engine": c.engine.as_dict() if c.engine else None,
        "machine": asdict(c.machine), "ddc": c.ddc, "locations": c.locations, "ubt": c.ubt,
        "pagefile": c.pagefile, "findings": [asdict(f) for f in findings]}, indent=2, default=str))
    evidence.ledger_append(state_dir(args), "ue5-audit", out / "audit.json",
                           {"project": c.project.name, "findings": len(findings),
                            "high": sum(f.severity == "high" for f in findings)})
    print(f"\nSaved: {out}")
    return 0


def _engine_or_fail(c: ue5.Context):
    if c.engine is None:
        print("The engine for this project was not found: pass --engine <folder that contains Engine\\>.")
        return None
    return c.engine


def cmd_suite(args) -> int:
    c = _context(args)
    eng = _engine_or_fail(c)
    if eng is None:
        return 2
    suite = ue5.bench_suite(eng, c.project, map_path=args.map, cold_ddc=args.cold_ddc,
                            cook_maps=args.cook_map or None)
    out = Path(args.out) if args.out else Path.cwd() / "apex-results" / f"ue5-suite-{c.project.name}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(suite, indent=2))
    print(f"Wrote {out} with: {', '.join(w['name'] for w in suite['workloads'])}")
    if not args.cold_ddc:
        print("  (no ue5_ddc_fill_cold: pass --cold-ddc <empty folder on the fast SSD> to include the shader benchmark)")
    print(f"\nStock baseline:   python -m apex lab run --suite \"{out}\" --label loq-stock")
    print(f"Best CPU profile: python -m apex profile compare --goal max_ue5 --plan \"{out}\"")
    return 0


def _parse_variant(text: str) -> tuple[str, dict]:
    name, _, body = text.partition("=")
    ov = {}
    for item in body.split(";"):
        k, _, v = item.rpartition("=")
        ue5.split_override(k)            # validates File:[Section]:Key
        ov[k] = v
    return name.strip(), ov


def cmd_tune(args) -> int:
    c = _context(args)
    threads = c.machine.threads
    pred = ue5.predict_shader_workers(c.engine_cfg, threads)["workers"]
    name = f"ue5_{args.workload}"
    if args.simulate:
        spec = {"type": "unreal", "name": name, "command": ["(simulated)"]}
        make = ue5.SimUnreal(threads=threads, ram_gb=c.machine.ram_gb or 16)
    else:
        eng = _engine_or_fail(c)
        if eng is None:
            return 2
        if args.workload == "ddc_fill_cold":
            if not args.cold_ddc:
                print("ddc_fill_cold needs --cold-ddc <empty folder on the fast SSD>.")
                return 2
            if eng.zen_default and not args.allow_zen:
                print(f"UE {eng.version} keeps its local DDC in a Zen store. APEX points this run at a fresh folder "
                      "with -LocalDataCachePath and UE-LocalDataCachePath (both documented by Epic). One forum report "
                      "says a different Zen data path made Zen clear the existing local cache; that cache only holds "
                      "rebuildable data (shaders, derived assets), but rebuilding it can take hours. Close every "
                      "editor first, then rerun with --allow-zen if that is acceptable.")
                return 2
        specs = ue5.bench_specs(eng, c.project, map_path=args.map, cold_ddc=args.cold_ddc,
                                cook_maps=args.cook_map or None, include=(args.workload,))
        if not specs:
            print(f"{args.workload} does not apply to this project (C++ rebuild needs a C++ project).")
            return 2
        spec, make = specs[0], None
    variants = {"stock": {"overrides": {}, "expect_workers": pred}}
    for n in sorted({int(x) for x in args.workers.split(",") if x.strip()} if args.workers else []):
        if n != pred:
            variants[f"workers-{n}"] = {"overrides": ue5.workers_overrides(n, threads), "expect_workers": n}
    for v in args.variant or []:
        vname, ov = _parse_variant(v)
        variants[vname] = {"overrides": ov, "expect_workers": None}
    if len(variants) < 2:
        print("Nothing to compare: give --workers (e.g. 8,13,14) and/or --variant.")
        return 2
    out = results_dir(args, "ue5-tune")
    total = len(variants) * args.reps
    print(f"{total} runs of {name}: {', '.join(variants)} x {args.reps}, interleaved"
          f"{' (SIMULATED)' if args.simulate else ''}. Settings go on the command line; no file is edited.")
    t = ue5.run_tune(spec, variants, args.reps, out, make=make)
    t["simulated"] = bool(args.simulate)
    t["machine"] = asdict(c.machine)
    (out / "tune.json").write_text(json.dumps(t, indent=2, default=str))
    md = ue5.tune_markdown(t, bool(args.simulate))
    (out / "tune.md").write_text(md, encoding="utf-8")
    print("\n" + md)
    sd = state_dir(args)
    evidence.ledger_append(sd, "ue5-tune", out / "tune.json",
                           {"project": c.project.name, "workload": name, "simulated": bool(args.simulate),
                            "winner": t["summary"]["winner"]})
    if not args.simulate and ue5.record_evidence(sd, t, c.project, machine_label()):
        print("\nSaved as evidence: `apex ue5 apply` can now keep this setting.")
    print(f"\nResults: {out}")
    return 0


def cmd_apply(args) -> int:
    sd = state_dir(args)
    if args.tune:
        t = json.loads(Path(args.tune).read_text())
        if t.get("simulated"):
            print("That tune was simulated: there is nothing measured to apply.")
            return 2
        w = t["summary"]["winner"]
        if not w:
            print("That tune found no winner (stock was as fast): nothing to apply.")
            return 1
        ev = {"variant": w, "overrides": t["summary"]["variants"][w]["overrides"],
              "delta_pct": t["summary"]["variants"][w]["delta_pct"], "workload": t["spec"]["name"]}
    else:
        ev = ue5.latest_evidence(sd, ue5.read_project(Path(args.project)).path if args.project else None)
        if not ev:
            print("No measured UE5 setting yet: run `apex ue5 tune` first. APEX only keeps settings that measured "
                  "faster.")
            return 1
    print(f"Keeping '{ev['variant']}' ({ev['delta_pct']:+.1f}% on {ev['workload']}):")
    for k, v in ev["overrides"].items():
        print(f"  {k} = {v}")
    try:
        man = ue5.apply_overrides(sd, ev["overrides"],
                                  f"{ev['variant']} {ev['delta_pct']:+.1f}% on {ev['workload']}")
    except OSError as e:
        print(f"apex ue5 apply: nothing written: {e}")
        return 1
    for path, rec in man["files"].items():
        print(f"Wrote {path} (original {'saved as ' + rec['original'] if rec['original'] else 'did not exist'}).")
    print("This file applies to every UE project for your Windows user. Undo: python -m apex ue5 revert")
    evidence.ledger_append(sd, "ue5-apply", None, {"variant": ev["variant"], "overrides": ev["overrides"]})
    return 0


def cmd_revert(args) -> int:
    for n in ue5.revert(state_dir(args), force=args.force):
        print(n)
    evidence.ledger_append(state_dir(args), "ue5-revert", None, {"force": bool(args.force)})
    return 0


def cmd_logs(args) -> int:
    p = ue5.read_project(Path(args.project))
    files = ue5.project_logs(p.dir, last=args.last)
    if not files:
        print(f"No logs in {p.dir / 'Saved' / 'Logs'}.")
        return 1
    keys = list(ue5.LOG_PATTERNS)
    print("| Log | " + " | ".join(keys) + " | max shaders queued |")
    print("|---" * (len(keys) + 2) + "|")
    for f in files:
        r = ue5.scan_log(f)
        if "error" in r:
            print(f"| {f.name} | unreadable: {r['error']} |")
            continue
        print(f"| {f.name} | " + " | ".join(str(r["counts"][k]) for k in keys) + f" | {r['max_shaders_queued']} |")
    print("\nPattern matches are pointers, not proof: UE's wording changes between versions.")
    return 0


def _friendly(fn):
    def run(args) -> int:
        try:
            return fn(args)
        except (FileNotFoundError, json.JSONDecodeError, ValueError) as e:
            print(f"apex ue5: {e}")
            return 2
    return run


def register(sub) -> None:
    s = sub.add_parser("ue5", help="Unreal Engine 5 pipeline optimiser: audit, benchmark suite, measured tuning")
    a = s.add_subparsers(dest="ue5_cmd", required=True)

    def proj(p, required=True):
        p.add_argument("--project", required=required, help=".uproject file or its folder")
        p.add_argument("--engine", help="engine folder (contains Engine\\) if it is not found automatically")
        p.add_argument("--preset", choices=["laptop", "desktop"], help="audit for the LOQ or the desktop's hardware")
        p.add_argument("--ram-channels", type=int, help="1 or 2, if known")
        p.add_argument("--no-ddc-size", action="store_true", help="do not measure the DDC folder size")

    def bench(p):
        p.add_argument("--map", help="map to open, e.g. /Game/Maps/NewYork")
        p.add_argument("--cook-map", action="append", help="cook only these maps (repeatable)")
        p.add_argument("--cold-ddc", help="empty folder for cold shader/DDC runs (APEX deletes what it puts there)")

    p = a.add_parser("discover", help="engines, project, storage locations, DDC")
    proj(p, required=False)
    p.set_defaults(fn=_friendly(cmd_discover))
    p = a.add_parser("audit", help="hardware-aware findings, each with the benchmark that proves it")
    proj(p)
    p.add_argument("--out")
    p.set_defaults(fn=_friendly(cmd_audit))
    p = a.add_parser("suite", help="write a UE5 benchmark suite for apex lab / profile compare")
    proj(p)
    bench(p)
    p.add_argument("--out", help="suite file to write")
    p.set_defaults(fn=_friendly(cmd_suite))
    p = a.add_parser("tune", help="measure setting variants (passed on the command line, no file edits)")
    proj(p)
    bench(p)
    p.add_argument("--workload", choices=ue5.WORKLOADS, default="ddc_fill_cold")
    p.add_argument("--workers", help="shader worker counts to try, e.g. 8,13,14")
    p.add_argument("--variant", action="append",
                   help="custom variant: NAME=Engine:[Section]:Key=Value;Engine:[Section]:Key2=Value2")
    p.add_argument("--reps", type=int, default=3)
    p.add_argument("--allow-zen", action="store_true", help="accept the Zen local-DDC caveat for cold runs")
    p.add_argument("--out")
    p.set_defaults(fn=_friendly(cmd_tune))
    p = a.add_parser("apply", help="keep the measured winner in your per-user UserEngine.ini")
    p.add_argument("--project", help="use the latest evidence for this project")
    p.add_argument("--tune", help="tune.json to take the winner from")
    p.set_defaults(fn=_friendly(cmd_apply))
    p = a.add_parser("revert", help="put UserEngine.ini back as it was before APEX")
    p.add_argument("--force", action="store_true", help="revert even if the file changed since APEX wrote it")
    p.set_defaults(fn=_friendly(cmd_revert))
    p = a.add_parser("logs", help="count GPU crashes, out-of-memory and over-budget lines in the project's logs")
    p.add_argument("--project", required=True)
    p.add_argument("--last", type=int, default=5)
    p.set_defaults(fn=_friendly(cmd_logs))
