# ADR-007: Secure boot: hash-based signatures (LMS/HSS, RFC 8554)

Status: accepted (architecture phase).

**Decision.** The mask ROM verifies the next stage with HSS/LMS over SHA-256.

**For.** Security rests only on the hash function, so the root of trust is not weakened by a
future quantum computer; the verifier is 4.6 KB of code and a few thousand hash compressions;
RVA23's `zknh` instructions accelerate SHA-256; NIST SP 800-208 approves the scheme for firmware.

**Against.** Signing is stateful: an index must never be reused. Acceptable for a root key held
in a hardware security module in a controlled signing service; not acceptable for casual keys.
Signatures are 1.3–2.6 KB.

**Evidence.** `verification/results/secure_boot.json`: RFC 8554 test vectors pass in the Python
reference and in the ROM's C code; the ROM boots a signed image in QEMU and refuses seven kinds of
bad image before running any payload code. `verification/results/linux_boot.json`: the two-stage
chain (ROM, second-stage loader, one signed image holding OpenSBI, device tree, kernel and initial RAM
disk) boots Linux 6.17 on 8 harts in QEMU and refuses a kernel with one flipped bit.

**Rejected.** RSA/ECDSA (not quantum-safe, larger verifiers); ML-DSA (larger verifier and keys;
reasonable as a second signature later).
