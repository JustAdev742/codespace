# ADR-004: NPU: bit-plane streaming engine with lanes

Status: accepted (architecture phase).

**Context.** LLM decode reads every weight once per token; throughput is bounded by weight
bandwidth, not arithmetic (`memory/model/tier_model.py`).

**Decision.** Lamina: sign-magnitude bit-planes streamed from Tier W into a select-and-add array.
Rows are sized to the flash rate (8 rows at 400 MHz match 19.2 GB/s); spare silicon goes to lanes
(32), because a lane costs at most ~14,800 gate equivalents per row and turns one weight sweep into
work for another activation vector. Everything that is not weight × activation (attention between
activations, normalisation, sampling) runs on the efficiency cores' RVV units.

**Status.** RTL verified in two simulators with mutation checks; synthesised to a gate count.
Not placed and routed, no power measurement.

**Optimisation done after the first synthesis.** The add unit originally built separate positive
and negative trees (21,050 gate equivalents). It is now one balanced tree with conditional inversion
and a population-count correction: 5,735 gate equivalents, 73% smaller, checked against the original
form on 20,532 vectors in two simulators and 200,532 in one (`npu/tb/tb_dot64_equiv.v`).

**Rejected by measurement.** Zero-word skipping (0.00% of plane words are zero); on-the-fly weight
decompression (weights compress by only 10%).
