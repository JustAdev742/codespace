# GPU strategy

Decision record: `architecture/adr/ADR-003-gpu.md`. Survey: `research/05-gpu-ip-and-software-ecosystem.md`.
There is no GPU RTL in this repository and there will not be: the GPU is licensed.

## Decision

License an Imagination PowerVR B-series-class GPU and build on the open-source Mesa `pvr` driver.

| Option | Finding | Verdict |
|---|---|---|
| Imagination PowerVR (licensed) | Open Vulkan driver in mainline Mesa; RISC-V silicon exists (T-Head TH1520, StarFive JH7110) | **Selected** |
| Arm Mali / Immortalis | Open drivers exist; no public licence path for a RISC-V host found | Rejected on availability |
| VeriSilicon Vivante | Open driver, limited Vulkan | Fallback for a low-cost variant |
| Open-source GPU cores (Vortex, MIAOW, Nyuzi) | Research projects; no conformant driver stack; far below phone performance | Useful only to exercise the display path on an FPGA |
| Design a GPU here | A conformant mobile GPU and its drivers are a multi-year programme of their own | Rejected |

### Rev B

Rev B (`architecture/rev-b.md`) asks for a configuration about 1.5× wider than the rev A budget,
run at a lower clock and voltage, on N4P: an estimated 1.42–1.63× rev A's sustained throughput
within the same power (`soc/model/silicon_revb.py`; foundry claims derated, and taken as stated).
That figure comes from node and width alone. The candidate family moves to Imagination's
E-series class, whose vendor claims 35% lower average power than its D-series; that claim is not
counted, and whether the open `pvr` driver will support the E-series is not known. If it does not,
the fallback is a B- or D-series configuration of the same width: the open driver is worth more to
this project than the claimed 35%.

## What may be claimed

| Claim | Status |
|---|---|
| The SoC is designed to run the Mesa `pvr` Vulkan driver | Design intent |
| Vulkan conformance | **Not claimed.** As found in December 2026 the open driver is conformant to Vulkan 1.2 on two small configurations only (BXS-4-64, BXM-4-64). The configuration this phone would license has not been tested. |
| OpenGL ES | **Not claimed.** Available through Zink on top of the Vulkan driver in recent Mesa; untested here. |
| Game performance | **No figure.** None can be given without the licensed configuration and silicon. |

A graphics API is listed for this phone only after its conformance suite passes on the licensed
configuration on our silicon. If the open driver cannot reach conformance on that configuration
in time, the fallback is the vendor's proprietary driver, at the cost of the long-term-support goal.

## Integration facts fixed so far

| Item | Value | Where |
|---|---|---|
| Area budget | 9 mm² on N6 (rev A); 5.8 mm² on N4P plus 2.9 mm² for 1.5× width (rev B); estimates | `architecture/soc-architecture.md`, `soc/model/silicon_revb.py` |
| Sustained power budget | Shares the 2.9 W sustained SoC ceiling; gaming profile in `power/power_budget.yaml` | `thermal/`, `power/` |
| Memory | Unified: the GPU allocates from the same 8 GB LPDDR5X as the CPU; no dedicated video memory | `memory/strata-architecture.md` |
| Device tree | Placeholder node, disabled, until a configuration is licensed | `operating-system/strata-s1.dtsi` |
| Display path | Separate display controller with DSI and display-stream compression, 1–120 Hz | `architecture/soc-architecture.md` |

## Steps

1. Licence discussion: configuration, RISC-V host support, firmware redistribution terms.
2. Vendor FPGA or emulation platform with the Mesa driver; run the Vulkan conformance suite on the licensed configuration.
3. Kernel: `drm/imagination` binding for the S1, power-domain and frequency-scaling glue.
4. Android: hardware composer on DRM/KMS, gralloc on Mesa.
5. Silicon: conformance submission. Only then does the specification sheet name an API version.
