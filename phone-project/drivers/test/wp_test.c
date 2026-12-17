// SPDX-License-Identifier: (GPL-2.0 OR MIT)
/*
 * User-space test of the strata_wp driver. Runs as /init of a one-file RAM disk: loads the
 * module, drives the hardware through /dev/strata-wp, and compares what comes back with
 * the values the Python golden model computed for the same flash image (vectors.h, written
 * by soc/run_proto.py). Prints one line per check and "DRIVER TEST PASS" or "... FAIL".
 * It then makes sweeps that cannot finish (a layer one page short of its stream), lets one time
 * out and kills the caller of another, and checks that the next sweep is exact each time.
 * When the vectors include the rev B ternary sweeps (V_TERNARY), it runs those through
 * STRATA_WP_TERNARY_SWEEP too (the first holds more row blocks than the hardware has scale banks),
 * spoils one with a missing page and one with a scale that is not a number, reloads the module with
 * the scale stage left on its second bank, then checks that bit-plane sweeps still work afterwards.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mount.h>
#include <sys/reboot.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

#include "uapi/strata_wp.h"
#include "vectors.h"

static int bad;

static void check(int ok, const char *what)
{
    printf("  %-4s %s\n", ok ? "ok" : "FAIL", what);
    if (!ok) bad++;
}

static int load_module(void)
{
    int mfd = open("/strata_wp.ko", O_RDONLY), ret = mfd < 0 ? -1 : (int)syscall(SYS_finit_module, mfd, "", 0);
    if (mfd >= 0) close(mfd);
    return ret;
}

static int sweep(int fd, unsigned planes, const int *expect, struct strata_wp_sweep *out)
{
    struct strata_wp_sweep s = { .planes = planes };
    static int res[V_BLOCKS * V_ROWS * V_LANES];
    unsigned n = V_BLOCKS * V_ROWS * V_LANES, wrong = 0;
    char line[120];

    if (ioctl(fd, STRATA_WP_SWEEP, &s)) { printf("  FAIL sweep ioctl: %s\n", strerror(errno)); bad++; return -1; }
    ssize_t got = pread(fd, res, sizeof res, 0);
    for (unsigned i = 0; i < n; i++) wrong += res[i] != expect[i];
    snprintf(line, sizeof line, "sweep with %u of %u magnitude planes: %u/%u results match the golden model", planes, V_NMAG, n - wrong, n);
    check(got == (ssize_t)sizeof res && !wrong && s.result_blocks == V_BLOCKS, line);
    if (out) *out = s;
    return 0;
}

#ifdef V_TERNARY
/* The prototype firmware's activation generator (xorshift32, top byte), so the expected
 * results in vectors.h apply: drawn lane by lane, input by input, pass after pass. */
static unsigned rs = V_T_SEED;
static signed char rnd8(void) { rs ^= rs << 13; rs ^= rs >> 17; rs ^= rs << 5; return (signed char)(rs >> 24); }

enum { GOOD, PAGE_SHORT, BAD_SCALE };

/* Sweep s of the vectors, whose first row block is block blk of the slice, against the activations of pass p.
 * Returns the ioctl's result with errno kept; *ok is the number of results equal to the golden model's. */
static int ternary_sweep(int fd, unsigned s, unsigned blk, unsigned p, int how, unsigned *ok, struct strata_wp_ternary *out)
{
    static unsigned short sc[V_T_ROWS * V_T_NGROUPS];
    static unsigned res[V_T_ROWS * V_LANES];
    unsigned nb = v_t_sweep_blocks[s], n = nb * V_ROWS * V_LANES;

    for (unsigned b = 0; b < nb; b++)
        for (unsigned r = 0; r < V_ROWS; r++)
            for (unsigned g = 0; g < V_T_NGROUPS; g++)
                sc[(b * V_ROWS + r) * V_T_NGROUPS + g] = v_t_scales[(blk + b) * V_ROWS + r][g];
    if (how == BAD_SCALE) sc[V_T_NGROUPS - 1] = 0x7c00;        /* +infinity as row 0's last scale */
    struct strata_wp_ternary t = { .chunks = V_T_CHUNKS, .blocks = nb, .group_chunks = V_T_GROUP, .beats = v_t_sweep_beats[s],
                                   .pages = v_t_sweep_pages[s] - (how == PAGE_SHORT), .timeout_ms = how == PAGE_SHORT ? 100 : 0,
                                   .scales = (unsigned long)sc };
    for (unsigned k = 0; k <= V_NMAG; k++) t.track_base[k] = v_t_sweep_base[s];
    int ret = ioctl(fd, STRATA_WP_TERNARY_SWEEP, &t), err = errno;
    *ok = 0;
    if (!ret && pread(fd, res, 4 * n, 0) == (ssize_t)(4 * n))
        for (unsigned i = 0; i < n; i++) *ok += res[i] == v_t_expect[p][blk * V_ROWS * V_LANES + i];
    if (out) *out = t;
    errno = err;
    return ret;
}

