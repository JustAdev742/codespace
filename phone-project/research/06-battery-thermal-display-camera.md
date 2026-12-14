# 06 — Battery, thermal, display, camera and RF: technology choices

Prices in this file are not here; they are in `manufacturing/inputs.yaml` with sources.

## Battery

| Technology | Status | Evidence | Decision |
|---|---|---|---|
| Graphite-anode Li-ion (LCO/NMC cathode) | Commercial | ~550–700 Wh/L typical | Baseline for prototypes; any pack house can supply it. |
| Silicon-carbon anode Li-ion | Commercial in Chinese-brand phones | Honor reports 917–921 Wh/L and 25–32% silicon; OnePlus 15 ships 7,300 mAh. Manufacturer figures; cycle life not independently verified. | **Selected for the product**, sourced from an existing cell maker. We do not design a cell. |
| Pure-silicon anode (Enovix and similar) | Early commercial | >900 Wh/L in the maker's own tests | Watch. |
| Solid-state / semi-solid | Not available in phone cells at volume | — | Rejected for this generation. Research path only. |

Design choice: **single cell, ~6,500 mAh nominal (≈25 Wh at 3.87 V nominal)**, dimensions set by
the mechanical stack in `architecture/system-architecture.md`. At 900 Wh/L that is ~28 cm³; at a
conservative 780 Wh/L, ~32 cm³. The mechanical budget reserves 33 cm³ so either fits.

Charging: USB-PD 3.1 PPS up to 45 W into a 2:1 switched-capacitor charger in parallel with a
buck charger for trickle/top-off. Higher powers (100 W+) need dual-cell packs and proprietary
protocols; rejected because they shorten cell life and add cost for a benefit that a 25 Wh cell
does not need. Rationale and results in `power/README.md`.

## Thermal

The constraint is skin temperature, not junction temperature. IEC 62368-1 touch limits and
common industry practice put a continuously held glass/plastic surface at about 43–48 °C;
we design to **43 °C at 25 °C ambient**. `thermal/thermal_sim.py` computes what SoC power the
chassis sustains under that limit. Choices: vapor chamber over the SoC and shield, graphite
sheet to the mid-frame, aluminium mid-frame as the main spreader, no heat path into the battery.
A phase-change buffer is evaluated in simulation and adopted only if it earns its volume.

## Display

| Option | Decision | Reason |
|---|---|---|
| LTPO AMOLED, 6.7", ~1260×2800, 1–120 Hz | **Selected** | Variable refresh is the largest display power lever; multiple suppliers (BOE, Visionox, Tianma, Samsung Display). |
| Tandem (two-stack) OLED | Not for v1 | Higher efficiency and lifetime but cost premium; revisit. |
| LCD (LTPS) | Rejected | Thicker, no per-pixel power saving; used only on the P1 development board if cheaper. |
| MicroLED | Rejected | Not manufacturable at phone size and cost. |

Interface: MIPI DSI-2 with VESA DSC, 4 lanes D-PHY (C-PHY optional).

## Camera

Three MIPI CSI-2 ports (4-lane main, 4-lane ultra-wide, 2-lane front) and one spare. A 50 MP
1/1.3"-class main sensor with optical stabilisation, a 50 MP ultra-wide and a 12 MP front camera,
all commodity parts (Sony, Samsung, OmniVision). No periscope: it costs volume that the battery and
vapour chamber need.

Processing pipeline, and what is and is not ours:

| Stage | Where it runs | Source |
|---|---|---|
| Demosaic, noise reduction, lens correction, exposure/focus/white-balance statistics | Licensed ISP hardware | Licensed; tuning per sensor is a programme of its own |
| Multi-frame alignment and merge (HDR, night), tone mapping | GPU and the efficiency cores' vector units | To write, on libcamera |
| Learned denoise, super-resolution, segmentation | GPU | Convolutional networks; **the Lamina NPU does not accelerate convolutions** (`npu/README.md`) |
| Scene understanding with a language-vision model | Lamina for the dense layers, CPU for the rest | Depends on the weight tier |

No image-quality claim is made. Nothing in the camera path has been built or simulated here.

## RF and connectivity

| Function | Choice | Note |
|---|---|---|
| Cellular | Discrete 5G sub-6 modem + RF front end. Prototype: LGA/M.2 module over USB 3/PCIe. Product: chipset from a merchant modem vendor. | No modem is designed here. Certification and RIL software are the main risks. |
| Wi-Fi / Bluetooth | Wi-Fi 7 combo with an upstream Linux driver (MediaTek MT7925, `mt76`) | Upstream driver is a selection criterion. |
| GNSS | Dual-band L1/L5 receiver, UART/SPI | Commodity. |
| NFC | I²C controller with upstream `nfc` driver | Commodity. |
| UWB | Not included in v1 | Cost. |

## Audio, haptics, sensors, ingress

Stereo speakers with two smart amplifiers (one on each board); three MEMS microphones; X-axis linear
resonant actuator; IMU, magnetometer, barometer, ambient light/proximity, and a capacitive fingerprint
sensor in the power key (an under-display optical sensor was considered and dropped on cost and
thickness; the main board carries the side-key flex connector). IP68 is a design goal that depends on gasket design and adhesive choices in the
mechanical programme; nothing in this repository verifies it.
