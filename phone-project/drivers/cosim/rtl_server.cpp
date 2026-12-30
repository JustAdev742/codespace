// SPDX-License-Identifier: (GPL-2.0 OR MIT)
// RTL server for the strata-cosim QEMU device: a Verilator build of the weight-path
// peripheral, driven over a UNIX socket.
//
//   request  { u32 op, addr, data }   op 1 = read, 2 = write, 3 = run `data` clock cycles
//   reply    { u32 data, flags }      flags bit 0 = interrupt line, bit 1 = still working
//
// A read or write is applied to the RTL's own bus (req held until ready) and costs the
// clock cycles that takes. Run it in the directory that holds flash.hex.
#include "Vcosim_top.h"
#include "verilated.h"
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static Vcosim_top *top;
static uint64_t cycles, reads, writes, tick_requests, irq_rises;
static bool last_irq;

static void clock_once()
{
    top->clk = 0; top->eval();
    top->clk = 1; top->eval();
    cycles++;
    if (top->irq && !last_irq) irq_rises++;
    last_irq = top->irq;
}

static uint32_t bus(bool we, uint32_t addr, uint32_t data)
{
    top->req = 1; top->we = we; top->addr = addr & 0x3ffff; top->wdata = data;
    int guard = 0;
    do { clock_once(); } while (!top->ready && ++guard < 64);
    if (!top->ready) { fprintf(stderr, "rtl_server: bus access at %#x never completed\n", addr); exit(2); }
    uint32_t r = top->rdata;
    top->req = 0; top->we = 0;
    clock_once();
    return r;
}

static bool read_all(int fd, void *p, size_t n)
{
    char *c = static_cast<char *>(p);
    while (n) {
        ssize_t k = read(fd, c, n);
        if (k <= 0) return false;
        c += k; n -= static_cast<size_t>(k);
    }
    return true;
}

int main(int argc, char **argv)
{
    if (argc < 2) { fprintf(stderr, "usage: rtl_server <socket path>\n"); return 1; }
    Verilated::commandArgs(argc, argv);
    top = new Vcosim_top;
    top->rst_n = 0; top->req = 0; top->we = 0; top->addr = 0; top->wdata = 0;
    for (int i = 0; i < 8; i++) clock_once();
    top->rst_n = 1;
    for (int i = 0; i < 8; i++) clock_once();

    int ls = socket(AF_UNIX, SOCK_STREAM, 0);
    sockaddr_un sa{};
    sa.sun_family = AF_UNIX;
    strncpy(sa.sun_path, argv[1], sizeof sa.sun_path - 1);
    unlink(argv[1]);
    if (bind(ls, reinterpret_cast<sockaddr *>(&sa), sizeof sa) || listen(ls, 1)) { perror("rtl_server: bind"); return 1; }
    fprintf(stderr, "rtl_server: listening on %s\n", argv[1]);
    int fd = accept(ls, nullptr, nullptr);
    if (fd < 0) { perror("rtl_server: accept"); return 1; }

    uint32_t req[3], rsp[2];
    while (read_all(fd, req, sizeof req)) {
        rsp[0] = 0;
        if (req[0] == 1) { rsp[0] = bus(false, req[1], 0); reads++; }
        else if (req[0] == 2) { bus(true, req[1], req[2]); writes++; }
        else if (req[0] == 3) { tick_requests++; for (uint32_t i = 0; i < req[2] && top->running; i++) clock_once(); }
        rsp[1] = (top->irq ? 1u : 0u) | (top->running ? 2u : 0u);
        if (write(fd, rsp, sizeof rsp) != static_cast<ssize_t>(sizeof rsp)) break;
    }
    // One line of statistics for the test report.
    printf("{\"rtl_clock_cycles\": %llu, \"register_reads\": %llu, \"register_writes\": %llu, "
           "\"clock_grants\": %llu, \"interrupt_assertions\": %llu}\n",
           (unsigned long long)cycles, (unsigned long long)reads, (unsigned long long)writes,
           (unsigned long long)tick_requests, (unsigned long long)irq_rises);
    top->final();
    delete top;
    unlink(argv[1]);
    return 0;
}
