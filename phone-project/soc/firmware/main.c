/* Firmware for the Strata prototype SoC (PicoRV32 management core).
 *
 * It does what the tier driver in the product kernel will do: load activations
 * into the NPU, point the carousel at the weight tracks in flash, run sweeps at
 * full and at reduced precision, read the results back and check them against
 * values computed independently by the Python golden model, then exercise the
 * read-disturb counters and the scrub handshake. */
#include "strata_regs.h"
#include "vectors.h"

#define REG(a)        (*(volatile unsigned *)(unsigned long)(a))
/* Addresses of the PicoRV32 prototype SoC; the XiangShan test bench (cpu/sim) overrides them with -D. */
#ifndef UART_DATA
#define UART_DATA     0x10000000u
#define UART_STAT     0x10000004u
#define FINISH        0x10000008u
#define CAR           0x20000000u
#define NPU           0x20010000u
#define RESULTS       0x20020000u
#define SYS           0x20030000u
#endif

static void putc_(char c) { while (REG(UART_STAT) & 1) { } REG(UART_DATA) = (unsigned char)c; }
static void puts_(const char *s) { while (*s) putc_(*s++); }
static void putu(unsigned v)
{
    char b[11]; int n = 0;
    do { b[n++] = (char)('0' + v % 10); v /= 10; } while (v);
    while (n) putc_(b[--n]);
}

static void load_activations(void)
{
    for (unsigned l = 0; l < V_LANES; l++)
        for (unsigned c = 0; c < V_CHUNKS; c++)
            for (unsigned w = 0; w < 16; w++) {
                const signed char *a = &v_act[l][c * 64 + w * 4];
                REG(NPU + NPU_ACT_ADDR) = (l << 16) | (c << 8) | w;
                REG(NPU + NPU_ACT_DATA) = (unsigned char)a[0] | (unsigned)(unsigned char)a[1] << 8 |
                                  (unsigned)(unsigned char)a[2] << 16 | (unsigned)(unsigned char)a[3] << 24;
            }
}

/* One weight sweep with the top k magnitude planes. Returns the number of mismatching results. */
static unsigned sweep(unsigned k, const int *expect)
{
    REG(NPU + NPU_TRUNC) = V_NMAG - k;         /* restore the scale of truncated magnitudes */
    REG(NPU + NPU_RESULT_BLOCKS) = 0;                 /* reset result capture */
    REG(CAR + CAR_PLANES) = k;
    REG(CAR + CAR_CTRL) = CAR_CTRL_START;                 /* go */
    while (!(REG(SYS + SYS_IRQ_STATUS) & SYS_IRQ_SWEEP)) { }      /* carousel done and all results stored */
    unsigned bad = 0;
    if (!(REG(CAR + CAR_CTRL) & CAR_STAT_DONE) || REG(NPU + NPU_RESULT_BLOCKS) != V_BLOCKS || (REG(SYS + SYS_STATUS) & 1)) bad++;
    REG(SYS + SYS_IRQ_STATUS) = SYS_IRQ_SWEEP;
    if (REG(SYS + SYS_IRQ_STATUS) & SYS_IRQ_SWEEP) bad++;
    for (unsigned i = 0; i < V_BLOCKS * V_ROWS * V_LANES; i++)
        if ((int)REG(RESULTS + RESULT_WORD(i)) != expect[i]) bad++;
    puts_("sweep with "); putu(k); puts_(" of "); putu(V_NMAG); puts_(" magnitude planes: ");
    putu(V_BLOCKS * V_ROWS * V_LANES - bad); puts_("/"); putu(V_BLOCKS * V_ROWS * V_LANES); puts_(" results match the golden model\n");
    return bad;
}

void main(void)
{
    unsigned bad = 0;
    puts_("Strata prototype SoC: flash tracks -> carousel -> Lamina NPU\n");
    unsigned caps = REG(SYS + SYS_CAPS);
    if (REG(SYS + SYS_ID) != SYS_ID_VALUE || SYS_CAPS_ROWS(caps) != V_ROWS || SYS_CAPS_LANES(caps) != V_LANES ||
        SYS_CAPS_TRACKS(caps) != V_NMAG + 1 || SYS_CAPS_ACT_CHUNKS(caps) < V_CHUNKS) bad++;
    load_activations();
    REG(CAR + CAR_CHUNKS) = V_CHUNKS;
    REG(CAR + CAR_BLOCKS) = V_BLOCKS;
    REG(CAR + CAR_PAGES) = V_PAGES;
    REG(CAR + CAR_BUDGET) = 2 * V_PAGES + 1;     /* read-disturb budget: scrub is due during the third sweep */
    for (unsigned t = 0; t <= V_NMAG; t++) REG(CAR + CAR_TRACK_BASE(t)) = V_BASE0 + t;

    bad += sweep(V_NMAG, v_expect_full);
    bad += sweep(V_NMAG - 1, v_expect_trunc);
    bad += sweep(V_NMAG, v_expect_full);

    /* tracks 0..NMAG-1 were read in all three sweeps, the lowest plane only in two */
    puts_("flash page reads per track:");
    for (unsigned t = 0; t <= V_NMAG; t++) {
        unsigned r = REG(CAR + CAR_TRACK_READS(t)), want = (t == V_NMAG ? 2u : 3u) * V_PAGES;
        putc_(' '); putu(r);
        if (r != want) bad++;
    }
    unsigned req = REG(CAR + CAR_SCRUB), want_req = (1u << V_NMAG) - 1;
    puts_("\nscrub requested for tracks (bitmask): "); putu(req); puts_("\n");
    if (req != want_req) bad++;
    REG(CAR + CAR_SCRUB) = req;                /* firmware would rewrite those extents here */
    if (REG(CAR + CAR_SCRUB) != 0 || REG(CAR + CAR_TRACK_READS(0)) != 0) bad++;
    puts_("plane word-sets consumed by the NPU: "); putu(REG(NPU + NPU_PLANE_WORDS)); puts_("\n");
    puts_(bad ? "PROTOTYPE FAIL\n" : "PROTOTYPE PASS\n");
    REG(FINISH) = bad ? 0 : 1;
    for (;;) { }
}
