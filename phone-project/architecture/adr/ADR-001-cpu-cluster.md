# ADR-001: CPU cluster: 2× Kunminghu V2 + 6× Nanhu V5

Status: accepted (architecture phase).

**Context.** XiangShan offers three usable generations (`research/01-xiangshan-assessment.md`). The
phone can dissipate 2.9 W of SoC power indefinitely (`thermal/results/thermal.json`).

**Options.**

| Option | For | Against |
|---|---|---|
| Kunminghu V3 big cores | Highest IPC (8-wide) | Upstream calls the branch unstable; no silicon; heavier to close timing |
| **Kunminghu V2 big cores** | Recommended by upstream for downstream use; RVA23; third-party silicon exists (12 nm) | A generation behind V3 in IPC |
| Nanhu V5 only | Small, taped out, simple | Single-thread performance too low for a phone UI and games |
| 4 big + 4 efficiency | Higher burst multi-thread | Four 6-wide cores cannot run together inside 2.9 W; area and leakage for nothing |
| **2 big + 6 efficiency** | Matches the sustained power ceiling; efficiency cores carry background and vector work | Burst multi-thread below 4+4 designs |

**Decision.** 2× Kunminghu V2 + 6× Nanhu V5.

**Consequences and open work.** Nanhu V5 must expose the same RVA23 profile as Kunminghu V2
(vector, hypervisor and AIA support need checking and, where missing, back-porting), otherwise
Linux must treat the clusters as ISA-asymmetric. Frequency on N6 is a target with no silicon
evidence. Evidence that the foundation builds: `verification/results/xiangshan-elaboration.md`.
