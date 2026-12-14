/* Boot ROM entry. M-mode, single hart continues, others park. */
    .section .text.start
    .globl _start
_start:
    csrw  mie, zero
    csrw  mip, zero
    la    t0, trap
    csrw  mtvec, t0
    bnez  a0, secondary         /* only hart 0 verifies and boots */
    la    sp, _stack_top
    la    t0, _bss_start
    la    t1, _bss_end
1:  bgeu  t0, t1, 2f
    sd    zero, 0(t0)
    addi  t0, t0, 8
    j     1b
2:  call  rom_main
park:
    wfi
    j     park
/* Other harts poll the release mailbox; a0 still holds the hart id. */
secondary:
    la    t0, _mailbox
1:  ld    t1, 0(t0)
    bnez  t1, 2f
    li    t2, 4096
3:  addi  t2, t2, -1
    bnez  t2, 3b
    j     1b
2:  ld    a1, 8(t0)
    ld    a2, 16(t0)
    jr    t1
    .align 2
trap:
    call  rom_trap
    j     park
