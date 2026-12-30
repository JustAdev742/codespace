/* Entry for bare-metal programs on the XiangShan test bench: stack, trap vector, main. */
    .section .text.start
    .globl _start
_start:
    la   t0, trap
    csrw mtvec, t0
    la   sp, _stack_top
    call main
1:  j    1b

    .align 2
trap:                       /* any trap ends the run as a failure; mcause in the low bits helps debugging */
    li   t0, 0x40600008
    sw   zero, 0(t0)
2:  j    2b
