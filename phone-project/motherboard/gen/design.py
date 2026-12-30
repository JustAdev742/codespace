#!/usr/bin/env python3
"""Single source of truth for the Strata One main board: parts, pins, nets and placement.

The schematic generator (gen_sch.py) and the board generator (gen_pcb.py) both read this
module and nothing else, so KiCad's schematic-parity check compares two independent
renderings of the same data.

Fidelity levels (field `level` of every part):
  custom       pin-out defined by this project (the S1 SoC and the NAND system-in-package).
               These are preliminary ball maps, not co-designed with a package substrate.
  standard     passives and library footprints with industry-standard land patterns.
  placeholder  merchant ICs and connectors that have not been selected. The symbol carries the
               interface pins the design needs; the footprint is a pad grid of class-typical
               body size. Every placeholder land pattern must be replaced from the chosen
               part's datasheet before any layout work.
  selected     a merchant part chosen by part number, with its pins and the copper of its land
               pattern taken from its datasheet (the five TPS6287x core-rail regulators).
  approximate  a merchant part chosen by part number whose land pattern is still a generic one
               of the right body size (the regulators' inductor): replace it from the maker's
               drawing before any layout work.

Coordinates are millimetres, top view, origin at the board's top-left corner, y downwards.
"""
from __future__ import annotations

import math
import sys
from collections import OrderedDict, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "power" / "pdn"))
import tps6287x_design as vrm  # noqa: E402  the core-rail regulators: part data and component values

BOARD_W, BOARD_H = 56.0, 69.0
NOTCH_W, NOTCH_H = 22.0, 24.0            # rear-camera cut-out, top-left corner in top view
ETYPE = {"i": "input", "o": "output", "b": "bidirectional", "p": "passive", "w": "power_in",
         "W": "power_out", "n": "no_connect", "c": "open_collector"}
PARTS: "OrderedDict[str, Part]" = OrderedDict()
REGIONS: dict[str, tuple] = {}           # name -> (side, x0, y0, x1, y1): passives are packed into these
FLAGGED: dict[str, str] = {}             # nets that reach power pins through a passive, with the reason
NEAR: dict[str, str] = {}                # part ref -> SoC rail: the part takes the slot of its region nearest that rail's balls
SPREAD: set = set()                      # regions (or tuples of regions) filled by nearest slot instead of row by row
_count: dict[str, int] = defaultdict(int)


class Part:
    def __init__(self, ref, value, desc, fp, pins, sheet, level, pos=None, side="F", rot=0, region=None):
        self.ref, self.value, self.desc, self.fp, self.pins = ref, value, desc, fp, pins
        self.sheet, self.level, self.pos, self.side, self.rot, self.region = sheet, level, pos, side, rot, region
        assert ref not in PARTS, ref
        PARTS[ref] = self


def rows_letters(n):
    letters = "ABCDEFGHJKLMNPRTUVWY"
    names = list(letters) + [a + b for a in letters for b in letters]
    return names[:n]


def ball_names(rows, cols):
    return [f"{r}{c + 1}" for r in rows_letters(rows) for c in range(cols)]


def parse(spec, numbers):
    """'NAME:type[:NET][*count], ...' -> pin list. NET defaults to NAME; '-' leaves the pin unconnected.
    For a repeated output or power output only the first pad keeps the driving type."""
    out, it = [], iter(numbers)
    for tok in spec.replace("\n", " ").split(","):
        tok = tok.strip()
        if not tok:
            continue
        cnt = 1
        if "*" in tok:
            tok, c = tok.rsplit("*", 1)
            cnt = int(c)
        f = tok.split(":")
        net = f[2] if len(f) > 2 else f[0]
        for k in range(cnt):
            t = "p" if (f[1] in "Wo" and k) else f[1]
            out.append((next(it), f[0], ETYPE[t], None if net == "-" else net))
    out += [(n, "NC", "no_connect", None) for n in it]
    return out


def grid_dims(body_w, body_h, pitch):
    return int((body_h - 0.4) / pitch + 1e-6) + 1, int((body_w - 0.4) / pitch + 1e-6) + 1


def ic(ref, value, desc, body, pitch, spec, sheet, pos, side="F", rot=0, level="placeholder"):
    rows, cols = grid_dims(body[0], body[1], pitch)
    pad = {0.35: 0.2, 0.4: 0.23, 0.5: 0.27}.get(pitch, round(pitch * 0.55, 2))
    return Part(ref, value, desc, ("grid", rows, cols, pitch, pad, body[0], body[1]),
                parse(spec, ball_names(rows, cols)), sheet, level, pos, side, rot)


def lands(ref, value, desc, name, pads, body, spec, sheet, pos, side="F", rot=0, level="selected"):
    """A part with a land pattern given pad by pad: pads is ((number, x, y, w, h), ...) in mm, top view, y down."""
    return Part(ref, value, desc, ("lands", name, tuple(pads), body[0], body[1]),
                parse(spec, list(dict.fromkeys(q[0] for q in pads))), sheet, level, pos, side, rot)


def two(prefix, value, desc, fp, a, b, sheet, region=None, level="standard", pos=None, side="F", rot=0):
    _count[prefix] += 1
    return Part(f"{prefix}{_count[prefix]}", value, desc, fp, [("1", "1", "passive", a), ("2", "2", "passive", b)],
                sheet, level, pos, side, rot, region)


CAP_FP = {"01005": ("lib", "Capacitor_SMD", "C_01005_0402Metric"), "0201": ("lib", "Capacitor_SMD", "C_0201_0603Metric"),
          "0402": ("lib", "Capacitor_SMD", "C_0402_1005Metric"), "0603": ("lib", "Capacitor_SMD", "C_0603_1608Metric")}


def C(net, n, value, size, sheet, region, other="GND", near=None, pos=None, side="F", rot=0):
    for _ in range(n):
        part = two("C", value, f"MLCC {value} X5R/X6S {size}", CAP_FP[size], net, other, sheet, region, pos=pos, side=side, rot=rot)
        if near:
            NEAR[part.ref] = near


def R(a, b, value, sheet, region, pos=None, side="F", rot=0):
    two("R", value, f"Resistor {value} 01005", ("lib", "Resistor_SMD", "R_01005_0402Metric"), a, b, sheet, region, pos=pos, side=side, rot=rot)


def L(a, b, value, sheet, region, size=(2.0, 1.6)):
    two("L", value, f"Power inductor {value}, {size[0]}x{size[1]} mm moulded", ("chip", size[0], size[1], 0.55), a, b, sheet, region)


def conn(ref, value, desc, n, spec, sheet, pos, side="F", rot=0):
    nums = [str(i + 1) for i in range(n)] + ["MP1", "MP2"]
    pins = parse(spec, nums[:n]) + [("MP1", "MP", "passive", "GND"), ("MP2", "MP", "passive", "GND")]
    return Part(ref, value, desc, ("b2b", n, 0.35), pins, sheet, "placeholder", pos, side, rot)


def single(ref, value, desc, fp, net, sheet, pos=None, side="B", region=None, level="standard"):
    return Part(ref, value, desc, fp, [("1", "1", "passive", net)], sheet, level, pos, side, region=region)


# --------------------------------------------------------------------------- Strata S1 ball map
SOC_N, SOC_PITCH = 31, 0.4


def soc_signals():
    s = []
    for cam, lanes in (("M", 4), ("UW", 4), ("F", 2)):
        s += [(f"CSI_{cam}_CK_{p}", "i") for p in "PN"] + [(f"CSI_{cam}_D{d}_{p}", "i") for d in range(lanes) for p in "PN"]
    for port in (0, 1):
        s += [(f"PCIE{port}_TX_P", "o"), (f"PCIE{port}_TX_N", "o"), (f"PCIE{port}_RX_P", "i"), (f"PCIE{port}_RX_N", "i"),
              (f"PCIE{port}_REFCLK_P", "o"), (f"PCIE{port}_REFCLK_N", "o"), (f"PCIE{port}_CLKREQ_N", "b"),
              (f"PCIE{port}_PERST_N", "o"), (f"PCIE{port}_WAKE_N", "i")]
    s += [(f"USB_SS{d}{n}_{p}", "o" if d == "TX" else "i") for n in (1, 2) for d in ("TX", "RX") for p in "PN"]
    s += [("USB_DP", "b"), ("USB_DM", "b"), ("DP_AUX_P", "b"), ("DP_AUX_N", "b"), ("USB_VBUS_DET", "i")]
    s += [("UART0_TX", "o"), ("UART0_RX", "i"), ("UART1_TX", "o"), ("UART1_RX", "i"), ("UART1_RTS_N", "o"), ("UART1_CTS_N", "i")]
    for n in (0, 1):
        s += [(f"I2S{n}_BCLK", "o"), (f"I2S{n}_LRCK", "o"), (f"I2S{n}_DOUT", "o"), (f"I2S{n}_DIN", "i")]
    s += [("PDM0_CLK", "o"), ("PDM0_DAT", "i"), ("PDM1_CLK", "o"), ("PDM1_DAT", "i")]
    s += [(f"GPIO{n}", "b") for n in range(64)]
    s += [(f"I2C{n}_{x}", "b") for n in range(6) for x in ("SCL", "SDA")] + [("I3C_SCL", "o"), ("I3C_SDA", "b")]
    s += [(f"SPI{n}_{x}", t) for n in (0, 1) for x, t in (("SCLK", "o"), ("MOSI", "o"), ("MISO", "i"), ("CS_N", "o"))]
    s += [(f"DSI_{x}_{p}", "o") for x in ("CK", "D0", "D1", "D2", "D3") for p in "PN"]
    s += [("JTAG_TCK", "i"), ("JTAG_TMS", "i"), ("JTAG_TDI", "i"), ("JTAG_TRST_N", "i"), ("JTAG_TDO", "o")]
    s += [(f"BOOT_MODE{n}", "i") for n in range(3)] + [("XO_38M4", "i")]
    s += [("SPMI_CLK", "o"), ("SPMI_DATA", "b"), ("PS_HOLD", "o"), ("RESET_N", "i"), ("PMIC_IRQ_N", "i"),
          ("SLEEP_CLK_32K", "i"), ("THERM_TRIP_N", "o"), ("TDIODE_P", "p"), ("TDIODE_N", "p")]
    s += [(f"VSENSE_{r}_{p}", "p") for r in ("BIG", "LIT", "GPU", "SOC", "AI") for p in "PN"]
    # Sense balls of the three memory rails, tied to the rail at the die: the platform PMIC's feedback pins come here.
    # As pads of the rails themselves they hung on a plane island under the PMIC that nothing joined to the SoC.
    s += [(f"VSENSE_{r}", "p") for r in ("2H", "2L", "Q")]
    for ch in range(8):                                   # NAND channels last: they take the west side, facing the SiP
        s += [(f"ND{ch}_DQ{b}", "b") for b in range(8)] + [(f"ND{ch}_DQS_P", "b"), (f"ND{ch}_DQS_N", "b"),
              (f"ND{ch}_RE_P", "o"), (f"ND{ch}_RE_N", "o"), (f"ND{ch}_WE_N", "o"), (f"ND{ch}_CLE", "o"),
              (f"ND{ch}_ALE", "o"), (f"ND{ch}_CE_N", "o"), (f"ND{ch}_RB_N", "i")]
    return s + [("ND_WP_N", "o")]


