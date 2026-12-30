# Mechanical model

A space-claim model of the phone: every part as a solid in its place, checked against every other
part. It is generated, so it follows the board and the thermal model when they change. It is not an
industrial design: no draft, ribs, screw bosses, gaskets, snap fits or antenna breaks, and the frame
is a plain wall with a plate. Nothing has been made or measured.

| File | Purpose |
|---|---|
| `params.py` | Every dimension more than one discipline uses, each marked as fixed by a design file, taken from a published figure, or assumed here. The thermal model and the layout sheet read it too |
| `export_placement.py` | Writes the position, side and outline of all 471 board parts from the KiCad board (system Python, `pcbnew`) |
| `build_cad.py` | Builds the solids with CadQuery (OpenCascade), runs the checks, exports STEP, renders the pictures |
| `render.py` | A small z-buffer renderer, because the container has no display for a CAD viewer |
| `out/strata-one.step` | The assembly (33 parts; board parts under 2 mm² are left out of the file to keep it at 2 MB) |

```bash
python3 -m venv cadvenv && cadvenv/bin/pip install -r mechanical/requirements.txt
make mech CADPY=cadvenv/bin/python      # placement export, model, checks, STEP, pictures
```

![Pictures of the mechanical model](../documentation/figures/strata-one-cad.png)

![Exploded view](../documentation/figures/strata-one-cad-exploded.png)

## Checks and results

`verification/results/mechanical.json`

| Check | Result |
|---|---|
| Interference: OpenCascade boolean on every pair of solids whose boxes touch (475 solids, 486 pairs) | 0 |
| Envelope: nothing outside 163 × 77 × 8.4 mm except the camera island, the main camera inside it and the key caps | 0 |
| Board part heights against the room each side of the board is given | display side 1.20 of 1.45 mm; back side 1.40 of 1.60 mm |
| Thermal path: SoC under the vapour chamber, chamber → gel → SoC with no gap | yes; 14.5 mm from the SoC to the chamber's nearest edge |
| The positions the first layout sheet assumed are rejected | main camera centred in the cut-out: 5 interferences; front camera at the top centre: 15 |

The check found four faults in my own first layout, all now fixed:

1. **Thermal model and board disagreed on where the SoC is** by 9 mm down the phone and 7 mm across
   it. The thermal model now takes the SoC and the other heat sources from the board placement.
   Sustained power moved from 2.90 to 2.92 W, so the conclusion stands; the disagreement would not
   have been found without putting both in one model.
2. **Front camera.** The sheet had it at the top centre, where the modem and the board are. It is
   now in the free part of the camera cut-out, which puts the punch hole in the top corner.
3. **SIM tray path.** A microphone and three spring-contact pads sat on the board between the frame
   and the SIM socket. They are moved (`motherboard/gen/design.py`), the board regenerated and
   re-checked, and that strip is now a kept-clear zone that this model checks.
4. **Main camera.** Centred in the cut-out it overlaps the ultrawide camera; it is moved towards
   the middle of the phone, with 0.5 mm to the board and to the ultrawide.

## Thickness

The phone is 8.4 mm because of the 5.2 mm cell. The electronics needed only 6.4 mm of that at the
board; the 2.0 mm left over is now allocated: 0.4 mm more room for back-side parts (a card-type SIM
socket is about 1.4 mm tall), 0.8 mm for an antenna carrier, and 0.8 mm of free height.

| At the SoC | mm | At the battery | mm |
|---|---|---|---|
| Cover glass, OLED, touch, polariser | 1.30 | Cover glass, OLED, touch, polariser | 1.30 |
| Adhesive, foam, graphite | 0.25 | Adhesive, foam, graphite | 0.25 |
| Aluminium mid-frame with vapour chamber | 0.55 | Aluminium mid-frame with vapour chamber | 0.55 |
| Thermal gel | 0.15 | Pull-tab adhesive | 0.10 |
| Shield, SoC with DRAM stacked on it | 1.45 | Battery cell | 5.20 |
| Main board | 0.65 | Swelling allowance and graphite film | 0.40 |
| Back-side parts and shield | 1.60 | Back glass | 0.60 |
| Free height | 0.80 | | |
| Antenna carrier | 0.80 | | |
| NFC coil, ferrite, graphite film | 0.25 | | |
| Back glass | 0.60 | | |
| **Total** | **8.40** | **Total** | **8.40** |

