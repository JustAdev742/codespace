# Strata One main board

**Status: unrouted placement study, revision 0.1.** The schematic and board are real KiCad 9 files
that pass KiCad's own checks, but no copper is routed, 47 parts are unselected placeholders, and
nothing here has been fabricated. No Gerber, drill or pick-and-place output is generated, on
purpose: this board is not ready for a fabricator.

## What exists

| File | Content |
|---|---|
| `gen/design.py` | The single source of truth: 471 parts, their pins, 459 nets, placement |
| `gen/gen_sch.py`, `gen/gen_pcb.py` | Render that description as a schematic and as a board |
| `gen/check.py` | Regenerates everything and runs the checks below |
| `gen/export_bom.py` | Writes `manufacturing/bom/mainboard_bom.csv` and `connector-pinout.csv` |
| `kicad/strata-one-mainboard.kicad_pro/.kicad_sch/.kicad_pcb` | The KiCad project (7 sub-sheets) |
| `kicad/strata.kicad_sym`, `kicad/strata.pretty/` | Generated symbol and footprint libraries |
| `kicad/plots/placement-{top,bottom}.{svg,png}` | Placement plots |
| `si/impedance.py`, `si/results/impedance.json` | Field-solver impedance of the stack-up |

Regenerate and check (needs KiCad 9 and its Python module):

```bash
/usr/bin/python3 motherboard/gen/check.py
```

The schematic is netlist-style: every pin carries a global label naming its net. It is exact and
machine-checkable, and it opens in KiCad, but it is not drawn as a wiring diagram for reading.

## Check results (`verification/results/motherboard.json`)

| Check | Result |
|---|---|
| KiCad electrical rules check | 0 errors, 0 warnings |
| KiCad's exported netlist against `design.py`, net by net | 459 of 459 nets identical |
| KiCad design rules check (clearance, courtyards, edge, shorts) | 0 violations |
| Schematic-to-board parity | 0 issues |
| Unrouted connections | 2,609 airwires (KiCad lists 499 unconnected items) — routing has not started |
| Fault injection | 6 of 6 deliberately broken variants reported by the matching check |

The injected faults: a power rail without a source, a mistyped net name, two outputs tied
together, a disconnected clock, two pad nets swapped on the board, and one IC moved on top of
another. The first placement attempt failed the design rules check for real (a crystal placed on an
inductor, an antenna pad on the microphone, decoupling capacitors over an antenna pad); those were
fixed in `design.py`.

## Routing by machine (`kicad/routed/`, `verification/results/motherboard_routing.json`)

@@ROUTING@@

## Fidelity of each part

| Level | Count | Meaning |
|---|---|---|
| custom | 2 | The S1 SoC (961 balls, 0.4 mm pitch, 13 × 13 mm) and the NAND system-in-package (396 balls). Ball maps are ours and preliminary: not co-designed with a package substrate. |
| standard | 422 | Capacitors, resistors, inductors, test points, contact pads, the nano-SIM socket. Values are engineering choices; no manufacturer part numbers are assigned. |
| placeholder | 47 | Merchant ICs and connectors that have **not been selected** (PMICs, chargers, modem, RF front end, Wi-Fi, sensors, board-to-board connectors). Each carries the interface pins the design needs and a pad grid of class-typical body size. Their land patterns must be replaced from the selected part's datasheet. |

Not on the board yet: RF matching and filter passives (a 5G front end typically adds a few hundred),
shield-can frames, mounting holes, production test points, ESD protection at connectors.
The bottom daughter board (USB-C receptacle, speaker, two microphones, haptic motor) is not designed.

## Board

- Outline 56 × 69 mm with a 22 × 24 mm cut-out for the rear cameras: 3,336 mm² per side.
- Courtyard fill with KiCad's standard (generous) courtyards: 36% top, 23% bottom, before RF passives.
- 10 copper layers, any-layer HDI (stacked microvias), 0.65 mm:

| Layer | Copper (µm) | Use | Dielectric below (µm) |
|---|---|---|---|
| L1 | 20 | Components, short escapes | 50 |
| L2 | 15 | Ground | 50 |
| L3 | 15 | Signals (high speed) | 50 |
| L4 | 15 | Ground | 50 |
| L5 | 15 | Power | 60 |
| L6 | 15 | Power | 50 |
| L7 | 15 | Ground | 50 |
| L8 | 15 | Signals (high speed) | 50 |
| L9 | 15 | Ground | 50 |
| L10 | 20 | Components, short escapes | — |

Dielectric assumed εr 3.6, loss tangent 0.008 (low-loss HDI prepreg class; material not selected).
Rules in the project file: 50 µm track and clearance, 200 µm microvia pad on a 75 µm laser drill,
200 µm copper-to-edge. These are typical published any-layer HDI capabilities and must be confirmed
with the chosen fabricator (**IMPLEMENTABLE**, unconfirmed).

## Floorplan

![Top side](kicad/plots/placement-top.png)

Top side (faces the display and the vapour chamber): SoC at the centre-right, core PMIC and its
nine phase inductors to its left, bulk capacitors between them. Modem, transceiver and RF front end
across the top. Charger pair, display supply, and the display, daughter-board and battery connectors
along the bottom edge next to the battery.

![Bottom side (mirrored view)](kicad/plots/placement-bottom.png)