GPIO_FUNCS = ["CAM_M_RST_N", "CAM_M_MCLK", "CAM_UW_RST_N", "CAM_UW_MCLK", "CAM_F_RST_N", "CAM_F_MCLK", "DISP_RST_N", "DISP_TE",
              "TP_INT_N", "TP_RST_N", "ALS_INT_N", "MDM_PWR_EN", "MDM_RESET_N", "MDM_WAKE_AP", "AP_WAKE_MDM", "WL_EN", "BT_EN",
              "WL_WAKE_AP", "BT_WAKE_AP", "NFC_IRQ", "NFC_EN", "IMU_INT1", "IMU_INT2", "MAG_INT", "CHG_INT_N", "PD_INT_N",
              "FG_ALRT_N", "AMP_INT_N", "AMP_RST_N", "HAP_EN", "HAP_INT_N", "FLED_EN", "FLED_STROBE", "KEY_VOL_UP_N",
              "KEY_VOL_DN_N", "FP_INT", "FP_RST_N", "SIM1_DET", "HALL_INT_N", "SUB_ID0", "SUB_ID1", "DPM_EN", "USB_SBU_SEL",
              "SC_CHG_EN", "ESIM_RST_N", "PMA_SCL", "PMA_SDA", "PMB_SCL", "PMB_SDA", "CORE_PG"]
SOC_UNUSED = {"SPI1_SCLK", "SPI1_MOSI", "SPI1_MISO", "SPI1_CS_N"}
# Core rails take wedges of the inner disc of power balls, clockwise from CORE_START (0 = the north-west corner, 45 = north):
# each wedge faces the side of the SoC where its regulator stands (VDD_BIG north, VDD_GPU east, VDD_SOC south,
# VDD_LIT and VDD_AI west). The I/O rails take wedges of the ring round that disc: the 1.8 V rail, which has a
# board-wide plane, to the north, the rest towards the platform PMIC on the south and west.
CORE_RAILS = [("VDD_BIG", 24), ("VDD_GPU", 18), ("VDD_SOC", 14), ("VDD_LIT", 14), ("VDD_AI", 10), ("VDD_AON", 2)]
CORE_START = 45.0 - 24 / 82 * 180
CORE_HOLE = 2.0                                          # ball pitches: no supply ball this near the centre of the SoC
IO_RAILS = [("VDD_1V8", 14), ("VDD_USB_3V3", 2), ("VDD2L_0V9", 6), ("VDDQ_0V5", 12), ("VDD2H_1V05", 12), ("VDD_1V2", 10),
            ("VDDA_0V8", 8), ("VDDA_1V8", 6)]
IO_START = 45.0 - 14 / 70 * 180


def soc_pins():
    n, mid = SOC_N, (SOC_N - 1) / 2
    name = dict(zip([(r, c) for r in range(n) for c in range(n)], ball_names(n, n)))
    ring = lambda r, c: min(r, c, n - 1 - r, n - 1 - c)
    ang = lambda r, c: (math.degrees(math.atan2(c - mid, mid - r)) + 405) % 360     # 0 at the NW corner, clockwise
    pins = {}
    sig = sorted([p for p in name if ring(*p) <= 5 and (p[0] + 2 * p[1]) % 3], key=lambda p: (ang(*p), ring(*p)))
    signals = soc_signals()
    assert len(signals) <= len(sig), (len(signals), len(sig))
    step = len(sig) / len(signals)                         # spread the spare slots evenly as extra grounds
    for k, (nm, t) in enumerate(signals):
        net = nm
        if nm.startswith("GPIO"):
            g = int(nm[4:])
            net = GPIO_FUNCS[g] if g < len(GPIO_FUNCS) else None
        if nm in SOC_UNUSED:
            net = None
        pins[sig[int(k * step)]] = (nm, ETYPE[t], net)
    # The wedges of the core rails meet at the centre, where each is narrower than the ball pitch: a rail's ball there
    # sits among the others' and its copper has to thread between them. The middle of the grid (within CORE_HOLE
    # pitches of the centre) is ground instead.
    pwr = sorted([p for p in name if ring(*p) >= 6 and (p[0] + p[1]) % 2 == 0 and (p[0] - mid) ** 2 + (p[1] - mid) ** 2 > CORE_HOLE ** 2],
                 key=lambda p: (p[0] - mid) ** 2 + (p[1] - mid) ** 2)
    n_core = sum(c for _, c in CORE_RAILS)
    n_io = sum(c for _, c in IO_RAILS)
    for group, rails, start in ((pwr[:n_core], CORE_RAILS, CORE_START), (pwr[n_core:n_core + n_io], IO_RAILS, IO_START)):
        it = iter(sorted(group, key=lambda p: (ang(*p) - start) % 360))
        for rail, cnt in rails:
            for _ in range(cnt):
                pins[next(it)] = (rail, "power_in", rail)
    return [(name[p], *pins.get(p, ("VSS", "power_in", "GND"))) for p in name]


NAND_POS = (20.5, 42.0)                                  # on the back of the board, west of the SoC


def grid_xy(pos, side, rows, cols, pitch, r, c):
    """Board position of ball (r, c) of a grid part, as gen_pcb lays it out: columns along x, rows along y, and a
    part on the back mirrored left to right about its position."""
    x = (c - (cols - 1) / 2) * pitch
    return pos[0] + (-x if side == "B" else x), pos[1] + (r - (rows - 1) / 2) * pitch


def assignment(cost):
    """Each row to its own column at the least total cost (Hungarian method; rows <= columns)."""
    n, m, inf = len(cost), len(cost[0]), float("inf")
    u, v, p, way = [0.0] * (n + 1), [0.0] * (m + 1), [0] * (m + 1), [0] * (m + 1)
    for i in range(1, n + 1):
        p[0], j0 = i, 0
        minv, used = [inf] * (m + 1), [False] * (m + 1)
        while True:
            used[j0], i0, delta, j1 = True, p[j0], inf, 0
            for j in range(1, m + 1):
                if not used[j]:
                    cur = cost[i0 - 1][j - 1] - u[i0] - v[j]
                    if cur < minv[j]:
                        minv[j], way[j] = cur, j0
                    if minv[j] < delta:
                        delta, j1 = minv[j], j
            for j in range(m + 1):
                if used[j]:
                    u[p[j]] += delta
                    v[j] -= delta
                else:
                    minv[j] -= delta
            j0 = j1
            if p[j0] == 0:
                break
        while j0:
            j1 = way[j0]
            p[j0] = p[j1]
            j0 = j1
    out = [0] * n
    for j in range(1, m + 1):
        if p[j]:
            out[p[j] - 1] = j - 1
    return out


NAND_LANE = [f"DQ{i}" for i in range(8)] + ["DQS_P", "DQS_N"]      # a channel's byte lane: matched to a few picoseconds


def octile(a, b):
    """Length of the shortest path between two points in the router's eight directions."""
    dx, dy = abs(a[0] - b[0]), abs(a[1] - b[1])
    return max(dx, dy) + (math.sqrt(2) - 1) * min(dx, dy)


