#!/usr/bin/env python3
"""Render motherboard/gen/design.py as a hierarchical KiCad 9 schematic.

The schematic is netlist-style: every pin carries a global label naming its net, so it is
exact and machine-checkable (ERC, netlist export, schematic/board parity) but is not drawn
for reading as a wiring diagram. Writes the project file and symbol library as well.
"""
from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path

import design as d

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "kicad")
NS = uuid.UUID("6f0e3c1a-5d1b-4a57-9d0e-53a1d2b0c001")
G, HW, LABEL, UNIT_PINS, YMAX = 2.54, 20.32, 38.1, 100, 400.0


def uid(*k):
    return str(uuid.uuid5(NS, "/".join(map(str, k))))


ROOT = uid("root")


def esc(s):
    return str(s).replace("\\", "\\\\").replace('"', '\\"')


def prop(name, val, x, y, hide=False, just=None, size=1.27):
    j = f" (justify {just})" if just else ""
    h = " (hide yes)" if hide else ""
    return f'(property "{name}" "{esc(val)}" (at {x:.2f} {y:.2f} 0) (effects (font (size {size} {size})){j}{h}))'


def pin(et, x, y, ang, name, num):
    return (f'(pin {et} line (at {x:.2f} {y:.2f} {ang}) (length {G}) (name "{esc(name)}" (effects (font (size 1.0 1.0)))) '
            f'(number "{esc(num)}" (effects (font (size 1.0 1.0)))))')


def sym_name(p):
    if len(p.pins) == 2 and p.fp[0] in ("lib", "chip") and all(x[2] == "passive" for x in p.pins):
        return "P2"
    if len(p.pins) == 1:
        return "P1"
    return f"SYM_{p.ref}"


def units_of(p):
    pins = sorted(p.pins, key=lambda x: (x[1], x[0])) if len(p.pins) > 8 else list(p.pins)
    return [pins[i:i + UNIT_PINS] for i in range(0, len(pins), UNIT_PINS)]


def lib_symbol(name, p, prefix=""):
    """Symbol definition; `prefix` is 'strata:' inside a schematic's cache and empty in the library file."""
    head = f'(symbol "{prefix}{name}" (exclude_from_sim no) (in_bom yes) (on_board yes)'
    std = [prop("Footprint", "", 0, 0, True), prop("Datasheet", "", 0, 0, True), prop("Description", "", 0, 0, True)]
    if name == "PWR_FLAG":
        return "\n".join([f'(symbol "{prefix}PWR_FLAG" (power) (pin_numbers (hide yes)) (pin_names (offset 0) (hide yes)) (exclude_from_sim no) (in_bom yes) (on_board yes)',
                          prop("Reference", "#FLG", 0, 3.81, True), prop("Value", "PWR_FLAG", 0, 5.08), *std,
                          '(symbol "PWR_FLAG_0_1" (polyline (pts (xy 0 0) (xy 0 1.27) (xy -1.27 2.54) (xy 0 3.81) (xy 1.27 2.54) (xy 0 1.27)) (stroke (width 0) (type default)) (fill (type none))))',
                          '(symbol "PWR_FLAG_1_1" ' + pin("power_out", 0, 0, 90, "pwr", "1").replace(f"(length {G})", "(length 0)") + "))"])
    if name in ("P2", "P1"):
        out = [head.replace("(exclude", "(pin_numbers (hide yes)) (pin_names (offset 0) (hide yes)) (exclude"),
               prop("Reference", "X", 0, -1.9, size=1.0), prop("Value", "", 0, 1.9, size=1.0), *std,
               f'(symbol "{name}_0_1" (rectangle (start -2.54 -1.016) (end 2.54 1.016) (stroke (width 0.2) (type default)) (fill (type none))))',
               f'(symbol "{name}_1_1" ' + pin("passive", -5.08, 0, 0, "1", "1") + (pin("passive", 5.08, 0, 180, "2", "2") if name == "P2" else "") + "))"]
        return "\n".join(out)
    out = [head, prop("Reference", "U", -HW, 1.27, just="left"), prop("Value", name, -HW + 12.7, 1.27, just="left"), *std]
    for u, pins in enumerate(units_of(p), 1):
        half = (len(pins) + 1) // 2
        rows = max(half, len(pins) - half)
        out.append(f'(symbol "{name}_{u}_1" (rectangle (start {-HW} 0) (end {HW} {-(rows + 1) * G:.2f}) (stroke (width 0.254) (type default)) (fill (type background)))')
        for k, (num, pname, et, _net) in enumerate(pins):
            left = k < half
            out.append(pin(et, -(HW + G) if left else HW + G, -((k if left else k - half) + 1) * G, 0 if left else 180, pname, num))
        out.append(")")
    out.append(")")
    return "\n".join(out)


