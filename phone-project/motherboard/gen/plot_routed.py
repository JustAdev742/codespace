#!/usr/bin/env python3
"""Draw the routed board's copper layers on one sheet: motherboard/kicad/plots/routed-layers.png.

kicad-cli plots each layer to SVG (KiCad's own colours, In7.Cu darkened so its thin tracks show on white), a
small HTML page sets them out in a grid, and Chromium (through Node's playwright) takes the picture, which
Pillow then scales to 1600 pixels wide. The power layers' captions name the rails the routing result put on
each (verification/results/motherboard_routing.json), so they follow the plane plan. Needs kicad-cli, node
with playwright and a Chromium, and Pillow; run with the system Python (it reads route.py's layer table).

Usage: plot_routed.py [--work build/route/plots]
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BOARD = ROOT / "motherboard/kicad/routed/strata-one-mainboard-routed.kicad_pcb"
OUT = ROOT / "motherboard/kicad/plots/routed-layers.png"
RESULT = ROOT / "verification/results/motherboard_routing.json"

PANELS = [   # (file tag, layer, caption; None: the rails on that power layer, from the routing result)
    ("f", "F.Cu", "<b>F.Cu</b> (top): SoC, core regulators, RF, connectors; short escapes"),
    ("in2", "In2.Cu", "<b>In2.Cu</b>: signals, between In1 (ground) and In3"),
    ("in7", "In7.Cu", "<b>In7.Cu</b>: signals between ground planes (In6, In8)"),
    ("b", "B.Cu", "<b>B.Cu</b> (bottom, seen through the board): NAND, platform PMIC, decoupling, camera connectors"),
    ("in3", "In3.Cu", None),
    ("in4", "In4.Cu", None),
    ("in5", "In5.Cu", None),
]
RECOLOUR = {"in7": ("#E8B2A7", "#2E8B57")}

PAGE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body {{ margin: 0; padding: 16px; background: #ffffff; font: 15px/1.3 "DejaVu Sans", Arial, sans-serif; color: #1a1a1a; width: 1568px; }}
h1 {{ font-size: 20px; margin: 0 0 4px 0; }} p.sub {{ margin: 0 0 12px 0; color: #444; }}
.grid {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }}
.note {{ border: 1px solid #d0d0d0; padding: 12px; background: #fafafa; font-size: 14px; }}
figure {{ margin: 0; border: 1px solid #d0d0d0; padding: 8px; background: #fafafa; }}
figure img {{ width: 100%; display: block; background: #ffffff; }}
figcaption {{ margin-top: 6px; font-size: 14px; }}
</style></head><body>
<h1>Strata One main board, machine-routed (motherboard/kicad/routed/)</h1>
<p class="sub">56 &times; 69 mm, 10 layers. KiCad 9 plots of each copper layer seen from the top; the ground planes In1, In6
and In8 are not shown. A routing study, not a released layout.</p>
<div class="grid">
{figures}
</div></body></html>
"""

SHOT = """const {{ chromium }} = require('playwright');
(async () => {{
  const b = await chromium.launch();
  const p = await b.newPage({{ viewport: {{ width: 1600, height: 400 }}, deviceScaleFactor: 2 }});
  await p.goto('file://{page}');
  await p.waitForLoadState('networkidle');
  await p.screenshot({{ path: '{png}', fullPage: true }});
  await b.close();
}})();
"""


def plane_caption(layer: str) -> str:
    """The rails the routing result put on a power layer: the layer's board-wide net, then its islands."""
    sys.path.insert(0, str(HERE))
    import route                                            # system Python: route.py needs pcbnew
    on = json.loads(RESULT.read_text())["power_layer_of_rail"]
    wide = route.WIDE[layer]
    rest = sorted(r for r, l in on.items() if l == layer and r != wide)
    core = [r for r in rest if r in route.CORE_RAILS]
    if core and len(core) == len(rest):
        return f"<b>{layer}</b>: {wide} everywhere else; the core rails {', '.join(core)}"
    return f"<b>{layer}</b>: {wide} everywhere else; islands of {', '.join(rest)}"


def main() -> None:
    work = Path(sys.argv[sys.argv.index("--work") + 1]) if "--work" in sys.argv else ROOT / "build/route/plots"
    work = work.resolve()
    work.mkdir(parents=True, exist_ok=True)
    for tag, layer, _ in PANELS:
        svg = work / f"routed-{tag}.svg"
        subprocess.run(["kicad-cli", "pcb", "export", "svg", "--layers", f"{layer},Edge.Cuts", "--mode-single", "--page-size-mode", "2",
                        "--exclude-drawing-sheet", "-o", str(svg), str(BOARD)], check=True, capture_output=True)
        if tag in RECOLOUR:
            old, new = RECOLOUR[tag]
            svg.write_text(svg.read_text().replace(old, new))
    figures = "\n".join(f'<figure><img src="routed-{tag}.svg"><figcaption>{cap or plane_caption(layer)}</figcaption></figure>'
                        for tag, layer, cap in PANELS)
    res = json.loads(RESULT.read_text())
    figures += ('\n<div class="note"><b>Result</b><br>' f'{res["connections_made"]:,} of {res["connections_total"]:,} connections made, '
                f'{res["connections_open"]} open ({res["open_signal"]} signal, {res["open_power_and_ground"]} supply); '
                f'{res["drc_violation_count"]} design-rule violations. {res["signal_vias"]:,} signal vias and '
                f'{res["vias_in_pads_to_planes"]:,} vias in pads to the planes. motherboard/README.md lists the open pins.</div>')
    (work / "sheet.html").write_text(PAGE.format(figures=figures))
    big = work / "routed-layers-2x.png"
    # .cjs: a package.json above the work directory may declare ES modules, and then a .js file cannot require()
    (work / "shot.cjs").write_text(SHOT.format(page=work / "sheet.html", png=big))
    subprocess.run(["node", str(work / "shot.cjs")], check=True)

    from PIL import Image
    im = Image.open(big).convert("RGB")
    small = im.resize((1600, round(im.size[1] * 1600 / im.size[0])), Image.LANCZOS)
    small.quantize(colors=128, method=Image.Quantize.MEDIANCUT).save(OUT, optimize=True)
    print(f"{OUT.relative_to(ROOT)}: {small.size[0]} x {small.size[1]}")


if __name__ == "__main__":
    main()
