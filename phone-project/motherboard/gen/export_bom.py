#!/usr/bin/env python3
"""Write the main-board bill of materials (grouped) and connector pin tables from design.py."""
from __future__ import annotations

import csv
from collections import OrderedDict
from pathlib import Path

import design as d

ROOT = Path(__file__).resolve().parents[2]


def main():
    groups: "OrderedDict[tuple, list]" = OrderedDict()
    for p in d.PARTS.values():
        groups.setdefault((p.value, p.desc, d.fp_name(p), p.level), []).append(p.ref)
    out = ROOT / "manufacturing/bom/mainboard_bom.csv"
    with open(out, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["item", "quantity", "references", "value", "description", "footprint", "status"])
        status = {"custom": "custom part defined by this project", "standard": "standard part, any qualified vendor",
                  "selected": "part number selected; pins and land pattern from its datasheet",
                  "approximate": "part number selected; generic land pattern, not the vendor's",
                  "placeholder": "NOT SELECTED - class of part only"}
        for k, ((value, desc, fp, level), refs) in enumerate(groups.items(), 1):
            w.writerow([k, len(refs), " ".join(refs), value, desc, fp, status[level]])
    pins = ROOT / "motherboard/connector-pinout.csv"
    with open(pins, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["connector", "function", "contact", "signal"])
        for p in d.PARTS.values():
            if p.ref.startswith("J"):
                for num, name, _et, net in p.pins:
                    w.writerow([p.ref, p.value, num, net or "not connected"])
    print(f"{len(groups)} BOM lines, {len(d.PARTS)} parts -> {out}; connector table -> {pins}")


if __name__ == "__main__":
    main()
