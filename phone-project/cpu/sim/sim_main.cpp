// Verilator harness for xs_tb: clock, reset, console and end-of-run reporting.
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "Vxs_tb.h"
#include "verilated.h"

int main(int argc, char** argv) {
    VerilatedContext ctx;
    ctx.commandArgs(argc, argv);
    unsigned long long max_cycles = 3000000ULL, heartbeat = 0;
    for (int i = 1; i < argc; i++) {
        if (!strncmp(argv[i], "+max-cycles=", 12)) max_cycles = strtoull(argv[i] + 12, nullptr, 10);
        if (!strncmp(argv[i], "+heartbeat=", 11)) heartbeat = strtoull(argv[i] + 11, nullptr, 10);
    }
    Vxs_tb top{&ctx};
    top.rst = 1;
    top.clk = 0;
    unsigned long long cycle = 0;
    bool ended = false;
    for (; cycle < max_cycles && !ctx.gotFinish(); cycle++) {
        top.rst = cycle < 200;
        top.clk = 0; top.eval();
        top.clk = 1; top.eval();
        if (top.con_valid) { putchar(top.con_char); fflush(stdout); }
        if (top.done) { ended = true; break; }
        if (top.critical_error) { printf("\ncore reported a critical error\n"); break; }
        if (heartbeat && cycle % heartbeat == 0) fprintf(stderr, "[cycle %llu]\n", cycle);
    }
    top.final();
    printf("TB_RESULT %s cycles=%llu\n", ended && top.pass ? "PASS" : (ended ? "FAIL firmware reported failure" : "FAIL no end of run"), cycle);
    return ended && top.pass ? 0 : 1;
}
