# ADR-006: Storage: host-managed raw NAND instead of UFS

Status: accepted (architecture phase).

**Decision.** The eight NAND dies of Tier W also provide user storage (TLC mode) under a
host-managed flash translation layer; there is no UFS device.

**For.** One set of dies does both jobs; no UFS controller or M-PHY; the weight tier needs raw
access anyway. Apple's integration of the storage controller into its SoCs shows the approach is
viable at volume (prior art, not ours).

**Against.** We must write, validate and maintain a flash translation layer, LDPC pipeline and
power-loss protection — work a UFS vendor normally does. This is a multi-year software and
qualification effort and is only specified here. **Fallback:** the board keeps a UFS footprint
option on the daughter connector for early builds.
