/* Firmware for the Strata prototype SoC (PicoRV32 management core).
 *
 * It does what the tier driver in the product kernel will do: load activations
 * into the NPU, point the carousel at the weight tracks in flash, run sweeps at
 * full and at reduced precision, read the results back and check them against
 * values computed independently by the Python golden model, then exercise the
 * read-disturb counters and the scrub handshake. It then makes sweeps that cannot
 * finish and aborts them, as the driver does on a timeout, and checks that the block
 * comes back idle and that the next sweep is exact. Built with the rev B ternary path
 * (V_TERNARY), it then runs ternary sweeps: packed base-3 weights striped across the
 * tracks, FP16 group scales loaded into the scale stage's two banks and refilled while
 * a sweep of more than two row blocks runs, FP32 results compared bit for bit with the
 * golden model.
 *
 * No wait is unbounded: a condition that has not come after POLLS_MAX polls counts as a
 * failure, and a sweep that has not finished by then is aborted. */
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

/* Polls allowed for anything the hardware should do by itself. The longest wait of a good run is printed
 * at the end, so the margin is on record; a platform that polls faster can raise the limit with -D. */
#ifndef POLLS_MAX
#define POLLS_MAX     2000u
#endif
static unsigned polls_peak;

/* Poll until (REG(a) & mask) == want. 0 when it came, 1 when it did not within POLLS_MAX polls. */
static unsigned wait_for(unsigned a, unsigned mask, unsigned want)
{
    for (unsigned n = 0; n < POLLS_MAX; n++)
        if ((REG(a) & mask) == want) { if (n > polls_peak) polls_peak = n; return 0; }
    return 1;
}

/* Poll until the counter at a has reached at least `least`. */
static unsigned wait_min(unsigned a, unsigned least)
{
    for (unsigned n = 0; n < POLLS_MAX; n++)
        if (REG(a) >= least) { if (n > polls_peak) polls_peak = n; return 0; }
    return 1;
}

/* After an abort: wait until the block says it is over, then count what is not as an idle block should be. */
static unsigned idle_after_abort(void)
{
    unsigned bad = wait_for(SYS + SYS_STATUS, SYS_STATUS_ABORTING | SYS_STATUS_RUNNING, 0);
    if (REG(CAR + CAR_CTRL) & (CAR_STAT_BUSY | CAR_STAT_DONE)) bad++;
    if (REG(SYS + SYS_IRQ_STATUS) & (SYS_IRQ_SWEEP | SYS_IRQ_BANK)) bad++;
    if (REG(NPU + NPU_RESULT_BLOCKS) != 0) bad++;
    return bad;
}

static unsigned abort_sweep(void)
{
    REG(SYS + SYS_CTRL) = SYS_CTRL_ABORT;
    return idle_after_abort();
}

