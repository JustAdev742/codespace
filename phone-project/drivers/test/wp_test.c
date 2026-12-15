// SPDX-License-Identifier: (GPL-2.0 OR MIT)
/*
 * User-space test of the strata_wp driver. Runs as /init of a one-file RAM disk: loads the
 * module, drives the hardware through /dev/strata-wp, and compares what comes back with
 * the values the Python golden model computed for the same flash image (vectors.h, written
 * by soc/run_proto.py). Prints one line per check and "DRIVER TEST PASS" or "... FAIL".
 * When the vectors include the rev B ternary sweeps (V_TERNARY), it runs those through
 * STRATA_WP_TERNARY_SWEEP too, then checks that bit-plane sweeps still work afterwards.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mount.h>
#include <sys/reboot.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#include "uapi/strata_wp.h"
#include "vectors.h"

static int bad;

static void check(int ok, const char *what)
{
    printf("  %-4s %s\n", ok ? "ok" : "FAIL", what);
    if (!ok) bad++;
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

static void ternary_tests(int fd, const struct strata_wp_caps *caps)
{
    static signed char act[V_T_CHUNKS * 64];
    static unsigned short sc[STRATA_WP_TERNARY_MAX_BLOCKS * V_ROWS * V_T_NGROUPS];
    static unsigned res[STRATA_WP_TERNARY_MAX_BLOCKS * V_ROWS * V_LANES];
    char line[160];

    check(caps->flags & STRATA_WP_CAP_TERNARY && caps->scale_groups >= V_T_NGROUPS, "the hardware reports the ternary path");
    struct strata_wp_ternary t0 = { .chunks = V_T_CHUNKS, .blocks = STRATA_WP_TERNARY_MAX_BLOCKS + 1, .group_chunks = V_T_GROUP,
                                    .beats = 1, .pages = 1, .scales = (unsigned long)sc };
    check(ioctl(fd, STRATA_WP_TERNARY_SWEEP, &t0) == -1 && errno == EINVAL, "a ternary sweep of more row blocks than scale banks is refused");
    t0.blocks = 1;
    t0.group_chunks = 3;
    check(ioctl(fd, STRATA_WP_TERNARY_SWEEP, &t0) == -1 && errno == EINVAL, "a scale group that does not divide the row is refused");

    for (unsigned p = 0; p < V_T_PASSES; p++) {
        unsigned ok = 0, total = 0, blk = 0, errs = 0, bad_bytes = 0, scale_err = 0;
        for (unsigned l = 0; l < V_LANES; l++) {
            for (unsigned i = 0; i < sizeof act; i++) act[i] = rnd8();
            struct strata_wp_act a = { .lane = l, .count = sizeof act, .data = (unsigned long)act };
            errs += ioctl(fd, STRATA_WP_SET_ACT, &a) != 0;
        }
        for (unsigned s = 0; s < V_T_SWEEPS; s++) {
            unsigned nb = v_t_sweep_blocks[s], n = nb * V_ROWS * V_LANES;
            for (unsigned b = 0; b < nb; b++)
                for (unsigned r = 0; r < V_ROWS; r++)
                    for (unsigned g = 0; g < V_T_NGROUPS; g++)
                        sc[(b * V_ROWS + r) * V_T_NGROUPS + g] = v_t_scales[(blk + b) * V_ROWS + r][g];
            struct strata_wp_ternary t = { .chunks = V_T_CHUNKS, .blocks = nb, .group_chunks = V_T_GROUP,
                                           .beats = v_t_sweep_beats[s], .pages = v_t_sweep_pages[s], .scales = (unsigned long)sc };
            for (unsigned k = 0; k <= V_NMAG; k++) t.track_base[k] = v_t_sweep_base[s];
            if (ioctl(fd, STRATA_WP_TERNARY_SWEEP, &t)) {
                printf("  ternary sweep ioctl: %s (scale errors %#x, %u blocks)\n", strerror(errno), t.scale_errors, t.result_blocks);
                errs++;
            } else if (pread(fd, res, 4 * n, 0) != (ssize_t)(4 * n)) {
                errs++;
            } else {
                for (unsigned i = 0; i < n; i++) ok += res[i] == v_t_expect[p][blk * V_ROWS * V_LANES + i];
            }
            bad_bytes += t.bad_bytes;
            scale_err |= t.scale_errors;
            total += n;
            blk += nb;
        }
        snprintf(line, sizeof line, "ternary pass %u: %u/%u FP32 results equal the golden model bit for bit (%u sweep%s)",
                 p + 1, ok, total, V_T_SWEEPS, V_T_SWEEPS == 1 ? "" : "s");
        check(!errs && ok == total && total == V_T_ROWS * V_LANES && !bad_bytes && !scale_err, line);
    }
}
#endif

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

    int mfd = open("/strata_wp.ko", O_RDONLY);
    check(mfd >= 0 && !syscall(SYS_finit_module, mfd, "", 0), "module loads");
    int fd = open("/dev/strata-wp", O_RDWR);
    check(fd >= 0, "device node appears");
    if (fd < 0) goto out;

    check(!ioctl(fd, STRATA_WP_GET_CAPS, &caps) && caps.rows == V_ROWS && caps.lanes == V_LANES && caps.tracks == V_NMAG + 1,
          "capabilities read from the hardware match the build");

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
#ifdef V_TERNARY
    ternary_tests(fd, &caps);
    /* bit-plane weights again: the driver must put the engine and the carousel back */
    for (unsigned l = 0; l < V_LANES; l++) {
        struct strata_wp_act a = { .lane = l, .count = V_CHUNKS * 64, .data = (unsigned long)v_act[l] };
        snprintf(line, sizeof line, "bit-plane activations for lane %u reload after the ternary sweeps", l);
        check(!ioctl(fd, STRATA_WP_SET_ACT, &a), line);
    }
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
