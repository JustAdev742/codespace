# Strata One main board

**Status: placement study with a machine-routed copy, revision 0.1.** The schematic and board are
real KiCad 9 files that pass KiCad's own checks. A second copy of the board, `kicad/routed/`,
carries copper routed by machine: 98.8% of the connections made and no design-rule violations
(KiCad's check lists only the 31 open connections), but four power rails not joined to their
regulator, NAND byte lanes matched only to 25–81 ps where 3 ps is needed, and nothing checked for
impedance or current (below). 47 parts are unselected placeholders, and nothing here has been
fabricated. No Gerber, drill or pick-and-place output is generated, on purpose: this board is not
ready for a fabricator.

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
| `gen/route.py`, `gen/gridroute.c`, `gen/planes.py` | Machine routing: plane vias, the grid router, plane shaping, supply links, KiCad's checks (`make route`) |
| `gen/tune.py` | Delay matching of the NAND byte lanes with serpentines (`make tune`; `make route` runs it) |
| `gen/plot_routed.py` | Picture of the routed copper layers (`make route-plot`) |
| `gen/FrStop.java`, `gen/freerouting.json` | Freerouting 2.1.0 run for comparison (`make autoroute`) |
| `kicad/routed/` | The routed board (12 MB, filled zones included) |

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
| Unrouted connections on this board | 2,609 airwires by the design's count (KiCad lists 499 unconnected items); the routed copy below leaves 31 of KiCad's 2,611 |
| Fault injection | 6 of 6 deliberately broken variants reported by the matching check |

The injected faults: a power rail without a source, a mistyped net name, two outputs tied
together, a disconnected clock, two pad nets swapped on the board, and one IC moved on top of
another. The first placement attempt failed the design rules check for real (a crystal placed on an
inductor, an antenna pad on the microphone, decoupling capacitors over an antenna pad); those were
fixed in `design.py`.

## Routing by machine (`kicad/routed/`, `verification/results/motherboard_routing.json`)

The board above is the checked placement. `kicad/routed/strata-one-mainboard-routed.kicad_pcb` is the
same placement with copper added by machine, made by `make route` (`gen/route.py`, `gen/gridroute.c`,
`gen/planes.py`, `gen/tune.py`; about 45 minutes on four cores, 32 of them in one supply-link pass). It is a routing study: it shows how much of the
netlist this placement, stack-up and ball maps let through, finds where they do not, and gives the
power planes a shape. It is not a layout an engineer would release (see the last list below).

**How it is made**

1. *Plane vias.* Every ground and power pad gets a via in the pad down to its plane. Ground goes to
   In1 or In8, and in each 3 mm square the first ground pad's via on each side goes on through three
   ground planes (unless the clearance check drops it, as it did in two squares on the bottom).
   The 22 plane rails go to In4 or In5 (`planes.py assign` spreads them over the two layers; VDD_1V8
   and VPH_PWR take whatever the others leave). The 14 rails with five pads or fewer are routed as
   0.15 mm tracks instead. A via that would come too close to another is dropped, and placed
   off-centre in its pad after routing if there is room: 1,997 vias, 5 of them off-centre; 31 pads
   are left without one.
2. *Signals.* `gridroute.c`, written for this board, routes the 436 nets that are signals or small
   rails on a 50 µm grid over the four signal layers. A via may join any two of those layers wherever
   every layer it crosses is clear at that point, which is the any-layer HDI rule; Freerouting could
   not do this here (below). Nets that want the same space negotiate for it (PathFinder: McMurchie and Ebeling,
   FPGA 1995) until none overlaps; what still overlaps at the end is taken out and routed again with
   overlaps forbidden. Clearances are computed exactly against pad outlines, other holes and the
   board edge rather than by grid cell. The 96 NAND byte-lane and read-enable nets go in as
   delay-critical: they feel crowding a tenth as much as the other nets do (criticality 0.9 in the
   timing-driven cost of VPR: Betz, Rose and Marquardt, 1999), so the others make way and the lanes
   keep near their shortest paths. 172 rounds, 332 s. Negotiation ended by its stall rule (40
   rounds without a new best), well inside the 1,500 s safety limit, so another machine gets the
   same result unless it is more than four times slower. Run twice on the same input, the router
   wrote the same tracks, vias and counts; only its reported run time differed (332 and 337 s). On
   an earlier revision, two runs of `make route` from a clean plan placed the same tracks and vias,
   segment for segment.
3. *Planes.* Each rail's copper on its power layer is grown from the vias that reach it and linked
   around every barrel that crosses the layer (`planes.py shape`); KiCad fills the zones.
4. *Supply links.* Where the planes leave a rail in pieces, more runs of `gridroute.c` join the
   pieces with tracks: 0.10 mm, then 0.05 mm, with vias only between F.Cu and In2.Cu or In7.Cu and
   B.Cu so that none crosses a power layer; then once with vias between any two signal layers, kept
   only if KiCad then counts fewer connections open (kept: KiCad's count fell from 33 to 31). Each
   pass ends when no two nets conflict, by the stall rule, or after 200 rounds; its time limit is
   only a safety net, and the results file records for each pass whether the clock stopped it. It
   stopped none: on this board the 0.10 mm pass ended by the stall rule after 123 rounds (1,949 s,
   most of the run), and the two 0.05 mm passes free of conflicts after one round each.
5. *Count and check.* KiCad's design-rule check, and every connection counted with KiCad's own
   connectivity: a union-find over pads, tracks, vias and filled-zone islands that must agree with
   KiCad's total, with copper that reaches no pad counted apart.
6. *NAND lanes.* `gen/tune.py` measures each byte-lane net's delay along its routed path (per layer:
   6.33 ps/mm inside, 5.87 ps/mm on the outer layers, via barrels as inner line), takes the slowest
   net of each lane as its target and adds one-sided serpentines to the others in free space, 0.1 mm
   from other nets' copper; the read-enable pairs are matched within the pair. KiCad's check is run
   before and after, and the tuned board is kept only with no new violation and no connection lost
   (`verification/results/nand_length_matching.json`).

![The routed board's copper layers](kicad/plots/routed-layers.png)

**Result** (`verification/results/motherboard_routing.json`; picture: `make route-plot`)

| | |
|---|---|
| Connections | 2,611 by KiCad's count: 561 signal, 2,050 power and ground (the design's own pins-minus-nets count is 2,609: the SIM socket's footprint has three shield pads for one pin) |
| Made | **2,580 (98.8%)** |
| Open, signal | 4, all NAND channel nets (ND0_DQ0, ND3_DQ6, ND3_WE_N, ND4_DQ1) |
| Open, power | 27, on 7 rails (below) |
| Copper that reaches no pad | none |
| Track | 10,498 segments, 10.1 m, before the serpentines |
| Vias | 1,621 placed by the router (F–In2 469, In7–B 369, In2–In7 351, F–In7 225, In2–B 168, F–B 39), 39 in supply links, 1,997 to the planes |
| Power planes | 55 regions for the 20 split rails, joined by 251 links (242 full-width, 9 narrow; 11 cut through another rail's copper where that rail stays joined) |
| Supply links | 343 track segments, 180.2 mm in all: 34 connections at 0.10 mm, 11 at 0.05 mm, 2 more with any-layer vias |
| NAND byte lanes | 129 serpentine bumps, 48 mm in all. Fastest to slowest net of a lane, after: 25.1, 27.4, 28.8, 29.7, 31.1, 36.0, 53.1 and 81.1 ps (median 30 ps; required: 3 ps). Read-enable pairs: 3 of 8 within 1 ps |
| KiCad design-rule check | **no violations and no warnings**, before and after the serpentines; its report lists the 31 open connections as unconnected items |

**Against Freerouting** (`make autoroute`; `verification/results/motherboard_routing_freerouting.json`)

Run on an earlier revision of the board (before the platform PMIC moved and the NAND ball map
changed) and not repeated: the `gridroute.c` column is that revision's. The same plan (its 1,992 vias), with Freerouting 2.1.0 routing the signals and small rails instead of
`gridroute.c`; the planes are then grown around its copper, so they come out slightly different
(2,012 plane vias in 54 regions, against 1,998 in 49). Because it cannot change layer under the ball grids (below), 424 filled vias were
placed in the deep ball-grid pads before it ran (30 more were left out where they would have come
too close to a plane via or each other). It ran with one router thread (`-mt 1`), as `gridroute.c`
has one, and was stopped after two passes while its own count of unrouted connections was still
falling (345 after the first, 300 after the second): its column is where two passes left it, not
the best it could reach, whereas `gridroute.c` ran until its stall rule. Supply links were run only
on `gridroute.c`'s result, so power connections are not compared.

| | `gridroute.c` | Freerouting 2.1.0 |
|---|---|---|
| Signal connections open, of 561 | **3** | **273** |
| Copper that reaches no pad | none | 7 pieces |
| KiCad design-rule violations | none | 7: tracks closer to the board edge than its 0.2 mm rule, which the file Freerouting reads does not carry (it has the outline and a 0.05 mm clearance) |
| Vias placed by the router | 1,644 | 250, besides the 424 placed before it ran |
| Track, without the supply links | 10.1 m | 4.9 m |
| Run time, on four cores shared by both runs (Freerouting's last 6 minutes ran alone) | 342 s (169 rounds) | 24 min: passes of 12 min 45 s and 10 min 45 s, and a third stopped after 1 s |

**Where it still fails**

- *Signals.* Four NAND channel nets between the SoC and the NAND package were still in conflict
  when negotiation stopped improving; they were taken out and could not be put back without one.
  Three are byte-lane nets: as delay-critical nets they are taken out last, so what is left in
  conflict at the end is mostly lane against lane.
- *Power.* 27 connections on 7 rails. 9 are pads with no room for a via that no link reached; 18
  are pads, or groups of two, whose vias land in a piece of plane no link reached. 19 of the 27
  are capacitors, and 23 are on the bottom side.
- *Four rails do not reach their regulator.* The platform PMIC (U4) now sits on the bottom side
  below the SoC, 17 mm from its centre (it was 32 mm away, beyond the core PMIC and the NAND
  package). That joined VDD2L_0V9 completely and VDDQ_0V5 to the SoC less two capacitors, but on
  VDD2H_1V05, VDDA_0V8 and VDDA_1V8 the PMIC (and on VDD2H_1V05 its inductor) is still cut off from
  the SoC's balls, and on this board VDD_AI's inductor (L9) is cut off from the SoC too. The other
  core rails join the core PMIC's inductors to the SoC: VDD_BIG, VDD_GPU and VDD_SOC completely,
  VDD_LIT less one capacitor. Which rails come out cut off changes with the signal routing: the
  previous board joined VDD_AI and cut off VDD2L_0V9. Two power layers do not hold 20 split rails
  and two wide ones under a 961-ball package with room to spare; the fix is a third power layer or
  a plane plan made by hand, not more machine routing.
- Some areas near the SoC and the NAND are bare on one power layer or the other (white in the
  plots): copper there would reach nothing, and KiCad's fill removes it.

**What the runs found, and what changed because of it**

- *The NAND ball map was wrong, twice.* The first map filled a checkerboard row by row and put
  signals nine rings deep, where no layer can bring them out. The second put signals on the outer
  four rings with a ground ball in every third place, matched to their SoC balls by least total
  length; that scattered each byte lane across the package, so a lane's straight-line distances
  differed by 6.9–9.5 mm and its routes by 39–80 ps. The map now places each lane's ten balls
  first, as a group, and balances their distances within the lane before placing the other
  signals: the straight-line spread within a lane is 0.2–2.6 mm. `gen/design.py`, `nand_pins`.
- *A lane net could take a long detour.* With the new map but routed for connectivity alone, one
  net crowded out of a busy lane went the long way round (ND6_DQ3, 49 mm against about 10 mm for
  its neighbours: a 259 ps spread no serpentine on the others can make up), and the board had 46
  connections open. Routed as delay-critical nets (step 2), no lane net detours like that and the
  board has 31 open, against 33 on the previous board.
- *Local serpentines are short of room.* A lane leaves the ball grids as a bus at 0.1 mm pitch;
  only its outer members, and nets that leave the bus, have space beside them. On the previous
  board the same serpentine step added 165 bumps and moved the lanes by at most 6 ps.
- *Freerouting drills only where all ten layers are clear.* Its drill pages take out every layer's
  items, whatever span the via has (`DrillPage.get_drills`), so under a ball grid with parts on the
  other side it cannot change layer at all. Filled vias placed in the deep ball-grid pads before it
  runs got it part of the way (table above); `gridroute.c` was written because the rule this board
  is built on, a via wherever the layers it joins are clear, is the one Freerouting cannot apply.
- *Freerouting 2.1.0 ignores its pass limit on the command line* (`-mp` sets a field its pass loop
  does not read) and so never writes its result; `FrStop.java` stops it after a number of passes.
  It also asks api.github.com for its latest release at start-up, whatever the settings file says;
  telemetry and analytics are off in `freerouting.json`.
- *Bugs of ours.* The script that removed supply nets from Freerouting's input cut through quoted
  net names containing brackets, and the router silently dropped every fixed via; found by loading
  the file with the router's own reader. In `gridroute.c` the congestion factor grew by 1.45 a
  round without limit and reached 2 × 10²² after 140 rounds, on its way to the float limit, where a
  free grid point costs infinity × 0, which is not a number; it is now capped at 10⁵, and
  negotiation stops after 40 rounds without a new best.
- *Three more, found while checking these results.* The fan-out vias placed before Freerouting
  runs were checked against nothing: of the 26 errors KiCad reported on the first comparison board,
  25 (24 shorts, one clearance) were a fan-out via against a plane via or another fan-out via, and
  one was a Freerouting track inside the 0.2 mm edge rule; such vias are now left out (30 of 454). Importing Freerouting's session file
  moved 70 parts by 1 nm, KiCad applying the file's rounded placement, which was enough to part a
  pad from its planned via; parts now go back where they were. And the 0.05 mm link pass of the first
  routed board ended at its 300 s time limit, so that board depended on the machine's speed; link
  passes now end by the stall rule.
- *KiCad's hole-to-hole check applies only between vias whose layer spans share a layer* (tried on
  a two-via board). The plane vias are spaced by that rule; spacing every pair of holes, whatever
  their spans, would have dropped about 150 more.
- *Plane islands round pads with no via were copper that reaches nothing* (six "isolated copper"
  warnings); the planes are now grown from the vias that reach them.
- *KiCad counts loose copper as a missing connection*: every track or via cluster that reaches no
  pad adds one to its unconnected count. The count here is checked to equal the pad groups plus
  the loose pieces, and both are reported.

**What it is not**

- No impedance control beyond the net classes' widths; length matching only on the NAND byte lanes
  and read-enable pairs, and only as far as free space allowed (above); no differential-pair
  coupling, no return-path review, no current-density check on any track.
- A supply link is a connection, not a supply path: at 0.10 or 0.05 mm on 15–20 µm copper it
  carries some tens of milliamps.
- Via stacks through several layers (0.20 mm pads, 0.10 mm drills) stand in for stacked 75 µm laser
  microvias; vias in pads need filling and capping (VIPPO), a cost the fabricator would quote.
- The power planes are shaped by proximity, not by a power-integrity analysis.
- Parts are still placeholders; real land patterns and pin-outs would change the routing.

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
| J4 / J5 / J6 | Main / ultrawide / front camera | 40 / 30 / 24 | 4 / 4 / 2-lane CSI-2, clock, reset, I²C, three supplies (four on J4, with the autofocus supply) |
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
   (44.7 Ω). The NAND channels (ONFI NV-LPDDR4, 40–50 Ω drivers) suit 50 µm inner stripline at
   45 Ω; anything needing 50 Ω takes 40 µm lines (fabricator capability to confirm) or a cut-away
   plane. The machine-routed copy keeps neither rule: every signal is 50 µm on all four signal
   layers, and 28% of the NAND channels' length (19% of the byte lanes') is on F.Cu and B.Cu, where
   a 50 µm track is microstrip at about 61 Ω (`si/results/impedance.json`).
2. USB 3 and PCIe (85 Ω nominal) fit: 50 / 65 µm gives 82 Ω.
3. MIPI D-PHY (100 Ω nominal) does not fit this stack-up: the best case is about 90 Ω. Either the
   signal-layer dielectric goes to 60–65 µm on L3/L8 or the lower impedance is accepted after
   channel simulation. **Open item.**
4. Propagation delay: 6.33 ps/mm in the inner stripline and 5.87 ps/mm on the outer layers (50 µm
   microstrip under mask, effective εr 3.10), so lanes are matched in picoseconds, not millimetres.
   At 2400 MT/s (417 ps unit interval) a hand layout must hold the NAND byte lanes to ±3 ps (about
   ±0.5 mm) within a byte and keep the SoC-to-package runs short. On this placement that cannot
   mean under 12 mm: the packages are 5 mm apart edge to edge, but the balls of 80 of the 137 NAND
   nets are more than 12 mm apart in a straight line (8.6–20.8 mm), so a 12 mm limit needs the NAND
   package moved. The machine-routed copy's lane nets run 9–26 mm, and after `gen/tune.py` the
   fastest and slowest nets of a lane still differ by 25–81 ps (median 30 ps), ten times the
   requirement. What is left must be absorbed by the channel PHY's per-bit deskew, which commercial
   ONFI PHYs offer, and which is specified for the licensed PHY in `memory/strata-architecture.md`
   §3.1; a hand layout with room left for serpentines would leave the PHY less to do.

The solver is quasi-static with ideal conductors: no loss, roughness or via models. Eye diagrams,
crosstalk and power-plane resonance need a 3-D solver and the real routes.

## Next steps to a fabricable board

1. Select every placeholder part and replace its land pattern and pin-out from the datasheet.
2. Co-design the SoC and NAND ball maps with the package substrates; give the split rails a third
   power layer, or a plane plan made by hand; then route by hand, using the machine-routed copy for
   the fan-out and the plane split only as a starting point, with room left beside the NAND lanes
   for serpentines.
3. Add RF matching networks, shields, ESD, mounting, panelisation and test access.
4. Channel simulation for NAND, LPDDR (in package), USB 3, PCIe, MIPI; power-plane analysis.
5. Fabricator review of the stack-up and rules; only then generate manufacturing outputs.
