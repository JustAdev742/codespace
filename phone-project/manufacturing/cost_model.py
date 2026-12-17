#!/usr/bin/env python3
"""Manufacturing cost model for the Strata One phone.

Reads manufacturing/inputs.yaml (every price tagged VERIFIED / REPORTED / ESTIMATE with its
source) and manufacturing/bom/mainboard_bom.csv (exported from the KiCad design), and computes:

  * SoC die cost from wafer price, die area and defect density (Murphy yield model);
  * the bill of materials by subsystem for three scenarios (A prototype, B small-scale, C large-scale);
  * non-recurring cost and what it adds per unit when spread over each scenario's volume;
  * how much of the total rests on verified prices, reported prices and estimates;
  * the memory-cost comparison against a phone that holds the same model in DRAM.

Outputs manufacturing/results/cost_model.json and manufacturing/cost-breakdown.md.
Nothing here is a quotation. Usage: cost_model.py
"""
from __future__ import annotations

import csv
import json
import math
import re
from collections import defaultdict
from pathlib import Path

import copy

import yaml

HERE = Path(__file__).resolve().parent
INP = yaml.safe_load((HERE / "inputs.yaml").read_text())
ORDER = ["SoC", "RAM", "Storage", "Motherboard", "Display", "Battery", "Cameras", "RF", "Chassis", "Cooling",
         "Sensors", "Audio and haptics", "Packaging"]


def v(x, which="value"):
    """Value of an input that is either a bare number or a {value, low, high} record."""
    if isinstance(x, dict):
        return x.get(which, x["value"])
    return x


# ----------------------------------------------------------------------------- silicon
def gross_dies(area_mm2: float, wafer_mm: float, edge_mm: float) -> int:
    d = wafer_mm - 2 * edge_mm
    return int(math.pi * (d / 2) ** 2 / area_mm2 - math.pi * d / math.sqrt(2 * area_mm2))


def murphy(area_mm2: float, d0_cm2: float) -> float:
    ad = area_mm2 / 100.0 * d0_cm2
    return ((1 - math.exp(-ad)) / ad) ** 2


def soc_cost(sc: dict, which="value") -> dict:
    s = INP["silicon"]
    area = v(s["die_area_mm2"], which)
    wafer = v(s["wafer_price_usd"], which) * sc["wafer_price_factor"]
    gross = gross_dies(area, s["wafer_diameter_mm"], s["edge_exclusion_mm"])
    y = murphy(area, sc["defect_density_per_cm2"])
    good = gross * y
    need = sc["units"] / (v(s["package_yield"]) * sc["line_yield"])
    wafers = max(sc["wafers_started"], math.ceil(need / good))
    # At small volume the whole lot is paid for whether or not every die is used.
    die = wafers * wafer / min(need, wafers * good)
    pkg = (sc["package_usd"] + sc["final_test_usd"])
    unit = (die + pkg) / v(s["package_yield"]) + v(s["royalties_usd"], which)
    return {"die_area_mm2": area, "wafer_price_usd": round(wafer), "gross_dies_per_wafer": gross,
            "die_yield": round(y, 4), "good_dies_per_wafer": round(good), "wafers_started": wafers,
            "die_usd": round(die, 2), "package_and_test_usd": round(pkg, 2),
            "royalties_usd": v(s["royalties_usd"], which), "unit_usd": round(unit, 2)}


# ----------------------------------------------------------------------------- board BOM
def board_lines() -> list[dict]:
    rows = list(csv.DictReader((HERE / "bom/mainboard_bom.csv").open()))
    parts = INP["board_parts"]
    out = []
    for r in rows:
        if r["value"].startswith("Strata "):
            continue                                    # SoC and NAND SiP are costed separately
        key = r["value"] if r["value"] in parts else None
        if key is None:
            hits = [k for k, p in parts.items() if "match" in p and re.search(p["match"], r["description"])]
            if len(hits) != 1:
                raise SystemExit(f"BOM line {r['item']} ({r['value']}: {r['description']}) matches {hits or 'no'} price entry")
            key = hits[0]
        out.append({"qty": int(r["quantity"]), "key": key, "value": r["value"], **parts[key]})
    return out