/* Wait for the sweep-complete event and clear it. A sweep that does not finish is aborted and counts as a failure. */
static unsigned wait_sweep(void)
{
    if (wait_for(SYS + SYS_IRQ_STATUS, SYS_IRQ_SWEEP, SYS_IRQ_SWEEP)) { abort_sweep(); return 1; }
    REG(SYS + SYS_IRQ_STATUS) = SYS_IRQ_SWEEP;
    return 0;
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

#ifdef V_TERNARY
/* Activations for the ternary sweeps come from this generator (xorshift32, top byte as
 * int8); soc/run_proto.py runs the same one for the expected results. */
static unsigned rs = V_T_SEED;
static unsigned rnd8(void) { rs ^= rs << 13; rs ^= rs >> 17; rs ^= rs << 5; return rs >> 24; }

static void load_ternary_activations(void)
{
    for (unsigned l = 0; l < V_LANES; l++)
        for (unsigned c = 0; c < V_T_CHUNKS; c++)
            for (unsigned w = 0; w < 16; w++) {
                unsigned v = rnd8();
                v |= rnd8() << 8; v |= rnd8() << 16; v |= rnd8() << 24;
                REG(NPU + NPU_ACT_ADDR) = (l << 16) | (c << 8) | w;
                REG(NPU + NPU_ACT_DATA) = v;
            }
}

/* Load the scales of global row block blk into bank `bank` and publish it. */
static unsigned load_scales(unsigned blk, unsigned bank)
{
    unsigned bad = 0;
    if (NPU_SCALE_BUSY(REG(NPU + NPU_SCALE_STATUS)) & (1u << bank)) bad++;     /* the bank must be free */
    for (unsigned g = 0; g < V_T_NGROUPS; g++) {
        for (unsigned k = 0; k < (V_ROWS * 16 + 31) / 32; k++) {
            unsigned r = blk * V_ROWS + 2 * k, w = v_t_scales[r][g];
            if (2 * k + 1 < V_ROWS) w |= (unsigned)v_t_scales[r + 1][g] << 16;
            REG(NPU + NPU_SCALE_DATA(k)) = w;
        }
        REG(NPU + NPU_SCALE_CMD) = NPU_SCALE_BANK(bank) | g;
    }
    REG(NPU + NPU_SCALE_CMD) = NPU_SCALE_PUBLISH | NPU_SCALE_BANK(bank);
    return bad;
}

static void program_ternary_sweep(unsigned s)
{
    REG(NPU + NPU_TRIT_BLOCKS) = v_t_sweep_blocks[s];
    REG(CAR + CAR_CHUNKS) = v_t_sweep_beats[s];
    REG(CAR + CAR_PAGES) = v_t_sweep_pages[s];
    for (unsigned t = 0; t <= V_NMAG; t++) REG(CAR + CAR_TRACK_BASE(t)) = v_t_sweep_base[s];
    REG(NPU + NPU_RESULT_BLOCKS) = 0;
}

/* Scale bank `bank` is wanted for a later row block: wait until the block that is using it has left the scale
 * stage. Clear the event, then look, then wait for the event, so that it cannot slip between the two. */
static unsigned wait_bank(unsigned bank)
{
    for (;;) {
        REG(SYS + SYS_IRQ_STATUS) = SYS_IRQ_BANK;
        if (!(NPU_SCALE_BUSY(REG(NPU + NPU_SCALE_STATUS)) & (1u << bank))) return 0;
        if (wait_for(SYS + SYS_IRQ_STATUS, SYS_IRQ_BANK, SYS_IRQ_BANK)) return 1;
    }
}

/* A ternary sweep that software stops feeding. Only the first row block gets scales. With more row blocks in
 * the sweep, the stream must stop in front of the second one (the row-block gate) and stay there, with nothing
 * computed from scales that were never loaded; a one-block sweep is aborted in mid-stream instead. After the
 * abort the scale banks must be empty and the bank order must begin again at bank 0: the sweeps that follow
 * depend on both. */
static unsigned ternary_abort(void)
{
    unsigned bad = load_scales(0, 0), held = v_t_sweep_blocks[0] > 1, pw;
    program_ternary_sweep(0);
    pw = REG(NPU + NPU_PLANE_WORDS);
    REG(CAR + CAR_CTRL) = CAR_CTRL_START;
    if (held) {
        bad += wait_min(NPU + NPU_RESULT_BLOCKS, 1);
        for (unsigned n = 0; n < 50; n++)
            if (REG(NPU + NPU_RESULT_BLOCKS) != 1 || !(REG(SYS + SYS_STATUS) & SYS_STATUS_RUNNING)) bad++;
        if (REG(NPU + NPU_SCALE_STATUS) != 0) bad++;
    } else {
        bad += wait_min(NPU + NPU_PLANE_WORDS, pw + 1);
    }
    bad += abort_sweep();
    if (REG(NPU + NPU_SCALE_STATUS) != 0 || REG(NPU + NPU_TRIT_BAD_BYTES) != 0) bad++;
    puts_(held ? "ternary sweep held at a row block without scales, then aborted: scale banks empty\n"
               : "ternary sweep aborted in mid-stream: scale banks empty\n");
    return bad;
}

static unsigned ternary(void)
{
    unsigned bad = 0, bank = 0, caps2 = REG(SYS + SYS_CAPS2);       /* bank: the one the next row block takes */
    if (!(caps2 & SYS_CAPS2_TERNARY) || !(caps2 & SYS_CAPS2_BLOCK_GATE)) return 1;
    REG(NPU + NPU_TRUNC) = 0;
    REG(NPU + NPU_MODE) = NPU_MODE_TERNARY;
    REG(NPU + NPU_GROUP_CHUNKS) = V_T_GROUP;
    REG(NPU + NPU_TRIT_CHUNKS) = V_T_CHUNKS;
    REG(NPU + NPU_SCALE_NGROUPS) = V_T_NGROUPS - 1;
    REG(CAR + CAR_PLANES) = V_NMAG;                /* every track carries a share of the packed stream */
    REG(CAR + CAR_BLOCKS) = 1;
    REG(CAR + CAR_BUDGET) = 0xffffffffu;
    for (unsigned p = 0; p < V_T_PASSES; p++) {
        unsigned ok = 0, blk = 0;
        load_ternary_activations();
        if (p == 0) bad += ternary_abort();
        for (unsigned s = 0; s < V_T_SWEEPS; s++) {
            unsigned nb = v_t_sweep_blocks[s], fed = nb < 2 ? nb : 2, pw;
            /* Starts written while a sweep runs must change nothing. The first sweep is given a burst of them:
             * in mid-stream when it has more row blocks than scale banks (it cannot end before the third block's
             * scales are loaded, below), and otherwise held in front of its first block, whose scales then come
             * after the start: a sweep that short could end inside the burst, and a start after the end is a new sweep. */
            unsigned burst = (p == 0 && s == 0), held = burst && nb <= 2;
            if (!held) for (unsigned b = 0; b < fed; b++) bad += load_scales(blk + b, (bank + b) & 1u);
            program_ternary_sweep(s);
            pw = REG(NPU + NPU_PLANE_WORDS);
            REG(CAR + CAR_CTRL) = CAR_CTRL_START;
            if (burst) {
                if (!held) bad += wait_min(NPU + NPU_PLANE_WORDS, pw + 1);
                for (unsigned n = 0; n < 12; n++) REG(CAR + CAR_CTRL) = CAR_CTRL_START;
                if (held) {
                    if (REG(NPU + NPU_PLANE_WORDS) != pw || !(REG(SYS + SYS_STATUS) & SYS_STATUS_RUNNING)) bad++;
                    for (unsigned b = 0; b < fed; b++) bad += load_scales(blk + b, (bank + b) & 1u);
                }
            }
            /* More row blocks than scale banks: refill the bank that the block two back has finished with.
             * The first pass is late on purpose: it waits until the stream has stopped in front of the block
             * and checks that it stays there. Later passes refill as soon as the bank is free. */
            for (unsigned b = fed; b < nb; b++) {
                if (p == 0) {
                    bad += wait_min(NPU + NPU_RESULT_BLOCKS, b);
                    for (unsigned n = 0; n < 20; n++) if (REG(NPU + NPU_RESULT_BLOCKS) != b) bad++;
                } else {
                    bad += wait_bank((bank + b) & 1u);
                }
                bad += load_scales(blk + b, (bank + b) & 1u);
            }
            bad += wait_sweep();
            if (REG(NPU + NPU_RESULT_BLOCKS) != nb) bad++;
            for (unsigned i = 0; i < nb * V_ROWS * V_LANES; i++) {
                if (REG(RESULTS + RESULT_WORD(i)) == v_t_expect[p][blk * V_ROWS * V_LANES + i]) ok++;
                else bad++;
            }
            blk += nb;
            bank = (bank + nb) & 1u;
        }
        puts_("ternary pass "); putu(p + 1); puts_(": "); putu(ok); puts_("/"); putu(V_T_ROWS * V_LANES);
        puts_(" FP32 results equal the golden model bit for bit\n");
    }
    unsigned st = REG(NPU + NPU_SCALE_STATUS);
    puts_("scale stage errors: "); putu(NPU_SCALE_ERR(st)); puts_(", banks in use: "); putu(NPU_SCALE_BUSY(st));
    puts_(", bad trit bytes: "); putu(REG(NPU + NPU_TRIT_BAD_BYTES)); puts_("\n");
    if (st != 0 || REG(NPU + NPU_TRIT_BAD_BYTES) != 0) bad++;
    REG(NPU + NPU_MODE) = 0;
    return bad;
}
#endif

/* One weight sweep with the top k magnitude planes. Returns the number of mismatching results. */
static unsigned sweep(unsigned k, const int *expect)
{
    REG(NPU + NPU_TRUNC) = V_NMAG - k;         /* restore the scale of truncated magnitudes */
    REG(NPU + NPU_RESULT_BLOCKS) = 0;                 /* reset result capture */
    REG(CAR + CAR_PLANES) = k;
    REG(CAR + CAR_CTRL) = CAR_CTRL_START;                 /* go */
    if (wait_for(SYS + SYS_IRQ_STATUS, SYS_IRQ_SWEEP, SYS_IRQ_SWEEP)) {      /* carousel done and all results stored */
        abort_sweep();
        puts_("sweep did not finish\n");
        return 1;
    }
    unsigned bad = 0;
    if (!(REG(CAR + CAR_CTRL) & CAR_STAT_DONE) || REG(NPU + NPU_RESULT_BLOCKS) != V_BLOCKS ||
        (REG(SYS + SYS_STATUS) & SYS_STATUS_RUNNING)) bad++;
    REG(SYS + SYS_IRQ_STATUS) = SYS_IRQ_SWEEP;
    if (REG(SYS + SYS_IRQ_STATUS) & SYS_IRQ_SWEEP) bad++;
    for (unsigned i = 0; i < V_BLOCKS * V_ROWS * V_LANES; i++)
        if ((int)REG(RESULTS + RESULT_WORD(i)) != expect[i]) bad++;
    puts_("sweep with "); putu(k); puts_(" of "); putu(V_NMAG); puts_(" magnitude planes: ");
    putu(V_BLOCKS * V_ROWS * V_LANES - bad); puts_("/"); putu(V_BLOCKS * V_ROWS * V_LANES); puts_(" results match the golden model\n");
    return bad;
}

/* Abort: how software gets the block back when a sweep cannot finish. Three cases, then a sweep that must be exact. */
static unsigned abort_tests(void)
{
    unsigned bad = 0, r0[V_NMAG + 1], moved = 0, taken;
    if (!(REG(SYS + SYS_CAPS2) & SYS_CAPS2_ABORT)) return 1;
    REG(CAR + CAR_BUDGET) = 0xffffffffu;
    REG(NPU + NPU_TRUNC) = 0;
    REG(CAR + CAR_PLANES) = V_NMAG;

    bad += abort_sweep();                      /* with nothing running an abort changes nothing */

    /* A sweep programmed one page short of its stream: every page it has is read, then it waits for ever. */
    for (unsigned t = 0; t <= V_NMAG; t++) r0[t] = REG(CAR + CAR_TRACK_READS(t));
    REG(CAR + CAR_PAGES) = V_PAGES - 1;
    REG(NPU + NPU_RESULT_BLOCKS) = 0;
    REG(CAR + CAR_CTRL) = CAR_CTRL_START;
    bad += wait_for(CAR + CAR_TRACK_READS(V_NMAG), ~0u, r0[V_NMAG] + V_PAGES - 1);
    for (unsigned n = 0; n < 100; n++) if (REG(SYS + SYS_IRQ_STATUS) & SYS_IRQ_SWEEP) bad++;
    if (!(REG(SYS + SYS_STATUS) & SYS_STATUS_RUNNING) || !(REG(CAR + CAR_CTRL) & CAR_STAT_BUSY)) bad++;
    bad += abort_sweep();
    for (unsigned t = 0; t <= V_NMAG; t++) if (REG(CAR + CAR_TRACK_READS(t)) - r0[t] != V_PAGES - 1) bad++;
    puts_("sweep one page short of its stream stalled, then aborted: block idle, ");
    putu(V_PAGES - 1); puts_(" page reads counted per track\n");

    /* In mid-stream, with page reads on their way, and a start written straight after the abort. While the
     * abort is in progress the start must be ignored; had the abort already ended, it starts a sweep. */
    REG(CAR + CAR_PAGES) = V_PAGES;
    for (unsigned t = 0; t <= V_NMAG; t++) r0[t] = REG(CAR + CAR_TRACK_READS(t));
    REG(NPU + NPU_RESULT_BLOCKS) = 0;
    REG(CAR + CAR_CTRL) = CAR_CTRL_START;
    bad += wait_min(NPU + NPU_RESULT_BLOCKS, 1);          /* the first row block is out: the stream is in full flow */
    REG(SYS + SYS_CTRL) = SYS_CTRL_ABORT;
    REG(CAR + CAR_CTRL) = CAR_CTRL_START;
    taken = REG(SYS + SYS_STATUS) & SYS_STATUS_RUNNING;
    if (taken) {
        bad += wait_sweep();
        puts_("sweep aborted in mid-stream; the abort had ended before the next start\n");
    } else {
        bad += idle_after_abort();
        for (unsigned t = 0; t <= V_NMAG; t++) {
            unsigned d = REG(CAR + CAR_TRACK_READS(t)) - r0[t];
            if (d > V_PAGES) bad++;
            moved += d;
        }
        if (moved == 0) bad++;
        puts_("sweep aborted in mid-stream after "); putu(moved);
        puts_(" page reads: block idle, the start written during the abort was ignored\n");
    }
    return bad + sweep(V_NMAG, v_expect_full);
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
    bad += abort_tests();
#ifdef V_TERNARY
    bad += ternary();
#endif
    puts_("longest wait: "); putu(polls_peak); puts_(" polls of the "); putu(POLLS_MAX); puts_(" allowed\n");
    puts_(bad ? "PROTOTYPE FAIL\n" : "PROTOTYPE PASS\n");
    REG(FINISH) = bad ? 0 : 1;
    for (;;) { }
}
