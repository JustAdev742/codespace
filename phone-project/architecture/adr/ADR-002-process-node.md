# ADR-002: Process node: TSMC N6 for the product, 28 nm MPW for the first test chip

Status: accepted (architecture phase).

**Context.** Reported wafer and mask prices and verified MPW prices are in
`research/04-process-and-silicon-cost.md`.

**Decision.** Product SoC on N6 (~$9.5k wafers, reported): mature, half the wafer price of N4/N3,
all needed PHY IP exists, and it is the "7 nm-class" target XiangShan Kunminghu was designed for.
First silicon is a 28 nm multi-project-wafer test chip of our own blocks (NPU tile, carousel, page
compressor): €10,609 for the first mm² plus €919 per additional 0.1 mm² (Europractice 2026 list,
VERIFIED) — about €93 k for 10 mm² (10,609 + 90 × 919 = 93,319).

**Rejected.** N3/N4: cost doubles while the core's IPC, not the node, bounds performance.
12/16 nm for the product: the only node with shipped Kunminghu V2 silicon, but roughly twice the
energy per operation of N6 (estimate), which the thermal ceiling cannot afford.