def part_price(p: dict, sc_name: str, sc: dict, which: str) -> tuple[float, str]:
    """Unit price of a board part in a scenario and the confidence of that figure."""
    base = p[{"value": "usd"}.get(which, which)]
    if p["kind"] == "free":
        return 0.0, "VERIFIED"
    if p["kind"] == "passive":
        if sc_name == "A" and "dist_1k_usd" in p and which == "value":
            return p["dist_1k_usd"], p["dist_basis"].split(":")[0]
        if sc_name == "B" and "dist_10k_usd" in p and which == "value":
            return p["dist_10k_usd"], p["dist_basis"].split(":")[0]
        return base * sc["passive_price_factor"], p["confidence"]
    if p["kind"] == "ic" and which == "value":        # a supplier's tier price for the scenario's quantity, where read
        if sc_name == "A" and "dist_a_usd" in p:
            return p["dist_a_usd"], p["dist_basis"].split(":")[0]
        if sc_name == "B" and "dist_b_usd" in p:
            return p["dist_b_usd"], p["dist_basis"].split(":")[0]
    return base * sc["ic_price_factor"], p["confidence"]


# ----------------------------------------------------------------------------- scenario
def scenario(name: str, which="value") -> dict:
    sc = INP["scenarios"][name]
    m = INP["memory"]
    lines = []                                            # (subsystem, item, cost, confidence)

    soc = soc_cost(sc, which)
    lines.append(("SoC", "Strata S1 (die, package, test, IP royalties; excludes non-recurring cost)", soc["unit_usd"],
                  "ESTIMATE"))
    dram = m["dram_gb"] * v(m["dram_usd_per_gb"], which) * sc["memory_price_factor"]
    lines.append(("RAM", f"{m['dram_gb']} GB LPDDR5X package-on-package", dram, m["dram_usd_per_gb"]["confidence"]))
    nand_dies = m["nand_dies"] * v(m["nand_die_usd"], which) * sc["memory_price_factor"]
    nand = nand_dies * v(m["nand_sip_adder"], which)
    lines.append(("Storage", f"{m['nand_dies']} x 512 Gb raw NAND dies (Tier W + Tier U)", nand_dies,
                  m["nand_die_usd"]["confidence"]))
    lines.append(("Storage", "Known-good-die test, stacking, substrate and package of the NAND SiP", nand - nand_dies,
                  "ESTIMATE"))

    lines.append(("Motherboard", "Main board, 10-layer any-layer HDI, 56 x 69 mm (bare)", v(sc["pcb_usd"], which),
                  sc["pcb_usd"]["confidence"]))
    n_parts = 0
    for p in board_lines():
        price, conf = part_price(p, name, sc, which)
        n_parts += p["qty"]
        lines.append((p["sub"], f"{p['qty']} x {p['value']}", p["qty"] * price, conf))
    for mod in INP["modules"]:
        lines.append((mod["sub"], mod["name"], mod[{"value": "usd"}.get(which, which)] * sc["module_price_factor"],
                      mod["confidence"]))

    by_sub = defaultdict(float)
    by_conf = defaultdict(float)
    for sub, _, cost, conf in lines:
        by_sub[sub] += cost
        by_conf[conf] += cost
    components = sum(by_sub.values())
    assembly = v(sc["assembly_usd"], which)
    test = v(sc["test_usd"], which)
    built = components + assembly + test
    scrap = built * (1 / sc["line_yield"] - 1)            # units that fail and are scrapped or reworked
    total = built + scrap
    by_conf["ESTIMATE"] += assembly + test + scrap

    s = INP["silicon"]
    nre = {"tooling_usd": v(sc["tooling_usd"], which), "mask_set_usd": v(s["mask_set_usd"], which),
           "soc_programme_usd": v(s["programme_nre_usd"], which)}
    nre["total_usd"] = sum(nre.values())
    return {"name": sc["name"], "units": sc["units"], "note": sc["note"], "soc": soc,
            "board_part_count": n_parts,
            "by_subsystem": {k: round(by_sub[k], 2) for k in ORDER if k in by_sub},
            "components_usd": round(components, 2), "assembly_usd": round(assembly, 2), "test_usd": round(test, 2),
            "line_yield": sc["line_yield"], "yield_loss_usd": round(scrap, 2), "unit_cost_usd": round(total, 2),
            "confidence_split_usd": {k: round(x, 2) for k, x in sorted(by_conf.items())},
            "confidence_split_pct": {k: round(100 * x / total, 1) for k, x in sorted(by_conf.items())},
            "non_recurring": {k: round(x) for k, x in nre.items()},
            "non_recurring_per_unit_usd": round(nre["total_usd"] / sc["units"], 2),
            "tooling_per_unit_usd": round(nre["tooling_usd"] / sc["units"], 2),
            "lines": [{"subsystem": a, "item": b, "usd": round(c, 4), "confidence": d} for a, b, c, d in lines]}