def nand_pins(rows=22, cols=18, pitch=0.5, pos=NAND_POS, side="B"):
    """Signals on the outer four rings, with a ground ball in every third place among them as on the SoC; supplies
    in the middle. The byte lanes (DQ0-DQ7, DQS_P and DQS_N of each channel), whose ten signals must arrive within
    a few picoseconds of each other, choose first: a least-total-length matching to their SoC balls gives them the
    balls nearest the SoC, then each lane's ten balls are shared out again among its ten signals so that their
    lengths in the router's eight directions come out as nearly equal as they can. The other signals (single data
    rate, or matched only within a pair) take the balls left, by a least-total-length matching.

    The first map filled a checkerboard row by row and put signals nine rings deep, where no routing layer can
    reach them (found by the autorouter). The second matched all 137 signals at once for the least total length,
    which spread every byte lane across the package: 6.7-9.1 mm of difference within a lane before any routing
    (motherboard/README.md, "NAND length matching")."""
    name = dict(zip([(r, c) for r in range(rows) for c in range(cols)], ball_names(rows, cols)))
    ring = lambda r, c: min(r, c, rows - 1 - r, cols - 1 - c)
    slots = [q for q in name if ring(*q) <= 3 and (q[0] + 2 * q[1]) % 3]
    signals = [s for s in soc_signals() if s[0].startswith("ND")]
    soc = PARTS["U1"]
    _, sr, sc, sp = soc.fp[:4]
    idx = {b: divmod(k, sc) for k, b in enumerate(ball_names(sr, sc))}
    soc_xy = {net: grid_xy(soc.pos, soc.side, sr, sc, sp, *idx[ball]) for ball, _, _, net in soc.pins if net}
    slot_xy = [grid_xy(pos, side, rows, cols, pitch, *q) for q in slots]
    in_lane = lambda nm: nm.split("_", 1)[1] in NAND_LANE
    lanes, rest = [s for s in signals if in_lane(s[0])], [s for s in signals if not in_lane(s[0])]
    take = dict(zip((nm for nm, _ in lanes), assignment([[math.dist(soc_xy[nm], q) for q in slot_xy] for nm, _ in lanes])))
    for ch in sorted({nm.split("_")[0] for nm, _ in lanes}):
        nets = [nm for nm, _ in lanes if nm.startswith(ch + "_")]
        js = [take[nm] for nm in nets]
        dist = [[octile(soc_xy[n], slot_xy[j]) for j in js] for n in nets]
        lo, hi, best = min(map(min, dist)), max(map(max, dist)), None
        for k in range(200):                                   # nearest to a common length, for 200 lengths
            level = lo + (hi - lo) * k / 199
            p = assignment([[(dist[i][j] - level) ** 2 for j in range(len(js))] for i in range(len(nets))])
            got = [dist[i][p[i]] for i in range(len(nets))]
            key = (round(max(got) - min(got), 6), round(sum(got), 6))
            if best is None or key < best[0]:
                best = (key, p)
        take.update({n: js[best[1][i]] for i, n in enumerate(nets)})
    left = [j for j in range(len(slots)) if j not in set(take.values())]
    take.update({nm: left[j] for (nm, _), j in zip(rest, assignment([[math.dist(soc_xy[nm], slot_xy[j]) for j in left] for nm, _ in rest]))})
    flip = {"input": "output", "output": "input"}
    pins = {slots[take[nm]]: (nm, flip.get(ETYPE[t], ETYPE[t]), nm) for nm, t in signals}
    core = [q for q in name if ring(*q) >= 5 and (q[0] + q[1]) % 2 == 0]
    for k in range(40):
        rail = "VCC_NAND_2V5" if k % 5 < 2 else "VDD_1V2"
        pins[core[int(k * len(core) / 40)]] = ("VCC" if k % 5 < 2 else "VCCQ", "power_in", rail)
    return [(name[q], *pins.get(q, ("VSS", "power_in", "GND"))) for q in name]


# --------------------------------------------------------------------------- regions for passives
REGIONS.update({
    "soc_under": ("B", 31.8, 33.8, 44.2, 46.2), "soc_ring_n": ("B", 31.5, 31.3, 47.0, 33.5),
    "soc_ring_s": ("B", 31.5, 46.5, 47.0, 48.7), "soc_ring_e": ("B", 44.6, 33.7, 47.0, 46.3),
    "soc_series": ("B", 27.0, 33.8, 31.2, 46.2), "nand_C": ("B", 14.5, 49.0, 26.5, 52.0),
    "cam_C": ("B", 2.0, 29.2, 30.0, 31.4), "tp": ("B", 40.0, 50.0, 55.0, 56.0), "bot_misc": ("B", 2.6, 33.0, 13.0, 60.0),
    "pm1_in": ("F", 13.0, 43.0, 18.8, 46.0),
    "pm1_misc": ("F", 13.0, 35.0, 18.8, 39.2), "pm2_L": ("B", 33.0, 52.0, 39.6, 58.4), "pm2_C": ("B", 24.0, 58.6, 40.0, 62.6),
    "chg_C": ("F", 27.0, 54.5, 40.6, 60.2), "dpm_L": ("F", 0.8, 60.0, 8.0, 64.4), "dpm_C": ("F", 0.8, 56.5, 9.0, 59.8),
    "io_misc": ("F", 9.5, 59.5, 26.0, 64.4), "mdm_C": ("F", 13.0, 29.0, 31.0, 30.7), "mpm_L": ("F", 19.0, 24.6, 31.0, 26.8),
    "mdm_bulk": ("F", 19.0, 27.0, 31.0, 28.9), "rf_C": ("F", 31.0, 17.5, 34.5, 31.0), "wl_C": ("F", 46.5, 31.6, 55.5, 33.7),
    "sens_C": ("F", 47.4, 46.7, 55.5, 48.8),
})

# --------------------------------------------------------------------------- parts
Part("U1", "Strata S1", "Application SoC, 961-ball PoP FCBGA 13x13 mm, 0.4 mm pitch (custom; preliminary ball map)",
     ("grid", SOC_N, SOC_N, SOC_PITCH, 0.23, 13.0, 13.0), soc_pins(), "soc", "custom", (38.0, 40.0), "F")
Part("U2", "Strata NAND SiP 8x512Gb", "8 raw 3D-NAND dies on 8 ONFI NV-LPDDR4 channels, 396-ball BGA 11.5x13 mm (custom)",
     ("grid", 22, 18, 0.5, 0.27, 11.5, 13.0), nand_pins(), "memory", "custom", NAND_POS, "B")

RING = ("soc_ring_n", "soc_ring_s", "soc_ring_e")      # a tuple of regions fills in order
SPREAD.update({"soc_under", RING})                     # the SoC's decoupling: each capacitor to the free place nearest its rail's balls

# --------------------------------------------------------------------------- core rails: one TI TPS6287x each
# Copper of TI's land pattern example for the RXS0016A package (drawing 4226093/E in the TPS6287x datasheet), top
# view, SW (pad 7) at the bottom. Pads 1 and 13 are L-shaped: two rectangles each. Not drawn: the solder-mask-defined
# openings of pads 6 to 8 and the paste apertures, which the assembler takes from TI's drawing.
TPS6287X_PADS = (
    ("1", -1.0, -1.675, 0.25, 0.6), ("1", -1.175, -1.5, 0.6, 0.25), ("2", -1.175, -1.0, 0.6, 0.25), ("3", -1.175, -0.5, 0.6, 0.25),
    ("4", -1.175, 0.0, 0.6, 0.25), ("5", -1.175, 0.5, 0.6, 0.25), ("6", -1.175, 1.425, 0.6, 1.1), ("7", 0.0, 1.675, 1.25, 0.6),
    ("8", 1.175, 1.425, 0.6, 1.1), ("9", 1.175, 0.5, 0.6, 0.25), ("10", 1.175, 0.0, 0.6, 0.25), ("11", 1.175, -0.5, 0.6, 0.25),
    ("12", 1.175, -1.0, 0.6, 0.25), ("13", 1.0, -1.675, 0.25, 0.6), ("13", 1.175, -1.5, 0.6, 0.25), ("14", 0.5, -1.675, 0.25, 0.6),
    ("15", 0.0, -1.675, 0.25, 0.6), ("16", -0.5, -1.675, 0.25, 0.6), ("17", 0.0, 0.0, 1.25, 2.25))
# Each regulator stands outside the side of the SoC that its rail's ball wedge faces (CORE_RAILS above), with its SW
# pad towards the SoC: regulator, inductor, then the rail's 22 uF capacitors along the SoC's edge, so the current
# runs straight in. rail: (point on the SoC's edge, rotation of the regulator's footprint, where its six small parts
# go, region of the 22 uF capacitors).
V_L, V_REG = 4.6, 9.05                                   # mm from the SoC's edge to the inductor's and the regulator's centre
CELLS = {
    "VDD_BIG": ((40.0, 33.5), 0, "left", ("F", 35.1, 31.2, 44.9, 33.3)),
    "VDD_GPU": ((44.5, 40.0), 270, "left", ("F", 44.75, 36.6, 46.75, 46.0)),
    "VDD_SOC": ((44.6, 46.5), 180, "behind", ("F", 41.0, 46.75, 46.8, 48.85)),
    "VDD_LIT": ((31.5, 44.7), 90, "behind", ("F", 29.25, 41.1, 31.25, 48.4)),
    "VDD_AI": ((31.5, 36.9), 90, "behind", ("F", 29.25, 33.7, 31.25, 40.9)),
}
# The back of the board has no capacitor ring on the SoC's west side (the NAND's series parts are there). VDD_AI's balls
# are on that side, and its 4.7 uF capacitors took ring places 7 mm away, in the middle of VDD_LIT's copper; they go
# with its bulk capacitors at the SoC's west edge instead.
EDGE_RING = {"VDD_AI"}
STRAP = {"6.2k to GND": ("6.2k 1%", "GND"), "short to GND": ("0R", "GND"), "47k to VIN": ("47k 1%", "VPH_PWR"),
         "short to VIN": ("0R", "VPH_PWR")}


def turn(rot, x, y):
    """A footprint point after KiCad's rotation: anticlockwise on the screen, y downwards."""
    c, sn = round(math.cos(math.radians(rot))), round(math.sin(math.radians(rot)))
    return x * c + y * sn, -x * sn + y * c