**Camera island: 2.55 mm above the back** (10.95 mm through the main camera). The main camera is
taken as 8.2 mm tall: a published optical track of 7.2 mm for a stabilised wide module with a
1/1.3-inch sensor [1], plus 1.0 mm assumed for the sensor substrate and lens clearance. It stands
on the mid-frame plate, over the vapour chamber, so the chamber keeps its full area.

## Mass

Bottom-up: **about 221 g**. Only 64 g of that (29%) is volume times a handbook density (glass,
aluminium). The rest is estimated, and the largest item, the battery at 86 g, is 25 Wh at an
assumed 290 Wh/kg. The earlier figure of "about 210 g" was a guess and is replaced by this one.

| Item | g | Basis |
|---|---|---|
| Battery | 86.2 | 25 Wh at an assumed 290 Wh/kg |
| Aluminium frame and mid-plate | 27.1 | volume × 2.75 g/cm³ |
| Cover glass / back glass | 18.4 / 17.7 | volume × 2.45 g/cm³ |
| OLED panel | 12.6 | estimate, 1.6 g/cm³ |
| Vapour chamber | 10.9 | estimate, 6.0 g/cm³ |
| Shield cans | 6.5 | estimate, not modelled as solids |
| Main board, bare | 5.6 | estimate, 2.6 g/cm³ |
| Board parts, both sides, SoC and flash | 4.8 | outline × class height × class density |
| Cameras (main, ultrawide, front) | 5.6 | estimate, 2.5 g/cm³ |
| Antenna carrier, NFC coil and ferrite | 6.5 | estimate |
| Speaker, earpiece, haptic motor | 4.9 | estimate; a published phone actuator weighs 2.4 g [3] |
| Everything else (adhesives, flexes, screws, island, keys, tray, USB-C) | 13.8 | estimate |

## What is assumed

No part is selected and no supplier drawing exists for any module, so these are class-typical
figures chosen to make the layout close:

- outline details: 9 mm corners, 1.6 mm frame wall, 0.60 mm cover glass within the 1.30 mm display stack;
- module sizes: main camera 14 × 14 mm (sensor 9.9 × 7.4 mm [2]), ultrawide 9 × 9 × 6 mm, front
  camera 6 × 6 × 4.4 mm, earpiece 8 × 9 × 2.8 mm, haptic motor 15 × 8 × 3 mm, speaker box 23 × 9.5 × 4.5 mm;
- board part heights by class (0.33 mm for 0201 capacitors up to 1.4 mm for the SIM socket);
- key positions: volume on the left edge seen from the front, power below the SIM tray on the right.

## What it does not settle

- **Flex to the bottom board.** Only 2.4 mm lies between the board edge and the frame wall. The
  model gives the flex 1.8 mm there; a 60-contact flex that narrow needs several layers, or the
  board has to lose 1 to 2 mm of width.
- **Earpiece sound path.** The earpiece fits in the camera cut-out, about 17 mm from the top edge.
  The channel from it to a slot at the top of the glass is not designed.
- **SIM socket type.** The board carries a push-in card socket set 4 mm in from the board edge. A
  sealed phone needs a tray-type socket at the edge; the model's tray is a stand-in.
- **Antennas, sealing, drop and bend strength, tolerances.** Not modelled at all.

## Sources

1. Samsung Electro-Mechanics, mobile camera module specifications (optical track 7.2 mm for a
   200 MP 1/1.3" stabilised wide module; 8.32 mm for a 50 MP 1/1.28" module):
   https://m.samsungsem.com/global/product/module/camera-module/mobile-camera-modules.do
2. OmniVision OV50H / OV50K product pages (1/1.3" format, 9868.8 × 7411.2 µm image area):
   https://www.ovt.com/products/ov50h and https://www.ovt.com/sensors/OV50K
3. PUI Audio surface-mount haptic actuators (13 × 13 mm, 2.4 g), via Mouser:
   https://www.mouser.in/new/pui-audio/pui-audio-smd-haptic-lras
