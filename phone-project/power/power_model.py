#!/usr/bin/env python3
"""Battery-life model: scenario power budgets -> hours per charge.

Reads power_budget.yaml (all inputs are labelled estimates) and reports load
power, battery power after conversion loss, hours per charge, and heat. For the
LLM scenario it also reports weight sweeps per charge using the tier model.

Usage: power_model.py [--out power/results/power.json]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import yaml


def main() -> None:
    here = Path(__file__).resolve().parent
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(here / "results/power.json"))
    ap.add_argument("--soc-scale", type=float, default=1.0,
                    help="multiply SoC compute loads (soc*, cpu, npu*) by this; scenarios at the thermal ceiling keep their power")
    ap.add_argument("--llm-model", default=None, help="tier-model row whose Tier W x8 rate the LLM scenario uses")
    args = ap.parse_args()
    cfg = yaml.safe_load((here / "power_budget.yaml").read_text())
    b = cfg["battery"]
    usable_wh = b["nominal_wh"] * b["usable_fraction"]
    res = {"battery_usable_wh": usable_wh, "conversion_efficiency": b["conversion_efficiency"], "scenarios": {}}
    print(f"{'scenario':30s} {'load W':>7s} {'battery W':>9s} {'hours':>7s}")
    for name, parts in cfg["scenarios"].items():
        parts = {k: (v * args.soc_scale if (k.startswith(("soc", "cpu", "npu")) and "ceiling" not in k and "always_on" not in k) else v)
                 for k, v in parts.items()}
        load = sum(parts.values()) / 1000.0
        batt = load / b["conversion_efficiency"]
        res["scenarios"][name] = {"load_w": round(load, 3), "battery_w": round(batt, 3), "hours": round(usable_wh / batt, 1),
                                  "largest_load": max(parts, key=parts.get)}
        print(f"{name:30s} {load:7.2f} {batt:9.2f} {usable_wh / batt:7.1f}")
    tier = here.parent / "verification/results/memory_tier_model.json"
    if tier.exists():
        tj = json.loads(tier.read_text())
        sweeps_s = tj["tier_w_8B_4bit_8ch"]["sweeps_per_s"]
        if args.llm_model:
            sweeps_s = next(m for m in tj["models"] if m["model"] == args.llm_model)["stores"]["Tier W x8"]["sweeps_per_s"]
        res["llm_model"] = args.llm_model or "8B, 4-bit"
        res["soc_scale"] = args.soc_scale
        hours = res["scenarios"]["llm_generation_8b_tier_w"]["hours"]
        res["llm_sweeps_per_charge"] = round(sweeps_s * 3600 * hours)
        res["llm_joule_per_sweep_whole_phone"] = round(res["scenarios"]["llm_generation_8b_tier_w"]["battery_w"] / sweeps_s, 2)
        print(f"LLM: {sweeps_s} sweeps/s -> {res['llm_sweeps_per_charge']:,} weight sweeps per charge, "
              f"{res['llm_joule_per_sweep_whole_phone']} J per sweep for the whole phone")
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(res, indent=2))
    print("wrote", args.out)


if __name__ == "__main__":
    main()
