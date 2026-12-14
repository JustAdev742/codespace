# ADR-004: NPU: bit-plane streaming engine with lanes

Status: accepted (architecture phase).

**Context.** LLM decode reads every weight once per token; throughput is bounded by weight
bandwidth, not arithmetic (`memory/model/tier_model.py`).

**Decision.** Lamina: sign-magnitude bit-planes streamed from Tier W into a select-and-add array.
Rows are sized to the flash rate (8 rows at 400 MHz match 19.2 GB/s); spare silicon goes to lanes
(32), because a lane costs at most ~44,000 gate equivalents per row and turns one weight sweep into
work for another activation vector. Everything that is not weight × activation (attention between
activations, normalisation, sampling) runs on the efficiency cores' RVV units.

**Status.** RTL verified in two simulators with mutation checks; synthesised to a gate count.
Not placed and routed, no power measurement.

**Known optimisation not yet done.** The add unit builds separate positive and negative trees; a
single tree with conditional inversion and a population-count correction should roughly halve it.

**Rejected by measurement.** Zero-word skipping (0.00% of plane words are zero); on-the-fly weight
decompression (weights compress by only 10%).