def memory_comparison() -> dict:
    """Cost of memory + storage: Strata (8 GB DRAM + raw NAND) against a conventional phone that keeps
    the model in DRAM (16 GB + managed flash of the same capacity). Large-scale prices."""
    m = INP["memory"]
    out = {}
    for which in ("low", "value", "high"):
        gb, die = v(m["dram_usd_per_gb"], which), v(m["nand_die_usd"], which)
        strata = m["dram_gb"] * gb + m["nand_dies"] * die * v(m["nand_sip_adder"], which)
        conv = m["conventional_dram_gb"] * gb + m["nand_dies"] * die * v(m["managed_flash_adder"], which)
        out[which] = {"strata_usd": round(strata, 2), "conventional_usd": round(conv, 2), "saving_usd": round(conv - strata, 2)}
    return out


def storage_variants(c_unit: float) -> list[dict]:
    """Cost-down options on the flash, at central large-scale prices. Bandwidth scales with the number of
    dies because each die sits on its own channel (memory/model/tier_model.py: 2.4 GB/s per channel)."""
    m = INP["memory"]
    die, adder = v(m["nand_die_usd"]), v(m["nand_sip_adder"])
    base = m["nand_dies"] * die * adder
    out = []
    for dies in (8, 6, 4):
        cost = dies * die * adder
        out.append({"dies": dies, "raw_capacity_gb": dies * 64, "stream_gb_s": round(dies * 2.4, 1),
                    "storage_usd": round(cost, 2), "unit_cost_usd": round(c_unit - (base - cost) / INP["scenarios"]["C"]["line_yield"], 2)})
    return out


# ----------------------------------------------------------------------------- report
def money(x: float) -> str:
    return f"{x:,.2f}" if abs(x) < 1000 else f"{x:,.0f}"


def big(x: float) -> str:
    return f"{x / 1e6:,.2f} M" if x >= 1e6 else f"{x / 1e3:,.0f} k"