def ohms(v):
    return "0R" if v == 0 else f"{v / 1e3:g}k" if v >= 1e3 else f"{v:g}R"


POURS = []        # (net, layer, corner points): copper areas on an outer layer, which route.py fills with the planes


def core_cell(ref, rail):
    """One regulator and its parts, in the regulator's own frame: x to its right, y towards the SoC (its SW side).
    The input capacitors stand at the two VIN-GND pin pairs, the smaller one nearer, the same on both sides, as the
    datasheet's layout guidelines ask; the compensation parts go between COMP and GOSNS.

    Copper on the part side, as the same guidelines ask: at each pin pair one area joins the two capacitors' input
    pads to the VIN pin and another their ground pads to the GND pin, so the switching current loop closes on one
    layer; a third joins the SW pin to the inductor and no further. The output leaves the inductor's far pad
    through a via array to the rail's plane."""
    (ax, ay), rot, misc, bulk = CELLS[rail]
    r, dsn, x = vrm.RAILS[rail], vrm.design(rail), rail[4:]
    ox, oy = turn(rot, 0, -V_REG)
    cx, cy = ax + ox, ay + oy

    def at(lx, ly):
        dx, dy = turn(rot, lx, ly)
        return round(cx + dx, 4), round(cy + dy, 4)

    up = (270 + rot) % 360                                 # a two-pad part with pad 1 away from the SoC
    bus = f"PM{r['bus']}"
    lands(ref, dsn["part"] + "WRXSR",
          f"TI {dsn['part']}: {dsn['rated_a']} A buck, 2.7-6 V in, I2C address {dsn['i2c_address']} on {bus}, starts at {dsn['startup_v']} V; "
          f"RXS0016A VQFN-FCRLF 2.55x3.55 mm; copper per TI's land pattern example",
          "TPS6287x_RXS0016A", TPS6287X_PADS, (2.55, 3.55),
          f"""COMP:p:COMP_{x}, GOSNS:i:VSENSE_{x}_N, VOSNS:i:VSENSE_{x}_P, EN:b:EN_{x}, VIN:w:VPH_PWR, GND:w, SW:W:SW_{x}, GND:w,
          VIN:w:VPH_PWR, PG:c:CORE_PG, MODE:i:GND, SDA:b:{bus}_SDA, SCL:i:{bus}_SCL, SYNC_OUT:n:-, VSEL:i:VSEL_{x}, FSEL:i:FSEL_{x},
          EP:w:GND""", "soc_power", (cx, cy), rot=rot)
    ind = vrm.INDUCTOR
    two("L", f"{ind['l'] * 1e9:g}nH", f"Power inductor {ind['l'] * 1e9:g} nH, {ind['isat']:g} A saturation, {ind['part']}, "
        f"{ind['size_mm'][0]}x{ind['size_mm'][1]}x{ind['size_mm'][2]} mm (generic land pattern)", ("chip", 4.0, 4.0, 1.0),
        f"SW_{x}", rail, "soc_power", level="approximate", pos=at(0, V_REG - V_L), rot=up)
    def area(net, x0, y0, x1, y1):
        POURS.append((net, "F.Cu", [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]))

    for sx in (-1, 1):                                     # at each VIN-GND pin pair: 100 nF, then 22 uF behind it
        C("VPH_PWR", 1, "100nF 6.3V", "01005", "soc_power", None, pos=at(sx * 2.0, 0.96), rot=up)
        C("VPH_PWR", 1, "22uF 10V", "0603", "soc_power", None, pos=at(sx * 3.105, 1.05), rot=up)
        area("VPH_PWR", sx * 0.875, 0.375, sx * 3.58, 0.91)   # VIN pin, 100 nF and 22 uF input pads
        area("GND", sx * 0.875, 1.01, sx * 3.58, 1.975)       # GND pin and the two capacitors' ground pads
    area(f"SW_{x}", -0.625, 1.375, 0.625, V_REG - V_L - 1.0)   # SW pin to the inductor's near pad
    r01005, c01005 = ("lib", "Resistor_SMD", "R_01005_0402Metric"), CAP_FP["01005"]
    strap_v, strap_to = STRAP[r["vsel"]]
    fsel_v, fsel_to = STRAP[vrm.FSEL]
    small = [("R", ohms(dsn["rz_ohm"]), f"Resistor {ohms(dsn['rz_ohm'])} 1% 01005 (loop compensation RZ)", r01005, f"COMP_{x}", f"CZ_{x}"),
             ("C", f"{dsn['cc_nf']:g}nF X7R", f"MLCC {dsn['cc_nf']:g} nF X7R 01005 (loop compensation CC)", c01005, f"VSENSE_{x}_N", f"CZ_{x}"),
             ("C", f"{dsn['cc2_pf']}pF C0G", f"MLCC {dsn['cc2_pf']} pF C0G 01005 (loop compensation CC2)", c01005, f"COMP_{x}", f"VSENSE_{x}_N"),
             ("R", fsel_v, f"Resistor {fsel_v} 01005 (FSEL strap: {vrm.DEVICE['fsel'][vrm.FSEL] / 1e6:g} MHz)", r01005, f"FSEL_{x}", fsel_to),
             ("R", strap_v, f"Resistor {strap_v} 01005 (VSEL strap: {dsn['startup_v']} V, address {dsn['i2c_address']})", r01005, f"VSEL_{x}", strap_to),
             ("R", "15k", "Resistor 15k 01005 (EN series resistor)", r01005, f"EN_{x}", "CORE_EN")]
    for k, (prefix, value, desc, fp, a, b) in enumerate(small):      # pad 1 towards the regulator
        if misc == "behind":
            pos, prot = at(-1.775 + 0.71 * k, -2.79), (90 + rot) % 360
        else:
            pos, prot = at(-4.5, -1.775 + 0.71 * k), (180 + rot) % 360
        two(prefix, value, desc, fp, a, b, "soc_power", pos=pos, rot=prot)
    REGIONS[f"bulk_{x.lower()}"] = bulk
    C(rail, r["n22"], "22uF 4V", "0402", "soc_power", f"bulk_{x.lower()}")
    if rail in EDGE_RING:
        C(rail, r["n4u7"], "4.7uF 4V", "0201", "soc_power", f"bulk_{x.lower()}")
    else:
        C(rail, r["n4u7"], "4.7uF 4V", "0201", "soc_power", RING, near=rail)
    C(rail, r["n1u"], "1uF 4V", "01005", "soc_power", "soc_under", near=rail)
    FLAGGED[rail] = "buck converter output, reached through the inductor"


for _k, _rail in enumerate(CELLS):
    core_cell(f"U{40 + _k}", _rail)
C("VDD_AON", 2, "1uF 4V", "01005", "soc_power", "soc_under", near="VDD_AON")
for rail, n10, n1 in (("VDD2H_1V05", 2, 4), ("VDDQ_0V5", 2, 4), ("VDD2L_0V9", 1, 2), ("VDD_1V8", 2, 6), ("VDD_1V2", 2, 6)):
    C(rail, n10, "10uF 4V", "0402", "soc_power", "pm2_C")
    C(rail, n1, "1uF 4V", "01005", "soc_power", "soc_under", near=rail)
    FLAGGED[rail] = "buck converter output, reached through the inductor"
for rail in ("VDDA_0V8", "VDDA_1V8"):
    C(rail, 1, "4.7uF 4V", "0201", "soc_power", RING, near=rail)
    C(rail, 2, "100nF 6.3V", "01005", "soc_power", "soc_under", near=rail)
C("VDD_USB_3V3", 1, "1uF 6.3V", "01005", "soc_power", "soc_under", near="VDD_USB_3V3")

# The always-on functions that the core PMIC carried: with the core rails on discrete regulators, a small PMIC
# (or the platform PMIC, if the part chosen has them) keeps the AON LDO, the clock, the sequencer and the ADC.
# CORE_EN starts the five regulators through their 15 kohm resistors; CORE_PG is their open-drain power-good, wired together.
ic("U3", "PMIC-AON", "Always-on PMIC: AON LDO, RTC, power sequencer, ADC, SPMI (merchant, not selected)",
   (2.4, 2.4), 0.4, """VIN:w:VPH_PWR*2, GND:w*5, VIN_LDO:w:VDD_1V2, LDO_AON:W:VDD_AON, VREF:p:PM1_VREF, CORE_EN:o, CORE_PG:i,
   SPMI_CLK:i, SPMI_DATA:b, PS_HOLD:i, RESET_N:o, PMIC_IRQ_N:c, SLEEP_CLK_32K:o, THERM_TRIP_N:i, XO_EN:o, KEY_PWR_N:i,
   XTAL32_IN:p:X32_IN, XTAL32_OUT:p:X32_OUT, ADC_TDP:p:TDIODE_P, ADC_TDN:p:TDIODE_N, VBAT_SNS:i:VBAT""", "soc_power", (16.6, 41.0))
C("VPH_PWR", 2, "10uF 10V", "0402", "soc_power", "pm1_in")
for _bus in "AB":                                            # the two regulator I2C buses (four addresses each at most)
    for _x in ("SCL", "SDA"):
        R(f"PM{_bus}_{_x}", "VDD_1V8", "2.2k", "soc_power", "pm1_misc")
