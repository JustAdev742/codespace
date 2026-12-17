/* First instructions of the signed Linux boot image. Entered by the second-stage loader in M-mode on hart 0.
 * Hands hart 0 and then the waiting secondary harts to OpenSBI (fw_dynamic), which starts the kernel in S-mode.
 * Every address below is inside the image, so everything these registers point at is covered by the signature. */
    .section .text.start
    .globl _start
_start:
    li    a0, 0
    li    a1, DTB_ADDR
    la    a2, dyn_info
    li    t0, OPENSBI_ADDR
    li    t1, MAILBOX_ADDR          /* release the secondary harts: {entry, a1, a2}, entry last */
    sd    a1, 8(t1)
    sd    a2, 16(t1)
    sd    t0, 0(t1)
    jr    t0
    .align 3
dyn_info:                           /* struct fw_dynamic_info */
    .quad 0x4942534f                /* magic "OSBI" */
    .quad 2                         /* version */
    .quad KERNEL_ADDR               /* next stage */
    .quad 1                         /* next mode: S */
    .quad 0                         /* options */
    .quad 0                         /* boot hart */
