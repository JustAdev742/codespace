/* Platform constants. PLATFORM_QEMU_VIRT is the development target (QEMU's
 * RISC-V `virt` machine); the Strata S1 values are in
 * architecture/soc-architecture.md and differ only in these numbers. */
#ifndef STRATA_PLATFORM_H
#define STRATA_PLATFORM_H
#define UART_BASE        0x10000000UL   /* ns16550 */
#define TEST_FINISHER    0x00100000UL   /* QEMU sifive_test: write 0x5555 = pass, (code << 16) | 0x3333 = fail */
#ifndef IMAGE_SLOT_ADDR
#define IMAGE_SLOT_ADDR  0x80200000UL   /* where the signed image is presented to the ROM */
#endif
#ifndef IMAGE_SLOT_MAX
#define IMAGE_SLOT_MAX   0x00200000UL   /* 2 MB */
#endif
#ifndef LOAD_WINDOW_LO
#define LOAD_WINDOW_LO   0x80400000UL   /* payloads may only be placed and entered here */
#endif
#ifndef LOAD_WINDOW_HI
#define LOAD_WINDOW_HI   0x88000000UL
#endif
/* The same verifier builds as the mask ROM ("ROM") and as the second-stage loader ("SBL"); only these numbers differ. */
#ifndef STAGE_TAG
#define STAGE_TAG "ROM"
#endif
/* Secondary harts wait in the ROM until the boot hart publishes {entry, a1, a2} here (entry written last).
 * On silicon they are held in reset by the power-domain controller instead; this is the emulator equivalent. */
#define SECONDARY_MAILBOX 0x80100000UL
#define MAX_SIG_LEN      16384u
/* Anti-rollback floor. On silicon this and the root-key hash are OTP fuses. */
#ifndef MIN_IMAGE_VERSION
#define MIN_IMAGE_VERSION 3u
#endif
#endif