R("CORE_PG", "VDD_1V8", "100k", "soc_power", "pm1_misc")
C("PM1_VREF", 1, "100nF 6.3V", "01005", "soc_power", "pm1_misc")
C("X32_IN", 1, "12pF C0G", "01005", "soc_power", "pm1_misc")
C("X32_OUT", 1, "12pF C0G", "01005", "soc_power", "pm1_misc")
R("PMIC_IRQ_N", "VDD_1V8", "100k", "soc_power", "pm1_misc")
two("Y", "32.768kHz", "Tuning-fork crystal 1.6x1.0 mm", ("chip", 1.6, 1.0, 0.5), "X32_IN", "X32_OUT", "soc_power", "pm1_misc")
ic("Y2", "TCXO 38.4MHz", "Temperature-compensated oscillator 2.0x1.6 mm (merchant, not selected)", (2.0, 1.6), 1.2,
   "VDD:w:VDD_1V8, OUT:o:XO_38M4, EN:i:XO_EN, GND:w", "soc_power", (47.6, 35.5))
for n in range(3):
    R(f"BOOT_MODE{n}", "GND", "100k", "soc", "soc_series")
for n in range(6):
    for x in ("SCL", "SDA"):
        R(f"I2C{n}_{x}", "VDD_1V8", "2.2k", "soc", "soc_series")
for net in ("PCIE0_CLKREQ_N", "PCIE0_WAKE_N", "PCIE1_CLKREQ_N", "PCIE1_WAKE_N", "CHG_INT_N", "PD_INT_N", "FG_ALRT_N", "AMP_INT_N",
            "HAP_INT_N", "HALL_INT_N"):
    R(net, "VDD_1V8", "100k", "soc", "soc_series")
for port, peer in ((0, "MDM"), (1, "WL")):                   # PCIe AC coupling, both directions
    for p in "PN":
        C(f"PCIE{port}_TX_{p}", 1, "220nF 6.3V", "01005", "soc", "soc_series", other=f"PCIE{port}_TX_C_{p}")
        C(f"{peer}_PCIE_TX_{p}", 1, "220nF 6.3V", "01005", "soc", "soc_series", other=f"PCIE{port}_RX_{p}")
for n in (1, 2):                                               # USB SuperSpeed transmit AC coupling
    for p in "PN":
        C(f"USB_SSTX{n}_{p}", 1, "220nF 6.3V", "01005", "soc", "soc_series", other=f"USB_SSTX{n}_C_{p}")
for k, net in enumerate(["JTAG_TCK", "JTAG_TMS", "JTAG_TDI", "JTAG_TRST_N", "JTAG_TDO", "UART0_TX", "UART0_RX",
                         "BOOT_MODE0", "BOOT_MODE1", "BOOT_MODE2"]):
    single(f"TP{k + 1}", net, "Test point, 0.8 mm pad", ("tp", 0.8), net, "soc", region="tp")

C("VCC_NAND_2V5", 2, "10uF 6.3V", "0402", "memory", "nand_C")
C("VCC_NAND_2V5", 8, "1uF 6.3V", "01005", "memory", "nand_C")
C("VDD_1V2", 2, "10uF 4V", "0402", "memory", "nand_C")
C("VDD_1V2", 8, "1uF 4V", "01005", "memory", "nand_C")
R("ND_WP_N", "VDD_1V2", "100k", "memory", "nand_C")
FLAGGED["VCC_NAND_2V5"] = "buck converter output, reached through the inductor"

# ---- platform power
ic("U4", "PMIC-PLATFORM", "Platform PMIC: 6 bucks, 12 LDOs, SPMI (merchant, not selected)", (4.8, 4.8), 0.4,
   """VIN:w:VPH_PWR*6, SW1:o:SW_1V8*2, SW2:o:SW_1V2*2, SW3:o:SW_2H*2, SW4:o:SW_2L*2, SW5:o:SW_Q*2, SW6:o:SW_2V5*2,
   PGND:w:GND*9, FB1:i:VDD_1V8, FB2:i:VDD_1V2, FB3:i:VSENSE_2H, FB4:i:VSENSE_2L, FB5:i:VSENSE_Q, FB6:i:VCC_NAND_2V5,
   VIN_LDO_LV:w:VDD_1V2*2, VIN_LDO_HV:w:VPH_PWR*2, LDO1:W:VDDA_0V8, LDO2:W:VDDA_1V8, LDO3:W:VDD_USB_3V3,
   LDO4:W:CAM_M_AVDD_2V8, LDO5:W:CAM_M_DVDD_1V1, LDO6:W:CAM_UW_AVDD_2V8, LDO7:W:CAM_UW_DVDD_1V2, LDO8:W:CAM_F_AVDD_2V8,
   LDO9:W:CAM_F_DVDD_1V2, LDO10:W:CAM_AF_2V8, LDO11:W:DISP_VCI_3V0, LDO12:W:TP_AVDD_3V3, SPMI_CLK:i, SPMI_DATA:b,
   PMIC_IRQ_N:c, RESET_N:i""", "platform_power", (30.0, 55.0), side="B")
for sw, rail in (("SW_1V8", "VDD_1V8"), ("SW_1V2", "VDD_1V2"), ("SW_2H", "VDD2H_1V05"), ("SW_2L", "VDD2L_0V9"), ("SW_Q", "VDDQ_0V5"),
                 ("SW_2V5", "VCC_NAND_2V5")):
    L(sw, rail, "0.47uH", "platform_power", "pm2_L")
C("VPH_PWR", 4, "10uF 10V", "0402", "platform_power", "pm2_C")
for rail in ("CAM_M_AVDD_2V8", "CAM_M_DVDD_1V1", "CAM_UW_AVDD_2V8", "CAM_UW_DVDD_1V2", "CAM_F_AVDD_2V8", "CAM_F_DVDD_1V2",
             "CAM_AF_2V8", "DISP_VCI_3V0", "TP_AVDD_3V3"):
    C(rail, 1, "1uF 6.3V", "01005", "platform_power", "pm2_C")
    C(rail, 1, "1uF 6.3V", "01005", "connectors", "cam_C")

ic("U5", "CHG-SC-2:1", "2:1 switched-capacitor battery charger, dual phase (merchant, not selected)", (3.2, 3.2), 0.4,
   """VBUS:w*4, VOUT:p:VBAT*4, CFH1:p:SC_CFH1*3, CFL1:p:SC_CFL1*3, CFH2:p:SC_CFH2*3, CFL2:p:SC_CFL2*3, PGND:w:GND*6,
   SCL:b:I2C0_SCL, SDA:b:I2C0_SDA, INT_N:c:CHG_INT_N, EN:i:SC_CHG_EN, VBAT_SNS:i:VBAT, BATN_SNS:i:BAT_N""",
   "platform_power", (29.5, 52.0))
for ph in (1, 2):
    C(f"SC_CFH{ph}", 3, "22uF 10V", "0402", "platform_power", "chg_C", other=f"SC_CFL{ph}")
ic("U6", "CHG-BUCK-NVDC", "Buck charger with power path, 3 A class (merchant, not selected)", (3.6, 3.6), 0.4,
   """VBUS:w*3, PMID:p:CHG_PMID*2, SW:o:CHG_SW*4, BTST:p:CHG_BTST, SYS:W:VPH_PWR*4, BAT:p:VBAT*4, PGND:w:GND*5,
   REGN:W:CHG_REGN, SCL:b:I2C0_SCL, SDA:b:I2C0_SDA, INT_N:c:CHG_INT_N, TS:i:BAT_NTC""", "platform_power", (35.0, 52.0))
two("L", "1.0uH", "Power inductor 1.0 uH, 2.5x2.0 mm moulded", ("chip", 2.5, 2.0, 0.65), "CHG_SW", "VPH_PWR", "platform_power", level="standard", pos=(40.2, 51.85), side="F", rot=0)
C("CHG_BTST", 1, "47nF 10V", "01005", "platform_power", "chg_C", other="CHG_SW")
C("CHG_PMID", 2, "10uF 25V", "0402", "platform_power", "chg_C")
C("CHG_REGN", 1, "4.7uF 6.3V", "0201", "platform_power", "chg_C")
C("VBUS", 4, "10uF 25V", "0402", "platform_power", "chg_C")
C("VBAT", 4, "22uF 10V", "0402", "platform_power", "chg_C")
C("VPH_PWR", 4, "22uF 10V", "0402", "platform_power", "chg_C")
R("BAT_NTC", "CHG_REGN", "10k 1%", "platform_power", "chg_C")
ic("U7", "FUEL-GAUGE", "Battery fuel gauge with external sense resistor (merchant, not selected)", (1.6, 1.6), 0.4,
   "BAT:w:VBAT, CSP:i:BAT_N, CSN:i:GND, VSS:w:GND, SCL:b:I2C0_SCL, SDA:b:I2C0_SDA, ALRT_N:c:FG_ALRT_N, THRM:i:BAT_NTC, ID:i:BAT_ID",
   "platform_power", (51.0, 62.0))
two("R", "2mR 1%", "Current-sense resistor 2 mOhm 0603 metal strip", ("lib", "Resistor_SMD", "R_0603_1608Metric"), "BAT_N", "GND", "platform_power", level="standard", pos=(53.6, 66.5), side="F", rot=90)
Part("J1", "BATTERY", "Battery connector: two power blades and four signal contacts (not selected)", ("batt",),
     [("P1", "BAT+", "passive", "VBAT"), ("P2", "BAT-", "passive", "BAT_N"), ("1", "NTC", "passive", "BAT_NTC"),
      ("2", "ID", "passive", "BAT_ID"), ("3", "NC", "no_connect", None), ("4", "NC", "no_connect", None)],
     "platform_power", "placeholder", (46.5, 66.6), "F")
