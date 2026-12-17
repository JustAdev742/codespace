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

A configuration of this width exists and ships: Imagination's DXT-48-1536 (1,536 FP32 FLOPs per
clock, D-series) is the GPU of Google's Tensor G5
([Android Authority](https://www.androidauthority.com/tensor-g5-gpu-explained-3495089/)). Whether
an E-series configuration of the same width is offered, and at what royalty, is for the licence
discussion; the D-series one is the fallback.

## What may be claimed

| Claim | Status |
|---|---|
| The SoC is designed to run the Mesa `pvr` Vulkan driver | Design intent |
| Vulkan conformance | **Not claimed.** As found in December 2026 the open driver is conformant to Vulkan 1.2 on two small configurations only (BXS-4-64, BXM-4-64). The configuration this phone would license has not been tested. |
| OpenGL ES | **Not claimed.** Available through Zink on top of the Vulkan driver in recent Mesa; untested here. |
| Game performance | **No measured figure**: none can exist without the licensed configuration and silicon. A scaled estimate is below, marked SPECULATIVE. |

A graphics API is listed for this phone only after its conformance suite passes on the licensed
configuration on our silicon. If the open driver cannot reach conformance on that configuration
in time, the fallback is the vendor's proprietary driver, at the cost of the long-term-support goal.

## Hypothetical game frame rates — SPECULATIVE

These are not benchmarks: no GPU, chip or phone exists. `model/fps_model.py`
(`verification/results/fps_model.json`, `make fps`) scales published frame rates of real games on
the Pixel 10 Pro XL, whose Tensor G5 GPU (DXT-48-1536, TSMC N3E) has the same 1,536 FLOPs per
clock as rev B's, by the ratio of the two GPUs' sustained throughput. That ratio comes from:

- our GPU's share of the 2.9 W sustained SoC cap (`thermal/README.md`): 1.4–2.1 W, an estimate;
- the reference GPU's peak power, 3.5–6.5 W, inferred from whole-phone and SoC readings during
  games (the weakest input: no source measures it directly);
- how much of its peak the reference keeps under sustained load (60–95%, from stability tests);
- the node: N4P needs 1.08–1.30× N3E's energy for the same work;
- the project's voltage-frequency model (`soc/model/silicon_revb.py`) to turn power into clock.

Each range is sampled 20,000 times (fixed seed); the table gives the 10th, 50th and 90th
percentiles. Rev A follows through the project's rev A → rev B ratio.

Result for the GPU: a sustained 0.54–0.64–0.74 GHz, 0.83–0.98–1.13 TFLOPS FP32, about 0.62–0.76–0.93
of the Pixel 10 Pro XL in its sustained game tests. In 3DMark Wild Life Extreme terms that would be
about 1,550–1,840–2,130: 1.66 times the peak score of a Snapdragon 865, a 2020 flagship (1,106),
but held without throttling.

| Game | Setting | Pixel 10 Pro XL (published) | Rev A (fps) | **Rev B (fps)** |
|---|---|---:|---:|---:|
| Wuthering Waves | Highest | 44 | 18–22–27 | **27–34–41** |
| Wuthering Waves | Medium (assumed 0.5–0.7× the GPU work) | — | 29–37–47 | **44–56–60** |
| Genshin Impact | Highest | 29–40 | 14–17–22 | **21–26–33** |
| Genshin Impact | Medium (assumed) | — | 22–29–38 | **34–44–57** |
| PUBG Mobile | Smooth graphics, Extreme frame rate | 60 (game's cap) | at least 24–30–37 | **at least 37–46–56** |
| Valorant Mobile | High | 60 (game's cap) | at least 24–30–37 | **at least 37–46–56** |

How to read it:

- **Capped games give only a floor.** The Pixel held 60 fps, the cap, with headroom nobody
  published; scaling 60 gives a lower bound, and rev B may well hold the cap. This is not shown.
- **Medium rows rest on an assumption** (medium settings cost 0.5–0.7× the GPU work of highest).
- **The CPU is not modelled.** The big core is about Snapdragon 865 class in single-thread speed
  (`research/01-xiangshan-assessment.md`); heavy open-world games may be held back by it below the
  GPU figure.
- **Drivers decide as much as silicon.** Genshin Impact no longer lists PowerVR GPUs as supported
  ([Android Authority](https://www.androidauthority.com/pixel-10-pro-xl-gaming-benchmarks-3609172/)),
  which affects any phone with this GPU family. Games run only if the driver passes conformance
  (above) and the games accept the GPU.
- **The reference figures disagree**: Genshin Impact at its highest setting is reported at 29 fps
  and at about 40 fps on the same phone by different outlets and software versions.

Reference sources: [Notebookcheck's Tensor G5 gaming test](https://www.notebookcheck.net/Google-Tensor-G5-shows-mixed-results-in-new-Pixel-10-XL-gaming-test.1101321.0.html),
[Android Authority's Pixel 10 Pro XL gaming test](https://www.androidauthority.com/pixel-10-pro-xl-gaming-benchmarks-3609172/),
[UL's Pixel 10 Pro scores](https://benchmarks.ul.com/hardware/phone/Google+Pixel+10+Pro+review),
[UL's Galaxy S20 (Snapdragon 865) scores](https://benchmarks.ul.com/hardware/phone/Samsung+Galaxy+S20+5G+%28SDM865%29+review),
stability: [Notebookcheck](https://www.notebookcheck.net/Google-Pixel-10-Pro-XL-and-Tensor-G5-deliver-class-leading-stability-in-GPU-test.1097994.0.html),
[HotHardware](https://hothardware.com/reviews/pixel-10-series-review?page=2); power readings:
[Nasilemak Tech](https://nasilemaktech.com/google-pixel-10-pro-xl-review-tensor-g5/); node:
[AnandTech on N3E](https://www.anandtech.com/show/17452). The full list with what each supplies is
in `research/07-rev-b-sources.md`.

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