def report(res: dict) -> str:
    A, B, C = (res["scenarios"][k] for k in "ABC")
    L = ["# Cost breakdown (generated by `manufacturing/cost_model.py` — do not edit by hand)", "",
         f"Inputs: `manufacturing/inputs.yaml`, dated {INP['meta']['date']}. US dollars. **No figure here is a supplier",
         "quotation.** Where a published or reported price exists it is used and named; everything else is an",
         "engineering estimate and is counted as such in section 4.", "",
         "## 1. Unit manufacturing cost by subsystem", "",
         "Excludes non-recurring cost (section 3) and the items listed in section 6.", "",
         f"| | A: prototype ({A['units']:,} units) | B: small scale ({B['units']:,}) | C: large scale ({C['units']:,}) | C, all-low to all-high |",
         "|---|---:|---:|---:|---:|"]
    lo, hi = res["bounds"]["C_low"], res["bounds"]["C_high"]
    for k in ORDER:
        L.append(f"| {k} | {money(A['by_subsystem'][k])} | {money(B['by_subsystem'][k])} | {money(C['by_subsystem'][k])} | "
                 f"{money(lo['by_subsystem'][k])} – {money(hi['by_subsystem'][k])} |")
    for label, key in (("**Components**", "components_usd"), ("Assembly", "assembly_usd"), ("Testing", "test_usd"),
                       ("Yield loss (scrap and rework)", "yield_loss_usd"), ("**Unit manufacturing cost**", "unit_cost_usd")):
        L.append(f"| {label} | {money(A[key])} | {money(B[key])} | {money(C[key])} | {money(lo[key])} – {money(hi[key])} |")
    L += ["", "The last column sets every input to its low or its high bound at once; it is an envelope, not a",
          "confidence interval.", "",
          "## 2. SoC silicon", "",
          "| | A | B | C |", "|---|---:|---:|---:|",
          f"| Wafer price used (US$) | {A['soc']['wafer_price_usd']:,} | {B['soc']['wafer_price_usd']:,} | {C['soc']['wafer_price_usd']:,} |",
          f"| Defect density assumed (per cm²) | {INP['scenarios']['A']['defect_density_per_cm2']} | {INP['scenarios']['B']['defect_density_per_cm2']} | {INP['scenarios']['C']['defect_density_per_cm2']} |",
          f"| Die yield (Murphy model, {C['soc']['die_area_mm2']:.0f} mm²) | {A['soc']['die_yield']:.1%} | {B['soc']['die_yield']:.1%} | {C['soc']['die_yield']:.1%} |",
          f"| Gross / good dies per wafer | {A['soc']['gross_dies_per_wafer']} / {A['soc']['good_dies_per_wafer']} | {B['soc']['gross_dies_per_wafer']} / {B['soc']['good_dies_per_wafer']} | {C['soc']['gross_dies_per_wafer']} / {C['soc']['good_dies_per_wafer']} |",
          f"| Wafers started | {A['soc']['wafers_started']:,} | {B['soc']['wafers_started']:,} | {C['soc']['wafers_started']:,} |",
          f"| Die cost per unit used | {money(A['soc']['die_usd'])} | {money(B['soc']['die_usd'])} | {money(C['soc']['die_usd'])} |",
          f"| Package and test | {money(A['soc']['package_and_test_usd'])} | {money(B['soc']['package_and_test_usd'])} | {money(C['soc']['package_and_test_usd'])} |",
          f"| **SoC unit cost incl. royalties** | {money(A['soc']['unit_usd'])} | {money(B['soc']['unit_usd'])} | {money(C['soc']['unit_usd'])} |",
          "", "In A and B a whole wafer lot is paid for and only some of its dies are used, which is why the die",
          "costs more per unit used. The wafer price is third-party reporting; the die area is a budget, not a layout.", "",
          "## 3. Non-recurring cost", "",
          "| | A | B | C |", "|---|---:|---:|---:|",
          f"| Tooling, fixtures, test equipment set-up | {big(A['non_recurring']['tooling_usd'])} | {big(B['non_recurring']['tooling_usd'])} | {big(C['non_recurring']['tooling_usd'])} |",
          f"| Tooling per unit | {money(A['tooling_per_unit_usd'])} | {money(B['tooling_per_unit_usd'])} | {money(C['tooling_per_unit_usd'])} |",
          f"| SoC mask set (reported range {big(INP['silicon']['mask_set_usd']['low'])} – {big(INP['silicon']['mask_set_usd']['high'])}) | {big(A['non_recurring']['mask_set_usd'])} | {big(B['non_recurring']['mask_set_usd'])} | {big(C['non_recurring']['mask_set_usd'])} |",
          f"| SoC development programme (estimate {big(INP['silicon']['programme_nre_usd']['low'])} – {big(INP['silicon']['programme_nre_usd']['high'])}) | {big(A['non_recurring']['soc_programme_usd'])} | {big(B['non_recurring']['soc_programme_usd'])} | {big(C['non_recurring']['soc_programme_usd'])} |",
          f"| **All non-recurring cost per unit** | {money(A['non_recurring_per_unit_usd'])} | {money(B['non_recurring_per_unit_usd'])} | {money(C['non_recurring_per_unit_usd'])} |",
          f"| **Unit cost including it** | {money(A['unit_cost_usd'] + A['non_recurring_per_unit_usd'])} | {money(B['unit_cost_usd'] + B['non_recurring_per_unit_usd'])} | {money(C['unit_cost_usd'] + C['non_recurring_per_unit_usd'])} |",
          "", "The custom SoC is only economic at large scale, or if its development cost is carried by something",
          "other than this one phone (other products, other customers, public funding). At 10,000 units the",
          "development programme alone is tens of thousands of dollars per phone.", "",
          "## 4. How much of the large-scale cost rests on what kind of evidence", "",
          "| Evidence | US$ per unit | Share |", "|---|---:|---:|"]
    for k in ("VERIFIED", "REPORTED", "ESTIMATE"):
        L.append(f"| {k} | {money(C['confidence_split_usd'].get(k, 0))} | {C['confidence_split_pct'].get(k, 0)}% |")
    mc = res["memory_comparison"]
    ref = INP["silicon"]["reference_merchant_soc_usd"]
    soc_full_lo = lo["soc"]["unit_usd"] + (INP["silicon"]["mask_set_usd"]["low"] + INP["silicon"]["programme_nre_usd"]["low"]) / C["units"]
    soc_full = C["soc"]["unit_usd"] + (C["non_recurring"]["mask_set_usd"] + C["non_recurring"]["soc_programme_usd"]) / C["units"]
    soc_full_hi = hi["soc"]["unit_usd"] + (INP["silicon"]["mask_set_usd"]["high"] + INP["silicon"]["programme_nre_usd"]["high"]) / C["units"]
    L += ["", "VERIFIED covers the NAND die spot price only. REPORTED is the DRAM contract range. Everything else,",
          "including every merchant chip, the display, cameras, battery and assembly, is an estimate with no quotation behind it.",
          "The five core regulators (TI TPS6287x) are the one exception with a published price: scenarios A and B use",
          "TI's own tier prices for 100 and 1,000 units (VERIFIED, read on ti.com), and scenario C takes 60% of the",
          "1,000-unit price, which is an estimate of a volume contract.", "",
          "## 5. Two comparisons that decide whether the architecture pays", "",
          "**Memory.** Strata keeps a large model's weights in SLC-mode raw NAND and 8 GB of DRAM. A conventional",
          "phone that holds the same model in memory needs about 16 GB of DRAM and managed flash of the same capacity.", "",
          "| DRAM and NAND prices | Strata (8 GB + raw NAND SiP) | Conventional (16 GB + managed flash) | Difference |",
          "|---|---:|---:|---:|"]
    for which, label in (("low", "low"), ("value", "central"), ("high", "high")):
        r = mc[which]
        L.append(f"| {label} | {money(r['strata_usd'])} | {money(r['conventional_usd'])} | {money(r['saving_usd'])} |")
    L += ["", "The difference is almost entirely 8 GB of DRAM not bought, plus the managed-flash margin. It depends on",
          "the weight tier working as modelled (`memory/strata-architecture.md`), which no hardware has shown.", "",
          "**Flash cost-down.** Each NAND die sits on its own channel, so dies set both capacity and streaming rate.", "",
          "| NAND dies | Raw capacity | Weight-stream rate | Storage cost | Unit manufacturing cost (C) |", "|---:|---:|---:|---:|---:|",
          *[f"| {x['dies']} | {x['raw_capacity_gb']} GB | {x['stream_gb_s']} GB/s | {money(x['storage_usd'])} | {money(x['unit_cost_usd'])} |"
            for x in res["storage_variants"]], "",
          "**SoC.** Large-scale S1 unit cost with its mask set and development programme spread over "
          f"{C['units']:,} units: **US${money(soc_full)}** (range {money(soc_full_lo)} – {money(soc_full_hi)}), plus about "
          f"US${money(sum(l['usd'] for l in C['lines'] if l['item'].endswith(('5G-MODEM-BB', 'RF-TRANSCEIVER'))))} for the discrete modem and transceiver.",
          f"Reported price of a merchant flagship SoC with integrated modem: US${ref['low']:.0f}–{ref['high']:.0f}",
          f"({ref['basis'].split('.')[0]}). The merchant chip is considerably faster in CPU and GPU",
          "(`research/02-competitive-position.md`), so this is a cost comparison, not a like-for-like one.", "",
          "## 6. Not included", ""]
    L += [f"- {x}" for x in INP["not_included"]]
    L += ["", "## 7. Largest lines at large scale", "", "| Subsystem | Item | US$ | Evidence |", "|---|---|---:|---|"]
    for l in sorted(C["lines"], key=lambda l: -l["usd"])[:22]:
        L.append(f"| {l['subsystem']} | {l['item']} | {money(l['usd'])} | {l['confidence']} |")
    return "\n".join(L) + "\n"


