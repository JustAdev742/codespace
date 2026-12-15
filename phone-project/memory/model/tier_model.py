#!/usr/bin/env python3
"""Analytical model of the Strata memory tiers for on-device LLM decode.

LLM decode reads every weight once per token, so with enough lanes the token
rate is set by how fast the weight store can be read, and the energy by what
each bit costs to move. This model compares three places to keep the weights:

  DRAM    conventional: weights resident in LPDDR5X (needs extra DRAM for the model)
  UFS     weights streamed from an ordinary UFS device each token
  Tier W  raw NAND on N parallel channels, SLC mode, driven by strata_carousel

and reports rate, I/O energy, cost, and for Tier W the read-disturb / refresh /
endurance budget. Every input is in tier_inputs.yaml with its confidence level;
nothing here is a measurement of hardware. `--sensitivity` re-evaluates Tier W
at the low and high end of each uncertain input.

Usage: tier_model.py [--inputs FILE] [--out results.json]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import yaml

GB = 1e9


def val(d, key, which="value"):
    e = d[key]
    return e.get(which, e["value"])


def scale_bits(m, inp) -> float:
    return m.get("scale_bits", val(inp["weights"], "scale_bits_per_weight"))


def bytes_per_sweep(m, inp, ecc_rate=1.0) -> float:
    """Bytes read per token: every weight except the token embedding, of which one row is read."""
    return m["params"] * (m["streamed_bits"] + scale_bits(m, inp)) / 8 / ecc_rate


def stored_bytes(m, inp, ecc_rate=1.0) -> float:
    return m.get("stored_params", m["params"]) * (m["stored_bits"] + scale_bits(m, inp)) / 8 / ecc_rate


def tier_w(m, inp, channels, pick=lambda d, k: val(d, k)) -> dict:
    n = inp["nand"]
    ecc = pick(n, "ecc_code_rate")
    b = bytes_per_sweep(m, inp, ecc)
    die_rate = pick(n, "planes_per_die") * pick(n, "page_bytes") / (pick(n, "tr_slc_us") * 1e-6)
    ch_rate = min(pick(n, "channel_gb_s") * GB, die_rate)
    rate = channels * ch_rate
    sweep_s = b / rate
    read_j = channels * pick(n, "read_mw_per_die") * 1e-3 * sweep_s
    # read disturb: one sweep = one read of every page in every block of the extents
    sweeps_per_refresh = pick(n, "read_disturb_reads_per_block") / pick(n, "pages_per_block_slc")
    image = stored_bytes(m, inp, ecc)
    prog_rate = channels * pick(n, "program_mb_s_per_die") * 1e6
    refresh_s = image / prog_rate
    refresh_j = channels * pick(n, "program_mw_per_die") * 1e-3 * refresh_s
    sweeps_day = pick(inp["usage"], "sweeps_per_day")
    refreshes_day = sweeps_day / sweeps_per_refresh
    slc_gb = inp["flash_total_gb_tlc"] * pick(n, "slc_capacity_fraction")
    pool_gb = slc_gb * pick(inp["usage"], "rotation_pool_fraction")
    positions = max(1.0, pool_gb * GB / image)
    life_refreshes = positions * pick(n, "pe_cycles_slc")
    slc_price = pick(n, "price_usd_per_gb_tlc") / pick(n, "slc_capacity_fraction") * pick(n, "package_test_adder")
    return {
        "bytes_per_sweep_gb": round(b / GB, 2), "stream_rate_gb_s": round(rate / GB, 1),
        "sweeps_per_s": round(1 / sweep_s, 2), "io_joule_per_sweep": round(read_j, 3),
        "sweeps_between_refresh": round(sweeps_per_refresh), "refresh_seconds": round(refresh_s, 1),
        "refresh_joule_amortised_per_sweep": round(refresh_j / sweeps_per_refresh, 4),
        "refresh_write_gb_per_day": round(refreshes_day * image / GB, 1),
        "endurance_years": round(life_refreshes / refreshes_day / 365, 1),
        "weight_store_cost_usd": round(image / GB * slc_price, 2),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    here = Path(__file__).resolve().parent
    ap.add_argument("--inputs", default=str(here / "tier_inputs.yaml"))
    ap.add_argument("--out", default=str(here.parents[1] / "verification/results/memory_tier_model.json"))
    args = ap.parse_args()
    inp = yaml.safe_load(Path(args.inputs).read_text())
    d, n, u = inp["dram"], inp["nand"], inp["ufs"]
    out = {"note": "Analytical model. Inputs and their confidence are in memory/model/tier_inputs.yaml. Not a hardware measurement.",
           "models": [], "sensitivity_8B_4bit_8ch": {}, "tier_c": {}}

    print(f"{'model':42s} {'store':9s} {'GB/sweep':>8s} {'GB/s':>6s} {'sweeps/s':>8s} {'J/sweep I/O':>11s} {'store cost':>10s}")
    for m in inp["models"]:
        row = {"model": m["name"], "stores": {}}
        b = bytes_per_sweep(m, inp)
        # DRAM
        rate = val(d, "peak_bandwidth_gb_s") * val(d, "usable_fraction") * GB
        dram = {"bytes_per_sweep_gb": round(b / GB, 2), "stream_rate_gb_s": round(rate / GB, 1),
                "sweeps_per_s": round(rate / b, 2),
                "io_joule_per_sweep": round(b * 8 * val(d, "read_energy_pj_per_bit") * 1e-12, 3),
                "weight_store_cost_usd": round(stored_bytes(m, inp) / GB * val(d, "price_usd_per_gb"), 2),
                "weight_store_cost_usd_at_spot": round(stored_bytes(m, inp) / GB * val(d, "price_usd_per_gb", "high"), 2),
                "standby_mw_for_weights": round(stored_bytes(m, inp) / GB * val(d, "self_refresh_mw_per_gb"), 2)}
        row["stores"]["DRAM"] = dram
        for name, key in (("UFS 4.0", "ufs4_seq_read_gb_s"), ("UFS 5.0", "ufs5_seq_read_gb_s")):
            r = val(u, key) * GB
            row["stores"][name] = {"bytes_per_sweep_gb": round(b / GB, 2), "stream_rate_gb_s": val(u, key),
                                   "sweeps_per_s": round(r / b, 2),
                                   "io_joule_per_sweep": round(val(u, "read_mw") * 1e-3 * b / r, 3),
                                   "weight_store_cost_usd": round(stored_bytes(m, inp) / GB * val(n, "price_usd_per_gb_tlc") * val(n, "package_test_adder"), 2)}
        for ch in (4, 8, 16):
            row["stores"][f"Tier W x{ch}"] = tier_w(m, inp, ch)
        for s, r in row["stores"].items():
            print(f"{m['name']:42s} {s:9s} {r['bytes_per_sweep_gb']:8.2f} {r['stream_rate_gb_s']:6.1f} {r['sweeps_per_s']:8.2f} "
                  f"{r['io_joule_per_sweep']:11.3f} {r['weight_store_cost_usd']:10.2f}")
        cpl = b * 8 * val(inp["compute"], "fj_per_bit_lane") * 1e-15
        row["compute_joule_per_sweep_per_lane"] = round(cpl, 4)
        out["models"].append(row)

    # Tier W detail and sensitivity for the headline case
    m = next(x for x in inp["models"] if x["name"] == "8B, 4-bit")
    base = tier_w(m, inp, 8)
    out["tier_w_8B_4bit_8ch"] = base
    print("\nTier W x8, 8B 4-bit, nominal:", json.dumps(base))
    print("\nsensitivity (one input at a time, low / high):")
    for sect, keys in (("nand", ["tr_slc_us", "planes_per_die", "channel_gb_s", "read_mw_per_die", "read_disturb_reads_per_block",
                                 "pages_per_block_slc", "pe_cycles_slc", "program_mb_s_per_die"]),
                       ("usage", ["sweeps_per_day", "rotation_pool_fraction"])):
        for k in keys:
            res = {}
            for which in ("low", "high"):
                def pick(dd, kk, _k=k, _w=which, _s=inp[sect]):
                    return val(dd, kk, _w) if (dd is _s and kk == _k) else val(dd, kk)
                r = tier_w(m, inp, 8, pick)
                res[which] = {q: r[q] for q in ("sweeps_per_s", "io_joule_per_sweep", "sweeps_between_refresh",
                                                "refresh_write_gb_per_day", "endurance_years")}
            out["sensitivity_8B_4bit_8ch"][k] = res
            print(f"  {k:30s} sweeps/s {res['low']['sweeps_per_s']:5.2f} / {res['high']['sweeps_per_s']:5.2f}   "
                  f"sweeps between refresh {res['low']['sweeps_between_refresh']:6d} / {res['high']['sweeps_between_refresh']:6d}   "
                  f"endurance years {res['low']['endurance_years']:7.1f} / {res['high']['endurance_years']:7.1f}")

    # Tier C: effective capacity from the measured compression ratio
    pc = inp["page_compression"]
    base_gb = inp["base_dram_gb"]
    pool = base_gb * val(pc, "pool_fraction_of_dram")
    eff = base_gb - pool + pool * val(pc, "spc_ratio")
    out["tier_c"] = {"dram_gb": base_gb, "compressed_pool_gb": pool, "measured_ratio": val(pc, "spc_ratio"),
                     "effective_gb": round(eff, 2), "gain_gb": round(eff - base_gb, 2),
                     "gain_value_usd_at_contract": round((eff - base_gb) * val(d, "price_usd_per_gb"), 2)}
    print("\nTier C:", json.dumps(out["tier_c"]))
    Path(args.out).write_text(json.dumps(out, indent=2))
    print("wrote", args.out)


if __name__ == "__main__":
    main()