FLAGGED["VBAT"] = "battery terminal (external source)"
FLAGGED["VBUS"] = "USB-C VBUS from the daughter board (external source)"
FLAGGED["GND"] = "ground reference"
ic("U8", "USB-PD", "USB Type-C / Power Delivery controller with PPS (merchant, not selected)", (2.4, 2.4), 0.4,
   """VBUS:w, VDD:w:VDD_USB_3V3, VCONN:w:VPH_PWR, GND:w*3, CC1:b:USB_CC1, CC2:b:USB_CC2, SCL:b:I2C0_SCL, SDA:b:I2C0_SDA,
   INT_N:c:PD_INT_N, VBUS_DET:o:USB_VBUS_DET""", "platform_power", (40.0, 62.6))
ic("U9", "SBU-SWITCH", "DisplayPort AUX / SBU cross switch (merchant, not selected)", (1.6, 1.6), 0.4,
   "VDD:w:VDD_1V8, GND:w, AUX_P:b:DP_AUX_P, AUX_N:b:DP_AUX_N, SBU1:b:USB_SBU1, SBU2:b:USB_SBU2, SEL:i:USB_SBU_SEL",
   "platform_power", (43.8, 62.6))
ic("U10", "AMOLED-PMIC", "AMOLED bias supply: ELVDD boost, ELVSS inverter, AVDD boost (merchant, not selected)", (2.4, 2.4), 0.4,
   """VIN:w:VPH_PWR*3, PGND:w:GND*4, SW_P:o:DPM_SWP*2, SW_N:o:DPM_SWN*2, SW_A:o:DPM_SWA, VO_P:W:ELVDD*2, VO_N:W:ELVSS*2,
   VO_A:W:DISP_AVDD, EN:i:DPM_EN""", "platform_power", (4.5, 66.2))
L("VPH_PWR", "DPM_SWP", "4.7uH", "platform_power", "dpm_L")
L("DPM_SWN", "GND", "4.7uH", "platform_power", "dpm_L")
L("VPH_PWR", "DPM_SWA", "10uH", "platform_power", "dpm_L")
for rail in ("ELVDD", "ELVSS", "DISP_AVDD"):
    C(rail, 2, "10uF 10V", "0402", "platform_power", "dpm_C")
C("VPH_PWR", 2, "10uF 10V", "0402", "platform_power", "dpm_C")

# ---- connectors
conn("J2", "DISPLAY 60P", "Display and touch board-to-board connector, 60 contacts, 0.35 mm (not selected)", 60,
     ",".join([f"DSI_{x}_{p}:p" for x in ("CK", "D0", "D1", "D2", "D3") for p in "PN"]) +
     """, DISP_RST_N:p, DISP_TE:p, I2C3_SCL:p, I2C3_SDA:p, TP_INT_N:p, TP_RST_N:p, I2C4_SCL:p, I2C4_SDA:p, ALS_INT_N:p,
     ELVDD:p*4, ELVSS:p*4, DISP_AVDD:p*2, DISP_VCI_3V0:p*2, VDD_1V8:p*2, TP_AVDD_3V3:p, GND:p*14""", "connectors", (16.0, 66.7))
conn("J3", "SUB-BOARD 60P", "Flex to the bottom daughter board (USB-C, speaker, microphones, haptics), 60 contacts (not selected)", 60,
     """VBUS:p*8, GND:p*12, USB_CC1:p, USB_CC2:p, USB_SBU1:p, USB_SBU2:p, USB_DP:p, USB_DM:p, USB_SSTX1_C_P:p, USB_SSTX1_C_N:p,
     USB_SSRX1_P:p, USB_SSRX1_N:p, USB_SSTX2_C_P:p, USB_SSTX2_C_N:p, USB_SSRX2_P:p, USB_SSRX2_N:p, I2S0_BCLK:p, I2S0_LRCK:p,
     I2S0_DOUT:p, I2C5_SCL:p, I2C5_SDA:p, PDM1_CLK:p, PDM1_DAT:p, HAP_OUT_P:p, HAP_OUT_N:p, VPH_PWR:p*4, VDD_1V8:p*2,
     SUB_ID0:p, SUB_ID1:p, RFFE2_CLK:p, RFFE2_DATA:p, ANT_LB_SW:p:-""", "connectors", (30.0, 66.7))
for ref, cam, n, lanes, i2c, dv, pos, side in (("J4", "M", 40, 4, 1, "1V1", (11.0, 27.0), "B"), ("J5", "UW", 30, 4, 2, "1V2", (30.0, 27.0), "B"),
                                              ("J6", "F", 24, 2, 2, "1V2", (38.0, 20.6), "F")):
    spec = ",".join([f"CSI_{cam}_CK_{p}:p" for p in "PN"] + [f"CSI_{cam}_D{d}_{p}:p" for d in range(lanes) for p in "PN"])
    spec += f", CAM_{cam}_MCLK:p, CAM_{cam}_RST_N:p, I2C{i2c}_SCL:p, I2C{i2c}_SDA:p, CAM_{cam}_AVDD_2V8:p, CAM_{cam}_DVDD_{dv}:p, VDD_1V8:p"
    spec += (", CAM_AF_2V8:p*2, GND:p*12" if cam == "M" else ", GND:p*8" if cam == "UW" else ", GND:p*6")
    conn(ref, f"CAMERA-{cam} {n}P", f"Camera module connector ({cam}), {n} contacts, 0.35 mm (not selected)", n, spec, "connectors", pos, side)
conn("J7", "KEYS/FP 16P", "Side keys and fingerprint sensor flex, 16 contacts (not selected)", 16,
     """KEY_PWR_N:p, KEY_VOL_UP_N:p, KEY_VOL_DN_N:p, SPI0_SCLK:p, SPI0_MOSI:p, SPI0_MISO:p, SPI0_CS_N:p, FP_INT:p, FP_RST_N:p,
     VDD_1V8:p, GND:p*4""", "connectors", (53.3, 42.0), "B", 90)
ic("U11", "FLASH-LED-DRV", "Camera flash LED boost driver (merchant, not selected)", (1.6, 1.6), 0.4,
   "VIN:w:VPH_PWR, GND:w*2, SW:o:FLED_SW, OUT:p:FLED_VOUT, LED:o:FLED_A, SCL:b:I2C2_SCL, SDA:b:I2C2_SDA, EN:i:FLED_EN, STROBE:i:FLED_STROBE",
   "connectors", (25.0, 17.2), "B")
two("L", "1.0uH", "Power inductor 1.0 uH, 2.0x1.6 mm", ("chip", 2.0, 1.6, 0.55), "VPH_PWR", "FLED_SW", "connectors", level="standard", pos=(25.0, 20.4), side="B", rot=0)
two("D", "FLASH LED", "White flash LED 2.0x1.6 mm (not selected)", ("chip", 2.0, 1.6, 0.6), "FLED_A", "GND", "connectors", level="placeholder", pos=(25.0, 13.6), side="B", rot=0)
C("FLED_VOUT", 1, "10uF 10V", "0402", "connectors", "cam_C")

# ---- cellular (block level: the RF matching and filter passives are not enumerated)
ic("U12", "5G-MODEM-BB", "5G sub-6 GHz modem baseband with GNSS (merchant, not selected)", (9.0, 9.0), 0.4,
   """VDD_CORE:w:MDM_VDD_0V8*8, VDD_RF:w:MDM_VDD_1V2*3, VDD_IO:w:VDD_1V8*3, GND:w*30, PCIE_RX_P:i:PCIE0_TX_C_P, PCIE_RX_N:i:PCIE0_TX_C_N,
   PCIE_TX_P:o:MDM_PCIE_TX_P, PCIE_TX_N:o:MDM_PCIE_TX_N, PCIE_REFCLK_P:i:PCIE0_REFCLK_P, PCIE_REFCLK_N:i:PCIE0_REFCLK_N,
   PCIE_CLKREQ_N:c:PCIE0_CLKREQ_N, PCIE_PERST_N:i:PCIE0_PERST_N, PCIE_WAKE_N:c:PCIE0_WAKE_N, PWR_EN:i:MDM_PWR_EN,
   RESET_N:i:MDM_RESET_N, WAKE_AP:o:MDM_WAKE_AP, AP_WAKE:i:AP_WAKE_MDM, SIM1_CLK:o, SIM1_RST:o, SIM1_IO:b, ESIM_CLK:o, ESIM_IO:b,
   RFFE1_CLK:o, RFFE1_DATA:b, RFFE2_CLK:o, RFFE2_DATA:b, RF_CLK:o:MDM_RF_CLK, ET_DAC_P:o, ET_DAC_N:o, XTAL_P:p:MDM_XTAL_P,
   XTAL_N:p:MDM_XTAL_N, """ + ", ".join(f"RF_D{n}:b:MDM_RF_D{n}" for n in range(8)), "radio", (8.0, 30.0))
ic("U13", "MODEM-PMIC", "Modem PMIC: 2 bucks, SIM LDO (merchant, not selected)", (3.6, 3.6), 0.4,
   "VIN:w:VPH_PWR*4, PGND:w:GND*5, SW1:o:MPM_SW1*2, SW2:o:MPM_SW2*2, FB1:i:MDM_VDD_0V8, FB2:i:MDM_VDD_1V2, LDO1:W:VDD_SIM1, EN:i:MDM_PWR_EN",
   "radio", (16.5, 27.0))