def revision(key: str) -> dict:
    """All three scenarios with a revision's overrides applied (dotted paths into inputs.yaml)."""
    global INP
    base = INP
    rev = base["revisions"][key]
    over = {}
    for parent in rev.get("inherits", []):
        over.update(base["revisions"][parent]["overrides"])
    over.update(rev["overrides"])
    new = copy.deepcopy(base)
    for path, value in over.items():
        node = new
        parts = path.split(".")
        for q in parts[:-1]:
            node = node[q]
        node[parts[-1]] = value
    INP = new
    try:
        out = {"name": rev["name"], "overrides": over, "scenarios": {k: scenario(k) for k in "ABC"},
               "C_low": scenario("C", "low"), "C_high": scenario("C", "high")}
    finally:
        INP = base
    for sc in (*out["scenarios"].values(), out["C_low"], out["C_high"]):
        sc.pop("lines")
    return out


def revision_table(res: dict) -> list[str]:
    rows = [("A", "Rev A (as built in this repository)", res["scenarios"], res["bounds"]["C_low"], res["bounds"]["C_high"])]
    for k, r in res.get("revisions", {}).items():
        rows.append((k, r["name"], r["scenarios"], r["C_low"], r["C_high"]))
    L = ["## 8. Revisions", "",
         "Rev B changes the silicon node and the weight format; the value variant also fits less memory. The",
         "reasons and the performance each buys are in `architecture/rev-b.md`. Same caveats as above: most",
         "lines are estimates.", "",
         "| Revision | SoC (C) | RAM (C) | Storage (C) | Unit cost, large scale (range) | Non-recurring per unit (C) | Unit cost, small scale (B) |",
         "|---|---:|---:|---:|---:|---:|---:|"]
    for k, name, sc, lo, hi in rows:
        C = sc["C"]
        L.append(f"| {name} | {money(C['by_subsystem'].get('SoC', 0))} | {money(C['by_subsystem'].get('RAM', 0))} | "
                 f"{money(C['by_subsystem'].get('Storage', 0))} | **{money(C['unit_cost_usd'])}** ({money(lo['unit_cost_usd'])} – "
                 f"{money(hi['unit_cost_usd'])}) | {money(C['non_recurring_per_unit_usd'])} | {money(sc['B']['unit_cost_usd'])} |")
    return L + [""]