def label(net, x, y, left, key):
    return (f'(global_label "{esc(net)}" (shape passive) (at {x:.2f} {y:.2f} {180 if left else 0}) (effects (font (size 1.27 1.27)) '
            f'(justify {"right" if left else "left"})) (uuid "{uid("lbl", *key)}"))')


def instance(p, lib, unit, x, y, path, pins, ref=None, value=None, bom=True):
    ref = ref or p.ref
    two = lib in ("P2", "P1")
    props = [prop("Reference", ref, x if two else x - HW, y - (1.9 if two else 1.27), just=None if two else "left", size=1.0 if two else 1.27,
                  hide=ref.startswith("#")),
             prop("Value", value if value is not None else p.value, x if two else x - HW + 12.7, y + 1.9 if two else y - 1.27,
                  just=None if two else "left", size=1.0 if two else 1.27)]
    if p is not None:
        props += [prop("Footprint", d.fp_name(p), x, y, True), prop("Datasheet", "", x, y, True), prop("Description", p.desc, x, y, True),
                  prop("Level", p.level, x, y, True)]
    yn = "yes" if bom else "no"
    return "\n".join([f'(symbol (lib_id "strata:{lib}") (at {x:.2f} {y:.2f} 0) (unit {unit}) (exclude_from_sim no) (in_bom {yn}) (on_board {yn}) (dnp no) '
                      f'(uuid "{uid("sym", ref, unit)}")', *props, *[f'(pin "{esc(n)}" (uuid "{uid("pin", ref, n)}"))' for n in pins],
                      f'(instances (project "{d.PROJECT}" (path "{path}" (reference "{ref}") (unit {unit}))))', ")"])


def build_sheet(name, page):
    parts = [p for p in d.PARTS.values() if p.sheet == name]
    path = f"/{ROOT}/{uid('sheet', name)}"
    libs, body = {}, []
    cx, cy, colw = 25.4, 25.4, 0.0

    def slot(w, h):
        nonlocal cx, cy, colw
        if cy + h > YMAX and cy > 25.4:
            cx, cy, colw = cx + colw + 5.08, 25.4, 0.0
        pos = (cx + w / 2, cy)
        cy += h
        colw = max(colw, w)
        return pos

    flags = [n for n in d.FLAGGED if name == "soc_power"]
    for p in sorted(parts, key=lambda q: (sym_name(q) in ("P2", "P1"), 0)):
        lib = sym_name(p)
        libs.setdefault(lib, p)
        if lib in ("P2", "P1"):
            x, y = slot(10.16 + 2 * LABEL, 6.35)
            y += 2.54
            body.append(instance(p, lib, 1, x, y, path, [q[0] for q in p.pins]))
            for (num, _n, _et, net), left in zip(p.pins, (True, False)):
                px = x - 5.08 if left else x + 5.08
                body.append(label(net, px, y, left, (p.ref, num)) if net else f'(no_connect (at {px:.2f} {y:.2f}) (uuid "{uid("nc", p.ref, num)}"))')
            continue
        for u, pins in enumerate(units_of(p), 1):
            half = (len(pins) + 1) // 2
            rows = max(half, len(pins) - half)
            x, y = slot(2 * (HW + G) + 2 * LABEL, (rows + 1) * G + 10.16)
            y += 5.08
            body.append(instance(p, lib, u, x, y, path, [q[0] for q in pins]))
            for k, (num, _n, et, net) in enumerate(pins):
                left = k < half
                px, py = (x - (HW + G) if left else x + HW + G), y + ((k if left else k - half) + 1) * G
                if net:
                    body.append(label(net, px, py, left, (p.ref, num)))
                elif et != "no_connect":
                    body.append(f'(no_connect (at {px:.2f} {py:.2f}) (uuid "{uid("nc", p.ref, num)}"))')
    for k, net in enumerate(flags):
        libs["PWR_FLAG"] = None
        x, y = slot(10.16 + 2 * LABEL, 10.16)
        y += 7.62
        body.append(instance(None, "PWR_FLAG", 1, x, y, path, ["1"], ref=f"#FLG{k + 1:02d}", value="PWR_FLAG", bom=False))
        body.append(label(net, x, y, False, ("flag", net)))
    width = max(420.0, cx + colw + 25.4)
    head = [f'(kicad_sch (version 20250114) (generator "strata_gen") (generator_version "9.0") (uuid "{uid("file", name)}")',
            f'(paper "User" {width:.1f} {YMAX + 25.4:.1f})',
            f'(title_block (title "Strata One main board - {name}") (rev "0.1") (company "Strata One") '
            f'(comment 1 "Generated from motherboard/gen/design.py - edit the generator, not this file") '
            f'(comment 2 "Netlist-style schematic: nets are joined by global labels") (comment 3 "Placeholder parts are not selected components"))',
            "(lib_symbols", *[lib_symbol(n, q, "strata:") for n, q in libs.items()], ")"]
    return "\n".join(head + body + [")"]) + "\n", libs