L("MPM_SW1", "MDM_VDD_0V8", "0.47uH", "radio", "mpm_L")
L("MPM_SW2", "MDM_VDD_1V2", "0.47uH", "radio", "mpm_L")
FLAGGED["MDM_VDD_0V8"] = FLAGGED["MDM_VDD_1V2"] = "buck converter output, reached through the inductor"
C("MDM_VDD_0V8", 2, "22uF 4V", "0402", "radio", "mdm_bulk")
C("MDM_VDD_1V2", 2, "10uF 4V", "0402", "radio", "mdm_bulk")
C("VPH_PWR", 2, "10uF 10V", "0402", "radio", "mdm_bulk")
C("MDM_VDD_0V8", 8, "1uF 4V", "01005", "radio", "mdm_C")
C("MDM_VDD_1V2", 4, "1uF 4V", "01005", "radio", "mdm_C")
C("VDD_SIM1", 1, "1uF 6.3V", "01005", "radio", "mdm_C")
ic("Y3", "XTAL 76.8MHz", "Modem reference crystal 2.0x1.6 mm (not selected)", (2.0, 1.6), 1.2,
   "X1:p:MDM_XTAL_P, GND:p, X2:p:MDM_XTAL_N, GND2:p:GND", "radio", (5.0, 36.4))
ic("U14", "RF-TRANSCEIVER", "5G sub-6 GHz RF transceiver with GNSS receiver (merchant, not selected)", (5.6, 5.6), 0.4,
   """VDD_1V2:w:MDM_VDD_1V2*4, VDD_1V8:w*2, GND:w*20, RF_CLK:i:MDM_RF_CLK, TX_LB:o:RF_TX_LB, TX_MHB:o:RF_TX_MHB, TX_UHB:o:RF_TX_UHB,
   PRX_LB:i:RF_PRX_LB, PRX_MHB:i:RF_PRX_MHB, PRX_UHB:i:RF_PRX_UHB, DRX1:i:RF_DRX1, DRX2:i:RF_DRX2, GNSS_IN:i:RF_GNSS, """ +
   ", ".join(f"RF_D{n}:b:MDM_RF_D{n}" for n in range(8)), "radio", (27.0, 19.0))
C("MDM_VDD_1V2", 6, "100nF 6.3V", "01005", "radio", "rf_C")
C("VDD_1V8", 6, "100nF 6.3V", "01005", "radio", "rf_C")
ic("U15", "ENVELOPE-TRACKER", "PA envelope-tracking supply modulator (merchant, not selected)", (2.6, 2.6), 0.4,
   "VBAT:w:VPH_PWR*3, GND:w*4, SW:o:ET_SW*2, VCC_OUT:W:ET_VCC*2, DAC_P:i:ET_DAC_P, DAC_N:i:ET_DAC_N, RFFE_CLK:i:RFFE1_CLK, RFFE_DATA:b:RFFE1_DATA",
   "radio", (26.0, 12.0))
two("L", "1.5uH", "Power inductor 1.5 uH, 2.0x1.6 mm", ("chip", 2.0, 1.6, 0.55), "ET_SW", "ET_VCC", "radio", level="standard", pos=(29.6, 12.0), side="F", rot=90)
for ref, band, body, pos in (("U16", "LB", (5.5, 7.5), (36.0, 6.0)), ("U17", "MHB", (6.0, 7.5), (43.3, 6.0)), ("U18", "UHB", (5.0, 6.0), (50.4, 5.2))):
    ic(ref, f"PAMiD-{band}", f"Power amplifier module with duplexers, {band} (merchant, not selected)", body, 0.65,
       f"VCC:w:ET_VCC*2, VBATT:w:VPH_PWR, VIO:w:VDD_1V8, GND:w*10, RFFE_CLK:i:RFFE1_CLK, RFFE_DATA:b:RFFE1_DATA, TX_IN:i:RF_TX_{band}, "
       f"RX_OUT:o:RF_PRX_{band}, ANT:b:ANT_{band}", "radio", pos)
for ref, n, pos in (("U19", 1, (35.0, 14.6)), ("U20", 2, (41.0, 14.6))):
    ic(ref, f"DRX-MODULE-{n}", "Diversity receive module with LNAs and filters (merchant, not selected)", (4.0, 4.5), 0.65,
       f"VDD:w:VDD_1V8*2, GND:w*6, RFFE_CLK:i:RFFE1_CLK, RFFE_DATA:b:RFFE1_DATA, ANT:b:ANT_DIV{n}, OUT:o:RF_DRX{n}", "radio", pos)
ic("U21", "GNSS-LNA", "GNSS low-noise amplifier with pre-filter (merchant, not selected)", (1.5, 1.5), 0.5,
   "VDD:w:VDD_1V8, GND:w*2, EN:i:VDD_1V8, IN:i:ANT_GNSS, OUT:o:RF_GNSS", "radio", (46.2, 12.6))
for k, (net, pos) in enumerate((("ANT_LB", (24.0, 3.0)), ("ANT_MHB", (28.0, 3.0)), ("ANT_DIV1", (53.6, 11.5)), ("ANT_DIV2", (53.6, 15.5)))):
    ic(f"U{22 + k}", "ANT-TUNER", "Antenna aperture tuner, MIPI RFFE (merchant, not selected)", (1.6, 1.6), 0.4,
       f"VIO:w:VDD_1V8, GND:w*3, RFFE_CLK:i:RFFE2_CLK, RFFE_DATA:b:RFFE2_DATA, RF:b:{net}", "radio", pos)
ic("U26", "WIFI7-BT", "Wi-Fi 7 2x2 + Bluetooth 5.4 combo, PCIe + UART (merchant, not selected)", (5.5, 5.5), 0.4,
   """VBAT:w:VPH_PWR*3, VDD_IO:w:VDD_1V8*2, VDD_CORE:w:WL_VDD_0V9*4, SW:o:WL_SW*2, GND:w*24, PCIE_RX_P:i:PCIE1_TX_C_P,
   PCIE_RX_N:i:PCIE1_TX_C_N, PCIE_TX_P:o:WL_PCIE_TX_P, PCIE_TX_N:o:WL_PCIE_TX_N, PCIE_REFCLK_P:i:PCIE1_REFCLK_P,
   PCIE_REFCLK_N:i:PCIE1_REFCLK_N, PCIE_CLKREQ_N:c:PCIE1_CLKREQ_N, PCIE_PERST_N:i:PCIE1_PERST_N, PCIE_WAKE_N:c:PCIE1_WAKE_N,
   WL_EN:i, BT_EN:i, WL_WAKE_AP:o, BT_WAKE_AP:o, UART_TXD:o:UART1_RX, UART_RXD:i:UART1_TX, UART_RTS_N:o:UART1_CTS_N,
   UART_CTS_N:i:UART1_RTS_N, PCM_CLK:i:I2S1_BCLK, PCM_SYNC:i:I2S1_LRCK, PCM_IN:i:I2S1_DOUT, PCM_OUT:o:I2S1_DIN, RF0:b:WF_RF0,
   RF1:b:WF_RF1, FEM_CTL0:o:WF_FEM_CTL0, FEM_CTL1:o:WF_FEM_CTL1, XTAL_P:p:WL_XTAL_P, XTAL_N:p:WL_XTAL_N""", "radio", (50.5, 28.4))
two("L", "1.0uH", "Power inductor 1.0 uH, 2.0x1.6 mm", ("chip", 2.0, 1.6, 0.55), "WL_SW", "WL_VDD_0V9", "radio", level="standard", pos=(45.9, 28.4), side="F", rot=90)
FLAGGED["WL_VDD_0V9"] = "buck converter output, reached through the inductor"
C("WL_VDD_0V9", 2, "4.7uF 4V", "0201", "radio", "wl_C")
C("WL_VDD_0V9", 4, "100nF 6.3V", "01005", "radio", "wl_C")
C("VPH_PWR", 2, "4.7uF 6.3V", "0201", "radio", "wl_C")
C("VDD_1V8", 2, "100nF 6.3V", "01005", "radio", "wl_C")
ic("Y4", "XTAL 40MHz", "Wi-Fi reference crystal 2.0x1.6 mm (not selected)", (2.0, 1.6), 1.2,
   "X1:p:WL_XTAL_P, GND:p, X2:p:WL_XTAL_N, GND2:p:GND", "radio", (54.75, 28.0))
for ref, n, pos in (("U27", 0, (46.0, 23.0)), ("U28", 1, (53.6, 23.4))):
    ic(ref, f"WIFI-FEM-{n}", "Wi-Fi 2.4/5/6 GHz front-end module (merchant, not selected)", (2.5, 2.5), 0.5,
       f"VDD:w:VPH_PWR*2, VIO:w:VDD_1V8, GND:w*6, CTL:i:WF_FEM_CTL{n}, RF_IN:b:WF_RF{n}, ANT:b:ANT_WF{n}", "radio", pos)
ic("U29", "NFC", "NFC controller (merchant, not selected)", (3.0, 3.0), 0.4,
   "VBAT:w:VPH_PWR*2, VDD_IO:w:VDD_1V8, GND:w*5, SCL:b:I2C5_SCL, SDA:b:I2C5_SDA, IRQ:o:NFC_IRQ, EN:i:NFC_EN, ANT1:b:NFC_ANT1, ANT2:b:NFC_ANT2",
   "radio", (50.0, 51.0))
