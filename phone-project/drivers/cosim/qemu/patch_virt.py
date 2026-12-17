#!/usr/bin/env python3
"""Add the strata-cosim device to an unpacked QEMU 9.2 source tree.

Three edits, all conditional on a chardev named "strata" being given on the command
line, so the machine is unchanged without it:
  hw/misc/strata_cosim.c       the device (copied from this directory)
  hw/misc/meson.build          build it
  hw/riscv/virt.c              map it at 0x1800_0000, wire it to interrupt 40, describe it
                               in the device tree as "strata,weight-path-proto"
"""
import shutil
import sys
from pathlib import Path

q = Path(sys.argv[1])
here = Path(__file__).resolve().parent
shutil.copy(here / "strata_cosim.c", q / "hw/misc/strata_cosim.c")

m = q / "hw/misc/meson.build"
s = m.read_text()
if "strata_cosim.c" not in s:
    m.write_text(s + "\nsystem_ss.add(when: 'CONFIG_RISCV_VIRT', if_true: files('strata_cosim.c'))\n")

v = q / "hw/riscv/virt.c"
s = v.read_text()
if "strata-cosim" not in s:
    fdt = '''static void create_fdt_strata(RISCVVirtState *s, uint32_t irq_mmio_phandle)
{
    MachineState *ms = MACHINE(s);
    const char *name = "/soc/weight-path@18000000";

    if (!qemu_chr_find("strata")) {
        return;
    }
    qemu_fdt_add_subnode(ms->fdt, name);
    qemu_fdt_setprop_string(ms->fdt, name, "compatible", "strata,weight-path-proto");
    qemu_fdt_setprop_cells(ms->fdt, name, "reg", 0x0, 0x18000000, 0x0, 0x40000);
    qemu_fdt_setprop_cell(ms->fdt, name, "interrupt-parent", irq_mmio_phandle);
    if (s->aia_type == VIRT_AIA_TYPE_NONE) {
        qemu_fdt_setprop_cell(ms->fdt, name, "interrupts", 40);
    } else {
        qemu_fdt_setprop_cells(ms->fdt, name, "interrupts", 40, 0x4);
    }
}

static void create_fdt_rtc('''
    assert s.count("static void create_fdt_rtc(") == 1
    s = s.replace("static void create_fdt_rtc(", fdt, 1)
    call = "    create_fdt_rtc(s, virt_memmap, irq_mmio_phandle);\n"
    assert s.count(call) == 1
    s = s.replace(call, call + "    create_fdt_strata(s, irq_mmio_phandle);\n", 1)
    anchor = "    serial_mm_init(system_memory, memmap[VIRT_UART0].base,"
    assert s.count(anchor) == 1
    dev = '''    if (qemu_chr_find("strata")) {
        DeviceState *cosim = qdev_new("strata-cosim");

        qdev_prop_set_chr(cosim, "chardev", qemu_chr_find("strata"));
        sysbus_realize_and_unref(SYS_BUS_DEVICE(cosim), &error_fatal);
        sysbus_mmio_map(SYS_BUS_DEVICE(cosim), 0, 0x18000000);
        sysbus_connect_irq(SYS_BUS_DEVICE(cosim), 0, qdev_get_gpio_in(mmio_irqchip, 40));
    }

'''
    s = s.replace(anchor, dev + anchor, 1)
    if '#include "hw/qdev-properties-system.h"' not in s:
        s = s.replace('#include "hw/qdev-properties.h"\n', '#include "hw/qdev-properties.h"\n#include "hw/qdev-properties-system.h"\n', 1)
    v.write_text(s)
print("patched", q)
