# ADR-005: Memory: 8 GB LPDDR5X plus tiers instead of 16–24 GB

Status: accepted (architecture phase).

**Context.** DRAM is $10/GB at reported contract prices and $27/GB at verified spot; NAND die is
$0.157/GB. An 8 B-parameter model at 4 bits needs 4.25 GB.

**Decision.** 8 GB LPDDR5X (Tier D), software page compression (Tier C), and the wide NAND weight
tier (Tier W). Details and all measurements: `memory/strata-architecture.md`.

**Trade.** Weight sweeps are 0.42× as fast as from DRAM with 8 channels (model output), in
exchange for roughly $39 of memory per 8 B model at contract prices ($111 at spot).

**Risk.** Read disturb in SLC-mode 3D NAND is uncharacterised; see the memory document, section 6.
**Fallback.** If the tier proves impractical the same board accepts a 12 or 16 GB LPDDR5X package
and the NPU runs from DRAM; the carousel and plane format are unchanged.