# The strip x 36.5..51.5 along the y = 0 edge on side B is kept clear: the SIM tray passes over it to J9
# (mechanical/build_cad.py checks this). The earpiece contacts SPK1 sit at the camera cut-out, beside the earpiece.
for k, (net, pos) in enumerate((("ANT_MHB", (54.7, 20.0)), ("ANT_UHB", (54.7, 24.5)), ("ANT_DIV1", (28.0, 1.4)), ("ANT_DIV2", (33.0, 1.4)),
                                ("ANT_GNSS", (35.2, 1.4)), ("ANT_WF0", (1.4, 33.0)), ("ANT_WF1", (54.7, 46.5)),
                                ("NFC_ANT1", (38.0, 67.6)), ("NFC_ANT2", (41.5, 67.6)), ("SPK1_P", (23.4, 2.0)), ("SPK1_N", (23.4, 5.5)))):
    single(f"AE{k + 1}", net, "Spring-contact landing pad 1.5x2.0 mm", ("pad", 1.5, 2.0), net, "radio", pos, "B")
Part("J8", "RF COAX", "Micro coaxial RF connector to the lower antenna (not selected)", ("grid", 2, 2, 1.2, 0.6, 2.0, 2.0),
     [("A1", "SIG", "passive", "ANT_LB"), ("A2", "GND", "passive", "GND"), ("B1", "GND", "passive", "GND"), ("B2", "GND", "passive", "GND")],
     "radio", "placeholder", (24.0, 7.4), "F")
Part("J9", "NANO-SIM", "Nano-SIM socket with card-detect switch", ("lib", "Connector_Card", "nanoSIM_GCT_SIM8060-6-1-14-00"), None,
     "radio", "standard", (44.0, 12.0), "B")
ic("U30", "eSIM", "Embedded SIM, WLCSP (merchant, not selected)", (2.2, 2.2), 0.4,
   "VCC:w:VDD_1V8, GND:w*2, RST:i:ESIM_RST_N, CLK:i:ESIM_CLK, IO:b:ESIM_IO", "radio", (52.0, 45.25))

# ---- sensors and audio
ic("U31", "IMU 6-AXIS", "Accelerometer + gyroscope, I3C (merchant, not selected)", (2.5, 3.0), 0.5,
   "VDD:w:VDD_1V8, VDDIO:w:VDD_1V8, GND:w*2, SCL:i:I3C_SCL, SDA:b:I3C_SDA, INT1:o:IMU_INT1, INT2:o:IMU_INT2", "sensors_audio", (50.0, 55.6))
ic("U32", "MAGNETOMETER", "3-axis magnetometer (merchant, not selected)", (1.6, 1.6), 0.4,
   "VDD:w:VDD_1V8, GND:w*2, SCL:b:I2C4_SCL, SDA:b:I2C4_SDA, INT:o:MAG_INT", "sensors_audio", (54.0, 51.6))
ic("U33", "BAROMETER", "Pressure sensor (merchant, not selected)", (2.0, 2.0), 0.5,
   "VDD:w:VDD_1V8, GND:w*2, SCL:b:I2C4_SCL, SDA:b:I2C4_SDA", "sensors_audio", (54.0, 56.2))
ic("U34", "HALL", "Hall-effect switch for cover detection (merchant, not selected)", (1.6, 1.6), 0.5,
   "VDD:w:VDD_1V8, GND:w, OUT:c:HALL_INT_N", "sensors_audio", (54.0, 60.2))
ic("U35", "SMART-AMP", "Boosted class-D speaker amplifier with speaker protection, I2S (merchant, not selected)", (2.4, 2.4), 0.4,
   """PVDD:w:VPH_PWR*2, VDD:w:VDD_1V8, GND:w*4, SW:o:AMP_SW*2, VBST:p:AMP_VBST*2, BCLK:i:I2S0_BCLK, LRCK:i:I2S0_LRCK, DIN:i:I2S0_DOUT,
   DOUT:o:I2S0_DIN, SCL:b:I2C5_SCL, SDA:b:I2C5_SDA, INT_N:c:AMP_INT_N, RST_N:i:AMP_RST_N, OUT_P:o:SPK1_P, OUT_N:o:SPK1_N""",
   "sensors_audio", (36.0, 62.6))
two("L", "1.0uH", "Power inductor 1.0 uH, 2.0x1.6 mm", ("chip", 2.0, 1.6, 0.55), "VPH_PWR", "AMP_SW", "sensors_audio", level="standard", pos=(32.4, 62.6), side="F", rot=90)
C("AMP_VBST", 2, "10uF 10V", "0402", "sensors_audio", "io_misc")
C("VPH_PWR", 2, "10uF 10V", "0402", "sensors_audio", "io_misc")
ic("U36", "HAPTIC-DRV", "LRA haptic driver with boost (merchant, not selected)", (1.6, 2.0), 0.4,
   "VDD:w:VPH_PWR*2, GND:w*2, SCL:b:I2C5_SCL, SDA:b:I2C5_SDA, EN:i:HAP_EN, INT_N:c:HAP_INT_N, OUT_P:o:HAP_OUT_P, OUT_N:o:HAP_OUT_N",
   "sensors_audio", (47.4, 62.6))
ic("MK1", "MEMS-MIC PDM", "Bottom-port digital MEMS microphone 3.5x2.65 mm (merchant, not selected)", (3.5, 2.65), 1.0,
   "VDD:w:VDD_1V8, GND:w*2, CLK:i:PDM0_CLK, DATA:o:PDM0_DAT, SEL:i:GND", "sensors_audio", (53.6, 2.6), "B")
C("VDD_1V8", 8, "100nF 6.3V", "01005", "sensors_audio", "sens_C")
C("VDD_1V8", 12, "1uF 4V", "01005", "platform_power", "bot_misc")
C("VPH_PWR", 6, "10uF 10V", "0402", "platform_power", "bot_misc")


def finish():
    # the SIM socket's pads come from the library footprint; pads the design does not use stay unconnected
    PARTS["J9"].pins = [("1", "VCC", "passive", "VDD_SIM1"), ("2", "RST", "passive", "SIM1_RST"), ("3", "CLK", "passive", "SIM1_CLK"),
                        ("5", "GND", "passive", "GND"), ("6", "VPP", "no_connect", None), ("7", "IO", "passive", "SIM1_IO"),
                        ("SW", "DET", "passive", "SIM1_DET"), ("SH", "SHELL", "passive", "GND")]


finish()


def fp_name(p):
    """Footprint library identifier, shared by the schematic's Footprint field and the board."""
    k = p.fp
    return {"lib": lambda: f"{k[1]}:{k[2]}", "grid": lambda: f"strata:GRID_{k[1]}x{k[2]}_P{k[3]}_{k[5]}x{k[6]}",
            "chip": lambda: f"strata:CHIP_{k[1]}x{k[2]}_{k[3]}", "b2b": lambda: f"strata:B2B_{k[1]}P_P{k[2]}",
            "batt": lambda: "strata:BATT_2P4S", "tp": lambda: f"strata:TP_D{k[1]}", "pad": lambda: f"strata:PAD_{k[1]}x{k[2]}", "lands": lambda: f"strata:{k[1]}"}[k[0]]()


SHEETS = ["soc", "soc_power", "memory", "platform_power", "connectors", "radio", "sensors_audio"]
PROJECT = "strata-one-mainboard"
# Any-layer HDI capability assumed for the rules (typical published smartphone-class values; confirm with the fabricator)
RULES = {"min_clearance": 0.05, "min_track_width": 0.05, "min_via_diameter": 0.2, "min_via_annular_width": 0.05,
         "min_through_hole_diameter": 0.1, "min_microvia_diameter": 0.2, "min_microvia_drill": 0.075, "min_hole_to_hole": 0.15,
         "min_hole_clearance": 0.1, "min_copper_edge_clearance": 0.2}
# 10-layer stack: (name, kind, thickness mm). Total 0.65 mm.
STACKUP = [("F.Cu", "copper", 0.020)] + [x for k in range(1, 9) for x in ((f"d{k}", "prepreg", 0.050 if k != 5 else 0.060), (f"In{k}.Cu", "copper", 0.015))] \
    + [("d9", "prepreg", 0.050), ("B.Cu", "copper", 0.020)]
LAYER_USE = ["components + short escapes", "ground", "signal (high speed)", "ground + islands of 14 small rails",
             "1.8 V + other rails", "battery path + the five core rails", "ground", "signal (high speed)",
             "ground", "components + short escapes"]   # route.py: WIDE, ISLAND_RAILS, FIXED_LAYER
DIELECTRIC = {"material": "low-loss HDI prepreg (class of Panasonic R-1515 / EMC EM-526; not selected)", "epsilon_r": 3.6, "loss_tangent": 0.008}


SOC_SUPPLY_RAILS = [rail for rail, _ in CORE_RAILS + IO_RAILS]    # every rail with balls in the SoC's power field


def rail_balls(rail):
    """Board positions of the SoC's balls on a rail."""
    soc = PARTS["U1"]
    _, rows, cols, pitch = soc.fp[:4]
    idx = {b: divmod(k, cols) for k, b in enumerate(ball_names(rows, cols))}
    return [grid_xy(soc.pos, soc.side, rows, cols, pitch, *idx[ball]) for ball, _, _, net in soc.pins if net == rail]


def nets():
    """net -> [(ref, pad, name, etype)]"""
    out = defaultdict(list)
    for p in PARTS.values():
        for num, name, et, net in p.pins:
            if net:
                out[net].append((p.ref, num, name, et))
    return out


if __name__ == "__main__":
    n = nets()
    kinds = defaultdict(int)
    for p in PARTS.values():
        kinds[p.level] += 1
    print(len(PARTS), "parts", dict(kinds), "|", len(n), "nets |", sum(len(v) for v in n.values()), "connected pads")
    single_pin = sorted(k for k, v in n.items() if len(v) < 2)
    print("single-pin nets:", single_pin)