/* Returns the device, which is closed and opened again on the way. */
static int ternary_tests(int fd, const struct strata_wp_caps *caps)
{
    static signed char act[V_LANES][V_T_CHUNKS * 64];          /* of the pass in hand; the last pass's stay for the reload */
    struct strata_wp_ternary t;
    unsigned ok, last = V_T_PASSES - 1, n0 = v_t_sweep_blocks[0] * V_ROWS * V_LANES;
    char line[200];

    check(caps->flags & STRATA_WP_CAP_TERNARY && caps->scale_groups >= V_T_NGROUPS, "the hardware reports the ternary path");
    check(caps->flags & STRATA_WP_CAP_LONG_TERNARY, "the hardware lets a ternary sweep hold more row blocks than scale banks");
    struct strata_wp_ternary t0 = { .chunks = V_T_CHUNKS, .blocks = 1u << 20, .group_chunks = V_T_GROUP,
                                    .beats = 1, .pages = 1, .scales = (unsigned long)act };
    check(ioctl(fd, STRATA_WP_TERNARY_SWEEP, &t0) == -1 && errno == EINVAL, "a ternary sweep larger than the result memory is refused");
    t0.blocks = 1;
    t0.group_chunks = 3;
    check(ioctl(fd, STRATA_WP_TERNARY_SWEEP, &t0) == -1 && errno == EINVAL, "a scale group that does not divide the row is refused");

    for (unsigned p = 0; p < V_T_PASSES; p++) {
        unsigned good = 0, total = 0, blk = 0, errs = 0, bad_bytes = 0, scale_err = 0, most = 0;
        for (unsigned l = 0; l < V_LANES; l++) {
            for (unsigned i = 0; i < sizeof act[l]; i++) act[l][i] = rnd8();
            struct strata_wp_act a = { .lane = l, .count = sizeof act[l], .data = (unsigned long)act[l] };
            errs += ioctl(fd, STRATA_WP_SET_ACT, &a) != 0;
        }
        for (unsigned s = 0; s < V_T_SWEEPS; s++) {
            unsigned nb = v_t_sweep_blocks[s];
            if (ternary_sweep(fd, s, blk, p, GOOD, &ok, &t)) {
                printf("  ternary sweep ioctl: %s (scale errors %#x, %u blocks)\n", strerror(errno), t.scale_errors, t.result_blocks);
                errs++;
            }
            good += ok;
            bad_bytes += t.bad_bytes;
            scale_err |= t.scale_errors;
            total += nb * V_ROWS * V_LANES;
            blk += nb;
            if (nb > most) most = nb;
        }
        snprintf(line, sizeof line, "ternary pass %u: %u/%u FP32 results equal the golden model bit for bit (%u sweep%s, up to %u row blocks in one)",
                 p + 1, good, total, V_T_SWEEPS, V_T_SWEEPS == 1 ? "" : "s", most);
        check(!errs && good == total && total == V_T_ROWS * V_LANES && !bad_bytes && !scale_err, line);
    }

    /* From here on the first sweep, with the last pass's activations. It has an odd number of row blocks when it has
     * more than two, so after it the scale stage is on its second bank: what follows must put that right. */
    check(!ternary_sweep(fd, 0, 0, last, GOOD, &ok, NULL) && ok == n0, "the first ternary sweep again, leaving the scale stage on its second bank");
    check(ternary_sweep(fd, 0, 0, last, PAGE_SHORT, &ok, NULL) == -1 && errno == ETIMEDOUT, "a ternary sweep one page short of its stream times out");
    check(!ternary_sweep(fd, 0, 0, last, GOOD, &ok, NULL) && ok == n0, "the ternary sweep after it is exact: engine and bank order were reset");

    int ret = ternary_sweep(fd, 0, 0, last, BAD_SCALE, &ok, &t);
    snprintf(line, sizeof line, "a scale that is not a number fails with EIO and is reported (scale errors %#x)", t.scale_errors);
    check(ret == -1 && errno == EIO && (t.scale_errors & 8), line);
    check(!ternary_sweep(fd, 0, 0, last, GOOD, &ok, &t) && ok == n0 && !t.scale_errors, "the ternary sweep after it is exact: the error flag was cleared");

    /* A new driver instance knows nothing of the bank order: it has to reset the hardware when it binds. */
    close(fd);
    ret = (int)syscall(SYS_delete_module, "strata_wp", 0);
    check(!ret && !load_module(), "the module unloads and loads again");
    fd = open("/dev/strata-wp", O_RDWR);
    if (fd < 0) { check(0, "device node appears again"); return fd; }
    for (unsigned l = 0; l < V_LANES; l++) {                  /* the hardware kept the activations; the test does not rely on it */
        struct strata_wp_act a = { .lane = l, .count = sizeof act[l], .data = (unsigned long)act[l] };
        ioctl(fd, STRATA_WP_SET_ACT, &a);
    }
    check(!ternary_sweep(fd, 0, 0, last, GOOD, &ok, NULL) && ok == n0, "the first ternary sweep is exact after the reload: binding reset the bank order");
    return fd;
}
#endif

