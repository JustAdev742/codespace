# Test plan

Three layers: silicon, board, phone. For each test: what it catches and whether anything in this
repository already exercises it. "Runs today" means in simulation or emulation; no production test
program exists.

## 1. Silicon (S1)

| Test | Where | Catches | Runs today? |
|---|---|---|---|
| Scan (stuck-at and transition), memory self-test of all SRAM including the 12 MB Commons pool | Wafer sort | Manufacturing defects | No; design-for-test is not inserted |
| Leakage and power-rail checks | Wafer sort | Shorts, process outliers | No |
| PHY loopback: LPDDR5X, 8 NAND channels, MIPI, USB, PCIe | Final test | Interface defects | No |
| Boot ROM start, signature check of a test image, refusal of a tampered image | Final test and system-level test | Security logic, OTP | **Yes, in QEMU**: `firmware/tests/run_tests.py` (22 cases); the images are reusable as tester patterns |
| NPU and carousel self-test: stream known planes, compare results with stored golden values | System-level test | NPU datapath, stream controller | **Yes, in RTL simulation**: `soc/firmware/main.c` is this self-test |
| Speed and voltage binning of the big cores | Final test | Slow dies | No |
| Burn-in on a sample | Reliability monitor | Early-life failures | No |

Test-time budget assumed in the cost model: about US$1.50 per unit at large scale (estimate).

## 2. NAND SiP

| Test | Catches |
|---|---|
| Known-good-die screening before stacking | Yield loss multiplied by eight dies |
| Per-channel interface training at speed | Stack or substrate defects |
| Factory bad-block scan, SLC-mode read-margin check on sample blocks | Weak blocks in the weight tier |
| Read-disturb screen: repeated read of monitor blocks, error count against limit | Dies outside the disturb assumption of `memory/model/tier_model.py` |

The last test does not exist in the industry as a standard screen; its limits come out of the
measurement campaign listed as open research in `memory/strata-architecture.md`.

## 3. Main board

| Test | Access in the design | Catches |
|---|---|---|
| Solder paste and optical inspection, X-ray of the SoC stack and SiP | — | Assembly defects under packages |
| Boundary scan | JTAG test points TP1–TP5 | Opens and shorts on SoC pins |
| Power-up sequence and rail voltages | PMIC telemetry over SPMI; UART test points TP6–TP7 | Regulator and decoupling faults |
| Download mode and factory firmware load | Boot-mode straps TP8–TP10, USB | Boot path |
| Memory training and pattern test (DRAM); NAND channel training | Factory firmware | Package-on-package joints, SiP joints |
| Functional tests of every connector through a fixture | Board-to-board connectors J2–J7 | Connector and bridge faults |

The board has no in-circuit test bed-of-nails access; that is normal for phone boards and is why
boundary scan and functional test carry the coverage.

## 4. Phone

| Station | Tests |
|---|---|
| RF calibration (conducted) | Transmit power and receive gain per band, envelope tracker, antenna tuner states; Wi-Fi and Bluetooth; GNSS sensitivity |
| Radiated sample test | Antenna efficiency, total radiated power and sensitivity on a sample per lot |
| Camera | Focus and stabiliser calibration, lens-shading and colour calibration, dual-camera alignment, blemish check |
| Display and touch | Uniformity, colour point, refresh-rate switching, touch grid |
| Audio and haptics | Speaker and microphone frequency sweep, rub-and-buzz, actuator resonance |
| Sensors | Inertial sensor offsets, magnetometer, barometer, proximity and light |
| Power | Charge at each USB-PD profile, fuel-gauge initialisation, sleep current |
| Thermal | Sample units: 30-minute sustained load, skin temperature against the 43 °C limit of the thermal model |
| Ingress | Air-leak test on every unit; water immersion on samples |
| Provisioning | Device keys, anti-rollback counter, final software image, signature check through the full boot chain |

## 5. Design qualification (once, before production)

Drop and tumble; thermal cycling and damp heat; electrostatic discharge (IEC 61000-4-2); connector
and key cycling; battery safety (IEC 62133-2, UN 38.3); radio and safety approvals (FCC, CE-RED,
specific absorption rate); cellular conformance and carrier acceptance; endurance of the NAND weight
tier under the worst-case sweep rate for the claimed life. None has been performed.
