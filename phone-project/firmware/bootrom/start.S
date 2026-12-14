/* Boot ROM entry. M-mode, single hart continues, others park. */
    .section .text.start
    .globl _start
_start:
    csrw  mie, zero
    csrw  mip, zero
    la    t0, trap
    csrw  mtvec, t0
    bnez  a0, park              /* only hart 0 boots */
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
    .align 2
trap:
    call  rom_trap
    j     park
