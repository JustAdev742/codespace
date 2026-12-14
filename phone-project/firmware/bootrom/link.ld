/* Boot ROM link map for QEMU virt: the "ROM" sits at the reset target, its
 * stack and scratch data just above. On silicon .text/.rodata are mask ROM. */
OUTPUT_ARCH(riscv)
ENTRY(_start)
SECTIONS
{
    _origin = DEFINED(_base) ? _base : 0x80000000;      /* the second-stage build passes --defsym=_base */
    . = _origin;
    .text   : { *(.text.start) *(.text .text.*) }
    .rodata : { *(.rodata .rodata.* .srodata .srodata.*) }
    . = ALIGN(16);
    .data   : { *(.data .data.* .sdata .sdata.*) }
    . = ALIGN(16);
    _bss_start = .;
    .bss    : { *(.bss .bss.* .sbss .sbss.* COMMON) }
    . = ALIGN(16);
    _bss_end = .;
    . = _origin + 0x100000;
    _stack_top = .;
    _mailbox = .;                                       /* SECONDARY_MAILBOX in platform.h */
}