/* Sweeps that cannot finish: the layer is programmed one page short of its stream. */
static void stuck_sweep_tests(int fd, const struct strata_wp_layer *layer)
{
    struct strata_wp_layer shrt = *layer, full = *layer;
    struct strata_wp_scrub before = { 0 }, after = { 0 };
    struct strata_wp_sweep s = { .planes = V_NMAG, .timeout_ms = 100 };
    char line[160];

    shrt.pages = V_PAGES - 1;
    shrt.budget = full.budget = ~0u;
    ioctl(fd, STRATA_WP_SCRUB, &before);
    check(!ioctl(fd, STRATA_WP_SET_LAYER, &shrt) && ioctl(fd, STRATA_WP_SWEEP, &s) == -1 && errno == ETIMEDOUT,
          "a sweep one page short of its stream times out");
    check(!ioctl(fd, STRATA_WP_SET_LAYER, &full), "layer set again");
    sweep(fd, V_NMAG, v_expect_full, NULL);          /* not EBUSY: the driver ended the stuck sweep */

    /* the same stuck sweep with a long timeout, and its caller killed while it waits */
    ioctl(fd, STRATA_WP_SET_LAYER, &shrt);
    pid_t pid = fork();
    if (pid == 0) {
        s.timeout_ms = 20000;
        ioctl(fd, STRATA_WP_SWEEP, &s);
        _exit(0);
    }
    usleep(50000);
    int status = 0, killed = pid > 0 && !kill(pid, SIGKILL) && waitpid(pid, &status, 0) == pid && WIFSIGNALED(status);
    check(killed, "the caller of a stuck sweep is killed while it waits");
    ioctl(fd, STRATA_WP_SET_LAYER, &full);
    sweep(fd, V_NMAG, v_expect_full, NULL);

    int counts_ok = !ioctl(fd, STRATA_WP_SCRUB, &after);
    for (unsigned t = 0; t <= V_NMAG; t++) counts_ok &= after.reads[t] - before.reads[t] == 4 * V_PAGES - 2;
    snprintf(line, sizeof line, "page-read counters moved by the pages requested, stuck sweeps included (%u per track)", 4 * V_PAGES - 2);
    check(counts_ok, line);
}

static unsigned long irq_count(void)
{
    char line[256];
    unsigned long n = 0;
    FILE *f = fopen("/proc/interrupts", "r");
    while (f && fgets(line, sizeof line, f))
        if (strstr(line, "strata-wp")) sscanf(strchr(line, ':') + 1, "%lu", &n);
    if (f) fclose(f);
    return n;
}

