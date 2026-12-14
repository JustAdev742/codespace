# ADR-003: GPU: licensed IP with an open driver; no API claim before conformance

Status: accepted (architecture phase).

**Context.** `research/05-gpu-ip-and-software-ecosystem.md`. No open-source GPU core approaches
phone-class performance. Imagination's PowerVR Rogue/B-series has an open Mesa Vulkan driver
(`pvr`) and has been integrated with RISC-V SoCs.

**Decision.** License a PowerVR B-series-class GPU and build on the open Mesa `pvr` driver.

**Rule.** Strata One claims support for a graphics API only after the conformance suite passes on
our configuration. Today the Mesa driver is conformant to Vulkan 1.2 only on specific cores; our
configuration has not been tested, so **no Vulkan or OpenGL ES conformance is claimed**.

**Rejected.** Designing a GPU (hundreds of engineer-years plus a driver stack); open GPU cores
(orders of magnitude too slow or incomplete).