def write_project():
    """Project file: electrical-check severities, board rules and net classes. pcbnew rewrites this file with
    defaults when it saves a board, so the board generator calls this again afterwards."""
    nc = {"bus_width": 12, "clearance": 0.05, "diff_pair_gap": 0.065, "diff_pair_via_gap": 0.25, "diff_pair_width": 0.05, "line_style": 0,
          "microvia_diameter": 0.2, "microvia_drill": 0.075, "name": "Default", "pcb_color": "rgba(0, 0, 0, 0.000)", "priority": 2147483647,
          "schematic_color": "rgba(0, 0, 0, 0.000)", "track_width": 0.05, "via_diameter": 0.25, "via_drill": 0.1, "wire_width": 6}
    pro = {"board": {"design_settings": {"rules": {**d.RULES, "min_silk_clearance": 0.0, "min_text_height": 0.3, "min_text_thickness": 0.04,
                                                   "solder_mask_to_copper_clearance": 0.0, "min_resolved_spokes": 1, "min_connection": 0.0}}},
           "erc": {"rule_severities": {"single_global_label": "error", "label_dangling": "error", "pin_not_connected": "error",
                                       "pin_not_driven": "error", "power_pin_not_driven": "error", "pin_to_pin": "error",
                                       "lib_symbol_mismatch": "warning", "lib_symbol_issues": "warning"}},
           "meta": {"filename": f"{d.PROJECT}.kicad_pro", "version": 3},
           "net_settings": {"classes": [nc, {**nc, "name": "POWER", "track_width": 0.15, "priority": 0},
                                        {**nc, "name": "DIFF90", "priority": 1}],
                            "meta": {"version": 4},
                            "netclass_patterns": [{"netclass": "POWER", "pattern": p} for p in ("VDD*", "VCC*", "VBAT", "VBUS", "VPH_PWR", "ELV*", "SW_*")] +
                                                 [{"netclass": "DIFF90", "pattern": p} for p in ("PCIE*", "USB_*", "DSI_*", "CSI_*", "*_DQS_*", "*_RE_P", "*_RE_N")]},
           "schematic": {"legacy_lib_dir": "", "legacy_lib_list": []},
           "sheets": [[ROOT, "Root"]] + [[uid("sheet", n), n] for n in d.SHEETS]}
    (OUT / f"{d.PROJECT}.kicad_pro").write_text(json.dumps(pro, indent=2) + "\n")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    all_libs = {}
    for page, name in enumerate(d.SHEETS, 2):
        text, libs = build_sheet(name, page)
        (OUT / f"{name}.kicad_sch").write_text(text)
        all_libs.update(libs)
    sheets = []
    for k, name in enumerate(d.SHEETS):
        x, y = 25.4 + (k % 4) * 63.5, 38.1 + (k // 4) * 38.1
        sheets.append(
            f'(sheet (at {x} {y}) (size 50.8 20.32) (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no) (stroke (width 0.1524) (type solid)) '
            f'(fill (color 0 0 0 0.0)) (uuid "{uid("sheet", name)}") '
            f'(property "Sheetname" "{name}" (at {x} {y - 0.7} 0) (effects (font (size 1.27 1.27)) (justify left bottom))) '
            f'(property "Sheetfile" "{name}.kicad_sch" (at {x} {y + 20.9} 0) (effects (font (size 1.27 1.27)) (justify left top))) '
            f'(instances (project "{d.PROJECT}" (path "/{ROOT}" (page "{k + 2}")))))')
    root = [f'(kicad_sch (version 20250114) (generator "strata_gen") (generator_version "9.0") (uuid "{ROOT}") (paper "A4")',
            '(title_block (title "Strata One main board") (rev "0.1") (company "Strata One") '
            '(comment 1 "Unrouted placement study. Not verified for fabrication."))', "(lib_symbols)", *sheets,
            '(sheet_instances (path "/" (page "1")))', ")"]
    (OUT / f"{d.PROJECT}.kicad_sch").write_text("\n".join(root) + "\n")
    (OUT / "strata.kicad_sym").write_text("\n".join(['(kicad_symbol_lib (version 20241209) (generator "strata_gen") (generator_version "9.0")',
                                                      *[lib_symbol(n, q) for n, q in sorted(all_libs.items())], ")"]) + "\n")
    (OUT / "sym-lib-table").write_text('(sym_lib_table\n  (version 7)\n  (lib (name "strata")(type "KiCad")(uri "${KIPRJMOD}/strata.kicad_sym")(options "")(descr "Generated symbols"))\n)\n')
    (OUT / "fp-lib-table").write_text('(fp_lib_table\n  (version 7)\n  (lib (name "strata")(type "KiCad")(uri "${KIPRJMOD}/strata.pretty")(options "")(descr "Generated footprints"))\n)\n')
    write_project()
    print(f"wrote {len(d.SHEETS) + 1} schematic files, {len(all_libs)} symbols, project file -> {OUT}")


if __name__ == "__main__":
    main()