int main(void)
{
    struct strata_wp_caps caps;
    struct strata_wp_sweep last = { 0 };
    struct strata_wp_scrub scrub = { 0 };
    char line[160];

    mkdir("/dev", 0755); mkdir("/proc", 0755); mkdir("/sys", 0755);
    mount("devtmpfs", "/dev", "devtmpfs", 0, NULL);
    mount("proc", "/proc", "proc", 0, NULL);
    mount("sysfs", "/sys", "sysfs", 0, NULL);
    printf("strata_wp driver test\n");

    check(!load_module(), "module loads");
    int fd = open("/dev/strata-wp", O_RDWR);
    check(fd >= 0, "device node appears");
    if (fd < 0) goto out;

    check(!ioctl(fd, STRATA_WP_GET_CAPS, &caps) && caps.rows == V_ROWS && caps.lanes == V_LANES && caps.tracks == V_NMAG + 1,
          "capabilities read from the hardware match the build");
    check(caps.flags & STRATA_WP_CAP_ABORT, "the hardware can abort a sweep");

    /* refusals before anything is configured */
    struct strata_wp_sweep s0 = { .planes = 1 };
    check(ioctl(fd, STRATA_WP_SWEEP, &s0) == -1 && errno == ENODATA, "sweep before a layer is set is refused");
    struct strata_wp_act a_bad = { .lane = V_LANES, .count = 4, .data = (unsigned long)v_act[0] };
    check(ioctl(fd, STRATA_WP_SET_ACT, &a_bad) == -1 && errno == EINVAL, "activations for a lane that does not exist are refused");

    for (unsigned l = 0; l < V_LANES; l++) {
        struct strata_wp_act a = { .lane = l, .count = V_CHUNKS * 64, .data = (unsigned long)v_act[l] };
        if (ioctl(fd, STRATA_WP_SET_ACT, &a)) { check(0, "activations load"); goto out; }
    }
    check(1, "activations load");

    struct strata_wp_layer layer = { .chunks = V_CHUNKS, .blocks = V_BLOCKS, .pages = V_PAGES, .budget = 2 * V_PAGES + 1 };
    for (unsigned t = 0; t <= V_NMAG; t++) layer.track_base[t] = V_BASE0 + t;
    struct strata_wp_layer too_big = layer;
    too_big.blocks = 1u << 20;
    check(ioctl(fd, STRATA_WP_SET_LAYER, &too_big) == -1 && errno == EINVAL, "a layer larger than the result memory is refused");
    check(!ioctl(fd, STRATA_WP_SET_LAYER, &layer), "layer set");
    s0.planes = V_NMAG + 1;
    check(ioctl(fd, STRATA_WP_SWEEP, &s0) == -1 && errno == EINVAL, "more planes than the hardware has is refused");

    unsigned long irq0 = irq_count();
    sweep(fd, V_NMAG, v_expect_full, NULL);
    sweep(fd, V_NMAG - 1, v_expect_trunc, NULL);
    sweep(fd, V_NMAG, v_expect_full, &last);
    unsigned long irqs = irq_count() - irq0;
    snprintf(line, sizeof line, "each sweep ended on one interrupt (%lu interrupts for 3 sweeps)", irqs);
    check(irqs == 3, line);

    /* read-disturb bookkeeping: tracks 0..NMAG-1 were read three times, the lowest plane twice */
    int counts_ok = !ioctl(fd, STRATA_WP_SCRUB, &scrub);
    printf("  flash page reads per track:");
    for (unsigned t = 0; t <= V_NMAG; t++) {
        printf(" %u", scrub.reads[t]);
        counts_ok &= scrub.reads[t] == (t == V_NMAG ? 2u : 3u) * V_PAGES;
    }
    printf("\n");
    check(counts_ok, "page-read counters match three sweeps");
    snprintf(line, sizeof line, "scrub requested for the tracks past their budget (mask %#x)", last.scrub_mask);
    check(last.scrub_mask == (1u << V_NMAG) - 1 && scrub.pending_mask == last.scrub_mask, line);
    scrub.ack_mask = scrub.pending_mask;
    ioctl(fd, STRATA_WP_SCRUB, &scrub);
    scrub.ack_mask = 0;
    check(!ioctl(fd, STRATA_WP_SCRUB, &scrub) && scrub.pending_mask == 0 && scrub.reads[0] == 0 && scrub.reads[V_NMAG] == 2 * V_PAGES,
          "acknowledging clears the requests and those tracks' counters only");

    /* a short read past the end, and an unaligned one */
    int tail;
    check(pread(fd, &tail, 4, 4 * (V_BLOCKS * V_ROWS * V_LANES)) == 0, "reading past the last result returns nothing");
    check(pread(fd, &tail, 3, 0) == -1 && errno == EINVAL, "an unaligned read is refused");

    sweep(fd, V_NMAG, v_expect_full, NULL);          /* still works after the acknowledgement */
    stuck_sweep_tests(fd, &layer);
#ifdef V_TERNARY
    fd = ternary_tests(fd, &caps);
    if (fd < 0) goto out;
    /* bit-plane weights again: the driver must put the engine and the carousel back */
    for (unsigned l = 0; l < V_LANES; l++) {
        struct strata_wp_act a = { .lane = l, .count = V_CHUNKS * 64, .data = (unsigned long)v_act[l] };
        snprintf(line, sizeof line, "bit-plane activations for lane %u reload after the ternary sweeps", l);
        check(!ioctl(fd, STRATA_WP_SET_ACT, &a), line);
    }
    check(!ioctl(fd, STRATA_WP_SET_LAYER, &layer), "bit-plane layer set in the reloaded driver");
    sweep(fd, V_NMAG, v_expect_full, NULL);
#endif
    close(fd);
out:
    printf(bad ? "DRIVER TEST FAIL (%d)\n" : "DRIVER TEST PASS\n", bad);
    fflush(stdout);
    sync();
    reboot(RB_POWER_OFF);
    for (;;) pause();
}
