#!/usr/bin/env python3
"""Regenerate the main-board KiCad files and check them with KiCad's own tools.

1. Electrical rules check on the schematic.
2. KiCad's netlist export compared, net by net, with the netlist in design.py.
3. Design rules check on the board, including schematic/board parity.
4. Fault injection: each deliberately broken variant must be reported by the corresponding check.

Run with the system Python (needs pcbnew). Writes verification/results/motherboard.json.
"""
from __future__ import annotations

import collections
import copy
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import pcbnew

import design as d
import gen_sch

HERE = Path(__file__).resolve().parent
KICAD = HERE.parent / "kicad"
RESULT = HERE.parents[1] / "verification/results/motherboard.json"


def cli(*args):
    p = subprocess.run(["kicad-cli", *map(str, args)], capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit(f"kicad-cli {' '.join(map(str, args))} failed:\n{p.stdout}{p.stderr}")


def erc(folder: Path) -> collections.Counter:
    out = folder / "_erc.json"
    cli("sch", "erc", "--format", "json", "--severity-all", "-o", out, folder / f"{d.PROJECT}.kicad_sch")
    rep = json.loads(out.read_text())
    out.unlink()
    return collections.Counter(f'{v["severity"]}:{v["type"]}' for s in rep["sheets"] for v in s["violations"])


def drc(folder: Path) -> dict:
    out = folder / "_drc.json"
    cli("pcb", "drc", "--format", "json", "--severity-all", "--schematic-parity", "-o", out, folder / f"{d.PROJECT}.kicad_pcb")
    rep = json.loads(out.read_text())
    out.unlink()
    count = lambda key: dict(collections.Counter(f'{v["severity"]}:{v["type"]}' for v in rep.get(key, [])))
    return {"violations": count("violations"), "schematic_parity": count("schematic_parity"), "unconnected_items": len(rep.get("unconnected_items", []))}


def kicad_netlist(folder: Path) -> dict:
    out = folder / "_net.tmp"
    cli("sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, folder / f"{d.PROJECT}.kicad_sch")
    text = out.read_text()
    out.unlink()
    nets = {}
    for m in re.finditer(r'\(net \(code "\d+"\) \(name "([^"]+)"\)(.*?)(?=\n    \(net |\n  \)\n)', text, re.S):
        if not m.group(1).startswith("unconnected-"):
            nets[m.group(1)] = sorted(re.findall(r'\(node \(ref "([^"]+)"\) \(pin "([^"]+)"\)', m.group(2)))
    return nets


def sch_variant(mutate) -> collections.Counter:
    """Generate the schematic from a mutated copy of the design into a scratch folder and run the ERC there."""
    saved = copy.deepcopy(d.PARTS), dict(d.FLAGGED), gen_sch.OUT
    with tempfile.TemporaryDirectory() as t:
        try:
            mutate()
            gen_sch.OUT = Path(t)
            gen_sch.main()
            return erc(Path(t))
        finally:
            d.PARTS.clear()
            d.PARTS.update(saved[0])
            d.FLAGGED.clear()
            d.FLAGGED.update(saved[1])
            gen_sch.OUT = saved[2]


def set_net(ref, pin_name, net):
    p = d.PARTS[ref]
    p.pins = [(n, nm, et, net if nm == pin_name else old) for n, nm, et, old in p.pins]


def board_variant(edit) -> dict:
    with tempfile.TemporaryDirectory() as t:
        t = Path(t)
        for f in KICAD.iterdir():
            (shutil.copytree if f.is_dir() else shutil.copy)(f, t / f.name)
        board = pcbnew.LoadBoard(str(t / f"{d.PROJECT}.kicad_pcb"))
        edit(board)
        pcbnew.SaveBoard(str(t / f"{d.PROJECT}.kicad_pcb"), board)
        shutil.copy(KICAD / f"{d.PROJECT}.kicad_pro", t / f"{d.PROJECT}.kicad_pro")
        return drc(t)


def swap_pad_nets(board):
    a = board.FindFootprintByReference("U1").FindPadByNumber("A2")
    b = board.FindFootprintByReference("U1").FindPadByNumber("A3")
    na, nb = a.GetNet(), b.GetNet()
    a.SetNet(nb)
    b.SetNet(na)


def overlap_parts(board):
    board.FindFootprintByReference("U3").SetPosition(board.FindFootprintByReference("U1").GetPosition())


def main():
    for script in ("gen_sch.py", "gen_pcb.py"):
        subprocess.run(["/usr/bin/python3", str(HERE / script)], check=True, capture_output=True)
    res = {"tool": pcbnew.Version(), "status": "unrouted placement study; placeholder land patterns; not verified for fabrication"}
    res["placement"] = json.loads((KICAD / "placement_summary.json").read_text())
    levels = collections.Counter(p.level for p in d.PARTS.values())
    res["parts"] = {"total": len(d.PARTS), **levels}

    res["erc"] = dict(erc(KICAD))
    ours = {k: sorted((r, n) for r, n, _nm, _et in v) for k, v in d.nets().items()}
    theirs = kicad_netlist(KICAD)
    res["netlist_cross_check"] = {"nets_in_design": len(ours), "nets_in_kicad_export": len(theirs),
                                  "nets_identical": sum(1 for k in ours if theirs.get(k) == ours[k]),
                                  "only_in_design": sorted(set(ours) - set(theirs))[:10], "only_in_kicad": sorted(set(theirs) - set(ours))[:10]}
    res["drc"] = drc(KICAD)
    pads = sum(len(v) for v in ours.values())
    res["drc"]["airwires_expected_pads_minus_nets"] = pads - len(ours)

    faults = {
        "power rail left without a declared source (VDD_BIG flag removed)": (lambda: d.FLAGGED.pop("VDD_BIG"), "error:power_pin_not_driven"),
        "mistyped net name on one modem pin (PCIE0_PERST_N)": (lambda: set_net("U12", "PCIE_PERST_N", "PCIE0_PERST"), "error:single_global_label"),
        "two outputs tied together (Wi-Fi wake onto modem wake)": (lambda: set_net("U26", "WL_WAKE_AP", "MDM_WAKE_AP"), "error:pin_to_pin"),
        "oscillator output disconnected, leaving the SoC clock input undriven": (lambda: set_net("Y2", "OUT", None), "error:pin_not_driven"),
    }
    res["fault_injection"] = {}
    for name, (mut, expect) in faults.items():
        found = sch_variant(mut)
        res["fault_injection"][name] = {"expected": expect, "reported": dict(found), "detected": found.get(expect, 0) > 0}
    for name, edit, key, expect in (("two pad nets swapped on the board", swap_pad_nets, "schematic_parity", "warning:net_conflict"),
                                    ("PMIC moved on top of the SoC", overlap_parts, "violations", "error:courtyards_overlap")):
        found = board_variant(edit)
        res["fault_injection"][name] = {"expected": expect, "reported": found[key], "detected": found[key].get(expect, 0) > 0}

    plots = KICAD / "plots"
    plots.mkdir(exist_ok=True)
    for side, layers, extra in (("top", "F.Cu,F.Fab,Edge.Cuts", []), ("bottom", "B.Cu,B.Fab,Edge.Cuts", ["--mirror"])):
        cli("pcb", "export", "svg", "--layers", layers, "--mode-single", "--page-size-mode", "2", "--exclude-drawing-sheet", *extra,
            "-o", plots / f"placement-{side}.svg", KICAD / f"{d.PROJECT}.kicad_pcb")

    x = res["netlist_cross_check"]
    res["all_pass"] = (not any(k.startswith("error") for k in res["erc"]) and not res["drc"]["violations"] and not res["drc"]["schematic_parity"]
                       and x["nets_identical"] == x["nets_in_design"] == x["nets_in_kicad_export"]
                       and all(f["detected"] for f in res["fault_injection"].values()))
    RESULT.write_text(json.dumps(res, indent=2) + "\n")
    print(json.dumps({k: res[k] for k in ("parts", "erc", "netlist_cross_check", "drc")}, indent=1))
    for name, f in res["fault_injection"].items():
        print(("DETECTED " if f["detected"] else "MISSED   ") + name, "->", f["reported"])
    print("ALL PASS" if res["all_pass"] else "FAILURES PRESENT", "->", RESULT)
    sys.exit(0 if res["all_pass"] else 1)


if __name__ == "__main__":
    main()