Bottom side: 107 small decoupling capacitors directly under the SoC, 4.7 µF parts in a ring around
its shadow, the NAND package beside it (SoC NAND balls are on the facing edge), camera connectors
by the cut-out, SIM socket, test points.

The core rail's decoupling (8 × 22 µF, 16 × 4.7 µF, 36 × 1 µF on VDD_BIG) is revision B of
`power/pdn/pdn_sim.py`; the placement shows it physically fits under and around the package.

## Power tree

| Rail | Source | Loads |
|---|---|---|
| VBUS (5–11 V) | USB-C via daughter-board flex (8 contacts) | Both chargers, PD controller |
| VBAT | Battery connector | 2:1 switched-capacitor charger output, buck charger battery pin, fuel gauge |
| VPH_PWR (3.3–4.45 V) | Buck charger system output | Both PMICs, modem PMIC, PA modules, amplifiers, display supply |
| VDD_BIG / GPU / LIT / SOC / AI | Core PMIC, 3 + 2 + 2 + 1 + 1 phases, remote sense | SoC core domains |
| VDD_1V8, VDD_1V2, VDD2H 1.05 V, VDD2L 0.9 V, VDDQ 0.5 V, VCC_NAND 2.5 V | Platform PMIC bucks | I/O, PHYs, LPDDR5X (through the SoC package), NAND |
| 12 LDO rails | Platform PMIC | PHY analogue, USB 3.3 V, three cameras, display logic, touch |
| ELVDD / ELVSS / AVDD | AMOLED supply IC | Display |

Currents and efficiency are in `power/power_model.py`.

## Connectors

Full pin tables: `connector-pinout.csv`.

| Ref | Function | Contacts | Carries |
|---|---|---|---|
| J1 | Battery | 2 power blades + 4 | VBAT, return through the sense resistor, thermistor, pack ID |
| J2 | Display + touch | 60 | 4-lane DSI, touch I²C, ambient-light I²C, panel supplies |
| J3 | Daughter board | 60 | VBUS × 8, USB 2.0, USB 3 SuperSpeed × 2 lanes, CC/SBU, I²S, PDM, haptic drive |
| J4 / J5 / J6 | Main / ultrawide / front camera | 40 / 30 / 24 | 4 / 4 / 2-lane CSI-2, clock, reset, I²C, three supplies |
| J7 | Side keys + fingerprint | 16 | Three keys, SPI, interrupt, reset |
| J8 | Antenna coax | — | Low-band antenna feed to the bottom of the phone |
| J9 | Nano-SIM | 6 + detect | KiCad library footprint (GCT SIM8060 pattern) |

Connector current: eight 0.35 mm contacts carry VBUS on J3. At a typical 0.3 A per contact that is
2.4 A, **not enough** for 45 W at 9 V (5 A). The selected connector needs power blades or the
contact count must double — an open item.

## Signal integrity

`si/impedance.py` solves the trace cross-section with a finite-difference field solver. It matches
the exact zero-thickness stripline result to within 0.11% on three cases, then gives for this stack-up:

| Line | Width / gap (µm) | Impedance (Ω) |
|---|---|---|
| Inner stripline, ground on both adjacent layers | 35 | 51.8 |
| | 40 | 49.2 |
| | 50 | 44.7 |
| | 75 | 36.4 |
| Inner stripline, one adjacent plane cut away | 50 | 52.9 |
| Outer microstrip under solder mask | 75 | 51.7 |
| Inner differential pair, both planes | 40 / 60 | 88.4 |
| | 50 / 65 | 82.1 |
| Inner differential pair, one plane cut away | 50 / 65 | 90.5 |

Consequences:

1. At the 50 µm minimum track, a 50 Ω single-ended line is not available between adjacent planes
   (44.7 Ω). The NAND channels (ONFI NV-LPDDR4, 40–50 Ω drivers) are routed at 50 µm / 45 Ω, which
   suits them; anything needing 50 Ω uses 40 µm lines (fabricator capability to confirm) or a cut-away plane.
2. USB 3 and PCIe (85 Ω nominal) fit: 50 / 65 µm gives 82 Ω.
3. MIPI D-PHY (100 Ω nominal) does not fit this stack-up: the best case is about 90 Ω. Either the
   signal-layer dielectric goes to 60–65 µm on L3/L8 or the lower impedance is accepted after
   channel simulation. **Open item.**
4. Propagation delay 6.33 ps/mm. At 2400 MT/s (417 ps unit interval) the NAND byte lanes are held to
   ±0.5 mm (±3 ps) within a byte and the SoC-to-package run is under 12 mm (the packages are 5 mm
   apart edge to edge), which keeps the channel electrically short.

The solver is quasi-static with ideal conductors: no loss, roughness or via models. Eye diagrams,
crosstalk and power-plane resonance need a 3-D solver and the real routes.

## Next steps to a fabricable board

1. Select every placeholder part and replace its land pattern and pin-out from the datasheet.
2. Co-design the SoC and NAND ball maps with the package substrates; then fan-out and route.
3. Add RF matching networks, shields, ESD, mounting, panelisation and test access.
4. Channel simulation for NAND, LPDDR (in package), USB 3, PCIe, MIPI; power-plane analysis.
5. Fabricator review of the stack-up and rules; only then generate manufacturing outputs.
