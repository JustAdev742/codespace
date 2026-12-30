/*
 * strata-cosim: a QEMU device whose registers are served by RTL running in another process.
 *
 * Every guest access to the 256 KB register block is sent over a character device (a UNIX
 * socket) to drivers/cosim/rtl_server.cpp, which holds a Verilator build of
 * soc/rtl/strata_periph.v, applies the access to the RTL's bus and returns the data, the
 * interrupt level and whether the block is still working. While it is working, a timer in
 * guest time keeps handing it clock cycles, so the hardware makes progress while the guest
 * sleeps waiting for its interrupt.
 *
 * This lets an unmodified Linux driver be tested against the actual RTL.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */
#include "qemu/osdep.h"
#include "qemu/error-report.h"
#include "qemu/module.h"
#include "qemu/timer.h"
#include "qapi/error.h"
#include "chardev/char-fe.h"
#include "hw/irq.h"
#include "hw/qdev-properties.h"
#include "hw/qdev-properties-system.h"
#include "hw/sysbus.h"
#include "qom/object.h"

#define TYPE_STRATA_COSIM "strata-cosim"
OBJECT_DECLARE_SIMPLE_TYPE(StrataCosimState, STRATA_COSIM)

enum { COSIM_READ = 1, COSIM_WRITE = 2, COSIM_TICK = 3 };

struct StrataCosimState {
    SysBusDevice parent_obj;
    MemoryRegion iomem;
    CharBackend chr;
    qemu_irq irq;
    QEMUTimer *timer;
    uint32_t cycles_per_tick;
    uint64_t tick_ns;
    uint32_t irq_level;
};

static uint32_t strata_cosim_xfer(StrataCosimState *s, uint32_t op, uint32_t addr, uint32_t data)
{
    uint32_t req[3] = { cpu_to_le32(op), cpu_to_le32(addr), cpu_to_le32(data) };
    uint32_t rsp[2] = { 0, 0 };

    if (qemu_chr_fe_write_all(&s->chr, (const uint8_t *)req, sizeof(req)) != sizeof(req) ||
        qemu_chr_fe_read_all(&s->chr, (uint8_t *)rsp, sizeof(rsp)) != sizeof(rsp)) {
        error_report("strata-cosim: the RTL server is gone");
        exit(1);
    }
    /*
     * Report changes of the line only. QEMU's PLIC model latches "pending" each time a
     * source is raised, even while that interrupt is being serviced, so repeating a level
     * that has not changed would deliver every interrupt twice.
     */
    if ((le32_to_cpu(rsp[1]) & 1) != s->irq_level) {
        s->irq_level = le32_to_cpu(rsp[1]) & 1;
        qemu_set_irq(s->irq, s->irq_level);
    }
    if (le32_to_cpu(rsp[1]) & 2) {          /* still working: keep the clock running */
        timer_mod(s->timer, qemu_clock_get_ns(QEMU_CLOCK_VIRTUAL) + s->tick_ns);
    }
    return le32_to_cpu(rsp[0]);
}

static void strata_cosim_tick(void *opaque)
{
    StrataCosimState *s = opaque;

    strata_cosim_xfer(s, COSIM_TICK, 0, s->cycles_per_tick);
}

static uint64_t strata_cosim_read(void *opaque, hwaddr addr, unsigned size)
{
    return strata_cosim_xfer(opaque, COSIM_READ, addr, 0);
}

static void strata_cosim_write(void *opaque, hwaddr addr, uint64_t val, unsigned size)
{
    strata_cosim_xfer(opaque, COSIM_WRITE, addr, val);
}

static const MemoryRegionOps strata_cosim_ops = {
    .read = strata_cosim_read,
    .write = strata_cosim_write,
    .endianness = DEVICE_LITTLE_ENDIAN,
    .valid = { .min_access_size = 4, .max_access_size = 4 },
    .impl = { .min_access_size = 4, .max_access_size = 4 },
};

static void strata_cosim_realize(DeviceState *dev, Error **errp)
{
    StrataCosimState *s = STRATA_COSIM(dev);

    if (!qemu_chr_fe_backend_connected(&s->chr)) {
        error_setg(errp, "strata-cosim needs a chardev connected to the RTL server");
        return;
    }
    memory_region_init_io(&s->iomem, OBJECT(dev), &strata_cosim_ops, s, TYPE_STRATA_COSIM, 0x40000);
    sysbus_init_mmio(SYS_BUS_DEVICE(dev), &s->iomem);
    sysbus_init_irq(SYS_BUS_DEVICE(dev), &s->irq);
    s->timer = timer_new_ns(QEMU_CLOCK_VIRTUAL, strata_cosim_tick, s);
}

static Property strata_cosim_props[] = {
    DEFINE_PROP_CHR("chardev", StrataCosimState, chr),
    DEFINE_PROP_UINT32("cycles-per-tick", StrataCosimState, cycles_per_tick, 2500),
    DEFINE_PROP_UINT64("tick-ns", StrataCosimState, tick_ns, 100000),      /* 2500 cycles per 100 us = 25 MHz */
    DEFINE_PROP_END_OF_LIST(),
};

static void strata_cosim_class_init(ObjectClass *klass, void *data)
{
    DeviceClass *dc = DEVICE_CLASS(klass);

    dc->realize = strata_cosim_realize;
    device_class_set_props(dc, strata_cosim_props);
}

static const TypeInfo strata_cosim_info = {
    .name = TYPE_STRATA_COSIM,
    .parent = TYPE_SYS_BUS_DEVICE,
    .instance_size = sizeof(StrataCosimState),
    .class_init = strata_cosim_class_init,
};

static void strata_cosim_register_types(void)
{
    type_register_static(&strata_cosim_info);
}
type_init(strata_cosim_register_types)