def main() -> None:
    res = {"date": str(INP["meta"]["date"]), "scenarios": {k: scenario(k) for k in "ABC"},
           "bounds": {"C_low": scenario("C", "low"), "C_high": scenario("C", "high")},
           "memory_comparison": memory_comparison(), "not_included": INP["not_included"]}
    res["storage_variants"] = storage_variants(res["scenarios"]["C"]["unit_cost_usd"])
    for b in res["bounds"].values():
        b.pop("lines")
    res["revisions"] = {k: revision(k) for k in INP.get("revisions", {})}
    (HERE / "results").mkdir(exist_ok=True)
    (HERE / "results/cost_model.json").write_text(json.dumps(res, indent=2))
    (HERE / "cost-breakdown.md").write_text(report(res) + "\n" + "\n".join(revision_table(res)))
    for k, s in res["scenarios"].items():
        print(f"{k}: {s['name']:45s} units {s['units']:>9,}  unit cost ${s['unit_cost_usd']:>10,.2f}  "
              f"SoC ${s['soc']['unit_usd']:>8,.2f}  non-recurring/unit ${s['non_recurring_per_unit_usd']:>12,.2f}")
    print("C bounds:", res["bounds"]["C_low"]["unit_cost_usd"], "-", res["bounds"]["C_high"]["unit_cost_usd"])
    print("C evidence split:", res["scenarios"]["C"]["confidence_split_pct"])
    print("memory comparison:", res["memory_comparison"]["value"])
    for k, r in res["revisions"].items():
        C = r["scenarios"]["C"]
        print(f"rev {k}: C ${C['unit_cost_usd']:.2f} ({r['C_low']['unit_cost_usd']:.2f}-{r['C_high']['unit_cost_usd']:.2f})  "
              f"SoC ${C['soc']['unit_usd']:.2f} die {C['soc']['die_usd']:.2f}  RAM ${C['by_subsystem']['RAM']:.2f}  "
              f"Storage ${C['by_subsystem']['Storage']:.2f}  NRE/unit ${C['non_recurring_per_unit_usd']:.2f}  "
              f"B ${r['scenarios']['B']['unit_cost_usd']:.2f}  A ${r['scenarios']['A']['unit_cost_usd']:.2f}")


if __name__ == "__main__":
    main()
