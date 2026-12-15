#!/usr/bin/env python3
"""Draw the routed board's copper layers on one sheet: motherboard/kicad/plots/routed-layers.png.

kicad-cli plots each layer to SVG (KiCad's own colours, In7.Cu darkened so its thin tracks show on white), a
small HTML page sets them out in a grid, and Chromium (through Node's playwright) takes the picture, which
Pillow then scales to 1600 pixels wide. Needs kicad-cli, node with playwright and a Chromium, and Pillow.

Usage: plot_routed.py [--work build/route/plots]
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BOARD = ROOT / "motherboard/kicad/routed/strata-one-mainboard-routed.kicad_pcb"
OUT = ROOT / "motherboard/kicad/plots/routed-layers.png"

PANELS = [   # (file tag, layer, caption)
    ("f", "F.Cu", "<b>F.Cu</b> (top): SoC, PMICs, RF, connectors; short escapes"),
    ("in2", "In2.Cu", "<b>In2.Cu</b>: signals between ground planes"),
    ("in7", "In7.Cu", "<b>In7.Cu</b>: signals between ground planes"),
    ("b", "B.Cu", "<b>B.Cu</b> (bottom, seen through the board): NAND, decoupling, camera connectors"),
    ("in4", "In4.Cu", "<b>In4.Cu</b>: VDD_1V8 everywhere else, split rails (VDD_SOC, VDD_GPU, VDD2H, VBUS, ...)"),
    ("in5", "In5.Cu", "<b>In5.Cu</b>: VPH_PWR everywhere else, split rails (VDD_BIG, VDD_LIT, VDD_AI, VDDQ, ...)"),
]
RECOLOUR = {"in7": ("#E8B2A7", "#2E8B57")}

PAGE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body {{ margin: 0; padding: 16px; background: #ffffff; font: 15px/1.3 "DejaVu Sans", Arial, sans-serif; color: #1a1a1a; width: 1568px; }}
h1 {{ font-size: 20px; margin: 0 0 4px 0; }} p.sub {{ margin: 0 0 12px 0; color: #444; }}
.grid {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }}
figure {{ margin: 0; border: 1px solid #d0d0d0; padding: 8px; background: #fafafa; }}
figure img {{ width: 100%; display: block; background: #ffffff; }}
figcaption {{ margin-top: 6px; font-size: 14px; }}
</style></head><body>
<h1>Strata One main board, machine-routed (motherboard/kicad/routed/)</h1>
<p class="sub">56 &times; 69 mm, 10 layers. KiCad 9 plots of each copper layer seen from the top; ground planes (In1, In3, In6,
In8) not shown. A routing study, not a released layout.</p>
<div class="grid">
{figures}
</div></body></html>
"""

SHOT = """const {{ chromium }} = require('playwright');
(async () => {{
  const b = await chromium.launch();
  const p = await b.newPage({{ viewport: {{ width: 1600, height: 1000 }}, deviceScaleFactor: 2 }});
  await p.goto('file://{page}');
  await p.waitForLoadState('networkidle');
  await p.screenshot({{ path: '{png}', fullPage: true }});
  await b.close();
}})();
"""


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
    figures = "\n".join(f'<figure><img src="routed-{tag}.svg"><figcaption>{cap}</figcaption></figure>' for tag, _, cap in PANELS)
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
