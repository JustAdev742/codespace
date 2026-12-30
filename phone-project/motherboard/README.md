# Strata One main board

**Status: placement study with a machine-routed copy, revision 0.1.** The schematic and board are
real KiCad 9 files that pass KiCad's own checks. A second copy of the board, `kicad/routed/`,
carries copper routed by machine: 99.3% of the connections made, every supply rail joined to its
regulator, and no design-rule violations (KiCad's check lists only the 20 open connections). Those
20 pins would still stop a board made from it working: among them are eight NAND control pins, two
PCIe wires, two I²C pull-ups and the feedback pin of the 1.8 V regulator. The NAND byte lanes are
matched to 1.6–16.6 ps where 3 ps is needed, impedance is not controlled, and current is checked
only as the DC drop of the five core rails (below). 47 parts are unselected placeholders, and
nothing here has been fabricated. No Gerber, drill or pick-and-place output is generated, on
purpose: this board is not ready for a fabricator.

## What exists

| File | Content |
|---|---|
| `gen/design.py` | The single source of truth: 539 parts, their pins, 489 nets, placement |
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
| `kicad/routed/` | The routed board (3 MB, filled zones included) |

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
| KiCad's exported netlist against `design.py`, net by net | 489 of 489 nets identical |
| KiCad design rules check (clearance, courtyards, edge, shorts) | 0 violations |
| Schematic-to-board parity | 0 issues |
| Unrouted connections on this board | 2,738 airwires by the design's count (KiCad lists 499 unconnected items); the routed copy below leaves 20 of KiCad's 2,740 |
| Fault injection | 6 of 6 deliberately broken variants reported by the matching check |

The injected faults: a power rail without a source, a mistyped net name, two outputs tied
together, a disconnected clock, two pad nets swapped on the board, and one IC moved on top of
another. The first placement attempt failed the design rules check for real (a crystal placed on an
inductor, an antenna pad on the microphone, decoupling capacitors over an antenna pad); those were
fixed in `design.py`.

## Routing by machine (`kicad/routed/`, `verification/results/motherboard_routing.json`)

The board above is the checked placement. `kicad/routed/strata-one-mainboard-routed.kicad_pcb` is the
same placement with copper added by machine, made by `make route` (`gen/route.py`, `gen/gridroute.c`,
`gen/planes.py`, `gen/tune.py`; about 22 minutes on one core, 15 of them in the signal negotiation). It is a routing study: it shows how much of the
netlist this placement, stack-up and ball maps let through, finds where they do not, and gives the
power planes a shape. It is not a layout an engineer would release (see the last list below).

**How it is made**

1. *Plane vias.* Every ground and power pad gets a via in the pad down to its plane. Ground goes to
   In1 or In8, and in each 3 mm square the first ground pad's via on each side goes on through three
   ground planes (unless the clearance check drops it). The 22 plane rails go to three layers: the
   five core rails to In5 beside the battery path, each on its own side of the SoC
   (`design.CELLS`); the 1.8 V rail fills In4; the other 15 go to whichever layer is nearest their
   pads (`planes.py assign`), In3 taking only memory, analog and peripheral rails, as islands in its
   ground (9 of them on this board). A supply pad 1.4 mm long or more gets an array of vias at
   0.4 mm pitch rather than one (31 pads, 273 vias). The 14 rails with five pads or fewer are routed
   as 0.15 mm tracks instead. At each core regulator the input, ground and switch-node pads are
   joined by copper areas on the part side, as TI's layout guidelines ask (25 areas), which the
   router keeps out of. A via that would come too close to another is dropped, and placed off-centre
   in its pad after routing if there is room: 2,328 vias, 6 of them off-centre; 23 pads are left
   without one.
2. *Signals.* `gridroute.c`, written for this board, routes the 461 nets that are signals or small
   rails on a 50 µm grid over the four signal layers. A via may join any two of those layers wherever
   every layer it crosses is clear at that point, which is the any-layer HDI rule; Freerouting could
   not do this here (below). Nets that want the same space negotiate for it (PathFinder: McMurchie and Ebeling,
   FPGA 1995) until none overlaps; what still overlaps at the end is taken out and routed again with
   overlaps forbidden. Clearances are computed exactly against pad outlines, other holes and the
   board edge rather than by grid cell. The 96 NAND byte-lane and read-enable nets go first, alone
   on the board, as delay-critical nets (criticality 0.9 in the timing-driven cost of VPR: Betz,
   Rose and Marquardt, 1999: they feel crowding a tenth as much as other nets do), and are matched
   in delay there (step 6) while the space beside them is still free: all 96 whole after 17 rounds
   (3 s), worst lane 25.0 ps before the serpentines and 16.6 ps after. They then stand as fixed
   copper while the other 365 nets are routed round them: 113 rounds, 921 s, ended by the stall rule
   (40 rounds without a new best), well inside the 1,500 s safety limit, so another machine gets the
   same result unless it is more than 1.6 times slower; the 11 nets still in conflict were
   taken out and 3 of them put back. Two runs of `make route` from a clean plan wrote the same
   board file, byte for byte, and the same counts; only their run times differed (921 and 877 s
   for this stage).
3. *Planes.* Each rail's copper on its power layer is grown from the vias that reach it and linked
   around every barrel that crosses the layer (`planes.py shape`); KiCad fills the zones.
4. *Supply links.* Where the planes leave a rail in pieces, more runs of `gridroute.c` join the
   pieces with tracks: 0.10 mm, then 0.05 mm, with vias only between F.Cu and In2.Cu or In7.Cu and
   B.Cu so that none crosses a power layer; then once with vias between any two signal layers, kept
   only if KiCad then counts fewer connections open (kept: KiCad's count fell from 21 to 20). Each
   pass ends when no two nets conflict, by the stall rule, or after 200 rounds; its time limit is
   only a safety net, and the results file records for each pass whether the clock stopped it. It
   stopped none: on this board the 0.10 mm pass made 18 of its 32 connections and ended free of
   conflicts after 5 rounds (46 s), and the two 0.05 mm passes, which made 3 and 2 more, after one
   round each.
5. *Count and check.* KiCad's design-rule check, and every connection counted with KiCad's own
   connectivity: a union-find over pads, tracks, vias and filled-zone islands that must agree with
   KiCad's total, with copper that reaches no pad counted apart.
6. *NAND lanes.* `gen/tune.py` measures each byte-lane net's delay along its routed path (per layer:
   6.33 ps/mm inside, 5.87 ps/mm on the outer layers, via barrels as inner line), takes the slowest
   net of each lane as its target and adds one-sided serpentines to the others in free space, 0.1 mm
   from other nets' copper; the read-enable pairs are matched within the pair. Step 2 runs it on the
   lanes while they are alone on the board. It runs again on the finished board, with KiCad's check
   before and after, and keeps what it adds only with no new violation and no connection lost; on
   this board it found no room for more (`verification/results/nand_length_matching.json`).

![The routed board's copper layers](kicad/plots/routed-layers.png)

**Result** (`verification/results/motherboard_routing.json`; picture: `make route-plot`)

| | |
|---|---|
| Connections | 2,740 by KiCad's count: 603 signal, 2,137 power and ground (the design's own pins-minus-nets count is 2,738: the SIM socket's footprint has three shield pads for one pin) |
| Made | **2,720 (99.3%)** |
| Open, signal | 10: eight NAND control pins and two PCIe wires (below) |
| Open, power | 10 single pads on 6 rails (below); every rail reaches its regulator |
| Copper that reaches no pad | none |
| Track | 12,985 segments, 10.7 m, the serpentines and supply links included |
| Vias | 1,776 placed by the router (F–In2 585, In7–B 357, In2–In7 356, F–In7 244, In2–B 176, F–B 58), 30 in supply links, 2,328 to the planes |
| Power planes | 25 regions for the 20 split rails, joined by 259 links (73 wider than 0.25 mm, 1 narrow; 10 cut through another rail's copper where that rail stays joined) |
| Supply links | 189 track segments and 30 vias, 156.3 mm in all: 18 connections at 0.10 mm, 3 at 0.05 mm, 2 more with any-layer vias |
| NAND byte lanes | 153 serpentine bumps, 72.4 mm in all. Fastest to slowest net of a lane, after: 1.6, 1.8, 5.3, 6.3, 7.8, 8.6, 14.9 and 16.6 ps (median 7.0 ps; required: 3 ps), so 2 of 8 lanes meet it; 25.0 ps at worst before the serpentines. Read-enable pairs: 8 of 8 within 1 ps |
| Core-rail DC drop | 7.5–16.5 mV mean from regulator to SoC balls, at most 3.0 mV between the balls of one rail (below) |
| KiCad design-rule check | **no violations and no warnings**; its report lists the 20 open connections as unconnected items |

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

Twenty pins are left without copper to their net, each a single pin or one pair of pins; KiCad's
check lists all twenty. A board made from this file would not work until they are joined by hand,
moving neighbouring tracks where needed:

| Open | What it breaks |
|---|---|
| ND0_CLE, ND1_CLE, ND1_WE_N, ND3_ALE, ND3_CE_N, ND3_CLE, ND3_RB_N and ND5_CE_N, all at the NAND package | NAND channels 0, 1, 3 and 5 |
| PCIE0_TX_P at C232 and PCIE1_RX_N at C239, on the far side of their coupling capacitors | both PCIe links |
| U4.C4: FB1 of the platform PMIC, the feedback input of its 1.8 V buck, wired to the rail | the 1.8 V rail, whose regulator would run without feedback |
| R34 and R37, the pull-ups of I2C2_SCL and I2C3_SDA, and R46, the pull-up of CHG_INT_N, each at its VDD_1V8 end | the I²C2 and I²C3 buses and the charger's interrupt |
| C66 (VDD_BIG), C95 (VDD_GPU), C126 (VDD_SOC), C180 and C181 (VDD_AI), and the pair C189 and C190 (VDD2H_1V05) | six decoupling positions on five rails |

- *Which nets are left open depends on which go first.* With the lanes alone first, as here, it is
  NAND control nets of the same channels, which leave the ball grids beside the lanes. Trials with
  more nets in the first pass moved the problem rather than removed it (table below): the space
  round the SoC's ball grid is used up, and some ten to twenty-five nets are left without room
  whichever go first.
- *The ten supply pads* are pads with no via (too close to a neighbour's) that no supply link
  reached.
- *A feedback pin should not hang on a plane.* The three memory rails' feedback pins already run
  as sense nets to sense balls on the SoC (`VSENSE_2H`, `VSENSE_2L`, `VSENSE_Q`), after the same
  fault on an earlier board. FB1 wants the same: a VSENSE_1V8 net from the pin to the rail at its
  main load. Not made here: it changes the netlist, and every netlist change routes the board again.
- Some areas near the SoC and the NAND are bare on one power layer or the other (white in the
  plots): copper there would reach nothing, and KiCad's fill removes it.

| First pass, routed alone | Open (signal + supply) | Worst byte lane | Lanes within 3 ps | Read-enable pairs within 1 ps | Main pass |
|---|---|---|---|---|---|
| The 96 lane and read-enable nets (this board) | **20** (10 + 10) | **16.6 ps** | 2 of 8 | 8 of 8 | ended by the stall rule, 921 s |
| …and the channels' 40 control nets | 33 (26 + 7): 20 high-speed serial pins (PCIe, USB 3, camera) and 6 low-speed ones | 23.0 ps | 1 of 8 | 6 of 8 | stopped by the 1,500 s limit |
| …and the control nets and 68 high-speed serial nets | 25 (21 + 4): I²C, interrupts and other low-speed pins, USB 2, a core rail's sense line | 84.0 ps | 0 of 8 | 8 of 8 | stopped by the 1,500 s limit |

The two trials also gave the lanes criticality 0.99 rather than 0.9, and their main passes were
stopped by the clock on a busy machine, so they show where the problem moves, not the best each
order could reach. `make route ROUTE_FIRST=nand` or `ROUTE_FIRST=nand+serial` routes those orders
again, with the lanes at criticality 0.9.

**Core-rail DC drop** (`make ir-drop`, `gen/ir_drop.py`; `verification/results/motherboard_ir_drop.json`; picture: `kicad/plots/core-rail-drop.png`)

The planes are shaped by proximity, so a link that joins a rail is not yet a supply path.
`gen/ir_drop.py` reads the routed board back and solves the five core rails as resistor networks:
every filled zone, pad and track of the rail on a 50 µm grid, each layer a sheet of its stack-up
thickness, every via a copper-filled barrel, the inductor's output pad as the source and the
rail's peak current (from `power/pdn/tps6287x_design.py`) shared equally by its SoC balls, copper
at 70 °C.

| Rail | Balls reached | Current | Mean drop | Worst ball | Spread between balls | Loss | Most loaded via |
|---|---|---|---|---|---|---|---|
| VDD_BIG | 24 of 24 | 7.0 A | 12.5 mV | 13.8 mV | 3.0 mV | 87 mW | 0.74 A |
| VDD_GPU | 18 of 18 | 7.0 A | 15.9 mV | 16.9 mV | 2.9 mV | 111 mW | 0.71 A |
| VDD_LIT | 14 of 14 | 4.0 A | 12.3 mV | 13.4 mV | 3.0 mV | 49 mW | 0.39 A |
| VDD_SOC | 14 of 14 | 3.0 A | 16.5 mV | 17.1 mV | 1.3 mV | 49 mW | 0.52 A |
| VDD_AI | 10 of 10 | 2.0 A | 7.5 mV | 8.0 mV | 1.0 mV | 15 mW | 0.26 A |

The regulators sense at the SoC (VOSNS and GOSNS on Kelvin balls), so they correct the mean drop;
what they cannot correct is the spread between balls. 3.0 mV of spread plus the 11.5 mV worst-case
load-step droop (`power/`) stays inside the ±22.5 mV allowed. No via carries more than 1 A, the
working guide used here for one 0.1 mm filled via (an assumption, not a qualified limit). Left
out: the ground return (four ground layers, far less resistance than one rail's island), the
package and the die, heating from the loss itself, and how the die really shares its current
between balls.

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
  connections open. Routed as delay-critical nets (step 2), no lane net detours like that.
- *Local serpentines are short of room.* A lane leaves the ball grids as a bus at 0.1 mm pitch;
  only its outer members, and nets that leave the bus, have space beside them. Run once
  everything was routed, the serpentine step added 129 bumps and left the lanes 25–81 ps apart
  inside a lane; run on the lanes while they are alone on the board (step 2), it adds 153 bumps
  and leaves them 1.6–16.6 ps apart.
- *Two power layers were too few for the split rails.* With 20 split rails and two wide ones on
  In4 and In5, four rails were left without their regulator on every routing, and which four
  changed with the signal routing. In3 now carries the memory, analog and peripheral rails as
  islands in its ground, which costs no layer; every rail reaches its regulator. The price is in
  signal integrity: In2's lower reference plane is broken where the islands are (below).
- *Regulator layout from the datasheet.* With real regulators placed, their input capacitors, the
  switch node and the inductor follow TI's layout guidelines, joined by copper areas on the part
  side; long supply pads get via arrays rather than one via, so that 7 A does not pass through a
  single 0.1 mm barrel (the DC drop check above counts the current in each).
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
  coupling, no return-path review (In2 runs over In3's rail islands in places), no current-density
  check on tracks; the DC drop check covers the five core rails only.
- A supply link is a connection, not a supply path: at 0.10 or 0.05 mm on 15–20 µm copper it
  carries some tens of milliamps.
- Via stacks through several layers (0.20 mm pads, 0.10 mm drills) stand in for stacked 75 µm laser
  microvias; vias in pads need filling and capping (VIPPO), a cost the fabricator would quote.
- The power planes are shaped by proximity; only the core rails' DC drop is analysed, not the
  planes' impedance against frequency.
- Parts are still placeholders; real land patterns and pin-outs would change the routing.

## Fidelity of each part

| Level | Count | Meaning |
|---|---|---|
| custom | 2 | The S1 SoC (961 balls, 0.4 mm pitch, 13 × 13 mm) and the NAND system-in-package (396 balls). Ball maps are ours and preliminary: not co-designed with a package substrate. |
| selected | 5 | The five core regulators, TI TPS62872 (×2), TPS62871 and TPS62870 (×2): pins and land pattern from TI's datasheet. |
| approximate | 5 | Their 92 nH inductors, Coilcraft XEL4012-920: part chosen, generic 4 × 4 mm land pattern rather than the vendor's. |
| standard | 480 | Capacitors, resistors, inductors, test points, contact pads, the nano-SIM socket. Values are engineering choices; no manufacturer part numbers are assigned. |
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

Top side (faces the display and the vapour chamber): SoC at the centre-right with its five core
regulators around it, each with its inductor and capacitors on the side facing the SoC: VDD_BIG
above, VDD_GPU to the right, VDD_SOC below, VDD_LIT and VDD_AI to the left. The always-on PMIC is
further left. Modem, transceiver and RF front end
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
| VPH_PWR (3.3–4.45 V) | Buck charger system output | Core regulators, both PMICs, modem PMIC, PA modules, amplifiers, display supply |
| VDD_BIG / GPU / LIT / SOC / AI | One TI buck each (TPS62872 on BIG and GPU, TPS62871 on LIT, TPS62870 on SOC and AI), 92 nH, 2.25 MHz, remote sense, voltage set over I²C; designs in `power/README.md` | SoC core domains |
| VDD_AON | Always-on PMIC (not selected): AON LDO, RTC, sequencer, ADC | SoC always-on domain |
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
   layers, and 24% of the NAND channels' length (14% of the byte lanes') is on F.Cu and B.Cu, where
   a 50 µm track is microstrip at about 61 Ω (`si/results/impedance.json`). Where In3 carries a
   rail island, a track on In2 has that rail rather than ground as its lower reference.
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
   package moved. The machine-routed copy's byte-lane nets run 8.8–18.4 mm, and after the
   serpentines the fastest and slowest nets of a lane differ by 1.6–16.6 ps (median 7.0 ps): two of
   the eight lanes meet the requirement, and the worst misses it fivefold. What is left must be
   absorbed by the channel PHY's per-bit deskew, which commercial
   ONFI PHYs offer, and which is specified for the licensed PHY in `memory/strata-architecture.md`
   §3.1; a hand layout with room left for serpentines would leave the PHY less to do.

The solver is quasi-static with ideal conductors: no loss, roughness or via models. Eye diagrams,
crosstalk and power-plane resonance need a 3-D solver and the real routes.

## Next steps to a fabricable board

1. Select every placeholder part and replace its land pattern and pin-out from the datasheet.
2. Co-design the SoC and NAND ball maps with the package substrates; give the 1.8 V regulator's
   feedback pin its own sense net; then route by hand, using the machine-routed copy for the
   fan-out and the plane split only as a starting point: join its 20 open pins, and leave room
   beside the NAND lanes for serpentines.
3. Add RF matching networks, shields, ESD, mounting, panelisation and test access.
4. Channel simulation for NAND, LPDDR (in package), USB 3, PCIe, MIPI; power-plane analysis.
5. Fabricator review of the stack-up and rules; only then generate manufacturing outputs.
